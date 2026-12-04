// Smoke: the Nest's diagnostics (5355, card 10 10.85 „Diagnose").
//
// Driven: the REAL ring (`openNestDiag`, daemon/nest/nest-diag.js) in a real
// nest.db, the REAL mail store (its unreadable rows = „Fundsachen"), the REAL
// line transfer engine's refusals and the REAL door `GET /nest/diag` behind
// the REAL listener (daemon/nest/byte-server.js). Held here:
//
//   1. the start reason: service / update (another version ran before) / host
//      (the machine runs < 10 min)
//   2. errors only from the fixed list; the same again within 10 min is not
//      written twice; the ring keeps at most 2,000 rows and nothing past 14 days
//   3. refusals per day and reason: unknown words count as `other`; the
//      7-day sum and the top reason
//   4. a failed update from the updater's status becomes one error, once
//   5. an unreadable mail row is a found item (size, time) and an error
//      `mail/unreadable`; the row stays in the table
//   6. a line transfer refused for `busy` is counted (createLineTransfers onRefuse)
//   7. GET /nest/diag: the owner's door answers labels, counts, sizes and
//      times — no id, no name; a guest place gets 403, a stranger 401
//
// Mutant (tests/mutants/tests/nest-diag.smoke.mjs.patch): `error` writes a
// word outside the list — 2 goes red.
//
// Runs as:  node tests/nest-diag.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { createPlaceHandler, startByteListener, createAuthThrottle } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { openNestDiag, diagView, RING_MAX, KEEP_MS } from '../daemon/nest/nest-diag.js';
import { openMailStore } from '../daemon/nest/nest-mail.js';
import { createLineTransfers, sealFrame, openFrame } from '../daemon/nest/nest-contact-line.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const root = mkdtempSync(join(tmpdir(), 'nest-diag-'));
let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const opened = [];
let door = null;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
let t = Date.parse('2026-12-04T12:00:00Z');
const now = () => t;

try {
  const store = openNestStore(root);
  opened.push(store);

  await check('1. why the Nest started', async () => {
    let up = 3600;
    const d = openNestDiag(store.db, { store, now, hostUptimeS: () => up });
    assert.deepStrictEqual(d.started('1.59'), { at: t, reason: 'service' }, 'first start');
    assert.deepStrictEqual(d.started('1.60'), { at: t, reason: 'update' }, 'another version before');
    up = 120;
    assert.strictEqual(d.started('1.60').reason, 'host', 'the machine just booted');
    up = 3600;
    assert.strictEqual(d.started('1.60').reason, 'service');
    assert.deepStrictEqual(d.read().start, { at: t, reason: 'service' });
  });

  const diag = openNestDiag(store.db, { store, now, hostUptimeS: () => 3600 });

  await check('2. errors: the fixed list, quiet repeat, ring bounds', async () => {
    assert.strictEqual(diag.error('mail', 'unreadable'), true);
    assert.strictEqual(diag.error('mail', 'unreadable'), false, 'same within 10 min');
    assert.strictEqual(diag.error('mail', 'AC-1234 sagt hallo'), false, 'no free text');
    assert.strictEqual(diag.error('contacts', 'refused'), false, 'no unknown area');
    t += 11 * MIN;
    assert.strictEqual(diag.error('mail', 'unreadable'), true, 'after 10 min again');
    const words = diag.read().errors.map((e) => `${e.area}/${e.code}`);
    assert.deepStrictEqual(words, ['mail/unreadable', 'mail/unreadable']);
    // The bounds: rows past 14 days go; at most RING_MAX rows.
    store.db.prepare('INSERT INTO nest_diag (at, area, code) VALUES (?, ?, ?)').run(t - KEEP_MS - 1, 'line', 'refused');
    const ins = store.db.prepare('INSERT INTO nest_diag (at, area, code) VALUES (?, ?, ?)');
    for (let i = 0; i < RING_MAX + 5; i++) ins.run(t - 1000, 'storage', 'unusable');
    t += 11 * MIN;
    assert.ok(diag.error('line', 'refused'));
    const n = store.db.prepare('SELECT COUNT(*) AS n FROM nest_diag').get().n;
    assert.ok(n <= RING_MAX, `ring holds ${n}`);
    assert.strictEqual(store.db.prepare('SELECT COUNT(*) AS n FROM nest_diag WHERE at < ?').get(t - KEEP_MS).n, 0);
    store.db.exec('DELETE FROM nest_diag');
  });

  await check('3. refusals per day and reason', async () => {
    diag.refused('full');
    diag.refused('full');
    diag.refused('id-taken');
    diag.refused('AC-dead-beef');
    assert.deepStrictEqual(diag.read().refused, { total: 4, top: 'full', byReason: { full: 2, id_taken: 1, other: 1 } }, 'no id stays');
    t += 8 * DAY;
    diag.refused('size');
    diag.refused('busy');
    diag.refused('busy');
    const r = diag.read().refused;
    assert.deepStrictEqual(r, { total: 3, top: 'busy', byReason: { busy: 2, size: 1 } }, 'only the last 7 days');
  });

  await check('4. a failed update becomes one error', async () => {
    const status = { lastFailedAt: new Date(t - 5 * MIN).toISOString(), lastError: 'download: ECONNRESET /tmp/x' };
    assert.strictEqual(diag.watchUpdate(status), true);
    assert.strictEqual(diag.watchUpdate(status), false, 'seen');
    assert.strictEqual(diag.watchUpdate({ lastFailedAt: null, lastError: null }), false);
    const e = diag.read().errors[0];
    assert.deepStrictEqual(e, { at: t - 5 * MIN, area: 'update', code: 'failed' }, 'the word only, never the text');
  });

  let mail = null;
  await check('5. an unreadable mail row is a found item and an error', async () => {
    mail = openMailStore(store.db, { now, diag });
    store.db.prepare("INSERT INTO nest_mail (id, sender, body, kept_at, seq) VALUES ('m-broken', 'x', '{not json', ?, 1)").run(t - DAY);
    t += 11 * MIN;
    assert.deepStrictEqual(mail.list(0), [], 'skipped');
    assert.deepStrictEqual(mail.unreadableRows(), [{ at: t - 11 * MIN - DAY, size: 9 }]);
    assert.strictEqual(mail.count(), 1, 'kept');
    assert.deepStrictEqual(diag.read().errors[0].area + '/' + diag.read().errors[0].code, 'mail/unreadable');
  });

  await check('6. a line transfer refused for busy is counted', async () => {
    const seen = [];
    const sent = [];
    const key = await globalThis.crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const eng = createLineTransfers({
      me: 'AC-me', identity: { privateKeyJwk: null }, sealKey: key, sendRaw: (_p, raw) => { sent.push(raw); return true; },
      peerJwk: () => null, bodies: {}, onTransfer: async () => ({ ok: true }), onRefuse: (why) => seen.push(why), maxPerPeer: 0,
    });
    const offer = { t: 'offer', id: 'm-5355-busy', size: 10, sha: 'a'.repeat(64), head: '{}' };
    assert.strictEqual(await eng.take(await sealFrame(key, 'AC-peer', 'AC-me', offer), 'AC-peer'), true);
    for (let i = 0; i < 20 && !sent.length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepStrictEqual(seen, ['busy']);
    const back = await openFrame(key, 'AC-me', 'AC-peer', sent[0]);
    assert.deepStrictEqual(back, { t: 'refuse', id: 'm-5355-busy', why: 'busy' }, 'the sender still gets it');
  });

  // The door.
  const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 4 * 1024 * 1024, allowedOrigins: '', dataDir: root };
  const throttle = createAuthThrottle();
  const storage = createNestStorage({ backend: createFsStorage(root), store, limitBytes: null });
  const ownMat = deriveNestByteMaterial('owner-secret-5355');
  const gDir = join(root, 'places', 'g1');
  mkdirSync(gDir, { recursive: true });
  const gStore = openNestStore(gDir);
  opened.push(gStore);
  const gMat = deriveNestByteMaterial('guest-secret-5355');
  const GUEST_TAG = 'guest-tag-5355-aaaa';
  const places = [];
  const line = { isOnline: () => true, lastOkAt: () => t - 2 * 60 * MIN };
  const ownPlace = createPlaceHandler({
    cfg, nestStorage: storage, material: ownMat, store, account: { deviceId: 'AC-owner' }, owner: true, tag: null,
    sealedPlaces: () => places, throttle,
    diag: () => diagView({ diag, version: '1.60', host: { securityPending: 0, reboot: false, system: 'Debian 12' }, line, mailCount: mail.count(), waiting: 0, found: mail.unreadableRows() }),
  });
  const gPlace = createPlaceHandler({
    cfg: { ...cfg, dataDir: gDir }, nestStorage: createNestStorage({ backend: createFsStorage(gDir), store: gStore, limitBytes: 100 }),
    material: gMat, store: gStore, account: { deviceId: 'AC-guest' }, owner: false, tag: GUEST_TAG, sealedPlaces: () => places, throttle,
  });
  places.push(ownPlace, gPlace);
  door = startByteListener({ cfg, places: { owner: () => ownPlace, byTag: (tag) => (tag === GUEST_TAG ? gPlace : null), all: () => places }, throttle });
  await once(door.server, 'listening');
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  const call = (path, token, tag = null, method = 'GET') => fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(tag ? { 'x-nest-place': tag } : {}) } });

  await check('7. GET /nest/diag: the owner\'s door, labels only', async () => {
    const r = await call('/nest/diag', ownMat.authToken);
    assert.strictEqual(r.status, 200);
    const text = await r.text();
    const j = JSON.parse(text);
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.v, 1);
    assert.strictEqual(j.version, '1.60');
    assert.strictEqual(j.start.reason, 'service');
    assert.deepStrictEqual(j.host, { securityPending: 0, reboot: false }, 'nothing more of the host');
    assert.deepStrictEqual(j.line, { online: true, lastOkAt: t - 2 * 60 * MIN });
    assert.strictEqual(j.mail.count, 1);
    assert.strictEqual(j.mail.waiting, 0);
    assert.strictEqual(j.found.length, 1);
    assert.deepStrictEqual(Object.keys(j.found[0]).sort(), ['at', 'kind', 'size', 'why']);
    assert.ok(j.errors.every((e) => Object.keys(e).sort().join() === 'area,at,code'));
    for (const bad of ['AC-', 'm-broken', 'ECONNRESET', '/tmp', 'Debian']) assert.ok(!text.includes(bad), `no ${bad} in the answer`);
    assert.strictEqual((await call('/nest/diag', ownMat.authToken, null, 'POST')).status, 405);
    assert.strictEqual((await call('/nest/diag', gMat.authToken, GUEST_TAG)).status, 403, 'a guest place has no diagnostics');
    assert.strictEqual((await call('/nest/diag', 'wrong')).status, 401);
  });
} finally {
  door?.close();
  for (const s of opened) { try { s.close(); } catch { /* closed */ } }
  rmSync(root, { recursive: true, force: true });
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
console.log('\nall ok');
