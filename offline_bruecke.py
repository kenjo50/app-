"""Bruecke fuer die iPhone-Version: der Server laeuft im Browser (Pyodide).

Am PC beantwortet uvicorn die Anfragen der Web-App ueber das Netzwerk. Auf dem
iPhone gibt es kein Netzwerk zum eigenen Server: Dort laeuft derselbe Python-Code
(server.py + poker/) im Browser, und web/offline.js reicht jede Anfrage ueber
`anfrage(...)` direkt an die FastAPI-App weiter - ganz ohne Netzwerk.

Die Datenbank liegt in /daten (im Browser dauerhaft in IndexedDB gespeichert).
"""

import asyncio
import os

DATEN_ORDNER = "/daten"


def ohne_threads():
    """Im Browser gibt es keine Threads. FastAPI fuehrt normale (nicht-async)
    Endpunkte sonst in einem Thread aus - hier rufen wir sie einfach direkt auf."""
    import fastapi.dependencies.utils
    import fastapi.routing
    import starlette.concurrency

    async def direkt(funktion, *argumente, **schluessel):
        return funktion(*argumente, **schluessel)

    starlette.concurrency.run_in_threadpool = direkt
    fastapi.routing.run_in_threadpool = direkt
    fastapi.dependencies.utils.run_in_threadpool = direkt


def starte(daten_ordner=DATEN_ORDNER):
    """Baut die App wie am PC, nur ohne Web-Dateien (die liefert GitHub Pages)."""
    from server import erstelle_app
    os.makedirs(daten_ordner, exist_ok=True)
    return erstelle_app(os.path.join(daten_ordner, "heimrunde.db"), statische_dateien=False)


async def anfrage(app, methode, pfad, body=""):
    """Eine Anfrage an die App, ohne Netzwerk (ASGI direkt aufgerufen).

    pfad z. B. "/api/cash/3?x=1", body: JSON-Text oder "".
    Rueckgabe: [status, content_type, inhalt als Bytes]
    """
    pfad, _, query = pfad.partition("?")
    scope = {
        "type": "http", "method": methode.upper(), "path": pfad, "raw_path": pfad.encode(),
        "query_string": query.encode(), "root_path": "", "http_version": "1.1",
        "scheme": "http", "server": ("iphone", 80), "client": ("iphone", 1),
        "headers": [(b"content-type", b"application/json")],
    }
    gesendet = False

    async def receive():
        nonlocal gesendet
        if not gesendet:
            gesendet = True
            return {"type": "http.request", "body": (body or "").encode(), "more_body": False}
        await asyncio.sleep(3600)   # die App wartet nie auf mehr

    antwort = {"status": 500, "typ": "", "teile": []}

    async def send(nachricht):
        if nachricht["type"] == "http.response.start":
            antwort["status"] = nachricht["status"]
            for name, wert in nachricht.get("headers", []):
                if name.lower() == b"content-type":
                    antwort["typ"] = wert.decode()
        elif nachricht["type"] == "http.response.body":
            antwort["teile"].append(nachricht.get("body", b""))

    await app(scope, receive, send)
    return [antwort["status"], antwort["typ"], b"".join(antwort["teile"])]
