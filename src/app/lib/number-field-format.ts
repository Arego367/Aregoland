/**
 * Anzeige- und Tipp-Format des Zahlen-Feldes (`0 App Module.md` 0.1.31). Reine
 * Funktionen, damit die Deutung der Zahl ohne Oberfläche prüfbar bleibt — wie
 * `date-field-format.ts` beim Eingabefeld (0.1.37).
 *
 * Nach außen geht immer eine echte `number` (JS-Notation mit Punkt). Getippt
 * und angezeigt wird dagegen im Trenner der eingestellten App-Sprache; welcher
 * das ist, sagt `Intl` — nicht eine eigene Liste und schon gar nicht der
 * Browser, der seine eigene Sprache spricht. Genau daran zerbrach das native
 * `<input type="number">`: dort räumte der Browser den Wert nach SEINER Sprache
 * auf, und aus getipptem „2,50" wurde still „250".
 */

/** Dezimaltrenner der Sprache, z.B. „," (de) oder „." (en). */
export function decimalSeparator(locale: string): string {
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(1.5);
    const found = parts.find((p) => p.type === "decimal");
    if (found?.value) return found.value;
  } catch {
    // Unbekanntes Sprachkürzel — mit dem Punkt weitermachen.
  }
  return ".";
}

/** Der Wert als Text im Trenner der Sprache; `null` → leeres Feld. */
export function formatNumberValue(value: number | null | undefined, separator: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return String(value).replace(".", separator);
}

/**
 * Was von einer Eingabe übrig bleibt: Ziffern, höchstens EIN Dezimaltrenner
 * (nur wenn `decimal`) und ein Minus ganz vorne (nur wenn `allowNegative`).
 * Alles andere fällt weg — dadurch gibt es keine halb geräumten Zeichenketten,
 * die später jemand anders deuten müsste.
 */
export function sanitizeNumberInput(
  raw: string,
  opts: { decimal: boolean; allowNegative: boolean },
): string {
  let out = "";
  let separatorSeen = false;
  for (const ch of raw) {
    if (ch >= "0" && ch <= "9") {
      out += ch;
      continue;
    }
    if (ch === "-" && opts.allowNegative && out === "") {
      out += ch;
      continue;
    }
    if ((ch === "," || ch === ".") && opts.decimal && !separatorSeen) {
      separatorSeen = true;
      out += ch;
    }
  }
  return out;
}

/**
 * Der getippte Text als Zahl. **Komma und Punkt gelten beide als Trenner** —
 * unabhängig davon, welche Sprache Browser oder Gerät sprechen.
 *
 * `null` = leeres Feld (der Aufrufer deutet das, z.B. „Unbegrenzt"),
 * `undefined` = (noch) keine gültige Zahl, etwa ein einzelnes „-" oder „,"
 * mitten im Tippen. Der Aufrufer lässt den Wert dann unberührt, statt eine
 * halbe Eingabe nach außen zu melden.
 */
export function parseNumberText(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const normalized = trimmed.replace(",", ".");
  // Mindestens eine Ziffer, höchstens ein Punkt, Minus nur vorne.
  if (!/^-?\d*\.?\d*$/.test(normalized) || !/\d/.test(normalized)) return undefined;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : undefined;
}
