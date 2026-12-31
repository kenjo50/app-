"""Statistik ueber unsere Abende: Verlauf pro Spieler und Erfolge.

Ein "Abend" ist hier ein Datum: Turnier und Cash Game vom selben Tag zaehlen
zusammen. Es zaehlen nur abgeschlossene Turniere/Cash Games. Alles in Cent.
"""

# Erfolge: nur Kennung und Bedingung stehen hier, Titel und Text zeigt die Oberflaeche.
ERFOLGE = ["erster_gewinn", "abendsieger", "turniersieg", "serie", "grosser_abend",
           "comeback", "stammgast", "urgestein", "nachkaeufer", "gesamt_plus"]

GROSSER_ABEND_CENT = 2000     # ab 20 Euro Gewinn an einem Abend
SERIE_LAENGE = 3              # so viele Abende in Folge im Plus
NACHKAEUFE = 3                # so viele Nachkaeufe an einem Abend


def _abend_daten(verbindung):
    """Pro Datum: Ergebnis, Nachkaeufe und Turniersiege jedes Spielers.

    Rueckgabe: Liste (nach Datum sortiert) von
    {"datum", "arten": [...], "spieler": {name: {"ergebnis_cent", "nachkaeufe", "turniersiege"}}}
    """
    tage = {}
    for abend_id, art, zeitpunkt in verbindung.execute(
        "SELECT id, art, zeitpunkt FROM abende WHERE beendet = 1 ORDER BY zeitpunkt, id"
    ).fetchall():
        tag = tage.setdefault(zeitpunkt[:10], {"datum": zeitpunkt[:10], "arten": [], "spieler": {}})
        if art not in tag["arten"]:
            tag["arten"].append(art)
        for sid, name, platz in verbindung.execute(
            "SELECT s.id, s.name, a.platz FROM abend_spieler a JOIN spieler s "
            "ON a.spieler_id = s.id WHERE a.abend_id = ?", (abend_id,)
        ).fetchall():
            werte = tag["spieler"].setdefault(
                name, {"ergebnis_cent": 0, "nachkaeufe": 0, "turniersiege": 0})
            buyins = 0
            for buchungsart, betrag in verbindung.execute(
                "SELECT art, betrag_cent FROM buchungen WHERE abend_id = ? AND spieler_id = ?",
                (abend_id, sid),
            ):
                if buchungsart in ["buyin", "rebuy", "addon"]:
                    werte["ergebnis_cent"] -= betrag
                else:
                    werte["ergebnis_cent"] += betrag
                if buchungsart == "rebuy":
                    werte["nachkaeufe"] += 1
                if buchungsart == "buyin":
                    buyins += 1
            # Cash Game: jeder Buy-in nach dem ersten ist ein Nachkauf
            werte["nachkaeufe"] += max(0, buyins - 1)
            if art == "turnier" and platz == 1:
                werte["turniersiege"] += 1
    return [tage[datum] for datum in sorted(tage)]


def _laengste_serie(ergebnisse):
    """Laengste Folge von Abenden mit Gewinn."""
    beste = 0
    aktuell = 0
    for wert in ergebnisse:
        aktuell = aktuell + 1 if wert > 0 else 0
        beste = max(beste, aktuell)
    return beste


def _comebacks(ergebnisse):
    """Wie oft kam nach zwei Verlust-Abenden in Folge ein Gewinn?"""
    anzahl = 0
    for i in range(2, len(ergebnisse)):
        if ergebnisse[i - 2] < 0 and ergebnisse[i - 1] < 0 and ergebnisse[i] > 0:
            anzahl += 1
    return anzahl


def _erfolge(ergebnisse, abendsiege, turniersiege, meiste_nachkaeufe):
    """Liste {"id", "erreicht", "anzahl"} in der Reihenfolge von ERFOLGE."""
    gewinne = [e for e in ergebnisse if e > 0]
    anzahl = {
        "erster_gewinn": len(gewinne),
        "abendsieger": abendsiege,
        "turniersieg": turniersiege,
        "serie": _laengste_serie(ergebnisse) // SERIE_LAENGE,
        "grosser_abend": len([e for e in ergebnisse if e >= GROSSER_ABEND_CENT]),
        "comeback": _comebacks(ergebnisse),
        "stammgast": 1 if len(ergebnisse) >= 5 else 0,
        "urgestein": 1 if len(ergebnisse) >= 10 else 0,
        "nachkaeufer": 1 if meiste_nachkaeufe >= NACHKAEUFE else 0,
        "gesamt_plus": 1 if len(ergebnisse) >= 3 and sum(ergebnisse) > 0 else 0,
    }
    return [{"id": e, "erreicht": anzahl[e] > 0, "anzahl": anzahl[e]} for e in ERFOLGE]


def abend_statistik(verbindung, tage_auswahl=None):
    """Verlauf und Erfolge aller Spieler ueber die abgeschlossenen Abende.

    tage_auswahl: None = alle Abende, sonst nur diese Daten ("2026-12-03", ...);
    eine leere Liste bedeutet: kein Abend. Kurven, Erfolge und Rangfolge werden
    dann nur aus den gewaehlten Abenden gerechnet.

    Rueckgabe: {"alle_abende": [{"datum", "arten"}]  (immer alle, fuer die Auswahl),
                "abende": [{"datum", "arten"}]       (die gewerteten),
                "spieler": [{"name", "abende", "saldo_cent", "gewinn_abende", "bester_cent",
                             "schlechtester_cent", "abendsiege", "turniersiege",
                             "verlauf": [{"datum", "ergebnis_cent", "summe_cent"}],
                             "kurve": [summe_cent oder None je Abend],
                             "erfolge": [{"id", "erreicht", "anzahl"}]}]}
    "kurve" hat einen Wert pro Eintrag in "abende": der aufsummierte Stand nach diesem
    Abend (None, solange der Spieler noch nie dabei war). Bester Saldo zuerst.
    """
    alle_tage = _abend_daten(verbindung)
    tage = alle_tage
    if tage_auswahl is not None:
        tage = [tag for tag in alle_tage if tag["datum"] in set(tage_auswahl)]
    namen = []
    for tag in tage:
        for name in tag["spieler"]:
            if name not in namen:
                namen.append(name)

    spieler = []
    for name in namen:
        verlauf = []
        kurve = []
        summe = 0
        abendsiege = 0
        turniersiege = 0
        meiste_nachkaeufe = 0
        dabei = False
        for tag in tage:
            werte = tag["spieler"].get(name)
            if werte is not None:
                dabei = True
                summe += werte["ergebnis_cent"]
                verlauf.append({"datum": tag["datum"], "ergebnis_cent": werte["ergebnis_cent"],
                                "summe_cent": summe})
                bestes = max(w["ergebnis_cent"] for w in tag["spieler"].values())
                if werte["ergebnis_cent"] == bestes and bestes > 0:
                    abendsiege += 1
                turniersiege += werte["turniersiege"]
                meiste_nachkaeufe = max(meiste_nachkaeufe, werte["nachkaeufe"])
            kurve.append(summe if dabei else None)
        ergebnisse = [v["ergebnis_cent"] for v in verlauf]
        spieler.append({
            "name": name,
            "abende": len(verlauf),
            "saldo_cent": summe,
            "gewinn_abende": len([e for e in ergebnisse if e > 0]),
            "bester_cent": max(ergebnisse),
            "schlechtester_cent": min(ergebnisse),
            "abendsiege": abendsiege,
            "turniersiege": turniersiege,
            "verlauf": verlauf,
            "kurve": kurve,
            "erfolge": _erfolge(ergebnisse, abendsiege, turniersiege, meiste_nachkaeufe),
        })
    spieler.sort(key=lambda s: (-s["saldo_cent"], s["name"]))
    return {"alle_abende": [{"datum": t["datum"], "arten": t["arten"]} for t in alle_tage],
            "abende": [{"datum": t["datum"], "arten": t["arten"]} for t in tage],
            "spieler": spieler}
