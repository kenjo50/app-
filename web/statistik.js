// Reiter "Statistik": Verlauf pro Abend als Kurven und Erfolge pro Spieler.
// Gerechnet wird im Kern (poker/statistik.py, abend_statistik).
// Benutzt Hilfsfunktionen aus app.js ($, api, esc, euro, euroVorzeichen, datumText, ergebnisSpan).

"use strict";

// Titel und Beschreibung der Erfolge (die Bedingungen prueft der Kern)
const ERFOLG_TEXT = {
  erster_gewinn: ["Im Plus", "Einen Abend mit Gewinn beendet"],
  abendsieger: ["Abendsieger", "Bestes Ergebnis eines Abends"],
  turniersieg: ["Turniersieger", "Ein Turnier gewonnen"],
  serie: ["Lauf", "Drei Abende in Folge im Plus"],
  grosser_abend: ["Großer Abend", "Mindestens 20 € an einem Abend gewonnen"],
  comeback: ["Comeback", "Nach zwei Minus-Abenden wieder im Plus"],
  stammgast: ["Stammgast", "An 5 Abenden dabei"],
  urgestein: ["Urgestein", "An 10 Abenden dabei"],
  nachkaeufer: ["Nachkäufer", "Dreimal an einem Abend nachgekauft"],
  gesamt_plus: ["Gewinner", "Nach mindestens 3 Abenden insgesamt im Plus"],
};
// Farben der Kurven (iOS-Systemfarben, in hell und dunkel gut lesbar)
const KURVEN_FARBEN = ["#007aff", "#ff9500", "#34c759", "#af52de", "#ff2d55", "#5ac8fa", "#a2845e", "#8e8e93"];

let statistik = null;              // letzte Antwort von /api/statistik
let statistikVersteckt = new Set(); // Namen, deren Kurve ausgeblendet ist
let statistikOffen = null;          // Name des aufgeklappten Spielers

// Abende (Daten wie "2026-12-03"), die NICHT mitzaehlen sollen. Leer = alle zaehlen;
// so ist ein neu abgeschlossener Abend automatisch dabei.
const statistikAbgewaehlt = new Set();

async function ladeStatistik() {
  // Nur einschraenken, wenn etwas abgehakt ist (sonst zaehlen einfach alle)
  let adresse = "/api/statistik";
  if (statistik && statistikAbgewaehlt.size > 0) {
    const tage = statistik.alle_abende.map((a) => a.datum).filter((d) => !statistikAbgewaehlt.has(d));
    adresse += "?tage=" + tage.join(",");
  }
  statistik = await api(adresse);
  zeichneAbendAuswahl();
  zeichneStatistik();
}

// Liste der Abende mit Haken und die Zeile "Bezieht sich auf ..."
function zeichneAbendAuswahl() {
  const alle = statistik.alle_abende;
  $("st-auswahl").hidden = alle.length === 0;
  const artText = (arten) => arten.map((a) => (a === "turnier" ? "Turnier" : "Cash Game")).join(" + ");
  $("st-abende").innerHTML = [...alle].reverse().map((a) =>
    `<label class="reihe haken"><div class="haupttext"><div class="name">${datumText(a.datum)}</div>
       <div class="klein">${artText(a.arten)}</div></div>
       <input type="checkbox" data-st-abend="${a.datum}" ${statistikAbgewaehlt.has(a.datum) ? "" : "checked"}>
       <span class="kreis">✓</span></label>`).join("");
  const gewaehlt = statistik.abende;
  let text;
  if (gewaehlt.length === 0) {
    text = `Kein Abend ausgewählt (von ${alle.length})`;
  } else {
    const von = datumText(gewaehlt[0].datum), bis = datumText(gewaehlt[gewaehlt.length - 1].datum);
    const anzahl = gewaehlt.length === alle.length
      ? `alle ${alle.length} ${alle.length === 1 ? "Abend" : "Abende"}`
      : `${gewaehlt.length} von ${alle.length} Abenden`;
    text = `Bezieht sich auf ${anzahl} · ${von === bis ? von : von + " – " + bis}`;
  }
  $("st-bezug").textContent = text;
}

$("st-abende-auf").addEventListener("click", () => {
  const bereich = $("st-abende-bereich");
  bereich.hidden = !bereich.hidden;
  $("st-abende-auf").textContent = bereich.hidden ? "Abende auswählen" : "Fertig";
});
$("st-abende").addEventListener("change", (e) => {
  const datum = e.target.dataset.stAbend;
  if (!datum) return;
  if (e.target.checked) statistikAbgewaehlt.delete(datum);
  else statistikAbgewaehlt.add(datum);
  ladeStatistik();
});
$("st-abende-alle").addEventListener("click", () => {
  statistikAbgewaehlt.clear();
  ladeStatistik();
});
$("st-abende-keine").addEventListener("click", () => {
  statistik.alle_abende.forEach((a) => statistikAbgewaehlt.add(a.datum));
  ladeStatistik();
});

function kurvenFarbe(name) {
  // Farbe nach Alphabet vergeben, damit ein Spieler seine Farbe behaelt
  const namen = statistik.spieler.map((s) => s.name).sort();
  return KURVEN_FARBEN[namen.indexOf(name) % KURVEN_FARBEN.length];
}

function kurzDatum(datum) {
  return datum.slice(8, 10) + "." + datum.slice(5, 7) + ".";
}

function diagrammHtml() {
  const breite = 340, hoehe = 210, links = 46, rechts = 12, oben = 12, unten = 26;
  const sichtbar = statistik.spieler.filter((s) => !statistikVersteckt.has(s.name));
  const anzahl = statistik.abende.length;
  // Wertebereich: immer mit der Nulllinie, mindestens +/- 5 Euro
  let min = -500, max = 500;
  for (const s of sichtbar) {
    for (const wert of s.kurve) {
      if (wert !== null) { min = Math.min(min, wert); max = Math.max(max, wert); }
    }
  }
  const x = (i) => anzahl === 1 ? (links + breite - rechts) / 2
    : links + (i / (anzahl - 1)) * (breite - links - rechts);
  const y = (wert) => oben + ((max - wert) / (max - min)) * (hoehe - oben - unten);

  const achse = [max, 0, min].map((wert) =>
    `<line class="${wert === 0 ? "null" : "gitter"}" x1="${links}" x2="${breite - rechts}" y1="${y(wert)}" y2="${y(wert)}"/>
     <text x="${links - 6}" y="${y(wert) + 4}" text-anchor="end">${Math.round(wert / 100)} €</text>`).join("");
  const daten = anzahl === 1 ? [0] : [0, anzahl - 1];
  const unterschrift = daten.map((i) =>
    `<text x="${x(i)}" y="${hoehe - 6}" text-anchor="${anzahl === 1 ? "middle" : i === 0 ? "start" : "end"}">${
      kurzDatum(statistik.abende[i].datum)}</text>`).join("");

  const linien = sichtbar.map((s) => {
    const farbe = kurvenFarbe(s.name);
    const punkte = s.kurve.map((wert, i) => (wert === null ? null : [x(i), y(wert)])).filter(Boolean);
    const kreise = punkte.map(([px, py]) => `<circle cx="${px}" cy="${py}" r="2.6" fill="${farbe}"/>`).join("");
    return `<polyline points="${punkte.map((p) => p.join(",")).join(" ")}" stroke="${farbe}"/>${kreise}`;
  }).join("");

  return `<svg class="diagramm" viewBox="0 0 ${breite} ${hoehe}" role="img"
    aria-label="Aufsummiertes Ergebnis pro Spieler über alle Abende">${achse}${unterschrift}${linien}</svg>`;
}

function spielerDetailHtml(s) {
  const erfolge = s.erfolge.map((e) => {
    const [titel, text] = ERFOLG_TEXT[e.id];
    const mal = e.anzahl > 1 ? ` <span class="mal">${e.anzahl}×</span>` : "";
    return `<div class="erfolg ${e.erreicht ? "erreicht" : ""}">
      <div class="marke"><svg viewBox="0 0 24 24"><path d="M12 3.5l2.5 5.2 5.7.8-4.100 4 1 5.700-5.100-2.7-5.1 2.7 1-5.700-4.100-4 5.700-.800z"/></svg></div>
      <div><div class="name">${titel}${mal}</div><div class="klein">${text}</div></div></div>`;
  }).join("");
  const abende = [...s.verlauf].reverse().slice(0, 10).map((v) =>
    `<div class="reihe"><span>${datumText(v.datum)}</span>${ergebnisSpan(v.ergebnis_cent)}</div>`).join("");
  return `<div class="st-detail">
    <div class="kacheln">
      <div><span class="klein">Abende im Plus</span><strong>${s.gewinn_abende} / ${s.abende}</strong></div>
      <div><span class="klein">Bester</span><strong class="plus">${euroVorzeichen(s.bester_cent)}</strong></div>
      <div><span class="klein">Schlechtester</span><strong class="${s.schlechtester_cent < 0 ? "minus" : ""}">${
        euroVorzeichen(s.schlechtester_cent)}</strong></div>
    </div>
    <h3 class="gruppen-titel">Erfolge</h3>
    <div class="erfolge">${erfolge}</div>
    <button class="haupt gross" data-st-erfolge-teilen="${esc(s.name)}">Erfolge als Bild teilen</button>
    <h3 class="gruppen-titel">Letzte Abende</h3>
    <div class="liste">${abende}</div>
  </div>`;
}

function zeichneStatistik() {
  if (statistik.abende.length === 0 && statistik.alle_abende.length > 0) {
    $("st-inhalt").innerHTML = '<div class="liste"><div class="reihe leer">Bitte mindestens einen Abend anhaken.</div></div>';
    return;
  }
  if (statistik.abende.length === 0) {
    $("st-inhalt").innerHTML = `<div class="karte-flaeche leer-zustand"><h2>Noch keine Statistik</h2>
      <p class="klein">Sobald ein Turnier oder Cash Game abgeschlossen ist, erscheinen hier
        Kurven und Erfolge.</p></div>`;
    return;
  }
  const legende = statistik.spieler.map((s) =>
    `<button data-st-kurve="${esc(s.name)}" class="${statistikVersteckt.has(s.name) ? "aus" : ""}">
       <span class="punkt" style="background:${kurvenFarbe(s.name)}"></span>${esc(s.name)}</button>`).join("");
  const spieler = statistik.spieler.map((s, i) => {
    const erreicht = s.erfolge.filter((e) => e.erreicht).length;
    const offen = statistikOffen === s.name;
    return `<div class="reihe pfeil ${offen ? "offen" : ""}" data-st-spieler="${esc(s.name)}">
        <span class="platz">${i + 1}.</span>
        <div class="haupttext"><div class="name">${esc(s.name)}</div>
        <div class="klein">${s.abende} ${s.abende === 1 ? "Abend" : "Abende"} · ${erreicht} von ${
          s.erfolge.length} Erfolgen</div></div>${ergebnisSpan(s.saldo_cent)}</div>
      ${offen ? spielerDetailHtml(s) : ""}`;
  }).join("");
  const n = statistik.abende.length;
  $("st-inhalt").innerHTML = `<div class="karte-flaeche">
      <div class="ueberschrift-klein">Verlauf über ${n} ${n === 1 ? "Abend" : "Abende"}</div>
      ${diagrammHtml()}
      <div class="vorschlaege legende">${legende}</div>
    </div>
    <p class="klein fuss">Aufsummiertes Ergebnis nach jedem Abend. Namen antippen blendet eine Kurve aus.
      Turnier und Cash Game vom selben Tag zählen als ein Abend.</p>
    <h3 class="gruppen-titel">Spieler</h3>
    <div class="liste st-spieler">${spieler}</div>
    <button id="st-teilen" class="haupt gross">Als Bild teilen</button>
    <p class="klein fuss">Erstellt ein Bild mit Kurven, Rangliste und Erfolgen der ausgewählten Abende,
      z. B. für die WhatsApp-Gruppe.</p>`;
}

$("st-inhalt").addEventListener("click", (e) => {
  if (e.target.closest("#st-teilen")) return statistikTeilen();   // statistik_bild.js
  const erfolgeKnopf = e.target.closest("[data-st-erfolge-teilen]");
  if (erfolgeKnopf) return erfolgeTeilen(erfolgeKnopf.dataset.stErfolgeTeilen);
  const kurve = e.target.closest("[data-st-kurve]");
  if (kurve) {
    const name = kurve.dataset.stKurve;
    if (statistikVersteckt.has(name)) statistikVersteckt.delete(name);
    else statistikVersteckt.add(name);
    return zeichneStatistik();
  }
  const zeile = e.target.closest("[data-st-spieler]");
  if (zeile) {
    const name = zeile.dataset.stSpieler;
    statistikOffen = statistikOffen === name ? null : name;
    zeichneStatistik();
  }
});
