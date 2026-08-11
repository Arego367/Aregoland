/**
 * Eigener QR-Code-Leser, Teil 1: Matrix → Text (Aufgabe 992b) — ISO/IEC 18004
 *
 * Die Rückrichtung von `qr-encode.ts`: aus der Modul-Matrix (`true` = dunkel)
 * wird wieder der Text. Ersetzt zusammen mit `qr-detect.ts` (Bild → Matrix) und
 * `qr-scanner.ts` (Kamera) die frühere Fremd-Bibliothek `html5-qrcode`.
 *
 * Die Standard-Tabellen kommen ABSICHTLICH aus `qr-encode.ts` statt aus einer
 * zweiten Abschrift: Erzeuger und Leser rechnen so garantiert mit denselben
 * Zahlen. Eine abgeschriebene Tabelle, die an einer Stelle abweicht, wäre der
 * klassische stille Fehler — ein Code ließe sich erzeugen, aber nicht lesen.
 *
 * Aufbau (Standard-Schritte, genau rückwärts):
 *  1. Format-Information lesen (BCH-korrigiert) → Fehlerkorrektur-Stufe + Maske.
 *  2. Maske zurücknehmen (XOR ist seine eigene Umkehrung).
 *  3. Module im Zickzack als Codewörter auslesen.
 *  4. Verwebung auflösen → Blöcke, je Block Reed-Solomon-Fehlerkorrektur.
 *  5. Bitfolge zerlegen: Modus-Indikator + Längenangabe + Daten → Text.
 */

import {
  ECC_CODEWORDS_PER_BLOCK,
  NUM_EC_BLOCKS,
  ECL_FORMAT_BITS,
  getNumRawDataModules,
  applyMask,
  functionModuleMap,
  MIN_VERSION,
  MAX_VERSION,
  type QrEcLevel,
} from "./qr-encode";
import { binarize, detectQrMatrices, toGrayscale } from "./qr-detect";

export type QrGrid = boolean[][];

// --- Galois-Feld GF(256) mit Tabellen ------------------------------------------
// Dasselbe primitive Polynom wie im Erzeuger (0x11D). Der Leser braucht anders
// als der Erzeuger auch Division und Umkehrung — dafür lohnen Log-Tabellen.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function gfDiv(a: number, b: number): number {
  if (b === 0) throw new Error("QR: Division durch null im Galois-Feld");
  if (a === 0) return 0;
  return GF_EXP[GF_LOG[a] + 255 - GF_LOG[b]];
}

/** Polynom auswerten. `poly` ist absteigend (Index 0 = höchster Grad). */
function gfPolyEval(poly: Uint8Array | number[], x: number): number {
  let y = 0;
  for (let i = 0; i < poly.length; i++) y = gfMul(y, x) ^ poly[i];
  return y;
}

// --- Reed-Solomon-Fehlerkorrektur ------------------------------------------------
// Berlekamp-Massey (Fehlerstellen-Polynom) → Chien-Suche (wo) → Forney (wieviel).
// Die Erzeuger-Wurzeln sind α^0 … α^(n−1) (siehe rsComputeDivisor im Erzeuger),
// darum laufen Syndrome und Forney-Formel über genau diese Reihe.

/** Syndrome; alle null = keine Fehler. Aufsteigend: syn[i] = block(α^i). */
function syndromes(block: Uint8Array, ecLen: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < ecLen; i++) out.push(gfPolyEval(block, GF_EXP[i]));
  return out;
}

/** Fehlerstellen-Polynom Λ (aufsteigend: Index = Grad). */
function berlekampMassey(syn: number[], ecLen: number): number[] {
  let lambda = [1];
  let prev = [1];
  let l = 0;
  let m = 1;
  let b = 1;
  for (let n = 0; n < ecLen; n++) {
    let delta = syn[n];
    for (let i = 1; i <= l; i++) delta ^= gfMul(lambda[i] ?? 0, syn[n - i]);
    if (delta === 0) {
      m++;
      continue;
    }
    const scale = gfDiv(delta, b);
    const shifted = lambda.slice();
    for (let i = 0; i < prev.length; i++) {
      const at = i + m;
      while (shifted.length <= at) shifted.push(0);
      shifted[at] ^= gfMul(scale, prev[i]);
    }
    if (2 * l <= n) {
      const old = lambda;
      lambda = shifted;
      prev = old;
      b = delta;
      l = n + 1 - l;
      m = 1;
    } else {
      lambda = shifted;
      m++;
    }
  }
  return lambda;
}

/**
 * Korrigiert einen Block in-place. Gibt `false` zurück, wenn zu viele Fehler
 * drin sind — dann ist der Block unrettbar und der Scan dieses Bildes scheitert
 * (das nächste Kamerabild versucht es neu, kostet nichts).
 */
function correctBlock(block: Uint8Array, ecLen: number): boolean {
  const syn = syndromes(block, ecLen);
  if (syn.every((s) => s === 0)) return true;

  const lambda = berlekampMassey(syn, ecLen);
  const errorCount = lambda.length - 1;
  if (errorCount <= 0 || errorCount > ecLen / 2) return false;

  // Chien-Suche: Nullstellen von Λ → Fehlerstellen.
  const positions: number[] = [];
  for (let i = 0; i < block.length; i++) {
    // Stelle i (von hinten gezählt) gehört zu X = α^i; geprüft wird Λ(X^-1).
    let sum = 0;
    const xInv = GF_EXP[(255 - i % 255) % 255];
    let power = 1;
    for (let d = 0; d < lambda.length; d++) {
      sum ^= gfMul(lambda[d], power);
      power = gfMul(power, xInv);
    }
    if (sum === 0) positions.push(i);
  }
  if (positions.length !== errorCount) return false;

  // Fehler-Auswerte-Polynom Ω = (S · Λ) mod x^ecLen (beide aufsteigend).
  const omega: number[] = new Array(ecLen).fill(0);
  for (let i = 0; i < ecLen; i++) {
    let sum = 0;
    for (let j = 0; j <= i && j < lambda.length; j++) sum ^= gfMul(syn[i - j], lambda[j]);
    omega[i] = sum;
  }

  // Forney: Betrag = X · Ω(X^-1) / Λ'(X^-1); Λ' hat in GF(2^m) nur die
  // ungeraden Grade (die geraden fallen bei der Ableitung weg).
  for (const pos of positions) {
    const x = GF_EXP[pos % 255];
    const xInv = GF_EXP[(255 - (pos % 255)) % 255];

    let omegaAt = 0;
    let power = 1;
    for (let d = 0; d < omega.length; d++) {
      omegaAt ^= gfMul(omega[d], power);
      power = gfMul(power, xInv);
    }

    // Λ'(x) = Σ_{d ungerade} λ_d · x^(d−1) — im Feld der Charakteristik 2 fallen
    // die geraden Grade bei der Ableitung weg.
    let derivAt = 0;
    const invPow = (255 - (pos % 255)) % 255;
    for (let d = 1; d < lambda.length; d += 2) {
      derivAt ^= gfMul(lambda[d], GF_EXP[((d - 1) * invPow) % 255]);
    }
    if (derivAt === 0) return false;

    const magnitude = gfMul(x, gfDiv(omegaAt, derivAt));
    const index = block.length - 1 - pos;
    if (index < 0 || index >= block.length) return false;
    block[index] ^= magnitude;
  }

  // Gegenprobe: nach der Korrektur müssen alle Syndrome null sein. Ohne diesen
  // Schritt könnte eine Fehl-Korrektur als Erfolg durchgehen und Kauderwelsch
  // liefern — bei einem Koppel-Code wäre das schlimmer als ein Fehlschlag.
  return syndromes(block, ecLen).every((s) => s === 0);
}

// --- Format-Information --------------------------------------------------------
/** Die 32 gültigen 15-Bit-Format-Wörter, vorgerechnet (5 Datenbits + BCH + Maske). */
const FORMAT_WORDS: number[] = (() => {
  const out: number[] = [];
  for (let data = 0; data < 32; data++) {
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    out.push(((data << 10) | rem) ^ 0x5412);
  }
  return out;
})();

const ECL_BY_FORMAT_BITS: Record<number, QrEcLevel> = (() => {
  const out: Record<number, QrEcLevel> = {};
  for (const lvl of ["L", "M", "Q", "H"] as QrEcLevel[]) out[ECL_FORMAT_BITS[lvl]] = lvl;
  return out;
})();

function bitCount(n: number): number {
  let c = 0;
  while (n) {
    n &= n - 1;
    c++;
  }
  return c;
}

/** Nächstgelegenes gültiges Format-Wort (bis 3 Bitfehler). `null` = unlesbar. */
function decodeFormatWord(raw: number): { ecl: QrEcLevel; mask: number } | null {
  let bestDist = 32;
  let bestData = -1;
  for (let data = 0; data < 32; data++) {
    const dist = bitCount(raw ^ FORMAT_WORDS[data]);
    if (dist < bestDist) {
      bestDist = dist;
      bestData = data;
    } else if (dist === bestDist) {
      bestData = -1; // zwei gleich nahe Kandidaten — nicht eindeutig
    }
  }
  if (bestDist > 3 || bestData < 0) return null;
  const ecl = ECL_BY_FORMAT_BITS[bestData >> 3];
  if (!ecl) return null;
  return { ecl, mask: bestData & 7 };
}

/** Liest beide Kopien der Format-Information und nimmt die erste lesbare. */
function readFormatInfo(m: QrGrid): { ecl: QrEcLevel; mask: number } | null {
  const size = m.length;
  const bit = (r: number, c: number) => (m[r][c] ? 1 : 0);

  // Kopie 1 — Spalte 8 (oben) + Zeile 8, exakt spiegelbildlich zu drawFormatBits.
  let one = 0;
  for (let i = 0; i <= 5; i++) one |= bit(i, 8) << i;
  one |= bit(7, 8) << 6;
  one |= bit(8, 8) << 7;
  one |= bit(8, 7) << 8;
  for (let i = 9; i < 15; i++) one |= bit(8, 14 - i) << i;

  // Kopie 2 — Zeile 8 (rechts) + Spalte 8 (unten).
  let two = 0;
  for (let i = 0; i < 8; i++) two |= bit(8, size - 1 - i) << i;
  for (let i = 8; i < 15; i++) two |= bit(size - 15 + i, 8) << i;

  return decodeFormatWord(one) ?? decodeFormatWord(two);
}

// --- Codewörter aus der Matrix ---------------------------------------------------
/** Zickzag-Lesung — die Umkehrung von drawCodewords im Erzeuger. */
function readCodewords(m: QrGrid, isFunction: QrGrid, count: number): Uint8Array {
  const size = m.length;
  const out = new Uint8Array(count);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // Takt-Spalte überspringen
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && i < count * 8) {
          if (m[y][x]) out[i >>> 3] |= 0x80 >>> (i & 7);
          i++;
        }
      }
    }
  }
  return out;
}

/**
 * Verwebung auflösen und je Block korrigieren — die Umkehrung von
 * interleaveBlocks. Ergebnis sind die reinen Daten-Codewörter in Reihenfolge.
 */
function deinterleaveAndCorrect(
  raw: Uint8Array,
  version: number,
  ecl: QrEcLevel,
): Uint8Array | null {
  const numBlocks = NUM_EC_BLOCKS[ecl][version];
  const eccLen = ECC_CODEWORDS_PER_BLOCK[ecl][version];
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const shortDataLen = shortBlockLen - eccLen;

  // Blöcke in ihrer Endgröße anlegen (kurze Blöcke ein Codewort weniger).
  const blocks: Uint8Array[] = [];
  for (let b = 0; b < numBlocks; b++) {
    blocks.push(new Uint8Array(shortBlockLen + (b < numShortBlocks ? 0 : 1)));
  }

  // Spaltenweise zurücklegen — dieselbe Reihenfolge wie beim Verweben, inklusive
  // der Lücke, die die kurzen Blöcke bei der letzten Daten-Spalte lassen.
  // Jeder Block hat einen EIGENEN Schreib-Zeiger: bei einem kurzen Block rutschen
  // die Fehlerkorrektur-Wörter hinter der Lücke um eine Stelle nach vorn.
  const cursor = new Array<number>(numBlocks).fill(0);
  let idx = 0;
  for (let i = 0; i <= shortBlockLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i === shortDataLen && b < numShortBlocks) continue; // Lücke
      if (cursor[b] >= blocks[b].length) continue;
      if (idx >= raw.length) return null;
      blocks[b][cursor[b]++] = raw[idx++];
    }
  }

  const data: number[] = [];
  for (let b = 0; b < numBlocks; b++) {
    if (!correctBlock(blocks[b], eccLen)) return null;
    const dataLen = blocks[b].length - eccLen;
    for (let i = 0; i < dataLen; i++) data.push(blocks[b][i]);
  }
  return Uint8Array.from(data);
}

// --- Bitfolge → Text -------------------------------------------------------------
const ALNUM_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

class BitReader {
  private pos = 0;
  constructor(private readonly bytes: Uint8Array) {}
  get remaining(): number {
    return this.bytes.length * 8 - this.pos;
  }
  read(n: number): number {
    if (n > this.remaining) throw new Error("QR: Bitfolge zu kurz");
    let v = 0;
    for (let i = 0; i < n; i++) {
      v = (v << 1) | ((this.bytes[this.pos >>> 3] >>> (7 - (this.pos & 7))) & 1);
      this.pos++;
    }
    return v;
  }
}

/** Breite des Längenfelds je Modus und Versionsklasse (ISO/IEC 18004 Tab. 3). */
function countBits(mode: number, ver: number): number {
  const group = ver <= 9 ? 0 : ver <= 26 ? 1 : 2;
  switch (mode) {
    case 1: return [10, 12, 14][group]; // numerisch
    case 2: return [9, 11, 13][group];  // alphanumerisch
    case 4: return [8, 16, 16][group];  // Byte
    case 8: return [8, 10, 12][group];  // Kanji
    default: return 0;
  }
}

/**
 * Zerlegt die Daten-Codewörter in ihre Abschnitte. Unterstützt die Modi, die in
 * freier Wildbahn vorkommen: numerisch, alphanumerisch, Byte (UTF-8) und ECI
 * (wird übersprungen — wir lesen Byte-Daten immer als UTF-8, so wie unser
 * eigener Erzeuger sie schreibt). Kanji lassen wir aus; trifft ein Code darauf,
 * bricht das Lesen sauber ab, statt Kauderwelsch zu liefern.
 */
function decodeSegments(data: Uint8Array, version: number): string | null {
  const br = new BitReader(data);
  const bytes: number[] = [];
  let text = "";

  /** Byte-Puffer als UTF-8 anhängen (Byte-Abschnitte können aufeinanderfolgen). */
  const flushBytes = () => {
    if (bytes.length === 0) return;
    text += new TextDecoder("utf-8").decode(Uint8Array.from(bytes));
    bytes.length = 0;
  };

  try {
    for (;;) {
      if (br.remaining < 4) break; // Rest ist Auffüllung
      const mode = br.read(4);
      if (mode === 0) break; // Terminator

      if (mode === 7) {
        // ECI — Zeichensatz-Angabe. Wir lesen sie weg und bleiben bei UTF-8.
        const first = br.read(8);
        if (first & 0x80) br.read((first & 0x40) === 0 ? 8 : 16);
        continue;
      }

      const n = countBits(mode, version);
      if (n === 0) return null; // Kanji oder unbekannter Modus
      const count = br.read(n);

      if (mode === 4) {
        for (let i = 0; i < count; i++) bytes.push(br.read(8));
        continue;
      }

      flushBytes();
      if (mode === 1) {
        let i = 0;
        for (; i + 3 <= count; i += 3) text += String(br.read(10)).padStart(3, "0");
        if (count - i === 2) text += String(br.read(7)).padStart(2, "0");
        else if (count - i === 1) text += String(br.read(4));
      } else if (mode === 2) {
        let i = 0;
        for (; i + 2 <= count; i += 2) {
          const pair = br.read(11);
          text += ALNUM_CHARS[Math.floor(pair / 45)] + ALNUM_CHARS[pair % 45];
        }
        if (count - i === 1) text += ALNUM_CHARS[br.read(6)];
      } else {
        return null; // strukturierte Anfügung / FNC1 — kommt bei uns nicht vor
      }
    }
  } catch {
    // Abgeschnittene Bitfolge: was bis hierher gelesen wurde, ist brauchbar,
    // solange überhaupt etwas da ist.
    flushBytes();
    return text.length > 0 ? text : null;
  }

  flushBytes();
  return text;
}

// --- Öffentlicher Einstieg -------------------------------------------------------
/**
 * Liest eine QR-Modul-Matrix (`true` = dunkel, quadratisch, ohne Ruhezone) und
 * gibt den Text zurück — oder `null`, wenn die Matrix nicht lesbar ist.
 *
 * Verändert die übergebene Matrix nicht.
 */
export function decodeQrMatrix(matrix: QrGrid): string | null {
  const size = matrix.length;
  if (size < 21 || size % 4 !== 1) return null;
  const version = (size - 17) / 4;
  if (version < MIN_VERSION || version > MAX_VERSION) return null;
  if (matrix.some((row) => row.length !== size)) return null;

  const format = readFormatInfo(matrix);
  if (!format) return null;

  const isFunction = functionModuleMap(version);
  // Maske zurücknehmen — XOR ist seine eigene Umkehrung, darum reicht dieselbe
  // Funktion wie beim Erzeugen. Auf einer Kopie, damit der Aufrufer seine
  // Matrix unverändert behält.
  const working = matrix.map((row) => row.slice());
  applyMask(working, isFunction, format.mask);

  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const raw = readCodewords(working, isFunction, rawCodewords);
  const data = deinterleaveAndCorrect(raw, version, format.ecl);
  if (!data) return null;

  return decodeSegments(data, version);
}

/**
 * Der volle Weg: Kamerabild (RGBA) → Text. `null`, wenn in diesem Bild kein
 * lesbarer Code steckt — der nächste Rahmen versucht es neu.
 *
 * Der Aufrufer bekommt entweder den richtigen Text oder `null`; „irgendwas
 * Halbes" gibt es nicht. Dafür sorgt die Gegenprobe nach der Fehlerkorrektur
 * (siehe `correctBlock`): ein Block, der sich nicht sauber rechnen lässt, wird
 * abgelehnt statt geraten. Bei einem Koppel-Code ist ein Fehlschlag harmlos,
 * eine falsch gelesene Kennung nicht.
 */
export function decodeQrFromImage(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): string | null {
  if (width < 21 || height < 21) return null;
  const image = binarize(toGrayscale(data, width, height), width, height);
  for (const matrix of detectQrMatrices(image)) {
    const text = decodeQrMatrix(matrix);
    if (text !== null) return text;
  }
  return null;
}
