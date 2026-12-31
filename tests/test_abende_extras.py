"""Tests fuer Sitzplatzauslosung, Abend-Statistik mit Erfolgen und Teilen/Bezahlen."""

import random

import pytest
from fastapi.testclient import TestClient

from poker import abrechnung, sitzplatz, statistik
from poker.kasse import (
    ausscheiden,
    cash_abschliessen,
    cash_buyin,
    cash_out,
    neues_cashgame,
    neues_turnier,
    turnier_abschliessen,
    turnier_buchen,
)
from poker.profile import oeffne_datenbank
from poker.wartung import abend_loeschen
from server import erstelle_app


@pytest.fixture
def db(tmp_path):
    verbindung = oeffne_datenbank(str(tmp_path / "test.db"))
    yield verbindung
    verbindung.close()


def cash_abend(db, ergebnisse, datum, nachkaeufe=None):
    """Abgeschlossenes Cash Game: jeder kauft 10 Euro, Cash-out = 10 Euro + Ergebnis."""
    c = neues_cashgame(db, zeitpunkt=datum + "T20:00:00")
    for name, cent in ergebnisse.items():
        cash_buyin(db, c, name, 1000)
        extra = (nachkaeufe or {}).get(name, 0)
        for _ in range(extra):
            cash_buyin(db, c, name, 1000)
        cash_out(db, c, name, 1000 * (1 + extra) + cent)
    cash_abschliessen(db, c)
    return c


# ---------------- Sitzplaetze ----------------


def test_lose_plaetze_verteilt_alle_genau_einmal():
    namen = ["Anna", "Ben", "Clara", "Dave", "Emil", "Finn"]
    ergebnis = sitzplatz.lose_plaetze(namen, random.Random(1))
    assert sorted(ergebnis["plaetze"]) == namen
    assert 1 <= ergebnis["geber"] <= 6
    # Gleicher Seed -> gleiche Auslosung, anderer Seed -> (hier) andere
    assert ergebnis == sitzplatz.lose_plaetze(namen, random.Random(1))
    assert ergebnis != sitzplatz.lose_plaetze(namen, random.Random(2))


def test_lose_plaetze_mit_freien_plaetzen():
    ergebnis = sitzplatz.lose_plaetze(["Anna", "Ben", "Clara"], random.Random(3))
    assert len(ergebnis["plaetze"]) == 6
    assert sorted(p for p in ergebnis["plaetze"] if p) == ["Anna", "Ben", "Clara"]
    # Der Dealer-Button liegt bei einem besetzten Platz
    assert ergebnis["plaetze"][ergebnis["geber"] - 1] is not None


def test_lose_plaetze_fehler():
    with pytest.raises(ValueError, match="mindestens 2"):
        sitzplatz.lose_plaetze(["Anna"])
    with pytest.raises(ValueError, match="nur 6"):
        sitzplatz.lose_plaetze(list("ABCDEFG"))
    with pytest.raises(ValueError, match="doppelt"):
        sitzplatz.lose_plaetze(["Anna", "Anna"])


def test_auslosen_speichert_und_nimmt_nur_spieler_im_turnier(db):
    t = neues_turnier(db, 1000)
    for name in ["Anna", "Ben", "Clara", "Dave"]:
        turnier_buchen(db, t, name, "buyin")
    assert sitzplatz.lade_plaetze(db, t) is None
    ausscheiden(db, t, "Dave")
    ergebnis = sitzplatz.auslosen(db, t, random.Random(5))
    assert sorted(p for p in ergebnis["plaetze"] if p) == ["Anna", "Ben", "Clara"]
    assert sitzplatz.lade_plaetze(db, t) == ergebnis
    abend_loeschen(db, t)
    assert sitzplatz.lade_plaetze(db, t) is None


# ---------------- Statistik ----------------


def test_statistik_verlauf_und_kurve(db):
    cash_abend(db, {"Anna": 500, "Ben": -500}, "2026-01-10")
    cash_abend(db, {"Anna": -200, "Clara": 200}, "2026-01-17")
    cash_abend(db, {"Ben": 300, "Clara": -300}, "2026-01-24")
    s = statistik.abend_statistik(db)
    assert [a["datum"] for a in s["abende"]] == ["2026-01-10", "2026-01-17", "2026-01-24"]
    nach_name = {p["name"]: p for p in s["spieler"]}
    anna = nach_name["Anna"]
    assert anna["abende"] == 2 and anna["saldo_cent"] == 300
    assert anna["bester_cent"] == 500 and anna["schlechtester_cent"] == -200
    assert anna["kurve"] == [500, 300, 300]            # dritter Abend: nicht dabei, Stand bleibt
    assert nach_name["Clara"]["kurve"] == [None, 200, -100]
    assert [v["summe_cent"] for v in nach_name["Ben"]["verlauf"]] == [-500, -200]
    # Bester Saldo zuerst
    assert [p["name"] for p in s["spieler"]] == ["Anna", "Clara", "Ben"]


def test_statistik_nur_ausgewaehlte_abende(db):
    cash_abend(db, {"Anna": 500, "Ben": -500}, "2026-01-10")
    cash_abend(db, {"Anna": -200, "Clara": 200}, "2026-01-17")
    cash_abend(db, {"Ben": 300, "Clara": -300}, "2026-01-24")
    s = statistik.abend_statistik(db, ["2026-01-17", "2026-01-24"])
    # Die Auswahlliste zeigt immer alle Abende, gewertet werden nur die gewaehlten
    assert [a["datum"] for a in s["alle_abende"]] == ["2026-01-10", "2026-01-17", "2026-01-24"]
    assert [a["datum"] for a in s["abende"]] == ["2026-01-17", "2026-01-24"]
    nach_name = {p["name"]: p for p in s["spieler"]}
    assert nach_name["Anna"]["saldo_cent"] == -200 and nach_name["Anna"]["abende"] == 1
    assert nach_name["Ben"]["kurve"] == [None, 300]
    assert nach_name["Anna"]["erfolge"][0]["erreicht"] is False   # ihr Gewinn-Abend zaehlt nicht
    # Kein Abend gewaehlt -> keine Spieler, aber die Auswahlliste bleibt
    leer = statistik.abend_statistik(db, [])
    assert leer["abende"] == [] and leer["spieler"] == [] and len(leer["alle_abende"]) == 3
    assert statistik.abend_statistik(db, None) == statistik.abend_statistik(
        db, ["2026-01-10", "2026-01-17", "2026-01-24"])


def test_statistik_turnier_und_cash_am_selben_tag_zaehlen_zusammen(db):
    t = neues_turnier(db, 1000, auszahlung=[100], zeitpunkt="2026-02-01T19:00:00")
    for name in ["Anna", "Ben"]:
        turnier_buchen(db, t, name, "buyin")
    ausscheiden(db, t, "Ben")          # Anna bleibt uebrig und ist damit Siegerin
    turnier_abschliessen(db, t)
    cash_abend(db, {"Anna": -300, "Ben": 300}, "2026-02-01")
    s = statistik.abend_statistik(db)
    assert len(s["abende"]) == 1 and s["abende"][0]["arten"] == ["turnier", "cash"]
    nach_name = {p["name"]: p for p in s["spieler"]}
    assert nach_name["Anna"]["saldo_cent"] == 700 and nach_name["Anna"]["turniersiege"] == 1
    assert nach_name["Ben"]["saldo_cent"] == -700


def test_statistik_erfolge(db):
    cash_abend(db, {"Anna": -500, "Ben": 500}, "2026-03-01")
    cash_abend(db, {"Anna": -500, "Ben": 500}, "2026-03-08", nachkaeufe={"Anna": 3})
    cash_abend(db, {"Anna": 2500, "Ben": -2500}, "2026-03-15", nachkaeufe={"Ben": 2})
    cash_abend(db, {"Anna": 100, "Ben": -100}, "2026-03-22")
    cash_abend(db, {"Anna": 100, "Ben": -100}, "2026-03-29")
    s = statistik.abend_statistik(db)
    anna = {e["id"]: e for e in s["spieler"][0]["erfolge"]}
    assert s["spieler"][0]["name"] == "Anna"
    assert [e["id"] for e in s["spieler"][0]["erfolge"]] == statistik.ERFOLGE
    assert anna["erster_gewinn"]["erreicht"] and anna["erster_gewinn"]["anzahl"] == 3
    assert anna["abendsieger"]["anzahl"] == 3
    assert anna["serie"]["erreicht"] and anna["comeback"]["anzahl"] == 1
    assert anna["grosser_abend"]["erreicht"] and anna["stammgast"]["erreicht"]
    assert anna["nachkaeufer"]["erreicht"] and anna["gesamt_plus"]["erreicht"]
    assert not anna["urgestein"]["erreicht"] and not anna["turniersieg"]["erreicht"]
    ben = {e["id"]: e for e in s["spieler"][1]["erfolge"]}
    assert not ben["serie"]["erreicht"] and not ben["gesamt_plus"]["erreicht"]


def test_statistik_ohne_abende(db):
    assert statistik.abend_statistik(db) == {"alle_abende": [], "abende": [], "spieler": []}


# ---------------- Teilen und Bezahlen ----------------


def test_paypal_name_bereinigen():
    assert abrechnung.bereinige_paypal(" https://www.paypal.me/AnnaM/ ") == "AnnaM"
    assert abrechnung.bereinige_paypal("paypal.me/AnnaM") == "AnnaM"
    assert abrechnung.bereinige_paypal("@AnnaM") == "AnnaM"
    assert abrechnung.bereinige_paypal("  ") is None
    with pytest.raises(ValueError):
        abrechnung.bereinige_paypal("anna m")
    assert abrechnung.paypal_link("AnnaM", 1305) == "https://paypal.me/AnnaM/13.05EUR"


def test_abrechnung_status_und_paypal(db):
    c = cash_abend(db, {"Anna": 800, "Ben": -500, "Clara": -300}, "2026-04-01")
    a = abrechnung.abrechnung(db, [c])
    assert a["offen_cent"] == 800 and a["bezahlt_cent"] == 0
    assert all(not z["bezahlt"] and z["paypal_link"] is None for z in a["ausgleich"]["zahlungen"])

    assert abrechnung.setze_paypal(db, "Anna", "paypal.me/AnnaM") == "AnnaM"
    a = abrechnung.setze_bezahlt(db, [c], "Ben", "Anna", 500, True)
    assert a["offen_cent"] == 300 and a["bezahlt_cent"] == 500
    ben = [z for z in a["ausgleich"]["zahlungen"] if z["von"] == "Ben"][0]
    assert ben["bezahlt"] and ben["paypal_link"] == "https://paypal.me/AnnaM/5.00EUR"
    assert a["paypal"] == {"Anna": "AnnaM", "Ben": None, "Clara": None}

    # wieder auf offen stellen
    a = abrechnung.setze_bezahlt(db, [c], "Ben", "Anna", 500, False)
    assert a["offen_cent"] == 800
    # Zahlung, die es in der Abrechnung nicht gibt
    with pytest.raises(ValueError, match="gehoert nicht"):
        abrechnung.setze_bezahlt(db, [c], "Ben", "Anna", 999, True)
    with pytest.raises(ValueError, match="gibt es nicht"):
        abrechnung.setze_paypal(db, "Niemand", "x")
    # PayPal-Namen wieder loeschen
    assert abrechnung.setze_paypal(db, "Anna", "") is None


def test_status_gilt_nur_fuer_genau_diese_abrechnung(db):
    c1 = cash_abend(db, {"Anna": 500, "Ben": -500}, "2026-05-01")
    c2 = cash_abend(db, {"Anna": 500, "Ben": -500}, "2026-05-01")
    abrechnung.setze_bezahlt(db, [c1], "Ben", "Anna", 500, True)
    assert abrechnung.abrechnung(db, [c1])["offen_cent"] == 0
    assert abrechnung.abrechnung(db, [c2])["offen_cent"] == 500
    assert abrechnung.abrechnung(db, [c1, c2])["offen_cent"] == 1000


def test_endpunkte(tmp_path):
    client = TestClient(erstelle_app(str(tmp_path / "web.db")))
    cid = client.post("/api/cash", json={"name": "Test"}).json()["id"]
    for name, aus in [("Anna", "15"), ("Ben", "5")]:
        client.post(f"/api/cash/{cid}/buyin", json={"name": name, "betrag": "10"})
        client.post(f"/api/cash/{cid}/cashout", json={"name": name, "betrag": aus})

    assert client.get(f"/api/sitzplaetze/{cid}").json() == {"auslosung": None}
    auslosung = client.post(f"/api/sitzplaetze/{cid}").json()["auslosung"]
    assert sorted(p for p in auslosung["plaetze"] if p) == ["Anna", "Ben"]
    assert client.get(f"/api/sitzplaetze/{cid}").json()["auslosung"] == auslosung

    client.post(f"/api/cash/{cid}/abschliessen")
    assert client.post("/api/paypal", json={"name": "Anna", "paypal": "@AnnaM"}).json() == {"paypal": "AnnaM"}
    a = client.post("/api/ausgleich", json={"abende": [cid]}).json()
    assert a["ausgleich"]["zahlungen"] == [{
        "von": "Ben", "an": "Anna", "betrag_cent": 500, "bezahlt": False,
        "paypal": "AnnaM", "paypal_link": "https://paypal.me/AnnaM/5.00EUR"}]
    a = client.post("/api/ausgleich/bezahlt", json={
        "abende": [cid], "von": "Ben", "an": "Anna", "betrag_cent": 500, "bezahlt": True}).json()
    assert a["ausgleich"]["zahlungen"][0]["bezahlt"] and a["offen_cent"] == 0
    antwort = client.post("/api/paypal", json={"name": "Anna", "paypal": "nicht erlaubt!"})
    assert antwort.status_code == 400

    s = client.get("/api/statistik").json()
    assert s["spieler"][0]["name"] == "Anna" and s["spieler"][0]["saldo_cent"] == 500
