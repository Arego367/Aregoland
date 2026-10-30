// 3356b — the child's refusal receipt ends the guardian's resend loop.
//
// The diagnose reports of 17.10. (support-intake #15/#17/#20/#22): the guardian
// device resent the same five kinds every 1-4 minutes for good, and the child
// refused them on every start — `child_contact_approved not_my_guardian`,
// `child_settings_update refused no-signature`, `apply_null`. A refusal went
// back as nothing: no ack, so the outbox (src/app/lib/guardian-delivery-
// outbox.ts) kept the package and sent it again on every pull and tick.
//
// Now a refusal that can never succeed on that package goes back signed
// (`guardian_delivery_refused`), the guardian ends the trying and KEEPS the
// entry: its row shows 0.1.68's X with „Erneut senden" (0.1.88).
//
// WHAT IS DRIVEN: the real child handlers (`createChildActionHandlers`) and the
// real guardian outbox, with real keys and signatures; each world (guardian
// device, child device) has its own storage, swapped in and out.
//
//   1) not_my_guardian, round trip: Papa's unproven PC sends a signed contact
//      yes → the child refuses → the receipt reaches the PC → the entry is
//      refused, nothing is resent, the row reads it as refused, not waiting
//   2) the child does not answer before its guardian state is confirmed, nor
//      a frame whose own signature does not hold, nor an unsigned frame
//      naming a stranger's device as its guardian (3384d)
//   3) unsigned setting, round trip → refused; „Erneut senden" takes it out
//      and marks the device for a fresh, signed re-delivery
//   4) unreadable: a genuine setting sealed to another key → `unreadable`
//   5) the guardian decides: an `unsigned` receipt for a SIGNED package, a
//      wrong stamp, a reason changed after signing, a foreign key — all
//      leave the delivery trying
//   6) „Erneut senden" on a refused yes: tried again under a fresh stamp, and
//      an unsigned yes of this device is signed now
//   7) a newer state of the same thing replaces the refused one
//   8) 4133: the PROFILE sealed to a key the child does not hold — refused as
//      `unreadable` (it dropped it silently before, and the guardian resent
//      the same bytes for days: Mia showed only her AL-ID); the guardian takes
//      it, and „Erneut senden" rebuilds it sealed anew
//
// Runs as:  npx tsx tests/guardian-refusal-receipt.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => "" });
// Every frame any relay socket sends (join frames left out).
const frames = [];
globalThis.WebSocket = class FakeWebSocket {
  constructor() { this.readyState = 1; setTimeout(() => this.onopen?.(), 0); }
  send(text) { const m = JSON.parse(String(text)); if (m.type !== "join") frames.push(m); }
  close() { this.readyState = 3; }
};
Object.assign(globalThis.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("ok:", msg); } else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { attestedAccount } = await import("./harness/attested-roster.mjs");
const { addGuardianAnchor } = await import("../src/app/lib/guardian-anchors.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { loadIdentity, getSigningKey } = await import("../src/app/auth/identity.ts");
const { signData, verifyAnyIdentitySignature, generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const signing = await import("../src/app/lib/guardian-grant-signing.ts");
const { encryptGuardianSettingPayload } = await import("../src/app/lib/guardian-settings-crypto.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
const outbox = await import("../src/app/lib/guardian-delivery-outbox.ts");
const { hasChildSettingsResend, flushChildSettingsResend } = await import("../src/app/lib/child-settings-resend.ts");
const { storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const {
  sendGuardianDelivery, flushGuardianDeliveries, handleGuardianDeliveryRefusal, resendRefusedGuardianDelivery,
  guardianDeliveryRefusalSignedData, loadGuardianDeliveries, hasGuardianDeliveries, waitingDeliveryKeys,
  refusedDeliveryKeys, heldDeliveryKeys, contactDeliveryKey, settingDeliveryKey, refuseGuardianDelivery,
  childProfileDeliveryKey,
} = outbox;

async function geraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const papa = await attestedAccount(); // clears the store — before both worlds
const PAPA_HANDY = { ...papa.main, displayName: "Papa", keyType: "jwk" };
const PAPA_PC = { ...papa.second, displayName: "Papa", keyType: "jwk" };
const FREMD = await geraet("Fremd");
const MIA = await geraet("Mia");

// ── two worlds, one storage swapped ─────────────────────────────────────────
const worlds = new Map();
function enter(name) {
  for (const [k, v] of worlds.get(name)) store.set(k, v);
}
function leave(name) {
  worlds.set(name, new Map(store));
  store.clear();
}
/** Papa's device world: only its identity — the outbox fills it. */
function makeGuardianWorld(name, who) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...who }));
  // Mia is his linked child — without her the re-delivery marker falls at once.
  store.set("aregoland_linked_children", JSON.stringify([{ childId: MIA.deviceId, displayName: "Mia", fskLevel: 6 }]));
  leave(name);
}
/** Mia's device: under 12, the linking device anchored; `confirmed` = the server said yes. */
function makeChildWorld(name, { confirmed = true } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    ...MIA, is_child: true, guardians: [PAPA_HANDY.deviceId], guardian_confirmed: confirmed,
  }));
  saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  buehne(addGuardianAnchor(PAPA_HANDY.deviceId), "the linking device is anchored");
  leave(name);
}
const handler = () => createChildActionHandlers({
  identity: loadIdentity(), manager: { ensureFreshConnection() {} }, updateContactStatus: () => {}, setContactsVersion: () => {}, setChatListVersion: () => {},
});
let tick = Date.UTC(2026, 9, 17, 10, 0, 0);
const stamp = () => new Date(tick += 1000).toISOString();
const sign = (signer, data) => signData(getSigningKey(signer), data);
async function framesOf(type, pred = () => true, wait = 400) {
  for (let i = 0; i < wait / 10; i++) {
    const hit = frames.filter((f) => f.type === type && pred(f));
    if (hit.length) return hit;
    await sleep(10);
  }
  return frames.filter((f) => f.type === type && pred(f));
}

/** Guardian world: hold + send one package; returns the outgoing (stamped) frame. */
async function guardianSends(world, key, message) {
  enter(world);
  frames.length = 0;
  sendGuardianDelivery(MIA.deviceId, key, message);
  const [out] = await framesOf(message.type);
  leave(world);
  return out;
}

// ── 1) not_my_guardian, round trip ──────────────────────────────────────────
makeGuardianWorld("pc", PAPA_PC);
makeChildWorld("mia");
const KONTAKT = "kontakt0000001";
const CKEY = contactDeliveryKey(KONTAKT);
let ts = stamp();
const yesFromPc = {
  type: "child_contact_approved", parent_id: PAPA_PC.deviceId, child_id: MIA.deviceId,
  contact_device_id: KONTAKT, timestamp: ts, parent_public_key_jwk: PAPA_PC.publicKeyJwk,
  signature: await sign(PAPA_PC, signing.contactApprovalSignedData(MIA.deviceId, KONTAKT, ts, "")),
};
const out1 = await guardianSends("pc", CKEY, yesFromPc);
buehne(!!out1?.delivery_at, "the PC's package leaves stamped");

enter("mia");
frames.length = 0;
await handler().applyApprovedContact(out1);
const [receipt1] = await framesOf("guardian_delivery_refused");
leave("mia");
ok(receipt1?.reason === "not_my_guardian" && receipt1.key === CKEY && receipt1.delivery_at === out1.delivery_at,
  "1a the child refuses the unproven PC's yes for good and says so, naming the package");

enter("pc");
ok(await handleGuardianDeliveryRefusal(receipt1), "1b the PC takes the signed receipt");
const held1 = loadGuardianDeliveries().find((i) => i.key === CKEY);
ok(!!held1 && typeof held1.refusedAt === "number", "1c the entry stays — marked refused, not removed (P16)");
ok(!hasGuardianDeliveries(), "1d the backoff driver has nothing left to try");
frames.length = 0;
await flushGuardianDeliveries();
await flushGuardianDeliveries(MIA.deviceId);
await sleep(30);
ok(!frames.some((f) => f.type === "child_contact_approved"), "1e neither the tick nor the child's pull sends it again");
ok(!waitingDeliveryKeys([MIA.deviceId], "").has(CKEY), "1f the row no longer reads „In Zustellung\"");
ok(refusedDeliveryKeys([MIA.deviceId], "").has(CKEY) && heldDeliveryKeys([MIA.deviceId]).has(CKEY),
  "1g … but „Nicht zugestellt\" — and an answered card stays standing");
leave("pc");

// ── 2) the child answers only when it can be sure ───────────────────────────
makeChildWorld("mia-unconfirmed", { confirmed: false });
enter("mia-unconfirmed");
frames.length = 0;
await handler().applyApprovedContact({ ...out1 });
ok((await framesOf("guardian_delivery_refused", () => true, 150)).length === 0,
  "2a guardian state not confirmed by the server → no receipt (it can still turn)");
leave("mia-unconfirmed");

makeChildWorld("mia2");
enter("mia2");
frames.length = 0;
const sent = await refuseGuardianDelivery(loadIdentity(), {
  guardianId: FREMD.deviceId, key: CKEY, deliveryAt: "123", reason: "not_my_guardian",
  proof: { jwk: PAPA_PC.publicKeyJwk, signature: yesFromPc.signature, signedData: "anything" },
});
ok(sent === false, "2b a frame whose key does not certify itself for the named id gets no answer");
const sent2 = await refuseGuardianDelivery(loadIdentity(), { guardianId: PAPA_PC.deviceId, key: CKEY, deliveryAt: undefined, reason: "unsigned" });
ok(sent2 === false, "2c an unstamped package (a guardian too old to read it) gets no receipt");
frames.length = 0;
const sent3 = await refuseGuardianDelivery(loadIdentity(), { guardianId: FREMD.deviceId, key: CKEY, deliveryAt: "123", reason: "unsigned" });
const sent4 = await refuseGuardianDelivery(loadIdentity(), { guardianId: FREMD.deviceId, key: CKEY, deliveryAt: "123", reason: "unreadable" });
ok(sent3 === false && sent4 === false && (await framesOf("guardian_delivery_refused", () => true, 150)).length === 0,
  "2d an unsigned frame naming a device that is none of my guardians gets no receipt (3384d)");
leave("mia2");

// ── 3) unsigned setting, round trip, and „Erneut senden" ────────────────────
makeGuardianWorld("handy", PAPA_HANDY);
makeChildWorld("mia3");
const SKEY = settingDeliveryKey("quiet_hours");
const unsignedSetting = { type: "child_settings_update", kategorie: "quiet_hours", guardian_id: PAPA_HANDY.deviceId, payload_encrypted: "alt" };
const out3 = await guardianSends("handy", SKEY, unsignedSetting);
enter("mia3");
frames.length = 0;
handler().handleChildSettingsUpdate(out3);
const [receipt3] = await framesOf("guardian_delivery_refused");
leave("mia3");
ok(receipt3?.reason === "unsigned" && receipt3.key === SKEY, "3a a setting without a signature is refused as `unsigned`");
enter("handy");
ok(await handleGuardianDeliveryRefusal(receipt3), "3b the guardian confirms it against what he holds and takes it");
ok(refusedDeliveryKeys([MIA.deviceId], "setting:").has(SKEY), "3c the row of that setting carries the X");
const n3 = await resendRefusedGuardianDelivery([MIA.deviceId], SKEY);
ok(n3 === 1 && !loadGuardianDeliveries().some((i) => i.key === SKEY) && hasChildSettingsResend(),
  "3d „Erneut senden\" takes the unusable package out and marks the device for a fresh, signed re-delivery");
leave("handy");

// ── 4) unreadable: genuine, but sealed to another key ───────────────────────
makeChildWorld("mia4");
enter("mia4");
frames.length = 0;
ts = stamp();
const cipher = await encryptGuardianSettingPayload(FREMD.deviceId, FREMD.publicKeyJwk, "22:00-07:00");
const sealedElsewhere = {
  type: "child_settings_update", kategorie: "quiet_hours", guardian_id: PAPA_HANDY.deviceId, timestamp: ts,
  payload_encrypted: cipher, guardian_public_key_jwk: PAPA_HANDY.publicKeyJwk, delivery_at: "4444",
  signature: await sign(PAPA_HANDY, signing.guardianSettingSignedData(MIA.deviceId, "quiet_hours", ts, signing.guardianSettingFskField(undefined), cipher)),
};
handler().handleChildSettingsUpdate(sealedElsewhere);
const [receipt4] = await framesOf("guardian_delivery_refused");
ok(receipt4?.reason === "unreadable" && receipt4.delivery_at === "4444", "4 a genuine setting this device cannot open is refused as `unreadable`");
leave("mia4");

// ── 5) the guardian decides ─────────────────────────────────────────────────
makeGuardianWorld("handy5", PAPA_HANDY);
ts = stamp();
const signedYes = {
  type: "child_contact_approved", parent_id: PAPA_HANDY.deviceId, child_id: MIA.deviceId,
  contact_device_id: KONTAKT, timestamp: ts, parent_public_key_jwk: PAPA_HANDY.publicKeyJwk,
  signature: await sign(PAPA_HANDY, signing.contactApprovalSignedData(MIA.deviceId, KONTAKT, ts, "")),
};
const out5 = await guardianSends("handy5", CKEY, signedYes);
/** A receipt built by hand — what a stripped, replayed or forged one looks like. */
async function receipt({ reason = "not_my_guardian", signReason = reason, at = out5.delivery_at, signer = MIA, idOf = MIA } = {}) {
  const timestamp = stamp();
  return {
    type: "guardian_delivery_refused", child_id: idOf.deviceId, key: CKEY, reason,
    child_public_key_jwk: signer.publicKeyJwk, timestamp, delivery_at: at,
    signature: await sign(signer, guardianDeliveryRefusalSignedData(idOf.deviceId, CKEY, timestamp, at, signReason)),
  };
}
enter("handy5");
const trying = () => { const i = loadGuardianDeliveries().find((x) => x.key === CKEY); return !!i && !i.refusedAt; };
ok(!(await handleGuardianDeliveryRefusal(await receipt({ reason: "unsigned" }))) && trying(),
  "5a `unsigned` for a package that IS signed (stripped on the way) → it keeps trying (836b/c)");
ok(!(await handleGuardianDeliveryRefusal(await receipt({ reason: "unreadable" }))) && trying(),
  "5b `unreadable` for a yes (only a setting is sealed) → it keeps trying");
ok(!(await handleGuardianDeliveryRefusal(await receipt({ at: "1" }))) && trying(),
  "5c a receipt for another package of the same key → it keeps trying");
ok(!(await handleGuardianDeliveryRefusal(await receipt({ reason: "not_my_guardian", signReason: "unsigned" }))) && trying(),
  "5d a reason changed after signing → bad signature, it keeps trying");
ok(!(await handleGuardianDeliveryRefusal(await receipt({ signer: FREMD }))) && trying(),
  "5e a stranger's key under the child's id → it keeps trying");
ok(await handleGuardianDeliveryRefusal(await receipt()) && !trying(), "5f the genuine receipt for exactly this package ends the trying");
leave("handy5");

// ── 6) „Erneut senden" on a refused yes ─────────────────────────────────────
enter("handy5");
const before = loadGuardianDeliveries().find((x) => x.key === CKEY);
frames.length = 0;
await sleep(2);
ok(await resendRefusedGuardianDelivery([MIA.deviceId], CKEY) === 1, "6a a person pressed: the refused yes is started again");
const after = loadGuardianDeliveries().find((x) => x.key === CKEY);
const [again] = await framesOf("child_contact_approved");
ok(after && !after.refusedAt && after.createdAt > before.createdAt && again?.delivery_at === String(after.createdAt),
  "6b … under a fresh stamp, trying again, and out on the wire");
leave("handy5");

makeGuardianWorld("handy6", PAPA_HANDY);
const oldYes = { type: "child_contact_approved", child_id: MIA.deviceId, contact_device_id: KONTAKT };
const out6 = await guardianSends("handy6", CKEY, oldYes);
makeChildWorld("mia6");
enter("mia6");
frames.length = 0;
await handler().applyApprovedContact(out6);
const [receipt6] = await framesOf("guardian_delivery_refused");
leave("mia6");
ok(!receipt6, "6c a yes without even a signer names nobody to answer — no receipt (the guardian's self-check is 3356c's)");
enter("handy6");
// The same old yes, refused by hand as the child would with a signer named:
const held6 = loadGuardianDeliveries().find((x) => x.key === CKEY);
const t6 = stamp();
await handleGuardianDeliveryRefusal({
  type: "guardian_delivery_refused", child_id: MIA.deviceId, key: CKEY, reason: "unsigned",
  child_public_key_jwk: MIA.publicKeyJwk, timestamp: t6, delivery_at: String(held6.createdAt),
  signature: await sign(MIA, guardianDeliveryRefusalSignedData(MIA.deviceId, CKEY, t6, String(held6.createdAt), "unsigned")),
});
ok(refusedDeliveryKeys([MIA.deviceId]).has(CKEY), "6d an unsigned yes is refused as `unsigned`");
await resendRefusedGuardianDelivery([MIA.deviceId], CKEY);
const resigned = loadGuardianDeliveries().find((x) => x.key === CKEY)?.message ?? {};
ok(resigned.parent_id === PAPA_HANDY.deviceId && typeof resigned.signature === "string"
  && await verifyAnyIdentitySignature(PAPA_HANDY.publicKeyJwk, resigned.signature,
    signing.contactApprovalSignedData(MIA.deviceId, KONTAKT, resigned.timestamp, "")),
  "6e „Erneut senden\" signs this device's unsigned yes now — it can pass this time");
leave("handy6");

// ── 7) a newer state replaces the refused one ───────────────────────────────
enter("pc");
ok(refusedDeliveryKeys([MIA.deviceId]).has(CKEY), "7 (stage) the PC still holds its refused yes");
sendGuardianDelivery(MIA.deviceId, CKEY, { ...yesFromPc, timestamp: stamp() });
ok(!refusedDeliveryKeys([MIA.deviceId]).has(CKEY) && hasGuardianDeliveries(), "7 a newer yes for the same contact replaces it and is tried");
leave("pc");

// ── 8) 4133: the profile sealed to another key ──────────────────────────────
makeGuardianWorld("handy8", PAPA_HANDY);
makeChildWorld("mia8");
const PKEY = childProfileDeliveryKey(MIA.deviceId);
const profileAt = stamp();
const profileCipher = await encryptGuardianSettingPayload(FREMD.deviceId, FREMD.publicKeyJwk,
  JSON.stringify({ firstName: "Mia", lastName: "Wilkat", updatedAt: profileAt }));
enter("handy8");
// The profile Papa set, held for Mia — the one the marker rebuilds from.
store.set("aregoland_child_profiles", JSON.stringify({ [MIA.deviceId]: { firstName: "Mia", lastName: "Wilkat", updatedAt: profileAt } }));
// …and Mia's key, learned since: what the rebuild seals to now.
storeLearnedIdentityKey(MIA.deviceId, MIA.publicKeyJwk);
sendGuardianDelivery(MIA.deviceId, PKEY, {
  type: "child_profile_sync", child_id: MIA.deviceId, from: PAPA_HANDY.deviceId, encrypted_profile: profileCipher, timestamp: profileAt,
});
const held8 = loadGuardianDeliveries().find((i) => i.key === PKEY);
leave("handy8");
buehne(!!held8, "Papa holds the profile for Mia");
enter("mia8");
frames.length = 0;
await handler().handleChildProfileSync({ ...held8.message, delivery_at: String(held8.createdAt) });
const [receipt8] = await framesOf("guardian_delivery_refused");
const nameOnMia = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}").firstName;
leave("mia8");
ok(receipt8?.reason === "unreadable" && receipt8.key === PKEY && receipt8.delivery_at === String(held8.createdAt) && !nameOnMia,
  "8a a profile this device cannot open is refused as `unreadable`, naming the package (no longer dropped without a word)");
enter("handy8");
ok(await handleGuardianDeliveryRefusal(receipt8), "8b the guardian takes the refusal of a sealed profile");
ok(refusedDeliveryKeys([MIA.deviceId], "childprofile:").has(PKEY) && !hasGuardianDeliveries(),
  "8c the profile carries the X, and the same bytes are not sent again");
const n8 = await resendRefusedGuardianDelivery([MIA.deviceId], PKEY);
await flushChildSettingsResend();
const rebuilt = loadGuardianDeliveries().find((i) => i.key === PKEY);
ok(n8 === 1 && !!rebuilt && rebuilt.createdAt !== held8.createdAt && !rebuilt.refusedAt && rebuilt.message.encrypted_profile !== profileCipher,
  "8d „Erneut senden\" drops the unusable package and seals the held profile anew");
leave("handy8");
enter("mia8");
frames.length = 0;
await handler().handleChildProfileSync({ ...rebuilt.message, delivery_at: String(rebuilt.createdAt) });
const ack8 = await framesOf("guardian_delivery_ack");
const nameNow = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
leave("mia8");
ok(nameNow.firstName === "Mia" && nameNow.lastName === "Wilkat" && ack8.length === 1,
  "8e the re-sealed profile opens on Mia's device: her name is hers now, and she acknowledges it");

console.log(`\nguardian-refusal-receipt.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
