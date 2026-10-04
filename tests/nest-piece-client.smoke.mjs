// Smoke: der App-Client des Nest-Stück-Wegs gegen den ECHTEN Daemon (2916c).
//
// `src/app/lib/nest/nest-piece-client.ts` (das, was die App schickt) gegen
// `daemon/nest/byte-server.js` (das, was das Nest annimmt) — über eine echte
// HTTP-Leitung, mit echtem Web-Crypto auf der einen und Node-crypto auf der
// anderen Seite. Geprüft:
//
//   1. Eine Datei aus mehreren Stücken kommt an; der Daemon hält genau sie.
//   2. Abriss mitten drin (die App hört nach einem Stück auf), Nest neu
//      gestartet → der zweite Anlauf schickt NUR die fehlenden Stücke.
//   3. Ein volles Nest antwortet „full" mit seinen Zahlen — kein Wurf, kein
//      halbes Ablegen.
//   4. Zurückholen in Stücken liefert dieselben Bytes; ein falscher
//      Fingerabdruck liefert null.
//
// Runs as:  npx tsx tests/nest-piece-client.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const { uploadToNest, downloadFromNest, NEST_PIECE_BYTES } = await import('../src/app/lib/nest/nest-piece-client.ts');

const dir = mkdtempSync(join(tmpdir(), 'nest-piece-client-'));
const SECRET = 'account-secret-test-2916c';
const { key: rawKey, authToken } = deriveNestByteMaterial(SECRET);
const mat = {
  key: await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']),
  authToken,
};

let handle = null;
let store = null;
let nest = null;
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir: dir };

async function startNest() {
  store = openNestStore(dir);
  nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: 'AC-2916-C000-0000-0000-0000-0000' } });
  await once(handle.server, 'listening');
}
function stopNest() {
  handle?.close(); handle = null;
  store?.close(); store = null;
}

/** Zählt die Stück-PUTs, die über die Leitung gehen. */
let piecePuts = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  if (init?.method === 'PUT' && /\/nest\/upload\/[0-9a-f]{32}\/\d+$/.test(String(url))) piecePuts++;
  return realFetch(url, init);
};

const sha = (b) => createHash('sha256').update(b).digest('hex');

async function main() {
  cfg.bytePort = await smokePort();
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  await startNest();

  // ── 1. Mehrere Stücke, kommt an ────────────────────────────────────────────
  const fileA = randomBytes(NEST_PIECE_BYTES * 2 + 4321); // drei Stücke
  const jobA = { hash: sha(fileA), area: 'videos', name: 'lang.mp4', mime: 'video/mp4', blob: new Blob([fileA]) };
  piecePuts = 0;
  const a = await uploadToNest(url, mat, jobA);
  assert.strictEqual(a.kind, 'ok', 'Upload in Stücken → ok');
  assert.strictEqual(piecePuts, 3, 'drei Stücke gingen über die Leitung');
  assert.ok(nest.holds(sha(fileA)), 'das Nest hält den Inhalt');
  console.log('  ok  1. mehrere Stücke kommen an');

  // ── 2. Abriss + Nest-Neustart → nur der Rest ───────────────────────────────
  const fileB = randomBytes(NEST_PIECE_BYTES * 3 + 99); // vier Stücke
  const jobB = { hash: sha(fileB), area: 'documents', name: 'gross.bin', mime: 'application/octet-stream', blob: new Blob([fileB]) };
  let sent = 0;
  let rememberedId = null;
  piecePuts = 0;
  const cut = await uploadToNest(url, mat, jobB, {
    mayContinue: () => sent++ < 1, // nach dem ersten Stück: Nest „weg"
    onUploadId: (id) => { rememberedId = id; },
  });
  assert.strictEqual(cut.kind, 'interrupted', 'Abriss → interrupted');
  assert.strictEqual(cut.uploadId, rememberedId, 'die Kennung zum Fortsetzen kommt mit');
  assert.strictEqual(piecePuts, 1, 'ein Stück war schon drüben');
  stopNest();
  await startNest(); // das Nest war aus und ist wieder da
  piecePuts = 0;
  const resumed = await uploadToNest(url, mat, { ...jobB, uploadId: rememberedId });
  assert.strictEqual(resumed.kind, 'ok', 'Fortsetzen → ok');
  assert.strictEqual(piecePuts, 3, 'nur die drei fehlenden Stücke gingen noch einmal raus');
  assert.ok(nest.holds(sha(fileB)));
  // Ohne gemerkte Kennung (App-Stand verloren) findet das Nest denselben Upload selbst.
  const fileC = randomBytes(NEST_PIECE_BYTES + 5);
  const jobC = { hash: sha(fileC), area: 'photos', name: 'c.jpg', mime: 'image/jpeg', blob: new Blob([fileC]) };
  sent = 0;
  await uploadToNest(url, mat, jobC, { mayContinue: () => sent++ < 1 });
  piecePuts = 0;
  const again = await uploadToNest(url, mat, jobC); // keine uploadId
  assert.strictEqual(again.kind, 'ok');
  assert.strictEqual(piecePuts, 1, 'ohne Kennung: trotzdem nur das fehlende Stück');
  console.log('  ok  2. Abriss + Nest-Neustart: nur der Rest geht raus');

  // ── 3. Voll ────────────────────────────────────────────────────────────────
  nest.setLimit(nest.usage() + 1000);
  const fileD = randomBytes(5000);
  const full = await uploadToNest(url, mat, { hash: sha(fileD), area: 'photos', name: 'd.jpg', mime: 'image/jpeg', blob: new Blob([fileD]) });
  assert.strictEqual(full.kind, 'full', 'volles Nest → full');
  assert.strictEqual(full.info.reason, 'quota_exceeded');
  assert.strictEqual(full.info.neededBytes, 5000);
  assert.strictEqual(full.info.limitBytes, nest.usage() + 1000);
  assert.ok(!nest.holds(sha(fileD)), 'nichts halb abgelegt');
  nest.setLimit(null);
  const later = await uploadToNest(url, mat, { hash: sha(fileD), area: 'photos', name: 'd.jpg', mime: 'image/jpeg', blob: new Blob([fileD]) });
  assert.strictEqual(later.kind, 'ok', 'Platz wieder da → geht');
  console.log('  ok  3. volles Nest: full mit Zahlen, danach geht es');

  // ── 4. Zurückholen in Stücken ──────────────────────────────────────────────
  const back = await downloadFromNest(url, mat, sha(fileB), { mime: 'application/octet-stream' });
  assert.ok(back, 'zurückgeholt');
  assert.ok(Buffer.from(await back.arrayBuffer()).equals(fileB), 'dieselben Bytes');
  assert.strictEqual(await downloadFromNest(url, mat, sha(randomBytes(8))), null, 'unbekannt → null');
  console.log('  ok  4. Zurückholen in Stücken: dieselben Bytes');

  // ── 5. Kein festes Token auf der Leitung, Uhr-Abweichung wird nachgeholt ───
  const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
  const seen = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    seen.push(init.headers.Authorization);
    if (seen.length === 1) {
      return new Response('{"ok":false,"error":"clock_skew"}', { status: 401, headers: { 'x-nest-time': String(Date.now() + 3_600_000) } });
    }
    return new Response('{}', { status: 200 });
  };
  const skewRes = await nestFetch('http://nest.test:1/nest/settings', {}, authToken);
  globalThis.fetch = before;
  assert.strictEqual(skewRes.status, 200, 'nach der Nest-Zeit neu unterschrieben → 200');
  assert.strictEqual(seen.length, 2, 'genau ein zweiter Versuch');
  assert.ok(seen.every((a) => a.startsWith('Nest-Sig ') && !a.includes(authToken)), 'das Token selbst geht nie mit');
  const t1 = Number(/t=(\d+)/.exec(seen[0])[1]);
  const t2 = Number(/t=(\d+)/.exec(seen[1])[1]);
  assert.ok(t2 - t1 > 3_500_000, 'die zweite Unterschrift trägt die Nest-Zeit');
  console.log('  ok  5. unterschrieben statt Token; Uhr-Abweichung einmal nachgeholt');
}

main()
  .then(() => { console.log('nest-piece-client: ALL PASS'); })
  .catch((err) => { console.error('nest-piece-client: FAIL', err); process.exitCode = 1; })
  .finally(() => { stopNest(); rmSync(dir, { recursive: true, force: true }); });
