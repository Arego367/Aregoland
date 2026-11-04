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

import { innerRequest } from './nest-wire.mjs';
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

// Gerätespeicher für `nest-auth.ts` (welche Nester schon unterschrieben haben).
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  key: (i) => [...lsStore.keys()][i] ?? null,
  get length() { return lsStore.size; },
};
const { createServer } = await import('node:http');
const { createDecipheriv, createCipheriv } = await import('node:crypto');

const { uploadToNest, downloadFromNest, NEST_PIECE_BYTES } = await import('../src/app/lib/nest/nest-piece-client.ts');

const dir = mkdtempSync(join(tmpdir(), 'nest-piece-client-'));
const SECRET = 'account-secret-test-2916c';
const { key: rawKey, authToken } = deriveNestByteMaterial(SECRET);
const mat = {
  // 3835k: the app holds the Nest key as its raw bytes (the core seals).
  key: new Uint8Array(rawKey),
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

/** Zählt die Stück-PUTs, die über die Leitung gehen (4308: auch im Umschlag). */
let piecePuts = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const inner = innerRequest(url, init, authToken);
  if (inner.method === 'PUT' && /\/nest\/upload\/[0-9a-f]{32}\/\d+$/.test(inner.url)) piecePuts++;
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
    if (String(u).endsWith('/nest/health')) return new Response('{"ok":true,"sig":1}', { status: 200 });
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

  // ── 6. Ein Nest von VOR 2916f (nur Bearer) wird weiter bedient (2916j) ─────
  // Nachgebaut genau wie `main` vor 2916b/f: /nest/health ohne `sig`, nur das
  // Bearer-Token zählt, nur der Ganz-Weg (PUT /nest/object, GET am Stück), kein
  // /nest/upload, kein ?offset. Nest-Geräte aktualisieren sich nicht selbst —
  // so ein Nest steht beim Besitzer, wenn die neue App kommt.
  const held = new Map();
  const authSeen = [];
  const oldNest = createServer(async (req, res) => {
    const json = (st, o) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && req.url === '/nest/health') return json(200, { ok: true });
    authSeen.push(String(req.headers.authorization || ''));
    if (req.headers.authorization !== `Bearer ${authToken}`) return json(401, { ok: false, error: 'unauthorized' });
    if (req.method === 'GET' && req.url === '/nest/settings') {
      return json(200, { ok: true, deviceId: 'OLD', deviceName: 'Altes Nest', storageLimitRaw: '', limitBytes: null, usedBytes: 0, diskFreeBytes: null });
    }
    const whole = /^\/nest\/object\/([0-9a-f]{64})$/.exec(req.url);
    if (req.method === 'GET' && whole) {
      const plain = held.get(whole[1]);
      if (!plain) return json(404, { ok: false });
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', rawKey, iv);
      const body = Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      return res.end(body);
    }
    if (req.method === 'PUT' && req.url === '/nest/object') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      const d = createDecipheriv('aes-256-gcm', rawKey, body.subarray(0, 12));
      d.setAuthTag(body.subarray(body.length - 16));
      const plain = Buffer.concat([d.update(body.subarray(12, body.length - 16)), d.final()]);
      const h = sha(plain);
      if (h !== req.headers['x-nest-hash']) return json(409, { ok: false, error: 'hash_mismatch' });
      held.set(h, plain);
      return json(200, { ok: true, hash: h });
    }
    return json(404, { ok: false, error: 'not_found' });
  });
  oldNest.listen(0, '127.0.0.1');
  await once(oldNest, 'listening');
  const oldUrl = `http://127.0.0.1:${oldNest.address().port}`;
  const { nestFetch: nf } = await import('../src/app/lib/nest/nest-auth.ts');
  const settings = await nf(`${oldUrl}/nest/settings`, {}, authToken);
  assert.strictEqual(settings.status, 200, 'altes Nest: Einstellungen lesbar');
  const fileOld = randomBytes(300 * 1024);
  const up = await uploadToNest(oldUrl, mat, { hash: sha(fileOld), area: 'photos', name: 'alt.jpg', mime: 'image/jpeg', blob: new Blob([fileOld]) });
  assert.strictEqual(up.kind, 'ok', 'altes Nest: Upload über den Ganz-Weg');
  assert.ok(held.has(sha(fileOld)), 'altes Nest hält die Datei');
  const down = await downloadFromNest(oldUrl, mat, sha(fileOld));
  assert.ok(down && Buffer.from(await down.arrayBuffer()).equals(fileOld), 'altes Nest: Zurückholen am Stück');
  assert.ok(authSeen.length > 0 && authSeen.every((a) => a === `Bearer ${authToken}`), 'altes Nest bekam nur das Bearer-Token, nie eine Unterschrift');
  oldNest.close();
  oldNest.closeAllConnections();

  // Ein Nest, das schon unterschrieben hat, bekommt NIE wieder das Token —
  // auch wenn unter seiner Adresse plötzlich „kann ich nicht" steht.
  stopNest();
  await new Promise((r) => setTimeout(r, 100));
  const impostorAuth = [];
  const impostor = createServer((req, res) => {
    if (req.url === '/nest/health') { res.writeHead(200); return res.end('{"ok":true}'); }
    // 4308: the real Nest's address is remembered as sealing — then nothing
    // readable goes there at all, only the envelope (no Authorization line).
    impostorAuth.push(req.url === '/nest/sealed' ? 'sealed' : String(req.headers.authorization || ''));
    res.writeHead(401); res.end('{"ok":false}');
  });
  impostor.listen(cfg.bytePort, '127.0.0.1');
  await once(impostor, 'listening');
  const r = await nf(`${url}/nest/settings`, {}, authToken);
  assert.strictEqual(r.status, 401);
  assert.ok(impostorAuth.length > 0 && impostorAuth.every((a) => a.startsWith('Nest-Sig ') || a === 'sealed'), 'früher unterschreibendes Nest: kein Rückfall aufs Token');
  impostor.close();
  impostor.closeAllConnections();
  console.log('  ok  6. altes Nest (nur Bearer): Einstellungen, Upload, Zurückholen gehen; kein Rückfall für ein unterschreibendes');

  // ── 7. Health not readable → signed, never the clear token (3005) ─────────
  // Only a readable 200 without `sig: 1` means "old Nest". Whoever blocks or
  // breaks /nest/health must not get the app to send `Bearer <token>`.
  // Mutant: `catch { return false; }` in nestSigns → "unreachable" goes red.
  const fetchBefore = globalThis.fetch;
  const healthCases = [
    ['unreachable', () => { throw new TypeError('fetch failed'); }],
    ['timeout', () => { throw new DOMException('The operation timed out.', 'TimeoutError'); }],
    ['500', () => new Response('oops', { status: 500 })],
    ['not json', () => new Response('<html>captive portal</html>', { status: 200 })],
  ];
  for (const [i, [name, health]] of healthCases.entries()) {
    const auths = [];
    globalThis.fetch = async (u, init) => {
      if (String(u).endsWith('/nest/health')) return health();
      auths.push(String(init?.headers?.Authorization ?? ''));
      return new Response('{}', { status: 200 });
    };
    try {
      await nf(`http://nest-unreachable-${i}.test:1/nest/settings`, {}, authToken);
    } finally {
      globalThis.fetch = fetchBefore;
    }
    assert.ok(auths.length > 0, `health ${name}: the request went out`);
    assert.ok(auths.every((a) => a.startsWith('Nest-Sig ') && !a.includes('Bearer') && !a.includes(authToken)),
      `health ${name}: no Bearer token on the wire (${auths.join(' | ')})`);
  }
  console.log('  ok  7. health unreachable / timeout / 500 / unreadable: signed, never Bearer');
}

main()
  .then(() => { console.log('nest-piece-client: ALL PASS'); })
  .catch((err) => { console.error('nest-piece-client: FAIL', err); process.exitCode = 1; })
  .finally(() => { stopNest(); rmSync(dir, { recursive: true, force: true }); });
