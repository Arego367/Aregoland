// Aufgabe 524 Baustein 1 — Tests für den wiederaufnehmbaren Transfer-Motor
// (cloud-transfer-engine.ts). Geprüft an einem In-Memory-Mock-Adapter:
//
//   1) planChunks zerlegt korrekt in [start,end]-Stücke (end inklusive).
//   2) Voll-PUT-Weg (Adapter ohne Multipart bzw. Datei ≤ Chunk).
//   3) Multipart-Upload überträgt alle Teile und schließt mit allen ETags ab.
//   4) Wiederaufnahme: nach Abbruch bei Teil 3 lädt der zweite Lauf NUR die
//      fehlenden Teile (1+2 werden per Hash-Gleichheit übersprungen).
//   5) Abbruch (AbortSignal) wirft AbortError und LÄSST den Fortschritt stehen
//      (hasResumableUpload == true); Datei ist NICHT abgeschlossen.
//   6) Geänderte Quelle (gleiche Größe, andere Bytes) → Teile mit anderem Hash
//      werden neu gesendet, Endinhalt stimmt.
//   7) Drossel: jeder gesendete Chunk geht durch den Token-Bucket (take()).
//   8) Download per Range reassembliert die Datei; Integritäts-Hash prüft.
//   9) Download-Drossel (579): jeder empfangene Range-Chunk geht durch take().
//  10) Download-Drossel beim Voll-GET: take() einmal über die ganze Datei.
//
// Lauf:  npx tsx tests/cloud-transfer-engine.smoke.mjs

import { createHash } from 'node:crypto';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};
const sha = (u8) => createHash('sha256').update(Buffer.from(u8)).digest('hex');
const bytesEqual = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

const eng = await import('../src/app/lib/cloud-transfer-engine.ts');
const { uploadFile, downloadFile, planChunks, hasResumableUpload, cancelUpload } = eng;

// ── Mock-Adapter (S3-artig: Multipart + Range) ───────────────────────────────
class MockAdapter {
  constructor(resumable = true) {
    this.kind = 's3';
    this.capabilities = { resumableUpload: resumable, rangeDownload: true };
    this.objects = new Map(); // key -> Uint8Array
    this.multiparts = new Map(); // uploadId -> { key, parts: Map<n,bytes> }
    this.idc = 0;
    this.calls = { uploadPart: [], putWhole: 0, getRange: [] };
    this.failPart = null; // partNumber, der EINMAL fehlschlägt
  }
  async putWhole(key, body) { this.calls.putWhole += 1; this.objects.set(key, body.slice()); }
  async getWhole(key) { return this.objects.get(key); }
  async getRange(key, start, end) { this.calls.getRange.push([start, end]); return this.objects.get(key).subarray(start, end + 1); }
  async delete(key) { this.objects.delete(key); }
  async createMultipart(key) { const uploadId = `up-${++this.idc}`; this.multiparts.set(uploadId, { key, parts: new Map() }); return { uploadId, parts: [] }; }
  async uploadPart(key, session, partNumber, body) {
    this.calls.uploadPart.push(partNumber);
    if (this.failPart === partNumber) { this.failPart = null; throw new Error('simulierter Netz-Abbruch'); }
    this.multiparts.get(session.uploadId).parts.set(partNumber, body.slice());
    return { etag: `"etag-${partNumber}"` };
  }
  async completeMultipart(key, session) {
    const mp = this.multiparts.get(session.uploadId);
    const nums = [...mp.parts.keys()].sort((a, b) => a - b);
    const total = nums.reduce((s, n) => s + mp.parts.get(n).length, 0);
    const out = new Uint8Array(total); let off = 0;
    for (const n of nums) { const p = mp.parts.get(n); out.set(p, off); off += p.length; }
    this.objects.set(key, out);
  }
  async abortMultipart(key, session) { this.multiparts.delete(session.uploadId); }
}

// 1) planChunks.
expect('planChunks(14,4)', planChunks(14, 4).map((c) => [c.start, c.end]), [[0, 3], [4, 7], [8, 11], [12, 13]]);
expect('planChunks(0,4) leer', planChunks(0, 4), []);
expect('planChunks(4,4) ein Stück', planChunks(4, 4).map((c) => [c.start, c.end]), [[0, 3]]);

const data = new Uint8Array(14);
for (let i = 0; i < data.length; i++) data[i] = (i * 7 + 3) & 0xff;

// 2) Voll-PUT-Weg (nicht-resumabler Adapter).
{
  store.clear();
  const a = new MockAdapter(false);
  await uploadFile(a, 'k/whole.bin', data, { chunkSize: 4 });
  expect('Voll-PUT genutzt', a.calls.putWhole, 1);
  expect('Voll-PUT Inhalt korrekt', bytesEqual([...a.objects.get('k/whole.bin')], [...data]), true);
}

// 3) Multipart komplett.
{
  store.clear();
  const a = new MockAdapter(true);
  await uploadFile(a, 'k/mp.bin', data, { chunkSize: 4 });
  expect('Multipart: 4 Teile hochgeladen', a.calls.uploadPart, [1, 2, 3, 4]);
  expect('Multipart Inhalt == Quelle', bytesEqual([...a.objects.get('k/mp.bin')], [...data]), true);
  expect('Fortschritt nach Erfolg gelöscht', hasResumableUpload('k/mp.bin'), false);
}

// 4) Wiederaufnahme nach Abbruch bei Teil 3.
{
  store.clear();
  const a = new MockAdapter(true);
  a.failPart = 3;
  let threw = null;
  try { await uploadFile(a, 'k/res.bin', data, { chunkSize: 4 }); } catch (e) { threw = e; }
  expect('erster Lauf wirft (Teil 3)', threw?.message, 'simulierter Netz-Abbruch');
  expect('Fortschritt bleibt für Resume', hasResumableUpload('k/res.bin'), true);
  expect('erster Lauf: Teile 1,2,3 versucht', a.calls.uploadPart, [1, 2, 3]);
  // Zweiter Lauf: 1+2 übersprungen (Hash gleich), nur 3+4 neu.
  await uploadFile(a, 'k/res.bin', data, { chunkSize: 4 });
  expect('zweiter Lauf nur Teile 3,4', a.calls.uploadPart, [1, 2, 3, 3, 4]);
  expect('Resume Inhalt == Quelle', bytesEqual([...a.objects.get('k/res.bin')], [...data]), true);
  expect('Fortschritt nach Resume gelöscht', hasResumableUpload('k/res.bin'), false);
}

// 5) Abbruch via AbortSignal lässt Fortschritt stehen.
{
  store.clear();
  const a = new MockAdapter(true);
  const ctrl = new AbortController();
  let threw = null;
  try {
    await uploadFile(a, 'k/ab.bin', data, {
      chunkSize: 4,
      signal: ctrl.signal,
      onProgress: (up) => { if (up >= 8) ctrl.abort(); }, // nach 2 Teilen abbrechen
    });
  } catch (e) { threw = e; }
  expect('Abbruch wirft AbortError', threw?.name, 'AbortError');
  expect('Datei NICHT abgeschlossen', a.objects.has('k/ab.bin'), false);
  expect('Fortschritt steht für Resume', hasResumableUpload('k/ab.bin'), true);
  await cancelUpload(a, 'k/ab.bin');
  expect('cancelUpload löscht Fortschritt', hasResumableUpload('k/ab.bin'), false);
}

// 6) Geänderte Quelle: Teile mit anderem Hash werden neu gesendet.
{
  store.clear();
  const a = new MockAdapter(true);
  a.failPart = 3;
  try { await uploadFile(a, 'k/chg.bin', data, { chunkSize: 4 }); } catch { /* erwartet */ }
  const data2 = data.slice(); data2[0] = (data2[0] + 1) & 0xff; // Teil 1 ändert sich
  await uploadFile(a, 'k/chg.bin', data2, { chunkSize: 4 });
  expect('geänderte Quelle: Endinhalt == data2', bytesEqual([...a.objects.get('k/chg.bin')], [...data2]), true);
}

// 7) Drossel: jeder Chunk geht durch take().
{
  store.clear();
  const a = new MockAdapter(true);
  const takes = [];
  const bucket = { take: async (n) => { takes.push(n); }, setRate() {}, get rate() { return 0; } };
  await uploadFile(a, 'k/thr.bin', data, { chunkSize: 4, tokenBucket: bucket });
  expect('Drossel sah alle Chunk-Größen', takes, [4, 4, 4, 2]);
  expect('Drossel Summe == Dateigröße', takes.reduce((s, n) => s + n, 0), 14);
}

// 8) Download per Range + Integritäts-Hash.
{
  store.clear();
  const a = new MockAdapter(true);
  a.objects.set('k/dl.bin', data.slice());
  const got = await downloadFile(a, 'k/dl.bin', { size: 14, chunkSize: 4 });
  expect('Range-Download Inhalt == Quelle', bytesEqual([...got], [...data]), true);
  expect('Range-Download nutzte 4 Bereiche', a.calls.getRange, [[0, 3], [4, 7], [8, 11], [12, 13]]);
  const ok = await downloadFile(a, 'k/dl.bin', { size: 14, chunkSize: 4, expectedSha256: sha(data) });
  expect('Integritäts-Hash bestätigt', bytesEqual([...ok], [...data]), true);
  let threw = null;
  try { await downloadFile(a, 'k/dl.bin', { size: 14, chunkSize: 4, expectedSha256: 'deadbeef' }); } catch (e) { threw = e; }
  expect('falscher Hash wirft', /integrity_mismatch/.test(threw?.message || ''), true);
}

// 9) Download-Drossel (579): jeder empfangene Chunk geht durch take().
{
  store.clear();
  const a = new MockAdapter(true);
  a.objects.set('k/dlthr.bin', data.slice());
  const takes = [];
  const bucket = { take: async (n) => { takes.push(n); }, setRate() {}, get rate() { return 0; } };
  await downloadFile(a, 'k/dlthr.bin', { size: 14, chunkSize: 4, tokenBucket: bucket });
  expect('Download-Drossel sah alle Chunk-Größen', takes, [4, 4, 4, 2]);
  expect('Download-Drossel Summe == Dateigröße', takes.reduce((s, n) => s + n, 0), 14);
}

// 10) Download-Drossel beim Voll-GET (kein Range): take() einmal über die ganze Datei.
{
  store.clear();
  const a = new MockAdapter(true);
  a.capabilities.rangeDownload = false;
  a.objects.set('k/dlwhole.bin', data.slice());
  const takes = [];
  const bucket = { take: async (n) => { takes.push(n); }, setRate() {}, get rate() { return 0; } };
  const got = await downloadFile(a, 'k/dlwhole.bin', { size: 14, tokenBucket: bucket });
  expect('Voll-GET Inhalt == Quelle', bytesEqual([...got], [...data]), true);
  expect('Voll-GET Drossel: ganze Datei', takes, [14]);
}

console.log(failed ? '\nFEHLGESCHLAGEN.' : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
