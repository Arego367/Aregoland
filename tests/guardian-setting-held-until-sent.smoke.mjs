// A guardian setting that did not reach a child device stays held until it has
// gone out — for every setting, not only the ones whose caller remembered to
// mark it (1979c, 1979d).
//
// The measured break (1979b sections 3 and 4, main at 4b8e86bf):
//   • Key of the child device unknown (Support #126 case), guardian changes the
//     calendar list: nothing held, nothing marked. Once the key was learned the
//     flush sent 0 — the change was lost, while the guardian's card showed it
//     as set. With two devices the waiting notice counted the device WITH the
//     key and disappeared once that one acknowledged.
//   • `dev:` marker with the calendar mirror at „no list" (`null`, 1774d): the
//     flush sent 0 and REMOVED the marker.
//
// Every section starts in that broken state (key unknown, or marker + `null`),
// never in the converged one — waiting for the good state first would write the
// bug out of the test. Both directions are driven: lifting a restriction (`null`)
// and tightening one (a list).
//
// Assurances:
//   1) One device, key unknown, lift AND tighten: the send door itself marks the
//      device; the waiting count names it; after the key is learned the flush
//      delivers exactly the value that was set, and the marker goes only then.
//   2) Two devices, one without key: the waiting count holds the keyless device
//      even after the other one acknowledged; after its key is learned it gets
//      the setting.
//   3) A failed send (server 503) is held like a missing key; a refusal that
//      cannot heal (`child_self_verified`) is not held and names its code.
//   4) `dev:` marker + mirror at `null`: the flush SENDS „null" (not 0) and the
//      marker stays until it has been sent — a failing send keeps it.
//   5) A held value the builder cannot represent keeps the marker.
//
// Seen red against main at f9c95019 (the tree before 1979c/d): see the card,
// 2.5.20 in `2 Account Module.md`.
//
// Run:  npx tsx tests/guardian-setting-held-until-sent.smoke.mjs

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

class FakeWebSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send() {}
  close() { this.readyState = 3; }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

// The server: answers 200 unless a test sets an answer.
const posted = [];
let answer = null; // null = 200; else { status, body }
globalThis.fetch = async (url, opts) => {
  posted.push({ url: String(url), body: JSON.parse(opts?.body ?? "{}") });
  if (answer) return { ok: false, status: answer.status, json: async () => answer.body };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { sendGuardianSettingToChildDevices } = await import("../src/app/lib/guardian-settings-send.ts");
const resend = await import("../src/app/lib/child-settings-resend.ts");
const { flushChildSettingsResend, markChildDeviceForResend } = resend;
const { loadGuardianDeliveries, removeGuardianDelivery, settingDeliveryKey } =
  await import("../src/app/lib/guardian-delivery-outbox.ts");
const { queryCard: coreQuery, CoreCard: CoreCards } = await import("../src/app/lib/core/app-core.ts");
// 4456bs: the grace is the core's value.
const GUARDIAN_DELIVERY_WAIT_GRACE_MS = coreQuery(CoreCards.Account, { guardianOutbox: { q: "waitGrace" } });
const { writeVisibleSpacesMirror, writeGuardianSettingsMirror } = await import("../src/app/lib/guardian-mirror.ts");
const { decryptGuardianSettingPayload } = await import("../src/app/lib/guardian-settings-crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

const markers = () => {
  try { return JSON.parse(localStorage.getItem("aregoland_child_resend_pending") ?? "[]") ?? []; }
  catch { return []; }
};
/** The waiting count as the family tab reads it. Missing on a tree before 1979c → counts nothing. */
const waiting = (ids, now = Date.now() + GUARDIAN_DELIVERY_WAIT_GRACE_MS + 1) =>
  typeof resend.settingDevicesWaiting === "function" ? resend.settingDevicesWaiting(ids, now) : new Set();
const settingPosts = (kategorie) =>
  posted.filter((p) => p.url.includes("/child-settings/update") && p.body.kategorie === kategorie);

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: "x", publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}

const guardian = await makeIdentity();
localStorage.setItem("aregoland_identity", JSON.stringify(guardian));

/** Fresh world: one child with the given devices, keys known for `known`. */
function world(devices, known) {
  for (const k of ["aregoland_child_resend_pending", "aregoland_pending_guardian_deliveries",
    "aregoland_child_guardian_settings", "aregoland_child_visible_spaces", "aregoland_child_profiles"]) {
    localStorage.removeItem(k);
  }
  const group = devices[0].deviceId;
  localStorage.setItem("aregoland_linked_children", JSON.stringify(
    devices.map((d) => ({ childId: d.deviceId, displayName: "Kind", groupId: group, fsk_stufe: 0 })),
  ));
  learn(known);
  posted.length = 0;
  answer = null;
}
function learn(known) {
  localStorage.setItem("aregoland_contacts", JSON.stringify(
    known.map((d) => ({ deviceId: d.deviceId, name: "Kind", publicKeyJwk: d.publicKeyJwk })),
  ));
}

/** What `FamilyTab.handleSetVisibleSpaces` does: mirror, then the send door without options. */
async function setVisibleSpaces(devices, ids) {
  const at = new Date().toISOString();
  writeVisibleSpacesMirror(devices[0].deviceId, ids, at);
  return sendGuardianSettingToChildDevices(
    guardian, devices.map((d) => d.deviceId), "visible_spaces", "update", JSON.stringify(ids), undefined, at,
  );
}

async function openedBy(device, post) {
  return decryptGuardianSettingPayload(device.privateKeyJwk, device.deviceId, post.body.payload_encrypted);
}

// ── 1) One device, key unknown — lift and tighten ───────────────────────────
for (const [richtung, ids] of [["lift („no list\")", null], ["tighten (a list)", ["space-1"]]]) {
  const kind = await makeIdentity();
  world([kind], []);
  const res = await setVisibleSpaces([kind], ids);
  ok(res.delivered === 0, `${richtung}: key unknown, nothing went out`);
  ok(markers().includes(`dev:${kind.deviceId}`), `${richtung}: the send door itself marked the device`);
  ok(waiting([kind.deviceId]).has(kind.deviceId), `${richtung}: the waiting count names the device`);

  learn([kind]);
  posted.length = 0;
  await flushChildSettingsResend();
  const post = settingPosts("visible_spaces").find((p) => p.body.child_id === kind.deviceId);
  ok(!!post, `${richtung}: once the key is learned, the setting goes out by itself`);
  ok(post && (await openedBy(kind, post)) === JSON.stringify(ids),
     `${richtung}: and it carries exactly the value that was set`);
  ok(!markers().includes(`dev:${kind.deviceId}`), `${richtung}: the marker goes once it has gone out`);
  ok(loadGuardianDeliveries().some((i) => i.childId === kind.deviceId && i.key === settingDeliveryKey("visible_spaces")),
     `${richtung}: the package is held until the child acknowledges`);
  ok(waiting([kind.deviceId]).has(kind.deviceId), `${richtung}: still counted as waiting until acknowledged`);
}

// ── 2) Two devices, one without key ─────────────────────────────────────────
{
  const a = await makeIdentity();
  const b = await makeIdentity();
  world([a, b], [a]);
  const res = await setVisibleSpaces([a, b], null);
  ok(res.delivered === 1, "two devices: the one with the key got it");
  ok(markers().includes(`dev:${b.deviceId}`) && !markers().includes(`dev:${a.deviceId}`),
     "two devices: only the keyless device is marked");
  const vorher = waiting([a.deviceId, b.deviceId]);
  ok(vorher.has(a.deviceId) && vorher.has(b.deviceId), "two devices: both count as waiting (one held, one keyless)");
  removeGuardianDelivery(a.deviceId, settingDeliveryKey("visible_spaces")); // A acknowledges
  const nachher = waiting([a.deviceId, b.deviceId]);
  ok(nachher.has(b.deviceId) && !nachher.has(a.deviceId),
     "two devices: after A acknowledged the count names B, not A — and it does not disappear");

  learn([a, b]);
  posted.length = 0;
  await flushChildSettingsResend();
  const post = settingPosts("visible_spaces").find((p) => p.body.child_id === b.deviceId);
  ok(!!post && (await openedBy(b, post)) === "null", "two devices: B gets „no list\" once its key is learned");
  ok(!settingPosts("visible_spaces").some((p) => p.body.child_id === a.deviceId),
     "two devices: A, which has it, is not woken again");
}

// ── 3) A failed send is held; a final refusal is not ────────────────────────
{
  const kind = await makeIdentity();
  world([kind], [kind]);
  answer = { status: 503, body: { error: "unavailable" } };
  const res = await setVisibleSpaces([kind], ["space-2"]);
  ok(res.delivered === 0 && markers().includes(`dev:${kind.deviceId}`),
     "server 503: the device is held for re-delivery like a missing key");
  world([kind], [kind]);
  answer = { status: 403, body: { error: "child_self_verified" } };
  const res2 = await setVisibleSpaces([kind], ["space-2"]);
  ok(!markers().includes(`dev:${kind.deviceId}`), "child_self_verified: a refusal that cannot heal is not held");
  ok(res2.refusalCode === "child_self_verified", "and the result names the code, so the section can say why");
}

// ── 4) `dev:` marker with the mirror at „no list" ───────────────────────────
{
  const kind = await makeIdentity();
  world([kind], [kind]);
  // 4306c: set just now — a stamp past the server's five minutes skips the
  // request (child-settings-resend.smoke.mjs case 6); here the server answers.
  writeVisibleSpacesMirror(kind.deviceId, null, new Date().toISOString());
  markChildDeviceForResend(kind.deviceId);
  answer = { status: 503, body: { error: "unavailable" } };
  await flushChildSettingsResend();
  ok(settingPosts("visible_spaces").length === 1, "null mirror: the flush tries to send „no list\" (it sent 0)");
  ok(markers().includes(`dev:${kind.deviceId}`), "null mirror: while the send fails, the marker stays");
  answer = null;
  posted.length = 0;
  await flushChildSettingsResend();
  const post = settingPosts("visible_spaces")[0];
  ok(!!post && (await openedBy(kind, post)) === "null", "null mirror: „no list\" is sent as \"null\"");
  ok(!markers().includes(`dev:${kind.deviceId}`), "null mirror: only now the marker goes");
}

// ── 5) A held value the builder cannot represent keeps the marker ───────────
{
  const kind = await makeIdentity();
  world([kind], [kind]);
  writeGuardianSettingsMirror(kind.deviceId, { language: "de", room_likes: "maybe" }, new Date().toISOString());
  markChildDeviceForResend(kind.deviceId);
  await flushChildSettingsResend();
  ok(settingPosts("language").length === 1, "unrepresentable value: what can be sent is sent");
  ok(markers().includes(`dev:${kind.deviceId}`), "unrepresentable value: the marker stays — not everything went out");
}

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
