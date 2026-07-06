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

export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

/** Klemmt einen Epoch-Millis-Wert auf höchstens „jetzt + Toleranz" (sonst `jetzt`). */
export function clampFutureMs(ms: number, now: number = Date.now()): number {
  return ms > now + MAX_FUTURE_SKEW_MS ? now : ms;
}

/** Zeitstempel-Feldnamen in `DeviceSyncEvent` — alle ISO-Strings. */
const TS_FIELDS = new Set(["ts", "updatedAt"]);

/**
 * Läuft ein empfangenes Ereignis (inkl. verschachtelter Datensätze und
 * Schnappschuss-Listen) durch und klemmt jeden implausibel weit in der Zukunft
 * liegenden `ts`/`updatedAt`-Zeitstempel auf die Empfangszeit. Verändert das
 * Objekt an Ort und Stelle. Tiefen-begrenzt gegen pathologische Verschachtelung.
 */
export function clampFutureTimestamps(value: unknown, depth = 0): void {
  if (depth > 6 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) clampFutureTimestamps(item, depth + 1);
    return;
  }
  const obj = value as Record<string, unknown>;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const max = now + MAX_FUTURE_SKEW_MS;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string" && TS_FIELDS.has(k)) {
      const t = Date.parse(v);
      if (Number.isFinite(t) && t > max) obj[k] = nowIso;
    } else if (v !== null && typeof v === "object") {
      clampFutureTimestamps(v, depth + 1);
    }
  }
}
