// Reiter "Bilanz", Ansicht "Abrechnen": Wer zahlt wem - mit Status (offen/bezahlt),
// PayPal-Link und einer Zusammenfassung zum Teilen (z. B. per WhatsApp).
// Gerechnet und gespeichert wird im Kern (poker/abrechnung.py).
// Benutzt Hilfsfunktionen aus app.js ($, api, esc, euro, euroVorzeichen, meldung,
// datumText, abendTitel, ergebnisSpan, gemeinsamGewaehlt).

"use strict";

let abrechnungStand = null;    // letzte Antwort von /api/ausgleich

function zeichneAbrechnung(g) {
  abrechnungStand = g;
  const zahlungen = g.ausgleich.zahlungen;

  let status = "";
  if (zahlungen.length > 0) {
    status = g.offen_cent === 0
      ? '<div class="kontrolle ok">Alles bezahlt.</div>'
      : `<div class="kontrolle">Noch offen: ${euro(g.offen_cent)}` +
        (g.bezahlt_cent ? ` · schon bezahlt: ${euro(g.bezahlt_cent)}` : "") + "</div>";
  }

  const zeilen = zahlungen.map((z, i) => {
    const paypal = z.paypal_link && !z.bezahlt
      ? `<a class="knopf klein-knopf" href="${esc(z.paypal_link)}" target="_blank" rel="noopener">PayPal</a>` : "";
    return `<div class="reihe zahlung mit-status ${z.bezahlt ? "erledigt" : ""}">
      <div class="haupttext"><span>${esc(z.von)}</span><span class="pfeil-zeichen">zahlt an</span>
        <span>${esc(z.an)}</span></div>
      <span class="wert">${euro(z.betrag_cent)}</span>
      <div class="knoepfe">${paypal}
        <button class="klein-knopf ${z.bezahlt ? "bezahlt" : ""}" data-zahlung="${i}">
          ${z.bezahlt ? "Bezahlt" : "Offen"}</button></div></div>`;
  }).join("") || '<div class="reihe leer">Niemand muss etwas zahlen.</div>';

  let rest = "";
  if (g.ausgleich.rest_cent > 0) {
    rest = `<div class="kontrolle fehler">Den Gewinnern fehlen zusammen noch ${euro(g.ausgleich.rest_cent)}.</div>`;
  } else if (g.ausgleich.rest_cent < 0) {
    rest = `<div class="kontrolle fehler">Es bleiben ${euro(-g.ausgleich.rest_cent)} übrig.</div>`;
  }

  // PayPal-Namen: nur fuer Spieler, die Geld bekommen
  const empfaenger = [...new Set(zahlungen.map((z) => z.an))];
  const paypalListe = empfaenger.length === 0 ? "" :
    `<h3 class="gruppen-titel">PayPal</h3><div class="liste">` + empfaenger.map((name) =>
      `<label class="reihe"><span>${esc(name)}</span>
         <input data-paypal="${esc(name)}" value="${esc(g.paypal[name] || "")}" placeholder="paypal.me-Name"
           autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>`).join("") +
    `</div><p class="klein fuss">Mit hinterlegtem PayPal.me-Namen bekommt jede Zahlung einen Knopf,
       der PayPal gleich mit Empfänger und Betrag öffnet.</p>`;

  const titel = Object.fromEntries(g.abende.map((a) => [a.id, a.art === "turnier" ? "Turnier" : "Cash"]));
  const spieler = g.spieler.map((s) => {
    const teile = Object.entries(s.pro_abend).map(([id, cent]) =>
      `${esc(titel[id])} ${euroVorzeichen(cent)}`).join(" · ");
    return `<div class="reihe"><div class="haupttext"><div class="name">${esc(s.name)}</div>
      <div class="klein">${teile}</div></div>${ergebnisSpan(s.gesamt_cent)}</div>`;
  }).join("");

  $("g-ergebnis").innerHTML = `<h3 class="gruppen-titel">Wer zahlt wem?</h3>${status}
    <div class="liste">${zeilen}</div>${rest}
    <div class="zeile zwei-knoepfe">
      <button id="g-teilen" class="haupt">Teilen</button>
      <a id="g-whatsapp" class="knopf" target="_blank" rel="noopener"
        href="https://wa.me/?text=${encodeURIComponent(teilenText(g))}">WhatsApp</a>
    </div>
    <p class="klein fuss">„Offen“ antippen, sobald jemand bezahlt hat. Teilen schickt die
      Zusammenfassung mit Status und PayPal-Links.</p>
    ${paypalListe}
    <h3 class="gruppen-titel">Ergebnis pro Spieler</h3><div class="liste">${spieler}</div>`;
}

// Zusammenfassung als Text fuer WhatsApp und Co.
function teilenText(g) {
  const tage = [...new Set(g.abende.map((a) => datumText(a.zeitpunkt)))].join(", ");
  const zeilen = [`Poker-Abrechnung ${tage}`, g.abende.map(abendTitel).join(" + "), "", "Ergebnis:"];
  for (const s of g.spieler) zeilen.push(`${s.name}: ${euroVorzeichen(s.gesamt_cent)}`);
  zeilen.push("", "Wer zahlt wem:");
  if (g.ausgleich.zahlungen.length === 0) zeilen.push("Niemand muss etwas zahlen.");
  for (const z of g.ausgleich.zahlungen) {
    let zeile = `${z.von} zahlt ${euro(z.betrag_cent)} an ${z.an} – ${z.bezahlt ? "bezahlt" : "offen"}`;
    if (!z.bezahlt && z.paypal_link) zeile += `\n${z.paypal_link}`;
    zeilen.push(zeile);
  }
  if (g.ausgleich.zahlungen.length > 0 && g.offen_cent === 0) zeilen.push("", "Alles bezahlt.");
  return zeilen.join("\n");
}

$("g-ergebnis").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b || !abrechnungStand) return;
  if (b.dataset.zahlung !== undefined) {
    const z = abrechnungStand.ausgleich.zahlungen[Number(b.dataset.zahlung)];
    zeichneAbrechnung(await api("/api/ausgleich/bezahlt", "POST", {
      abende: [...gemeinsamGewaehlt], von: z.von, an: z.an, betrag_cent: z.betrag_cent, bezahlt: !z.bezahlt,
    }));
  } else if (b.id === "g-teilen") {
    const text = teilenText(abrechnungStand);
    if (navigator.share) {
      try {
        await navigator.share({ text });
      } catch (fehler) {
        // im Teilen-Menue abgebrochen: nichts tun
      }
    } else {
      await navigator.clipboard.writeText(text);
      meldung("Zusammenfassung kopiert", true);
    }
  }
});

// PayPal-Name geaendert (Feld verlassen oder Enter): speichern und neu rechnen
$("g-ergebnis").addEventListener("change", async (e) => {
  const feld = e.target;
  if (!feld.dataset.paypal) return;
  try {
    await api("/api/paypal", "POST", { name: feld.dataset.paypal, paypal: feld.value });
    meldung("PayPal-Name gespeichert", true);
  } finally {
    rechneGemeinsam();
  }
});
