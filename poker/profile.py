"""Spielerprofile: Haende und Aktionen in SQLite speichern, Statistiken berechnen.

Jede Funktion bekommt eine offene Datenbank-Verbindung uebergeben.
So koennen Tests eine Datenbank im Arbeitsspeicher (":memory:") nutzen
und die echte Datei bleibt unberuehrt.

Tabellen:
- spieler:     ein Eintrag pro Person (Name ist eindeutig)
- haende:      ein Eintrag pro gespielter Hand (Blinds, Board, Zeitpunkt).
               abgeschlossen = 1 erst nach der Abrechnung; abgebrochene Haende
               (z. B. quit mitten in der Hand) bleiben 0 und zaehlen nicht
               in der Statistik.
- teilnehmer:  wer bei welcher Hand dabei war (Sitzplatz, Handkarten falls bekannt,
               Stack zu Beginn der Hand, wie viel er insgesamt gesetzt und
               wie viel er gewonnen hat)
- aktionen:    jede einzelne Aktion: Strasse, Art, Betrag, in Reihenfolge
- blindvorlagen: gespeicherte Blindstrukturen fuer den Turnier-Timer (JSON)
- abende:      ein Turnier oder Cash Game (Buy-in-Betraege, Auszahlungsstruktur)
- abend_spieler: wer an einem Abend dabei ist (im Turnier mit Platzierung)
- buchungen:   Geldbewegungen in Cent: buyin, rebuy, addon, cashout, auszahlung
- empfehlungen: Protokoll des KI-Beraters (was empfohlen, was gespielt, befolgt?)
- tisch_zustand: der laufende Live-Abend der Web-App (JSON), damit er einen
               Server-Neustart uebersteht
"""

import json
import sqlite3
from datetime import datetime

from poker.bewertung import HOECHSTE_KARTE, bewerte_hand

STRASSEN = ["preflop", "flop", "turn", "river"]
AKTIONEN = ["fold", "check", "call", "bet", "raise"]

# Aktionen, mit denen ein Spieler freiwillig Geld setzt bzw. Druck macht.
FREIWILLIG = ["call", "bet", "raise"]
AGGRESSIV = ["bet", "raise"]

TABELLEN_SQL = """
CREATE TABLE IF NOT EXISTS spieler (
    id    INTEGER PRIMARY KEY,
    name  TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS haende (
    id           INTEGER PRIMARY KEY,
    zeitpunkt    TEXT NOT NULL,
    small_blind  REAL NOT NULL,
    big_blind    REAL NOT NULL,
    board        TEXT,
    abgeschlossen INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS teilnehmer (
    hand_id     INTEGER NOT NULL REFERENCES haende(id),
    spieler_id  INTEGER NOT NULL REFERENCES spieler(id),
    sitzplatz   INTEGER NOT NULL,
    handkarten  TEXT,
    stack       REAL,
    investiert  REAL,
    gewonnen    REAL,
    PRIMARY KEY (hand_id, spieler_id)
);
CREATE TABLE IF NOT EXISTS aktionen (
    id          INTEGER PRIMARY KEY,
    hand_id     INTEGER NOT NULL REFERENCES haende(id),
    spieler_id  INTEGER NOT NULL REFERENCES spieler(id),
    strasse     TEXT NOT NULL,
    aktion      TEXT NOT NULL,
    betrag      REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS blindvorlagen (
    name    TEXT PRIMARY KEY,
    levels  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS abende (
    id          INTEGER PRIMARY KEY,
    art         TEXT NOT NULL,
    zeitpunkt   TEXT NOT NULL,
    name        TEXT NOT NULL DEFAULT '',
    buyin_cent  INTEGER,
    rebuy_cent  INTEGER,
    addon_cent  INTEGER,
    auszahlung  TEXT,
    beendet     INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS abend_spieler (
    abend_id    INTEGER NOT NULL REFERENCES abende(id),
    spieler_id  INTEGER NOT NULL REFERENCES spieler(id),
    platz       INTEGER,
    PRIMARY KEY (abend_id, spieler_id)
);
CREATE TABLE IF NOT EXISTS empfehlungen (
    id               INTEGER PRIMARY KEY,
    hand_id          INTEGER NOT NULL REFERENCES haende(id),
    spieler_id       INTEGER NOT NULL REFERENCES spieler(id),
    strasse          TEXT NOT NULL,
    empfohlen        TEXT NOT NULL,
    empfohlen_betrag REAL,
    gespielt         TEXT NOT NULL,
    gespielt_betrag  REAL,
    befolgt          INTEGER NOT NULL,
    equity           REAL,
    pot_odds         REAL
);
CREATE TABLE IF NOT EXISTS tisch_zustand (
    id      INTEGER PRIMARY KEY CHECK (id = 1),
    daten   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS buchungen (
    id           INTEGER PRIMARY KEY,
    abend_id     INTEGER NOT NULL REFERENCES abende(id),
    spieler_id   INTEGER NOT NULL REFERENCES spieler(id),
    art          TEXT NOT NULL,
    betrag_cent  INTEGER NOT NULL,
    zeitpunkt    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sitzplaetze (
    abend_id  INTEGER PRIMARY KEY,
    daten     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS zahlungsstatus (
    schluessel  TEXT PRIMARY KEY,
    bezahlt_am  TEXT NOT NULL
);
"""


# Spalten, die spaeter dazugekommen sind. Aeltere Datenbank-Dateien
# bekommen sie beim Oeffnen automatisch nachgeruestet.
# Der vierte Eintrag ist optional: SQL, das alte Daten nach dem Hinzufuegen anpasst.
NEUE_SPALTEN = [
    ("teilnehmer", "investiert", "REAL", None),
    ("teilnehmer", "gewonnen", "REAL", None),
    ("teilnehmer", "stack", "REAL", None),
    # Alte Haende mit gespeichertem Ergebnis gelten als abgeschlossen.
    ("haende", "abgeschlossen", "INTEGER NOT NULL DEFAULT 0",
     "UPDATE haende SET abgeschlossen = 1 WHERE id IN "
     "(SELECT hand_id FROM teilnehmer WHERE gewonnen IS NOT NULL)"),
    # PayPal.me-Name fuer "Teilen und Bezahlen" (poker/abrechnung.py)
    ("spieler", "paypal", "TEXT", None),
]


def oeffne_datenbank(pfad):
    """Oeffnet (oder erstellt) die Datenbank und legt fehlende Tabellen an."""
    verbindung = sqlite3.connect(pfad)
    verbindung.execute("PRAGMA foreign_keys = ON")
    verbindung.executescript(TABELLEN_SQL)
    for tabelle, spalte, typ, nachruesten in NEUE_SPALTEN:
        vorhandene = []
        for zeile in verbindung.execute(f"PRAGMA table_info({tabelle})"):
            vorhandene.append(zeile[1])  # zeile[1] ist der Spaltenname
        if spalte not in vorhandene:
            verbindung.execute(f"ALTER TABLE {tabelle} ADD COLUMN {spalte} {typ}")
            if nachruesten is not None:
                verbindung.execute(nachruesten)
    verbindung.commit()
    return verbindung


def karten_zu_text(karten):
    """Speicherformat fuer Karten: JSON-Text, z. B. '[[14, "Pik"], [13, "Herz"]]'."""
    return json.dumps(karten)


def text_zu_karten(text):
    """Gegenstueck zu karten_zu_text: macht wieder eine Liste von Tupeln daraus."""
    if text is None:
        return None
    karten = []
    for rang, farbe in json.loads(text):
        karten.append((rang, farbe))
    return karten


def spieler_id(verbindung, name):
    """Gibt die id eines Spielers zurueck. Unbekannte Namen werden angelegt."""
    zeile = verbindung.execute(
        "SELECT id FROM spieler WHERE name = ?", (name,)
    ).fetchone()
    if zeile is not None:
        return zeile[0]
    cursor = verbindung.execute("INSERT INTO spieler (name) VALUES (?)", (name,))
    verbindung.commit()
    return cursor.lastrowid


def spieler_namen(verbindung):
    """Namen aller bekannten Spieler, alphabetisch."""
    namen = []
    for (name,) in verbindung.execute("SELECT name FROM spieler ORDER BY name"):
        namen.append(name)
    return namen


def neue_hand(verbindung, namen, small_blind, big_blind, stacks=None, zeitpunkt=None):
    """Legt eine neue Hand an. `namen` in Sitzreihenfolge. Gibt die hand_id zurueck.

    stacks: optional {name: chips zu Beginn der Hand}
    """
    if len(namen) < 2:
        raise ValueError("Eine Hand braucht mindestens zwei Spieler")
    if len(set(namen)) != len(namen):
        raise ValueError("Ein Spieler ist doppelt eingetragen")
    if zeitpunkt is None:
        zeitpunkt = datetime.now().isoformat(timespec="seconds")

    cursor = verbindung.execute(
        "INSERT INTO haende (zeitpunkt, small_blind, big_blind) VALUES (?, ?, ?)",
        (zeitpunkt, small_blind, big_blind),
    )
    hand_id = cursor.lastrowid
    for sitzplatz in range(len(namen)):
        name = namen[sitzplatz]
        stack = None if stacks is None else stacks[name]
        verbindung.execute(
            "INSERT INTO teilnehmer (hand_id, spieler_id, sitzplatz, stack) "
            "VALUES (?, ?, ?, ?)",
            (hand_id, spieler_id(verbindung, name), sitzplatz, stack),
        )
    verbindung.commit()
    return hand_id


def _teilnehmer_id(verbindung, hand_id, name):
    """Hilfsfunktion: id des Spielers, aber nur wenn er an der Hand teilnimmt."""
    zeile = verbindung.execute(
        "SELECT s.id FROM spieler s JOIN teilnehmer t ON t.spieler_id = s.id "
        "WHERE t.hand_id = ? AND s.name = ?",
        (hand_id, name),
    ).fetchone()
    if zeile is None:
        raise ValueError(f"{name} spielt bei Hand {hand_id} nicht mit")
    return zeile[0]


def aktion_speichern(verbindung, hand_id, name, strasse, aktion, betrag=0):
    """Speichert eine Aktion. Die Reihenfolge ergibt sich aus der Speicher-Reihenfolge."""
    if strasse not in STRASSEN:
        raise ValueError(f"Unbekannte Strasse: {strasse}")
    if aktion not in AKTIONEN:
        raise ValueError(f"Unbekannte Aktion: {aktion}")
    if aktion in ["fold", "check"] and betrag != 0:
        raise ValueError(f"{aktion} hat keinen Betrag")
    if aktion in ["call", "bet", "raise"] and betrag <= 0:
        raise ValueError(f"{aktion} braucht einen Betrag groesser 0")

    verbindung.execute(
        "INSERT INTO aktionen (hand_id, spieler_id, strasse, aktion, betrag) "
        "VALUES (?, ?, ?, ?, ?)",
        (hand_id, _teilnehmer_id(verbindung, hand_id, name), strasse, aktion, betrag),
    )
    verbindung.commit()


def board_speichern(verbindung, hand_id, board):
    """Speichert die Board-Karten (bis zu 5) einer Hand."""
    verbindung.execute(
        "UPDATE haende SET board = ? WHERE id = ?", (karten_zu_text(board), hand_id)
    )
    verbindung.commit()


def handkarten_speichern(verbindung, hand_id, name, karten):
    """Speichert die Handkarten eines Spielers (z. B. nach dem Showdown)."""
    verbindung.execute(
        "UPDATE teilnehmer SET handkarten = ? WHERE hand_id = ? AND spieler_id = ?",
        (karten_zu_text(karten), hand_id, _teilnehmer_id(verbindung, hand_id, name)),
    )
    verbindung.commit()


def ergebnis_speichern(verbindung, hand_id, name, investiert, gewonnen):
    """Speichert, wie viel ein Spieler in der Hand gesetzt und gewonnen hat."""
    verbindung.execute(
        "UPDATE teilnehmer SET investiert = ?, gewonnen = ? "
        "WHERE hand_id = ? AND spieler_id = ?",
        (investiert, gewonnen, hand_id, _teilnehmer_id(verbindung, hand_id, name)),
    )
    verbindung.commit()


def naechste_hand_id(verbindung):
    """Nummer, die die naechste neue Hand bekommen wird."""
    return verbindung.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM haende").fetchone()[0]


def letzte_aktion_loeschen(verbindung, hand_id):
    """Loescht die zuletzt gespeicherte Aktion einer Hand (fuer "Rueckgaengig")."""
    verbindung.execute(
        "DELETE FROM aktionen WHERE id = "
        "(SELECT MAX(id) FROM aktionen WHERE hand_id = ?)", (hand_id,)
    )
    verbindung.commit()


def empfehlung_speichern(verbindung, hand_id, name, strasse, empfohlen, empfohlen_betrag,
                         gespielt, gespielt_betrag, befolgt, equity, pot_odds):
    """Protokolliert eine KI-Empfehlung und was tatsaechlich gespielt wurde. Gibt die id zurueck."""
    cursor = verbindung.execute(
        "INSERT INTO empfehlungen (hand_id, spieler_id, strasse, empfohlen, empfohlen_betrag, "
        "gespielt, gespielt_betrag, befolgt, equity, pot_odds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (hand_id, _teilnehmer_id(verbindung, hand_id, name), strasse, empfohlen, empfohlen_betrag,
         gespielt, gespielt_betrag, int(befolgt), equity, pot_odds),
    )
    verbindung.commit()
    return cursor.lastrowid


def empfehlung_loeschen(verbindung, empfehlung_id):
    """Entfernt einen Protokolleintrag (wenn die Aktion rueckgaengig gemacht wurde)."""
    verbindung.execute("DELETE FROM empfehlungen WHERE id = ?", (empfehlung_id,))
    verbindung.commit()


def hand_abschliessen(verbindung, hand_id):
    """Markiert eine Hand als fertig abgerechnet. Erst dann zaehlt sie in der Statistik."""
    verbindung.execute("UPDATE haende SET abgeschlossen = 1 WHERE id = ?", (hand_id,))
    verbindung.commit()


def anzahl_abgebrochene(verbindung):
    """Wie viele Haende wurden angefangen, aber nie abgerechnet?"""
    return verbindung.execute(
        "SELECT COUNT(*) FROM haende WHERE abgeschlossen = 0"
    ).fetchone()[0]


def lade_aktionen(verbindung, hand_id):
    """Gibt alle Aktionen einer Hand in Reihenfolge zurueck.

    Ergebnis: Liste von Tupeln (name, strasse, aktion, betrag).
    """
    return verbindung.execute(
        "SELECT s.name, a.strasse, a.aktion, a.betrag "
        "FROM aktionen a JOIN spieler s ON a.spieler_id = s.id "
        "WHERE a.hand_id = ? ORDER BY a.id",
        (hand_id,),
    ).fetchall()


def berechne_statistik(verbindung, name, ab_hand_id=0):
    """Berechnet die Kennzahlen eines Spielers ueber alle abgeschlossenen Haende.

    Abgebrochene Haende (abgeschlossen = 0) zaehlen nicht mit.
    ab_hand_id: nur Haende ab dieser Nummer (z. B. nur die aktuelle Simulation).

    Rueckgabe: Dictionary mit
    - "haende": Anzahl Haende, bei denen er dabei war
    - "vpip":   Anteil Haende, in denen er preflop freiwillig Geld setzt (call/bet/raise)
    - "pfr":    Anteil Haende, in denen er preflop erhoeht (bet/raise)
    - "af":     Aggressionsfaktor nach dem Flop: (bets + raises) / calls
    - "bb_pro_100": Gewinn in Big Blinds pro 100 Haende
    - "aggressiv", "calls": Anzahl bets/raises bzw. calls nach dem Flop
      (Rohzahlen, z. B. fuer die KI)
    - "tischgroessen": {spieler_am_tisch: haende}, z. B. {6: 80, 5: 20}
      (die Typ-Erkennung vergleicht mit den passenden Prototypen)

    Werte, die sich (noch) nicht berechnen lassen, sind None.
    """
    zeile = verbindung.execute("SELECT id FROM spieler WHERE name = ?", (name,)).fetchone()
    if zeile is None:
        raise ValueError(f"Unbekannter Spieler: {name}")
    sid = zeile[0]

    haende = verbindung.execute(
        "SELECT COUNT(*) FROM teilnehmer t JOIN haende h ON t.hand_id = h.id "
        "WHERE t.spieler_id = ? AND h.abgeschlossen = 1 AND h.id >= ?", (sid, ab_hand_id)
    ).fetchone()[0]

    # Pro Hand die preflop-Aktionen sammeln: {hand_id: [aktion, ...]}
    preflop = {}
    for hand_id, aktion in verbindung.execute(
        "SELECT a.hand_id, a.aktion FROM aktionen a JOIN haende h ON a.hand_id = h.id "
        "WHERE a.spieler_id = ? AND a.strasse = 'preflop' AND h.abgeschlossen = 1 "
        "AND h.id >= ?",
        (sid, ab_hand_id),
    ):
        if hand_id not in preflop:
            preflop[hand_id] = []
        preflop[hand_id].append(aktion)

    vpip_haende = 0
    pfr_haende = 0
    for aktionen in preflop.values():
        if any(a in FREIWILLIG for a in aktionen):
            vpip_haende = vpip_haende + 1
        if any(a in AGGRESSIV for a in aktionen):
            pfr_haende = pfr_haende + 1

    # Aggressionsfaktor nach dem Flop
    aggressiv = 0
    calls = 0
    for (aktion,) in verbindung.execute(
        "SELECT a.aktion FROM aktionen a JOIN haende h ON a.hand_id = h.id "
        "WHERE a.spieler_id = ? AND a.strasse != 'preflop' AND h.abgeschlossen = 1 "
        "AND h.id >= ?",
        (sid, ab_hand_id),
    ):
        if aktion in AGGRESSIV:
            aggressiv = aggressiv + 1
        elif aktion == "call":
            calls = calls + 1

    # Gewinn/Verlust in Big Blinds
    abgerechnet = 0
    summe_bb = 0.0
    for investiert, gewonnen, big_blind in verbindung.execute(
        "SELECT t.investiert, t.gewonnen, h.big_blind "
        "FROM teilnehmer t JOIN haende h ON t.hand_id = h.id "
        "WHERE t.spieler_id = ? AND t.gewonnen IS NOT NULL AND h.abgeschlossen = 1 "
        "AND h.id >= ?",
        (sid, ab_hand_id),
    ):
        abgerechnet = abgerechnet + 1
        summe_bb = summe_bb + (gewonnen - investiert) / big_blind

    # Wie viele seiner Haende wurden mit wie vielen Spielern gespielt? {anzahl: haende}
    tischgroessen = {}
    for anzahl, zahl in verbindung.execute(
        "SELECT (SELECT COUNT(*) FROM teilnehmer t2 WHERE t2.hand_id = t.hand_id) AS anzahl, "
        "COUNT(*) FROM teilnehmer t JOIN haende h ON t.hand_id = h.id "
        "WHERE t.spieler_id = ? AND h.abgeschlossen = 1 AND h.id >= ? GROUP BY anzahl",
        (sid, ab_hand_id),
    ):
        tischgroessen[anzahl] = zahl

    statistik = {"haende": haende, "vpip": None, "pfr": None, "af": None,
                 "bb_pro_100": None, "aggressiv": aggressiv, "calls": calls,
                 "tischgroessen": tischgroessen}
    if haende > 0:
        statistik["vpip"] = vpip_haende / haende
        statistik["pfr"] = pfr_haende / haende
    if calls > 0:
        statistik["af"] = aggressiv / calls
    if abgerechnet > 0:
        statistik["bb_pro_100"] = summe_bb / abgerechnet * 100
    return statistik


def showdown_statistik(verbindung, name, ab_hand_id=0):
    """Showdown- und Bluff-Werte eines Spielers (nur abgeschlossene Haende).

    - "flop_gesehen": Haende, in denen er vor dem Flop nicht gefoldet hat und
      ein Flop kam
    - "wtsd":  Anteil davon, die bis zum Showdown gingen (went to showdown)
    - "wsd":   Anteil der Showdowns, bei denen er etwas gewonnen hat (won at showdown)
    - "river_bets": seine Bets/Raises auf dem River, die zum Showdown kamen
    - "bluffs": davon Bluffs = am Ende nur "hoechste Karte" gezeigt, oder
      verloren und keine Karten gezeigt
    - "bluff_anteil": bluffs / river_bets
    Bluffs, bei denen der Gegner aufgegeben hat, sieht man nie - der Wert ist
    deshalb eine Untergrenze. Nicht berechenbare Anteile sind None.
    """
    zeile = verbindung.execute("SELECT id FROM spieler WHERE name = ?", (name,)).fetchone()
    if zeile is None:
        raise ValueError(f"Unbekannter Spieler: {name}")
    sid = zeile[0]
    flop_gesehen = showdowns = gewonnen_sd = river_bets = bluffs = 0
    for hand_id, board_text, handkarten_text, gewonnen in verbindung.execute(
        "SELECT h.id, h.board, t.handkarten, t.gewonnen FROM teilnehmer t "
        "JOIN haende h ON t.hand_id = h.id "
        "WHERE t.spieler_id = ? AND h.abgeschlossen = 1 AND h.id >= ?", (sid, ab_hand_id)
    ).fetchall():
        board = text_zu_karten(board_text) or []
        gefoldet = {}   # spieler_id -> Strasse, auf der er gefoldet hat
        river_aggressiv = False
        for spieler, strasse, aktion in verbindung.execute(
            "SELECT spieler_id, strasse, aktion FROM aktionen WHERE hand_id = ? ORDER BY id",
            (hand_id,),
        ):
            if aktion == "fold":
                gefoldet[spieler] = strasse
            if spieler == sid and strasse == "river" and aktion in ["bet", "raise"]:
                river_aggressiv = True
        if gefoldet.get(sid) == "preflop" or len(board) < 3:
            continue
        flop_gesehen += 1
        uebrig = verbindung.execute(
            "SELECT COUNT(*) FROM teilnehmer WHERE hand_id = ?", (hand_id,)
        ).fetchone()[0] - len(gefoldet)
        if sid in gefoldet or len(board) < 5 or uebrig < 2:
            continue
        showdowns += 1
        if gewonnen and gewonnen > 0:
            gewonnen_sd += 1
        if river_aggressiv:
            river_bets += 1
            karten = text_zu_karten(handkarten_text)
            if karten:
                if bewerte_hand(karten + board)[0] == HOECHSTE_KARTE:
                    bluffs += 1
            elif not gewonnen:
                bluffs += 1

    def anteil(zaehler, nenner):
        return zaehler / nenner if nenner else None

    return {"flop_gesehen": flop_gesehen, "showdowns": showdowns,
            "wtsd": anteil(showdowns, flop_gesehen), "wsd": anteil(gewonnen_sd, showdowns),
            "river_bets": river_bets, "bluffs": bluffs, "bluff_anteil": anteil(bluffs, river_bets)}
