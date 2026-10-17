// 3356c — why the child refuses at all, and the three causes the reports of
// 17.10. show (support-intake #15/#20, Verwalter-Brücke lines).
//
//   1) `child_settings_update refused · no-signature`, dozens per start: a
//      setting held since before 1375h carries no signature, and the guardian's
//      self-check left it lying („nothing to check"). Now it counts as stale:
//      the device is marked and the held state goes out freshly signed. A yes
//      without a signer ends its trying at the guardian (the X) — no child can
//      answer it. (1a–1d)
//   2) `child_contact_approved not_my_guardian`, then `replay`: the yes came
//      from the guardian's SECOND device before this session's proof of his
//      roster stood (refused 10:50, taken at 12:26). Such a refusal is not
//      final — no receipt; the device is pulled again the moment it is proven.
//      And an older genuine yes (`replay`) is acknowledged, so the device that
//      holds it stops. (2a–2f)
//   3) `apply_null`: a setting sealed to the identity key of a device that
//      opens only with its seal key (2952). When the guardian learns a NEW seal
//      key of his child's device, what he holds sealed for it is rebuilt.
//      (3a–3c)
//
// Runs as:  npx tsx tests/guardian-refusal-causes.smoke.mjs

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
const { hasChildSettingsResend } = await import("../src/app/lib/child-settings-resend.ts");
const {
  enqueueGuardianDelivery, flushGuardianDeliveries, loadGuardianDeliveries, refusedDeliveryKeys,
  contactDeliveryKey, settingDeliveryKey,
} = outbox;
const { pullFromProvenGuardianDevices } = await import("../src/app/lib/guardian-relay-outbox.ts");
const { learnSealCert } = await import("../src/app/lib/learned-identity-keys.ts");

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


// ── 1) cause 1: a held package without a signature ─────────────────────────
makeGuardianWorld("g1", PAPA_HANDY);
enter("g1");
const SKEY = settingDeliveryKey("quiet_hours");
enqueueGuardianDelivery(MIA.deviceId, SKEY, { type: "child_settings_update", kategorie: "quiet_hours", guardian_id: PAPA_HANDY.deviceId, payload_encrypted: "alt" });
frames.length = 0;
await flushGuardianDeliveries();
await sleep(30);
ok(!loadGuardianDeliveries().some((i) => i.key === SKEY) && hasChildSettingsResend(),
  "1a an unsigned held setting is stale: it goes, and the device is marked for a freshly signed re-delivery");
ok(!frames.some((f) => f.type === "child_settings_update" && f.payload_encrypted === "alt"), "1b … and the unsigned bytes are not sent again");
leave("g1");

makeGuardianWorld("g1b", PAPA_HANDY);
enter("g1b");
let ts = stamp();
const SKEY2 = settingDeliveryKey("language");
enqueueGuardianDelivery(MIA.deviceId, SKEY2, {
  type: "child_settings_update", kategorie: "language", guardian_id: PAPA_HANDY.deviceId, payload_encrypted: "neu", timestamp: ts,
  signature: await sign(PAPA_HANDY, signing.guardianSettingSignedData(MIA.deviceId, "language", ts, signing.guardianSettingFskField(undefined), "neu")),
});
frames.length = 0;
await flushGuardianDeliveries();
const [resent] = await framesOf("child_settings_update");
ok(loadGuardianDeliveries().some((i) => i.key === SKEY2) && resent?.payload_encrypted === "neu",
  "1c counter-check: a signed held setting stays and is sent as it is");
leave("g1b");

makeGuardianWorld("g1d", PAPA_HANDY);
enter("g1d");
const CKEY = contactDeliveryKey("kontakt0000001");
enqueueGuardianDelivery(MIA.deviceId, CKEY, { type: "child_contact_approved", child_id: MIA.deviceId, contact_device_id: "kontakt0000001" });
frames.length = 0;
await flushGuardianDeliveries();
await sleep(30);
ok(refusedDeliveryKeys([MIA.deviceId]).has(CKEY) && !frames.some((f) => f.type === "child_contact_approved"),
  "1d a yes without even a signer ends its trying here: „Nicht zugestellt\", not sent again");
leave("g1d");

// ── 2) cause 2: the second device before its proof, and the older yes ──────
const KONTAKT = "kontakt0000002";
async function yesFrom(signer, at, deliveryAt) {
  return {
    type: "child_contact_approved", parent_id: signer.deviceId, child_id: MIA.deviceId,
    contact_device_id: KONTAKT, timestamp: at, parent_public_key_jwk: signer.publicKeyJwk, delivery_at: deliveryAt,
    signature: await sign(signer, signing.contactApprovalSignedData(MIA.deviceId, KONTAKT, at, "")),
  };
}
makeChildWorld("c2");
enter("c2");
// Papa's anchored device lists his PC — claimed, but no proof this session.
store.set("aregoland_contact_device_rosters", JSON.stringify({
  [PAPA_HANDY.deviceId]: { devices: [{ deviceId: PAPA_HANDY.deviceId, publicKeyJwk: PAPA_HANDY.publicKeyJwk }, { deviceId: PAPA_PC.deviceId, publicKeyJwk: PAPA_PC.publicKeyJwk }], updatedAt: new Date().toISOString() },
}));
frames.length = 0;
await handler().applyApprovedContact(await yesFrom(PAPA_PC, stamp(), "2001"));
ok((await framesOf("guardian_delivery_refused", () => true, 200)).length === 0,
  "2a a yes from Papa's PC, named in his roster but not proven yet → refused for now, but NO final receipt");
frames.length = 0;
await handler().applyApprovedContact(await yesFrom(FREMD, stamp(), "2002"));
const [fremd] = await framesOf("guardian_delivery_refused");
ok(fremd?.reason === "not_my_guardian", "2b counter-check: a device no roster of my guardians names → the final receipt");

const asked = [];
const relayFake = (id, m) => asked.push([id, m.type]);
ok(pullFromProvenGuardianDevices(MIA.deviceId, { contactDeviceId: PAPA_HANDY.deviceId, added: [PAPA_PC.deviceId] }, relayFake).join() === PAPA_PC.deviceId
  && asked.some(([id, t]) => id === PAPA_PC.deviceId && t === "child_pull_guardian_settings"),
  "2c the moment the PC is proven, it is asked again for what it holds");
asked.length = 0;
ok(pullFromProvenGuardianDevices(MIA.deviceId, { contactDeviceId: FREMD.deviceId, added: [FREMD.deviceId] }, relayFake).length === 0 && asked.length === 0,
  "2d a stranger's proven devices are asked nothing");

// The older yes: the handy's newer yes was taken (ledger), the PC's older one comes after.
const tNew = stamp();
const tOld = new Date(Date.parse(tNew) - 60_000).toISOString();
await handler().applyApprovedContact(await yesFrom(PAPA_HANDY, tNew, "2003"));
frames.length = 0;
await handler().applyApprovedContact(await yesFrom(PAPA_HANDY, tOld, "2004"));
const [ackOld] = await framesOf("guardian_delivery_ack", (f) => f.delivery_at === "2004");
ok(ackOld?.key === contactDeliveryKey(KONTAKT), "2e an older genuine yes (`replay`) is acknowledged — its holder stops sending it");
frames.length = 0;
await handler().applyApprovedContact(await yesFrom(FREMD, new Date(Date.parse(tNew) - 120_000).toISOString(), "2005"));
ok((await framesOf("guardian_delivery_ack", (f) => f.delivery_at === "2005", 150)).length === 0,
  "2f counter-check: a stranger's old yes is acknowledged to nobody");
leave("c2");

// ── 3) cause 3: a new seal key reseals what is held ────────────────────────
const canonical = (j) => JSON.stringify({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
async function sealCertFor(dev, at) {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const sig = await sign(dev, `aregoland-seal-key:v1|${dev.deviceId}|${canonical(jwk)}|${at}`);
  return { jwk: JSON.parse(canonical(jwk)), at, sig };
}
makeGuardianWorld("g3", PAPA_HANDY);
enter("g3");
ts = stamp();
const SKEY3 = settingDeliveryKey("notifications");
enqueueGuardianDelivery(MIA.deviceId, SKEY3, {
  type: "child_settings_update", kategorie: "notifications", guardian_id: PAPA_HANDY.deviceId, payload_encrypted: "an-identitaet", timestamp: ts,
  signature: await sign(PAPA_HANDY, signing.guardianSettingSignedData(MIA.deviceId, "notifications", ts, signing.guardianSettingFskField(undefined), "an-identitaet")),
});
enqueueGuardianDelivery(FREMD.deviceId, SKEY3, {
  type: "child_settings_update", kategorie: "notifications", guardian_id: PAPA_HANDY.deviceId, payload_encrypted: "fremd", timestamp: ts, signature: "x",
});
buehne(!hasChildSettingsResend(), "nothing marked before");
ok(await learnSealCert(MIA.deviceId, MIA.publicKeyJwk, await sealCertFor(MIA, Date.now())), "3 (stage) the guardian learns Mia's seal key");
for (let i = 0; i < 300 && loadGuardianDeliveries().some((x) => x.childId === MIA.deviceId && x.key === SKEY3); i++) await sleep(10);
// The re-delivery may already have run and cleared its marker — what counts is
// that the bytes sealed to the identity key are gone.
ok(!loadGuardianDeliveries().some((x) => x.childId === MIA.deviceId && x.message.payload_encrypted === "an-identitaet"),
  "3a the setting sealed to her identity key goes: her device is marked and it is rebuilt to the seal key");
ok(await learnSealCert(FREMD.deviceId, FREMD.publicKeyJwk, await sealCertFor(FREMD, Date.now())), "3 (stage) a seal key of a device that is no child of mine");
await sleep(60);
ok(loadGuardianDeliveries().some((x) => x.childId === FREMD.deviceId), "3b counter-check: not my child → nothing touched");
leave("g3");

makeGuardianWorld("g3c", PAPA_HANDY);
enter("g3c");
const certA = await sealCertFor(MIA, Date.now());
await learnSealCert(MIA.deviceId, MIA.publicKeyJwk, certA);
await sleep(60);
ts = stamp();
enqueueGuardianDelivery(MIA.deviceId, SKEY3, {
  type: "child_settings_update", kategorie: "notifications", guardian_id: PAPA_HANDY.deviceId, payload_encrypted: "an-siegel", timestamp: ts,
  signature: await sign(PAPA_HANDY, signing.guardianSettingSignedData(MIA.deviceId, "notifications", ts, signing.guardianSettingFskField(undefined), "an-siegel")),
});
store.delete("aregoland_child_resend_pending");
// The same seal key, certified again later: nothing was sealed wrong.
const resign = { ...certA, at: certA.at + 1000 };
resign.sig = await sign(MIA, `aregoland-seal-key:v1|${MIA.deviceId}|${canonical(certA.jwk)}|${resign.at}`);
await learnSealCert(MIA.deviceId, MIA.publicKeyJwk, resign);
await sleep(60);
ok(loadGuardianDeliveries().some((x) => x.key === SKEY3 && x.message.payload_encrypted === "an-siegel") && !hasChildSettingsResend(),
  "3c a newer cert for the SAME seal key reseals nothing");
leave("g3c");

console.log(`\nguardian-refusal-causes.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
