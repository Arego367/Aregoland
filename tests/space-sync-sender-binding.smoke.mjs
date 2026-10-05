// 2945 — the sender of a house envelope is bound to the identity key it opens
// a session with.
//
// THE FINDING. `decryptSpaceSync` picks the libsignal session by the
// `sender_device_id` the ENVELOPE names, and a first-contact message (type 3,
// PreKeyWhisperMessage) builds a new session for exactly that address.
// libsignal-protocol-typescript 0.0.16 calls `isTrustedIdentity` on that path
// without `await` (always truthy), so nothing refused a foreign identity key:
// any member holding our bundle could open a session "as the founder" — and
// every consumer of the envelope sender (admission, room rights, relay, wake,
// AL-ID, member-seen) believed it.
//
// WHAT IS MEASURED (real libsignal material, no dummies):
//   1. Parser: the identity key read out of a real type-3 message is the
//      sender's own identity public key; garbage gives null.
//   2. No learned bundle for the claimed sender → no first contact.
//   3. With the sender's self-certifying bundle learned, its message opens.
//   4. An attacker with its OWN identity naming the founder as sender is
//      refused — and the founder's real session still works afterwards.
//
// Runs as:  npx tsx tests/space-sync-sender-binding.smoke.mjs

// ── Browser globals (set before the imports) ────────────────────────────────
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

// IndexedDB stand-in keyed by database + store + key (two databases run side
// by side: the peer bundles and the receiver's signal store).
const idbRows = new Map();
const SEP = String.fromCharCode(0);
const idbKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const makeStore = (storeName) => ({
        put: (value, key) => { idbRows.set(idbKey(dbName, storeName, key), value); return {}; },
        get: (key) => {
          const r = {};
          queueMicrotask(() => { r.result = idbRows.get(idbKey(dbName, storeName, key)); r.onsuccess?.(); });
          return r;
        },
        delete: (key) => { idbRows.delete(idbKey(dbName, storeName, key)); return {}; },
      });
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: (storeName) => makeStore(storeName),
        transaction: (storeName) => {
          const tx = { objectStore: () => makeStore(storeName) };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const { decryptSpaceSync } = await import("../src/app/lib/space-sync-crypto.ts");
const { initializeSignal } = await import("../src/app/lib/signal/index.ts");
const { preKeyMessageIdentityKey } = await import("../src/app/lib/signal/session-manager.ts");
const { verifyAndStoreLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { canonicalBundleString } = await import("../src/app/lib/signal/key-manager.ts");
const { deriveDeviceIdFromJwk, signData, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { KeyHelper, SessionBuilder, SessionCipher, SignalProtocolAddress } =
  await import("@privacyresearch/libsignal-protocol-typescript");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString("base64");
const SPACE = "space-2945";
const ME = "receiver-device";

/** In-memory libsignal store for a SENDER (kept out of the receiver's IndexedDB). */
class MemStore {
  constructor(identityKeyPair, registrationId) {
    this.kp = identityKeyPair; this.reg = registrationId; this.rows = new Map();
  }
  async getIdentityKeyPair() { return this.kp; }
  async getLocalRegistrationId() { return this.reg; }
  async isTrustedIdentity() { return true; }
  async saveIdentity(id, key) { this.rows.set(`id:${id}`, key); return false; }
  async loadPreKey(id) { return this.rows.get(`pk:${id}`); }
  async storePreKey(id, kp) { this.rows.set(`pk:${id}`, kp); }
  async removePreKey(id) { this.rows.delete(`pk:${id}`); }
  async loadSignedPreKey(id) { return this.rows.get(`spk:${id}`); }
  async storeSignedPreKey(id, kp) { this.rows.set(`spk:${id}`, kp); }
  async removeSignedPreKey(id) { this.rows.delete(`spk:${id}`); }
  async loadSession(a) { return this.rows.get(`s:${a}`); }
  async storeSession(a, r) { this.rows.set(`s:${a}`, r); }
}

/** Account key + libsignal identity + signed bundle, like a real member. */
async function makeMember() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  const identityKeyPair = await KeyHelper.generateIdentityKeyPair();
  const registrationId = KeyHelper.generateRegistrationId();
  const signedPreKey = await KeyHelper.generateSignedPreKey(identityKeyPair, 1);
  const unsigned = {
    v: 1, deviceId,
    signalIdentityKey: b64(identityKeyPair.pubKey),
    registrationId, signedPreKeyId: 1,
    signedPreKey: b64(signedPreKey.keyPair.pubKey),
    signedPreKeySignature: b64(signedPreKey.signature),
  };
  const accountSig = await signData({ privateKeyJwk }, canonicalBundleString(unsigned));
  return { deviceId, publicKeyJwk, identityKeyPair, bundle: { ...unsigned, accountSig }, store: new MemStore(identityKeyPair, registrationId) };
}

// The receiver: the real app path (`initializeSignal`), plus a signed pre-key
// the senders build their X3DH against.
const me = await initializeSignal();
const mySpk = await KeyHelper.generateSignedPreKey(me.identityKeyPair, 7);
await me.store.storeSignedPreKey(7, mySpk.keyPair);
const myDevice = {
  identityKey: me.identityKeyPair.pubKey,
  registrationId: me.registrationId,
  signedPreKey: { keyId: 7, publicKey: mySpk.keyPair.pubKey, signature: mySpk.signature },
};

/** A sender seals one house message to the receiver (type 3 until we answer). */
async function sealFrom(sender, claimedId, payload) {
  const addr = new SignalProtocolAddress(ME, 1);
  if (!sender.built) { await new SessionBuilder(sender.store, addr).processPreKey(myDevice); sender.built = true; }
  const msg = await new SessionCipher(sender.store, addr).encrypt(new TextEncoder().encode(JSON.stringify(payload)).buffer);
  return { v: 1, sender_device_id: claimedId, signal_message: { type: msg.type, body: msg.body } };
}

const founder = await makeMember();
const attacker = await makeMember();

// ── 1. Parser ───────────────────────────────────────────────────────────────
{
  const env = await sealFrom(founder, founder.deviceId, { space_id: SPACE, n: 0 });
  ok(env.signal_message.type === 3, "a first message is a PreKeyWhisperMessage (type 3)");
  const key = preKeyMessageIdentityKey(env.signal_message.body);
  ok(!!key && b64(key) === founder.bundle.signalIdentityKey, "parser: the identity key in the message is the sender's own");
  ok(preKeyMessageIdentityKey("\x33\xff\xff") === null, "parser: a truncated message gives null");
  ok(preKeyMessageIdentityKey("") === null, "parser: an empty body gives null");

  // ── 2. No learned bundle → no first contact ───────────────────────────────
  const res = await decryptSpaceSync(env, ME);
  ok(res === null, "without a learned bundle for the claimed sender the first contact is refused");
}

// ── 3. Learned bundle → the genuine sender gets through ─────────────────────
const learned = await verifyAndStoreLearnedBundle(founder.deviceId, founder.publicKeyJwk, founder.bundle);
ok(!!learned, "the founder's self-certifying bundle is learned");
{
  const env = await sealFrom(founder, founder.deviceId, { space_id: SPACE, n: 1 });
  const res = await decryptSpaceSync(env, ME);
  ok(res?.space_id === SPACE && res?.n === 1, "with the learned bundle the founder's message opens");
}

// ── 4. The attack: own identity, founder's name ─────────────────────────────
{
  const env = await sealFrom(attacker, founder.deviceId, { space_id: SPACE, forged: true });
  ok(env.signal_message.type === 3, "the attacker's message is a first contact as well");
  const res = await decryptSpaceSync(env, ME);
  ok(res === null, "an attacker naming the founder as sender is refused (identity key does not match the bundle)");
  const after = await sealFrom(founder, founder.deviceId, { space_id: SPACE, n: 2 });
  const res2 = await decryptSpaceSync(after, ME);
  ok(res2?.n === 2, "and the founder's real session still opens afterwards (nothing was replaced)");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
