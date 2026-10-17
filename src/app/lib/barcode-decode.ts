/**
 * Our own 1D barcode reader (597bf) — the camera reads a customer card.
 * No third-party code, like `qr-decode.ts` beside it; the tables are the
 * encoder's (`barcode-encode.ts`), so what we draw and what we read agree.
 *
 * Formats: EAN-13, UPC-A (as EAN-13 with a leading 0), EAN-8, Code 128,
 * Code 39, ITF.
 *
 * How a frame is read: lines across the middle of the picture, both
 * horizontally and vertically (a card held upright), each line averaged over
 * three pixel rows, cut into dark/light runs at a local threshold, then every
 * decoder tries the runs forwards and backwards (a card upside down). A value
 * counts only when **two lines read the same** — a barcode is tall, so a real
 * one crosses many lines, while a misread or a pattern that only looks like
 * bars on one line does not repeat. EAN and Code 128 carry a check digit on
 * top; Code 39 and ITF have none, which is why the agreement is asked of all.
 */

import { CODE128_PATTERNS, CODE39_PATTERNS, ITF_PATTERNS, eanCheckDigit, type BarcodeFormat } from "./barcode-encode";

export interface BarcodeRead {
  format: BarcodeFormat;
  value: string;
}

/** Lines tried per direction, spread over the middle of the picture. */
const LINES = 15;
/** Lines that must read the same value. */
const AGREE = 2;
/** Below this light/dark spread on a line there is nothing to read. */
const MIN_CONTRAST = 40;

// ── runs ─────────────────────────────────────────────────────────────────────

/** Widths of alternating runs; `firstDark` says the colour of the first. */
interface Runs {
  widths: number[];
  firstDark: boolean;
}

/**
 * Cut a line of brightness values into runs. `win` is the half-width of the
 * window whose mean is the threshold; `globalShare` mixes in the line's
 * mid-grey (against noise in a white margin).
 */
export function toRuns(
  line: ArrayLike<number>,
  win = Math.max(16, Math.floor(line.length / 8)),
  globalShare = 0.5,
  hysteresis = 0.1,
): Runs | null {
  const n = line.length;
  if (n < 20) return null;
  let min = 255;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const v = line[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max - min < MIN_CONTRAST) return null;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + line[i];
  const mid = (min + max) / 2;
  const band = (max - min) * hysteresis;
  const widths: number[] = [];
  let firstDark = false;
  let cur: boolean | null = null;
  let len = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - win);
    const b = Math.min(n, i + win + 1);
    const local = (prefix[b] - prefix[a]) / (b - a);
    const thr = local * (1 - globalShare) + mid * globalShare;
    // A dead band around the threshold: noise at an edge must not flip it back and forth.
    const dark: boolean = cur === null ? line[i] < thr : cur ? line[i] < thr + band : line[i] < thr - band;
    if (cur === null) {
      cur = dark;
      firstDark = dark;
      len = 1;
    } else if (dark === cur) {
      len++;
    } else {
      widths.push(len);
      cur = dark;
      len = 1;
    }
  }
  widths.push(len);
  return { widths, firstDark };
}

/**
 * Runs at a threshold halfway between the local darkest and lightest pixel
 * within `win` pixels each side. Under blur a thin light gap between two bars
 * stays far below the paper's white, but it is still lighter than the bars
 * right beside it — this threshold follows that. A small dead band keeps noise
 * at an edge from flipping it; where the window is flat, the state holds.
 */
export function envelopeRuns(line: ArrayLike<number>, win: number): Runs | null {
  const n = line.length;
  if (n < 20) return null;
  let gmin = 255;
  let gmax = 0;
  for (let i = 0; i < n; i++) {
    if (line[i] < gmin) gmin = line[i];
    if (line[i] > gmax) gmax = line[i];
  }
  if (gmax - gmin < MIN_CONTRAST) return null;
  const flat = (gmax - gmin) * 0.15;
  // Edge positions, sub-pixel: where the line crosses the threshold between two pixels.
  const edges: number[] = [];
  let firstDark = false;
  let cur: boolean | null = null;
  for (let i = 0; i < n; i++) {
    let lmin = 255;
    let lmax = 0;
    for (let k = Math.max(0, i - win); k <= Math.min(n - 1, i + win); k++) {
      const v = line[k];
      if (v < lmin) lmin = v;
      if (v > lmax) lmax = v;
    }
    const range = lmax - lmin;
    const thr = (lmax + lmin) / 2;
    const band = range * 0.1;
    let dark: boolean;
    if (range < flat) dark = cur ?? line[i] < (gmin + gmax) / 2;
    else if (cur === null) dark = line[i] < thr;
    else dark = cur ? line[i] < thr + band : line[i] < thr - band;
    if (cur === null) {
      cur = dark;
      firstDark = dark;
    } else if (dark !== cur) {
      const a = line[i - 1];
      const b = line[i];
      const t = b !== a ? (thr - a) / (b - a) : 0.5;
      edges.push(i - 1 + Math.max(0, Math.min(1, t)) + 0.5);
      cur = dark;
    }
  }
  if (edges.length < 6) return null;
  const widths: number[] = [edges[0]];
  for (let k = 1; k < edges.length; k++) widths.push(edges[k] - edges[k - 1]);
  widths.push(n - edges[edges.length - 1]);
  return { widths, firstDark };
}

/**
 * Runs from edges: where the brightness falls or rises fastest (sub-pixel), not
 * where it crosses a level. A blurred narrow gap between two bars never gets
 * back up to a threshold, but it still has its two edges — this is what reads
 * a camera picture. `minStep` is the smallest edge that counts, as a share of
 * the line's light/dark spread.
 */
export function edgeRuns(line: ArrayLike<number>, minStep = 0.12): Runs | null {
  const n = line.length;
  if (n < 20) return null;
  let min = 255;
  let max = 0;
  for (let i = 0; i < n; i++) {
    if (line[i] < min) min = line[i];
    if (line[i] > max) max = line[i];
  }
  if (max - min < MIN_CONTRAST) return null;
  // Forward difference: g[i] is the step between pixel i and i+1 (edge at i + 0.5).
  // A central difference over two pixels smears two edges of a thin bar into one.
  const g = new Float32Array(n);
  for (let i = 0; i < n - 1; i++) g[i] = line[i + 1] - line[i];
  const step = (max - min) * minStep;
  const edges: { pos: number; falling: boolean; mag: number }[] = [];
  for (let i = 1; i < n - 2; i++) {
    const a = Math.abs(g[i]);
    if (a < step) continue;
    // A peak of the SIGNED step: a rising edge right after a falling one (a thin bar) is its own peak.
    const sgn = g[i] < 0 ? -1 : 1;
    if (sgn * g[i] < sgn * g[i - 1] || sgn * g[i] <= sgn * g[i + 1]) continue;
    const l = sgn * g[i - 1] > 0 ? g[i - 1] : 0;
    const rr = sgn * g[i + 1] > 0 ? g[i + 1] : 0;
    const den = l - 2 * g[i] + rr;
    const off = den !== 0 ? (0.5 * (l - rr)) / den : 0;
    const pos = i + 0.5 + Math.max(-0.5, Math.min(0.5, off));
    const edge = { pos, falling: g[i] < 0, mag: a };
    const last = edges[edges.length - 1];
    if (last && last.falling === edge.falling) {
      if (edge.mag > last.mag) edges[edges.length - 1] = edge; // two edges the same way: keep the stronger
    } else {
      edges.push(edge);
    }
  }
  if (edges.length < 6) return null;
  const widths: number[] = [edges[0].pos];
  for (let k = 1; k < edges.length; k++) widths.push(edges[k].pos - edges[k - 1].pos);
  widths.push(n - edges[edges.length - 1].pos);
  // Before a falling edge the line is light.
  return { widths, firstDark: !edges[0].falling };
}

/** Distance of `count` runs from `pattern` (bar/space widths in modules), the runs scaled to the pattern's total. */
function distance(w: number[], at: number, pattern: string, total: number): number {
  let sum = 0;
  for (let k = 0; k < pattern.length; k++) sum += w[at + k];
  if (sum <= 0) return Infinity;
  let d = 0;
  for (let k = 0; k < pattern.length; k++) d += Math.abs((w[at + k] * total) / sum - (pattern.charCodeAt(k) - 48));
  return d;
}

/** Best match among `patterns` for the runs at `at`; -1 when none is close enough. */
function best(w: number[], at: number, patterns: readonly string[], total: number, maxDist: number): number {
  let bi = -1;
  let bd = maxDist;
  for (let i = 0; i < patterns.length; i++) {
    const d = distance(w, at, patterns[i], total);
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  return bi;
}

/** Is the light run before `at` at least `units` × `unit` wide (or the line's edge)? */
function quietBefore(w: number[], at: number, unit: number, units: number): boolean {
  return at === 0 || w[at - 1] >= unit * units;
}

// ── EAN / UPC ────────────────────────────────────────────────────────────────

/** A 7-module digit as its four run widths: „0001101" → „3211". */
function runsOf(bits: string): string {
  let out = "";
  let len = 1;
  for (let i = 1; i <= bits.length; i++) {
    if (i < bits.length && bits[i] === bits[i - 1]) len++;
    else {
      out += String(len);
      len = 1;
    }
  }
  return out;
}

const EAN_L_BITS = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_L = EAN_L_BITS.map(runsOf);
const EAN_G = EAN_L_BITS.map((p) => runsOf([...p].map((b) => (b === "1" ? "0" : "1")).reverse().join("")));
const EAN_R = EAN_L_BITS.map((p) => runsOf([...p].map((b) => (b === "1" ? "0" : "1")).join("")));
const EAN13_FIRST: Record<string, number> = {
  LLLLLL: 0, LLGLGG: 1, LLGGLG: 2, LLGGGL: 3, LGLLGG: 4, LGGLLG: 5, LGGGLL: 6, LGLGLG: 7, LGLGGL: 8, LGGLGL: 9,
};
const DIGIT_MAX = 2.6;

function guardOk(w: number[], at: number, count: number, unit: number): boolean {
  for (let k = 0; k < count; k++) if (w[at + k] < unit * 0.4 || w[at + k] > unit * 1.8) return false;
  return true;
}

function eanAt(w: number[], at: number, digitsPerSide: number): string | null {
  const runs = 3 + digitsPerSide * 4 + 5 + digitsPerSide * 4 + 3;
  const modules = 3 + digitsPerSide * 7 + 5 + digitsPerSide * 7 + 3;
  if (at + runs > w.length) return null;
  let total = 0;
  for (let k = 0; k < runs; k++) total += w[at + k];
  const unit = total / modules;
  if (!quietBefore(w, at, unit, 5) || (at + runs < w.length && w[at + runs] < unit * 5)) return null;
  const center = at + 3 + digitsPerSide * 4;
  if (!guardOk(w, at, 3, unit) || !guardOk(w, center, 5, unit) || !guardOk(w, at + runs - 3, 3, unit)) return null;
  let digits = "";
  let parity = "";
  for (let d = 0; d < digitsPerSide; d++) {
    const p = at + 3 + d * 4;
    const l = best(w, p, EAN_L, 7, DIGIT_MAX);
    const g = digitsPerSide === 6 ? best(w, p, EAN_G, 7, DIGIT_MAX) : -1;
    if (l < 0 && g < 0) return null;
    const useG = g >= 0 && (l < 0 || distance(w, p, EAN_G[g], 7) < distance(w, p, EAN_L[l], 7));
    digits += String(useG ? g : l);
    parity += useG ? "G" : "L";
  }
  for (let d = 0; d < digitsPerSide; d++) {
    const r = best(w, center + 5 + d * 4, EAN_R, 7, DIGIT_MAX);
    if (r < 0) return null;
    digits += String(r);
  }
  if (digitsPerSide === 6) {
    if (!(parity in EAN13_FIRST)) return null;
    digits = String(EAN13_FIRST[parity]) + digits;
  } else if (parity !== "LLLL") {
    return null;
  }
  return eanCheckDigit(digits.slice(0, -1)) === digits.charCodeAt(digits.length - 1) - 48 ? digits : null;
}

function readEan(w: number[], startDark: boolean): BarcodeRead | null {
  for (let at = startDark ? 0 : 1; at < w.length; at += 2) {
    const e13 = eanAt(w, at, 6);
    if (e13) return e13.startsWith("0") ? { format: "upca", value: e13.slice(1) } : { format: "ean13", value: e13 };
    const e8 = eanAt(w, at, 4);
    if (e8) return { format: "ean8", value: e8 };
  }
  return null;
}

// ── Code 128 ─────────────────────────────────────────────────────────────────

const C128_MAX = 2.2;
const C128_STOP = "2331112";
/** Start A, B, C — the only symbols a read can begin with. */
const C128_STARTS = CODE128_PATTERNS.slice(103, 106);

function code128At(w: number[], at: number): string | null {
  const start = best(w, at, C128_STARTS, 11, C128_MAX) + 103;
  if (start < 103) return null;
  let sum6 = 0;
  for (let k = 0; k < 6; k++) sum6 += w[at + k];
  if (!quietBefore(w, at, sum6 / 11, 5)) return null;
  const values: number[] = [start];
  let p = at + 6;
  for (;;) {
    if (p + 7 <= w.length && distance(w, p, C128_STOP, 13) < C128_MAX) break;
    if (p + 6 > w.length || values.length > 80) return null;
    const v = best(w, p, CODE128_PATTERNS, 11, C128_MAX);
    if (v < 0 || v > 102) return null;
    values.push(v);
    p += 6;
  }
  if (values.length < 3) return null;
  const check = values.pop() as number;
  let sum = values[0];
  for (let i = 1; i < values.length; i++) sum += values[i] * i;
  if (sum % 103 !== check) return null;
  let set: "A" | "B" | "C" = start === 103 ? "A" : start === 104 ? "B" : "C";
  let shift = false;
  let text = "";
  for (const v of values.slice(1)) {
    const now: "A" | "B" | "C" = shift ? (set === "A" ? "B" : "A") : set;
    shift = false;
    if (now === "C" && v < 100) {
      text += String(v).padStart(2, "0");
      continue;
    }
    if (v === 99) set = "C";
    else if (v === 100) { if (now !== "B") set = "B"; }
    else if (v === 101) { if (now !== "A") set = "A"; }
    else if (v === 98 && now !== "C") shift = true;
    else if (v === 102 || v > 102) { /* FNC1 / FNC4: nothing to show */ }
    // 3384j: 96/97 are FNC3/FNC2 in sets A and B, no characters — our encoder
    // cannot draw them again, so such a code is not offered.
    else if (v === 96 || v === 97) return null;
    else if (now === "B") text += String.fromCharCode(v + 32);
    else text += v < 64 ? String.fromCharCode(v + 32) : String.fromCharCode(v - 64);
  }
  // A control character cannot be shown again by our encoder — not offered.
  return text && /^[\x20-\x7e]+$/.test(text) ? text : null;
}

function readCode128(w: number[], startDark: boolean): BarcodeRead | null {
  for (let at = startDark ? 0 : 1; at + 13 <= w.length; at += 2) {
    const v = code128At(w, at);
    if (v) return { format: "code128", value: v };
  }
  return null;
}

// ── Code 39 ──────────────────────────────────────────────────────────────────

const C39_BY_PATTERN = new Map(Object.entries(CODE39_PATTERNS).map(([c, p]) => [p, c]));

/** Nine runs → their wide/narrow pattern, or null when three are not clearly wider than six. */
function wideNarrow(w: number[], at: number, count: number, wideCount: number): string | null {
  if (at + count > w.length) return null;
  const slice = w.slice(at, at + count);
  const sorted = [...slice].sort((a, b) => b - a);
  const minWide = sorted[wideCount - 1];
  const maxNarrow = sorted[wideCount];
  if (minWide < maxNarrow * 1.5) return null;
  const cut = (minWide + maxNarrow) / 2;
  return slice.map((x) => (x > cut ? "1" : "0")).join("");
}

function code39At(w: number[], at: number): string | null {
  if (wideNarrow(w, at, 9, 3) !== CODE39_PATTERNS["*"]) return null;
  let narrow = 0;
  for (let k = 0; k < 9; k++) narrow += w[at + k];
  narrow /= 15; // 6 narrow + 3 × 3 wide
  if (!quietBefore(w, at, narrow, 5)) return null;
  let text = "";
  for (let p = at + 10; p + 9 <= w.length; p += 10) {
    const pattern = wideNarrow(w, p, 9, 3);
    const c = pattern ? C39_BY_PATTERN.get(pattern) : undefined;
    if (!c) return null;
    if (c === "*") return text.length ? text : null;
    text += c;
    if (text.length > 40) return null;
  }
  return null;
}

function readCode39(w: number[], startDark: boolean): BarcodeRead | null {
  for (let at = startDark ? 0 : 1; at + 19 <= w.length; at += 2) {
    const v = code39At(w, at);
    if (v) return { format: "code39", value: v };
  }
  return null;
}

// ── ITF ──────────────────────────────────────────────────────────────────────

const ITF_BY_PATTERN = new Map(ITF_PATTERNS.map((p, d) => [p, String(d)]));

function itfAt(w: number[], at: number): string | null {
  if (at + 4 + 10 + 3 > w.length) return null;
  const narrow = (w[at] + w[at + 1] + w[at + 2] + w[at + 3]) / 4;
  for (let k = 0; k < 4; k++) if (w[at + k] > narrow * 1.5 || w[at + k] < narrow * 0.5) return null;
  if (!quietBefore(w, at, narrow, 8)) return null;
  let digits = "";
  let p = at + 4;
  for (;;) {
    // The stop: a wide bar, then a narrow space and a narrow bar.
    if (
      p + 3 <= w.length &&
      w[p] > narrow * 1.8 &&
      w[p + 1] < narrow * 1.5 &&
      w[p + 2] < narrow * 1.5 &&
      (p + 3 === w.length || w[p + 3] >= narrow * 5)
    ) {
      return digits.length >= 6 ? digits : null;
    }
    if (p + 10 > w.length || digits.length > 40) return null;
    const bars = wideNarrow([w[p], w[p + 2], w[p + 4], w[p + 6], w[p + 8]], 0, 5, 2);
    const spaces = wideNarrow([w[p + 1], w[p + 3], w[p + 5], w[p + 7], w[p + 9]], 0, 5, 2);
    const a = bars ? ITF_BY_PATTERN.get(bars) : undefined;
    const b = spaces ? ITF_BY_PATTERN.get(spaces) : undefined;
    if (!a || !b) return null;
    digits += a + b;
    p += 10;
  }
}

function readItf(w: number[], startDark: boolean): BarcodeRead | null {
  for (let at = startDark ? 0 : 1; at + 17 <= w.length; at += 2) {
    const v = itfAt(w, at);
    if (v) return { format: "itf", value: v };
  }
  return null;
}

// ── a line, a frame ──────────────────────────────────────────────────────────

const READERS = [readEan, readCode128, readCode39, readItf];

/** The ways a line is cut into runs, tried in turn — cheap and sharp first. */
const BINARIZE: ((line: ArrayLike<number>) => Runs | null)[] = [
  (l) => edgeRuns(l),
  (l) => envelopeRuns(l, 3),
  (l) => envelopeRuns(l, 5),
  (l) => envelopeRuns(l, 8),
  (l) => toRuns(l),
];

/** One line of brightness values → what it reads (forwards or backwards), or null. */
export function decodeBarcodeLine(line: ArrayLike<number>): BarcodeRead | null {
  for (const make of BINARIZE) {
    const runs = make(line);
    if (!runs) continue;
    const fwd = runs.widths;
    const back = [...fwd].reverse();
    const lastDark = runs.firstDark === (fwd.length % 2 === 1);
    for (const read of READERS) {
      const r = read(fwd, runs.firstDark) ?? read(back, lastDark);
      if (r) return r;
    }
  }
  return null;
}

/** Brightness of one RGBA pixel. */
function luma(data: ArrayLike<number>, i: number): number {
  return (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
}

/**
 * A camera frame (RGBA) → the barcode on it, when at least two lines read the
 * same; else null.
 */
export function decodeBarcodeFrame(data: ArrayLike<number>, width: number, height: number): BarcodeRead | null {
  const counts = new Map<string, { read: BarcodeRead; n: number }>();
  const take = (read: BarcodeRead | null): BarcodeRead | null => {
    if (!read) return null;
    const key = `${read.format}:${read.value}`;
    const hit = counts.get(key) ?? { read, n: 0 };
    hit.n++;
    counts.set(key, hit);
    return hit.n >= AGREE ? hit.read : null;
  };
  for (let li = 0; li < LINES; li++) {
    const f = 0.15 + (0.7 * li) / (LINES - 1);
    // Across: a row, averaged with its neighbours above and below.
    const y = Math.min(height - 2, Math.max(1, Math.round(height * f)));
    const row = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      row[x] = (luma(data, ((y - 1) * width + x) * 4) + luma(data, (y * width + x) * 4) + luma(data, ((y + 1) * width + x) * 4)) / 3;
    }
    const a = take(decodeBarcodeLine(row));
    if (a) return a;
    // Down: a column, for a card held upright.
    const x = Math.min(width - 2, Math.max(1, Math.round(width * f)));
    const col = new Float32Array(height);
    for (let yy = 0; yy < height; yy++) {
      const i = (yy * width + x) * 4;
      col[yy] = (luma(data, i - 4) + luma(data, i) + luma(data, i + 4)) / 3;
    }
    const b = take(decodeBarcodeLine(col));
    if (b) return b;
  }
  return null;
}
