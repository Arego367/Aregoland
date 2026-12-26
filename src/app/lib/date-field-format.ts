/**
 * Anzeige- und Tipp-Format für die Datums- und Uhrzeit-Form des Eingabefelds
 * (`0 App Module.md` 0.1.37). Reine Funktionen, damit die Formatlogik ohne
 * Oberfläche prüfbar bleibt — wie `calendar-grid.ts`.
 *
 * Der Wert nach außen bleibt immer maschinenlesbar (ISO 8601): `YYYY-MM-DD`
 * fürs Datum, `HH:MM` (24 Stunden) für die Uhrzeit — dieselbe Form, die die
 * abgelösten `<input type="date">`/`type="time"` schon lieferten. Getippt und
 * angezeigt wird dagegen in der Reihenfolge der eingestellten Sprache; welche
 * das ist, sagt `Intl`, nicht eine eigene Tabelle.
 */

/**
 * The year for a short date, only when it is not this year (6582av): „So.,
 * 26.12." a year ahead reads like today, „So., 26.12.2027" does not. Spread
 * into the format options of a date that may lie in another year.
 */
export function yearIfOther(day: Date): { year?: "numeric" } {
  return day.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
}

export type DateFieldPart = "day" | "month" | "year";

export interface DateMask {
  /** Reihenfolge der Felder in dieser Sprache, z.B. Tag → Monat → Jahr. */
  order: DateFieldPart[];
  /** Trennzeichen zwischen den Feldern, z.B. „." oder „/". */
  separator: string;
}

const PART_LENGTH: Record<DateFieldPart, number> = { day: 2, month: 2, year: 4 };

/** Reihenfolge und Trennzeichen der Sprache — aus `Intl`, nicht aus einer Liste. */
export function dateMask(locale: string): DateMask {
  const order: DateFieldPart[] = [];
  let separator = ".";
  try {
    const parts = new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).formatToParts(new Date(2024, 0, 2));
    for (const p of parts) {
      if (p.type === "day" || p.type === "month" || p.type === "year") order.push(p.type);
      else if (p.type === "literal" && order.length > 0 && order.length < 3) {
        // Das erste Trennzeichen zwischen zwei Feldern zählt; führende oder
        // nachgestellte Literale (z.B. das „年" mancher Schreibweisen) nicht.
        const trimmed = p.value.trim();
        if (trimmed) separator = trimmed;
      }
    }
  } catch {
    // Unbekanntes Sprachkürzel — mit der europäischen Reihenfolge weitermachen.
  }
  if (order.length !== 3) return { order: ["day", "month", "year"], separator: "." };
  return { order, separator };
}

/** Der Platzhalter der Sprache, z.B. „TT.MM.JJJJ" — die Kürzel kommen von außen. */
export function datePlaceholder(mask: DateMask, letters: Record<DateFieldPart, string>): string {
  return mask.order.map((p) => letters[p]).join(mask.separator);
}

/** Nur Ziffern, auf `max` gekürzt. */
function digits(raw: string, max: number): string {
  return raw.replace(/\D/g, "").slice(0, max);
}

/**
 * Was beim Tippen im Feld stehen soll: die Ziffern des Nutzers, gruppiert und
 * mit dem Trennzeichen der Sprache verbunden. Ein Trennzeichen steht nur
 * ZWISCHEN gefüllten Gruppen — sonst käme man mit der Rücktaste nie an der
 * gerade gesetzten Trennung vorbei.
 */
export function maskDateInput(raw: string, mask: DateMask): string {
  const ds = digits(raw, 8);
  const groups: string[] = [];
  let at = 0;
  for (const part of mask.order) {
    if (at >= ds.length) break;
    groups.push(ds.slice(at, at + PART_LENGTH[part]));
    at += PART_LENGTH[part];
  }
  return groups.join(mask.separator);
}

/** `YYYY-MM-DD` → Anzeige-Text der Sprache. Leerer/ungültiger Wert → leer. */
export function formatIsoDate(iso: string, mask: DateMask): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return "";
  const value: Record<DateFieldPart, string> = { year: m[1], month: m[2], day: m[3] };
  return mask.order.map((p) => value[p]).join(mask.separator);
}

/**
 * `YYYY-MM-DD` → Anzeige-Text der Sprache, für Listen und Zeilen außerhalb des
 * Eingabefelds (Ferien, Abwesenheiten, Suchfilter). Ein Wert, der kein ISO-Datum
 * ist, bleibt, wie er ist — lieber roh als leer.
 */
export function formatIsoDateIn(iso: string, locale: string): string {
  return formatIsoDate(iso, dateMask(locale)) || iso;
}

/**
 * Anzeige-Text → `YYYY-MM-DD`, oder `null`, wenn er (noch) kein echtes Datum
 * ergibt. Der 31. Februar fällt hier durch: das Kalender-Datum muss nach dem
 * Umweg über `Date` unverändert wieder herauskommen.
 */
export function parseLocalDate(text: string, mask: DateMask): string | null {
  const ds = digits(text, 8);
  if (ds.length !== 8) return null;
  const value: Partial<Record<DateFieldPart, number>> = {};
  let at = 0;
  for (const part of mask.order) {
    value[part] = Number(ds.slice(at, at + PART_LENGTH[part]));
    at += PART_LENGTH[part];
  }
  const { year, month, day } = value as Record<DateFieldPart, number>;
  if (!year || !month || !day) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// --- Uhrzeit: jede Ziffer behält ihren Platz (0.1.37, 4123) ---------------
//
// Das Uhrzeit-Feld schiebt nichts nach. Bis 4123 lief es wie das Datum: alle
// Ziffern hintereinander, der Doppelpunkt danach eingesetzt — wer in „10:35"
// die 0 löschte, bekam „13:5". Jetzt steht der Doppelpunkt fest, jede der vier
// Stellen ist ein Platz: Löschen leert EINEN Platz („1_:35"), eine getippte
// Ziffer überschreibt den Platz an der Marke und springt über den Doppelpunkt.

/** Ein leerer Platz. */
export const TIME_GAP = "_";
/** Das Feld ohne eine Ziffer. */
export const TIME_BLANK = "__:__";
/** Die vier Plätze im Text `hh:mm` (Index 2 ist der Doppelpunkt). */
const TIME_PLACES = [0, 1, 3, 4] as const;

/** Text und Marke nach einer Bearbeitung. */
export interface TimeEdit {
  text: string;
  caret: number;
}

/** Der Text als fünf Zeichen mit festem Doppelpunkt; „" und Fremdes werden leere Plätze. */
export function timeSlotsText(text: string): string {
  const chars = TIME_BLANK.split("");
  for (const i of TIME_PLACES) {
    const c = text[i];
    if (c && c >= "0" && c <= "9") chars[i] = c;
  }
  return chars.join("");
}

/** Die nächste Stelle ab `pos`, die ein Platz ist (der Doppelpunkt wird übersprungen). */
function placeAt(pos: number): number {
  return pos === 2 ? 3 : pos;
}

/** Die Plätze im Bereich `[from, to)` leeren. */
function clearPlaces(chars: string[], from: number, to: number): void {
  for (const i of TIME_PLACES) if (i >= from && i < to) chars[i] = TIME_GAP;
}

/**
 * Ziffern an der Marke tippen: eine Markierung wird erst geleert, dann
 * überschreibt jede Ziffer den Platz an der Marke. Hinter dem letzten Platz
 * geht nichts mehr hinein.
 */
export function typeTimeDigits(text: string, start: number, end: number, typed: string): TimeEdit {
  const chars = timeSlotsText(text).split("");
  if (end > start) clearPlaces(chars, start, end);
  let pos = placeAt(start);
  for (const d of typed) {
    if (d < "0" || d > "9") continue;
    if (pos > 4) break;
    chars[pos] = d;
    pos = placeAt(pos + 1);
  }
  return { text: chars.join(""), caret: Math.min(pos, 5) };
}

/**
 * Löschen: eine Markierung leert ihre Plätze; sonst leert Rücktaste den Platz
 * VOR der Marke und Entfernen den Platz HINTER ihr. Nichts rückt nach.
 */
export function eraseTimePlace(text: string, start: number, end: number, back: boolean): TimeEdit {
  const chars = timeSlotsText(text).split("");
  if (end > start) {
    clearPlaces(chars, start, end);
    return { text: chars.join(""), caret: start };
  }
  if (back) {
    let pos = start - 1;
    if (pos === 2) pos = 1;
    if (pos < 0) return { text: chars.join(""), caret: 0 };
    chars[pos] = TIME_GAP;
    return { text: chars.join(""), caret: pos };
  }
  const pos = placeAt(start);
  if (pos > 4) return { text: chars.join(""), caret: 5 };
  chars[pos] = TIME_GAP;
  return { text: chars.join(""), caret: pos };
}

/**
 * Was ein Eingabe-Ereignis übrig ließ, auf die Plätze zurückführen — für
 * Tastaturen, deren Eingabe sich vorher nicht abfangen lässt. `raw` ist der
 * neue Feldinhalt, `caret` die Marke danach, `before` der Text davor.
 */
export function settleTimeText(before: string, raw: string, caret: number): TimeEdit {
  const prev = timeSlotsText(before);
  if (raw.length > prev.length) {
    // Eingefügt: die neuen Zeichen stehen vor der Marke.
    const n = raw.length - prev.length;
    return typeTimeDigits(prev, caret - n, caret - n, raw.slice(caret - n, caret));
  }
  if (raw.length < prev.length) {
    // Gelöscht: ab der Marke fehlen so viele Zeichen.
    const n = prev.length - raw.length;
    return eraseTimePlace(prev, caret, caret + n, true);
  }
  return { text: prev, caret: Math.min(caret, 5) };
}

/** Der Text als Wert: `HH:MM`, wenn alle Plätze gefüllt und gültig sind, sonst `null`. */
export function timeTextValue(text: string): string | null {
  if (text.includes(TIME_GAP) || text.length !== 5) return null;
  return parseTimeText(text);
}

/** Steht keine einzige Ziffer mehr im Feld? */
export function timeTextEmpty(text: string): boolean {
  return !/[0-9]/.test(text);
}

/** `HH:MM` prüfen (24 Stunden). Ungültig oder unvollständig → `null`. */
export function parseTimeText(text: string): string | null {
  const ds = digits(text, 4);
  if (ds.length !== 4) return null;
  const h = Number(ds.slice(0, 2));
  const m = Number(ds.slice(2));
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** `HH:MM` → Anzeige-Text. Leerer/ungültiger Wert → leer. */
export function formatIsoTime(iso: string): string {
  return parseTimeText(iso) ?? "";
}
