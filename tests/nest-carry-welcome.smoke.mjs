// 4354m — my Nest carries a waiting MLS welcome (`P2PManager.carryWelcomeForOwnNest`,
// `mls/welcome-pending.ts` parkWelcomeOrder / welcomeGoneViaNest; the receive
// verdict in `P2PManager` and `use-p2p-handlers.ts`).
//
// Held here:
//   [core] a welcome that finds no line stands as ONE order of family relay
//          whose carry is the welcome sealed to the target device only and
//          signed by this device (group secrets never over an unverified line)
//   [core] the owner's Nest, holding the synced order, sends exactly that packet
//   [core] a fresher welcome for the same house replaces the older epoch's order
//   [core] the receiver takes it from the Nest and its answer is the verdict:
//          filed only when the house took it
//   [core] once my Nest's receipt removed the order, the outbox does not send it again
//
// Mutant (tests/mutants/tests/nest-carry-welcome.smoke.mjs.patch): the welcome's
// verdict is not handed to the Nest ingest — a taken welcome is never receipted.
//
// Runs as:  npx tsx tests/nest-carry-welcome.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: 'visible' };
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const { saveContact } = await import('../src/app/auth/contacts.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/device-id.ts');
const card = await import('../src/app/lib/nest/nest-card.ts');
const { createNestMailRoute } = await import('../src/app/lib/nest/nest-mail-send.ts');
const { nestCarrySignedData } = await import('../src/app/lib/nest/nest-carry-receive.ts');
const send = await import('../src/app/lib/nest/nest-carry-send.ts');
const queue = await import('../src/app/lib/delivery-queue.ts');
const { savePendingMessage, updatePendingMessageText } = await import('../src/app/lib/chats.ts');
const { P2PManager } = await import('../src/app/lib/p2p-manager.ts');
const daemonIdentity = await import('../daemon/identity.js');
const { checkMail } = await import('../daemon/nest/nest-mail.js');
const { openSealed } = await import('../daemon/wishes-crypto.js');
const { createNestCarrier, CARRY_POT } = await import('../daemon/nest/nest-carrier.js');
const { openSyncStore } = await import('../daemon/nest/sync-store.js');
const nestIdOf = (await import('../daemon/nest/account-crypto.js')).deriveDeviceIdFromJwk;
const Database = createRequire(new URL('../daemon/package.json', import.meta.url))('better-sqlite3');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const { subtle } = globalThis.crypto;
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');
const sha = (s) => createHash('sha256').update(s).digest('hex');

const ben = await createIdentity('Ben');
const mk = async (tag) => { const identity = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), `cw-${tag}-`))); return { identity, id: await deriveDeviceIdFromJwk(identity.publicKeyJwk) }; };
const aras = await mk('aras');
saveContact({ deviceId: aras.id, displayName: 'Aras', publicKeyJwk: aras.identity.publicKeyJwk, addedAt: new Date().toISOString() });
localStorage.setItem('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: 'AC-BENS-NEST-0000-0000-0000-0001', at: '2026-11-13T10:00:00.000Z', sig: 'c2ln' }));
const welcome = await import('../src/app/lib/mls/welcome-pending.ts');
const roomId = deriveRoomId(ben.deviceId, aras.id);
const manager = new P2PManager();
const inner = (epoch) => ({ v: 1, spaceId: 'space-4354m', welcome: `V0VMQ09NRS0${epoch}`, ownKeyPackage: 'S1A=', epoch });

// ── no line: the welcome stands as an order with its carry ──────────────────
ok((await manager.sendMlsWelcome(roomId, inner(3))) === false, 'setup: without a line the send answers no (the outbox keeps it)');
const o3 = queue.loadOrders(aras.id).find((o) => o.receipt === 'mls:space-4354m:3');
const c3 = o3?.carry;
const opened = c3 ? await openSealed(aras.identity.privateKeyJwk, aras.id, c3.sealed) : null;
const in3 = JSON.stringify({ tag: 'mls_welcome', payload: JSON.stringify(inner(3)) });
const pub = c3 ? await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: c3.jwk.x, y: c3.jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']) : null;
ok(o3?.family === 'relay' && opened?.inner === in3 && opened?.to === aras.id && c3.from === ben.deviceId
  && !!pub && await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(opened.sig, 'base64'), new TextEncoder().encode(nestCarrySignedData(aras.id, ben.deviceId, c3.id, sha(in3)))),
  '[core] a welcome without a line stands as one relay order, sealed to the target device only and signed by this device');

// ── the owner's Nest sends exactly that ─────────────────────────────────────
{
  const ss = openSyncStore(new Database(':memory:'));
  ss.applyChanges([{ pot: CARRY_POT, id: o3.id, op: 'upsert', updatedAt: o3.updatedAt, item: o3 }]);
  const sent = [];
  const carrier = createNestCarrier({ line: { isOnline: () => true, send: (f) => { sent.push(f); return true; } }, nestId: 'AC-BENS-NEST-0000-0000-0000-0001', syncStore: ss });
  await carrier.tick();
  const f = sent.find((x) => x.type === 'nest_carry');
  ok(f?.room === `inbox:${aras.id}` && f.sealed === c3.sealed, '[core] the owner\'s Nest, holding the synced order, sends exactly that packet');
}

// ── a fresher welcome replaces the older epoch's order ─────────────────────
await manager.sendMlsWelcome(roomId, inner(4));
const receipts = queue.loadOrders(aras.id).map((o) => o.receipt).filter((r) => r.startsWith('mls:'));
ok(JSON.stringify(receipts) === JSON.stringify(['mls:space-4354m:4']), `[core] a fresher welcome replaces the older epoch's order (${receipts.join(',')})`);

// ── the receiver: filed only when the house took it ─────────────────────────
{
  const rx = new P2PManager();
  let answer = true;
  rx.onMlsWelcome(async () => answer);
  const took = await rx.ingestFromNest(roomId, 'mls_welcome', JSON.stringify(inner(4)));
  answer = false;
  const refused = await rx.ingestFromNest(roomId, 'mls_welcome', JSON.stringify(inner(4)));
  ok(took === true && refused === false, '[core] from the Nest a welcome counts as filed only when the house took it');
}

// ── my Nest's receipt removed the order: the outbox does not send it again ──
queue.initDeliveryQueueSync(); // the pot as the app registers it (its removals leave deletion notes)
ok(!welcome.welcomeGoneViaNest(aras.id, inner(4)), 'setup: still waiting');
queue.removeOrders(aras.id, ['mls:space-4354m:4']);
ok(welcome.welcomeGoneViaNest(aras.id, inner(4)), '[core] once the order left with its receipt, the outbox knows the welcome is delivered');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
