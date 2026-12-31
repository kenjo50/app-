// Sitzplatzauslosung fuer Turnier und Cash Game.
// Unser Tisch: rechteckig, 2 Plaetze an jeder langen Seite, 1 an jeder kurzen (6 Plaetze).
// Gelost wird im Kern (poker/sitzplatz.py); hier wird der Tisch nur gezeichnet.
// Benutzt Hilfsfunktionen aus app.js ($, api, esc, bestaetigt, meldung).

"use strict";

// kuerzel: "tu" (Turnier) oder "ca" (Cash Game) - so heissen die Bereiche in index.html
async function ladeSitzplaetze(kuerzel, abendId, beendet) {
  $(kuerzel + "-sitz-bereich").hidden = beendet;
  if (beendet) return;
  const daten = await api("/api/sitzplaetze/" + abendId);
  zeichneSitzplaetze(kuerzel, abendId, daten.auslosung);
}

function zeichneSitzplaetze(kuerzel, abendId, auslosung) {
  let tisch = "";
  if (auslosung) {
    const plaetze = auslosung.plaetze.map((name, i) => {
      const geber = auslosung.geber === i + 1 ? '<span class="geber" title="Dealer-Button">D</span>' : "";
      return `<div class="sitz p${i + 1} ${name ? "" : "frei"}">
        <span class="klein">Platz ${i + 1}</span>
        <span class="name">${name ? esc(name) : "frei"}</span>${geber}</div>`;
    }).join("");
    tisch = `<div class="sitz-tisch">${plaetze}<div class="sitz-platte"></div></div>
      <p class="klein mitte-text">D = Dealer-Button in der ersten Hand</p>`;
  } else {
    tisch = '<p class="klein mitte-text">Noch nicht ausgelost. Der Tisch hat 6 Plätze.</p>';
  }
  const ziel = $(kuerzel + "-sitzplaetze");
  ziel.innerHTML = `<div class="karte-flaeche">${tisch}
    <div class="zeile mitte"><button data-auslosen="1" class="${auslosung ? "" : "haupt"}">
      ${auslosung ? "Neu auslosen" : "Plätze auslosen"}</button></div></div>`;
  ziel.querySelector("[data-auslosen]").onclick = async (e) => {
    // Eine vorhandene Auslosung nicht aus Versehen ueberschreiben
    if (auslosung && !bestaetigt(e.currentTarget, "Wirklich neu?")) return;
    const daten = await api("/api/sitzplaetze/" + abendId, "POST");
    zeichneSitzplaetze(kuerzel, abendId, daten.auslosung);
    meldung("Plätze ausgelost", true);
  };
}
