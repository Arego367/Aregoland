// 3642af — a guardian device the child cannot seal for is named, not skipped
// silently.
//
// The relay seals one envelope per guardian device (`sealForRecipients`). A
// device whose key cannot be used (unusable JWK) made the seal throw, the
// envelope was skipped without a word, and the outbox — which never sends half
// a set — then held the whole report back for ever: no guardian got it, the
// child's place showed a clock that never ends, and nobody learned which device
// was the cause (finding 3642ae, item 4).
//
//  1. `sealForRecipients` names the device it could not seal for.
//  2. An open entry: the flush sends nothing (still never half a set) and
//     records the device on the entry; `guardianRelayWaiting` reports it.
//  3. Once the key is usable again the next flush reaches both devices and the
//     name is cleared.
//  4. A sealed-at-arrival entry (`enqueueSealedGuardianRelay`) records it too.
//
// Measured mutant (guardian-relay-crypto.ts): the failed device not recorded
// (`failed.push` removed) -> red (1, 2, 4).
//
// Runs as:  npx tsx tests/guardian-relay-unsealed.smoke.mjs

const store = new Map();
let refuse = null; // key substring the storage refuses, to drive a full device
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuse && String(k).includes(refuse)) throw new Error("QuotaExceededError");
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
globalThis.WebSocket = { OPEN: 1 };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const outbox = await import("../src/app/lib/guardian-relay-outbox.ts");
const krypto = await import("../src/app/lib/guardian-relay-crypto.ts");

async function device(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const raw = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: raw.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const MIA = await device("Mia");
const PAPA = await device("Papa");
const TABLET = await device("Papa Tablet");
// A key that is no P-256 point: the seal for this device throws.
const BROKEN = { ...TABLET.publicKeyJwk, x: TABLET.publicKeyJwk.y, y: TABLET.publicKeyJwk.x };

function asMia(tabletKey) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
  saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: PAPA.deviceId, displayName: "Papa", publicKeyJwk: PAPA.publicKeyJwk }]));
  setTablet(tabletKey);
}

function setTablet(tabletKey) {
  store.set("aregoland_contact_device_rosters", JSON.stringify({
    [PAPA.deviceId]: { devices: [
      { deviceId: PAPA.deviceId, publicKeyJwk: PAPA.publicKeyJwk },
      { deviceId: TABLET.deviceId, publicKeyJwk: tabletKey },
    ] },
  }));
}

async function flush() {
  const frames = [];
  globalThis.__aregolandWs = { readyState: 1, send: (s) => frames.push(JSON.parse(s)) };
  outbox.resetGuardianRelayOnlineState();
  await outbox.flushGuardianRelayOutbox({ anyGuardianBack: true });
  return frames.filter((f) => f.type === "guardian_relay");
}

// 1
asMia(BROKEN);
const recipients = krypto.guardianRecipients();
buehne(recipients.length === 2, "two guardian devices known to the child");
const out = await krypto.sealForRecipients(recipients, { t: "probe" });
ok(out.sealed.length === 1 && out.failed.length === 1 && out.failed[0] === TABLET.deviceId,
  "1 sealForRecipients names the device it could not seal for");

// 2
ok(outbox.enqueueGuardianRelay({ t: "space_join_request", space_id: "haus-1", space_name: "Haus", sealed: "s" }) === true, "2 the request lies in the queue");
const first = await flush();
const entry = () => outbox.loadGuardianRelays()[0];
ok(first.length === 0, "2 nothing goes out while one guardian device has no envelope (never half a set)");
ok(JSON.stringify(entry()?.unsealedFor) === JSON.stringify([TABLET.deviceId]), "2 the entry names the device it could not reach");
ok(outbox.guardianRelayWaiting(entry().relayId)?.unsealed === 1, "2 guardianRelayWaiting reports one device without an envelope");

// 3
setTablet(TABLET.publicKeyJwk);
const second = await flush();
ok(second.length === 1 && second[0].sealed.length === 2, "3 with a usable key the next flush reaches both devices");
ok(entry()?.unsealedFor === undefined, "3 the name is cleared once every device has its envelope");
ok(outbox.guardianRelayWaiting(entry().relayId)?.unsealed === 0, "3 guardianRelayWaiting reports none missing");

// 4
asMia(BROKEN);
ok(await outbox.enqueueSealedGuardianRelay(
  { t: "contact_scan_request", from_device_id: "fremd-1" },
  { t: "contact_scan_request", from_device_id: "fremd-1", from_display_name: "Fremd" },
) === true, "4 the sealed request lies in the queue (as an open stub)");
ok(JSON.stringify(entry()?.unsealedFor) === JSON.stringify([TABLET.deviceId]), "4 the sealed path names the device too");

console.log(`\nguardian-relay-unsealed: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
