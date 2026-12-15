/**
 * 710e — Zukunfts-Zeitstempel-Klemme für den Geräte-Abgleich.
 *
 * Der Last-Write-Wins-Abgleich (jeder Domänen-Handler vergleicht `updatedAt`/
 * `ts`) VERTRAUT den Zeitstempeln der eigenen Geschwister-Geräte. Ein Gerät mit
 * falsch (weit in die Zukunft) gestellter Systemuhr würde dadurch JEDEN
 * Vergleich dauerhaft gewinnen und echte spätere Änderungen der anderen Geräte
 * nie mehr durchlassen — auch nach mehreren Schnappschuss-Runden.
 *
 * Gegenmittel: beim EMPFANG jeden Zeitstempel, der mehr als 5 Minuten hinter der
 * Empfangszeit liegt, auf die Empfangszeit klemmen. Ehrliche kleine Uhren-
 * Differenzen (< 5 Min) bleiben unangetastet — dieselbe Toleranz, mit der der
 * Signaling-Server signierte Zeitstempel prüft (`Math.abs(...) > 5*60*1000`).
 *
 * Das ist Robustheit, keine Sicherheit: alle verknüpften Geräte gehören
 * demselben Menschen, es geht nur um eine kaputte Uhr, nicht um einen Angreifer.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3996b: the clamp runs in the core's account card (part `sync`, start module,
// over `transport/sync/clock.rs`); this file is the adapter. The skew (5 min)
// is the core's `MAX_FUTURE_SKEW_MS`.

/**
 * 5985j: a time as it crosses to the core — a number, or `String(n)` for one
 * JSON cannot carry (NaN, ±Infinity); the core reads that text back.
 */
export function msWire(n: number): number | string {
  return Number.isFinite(n) ? n : String(n);
}

/** A time answer from the core: a number, or the text of one JSON cannot carry. */
export function msFromWire(v: number | string): number {
  return typeof v === "string" ? Number(v) : v;
}

/** Klemmt einen Epoch-Millis-Wert auf höchstens „jetzt + Toleranz" (sonst `jetzt`). */
export function clampFutureMs(ms: number, now: number = Date.now()): number {
  return msFromWire(queryCard<number | string>(CoreCard.Account, { sync: { q: "clampMs", ms: msWire(ms), now: msWire(now) } }));
}

/**
 * Läuft ein empfangenes Ereignis (inkl. verschachtelter Datensätze und
 * Schnappschuss-Listen) durch und klemmt jeden implausibel weit in der Zukunft
 * liegenden `ts`/`updatedAt`-Zeitstempel auf die Empfangszeit. Verändert das
 * Objekt an Ort und Stelle. Tiefen-begrenzt gegen pathologische Verschachtelung.
 *
 * The core names the paths to change (six levels deep, as before); they are
 * set here, so every caller's object changes in place as it always did.
 */
export function clampFutureTimestamps(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  const { now, paths } = queryCard<{ now: string; paths: Array<Array<string | number>> }>(
    CoreCard.Account, { sync: { q: "clampPaths", value: JSON.stringify(value) } },
  );
  for (const path of paths) {
    let at = value as Record<string | number, unknown>;
    for (const step of path.slice(0, -1)) at = at[step] as Record<string | number, unknown>;
    at[path[path.length - 1]] = now;
  }
}
