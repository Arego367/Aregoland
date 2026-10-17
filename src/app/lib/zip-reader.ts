/**
 * Aregoland — Eigener ZIP-Leser (Gegenstück zu `zip-writer.ts`).
 *
 * Liest die Archive, die der DSGVO-Export schreibt: über das Zentralverzeichnis
 * am Ende (der zuverlässige Weg — die lokalen Köpfe allein tragen bei ZIP64 nicht
 * alle Größen). Unterstützt „store" (Methode 0), das einzige Verfahren, das unser
 * Schreiber benutzt; ZIP64 wird beim Lesen genauso aufgelöst wie beim Schreiben.
 *
 * Bewusst KEIN Entpacker (Methode 8/Deflate): unsere Archive sind immer
 * store-only, weil Fotos/Videos/Audio schon komprimiert sind. Ein Eintrag mit
 * anderem Verfahren wird beim Lesen abgelehnt (der Aufrufer behandelt ihn dann
 * als „nicht lesbar"), statt eine Fremd-Dekomprimierung mitzuschleppen.
 */

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_TAG = 0x0001;
const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;

/** Ein Eintrag des Zentralverzeichnisses — noch ohne Bytes. */
export interface ZipEntry {
  name: string;
  /** Kompressions-Verfahren (0 = store). */
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readUint64LE(dv: DataView, offset: number): number {
  const lo = dv.getUint32(offset, true);
  const hi = dv.getUint32(offset + 4, true);
  return hi * 0x100000000 + lo;
}

/** Trägt der Puffer die ZIP-Signatur (PK\x03\x04) am Anfang? */
export function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** Liest das Zentralverzeichnis und liefert alle Einträge (ohne die Bytes zu laden). */
export function listZipEntries(bytes: Uint8Array): ZipEntry[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // EOCD von hinten suchen (ein optionaler Kommentar kann bis 0xFFFF Byte lang sein).
  let eocd = -1;
  const minPos = Math.max(0, bytes.length - 22 - U16_MAX);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip_no_eocd");

  let count = dv.getUint16(eocd + 10, true);
  let cdOffset = dv.getUint32(eocd + 16, true);

  // ZIP64: trägt der klassische EOCD Sentinel-Werte, liegt 20 Byte davor der
  // Locator, der auf den ZIP64-EOCD-Satz mit den echten 64-Bit-Werten zeigt.
  if (count === U16_MAX || cdOffset === U32_MAX) {
    const locPos = eocd - 20;
    if (locPos >= 0 && dv.getUint32(locPos, true) === ZIP64_LOCATOR_SIG) {
      const z64 = readUint64LE(dv, locPos + 8);
      if (z64 >= 0 && z64 + 56 <= bytes.length && dv.getUint32(z64, true) === ZIP64_EOCD_SIG) {
        count = readUint64LE(dv, z64 + 32);
        cdOffset = readUint64LE(dv, z64 + 48);
      }
    }
  }

  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== CENTRAL_SIG) throw new Error("zip_bad_central");
    const method = dv.getUint16(p + 10, true);
    let compressedSize = dv.getUint32(p + 20, true);
    let uncompressedSize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 34, true);
    let localHeaderOffset = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));

    // ZIP64-Zusatzfeld auflösen — nur die Felder, die auf 0xFFFFFFFF stehen, in
    // fester Reihenfolge (Größe, Größe, Offset), genau wie der Schreiber es legt.
    if (uncompressedSize === U32_MAX || compressedSize === U32_MAX || localHeaderOffset === U32_MAX) {
      let ep = p + 46 + nameLen;
      const extraEnd = ep + extraLen;
      while (ep + 4 <= extraEnd) {
        const tag = dv.getUint16(ep, true);
        const size = dv.getUint16(ep + 2, true);
        if (tag === ZIP64_TAG) {
          let fp = ep + 4;
          if (uncompressedSize === U32_MAX) { uncompressedSize = readUint64LE(dv, fp); fp += 8; }
          if (compressedSize === U32_MAX) { compressedSize = readUint64LE(dv, fp); fp += 8; }
          if (localHeaderOffset === U32_MAX) { localHeaderOffset = readUint64LE(dv, fp); }
          break;
        }
        ep += 4 + size;
      }
    }

    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/**
 * Liefert die Bytes eines store-Eintrags als Sicht (View) in den Puffer — kein
 * Kopieren. Wirft bei jedem anderen Verfahren als „store" (Methode 0).
 */
export function readStoredEntry(bytes: Uint8Array, entry: ZipEntry): Uint8Array {
  if (entry.method !== 0) throw new Error(`zip_unsupported_method_${entry.method}`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localHeaderOffset;
  if (dv.getUint32(off, true) !== LOCAL_SIG) throw new Error("zip_bad_local");
  const nameLen = dv.getUint16(off + 26, true);
  const extraLen = dv.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  return bytes.subarray(dataStart, dataStart + entry.compressedSize);
}

/**
 * Wie {@link readStoredEntry}, nimmt aber auch „deflate" (Methode 8) — für
 * fremde Archive, die so gepackt sind (eine Wallet-Datei `.pkpass`, 597bg).
 * Entpackt wird mit dem Entpacker der Plattform (`DecompressionStream`), keiner
 * Fremd-Bibliothek. `maxBytes` begrenzt das Ergebnis: ein Eintrag, der größer
 * auspackt als angesagt oder als erlaubt, wird abgelehnt, statt den Speicher zu
 * füllen.
 */
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry, maxBytes: number): Promise<Uint8Array> {
  if (entry.uncompressedSize > maxBytes) throw new Error("zip_entry_too_large");
  if (entry.method === 0) return readStoredEntry(bytes, { ...entry, method: 0 });
  if (entry.method !== 8) throw new Error(`zip_unsupported_method_${entry.method}`);
  const raw = readStoredEntry(bytes, { ...entry, method: 0 });
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("zip_entry_too_large");
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
