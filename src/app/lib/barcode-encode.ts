/**
 * Our own 1D barcode encoder (597ay) — a customer card shown at the till.
 * No third-party code, like `qr-encode.ts` beside it.
 *
 * Formats: EAN-13, EAN-8, UPC-A (shop cards, Payback) and Code 128 (library
 * cards and everything else that is printable ASCII). The result is a row of
 * modules (`true` = bar) without the quiet zone; the caller leaves white
 * space of at least {@link QUIET_ZONE_MODULES} on both sides.
 */

export type BarcodeFormat = "ean13" | "ean8" | "upca" | "code128";

export const BARCODE_FORMATS: readonly BarcodeFormat[] = ["ean13", "ean8", "upca", "code128"];

/** White space each side needs so a scanner finds the start (10 for Code 128, 7–11 for EAN). */
export const QUIET_ZONE_MODULES = 11;

export interface Barcode {
  format: BarcodeFormat;
  /** One entry per module, `true` = bar. */
  modules: boolean[];
}

export function isBarcodeFormat(v: unknown): v is BarcodeFormat {
  return typeof v === "string" && (BARCODE_FORMATS as readonly string[]).includes(v);
}

// ── EAN / UPC ────────────────────────────────────────────────────────────────

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_R = EAN_L.map((p) => [...p].map((b) => (b === "1" ? "0" : "1")).join(""));
const EAN_G = EAN_R.map((p) => [...p].reverse().join(""));
/** Which of the left six digits of an EAN-13 use G instead of L — set by the first digit. */
const EAN13_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** The check digit of an EAN/UPC body (all digits before the check digit). */
export function eanCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

function hasValidCheckDigit(digits: string): boolean {
  return eanCheckDigit(digits.slice(0, -1)) === digits.charCodeAt(digits.length - 1) - 48;
}

function bits(pattern: string): boolean[] {
  return [...pattern].map((b) => b === "1");
}

function encodeEan13(digits: string): boolean[] {
  const parity = EAN13_PARITY[digits.charCodeAt(0) - 48];
  let p = "101";
  for (let i = 1; i <= 6; i++) {
    const d = digits.charCodeAt(i) - 48;
    p += parity[i - 1] === "L" ? EAN_L[d] : EAN_G[d];
  }
  p += "01010";
  for (let i = 7; i <= 12; i++) p += EAN_R[digits.charCodeAt(i) - 48];
  return bits(p + "101");
}

function encodeEan8(digits: string): boolean[] {
  let p = "101";
  for (let i = 0; i < 4; i++) p += EAN_L[digits.charCodeAt(i) - 48];
  p += "01010";
  for (let i = 4; i < 8; i++) p += EAN_R[digits.charCodeAt(i) - 48];
  return bits(p + "101");
}

// ── Code 128 ─────────────────────────────────────────────────────────────────

/** Bar/space widths of the 106 symbols (value 0…105); every one is 11 modules, bar first. */
const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232",
];
const C128_STOP = "2331112";
const C128_START_B = 104;
const C128_START_C = 105;
const C128_TO_B = 100;
const C128_TO_C = 99;

/** For the self-check in the smoke: the table as it is used. */
export const CODE128_PATTERNS: readonly string[] = C128;

function widths(pattern: string): boolean[] {
  const out: boolean[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const bar = i % 2 === 0;
    for (let w = 0; w < pattern.charCodeAt(i) - 48; w++) out.push(bar);
  }
  return out;
}

/** Length of the digit run starting at `i`. */
function digitRun(text: string, i: number): number {
  let n = 0;
  while (i + n < text.length && text.charCodeAt(i + n) >= 48 && text.charCodeAt(i + n) <= 57) n++;
  return n;
}

/**
 * Code 128 symbol values for printable ASCII: set C for runs of digits (a run of
 * four or more, or the whole value when it is digits only), set B for the rest.
 * `null` when a character is outside 32…126 (umlauts would need FNC4, which
 * many till scanners do not read).
 */
function code128Values(text: string): number[] | null {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 32 || c > 126) return null;
  }
  const values: number[] = [];
  let set: "B" | "C" | null = null;
  let i = 0;
  while (i < text.length) {
    const run = digitRun(text, i);
    const wholeIsDigits = i === 0 && run === text.length && run >= 2;
    const useC = wholeIsDigits || run >= 4;
    if (useC) {
      // An odd run: the first digit goes in set B, the even rest in C.
      if (run % 2 === 1) {
        if (set !== "B") { values.push(set === null ? C128_START_B : C128_TO_B); set = "B"; }
        values.push(text.charCodeAt(i) - 32);
        i++;
      }
      const pairs = Math.floor(digitRun(text, i) / 2) * 2;
      if (pairs > 0) {
        if (set !== "C") { values.push(set === null ? C128_START_C : C128_TO_C); set = "C"; }
        for (let k = 0; k < pairs; k += 2) values.push(Number(text.slice(i + k, i + k + 2)));
        i += pairs;
      }
      continue;
    }
    if (set !== "B") { values.push(set === null ? C128_START_B : C128_TO_B); set = "B"; }
    values.push(text.charCodeAt(i) - 32);
    i++;
  }
  return values;
}

function encodeCode128(text: string): boolean[] | null {
  if (!text) return null;
  const values = code128Values(text);
  if (!values) return null;
  let check = values[0];
  for (let i = 1; i < values.length; i++) check += values[i] * i;
  values.push(check % 103);
  const out: boolean[] = [];
  for (const v of values) out.push(...widths(C128[v]));
  out.push(...widths(C128_STOP));
  return out;
}

// ── The door ─────────────────────────────────────────────────────────────────

/**
 * The format a typed number gets when the person said „Strichcode": a valid
 * EAN-13 / UPC-A / EAN-8 (check digit right) stays that, everything else is
 * Code 128. A scanned code keeps the format it was read in.
 */
export function pickBarcodeFormat(value: string): BarcodeFormat {
  if (/^\d{13}$/.test(value) && hasValidCheckDigit(value)) return "ean13";
  if (/^\d{12}$/.test(value) && hasValidCheckDigit(value)) return "upca";
  if (/^\d{8}$/.test(value) && hasValidCheckDigit(value)) return "ean8";
  return "code128";
}

/** Can this value be drawn as a barcode at all (printable ASCII, not empty)? */
export function canEncodeBarcode(value: string): boolean {
  return encodeBarcode(value, pickBarcodeFormat(value)) !== null;
}

/** Encode `value` in `format` — `null` when the value does not fit the format. */
export function encodeBarcode(value: string, format: BarcodeFormat): Barcode | null {
  switch (format) {
    case "ean13":
      return /^\d{13}$/.test(value) && hasValidCheckDigit(value) ? { format, modules: encodeEan13(value) } : null;
    case "upca":
      return /^\d{12}$/.test(value) && hasValidCheckDigit(value) ? { format, modules: encodeEan13(`0${value}`) } : null;
    case "ean8":
      return /^\d{8}$/.test(value) && hasValidCheckDigit(value) ? { format, modules: encodeEan8(value) } : null;
    case "code128": {
      const modules = encodeCode128(value);
      return modules ? { format, modules } : null;
    }
  }
}

/** SVG path (`d`) of the bars, one module = 1 unit wide and `height` high, starting at `x0`. */
export function barcodeToPath(modules: boolean[], height: number, x0 = 0): string {
  let d = "";
  let i = 0;
  while (i < modules.length) {
    if (!modules[i]) { i++; continue; }
    let w = 1;
    while (i + w < modules.length && modules[i + w]) w++;
    d += `M${x0 + i} 0h${w}v${height}h${-w}z`;
    i += w;
  }
  return d;
}
