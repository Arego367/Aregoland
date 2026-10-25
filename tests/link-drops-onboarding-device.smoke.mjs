// 2958iv — a device that joins an existing account starts under a temporary
// onboarding identity; that identity writes its own entry into the account's
// device list and the nest choices. Linking (addThisDeviceToEudi) gives the
// device a new identity — the old entries must go with it, or they travel to
// the account's other devices as a device that does not exist.
//
// Real functions throughout (createIdentity, account-devices, nest placements,
// addThisDeviceToEudi); only fetch is stubbed.
//
// Runs as:  npx tsx tests/link-drops-onboarding-device.smoke.mjs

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

let linkMode = "ok"; // "ok" | "reject"
globalThis.fetch = async (url, init) => {
  const u = url instanceof Request ? new URL(url.url).pathname : String(url);
  if (u.includes("/identity/link")) {
    if (linkMode === "reject") return { ok: false, status: 500, clone: () => ({ json: async () => ({ error: "boom" }) }) };
    const body = JSON.parse(init.body);
    return { ok: true, status: 200, clone: () => ({ json: async () => ({ linked_identities: [{ device_id: body.device_id }] }) }) };
  }
  throw new Error("offline");
};

const { createIdentity, addThisDeviceToEudi, loadIdentity } = await import("../src/app/auth/identity.ts");
const { announceSelfDevice, getAccountRoster } = await import("../src/app/lib/account-devices.ts");
const { announceSelf: announceNestSelf, getNestPlacements } = await import("../src/app/lib/nest/nest-placement-sync.ts");
// 3835m (card 10): the placement map runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { ensureProfilesInitialized, listProfiles, getActiveProfileId } = await import("../src/app/lib/profiles.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

const HASH = "c0ffee".padEnd(64, "0");
const existing = {
  deviceId: "", alId: null, fskLevel: 18, profile: { displayName: "Lena" },
  isChild: false, guardianIds: [], callsEnabled: true, maxCallParticipants: 2,
};
const rosterIds = () => getAccountRoster().map((d) => d.deviceId);
const nestIds = () => Object.keys(getNestPlacements());

// The door screen: the onboarding identity records itself.
async function onboardingDevice() {
  store.clear();
  const onboarding = await createIdentity("");
  announceSelfDevice();
  announceNestSelf();
  ensureProfilesInitialized(onboarding.deviceId);
  return onboarding.deviceId;
}

// 1) Link succeeds → the onboarding id is gone from both lists.
{
  const oldId = await onboardingDevice();
  ok(rosterIds().includes(oldId), "1: precondition — onboarding id stands in the device list");
  ok(nestIds().includes(oldId), "1: precondition — onboarding id stands in the nest choices");
  linkMode = "ok";
  const linked = await addThisDeviceToEudi(HASH, existing, "Handy");
  ok(linked.deviceId !== oldId && loadIdentity()?.deviceId === linked.deviceId, "1: the link gave this device a new id");
  ok(!rosterIds().includes(oldId), `1: device list no longer carries the onboarding id (has ${JSON.stringify(rosterIds())})`);
  ok(!nestIds().includes(oldId), `1: nest choices no longer carry the onboarding id (has ${JSON.stringify(nestIds())})`);
  // 2958iw: the active profile entry names the real device now; its own id
  // (the snapshot key) stays.
  const own = listProfiles().find((p) => p.id === getActiveProfileId());
  ok(own?.deviceId === linked.deviceId && own?.id === oldId, `1: the active profile names the new device (${JSON.stringify(own)})`);
  announceSelfDevice();
  announceNestSelf();
  ok(JSON.stringify(rosterIds()) === JSON.stringify([linked.deviceId]), "1: only the real post-link id is listed");
  ok(JSON.stringify(nestIds()) === JSON.stringify([linked.deviceId]), "1: only the real post-link id has a nest choice");
}

// 2) Link refused → nothing changes, the device keeps its own entry.
{
  const oldId = await onboardingDevice();
  linkMode = "reject";
  let threw = false;
  try { await addThisDeviceToEudi(HASH, existing, "Handy"); } catch { threw = true; }
  ok(threw && loadIdentity()?.deviceId === oldId, "2: refused link keeps the onboarding identity");
  ok(rosterIds().includes(oldId), "2: … and its own device-list entry");
  ok(nestIds().includes(oldId), "2: … and its own nest choice");
  ok(listProfiles().find((p) => p.id === getActiveProfileId())?.deviceId === oldId, "2: … and its profile entry");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
