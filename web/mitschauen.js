// Mitschauen (Live-Sync): andere Handys sehen die App des Gastgebers, ohne etwas aendern zu koennen.
//
// Der Gastgeber schaltet in den Einstellungen "Mitschauen" ein und zeigt einen QR-Code.
// Der Code enthaelt die Adresse der App mit ?raum=<Kennung>. Wer ihn scannt, oeffnet die
// App als Zuschauer: Dort laeuft kein Python und kein Server - jede Anfrage der Web-App
// geht ueber eine direkte Verbindung (WebRTC, Bibliothek PeerJS) an das Geraet des
// Gastgebers, das sie beantwortet. Erlaubt ist nur Lesen (siehe darfZuschauer).
// Zum Verbindungsaufbau wird der oeffentliche Vermittlungsdienst von PeerJS benutzt.
//
// Wird nach offline.js und VOR app.js geladen (serverFetch ruft zuschauerFetch auf).

"use strict";

const RAUM_VORSILBE = "heimrunde-";
const ANTWORT_WARTEZEIT_MS = 8000;

function mitschauenSpeicher(schluessel, wert) {
  // wie speicher() in app.js (das hier noch nicht geladen ist)
  try {
    if (wert === undefined) return localStorage.getItem(schluessel);
    localStorage.setItem(schluessel, wert);
  } catch (e) { /* egal */ }
  return null;
}

// Nur fuer Tests am PC: ?signal=localhost:9000 benutzt einen eigenen Vermittlungsdienst
function peerOptionen() {
  const signal = new URLSearchParams(location.search).get("signal");
  if (!signal) return {};
  const [host, port] = signal.split(":");
  return { host, port: Number(port), path: "/", secure: false };
}

async function ladePeerBibliothek() {
  if (!window.Peer) await ladeSkript("vendor/peerjs.min.js");   // ladeSkript: offline.js
}

// ---------------- Was Zuschauer duerfen ----------------

// Reine Rechen-Anfragen, die nichts speichern
const ZUSCHAUER_POST = ["/api/ausgleich", "/api/odds", "/api/odds/verlauf", "/api/chipwert"];

function darfZuschauer(methode, pfad) {
  const ohneFrage = pfad.split("?")[0];
  if (!ohneFrage.startsWith("/api/")) return false;
  if (ohneFrage.startsWith("/api/wartung")) return false;       // Sicherung/Loeschen: nur Gastgeber
  if (methode === "GET") return true;
  return methode === "POST" && ZUSCHAUER_POST.includes(ohneFrage);
}

// ---------------- Zuschauer ----------------

let zuschauerKanal = null;          // offene Verbindung zum Gastgeber
let zuschauerWartend = new Map();   // Anfrage-Nummer -> Funktion, die die Antwort annimmt
let zuschauerNummer = 0;
let zuschauerBereit = null;         // Promise: erste Verbindung steht

function zuschauerVerbinden() {
  startAnzeige("Verbinde mit dem Gastgeber …");                  // startAnzeige: offline.js
  let ersteVerbindung;
  zuschauerBereit = new Promise((fertig) => (ersteVerbindung = fertig));
  const zuSpaet = setTimeout(() => {
    if (!zuschauerKanal) {
      startAnzeige("Der Gastgeber ist nicht erreichbar. Ist seine App offen und „Mitschauen“ " +
        "eingeschaltet? Beide Geräte brauchen Internet.", true);
    }
  }, 15000);

  ladePeerBibliothek().then(() => {
    const peer = new Peer(peerOptionen());
    let versuch = null;             // Verbindungsversuch, der gerade laeuft
    const verbinde = () => {
      if (zuschauerKanal || peer.disconnected) return;
      if (versuch) versuch.close();
      const kanal = peer.connect(RAUM_VORSILBE + ZUSCHAUER, { reliable: true });
      versuch = kanal;
      kanal.on("open", () => {
        zuschauerKanal = kanal;
        clearTimeout(zuSpaet);
        startAnzeige(null);
        ersteVerbindung();
      });
      kanal.on("data", (antwort) => {
        const annehmen = zuschauerWartend.get(antwort.id);
        if (annehmen) annehmen(antwort);
      });
      kanal.on("close", () => {
        // Gastgeber weg (App geschlossen, Netz weg): anzeigen, der Takt unten verbindet neu
        if (zuschauerKanal !== kanal) return;
        zuschauerKanal = null;
        startAnzeige("Verbindung zum Gastgeber verloren – verbinde neu …");
      });
    };
    peer.on("open", verbinde);
    peer.on("disconnected", () => peer.reconnect());
    peer.on("error", () => { /* z. B. Gastgeber (noch) nicht da: der Takt versucht es wieder */ });
    // Solange keine Verbindung steht, alle 8 Sekunden einen neuen Versuch starten
    setInterval(verbinde, 8000);
  }).catch(() => startAnzeige("Mitschauen konnte nicht geladen werden (kein Internet?).", true));
}

// Wie fetch, aber die Antwort kommt vom Geraet des Gastgebers
async function zuschauerFetch(pfad, optionen = {}) {
  const methode = (optionen.method || "GET").toUpperCase();
  if (!darfZuschauer(methode, pfad)) {
    return new Response(JSON.stringify({ detail: "Nur der Gastgeber kann das ändern" }),
      { status: 403, headers: { "Content-Type": "application/json" } });
  }
  await zuschauerBereit;
  if (!zuschauerKanal) throw new Error("Keine Verbindung zum Gastgeber");
  const id = ++zuschauerNummer;
  const antwort = await new Promise((fertig, fehler) => {
    const uhr = setTimeout(() => {
      zuschauerWartend.delete(id);
      fehler(new Error("Der Gastgeber antwortet nicht"));
    }, ANTWORT_WARTEZEIT_MS);
    zuschauerWartend.set(id, (daten) => {
      clearTimeout(uhr);
      zuschauerWartend.delete(id);
      fertig(daten);
    });
    zuschauerKanal.send({ id, methode, pfad, body: optionen.body || "" });
  });
  return new Response(antwort.text, { status: antwort.status, headers: { "Content-Type": "application/json" } });
}

if (ZUSCHAUER) {
  document.body.classList.add("zuschauer");
  zuschauerVerbinden();
}

// ---------------- Gastgeber ----------------

let gastgeber = null;               // {peer, kanaele: Set, bereit: bool, fehler: Text|null}

function raumKennung() {
  // Einmal ausgewuerfelt und gemerkt, damit der QR-Code nach einem Neustart derselbe bleibt
  let kennung = mitschauenSpeicher("raum");
  if (!kennung) {
    const zeichen = "abcdefghjkmnpqrstuvwxyz23456789";
    const zufall = crypto.getRandomValues(new Uint8Array(12));
    kennung = [...zufall].map((z) => zeichen[z % zeichen.length]).join("");
    mitschauenSpeicher("raum", kennung);
  }
  return kennung;
}

function mitschauLink() {
  const adresse = new URL(location.href.split("?")[0].split("#")[0]);
  adresse.searchParams.set("raum", raumKennung());
  const signal = new URLSearchParams(location.search).get("signal");
  if (signal) adresse.searchParams.set("signal", signal);
  return adresse.href;
}

async function gastgeberAntwort(anfrage) {
  // Anfrage eines Zuschauers wie eine eigene an den (eingebauten) Server stellen
  if (!darfZuschauer(anfrage.methode, anfrage.pfad)) {
    return { id: anfrage.id, status: 403, text: JSON.stringify({ detail: "Nur der Gastgeber kann das ändern" }) };
  }
  try {
    const optionen = { method: anfrage.methode, headers: {} };
    if (anfrage.body) {
      optionen.headers["Content-Type"] = "application/json";
      optionen.body = anfrage.body;
    }
    const antwort = await serverFetch(anfrage.pfad, optionen);
    return { id: anfrage.id, status: antwort.status, text: await antwort.text() };
  } catch (fehler) {
    return { id: anfrage.id, status: 500, text: JSON.stringify({ detail: "Fehler beim Gastgeber" }) };
  }
}

async function mitschauenStarten() {
  if (gastgeber) return;
  gastgeber = { peer: null, kanaele: new Set(), bereit: false, fehler: null };
  mitschauenSpeicher("mitschauen", "1");
  zeichneMitschauen();
  try {
    await ladePeerBibliothek();
    if (!window.qrcode) await ladeSkript("vendor/qrcode.js");
  } catch (fehler) {
    gastgeber.fehler = "Konnte nicht geladen werden (kein Internet?).";
    return zeichneMitschauen();
  }
  if (!gastgeber) return;            // inzwischen wieder ausgeschaltet
  gastgeberAnmelden(gastgeber, 0);
}

// Meldet dieses Geraet unter der Raum-Kennung beim Vermittlungsdienst an.
// versuche: Kurz nach dem Abschalten ist die Kennung dort manchmal noch belegt.
function gastgeberAnmelden(meins, versuche) {
  const peer = new Peer(RAUM_VORSILBE + raumKennung(), peerOptionen());
  meins.peer = peer;
  peer.on("open", () => {
    if (gastgeber !== meins) return;
    meins.bereit = true;
    meins.fehler = null;
    zeichneMitschauen();
  });
  peer.on("connection", (kanal) => {
    kanal.on("open", () => { meins.kanaele.add(kanal); zeichneMitschauen(); });
    kanal.on("close", () => { meins.kanaele.delete(kanal); zeichneMitschauen(); });
    kanal.on("data", async (anfrage) => kanal.send(await gastgeberAntwort(anfrage)));
  });
  // Verbindung zum Vermittlungsdienst weg (z. B. Handy war gesperrt): wieder anmelden
  // (Nicht, wenn wir selbst abgeschaltet haben: destroy() meldet zuerst "disconnected" -
  // ein reconnect() wuerde die Kennung dann weiter besetzt halten.)
  peer.on("disconnected", () => {
    if (gastgeber === meins && meins.peer === peer && !peer.destroyed) peer.reconnect();
  });
  peer.on("error", (fehler) => {
    if (gastgeber !== meins || fehler.type === "peer-unavailable") return;
    if (fehler.type === "unavailable-id" && versuche < 5) {
      meins.peer = null;             // vor destroy(), siehe "disconnected" oben
      peer.destroy();
      setTimeout(() => { if (gastgeber === meins) gastgeberAnmelden(meins, versuche + 1); }, 2000);
      return;
    }
    gastgeber.fehler = fehler.type === "unavailable-id"
      ? "Mitschauen läuft schon auf einem anderen Gerät oder Tab."
      : "Keine Verbindung zum Vermittlungsdienst (Internet?).";
    zeichneMitschauen();
  });
}

function mitschauenBeenden() {
  mitschauenSpeicher("mitschauen", "0");
  const peer = gastgeber && gastgeber.peer;
  gastgeber = null;                  // vor destroy(), siehe "disconnected" in gastgeberAnmelden
  if (peer) peer.destroy();
  zeichneMitschauen();
}

function zeichneMitschauen() {
  const schalter = document.getElementById("mitschauen-an");
  const ziel = document.getElementById("mitschauen-inhalt");
  if (!schalter || !ziel) return;
  schalter.checked = !!gastgeber;
  if (!gastgeber) {
    ziel.innerHTML = "";
    return;
  }
  if (gastgeber.fehler) {
    ziel.innerHTML = `<div class="kontrolle fehler">${gastgeber.fehler}</div>`;
    return;
  }
  if (!gastgeber.bereit) {
    ziel.innerHTML = '<div class="kontrolle">Wird gestartet …</div>';
    return;
  }
  const link = mitschauLink();
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  const n = gastgeber.kanaele.size;
  ziel.innerHTML = `<div class="karte-flaeche qr-karte">
      <img src="${qr.createDataURL(6, 12)}" alt="QR-Code zum Mitschauen">
      <div class="kontrolle ${n ? "ok" : ""}">${n === 0 ? "Noch niemand verbunden"
        : n === 1 ? "1 Gerät schaut mit" : n + " Geräte schauen mit"}</div>
      <button id="mitschauen-teilen" class="gross">Link teilen</button>
    </div>`;
  document.getElementById("mitschauen-teilen").onclick = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: "Poker-Heimrunde mitschauen", url: link }); } catch (e) { /* abgebrochen */ }
    } else {
      await navigator.clipboard.writeText(link);
      meldung("Link kopiert", true);                               // meldung: app.js
    }
  };
}

// Wird von starteApp() (app.js) aufgerufen
function mitschauenEinrichten() {
  const schalter = document.getElementById("mitschauen-an");
  schalter.addEventListener("change", () => (schalter.checked ? mitschauenStarten() : mitschauenBeenden()));
  // War Mitschauen beim letzten Mal an, laeuft es nach einem Neustart der App weiter
  if (!ZUSCHAUER && mitschauenSpeicher("mitschauen") === "1") mitschauenStarten();
}
