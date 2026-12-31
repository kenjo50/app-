# Poker-KI fuer unsere Heimrunde

Texas Hold'em (No-Limit). Die App analysiert das Spielverhalten der Mitspieler
(offenes Experiment, alle wissen davon) und leitet eine Gegenstrategie ab.
Forschungsfrage: Spielt eine KI mit Spielerprofilen profitabel gegen die Runde
und schlaegt sie einen Zufalls-Bot? Messung in bb/100 ueber viele Haende.

## Zusammenarbeit
- Nutzer ist Programmier-Anfaenger. Claude schreibt den Code und erklaert nach
  jeder Aenderung kurz auf Deutsch in einfachen Worten, was und warum.
- Bei Entscheidungen (Architektur, Bibliothek, Datenformat) kurz nachfragen.
- Antworten auf Deutsch. Kommentare, Docstrings, Variablennamen auf Deutsch,
  ohne Umlaute (`raenge`, `hoehen`).
- Kleine Schritte: eine Sache fertig und getestet statt fuenf halbe.

## Architektur (verbindlich)
- Python-Kern im Paket `poker/` (deck, bewertung, equity, profile, simulation, ki),
  jeder Baustein eine eigene Datei.
- Logik und Oberflaeche strikt trennen: Kern-Funktionen geben Ergebnisse mit
  `return` zurueck. Kein `print()`/`input()` im Kern, nur in `cli.py`
  (spaeter FastAPI-Server + Web-App/PWA fuers iPhone).
- Startbare Dateien nutzen `if __name__ == "__main__":`.
- Speicher: SQLite (`poker/profile.py`). Erfasst wird jede Aktion in jeder
  Strasse mit Betrag (fold/check/call/bet/raise). Blinds stehen in `haende`,
  nicht als Aktion. Karten werden als JSON-Text gespeichert.
- Betraege = Gesamteinsatz des Spielers in der Setzrunde ("raise AUF 6").
  Die App rechnet Call-Betraege selbst aus (`poker/live.py`).
- Reihenfolge: `namen` beginnt mit dem Small Blind. Preflop beginnt Platz 2
  (heads-up Platz 0), ab dem Flop der erste aktive ab Platz 0 (heads-up Platz 1).
  `noch_dran` = wer in der Setzrunde noch handeln muss; bet/raise setzt es
  auf alle anderen aktiven Spieler mit Chips zurueck. `am_zug` ist None, wenn die Runde vorbei ist.
- Stacks: `starte_hand(..., stacks)`; all-in = aktiv mit Stack 0, handelt nicht mehr.
  `berechne_pots` bildet Hauptpot/Side Pots aus den Einsatz-Stufen der aktiven Spieler;
  `showdown_gewinner` und `abrechnen` arbeiten mit einer Gewinnerliste pro Pot.
- Am Ende jeder Hand: Showdown-Karten eingeben -> Gewinner per Handbewertung;
  zeigt keiner, Gewinner direkt angeben. `teilnehmer.investiert/gewonnen`
  ergeben bb/100. Neue Spalten in `NEUE_SPALTEN` eintragen (Nachruesten alter DBs).
- Statistik zaehlt nur Haende mit `haende.abgeschlossen = 1` (gesetzt in `abrechnen`);
  abgebrochene Haende bleiben gespeichert, werden aber nicht gewertet.
- Mindest-Erhoehung: Bet >= Big Blind, Raise um >= letzte volle Erhoehung, All-in
  immer erlaubt; zu kleines All-in oeffnet nicht wieder (`haben_gehandelt`).
- Karten-Eingabe: Rang (2-9, T/10, J/B, Q/D, K, A) + Farbe (s, h, d, c),
  z. B. "As Kh" (`lies_karten` in `poker/deck.py`).

## Web-App: Aufbau und Design (iOS-Stil, verbindlich)
- Die Web-App zeigt: Timer (mit Clock und Blindstruktur), Turnier, Cash Game, Bilanz,
  Statistik, Analyse (Odds-Tisch). Live-Hand, Lerntisch, KI-Berater und Spieler-Analyse haben keine
  Oberflaeche mehr; der Python-Kern und die Endpunkte dafuer bleiben (CLI, Tests).
- Dateien: `web/index.html`, `web/style.css`, `web/app.js`, danach `web/sitzplatz.js`,
  `web/abrechnung.js`, `web/statistik.js`, `web/statistik_bild.js`, `web/tischrechner.js` (bringt seine Karten-Hilfen selbst
  mit), dazu `web/offline.js`, `web/sw.js`. `starteApp()` wird am Ende von `index.html` aufgerufen,
  wenn alle Dateien geladen sind.
- Aufbau wie eine iPhone-App: grosser Titel oben (`#titel`), Leiste unten (`.tableiste`, 6 Reiter),
  Einstellungen als Blatt von unten (`#einstellungen`: Steuergeraet, Ton testen, Sicherung,
  Abende/Spieler loeschen). Im Reiter Timer schaltet `#timer-segment` Timer | Clock | Blinds um.
- Bausteine in `style.css`: `.liste` + `.reihe` (gruppierte Liste), `.karte-flaeche`, `.kacheln`,
  `.segment` (Umschalter), Knoepfe als Pille (`.haupt`, `.klein-knopf`, `.gross`, `.gefahr`).
  Farben nur ueber die CSS-Variablen (hell/dunkel per `prefers-color-scheme`), keine Emojis.
- iPhone-Version (offline): "Dieses Geraet steuert" ist dort von Anfang an eingeschaltet.
- Die Seite selbst scrollt nicht: nur `#rollbereich` (Kopf + `main`) scrollt, die Leiste unten ist
  ein normales Flex-Element darunter. Kein `position: fixed` fuer die Leiste (bleibt auf dem
  iPhone beim Scrollen haengen); nach oben springen mit `$("rollbereich").scrollTo(0, 0)`.

## Sitzplaetze, Statistik, Teilen und Bezahlen
- `poker/sitzplatz.py`: Tisch mit 6 Plaetzen (2 je lange Seite, 1 je kurze, im Uhrzeigersinn 1-6).
  `lose_plaetze(namen, zufall)` -> {"plaetze": [name|None x6], "geber": Platz mit Dealer-Button};
  `auslosen(verbindung, abend_id)` nimmt die Spieler des Abends (Turnier: nur wer noch im Spiel ist)
  und speichert in Tabelle `sitzplaetze`. Endpunkte GET/POST `/api/sitzplaetze/{abend_id}`.
- `poker/statistik.py`: `abend_statistik` - ein "Abend" ist ein Datum (Turnier + Cash vom selben Tag
  zusammen), pro Spieler `verlauf`, `kurve` (aufsummiert, ein Wert je Abend) und `erfolge`
  ({"id", "erreicht", "anzahl"}, Liste `ERFOLGE`). Titel/Texte der Erfolge stehen in
  `web/statistik.js` (`ERFOLG_TEXT`) - neuer Erfolg: an beiden Stellen eintragen. Endpunkt `/api/statistik`.
  Abende auswaehlbar: `abend_statistik(verbindung, tage_auswahl)` rechnet nur aus den gewaehlten Daten,
  `alle_abende` bleibt fuer die Auswahlliste; Endpunkt `/api/statistik?tage=2026-12-03,...` (ohne = alle).
  Web: `statistikAbgewaehlt` (abgehakte Daten, neue zaehlen automatisch mit), `#st-bezug` zeigt den Bezug.
  Teilen als Bild: `web/statistik_bild.js` (`statistikBild` zeichnet Kurven, Rangliste, Erfolge der
  gewaehlten Abende auf ein canvas, Farben aus den CSS-Variablen; `statistikTeilen` -> `navigator.share`
  mit PNG, sonst Download). Knopf `#st-teilen`. Pro Spieler: `erfolgeBild(s)` (Kennzahlen + alle
  Abzeichen, erreichte in Farbe), Knopf `data-st-erfolge-teilen` im aufgeklappten Spieler.
- `poker/abrechnung.py`: `abrechnung(abend_ids)` = `gemeinsamer_ausgleich` + pro Zahlung `bezahlt`,
  `paypal`, `paypal_link` sowie `offen_cent`/`bezahlt_cent`. Status in Tabelle `zahlungsstatus`
  (Schluessel = Abend-IDs|von|an|Betrag, gilt also nur fuer genau diese Abrechnung);
  PayPal.me-Name in `spieler.paypal`. Endpunkte `POST /api/ausgleich`, `/api/ausgleich/bezahlt`,
  `/api/paypal`. Der Text zum Teilen (WhatsApp) entsteht in `web/abrechnung.js` (`teilenText`).

## Mitschauen (Live-Sync per QR-Code)
- `web/mitschauen.js` (nach `offline.js`, vor `app.js`): Gastgeber schaltet in den Einstellungen
  "Andere schauen mit" ein -> QR-Code mit `?raum=<Kennung>`. Zuschauer (`ZUSCHAUER` in `offline.js`)
  starten kein Python; `serverFetch` -> `zuschauerFetch` schickt jede Anfrage ueber WebRTC
  (PeerJS) an das Geraet des Gastgebers, dort beantwortet `gastgeberAntwort` sie per `serverFetch`.
- Zuschauer duerfen nur lesen: `darfZuschauer` erlaubt GET (ausser `/api/wartung...`) und die
  reinen Rechen-POSTs in `ZUSCHAUER_POST`. Geprueft wird beim Zuschauer UND beim Gastgeber.
  Neuer Endpunkt, der nur rechnet und POST ist: dort eintragen.
- `body.zuschauer` blendet Bedien-Elemente aus (Liste am Ende von `style.css`); Zuschauer fragen
  den Status nur 1x pro Sekunde ab.
- Bibliotheken liegen unveraendert in `web/vendor/` (PeerJS, qrcode-generator, beide MIT) und werden
  erst bei Bedarf geladen. Verbindungsaufbau ueber den oeffentlichen PeerJS-Dienst (braucht Internet).
- Lokal testen: eigenen Vermittler starten (npm-Paket `peer`, Port 9000) und die Seite mit
  `?signal=localhost:9000` oeffnen; der Mitschau-Link uebernimmt den Parameter.
- Vor `peer.destroy()` immer erst den eigenen Verweis loeschen: destroy() meldet zuerst
  "disconnected", ein `reconnect()` dort haelt die Kennung sonst besetzt.

## Turnier-Timer, Clock, Kasse (Web-App)
- Kern: `poker/turnier.py` (Blindstruktur, Timer, Vorlagen), `poker/clock.py`
  (Clock Call), `poker/kasse.py` (Turnier-/Cash-Buy-ins, Bilanz).
- Zeit immer als Parameter `jetzt`; Restzeit = `ende - jetzt` (nie herunterzaehlen).
  `aktualisiere(..., jetzt)` liefert faellige Ansagen {"zeit", "text", "art"}.
- Geld immer in Cent als ganze Zahl. Cash: Buy-in 10 Euro, Chips 10/25/50/100 ct.
- Auscashen: `cash_uebersicht` liefert `offen` (Namen ohne Cash-out) und `offen_cent` (Buy-ins minus
  bisherige Cash-outs = was die Offenen zusammen haben muessen; bei einem Offenen sein Soll-Betrag).
- Cash-Rebuy per Knopf beim Spieler (beliebig oft, Betrag aus dem Buy-in-Feld); Namen
  werden beim Buchen abgeglichen (`_gleicher_name`: "ben " -> "Ben"), auch im Turnier.
- Gemeinsam abrechnen (Reiter "Bilanz", Ansicht "Abrechnen"; daneben "Rangliste"): `kasse.gemeinsamer_ausgleich(abend_ids)` addiert pro
  Spieler die Ergebnisse mehrerer abgeschlossener Abende (Turnier + Cash) und rechnet daraus
  `ausgleichszahlungen`; Endpunkt `POST /api/ausgleich`. Vorschlag: alle Abende vom neuesten Datum.
  Turnier: Chips 25/100/500/1000, Startstack 3000 (Blinds durch 25 teilbar).
- Turnier-Plaetze: Ausscheiden = Anzahl noch im Spiel; spaetes Buy-in schiebt alle schon
  Ausgeschiedenen einen Platz nach hinten (nach dem Sieger kein Buy-in mehr);
  `turnier_abschliessen` prueft mit `pruefe_plaetze`, dass 1..N je genau einmal vergeben sind.
- Der Web-Server haelt Timer/Clock im Speicher und nummeriert Ansagen; die
  Web-App in `web/` fragt alle 250 ms ab. Nur das Geraet mit "Dieses Geraet steuert"
  zeigt Knoepfe und spricht (Web Speech API), Piepton per Web Audio API.

## Live-Abend (nur noch Kern + Endpunkte, keine Oberflaeche)
- `poker/tisch.py` verwaltet den Abend um `live.py` herum (live.py bleibt unveraendert):
  Spieler/Sitzordnung, Stacks, Blinds, Aussetzer, Button wandert nach jeder Hand.
- Betraege in Cent (ganze Zahlen); der Server rechnet Euro-Eingaben um.
- Rueckgaengig: vor jeder Aktion/Board-Karte wird der Zustand kopiert
  (`zwischenstaende`); `rueckgaengig` stellt ihn her und loescht die letzte
  Aktion in der DB (`letzte_aktion_loeschen`) bzw. setzt das Board zurueck.
- Abend wird in `tisch_zustand` gespeichert; eine laufende Hand geht bei Neustart
  verloren (abgeschlossen = 0, zaehlt nicht).
- Endpunkte unter `/api/abend/...`. In der Web-App gilt weiterhin:
  Bestaetigungen per zweitem Tippen (`bestaetigt`), kein `confirm()`.

## KI-Berater (nur Kern)
- `poker/berater.py`: `empfehlung(verbindung, abend)` fuer den Helden (`abend["held"]`,
  Karten in `abend["hand"]["held_karten"]`), wenn er dran ist. Nutzt `ki_bewertung`
  (Entscheidung + Equity + Pot Odds + Begruendung) mit Gegnerprofilen aus der DB.
- Fester Zufalls-Startwert pro Situation (Hand, Verlauf, Board) -> gleiche Empfehlung;
  2000 Equity-Durchlaeufe; Raise auf zahlbare Chips (Small Blind) gerundet.
- Protokoll: `berater.empfehlung` merkt sich die Empfehlung samt Situation
  (`situation_von`); handelt der Held in genau dieser Situation, schreibt
  `tisch.aktion` eine Zeile in `empfehlungen` (befolgt ja/nein); Rueckgaengig loescht sie.
- `profile.showdown_statistik`: WTSD, W$SD, Bluff-Anteil (River-Einsatz beim Showdown
  mit nur "hoechster Karte" oder verloren ohne gezeigte Karten; Untergrenze).

## Sicherung und Aufraeumen (Blatt "Einstellungen")
- `poker/wartung.py`: Sicherung per SQLite-backup in `sicherungen/` neben der DB
  (beim Serverstart und vor jedem Loeschen, die letzten 30 bleiben).
- Spieler loeschen entfernt alle Haende, in denen er spielte (komplett, auch fuer
  Mitspieler); steht er in einem Turnier/Cash Game, muss erst der Abend weg;
  Spieler am laufenden Live-Abend sind geschuetzt. Abende und abgebrochene Haende
  (ausser der laufenden) lassen sich ebenfalls loeschen.

## Spieler-Analyse (nur Kern)
- `poker/analyse.py`: Verlauf pro Abend (Datum), Gewinnkurve (aufsummierte BB),
  KI-Auswertung (Hand "befolgt", wenn jede protokollierte Entscheidung befolgt),
  Fehlentscheidungen (teuerste zuerst), teuerste Haende, Gegner mit Typ + `ANPASSUNG`-Tipps.
- Nur abgeschlossene Haende mit Ergebnis, alles in Big Blinds. Endpunkt `/api/analyse/{name}`.

## Hand-Analyse und Odds-Tisch (Reiter "Analyse" = Odds-Tisch)
- `poker/handanalyse.py`: `analysiere_hand` rechnet eine gespeicherte Hand Strasse fuer
  Strasse nach (Pot/zu callen aus den Aktionen, Blinds Platz 0/1): Equity "wirklich"
  (gegen echte Karten, nur wenn alle aktiven Gegner bekannt; ab Flop exakt ausgezaehlt),
  "zufall" und "bereich" (`schaetze_bereich`), Outs, Pot Odds + Urteil bei jeder Entscheidung.
- Fester Startwert pro Hand -> reproduzierbar. `hand_liste` = abgeschlossene Haende mit
  bekannten Karten; `odds_rechner` fuer freie Eingabe (1 Hand -> gegen Zufall).
- Endpunkte `/api/haende/{heimrunde|lerntisch}[/{hand_id}]`, `/api/odds` (ohne Oberflaeche).
- Reiter "Analyse" (`web/tischrechner.js`): 9 Plaetze um einen Tisch, antippen = dabei, Leiste mit
  Kartenraster; Plaetze ohne Karten = unbekannte Hand. `odds_verlauf(haende, board, zufalls_gegner)`
  liefert Equity Preflop/Flop/Turn/River (`equity_gemischt`: bekannte + zufaellige Haende),
  Endpunkt `POST /api/odds/verlauf`. Knoepfe am Tisch mit CSS `translate` positionieren
  (nicht `transform`, das ueberschreibt `button:active { transform: scale() }`).

## Lerntisch (nur Kern)
- `poker/lerntisch.py`: ueben mit Spielgeld gegen Bots (Blinds 10/10 ct, 10 Euro, pleite ->
  neue 10 Euro). Echte Spieler ab 20 Haenden werden nachgeahmt (`nachahmer_werte`: Typ-Bot-Werte,
  VPIP/PFR/Aggression auf ihre Statistik umgerechnet), sonst naechster Grundtyp; dazu Typ-Bots.
- Eigene Datenbank `<name>_lerntisch.db` neben der echten; Spiel nur im Speicher des Servers.
- `schritt` = eine Bot-Aktion / neue Karten / Abrechnung (Web fragt alle 600 ms);
  `held_aktion` berechnet vorher den KI-Tipp (`berater.bewerte_situation`), zeigt ihn erst
  danach und protokolliert in `empfehlungen`. Die KI kennt echte Spieler aus der Heimrunde-DB.
- Endpunkte unter `/api/lerntisch/...`.

## iPhone-Version (offline, GitHub Pages)
- Gleicher Code wie am PC: `web/offline.js` (vor `app.js` geladen) erkennt GitHub Pages
  (`*.github.io` oder `?offline`), laedt Pyodide 0.27.2 (jsDelivr) + FastAPI-Raeder (PyPI),
  holt `server.py`, `offline_bruecke.py`, `poker/*.py` (Liste `PYTHON_DATEIEN`, neue Datei
  dort eintragen - `tests/test_offline.py` prueft das) und startet die App im Browser.
- `offline_bruecke.py`: `ohne_threads()` (FastAPI ohne Threadpool), `starte()` (DB in /daten,
  `erstelle_app(..., statische_dateien=False)`), `anfrage()` ruft die App per ASGI direkt auf.
- `serverFetch` statt `fetch` in der Web-App: am PC normales fetch, auf dem iPhone die Bruecke.
- /daten liegt in IndexedDB (IDBFS, `speichernBald` nach jeder Aenderung, beim Verlassen sofort).
  `GET /api/wartung/export` = Datenbank als Datei (Knopf "Sicherung exportieren").
- `web/sw.js` (Service Worker) + `fuerOfflineMerken` legen alles Geladene in den Zwischenspeicher
  -> nach dem ersten Start ohne Internet nutzbar. `.nojekyll` noetig (sonst fehlt `__init__.py`).
- Nur ein Geraet: kein gemeinsamer Server, Daten nur auf diesem iPhone (regelmaessig exportieren).

## Simulation und Bots
- Bot = Funktion `bot(sicht, zufall) -> (grundaktion, betrag)`; die Sicht
  (`erstelle_sicht` in `poker/bots.py`) enthaelt nur, was ein Spieler sehen darf.
- `poker/simulation.py` spielt mit den Regeln aus `live.py`, speichert in
  `simulation.db` (inkl. aller Handkarten), Stacks jede Hand 100 BB.
- Zufalls-Bot: gleichverteilt ueber `erlaubte_aktionen`, Raise halber Pot/Pot/All-in.
  Equity-Bot: nur Equity gegen zufaellige Gegnerhaende, keine Profile.
- `bewerte_hand` ist die schnelle Version; `bewerte_hand_einfach` bleibt als
  Referenz und wird in den Tests an Zufallshaenden verglichen.

## KI (Baustein 5)
- `poker/bereiche.py`: Starthaende nach Chen-Formel geordnet, Bereich "beste X %".
- `poker/typen.py`: Typ-Bots felsen/station/maniac/tag mit Streuung, `misch` als
  Pruefung (nicht in den KI-Prototypen).
- `poker/ki.py`: Erkennung = naechster Prototyp (VPIP, PFR, Aggressionsanteil),
  Sicherheit = Datenlage x Trennschaerfe x Passung, unter 20 Haenden "unbekannt".
  Gegnerbereiche aus Typ + Aktionen, gemischt mit Standard je nach Sicherheit;
  Equity gegen Bereiche; Anpassungen immer mit der Sicherheit gewichtet.
- Prototypen je Tischgroesse 2-9 gemessen (`poker/messung.py`, `PROTOTYPEN_NACH_GROESSE`);
  `berechne_statistik` liefert `tischgroessen` {spieler: haende}, `prototypen_fuer` mischt
  die Prototypen danach gewichtet. Aendern sich die Typ-Bots: `python cli.py messen`.
- `abstand` erlaubt mehr Abweichung, je weniger Haende/Aktionen hinter einem Wert stehen
  (Zufallsschwankung p(1-p)/n), sonst kippen Felsen mit 3 Flop-Aktionen zum TAG.
- Duplicate-Modus: gleiche Karten, rotierte Plaetze; Unsicherheit ueber Verteilungen.

## Kartendarstellung (verbindlich)
Karte = Tupel `(rang, farbe)`, `rang` 2..14 (11 Bube, 12 Dame, 13 Koenig, 14 Ass),
`farbe` in `"Karo"`, `"Herz"`, `"Pik"`, `"Kreuz"`.

- `erzeuge_deck()` mischt nicht, gemischt wird beim Aufrufer (`random.shuffle`).
- `austeilen()` entfernt Karten mit `pop()` aus dem Deck.
- `random.seed(...)` muss fuer reproduzierbare Experimente nutzbar bleiben.

## Handbewertung
`bewerte_hand(karten)` (5-7 Karten) liefert ein Tupel `(handart, raenge...)`;
bessere Hand = groesserer Wert. Einfache Variante: alle Fuenfer-Kombinationen
(`itertools.combinations`). Optimieren erst bei Bedarf, dann gegen die einfache
Variante testen.

## Fahrplan
1. Karten, Deck, Handbewertung (erledigt)
2. Equity per Monte-Carlo, Standard 10000 Durchlaeufe (erledigt; Referenz AA vs KK ca. 82 %)
3. Spielerprofile & Statistiken (SQLite) + Live-Eingabe (`poker/live.py`) fertig
4. Spiel-Simulation mit Bots (erledigt: Zufalls-Bot, Equity-Bot, `simulation.db`)
5. KI: Spielertypen erkennen, Gegenstrategie (regelbasiert erledigt, ML spaeter)
6. Oberflaeche: CLI und Web-App (Timer, Clock, Kasse, Bilanz, Odds-Tisch)

## Befehle
- Tests: `python -m pytest`
- Demo: `python cli.py` oder `python cli.py 42` (fester Seed)
- Live-Modus: `python cli.py live` (Datenbank `heimrunde.db`)
- Simulation: `python cli.py sim 1000 zufall,equity,equity 42` (Haende, Bots, Seed),
  `--duplicate` fuer den Duplicate-Modus; Bots: zufall, equity, felsen, station,
  maniac, tag, misch, ki
- Prototypen neu messen: `python cli.py messen [haende] [seed]` (Ausgabe in `poker/ki.py` einfuegen)
- Web-App: `python server.py`, dann auf dem iPhone `http://<IP-des-PCs>:8000`
- iPhone-Version: https://kenjo50.github.io/app-/ (GitHub Pages aus `main`, Ordner /);
  lokal testen: Projektordner mit `python -m http.server` ausliefern, `web/index.html?offline`
- Entwicklungsmodus: `python server.py test.db --entwicklung` (Server startet bei
  .py-Aenderungen neu, Browser laedt bei Aenderungen in web/ selbst neu; braucht `watchfiles`)
