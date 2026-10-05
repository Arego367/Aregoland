// Speicher-Limit des Nest-Geräts (Aufgabe 577c).
//
// Der Besitzer tippt ein Limit selbst ein (z.B. „500 GB", „2 TB"). Dieses Modul
// ist reine, seiteneffekt-freie Mathematik — Limit parsen, Auslastung gegen das
// Limit bewerten, Warn-Stufe bei 80–90 % bestimmen. Damit eigenständig (Node)
// testbar (der Smoke dazu fiel im Schnitt 2870a69d). Die echte Auslastung (Summe der
// gespeicherten Objekte) liefert der Storage-Adapter; der Monitor (index.js)
// verdrahtet beides und loggt sichtbar — nichts läuft still (Deckblatt 577).

const UNIT_FACTORS = {
  b: 1,
  kb: 1000 ** 1,
  mb: 1000 ** 2,
  gb: 1000 ** 3,
  tb: 1000 ** 4,
  pb: 1000 ** 5,
  // Binär-Schreibweisen (KiB/MiB/…) ebenfalls akzeptieren.
  kib: 1024 ** 1,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
  pib: 1024 ** 5,
};

/**
 * Parst eine vom Besitzer eingetippte Limit-Angabe in Bytes. Akzeptiert „500GB",
 * „2 TB", „1,5 tb" (Komma oder Punkt), reine Zahlen (= GB als bequemer Default).
 * Gibt eine positive Byte-Zahl zurück oder null bei ungültiger/leerer Eingabe
 * (= kein Limit).
 */
export function parseStorageLimit(input) {
  if (input == null) return null;
  const s = String(input).trim().toLowerCase().replace(',', '.');
  if (!s) return null;
  const m = s.match(/^([0-9]*\.?[0-9]+)\s*([a-z]+)?$/);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = m[2] ?? 'gb'; // reine Zahl → GB
  const factor = UNIT_FACTORS[unit];
  if (!factor) return null;
  return Math.round(value * factor);
}

/** Menschen-lesbare Byte-Größe (GB/TB, eine Nachkommastelle). */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n >= UNIT_FACTORS.tb) return `${(n / UNIT_FACTORS.tb).toFixed(1)} TB`;
  if (n >= UNIT_FACTORS.gb) return `${(n / UNIT_FACTORS.gb).toFixed(1)} GB`;
  if (n >= UNIT_FACTORS.mb) return `${(n / UNIT_FACTORS.mb).toFixed(1)} MB`;
  if (n >= UNIT_FACTORS.kb) return `${(n / UNIT_FACTORS.kb).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

/** Warn-Stufen: ab 80 % „warn", ab 90 % „critical", ab 100 % „full". */
export const QUOTA_WARN_RATIO = 0.8;
export const QUOTA_CRITICAL_RATIO = 0.9;

/**
 * Bewertet die aktuelle Auslastung gegen das Limit. Ohne Limit (null) gibt es
 * keine Warnung (level 'none', ratio null). Mit Limit:
 *  - ratio = used / limit (0..>1)
 *  - level: 'ok' (<80 %) | 'warn' (80–90 %) | 'critical' (90–100 %) | 'full' (≥100 %)
 *  - accepts(size): passt ein neues Objekt der Größe `size` noch ins Limit?
 */
export function evaluateQuota(usedBytes, limitBytes) {
  const used = Math.max(0, Number(usedBytes) || 0);
  if (limitBytes == null) {
    return { hasLimit: false, used, limit: null, ratio: null, percent: null, level: 'none', remaining: null };
  }
  const limit = Math.max(0, Number(limitBytes) || 0);
  const ratio = limit > 0 ? used / limit : 1;
  const remaining = Math.max(0, limit - used);
  let level = 'ok';
  if (ratio >= 1) level = 'full';
  else if (ratio >= QUOTA_CRITICAL_RATIO) level = 'critical';
  else if (ratio >= QUOTA_WARN_RATIO) level = 'warn';
  return {
    hasLimit: true,
    used,
    limit,
    ratio,
    percent: Math.round(ratio * 100),
    level,
    remaining,
  };
}

/** Passt ein neues Objekt der Größe `size` noch unter das Limit? */
export function quotaAccepts(usedBytes, limitBytes, size) {
  if (limitBytes == null) return true; // kein Limit
  const used = Math.max(0, Number(usedBytes) || 0);
  const add = Math.max(0, Number(size) || 0);
  return used + add <= Number(limitBytes);
}
