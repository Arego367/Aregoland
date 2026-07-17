// Aufgabe 832b — Eigener ZIP-Schreiber (store-only + CRC-32 + ZIP64).
//
// Der DSGVO-Export legt die Chat-Medien als echte Dateien in ein ZIP. Der
// Schreiber ist Eigenbau (eiserne Regel), also muss das Byte-Format stimmen:
// ein falsch gesetztes Feld und kein Programm bekommt das Archiv mehr auf.
// Der Test baut ein Archiv, liest es mit einem UNABHÄNGIGEN Parser zurück und
// prüft: Datei-Anzahl, Namen, CRC über die abgelegten Bytes, und dass die Bytes
// unverändert wieder herauskommen.
//
// Lauf:  npx tsx tests/gdpr-zip.smoke.mjs

import { ZipWriter } from "../src/app/lib/zip-writer.ts";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Unabhängige CRC-32 (nicht die aus dem Modul) ────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}
// Bekannter Prüfwert: CRC-32 von "123456789" == 0xCBF43926.
ok("CRC-32 Referenzwert", crc32(new TextEncoder().encode("123456789")) === 0xcbf43926);

// ── Minimaler, unabhängiger ZIP-Parser ──────────────────────────────────────
function parseZip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // EOCD von hinten suchen.
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("kein EOCD gefunden");
  const count = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  const files = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("kein Central-Header");
    const crc = dv.getUint32(p + 16, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 32, true);
    const commentLen = dv.getUint16(p + 34, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    // Lokalen Kopf ansteuern und die abgelegten Bytes herausschneiden.
    if (dv.getUint32(localOff, true) !== 0x04034b50) throw new Error("kein Local-Header");
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    files.push({ name, crc, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// ── Archiv bauen und zurücklesen ─────────────────────────────────────────────
const jsonBytes = new TextEncoder().encode(JSON.stringify({ hallo: "welt", zahl: 42 }));
const photo = new Uint8Array(5000);
for (let i = 0; i < photo.length; i++) photo[i] = (i * 31 + 7) & 0xff; // pseudo-zufällige Bytes
const umlautText = "Fehlende Medien: Foto vom 12.03.2026 — Grüße äöüß";

const zip = new ZipWriter(new Date(Date.UTC(2026, 6, 17, 10, 30, 0)));
zip.addText("daten.json", JSON.stringify({ hallo: "welt", zahl: 42 }));
zip.addFile("medien/cm-abc123.jpg", photo);
zip.addText("fehlende-medien.txt", umlautText);
const blob = zip.finish();

ok("Blob-Typ application/zip", blob.type === "application/zip");

const buf = Buffer.from(await blob.arrayBuffer());
const files = parseZip(buf);

ok("drei Einträge", files.length === 3);

const byName = Object.fromEntries(files.map((f) => [f.name, f]));
ok("daten.json vorhanden", !!byName["daten.json"]);
ok("medien/cm-abc123.jpg vorhanden", !!byName["medien/cm-abc123.jpg"]);
ok("fehlende-medien.txt vorhanden", !!byName["fehlende-medien.txt"]);

// JSON-Bytes unverändert + CRC stimmt.
const dj = byName["daten.json"];
ok("daten.json Bytes gleich", Buffer.compare(Buffer.from(dj.data), Buffer.from(jsonBytes)) === 0);
ok("daten.json CRC stimmt", dj.crc === crc32(jsonBytes));

// Foto-Bytes unverändert + CRC stimmt (der wichtige Fall: Binärdaten).
const ph = byName["medien/cm-abc123.jpg"];
ok("Foto Bytes gleich", Buffer.compare(Buffer.from(ph.data), Buffer.from(photo)) === 0);
ok("Foto CRC stimmt", ph.crc === crc32(photo));

// Umlaute (UTF-8) heil.
const ft = byName["fehlende-medien.txt"];
ok("Umlaut-Text heil", new TextDecoder().decode(ft.data) === umlautText);

// ── Leser (zip-reader) gegen den eigenen Schreiber ───────────────────────────
const { looksLikeZip, listZipEntries, readStoredEntry } = await import("../src/app/lib/zip-reader.ts");
ok("looksLikeZip erkennt das Archiv", looksLikeZip(buf));
ok("looksLikeZip lehnt JSON ab", !looksLikeZip(new TextEncoder().encode("{\"a\":1}")));
const entries = listZipEntries(buf);
ok("Leser findet drei Einträge", entries.length === 3);
const eByName = Object.fromEntries(entries.map((e) => [e.name, e]));
ok("Leser: daten.json Bytes = Schreiber", Buffer.compare(Buffer.from(readStoredEntry(buf, eByName["daten.json"])), Buffer.from(jsonBytes)) === 0);
ok("Leser: Foto Bytes = Schreiber (binär)", Buffer.compare(Buffer.from(readStoredEntry(buf, eByName["medien/cm-abc123.jpg"])), Buffer.from(photo)) === 0);
ok("Leser: Umlaut-Text heil", new TextDecoder().decode(readStoredEntry(buf, eByName["fehlende-medien.txt"])) === umlautText);

// Leeres Archiv (nur EOCD) darf nicht werfen.
const empty = new ZipWriter(new Date(Date.UTC(2026, 0, 1))).finish();
const emptyFiles = parseZip(Buffer.from(await empty.arrayBuffer()));
ok("leeres Archiv hat 0 Einträge", emptyFiles.length === 0);

console.log(failed === 0 ? "\nAlle Tests bestanden." : `\n${failed} Test(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
