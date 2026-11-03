// 4220 Stage 1 part 4 — a contact hands a packet to my Nest (`src/app/lib/nest/nest-card.ts`,
// `src/app/lib/nest/nest-mail-send.ts`), checked against the REAL Nest side
// (`daemon/nest/nest-mail.js`).
//
// Held here:
//   [core] a Nest card counts only under the account key it was signed with,
//          and only when the Nest id is its key's fingerprint; newest wins; a
//          removal removes
//   [core] a packet for a person with a Nest goes into `inbox:<Nest>` sealed
//          and signed so that the Nest's own check takes it — and what the Nest
//          keeps is the packet exactly as the line would have carried it
//   [core] the Nest's signed receipt clears it as the device's own receipt
//          would (message id or door id); only once
//   [core] the Nest and the app may write the same device id in both forms
//   [core] no receipt from another key, for another id, or naming another Nest
//   [core] nothing is handed for a person without a Nest, or for a packet
//          without anything a receipt could clear
//
// Runs as:  npx tsx tests/nest-mail-send.smoke.mjs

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

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/device-id.ts');
const card = await import('../src/app/lib/nest/nest-card.ts');
const { createNestMailRoute, receiptIdsOf } = await import('../src/app/lib/nest/nest-mail-send.ts');
const nestMail = await import('../daemon/nest/nest-mail.js');
const daemonIdentity = await import('../daemon/identity.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const { subtle } = globalThis.crypto;
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');

// Ben sends; Aras has a phone and a Nest; Aras' account key signs his card.
const ben = await createIdentity('Ben');
const ARAS_PHONE = 'AC-ARAS-PHON-0000-0000-0000-0001';
const nestIdentity = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nest-send-')));
const nestId = await deriveDeviceIdFromJwk(nestIdentity.publicKeyJwk);
// The Nest writes its own id as `AC-XXXX-…`; the app's card may carry bare hex — both must agree.
const nestIdOwn = await (await import('../daemon/nest/account-crypto.js')).deriveDeviceIdFromJwk(nestIdentity.publicKeyJwk);
const other = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nest-other-')));
const genAccount = () => subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const arasAccount = await genAccount();
const strangerAccount = await genAccount();
const arasAccountPub = await subtle.exportKey('jwk', arasAccount.publicKey);
const signCard = async (keys, nid, jwk, at) => ({
  v: 1, nestId: nid, ...(nid ? { jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y } } : {}), at,
  sig: b64(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, new TextEncoder().encode(card.nestCardSignedData(nid, nid ? jwk.x : '', nid ? jwk.y : '', at)))),
});

// ── the card ────────────────────────────────────────────────────────────────
ok(!(await card.absorbContactNestCard(ARAS_PHONE, await signCard(strangerAccount, nestId, nestIdentity.publicKeyJwk, '2026-11-03T10:00:00.000Z'), arasAccountPub)), '[core] a card signed by another account key is not taken');
ok(!(await card.absorbContactNestCard(ARAS_PHONE, await signCard(arasAccount, 'AC-NOT-THE-FINGERPRINT-0000', nestIdentity.publicKeyJwk, '2026-11-03T10:00:00.000Z'), arasAccountPub)), '[core] a Nest id that is not its key\'s fingerprint is not taken');
ok(!(await card.absorbContactNestCard(ARAS_PHONE, await signCard(arasAccount, nestId, nestIdentity.publicKeyJwk, '2026-11-03T10:00:00.000Z'), null)), '[core] without a trusted account key nothing is taken');
ok(await card.absorbContactNestCard(ARAS_PHONE, await signCard(arasAccount, nestId, nestIdentity.publicKeyJwk, '2026-11-03T10:00:00.000Z'), arasAccountPub) && card.contactNestOf(ARAS_PHONE)?.nestId === nestId, '[core] the account\'s own card is taken');
ok(!(await card.absorbContactNestCard(ARAS_PHONE, await signCard(arasAccount, '', null, '2026-11-02T10:00:00.000Z'), arasAccountPub)) && card.contactNestOf(ARAS_PHONE)?.nestId === nestId, '[core] an older card changes nothing');

// ── handing a packet ────────────────────────────────────────────────────────
const sent = [];
const handlers = new Map();
const mux = {
  joinRoom: (room, h) => { handlers.set(room, h); h.onJoined?.(2); },
  leaveRoom: (room) => { handlers.delete(room); },
  sendToRoom: (room, frame) => { if (!handlers.has(room)) return false; sent.push({ room, frame }); return true; },
  isRoomJoined: (room) => handlers.has(room),
};
const receipts = [];
const route = createNestMailRoute({ mux, sink: { nestReceipt: (roomId, msgIds, packetIds) => { receipts.push({ roomId, msgIds, packetIds }); } } });
const roomId = [ben.deviceId, ARAS_PHONE].sort().join(':');
const payload = JSON.stringify({ _t: 'msg', id: 'msg-1', text: 'Hallo Aras', at: 1 });

ok(await route.offer({ roomId, peerId: ARAS_PHONE, tag: 'untagged:message', payload }), '[core] a packet for a person with a Nest is handed');
const mail = sent.find((s) => s.frame.type === 'nest_mail');
ok(mail?.room === `inbox:${nestId}` && mail.frame.from === ben.deviceId, '[core] …into the Nest\'s inbox, from my device');
const checked = await nestMail.checkMail(mail.frame, { nestId: nestIdOwn, nestPrivateJwk: nestIdentity.privateKeyJwk });
ok(checked.ok === true, '[core] the Nest\'s own check takes it (seal, self-certified sender, signature)');
ok(checked.ok && JSON.parse(checked.item.inner).payload === payload && JSON.parse(checked.item.inner).tag === 'untagged:message' && checked.item.to === ARAS_PHONE, '[core] …and keeps the packet exactly as the line would carry it');
ok(!(await nestMail.checkMail(mail.frame, { nestId: await deriveDeviceIdFromJwk(other.publicKeyJwk), nestPrivateJwk: other.privateKeyJwk })).ok, '[core] no other device can open it');
ok(handlers.has(`inbox:${ben.deviceId}`), '[core] my own inbox is listened to for the receipt');

const deliver = async (frame) => { handlers.get(`inbox:${ben.deviceId}`).onSignal(frame); await new Promise((r) => setTimeout(r, 50)); };
const otherId = await deriveDeviceIdFromJwk(other.publicKeyJwk);
await deliver(await nestMail.buildMailAck({ id: mail.frame.id, from: ben.deviceId, nestId: otherId, identity: other }));
ok(receipts.length === 0, '[core] a receipt naming another Nest clears nothing');
await deliver({ ...(await nestMail.buildMailAck({ id: mail.frame.id, from: ben.deviceId, nestId: otherId, identity: other })), nest: nestId });
ok(receipts.length === 0, '[core] a receipt signed by another key clears nothing');
{
  // The Nest's key on the frame, but the signature is someone else's.
  const forged = await nestMail.buildMailAck({ id: mail.frame.id, from: ben.deviceId, nestId: nestIdOwn, identity: other });
  const { kty, crv, x, y } = nestIdentity.publicKeyJwk;
  await deliver({ ...forged, jwk: { kty, crv, x, y } });
}
ok(receipts.length === 0, '[core] a receipt with the Nest\'s key but another\'s signature clears nothing');
await deliver(await nestMail.buildMailAck({ id: 'some-other-mail-id-000', from: ben.deviceId, nestId, identity: nestIdentity }));
ok(receipts.length === 0, '[core] a receipt for another id clears nothing');
const ack = await nestMail.buildMailAck({ id: mail.frame.id, from: ben.deviceId, nestId: nestIdOwn, identity: nestIdentity });
await deliver(ack);
ok(receipts.length === 1 && receipts[0].roomId === roomId && receipts[0].msgIds[0] === 'msg-1' && receipts[0].packetIds.length === 0, '[core] the Nest\'s receipt clears the message like the device\'s own');
await deliver(ack);
ok(receipts.length === 1, '[core] …once');

sent.length = 0;
ok(await route.offer({ roomId, peerId: ARAS_PHONE, tag: 'calendar_invite', payload: JSON.stringify({ _t: 'calendar_invite', _ob: 'door-7', event: {} }) }), '[core] a door kind is handed too');
const mail2 = sent.find((s) => s.frame.type === 'nest_mail');
await deliver(await nestMail.buildMailAck({ id: mail2.frame.id, from: ben.deviceId, nestId, identity: nestIdentity }));
ok(receipts[1]?.packetIds[0] === 'door-7' && receipts[1].msgIds.length === 0, '[core] …and its receipt clears by the door id');

sent.length = 0;
ok(!(await route.offer({ roomId: [ben.deviceId, 'AC-NOBODY-000'].sort().join(':'), peerId: 'AC-NOBODY-000', tag: 'untagged:message', payload })) && sent.length === 0, '[core] nothing goes for a person without a Nest');
ok(!(await route.offer({ roomId, peerId: ARAS_PHONE, tag: 'untagged:message', payload: 'plain text without id' })) && sent.length === 0, '[core] nothing goes for a packet a receipt could not clear');
ok(receiptIdsOf('group_event', JSON.stringify({ id: 'x' })) === null && receiptIdsOf('untagged:group-message', JSON.stringify({ id: 'g1' }))?.msgIds[0] === 'g1', '[core] the message id counts only for the two text kinds');

ok(await card.absorbContactNestCard(ARAS_PHONE, await signCard(arasAccount, '', null, '2026-11-04T10:00:00.000Z'), arasAccountPub) && card.contactNestOf(ARAS_PHONE) === null, '[core] a newer removal removes the Nest');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
