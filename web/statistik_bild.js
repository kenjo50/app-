// Statistik als Bild teilen (z. B. in die WhatsApp-Gruppe): zeichnet Kurven, Rangliste und
// Erfolge auf eine Zeichenflaeche (canvas) und gibt das PNG ans Teilen-Menue des iPhones.
// Benutzt aus statistik.js: statistik, ERFOLG_TEXT, kurvenFarbe, kurzDatum; aus app.js: euroVorzeichen,
// datumText, meldung. Gezeichnet wird, was gerade ausgewaehlt ist (Abende mit Haken).

"use strict";

const BILD_BREITE = 1080;          // Pixel, gut lesbar in WhatsApp
const BILD_RAND = 56;
const BILD_SCHRIFT = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif';

// Farben aus den CSS-Variablen holen, damit das Bild zu hell/dunkel passt
function bildFarben() {
  const stil = getComputedStyle(document.documentElement);
  const farbe = (name) => stil.getPropertyValue(name).trim();
  return { hintergrund: farbe("--hintergrund"), flaeche: farbe("--flaeche"), flaeche2: farbe("--flaeche-2"),
    rand: farbe("--rand"), text: farbe("--text"), leise: farbe("--leise"), gruen: farbe("--gruen"),
    warnung: farbe("--warnung"), gelb: farbe("--gelb") };
}

function bildSchrift(z, groesse, gewicht = 400) {
  z.font = `${gewicht} ${groesse}px ${BILD_SCHRIFT}`;
}

function bildKasten(z, x, y, breite, hoehe, radius, farbe) {
  z.fillStyle = farbe;
  z.beginPath();
  z.roundRect(x, y, breite, hoehe, radius);
  z.fill();
}

// "Bezieht sich auf ..." wie ueber der Statistik
function bildBezug() {
  const gewaehlt = statistik.abende, alle = statistik.alle_abende;
  const von = datumText(gewaehlt[0].datum), bis = datumText(gewaehlt[gewaehlt.length - 1].datum);
  const anzahl = gewaehlt.length === alle.length
    ? `${alle.length} ${alle.length === 1 ? "Abend" : "Abende"}`
    : `${gewaehlt.length} von ${alle.length} Abenden`;
  return `${anzahl} · ${von === bis ? von : von + " – " + bis}`;
}

// Erreichte Erfolge eines Spielers als Texte ("Abendsieger 2×")
function bildErfolge(s) {
  return s.erfolge.filter((e) => e.erreicht).map((e) =>
    ERFOLG_TEXT[e.id][0] + (e.anzahl > 1 ? ` ${e.anzahl}×` : ""));
}

// Erfolge als Pillen in Zeilen umbrechen. Rueckgabe: [[{text, breite}, ...], ...]
function bildPillenZeilen(z, texte, platz) {
  bildSchrift(z, 26, 600);
  const zeilen = [[]];
  let belegt = 0;
  for (const text of texte) {
    const breite = z.measureText(text).width + 36;
    if (belegt > 0 && belegt + breite > platz) { zeilen.push([]); belegt = 0; }
    zeilen[zeilen.length - 1].push({ text, breite });
    belegt += breite + 10;
  }
  return zeilen;
}

function bildDiagramm(z, f, x0, y0, breite, hoehe) {
  const links = 96, rechts = 24, oben = 20, unten = 50;
  const anzahl = statistik.abende.length;
  let min = -500, max = 500;      // immer mit Nulllinie, mindestens +/- 5 Euro
  for (const s of statistik.spieler) {
    for (const wert of s.kurve) {
      if (wert !== null) { min = Math.min(min, wert); max = Math.max(max, wert); }
    }
  }
  const x = (i) => anzahl === 1 ? x0 + (links + breite - rechts) / 2
    : x0 + links + (i / (anzahl - 1)) * (breite - links - rechts);
  const y = (wert) => y0 + oben + ((max - wert) / (max - min)) * (hoehe - oben - unten);

  bildSchrift(z, 24);
  for (const wert of [max, 0, min]) {
    z.strokeStyle = wert === 0 ? f.leise : f.rand;
    z.lineWidth = wert === 0 ? 2 : 1.5;
    z.setLineDash(wert === 0 ? [] : [6, 6]);
    z.beginPath(); z.moveTo(x0 + links, y(wert)); z.lineTo(x0 + breite - rechts, y(wert)); z.stroke();
    z.fillStyle = f.leise; z.textAlign = "right";
    z.fillText(`${Math.round(wert / 100)} €`, x0 + links - 14, y(wert) + 8);
  }
  z.setLineDash([]);
  const enden = anzahl === 1 ? [0] : [0, anzahl - 1];
  for (const i of enden) {
    z.textAlign = anzahl === 1 ? "center" : i === 0 ? "left" : "right";
    z.fillText(kurzDatum(statistik.abende[i].datum), x(i), y0 + hoehe - 10);
  }
  for (const s of statistik.spieler) {
    const punkte = s.kurve.map((wert, i) => (wert === null ? null : [x(i), y(wert)])).filter(Boolean);
    z.strokeStyle = z.fillStyle = kurvenFarbe(s.name);
    z.lineWidth = 5; z.lineJoin = "round"; z.lineCap = "round";
    z.beginPath();
    punkte.forEach(([px, py], i) => (i === 0 ? z.moveTo(px, py) : z.lineTo(px, py)));
    z.stroke();
    for (const [px, py] of punkte) { z.beginPath(); z.arc(px, py, 7, 0, 2 * Math.PI); z.fill(); }
  }
  z.textAlign = "left";
}

// Zeichnet das ganze Bild und gibt die Zeichenflaeche zurueck
function statistikBild() {
  const f = bildFarben();
  const innen = BILD_BREITE - 2 * BILD_RAND;      // Breite der Karten
  const platzPillen = innen - 2 * 36 - 64;        // Pillen stehen unter dem Namen, eingerueckt
  const mess = document.createElement("canvas").getContext("2d");
  const spieler = statistik.spieler.map((s) => ({ s, zeilen: bildPillenZeilen(mess, bildErfolge(s), platzPillen) }));
  const hoeheSpieler = (e) => 104 + (e.zeilen[0].length ? e.zeilen.length * 56 + 8 : 0);

  const diagrammHoehe = 480;
  const hoehe = 230 + (diagrammHoehe + 60) + 40 +
    spieler.reduce((summe, e) => summe + hoeheSpieler(e), 0) + 110;
  const flaeche = document.createElement("canvas");
  flaeche.width = BILD_BREITE;
  flaeche.height = hoehe;
  const z = flaeche.getContext("2d");
  z.textBaseline = "alphabetic";
  z.fillStyle = f.hintergrund;
  z.fillRect(0, 0, BILD_BREITE, hoehe);

  // Kopf
  z.fillStyle = f.text; bildSchrift(z, 68, 800);
  z.fillText("Poker-Statistik", BILD_RAND, 120);
  z.fillStyle = f.leise; bildSchrift(z, 32);
  z.fillText(bildBezug(), BILD_RAND, 176);

  // Karte mit den Kurven
  let y = 230;
  bildKasten(z, BILD_RAND, y, innen, diagrammHoehe + 60, 36, f.flaeche);
  bildDiagramm(z, f, BILD_RAND + 20, y + 30, innen - 40, diagrammHoehe);
  y += diagrammHoehe + 60 + 40;

  // Karte mit der Rangliste
  const listenHoehe = spieler.reduce((summe, e) => summe + hoeheSpieler(e), 0);
  bildKasten(z, BILD_RAND, y, innen, listenHoehe, 36, f.flaeche);
  spieler.forEach((e, i) => {
    const s = e.s, x = BILD_RAND + 36;
    if (i > 0) {
      z.strokeStyle = f.rand; z.lineWidth = 1.5;
      z.beginPath(); z.moveTo(x, y); z.lineTo(BILD_RAND + innen, y); z.stroke();
    }
    z.fillStyle = f.leise; bildSchrift(z, 36, 700);
    z.fillText(`${i + 1}.`, x, y + 66);
    z.fillStyle = kurvenFarbe(s.name);
    z.beginPath(); z.arc(x + 76, y + 53, 11, 0, 2 * Math.PI); z.fill();
    z.fillStyle = f.text; bildSchrift(z, 38, 700);
    z.fillText(s.name, x + 100, y + 66);
    const nameBreite = z.measureText(s.name).width;
    z.fillStyle = f.leise; bildSchrift(z, 28);
    z.fillText(`${s.abende} ${s.abende === 1 ? "Abend" : "Abende"}`, x + 100 + nameBreite + 18, y + 66);
    z.fillStyle = s.saldo_cent >= 0 ? f.gruen : f.warnung; bildSchrift(z, 38, 700);
    z.textAlign = "right";
    z.fillText(euroVorzeichen(s.saldo_cent), BILD_RAND + innen - 36, y + 66);
    z.textAlign = "left";
    // Erfolge als Pillen
    if (e.zeilen[0].length) {
      let py = y + 96;
      for (const zeile of e.zeilen) {
        let px = x + 64;
        for (const pille of zeile) {
          bildKasten(z, px, py, pille.breite, 44, 22, f.flaeche2);
          z.fillStyle = f.text; bildSchrift(z, 26, 600);
          z.fillText(pille.text, px + 18, py + 31);
          px += pille.breite + 10;
        }
        py += 56;
      }
    }
    y += hoeheSpieler(e);
  });

  // Fuss
  z.fillStyle = f.leise; bildSchrift(z, 26);
  z.fillText("Aufsummiertes Ergebnis nach jedem Abend · Turnier und Cash Game", BILD_RAND, y + 62);
  return flaeche;
}

// Bild ans Teilen-Menue geben (iPhone: WhatsApp auswaehlen); sonst als Datei herunterladen
async function statistikTeilen() {
  if (!statistik || statistik.abende.length === 0) return meldung("Bitte mindestens einen Abend anhaken");
  const flaeche = statistikBild();
  const blob = await new Promise((fertig) => flaeche.toBlob(fertig, "image/png"));
  if (!blob) return meldung("Bild konnte nicht erstellt werden");
  const datei = new File([blob], "poker-statistik.png", { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [datei] })) {
    try {
      await navigator.share({ files: [datei] });
      return;
    } catch (e) {
      if (e.name === "AbortError") return;   // im Teilen-Menue abgebrochen
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(datei);
  link.download = datei.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  meldung("Bild gespeichert", true);
}
