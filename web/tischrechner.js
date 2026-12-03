// Reiter "Analyse": ein Poker-Tisch mit 9 Plaetzen zum Durchgehen einer Hand.
// Platz antippen -> Spieler ist dabei, unten oeffnet sich die Leiste mit dem
// Kartenraster. Board in der Mitte antippen -> Flop/Turn/River waehlen.
// Gerechnet wird im Kern (poker/handanalyse.py, odds_verlauf): Equity jedes
// Spielers Preflop, Flop, Turn, River. Plaetze ohne Karten = unbekannte Hand.
// Benutzt Hilfsfunktionen aus app.js ($, api, esc, speicher).

"use strict";

// ---------------- Karten ----------------
// Karte = [rang, farbe] wie im Python-Kern, z. B. [14, "Pik"]

const FARB_INFO = {
  Pik: { zeichen: "♠\uFE0E", code: "s", rot: false },
  Herz: { zeichen: "♥\uFE0E", code: "h", rot: true },
  Karo: { zeichen: "♦\uFE0E", code: "d", rot: true },
  Kreuz: { zeichen: "♣\uFE0E", code: "c", rot: false },
};
const FARB_REIHENFOLGE = ["Pik", "Herz", "Karo", "Kreuz"];
const RAENGE_ABSTEIGEND = [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
const RANG_ANZEIGE = { 14: "A", 13: "K", 12: "D", 11: "B", 10: "10" };
const RANG_CODE = { 14: "A", 13: "K", 12: "Q", 11: "J", 10: "T" };
const STRASSE_NAME = { preflop: "Preflop", flop: "Flop", turn: "Turn", river: "River" };

function kartenSchluessel(karte) {
  // [14, "Pik"] -> "14Pik" (zum Vergleichen)
  return karte[0] + karte[1];
}

function kartenCode(karte) {
  // [14, "Pik"] -> "As" (so versteht es der Server)
  return (RANG_CODE[karte[0]] || String(karte[0])) + FARB_INFO[karte[1]].code;
}

function karteHtml(karte) {
  const info = FARB_INFO[karte[1]];
  const rang = RANG_ANZEIGE[karte[0]] || karte[0];
  return `<span class="karte klein-karte ${info.rot ? "rot" : ""}">${rang}${info.zeichen}</span>`;
}

function karten(liste) {
  if (!liste || liste.length === 0) return '<span class="klein">? ?</span>';
  return liste.map(karteHtml).join("");
}

function kartenraster(benutzt, ausgewaehlt) {
  // Pro Farbe zwei Reihen (A bis 8, 7 bis 2), damit die Tasten auf dem Handy
  // breit genug fuer den Daumen sind. benutzt/ausgewaehlt: Mengen von Schluesseln.
  let html = '<div class="kartenraster">';
  for (const farbe of FARB_REIHENFOLGE) {
    if (farbe !== FARB_REIHENFOLGE[0]) html += '<div class="farbende"></div>';
    for (const rang of RAENGE_ABSTEIGEND) {
      const schluessel = kartenSchluessel([rang, farbe]);
      const info = FARB_INFO[farbe];
      const klassen = [info.rot ? "rot" : "", ausgewaehlt.has(schluessel) ? "gewaehlt" : ""].join(" ");
      html += `<button class="rasterkarte ${klassen}" data-karte="${rang}|${farbe}"
        ${benutzt.has(schluessel) ? "disabled" : ""}>${RANG_ANZEIGE[rang] || rang}${info.zeichen}</button>`;
    }
  }
  return html + "</div>";
}

function karteAusKnopf(knopf) {
  const [rang, farbe] = knopf.dataset.karte.split("|");
  return [Number(rang), farbe];
}

function prozent(wert) {
  return wert === null ? "–" : Math.round(wert * 100) + " %";
}

function handartText(text) {
  // Der Kern schreibt ohne Umlaute ("Hoechste Karte", "Strasse") - fuer die Anzeige huebscher
  return esc(text).replace("Hoechste", "Höchste").replace("Strasse", "Straße");
}

function outsHtml(name, o) {
  if (!o || o.anzahl === 0) return "";
  const titel = { outs: "Outs", gefaehrlich: "gefährliche Karten", verbesserung: "Karten verbessern" }[o.art];
  const gruppen = o.gruppen.map((g) => (g.handart ? `${handartText(g.handart)}: ` : "") + karten(g.karten)).join("<br>");
  return `<div class="outs"><strong>${esc(name)}</strong>: ${o.anzahl} ${titel}<br>${gruppen}</div>`;
}

// ---------------- Tisch ----------------

const TISCH_PLAETZE = 9;
// plaetze[i]: null = frei, [] = dabei ohne Karten, [k1, k2] = dabei mit Karten
let tisch = { plaetze: [[], null, null, null, null, null, null, null, null], board: [], ziel: null };
let tischErgebnis = null;
let tischZaehler = 0;   // nur die Antwort der neuesten Anfrage anzeigen

function platzPosition(i) {
  // Platz 1 unten in der Mitte, dann im Uhrzeigersinn um den Tisch
  const winkel = (90 + i * (360 / TISCH_PLAETZE)) * Math.PI / 180;
  return { x: 50 + 41 * Math.cos(winkel), y: 50 + 43 * Math.sin(winkel) };
}

function dabei() {
  return tisch.plaetze.map((p, i) => (p === null ? -1 : i)).filter((i) => i >= 0);
}

function mitKarten() {
  return dabei().filter((i) => tisch.plaetze[i].length === 2);
}

// Equity eines Platzes auf der letzten gerechneten Strasse
function letzteEquity(i) {
  if (!tischErgebnis) return null;
  const stelle = tischErgebnis.plaetze.indexOf(i);
  if (stelle < 0) return null;
  const strassen = tischErgebnis.daten.strassen;
  return strassen[strassen.length - 1].haende[stelle].equity;
}

function zeichneTischrechner() {
  const plaetze = tisch.plaetze.map((p, i) => {
    const { x, y } = platzPosition(i);
    const klassen = ["tr-platz", p === null ? "frei" : "", tisch.ziel === i ? "ziel" : ""].join(" ");
    let inhalt;
    if (p === null) {
      inhalt = `<span class="nummer">Platz ${i + 1}</span><span>＋</span>`;
    } else {
      const equity = letzteEquity(i);
      inhalt = `<span class="nummer">Platz ${i + 1}</span>
        <span>${p.length ? p.map((k) => karteHtml(k)).join("") : '<span class="unbekannt">? ?</span>'}</span>
        <span class="equity">${equity === null ? "" : prozent(equity)}</span>`;
    }
    return `<button class="${klassen}" data-tr-platz="${i}" style="left:${x}%;top:${y}%">${inhalt}</button>`;
  }).join("");
  const board = [0, 1, 2, 3, 4].map((i) =>
    tisch.board[i] ? karteHtml(tisch.board[i]) : '<span class="leer"></span>').join("");
  $("tr-tisch").innerHTML = `<div class="tr-filz"></div>
    <button class="tr-board ${tisch.ziel === "board" ? "ziel" : ""}" data-tr-board="1">${board}</button>
    ${plaetze}`;
  zeichneLeiste();
  zeichneTischErgebnis();
}

function zeichneLeiste() {
  const leiste = $("tr-leiste");
  if (tisch.ziel === null) {
    leiste.hidden = true;
    return;
  }
  const istBoard = tisch.ziel === "board";
  const eigene = istBoard ? tisch.board : tisch.plaetze[tisch.ziel];
  // Ausgegraut: alle Karten, die schon woanders liegen
  const benutzt = new Set();
  tisch.plaetze.forEach((p, i) => {
    if (p && i !== tisch.ziel) p.forEach((k) => benutzt.add(kartenSchluessel(k)));
  });
  if (!istBoard) tisch.board.forEach((k) => benutzt.add(kartenSchluessel(k)));
  const knoepfe = istBoard
    ? '<button class="klein-knopf" data-tr-befehl="board-leeren">Board leeren</button>'
    : `<button class="klein-knopf" data-tr-befehl="unbekannt">Karten unbekannt</button>
       <button class="klein-knopf gefahr" data-tr-befehl="frei">Platz frei</button>`;
  const titel = istBoard ? `Board (${eigene.length}/5) – Flop, Turn, River`
    : `Platz ${tisch.ziel + 1} – zwei Karten wählen (${eigene.length}/2)`;
  leiste.innerHTML = `<div class="kopf-zeile"><strong>${titel}</strong>
      <button class="klein-knopf haupt" data-tr-befehl="fertig">Fertig</button></div>
    ${kartenraster(benutzt, new Set(eigene.map(kartenSchluessel)))}
    <div class="zeile">${knoepfe}</div>`;
  leiste.hidden = false;
}

function zeichneTischErgebnis() {
  const hinweis = $("tr-hinweis");
  if (!tischErgebnis) {
    $("tr-ergebnis").innerHTML = "";
    hinweis.textContent = tischHinweis() || "";
    return;
  }
  hinweis.textContent = tischHinweis() || "";
  const { daten, plaetze, unbekannte } = tischErgebnis;
  const strassen = daten.strassen;
  const kopf = strassen.map((s) => `<th class="zahl">${STRASSE_NAME[s.strasse]}</th>`).join("");
  const zeilen = plaetze.map((platz, stelle) => {
    const zellen = strassen.map((s, j) => {
      const wert = s.haende[stelle].equity;
      const vorher = j > 0 ? strassen[j - 1].haende[stelle].equity : null;
      const klasse = vorher === null ? "" : wert > vorher + 0.005 ? "besser" : wert < vorher - 0.005 ? "schlechter" : "";
      return `<td class="zahl ${klasse}">${prozent(wert)}</td>`;
    }).join("");
    return `<tr><td>${platz + 1}. ${karten(tisch.plaetze[platz])}</td>${zellen}</tr>`;
  }).join("");
  const unbekannteZeile = unbekannte ? `<tr><td class="klein">${unbekannte} unbekannt</td>${
    strassen.map((s) => `<td class="zahl klein">${prozent(s.zufall_equity)}</td>`).join("")}</tr>` : "";
  const letzte = strassen[strassen.length - 1];
  const details = plaetze.map((platz, stelle) => {
    const h = letzte.haende[stelle];
    return (h.handart ? `<div class="outs"><strong>Platz ${platz + 1}</strong>: ${handartText(h.handart)}</div>` : "") +
      outsHtml(`Platz ${platz + 1}`, h.outs);
  }).join("");
  $("tr-ergebnis").innerHTML = `<h3 class="gruppen-titel">Gewinnchance</h3>
    <div class="karte-flaeche ohne-rand"><table class="tr-tabelle"><thead><tr><th>Platz</th>${kopf}</tr></thead>
      <tbody>${zeilen}${unbekannteZeile}</tbody></table></div>
    ${details ? `<h3 class="gruppen-titel">${STRASSE_NAME[letzte.strasse]}</h3>
      <div class="karte-flaeche">${details}</div>` : ""}
    <p class="klein fuss">Grün/rot: besser/schlechter als auf der Straße davor. Ab dem Flop wird exakt
      ausgezählt, solange alle Karten bekannt sind; mit unbekannten Händen per Simulation.</p>`;
}

function tischHinweis() {
  if (dabei().length < 2) return "Mindestens zwei Plätze antippen.";
  if (mitKarten().length === 0) return "Mindestens ein Spieler braucht seine zwei Karten.";
  if (dabei().some((i) => tisch.plaetze[i].length === 1)) return "Ein Spieler hat erst eine Karte.";
  if (![0, 3, 4, 5].includes(tisch.board.length)) return "Board: erst 3 Karten für den Flop.";
  return null;
}

async function rechneTisch() {
  if (tischHinweis()) {
    tischErgebnis = null;
    return zeichneTischrechner();
  }
  const plaetze = mitKarten();
  const unbekannte = dabei().length - plaetze.length;
  const nummer = ++tischZaehler;
  zeichneTischrechner();
  const daten = await api("/api/odds/verlauf", "POST", {
    haende: plaetze.map((i) => tisch.plaetze[i].map(kartenCode).join(" ")),
    board: tisch.board.map(kartenCode).join(" "),
    zufall: unbekannte,
  });
  if (nummer !== tischZaehler) return;   // inzwischen wurde schon weiter getippt
  tischErgebnis = { daten, plaetze, unbekannte };
  zeichneTischrechner();
}

function tischKlick(e) {
  const b = e.target.closest("button");
  if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.trPlatz !== undefined) {
    const i = Number(d.trPlatz);
    if (tisch.plaetze[i] === null) tisch.plaetze[i] = [];
    tisch.ziel = i;
    return rechneTisch();
  }
  if (d.trBoard) {
    tisch.ziel = "board";
    return zeichneTischrechner();
  }
  if (d.karte && tisch.ziel !== null) {
    const karte = karteAusKnopf(b);
    const feld = tisch.ziel === "board" ? tisch.board : tisch.plaetze[tisch.ziel];
    const stelle = feld.findIndex((k) => kartenSchluessel(k) === kartenSchluessel(karte));
    const maximal = tisch.ziel === "board" ? 5 : 2;
    if (stelle >= 0) feld.splice(stelle, 1);
    else if (feld.length < maximal) feld.push(karte);
    if (feld.length === maximal && stelle < 0) tisch.ziel = null;   // voll -> Leiste zu
    return rechneTisch();
  }
  if (d.trBefehl === "fertig") tisch.ziel = null;
  if (d.trBefehl === "board-leeren") tisch.board = [];
  if (d.trBefehl === "unbekannt") tisch.plaetze[tisch.ziel] = [];
  if (d.trBefehl === "frei") {
    tisch.plaetze[tisch.ziel] = null;
    tisch.ziel = null;
  }
  rechneTisch();
}

$("tr-tisch").addEventListener("click", tischKlick);
$("tr-neu").addEventListener("click", () => {
  // Alles leeren, nur Platz 1 bleibt als "dabei" vorbelegt
  tisch = { plaetze: [[], null, null, null, null, null, null, null, null], board: [], ziel: null };
  tischErgebnis = null;
  zeichneTischrechner();
});
$("tr-leiste").addEventListener("click", tischKlick);

zeichneTischrechner();
