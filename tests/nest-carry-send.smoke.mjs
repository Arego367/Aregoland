// 4332d — the waiting order carries its packet (`src/app/lib/nest/nest-carry-send.ts`,
// `attachCarry` in `src/app/lib/delivery-queue.ts`, `P2PManager.offerNest`),
// checked against the REAL Nest side (`daemon/nest/nest-mail.js` checkMail,
// `daemon/nest/nest-carrier.js`).
//
// Held here:
//   [core] a send that finds no line hangs `carry` on the waiting order: sealed so
//          that only the target device opens it, naming that device, signed by
//          this device over exactly the packet the line would have carried
//   [core] with a Nest card for the target, the same packet in the nest_mail form
//          passes the target Nest's own check, under the same id a direct
//          hand-over to that Nest uses (kept once)
//   [core] the owner's Nest, holding the order from the sync, sends exactly that packet
//   [core] an edit of the waiting text takes the old packet off the order
//   [core] a packet sealed before its order was parked hangs on it once it is parked
//   [core] a later carry (a sister device) does not replace the author's
//   [core] nothing is carried without an own Nest, for an unknown device, or above the inline cap
//
// Runs as:  npx tsx tests/nest-carry-send.smoke.mjs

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

// Ben writes (this app); Aras' phone is off; Aras has a Nest; Ben has a Nest too.
const ben = await createIdentity('Ben');
const mk = async (tag) => { const identity = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), `cs-${tag}-`))); return { identity, id: await deriveDeviceIdFromJwk(identity.publicKeyJwk) }; };
const aras = await mk('aras');
const arasNest = await mk('aras-nest');
const arasNestOwnId = await nestIdOf(arasNest.identity.publicKeyJwk);
saveContact({ deviceId: aras.id, displayName: 'Aras', publicKeyJwk: aras.identity.publicKeyJwk, addedAt: new Date().toISOString() });
const arasAccount = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const at0 = '2026-11-04T10:00:00.000Z';
const jw = arasNest.identity.publicKeyJwk;
const cardSig = b64(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, arasAccount.privateKey, new TextEncoder().encode(card.nestCardSignedData(arasNest.id, jw.x, jw.y, at0))));
ok(await card.absorbContactNestCard(aras.id, { v: 1, nestId: arasNest.id, jwk: { kty: 'EC', crv: 'P-256', x: jw.x, y: jw.y }, at: at0, sig: cardSig }, await subtle.exportKey('jwk', arasAccount.publicKey)), 'setup: Aras\' Nest card is known');

const roomId = deriveRoomId(ben.deviceId, aras.id);
const manager = new P2PManager();
const carryNow = (tag, payload) => manager['carryForOwnNest'](roomId, aras.id, tag, payload);
const orderOf = (receipt) => queue.loadOrders(aras.id).find((o) => o.receipt === receipt);
const textPacket = (id, text) => JSON.stringify({ _t: 'msg', id, text, at: 1 });

// ── without an own Nest nothing is carried ──────────────────────────────────
ok(savePendingMessage(roomId, 'msg-0000', 'erst ohne Nest'), 'setup: a text waits');
await carryNow('untagged:message', textPacket('msg-0000', 'erst ohne Nest'));
ok(!orderOf('msg-0000')?.carry, '[core] without an own Nest the order carries nothing');

// Ben's own Nest (its card, as every own device keeps it).
localStorage.setItem('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: 'AC-BENS-NEST-0000-0000-0000-0001', at: at0, sig: 'c2ln' }));
ok(!!card.getOwnNestCard(), 'setup: Ben has a Nest');

// ── the send that finds no line ─────────────────────────────────────────────
ok(savePendingMessage(roomId, 'msg-0001', 'Hallo Aras'), 'setup: the text waits as an order');
const payload1 = textPacket('msg-0001', 'Hallo Aras');
await carryNow('untagged:message', payload1);
const c1 = orderOf('msg-0001')?.carry;
ok(!!c1 && c1.v === 1 && c1.from === ben.deviceId, '[core] the waiting order now carries a packet from this device');
const inner1 = JSON.stringify({ tag: 'untagged:message', payload: payload1 });
const opened = c1 ? await openSealed(aras.identity.privateKeyJwk, aras.id, c1.sealed) : null;
ok(opened?.inner === inner1 && opened?.to === aras.id, '[core] only the target device opens it, and it names that device; inside is the packet as the line carries it');
const pub = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: c1?.jwk.x, y: c1?.jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
ok(!!opened && await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(opened.sig, 'base64'), new TextEncoder().encode(nestCarrySignedData(aras.id, ben.deviceId, c1.id, sha(inner1)))), '[core] signed by this device over target, sender, id and the packet');
ok(await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: c1?.jwk.x, y: c1?.jwk.y }) === ben.deviceId, '[core] `from` is the fingerprint of the key it carries');
ok(!(await openSealed(arasNest.identity.privateKeyJwk, arasNest.id, c1?.sealed ?? '')), '[core] another key (even Aras\' Nest) cannot open the device seal');

// ── the target's Nest form ──────────────────────────────────────────────────
const mail = c1?.nest ? await checkMail({ type: 'nest_mail', v: 1, id: c1.id, from: c1.from, jwk: c1.jwk, sealed: c1.nest.sealed }, { nestId: arasNestOwnId, nestPrivateJwk: arasNest.identity.privateKeyJwk }) : { ok: false };
ok(c1?.nest?.id === arasNest.id && mail.ok && mail.item.inner === inner1, '[core] the nest_mail form passes Aras\' Nest\'s own check with the same packet');
{
  const frames = [];
  const handlers = new Map();
  const mux = { joinRoom: (r, h) => { handlers.set(r, h); h.onJoined?.(2); }, leaveRoom: (r) => handlers.delete(r), sendToRoom: (r, f) => { frames.push(f); return true; }, isRoomJoined: (r) => handlers.has(r) };
  await createNestMailRoute({ mux, sink: { nestReceipt() {} } }).offer({ roomId, peerId: aras.id, tag: 'untagged:message', payload: payload1 });
  const direct = frames.find((f) => f.type === 'nest_mail');
  ok(!!direct && direct.id === c1?.id, '[core] the same id as the direct hand-over to that Nest — it keeps the packet once');
}

// ── the owner's Nest sends exactly that ─────────────────────────────────────
{
  const ss = openSyncStore(new Database(':memory:'));
  const o = orderOf('msg-0001');
  ss.applyChanges([{ pot: CARRY_POT, id: o.id, op: 'upsert', updatedAt: o.updatedAt, item: o }]);
  const sent = [];
  const carrier = createNestCarrier({ line: { isOnline: () => true, send: (f) => { sent.push(f); return true; } }, nestId: 'AC-BENS-NEST-0000-0000-0000-0001', syncStore: ss });
  await carrier.tick();
  const f = sent.find((x) => x.type === 'nest_carry');
  ok(f?.room === `inbox:${aras.id}` && f.sealed === c1?.sealed && f.id === c1?.id, '[core] Ben\'s Nest, holding the synced order, sends exactly the sealed packet to Aras\' device');
  ok(sent.some((x) => x.type === 'nest_mail' && x.sealed === c1?.nest?.sealed), '[core] …and the Nest form to Aras\' Nest');
}

// ── a later carry, an edit ──────────────────────────────────────────────────
await carryNow('untagged:message', textPacket('msg-0001', 'Hallo Aras'));
ok(orderOf('msg-0001')?.carry?.sealed === c1?.sealed, '[core] a second carry does not replace the one on the order');
updatePendingMessageText(roomId, 'msg-0001', 'Hallo Aras, korrigiert');
ok(orderOf('msg-0001') && !orderOf('msg-0001').carry, '[core] an edit takes the old packet off the order');

// ── sealed before the order is parked ───────────────────────────────────────
await carryNow('untagged:message', textPacket('msg-0002', 'zuerst gesiegelt'));
ok(!orderOf('msg-0002'), 'setup: no order yet');
ok(savePendingMessage(roomId, 'msg-0002', 'zuerst gesiegelt') && !!orderOf('msg-0002')?.carry, '[core] the waiting packet hangs on the order once it is parked');

// ── a task order, which keeps the door id beside its receipt ───────────────
ok(queue.enqueueOrder('task', 'task', aras.id, 'rcpt-task-1', { kind: 'task_invite', ackId: 'ob-task-1' }), 'setup: a task invitation waits');
await manager['carryForOwnNest'](roomId, aras.id, 'task_invite', JSON.stringify({ _ob: 'ob-task-1', task: { id: 't1' } }));
ok(!!orderOf('rcpt-task-1')?.carry, '[core] a task order is found by its door id and carries its packet');

// ── what is not carried ─────────────────────────────────────────────────────
ok(await send.buildCarry({ roomId, target: aras.id, tag: 'untagged:message', payload: textPacket('x-1', 'x'.repeat(send.CARRY_INLINE_MAX_CHARS)) }) === null, '[core] above the inline cap nothing is carried (part 4 sends a reference)');
ok(await send.buildCarry({ roomId: deriveRoomId(ben.deviceId, 'AC-UNKN-OWN0-0000-0000-0000-0009'), target: 'AC-UNKN-OWN0-0000-0000-0000-0009', tag: 'untagged:message', payload: textPacket('x-2', 'x') }) === null, '[core] a device without a known key gets nothing');
ok(await send.buildCarry({ roomId: 'AC-OTHE-R000-0000-0000-0000-0001:AC-OTHE-R000-0000-0000-0000-0002', target: aras.id, tag: 'untagged:message', payload: textPacket('x-3', 'x') }) === null, '[core] not for a line that is not this identity\'s');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
