// 4220cl — a contact's Nest brings what that contact's own device sealed and
// signed for me while all its devices are off (`src/app/lib/nest/nest-carry-receive.ts`),
// run against the REAL P2P manager and the real chat history.
//
// Held here:
//   [core] the packet is taken and runs as from the sender's pair room, with its id
//   [core] the receipt goes to the carrier Nest, signed by this device
//   [core] refused: another key's signature, a seal for another device, another
//          recipient named, a `from` that is not the key's fingerprint
//   [core] a blocked sender's packet is not filed and gets no receipt
//   [core] the same message again (sent by the phone as well) is not shown twice
//
// Runs as:  npx tsx tests/nest-carry-receive.smoke.mjs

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
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const { saveContact, blockContact } = await import('../src/app/auth/contacts.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const { P2PManager } = await import('../src/app/lib/p2p-manager.ts');
const { saveHistory, loadHistory, receiptFromWrite } = await import('../src/app/lib/chats.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/device-id.ts');
const { encryptForRecipient } = await import('../src/app/lib/cross-owner-crypto.ts');
const carry = await import('../src/app/lib/nest/nest-carry-receive.ts');
const daemonIdentity = await import('../daemon/identity.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');

const aras = await createIdentity('Aras');          // this device, the recipient
const mk = async (tag) => { const keys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), `carry-${tag}-`))); return { keys, id: await deriveDeviceIdFromJwk(keys.publicKeyJwk) }; };
const ben = await mk('ben');      // the contact whose devices are off
const eve = await mk('eve');      // a blocked contact
const mallory = await mk('mal');
const NEST = 'AC-BENS-NEST-0000-0000-0000-0001';
saveContact({ deviceId: ben.id, displayName: 'Ben', publicKeyJwk: ben.keys.publicKeyJwk, addedAt: new Date().toISOString() });
saveContact({ deviceId: eve.id, displayName: 'Eve', publicKeyJwk: eve.keys.publicKeyJwk, addedAt: new Date().toISOString() });
blockContact(eve.id);

/** What Ben's device seals and signs when it queues the order (4220cm builds this). */
async function carried(sender, id, text, { signer = sender, sealTo = aras, to = aras.deviceId, msgId = id } = {}) {
  const inner = JSON.stringify({ tag: 'untagged:message', payload: JSON.stringify({ _t: 'msg', id: msgId, text, at: Date.now() }) });
  const { importPrivateKey, signWithKey } = daemonIdentity;
  const sig = await signWithKey(await importPrivateKey(signer.keys.privateKeyJwk), carry.nestCarrySignedData(to, sender.id, id, createHash('sha256').update(inner).digest('hex')));
  const blob = await encryptForRecipient(sealTo.deviceId, sealTo.publicKeyJwk, new TextEncoder().encode(JSON.stringify({ inner, sig, to, at: new Date().toISOString() })).buffer);
  const { kty, crv, x, y } = sender.keys.publicKeyJwk;
  return { type: 'nest_carry', v: 1, id, from: sender.id, jwk: { kty, crv, x, y }, sealed: b64(await blob.arrayBuffer()), carrier: NEST };
}

const manager = new P2PManager();
const got = [];
manager.onMessage((roomId, m) => {
  const history = loadHistory(roomId);
  if (!history.some((h) => h.id === m.senderMsgId)) got.push({ roomId, ...m });
  const merged = history.some((h) => h.id === m.senderMsgId) ? history : [...history, { id: m.senderMsgId, text: m.text, sender: 'them', timestamp: m.timestamp }];
  return Promise.resolve(receiptFromWrite(saveHistory(roomId, merged), m.senderMsgId));
});
const acks = [];
const send = (c, f) => acks.push({ carrier: c, frame: f });

const r1 = await carry.handleNestCarry(await carried(ben, 'carry-ben-0001', 'Hallo Aras, mein Handy ist aus'), { send });
ok(r1 === 'filed' && got.length === 1 && got[0].text === 'Hallo Aras, mein Handy ist aus', '[core] the packet Ben\'s device sealed and signed is taken');
ok(got[0]?.roomId === deriveRoomId(aras.deviceId, ben.id) && got[0]?.senderMsgId === 'carry-ben-0001', '[core] …as from Ben\'s pair room, with its message id');
const ack = acks[0]?.frame;
ok(acks.length === 1 && acks[0].carrier === NEST && ack?.type === 'nest_carry_ack' && ack.to === ben.id, '[core] the receipt goes to Ben\'s Nest');
{
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: ack.jwk.x, y: ack.jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const good = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(ack.sig, 'base64'), new TextEncoder().encode(carry.nestCarryAckSignedData('carry-ben-0001', ben.id, aras.deviceId, ack.at)));
  ok(good && (await deriveDeviceIdFromJwk(ack.jwk)) === aras.deviceId, '[core] …signed by this device');
}
acks.length = 0;
ok((await carry.handleNestCarry(await carried(ben, 'carry-forged-01', 'gefälscht', { signer: mallory }), { send })) === 'refused' && !got.some((g) => g.text === 'gefälscht') && acks.length === 0, '[core] a signature by another key is refused, not run, no receipt');
const otherDevice = { deviceId: 'AC-ANOTHER-DEVICE-0000-0001', publicKeyJwk: mallory.keys.publicKeyJwk };
ok((await carry.handleNestCarry(await carried(ben, 'carry-other-001', 'für wen anders', { sealTo: otherDevice }), { send })) === 'refused', '[core] a packet sealed for another device does not open');
ok((await carry.handleNestCarry(await carried(ben, 'carry-to-00001', 'falsches Ziel', { to: 'AC-SOMEONE-ELSE-0000-0001' }), { send })) === 'refused', '[core] a packet naming another recipient is refused');
ok((await carry.handleNestCarry({ ...(await carried(ben, 'carry-self-0001', 'x')), from: mallory.id }, { send })) === 'refused', '[core] a `from` that is not the key\'s fingerprint is refused');
ok((await carry.handleNestCarry(await carried(eve, 'carry-eve-00001', 'von Eve'), { send })) === 'not-filed' && !got.some((g) => g.text === 'von Eve') && acks.length === 0, '[core] a blocked sender\'s packet is not filed and gets no receipt');
const r2 = await carry.handleNestCarry(await carried(ben, 'carry-ben-0002', 'Hallo Aras, mein Handy ist aus', { msgId: 'carry-ben-0001' }), { send });
ok(r2 === 'filed' && got.length === 1, '[core] the same message again (its phone sent it too) is not shown twice');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
