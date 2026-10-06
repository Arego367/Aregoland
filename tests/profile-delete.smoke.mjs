// „Profildaten löschen" (Wolke → Daten löschen) — what the row deletes.
//
// HOLDS:
//   P1  the stored profile is gone and the withdrawal for the contacts is set
//   P2  the name in the identity is gone too — the profile form falls back to
//       it, so it would still show the first name after the deletion
//   P3  a nameless account's placeholder (device fingerprint) stays untouched
//   P4  the rest of the identity stays (account and AL-ID remain)
//   P5  the deletion travels to the person's other own devices: the profile
//       pot offers its emptied value (`null`) with a fresh stamp
//   P6  the receiving own device runs the same deletion (profile, name,
//       withdrawal) — and the deletion coming in again changes nothing: the
//       withdrawal is set once, its time does not move, nothing is resent
//   P7  an older deletion does not beat a newer profile there (last writer
//       wins), and a later save brings the profile back on the deleted device
//
// Wiring the engine (`initSyncEngine`) is what a running app does; the
// transport is never reached here (`broadcast` fails offline, caught).
//
// Runs as:  npx tsx tests/profile-delete.smoke.mjs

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
globalThis.fetch = async () => { throw new Error("offline"); };

globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { deleteOwnProfileData, initOwnProfileSync } = await import("../src/app/lib/own-profile-sync.ts");
const { initSyncEngine, buildFullState, applySyncState } = await import("../src/app/lib/sync-engine.ts");
const { isMyProfileDeleted } = await import("../src/app/lib/shared-contact-profiles.ts");

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log("✓ " + label); }
  else { failed++; console.log("✗ " + label); }
}

const ID = "aregoland_identity";
const PROFILE = "aregoland_profile";
const FINGERPRINT = "0123456789abcdef01234567";

{
  store.clear();
  store.set(ID, JSON.stringify({ deviceId: FINGERPRINT, displayName: "Bruno Beispiel", alId: "bruno" }));
  store.set(PROFILE, JSON.stringify({ firstName: "Bruno", lastName: "Beispiel" }));
  let signals = 0;
  addEventListener("aregoland-profile-updated", () => { signals++; });
  deleteOwnProfileData();
  ok(!store.has(PROFILE), "P1 stored profile gone");
  ok(isMyProfileDeleted(), "P1 … withdrawal for the contacts set");
  ok(signals === 1, "P1 … profile-updated fired once (sends the withdrawal)");
  const id = JSON.parse(store.get(ID));
  ok(id.displayName === "", "P2 name in the identity gone");
  ok(id.deviceId === FINGERPRINT && id.alId === "bruno", "P4 account and AL-ID stay");
}

{
  store.clear();
  store.set(ID, JSON.stringify({ deviceId: FINGERPRINT, displayName: FINGERPRINT }));
  deleteOwnProfileData();
  ok(JSON.parse(store.get(ID)).displayName === FINGERPRINT, "P3 fingerprint placeholder untouched");
}

const DELETED_AT = "aregoland_profile_deleted_at";
const SYNC_AT = "aregoland_own_profile_sync_at";
const ownProfileOffer = () => (buildFullState((p) => p === "own_profile").pots.own_profile ?? [])[0];
const asDevice = () => {
  store.clear();
  store.set(ID, JSON.stringify({ deviceId: FINGERPRINT, displayName: "Bruno Beispiel", alId: "bruno" }));
  store.set(PROFILE, JSON.stringify({ firstName: "Bruno", lastName: "Beispiel" }));
};
const stateOf = (entry) => ({ type: "sync_state", full: false, maxSeq: 0, pots: { own_profile: [entry] }, ts: new Date().toISOString() });

// ── P5: the deleting device offers the emptied value ────────────────────────
let deletion;
{
  asDevice();
  store.set(SYNC_AT, "2026-01-01T00:00:00.000Z");
  // Wired as the app does at start, with the profile stored.
  initOwnProfileSync();
  initSyncEngine();
  deleteOwnProfileData();
  deletion = ownProfileOffer();
  ok(deletion && deletion.value === null, "P5 profile pot offers the deletion (value null)");
  ok(deletion && Date.parse(deletion.updatedAt) > Date.parse("2026-01-01T00:00:00.000Z"), "P5 … with a fresh stamp");
}

// ── P6: another own device receives it ───────────────────────────────────────
{
  asDevice();
  store.set(SYNC_AT, "2026-01-01T00:00:00.000Z");
  let signals = 0;
  const count = () => { signals++; };
  addEventListener("aregoland-profile-updated", count);
  await applySyncState(stateOf(deletion), "peer");
  ok(!store.has(PROFILE), "P6 receiving device: profile gone");
  ok(JSON.parse(store.get(ID)).displayName === "", "P6 … name in the identity gone");
  ok(isMyProfileDeleted(), "P6 … withdrawal for the contacts set");
  ok(signals === 1, "P6 … profile-updated fired once (sends the withdrawal)");
  const withdrawnAt = store.get(DELETED_AT);
  // The same deletion again, as a later full state brings it (stamp lowered so
  // LWW lets it through — the local half itself must stay idempotent).
  store.set(SYNC_AT, "2026-01-01T00:00:00.000Z");
  await new Promise((r) => setTimeout(r, 5));
  await applySyncState(stateOf(deletion), "peer");
  ok(store.get(DELETED_AT) === withdrawnAt, "P6 deletion again: withdrawal time unchanged");
  ok(signals === 1, "P6 … and nothing sent again");
  removeEventListener("aregoland-profile-updated", count);
}

// ── P7: last writer wins ────────────────────────────────────────────────────
{
  asDevice();
  store.set(SYNC_AT, new Date(Date.now() + 60_000).toISOString());
  await applySyncState(stateOf(deletion), "peer");
  ok(store.has(PROFILE) && !isMyProfileDeleted(), "P7 newer profile here: older deletion declined");

  // Back on a deleted device: a later save elsewhere re-creates the profile.
  asDevice();
  store.delete(PROFILE);
  store.set(DELETED_AT, deletion.updatedAt);
  store.set(SYNC_AT, deletion.updatedAt);
  const saved = { firstName: "Bruno", lastName: "Neu" };
  await applySyncState(stateOf({ id: "v", value: { ...saved, displayName: "Bruno Neu" }, updatedAt: new Date(Date.now() + 1000).toISOString() }), "peer");
  ok(JSON.parse(store.get(PROFILE) ?? "{}").lastName === "Neu", "P7 later save re-creates the profile");
  ok(!isMyProfileDeleted(), "P7 … and the withdrawal no longer holds");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
