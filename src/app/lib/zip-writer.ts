/**
 * Aregoland — Eigener ZIP-Schreiber (nur „store", kein Packen).
 *
 * Warum selbst gebaut (eiserne Regel „Wir bauen selbst"): Ein ZIP OHNE
 * Kompression ist ein kleines, offen dokumentiertes Format — je Datei ein
 * lokaler Kopf mit CRC-32-Prüfsumme, am Ende ein Zentralverzeichnis. Fotos,
 * Videos und Sprachnachrichten sind bereits komprimiert; sie noch einmal zu
 * packen bringt nichts, kostet nur Rechenzeit. Damit fällt der einzige Grund
 * weg, eine fremde ZIP-Bibliothek zu ziehen. Genutzt vom DSGVO-Export
 * (`gdpr-export.ts`), der die Chat-Medien als echte Dateien beilegt.
 *
 * ZIP64: Sobald ein einzelnes Element ≥ 4 GB ist, das Archiv über die 4-GB-Marke
 * wächst oder mehr als 65535 Einträge trägt, reichen die 32-Bit-Felder des
 * klassischen ZIP nicht mehr. Dann wandern die betroffenen Größen/Offsets in die
 * ZIP64-Zusatzfelder (Standard-Erweiterung des Formats, keine Fremd-Software).
 * Ein DSGVO-Export mit hunderten Fotos erreicht diese Marke real — ein
 * stillschweigend kaputtes Riesen-Archiv wäre der schlimmste Ausgang.
 *
 * Speicher: Jedes Element wird sofort in einen Blob überführt und nur der Blob
 * gehalten (der Browser lagert große Blobs bei Bedarf auf die Platte aus, nicht
 * in den JS-Heap). So bleibt der Spitzenverbrauch bei der Größe EINES Elements,
 * auch wenn das ganze Archiv mehrere Gigabyte trägt.
 */

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;

const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;
/** GP-Bit 11: die Dateinamen sind UTF-8 kodiert. */
const UTF8_FLAG = 0x0800;
/** ZIP64-Zusatzfeld-Kennung. */
const ZIP64_TAG = 0x0001;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (wie von ZIP verlangt) über einen Byte-Block. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

/** 64-Bit little-endian. JS-Zahlen tragen sicher bis 2^53 — mehr als genug. */
function writeUint64LE(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value % 0x100000000, true);
  view.setUint32(offset + 4, Math.floor(value / 0x100000000), true);
}

const textEncoder = new TextEncoder();

interface CentralEntry {
  nameBytes: Uint8Array;
  crc: number;
  size: number;
  offset: number;
}

/**
 * Baut ein ZIP-Archiv (store-only) Stück für Stück auf. Reihenfolge:
 * `addFile`/`addText` je Element, am Ende genau einmal `finish()`.
 */
export class ZipWriter {
  private parts: BlobPart[] = [];
  private entries: CentralEntry[] = [];
  private offset = 0;
  private readonly dosTime: number;
  private readonly dosDate: number;
  private done = false;

  /** `modified` steckt als Änderungszeit in jedem Kopf (DOS-Format). */
  constructor(modified: Date) {
    this.dosTime =
      ((modified.getHours() & 0x1f) << 11) |
      ((modified.getMinutes() & 0x3f) << 5) |
      ((modified.getSeconds() >> 1) & 0x1f);
    // DOS-Datum beginnt 1980; ältere Jahre klemmen wir dort fest.
    const year = Math.max(1980, modified.getFullYear());
    this.dosDate =
      (((year - 1980) & 0x7f) << 9) |
      (((modified.getMonth() + 1) & 0x0f) << 5) |
      (modified.getDate() & 0x1f);
  }

  /**
   * Legt eine Datei ins Archiv. `name` mit Vorwärts-Schrägstrichen als Ordner-
   * Trenner (ZIP-Konvention), z.B. `medien/cm-abc.jpg`.
   */
  addFile(name: string, bytes: Uint8Array): void {
    if (this.done) throw new Error("zip_writer_finished");
    const nameBytes = textEncoder.encode(name);
    const crc = crc32(bytes);
    const size = bytes.length;
    // Der lokale Kopf trägt keinen Offset — nur die Größe kann ihn sprengen.
    const zip64 = size >= U32_MAX;
    const extraLen = zip64 ? 20 : 0;
    const header = new Uint8Array(30 + nameBytes.length + extraLen);
    const dv = new DataView(header.buffer);
    dv.setUint32(0, LOCAL_SIG, true);
    dv.setUint16(4, zip64 ? 45 : 20, true); // Version zum Entpacken
    dv.setUint16(6, UTF8_FLAG, true);
    dv.setUint16(8, 0, true); // Methode 0 = store
    dv.setUint16(10, this.dosTime, true);
    dv.setUint16(12, this.dosDate, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, zip64 ? U32_MAX : size, true); // komprimiert = unkomprimiert (store)
    dv.setUint32(22, zip64 ? U32_MAX : size, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, extraLen, true);
    header.set(nameBytes, 30);
    if (zip64) {
      const eo = 30 + nameBytes.length;
      dv.setUint16(eo, ZIP64_TAG, true);
      dv.setUint16(eo + 2, 16, true);
      writeUint64LE(dv, eo + 4, size); // unkomprimiert
      writeUint64LE(dv, eo + 12, size); // komprimiert
    }
    this.parts.push(header);
    // Als Blob halten, nicht als Uint8Array: die Bytes wandern aus dem JS-Heap
    // in den Blob-Speicher (bei großen Blobs auf die Platte).
    this.parts.push(new Blob([bytes as BlobPart]));
    this.entries.push({ nameBytes, crc, size, offset: this.offset });
    this.offset += header.length + size;
  }

  /** Legt eine Textdatei (UTF-8) ins Archiv. */
  addText(name: string, text: string): void {
    this.addFile(name, textEncoder.encode(text));
  }

  /** Schließt das Archiv ab und gibt es als `application/zip`-Blob zurück. */
  finish(): Blob {
    if (this.done) throw new Error("zip_writer_finished");
    this.done = true;

    const centralOffset = this.offset;
    for (const e of this.entries) {
      const offZip64 = e.offset >= U32_MAX;
      const sizeZip64 = e.size >= U32_MAX;
      const useZip64 = offZip64 || sizeZip64;
      // Nur die Felder, die im 32-Bit-Satz auf 0xFFFFFFFF stehen, dürfen ins
      // Zusatzfeld — in fester Reihenfolge: Größe, Größe, Offset.
      const extraDataLen = (sizeZip64 ? 16 : 0) + (offZip64 ? 8 : 0);
      const extraLen = extraDataLen ? extraDataLen + 4 : 0;
      const rec = new Uint8Array(46 + e.nameBytes.length + extraLen);
      const dv = new DataView(rec.buffer);
      dv.setUint32(0, CENTRAL_SIG, true);
      dv.setUint16(4, 45, true); // Version made by
      dv.setUint16(6, useZip64 ? 45 : 20, true); // Version zum Entpacken
      dv.setUint16(8, UTF8_FLAG, true);
      dv.setUint16(10, 0, true); // store
      dv.setUint16(12, this.dosTime, true);
      dv.setUint16(14, this.dosDate, true);
      dv.setUint32(16, e.crc, true);
      dv.setUint32(20, sizeZip64 ? U32_MAX : e.size, true);
      dv.setUint32(24, sizeZip64 ? U32_MAX : e.size, true);
      dv.setUint16(28, e.nameBytes.length, true);
      dv.setUint16(30, extraLen, true);
      dv.setUint16(32, 0, true); // Kommentarlänge
      dv.setUint16(34, 0, true); // Start-Disk
      dv.setUint16(36, 0, true); // interne Attribute
      dv.setUint32(38, 0, true); // externe Attribute
      dv.setUint32(42, offZip64 ? U32_MAX : e.offset, true);
      rec.set(e.nameBytes, 46);
      if (extraLen) {
        let eo = 46 + e.nameBytes.length;
        dv.setUint16(eo, ZIP64_TAG, true);
        dv.setUint16(eo + 2, extraDataLen, true);
        eo += 4;
        if (sizeZip64) {
          writeUint64LE(dv, eo, e.size);
          writeUint64LE(dv, eo + 8, e.size);
          eo += 16;
        }
        if (offZip64) writeUint64LE(dv, eo, e.offset);
      }
      this.parts.push(rec);
      this.offset += rec.length;
    }

    const count = this.entries.length;
    const centralSize = this.offset - centralOffset;
    const needZip64 = count >= U16_MAX || centralSize >= U32_MAX || centralOffset >= U32_MAX;

    if (needZip64) {
      // ZIP64-EOCD-Satz (56 Byte) + Locator (20 Byte), direkt vor dem klassischen EOCD.
      const z = new Uint8Array(56 + 20);
      const dv = new DataView(z.buffer);
      dv.setUint32(0, ZIP64_EOCD_SIG, true);
      writeUint64LE(dv, 4, 44); // Restlänge des Satzes (56 − 12)
      dv.setUint16(12, 45, true); // Version made by
      dv.setUint16(14, 45, true); // Version zum Entpacken
      dv.setUint32(16, 0, true); // Disk-Nummer
      dv.setUint32(20, 0, true); // Disk mit Zentralverzeichnis
      writeUint64LE(dv, 24, count); // Einträge auf dieser Disk
      writeUint64LE(dv, 32, count); // Einträge gesamt
      writeUint64LE(dv, 40, centralSize);
      writeUint64LE(dv, 48, centralOffset);
      dv.setUint32(56, ZIP64_LOCATOR_SIG, true);
      dv.setUint32(60, 0, true); // Disk mit ZIP64-EOCD
      writeUint64LE(dv, 64, this.offset); // Offset des ZIP64-EOCD-Satzes
      dv.setUint32(72, 1, true); // Disks gesamt
      this.parts.push(z);
      this.offset += z.length;
    }

    const eocd = new Uint8Array(22);
    const dv = new DataView(eocd.buffer);
    dv.setUint32(0, EOCD_SIG, true);
    dv.setUint16(4, 0, true); // Disk-Nummer
    dv.setUint16(6, 0, true); // Disk mit Zentralverzeichnis
    dv.setUint16(8, count >= U16_MAX ? U16_MAX : count, true);
    dv.setUint16(10, count >= U16_MAX ? U16_MAX : count, true);
    dv.setUint32(12, centralSize >= U32_MAX ? U32_MAX : centralSize, true);
    dv.setUint32(16, centralOffset >= U32_MAX ? U32_MAX : centralOffset, true);
    dv.setUint16(20, 0, true); // Kommentarlänge
    this.parts.push(eocd);

    return new Blob(this.parts, { type: "application/zip" });
  }
}
