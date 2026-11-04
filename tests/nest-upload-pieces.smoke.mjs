// Smoke: stückweiser, fortsetzbarer Upload aufs Nest (2916b).
//
// Was hier festgenagelt wird — Aras' Wunsch (2916a): eine Datei beliebiger Größe
// erreicht das Nest, in Stücken, fortsetzbar, wann immer das Nest wieder da ist;
// ein volles Nest stoppt sauber und stürzt nicht ab.
//
//   1. Der Weg am Stück: öffnen, Stücke der Reihe nach, finish → abgelegt, und
//      stückweise wieder abholbar (Klartext gleich, Fingerabdruck gleich).
//   2. Fortsetzen: zwei Stücke, Daemon neu gestartet, Stand abfragen → die zwei
//      sind noch da; erneutes Öffnen liefert DENSELBEN Upload; der Rest in
//      falscher Reihenfolge, finish prüft dann von der Platte.
//   3. 507 VOR dem ersten Byte (Limit zu klein), mit den Zahlen für die App.
//   4. 507 MITTEN im Upload (Platte voll → ENOSPC): Upload beendet, Temp-Datei
//      weg, der Prozess antwortet weiter.
//   5. Fingerabdruck passt nicht → 409, nichts abgelegt.
//   6. Schon vorhanden → sofort fertig, ohne ein Byte.
//   7. Ohne Anmeldung → 401; falsche Stück-Länge → 400.
//   8. Ein Inhalt über NEST_BYTE_MAX_BYTES wird am Stück verweigert (413
//      use_ranges), in Stücken ausgeliefert.
//   9. Ein offener Upload ohne Bewegung verfällt nach 7 Tagen.
//  10. Unterschrift je Anfrage (2916f): gilt nur für Methode+Pfad+Zeit; eine
//      falsche Uhr bekommt die Nest-Zeit und zählt nicht als Rate-Versuch.
//  11. 4307h: an open without an address (plaintext under its plain hash, an
//      app from before) → 426 rest_required; finish without ctHash → 400.
//
// 4307h: the content is sealed at rest on the device; to the daemon an object
// is opaque bytes under an address, checked against the announced hash of
// those bytes (ctHash). Here the "sealed object" is random bytes — the daemon
// cannot tell, and need not.

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { createUploadManager, UPLOAD_EXPIRE_MS } from '../daemon/nest/nest-uploads.js';
import { deriveNestByteMaterial, encryptResponseBody, decryptUploadBody } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nest-upload-'));
const SECRET = 'account-secret-test-2916b';
const { key, authToken } = deriveNestByteMaterial(SECRET);
const PIECE = 64 * 1024; // kleinstes Stück — hält den Test schnell

let handle = null;
let openStore = null;
let base = '';
let nest = null;
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 100 * 1024, allowedOrigins: '', dataDir: dir };

async function startServer() {
  const backend = createFsStorage(dir);
  openStore = openNestStore(dir);
  nest = createNestStorage({ backend, store: openStore, limitBytes: null });
  handle = startByteServer({
    cfg, nestStorage: nest, accountSecret: SECRET, store: openStore,
    account: { deviceId: 'AC-2916-B000-0000-0000-0000-0000', deviceName: 'Nest (test)' },
  });
  await once(handle.server, 'listening');
}

function stopServer() {
  handle?.close();
  handle = null;
  openStore?.close();
  openStore = null;
}

const auth = { Authorization: `Bearer ${authToken}` };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const seal = (buf) => encryptResponseBody(key, buf);
/** 4307h: the device's address of a content — here any 64 hex the test names. */
const addrOf = (b) => sha(Buffer.concat([Buffer.from('addr\n'), b]));

async function call(method, path, body, headers = auth) {
  const res = await fetch(`${base}${path}`, { method, headers, body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* binär */ }
  return { status: res.status, json };
}

const openUpload = (meta) => call('POST', '/nest/upload', seal(Buffer.from(JSON.stringify(meta))));
/** 4307h: finish announces the hash of the sealed bytes. */
const finishUpload = (id, ctHash) => call('POST', `/nest/upload/${id}/finish`, ctHash ? seal(Buffer.from(JSON.stringify({ ctHash }))) : undefined);
/** The open of a file as the app sends it: address + sealed size. */
const openFor = (file, extra = {}) => openUpload({ addr: addrOf(file), sealedSize: file.length, ...extra });
const putPiece = (id, n, file, pieceBytes) =>
  call('PUT', `/nest/upload/${id}/${n}`, seal(file.subarray(n * pieceBytes, (n + 1) * pieceBytes)));

function heldBits(haveB64, pieces) {
  const have = Buffer.from(haveB64, 'base64');
  const out = [];
  for (let n = 0; n < pieces; n++) if (have[n >> 3] & (1 << (n & 7))) out.push(n);
  return out;
}

async function fetchRange(hash, offset, length) {
  const res = await fetch(`${base}/nest/object/${hash}?offset=${offset}&length=${length}`, { headers: auth });
  assert.strictEqual(res.status, 200, `Stück ${offset}+${length} → 200`);
  const plain = decryptUploadBody(key, Buffer.from(await res.arrayBuffer()));
  assert.ok(plain, 'Stück entschlüsselbar');
  return { plain, size: Number(res.headers.get('x-nest-size')) };
}

async function main() {
  cfg.bytePort = await smokePort();
  base = `http://127.0.0.1:${cfg.bytePort}`;
  await startServer();

  // ── 1. Der Weg am Stück ─────────────────────────────────────────────────────
  const fileA = randomBytes(PIECE * 3 + 1234); // vier Stücke, das letzte kurz
  const a = await openFor(fileA, { pieceBytes: PIECE, pin: true });
  assert.strictEqual(a.status, 200, 'öffnen → 200');
  assert.strictEqual(a.json.pieces, 4, 'vier Stücke');
  assert.strictEqual(a.json.pieceBytes, PIECE, 'Stückgröße übernommen');
  for (let n = 0; n < 4; n++) {
    const r = await putPiece(a.json.id, n, fileA, PIECE);
    assert.strictEqual(r.status, 200, `Stück ${n} → 200`);
    assert.strictEqual(r.json.complete, n === 3, `complete erst nach dem letzten Stück (${n})`);
  }
  const fa = await finishUpload(a.json.id, sha(fileA));
  assert.strictEqual(fa.status, 200, 'finish → 200');
  assert.strictEqual(fa.json.addr, addrOf(fileA), 'finish nennt die Adresse');
  assert.strictEqual(fa.json.ctHash, sha(fileA), '… und den Fingerabdruck der versiegelten Bytes');
  assert.ok(nest.restObject(addrOf(fileA)), 'Inhalt liegt im Speicher');
  assert.ok(!nest.holds(sha(fileA)), 'kein Klartext-Eintrag (kein Fingerabdruck als Schlüssel)');
  const listed = nest.listRest().find((o) => o.addr === addrOf(fileA));
  assert.ok(listed && listed.sizeBytes === fileA.length, 'in der Rückhol-Liste, mit der versiegelten Größe');
  // Stückweise zurück.
  const parts = [];
  let size = 0;
  for (let off = 0; off < fileA.length; off += PIECE) {
    const r = await fetchRange(addrOf(fileA), off, PIECE);
    parts.push(r.plain);
    size = r.size;
  }
  assert.strictEqual(size, fileA.length, 'X-Nest-Size = Gesamtgröße');
  assert.ok(Buffer.concat(parts).equals(fileA), 'stückweise zurückgeholt = Original');
  // Die Temp-Daten sind weg (nur der Bericht bleibt).
  assert.ok(!existsSync(join(dir, 'uploads', a.json.id, 'data.part')), 'Temp-Datei nach finish weg');
  console.log('  ok  1. am Stück: öffnen, Stücke, finish, stückweise zurück');

  // ── 2. Fortsetzen über einen Neustart hinweg ───────────────────────────────
  const fileB = randomBytes(PIECE * 5);
  const b = await openFor(fileB, { pieceBytes: PIECE });
  assert.strictEqual(b.status, 200);
  await putPiece(b.json.id, 0, fileB, PIECE);
  await putPiece(b.json.id, 2, fileB, PIECE);
  stopServer();
  // Der Client soll das Schließen der alten Leitungen erst sehen, bevor er
  // neu fragt (sonst nimmt fetch eine tote Keep-Alive-Leitung).
  await new Promise((r) => setTimeout(r, 100));
  await startServer(); // Daemon neu gestartet
  const st = await call('GET', `/nest/upload/${b.json.id}`);
  assert.strictEqual(st.status, 200, 'Stand nach Neustart → 200');
  assert.deepStrictEqual(heldBits(st.json.have, 5), [0, 2], 'Stücke 0 und 2 sind noch da');
  const again = await openFor(fileB, { pieceBytes: PIECE * 2 });
  assert.strictEqual(again.json.id, b.json.id, 'erneutes Öffnen liefert DENSELBEN Upload');
  assert.strictEqual(again.json.pieceBytes, PIECE, '… mit seiner Stückgröße');
  const early = await finishUpload(b.json.id, sha(fileB));
  assert.strictEqual(early.status, 409, 'finish vor dem letzten Stück → 409');
  assert.strictEqual(early.json.error, 'incomplete');
  for (const n of [4, 1, 3, 2]) assert.strictEqual((await putPiece(b.json.id, n, fileB, PIECE)).status, 200, `Stück ${n}`);
  const fb = await finishUpload(b.json.id, sha(fileB));
  assert.strictEqual(fb.status, 200, 'finish nach Fortsetzen → 200 (von der Platte geprüft)');
  assert.ok(nest.restObject(addrOf(fileB)));
  console.log('  ok  2. fortgesetzt nach Neustart, ohne von vorn zu beginnen');

  // ── 3. 507 VOR dem ersten Byte ─────────────────────────────────────────────
  nest.setLimit(nest.usage() + PIECE);
  const tooBig = await openUpload({ addr: addrOf(Buffer.from('x')), sealedSize: PIECE * 2, pieceBytes: PIECE });
  assert.strictEqual(tooBig.status, 507, 'zu groß fürs Limit → 507');
  assert.strictEqual(tooBig.json.error, 'quota_exceeded');
  assert.strictEqual(tooBig.json.neededBytes, PIECE * 2, 'nennt, was gebraucht wird');
  assert.strictEqual(tooBig.json.limitBytes, nest.usage() + PIECE, 'nennt das Limit');
  assert.strictEqual(tooBig.json.usedBytes, nest.usage(), 'nennt das Belegte');
  // Zugesagtes zählt: zwei je 60 % große Uploads passen nicht beide.
  nest.setLimit(nest.usage() + 10 * PIECE);
  const r1 = await openUpload({ addr: addrOf(Buffer.from('r1')), sealedSize: 6 * PIECE, pieceBytes: PIECE });
  assert.strictEqual(r1.status, 200, 'erster 60-%-Upload passt');
  const r2 = await openUpload({ addr: addrOf(Buffer.from('r2')), sealedSize: 6 * PIECE, pieceBytes: PIECE });
  assert.strictEqual(r2.status, 507, 'zweiter nicht — der erste hat den Platz zugesagt');
  assert.strictEqual((await call('DELETE', `/nest/upload/${r1.json.id}`)).status, 200, 'verwerfen → 200');
  assert.ok(!existsSync(join(dir, 'uploads', r1.json.id)), 'verworfen = Verzeichnis weg');
  nest.setLimit(null);
  console.log('  ok  3. 507 vor dem ersten Byte, mit Zahlen; Zusagen zählen');

  // ── 4. 507 MITTEN im Upload: Platte voll ───────────────────────────────────
  const fileC = randomBytes(PIECE * 2);
  const c = await openFor(fileC, { pieceBytes: PIECE });
  assert.strictEqual((await putPiece(c.json.id, 0, fileC, PIECE)).status, 200);
  // Die Temp-Datei durch /dev/full ersetzen: jeder Schreibversuch → ENOSPC.
  const part = join(dir, 'uploads', c.json.id, 'data.part');
  unlinkSync(part);
  symlinkSync('/dev/full', part);
  const full = await putPiece(c.json.id, 1, fileC, PIECE);
  assert.strictEqual(full.status, 507, 'Platte voll mitten im Upload → 507');
  assert.strictEqual(full.json.error, 'disk_full');
  assert.ok(!existsSync(part), 'Temp-Datei entfernt');
  const cs = await call('GET', `/nest/upload/${c.json.id}`);
  assert.strictEqual(cs.json.state, 'failed', 'Upload beendet');
  assert.strictEqual((await call('GET', '/nest/health', undefined, {})).status, 200, 'der Prozess antwortet weiter');
  assert.strictEqual((await putPiece(c.json.id, 1, fileC, PIECE)).status, 409, 'ein beendeter Upload nimmt nichts mehr');
  const c2 = await openFor(fileC, { pieceBytes: PIECE });
  assert.notStrictEqual(c2.json.id, c.json.id, 'neuer Anlauf = neuer Upload');
  await call('DELETE', `/nest/upload/${c2.json.id}`);
  console.log('  ok  4. 507 mitten im Upload: beendet, Temp weg, Prozess lebt');

  // ── 5. Fingerabdruck passt nicht ───────────────────────────────────────────
  const fileD = randomBytes(PIECE + 10);
  const lie = sha(randomBytes(32));
  const d = await openFor(fileD, { pieceBytes: PIECE });
  await putPiece(d.json.id, 1, fileD, PIECE); // erst das zweite: Prüfung von der Platte
  await putPiece(d.json.id, 0, fileD, PIECE);
  const fd = await finishUpload(d.json.id, lie);
  assert.strictEqual(fd.status, 409, 'falscher Fingerabdruck → 409');
  assert.strictEqual(fd.json.error, 'hash_mismatch');
  assert.ok(!nest.restObject(addrOf(fileD)), 'nichts abgelegt');
  // ctHash announced at open, another one at finish → refused as well.
  const fileD2 = randomBytes(PIECE);
  const d2 = await openFor(fileD2, { pieceBytes: PIECE, ctHash: sha(fileD2) });
  await putPiece(d2.json.id, 0, fileD2, PIECE);
  assert.strictEqual((await finishUpload(d2.json.id, lie)).status, 409, 'anderer Fingerabdruck als beim Öffnen → 409');
  console.log('  ok  5. Fingerabdruck passt nicht → 409, nichts abgelegt');

  // ── 6. Schon vorhanden ─────────────────────────────────────────────────────
  const dup = await openFor(fileA);
  assert.strictEqual(dup.status, 200);
  assert.strictEqual(dup.json.state, 'done', 'schon da → sofort fertig');
  assert.strictEqual(dup.json.deduped, true);
  assert.strictEqual(dup.json.ctHash, sha(fileA), '… mit dem Fingerabdruck der versiegelten Bytes');
  console.log('  ok  6. vorhandener Inhalt: fertig ohne ein Byte');

  // ── 7. Anmeldung und Form ──────────────────────────────────────────────────
  const anon = await call('POST', '/nest/upload', seal(Buffer.from('{}')), {});
  assert.strictEqual(anon.status, 401, 'ohne Token → 401');
  const fileE = randomBytes(PIECE * 2);
  const e = await openFor(fileE, { pieceBytes: PIECE });
  const short = await call('PUT', `/nest/upload/${e.json.id}/0`, seal(fileE.subarray(0, 100)));
  assert.strictEqual(short.status, 400, 'falsche Stück-Länge → 400');
  const huge = await call('PUT', `/nest/upload/${e.json.id}/0`, seal(randomBytes(PIECE + 1)));
  assert.strictEqual(huge.status, 413, 'Stück über der Stückgröße → 413');
  assert.strictEqual((await call('GET', `/nest/upload/${'0'.repeat(32)}`)).status, 404, 'unbekannter Upload → 404');
  console.log('  ok  7. 401 ohne Token, 400/413 bei falscher Stück-Länge, 404 unbekannt');

  // ── 8. Groß: am Stück verweigert, in Stücken geliefert ─────────────────────
  // byteMaxBytes ist hier 100 KiB; fileA ist größer.
  const whole = await call('GET', `/nest/object/${addrOf(fileA)}`);
  assert.strictEqual(whole.status, 413, 'über NEST_BYTE_MAX_BYTES am Stück → 413');
  assert.strictEqual(whole.json.error, 'use_ranges');
  assert.strictEqual(whole.json.sizeBytes, fileA.length);
  const past = await fetch(`${base}/nest/object/${addrOf(fileA)}?offset=${fileA.length}&length=10`, { headers: auth });
  assert.strictEqual(past.status, 416, 'Stück hinter dem Ende → 416');
  console.log('  ok  8. am Stück 413 use_ranges, Stücke gehen');

  // ── 10. Unterschrift je Anfrage statt festem Token (2916f) ─────────────────
  const { createHmac } = await import('node:crypto');
  const sign = (method, path, t) =>
    `Nest-Sig t=${t},s=${createHmac('sha256', authToken).update(`${method}\n${path}\n${t}`).digest('hex')}`;
  const okSig = await call('GET', '/nest/settings', undefined, { Authorization: sign('GET', '/nest/settings', Date.now()) });
  assert.strictEqual(okSig.status, 200, 'richtige Unterschrift → 200');
  const otherPath = await call('GET', '/nest/settings', undefined, { Authorization: sign('GET', '/nest/objects', Date.now()) });
  assert.strictEqual(otherPath.status, 401, 'Unterschrift für einen anderen Pfad → 401');
  const res = await fetch(`${base}/nest/settings`, { headers: { Authorization: sign('GET', '/nest/settings', Date.now() - 60 * 60 * 1000) } });
  assert.strictEqual(res.status, 401, 'Unterschrift von vor einer Stunde → 401');
  assert.strictEqual((await res.json()).error, 'clock_skew', '… als Uhr-Abweichung, nicht als Rate-Versuch');
  assert.ok(Math.abs(Number(res.headers.get('x-nest-time')) - Date.now()) < 5000, '… mit der Zeit des Nests');
  for (let i = 0; i < 12; i++) {
    await fetch(`${base}/nest/settings`, { headers: { Authorization: sign('GET', '/nest/settings', Date.now() - 60 * 60 * 1000) } });
  }
  assert.strictEqual((await call('GET', '/nest/settings', undefined, { Authorization: sign('GET', '/nest/settings', Date.now()) })).status, 200,
    'falsche Uhr sperrt nicht aus (zählt nicht zur Bremse)');
  console.log('  ok  10. Unterschrift je Anfrage: gilt nur für Pfad und Zeit, Uhr-Abweichung meldet die Nest-Zeit');

  // ── 11. 4307h: no new plaintext ────────────────────────────────────────────
  const fileF = randomBytes(PIECE);
  const old = await openUpload({ hash: sha(fileF), area: 'photos', name: 'alt.jpg', mime: 'image/jpeg', totalBytes: fileF.length, pieceBytes: PIECE });
  assert.strictEqual(old.status, 426, 'Öffnen mit Klartext-Fingerabdruck → 426');
  assert.strictEqual(old.json.error, 'rest_required');
  const onePiece = await call('PUT', '/nest/object', seal(fileF), { ...auth, 'X-Nest-Area': 'photos', 'X-Nest-Hash': sha(fileF) });
  assert.strictEqual(onePiece.status, 426, 'Ein-Stück-PUT im Klartext → 426');
  assert.ok(!nest.holds(sha(fileF)), 'kein Klartext gelandet');
  const f = await openFor(fileF, { pieceBytes: PIECE });
  await putPiece(f.json.id, 0, fileF, PIECE);
  const noCt = await finishUpload(f.json.id, null);
  assert.strictEqual(noCt.status, 400, 'finish ohne ctHash → 400');
  assert.strictEqual(noCt.json.error, 'ct_hash_required');
  assert.strictEqual((await finishUpload(f.json.id, sha(fileF))).status, 200, '… mit ctHash → 200');
  // The one-piece sealed form.
  const fileG = randomBytes(2000);
  const g = await call('PUT', '/nest/object', seal(fileG), { ...auth, 'X-Nest-Addr': addrOf(fileG), 'X-Nest-CtHash': sha(fileG), 'X-Nest-Pin': '1' });
  assert.strictEqual(g.status, 200, 'Ein-Stück-PUT versiegelt → 200');
  assert.strictEqual(nest.restObject(addrOf(fileG))?.pinned, true, '… angeheftet');
  const gBad = await call('PUT', '/nest/object', seal(fileG), { ...auth, 'X-Nest-Addr': addrOf(randomBytes(3)), 'X-Nest-CtHash': sha(randomBytes(3)) });
  assert.strictEqual(gBad.status, 409, 'Ein-Stück-PUT mit falschem Fingerabdruck → 409');
  const health = await call('GET', '/nest/health', undefined, {});
  assert.strictEqual(health.json.rest, 1, 'health sagt rest: 1');
  console.log('  ok  11. kein neuer Klartext: 426 rest_required; finish braucht ctHash; Ein-Stück versiegelt');

  stopServer();

  // ── 9. Verfallen nach 7 Tagen ──────────────────────────────────────────────
  let t = Date.now();
  const s9 = mkdtempSync(join(tmpdir(), 'nest-upload-expire-'));
  const store9 = openNestStore(s9);
  const nest9 = createNestStorage({ backend: createFsStorage(s9), store: store9, limitBytes: null });
  const mgr = createUploadManager({
    dir: join(s9, 'uploads'), nestStorage: nest9, decrypt: (b) => decryptUploadBody(key, b), now: () => t,
  });
  const o = await mgr.open(seal(Buffer.from(JSON.stringify({ addr: addrOf(Buffer.from('z')), sealedSize: PIECE, pieceBytes: PIECE }))));
  assert.strictEqual(o.status, 200);
  t += UPLOAD_EXPIRE_MS - 1000;
  mgr.sweep();
  assert.strictEqual(mgr.status(o.body.id).status, 200, 'vor Ablauf noch da');
  t += 2000;
  mgr.sweep();
  assert.strictEqual(mgr.status(o.body.id).status, 404, 'nach 7 Tagen ohne Bewegung verfallen');
  assert.deepStrictEqual(readdirSync(join(s9, 'uploads')), [], 'Verzeichnis geräumt');
  mgr.close();
  store9.close();
  rmSync(s9, { recursive: true, force: true });
  console.log('  ok  9. offener Upload verfällt nach 7 Tagen');
}

main()
  .then(() => { console.log('nest-upload-pieces: ALL PASS'); })
  .catch((err) => { console.error('nest-upload-pieces: FAIL', err); process.exitCode = 1; })
  .finally(() => {
    stopServer();
    rmSync(dir, { recursive: true, force: true });
  });
