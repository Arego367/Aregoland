// 2943bn (audit D11) / 3006a — the `delivery_at` binding of a guardian
// delivery and its ack (src/app/lib/guardian-delivery-outbox.ts).
//
// Before D11 the guardian cleared a held delivery on any signed ack whose
// timestamp (the CHILD's clock) was not older than the held package — an ack
// for an OLDER package of the same key cleared a NEWER one, and the child's
// clock was compared with the guardian's. Now the package carries the
// guardian's own `createdAt` as `delivery_at`, the child signs it into its ack,
// and the guardian clears only the package with exactly that stamp.
//
// Checks:
//   1) the signed string: with a stamp it is bound in („…|<stamp>"), without
//      one it is the old legacy string (older guardians keep working)
//   2) `sendGuardianDelivery` stamps the outgoing package with the held
//      delivery's `createdAt`
//   3) `sendGuardianDeliveryAck` (child) carries a valid stamp and signs it
//      in; a malformed stamp is dropped (legacy form)
//   4) an ack for the OLDER package of the same key clears nothing — even
//      though its timestamp is newer than the held package
//   5) the stamp cannot be stripped: a stamped signature sent without
//      `delivery_at` fails the signature check and clears nothing
//   6) the ack for exactly this package clears it
//   7) legacy unstamped ack: older than the held package → replay, kept;
//      newer → cleared (the old comparison stays for old children)
//   8) 4351b: the outbox travels to the guardian's own devices — a SISTER
//      takes the package in, sends it verbatim with `via` = itself, the child
//      acks the signer AND `via` (only when `via` is one of its guardians),
//      the sister's ack clears it there; an older package never replaces a
//      newer one, a sister's end removes exactly that package
//      Counter-probes (measured by hand, each reverted — this run's mutant
//      slot holds another bolt): no `via` on a sister's package → 20, 22 red;
//      the ack to `via` without the guardian check → 21 red.
//
// Run:  npx tsx tests/guardian-delivery-stamp-binding.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

// Every frame any relay socket sends (join frames left out).
const frames = [];
class FakeWebSocket {
  constructor() {
    this.readyState = 0;
    setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0);
  }
  send(text) {
    const m = JSON.parse(text);
    if (m.type === "join") { this.room = m.roomId; return; }
    // 4351b: which inbox the frame went to (non-enumerable, so the frame stays as sent).
    Object.defineProperty(m, "_to", { value: this.room, enumerable: false });
    frames.push(m);
  }
  close() { this.readyState = 3; this.onclose?.(); }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair, signData } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const outbox = await import("../src/app/lib/guardian-delivery-outbox.ts");
const {
  sendGuardianDelivery, sendGuardianDeliveryAck, handleGuardianDeliveryAck, guardianDeliveryAckSignedData,
  loadGuardianDeliveries, settingDeliveryKey,
} = outbox;

let passed = 0;
let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n} - ${label}`); }
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeIdentity(name) {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}
const guardian = await makeIdentity("Parent");
const child = await makeIdentity("Kid");
store.set("aregoland_identity", JSON.stringify(guardian));

const KEY = settingDeliveryKey("quiet_hours");
const held = () => loadGuardianDeliveries().find((i) => i.childId === child.deviceId && i.key === KEY);
const pkg = (v) => ({ type: "child_setting_update", kategorie: "quiet_hours", value: v });

/** A child ack built by hand (what an old or a forged child could send). */
async function ackFrame({ timestamp = new Date().toISOString(), signStamp = "", sendStamp } = {}) {
  const signature = await signData(getSigningKey(child), guardianDeliveryAckSignedData(child.deviceId, KEY, timestamp, signStamp));
  return {
    type: "guardian_delivery_ack", child_id: child.deviceId, key: KEY,
    child_public_key_jwk: child.publicKeyJwk, signature, timestamp,
    ...(sendStamp !== undefined ? { delivery_at: sendStamp } : {}),
  };
}

console.log("── 1) the signed string ──");
const legacy = guardianDeliveryAckSignedData("c", "k", "t", "");
const bound = guardianDeliveryAckSignedData("c", "k", "t", "123");
ok("no stamp → legacy string unchanged", bound !== legacy && legacy.endsWith("kt") && !legacy.includes("|"));
ok("stamp → bound in at the end", bound === legacy + "|123");

console.log("── 2) the package carries its stamp ──");
frames.length = 0;
sendGuardianDelivery(child.deviceId, KEY, pkg("A"));
await sleep(20);
const pkgA = held();
const sentA = frames.find((f) => f.type === "child_setting_update" && f.value === "A");
ok("package A held", !!pkgA);
ok("outgoing package A carries delivery_at = its createdAt", sentA?.delivery_at === String(pkgA?.createdAt));
ok("the held message itself is not rewritten", !("delivery_at" in (pkgA?.message ?? {})));

console.log("── 3) the child signs the stamp in ──");
frames.length = 0;
await sendGuardianDeliveryAck(child, guardian.deviceId, KEY, sentA?.delivery_at);
await sleep(20);
const ackA = frames.find((f) => f.type === "guardian_delivery_ack");
ok("child ack carries delivery_at", ackA?.delivery_at === sentA?.delivery_at);
frames.length = 0;
await sendGuardianDeliveryAck(child, guardian.deviceId, KEY, "12ab");
await sleep(20);
const ackBad = frames.find((f) => f.type === "guardian_delivery_ack");
ok("malformed stamp is dropped from the ack", !!ackBad && !("delivery_at" in ackBad));

console.log("── 4) an ack for the older package clears nothing ──");
await sleep(5);
sendGuardianDelivery(child.deviceId, KEY, pkg("B"));
await sleep(5);
const pkgB = held();
ok("package B replaced A under the same key", pkgB && pkgB.createdAt > pkgA.createdAt && pkgB.message.value === "B");
// ackA was signed AFTER A was made, its timestamp may even be newer than B.
const lateAckA = await ackFrame({ timestamp: new Date(Date.now() + 60_000).toISOString(), signStamp: String(pkgA.createdAt), sendStamp: String(pkgA.createdAt) });
await handleGuardianDeliveryAck(lateAckA);
ok("stamped ack for A (newer timestamp) does NOT clear B", held()?.createdAt === pkgB.createdAt);

console.log("── 5) the stamp cannot be stripped ──");
const stripped = await ackFrame({ timestamp: new Date(Date.now() + 60_000).toISOString(), signStamp: String(pkgA.createdAt) });
await handleGuardianDeliveryAck(stripped);
ok("stamp signed but removed from the frame → bad signature, B stays", held()?.createdAt === pkgB.createdAt);
const swapped = await ackFrame({ signStamp: String(pkgA.createdAt), sendStamp: String(pkgB.createdAt) });
await handleGuardianDeliveryAck(swapped);
ok("stamp swapped to B's after signing → bad signature, B stays", held()?.createdAt === pkgB.createdAt);

console.log("── 6) the ack for this package clears it ──");
await handleGuardianDeliveryAck(await ackFrame({ signStamp: String(pkgB.createdAt), sendStamp: String(pkgB.createdAt) }));
ok("stamped ack for B clears B", held() === undefined);

console.log("── 7) legacy unstamped ack ──");
sendGuardianDelivery(child.deviceId, KEY, pkg("C"));
const pkgC = held();
await handleGuardianDeliveryAck(await ackFrame({ timestamp: new Date(pkgC.createdAt - 60_000).toISOString() }));
ok("unstamped ack older than the package → replay, kept", held()?.createdAt === pkgC.createdAt);
await handleGuardianDeliveryAck(await ackFrame({ timestamp: new Date(pkgC.createdAt + 1000).toISOString() }));
ok("unstamped ack newer than the package → cleared", held() === undefined);

console.log("── 8) 4351b: a sister device of the guardian delivers ──");
{
  const sister = await makeIdentity("Parent PC");
  const KEY2 = settingDeliveryKey("lang/x");
  const signed = { type: "child_setting_update", kategorie: "lang", value: "de", parent_id: guardian.deviceId };
  store.set("aregoland_identity", JSON.stringify(guardian));
  sendGuardianDelivery(child.deviceId, KEY2, signed);
  await sleep(20);
  const copy = loadGuardianDeliveries().find((i) => i.key === KEY2);
  ok("the guardian's phone holds the package", !!copy);
  // The phone goes off; the sister gets the entry over the device sync.
  store.delete("aregoland_pending_guardian_deliveries");
  store.set("aregoland_identity", JSON.stringify(sister));
  ok("the sister takes the travelled package in", outbox.adoptSiblingGuardianDelivery(copy) === true);
  ok("the same package again changes nothing", outbox.adoptSiblingGuardianDelivery(copy) === false);
  ok("an older package of the same thing does not replace it",
    outbox.adoptSiblingGuardianDelivery({ ...copy, createdAt: copy.createdAt - 1, message: { ...signed, value: "old" } }) === false
    && loadGuardianDeliveries().find((i) => i.key === KEY2)?.message.value === "de");
  frames.length = 0;
  await outbox.flushGuardianDeliveries(child.deviceId);
  await sleep(20);
  const out = frames.find((f) => f.type === "child_setting_update" && f.kategorie === "lang");
  ok("the sister sends the package to the child's inbox", out?._to === `inbox:${child.deviceId}`);
  ok("verbatim, stamped with the package's own createdAt, with via = the sister",
    out?.parent_id === guardian.deviceId && out?.delivery_at === String(copy.createdAt) && out?.via === sister.deviceId);

  // The child acks. `via` unknown to it → only the signer gets the ack.
  store.set("aregoland_identity", JSON.stringify({ ...child, guardians: [guardian.deviceId] }));
  frames.length = 0;
  await sendGuardianDeliveryAck(child, guardian.deviceId, KEY2, out.delivery_at, out.via);
  await sleep(20);
  ok("via that is no guardian device of the child gets no ack",
    frames.filter((f) => f.type === "guardian_delivery_ack").map((f) => f._to).join(",") === `inbox:${guardian.deviceId}`);
  store.set("aregoland_identity", JSON.stringify({ ...child, guardians: [guardian.deviceId, sister.deviceId] }));
  frames.length = 0;
  await sendGuardianDeliveryAck(child, guardian.deviceId, KEY2, out.delivery_at, out.via);
  await sleep(20);
  const acks = frames.filter((f) => f.type === "guardian_delivery_ack");
  ok("via that is a guardian device gets the same ack too",
    acks.map((f) => f._to).sort().join(",") === [`inbox:${guardian.deviceId}`, `inbox:${sister.deviceId}`].sort().join(","));
  store.set("aregoland_identity", JSON.stringify(sister));
  await handleGuardianDeliveryAck(acks[0]);
  ok("the sister's ack clears the package there", !loadGuardianDeliveries().some((i) => i.key === KEY2));

  // A sister's end removes exactly that package, also with a slash in its key.
  ok("the sister takes it back (fresh)", outbox.adoptSiblingGuardianDelivery(copy) === true);
  ok("the end of an older package removes nothing",
    outbox.forgetSiblingGuardianDelivery(`${child.deviceId}/${KEY2}/${copy.createdAt - 1}`) === false && loadGuardianDeliveries().some((i) => i.key === KEY2));
  ok("the pot id names child, key and createdAt", outbox.guardianDeliveryPotId(copy) === `${child.deviceId}/${KEY2}/${copy.createdAt}`);
  ok("the end of this package removes it", outbox.forgetSiblingGuardianDelivery(outbox.guardianDeliveryPotId(copy)) === true
    && !loadGuardianDeliveries().some((i) => i.key === KEY2));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
