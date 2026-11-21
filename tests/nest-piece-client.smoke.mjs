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
// 4307h: everything on the Nest is sealed at rest — the daemon holds the
// sealed object under its address; a range read maps plaintext to sealed
// pieces; a Nest without `rest: 1` gets no upload at all.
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

const { uploadToNest, downloadFromNest, readNestRange, nestProvesHeld, NEST_PIECE_BYTES } = await import('../src/app/lib/nest/nest-piece-client.ts');
const { nestRestKeys, nestRestAddress, nestRestSealedLen } = await import('../src/app/lib/nest/nest-rest-crypto.ts');

const dir = mkdtempSync(join(tmpdir(), 'nest-piece-client-'));
const SECRET = 'account-secret-test-2916c';
const { key: rawKey, authToken } = deriveNestByteMaterial(SECRET);
const mat = {
  // 3835k: the app holds the Nest key as its raw bytes (the core seals).
  key: new Uint8Array(rawKey),
  authToken,
  // 4307h: the at-rest keys — only on the device.
  rest: await nestRestKeys('4307abababababababababababababababababababababababababababababab'),
};
const addrOf = (h) => nestRestAddress(mat.rest, h);
/** Upload pieces of a file of `n` plain bytes (slices of the sealed object). */
const piecesFor = async (n) => Math.ceil((await nestRestSealedLen(n)) / NEST_PIECE_BYTES);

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
  assert.strictEqual(await piecesFor(fileA.length), 3);
  piecePuts = 0;
  const a = await uploadToNest(url, mat, jobA);
  assert.strictEqual(a.kind, 'ok', 'Upload in Stücken → ok');
  assert.strictEqual(piecePuts, 3, 'drei Stücke gingen über die Leitung');
  const rowA = nest.restObject(await addrOf(sha(fileA)));
  assert.ok(rowA, 'das Nest hält den Inhalt — unter seiner Adresse');
  assert.strictEqual(rowA.sizeBytes, await nestRestSealedLen(fileA.length), '… versiegelt (jedes MiB +16)');
  assert.strictEqual(rowA.ctHash, a.ctHash, '… mit dem Fingerabdruck der versiegelten Bytes');
  assert.ok(!nest.holds(sha(fileA)), 'nichts unter dem Klartext-Fingerabdruck');
  assert.strictEqual(rowA.pinned, true, 'ein Video steht für sich (angeheftet)');
  assert.ok(await nestProvesHeld(url, mat, sha(fileA), a.ctHash), 'Halte-Beweis v2 über die versiegelten Bytes');
  assert.ok(!(await nestProvesHeld(url, mat, sha(fileA), sha(randomBytes(4)))), 'v2 mit einem anderen ctHash zählt nicht');
  console.log('  ok  1. mehrere Stücke kommen an');

  // ── 2. Abriss + Nest-Neustart → nur der Rest ───────────────────────────────
  const fileB = randomBytes(NEST_PIECE_BYTES * 3 + 99); // vier Stücke
  assert.strictEqual(await piecesFor(fileB.length), 4);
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
  assert.ok(nest.restObject(await addrOf(sha(fileB))));
  // Ohne gemerkte Kennung (App-Stand verloren) findet das Nest denselben Upload selbst.
  const fileC = randomBytes(NEST_PIECE_BYTES + 5);
  assert.strictEqual(await piecesFor(fileC.length), 2);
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
  assert.strictEqual(full.info.neededBytes, await nestRestSealedLen(5000), 'gebraucht = die versiegelte Größe');
  assert.strictEqual(full.info.limitBytes, nest.usage() + 1000);
  assert.ok(!nest.restObject(await addrOf(sha(fileD))), 'nichts halb abgelegt');
  nest.setLimit(null);
  const later = await uploadToNest(url, mat, { hash: sha(fileD), area: 'photos', name: 'd.jpg', mime: 'image/jpeg', blob: new Blob([fileD]) });
  assert.strictEqual(later.kind, 'ok', 'Platz wieder da → geht');
  console.log('  ok  3. volles Nest: full mit Zahlen, danach geht es');

  // ── 4. Zurückholen in Stücken ──────────────────────────────────────────────
  const back = await downloadFromNest(url, mat, sha(fileB), { mime: 'application/octet-stream' });
  assert.ok(back, 'zurückgeholt');
  assert.ok(Buffer.from(await back.arrayBuffer()).equals(fileB), 'dieselben Bytes');
  assert.strictEqual(await downloadFromNest(url, mat, sha(randomBytes(8))), null, 'unbekannt → null');
  // A range across sealed piece borders (video seek), with and without the size.
  const off = 1024 * 1024 - 100;
  const r1 = await readNestRange(url, mat, sha(fileB), off, 5000);
  assert.ok(r1 && Buffer.from(r1).equals(fileB.subarray(off, off + 5000)), 'Bereich über eine Stückgrenze = dieselben Bytes');
  const tail = await readNestRange(url, mat, sha(fileB), fileB.length - 10, 50, { plainSize: fileB.length });
  assert.ok(tail && Buffer.from(tail).equals(fileB.subarray(fileB.length - 10)), 'Bereich am Ende, abgeschnitten');
  // Another device's keys open nothing (the bytes are not the plaintext).
  const other = { ...mat, rest: await nestRestKeys('4307cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd') };
  assert.strictEqual(await downloadFromNest(url, other, sha(fileB)), null, 'mit fremden Schlüsseln: nichts');
  console.log('  ok  4. Zurückholen in Stücken: dieselben Bytes; Bereiche über Stückgrenzen');

  // ── 5. Kein festes Token auf der Leitung, Uhr-Abweichung wird nachgeholt ───
  const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
  const seen = [];
  const before = globalThis.fetch;
  // 5130: the request goes sealed — the stand-in sits behind the Nest's door.
  const { sealedDoor } = await import('../scripts/native-shared/vectors/nest-sealed-door.ts');
  globalThis.fetch = sealedDoor(authToken, async (u, init) => {
    if (String(u).endsWith('/nest/health')) return new Response('{"ok":true,"sig":1}', { status: 200 });
    seen.push(init.headers.Authorization);
    if (seen.length === 1) {
      return new Response('{"ok":false,"error":"clock_skew"}', { status: 401, headers: { 'x-nest-time': String(Date.now() + 3_600_000) } });
    }
    return new Response('{}', { status: 200 });
  });
  const skewRes = await nestFetch('http://nest.test:1/nest/settings', {}, authToken);
  globalThis.fetch = before;
  assert.strictEqual(skewRes.status, 200, 'nach der Nest-Zeit neu unterschrieben → 200');
  assert.strictEqual(seen.length, 2, 'genau ein zweiter Versuch');
  assert.ok(seen.every((a) => a.startsWith('Nest-Sig ') && !a.includes(authToken)), 'das Token selbst geht nie mit');
  const t1 = Number(/t=(\d+)/.exec(seen[0])[1]);
  const t2 = Number(/t=(\d+)/.exec(seen[1])[1]);
  assert.ok(t2 - t1 > 3_500_000, 'die zweite Unterschrift trägt die Nest-Zeit');
  console.log('  ok  5. unterschrieben statt Token; Uhr-Abweichung einmal nachgeholt');

  // ── 6. A Nest from BEFORE 2916f (Bearer only) never gets the token (5124) ──
  // Built exactly like `main` before 2916b/f: /nest/health without `sig`, only
  // the Bearer token counts. 2916j still served it with the clear token — and
  // because that stood per origin, whoever answered a plain health at an
  // address this device had not seen sign yet (a new device, a new home
  // address) got the account's token. Now it gets a signature like any Nest
  // and answers 401: such a Nest has to be updated. This is also the first
  // contact case: this origin was never seen before. 5130: nothing goes to it
  // plain any more — every request goes inside the envelope, which a Nest
  // before 1.16 cannot open (401); its open health says „update me".
  const held = new Map();
  const authSeen = [];
  const oldNest = createServer(async (req, res) => {
    const json = (st, o) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && req.url === '/nest/health') return json(200, { ok: true });
    authSeen.push(req.url === '/nest/sealed' ? 'sealed' : String(req.headers.authorization || ''));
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
  assert.strictEqual(settings.status, 401, 'old Nest: refuses the envelope (to be updated)');
  const fileOld = randomBytes(300 * 1024);
  // 4307h: a Nest from before keeps plaintext — it gets no upload at all.
  const up = await uploadToNest(oldUrl, mat, { hash: sha(fileOld), area: 'photos', name: 'alt.jpg', mime: 'image/jpeg', blob: new Blob([fileOld]) });
  assert.strictEqual(up.kind, 'interrupted', 'altes Nest: kein Upload');
  assert.strictEqual(up.outdated, true, '… als „Nest bitte aktualisieren"');
  assert.strictEqual(held.size, 0, 'altes Nest bekam nichts');
  // What it holds is not handed out for the clear token either.
  held.set(sha(fileOld), fileOld);
  const down = await downloadFromNest(oldUrl, mat, sha(fileOld)).catch(() => null);
  assert.ok(!down, 'old Nest: nothing fetched with the clear token');
  assert.ok(authSeen.length > 0 && authSeen.every((a) => a === 'sealed'),
    `old Nest (first contact): only envelopes, nothing plain, never the token (${authSeen.join(' | ')})`);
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
  console.log('  ok  6. old Nest (Bearer only) / first contact: signed, never the token; no upload; no fallback for a signing one');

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
      // 5130: the request goes sealed — nothing but the envelope on the wire.
      const h = new Headers(init?.headers);
      auths.push(`${new URL(String(u)).pathname} ${h.get('authorization') ?? '-'}`);
      return new Response('{}', { status: 200 });
    };
    try {
      await nf(`http://nest-unreachable-${i}.test:1/nest/settings`, {}, authToken).catch(() => null);
    } finally {
      globalThis.fetch = fetchBefore;
    }
    assert.ok(auths.length > 0, `health ${name}: the request went out`);
    assert.ok(auths.every((a) => a === '/nest/sealed -'),
      `health ${name}: only the envelope, no Authorization line on the wire (${auths.join(' | ')})`);
  }
  console.log('  ok  7. health unreachable / timeout / 500 / unreadable: sealed, never Bearer');
}

main()
  .then(() => { console.log('nest-piece-client: ALL PASS'); })
  .catch((err) => { console.error('nest-piece-client: FAIL', err); process.exitCode = 1; })
  .finally(() => { stopNest(); rmSync(dir, { recursive: true, force: true }); });
