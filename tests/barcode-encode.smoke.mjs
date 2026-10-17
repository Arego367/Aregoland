// Our own 1D barcode encoder (597ay) — customer cards at the till.
//
// Guards:
//   • The Code 128 table holds the invariants of the symbology: every symbol
//     11 modules, three bars, an even bar-width sum, all 106 distinct; the
//     stop pattern 13 modules. A mistyped width breaks one of these.
//   • EAN/UPC check digits of real products; a wrong check digit is refused,
//     and a typed number with a wrong check digit falls back to Code 128.
//   • EAN-13 / EAN-8 / UPC-A read back with a decoder written here from the
//     standard's tables (left parity by the first digit, guards, length).
//   • Code 128 reads back through the table: start B or C, set switches for
//     digit runs, the check symbol, and the text comes out as it went in.
//   • A value outside printable ASCII (umlaut) is refused, not mangled.
//
// Runs as:  npx tsx tests/barcode-encode.smoke.mjs

import {
  CODE128_PATTERNS,
  QUIET_ZONE_MODULES,
  barcodeToPath,
  canEncodeBarcode,
  eanCheckDigit,
  encodeBarcode,
  pickBarcodeFormat,
} from "../src/app/lib/barcode-encode.ts";

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log("  ✓ " + msg);
  else {
    failed++;
    console.error("  ✗ " + msg);
  }
}

// ── Code 128 table invariants ────────────────────────────────────────────────
ok(CODE128_PATTERNS.length === 106, "106 Code 128 symbols (values 0…105)");
const sums = CODE128_PATTERNS.map((p) => [...p].reduce((a, c) => a + Number(c), 0));
ok(sums.every((s) => s === 11), "every Code 128 symbol is 11 modules wide");
ok(CODE128_PATTERNS.every((p) => p.length === 6 && /^[1-4]+$/.test(p)), "every symbol is 3 bars + 3 spaces of width 1–4");
ok(
  CODE128_PATTERNS.every((p) => (Number(p[0]) + Number(p[2]) + Number(p[4])) % 2 === 0),
  "every symbol has an even bar-width sum (the Code 128 parity rule)",
);
ok(new Set(CODE128_PATTERNS).size === 106, "all symbols distinct");
ok(CODE128_PATTERNS[104] === "211214" && CODE128_PATTERNS[105] === "211232", "start B / start C as in the standard");

// ── EAN / UPC check digits ───────────────────────────────────────────────────
ok(eanCheckDigit("400638133393") === 1, "EAN-13 4006381333931 (a pen) has check digit 1");
ok(eanCheckDigit("590123412345") === 7, "EAN-13 5901234123457 has check digit 7");
ok(eanCheckDigit("9638507") === 4, "EAN-8 96385074 has check digit 4");
ok(eanCheckDigit("03600029145") === 2, "UPC-A 036000291452 has check digit 2");
ok(pickBarcodeFormat("4006381333931") === "ean13", "a valid 13-digit number is EAN-13");
ok(pickBarcodeFormat("4006381333932") === "code128", "a wrong check digit falls back to Code 128");
ok(pickBarcodeFormat("96385074") === "ean8", "a valid 8-digit number is EAN-8");
ok(pickBarcodeFormat("036000291452") === "upca", "a valid 12-digit number is UPC-A");
ok(pickBarcodeFormat("3083011449127745") === "code128", "a 16-digit card number is Code 128");
ok(encodeBarcode("4006381333932", "ean13") === null, "EAN-13 with a wrong check digit is refused");

// ── EAN decoder (independent tables, written from the standard) ──────────────
const L = { "0001101": 0, "0011001": 1, "0010011": 2, "0111101": 3, "0100011": 4, "0110001": 5, "0101111": 6, "0111011": 7, "0110111": 8, "0001011": 9 };
const G = { "0100111": 0, "0110011": 1, "0011011": 2, "0100001": 3, "0011101": 4, "0111001": 5, "0000101": 6, "0010001": 7, "0001001": 8, "0010111": 9 };
const R = { "1110010": 0, "1100110": 1, "1101100": 2, "1000010": 3, "1011100": 4, "1001110": 5, "1010000": 6, "1000100": 7, "1001000": 8, "1110100": 9 };
const FIRST = { LLLLLL: 0, LLGLGG: 1, LLGGLG: 2, LLGGGL: 3, LGLLGG: 4, LGGLLG: 5, LGGGLL: 6, LGLGLG: 7, LGLGGL: 8, LGGLGL: 9 };
const str = (m) => m.map((b) => (b ? "1" : "0")).join("");

function decodeEan13(m) {
  const s = str(m);
  if (s.length !== 95 || s.slice(0, 3) !== "101" || s.slice(45, 50) !== "01010" || s.slice(92) !== "101") return null;
  let parity = "", left = "";
  for (let i = 0; i < 6; i++) {
    const c = s.slice(3 + i * 7, 10 + i * 7);
    if (c in L) { parity += "L"; left += L[c]; } else if (c in G) { parity += "G"; left += G[c]; } else return null;
  }
  let right = "";
  for (let i = 0; i < 6; i++) {
    const c = s.slice(50 + i * 7, 57 + i * 7);
    if (!(c in R)) return null;
    right += R[c];
  }
  return parity in FIRST ? `${FIRST[parity]}${left}${right}` : null;
}

function decodeEan8(m) {
  const s = str(m);
  if (s.length !== 67 || s.slice(0, 3) !== "101" || s.slice(31, 36) !== "01010" || s.slice(64) !== "101") return null;
  let out = "";
  for (let i = 0; i < 4; i++) { const c = s.slice(3 + i * 7, 10 + i * 7); if (!(c in L)) return null; out += L[c]; }
  for (let i = 0; i < 4; i++) { const c = s.slice(36 + i * 7, 43 + i * 7); if (!(c in R)) return null; out += R[c]; }
  return out;
}

for (const v of ["4006381333931", "5901234123457", "0000000000000", "9780201379624"]) {
  const b = encodeBarcode(v, "ean13");
  ok(!!b && decodeEan13(b.modules) === v, `EAN-13 ${v} reads back`);
}
const upc = encodeBarcode("036000291452", "upca");
ok(!!upc && decodeEan13(upc.modules) === "0036000291452", "UPC-A is EAN-13 with a leading 0");
const e8 = encodeBarcode("96385074", "ean8");
ok(!!e8 && decodeEan8(e8.modules) === "96385074", "EAN-8 96385074 reads back");

// ── Code 128 decoder through the table ───────────────────────────────────────
function decodeCode128(m) {
  // Run lengths, bar first.
  const runs = [];
  let i = 0;
  while (i < m.length) { let w = 1; while (i + w < m.length && m[i + w] === m[i]) w++; runs.push(w); i += w; }
  if (!m[0]) return null;
  const syms = [];
  for (let k = 0; k + 6 <= runs.length - 7; k += 6) {
    const v = CODE128_PATTERNS.indexOf(runs.slice(k, k + 6).join(""));
    if (v < 0) return null;
    syms.push(v);
  }
  if (runs.slice(-7).join("") !== "2331112") return null;
  const check = syms.pop();
  let sum = syms[0];
  for (let k = 1; k < syms.length; k++) sum += syms[k] * k;
  if (sum % 103 !== check) return { bad: "check" };
  let set = syms[0] === 104 ? "B" : syms[0] === 105 ? "C" : null;
  if (!set) return null;
  let text = "";
  for (const v of syms.slice(1)) {
    if (v === 100) { set = "B"; continue; }
    if (v === 99) { set = "C"; continue; }
    text += set === "B" ? String.fromCharCode(v + 32) : String(v).padStart(2, "0");
  }
  return { text, start: syms[0], len: syms.length };
}

for (const v of ["3083011449127745", "0004417220", "12345", "AB-1234567-x", "Bib 2026/17", "7", "a"]) {
  const b = encodeBarcode(v, "code128");
  const back = b && decodeCode128(b.modules);
  ok(!!back && back.text === v, `Code 128 „${v}" reads back`);
}
const digits = decodeCode128(encodeBarcode("3083011449127745", "code128").modules);
ok(digits.start === 105 && digits.len === 9, "16 digits go in set C: start C + 8 pairs");
const mixed = decodeCode128(encodeBarcode("AB12345678", "code128").modules);
ok(mixed.start === 104 && mixed.len === 1 + 2 + 1 + 4, "letters in B, then the digit run switches to C");
const short = decodeCode128(encodeBarcode("A12", "code128").modules);
ok(short.start === 104 && short.len === 4, "a short digit run stays in B");
const len = encodeBarcode("3083011449127745", "code128").modules.length;
ok(len === 11 * 10 + 13, "Code 128 length: (start + 8 + check) × 11 + stop 13");

// ── refusals and drawing ─────────────────────────────────────────────────────
ok(encodeBarcode("Müller", "code128") === null && !canEncodeBarcode("Müller"), "an umlaut is refused, not mangled");
ok(encodeBarcode("", "code128") === null, "an empty value is refused");
ok(canEncodeBarcode("4006381333931") && canEncodeBarcode("Kunde 17"), "printable values can be drawn");
const path = barcodeToPath([true, true, false, true], 50, QUIET_ZONE_MODULES);
ok(path === `M${QUIET_ZONE_MODULES} 0h2v50h-2zM${QUIET_ZONE_MODULES + 3} 0h1v50h-1z`, "adjacent bars become one rectangle, after the quiet zone");

if (failed) {
  console.error(`\nbarcode-encode: ${failed} check(s) red`);
  process.exit(1);
}
console.log("\nbarcode-encode: all checks green");
