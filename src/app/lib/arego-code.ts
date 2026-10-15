/**
 * Einheitliches QR-System (Aufgabe 582a) — Typ-Kennzeichen-Codec
 *
 * Das Fundament aller Aregoland-QR-Codes: JEDER erzeugte Code trägt ein internes,
 * für den Nutzer unsichtbares Typ-Kennzeichen (Kontakt / Gerät / Haus / erweiterbar).
 * Darauf setzen die Zugangspunkte (Erzeugung, Schritt c) und der eine universelle
 * Scanner (Schritt b) auf: der Scanner liest das Kennzeichen und bietet automatisch
 * das Richtige an („Kontakt — hinzufügen?" / „Gerät — koppeln?" / „Haus — beitreten?"),
 * der Nutzer muss vorher nichts wählen.
 *
 * Wire-Format: `AG1<t>:<body>` — `AG1` = Schema + Format-Version 1, `<t>` = EIN
 * Typ-Zeichen (c/d/s), dann `:` und der typ-eigene Rumpf. Nur 5 Zeichen Overhead —
 * bewusst schlank (582a/580: Codes nicht überladen, sonst werden sie dicht und
 * schlecht scanbar). Der Rumpf bleibt das, was der jeweilige Typ ohnehin trägt:
 *
 *  - contact  `<kurzcode>.<nachweis>` (share.ts, `contactQrBody`) — der 6-Zeichen-
 *             Kurzcode und daneben der Anwesenheits-Nachweis aus 1349e. **Ein
 *             Stempel, eine Bedeutung:** `AG1c` heißt seit 599f genau das und
 *             sonst nichts, und erzeugt wird auch nur noch das (einzige Stelle:
 *             `QRCodeScreen`). Bis 1349g stand hier „base64(ContactSharePayload)",
 *             und das war die alte Gestalt — beides unter demselben Stempel hieß,
 *             dass der Leser am Inhalt raten musste, was vor ihm liegt. Diese alte
 *             Gestalt kann nur noch von einem Gerät mit älterer App kommen; sie
 *             wird in `scan-classify.ts` als Bestand behandelt, nicht als zweiter
 *             gleichberechtigter Sinn. (Der getippte Kurzcode bleibt unmarkiert/bar
 *             — er muss von Hand eingebbar sein; nur seine QR-Darstellung wird
 *             gestempelt.)
 *  - device   `<deviceId>:<rohPunkt-b64url>` (device-pairing.ts) — Geräte-Kopplung.
 *  - space    Haus-Einladungs-Kurzcode (oder alt: base64-Payload) — Beitritt (599i).
 *  - child    nackte Eltern-Geräte-ID — Kind-Verknüpfung (599i).
 *
 * Neue Typen reihen sich ein, indem sie HIER ein Zeichen bekommen — kein Insel-QR
 * mit eigenem Präfix mehr.
 *
 * **Zwei eigene Codes stehen absichtlich draußen, und das bleibt so** (1349g):
 * der Design-Code ist eine Web-Adresse (`?theme=AT1…`), damit auch eine fremde
 * Kamera-App etwas damit anfangen kann, und der Überweisungs-Code ist ein
 * GiroCode/EPC, damit eine Bank-App ihn liest. Ihnen ein `AG1`-Präfix zu
 * verpassen wäre das Gegenteil von **A13** — Standards übernehmen, nicht neu
 * erfinden. Gelesen werden sie trotzdem: `lib/scan-classify.ts` kennt sie, der
 * Scanner lernt sie, nicht umgekehrt. Legacy-Codes (alte Präfixe wie `ADP1:`, bares base64,
 * barer Kurzcode, `AC-…`) tragen KEIN Kennzeichen; deren Erkennung bleibt die
 * tolerante Fallback-Klassifizierung des Scanners (Schritt b), dieser Codec stempelt
 * nur das Neue.
 */

/** Die bekannten Aregoland-Code-Typen. Erweiterbar — neuer Typ bekommt ein Zeichen. */
export type AregoCodeType = "contact" | "device" | "space" | "child" | "vault";

/** Schema + Format-Version. Bei einem inkompatiblen Wire-Bruch auf `AG2` heben. */
const SCHEME = "AG1";

/** Typ → EIN Zeichen (schlank). */
const TYPE_CHAR: Record<AregoCodeType, string> = {
  contact: "c",
  device: "d",
  space: "s",
  // 599i: Kind-Verknüpfung (Eltern-Code, den ein Kind scannt). `k` = Kind.
  child: "k",
  // 597am: a browser extension asks to become a vault device (read-only, the
  // password vault only). Its own letter on purpose: read as `device` it would
  // be handed the whole account.
  vault: "v",
};

/** Zeichen → Typ (Umkehrung von TYPE_CHAR). */
const CHAR_TYPE: Record<string, AregoCodeType> = {
  c: "contact",
  d: "device",
  s: "space",
  k: "child",
  v: "vault",
};

/**
 * Stempelt einen Rumpf mit dem Typ-Kennzeichen: `AG1<t>:<body>`.
 * Der Aufrufer übergibt nur seinen typ-eigenen Rumpf (siehe Datei-Kopf).
 */
export function stampAregoCode(type: AregoCodeType, body: string): string {
  return `${SCHEME}${TYPE_CHAR[type]}:${body}`;
}

/**
 * Liest einen gestempelten Code: gibt Typ + Rumpf zurück oder null, wenn der String
 * kein Aregoland-Typ-Kennzeichen trägt (dann ist es ein Legacy-/Fremd-Code, den der
 * Scanner über seine tolerante Klassifizierung behandelt).
 */
export function parseAregoCode(raw: string): { type: AregoCodeType; body: string } | null {
  const s = raw.trim();
  // `AG1` + Typ-Zeichen + `:` = SCHEME.length + 2 Zeichen Kopf.
  if (!s.startsWith(SCHEME)) return null;
  if (s[SCHEME.length + 1] !== ":") return null;
  const type = CHAR_TYPE[s[SCHEME.length]];
  if (!type) return null;
  return { type, body: s.slice(SCHEME.length + 2) };
}

/** Schneller Peek: nur den Typ eines gestempelten Codes (oder null). */
export function aregoCodeType(raw: string): AregoCodeType | null {
  return parseAregoCode(raw)?.type ?? null;
}
