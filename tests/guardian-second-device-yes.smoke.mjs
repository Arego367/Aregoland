// 3329h — a guardian answering on his SECOND device is a guardian.
//
// Aras linked his child on one device and answered on his PC. The child's
// request reached the PC like every guardian device (the child seals it for
// every device of the guardian it knows), the PC signed the yes with its own
// key — and the child asked `getVerwalter().includes(parent_id)`, found only
// the linking device there, and dropped the yes as `not_my_guardian` without
// acknowledging it. The guardian's card stood at „Antwort in Zustellung" for
// good (3329d, earlier 2170). 3329d fixed the group yes; 3329h carries the same
// rule to every guardian package the child checks this way.
//
// THE RULE (`isMyGuardianDevice`, share-consent.ts): the anchored guardian
// device, or a device PROVEN to be of the same account — an attested device
// roster received the real way (`handleIncomingDeviceRoster`), checked through
// `isSenderMyGuardian`. The package's signature against a key self-certifying
// for `parent_id` is what binds the id.
//
// WHAT IS DRIVEN: the REAL handlers from use-child-actions.ts (via
// `createChildActionHandlers`) and the real `admitGuardianSetting`, with real
// keys and real signatures, and the probe „Verwalter-Brücke" read for the word
// each exit writes. Per gate three runs: the PC proven → past the guardian
// gate; the same signed package while nothing proves the PC → `not_my_guardian`;
// a stranger beside a proven roster → `not_my_guardian`.
//
// Runs as:  npx tsx tests/guardian-second-device-yes.smoke.mjs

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
// Every frame the child sends over the inbox relay — read in 1c for the ack.
const sentFrames = [];
globalThis.WebSocket = class FakeWebSocket {
  constructor() { this.readyState = 1; setTimeout(() => this.onopen?.(), 0); }
  send(text) { sentFrames.push(String(text)); }
  close() { this.readyState = 3; }
};
Object.assign(globalThis.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { attestedAccount } = await import("./harness/attested-roster.mjs");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { addGuardianAnchor } = await import("../src/app/lib/guardian-anchors.ts");
const { isMyGuardianDevice } = await import("../src/app/lib/share-consent.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { loadIdentity, getSigningKey } = await import("../src/app/auth/identity.ts");
const { signData, generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { setProbeEnabled, clearProbe, getProbeText } = await import("../src/app/lib/diagnostics.ts");
const signing = await import("../src/app/lib/guardian-grant-signing.ts");
const { admitGuardianSetting } = await import("../src/app/lib/guardian-setting-admission.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");

async function geraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const papa = await attestedAccount(); // clears the store — before the child's world
const PAPA_HANDY = { ...papa.main, displayName: "Papa", keyType: "jwk" };
const PAPA_PC = { ...papa.second, displayName: "Papa", keyType: "jwk" };
const FREMD = await geraet("Fremd");
const MIA = await geraet("Mia");

/** Mia's device: under 12, the linking device anchored and confirmed; `proven` = Papa's attested roster arrived. */
async function alsMia({ proven, level = 6 }) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    ...MIA, is_child: true, guardians: [PAPA_HANDY.deviceId], guardian_confirmed: true,
  }));
  saveFsk({ level, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: level >= 12 ? "eudi" : "parent" });
  buehne((await import("../src/app/lib/child-lock.ts")).isChildSelfDetermined() === (level >= 12), `Mia stands at level ${level}`);
  buehne(addGuardianAnchor(PAPA_HANDY.deviceId), "the linking device is anchored");
  if (proven) buehne(await handleIncomingDeviceRoster(PAPA_HANDY.deviceId, papa.msg), "Papa's attested roster arrives");
  setProbeEnabled("guardian", true);
  clearProbe("guardian");
}
const handler = () => createChildActionHandlers({
  identity: loadIdentity(), manager: {}, updateContactStatus: () => {}, setContactsVersion: () => {}, setChatListVersion: () => {},
});
let tick = Date.UTC(2026, 9, 16, 10, 0, 0);
const stamp = () => new Date(tick += 1000).toISOString();
const sign = (signer, data) => signData(getSigningKey(signer), data);
const probe = () => getProbeText("guardian", "x");

// ── 0) the rule itself ───────────────────────────────────────────────────────
await alsMia({ proven: true });
ok(isMyGuardianDevice(PAPA_HANDY.deviceId), "0a the anchored guardian device is my guardian's");
ok(isMyGuardianDevice(PAPA_PC.deviceId), "0b his proven second device is my guardian's too");
ok(!isMyGuardianDevice(FREMD.deviceId), "0c a stranger is not");
await alsMia({ proven: false });
ok(!isMyGuardianDevice(PAPA_PC.deviceId), "0d the PC while nothing proves it is Papa's: not");

// ── 1) every guardian package the child checks this way ─────────────────────
/** Each kind: its probe word, and how to build the signed package for a signer. */
const KINDS = [
  {
    kind: "child_contact_approved",
    run: async (signer) => {
      const ts = stamp();
      await handler().applyApprovedContact({
        type: "child_contact_approved", parent_id: signer.deviceId, child_id: MIA.deviceId,
        contact_device_id: "kontakt0000001", timestamp: ts, parent_public_key_jwk: signer.publicKeyJwk,
        signature: await sign(signer, signing.contactApprovalSignedData(MIA.deviceId, "kontakt0000001", ts, "")),
      });
    },
  },
  {
    kind: "child_space_join_approved",
    run: async (signer) => {
      const ts = stamp();
      await handler().handleChildSpaceJoinApproved({
        type: "child_space_join_approved", parent_id: signer.deviceId, child_id: MIA.deviceId,
        space_id: "haus-1", gruender_id: "gruender000001", timestamp: ts, parent_public_key_jwk: signer.publicKeyJwk,
        signature: await sign(signer, signing.spaceJoinApprovalSignedData(MIA.deviceId, "haus-1", "gruender000001", ts, "", "")),
      });
    },
  },
  {
    kind: "child_group_create_approved",
    run: async (signer) => {
      const ts = stamp();
      const digest = "ab".repeat(32);
      await handler().handleChildGroupCreateApproved({
        type: "child_group_create_approved", parent_id: signer.deviceId, child_id: MIA.deviceId,
        request_id: "wunsch-1", content_digest: digest, timestamp: ts, parent_public_key_jwk: signer.publicKeyJwk,
        signature: await sign(signer, signing.groupCreateApprovalSignedData(MIA.deviceId, "wunsch-1", digest, ts)),
      });
    },
  },
];

for (const { kind, run } of KINDS) {
  await alsMia({ proven: true });
  await run(PAPA_PC);
  const viaPc = probe();
  // Past every word of the guardian chain: who, confirmed, key, signature.
  const stopped = ["not_my_guardian", "guardian_not_confirmed", "no_guardian_key", "bad_signature"].filter((w) => viaPc.includes(w));
  ok(viaPc.includes(kind) && stopped.length === 0,
    `1 ${kind}: the yes from Papa's PROVEN second device passes the guardian gate and its signature\n${viaPc}`);

  await alsMia({ proven: false });
  await run(PAPA_PC);
  ok(probe().includes("not_my_guardian"), `1 ${kind}: the same yes while nothing proves the PC → not_my_guardian`);

  await alsMia({ proven: true });
  await run(FREMD);
  ok(probe().includes("not_my_guardian"), `1 ${kind}: a stranger beside a proven roster → not_my_guardian`);
}

// ── 1b) the contact revoke — no probe word, read off what it does ──────────
const { loadContacts } = await import("../src/app/auth/contacts.ts");
async function widerruf(signer) {
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: "kontakt0000002", name: "Ben" }]));
  const ts = stamp();
  handler().handleChildContactRevoked({
    type: "child_contact_revoked", parent_id: signer.deviceId, child_id: MIA.deviceId,
    contact_device_id: "kontakt0000002", timestamp: ts, parent_public_key_jwk: signer.publicKeyJwk,
    signature: await sign(signer, MIA.deviceId + "revoke_contact_child" + "kontakt0000002" + ts),
  });
  for (let i = 0; i < 50 && loadContacts().some((c) => c.deviceId === "kontakt0000002"); i++) await new Promise((res) => setTimeout(res, 10));
  return !loadContacts().some((c) => c.deviceId === "kontakt0000002");
}
await alsMia({ proven: true });
ok(await widerruf(PAPA_PC), "1b a contact revoke from Papa's proven second device removes the contact");
await alsMia({ proven: false });
ok(!(await widerruf(PAPA_PC)), "1b the same revoke while nothing proves the PC removes nothing");
await alsMia({ proven: true });
ok(!(await widerruf(FREMD)), "1b a stranger's revoke beside a proven roster removes nothing");

// ── 1c) from 12 a guardian package is not taken, but ACKED to his device ───
// A fresh house per call: the relay repeats a frame for seconds, so an ack of
// an earlier call must not be read as this one's.
let haus = 0;
async function quittiert(signer) {
  const spaceId = `haus-ab-12-${++haus}`;
  const acked = () => sentFrames.some((t) => t.includes("guardian_delivery_ack") && t.includes(spaceId));
  await handler().handleChildSpaceJoinApproved({
    type: "child_space_join_approved", parent_id: signer.deviceId, child_id: MIA.deviceId, space_id: spaceId,
  });
  for (let i = 0; i < 50 && !acked(); i++) await new Promise((res) => setTimeout(res, 10));
  return acked();
}
await alsMia({ proven: true, level: 12 });
ok(await quittiert(PAPA_PC), "1c from 12: a package from Papa's proven second device is acked, so his outbox stops");
await alsMia({ proven: false, level: 12 });
ok(!(await quittiert(PAPA_PC)), "1c from 12: nothing proves the PC — no ack to it");

// ── 1d) 3791: an old guardian app's calendar yes or revoke — acked, never taken ──
// There is no in-app calendar subscription any more. The package is not
// checked and not taken; it is acked so the old guardian app stops sending it —
// to a device of my guardian only.
async function kalenderQuittiert(signer, type) {
  const spaceId = `haus-kalender-${++haus}`;
  const acked = () => sentFrames.some((t) => t.includes("guardian_delivery_ack") && t.includes(`calendar:${spaceId}`));
  handler().handleRetiredCalendarSubAnswer({ type, parent_id: signer.deviceId, child_id: MIA.deviceId, space_id: spaceId });
  for (let i = 0; i < 50 && !acked(); i++) await new Promise((res) => setTimeout(res, 10));
  return acked();
}
for (const type of ["child_calendar_sub_approved", "child_calendar_sub_revoked"]) {
  await alsMia({ proven: true });
  ok(await kalenderQuittiert(PAPA_PC, type), `1d ${type}: acked to Papa's proven second device`);
  ok(probe().includes("retired"), `1d ${type}: … and the probe says it was not taken`);
  await alsMia({ proven: true });
  ok(!(await kalenderQuittiert(FREMD, type)), `1d ${type}: a stranger gets no ack`);
}

// ── 2) the settings (guardian-setting-admission.ts) ─────────────────────────
async function setting(signer) {
  const timestamp = stamp();
  const payloadEncrypted = "cipher-" + tick;
  return admitGuardianSetting({
    childDeviceId: MIA.deviceId, kategorie: "quiet_hours", guardianId: signer.deviceId, timestamp, payloadEncrypted,
    signature: await sign(signer, signing.guardianSettingSignedData(MIA.deviceId, "quiet_hours", timestamp, signing.guardianSettingFskField(undefined), payloadEncrypted)),
    fskLevel: undefined, guardianKeyFallback: signer.publicKeyJwk,
  }, async (id, fallback) => (id === signer.deviceId ? fallback : null));
}
await alsMia({ proven: true });
let r = await setting(PAPA_PC);
ok(r.ok === true, `2a a setting from Papa's proven second device is admitted (${r.reason})`);
await alsMia({ proven: false });
r = await setting(PAPA_PC);
ok(r.ok === false && r.reason === "not-a-guardian", `2b the same setting while nothing proves the PC → not-a-guardian (${r.reason})`);
await alsMia({ proven: true });
r = await setting(FREMD);
ok(r.ok === false && r.reason === "not-a-guardian", `2c a stranger's setting beside a proven roster → not-a-guardian (${r.reason})`);

// ── 3) the child's pull reaches the second device too (3329l) ──────────────
// Coming online, the child asks its guardians to send again what they hold.
// Asked of the anchored device alone, the PC never heard it and its yes waited
// for its own backoff (measured in 3329ai: child online 11:13–11:15, the PC
// resent at 11:16/11:17 — they never met).
{
  const { pullFromGuardians } = await import("../src/app/lib/guardian-relay-outbox.ts");
  const gefragt = [];
  const relay = (target, msg) => gefragt.push({ target, type: msg.type, child: msg.child_id });
  await alsMia({ proven: true });
  const ziele = pullFromGuardians(MIA.deviceId, relay);
  ok(ziele.includes(PAPA_HANDY.deviceId) && ziele.includes(PAPA_PC.deviceId), `3a the pull goes to the anchored device AND the PC (${ziele.length})`);
  const anPc = gefragt.filter((g) => g.target === PAPA_PC.deviceId).map((g) => g.type).sort().join();
  ok(anPc === "child_pull_contact_revokes,child_pull_guardian_settings", `3b the PC is asked for both: held revokes and held deliveries (${anPc})`);
  ok(gefragt.every((g) => g.child === MIA.deviceId), "3c every pull names this child");
  ok(!ziele.includes(FREMD.deviceId), "3d nobody outside the guardian's devices is asked");
  ok(pullFromGuardians("", relay).length === 0, "3e no own id, no pull");
}

// ── 4) the audit note from the second device (4222c) ───────────────────────
// The note on what a guardian did (anchor read, unlink, export) asked
// `getVerwalter().includes` alone — the one gate 3329h missed. A note signed on
// Papa's PC was refused as `not-a-guardian` on every start (#159/#162, ×12) and,
// never acknowledged, re-sent by his outbox forever.
{
  const { acceptGuardianAuditNote } = await import("../src/app/lib/child-guardian-audit.ts");
  async function notiz(signer) {
    const timestamp = stamp();
    let why = null;
    const taken = await acceptGuardianAuditNote({
      type: "guardian_audit_note", child_id: MIA.deviceId, guardian_id: signer.deviceId,
      kategorie: "konto", aktion: "account_anchor_read", timestamp,
      signature: await sign(signer, signing.childAccountAnchorSignedData(MIA.deviceId, timestamp)),
      guardian_public_key_jwk: signer.publicKeyJwk,
    }, async (id, fallback) => (id === signer.deviceId ? fallback : null), (reason) => { why = reason; });
    return { taken, why };
  }
  await alsMia({ proven: true });
  let n = await notiz(PAPA_PC);
  ok(n.taken === true, `4a a note from Papa's proven second device is taken (${n.why})`);
  await alsMia({ proven: false });
  n = await notiz(PAPA_PC);
  ok(n.taken === false && n.why === "not-a-guardian", `4b the same note while nothing proves the PC → not-a-guardian (${n.why})`);
  await alsMia({ proven: true });
  n = await notiz(FREMD);
  ok(n.taken === false && n.why === "not-a-guardian", `4c a stranger's note beside a proven roster → not-a-guardian (${n.why})`);
  await alsMia({ proven: true });
  n = await notiz(PAPA_HANDY);
  ok(n.taken === true, `4d the anchored device's note is taken as before (${n.why})`);
}

console.log(`\nguardian-second-device-yes.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
