// Smoke 3505 — a house between the person's own devices (device sync + Nest).
//
// Aras: left a house on the phone, the PC still showed him in it; a house
// change reached the PC only once the phone was opened, although he has a Nest.
// Now every stored house is one entry of the pot `own_house` (live to the own
// devices, through the Nest to one that was off), and a leave travels there as
// the signed leave.
//
// Checked:
//   1. A scan writes one entry per house (the state a sibling gets over
//      `/space-sync`), live only (no outbox); the same state again sends nothing.
//   2. A change of the house sends a new entry.
//   3. The other own device hands the state to its inbox applier as a house
//      sync from the sending identity; saving that same state sends nothing
//      back (no echo); the same entry again is declined.
//   4. No applier yet (line not up at start): the state waits and goes in when
//      the identity registers.
//   5. The leave goes as its own entry, through the outbox (not live-only).
//   6. The other own device clears the house on a genuine leave of MY
//      membership; not on a leave of another member, not on a failed check,
//      not on a leave signed before a re-join.
//   7. After the leave an older state from a third own device does not bring
//      the house back; a re-join (membership begun after the leave) does.
//   8. Wiring: the leave start notes it, the inbox registers the appliers for
//      page and Haus identities, the app starts the mirror, the delivery rows
//      name the pot.
//   9. The mark of a house cleared here goes with the next scan; a leave is
//      offered on for 30 days, then it goes too (3606).
//
//  10. A house closed on one own device ends on the others (3505s): offered
//      as its death, checked, taken once; nothing for a device without it.
//
// CROSS-CHECKED: with `await ownHouseHooks.purge(item.id);` taken out of
// applyLeft, 6 goes red.
//
// Run: npx tsx tests/own-house-mirror.smoke.mjs

import { readFileSync } from "node:fs";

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
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PHONE = "AC-PHON-1111-2222-3333-4444-0001";
const PC = "AC-PCPC-1111-2222-3333-4444-0001";
const THIRD = "AC-TRDD-1111-2222-3333-4444-0001";
const FOUNDER = "AC-FNDR-1111-2222-3333-4444-0001";
const OTHER = "AC-OTHR-1111-2222-3333-4444-0001";
const SPACE = "space-3505";

const house = (name, joinedAt = "2026-10-01T10:00:00.000Z") => ({
  id: SPACE, name, description: "", color: "blue", founderId: FOUNDER, createdAt: "2026-10-01T09:00:00.000Z",
  members: [
    { deviceId: FOUNDER, displayName: "Gründer", role: "founder", joinedAt: "2026-10-01T09:00:00.000Z" },
    { deviceId: PHONE, displayName: "Aras", role: "member", joinedAt,
      memberDevices: { v: 2, spaceId: SPACE, memberId: PHONE, devices: [{ deviceId: PC }, { deviceId: THIRD }], issuedAt: 1 } },
    { deviceId: OTHER, displayName: "Mia", role: "member", joinedAt: "2026-10-01T11:00:00.000Z" },
  ],
  channels: [], rooms: [], posts: [],
});

/** Switch to one device: its own store with its page identity. */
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
const { DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");

const sent = [];
getDeviceSync().broadcast = async (event) => { sent.push(event); };
const purged = [];
mirror.ownHouseHooks.purge = async (id) => {
  purged.push(id);
  // As purgeSpaceData: out of the list, re-creation guard set.
  store.set("aregoland_spaces", JSON.stringify(JSON.parse(store.get("aregoland_spaces") ?? "[]").filter((s) => s.id !== id)));
  const del = JSON.parse(store.get("aregoland_deleted_spaces") ?? "[]");
  store.set("aregoland_deleted_spaces", JSON.stringify([...del, id]));
};
let leaveGenuine = true;
mirror.ownHouseHooks.verifyLeave = async () => leaveGenuine;

mirror.initOwnHouseMirror();
await wait(1700); // the first scan of init has run (empty store)
sent.length = 0;

const ownHouseEvents = () => sent.filter((e) => e.pot === "own_house");

// ── 1 + 2: the phone writes its house ───────────────────────────────────────
onDevice(PHONE);
putHouse(house("Schule"));
ok(mirror.scanOwnHouses() === 1, "1: a scan writes one entry for the house");
const first = ownHouseEvents()[0];
ok(first?.item?.id === SPACE && first.item.from === PHONE && first.item.payload?.space_id === SPACE,
   "1: the entry carries the house state, sent as the phone's identity in that house");
ok(first?.item?.payload?.name === "Schule" && Array.isArray(first.item.payload.members), "1: it is the full state (name, roster)");
ok(first?.vol === true, "1: the state goes live only — the Nest and the next meeting carry it, not the outbox");
sent.length = 0;
ok(mirror.scanOwnHouses() === 0 && ownHouseEvents().length === 0, "1: the same state again sends nothing");

putHouse(house("Schule am See"));
ok(mirror.scanOwnHouses() === 1 && ownHouseEvents()[0]?.item?.payload?.name === "Schule am See", "2: a change of the house sends a new entry");
const changed = ownHouseEvents()[0].item;
sent.length = 0;

// ── 3: the PC receives it ───────────────────────────────────────────────────
onDevice(PC);
putHouse(house("Schule"));
const applied = [];
const unregisterPc = mirror.registerOwnHouseApplier(PC, (payload, spaceId, sender) => {
  applied.push({ payload, spaceId, sender });
  // What the receive path does: merge and save (here: the state as sent).
  putHouse({ ...house("Schule"), name: payload.name });
});
ok(await mirror.applyOwnHouseItem(changed) === true, "3: the PC takes the phone's entry");
ok(applied.length === 1 && applied[0].spaceId === SPACE && applied[0].sender === PHONE && applied[0].payload.name === "Schule am See",
   "3: it goes to the inbox applier as a house sync from the phone's identity");
ok(mirror.scanOwnHouses() === 0 && ownHouseEvents().length === 0, "3: saving the merged state sends nothing back (no echo)");
ok(await mirror.applyOwnHouseItem(changed) === false && applied.length === 1, "3: the same entry again is declined");
unregisterPc();

// ── 4: no applier yet ───────────────────────────────────────────────────────
onDevice(PHONE);
putHouse(house("Schule im Wald"));
mirror.scanOwnHouses();
const third = ownHouseEvents().at(-1).item;
sent.length = 0;
onDevice(PC);
ok(await mirror.applyOwnHouseItem(third) === true && applied.length === 1, "4: without an applier the state is held, not dropped");
mirror.registerOwnHouseApplier(PC, (payload, spaceId, sender) => {
  applied.push({ payload, spaceId, sender });
  putHouse({ ...house("Schule"), name: payload.name });
});
ok(applied.length === 2 && applied[1].payload.name === "Schule im Wald", "4: it goes in when the identity registers");

// ── 5: the phone leaves ─────────────────────────────────────────────────────
const leave = (over = {}) => ({
  v: 1, space_id: SPACE, member_id: PHONE, device_id: PHONE, founder_id: FOUNDER,
  left_at: Date.parse("2026-10-21T08:00:00.000Z"),
  identity_public_key_jwk: {}, account_key_jwk: {}, account_key_cert: "c", account_signature: "s", ...over,
});
onDevice(PHONE);
sent.length = 0;
mirror.noteOwnHouseLeft(SPACE, leave());
const leftEvent = ownHouseEvents()[0];
ok(leftEvent?.item?.left?.member_id === PHONE && !leftEvent.item.payload, "5: the leave goes as its own entry");
ok(leftEvent && leftEvent.vol !== true, "5: the leave waits in the outbox for a device that is off");
putHouse(null); // cleared on the phone
// At the leave's own time: a scan on today's clock would already drop a
// leave of 21.10. after its 30 days (it did from 20.11.2026 on — 4459i).
ok(mirror.scanOwnHouses(Date.parse("2026-10-21T08:01:00.000Z")) === 0, "5: nothing else goes once the house is cleared on the phone");

// ── 6: the PC clears the house ──────────────────────────────────────────────
onDevice(PC);
ok(await mirror.applyOwnHouseItem({ ...leftEvent.item, left: leave({ member_id: OTHER, device_id: OTHER }) }) === false && purged.length === 0,
   "6: a leave of another member clears nothing here");
leaveGenuine = false;
ok(await mirror.applyOwnHouseItem(leftEvent.item) === false && purged.length === 0, "6: a leave that fails the check clears nothing");
leaveGenuine = true;
const rejoinedPc = house("Schule", "2026-10-21T09:00:00.000Z");
putHouse(rejoinedPc);
ok(await mirror.applyOwnHouseItem(leftEvent.item) === false && purged.length === 0, "6: a leave signed before a re-join clears nothing");
putHouse(house("Schule im Wald"));
ok(await mirror.applyOwnHouseItem(leftEvent.item) === true, "6: a genuine leave of my membership is taken");
ok(purged.length === 1 && purged[0] === SPACE, "6: …and the house is cleared on the PC, without waiting for the founder");
ok(JSON.parse(store.get("aregoland_spaces")).length === 0, "6: the house is gone from the PC's list");

// ── 7: no return through a third own device; a re-join does ─────────────────
const before = applied.length;
ok(await mirror.applyOwnHouseItem({ ...third, from: THIRD, hash: "older", updatedAt: "2026-10-21T09:30:00.000Z" }) === false && applied.length === before,
   "7: an older state from a third own device does not bring the house back");
const rejoin = { ...third, from: PHONE, hash: "rejoined", payload: { ...third.payload,
  members: third.payload.members.map((m) => (m.deviceId === PHONE ? { ...m, joinedAt: "2026-10-21T10:00:00.000Z" } : m)) } };
ok(await mirror.applyOwnHouseItem(rejoin) === true && applied.length === before + 1, "7: a re-join (membership after the leave) comes through");
ok(!JSON.parse(store.get("aregoland_deleted_spaces") ?? "[]").includes(SPACE), "7: …and the re-creation guard is lifted for it");

// ── 9: a house cleared here leaves no mark behind; a leave stays ─────────────
const FOURTH = "AC-FRTH-1111-2222-3333-4444-0001";
const meta = () => JSON.parse(store.get("aregoland_own_house_mirror") ?? "{}");
onDevice(FOURTH);
putHouse({ ...house("Schule"), members: [...house("Schule").members, { deviceId: FOURTH, displayName: "Aras", role: "member", joinedAt: "2026-10-01T12:00:00.000Z" }] });
mirror.scanOwnHouses();
ok(!!meta()[SPACE] && !meta()[SPACE].left, "9: the scan marked the house it offered");
putHouse(null);
store.set("aregoland_deleted_spaces", JSON.stringify([SPACE]));
mirror.scanOwnHouses();
ok(!(SPACE in meta()), "9: once the house is cleared here, its mark goes with the next scan (3606)");
onDevice(PHONE);
mirror.scanOwnHouses(Date.parse("2026-10-22T08:00:00.000Z"));
ok(!!meta()[SPACE]?.left, "9: a leave is still offered on after the house was cleared");
mirror.scanOwnHouses(Date.parse("2026-11-21T08:00:00.000Z"));
ok(!(SPACE in meta()), "9: …and goes after its 30 days");

// ── 10: a house closed on one own device ends on the others (3505s) ────────
// The founder's death notice goes only to the OTHER members; the founder's own
// second device got nothing and kept „Wilkat Familie" as if alive.
const deaths = await import("../src/app/lib/space-death.ts");
const CLOSED = "space-3505s";
const closedHouse = { ...house("Wilkat Familie"), id: CLOSED, founderId: PHONE,
  members: [{ deviceId: PHONE, displayName: "Aras", role: "founder", joinedAt: "2026-10-01T09:00:00.000Z",
    memberDevices: { v: 2, spaceId: CLOSED, memberId: PHONE, devices: [{ deviceId: PC }], issuedAt: 1 } }] };
const death = { v: 1, space_id: CLOSED, founder_id: PHONE, died_at: Date.now() - 60_000,
  founder_identity_public_key_jwk: { kty: "EC" }, founder_account_key_jwk: { kty: "EC" }, founder_account_key_cert: "c", account_signature: "s" };
onDevice(PHONE);
putHouse(closedHouse);
ok(deaths.recordSpaceDeath(death), "10: setup: the phone closed the house");
const offered = mirror.offeredOwnHouseItems().find((i) => i.id === CLOSED);
ok(!!offered?.ended && !offered.payload, "10: the phone offers the closed house as its death, not as a state");
let deathGenuine = true;
mirror.ownHouseHooks.verifyDeath = async () => deathGenuine;
onDevice(PC);
putHouse(closedHouse);
deathGenuine = false;
ok(await mirror.applyOwnHouseItem(offered) === false && !deaths.isSpaceDead(CLOSED), "10: a death that fails the check ends nothing");
deathGenuine = true;
ok(await mirror.applyOwnHouseItem(offered) === true, "10: the PC takes the death");
ok(deaths.isSpaceDead(CLOSED), "10: …and the house stands as closed on the PC too");
ok(await mirror.applyOwnHouseItem(offered) === false, "10: the same death again changes nothing");
onDevice(THIRD);
putHouse(null);
ok(await mirror.applyOwnHouseItem(offered) === false, "10: a device without the house has nothing to end");

// ── 8: wiring ───────────────────────────────────────────────────────────────
const leaveSync = read("src/app/lib/space-leave-sync.ts");
ok(/noteOwnHouseLeft\(spaceId, leave, now\)/.test(leaveSync), "8: starting a leave notes it for the own devices");
const inbox = read("src/app/hooks/use-inbox-listener.ts");
ok(/registerOwnHouseApplier\(identity\.deviceId, ownHouseApplier\(pageInbox\)\)/.test(inbox)
   && /registerOwnHouseApplier\(me\.deviceId, ownHouseApplier\(inbox\)\)/.test(inbox),
   "8: the inbox registers an applier for the page identity and every Haus identity");
ok(/type: 'space_sync', space_id: spaceId/.test(inbox), "8: the applier runs the house-sync receive path");
ok(/initOwnHouseMirror\(\)/.test(read("src/app/components/BackgroundPiece.tsx")), "8: the app starts the mirror");
ok(DELIVERY_RULES.space.mirror.via === "pot" && DELIVERY_RULES.space.mirror.pots.includes("own_house"), "8: the house row names the pot");
ok(DELIVERY_RULES["space-leave"].mirror.via === "pot" && DELIVERY_RULES["space-leave"].mirror.pots.includes("own_house"), "8: the leave row names the pot");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
