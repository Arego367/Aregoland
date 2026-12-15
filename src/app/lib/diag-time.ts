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
 *
 * 3642bk: the layout runs in the core (`core/src/cards/app/diag.rs`).
 *
 * 6398: a recording's text leaves the device when the person shares it, taps
 * „Jetzt senden" or „Automatisch senden" stands on — so its times stand in UTC
 * ({@link REPORT_ZONE}), never in the device's zone (privacy §5: the time zone
 * stays on the device). {@link deviceZone} is for texts that stay here (diary).
 */
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/** `[instant ms, getTimezoneOffset() minutes]` for every valid instant of `instants`. */
export function deviceZone(instants: readonly unknown[]): [number, number][] {
  const zone: [number, number][] = [];
  for (const v of instants) {
    const t = new Date(v as number).getTime();
    if (Number.isFinite(t)) zone.push([t, new Date(t).getTimezoneOffset()]);
  }
  return zone;
}

interface ClockAnswer {
  clockTime: string;
  dayLabel: string;
  dayMarker: string;
}

/** 6398: the zone of every shareable diagnostics text — none, so the core reads UTC. */
export const REPORT_ZONE: readonly [number, number][] = [];

function clock(ms: number): ClockAnswer {
  return queryCard<ClockAnswer>(CoreCard.App, { diag: { q: "clock", ms, zone: REPORT_ZONE } });
}

/** `HH:MM:SS.mmm` in UTC (6398). */
export function clockTime(ms: number): string {
  return clock(ms).clockTime;
}

/** The calendar day in UTC, `TT.MM.JJJJ` (6398). */
export function dayLabel(ms: number): string {
  return clock(ms).dayLabel;
}

/** Die Tages-Marke, die vor den Zeilen eines Tages steht. */
export function dayMarker(ms: number): string {
  return clock(ms).dayMarker;
}

/**
 * Die Zeilen eines Mitschnitts: Uhrzeit, Abstand zur vorigen Zeile, Ereignis —
 * mit einer Tages-Marke vor der ersten Zeile und bei jedem Datumswechsel.
 * (3390: whole milliseconds; 3630j: a counted line says how often and until
 * when — both in the core.)
 */
export function entryLines(entries: readonly { t: number; ev: string; d?: string; n?: number; tl?: number }[]): string[] {
  return queryCard<string[]>(CoreCard.App, { diag: { q: "lines", entries, zone: REPORT_ZONE } });
}
