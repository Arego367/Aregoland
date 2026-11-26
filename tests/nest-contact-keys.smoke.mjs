// 5146 — my device gives each contact its own key to my Nest's line
// (`src/app/lib/nest/nest-card.ts` `keepContactLines` / `nestCardFor`,
// `nest-mail-take.ts`, `device-roster-share.ts`; the app's knock in
// `nest-contact-line.ts`). The Nest side: tests/nest-line-per-contact.smoke.mjs.
//
// Held here:
//   [core] the mail round asks my Nest for one key per contact (sealed, with the
//          contact's devices) and signs a line part for each; the Nest holds them
//   [core] the ref is HMAC(shared key, anchor): no contact id travels to the Nest
//   [core] the device list for Ben carries Ben's key, Cara's carries Cara's; none
//          the other's, and the stored card never goes out with the others' keys
//   [core] a contact takes its part as any line part (the card's form is unchanged)
//   [core] the next round asks nothing again while nothing changed; a new contact
//          is asked for at once
//   [core] the app's knock to a Nest is v2 under the card's key id, and the Nest
//          takes it; a Nest's v2 knock is taken only under the id of the card's key
//   [core] 5146g: the keys call says `end`; no device list carries the shared part
//   [core] 5146f: a removed and a blocked contact lose their key at my Nest at the
//          next round (sealed), the others keep theirs; unblocked, a FRESH key;
//          a card signed anew for the same Nest keeps the parts
//   [core] 5217: a door key (4896) for a house member's device stays at my Nest
//          while that device is in a house with me, and goes (sealed) at the
//          next round once it left, was removed, or I left
//
// Runs as:  npx tsx tests/nest-contact-keys.smoke.mjs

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
import { createHmac } from 'node:crypto';

const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const accountKey = await import('../src/app/lib/account-key.ts');
const { saveContact, removeContact, blockContact, unblockContact } = await import('../src/app/auth/contacts.ts');
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { takeNestMail } = await import('../src/app/lib/nest/nest-mail-take.ts');
const card = await import('../src/app/lib/nest/nest-card.ts');
const app = await import('../src/app/lib/nest/nest-contact-line.ts');
const { buildMyDeviceRosterMessage } = await import('../src/app/lib/device-roster-share.ts');
const nestMail = await import('../daemon/nest/nest-mail.js');
const line = await import('../daemon/nest/nest-contact-line.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { innerRequest } = await import('./nest-wire.mjs');
const { smokePort } = await import('../signaling-server/test-port.mjs');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const hex = (id) => id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();

const me = await createIdentity('Aras');
(await import('../src/app/lib/nest/nest-mail-sink.ts')).setNestMailSink(async () => true);
await accountKey.ensureAccountKey();
const myAccountJwk = accountKey.getAccountPublicKeyJwk();

// ── my Nest ────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'nck-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const nestId = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const server = startByteServer({
  cfg, nestStorage: createNestStorage({ backend: createFsStorage(dir), store: nstore, limitBytes: null }),
  accountSecret: vec.material.accountSecret, store: nstore, account: { deviceId: nestId, deviceName: 'Nest (t)' },
  identity: nestKeys, mailStore: nestMail.openMailStore(nstore.db),
});
await once(server.server, 'listening');
const ep = { url: `http://127.0.0.1:${cfg.bytePort}`, deviceId: nestId };
const material = await deriveNestByteMaterial(vec.material.eudiHash, vec.material.accountSecret);
const shared = line.contactLineKey(nstore);

// My own device list names this Nest as storage device (5129) — the server's `/identity/list`, stood in.
const keyCalls = [];
const dropCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url === '/identity/list') {
    return new Response(JSON.stringify({ linked_identities: [
      { device_id: me.deviceId, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-21T00:00:00Z' },
      { device_id: nestId, is_storage_device: true, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-21T00:00:00Z' },
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  const inner = innerRequest(url, init, material.authToken);
  if (inner.url.endsWith('/nest/line/keys')) keyCalls.push(inner);
  if (inner.url.endsWith('/nest/line/drop')) dropCalls.push(inner);
  return realFetch(input, init);
};
store.set('aregoland_eudi_hash', vec.material.eudiHash);
(await import('../src/app/auth/session-token.ts')).setSessionToken('session-5146');

// ── my contacts ────────────────────────────────────────────────────────────
const person = async (name) => {
  const k = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), `nck-${name}-`)));
  const id = await deriveDeviceIdFromJwk(k.publicKeyJwk);
  saveContact({ deviceId: id, displayName: name, publicKeyJwk: k.publicKeyJwk, addedAt: '2026-11-21T00:00:00Z' });
  return { id, keys: k };
};
const ben = await person('Ben');
const cara = await person('Cara');

// ── the round ──────────────────────────────────────────────────────────────
await takeNestMail(ep, material, [nestId]);
const refOf = (anchor) => createHmac('sha256', shared).update(`aregoland/nest-line-ref/v1|contact|${hex(anchor)}`).digest('base64url').slice(0, 22);
const benRef = refOf(ben.id);
const caraRef = refOf(cara.id);
ok(await card.lineRefOf(shared, ben.id) === benRef, '[core] the ref is HMAC(shared key, anchor) — the same on the app and here');
const reg = line.lineRefs(nstore);
ok(reg[benRef] && reg[caraRef] && reg[benRef].key !== reg[caraRef].key, '[core] the mail round asked my Nest for one key per contact');
ok(reg[benRef]?.devices.includes(hex(ben.id)) && line.lineRefOfDevice(nstore, cara.id) === caraRef, '[core] …naming each contact\'s devices');
ok(keyCalls.length === 1 && keyCalls[0].sealed, '[core] …in one sealed request');
ok(Object.keys(reg).every((r) => r.length === 22 && !hex(ben.id).includes(r) && !hex(cara.id).includes(r)) && refOf(ben.id) !== line.lineKid(shared), '[core] …the ref itself is no contact id');
ok(line.lineRegistered(nstore), '[core] …and says `end`: my Nest opens no line under the shared key any more (5146g)');

const benPart = card.ownLinePartFor(ben.id);
ok(benPart?.key === reg[benRef].key && benPart.ref === benRef, '[core] my device keeps Ben\'s part');
const verify = async (jwk, sig, data) => {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sig, 'base64'), new TextEncoder().encode(data));
};
ok(!!benPart && await verify(myAccountJwk, benPart.sig, card.nestLineSignedData(nestId, benPart.key, benPart.at)), '[core] …signed by my account key as every line part');

// My own device list (one device) — what the device-list message is built from.
store.set('aregoland_account_devices', JSON.stringify({ [me.deviceId]: { deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, isMain: true, updatedAt: '2026-11-21T00:00:00Z' } }));
const toBen = await buildMyDeviceRosterMessage(ben.id);
const toCara = await buildMyDeviceRosterMessage(cara.id);
ok(toBen?.nest?.line?.key === reg[benRef].key && toCara?.nest?.line?.key === reg[caraRef].key, '[core] Ben\'s device list carries Ben\'s key, Cara\'s carries Cara\'s');
const benText = JSON.stringify(toBen);
ok(!benText.includes(reg[caraRef].key) && !benText.includes(shared) && !('lines' in (toBen?.nest ?? {})), '[core] …none the other\'s, nor the shared key, nor the kept parts');
ok(!('lines' in (card.getOwnNestCard() ?? {})) && JSON.parse(store.get('aregoland_own_nest_card')).lines?.parts, '[core] the parts are kept beside the stored card, never read with it');
const toNobody = await buildMyDeviceRosterMessage();
ok(!JSON.stringify(toNobody ?? {}).includes(reg[benRef].key) && toNobody?.nest?.nestId === nestId && !toNobody.nest.line, '[core] a device list without recipient carries my card, but no line part at all — not the shared one');
const stranger = await buildMyDeviceRosterMessage('AC-FFFF-EEEE-DDDD-CCCC');
ok(!stranger?.nest?.line, '[core] …nor one for a peer without a key of its own');

// Ben takes it as any card.
ok(await card.absorbContactNestCard('AC-ARAS-0000-0000-0001', toBen.nest, myAccountJwk) === true && card.contactNestOf('AC-ARAS-0000-0000-0001')?.line?.key === reg[benRef].key,
  '[core] a contact takes its own part as any line part');

// Nothing new, nothing asked; a new contact at once.
await takeNestMail(ep, material, [nestId]);
ok(keyCalls.length === 1, '[core] the next round asks nothing again while nothing changed');
const dora = await person('Dora');
await takeNestMail(ep, material, [nestId]);
ok(keyCalls.length === 2 && card.ownLinePartFor(dora.id)?.key === line.lineRefs(nstore)[refOf(dora.id)]?.key, '[core] a new contact is asked for at the next round');
ok(card.ownLinePartFor(ben.id)?.at === benPart.at, '[core] …Ben\'s part is not signed anew');
// 5293: my Nest keeps the device ids in memory only; a new boot has them handed again.
{
  const askedBoot = () => JSON.parse(store.get('aregoland_own_nest_card')).lines?.asked?.boot;
  ok(askedBoot() === line.lineBoot(nstore), '[core] 5293: the round notes the boot my Nest named in its mail answer');
  const n0 = keyCalls.length;
  const { nestLineContacts } = await import('../src/app/lib/device-roster-share.ts');
  await card.keepContactLines(ep.url, material, nestId, shared, nestLineContacts(), Date.now(), null, line.lineBoot(nstore));
  ok(keyCalls.length === n0, '[core] 5293: the same boot asks nothing again');
  await card.keepContactLines(ep.url, material, nestId, shared, nestLineContacts(), Date.now(), null, 'started-anew-0001');
  ok(keyCalls.length === n0 + 1 && line.lineRefOfDevice(nstore, cara.id) === caraRef, '[core] 5293: a new boot (my Nest started anew) hands every contact\'s devices again');
  await card.keepContactLines(ep.url, material, nestId, shared, nestLineContacts(), Date.now(), null, line.lineBoot(nstore));
}

// ── the knocks ─────────────────────────────────────────────────────────────
const held = card.contactNestOf('AC-ARAS-0000-0000-0001');
const d = await app.deriveLine(held.line.key);
const kid = await app.lineKid(held.line.key);
ok(kid === line.lineKid(held.line.key), '[core] the app and the Nest name a key by the same id');
const knock = await app.buildKnock(nestId, d.knockKey, Date.now(), kid);
const nestSide = async (k) => { const ref = line.lineRefOfKid(nstore, k); return ref ? (await line.deriveLine(line.lineKeyOf(nstore, ref))).knockKey : null; };
ok(knock?.v === 2 && (await line.checkKnock(knock, { ownId: nestId, knockKeyFor: nestSide })).ok, '[core] the app\'s knock is v2 under its card\'s key id, and my Nest takes it');
const nestKnock = await line.buildKnock({ from: nestId, to: me.deviceId, identity: nestKeys, knockKey: (await line.deriveLine(held.line.key)).knockKey, kid });
ok((await app.checkNestKnock(nestKnock, me.deviceId)).ok, '[core] a Nest\'s v2 knock under the card\'s key is taken');
const wrongKid = await line.buildKnock({ from: nestId, to: me.deviceId, identity: nestKeys, knockKey: (await line.deriveLine(held.line.key)).knockKey, kid: line.lineKid(reg[caraRef].key) });
ok((await app.checkNestKnock(wrongKid, me.deviceId)).why === 'kid', '[core] …not one naming another key');
const otherKey = await line.buildKnock({ from: nestId, to: me.deviceId, identity: nestKeys, knockKey: (await line.deriveLine(reg[caraRef].key)).knockKey, kid });
ok((await app.checkNestKnock(otherKey, me.deviceId)).why === 'proof', '[core] …not one made under another key');
const v1 = await line.buildKnock({ from: nestId, to: me.deviceId, identity: nestKeys, knockKey: d.knockKey });
ok((await app.checkNestKnock(v1, me.deviceId)).ok, '[core] a v1 knock (a Nest from before 5146) under the card\'s key still is');

// ── 5146f: removed, blocked, unblocked ──────────────────────────────────────
{
  const benKey = line.lineKeyOf(nstore, benRef);
  const doraRef = refOf(dora.id);
  const doraKey = line.lineKeyOf(nstore, doraRef);
  removeContact(cara.id);
  blockContact(dora.id);
  await takeNestMail(ep, material, [nestId]);
  ok(line.lineKeyOf(nstore, caraRef) === null && line.lineKeyOf(nstore, doraRef) === null, '[core] a removed and a blocked contact lose their key at my Nest at the next round');
  ok(dropCalls.length === 1 && dropCalls[0].sealed, '[core] …in one sealed request');
  ok(card.ownLinePartFor(cara.id) === null && card.ownLinePartFor(dora.id) === null, '[core] …and their parts here');
  ok(line.lineKeyOf(nstore, benRef) === benKey && card.ownLinePartFor(ben.id)?.key === benKey, '[core] Ben keeps his key');
  unblockContact(dora.id);
  await takeNestMail(ep, material, [nestId]);
  const fresh = line.lineKeyOf(nstore, doraRef);
  ok(fresh && fresh !== doraKey && card.ownLinePartFor(dora.id)?.key === fresh, '[core] unblocked, Dora gets a FRESH key — the old one opens nothing');
  await card.signOwnNestCard({ nestId, jwk: nestKeys.publicKeyJwk });
  ok(card.ownLinePartFor(ben.id)?.key === benKey, '[core] a card signed anew for the same Nest keeps the parts');
  const calls = dropCalls.length;
  await takeNestMail(ep, material, [nestId]);
  ok(dropCalls.length === calls, '[core] …and nothing is dropped again');
}

// ── 5217: door keys go with the house ──────────────────────────────────────
{
  const spaces = await import('../src/app/lib/spaces-domain.ts');
  const eva = 'AC-E5A0-0000-0000-0001';
  const evaPc = 'AC-E5A0-0000-0000-0002';
  const doorRef = async (t) => card.lineRefOf(shared, t, 'door');
  const refs = [await doorRef(eva), await doorRef(evaPc)];
  const keys = line.lineKeysFor(nstore, refs, Date.now(), { devices: { [refs[0]]: [hex(eva)], [refs[1]]: [hex(evaPc)] } }).keys;
  const raw = JSON.parse(store.get('aregoland_own_nest_card'));
  raw.lines.doors = { [hex(eva)]: { ref: refs[0], key: keys[refs[0]], at: Date.now() }, [hex(evaPc)]: { ref: refs[1], key: keys[refs[1]], at: Date.now() } };
  store.set('aregoland_own_nest_card', JSON.stringify(raw));
  const house = { id: 'haus-5217', name: 'Haus', founderId: me.deviceId, createdAt: '2026-11-25T00:00:00Z', members: [
    { deviceId: me.deviceId, displayName: 'Aras', role: 'founder', roles: ['founder'] },
    { deviceId: eva, displayName: 'Eva', role: 'guest', roles: ['guest'], memberDevices: { devices: [{ deviceId: evaPc }] } },
  ] };
  spaces.saveSpaces([house]);
  const before = dropCalls.length;
  await takeNestMail(ep, material, [nestId]);
  ok(dropCalls.length === before && line.lineKeyOf(nstore, refs[0]) === keys[refs[0]] && line.lineKeyOf(nstore, refs[1]) === keys[refs[1]], '[core] 5217: a house member\'s door keys stay while the member is in a house with me');
  spaces.saveSpaces([{ ...house, members: [house.members[0]] }]);
  await takeNestMail(ep, material, [nestId]);
  ok(line.lineKeyOf(nstore, refs[0]) === null && line.lineKeyOf(nstore, refs[1]) === null, '[core] 5217: …and go at my Nest once the member left the house, for all its devices');
  ok(dropCalls.length === before + 1 && dropCalls[before].sealed, '[core] 5217: …in one sealed request');
  ok(!Object.keys(JSON.parse(store.get('aregoland_own_nest_card')).lines.doors ?? {}).length, '[core] 5217: …and off my device');
  ok(line.lineKeyOf(nstore, benRef) !== null, '[core] 5217: …a contact\'s key stays');
  const calls = dropCalls.length;
  await takeNestMail(ep, material, [nestId]);
  ok(dropCalls.length === calls, '[core] 5217: …and nothing is dropped again');
}

server.server.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
