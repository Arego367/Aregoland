// 4353b — the line part of the Nest card: my Nest's contact-line key reaches my
// contacts only on my card, signed by my account key (`src/app/lib/nest/nest-card.ts`,
// `nest-mail-take.ts`; the Nest side `daemon/nest/nest-contact-line.js` and the
// sealed answer of GET /nest/mail in `daemon/nest/byte-server.js`).
//
// Held here:
//   [core] the Nest makes its contact-line key once and keeps it (same store → same key)
//   [core] the key travels only sealed: the raw answer of GET /nest/mail does not carry it
//   [core] my device puts the Nest's key on my card, signed by my account key
//   [core] the next round with the same key signs nothing new
//   [core] a contact takes the line part with the card; contactNestOf names the key
//   [core] a line part signed by another key is not taken (the card still is)
//   [core] a line part signed for another Nest is not taken
//   [core] the same card again with a newer line part brings the new key; an older one does not
//   [core] a card without line part (older device) is still taken as before
//   [core] the removal card drops the line with the Nest
//
// Runs as:  npx tsx tests/nest-card-line.smoke.mjs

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

const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const accountKey = await import('../src/app/lib/account-key.ts');
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { takeNestMail } = await import('../src/app/lib/nest/nest-mail-take.ts');
const card = await import('../src/app/lib/nest/nest-card.ts');
const nestMail = await import('../daemon/nest/nest-mail.js');
const { contactLineKey, CONTACT_LINE_KEY } = await import('../daemon/nest/nest-contact-line.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
const { smokePort } = await import('../signaling-server/test-port.mjs');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

await createIdentity('Aras');
// The pickup runs only where a manager takes packets; this test needs none.
(await import('../src/app/lib/nest/nest-mail-sink.ts')).setNestMailSink(async () => true);
await accountKey.ensureAccountKey();
const myAccountJwk = accountKey.getAccountPublicKeyJwk();

// ── my Nest ────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'line-nest-'));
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

const k1 = contactLineKey(nstore);
ok(/^[A-Za-z0-9_-]{43}$/.test(k1) && contactLineKey(nstore) === k1 && nstore.get(CONTACT_LINE_KEY) === k1, '[core] the Nest makes its contact-line key once and keeps it');
const reopened = openNestStore(dir);
ok(contactLineKey(reopened) === k1, '[core] …a restart (same store) gives the same key');

const raw = await nestFetch(`${ep.url}/nest/mail?since=0`, {}, material.authToken);
const rawBytes = Buffer.from(await raw.arrayBuffer());
ok(raw.ok && !rawBytes.toString('latin1').includes(k1), '[core] the key travels only sealed: the raw answer of GET /nest/mail does not carry it');

// 5129: my own device list names this Nest as storage device — only then my
// device signs the card (the server's `/identity/list`, stood in here).
const me = JSON.parse(store.get('aregoland_identity')).deviceId;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  if ((typeof input === 'string' ? input : input.url) !== '/identity/list') return realFetch(input, init);
  return new Response(JSON.stringify({ linked_identities: [
    { device_id: me, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' },
    { device_id: nestId, is_storage_device: true, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' },
  ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
store.set('aregoland_eudi_hash', vec.material.eudiHash);
(await import('../src/app/auth/session-token.ts')).setSessionToken('session-5129');

// ── my device takes a round: the card gets the line part ───────────────────
await takeNestMail(ep, material, [nestId]);
const own = card.getOwnNestCard();
ok(own?.nestId === nestId && own.line?.key === k1, '[core] my device puts the Nest\'s key on my card');
const verify = async (jwk, sig, data) => {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sig, 'base64'), new TextEncoder().encode(data));
};
ok(!!own?.line && await verify(myAccountJwk, own.line.sig, card.nestLineSignedData(nestId, k1, own.line.at)), '[core] …signed by my account key');
const firstAt = own?.line?.at;
await new Promise((r) => setTimeout(r, 5));
await takeNestMail(ep, material, [nestId]);
ok(card.getOwnNestCard()?.line?.at === firstAt, '[core] the next round with the same key signs nothing new');

// ── a contact takes my card ────────────────────────────────────────────────
const contact = 'AC-AAAA-BBBB-CCCC-DDDD';
ok(await card.absorbContactNestCard(contact, own, myAccountJwk) === true, 'setup: the contact takes the card');
ok(card.contactNestOf(contact)?.line?.key === k1, '[core] a contact takes the line part with the card; contactNestOf names the key');

// A line part signed by another key: the card is taken, the line not.
const other = 'AC-1111-2222-3333-4444';
const otherKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'line-mal-')));
const malSig = await daemonIdentity.signWithKey(await daemonIdentity.importPrivateKey(otherKeys.privateKeyJwk), card.nestLineSignedData(nestId, k1, own.line.at));
ok(await card.absorbContactNestCard(other, { ...own, line: { ...own.line, sig: malSig } }, myAccountJwk) === true && !card.contactNestOf(other)?.line,
  '[core] a line part signed by another key is not taken (the card still is)');

// A line part my account key signed for ANOTHER Nest.
const third = 'AC-5555-6666-7777-8888';
const forOther = await accountKey.signWithAccountKey(card.nestLineSignedData('AC-9999-9999-9999-9999', k1, own.line.at));
await card.absorbContactNestCard(third, { ...own, line: { key: k1, at: own.line.at, sig: forOther } }, myAccountJwk);
ok(!!card.contactNestOf(third) && !card.contactNestOf(third).line, '[core] a line part signed for another Nest is not taken');

// The same card again, with a newer line part (a new key on the Nest).
const k2 = 'Z'.repeat(43);
const laterAt = new Date(Date.parse(own.line.at) + 60_000).toISOString();
const newer = { ...own, line: { key: k2, at: laterAt, sig: await accountKey.signWithAccountKey(card.nestLineSignedData(nestId, k2, laterAt)) } };
ok(await card.absorbContactNestCard(contact, newer, myAccountJwk) === true && card.contactNestOf(contact)?.line?.key === k2,
  '[core] the same card again with a newer line part brings the new key');
ok(await card.absorbContactNestCard(contact, own, myAccountJwk) === false && card.contactNestOf(contact)?.line?.key === k2,
  '[core] …an older line part does not');

// An older device's card: v1 without line part.
const fourth = 'AC-AAAA-0000-AAAA-0000';
const { line: _drop, ...bare } = own;
ok(await card.absorbContactNestCard(fourth, bare, myAccountJwk) === true && card.contactNestOf(fourth)?.nestId === nestId && !card.contactNestOf(fourth).line,
  '[core] a card without line part (older device) is still taken as before');

// The removal.
const goneAt = new Date(Date.parse(own.at) + 120_000).toISOString();
const removal = { v: 1, nestId: '', at: goneAt, sig: await accountKey.signWithAccountKey(card.nestCardSignedData('', '', '', goneAt)) };
ok(await card.absorbContactNestCard(contact, removal, myAccountJwk) === true && card.contactNestOf(contact) === null, '[core] the removal card drops the line with the Nest');

server.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
