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

/** Wie `maskDateInput`, nur für `HH:MM`. */
export function maskTimeInput(raw: string): string {
  const ds = digits(raw, 4);
  if (ds.length <= 2) return ds;
  return `${ds.slice(0, 2)}:${ds.slice(2)}`;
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
