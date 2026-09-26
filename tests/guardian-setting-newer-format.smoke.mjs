// A child app meeting a guardian package it cannot apply tells „I am too old"
// from „this is forged" — and keeps what it cannot read instead of dropping it
// (1979f, P18, S13).
//
// The measured break (1979b section 2, main at 4b8e86bf): an app older than
// 1855a rejected every setting from an up-to-date guardian as `bad-signature`
// (console only — no acknowledgement, no word on the child's device, nothing
// saying an update fixes it). And a package that passed the signature but
// carried a value the app did not know was not applied, yet stood in the
// child's history, because the entry was written BEFORE the apply.
//
// Real packages: the guardian's own send path (`sendGuardianSettingToChildDevices`)
// builds them into its outbox, and they are taken from there — never rebuilt by
// hand. A „newer" package is one of those with the value signature of a format
// this app does not know and a genuine head for format 2. The child side is the
// real `handleChildSettingsUpdate`.
//
// Assurances:
//   1) A package without `format` (sent before 1979f) and a format-1 package
//      apply, are acknowledged and stand in the history — the counter-check.
//   2) Newer format, genuine head: nothing of its value applies, the category
//      goes to its safe state, the package is kept, no acknowledgement, no
//      history entry.
//   3) Newer format, forged head — or a genuine head carried to a device it did
//      not name, or the format lifted on a format-1 package — is rejected like
//      before: nothing kept, nothing changed.
//   4) Format 1, verified, but a value or category this app does not know: kept,
//      safe state where one exists, no acknowledgement, no history entry.
//   5) The kept package runs through the same door again (replay): once it can
//      be applied it is, acknowledged, and the entry goes. A package that
//      applies for the category supersedes a kept one. Past its deadline the
//      entry goes.
//
// Run:  npx tsx tests/guardian-setting-newer-format.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => "" });

// Every frame that leaves over the relay — the acknowledgement among them.
// A relay socket repeats its frame for up to 9 s, so each socket carries the
// section it was opened in — a repeat from an earlier section is not an
// acknowledgement of this one.
const relayed = [];
let section = 0;
class FakeWebSocket {
  constructor() { this.section = section; this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(text) { try { relayed.push({ ...JSON.parse(text), _section: this.section }); } catch { /* noop */ } }
  close() { this.readyState = 3; }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair, signData } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const { sendGuardianSettingToChildDevices } = await import("../src/app/lib/guardian-settings-send.ts");
const { loadGuardianDeliveries, settingDeliveryKey } = await import("../src/app/lib/guardian-delivery-outbox.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
const { loadChildGuardianAudit } = await import("../src/app/lib/child-guardian-audit.ts");
const signing = await import("../src/app/lib/guardian-grant-signing.ts");
const diag = await import("../src/app/lib/diagnostics.ts");
// Missing on a tree before 1979f — then nothing is kept, and the holds say so.
const unreadable = await import("../src/app/lib/guardian-setting-unreadable.ts").catch(() => null);

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: "x", publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}

const guardian = await makeIdentity();
const stranger = await makeIdentity();
const child = await makeIdentity();
const sibling = await makeIdentity();

function resetChild() {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...child, guardians: [guardian.deviceId] }));
  store.set("aregoland_fsk", JSON.stringify({ level: 6, method: "parent" }));
  // Both keys in one store: the child resolves the guardian's, the guardian's
  // send path encrypts for the child's.
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: guardian.deviceId, name: "Papa", displayName: "Papa", publicKeyJwk: guardian.publicKeyJwk },
    { deviceId: child.deviceId, name: "Kind", publicKeyJwk: child.publicKeyJwk },
  ]));
  relayed.length = 0;
  section += 1;
}

let tick = Date.parse("2026-09-22T10:00:00.000Z");
/** A real package out of the guardian's own outbox. */
async function realPackage(kategorie, payload) {
  const at = new Date(tick += 60_000).toISOString();
  // The guardian's device for the moment of sending: its contact list hides
  // the device's OWN entry, so with the child's identity loaded it would find
  // no key for the child.
  const kindIdentitaet = store.get("aregoland_identity");
  store.set("aregoland_identity", JSON.stringify(guardian));
  await sendGuardianSettingToChildDevices(guardian, [child.deviceId], kategorie, "update", payload, undefined, at);
  store.set("aregoland_identity", kindIdentitaet);
  const item = loadGuardianDeliveries().find((i) => i.childId === child.deviceId && i.key === settingDeliveryKey(kategorie));
  store.delete("aregoland_pending_guardian_deliveries");
  store.delete("aregoland_child_resend_pending");
  return JSON.parse(JSON.stringify(item.message));
}
/** The same package as a guardian app of format 2 would send it. */
async function newerPackage(kategorie, payload, { headKey = guardian, devices = [child.deviceId] } = {}) {
  const msg = await realPackage(kategorie, payload);
  msg.format = 2;
  msg.signature = await signData(getSigningKey(guardian), "guardian_setting_v2|" + msg.timestamp + "|" + msg.payload_encrypted);
  msg.head_devices = devices;
  msg.head_signature = await signData(
    getSigningKey(headKey),
    "guardian_setting_head|2|" + kategorie + "|" + msg.timestamp + "|" + [...devices].sort().join(","),
  );
  return msg;
}

async function deliver(msg) {
  diag.setProbeEnabled("guardian", true);
  diag.clearProbe("guardian");
  createChildActionHandlers({
    identity: JSON.parse(store.get("aregoland_identity")),
    manager: { ensureFreshConnection() {}, connect() {}, disconnect() {} },
    updateContactStatus: () => {}, setContactsVersion: () => {}, setChatListVersion: () => {},
  }).handleChildSettingsUpdate(msg);
  // Waits on the handler's closing probe line, then on the acknowledgement it
  // announces — not a fixed 400 ms: under gate load the clock lost (2585).
  const probe = () => diag.getProbeText("guardian", "smoke");
  const bis = Date.now() + 10_000;
  while (!/child←guardian child_settings_update[^\n]*(refused|kept|applied|apply_null|ignored|no_identity)/.test(probe())
    && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  if (/child_settings_update[^\n]*acked/.test(probe())) {
    while (!relayed.some((f) => f._section === section && f.type === "guardian_delivery_ack") && Date.now() < bis) {
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  // Fixed wait on purpose: absence check — no acknowledgement may arrive in this window.
  await new Promise((r) => setTimeout(r, 50));
}
const acked = (kategorie) => relayed.some((f) =>
  f._section === section && f.type === "guardian_delivery_ack" && f.key === settingDeliveryKey(kategorie));
const inHistory = (kategorie) => loadChildGuardianAudit().some((e) => e.kategorie === kategorie);
const kept = () => (unreadable ? unreadable.loadUnreadableGuardianSettings() : []);
const links = () => store.get("aregoland_child_allow_links");
const world = () => store.get("aregoland_child_world_mode");

// ── 1) Counter-check: the packages this app knows ───────────────────────────
resetChild();
{
  const alt = await realPackage("allow_links", "true");
  delete alt.format; delete alt.head_signature; delete alt.head_devices; // as sent before 1979f
  await deliver(alt);
  ok(links() === "true", "package without format (before 1979f): applied");
  ok(acked("allow_links"), "… acknowledged");
  ok(inHistory("allow_links"), "… and in the child's history");
}
resetChild();
{
  const msg = await realPackage("world", "limited");
  ok(msg.format === 1 && typeof msg.head_signature === "string", "the guardian's package carries format 1 and its head");
  await deliver(msg);
  ok(world() === "limited" && acked("world") && inHistory("world"), "format 1: applied, acknowledged, in the history");
}

// ── 2) Newer format, genuine head ───────────────────────────────────────────
resetChild();
store.set("aregoland_child_allow_links", "true");
{
  await deliver(await newerPackage("allow_links", "true"));
  ok(links() === "false", "newer format: the category goes to its safe state (links off), the value is not applied");
  ok(kept().some((e) => e.kategorie === "allow_links" && e.guardianId === guardian.deviceId), "newer format: the package is kept");
  ok(!acked("allow_links"), "newer format: no acknowledgement — the guardian keeps seeing „not arrived yet\"");
  ok(!inHistory("allow_links"), "newer format: no history entry");
}

// ── 3) What stays rejected ──────────────────────────────────────────────────
for (const [fall, bau] of [
  ["forged head", () => newerPackage("allow_links", "true", { headKey: stranger })],
  ["genuine head carried to a device it did not name", () => newerPackage("allow_links", "true", { devices: [sibling.deviceId] })],
  ["format lifted on a format-1 package", async () => { const m = await realPackage("allow_links", "true"); m.format = 2; return m; }],
]) {
  resetChild();
  store.set("aregoland_child_allow_links", "true");
  await deliver(await bau());
  ok(links() === "true" && kept().length === 0 && !acked("allow_links"),
     `${fall}: rejected like before — nothing kept, nothing changed, no acknowledgement`);
}

// ── 4) Format 1, verified, value or category unknown ────────────────────────
resetChild();
store.set("aregoland_child_world_mode", "on");
{
  await deliver(await realPackage("world", "friends-only"));
  ok(world() === "off", "unknown value: the safe state holds (world off)");
  ok(kept().some((e) => e.kategorie === "world"), "unknown value: kept");
  ok(!acked("world"), "unknown value: no acknowledgement");
  ok(!inHistory("world"), "unknown value: the history does not claim it was applied");
}
resetChild();
{
  // The keys the safe state writes — not a prefix: the child's history lives
  // under `aregoland_child_…` too, and would count as a changed protection.
  const schutz = () => JSON.stringify(["aregoland_child_allow_links", "aregoland_child_room_likes",
    "aregoland_child_space_search", "aregoland_child_world_mode", "aregoland_child_settings", "aregoland_fsk",
    "aregoland_guardian_fsk_last"].map((k) => store.get(k) ?? null));
  const vorher = schutz();
  await deliver(await realPackage("bedtime", "21:00"));
  ok(kept().some((e) => e.kategorie === "bedtime"), "unknown category: kept");
  ok(!acked("bedtime") && !inHistory("bedtime"), "unknown category: no acknowledgement, no history entry");
  ok(schutz() === vorher,
     "unknown category: no safe state — the app does not know what it governs");
}

// ── 5) Replay, supersede, deadline ──────────────────────────────────────────
resetChild();
if (unreadable) {
  // What an updated app finds: a kept frame it can now read.
  const lesbar = await realPackage("world", "limited");
  unreadable.keepUnreadableGuardianSetting("world", guardian.deviceId, lesbar.timestamp, lesbar);
  // Waits on the delivery itself, not a fixed 500 ms (2585).
  const laeufe = [];
  const n = unreadable.replayUnreadableGuardianSettings((frame) => { laeufe.push(deliver(frame)); });
  await Promise.all(laeufe);
  ok(n === 1 && world() === "limited" && acked("world"), "replay: the kept package runs through the door, applies, is acknowledged");
  ok(kept().length === 0, "replay: and the entry goes");

  resetChild();
  await deliver(await realPackage("world", "friends-only"));
  await deliver(await realPackage("world", "on"));
  ok(world() === "on" && kept().length === 0, "a newer package that applies supersedes the kept one");

  resetChild();
  const alt = await realPackage("bedtime", "21:00");
  unreadable.keepUnreadableGuardianSetting("bedtime", guardian.deviceId, alt.timestamp, alt, Date.now() - unreadable.UNREADABLE_KEEP_MS - 1);
  ok(kept().length === 0, "past its deadline the kept entry goes (R6)");
} else {
  ok(false, "replay, supersede, deadline: nothing to keep — the store does not exist");
}

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
