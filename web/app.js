// Web-App fuer Turnier-Timer, Clock und Kasse.
// Die Logik liegt im Python-Kern; hier wird nur angezeigt, bedient und vorgelesen.

"use strict";

// ---------------- Hilfen ----------------

const $ = (id) => document.getElementById(id);

function esc(text) {
  // Namen sicher ins HTML einsetzen
  return String(text).replace(/[&<>"']/g, (z) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[z]);
}

const euroFormat = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
function euro(cent) {
  return euroFormat.format(cent / 100);
}
function euroVorzeichen(cent) {
  const text = euro(cent);
  return cent > 0 ? "+" + text : text;
}

function zeitText(sekunden) {
  // 754 -> "12:34", 3754 -> "1:02:34"
  const s = Math.max(0, Math.ceil(sekunden));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${rest}`;
  return `${String(m).padStart(2, "0")}:${rest}`;
}

function uhrzeit(iso) {
  return iso ? iso.slice(11, 16) : "";
}

let meldungTimer = null;
function meldung(text, gut = false) {
  const el = $("meldung");
  el.textContent = text;
  el.classList.toggle("gut", gut);
  el.hidden = false;
  clearTimeout(meldungTimer);
  meldungTimer = setTimeout(() => (el.hidden = true), 3500);
}

// Bestaetigung per zweitem Tippen statt confirm()-Fenster:
// confirm() ist auf dem iPhone unzuverlaessig (vor allem als Homescreen-App).
// 1. Tippen: Knopf wird rot und fragt "Sicher?", 2. Tippen (innerhalb 3 s): los.
function bestaetigt(knopf, frage = "Sicher?") {
  if (knopf.dataset.sicher === "1") {
    zuruecksetzen(knopf);
    return true;
  }
  knopf.dataset.sicher = "1";
  knopf.dataset.alterText = knopf.textContent;
  knopf.textContent = frage;
  knopf.classList.add("bestaetigen");
  setTimeout(() => {
    if (knopf.dataset.sicher === "1") zuruecksetzen(knopf);
  }, 3000);
  return false;
}

function zuruecksetzen(knopf) {
  knopf.textContent = knopf.dataset.alterText;
  delete knopf.dataset.sicher;
  delete knopf.dataset.alterText;
  knopf.classList.remove("bestaetigen");
}

async function api(pfad, methode = "GET", daten = undefined) {
  const optionen = { method: methode, headers: {} };
  if (daten !== undefined) {
    optionen.headers["Content-Type"] = "application/json";
    optionen.body = JSON.stringify(daten);
  }
  const antwort = await serverFetch(pfad, optionen);   // serverFetch: siehe offline.js
  const inhalt = await antwort.json().catch(() => ({}));
  if (!antwort.ok) {
    const text = typeof inhalt.detail === "string" ? inhalt.detail : "Fehler " + antwort.status;
    meldung(text);
    throw new Error(text);
  }
  return inhalt;
}

function speicher(schluessel, wert) {
  // localStorage kann im privaten Modus fehlen -> dann einfach nichts merken
  try {
    if (wert === undefined) return localStorage.getItem(schluessel);
    if (wert === null) localStorage.removeItem(schluessel);
    else localStorage.setItem(schluessel, wert);
  } catch (e) { /* egal */ }
  return null;
}

// ---------------- Ton, Sprache, Wake Lock ----------------

let audio = null;          // AudioContext fuer den Piepton
let tonAktiv = false;
let wakeLock = null;

function deutscheStimme() {
  const stimmen = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  return stimmen.find((s) => s.lang === "de-DE") ||
         stimmen.find((s) => s.lang && s.lang.startsWith("de")) || null;
}

function sprich(text) {
  if (!window.speechSynthesis || !text) return;
  // iOS haelt die Sprachausgabe manchmal still an -> wieder aufwecken
  if (speechSynthesis.paused) speechSynthesis.resume();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "de-DE";
  const stimme = deutscheStimme();
  if (stimme) u.voice = stimme;
  u.rate = 1.0;
  speechSynthesis.speak(u);
}

function piep() {
  if (!audio) return;
  // Nach Sperre/Hintergrund ist der AudioContext oft "suspended"
  if (audio.state !== "running") audio.resume();
  // Ein deutlicher, eine Sekunde langer Ton
  const osc = audio.createOscillator();
  const lautstaerke = audio.createGain();
  osc.type = "square";
  osc.frequency.value = 880;
  const t = audio.currentTime;
  lautstaerke.gain.setValueAtTime(0.0001, t);
  lautstaerke.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
  lautstaerke.gain.setValueAtTime(0.5, t + 0.9);
  lautstaerke.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
  osc.connect(lautstaerke).connect(audio.destination);
  osc.start(t);
  osc.stop(t + 1.05);
}

async function bildschirmWachHalten() {
  if (!("wakeLock" in navigator)) {
    zeigeHinweis("Dieses Gerät kann den Standby nicht automatisch verhindern (Wake Lock braucht " +
      "HTTPS). Bitte in den iPhone-Einstellungen unter Anzeige & Helligkeit → " +
      "Automatische Sperre „Nie“ wählen.");
    return;
  }
  try {
    wakeLock = await navigator.wakeLock.request("screen");
  } catch (e) {
    zeigeHinweis("Bildschirm-Sperre konnte nicht verhindert werden: " + e.message);
  }
}

function zeigeHinweis(text) {
  const el = $("hinweis");
  el.textContent = text;
  el.hidden = false;
}

// iOS: Ton und Sprache gehen erst nach einer Beruehrung. Darum dieser Knopf.
// WICHTIG: Alles, was Ton freischaltet, muss SOFORT im Klick passieren -
// ohne "await" davor. Nach einem await zaehlt es fuer iOS nicht mehr als
// Beruehrung, und die Sprachausgabe bleibt fuer immer stumm.
function tonFreischalten() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (AudioCtx && !audio) audio = new AudioCtx();
  if (audio) {
    audio.resume();  // bewusst ohne await
    // kurzer, stiller Ton schaltet die Ausgabe auf iOS frei
    const puffer = audio.createBuffer(1, 1, 22050);
    const quelle = audio.createBufferSource();
    quelle.buffer = puffer;
    quelle.connect(audio.destination);
    quelle.start(0);
  }
  tonAktiv = true;
  $("aktivieren").classList.add("an");
}

$("aktivieren").addEventListener("click", () => {
  tonFreischalten();
  sprich("Ton ist an.");
  bildschirmWachHalten();  // darf danach kommen, braucht keine Beruehrung
});

$("ton-testen").addEventListener("click", () => {
  tonFreischalten();
  sprich("Test. Eins, zwei, drei.");
  setTimeout(piep, 1800);
  zeigeAnsage("Test: Du solltest „Test, eins, zwei, drei“ und einen Piepton hören.");
});

// Jede Ansage zusaetzlich als Text anzeigen - so sieht man, ob sie ankam,
// auch wenn kein Ton zu hoeren ist.
let ansageTimer = null;
function zeigeAnsage(text) {
  const el = $("ansage");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(ansageTimer);
  ansageTimer = setTimeout(() => (el.hidden = true), 4000);
}

// Wake Lock geht verloren, wenn die Seite im Hintergrund war -> neu anfordern
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && tonAktiv && "wakeLock" in navigator) {
    bildschirmWachHalten();
  }
});

if (window.speechSynthesis) {
  speechSynthesis.onvoiceschanged = () => deutscheStimme();
}

// ---------------- Steuergeraet ----------------

function istSteuergeraet() {
  return $("steuergeraet").checked;
}

// iPhone-Version: es gibt nur dieses eine Geraet, also steuert es von Anfang an
// Zuschauer (Mitschauen) steuern nie.
$("steuergeraet").checked = !ZUSCHAUER && (speicher("steuergeraet") === "1" ||
  (OFFLINE && speicher("steuergeraet") === null));
document.body.classList.toggle("nur-anzeige", !istSteuergeraet());
$("steuergeraet").addEventListener("change", () => {
  speicher("steuergeraet", istSteuergeraet() ? "1" : "0");
  document.body.classList.toggle("nur-anzeige", !istSteuergeraet());
});

// ---------------- Reiter (Leiste unten) ----------------

const TABS = ["timer", "turnier", "cash", "bilanz", "statistik", "analyse"];
const TITEL = { timer: "Timer", turnier: "Turnier", cash: "Cash Game", bilanz: "Bilanz",
  statistik: "Statistik", analyse: "Analyse" };

function zeigeTab(name) {
  if (!TABS.includes(name)) name = "timer";
  for (const tab of TABS) {
    $("tab-" + tab).hidden = tab !== name;
  }
  document.querySelectorAll(".tableiste button").forEach((b) => {
    b.classList.toggle("aktiv", b.dataset.tab === name);
  });
  $("titel").textContent = TITEL[name];
  $("tr-leiste").hidden = true;      // Kartenauswahl gehoert nur zum Reiter "Analyse"
  speicher("tab", name);
  $("rollbereich").scrollTo(0, 0);
  if (name === "turnier") ladeTurnier();
  if (name === "cash") ladeCash();
  if (name === "bilanz") ladeBilanz();
  if (name === "statistik") ladeStatistik();           // statistik.js
  if (name === "analyse") zeichneTischrechner();       // tischrechner.js
}

document.querySelectorAll(".tableiste button").forEach((b) => {
  b.addEventListener("click", () => zeigeTab(b.dataset.tab));
});

// Umschalter mit mehreren Feldern: das angetippte Feld hervorheben
function segmentWaehlen(segment, knopf) {
  segment.querySelectorAll("button").forEach((b) => b.classList.toggle("aktiv", b === knopf));
}

// Im Reiter "Timer": Timer | Clock | Blinds
function zeigeTimerAnsicht(name) {
  if (!["timer", "clock", "blinds"].includes(name)) name = "timer";
  for (const ansicht of ["timer", "clock", "blinds"]) {
    $("ansicht-" + ansicht).hidden = ansicht !== name;
  }
  segmentWaehlen($("timer-segment"), $("timer-segment").querySelector(`[data-timer-ansicht="${name}"]`));
  speicher("timer-ansicht", name);
  if (name === "blinds" && struktur.length === 0) strukturAusVorlage();
}

$("timer-segment").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) zeigeTimerAnsicht(b.dataset.timerAnsicht);
});

// ---------------- Status vom Server ----------------

let stand = null;        // letzte Antwort von /api/status
let versatz = 0;         // Serverzeit minus eigene Zeit (Sekunden)
let letzteId = null;     // letzte Ansage, die wir schon kennen

function serverJetzt() {
  return Date.now() / 1000 + versatz;
}

let abfrageLaeuft = false;

async function holeStatus() {
  // Laeuft noch eine Abfrage, nicht noch eine starten (sonst kaemen Ansagen doppelt)
  if (abfrageLaeuft) return;
  abfrageLaeuft = true;
  try {
    const antwort = await serverFetch("/api/status?nach_id=" + (letzteId ?? 0));
    const daten = await antwort.json();
    versatz = daten.jetzt - Date.now() / 1000;
    if (letzteId === null) {
      // Beim ersten Mal: alte Ansagen nicht nachholen
      letzteId = daten.letzte_id;
    } else {
      for (const ansage of daten.ansagen) {
        spieleAnsage(ansage, daten.jetzt);
        letzteId = Math.max(letzteId, ansage.id);
      }
    }
    const strukturNeu = !stand || stand.vorlage !== daten.vorlage;
    stand = daten;
    if (strukturNeu) zeigeTimerKopf();
  } catch (e) {
    // Server kurz nicht erreichbar: beim naechsten Mal wieder versuchen
  } finally {
    abfrageLaeuft = false;
  }
}

function spieleAnsage(ansage, jetzt) {
  // Ansagen, die laenger als 5 Sekunden her sind (z. B. Handy war im
  // Hintergrund), werden nicht mehr vorgelesen.
  if (jetzt - ansage.zeit > 5) return;
  const text = ansage.art === "piep" ? "Zeit ist um!" : ansage.text;
  // Text immer anzeigen; sprechen nur, wenn auf diesem Geraet der Ton an ist.
  // (Jedes Geraet mit "Ton an" spricht - am besten nur eines einschalten.)
  zeigeAnsage(tonAktiv ? text : text + "  (Ton aus – oben den Lautsprecher antippen)");
  if (!tonAktiv) return;
  if (ansage.art === "piep") piep();
  else sprich(ansage.text);
}

// Status regelmaessig holen; 4x pro Sekunde, damit "3, 2, 1" puenktlich kommt
// (Zuschauer fragen ueber das Handy des Gastgebers und darum nur einmal pro Sekunde;
// die Restzeit laeuft trotzdem fluessig, weil sie aus der Endzeit berechnet wird.)
setInterval(holeStatus, ZUSCHAUER ? 1000 : 250);

// ---------------- Timer-Anzeige ----------------

function levelText(lvl) {
  if (!lvl) return "–";
  if (lvl.pause) return `Pause (${lvl.minuten} Min)`;
  let text = `${lvl.small_blind} / ${lvl.big_blind}`;
  if (lvl.ante) text += ` · Ante ${lvl.ante}`;
  return text;
}

function zeigeTimerKopf() {
  const hatTimer = stand && stand.timer;
  $("timer-leer").hidden = !!hatTimer;
  $("timer-anzeige").hidden = !hatTimer;
  $("timer-vorlage-name").textContent = hatTimer ? stand.vorlage : "";
}

function zeichne() {
  if (!stand) return;
  const t = stand.timer;
  if (t) {
    const rest = t.laeuft ? t.ende - serverJetzt() : t.restzeit;
    $("zeit").textContent = zeitText(rest);
    $("zeit").classList.toggle("warnung", t.laeuft && rest <= 60);
    $("zeit").classList.toggle("angehalten", !t.laeuft);
    // Balken: wie viel vom Level schon vorbei ist
    const anteil = 1 - Math.max(0, rest) / (t.minuten * 60);
    $("fortschritt-balken").style.width = Math.min(100, Math.max(0, anteil * 100)) + "%";
    $("level-titel").textContent = t.pause ? "Pause" : `Level ${t.nummer}`;
    $("blinds").textContent = t.pause ? "Pause" : `${t.small_blind} / ${t.big_blind}`;
    $("ante").textContent = !t.pause && t.ante ? `Ante ${t.ante}` : "";
    $("naechstes").textContent = levelText(t.naechstes);
    if (t.zeit_bis_pause === null) {
      $("pause-in").textContent = t.pause ? "jetzt" : "keine mehr";
    } else {
      const bisPause = t.laeuft ? t.zeit_bis_pause - (serverJetzt() - stand.jetzt) : t.zeit_bis_pause;
      $("pause-in").textContent = zeitText(bisPause);
    }
    $("t-start").textContent = t.vorbei ? "Ende" : t.laeuft ? "Anhalten" : "Start";
  }

  const c = stand.clock;
  const clockRest = c.laeuft ? Math.max(0, c.ende - serverJetzt()) : 0;
  $("clock-banner").hidden = !c.laeuft;
  $("clock-banner-zeit").textContent = Math.ceil(clockRest);
  $("clock-zeit").textContent = c.laeuft ? Math.ceil(clockRest) : $("clock-sekunden").value;
  $("clock-zeit").classList.toggle("laeuft", c.laeuft);
}
setInterval(zeichne, 100);

async function timerAktion(aktion) {
  await api("/api/timer/" + aktion, "POST");
  await holeStatus();
}

$("t-start").addEventListener("click", () => {
  if (!stand || !stand.timer || stand.timer.vorbei) return;
  timerAktion(stand.timer.laeuft ? "pause" : "start");
});
$("t-naechstes").addEventListener("click", () => timerAktion("naechstes"));
$("t-vorheriges").addEventListener("click", () => timerAktion("vorheriges"));
$("t-plus").addEventListener("click", () => timerAktion("plus"));
$("t-minus").addEventListener("click", () => timerAktion("minus"));

async function ladeVorlagenListe() {
  const daten = await api("/api/vorlagen");
  for (const id of ["timer-vorlage", "timer-vorlage-2", "s-vorlage"]) {
    const auswahl = $(id);
    const vorher = auswahl.value;
    auswahl.innerHTML = daten.namen.map((n) => `<option>${esc(n)}</option>`).join("");
    if (daten.namen.includes(vorher)) auswahl.value = vorher;
  }
}

async function vorlageInTimer(name, knopf) {
  if (stand && stand.timer && stand.timer.laeuft &&
      !bestaetigt(knopf, "Timer läuft – sicher?")) return;
  await api("/api/timer/laden", "POST", { vorlage: name });
  await holeStatus();
  zeigeTimerKopf();
}
$("timer-vorlage-laden").addEventListener("click",
  () => vorlageInTimer($("timer-vorlage").value, $("timer-vorlage-laden")));
$("timer-vorlage-laden-2").addEventListener("click",
  () => vorlageInTimer($("timer-vorlage-2").value, $("timer-vorlage-laden-2")));

// ---------------- Clock ----------------

$("clock-dauer").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  $("clock-sekunden").value = b.dataset.sekunden;
  segmentWaehlen($("clock-dauer"), b);
});
$("clock-sekunden").addEventListener("input", () => {
  // Eigene Dauer getippt: passt sie zu einem der drei Felder, dieses hervorheben
  const passend = $("clock-dauer").querySelector(`[data-sekunden="${$("clock-sekunden").value}"]`);
  segmentWaehlen($("clock-dauer"), passend);
});
$("clock-start").addEventListener("click", async () => {
  await api("/api/clock/start", "POST", { sekunden: Number($("clock-sekunden").value) });
  await holeStatus();
});
async function clockStopp() {
  await api("/api/clock/stop", "POST");
  await holeStatus();
}
$("clock-stopp").addEventListener("click", clockStopp);
$("clock-banner-stopp").addEventListener("click", clockStopp);

// ---------------- Blindstruktur bearbeiten ----------------

let struktur = [];

function zeichneStruktur() {
  let nummer = 0;
  const zeilen = struktur.map((lvl, i) => {
    if (lvl.pause) {
      return `<tr class="pause"><td></td><td colspan="3">Pause</td>
        <td><input data-i="${i}" data-feld="minuten" type="number" inputmode="numeric" value="${lvl.minuten}"></td>
        <td><button data-weg="${i}" aria-label="Entfernen">✕</button></td></tr>`;
    }
    nummer += 1;
    const feld = (name) =>
      `<td><input data-i="${i}" data-feld="${name}" type="number" inputmode="numeric" value="${lvl[name] ?? 0}"></td>`;
    return `<tr><td class="leise">${nummer}</td>${feld("small_blind")}${feld("big_blind")}${feld("ante")}${feld("minuten")}
      <td><button data-weg="${i}" aria-label="Entfernen">✕</button></td></tr>`;
  });
  $("s-tabelle").querySelector("tbody").innerHTML = zeilen.join("");
}

$("s-tabelle").addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.i === undefined) return;
  struktur[Number(el.dataset.i)][el.dataset.feld] = Number(el.value);
});
$("s-tabelle").addEventListener("click", (e) => {
  const weg = e.target.dataset.weg;
  if (weg === undefined) return;
  struktur.splice(Number(weg), 1);
  zeichneStruktur();
});

$("s-plus-level").addEventListener("click", () => {
  // Vorschlag: letztes Spiel-Level verdoppeln
  const letzte = [...struktur].reverse().find((l) => !l.pause);
  const neu = letzte
    ? { small_blind: letzte.small_blind * 2, big_blind: letzte.big_blind * 2,
        ante: letzte.ante * 2, minuten: letzte.minuten }
    : { small_blind: 25, big_blind: 50, ante: 0, minuten: 15 };
  struktur.push(neu);
  zeichneStruktur();
});
$("s-plus-pause").addEventListener("click", () => {
  struktur.push({ pause: true, minuten: 10 });
  zeichneStruktur();
});

async function strukturAusVorlage() {
  await ladeVorlagenListe();
  const name = $("s-vorlage").value;
  if (!name) return;
  const daten = await api("/api/vorlagen/" + encodeURIComponent(name));
  struktur = daten.levels;
  $("s-name").value = name;
  zeichneStruktur();
}
$("s-laden").addEventListener("click", strukturAusVorlage);

$("s-speichern").addEventListener("click", async () => {
  await api("/api/vorlagen", "POST", { name: $("s-name").value, levels: struktur });
  await ladeVorlagenListe();
  meldung("Vorlage gespeichert", true);
});
$("s-loeschen").addEventListener("click", async () => {
  const name = $("s-vorlage").value;
  if (!bestaetigt($("s-loeschen"), "Sicher?")) return;
  await api("/api/vorlagen/" + encodeURIComponent(name), "DELETE");
  await ladeVorlagenListe();
});
$("s-verwenden").addEventListener("click", async () => {
  if (stand && stand.timer && stand.timer.laeuft &&
      !bestaetigt($("s-verwenden"), "Timer läuft – wirklich ersetzen?")) return;
  await api("/api/timer/laden", "POST", { levels: struktur, name: $("s-name").value || "Eigene Struktur" });
  await holeStatus();
  zeigeTimerKopf();
  zeigeTimerAnsicht("timer");
});

// ---------------- Gemeinsames fuer Turnier und Cash Game ----------------

function datumText(zeitpunkt) {
  // "2026-12-03T20:15:00" -> "03.12.2026"
  return zeitpunkt.slice(8, 10) + "." + zeitpunkt.slice(5, 7) + "." + zeitpunkt.slice(0, 4);
}

// Bekannte Spieler als Knoepfe unter dem Namensfeld: antippen traegt den Namen ein.
// schonDabei: Namen, die an diesem Abend bereits mitspielen (werden nicht angeboten).
async function zeigeVorschlaege(ziel, feld, schonDabei) {
  const daten = await api("/api/spieler");
  const dabei = new Set(schonDabei.map((n) => n.toLowerCase()));
  const namen = daten.namen.filter((n) => !dabei.has(n.toLowerCase()));
  $(ziel).innerHTML = namen.map((n) => `<button data-vorschlag="${esc(n)}">${esc(n)}</button>`).join("");
  $(ziel).onclick = (e) => {
    const b = e.target.closest("button");
    if (b) $(feld).value = b.dataset.vorschlag;
  };
}

function prozenteLesen(text) {
  // "60/30/10" -> [60, 30, 10]
  return text.split(/[\/,; ]+/).filter((t) => t.trim() !== "").map(Number);
}

async function offeneAbende(art, ziel, beimKlick) {
  const daten = await api("/api/abende");
  const offen = daten.abende.filter((a) => a.art === art && !a.beendet);
  $(ziel).innerHTML = offen.length === 0
    ? '<div class="reihe leer">Keine offenen Abende.</div>'
    : offen.map((a) => `<div class="reihe pfeil" data-id="${a.id}">
        <div class="haupttext"><div class="name">${esc(a.name || "Ohne Name")}</div>
        <div class="klein">${datumText(a.zeitpunkt)}</div></div></div>`).join("");
  $(ziel).querySelectorAll("[data-id]").forEach((b) => {
    b.addEventListener("click", () => beimKlick(Number(b.dataset.id)));
  });
}

// Liste "Wer zahlt wem?" - fuer Cash Game, Turnier und die gemeinsame Abrechnung
function ausgleichHtml(ausgleich) {
  const zahlungen = ausgleich.zahlungen;
  let html = '<h3 class="gruppen-titel">Wer zahlt wem?</h3><div class="liste">';
  if (zahlungen.length === 0) {
    html += '<div class="reihe leer">Niemand muss etwas zahlen.</div>';
  } else {
    html += zahlungen.map((z) =>
      `<div class="reihe zahlung"><div class="haupttext"><span>${esc(z.von)}</span>
         <span class="pfeil-zeichen">zahlt an</span><span>${esc(z.an)}</span></div>
       <span class="wert">${euro(z.betrag_cent)}</span></div>`).join("");
  }
  html += "</div>";
  if (ausgleich.rest_cent > 0) {
    html += `<div class="kontrolle fehler">Den Gewinnern fehlen zusammen noch ${euro(ausgleich.rest_cent)}.</div>`;
  } else if (ausgleich.rest_cent < 0) {
    html += `<div class="kontrolle fehler">Es bleiben ${euro(-ausgleich.rest_cent)} übrig.</div>`;
  }
  return html;
}

function ergebnisSpan(cent) {
  return `<span class="wert ${cent >= 0 ? "plus" : "minus"}">${euroVorzeichen(cent)}</span>`;
}

// ---------------- Turnier-Kasse ----------------

function turnierId() {
  const id = speicher("turnier_id");
  return id ? Number(id) : null;
}

async function ladeTurnier() {
  const id = turnierId();
  $("turnier-neu").hidden = id !== null;
  $("turnier-detail").hidden = id === null;
  if (id === null) {
    offeneAbende("turnier", "turnier-offene", (neueId) => {
      speicher("turnier_id", neueId);
      ladeTurnier();
    });
    return;
  }
  try {
    const u = await api("/api/turnier/" + id);
    zeichneTurnier(u);
    ladeSitzplaetze("tu", id, u.beendet);              // sitzplatz.js
  } catch (e) {
    speicher("turnier_id", null);
    ladeTurnier();
  }
}

function zeichneTurnier(u) {
  // Nach dem Abschliessen: wer zahlt wem? Anmelden und Aendern geht dann nicht mehr.
  $("tu-ausgleich").hidden = !u.ausgleich;
  $("tu-ausgleich").innerHTML = u.ausgleich ? ausgleichHtml(u.ausgleich) : "";
  for (const id of ["tu-anmeldung", "tu-auszahlung-form", "tu-abschliessen"]) $(id).hidden = u.beendet;
  $("tu-eintraege").textContent = u.eintraege;
  $("tu-preisgeld").textContent = euro(u.preisgeld_cent);
  $("tu-imspiel").textContent = `${u.im_spiel} / ${u.spieler_gesamt}`;
  $("tu-preise").innerHTML =
    (u.beendet ? '<span class="abgeschlossen-marke">Abgeschlossen</span> ' : "") +
    `Buy-in ${euro(u.buyin_cent)} · Rebuy ${euro(u.rebuy_cent)} · Add-on ${euro(u.addon_cent)}` +
    ` · ${u.rebuys} Rebuys, ${u.addons} Add-ons`;
  $("tu-auszahlung").innerHTML = u.auszahlung.map((p) =>
    `<div class="reihe"><span class="platz">${p.platz}.</span>
       <div class="haupttext"><div class="name">${esc(p.name || "–")}</div>
       <div class="klein">${p.prozent} % vom Preisgeld</div></div>
       <span class="wert">${euro(p.betrag_cent)}</span></div>`).join("");
  $("tu-auszahlung-neu").placeholder = u.auszahlung.map((p) => p.prozent).join("/");

  // Erst alle, die noch spielen, dann die Ausgeschiedenen nach Platz
  const sortiert = [...u.spieler].sort((a, b) => (a.platz ?? 0) - (b.platz ?? 0));
  $("tu-spieler").innerHTML = sortiert.map((s) => {
    const n = esc(s.name);
    let knoepfe;
    if (u.beendet) {
      knoepfe = ergebnisSpan(s.ausgezahlt_cent - s.eingezahlt_cent);
    } else if (s.platz === null) {
      knoepfe = `<span class="knoepfe">
        <button class="klein-knopf" data-art="rebuy" data-name="${n}">Rebuy</button>
        <button class="klein-knopf" data-art="addon" data-name="${n}">Add-on</button>
        <button class="klein-knopf gefahr" data-aus="${n}">Raus</button></span>`;
    } else if (s.platz === 1) {
      knoepfe = '<span class="wert plus">Sieger</span>';
    } else {
      knoepfe = `<span class="knoepfe">
        <button class="klein-knopf" data-art="rebuy" data-name="${n}">Rebuy</button>
        <button class="klein-knopf" data-zurueck="${n}">Zurück</button></span>`;
    }
    return `<div class="reihe ${s.platz ? "raus" : ""}">
      ${s.platz ? `<span class="platz">${s.platz}.</span>` : ""}
      <div class="haupttext"><div class="name">${n}</div>
      <div class="klein">${euro(s.eingezahlt_cent)} eingezahlt</div></div>${knoepfe}</div>`;
  }).join("") || '<div class="reihe leer">Noch keine Spieler.</div>';

  if (!u.beendet) zeigeVorschlaege("tu-vorschlaege", "tu-name", u.spieler.map((s) => s.name));
}

$("tu-spieler").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const id = turnierId();
  if (b.dataset.art) {
    zeichneTurnier(await api(`/api/turnier/${id}/buchen`, "POST", { name: b.dataset.name, art: b.dataset.art }));
    meldung(`${b.dataset.art === "rebuy" ? "Rebuy" : "Add-on"} für ${b.dataset.name}`, true);
  } else if (b.dataset.aus) {
    if (!bestaetigt(b, "Sicher?")) return;
    const name = b.dataset.aus;
    const u = await api(`/api/turnier/${id}/aus`, "POST", { name });
    zeichneTurnier(u);
    const spieler = u.spieler.find((s) => s.name === name);
    meldung(`${name} ist raus – Platz ${spieler ? spieler.platz : "?"}`, true);
  } else if (b.dataset.zurueck) {
    zeichneTurnier(await api(`/api/turnier/${id}/zurueck`, "POST", { name: b.dataset.zurueck }));
  }
});

$("tn-anlegen").addEventListener("click", async () => {
  const daten = await api("/api/turnier", "POST", {
    name: $("tn-name").value,
    buyin: $("tn-buyin").value,
    rebuy: $("tn-rebuy").value,
    addon: $("tn-addon").value,
    auszahlung: prozenteLesen($("tn-auszahlung").value),
  });
  speicher("turnier_id", daten.id);
  ladeTurnier();
});

async function turnierBuyin() {
  const name = $("tu-name").value.trim();
  if (!name) return meldung("Bitte einen Namen eingeben");
  zeichneTurnier(await api(`/api/turnier/${turnierId()}/buchen`, "POST", { name, art: "buyin" }));
  $("tu-name").value = "";
}
$("tu-buyin").addEventListener("click", turnierBuyin);
$("tu-name").addEventListener("keydown", (e) => { if (e.key === "Enter") turnierBuyin(); });

$("tu-auszahlung-aendern").addEventListener("click", async () => {
  const prozente = prozenteLesen($("tu-auszahlung-neu").value);
  zeichneTurnier(await api(`/api/turnier/${turnierId()}/auszahlung`, "POST", { auszahlung: prozente }));
  $("tu-auszahlung-neu").value = "";
});

$("tu-abschliessen").addEventListener("click", async () => {
  if (!bestaetigt($("tu-abschliessen"), "Wirklich abschließen?")) return;
  zeichneTurnier(await api(`/api/turnier/${turnierId()}/abschliessen`, "POST"));
  meldung("Turnier abgeschlossen", true);
  $("rollbereich").scrollTo(0, 0);
});

$("tu-wechseln").addEventListener("click", () => {
  speicher("turnier_id", null);
  ladeTurnier();
});

// ---------------- Cash Game ----------------

function cashId() {
  const id = speicher("cash_id");
  return id ? Number(id) : null;
}

async function ladeCash() {
  const id = cashId();
  $("cash-neu").hidden = id !== null;
  $("cash-detail").hidden = id === null;
  if (id === null) {
    offeneAbende("cash", "cash-offene", (neueId) => {
      speicher("cash_id", neueId);
      ladeCash();
    });
    return;
  }
  try {
    const u = await api("/api/cash/" + id);
    zeichneCash(u);
    ladeSitzplaetze("ca", id, u.beendet);              // sitzplatz.js
  } catch (e) {
    speicher("cash_id", null);
    ladeCash();
  }
}

const CHIPS = [[10, "10 ct"], [25, "25 ct"], [50, "50 ct"], [100, "1 €"]];

function zeichneCash(u) {
  for (const id of ["ca-anmeldung", "ca-abschliessen"]) $(id).hidden = u.beendet;
  $("ca-summe-ein").textContent = euro(u.summe_buyins_cent);
  $("ca-summe-aus").textContent = euro(u.summe_cashouts_cent);
  $("ca-anzahl").textContent = `${u.offen.length} von ${u.spieler.length}`;
  // Ist nur noch einer ohne Cash-out, steht fest, wie viel er haben muss
  const letzter = !u.beendet && u.offen.length === 1 ? u.offen[0] : null;

  $("ca-spieler").innerHTML = u.spieler.map((s, i) => {
    const n = esc(s.name);
    const buyins = s.buyins.map((b) =>
      `<div class="buchung"><span>${uhrzeit(b.zeitpunkt)}</span><span class="betrag">${euro(b.betrag_cent)}</span>
       ${u.beendet ? "" : `<button data-loeschen="${b.id}" aria-label="Buchung löschen">✕</button>`}</div>`).join("");
    const ergebnis = s.ergebnis_cent === null ? "" : ergebnisSpan(s.ergebnis_cent);
    const cashout = u.beendet
      ? `<div class="summe"><span class="klein">Cash-out</span><span class="wert">${euro(s.cashout_cent)}</span></div>`
      : `<div class="cashout">
        <input id="co-${i}" inputmode="decimal"
          placeholder="${s.name === letzter && u.offen_cent >= 0 ? "Soll: " + euro(u.offen_cent) : "Cash-out €"}"
          value="${s.cashout_cent === null ? "" : (s.cashout_cent / 100).toFixed(2).replace(".", ",")}">
        <button class="klein-knopf" data-chips="${i}">Chips</button>
        <button class="klein-knopf haupt" data-cashout="${n}" data-feld="co-${i}">Sichern</button>
      </div>
      <div class="chips" id="chips-${i}" hidden>
        ${CHIPS.map(([wert, text]) =>
          `<label>${text}<input type="number" min="0" inputmode="numeric" data-chipwert="${wert}" data-ziel="${i}"></label>`).join("")}
      </div>`;
    // Rebuy mit einem Tippen (Betrag aus dem Feld oben, Standard 10 €)
    const rebuy = u.beendet ? "" : `<button class="klein-knopf" data-rebuy="${n}">Rebuy</button>`;
    return `<div class="kasten">
      <h3><span>${n}</span>${ergebnis}</h3>
      ${buyins}
      <div class="summe"><span class="klein">Buy-ins gesamt: ${euro(s.summe_buyins_cent)}
        (${s.buyins.length}×)</span>${rebuy}</div>
      ${cashout}
    </div>`;
  }).join("") || '<div class="liste"><div class="reihe leer">Noch keine Spieler.</div></div>';

  const k = $("ca-kontrolle");
  let text;
  if (u.spieler.length === 0) {
    text = "";
  } else if (u.offen.length > 0 && u.offen_cent < 0) {
    text = `Es wurde schon ${euro(-u.offen_cent)} mehr ausgezahlt als eingezahlt – bitte die Cash-outs prüfen. ` +
      `Offen: ${u.offen.join(", ")}`;
  } else if (u.offen.length === 1) {
    text = `Nur noch ${letzter} offen – muss ${euro(u.offen_cent)} haben.`;
  } else if (u.offen.length > 1) {
    text = `Noch ${u.offen.length} Cash-outs offen: ${u.offen.join(", ")}. ` +
      `Zusammen müssen sie ${euro(u.offen_cent)} haben.`;
  } else if (u.differenz_cent !== 0) {
    text = `Differenz ${euroVorzeichen(u.differenz_cent)} – ` +
      (u.differenz_cent > 0 ? "es wurde mehr ausgezahlt als eingezahlt." : "es fehlt Geld bei den Cash-outs.");
  } else {
    text = (u.beendet ? "Abgeschlossen · " : "") + "Die Kontrollrechnung stimmt.";
  }
  k.textContent = text;
  k.hidden = text === "";
  k.className = "kontrolle " + (u.stimmt ? "ok" : u.offen.length && u.offen_cent >= 0 ? "" : "fehler");
  // Wer zahlt wem? (erst wenn alle einen Cash-out haben)
  $("ca-ausgleich").innerHTML = u.ausgleich ? ausgleichHtml(u.ausgleich) : "";

  if (!u.beendet) zeigeVorschlaege("ca-vorschlaege", "ca-name", u.spieler.map((s) => s.name));
}

$("ca-spieler").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const id = cashId();
  if (b.dataset.loeschen) {
    if (!bestaetigt(b, "Weg?")) return;
    await api("/api/buchung/" + b.dataset.loeschen, "DELETE");
    zeichneCash(await api("/api/cash/" + id));
  } else if (b.dataset.rebuy) {
    const name = b.dataset.rebuy;
    const betrag = $("ca-betrag").value;
    zeichneCash(await api(`/api/cash/${id}/buyin`, "POST", { name, betrag }));
    meldung(`Rebuy für ${name}: ${betrag} €`, true);
  } else if (b.dataset.cashout) {
    const betrag = $(b.dataset.feld).value;
    zeichneCash(await api(`/api/cash/${id}/cashout`, "POST", { name: b.dataset.cashout, betrag }));
    meldung(`Cash-out für ${b.dataset.cashout} gespeichert`, true);
  } else if (b.dataset.chips) {
    const el = $("chips-" + b.dataset.chips);
    el.hidden = !el.hidden;
  }
});

// Chips zaehlen: der Server rechnet den Wert aus, wir tragen ihn ins Feld ein
$("ca-spieler").addEventListener("input", async (e) => {
  const el = e.target;
  if (!el.dataset.chipwert) return;
  const ziel = el.dataset.ziel;
  const anzahlen = {};
  $("chips-" + ziel).querySelectorAll("input").forEach((f) => {
    anzahlen[f.dataset.chipwert] = Number(f.value || 0);
  });
  const daten = await api("/api/chipwert", "POST", anzahlen);
  $("co-" + ziel).value = (daten.cent / 100).toFixed(2).replace(".", ",");
});

$("cn-anlegen").addEventListener("click", async () => {
  const daten = await api("/api/cash", "POST", { name: $("cn-name").value });
  speicher("cash_id", daten.id);
  ladeCash();
});

async function cashBuyin() {
  const name = $("ca-name").value.trim();
  if (!name) return meldung("Bitte einen Namen eingeben");
  zeichneCash(await api(`/api/cash/${cashId()}/buyin`, "POST", { name, betrag: $("ca-betrag").value }));
  $("ca-name").value = "";
}
$("ca-buyin").addEventListener("click", cashBuyin);
$("ca-name").addEventListener("keydown", (e) => { if (e.key === "Enter") cashBuyin(); });

$("ca-abschliessen").addEventListener("click", async () => {
  const knopf = $("ca-abschliessen");
  if (knopf.dataset.sicher !== "1") {
    // Beim ersten Tippen pruefen; fehlt noch ein Cash-out, meldet der Server das direkt
    const u = await api("/api/cash/" + cashId());
    if (u.offen.length === 0) {
      const frage = u.differenz_cent !== 0
        ? `Differenz ${euroVorzeichen(u.differenz_cent)} – trotzdem?`
        : "Wirklich abschließen?";
      bestaetigt(knopf, frage);
      return;
    }
  } else {
    zuruecksetzen(knopf);
  }
  zeichneCash(await api(`/api/cash/${cashId()}/abschliessen`, "POST"));
  meldung("Cash Game abgeschlossen", true);
});

$("ca-wechseln").addEventListener("click", () => {
  speicher("cash_id", null);
  ladeCash();
});

// ---------------- Bilanz ----------------

let bilanzAnsicht = "";     // "" = Abrechnen, "rangliste" = Rangliste
let bilanzFilter = "";      // "" = alle, "turnier", "cash"

function ladeBilanz() {
  $("b-ansicht-abrechnen").hidden = bilanzAnsicht !== "";
  $("b-ansicht-rangliste").hidden = bilanzAnsicht !== "rangliste";
  return bilanzAnsicht === "" ? ladeGemeinsam() : ladeRangliste();
}

// Abende, die in der Rangliste NICHT mitzaehlen sollen (abgehakt). Leer = alle zaehlen;
// so ist ein neu abgeschlossener Abend automatisch dabei.
const rangAbgewaehlt = new Set();
let rangAbende = [];        // abgeschlossene Abende passend zum Filter (Alle/Turniere/Cash)

async function ladeRangliste() {
  const alle = (await api("/api/abende")).abende.filter((a) => a.beendet);
  rangAbende = alle.filter((a) => !bilanzFilter || a.art === bilanzFilter);
  $("b-abende").innerHTML = rangAbende.map((a) =>
    `<label class="reihe haken"><div class="haupttext"><div class="name">${esc(abendTitel(a))}</div>
       <div class="klein">${datumText(a.zeitpunkt)}</div></div>
       <input type="checkbox" data-rang-abend="${a.id}" ${rangAbgewaehlt.has(a.id) ? "" : "checked"}>
       <span class="kreis">✓</span></label>`).join("") ||
    '<div class="reihe leer">Keine abgeschlossenen Abende.</div>';
  return rechneRangliste();
}

async function rechneRangliste() {
  const gewaehlt = rangAbende.filter((a) => !rangAbgewaehlt.has(a.id));
  $("b-bezug").textContent = bezugText(gewaehlt, rangAbende.length);
  if (rangAbende.length === 0) {
    $("b-tabelle").innerHTML = '<div class="reihe leer">Noch keine abgeschlossenen Abende.</div>';
    return;
  }
  if (gewaehlt.length === 0) {
    $("b-tabelle").innerHTML = '<div class="reihe leer">Bitte mindestens einen Abend anhaken.</div>';
    return;
  }
  const daten = await api("/api/bilanz?abende=" + gewaehlt.map((a) => a.id).join(","));
  $("b-tabelle").innerHTML = daten.bilanz.map((e, i) =>
    `<div class="reihe"><span class="platz">${i + 1}.</span>
       <div class="haupttext"><div class="name">${esc(e.name)}</div>
       <div class="klein">${e.abende} ${e.abende === 1 ? "Abend" : "Abende"} · ein ${euro(e.eingezahlt_cent)}
         · aus ${euro(e.ausgezahlt_cent)}</div></div>
       ${ergebnisSpan(e.saldo_cent)}</div>`).join("") ||
    '<div class="reihe leer">Keine Buchungen an diesen Abenden.</div>';
}

// "Bezieht sich auf 3 von 5 Abenden · 01.12.2026 – 31.12.2026"
function bezugText(gewaehlt, gesamt) {
  if (gesamt === 0) return "";
  if (gewaehlt.length === 0) return `Kein Abend ausgewählt (von ${gesamt})`;
  const tage = gewaehlt.map((a) => a.zeitpunkt.slice(0, 10)).sort();
  const tag = (t) => t.split("-").reverse().join(".");
  const von = tage[0], bis = tage[tage.length - 1];
  const zeitraum = von === bis ? tag(von) : `${tag(von)} – ${tag(bis)}`;
  const anzahl = gewaehlt.length === gesamt
    ? `alle ${gesamt} ${gesamt === 1 ? "Abend" : "Abende"}`
    : `${gewaehlt.length} von ${gesamt} Abenden`;
  return `Bezieht sich auf ${anzahl} · ${zeitraum}`;
}

$("b-abende-auf").addEventListener("click", () => {
  const bereich = $("b-abende-bereich");
  bereich.hidden = !bereich.hidden;
  $("b-abende-auf").textContent = bereich.hidden ? "Abende auswählen" : "Fertig";
});
$("b-abende").addEventListener("change", (e) => {
  const id = Number(e.target.dataset.rangAbend);
  if (!id) return;
  if (e.target.checked) rangAbgewaehlt.delete(id);
  else rangAbgewaehlt.add(id);
  rechneRangliste();
});
// "Alle"/"Keine" gelten fuer die gerade gezeigten Abende (je nach Filter)
$("b-abende-alle").addEventListener("click", () => {
  rangAbende.forEach((a) => rangAbgewaehlt.delete(a.id));
  ladeRangliste();
});
$("b-abende-keine").addEventListener("click", () => {
  rangAbende.forEach((a) => rangAbgewaehlt.add(a.id));
  ladeRangliste();
});

$("b-art").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  bilanzAnsicht = b.dataset.bArt;
  segmentWaehlen($("b-art"), b);
  ladeBilanz();
});
$("b-filter").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  bilanzFilter = b.dataset.bFilter;
  segmentWaehlen($("b-filter"), b);
  ladeRangliste();
});

// ---------------- Gemeinsam abrechnen (Turnier + Cash) ----------------

let gemeinsamGewaehlt = null;   // Set der angehakten Abend-IDs (null = noch nichts gewaehlt)

function abendTitel(a) {
  const art = a.art === "turnier" ? "Turnier" : "Cash Game";
  return a.name ? `${art} „${a.name}“` : art;
}

async function ladeGemeinsam() {
  const abende = (await api("/api/abende")).abende.filter((a) => a.beendet);
  if (abende.length === 0) {
    $("g-abende").innerHTML = '<div class="reihe leer">Noch keine abgeschlossenen Abende.</div>';
    $("g-ergebnis").innerHTML = "";
    return;
  }
  // Abende, die inzwischen geloescht wurden, nicht mehr mitrechnen
  const vorhanden = new Set(abende.map((a) => a.id));
  if (gemeinsamGewaehlt !== null) {
    gemeinsamGewaehlt = new Set([...gemeinsamGewaehlt].filter((id) => vorhanden.has(id)));
  }
  if (gemeinsamGewaehlt === null || gemeinsamGewaehlt.size === 0) {
    // Vorschlag: alle Abende vom Datum des neuesten abgeschlossenen Abends
    const tag = abende[0].zeitpunkt.slice(0, 10);
    gemeinsamGewaehlt = new Set(abende.filter((a) => a.zeitpunkt.startsWith(tag)).map((a) => a.id));
  }
  $("g-abende").innerHTML = abende.slice(0, 20).map((a) =>
    `<label class="reihe haken"><div class="haupttext"><div class="name">${esc(abendTitel(a))}</div>
       <div class="klein">${datumText(a.zeitpunkt)}</div></div>
       <input type="checkbox" data-gemeinsam="${a.id}" ${gemeinsamGewaehlt.has(a.id) ? "checked" : ""}>
       <span class="kreis">✓</span></label>`).join("");
  rechneGemeinsam();
}

async function rechneGemeinsam() {
  if (gemeinsamGewaehlt.size === 0) {
    $("g-ergebnis").innerHTML = '<p class="klein fuss">Bitte mindestens einen Abend anhaken.</p>';
    return;
  }
  // Darstellung mit Bezahlt-Status, PayPal und Teilen: abrechnung.js
  zeichneAbrechnung(await api("/api/ausgleich", "POST", { abende: [...gemeinsamGewaehlt] }));
}

$("g-abende").addEventListener("change", (e) => {
  const id = Number(e.target.dataset.gemeinsam);
  if (!id) return;
  if (e.target.checked) gemeinsamGewaehlt.add(id);
  else gemeinsamGewaehlt.delete(id);
  rechneGemeinsam();
});

// ---------------- Einstellungen: Geraet, Sicherung, Aufraeumen ----------------

function einstellungenZeigen(offen) {
  $("einstellungen").hidden = !offen;
  $("schleier").hidden = !offen;
  document.body.classList.toggle("blatt-offen", offen);
  if (offen) ladeDaten();
  else zeigeTab(speicher("tab") || "timer");   // Listen neu laden, falls etwas geloescht wurde
}
$("einstellungen-auf").addEventListener("click", () => einstellungenZeigen(true));
$("einstellungen-zu").addEventListener("click", () => einstellungenZeigen(false));
$("schleier").addEventListener("click", () => einstellungenZeigen(false));

async function ladeDaten() {
  zeichneDaten(await api("/api/wartung"));
}

function zeichneDaten(w) {
  $("d-sicherungen").textContent = w.sicherungen.length
    ? `${w.sicherungen.length} Sicherung(en) vorhanden.`
    : "Noch keine Sicherung.";
  $("d-abende").innerHTML = w.abende.map((a) =>
    `<div class="reihe"><div class="haupttext">
       <div class="name">${a.art === "turnier" ? "Turnier" : "Cash Game"}${a.name ? " „" + esc(a.name) + "“" : ""}</div>
       <div class="klein">${datumText(a.zeitpunkt)}${a.beendet ? "" : " · offen"}</div></div>
     <button class="klein-knopf gefahr" data-abend-weg="${a.id}">Löschen</button></div>`
  ).join("") || '<div class="reihe leer">Keine Abende.</div>';
  $("d-spieler").innerHTML = w.spieler.map((s) =>
    `<div class="reihe"><div class="haupttext"><div class="name">${esc(s.name)}</div>
       <div class="klein" data-vorschau="${esc(s.name)}">${s.abende} ${s.abende === 1 ? "Abend" : "Abende"}${
         s.haende ? ` · ${s.haende} Hände` : ""}</div></div>
     <button class="klein-knopf gefahr" data-spieler-weg="${esc(s.name)}">Löschen</button></div>`
  ).join("") || '<div class="reihe leer">Keine Spieler.</div>';
}

// Ganze Datenbank als Datei sichern (iPhone: Teilen-Menue -> "In Dateien sichern")
$("d-export").addEventListener("click", async () => {
  const antwort = await serverFetch("/api/wartung/export");
  if (!antwort.ok) return meldung("Export fehlgeschlagen");
  const name = (antwort.headers.get("Content-Disposition") || "").match(/filename="(.+)"/)?.[1]
    || "heimrunde.db";
  const datei = new File([await antwort.blob()], name, { type: "application/octet-stream" });
  if (navigator.canShare && navigator.canShare({ files: [datei] })) {
    try {
      await navigator.share({ files: [datei], title: name });
      return;
    } catch (e) {
      if (e.name === "AbortError") return;   // im Teilen-Menue abgebrochen
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(datei);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
});

$("d-sichern").addEventListener("click", async () => {
  const antwort = await api("/api/wartung/sicherung", "POST");
  meldung(antwort.name ? "Gesichert: " + antwort.name : "Noch keine Datenbank-Datei", true);
  ladeDaten();
});

$("d-bereich").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.spielerWeg) {
    const name = b.dataset.spielerWeg;
    if (b.dataset.sicher !== "1") {
      // Erstes Tippen: anzeigen, was alles verschwinden wuerde
      const v = await api("/api/wartung/spieler/" + encodeURIComponent(name));
      const zeile = document.querySelector(`[data-vorschau="${CSS.escape(name)}"]`);
      if (v.abende.length) {
        zeile.textContent = `Steht noch in ${v.abende.length} Abend/Abenden – bitte zuerst oben löschen.`;
        zeile.classList.add("minus");
        return;
      }
      if (v.haende) {
        zeile.textContent = `Löscht ${v.haende} Hand/Hände` +
          (v.mitspieler.length ? ` (auch für ${v.mitspieler.join(", ")})` : "") + ".";
      }
    }
    if (!bestaetigt(b, "Sicher?")) return;
    const antwort = await api("/api/wartung/spieler/" + encodeURIComponent(name), "DELETE");
    zeichneDaten(antwort.wartung);
    return meldung(`${name} gelöscht`, true);
  }
  if (b.dataset.abendWeg) {
    if (!bestaetigt(b, "Sicher?")) return;
    const antwort = await api("/api/wartung/abend/" + b.dataset.abendWeg, "DELETE");
    zeichneDaten(antwort.wartung);
    return meldung("Abend gelöscht", true);
  }
});

// ---------------- Entwicklungsmodus ----------------
// Laeuft der Server mit --entwicklung, fragt die Seite jede Sekunde nach, ob sich
// Dateien geaendert haben (oder der Server neu gestartet ist), und laedt sich neu.

async function entwicklungBeobachten() {
  if (OFFLINE || ZUSCHAUER) return;   // iPhone-Version/Zuschauer: kein Entwicklungsserver
  let erster;
  try {
    const antwort = await fetch("/api/entwicklung/stand");
    if (!antwort.ok) return;          // normaler Betrieb: nichts tun
    erster = await antwort.json();
  } catch (e) {
    return;
  }
  document.body.classList.add("entwicklung");
  setInterval(async () => {
    try {
      const stand = await (await fetch("/api/entwicklung/stand")).json();
      if (stand.start !== erster.start || stand.web !== erster.web) location.reload();
    } catch (e) {
      // Server startet gerade neu - beim naechsten Mal wieder versuchen
    }
  }, 1000);
}
entwicklungBeobachten();

// ---------------- Start ----------------
// Wird am Ende von index.html aufgerufen, wenn alle Dateien geladen sind.

function starteApp() {
  mitschauenEinrichten();                              // mitschauen.js
  ladeVorlagenListe();
  holeStatus();
  zeigeTab(speicher("tab") || "timer");
  zeigeTimerAnsicht(speicher("timer-ansicht") || "timer");
}
