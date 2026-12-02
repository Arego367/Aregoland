// 4220 Stage 1 part 5 — my device takes from my Nest what a contact handed in
// while it was away (`src/app/lib/nest/nest-mail-take.ts`, `P2PManager.ingestFromNest`),
// against the REAL Nest: its mailbox check (`daemon/nest/nest-mail.js`) and its
// HTTP door (`daemon/nest/byte-server.js`, GET /nest/mail + POST /nest/mail/taken).
//
// The scene: device A is away. Ben sends Aras a text; Aras' Nest checks and keeps
// it. A starts: it asks its Nest, checks Ben's own signature itself, runs the
// packet through the same handler as a line frame — and A has it. Then the Nest
// lets it go.
//
// Held here:
//   [core] A has the text, from Ben's pair room, with its message id
//   [core] the Nest lets go of what A filed — and only of that
//   [core] an item whose signature does not hold is dropped and not run
//   [core] a packet from a blocked sender is not filed and stays at the Nest
//   [core] the Nest's answer names the Nest; A signs its Nest card from it
//   [core] 5129: only for a Nest A's own device list holds as storage device —
//          an answer naming any other Nest signs no card
//   [core] a file in several frames (one mail) arrives whole; a frame list with
//          another tag is not run
//   [core] the same text handed again is not shown twice (the history knows its id) and leaves the Nest
//
// Runs as:  npx tsx tests/nest-mail-take.smoke.mjs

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

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';

const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const { saveContact, blockContact } = await import('../src/app/auth/contacts.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const { P2PManager } = await import('../src/app/lib/p2p-manager.ts');
const { saveHistory, loadHistory, receiptFromWrite } = await import('../src/app/lib/chats.ts');
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { takeNestMail } = await import('../src/app/lib/nest/nest-mail-take.ts');
const { getOwnNestCard } = await import('../src/app/lib/nest/nest-card.ts');
const { nestMailSignedData } = await import('../src/app/lib/nest/nest-mail-send.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/device-id.ts');
const nestMail = await import('../daemon/nest/nest-mail.js');
const { sealFor } = await import('../daemon/wishes-crypto.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// ── the people ─────────────────────────────────────────────────────────────
const aras = await createIdentity('Aras');          // device A
await (await import('../src/app/lib/account-key.ts')).ensureAccountKey(); // the account key signs the Nest card
const benKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'take-ben-')));
const ben = await deriveDeviceIdFromJwk(benKeys.publicKeyJwk);
const mallory = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'take-mal-')));
const eve = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'take-eve-')));
const eveId = await deriveDeviceIdFromJwk(eve.publicKeyJwk);
saveContact({ deviceId: ben, displayName: 'Ben', publicKeyJwk: benKeys.publicKeyJwk, addedAt: new Date().toISOString() });
saveContact({ deviceId: eveId, displayName: 'Eve', publicKeyJwk: eve.publicKeyJwk, addedAt: new Date().toISOString() });
blockContact(eveId);

// 5129: A's own device list (the server's `/identity/list`) — the card is
// signed only for a Nest it holds as storage device. `listed` = what it names.
const listed = { storage: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url === '/identity/list') {
    return new Response(JSON.stringify({ linked_identities: [
      { device_id: aras.deviceId, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' },
      ...listed.storage.map((id) => ({ device_id: id, is_storage_device: true, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' })),
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(input, init);
};
store.set('aregoland_eudi_hash', vec.material.eudiHash);
const { setSessionToken } = await import('../src/app/auth/session-token.ts');
setSessionToken('session-5129-a');

// ── Aras' Nest: identity, store, mailbox, HTTP door ─────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'take-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const nestId = await (await import('../daemon/nest/account-crypto.js')).deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const mailStore = nestMail.openMailStore(nstore.db);
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const server = startByteServer({
  cfg, nestStorage: createNestStorage({ backend: createFsStorage(dir), store: nstore, limitBytes: null }),
  accountSecret: vec.material.accountSecret, store: nstore, account: { deviceId: nestId, deviceName: 'Nest (t)' },
  identity: nestKeys, mailStore,
});
await once(server.server, 'listening');
const ep = { url: `http://127.0.0.1:${cfg.bytePort}`, deviceId: nestId };
const material = await deriveNestByteMaterial(vec.material.eudiHash, vec.material.accountSecret);

const line = { nonce: () => 'n', send: () => true };
const box = nestMail.createNestMailbox({ line, nestId, identity: nestKeys, mailStore });

/** What Ben's outbox sends (the sender side is held in nest-mail-send.smoke.mjs). */
async function handIn(sender, senderId, id, tag, payload, { forge = false } = {}) {
  const inner = JSON.stringify({ tag, payload });
  const signer = forge ? mallory : sender;
  const { importPrivateKey, signWithKey } = daemonIdentity;
  const sig = await signWithKey(await importPrivateKey(signer.privateKeyJwk), nestMailSignedData(nestId, senderId, id, createHash('sha256').update(inner).digest('hex')));
  const { kty, crv, x, y } = sender.publicKeyJwk;
  const frame = { type: 'nest_mail', v: 1, id, from: senderId, jwk: { kty, crv, x, y }, sealed: await sealFor(nestId, nestKeys.publicKeyJwk, { inner, sig, to: aras.deviceId, kind: tag, at: new Date().toISOString() }) };
  if (forge) {
    // The Nest refuses a forged mail itself — so it is put into its store as if
    // a broken Nest kept it: the device must refuse it on its own.
    const opened = await nestMail.checkMail({ ...frame }, { nestId, nestPrivateJwk: nestKeys.privateKeyJwk });
    ok(!opened.ok, 'setup: the Nest itself refuses the forged mail');
    await mailStore.put({ id, from: senderId, jwk: { kty, crv, x, y }, inner, sig, to: aras.deviceId, kind: tag, at: '' });
    return;
  }
  box.handle(frame);
  for (let i = 0; i < 50 && !mailStore.list(0).some((m) => m.id === id); i++) await new Promise((r) => setTimeout(r, 20));
}

// ── device A is away: three things arrive at the Nest ──────────────────────
const text = (id, t) => JSON.stringify({ _t: 'msg', id, text: t, at: Date.now() });
await handIn(benKeys, ben, 'mail-good-000001', 'untagged:message', text('msg-ben-1', 'Hallo Aras, bist du da?'));
await handIn(benKeys, ben, 'mail-forge-00002', 'untagged:message', text('msg-forged', 'gefälscht'), { forge: true });
await handIn(eve, eveId, 'mail-eve-0000003', 'untagged:message', text('msg-eve-1', 'von Eve'));
ok(mailStore.count() === 3, 'setup: the Nest keeps three items while A is away');

// ── A starts: its manager, its chat handler ─────────────────────────────────
const manager = new P2PManager();
const got = [];
// The chat's own way to file: into the real history, whose write is the only
// „filed" the manager takes (`receiptFromWrite`, 2013).
manager.onMessage((roomId, m) => {
  const history = loadHistory(roomId);
  if (!history.some((h) => h.id === m.senderMsgId)) got.push({ roomId, ...m });
  const merged = history.some((h) => h.id === m.senderMsgId) ? history : [...history, { id: m.senderMsgId, text: m.text, sender: 'them', timestamp: m.timestamp }];
  return Promise.resolve(receiptFromWrite(saveHistory(roomId, merged), m.senderMsgId));
});

listed.storage = [nestId];
const round1 = await takeNestMail(ep, material, [nestId]);
ok(got.length === 1 && got[0].text === 'Hallo Aras, bist du da?', '[core] A has Ben\'s text');
ok(got[0]?.roomId === deriveRoomId(aras.deviceId, ben) && got[0]?.senderMsgId === 'msg-ben-1', '[core] …from Ben\'s pair room, with its message id');
ok(!got.some((g) => g.text === 'gefälscht'), '[core] an item whose signature does not hold is not run');
ok(!got.some((g) => g.text === 'von Eve'), '[core] a blocked sender\'s packet is not run');
const leftIds = mailStore.list(0).map((m) => m.id);
ok(!leftIds.includes('mail-good-000001') && !leftIds.includes('mail-forge-00002'), '[core] the Nest lets go of the filed text and of the forged item');
ok(leftIds.includes('mail-eve-0000003') && round1.left === 1, '[core] …but keeps what was not filed');
const card = getOwnNestCard();
ok(card?.nestId === nestId && card.jwk?.x === nestKeys.publicKeyJwk.x, '[core] A signs its Nest card from the Nest\'s answer');

await handIn(benKeys, ben, 'mail-good-000004', 'untagged:message', text('msg-ben-1', 'Hallo Aras, bist du da?'));
const before = got.length;
await takeNestMail(ep, material, [nestId]);
ok(got.length === before && !mailStore.list(0).some((m) => m.id === 'mail-good-000004'), '[core] the same text handed again is not shown twice, and it goes from the Nest');

// ── 4220bo: a file in several frames, as ONE mail ──────────────────────────
{
  const { NEST_FRAMES_TAG } = await import('../src/app/lib/p2p-manager.ts');
  const bytes = Buffer.alloc(70_000, 7);
  const data = bytes.toString('base64');
  // The receiver joins by index; a buffered chunk carries at most one wire
  // chunk of text (5402: `CHUNK_MAX_CHARS`, 16,000 — a larger one is dropped).
  const CH = 14_000;
  const parts = [];
  for (let i = 0; i < data.length; i += CH) parts.push(data.slice(i, i + CH));
  const frames = [
    { tag: 'file', payload: JSON.stringify({ _t: 'file_start', chunkId: 'file-ben-1', fileName: 'bild.png', fileMime: 'image/png', totalChunks: parts.length }) },
    ...parts.map((d, idx) => ({ tag: 'file', payload: JSON.stringify({ _t: 'file_chunk', chunkId: 'file-ben-1', idx, data: d }) })),
  ];
  await handIn(benKeys, ben, 'mail-file-000005', NEST_FRAMES_TAG, JSON.stringify(frames));
  const n = got.length;
  await takeNestMail(ep, material, [nestId]);
  const f = got[n];
  ok(f?.senderMsgId === 'file-ben-1' && f.type === 'image' && f.fileData === `data:image/png;base64,${data}`, '[core] a file handed in several frames arrives whole, from Ben\'s pair room');
  ok(!mailStore.list(0).some((m) => m.id === 'mail-file-000005'), '[core] …and leaves the Nest once filed');
  const bad = [{ tag: 'call', payload: '{}' }];
  await handIn(benKeys, ben, 'mail-bad-0000006', NEST_FRAMES_TAG, JSON.stringify(bad));
  const m = got.length;
  await takeNestMail(ep, material, [nestId]);
  ok(got.length === m && mailStore.list(0).some((x) => x.id === 'mail-bad-0000006'), '[core] a frame list with a tag outside files, moments and attachments is not run');
}

// ── 5129: no card for a Nest the device list does not hold as storage device ──
{
  const { signOwnNestCard } = await import('../src/app/lib/nest/nest-card.ts');
  await signOwnNestCard(null);
  ok(!getOwnNestCard()?.nestId, 'setup: A\'s card names no Nest');
  // A fresh session: the list is asked anew (a recent answer is reused, 3536i).
  listed.storage = [];
  setSessionToken('session-5129-b');
  await takeNestMail(ep, material, [nestId]);
  ok(!getOwnNestCard()?.nestId, '[core] 5129: a Nest the device list does not name as storage device gets no signed card');
  listed.storage = [nestId];
  setSessionToken('session-5129-c');
  await takeNestMail(ep, material, [nestId]);
  ok(getOwnNestCard()?.nestId === nestId, '[core] 5129: …once the list names it as storage device, A signs the card');
}

server.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
