// 2943 (C HIGH 4, G MED 8) — the identity binding of the REAL SignalStore,
// measured with real libsignal (@privacyresearch/libsignal-protocol-typescript)
// on real key material, not on the pure trust rule alone
// (signal-identity-trust.smoke.mjs covers that rule).
//
// What it holds down:
//   1. A forged PreKey message from a third party (Mallory), decrypted under the
//      address of a peer (Alice) for whom Bob has NO session, is refused:
//        a) Alice's account-verified bundle is known → Mallory's identity key
//           is not the bundle key;
//        b) no bundle, no stored key, no first-use grant → no blind first use.
//      In both cases nothing is stored: no identity key, no session record.
//   2. Alice herself still works afterwards: her PreKey message is accepted,
//      Bob answers, Alice reads the answer.
//   3. A first-use grant names one peer: Mallory under Carol's address is not
//      admitted by a grant for Alice.
//   4. The re-anchor (p2p-manager `reanchorSignal`) drops the dead session
//      record, and a channel that already carried Signal is rebuilt — it never
//      keeps `signalProven` while falling back to ECDH.
//
// Runs as:  npx tsx tests/signal-prekey-forgery.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

// IndexedDB stand-in, keyed by database + object store + key.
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
          const tx = { objectStore: (n) => makeStore(n ?? storeName) };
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
const signalRow = (store, key) => idbRows.get(idbKey("aregoland-signal", store, key));

const { KeyHelper, SessionBuilder, SessionCipher, SignalProtocolAddress } =
  await import("@privacyresearch/libsignal-protocol-typescript");
const { SignalStore } = await import("../src/app/lib/signal/signal-store.ts");
const { storeLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { createMemoryStore } = await import("../src/app/lib/signal/test-helpers.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString("base64");
const enc = (s) => new TextEncoder().encode(s).buffer;
const dec = (b) => new TextDecoder().decode(b);

/** A sender with an in-memory libsignal store (only Bob's store is under test). */
async function makeSender(name) {
  const store = createMemoryStore();
  store._identity = await KeyHelper.generateIdentityKeyPair();
  store._regId = KeyHelper.generateRegistrationId();
  return { name, store };
}

// ── Bob: the REAL SignalStore ───────────────────────────────────────────────
const BOB = "AC-BOB-0000000000000000";
const ALICE = "AC-ALICE-00000000000000";
const CAROL = "AC-CAROL-00000000000000";
const bob = new SignalStore();
const bobIdentity = await KeyHelper.generateIdentityKeyPair();
const bobRegId = KeyHelper.generateRegistrationId();
await bob.init(bobIdentity, bobRegId);
const bobSpk = await KeyHelper.generateSignedPreKey(bobIdentity, 7);
await bob.storeSignedPreKey(7, bobSpk.keyPair);
const bobDevice = {
  identityKey: bobIdentity.pubKey,
  registrationId: bobRegId,
  signedPreKey: { keyId: 7, publicKey: bobSpk.keyPair.pubKey, signature: bobSpk.signature },
};

const alice = await makeSender("alice");
const mallory = await makeSender("mallory");

/** `from` builds a session to Bob from Bob's bundle and encrypts one message. */
async function firstMessage(from, text) {
  const addr = new SignalProtocolAddress(BOB, 1);
  await new SessionBuilder(from.store, addr).processPreKey(bobDevice);
  const msg = await new SessionCipher(from.store, addr).encrypt(enc(text));
  return msg;
}
/** Bob decrypts a PreKey message under the CLAIMED sender address. */
async function bobReads(claimed, msg) {
  try {
    const plain = await new SessionCipher(bob, new SignalProtocolAddress(claimed, 1))
      .decryptPreKeyWhisperMessage(msg.body, "binary");
    return { ok: true, text: dec(plain) };
  } catch (e) {
    return { ok: false, err: String(e?.message ?? e) };
  }
}

// ── 1a. Alice's verified bundle is known, no session: Mallory forges ───────
await storeLearnedBundle(ALICE, { v: 1, deviceId: ALICE, signalIdentityKey: b64(alice.store._identity.pubKey) });
const forged = await firstMessage(mallory, "ich bin Alice");
ok(forged.type === 3, "Vorbedingung: Mallory's message is a real PreKey message");
const r1 = await bobReads(ALICE, forged);
ok(!r1.ok, `1a forged PreKey under Alice's address is refused (${r1.err ?? r1.text})`);
ok(signalRow("identitykeys", `${ALICE}.1`) === undefined, "1a …no identity key stored for Alice");
ok(signalRow("sessions", `${ALICE}.1`) === undefined, "1a …and no session record for Alice");

// ── 1b. Carol: no bundle, no stored key, no grant ──────────────────────────
const forged2 = await firstMessage(mallory, "ich bin Carol");
const r2 = await bobReads(CAROL, forged2);
ok(!r2.ok, `1b no bundle and no grant: no blind first use (${r2.err ?? r2.text})`);
ok(signalRow("identitykeys", `${CAROL}.1`) === undefined && signalRow("sessions", `${CAROL}.1`) === undefined,
  "1b …nothing stored for Carol");

// ── 3. A grant for Alice does not admit Mallory under Carol ────────────────
bob.allowFirstUseFor(ALICE);
const forged3 = await firstMessage(mallory, "ich bin Carol, mit Alices Freigabe");
const r3 = await bobReads(CAROL, forged3);
ok(!r3.ok, "3 a first-use grant for Alice does not admit a key under Carol's address");
// …and a grant never overrides a verified bundle (Alice's bundle stands).
const forged4 = await firstMessage(mallory, "ich bin Alice, mit Freigabe");
const r4 = await bobReads(ALICE, forged4);
ok(!r4.ok, "3 a first-use grant does not override Alice's verified bundle");

// ── 2. The real Alice still works afterwards ───────────────────────────────
const real = await firstMessage(alice, "hallo Bob");
const r5 = await bobReads(ALICE, real);
ok(r5.ok && r5.text === "hallo Bob", `2 Alice's own PreKey message is accepted (${r5.err ?? r5.text})`);
ok(b64(signalRow("identitykeys", `${ALICE}.1`) ?? new ArrayBuffer(0)) === b64(alice.store._identity.pubKey),
  "2 …and Alice's (not Mallory's) identity key is stored");
const reply = await new SessionCipher(bob, new SignalProtocolAddress(ALICE, 1)).encrypt(enc("hallo Alice"));
let aliceRead = null;
try {
  const p = reply.type === 3
    ? await new SessionCipher(alice.store, new SignalProtocolAddress(BOB, 1)).decryptPreKeyWhisperMessage(reply.body, "binary")
    : await new SessionCipher(alice.store, new SignalProtocolAddress(BOB, 1)).decryptWhisperMessage(reply.body, "binary");
  aliceRead = dec(p);
} catch (e) { aliceRead = `FEHLER ${e?.message}`; }
ok(aliceRead === "hallo Alice", `2 Bob's answer reaches Alice (${aliceRead})`);
// A later forgery against the now-existing session is refused as well.
const forged5 = await firstMessage(mallory, "noch einmal Alice");
const r6 = await bobReads(ALICE, forged5);
ok(!r6.ok, "2 a forgery after the session exists is refused too");
const again = await new SessionCipher(alice.store, new SignalProtocolAddress(BOB, 1)).encrypt(enc("immer noch ich"));
let r7;
try {
  const c = new SessionCipher(bob, new SignalProtocolAddress(ALICE, 1));
  const p = again.type === 3 ? await c.decryptPreKeyWhisperMessage(again.body, "binary") : await c.decryptWhisperMessage(again.body, "binary");
  r7 = dec(p);
} catch (e) { r7 = `FEHLER ${e?.message}`; }
ok(r7 === "immer noch ich", `2 …and Alice's session survives it (${r7})`);

// ── 4. Re-anchor in the real P2PManager ────────────────────────────────────
{
  const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
  const ICH = "AC-ICH-00000000000000000";
  const PEER = "AC-PEER-0000000000000000";
  const RAUM = [ICH, PEER].sort().join(":");
  const removed = [];
  const makeConn = (proven) => ({
    roomId: RAUM, pc: { close() {} }, sessionKey: {}, signalSession: { alt: true }, signalProven: proven,
    status: "connected", isInitiator: false,
    channel: { readyState: "open", bufferedAmount: 0, send() {}, close() {}, addEventListener() {}, removeEventListener() {} },
  });
  const m = new P2PManager();
  m.signalStore = { removeSession: async (n) => { removed.push(n); }, allowFirstUseFor() {} };
  const renegotiated = [];
  m.scheduleRenegotiate = (c) => renegotiated.push(c.roomId);

  const proven = makeConn(true);
  m.conns.set(RAUM, proven);
  const a = await m.reanchorSignal(proven, PEER);
  ok(a === "rebuilt", `4a a channel that carried Signal is rebuilt (${a})`);
  ok(proven.signalSession === null && proven.signalProven === undefined && proven.channel === null,
    "4a …the old session is gone and the fresh channel starts unproven (no ECDH on a proven channel)");
  ok(renegotiated.includes(RAUM), "4a …and a renegotiation is scheduled");
  ok(removed.includes(PEER), "4a the dead session record is dropped from the store");

  const open = makeConn(undefined);
  const b = await m.reanchorSignal(open, PEER);
  ok(b === "kept" && open.signalSession === null && open.channel !== null,
    `4b an unproven channel stays; the session is re-derived (${b})`);

  // The real store drops the record of a re-keyed peer.
  await bob.removeSession(ALICE);
  ok(signalRow("sessions", `${ALICE}.1`) === undefined, "4c SignalStore.removeSession drops the session record");
  const { hasSignalSession } = await import("../src/app/lib/signal/session-manager.ts");
  ok((await hasSignalSession(bob, ALICE)) === false, "4c …so ensureSignalSessionLoaded cannot revive it");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
