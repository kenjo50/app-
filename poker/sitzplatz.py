"""Sitzplatzauslosung fuer unseren Tisch.

Der Tisch ist rechteckig: an jeder langen Seite sitzen 2, an jeder kurzen Seite 1,
zusammen 6 Plaetze. Nummerierung im Uhrzeigersinn:

        1   2
    6 [Tisch] 3
        5   4

Gelost wird, wer wo sitzt und wer in der ersten Hand den Dealer-Button hat.
"""

import json
import random

PLAETZE = 6


def lose_plaetze(namen, zufall=None):
    """Verteilt die Spieler zufaellig auf die 6 Plaetze.

    namen: 2 bis 6 verschiedene Namen. zufall: random.Random (fuer Tests mit festem Seed).
    Rueckgabe: {"plaetze": [name oder None, ...] (Platz 1 bis 6),
                "geber": Platznummer (1-6) mit dem Dealer-Button}
    """
    namen = list(namen)
    if len(namen) < 2:
        raise ValueError("Zum Auslosen braucht es mindestens 2 Spieler")
    if len(namen) > PLAETZE:
        raise ValueError(f"Der Tisch hat nur {PLAETZE} Plaetze, es sind aber {len(namen)} Spieler")
    if len(set(namen)) != len(namen):
        raise ValueError("Ein Name kommt doppelt vor")
    if zufall is None:
        zufall = random.Random()
    # Welche Plaetze besetzt werden (bei weniger als 6 Spielern bleiben welche frei)
    nummern = zufall.sample(range(PLAETZE), len(namen))
    plaetze = [None] * PLAETZE
    for nummer, name in zip(nummern, namen):
        plaetze[nummer] = name
    geber = zufall.choice(nummern) + 1
    return {"plaetze": plaetze, "geber": geber}


def _spieler_am_tisch(verbindung, abend_id):
    """Namen fuer die Auslosung: im Turnier nur, wer noch im Spiel ist."""
    zeile = verbindung.execute("SELECT art FROM abende WHERE id = ?", (abend_id,)).fetchone()
    if zeile is None:
        raise ValueError(f"Abend {abend_id} gibt es nicht")
    sql = ("SELECT s.name FROM abend_spieler a JOIN spieler s ON a.spieler_id = s.id "
           "WHERE a.abend_id = ?")
    if zeile[0] == "turnier":
        sql = sql + " AND a.platz IS NULL"
    return [name for (name,) in verbindung.execute(sql + " ORDER BY s.name", (abend_id,))]


def auslosen(verbindung, abend_id, zufall=None):
    """Lost die Plaetze fuer einen Abend aus und speichert das Ergebnis."""
    ergebnis = lose_plaetze(_spieler_am_tisch(verbindung, abend_id), zufall)
    verbindung.execute(
        "INSERT INTO sitzplaetze (abend_id, daten) VALUES (?, ?) "
        "ON CONFLICT(abend_id) DO UPDATE SET daten = excluded.daten",
        (abend_id, json.dumps(ergebnis)))
    verbindung.commit()
    return ergebnis


def lade_plaetze(verbindung, abend_id):
    """Die gespeicherte Auslosung eines Abends oder None."""
    zeile = verbindung.execute(
        "SELECT daten FROM sitzplaetze WHERE abend_id = ?", (abend_id,)).fetchone()
    if zeile is None:
        return None
    return json.loads(zeile[0])
