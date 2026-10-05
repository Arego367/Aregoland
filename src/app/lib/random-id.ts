/**
 * Kennungen, die nicht zu erraten sind (2944c #17).
 *
 * Termin-, Vorschlags- und Anfrage-Kennungen reisen über die Leitung und wirken
 * dort wie ein Schlüssel: wer die Kennung eines Termin-Wunsches oder einer
 * Terminanfrage kennt, kann eine Antwort darauf schicken. Die frühere Form
 * `Date.now()` + sechs Zeichen aus `Math.random()` ließ sich aus dem
 * Zeitpunkt fast ganz ableiten. Darum hier `crypto.randomUUID()` (122 Bit aus
 * dem Zufallsgenerator des Systems).
 *
 * Die Absender-Bindung an die Leitung bleibt die eigentliche Sperre; die
 * Kennung ist nur die zweite Schicht.
 */

/** Eine frische, nicht ableitbare Kennung — optional mit Vorsilbe (`slotreq-…`). */
export function generateId(prefix?: string): string {
  const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : fallbackUuid();
  return prefix ? `${prefix}-${id}` : id;
}

/** Nur für Umgebungen ohne `randomUUID` (ältere WebViews): dieselben 122 Bit aus `getRandomValues`. */
function fallbackUuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
