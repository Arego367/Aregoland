// Smoke: the Nest's sync store sealed at rest (4307j; card 10 „Nest —
// content sealed at rest", „The sync store"; `nest-sync-seal.ts`, format
// `core/src/formats/nest_rest.rs` „sync store").
//
// Driven: the REAL sync bridge (`nest-sync-bridge.ts`, its reseal pass and
// its pull) and the REAL sealing (`nest-sync-seal.ts`) against the REAL byte
// server with its sync store and its carrier (`nest-carrier.js`) on a temp
// folder, laid in the OLD form — calendar, contact and a delivery order in
// plain, with the writer's device name:
//
//   1. the reseal pass pushes every plain row again sealed and the Nest
//      drops the plain ones;
//   2. a plain push is refused (426); an app from before pulls no sealed row;
//   3. a pull opens everything back to its real pot, id, origin and entry —
//      the removes too;
//   4. the carrier still delivers a sealed order: it reads only the clear
//      carrier part, counts its try there (the device sees it), and a signed
//      receipt removes the order — the device learns which one went;
//   5. nest.db, its WAL and every file under the Nest's folder hold no pot
//      name, id, title, name or device name in the clear;
//   6. (5128) rows the host plants in plain afterwards — a contact, a carrier
//      order, a remove — reach no device: a pull drops them, the reseal ran
//      once and stays closed;
//   7. (5128b) op and stamp are sealed with the entry: an upsert shown as a
//      removal, a moved stamp, a raised removal stamp open to nothing; an
//      entry of the old form (sealed without them) opens only until the
//      rebind pass, which seals it again bound one millisecond later — its
//      removal never; after the pass the old form is refused.
//
// Mutant (tests/mutants/tests/nest-sync-at-rest.smoke.mjs.patch): an entry
// goes up with its real pot name — 5 goes red.
//
// Run:  npx tsx tests/nest-sync-at-rest.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}

// ── Browser globals ──────────────────────────────────────────────────────────
const mem = {};
globalThis.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  key: (i) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
};
globalThis.indexedDB = { open() { const r = {}; queueMicrotask(() => { r.error = new Error('no idb'); r.onerror?.(); }); return r; } };
globalThis.window = { crypto: globalThis.crypto, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true });
const SECRET = 'secret-nest-sync-at-rest-4307j';
const EUDI = 'd'.repeat(64);
mem.aregoland_eudi_hash = EUDI;
mem.aregoland_account_secret = SECRET;

// ── The Nest ─────────────────────────────────────────────────────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { openSyncStore } = await import('../daemon/nest/sync-store.js');
const { createNestCarrier, carryAckSignedData } = await import('../daemon/nest/nest-carrier.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');
const dir = mkdtempSync(join(tmpdir(), 'nest-sync-at-rest-'));
const store = openNestStore(dir);
const nestStorage = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
const syncStore = openSyncStore(store.db);
const NEST_ID = 'AC-4307-J000-0000';
const sent = [];
const carrier = createNestCarrier({ line: { send: (f) => sent.push(f), isOnline: () => true }, nestId: NEST_ID, syncStore });

// The target device of the order (its key signs the receipt).
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const targetJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const TARGET = await deriveDeviceIdFromJwk(targetJwk);
const FROM = 'AC-4307-J111-1111';
const order = (id) => ({
  id, target: TARGET, triesUntil: Date.now() + 3_600_000, attemptsBy: {},
  carry: { v: 1, id, from: FROM, jwk: { kty: 'EC', crv: 'P-256', x: targetJwk.x, y: targetJwk.y }, sealed: 'PWv1.versiegelt-an-das-Ziel' },
  text: 'Geheime-Nachricht-an-Oma-4307j',
});

// The old form: plain rows with real names (the sync store from before 4307j).
const DEVICE = 'Laptop-von-Aras-4307j';
const at = (m) => new Date(Date.now() - m * 60_000).toISOString();
syncStore.applyChanges([
  { pot: 'calendar_events', id: 'ev-alt-4307j', op: 'upsert', updatedAt: at(30), origin: DEVICE, item: { id: 'ev-alt-4307j', title: 'Zahnarzt-Dr-Mueller-4307j' } },
  { pot: 'contacts_book', id: 'c-alt-4307j', op: 'upsert', updatedAt: at(29), origin: DEVICE, item: { id: 'c-alt-4307j', name: 'Oma-Gisela-4307j' } },
  { pot: 'calendar_events', id: 'ev-weg-4307j', op: 'remove', updatedAt: at(28), deletedAt: Date.now() - 28 * 60_000 },
]);
assert.strictEqual(syncStore.plainCount(), 3);

const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const handle = startByteServer({ cfg, nestStorage, accountSecret: SECRET, store, syncStore, account: { deviceId: NEST_ID, deviceName: 'Nest' } });
await once(handle.server, 'listening');
const url = `http://127.0.0.1:${cfg.bytePort}`;
const ep = { url, deviceId: NEST_ID };

const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const { deriveNestByteMaterial, sealPiece, openPiece } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { NestSyncBridge } = await import('../src/app/lib/nest/nest-sync-bridge.ts');
const { sealSyncChange, openSyncChange } = await import('../src/app/lib/nest/nest-sync-seal.ts');
const { nestRestKeysFor } = await import('../src/app/lib/nest/nest-rest-secret.ts');
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
const { getDeviceSync } = await import('../src/app/lib/device-sync.ts');

const mat = await deriveNestByteMaterial(EUDI, SECRET);
const bridge = new NestSyncBridge();
bridge.material = mat;
bridge.materialSecret = SECRET;
bridge.stopped = false;
/** What the pull hands the engine. */
const events = [];
getDeviceSync().injectEvent = (e) => { events.push(e); };
const keys = await nestRestKeysFor(url, mat, SECRET);
const push = async (changes) => nestFetch(`${url}/nest/sync/push`, {
  method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
  body: await sealPiece(mat.key, new TextEncoder().encode(JSON.stringify({ changes }))),
}, mat.authToken);
const pullRaw = async (q) => {
  const res = await nestFetch(`${url}/nest/sync/pull?${q}`, {}, mat.authToken);
  return JSON.parse(new TextDecoder().decode(await openPiece(mat.key, new Uint8Array(await res.arrayBuffer()))));
};
function nestFiles() {
  const out = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out.push({ path: p, bytes: readFileSync(p) }); } };
  walk(dir);
  return out;
}

try {
  await check('1 the reseal pass pushes the plain rows sealed and the Nest drops them', async () => {
    assert.ok(keys, 'the Nest\'s keys');
    const r = await bridge.resealPlain(ep);
    assert.deepStrictEqual(r, { resealed: 3, gone: 3 });
    assert.strictEqual(syncStore.plainCount(), 0);
    assert.strictEqual(syncStore.itemCount(), 2, 'the two entries, now under tags');
  });

  await check('2 a plain push is refused; an app from before pulls no sealed row', async () => {
    const res = await push([{ pot: 'calendar_events', id: 'ev-neu', op: 'upsert', updatedAt: at(1), item: { title: 'offen' } }]);
    assert.strictEqual(res.status, 426);
    const old = await pullRaw('since=0');
    assert.deepStrictEqual(old.changes, [], 'nothing for an app from before');
  });

  await check('3 a pull opens everything back — entries, origin and removes', async () => {
    const o = order('order-4307j-0001');
    const up = [
      await sealSyncChange(keys, { pot: 'calendar_events', id: 'ev-neu-4307j', op: 'upsert', updatedAt: at(5), origin: DEVICE, item: { id: 'ev-neu-4307j', title: 'Elternabend-4307j' } }),
      await sealSyncChange(keys, { pot: 'delivery_order', id: o.id, op: 'upsert', updatedAt: at(4), origin: DEVICE, item: o }),
    ];
    assert.ok(up.every((c) => c.origin === undefined), 'no clear origin');
    assert.strictEqual(up[1].pot, 'delivery_order', 'the carrier\'s pot keeps its name');
    assert.notStrictEqual(up[1].id, o.id, '… its id is a tag');
    assert.deepStrictEqual(Object.keys(up[1].item.carrier).sort(), ['attemptsBy', 'carry', 'target', 'triesUntil']);
    assert.strictEqual((await push(up)).status, 200);
    events.length = 0;
    await bridge.pullPage(ep);
    const ev = events[0];
    assert.ok(ev, 'an event for the engine');
    const titles = (ev.pots.calendar_events ?? []).map((i) => i.title).sort();
    assert.deepStrictEqual(titles, ['Elternabend-4307j', 'Zahnarzt-Dr-Mueller-4307j']);
    assert.deepStrictEqual((ev.pots.contacts_book ?? []).map((i) => i.name), ['Oma-Gisela-4307j']);
    assert.deepStrictEqual(ev.pots.delivery_order?.map((i) => i.text), ['Geheime-Nachricht-an-Oma-4307j']);
    assert.deepStrictEqual(ev.removes.calendar_events?.map((r) => r.id), ['ev-weg-4307j'], 'the remove opened to its real id');
  });

  await check('4 the carrier delivers a sealed order, counts its try, and a receipt removes it', async () => {
    const n = await carrier.tick();
    assert.strictEqual(n, 1);
    const frame = sent.find((f) => f.type === 'nest_carry');
    assert.ok(frame && frame.room === `inbox:${TARGET}` && frame.sealed === 'PWv1.versiegelt-an-das-Ziel');
    events.length = 0;
    await bridge.pullPage(ep);
    const counted = events[0]?.pots.delivery_order?.[0];
    assert.strictEqual(counted?.attemptsBy?.[NEST_ID], 1, 'the device sees the Nest\'s try');
    assert.strictEqual(counted?.text, 'Geheime-Nachricht-an-Oma-4307j', 'the sealed part unchanged');
    const ackAt = new Date().toISOString();
    const sig = Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
      new TextEncoder().encode(carryAckSignedData('order-4307j-0001', FROM, TARGET, ackAt)))).toString('base64');
    carrier.handle({ type: 'nest_carry_ack', v: 1, id: 'order-4307j-0001', from: TARGET, jwk: targetJwk, sig, at: ackAt });
    for (let i = 0; i < 50 && syncStore.itemsOfPot('delivery_order').length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(syncStore.itemsOfPot('delivery_order').length, 0, 'the order is gone on the Nest');
    events.length = 0;
    await bridge.pullPage(ep);
    assert.deepStrictEqual(events[0]?.removes?.delivery_order?.map((r) => r.id), ['order-4307j-0001'], 'the device learns which order went');
  });

  await check('5 nothing of the pots lies readable on the Nest', async () => {
    store.db.pragma('wal_checkpoint(PASSIVE)');
    const files = nestFiles();
    assert.ok(files.some((f) => f.path.endsWith('nest.db')));
    const needles = ['calendar_events', 'contacts_book', 'ev-alt-4307j', 'ev-neu-4307j', 'ev-weg-4307j', 'c-alt-4307j',
      'Zahnarzt-Dr-Mueller-4307j', 'Oma-Gisela-4307j', 'Elternabend-4307j', 'Geheime-Nachricht-an-Oma-4307j', DEVICE];
    for (const needle of needles) {
      for (const enc of [Buffer.from(needle, 'utf8'), Buffer.from(needle, 'utf16le')]) {
        const hit = files.find((f) => f.bytes.includes(enc));
        assert.ok(!hit, `„${needle}" lies readable in ${hit?.path}`);
      }
    }
  });
  await check('6 (5128) a plain row the host plants is never taken', async () => {
    // The host (or anyone with the token) lays rows in plain beside the sealed ones.
    syncStore.applyChanges([
      { pot: 'contacts_book', id: 'c-planted-5128', op: 'upsert', updatedAt: at(0), item: { id: 'c-planted-5128', name: 'Fremder-5128' } },
      { pot: 'delivery_order', id: 'o-planted-5128', op: 'upsert', updatedAt: at(0), item: { id: 'o-planted-5128', text: 'untergeschoben' } },
      { pot: 'calendar_events', id: 'ev-neu-4307j', op: 'remove', updatedAt: at(0), deletedAt: Date.now() },
    ]);
    assert.ok(syncStore.plainCount() >= 3, 'planted in plain');
    events.length = 0;
    await bridge.pullPage(ep);
    const seen = JSON.stringify(events);
    assert.ok(!seen.includes('planted-5128') && !seen.includes('Fremder-5128'), 'a pull takes no plain row');
    assert.ok(!seen.includes('ev-neu-4307j'), 'nor a plain remove');
    const r = await bridge.resealPlain(ep);
    assert.deepStrictEqual(r, { resealed: 0, gone: 0, closed: true }, 'the reseal ran once and stays closed');
    const sealedPull = await pullRaw('v=2&since=0');
    assert.ok(!sealedPull.changes.some((c) => c.item?.v === 2 && c.op === 'upsert' && c.pot === 'delivery_order' && c.item?.carrier && JSON.stringify(c).includes('o-planted-5128')), 'nothing planted came back sealed');
  });
  await check('7 (5128b) op and stamp are bound; the old form is rebound once, then refused', async () => {
    const { nestRestSyncSeal, nestRestSyncPot, nestRestSyncId } = await import('../src/app/lib/nest/nest-rest-crypto.ts');
    const t = at(3);
    const up = await sealSyncChange(keys, { pot: 'contacts_book', id: 'c-bound-5128', op: 'upsert', updatedAt: t, origin: DEVICE, item: { id: 'c-bound-5128', name: 'Bound-5128' } });
    assert.strictEqual((await openSyncChange(keys, up))?.item?.name, 'Bound-5128', 'it opens as it was sealed');
    assert.strictEqual(await openSyncChange(keys, { ...up, op: 'remove', deletedAt: Date.now() }), null, 'an upsert shown as a removal opens to nothing');
    assert.strictEqual(await openSyncChange(keys, { ...up, updatedAt: new Date(Date.now() + 60_000).toISOString() }), null, 'nor one with a moved stamp');
    const del = Date.now() - 1000;
    const rm = await sealSyncChange(keys, { pot: 'contacts_book', id: 'c-bound-5128', op: 'remove', updatedAt: new Date(del).toISOString(), deletedAt: del });
    assert.strictEqual((await openSyncChange(keys, rm))?.op, 'remove');
    assert.strictEqual((await openSyncChange(keys, { ...rm, deletedAt: del - 5000 }))?.op, 'remove', 'the Nest may lower a removal\'s stamp (its clock)');
    assert.strictEqual(await openSyncChange(keys, { ...rm, deletedAt: del + 5000 }), null, '… never raise it');
    assert.strictEqual(await openSyncChange(keys, { ...rm, op: 'upsert', updatedAt: new Date(del).toISOString() }), null, 'a removal shown as an upsert opens to nothing');

    // The old form (4307j until 5128b): sealed, but op and stamp not inside.
    const oldRow = async (op, id, name) => {
      const potF = await nestRestSyncPot(keys, 'contacts_book');
      const idF = await nestRestSyncId(keys, 'contacts_book', id);
      const inner = op === 'remove' ? { pot: 'contacts_book', id } : { pot: 'contacts_book', id, origin: DEVICE, item: { id, name } };
      const s = await nestRestSyncSeal(keys, potF, idF, inner);
      return op === 'remove'
        ? { pot: potF, id: idF, op, updatedAt: at(2), deletedAt: Date.now() - 120_000, item: { v: 2, s } }
        : { pot: potF, id: idF, op, updatedAt: at(2), item: { v: 2, s } };
    };
    const oldUp = await oldRow('upsert', 'c-old-5128', 'Alt-5128');
    const oldRm = await oldRow('remove', 'c-oldrm-5128');
    assert.strictEqual(await openSyncChange(keys, oldUp), null, 'an old-form upsert only with oldOk');
    assert.strictEqual((await openSyncChange(keys, oldUp, { oldOk: true }))?.old, true);
    assert.strictEqual(await openSyncChange(keys, oldRm, { oldOk: true }), null, 'an old-form removal never (CEO 5128f)');

    assert.strictEqual((await push([oldUp, oldRm])).status, 200, 'the Nest holds them (sealed)');
    events.length = 0;
    await bridge.pullPage(ep);
    assert.deepStrictEqual((events[0]?.pots.contacts_book ?? []).filter((i) => i.id === 'c-old-5128').map((i) => i.name), ['Alt-5128'], 'before the rebind an old upsert still comes');
    assert.ok(!JSON.stringify(events[0]?.removes ?? {}).includes('c-oldrm-5128'), 'an old removal does not');
    const r = await bridge.rebindOld(ep);
    assert.ok(r && r.rebound >= 1 && !r.closed, `rebound: ${JSON.stringify(r)}`);
    const back = await pullRaw('v=2&since=0');
    const opened = [];
    for (const c of back.changes) { const o = await openSyncChange(keys, c); if (o) opened.push(o); }
    const again = opened.find((o) => o.id === 'c-old-5128');
    assert.ok(again && !again.old && again.item?.name === 'Alt-5128', 'it lies there bound now, same entry');
    assert.strictEqual(Date.parse(again.updatedAt), Date.parse(oldUp.updatedAt) + 1, 'one millisecond later');
    assert.deepStrictEqual(await bridge.rebindOld(ep), { rebound: 0, closed: true }, 'once per Nest');
    // The host lays the old form again: after the rebind no device takes it.
    const planted = await oldRow('upsert', 'c-old2-5128', 'Wieder-alt-5128');
    assert.strictEqual((await push([planted])).status, 200);
    events.length = 0;
    await bridge.pullPage(ep);
    assert.ok(!JSON.stringify(events).includes('Wieder-alt-5128'), 'an old-form row after the rebind is refused');
  });
} finally {
  handle.server.close();
  rmSync(dir, { recursive: true, force: true });
}

if (failed) { console.log(`\nnest-sync-at-rest.smoke: ${failed} RED`); process.exit(1); }
console.log('\nnest-sync-at-rest.smoke: all green');
process.exit(0);
