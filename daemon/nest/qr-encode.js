// QR encoder for the Nest home page (5995o) — a plain-JS copy of the app's own
// encoder src/app/lib/qr-encode.ts (604a, ISO/IEC 18004), types stripped. The
// Nest runs plain Node, it cannot load the TypeScript file. Change the app's
// file first, then copy it here again the same way.

/**
 * Eigener QR-Code-Generator (Aufgabe 604a) — ISO/IEC 18004
 *
 * Erzeugt aus beliebigem Text die Modul-Matrix eines QR-Codes (Byte-/UTF-8-Modus,
 * Versionen 1–40, alle vier Fehlerkorrektur-Stufen). Reiner Eigenbau nach dem
 * offenen Standard — ersetzt die frühere Fremd-Bibliothek `react-qr-code`.
 *
 * Reine Erzeugungs-Schicht, kein Krypto. Ausgabe ist eine `boolean[][]`-Matrix
 * (`true` = dunkles Modul). Die Darstellung als `<svg>` macht `qrMatrixToPath`
 * + die Komponente `QrCodeTile`.
 *
 * Aufbau (Standard-Schritte):
 *  1. Text → UTF-8-Bytes → Bitfolge (Modus-Indikator + Längenangabe + Daten).
 *  2. Kleinste passende Version wählen, auffüllen (Terminator + Padding-Bytes).
 *  3. In Blöcke teilen, je Block Reed-Solomon-Fehlerkorrektur (GF(256)), verweben.
 *  4. Module setzen (Sucher-, Ausricht-, Takt-Muster), Daten im Zickzack einlesen.
 *  5. Beste der 8 Masken nach Strafpunkten wählen, Format-/Versions-Info schreiben.
 */
// --- Standard-Tabellen (ISO/IEC 18004, Anhang) ---------------------------------
// Format-Bits je Fehlerkorrektur-Stufe (für die Format-Information im Code).
export const ECL_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };
// Fehlerkorrektur-Codewörter pro Block, indiziert [Stufe][Version]. Index 0 ungenutzt.
export const ECC_CODEWORDS_PER_BLOCK = {
    L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
// Anzahl Fehlerkorrektur-Blöcke, indiziert [Stufe][Version]. Index 0 ungenutzt.
export const NUM_EC_BLOCKS = {
    L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
export const MIN_VERSION = 1;
export const MAX_VERSION = 40;
const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;
// --- Galois-Feld GF(256) für Reed-Solomon ----------------------------------------
// Primitives Polynom x^8 + x^4 + x^3 + x^2 + 1 = 0x11D.
function gfMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
        z = (z << 1) ^ ((z >>> 7) * 0x11d);
        z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
}
/** Erzeugt das Reed-Solomon-Teiler-Polynom für die gegebene Anzahl EC-Codewörter. */
function rsComputeDivisor(degree) {
    const result = new Uint8Array(degree);
    result[degree - 1] = 1; // Start: Polynom „1".
    let root = 1;
    for (let i = 0; i < degree; i++) {
        // Multipliziert das Produkt-Polynom mit (x − r^i).
        for (let j = 0; j < degree; j++) {
            result[j] = gfMultiply(result[j], root);
            if (j + 1 < degree)
                result[j] ^= result[j + 1];
        }
        root = gfMultiply(root, 0x02);
    }
    return result;
}
/** Rest der Polynom-Division (= Fehlerkorrektur-Codewörter eines Datenblocks). */
function rsComputeRemainder(data, divisor) {
    const result = new Uint8Array(divisor.length);
    for (const b of data) {
        const factor = b ^ result[0];
        result.copyWithin(0, 1);
        result[result.length - 1] = 0;
        for (let i = 0; i < result.length; i++) {
            result[i] ^= gfMultiply(divisor[i], factor);
        }
    }
    return result;
}
// --- Versions-Geometrie ---------------------------------------------------------
/** Rohe Datenmodule (vor Fehlerkorrektur-Aufteilung) einer Version. */
export function getNumRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
        const numAlign = Math.floor(ver / 7) + 2;
        result -= (25 * numAlign - 10) * numAlign - 55;
        if (ver >= 7)
            result -= 36; // Versions-Informationsfelder.
    }
    return result;
}
/** Anzahl der nutzbaren Daten-Codewörter (= Kapazität) für Version + Stufe. */
export function getNumDataCodewords(ver, ecl) {
    return (Math.floor(getNumRawDataModules(ver) / 8) -
        ECC_CODEWORDS_PER_BLOCK[ecl][ver] * NUM_EC_BLOCKS[ecl][ver]);
}
/** Mittelpunkte der Ausricht-Muster (leer bei Version 1). */
function getAlignmentPatternPositions(ver) {
    if (ver === 1)
        return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const size = ver * 4 + 17;
    const step = ver === 32 ? 26 : Math.ceil((size - 13) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = size - 7; result.length < numAlign; pos -= step) {
        result.splice(1, 0, pos);
    }
    return result;
}
// --- Bit-Puffer ------------------------------------------------------------------
class BitBuffer {
    bits = [];
    appendBits(val, len) {
        for (let i = len - 1; i >= 0; i--) {
            this.bits.push((val >>> i) & 1);
        }
    }
}
/** Längenfeld-Breite des Byte-Modus für die Versionsklasse. */
function byteModeCountBits(ver) {
    return ver <= 9 ? 8 : 16;
}
// --- Codewort-Erzeugung ----------------------------------------------------------
/**
 * Text → finale Codewort-Folge (Daten + verwobene Fehlerkorrektur) für die kleinste
 * passende Version. Wirft, wenn der Inhalt selbst in Version 40 nicht passt.
 */
function buildCodewords(data, ecl) {
    // Kleinste Version finden, in die Modus + Länge + Daten passen.
    let version = MIN_VERSION;
    for (;; version++) {
        if (version > MAX_VERSION) {
            throw new Error("QR: Inhalt zu lang für Version 40");
        }
        const capacityBits = getNumDataCodewords(version, ecl) * 8;
        const usedBits = 4 + byteModeCountBits(version) + data.length * 8;
        if (usedBits <= capacityBits)
            break;
    }
    // Bitfolge bauen: Modus-Indikator (Byte = 0100), Längenangabe, Daten.
    const bb = new BitBuffer();
    bb.appendBits(0x4, 4);
    bb.appendBits(data.length, byteModeCountBits(version));
    for (const byte of data)
        bb.appendBits(byte, 8);
    const dataCapacityBits = getNumDataCodewords(version, ecl) * 8;
    // Terminator (bis zu 4 Bit), dann auf volle Bytes auffüllen.
    bb.appendBits(0, Math.min(4, dataCapacityBits - bb.bits.length));
    bb.appendBits(0, (8 - (bb.bits.length % 8)) % 8);
    // Abwechselnde Padding-Bytes 0xEC / 0x11.
    for (let pad = 0xec; bb.bits.length < dataCapacityBits; pad ^= 0xec ^ 0x11) {
        bb.appendBits(pad, 8);
    }
    // Bits → Daten-Codewörter.
    const dataCodewords = new Uint8Array(bb.bits.length / 8);
    for (let i = 0; i < bb.bits.length; i++) {
        dataCodewords[i >>> 3] |= bb.bits[i] << (7 - (i & 7));
    }
    // Blöcke bilden + je Block Reed-Solomon, dann verweben.
    return { version, codewords: interleaveBlocks(dataCodewords, version, ecl) };
}
/** Teilt die Daten-Codewörter in Blöcke, rechnet EC je Block und verwebt alles. */
function interleaveBlocks(dataCodewords, version, ecl) {
    const numBlocks = NUM_EC_BLOCKS[ecl][version];
    const eccLen = ECC_CODEWORDS_PER_BLOCK[ecl][version];
    const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);
    const divisor = rsComputeDivisor(eccLen);
    const blocks = [];
    let k = 0;
    for (let i = 0; i < numBlocks; i++) {
        const datLen = shortBlockLen - eccLen + (i < numShortBlocks ? 0 : 1);
        const dat = dataCodewords.subarray(k, k + datLen);
        k += datLen;
        const ecc = rsComputeRemainder(dat, divisor);
        // Block = Daten + EC; kurze Blöcke beim Daten-Verweben mit Lücke behandeln.
        const block = new Uint8Array(shortBlockLen + 1);
        block.set(dat, 0);
        block.set(ecc, shortBlockLen + 1 - eccLen);
        blocks.push(block);
    }
    // Spaltenweise verweben: erst alle Daten-Codewörter, dann alle EC-Codewörter.
    const result = new Uint8Array(rawCodewords);
    let idx = 0;
    for (let i = 0; i < blocks[0].length; i++) {
        for (let j = 0; j < blocks.length; j++) {
            // Lücke der kurzen Blöcke bei der vorletzten Spalte überspringen.
            if (i !== shortBlockLen - eccLen || j >= numShortBlocks) {
                result[idx++] = blocks[j][i];
            }
        }
    }
    return result;
}
function makeGrid(size, fill) {
    return Array.from({ length: size }, () => new Array(size).fill(fill));
}
/** Zeichnet ein Sucher-Muster (7×7) samt heller Trennzone um (cx, cy) als Zentrum. */
function drawFinderPattern(modules, isFunction, size, cx, cy) {
    for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || x >= size || y < 0 || y >= size)
                continue;
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            modules[y][x] = dist !== 2 && dist !== 4; // 7×7 mit hellem Ring (Dist 2) + Trennzone (Dist 4 hell).
            isFunction[y][x] = true;
        }
    }
}
/** Zeichnet ein 5×5-Ausricht-Muster mit Zentrum (cx, cy). */
function drawAlignmentPattern(modules, isFunction, cx, cy) {
    for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
            modules[cy + dy][cx + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
            isFunction[cy + dy][cx + dx] = true;
        }
    }
}
/** Setzt alle Funktionsmuster (Sucher, Trennzonen, Takt, Ausricht, Dunkelmodul) + reserviert Format/Version. */
function drawFunctionPatterns(modules, isFunction, version) {
    const size = modules.length;
    // Takt-Muster (Zeile/Spalte 6).
    for (let i = 0; i < size; i++) {
        modules[6][i] = i % 2 === 0;
        modules[i][6] = i % 2 === 0;
        isFunction[6][i] = true;
        isFunction[i][6] = true;
    }
    // Drei Sucher-Muster.
    drawFinderPattern(modules, isFunction, size, 3, 3);
    drawFinderPattern(modules, isFunction, size, size - 4, 3);
    drawFinderPattern(modules, isFunction, size, 3, size - 4);
    // Ausricht-Muster (nicht über den Sucher-Mustern).
    const alignPos = getAlignmentPatternPositions(version);
    const n = alignPos.length;
    for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
            const skipCorner = (i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0);
            if (!skipCorner)
                drawAlignmentPattern(modules, isFunction, alignPos[i], alignPos[j]);
        }
    }
    // Dunkelmodul.
    modules[size - 8][8] = true;
    isFunction[size - 8][8] = true;
    // Format-Information-Felder reservieren (um die Sucher herum).
    for (let i = 0; i <= 8; i++) {
        isFunction[8][i] = true;
        isFunction[i][8] = true;
    }
    for (let i = 0; i < 8; i++) {
        isFunction[8][size - 1 - i] = true;
        isFunction[size - 1 - i][8] = true;
    }
    // Versions-Information-Felder reservieren (Version ≥ 7).
    if (version >= 7) {
        for (let i = 0; i < 6; i++) {
            for (let j = 0; j < 3; j++) {
                isFunction[size - 11 + j][i] = true;
                isFunction[i][size - 11 + j] = true;
            }
        }
    }
}
/** Schreibt die 15-Bit-Format-Information (Stufe + Maske, BCH-gesichert). */
function drawFormatBits(modules, ecl, mask) {
    const size = modules.length;
    const data = (ECL_FORMAT_BITS[ecl] << 3) | mask; // 5 Bit.
    let rem = data;
    for (let i = 0; i < 10; i++)
        rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412; // 15 Bit, mit Standard-Maske XOR-verknüpft.
    const getBit = (i) => ((bits >>> i) & 1) === 1;
    // Erste Kopie: Spalte 8 (oben) + Zeile 8 um das obere linke Sucher-Muster.
    for (let i = 0; i <= 5; i++)
        modules[i][8] = getBit(i);
    modules[7][8] = getBit(6);
    modules[8][8] = getBit(7);
    modules[8][7] = getBit(8);
    for (let i = 9; i < 15; i++)
        modules[8][14 - i] = getBit(i);
    // Zweite Kopie: Zeile 8 (rechts) + Spalte 8 (unten), gespiegelt.
    for (let i = 0; i < 8; i++)
        modules[8][size - 1 - i] = getBit(i);
    for (let i = 8; i < 15; i++)
        modules[size - 15 + i][8] = getBit(i);
    modules[size - 8][8] = true; // Dunkelmodul bleibt gesetzt.
}
/** Schreibt die 18-Bit-Versions-Information (Version ≥ 7, BCH-gesichert). */
function drawVersionBits(modules, version) {
    if (version < 7)
        return;
    const size = modules.length;
    let rem = version;
    for (let i = 0; i < 12; i++)
        rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem; // 18 Bit.
    for (let i = 0; i < 18; i++) {
        const bit = ((bits >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        modules[a][b] = bit;
        modules[b][a] = bit;
    }
}
/** Liest die Codewort-Folge im Zickzack in die freien Module ein. */
function drawCodewords(modules, isFunction, codewords) {
    const size = modules.length;
    let i = 0; // Bit-Index.
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6)
            right = 5; // Takt-Spalte überspringen.
        for (let vert = 0; vert < size; vert++) {
            for (let j = 0; j < 2; j++) {
                const x = right - j;
                const upward = ((right + 1) & 2) === 0;
                const y = upward ? size - 1 - vert : vert;
                if (!isFunction[y][x] && i < codewords.length * 8) {
                    modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
                    i++;
                }
            }
        }
    }
}
/** Wendet eine der 8 Masken auf alle Datenmodule an (XOR). */
export function applyMask(modules, isFunction, mask) {
    const size = modules.length;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            if (isFunction[y][x])
                continue;
            let invert;
            switch (mask) {
                case 0:
                    invert = (x + y) % 2 === 0;
                    break;
                case 1:
                    invert = y % 2 === 0;
                    break;
                case 2:
                    invert = x % 3 === 0;
                    break;
                case 3:
                    invert = (x + y) % 3 === 0;
                    break;
                case 4:
                    invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
                    break;
                case 5:
                    invert = ((x * y) % 2) + ((x * y) % 3) === 0;
                    break;
                case 6:
                    invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
                    break;
                case 7:
                    invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
                    break;
                default: invert = false;
            }
            if (invert)
                modules[y][x] = !modules[y][x];
        }
    }
}
/**
 * Strafpunkte einer fertig maskierten Matrix (vier Standard-Regeln, ISO/IEC 18004
 * §8.8.2). Niedrigste Punktzahl gewinnt die Maskenwahl. `get` liefert 1/0.
 */
function penaltyScore(modules) {
    const size = modules.length;
    const get = (r, c) => (modules[r][c] ? 1 : 0);
    let points = 0;
    // Regel 1: ≥5 gleichfarbige Module in Folge (Zeile + Spalte). N1 + Überlänge.
    for (let row = 0; row < size; row++) {
        let sameCol = 0;
        let sameRow = 0;
        let lastCol = -1;
        let lastRow = -1;
        for (let col = 0; col < size; col++) {
            let mod = get(row, col);
            if (mod === lastCol)
                sameCol++;
            else {
                if (sameCol >= 5)
                    points += PENALTY_N1 + (sameCol - 5);
                lastCol = mod;
                sameCol = 1;
            }
            mod = get(col, row);
            if (mod === lastRow)
                sameRow++;
            else {
                if (sameRow >= 5)
                    points += PENALTY_N1 + (sameRow - 5);
                lastRow = mod;
                sameRow = 1;
            }
        }
        if (sameCol >= 5)
            points += PENALTY_N1 + (sameCol - 5);
        if (sameRow >= 5)
            points += PENALTY_N1 + (sameRow - 5);
    }
    // Regel 2: 2×2-Blöcke gleicher Farbe.
    let n2 = 0;
    for (let row = 0; row < size - 1; row++) {
        for (let col = 0; col < size - 1; col++) {
            const s = get(row, col) + get(row, col + 1) + get(row + 1, col) + get(row + 1, col + 1);
            if (s === 4 || s === 0)
                n2++;
        }
    }
    points += n2 * PENALTY_N2;
    // Regel 3: Sucher-Muster 1:1:3:1:1 mit 4 hellen Modulen davor/danach (11-Bit-Fenster).
    let n3 = 0;
    for (let row = 0; row < size; row++) {
        let bitsCol = 0;
        let bitsRow = 0;
        for (let col = 0; col < size; col++) {
            bitsCol = ((bitsCol << 1) & 0x7ff) | get(row, col);
            if (col >= 10 && (bitsCol === 0x5d0 || bitsCol === 0x05d))
                n3++;
            bitsRow = ((bitsRow << 1) & 0x7ff) | get(col, row);
            if (col >= 10 && (bitsRow === 0x5d0 || bitsRow === 0x05d))
                n3++;
        }
    }
    points += n3 * PENALTY_N3;
    // Regel 4: Abweichung vom 50:50-Verhältnis dunkel/hell, in 5-%-Stufen.
    let dark = 0;
    for (let row = 0; row < size; row++)
        for (let col = 0; col < size; col++)
            dark += get(row, col);
    const k = Math.abs(Math.ceil(((dark * 100) / (size * size)) / 5) - 10);
    points += k * PENALTY_N4;
    return points;
}
function cloneGrid(g) {
    return g.map((row) => row.slice());
}
/**
 * Karte der Funktions-Module einer Version (`true` = Sucher/Takt/Ausricht/
 * Format/Version, also KEIN Datenmodul). Der Leser (`qr-decode.ts`) braucht
 * genau dieselbe Karte wie der Erzeuger — deshalb kommt sie aus derselben
 * Quelle statt aus einer zweiten Nachbildung.
 */
export function functionModuleMap(version) {
    const size = version * 4 + 17;
    const isFunction = makeGrid(size, false);
    drawFunctionPatterns(makeGrid(size, false), isFunction, version);
    return isFunction;
}
/**
 * Erzeugt die QR-Modul-Matrix für `text` (UTF-8). `true` = dunkles Modul.
 * Default-Fehlerkorrektur „M" (guter Kompromiss + EPC/GiroCode-konform).
 */
/**
 * Does `text` fit into a QR code at all (version 40, byte mode, level `ecl`)?
 * Counts UTF-8 bytes, as {@link encodeQr} does — a character count lets
 * non-Latin text through that then throws (3384k).
 */
export function qrFits(text, ecl = "M") {
    const bytes = new TextEncoder().encode(text).length;
    return 4 + byteModeCountBits(MAX_VERSION) + bytes * 8 <= getNumDataCodewords(MAX_VERSION, ecl) * 8;
}
export function encodeQr(text, ecl = "M") {
    const data = new TextEncoder().encode(text);
    const { version, codewords } = buildCodewords(data, ecl);
    const size = version * 4 + 17;
    const base = makeGrid(size, false);
    const isFunction = makeGrid(size, false);
    drawFunctionPatterns(base, isFunction, version);
    drawCodewords(base, isFunction, codewords);
    // Beste der 8 Masken nach Strafpunkten wählen (niedrigste gewinnt).
    let bestPenalty = Infinity;
    let bestModules = base;
    for (let mask = 0; mask < 8; mask++) {
        const trial = cloneGrid(base);
        applyMask(trial, isFunction, mask);
        drawFormatBits(trial, ecl, mask);
        drawVersionBits(trial, version);
        const penalty = penaltyScore(trial);
        if (penalty < bestPenalty) {
            bestPenalty = penalty;
            bestModules = trial;
        }
    }
    return bestModules;
}
/**
 * Wandelt die Modul-Matrix in einen SVG-`<path>`-`d`-String (Koordinaten in
 * Modul-Einheiten). Ein Rechteck-Segment pro dunklem Modul — kompakt und scharf.
 */
export function qrMatrixToPath(modules) {
    const parts = [];
    for (let y = 0; y < modules.length; y++) {
        for (let x = 0; x < modules[y].length; x++) {
            if (modules[y][x])
                parts.push(`M${x} ${y}h1v1h-1z`);
        }
    }
    return parts.join("");
}
