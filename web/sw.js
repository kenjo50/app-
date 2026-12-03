// Service Worker der iPhone-Version: merkt sich alle Dateien, damit die App
// nach dem ersten Start auch ohne Internet laeuft.
// - Pyodide und PyPI-Pakete (feste Versionen): aus dem Zwischenspeicher, sonst laden
// - eigene Dateien (index.html, app.js, poker/*.py, ...): erst Internet (fuer Updates),
//   ohne Internet aus dem Zwischenspeicher

"use strict";

const ZWISCHENSPEICHER = "heimrunde-v1";
const FESTE_QUELLEN = ["cdn.jsdelivr.net", "files.pythonhosted.org"];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  e.respondWith(FESTE_QUELLEN.includes(url.hostname) ? speicherZuerst(e.request) : internetZuerst(e.request));
});

async function speicherZuerst(anfrage) {
  const speicher = await caches.open(ZWISCHENSPEICHER);
  const gemerkt = await speicher.match(anfrage);
  if (gemerkt) return gemerkt;
  const antwort = await fetch(anfrage);
  if (antwort.ok) speicher.put(anfrage, antwort.clone());
  return antwort;
}

async function internetZuerst(anfrage) {
  const speicher = await caches.open(ZWISCHENSPEICHER);
  try {
    const antwort = await fetch(anfrage);
    if (antwort.ok) speicher.put(anfrage, antwort.clone());
    return antwort;
  } catch (fehler) {
    const gemerkt = await speicher.match(anfrage, { ignoreSearch: true });
    if (gemerkt) return gemerkt;
    throw fehler;
  }
}
