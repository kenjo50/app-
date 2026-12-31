"""Teilen und Bezahlen: Wer hat seine Ausgleichszahlung schon erledigt?

Baut auf `kasse.gemeinsamer_ausgleich` auf. Zu jeder Zahlung (von -> an, Betrag)
einer Abrechnung wird gemerkt, ob sie bezahlt ist. Spieler koennen einen
PayPal.me-Namen hinterlegen, dann gibt es zu jeder Zahlung einen fertigen Link.
"""

import re

from poker import kasse


def _schluessel(abend_ids, von, an, betrag_cent):
    """Eindeutiger Text fuer eine Zahlung innerhalb einer Abrechnung."""
    abende = ",".join(str(i) for i in sorted(set(abend_ids)))
    return f"{abende}|{von}|{an}|{betrag_cent}"


def bereinige_paypal(text):
    """"https://paypal.me/AnnaM" oder "@AnnaM" -> "AnnaM"; leer -> None."""
    name = (text or "").strip()
    name = re.sub(r"^https?://", "", name, flags=re.IGNORECASE)
    name = re.sub(r"^(www\.)?paypal\.(me|com/paypalme)/", "", name, flags=re.IGNORECASE)
    name = name.lstrip("@").split("/")[0].strip()
    if name == "":
        return None
    if not re.fullmatch(r"[A-Za-z0-9]{1,20}", name):
        raise ValueError("PayPal.me-Name: nur Buchstaben und Ziffern, hoechstens 20 Zeichen")
    return name


def setze_paypal(verbindung, name, paypal):
    """Hinterlegt (oder loescht) den PayPal.me-Namen eines Spielers."""
    bereinigt = bereinige_paypal(paypal)
    treffer = verbindung.execute(
        "UPDATE spieler SET paypal = ? WHERE name = ?", (bereinigt, name)).rowcount
    if treffer == 0:
        raise ValueError(f"Spieler {name} gibt es nicht")
    verbindung.commit()
    return bereinigt


def paypal_link(paypal, betrag_cent):
    """Link, der PayPal direkt mit Empfaenger und Betrag oeffnet."""
    return f"https://paypal.me/{paypal}/{betrag_cent // 100}.{betrag_cent % 100:02d}EUR"


def abrechnung(verbindung, abend_ids):
    """Wie `kasse.gemeinsamer_ausgleich`, dazu pro Zahlung Status und PayPal-Link.

    Jede Zahlung bekommt "bezahlt" (True/False), "paypal" (Name des Empfaengers oder
    None) und "paypal_link". Dazu "offen_cent"/"bezahlt_cent" und "paypal" {name: PayPal-Name}
    fuer alle Spieler der Abrechnung.
    """
    ergebnis = kasse.gemeinsamer_ausgleich(verbindung, abend_ids)
    ids = [a["id"] for a in ergebnis["abende"]]
    paypal = {}
    for s in ergebnis["spieler"]:
        zeile = verbindung.execute(
            "SELECT paypal FROM spieler WHERE name = ?", (s["name"],)).fetchone()
        paypal[s["name"]] = zeile[0] if zeile else None
    offen = 0
    bezahlt = 0
    for z in ergebnis["ausgleich"]["zahlungen"]:
        schluessel = _schluessel(ids, z["von"], z["an"], z["betrag_cent"])
        z["bezahlt"] = verbindung.execute(
            "SELECT 1 FROM zahlungsstatus WHERE schluessel = ?", (schluessel,)).fetchone() is not None
        z["paypal"] = paypal[z["an"]]
        z["paypal_link"] = paypal_link(z["paypal"], z["betrag_cent"]) if z["paypal"] else None
        if z["bezahlt"]:
            bezahlt += z["betrag_cent"]
        else:
            offen += z["betrag_cent"]
    ergebnis["paypal"] = paypal
    ergebnis["offen_cent"] = offen
    ergebnis["bezahlt_cent"] = bezahlt
    return ergebnis


def setze_bezahlt(verbindung, abend_ids, von, an, betrag_cent, bezahlt, zeitpunkt=None):
    """Merkt sich, ob eine Zahlung der Abrechnung erledigt ist."""
    aktuell = kasse.gemeinsamer_ausgleich(verbindung, abend_ids)
    passend = [z for z in aktuell["ausgleich"]["zahlungen"]
               if z["von"] == von and z["an"] == an and z["betrag_cent"] == betrag_cent]
    if not passend:
        raise ValueError("Diese Zahlung gehoert nicht (mehr) zur Abrechnung")
    schluessel = _schluessel([a["id"] for a in aktuell["abende"]], von, an, betrag_cent)
    if bezahlt:
        verbindung.execute(
            "INSERT OR REPLACE INTO zahlungsstatus (schluessel, bezahlt_am) VALUES (?, ?)",
            (schluessel, kasse._jetzt_text(zeitpunkt)))
    else:
        verbindung.execute("DELETE FROM zahlungsstatus WHERE schluessel = ?", (schluessel,))
    verbindung.commit()
    return abrechnung(verbindung, abend_ids)
