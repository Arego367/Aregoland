/**
 * Uhrzeit und Tages-Marke der teilbaren Mitschnitte (Sonden in `diagnostics.ts`,
 * Anruf-Diagnose in `call-diagnostics.ts`) — eine Stelle für beide, damit sie
 * gleich aussehen.
 *
 * 3360: Eine Zeile trägt nur die Uhrzeit. Läuft ein Mitschnitt über Mitternacht
 * oder über mehrere Tage (240 Einträge können eine Woche umfassen), stand
 * `08:47` vom Montag direkt unter `18:42` vom Sonntag, und beim Lesen war die
 * Reihenfolge nicht mehr zu erkennen. Darum steht vor der ersten Zeile und bei
 * jedem Datumswechsel eine Tages-Marke ({@link dayMarker}).
 */

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
function three(n: number): string {
  return n < 10 ? `00${n}` : n < 100 ? `0${n}` : String(n);
}

/** `HH:MM:SS.mmm` in Gerätezeit. */
export function clockTime(ms: number): string {
  const dt = new Date(ms);
  return `${two(dt.getHours())}:${two(dt.getMinutes())}:${two(dt.getSeconds())}.${three(dt.getMilliseconds())}`;
}

/** Der Kalendertag in Gerätezeit, `TT.MM.JJJJ`. */
export function dayLabel(ms: number): string {
  const dt = new Date(ms);
  return `${two(dt.getDate())}.${two(dt.getMonth() + 1)}.${dt.getFullYear()}`;
}

/** Die Tages-Marke, die vor den Zeilen eines Tages steht. */
export function dayMarker(ms: number): string {
  return `── ${dayLabel(ms)} ──`;
}

/**
 * Die Zeilen eines Mitschnitts: Uhrzeit, Abstand zur vorigen Zeile, Ereignis —
 * mit einer Tages-Marke vor der ersten Zeile und bei jedem Datumswechsel.
 */
export function entryLines(entries: readonly { t: number; ev: string; d?: string; n?: number; tl?: number }[]): string[] {
  const lines: string[] = [];
  let prev = entries.length ? entries[0].t : 0;
  let day = "";
  for (const e of entries) {
    const label = dayLabel(e.t);
    if (label !== day) {
      day = label;
      lines.push(dayMarker(e.t));
    }
    // 3390: whole milliseconds — a clock that is not the plain system one (a
    // test run's controlled clock) hands out fractions, and the line read
    // „+10767.02587890625ms" (#42).
    const sincePrev = Math.round(e.t - prev);
    prev = e.t;
    const delta = sincePrev > 0 ? `+${sincePrev}ms` : "+0ms";
    const detail = e.d ? `  ${e.d}` : "";
    // 3630j: a line counted on its first entry says how often and until when.
    const times = e.n && e.n > 1 ? `  ×${e.n}${e.tl && e.tl !== e.t ? `, zuletzt ${clockTime(e.tl)}` : ""}` : "";
    lines.push(`${clockTime(e.t)}  ${delta.padStart(8)}  ${e.ev}${detail}${times}`);
  }
  return lines;
}
