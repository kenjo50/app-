"""Tests fuer die iPhone-Version: offline_bruecke.py und die Dateiliste in web/offline.js."""

import asyncio
import json
import re
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

import offline_bruecke
from server import erstelle_app

PROJEKT = Path(__file__).resolve().parent.parent


def frage(app, methode, pfad, daten=None):
    status, typ, inhalt = asyncio.run(
        offline_bruecke.anfrage(app, methode, pfad, json.dumps(daten) if daten is not None else ""))
    return status, typ, inhalt


def test_offline_js_kennt_alle_python_dateien():
    text = (PROJEKT / "web" / "offline.js").read_text(encoding="utf-8")
    liste = text[text.index("const PYTHON_DATEIEN"):]
    liste = liste[:liste.index("];")]
    eingetragen = set(re.findall(r'"([^"]+\.py)"', liste))
    vorhanden = {"server.py", "offline_bruecke.py"} | {
        f"poker/{datei.name}" for datei in (PROJEKT / "poker").glob("*.py")}
    assert eingetragen == vorhanden


def test_bruecke_beantwortet_anfragen(tmp_path):
    app = offline_bruecke.starte(str(tmp_path))
    status, typ, inhalt = frage(app, "GET", "/api/status?nach_id=0")
    assert status == 200 and typ.startswith("application/json")
    assert "jetzt" in json.loads(inhalt)

    status, _, inhalt = frage(app, "POST", "/api/cash", {"name": "Test"})
    cash_id = json.loads(inhalt)["id"]
    frage(app, "POST", f"/api/cash/{cash_id}/buyin", {"name": "Ben", "betrag": "10"})
    _, _, inhalt = frage(app, "GET", f"/api/cash/{cash_id}")
    assert json.loads(inhalt)["spieler"][0]["summe_buyins_cent"] == 1000

    # Fehler aus dem Kern kommen als 400 mit Text an
    status, _, inhalt = frage(app, "POST", "/api/cash/999/buyin", {"name": "Ben", "betrag": "10"})
    assert status == 400 and json.loads(inhalt)["detail"]
    # Datenbank liegt im angegebenen Ordner
    assert (tmp_path / "heimrunde.db").exists()


def test_ohne_web_dateien(tmp_path):
    app = offline_bruecke.starte(str(tmp_path))
    status, _, _ = frage(app, "GET", "/index.html")
    assert status == 404


def test_export_liefert_die_datenbank(tmp_path):
    app = offline_bruecke.starte(str(tmp_path))
    frage(app, "POST", "/api/cash", {"name": "Export"})
    status, _, inhalt = frage(app, "GET", "/api/wartung/export")
    assert status == 200 and inhalt.startswith(b"SQLite format 3")


def test_export_am_pc(tmp_path):
    client = TestClient(erstelle_app(str(tmp_path / "pc.db")))
    antwort = client.get("/api/wartung/export")
    assert antwort.status_code == 200
    assert antwort.content.startswith(b"SQLite format 3")
    assert 'filename="pc_' in antwort.headers["content-disposition"]


def test_ohne_threads_in_eigenem_prozess(tmp_path):
    # Das Umbiegen gilt fuer den ganzen Prozess - darum in einem eigenen pruefen
    skript = (
        "import asyncio, json, offline_bruecke\n"
        "offline_bruecke.ohne_threads()\n"
        f"app = offline_bruecke.starte({str(tmp_path)!r})\n"
        "s, t, i = asyncio.run(offline_bruecke.anfrage(app, 'GET', '/api/spieler'))\n"
        "print(s, json.loads(i))\n"
    )
    ergebnis = subprocess.run([sys.executable, "-c", skript], cwd=PROJEKT,
                              capture_output=True, text=True, timeout=60)
    assert ergebnis.returncode == 0, ergebnis.stderr
    assert ergebnis.stdout.strip() == "200 {'namen': []}"
