// The Aregoland house's placeholder member „aregoland" is no device (3886b):
// booking and absence relays never go to it, and the start drain of the
// room-task, booking and absence queues runs only where a line stands —
// before, every start logged „nicht erreicht · keine Leitung" to
// device=aregoland (4720c, #224/#226).
//
//  1. requestBookingSyncFrom("aregoland") dispatches no booking relay;
//     to a real moderator it dispatches exactly one (counter-check).
//  2. requestAbsenceSyncFrom("aregoland") (no house saved → [founderId])
//     dispatches no absence relay; to a real founder exactly one.
//  3. Every start-drain loop under list*PendingRooms() in
//     use-calendar-sync-outbox.ts asks isConnected first.
//
// Measured mutant (shipped: tests/mutants/tests/house-placeholder-relay.smoke.mjs.patch):
// the booking guard gone → 1 goes red.
//
// Runs as:  npx tsx tests/house-placeholder-relay.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const sent = [];
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => {
  if (e.type === "aregoland-send-booking-relay" || e.type === "aregoland-send-absence-relay") sent.push({ type: e.type, to: e.detail.targetUserId });
  return true;
};
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
}

let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"}: ${m}`); if (!c) fails++; };

const ME = "me00000000000000";
const OTHER = "other00000000000";

// Since 4460av the booking relay asks card 5 (`relayTo`): the core is loaded first.
const { whenCards } = await import("../src/app/lib/core/app-core.ts");
await whenCards();
const { requestBookingSyncFrom } = await import("../src/app/lib/booking-sync.ts");
const { requestAbsenceSyncFrom } = await import("../src/app/lib/absence-sync.ts");

sent.length = 0;
await requestBookingSyncFrom("aregoland", "s1", ME);
ok(sent.length === 0, `booking: no relay to the placeholder (${JSON.stringify(sent)})`);
await requestBookingSyncFrom(OTHER, "s1", ME);
ok(sent.length === 1 && sent[0].to === OTHER, "booking counter-check: one relay to a real moderator");

sent.length = 0;
await requestAbsenceSyncFrom("aregoland", "s1", ME);
ok(sent.length === 0, `absence: no relay to the placeholder (${JSON.stringify(sent)})`);
await requestAbsenceSyncFrom(OTHER, "s1", ME);
ok(sent.length === 1 && sent[0].to === OTHER, "absence counter-check: one relay to a real founder");

const src = readFileSync(new URL("../src/app/hooks/use-calendar-sync-outbox.ts", import.meta.url), "utf8");
const loops = [...src.matchAll(/for \(const roomId of (list\w*PendingRooms)\(\)\) \{\n([^\n]*)/g)];
ok(loops.length >= 5, `start drain: ${loops.length} loops found`);
for (const [, list, body] of loops) ok(body.includes("manager.isConnected(roomId)"), `start drain ${list}: only where the line stands`);

if (fails) { console.error(`${fails} Pruefung(en) rot`); process.exit(1); }
console.log("Alle Pruefungen gruen");
