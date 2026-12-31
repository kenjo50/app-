// Statistik als Bild teilen (z. B. in die WhatsApp-Gruppe): zeichnet Kurven, Rangliste und
// Erfolge auf eine Zeichenflaeche (canvas) und gibt das PNG ans Teilen-Menue des iPhones.
// Zwei Bilder: statistikBild (ganze Runde) und erfolgeBild (Abzeichen eines Spielers).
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

// Fuenfzackiger Stern (wie das Abzeichen in der App)
function bildStern(z, mx, my, radius, farbe) {
  z.fillStyle = farbe;
  z.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.45;
    const winkel = -Math.PI / 2 + (i * Math.PI) / 5;
    z.lineTo(mx + r * Math.cos(winkel), my + r * Math.sin(winkel));
  }
  z.closePath();
  z.fill();
}

// Abzeichen: Kreis mit Stern, gelb wenn erreicht
function bildMarke(z, f, mx, my, radius, erreicht) {
  z.fillStyle = erreicht ? f.gelb : f.flaeche2;
  z.beginPath(); z.arc(mx, my, radius, 0, 2 * Math.PI); z.fill();
  bildStern(z, mx, my, radius * 0.6, erreicht ? "#ffffff" : f.leise);
}

// Text in Zeilen umbrechen, die in die Breite passen (Schrift muss schon gesetzt sein)
function bildUmbruch(z, text, breite) {
  const zeilen = [""];
  for (const wort of text.split(" ")) {
    const versuch = zeilen[zeilen.length - 1] ? zeilen[zeilen.length - 1] + " " + wort : wort;
    if (z.measureText(versuch).width <= breite || !zeilen[zeilen.length - 1]) zeilen[zeilen.length - 1] = versuch;
    else zeilen.push(wort);
  }
  return zeilen;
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
    const breite = z.measureText(text).width + 68;   // Platz fuer den Stern links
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
          bildMarke(z, f, px + 22, py + 22, 16, true);
          z.fillStyle = f.text; bildSchrift(z, 26, 600);
          z.fillText(pille.text, px + 48, py + 31);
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

// Erfolge-Karte eines Spielers: Kennzahlen und alle Abzeichen (erreichte in Farbe)
function erfolgeBild(s) {
  const f = bildFarben();
  const innen = BILD_BREITE - 2 * BILD_RAND;
  const luecke = 20, spalte = (innen - luecke) / 2, kachelHoehe = 150;
  const reihen = Math.ceil(s.erfolge.length / 2);
  const hoehe = 290 + 170 + 40 + 70 + reihen * (kachelHoehe + luecke) + 70;
  const flaeche = document.createElement("canvas");
  flaeche.width = BILD_BREITE;
  flaeche.height = hoehe;
  const z = flaeche.getContext("2d");
  z.fillStyle = f.hintergrund;
  z.fillRect(0, 0, BILD_BREITE, hoehe);

  // Kopf: Name gross, darunter worauf es sich bezieht
  const erreicht = s.erfolge.filter((e) => e.erreicht).length;
  z.fillStyle = f.leise; bildSchrift(z, 30, 700);
  z.fillText("POKER-STATISTIK", BILD_RAND, 86);
  z.fillStyle = f.text; bildSchrift(z, 76, 800);
  z.fillText(s.name, BILD_RAND, 172);
  z.fillStyle = f.leise; bildSchrift(z, 32);
  z.fillText(bildBezug(), BILD_RAND, 228);

  // Drei Kennzahlen
  let y = 290;
  const kennzahlen = [
    ["Ergebnis", euroVorzeichen(s.saldo_cent), s.saldo_cent >= 0 ? f.gruen : f.warnung],
    ["Abende im Plus", `${s.gewinn_abende} / ${s.abende}`, f.text],
    ["Bester Abend", euroVorzeichen(s.bester_cent), s.bester_cent >= 0 ? f.gruen : f.warnung],
  ];
  const kBreite = (innen - 2 * luecke) / 3;
  kennzahlen.forEach(([titel, wert, farbe], i) => {
    const x = BILD_RAND + i * (kBreite + luecke);
    bildKasten(z, x, y, kBreite, 170, 32, f.flaeche);
    z.fillStyle = f.leise; bildSchrift(z, 26);
    z.fillText(titel, x + 28, y + 58);
    z.fillStyle = farbe; bildSchrift(z, 46, 700);
    z.fillText(wert, x + 28, y + 124);
  });
  y += 170 + 40;

  // Abzeichen in zwei Spalten
  z.fillStyle = f.text; bildSchrift(z, 44, 800);
  z.fillText(`Erfolge · ${erreicht} von ${s.erfolge.length}`, BILD_RAND, y + 44);
  y += 70;
  s.erfolge.forEach((e, i) => {
    const [titel, text] = ERFOLG_TEXT[e.id];
    const x = BILD_RAND + (i % 2) * (spalte + luecke);
    const ky = y + Math.floor(i / 2) * (kachelHoehe + luecke);
    z.globalAlpha = e.erreicht ? 1 : 0.45;
    bildKasten(z, x, ky, spalte, kachelHoehe, 32, f.flaeche);
    bildMarke(z, f, x + 68, ky + kachelHoehe / 2, 42, e.erreicht);
    z.fillStyle = f.text; bildSchrift(z, 32, 700);
    z.fillText(titel, x + 130, ky + 54);
    if (e.anzahl > 1) {
      const titelBreite = z.measureText(titel).width;
      z.fillStyle = f.leise; bildSchrift(z, 28, 600);
      z.fillText(`${e.anzahl}×`, x + 130 + titelBreite + 12, ky + 54);
    }
    z.fillStyle = f.leise; bildSchrift(z, 24);
    bildUmbruch(z, text, spalte - 130 - 24).slice(0, 2).forEach((zeile, n) =>
      z.fillText(zeile, x + 130, ky + 90 + n * 30));
    z.globalAlpha = 1;
  });
  return flaeche;
}

// Bild ans Teilen-Menue geben (iPhone: WhatsApp auswaehlen); sonst als Datei herunterladen
async function bildTeilen(flaeche, dateiname) {
  const blob = await new Promise((fertig) => flaeche.toBlob(fertig, "image/png"));
  if (!blob) return meldung("Bild konnte nicht erstellt werden");
  const datei = new File([blob], dateiname, { type: "image/png" });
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

// Uebersicht der ganzen Runde teilen
function statistikTeilen() {
  if (!statistik || statistik.abende.length === 0) return meldung("Bitte mindestens einen Abend anhaken");
  return bildTeilen(statistikBild(), "poker-statistik.png");
}

// Erfolge-Karte eines Spielers teilen
function erfolgeTeilen(name) {
  const s = statistik.spieler.find((e) => e.name === name);
  if (!s) return;
  const datei = "poker-erfolge-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".png";
  return bildTeilen(erfolgeBild(s), datei);
}
