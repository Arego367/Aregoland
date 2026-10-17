// Our own 1D barcode reader (597bf) — `lib/barcode-decode.ts`.
//
// Guards:
//   • the Code 39 table: 3 of 9 elements wide in every row, all distinct;
//     ITF: 2 of 5 wide, all distinct; both formats round-trip through the
//     encoder;
//   • synthetic camera frames — fractional pixels per module (area-sampled),
//     blur, noise, a shadow across the card — read back for EAN-13, UPC-A,
//     EAN-8, Code 128 (sets B and C mixed), Code 39 and ITF, upright, upside
//     down and turned 90°;
//   • nothing is read from noise, from frames of random bars, or from a
//     barcode so thin that only one line crosses it (two lines must agree).
//
// Runs as:  npx tsx tests/barcode-decode.smoke.mjs

import { decodeBarcodeFrame, decodeBarcodeLine } from "../src/app/lib/barcode-decode.ts";
import { CODE39_PATTERNS, CODE128_PATTERNS, ITF_PATTERNS, encodeBarcode } from "../src/app/lib/barcode-encode.ts";

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ✓ ${msg}`);
  else { fail++; console.log(`  ✗ ${msg}`); }
}

// Seeded random, so a red run can be repeated.
let seed = 597;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

// ── tables ───────────────────────────────────────────────────────────────────
const c39 = Object.values(CODE39_PATTERNS);
ok(c39.length === 44 && c39.every((p) => p.length === 9 && [...p].filter((b) => b === "1").length === 3), "Code 39: 44 characters, each 3 of 9 wide");
ok(new Set(c39).size === 44, "Code 39: all distinct");
ok(ITF_PATTERNS.length === 10 && ITF_PATTERNS.every((p) => [...p].filter((b) => b === "1").length === 2) && new Set(ITF_PATTERNS).size === 10, "ITF: 2 of 5 wide, all distinct");
ok(encodeBarcode("LIB-0042", "code39") && !encodeBarcode("lib", "code39") && !encodeBarcode("A*B", "code39"), "Code 39 encodes its alphabet, refuses lower case and *");
ok(encodeBarcode("00012345678905", "itf") && !encodeBarcode("123", "itf"), "ITF encodes an even number of digits, refuses an odd one");

// ── synthetic frames ─────────────────────────────────────────────────────────
/** One line of brightness for `modules` at `px` pixels per module, starting at `x0`, `width` long. */
function drawLine(modules, px, x0, width) {
  const line = new Float32Array(width).fill(245);
  for (let x = 0; x < width; x++) {
    // Area sampling: how much of pixel x is covered by dark modules.
    let dark = 0;
    for (let s = 0; s < 4; s++) {
      const m = Math.floor((x + (s + 0.5) / 4 - x0) / px);
      if (m >= 0 && m < modules.length && modules[m]) dark += 0.25;
    }
    line[x] = 245 - 215 * dark;
  }
  return line;
}
function blur(line) {
  const out = new Float32Array(line.length);
  for (let i = 0; i < line.length; i++) out[i] = (line[Math.max(0, i - 1)] + 2 * line[i] + line[Math.min(line.length - 1, i + 1)]) / 4;
  return out;
}
/** A W×H RGBA frame with the barcode across rows [top, bottom) — shadow and noise on top. */
function frame(modules, { px = 2.3, w = 400, h = 400, top = 0.3, bottom = 0.7, flip = false, rotate = false } = {}) {
  const x0 = (w - modules.length * px) / 2;
  let line = blur(blur(drawLine(modules, px, x0, w)));
  if (flip) line = line.reverse();
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inBand = y >= h * top && y < h * bottom;
      const base = inBand ? line[x] : 245;
      const shade = 0.7 + 0.3 * (x / w); // a shadow from the left
      const v = Math.max(0, Math.min(255, base * shade + (rnd() - 0.5) * 40));
      const [px2, py2] = rotate ? [y, x] : [x, y];
      const i = (py2 * w + px2) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}

const samples = [
  ["ean13", "4006381333931"],
  ["ean13", "5901234123457"],
  ["upca", "036000291452"],
  ["ean8", "96385074"],
  ["code128", "3083011449127745"],
  ["code128", "Bib-2026/17 X"],
  ["code128", "AB12345678cd"],
  ["code39", "LIB-0042"],
  ["code39", "A1 B2.$"],
  ["itf", "00012345678905"],
  ["itf", "123456"],
];
for (const [format, value] of samples) {
  const b = encodeBarcode(value, format);
  const q = new Array(12).fill(false);
  const modules = [...q, ...b.modules, ...q];
  for (const [name, opts] of [["upright", {}], ["upside down", { flip: true }], ["turned 90°", { rotate: true }]]) {
    const px = format === "code39" || format === "itf" ? 2.4 : 2.3;
    // The frame as wide as the code needs (a phone frames the card so it fits).
    const side = Math.max(320, Math.ceil(modules.length * px) + 40);
    const read = decodeBarcodeFrame(frame(modules, { px, w: side, h: side, ...opts }), side, side);
    ok(!!read && read.format === format && read.value === value, `${format} „${value}" read ${name}`);
  }
}

// ── 3384j: FNC2/FNC3 (set A) are no characters ────────────────────────────────────
/** Code 128 modules for start A + `values` + check + stop, drawn from the width table. */
function c128Modules(values) {
  const all = [103, ...values];
  let sum = all[0];
  for (let i = 1; i < all.length; i++) sum += all[i] * i;
  const widths = [...all, sum % 103].map((v) => CODE128_PATTERNS[v]).join("") + "2331112";
  const m = [];
  [...widths].forEach((w, i) => { for (let k = 0; k < Number(w); k++) m.push(i % 2 === 0); });
  return m;
}
const q12 = new Array(12).fill(false);
const plain128 = decodeBarcodeLine(drawLine([...q12, ...c128Modules([33, 34]), ...q12], 2, 10, 260));
ok(plain128?.value === "AB", "a hand-drawn Code 128 „AB\" reads (the stand for the next two)");
for (const [fnc, v] of [["FNC3", 96], ["FNC2", 97]]) {
  const r = decodeBarcodeLine(drawLine([...q12, ...c128Modules([33, v, 34]), ...q12], 2, 10, 260));
  ok(r === null || r.format !== "code128", `Code 128 with ${fnc} is not offered (no character to draw again)`);
}

// ── nothing from nothing ─────────────────────────────────────────────────────
let falseReads = 0;
for (let t = 0; t < 40; t++) {
  const noise = new Uint8ClampedArray(200 * 200 * 4);
  for (let i = 0; i < noise.length; i += 4) { noise[i] = noise[i + 1] = noise[i + 2] = rnd() * 255; noise[i + 3] = 255; }
  if (decodeBarcodeFrame(noise, 200, 200)) falseReads++;
}
ok(falseReads === 0, "noise reads nothing (40 frames)");
falseReads = 0;
for (let t = 0; t < 60; t++) {
  const modules = [];
  for (let i = 0; i < 160; i++) { const run = 1 + Math.floor(rnd() * 4); for (let k = 0; k < run; k++) modules.push(i % 2 === 0); }
  if (decodeBarcodeFrame(frame([...new Array(12).fill(false), ...modules, ...new Array(12).fill(false)], { px: 1.2 }), 400, 400)) falseReads++;
}
ok(falseReads === 0, "random bars read nothing (60 frames)");
const thin = encodeBarcode("4006381333931", "ean13").modules;
ok(decodeBarcodeFrame(frame([...new Array(12).fill(false), ...thin, ...new Array(12).fill(false)], { top: 0.5, bottom: 0.505 }), 400, 400) === null, "a barcode only one line crosses is not taken (two must agree)");
ok(decodeBarcodeLine(drawLine([...new Array(12).fill(false), ...thin, ...new Array(12).fill(false)], 2, 10, 260))?.value === "4006381333931", "one clean line alone reads (the agreement is the frame's rule)");

if (fail) {
  console.log(`\nbarcode-decode: ${fail} check(s) red`);
  process.exit(1);
}
console.log("\nbarcode-decode: all checks green");
