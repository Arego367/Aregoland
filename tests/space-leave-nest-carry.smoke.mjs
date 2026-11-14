// 4895 — my Nest carries my Haus leave (`space-leave-sync.ts` carryLeaveForOwnNest /
// dropLeaveCarries, the leave branch of `nest/nest-carry-receive.ts`).
//
// Held here:
//   [core] a parked leave stands as one relay order per target (founder, admin)
//          whose carry is the leave sealed to that target only, with the key
//          from the house roster (founder and admin are no contacts here)
//   [core] the member's device goes off (house cleared); the member's Nest,
//          holding the synced orders, hands exactly that packet to the founder's inbox
//   [core] the founder applies it once: the carry's proven author stands where
//          the /space-sync envelope sender stood; the member is answered and
//          the Nest gets a receipt that removes the order; a second copy is
//          only answered again
//   [core] a carry a co-member signed for someone else's leave is not applied
//          and gets no receipt
//   [core] the founder's done answer ends the request and every carried order
//          on the member's side; an admin's answer only its own
//
// Mutant (tests/mutants/tests/space-leave-nest-carry.smoke.mjs.patch): the
// target's key is no longer taken from the roster — nothing is carried to a
// founder who is no contact.
//
// Runs as:  npx tsx tests/space-leave-nest-carry.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k), clear: () => ls.clear(), key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: 'visible' };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

import { createRequire } from 'node:module';

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import('../src/app/auth/crypto.ts');
const accountKey = await import('../src/app/lib/account-key.ts');
const cert = await import('../src/app/lib/account-key-cert.ts');
const { purgeSpaceData } = await import('../src/app/lib/space-purge.ts');
const { createSpaceLeave } = await import('../src/app/lib/space-leave.ts');
const sync = await import('../src/app/lib/space-leave-sync.ts');
const queue = await import('../src/app/lib/delivery-queue.ts');
const send = await import('../src/app/lib/nest/nest-carry-send.ts');
const { handleNestCarry } = await import('../src/app/lib/nest/nest-carry-receive.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const { openSealed } = await import('../daemon/wishes-crypto.js');
const { createNestCarrier, CARRY_POT } = await import('../daemon/nest/nest-carrier.js');
const { openSyncStore } = await import('../daemon/nest/sync-store.js');
const Database = createRequire(new URL('../daemon/package.json', import.meta.url))('better-sqlite3');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const T0 = '2026-01-01T00:00:00.000Z';
const NOW = Date.now();
const NEST = 'AC-GERD-NEST-0000-0000-0000-0001';

const posts = [];
const answers = [];
sync.leaveTransport.post = async (from, target, payload) => { posts.push({ from, target, payload }); return true; };
sync.leaveTransport.answer = async (to, done) => { answers.push({ to, done }); };

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const asPage = (k, name) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: 'jwk', isMainDevice: true });
const snapshot = () => new Map(ls);
const restore = (m) => { ls.clear(); for (const [k, v] of m) ls.set(k, v); };
const spaceNow = (id) => JSON.parse(ls.get('aregoland_spaces') ?? '[]').find((s) => s.id === id);

const F = await makeKeys(); // founder — no contact of the member
const A = await makeKeys(); // admin — no contact either
const G = await makeKeys(); // the member who leaves
const O = await makeKeys(); // a plain member

function houses() {
  const row = (k, name, role, keyed) => ({ deviceId: k.deviceId, displayName: name, role, roles: [role], joinedAt: T0, updatedAt: T0,
    ...(keyed ? { signalBundle: { publicKeyJwk: k.publicKeyJwk, bundle: {} } } : {}) });
  return [{ id: 'space-N', name: 'Nestweg', founderId: F.deviceId, removedMembers: [], channels: [{ id: 'ch-1', name: 'Allgemein', isGlobal: true }], rooms: [], createdAt: T0,
    members: [row(F, 'Fritz', 'founder', true), { ...row(A, 'Anna', 'admin', true), roleGrant: { fake: true } }, row(G, 'Gerd', 'guest'), row(O, 'Olga', 'member')] }];
}
async function becomeDevice(k, name) {
  ls.clear();
  ls.set('aregoland_identity', asPage(k, name));
  await accountKey.ensureAccountKey();
  await cert.ensureAccountKeyCert({ allowTouch: true });
}

// ── the member's device: leave, carried orders laid ─────────────────────────
await becomeDevice(G, 'Gerd');
ls.set('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: NEST, at: T0, sig: 'c2ln' }));
ls.set('aregoland_spaces', JSON.stringify(houses()));
queue.initDeliveryQueueSync();
ok(!send.deviceKeyOf(F.deviceId), 'setup: the founder is no contact of the member and no key is learned for it');
ok(await sync.startSpaceLeave('space-N', { now: NOW }) === 'parked', 'setup: the leave is signed and parked');
const pend = sync.pendingLeaveOf('space-N');
const receipt = sync.leaveCarryReceipt('space-N', pend.leave.left_at);
const oF = queue.loadOrders(F.deviceId).find((o) => o.receipt === receipt);
const oA = queue.loadOrders(A.deviceId).find((o) => o.receipt === receipt);
const openedF = oF?.carry ? await openSealed(F.privateKeyJwk, F.deviceId, oF.carry.sealed) : null;
const innerF = openedF ? JSON.parse(openedF.inner) : null;
ok(oF?.family === 'relay' && oA?.family === 'relay' && oF.carry?.from === G.deviceId && openedF?.to === F.deviceId
  && innerF?.tag === sync.LEAVE_CARRY_TAG && JSON.parse(innerF.payload).leave.member_id === G.deviceId,
  '[core] a parked leave stands as one relay order per target, sealed to that target with the key from the house roster');
ok(oF.triesUntil === pend.triesUntil, 'the carried order ends with the request (the row\'s seven days)');
const memberOrders = [oF, oA];

// the member's device goes off: its house is cleared, the orders live on in my Nest
await purgeSpaceData('space-N');
const memberDevice = snapshot();
const ss = openSyncStore(new Database(':memory:'));
for (const o of memberOrders) ss.applyChanges([{ pot: CARRY_POT, id: o.id, op: 'upsert', updatedAt: o.updatedAt, item: o }]);
const sent = [];
const carrier = createNestCarrier({ line: { isOnline: () => true, send: (f) => { sent.push(f); return true; } }, nestId: NEST, syncStore: ss });
await carrier.tick();
const frameF = sent.find((x) => x.type === 'nest_carry' && x.room === `inbox:${F.deviceId}`);
ok(!!frameF && frameF.sealed === oF.carry.sealed && sent.some((x) => x.type === 'nest_carry' && x.room === `inbox:${A.deviceId}`),
  '[core] with every device of the member off, the member\'s Nest hands each target exactly its packet');

// ── the founder's device: applied once, receipt to the Nest ─────────────────
await becomeDevice(F, 'Fritz');
ls.set('aregoland_spaces', JSON.stringify(houses()));
const acks = [];
const { room: _r, ...frame } = frameF;
ok(await handleNestCarry(frame, { send: (c, f) => acks.push({ c, f }) }) === 'filed', 'the founder takes the carried leave');
ok(!spaceNow('space-N').members.some((m) => m.deviceId === G.deviceId) && (spaceNow('space-N').removedMembers ?? []).some((t) => t.deviceId === G.deviceId),
  '[core] the founder applies it: the member is gone, with a tombstone');
ok(answers.length === 1 && answers[0].to === G.deviceId && answers[0].done.kind === 'space-leave-done', '[core] the member is answered (space-leave-done as today)');
ok(acks.length === 1 && acks[0].c === NEST && acks[0].f.type === 'nest_carry_ack', 'the receipt goes to the member\'s Nest');
await carrier.handle(acks[0].f);
await new Promise((r) => setTimeout(r, 50));
ok(!ss.itemsOfPot(CARRY_POT).some((r) => r.id === oF.id) && ss.itemsOfPot(CARRY_POT).some((r) => r.id === oA.id),
  '[core] the receipt removes the founder\'s order from the Nest; the admin\'s still waits');
const rosterAfter = JSON.stringify(spaceNow('space-N'));
ok(await handleNestCarry(frame, { send: (c, f) => acks.push({ c, f }) }) === 'filed' && JSON.stringify(spaceNow('space-N')) === rosterAfter,
  '[core] a second copy changes nothing (applied once) and is only receipted again');

// a co-member's forged leave for G, carried as the co-member: not applied, no receipt
ls.set('aregoland_spaces', JSON.stringify(houses()));
const founderDevice = snapshot();
await becomeDevice(O, 'Olga');
ls.set('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: NEST, at: T0, sig: 'c2ln' }));
ls.set('aregoland_spaces', JSON.stringify(houses()));
const forged = await createSpaceLeave({ spaceId: 'space-N', memberId: G.deviceId, founderId: F.deviceId, allowTouch: true, now: NOW });
const forgedCarry = await send.buildCarry({ roomId: deriveRoomId(O.deviceId, F.deviceId), target: F.deviceId, tag: sync.LEAVE_CARRY_TAG,
  payload: JSON.stringify({ kind: 'space-leave', space_id: 'space-N', leave: forged }), targetJwk: F.publicKeyJwk });
restore(founderDevice);
acks.length = 0;
ok(!!forgedCarry && await handleNestCarry({ type: 'nest_carry', v: 1, id: forgedCarry.id, from: forgedCarry.from, jwk: forgedCarry.jwk, sealed: forgedCarry.sealed, carrier: NEST }, { send: (c, f) => acks.push({ c, f }) }) === 'not-filed'
  && spaceNow('space-N').members.some((m) => m.deviceId === G.deviceId) && acks.length === 0,
  '[core] a leave a co-member signed for someone else is not applied from a carry and gets no receipt');

// ── the member's device back: the answers end the orders ────────────────────
restore(memberDevice);
const done = { kind: 'space-leave-done', space_id: 'space-N', member_id: G.deviceId, left_at: pend.leave.left_at };
ok(sync.applyIncomingSpaceLeaveDone(done, 'space-N', A.deviceId), 'setup: the admin\'s answer is taken');
await sync.dropLeaveCarries('space-N');
ok(!queue.loadOrders(A.deviceId).some((o) => o.receipt === receipt) && queue.loadOrders(F.deviceId).some((o) => o.receipt === receipt),
  '[core] an admin\'s answer takes only its own carried order away; the founder\'s stays');
ok(sync.applyIncomingSpaceLeaveDone(done, 'space-N', F.deviceId) && !sync.pendingLeaveOf('space-N'), 'setup: the founder\'s answer ends the request');
await sync.dropLeaveCarries('space-N');
ok(!queue.targetsWithOrders().some((t) => queue.loadOrders(t).some((o) => o.receipt.startsWith('leave:space-N:'))),
  '[core] the founder\'s answer ends every carried order of the leave');
await sync.sendPendingLeaves(NOW + 60_000);
ok(!queue.loadOrders(F.deviceId).some((o) => o.receipt === receipt), 'an ended request lays no carried order again');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
