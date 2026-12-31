// iPhone-Version (offline): Der Python-Server laeuft direkt im Browser (Pyodide).
//
// Am PC antwortet `python server.py` ueber das Netzwerk. Wird die App von GitHub
// Pages geladen (oder mit ?offline), gibt es keinen Server: Dann laedt diese Datei
// Pyodide, holt server.py und poker/*.py, startet die FastAPI-App im Browser und
// reicht jede Anfrage ueber offline_bruecke.py direkt an sie weiter.
// Die Datenbank liegt in /daten und wird in IndexedDB dauerhaft gespeichert.
//
// Wird VOR app.js geladen. app.js benutzt serverFetch statt fetch.

"use strict";

const OFFLINE = location.hostname.endsWith("github.io") ||
  new URLSearchParams(location.search).has("offline");

// Zuschauer (Mitschauen per QR-Code, siehe mitschauen.js): ?raum=<Kennung des Gastgebers>.
// Dann startet hier kein Python - alle Anfragen gehen an das Geraet des Gastgebers.
const ZUSCHAUER = new URLSearchParams(location.search).get("raum");

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
// In Pyodide enthaltene Pakete, die der Server braucht
const PYODIDE_PAKETE = ["sqlite3", "ssl", "pydantic", "pydantic_core", "typing_extensions",
  "annotated_types", "idna", "micropip"];
// Reine Python-Pakete von PyPI (feste Versionen, passend zu Pydantic 2.10 in Pyodide 0.27)
const PYPI_PAKETE = [
  "https://files.pythonhosted.org/packages/e9/44/75a9c9421471a6c4805dbf2356f7c181a29c1879239abab1ea2cc8f38b40/sniffio-1.3.1-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/a0/7a/4daaf3b6c08ad7ceffea4634ec206faeff697526421c20f07628c7372156/anyio-4.7.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/96/00/2b325970b3060c7cecebab6d295afe763365822b1306a12eeab198f74323/starlette-0.41.3-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/52/b3/7e4df40e585df024fac2f80d1a2d579c854ac37109675db2b0cc22c0bb9e/fastapi-0.115.6-py3-none-any.whl",
];
// Unser Python-Code (relativ zum Projektordner). Neue Datei in poker/? Hier eintragen!
// (tests/test_offline.py prueft, dass die Liste vollstaendig ist.)
const PYTHON_DATEIEN = [
  "server.py", "offline_bruecke.py",
  "poker/__init__.py", "poker/abrechnung.py", "poker/analyse.py", "poker/berater.py", "poker/bereiche.py",
  "poker/bewertung.py", "poker/bots.py", "poker/clock.py", "poker/deck.py", "poker/equity.py",
  "poker/handanalyse.py", "poker/kasse.py", "poker/ki.py", "poker/lerntisch.py", "poker/live.py",
  "poker/messung.py", "poker/profile.py", "poker/simulation.py", "poker/sitzplatz.py", "poker/statistik.py", "poker/tisch.py",
  "poker/turnier.py", "poker/typen.py", "poker/wartung.py",
];

let offline = null;          // {py, app, anfrage} sobald gestartet
let offlineBereit = null;    // Promise, das auf den Start wartet

function startAnzeige(text, fehler = false) {
  const el = document.getElementById("offline-start");
  if (!el) return;
  el.hidden = text === null;
  if (text !== null) {
    el.querySelector(".text").textContent = text;
    el.classList.toggle("fehler", fehler);
  }
}

function ladeSkript(url) {
  return new Promise((fertig, fehler) => {
    const skript = document.createElement("script");
    skript.src = url;
    skript.onload = fertig;
    skript.onerror = () => fehler(new Error("Konnte " + url + " nicht laden"));
    document.head.appendChild(skript);
  });
}

async function offlineStarten() {
  startAnzeige("App startet … (beim ersten Mal mit Internet, ca. 20 MB)");
  if ("serviceWorker" in navigator) {
    // Merkt sich alle Dateien, damit die App danach ohne Internet startet
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  await ladeSkript(PYODIDE_URL + "pyodide.js");
  const py = await loadPyodide({ indexURL: PYODIDE_URL });
  startAnzeige("Python-Pakete laden …");
  await py.loadPackage(PYODIDE_PAKETE);
  const micropip = py.pyimport("micropip");
  for (const url of PYPI_PAKETE) {
    await micropip.install(url, { deps: false });
  }
  micropip.destroy();

  startAnzeige("Poker-Kern laden …");
  const basis = new URL("../", location.href);
  for (const datei of PYTHON_DATEIEN) {
    const antwort = await fetch(new URL(datei, basis));
    if (!antwort.ok) throw new Error(datei + " fehlt (" + antwort.status + ")");
    const ordner = "/app/" + datei.split("/").slice(0, -1).join("/");
    py.FS.mkdirTree(ordner);
    py.FS.writeFile("/app/" + datei, await antwort.text());
  }

  // Dauerhafter Speicher fuer die Datenbank (IndexedDB), vorhandene Daten laden
  py.FS.mkdirTree("/daten");
  py.FS.mount(py.FS.filesystems.IDBFS, {}, "/daten");
  await new Promise((fertig) => py.FS.syncfs(true, fertig));

  py.runPython(`
import sys
sys.path.insert(0, "/app")
import offline_bruecke
offline_bruecke.ohne_threads()
app = offline_bruecke.starte()
`);
  offline = { py, app: py.globals.get("app"), anfrage: py.pyimport("offline_bruecke").anfrage };
  await speichernJetzt();
  startAnzeige(null);
  fuerOfflineMerken();
  return offline;
}

// Alles, was die Seite geladen hat (index.html, app.js, Pyodide, Python-Dateien, ...),
// in den Zwischenspeicher des Service Workers legen. Beim allerersten Besuch hat der
// Service Worker die Seite noch nicht unter Kontrolle und haette sonst Luecken.
async function fuerOfflineMerken() {
  if (!("caches" in window)) return;
  try {
    const seite = location.href.split("?")[0].split("#")[0];
    const adressen = new Set([seite, new URL("./", seite).href]);
    for (const eintrag of performance.getEntriesByType("resource")) {
      const url = new URL(eintrag.name);
      if (url.pathname.includes("/api/")) continue;
      if (url.origin === location.origin || url.hostname === "cdn.jsdelivr.net" ||
          url.hostname === "files.pythonhosted.org") {
        adressen.add(url.href);
      }
    }
    const speicher = await caches.open("heimrunde-v1");
    for (const adresse of adressen) {
      if (!(await speicher.match(adresse))) await speicher.add(adresse);
    }
  } catch (fehler) {
    // Nicht schlimm: beim naechsten Start mit Internet wird es nachgeholt
  }
}

// ---------------- Speichern ----------------

let speichernTimer = null;

function speichernJetzt() {
  if (!offline) return Promise.resolve();
  return new Promise((fertig) => offline.py.FS.syncfs(false, () => fertig()));
}

function speichernBald() {
  clearTimeout(speichernTimer);
  speichernTimer = setTimeout(speichernJetzt, 300);
}

// App geht in den Hintergrund (iPhone-Sperre, App-Wechsel): sofort sichern
document.addEventListener("visibilitychange", () => {
  if (document.hidden) speichernJetzt();
});

// ---------------- Anfragen ----------------

async function offlineFetch(pfad, optionen) {
  const { anfrage, app } = await offlineBereit;
  const methode = (optionen.method || "GET").toUpperCase();
  const ergebnis = await anfrage(app, methode, pfad, optionen.body || "");
  const [status, typ, inhalt] = ergebnis.toJs();
  ergebnis.destroy();
  if (methode !== "GET") speichernBald();
  return new Response(status === 204 ? null : inhalt, { status, headers: { "Content-Type": typ } });
}

// Wie fetch: am PC an den Server, auf dem iPhone an den Server im Browser
// (Zuschauer: an das Geraet des Gastgebers, siehe mitschauen.js)
function serverFetch(pfad, optionen = {}) {
  if (ZUSCHAUER) return zuschauerFetch(pfad, optionen);
  return OFFLINE ? offlineFetch(pfad, optionen) : fetch(pfad, optionen);
}

if (OFFLINE && !ZUSCHAUER) {
  offlineBereit = offlineStarten().catch((fehler) => {
    startAnzeige("Start fehlgeschlagen: " + fehler.message +
      " – beim ersten Start braucht die App Internet.", true);
    throw fehler;
  });
}
