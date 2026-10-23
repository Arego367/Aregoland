// 3510ad — the house reaches an own device that was off, through the Nest
// (Aras 3510p: „auch Nest soll diese Infos aufnehmen und verteilen").
//
// End to end through the parts that really carry it, with only the network
// between them left out:
//   phone — the house in the pot `own_house` (own-house-mirror.ts), exported
//           as the Nest push does (`exportChangesSince`, sync-engine.ts);
//   Nest  — the real store of daemon/nest (`openSyncStore`): it takes the
//           push, keeps it, and hands it out on a pull (`changesSince`);
//   PC    — off while the phone pushed; on start it pulls from the Nest, the
//           answer goes into the sync engine as the bridge passes it
//           (`applySyncState(…, "nest")`), and the house arrives at the PC's
//           house applier as a house sync from the phone's identity.
// Checked as well: a changed house reaches the PC again on its next pull, a
// leave made on the phone clears the house on the PC from the Nest alone
// (3505, P152), and
// the founder's second device gets the house the same way (the founder's
// account, 3510ab).
//
// Run: npx tsx tests/nest-own-house.smoke.mjs

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let store = new Map();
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PHONE = "AC-PHON-1111-2222-3333-4444-0001";
const PC = "AC-PCPC-1111-2222-3333-4444-0001";
const MEMBER = "AC-MEMB-1111-2222-3333-4444-0001";
const SPACE = "space-3510ad";
// The phone is the founder; the PC is its sibling in the founder's entry.
const house = (name) => ({
  id: SPACE, name, description: "", color: "blue", founderId: PHONE, createdAt: "2026-10-01T09:00:00.000Z",
  members: [
    { deviceId: PHONE, displayName: "Aras", role: "founder", joinedAt: "2026-10-01T09:00:00.000Z",
      memberDevices: { v: 2, spaceId: SPACE, memberId: PHONE, devices: [{ deviceId: PC }], issuedAt: 1 } },
    { deviceId: MEMBER, displayName: "Mia", role: "member", joinedAt: "2026-10-01T11:00:00.000Z" },
  ],
  channels: [], rooms: [], posts: [],
});
const stores = new Map();
function onDevice(id) {
  if (!stores.has(id)) {
    const s = new Map();
    s.set("aregoland_identity", JSON.stringify({ deviceId: id, displayName: "Aras", publicKeyJwk: { kty: "EC" } }));
    stores.set(id, s);
  }
  store = stores.get(id);
}
const putHouse = (h) => store.set("aregoland_spaces", JSON.stringify(h ? [h] : []));

onDevice(PHONE);
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const mirror = await import("../src/app/lib/own-house-mirror.ts");
const engine = await import("../src/app/lib/sync-engine.ts");
const { openNestStore } = await import("../daemon/nest/account-store.js");
const { openSyncStore } = await import("../daemon/nest/sync-store.js");
getDeviceSync().broadcast = async () => {};
mirror.initOwnHouseMirror();
engine.initSyncEngine();
await wait(1700);

const dir = mkdtempSync(join(tmpdir(), "nest-own-house-"));
const nest = openSyncStore(openNestStore(dir).db);

/** The bridge's own step: Nest changes → the engine's state event (nest-sync-bridge.ts `toStateEvent`). */
const asStateEvent = (changes, full, maxSeq) => {
  const pots = {};
  for (const c of changes) if (c.op === "upsert") (pots[c.pot] ??= []).push(c.item);
  return { type: "sync_state", full, maxSeq, pots, removes: {}, tombstones: {}, ts: new Date().toISOString() };
};

try {
  // ── phone: writes the house, pushes to the Nest; the PC is off ────────────
  onDevice(PHONE);
  putHouse(house("Werkstatt"));
  ok(mirror.scanOwnHouses() === 1, "phone: the house is one entry of own_house");
  let pushed = engine.exportChangesSince(null);
  const entry = pushed.changes.find((c) => c.pot === "own_house" && c.id === SPACE);
  ok(!!entry && entry.item?.payload?.name === "Werkstatt", "phone: the Nest push carries it (live-only entries go to the Nest too)");
  const taken = nest.applyChanges(pushed.changes);
  ok(taken.applied >= 1, "Nest: the store takes the push");

  // ── PC: comes on, pulls from the Nest ─────────────────────────────────────
  onDevice(PC);
  putHouse(null);
  const applied = [];
  mirror.registerOwnHouseApplier(PC, (payload, spaceId, sender) => {
    applied.push({ payload, spaceId, sender });
    putHouse({ ...house(payload.name) });
  });
  let page = nest.changesSince(0);
  ok(page.changes.some((c) => c.pot === "own_house" && c.id === SPACE), "Nest: a pull from the start hands the house out");
  await engine.applySyncState(asStateEvent(page.changes, true, page.maxSeq), "nest");
  await wait(50);
  ok(applied.length === 1 && applied[0].spaceId === SPACE && applied[0].sender === PHONE && applied[0].payload.name === "Werkstatt",
    "PC (was off): the house arrives at its house applier, from the phone's identity");
  ok(JSON.parse(store.get("aregoland_spaces") ?? "[]")[0]?.name === "Werkstatt", "PC: the house stands in its list");
  const mark = page.maxSeq;

  // ── phone changes the house; the PC pulls again ───────────────────────────
  onDevice(PHONE);
  putHouse(house("Werkstatt Nord"));
  mirror.scanOwnHouses();
  pushed = engine.exportChangesSince(null);
  nest.applyChanges(pushed.changes);
  onDevice(PC);
  page = nest.changesSince(mark);
  await engine.applySyncState(asStateEvent(page.changes, false, page.maxSeq), "nest");
  await wait(50);
  ok(applied.length === 2 && applied[1].payload.name === "Werkstatt Nord", "PC: the change reaches it on its next pull (delta from its mark)");

  // ── 3505 (P152): the phone LEAVES a house it is a member of; the PC was
  // off and the phone is off again when the PC starts — the leave comes from
  // the Nest alone and clears the house on the PC.
  const LEFT = "space-3505-leave";
  const memberHouse = {
    id: LEFT, name: "Verein", description: "", color: "blue", founderId: MEMBER, createdAt: "2026-10-01T09:00:00.000Z",
    members: [
      { deviceId: MEMBER, displayName: "Mia", role: "founder", joinedAt: "2026-10-01T09:00:00.000Z" },
      { deviceId: PHONE, displayName: "Aras", role: "member", joinedAt: "2026-10-02T09:00:00.000Z",
        memberDevices: { v: 2, spaceId: LEFT, memberId: PHONE, devices: [{ deviceId: PC }], issuedAt: 1 } },
    ],
    channels: [], rooms: [], posts: [],
  };
  const purged = [];
  mirror.ownHouseHooks.verifyLeave = async () => true;
  mirror.ownHouseHooks.purge = async (id) => {
    purged.push(id);
    store.set("aregoland_spaces", JSON.stringify(JSON.parse(store.get("aregoland_spaces") ?? "[]").filter((h) => h.id !== id)));
  };
  onDevice(PC);
  store.set("aregoland_spaces", JSON.stringify([...JSON.parse(store.get("aregoland_spaces") ?? "[]"), memberHouse]));
  const markBeforeLeave = nest.changesSince(0).maxSeq;
  onDevice(PHONE);
  mirror.noteOwnHouseLeft(LEFT, {
    v: 1, space_id: LEFT, member_id: PHONE, device_id: PHONE, founder_id: MEMBER, left_at: Date.parse("2026-10-21T08:00:00.000Z"),
    identity_public_key_jwk: {}, account_key_jwk: {}, account_key_cert: "c", account_signature: "s",
  });
  pushed = engine.exportChangesSince(null);
  ok(pushed.changes.some((c) => c.pot === "own_house" && c.id === LEFT && c.item?.left), "phone: the leave goes out in the Nest push");
  nest.applyChanges(pushed.changes);
  onDevice(PC);
  page = nest.changesSince(markBeforeLeave);
  await engine.applySyncState(asStateEvent(page.changes, false, page.maxSeq), "nest");
  await wait(50);
  ok(purged.includes(LEFT), "PC (was off, phone off again): the leave from the Nest clears the house");
  ok(!JSON.parse(store.get("aregoland_spaces") ?? "[]").some((h) => h.id === LEFT), "PC: the house left is gone from its list");
  ok(JSON.parse(store.get("aregoland_spaces") ?? "[]").some((h) => h.id === SPACE), "PC: the other house stays");
} catch (err) {
  fail++;
  console.error("✗ run aborted:", err);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
