// Bookings and time blocks over the core (4025, card 5 part 8): what the
// adapters add to the core's answers.
//
//  1. Do-not-disturb before the cards module stands is „no block" (an
//     incoming message right after the start must not throw), after it the
//     running block's.
//  2. The very block object comes back where the rule keeps it: the blocks
//     of a day, the block on a day without a pause, the blocks after a
//     removed substitute and after a pause followed its appointment — an
//     unchanged block keeps its reference, so the sync does not send it again.
//  3. A moderator's sync over the line lays only the sender's own templates
//     of that Haus and fires the change event; an action on a template I do
//     not moderate is not mine to distribute and changes nothing.
//  4. A new template's slot ids come first, then the template's id.
//
// Measured mutant (shipped: tests/mutants/tests/bookings-blocks-adapter.smoke.mjs.patch):
// `blocksOnDate` hands back the core's copies instead of the caller's blocks
// → 2 goes red.
//
// Runs as:  TZ=Europe/Berlin npx tsx tests/bookings-blocks-adapter.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const events = [];
const sent = [];
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => {
  if (e.type === "aregoland:booking-changed") events.push(e.type);
  if (e.type === "aregoland-send-booking-relay") sent.push(e.detail);
  return true;
};
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

const dnd = { enabled: true, allowedContacts: [], notificationMode: "silent" };
const work = { id: "w", name: "Arbeit", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: "00:00", endTime: "23:59", isInterruptible: false, priority: 0, doNotDisturb: dnd };
store.set("aregoland_calendar_time_blocks", JSON.stringify([work]));

const { getActiveBlockDND } = await import("../src/app/lib/block-dnd.ts");
const before = getActiveBlockDND(new Date(2026, 9, 26, 10, 0));
ok(before === null, "1: no block do-not-disturb before the cards module stands");

const { whenCards } = await import("../src/app/lib/core/app-core.ts");
await whenCards();
const after = getActiveBlockDND(new Date(2026, 9, 26, 10, 0));
ok(after?.blockId === "w" && after.mode === "silent", "1: the running block's do-not-disturb once it stands");

const { blocksOnDate, resolveBlockOnDate, stripSubstituteRefs } = await import("../src/app/lib/block-substitute.ts");
const { reconcileEventPauses } = await import("../src/app/lib/block-pause.ts");
const a = { ...work, id: "a", exceptions: [{ id: "e", startDate: "2026-10-27", endDate: "2026-10-27", substituteBlockId: "b" }] };
const b = { ...work, id: "b", name: "Ersatz" };
const c = { ...work, id: "c", exceptions: [{ id: "p", startDate: "2026-10-26", endDate: "2026-10-26", eventId: "ev1" }] };
const all = [a, b, c];
const monday = blocksOnDate(all, "2026-10-26", 0);
ok(monday.length === 2 && monday[0] === a && monday[1] === b, "2: the blocks of a day are the caller's objects");
const tuesday = blocksOnDate(all, "2026-10-27", 1);
ok(tuesday[0] !== a && tuesday[0].name === "Ersatz" && tuesday[1] === b && tuesday[2] === c, "2: a substitute is new, the others are the caller's");
ok(resolveBlockOnDate(b, "2026-10-27", all) === b, "2: the block on a day without a pause is the block itself");
const stripped = stripSubstituteRefs(all, "b");
ok(stripped[0] !== a && stripped[0].exceptions[0].substituteBlockId === undefined && stripped[1] === b && stripped[2] === c, "2: only the block that named the removed one is new");
const ev1 = { id: "ev1", title: "Arzt", date: "2026-10-26", startTime: "10:00", duration: "1h" };
const keep = { id: "ev2", title: "Bleibt", date: "2026-10-26", startTime: "08:00", duration: "1h" };
const followed = reconcileEventPauses(all, [ev1, keep], [keep]);
ok(followed !== null && followed[0] === a && followed[1] === b && followed[2] !== c, "2: a pause follows its appointment, the other blocks stay the same objects");
ok(reconcileEventPauses(all, [ev1, keep], [ev1, keep]) === null, "2: nothing to follow when the appointments are the same objects");

const { applyIncomingSync, applyRelayAction } = await import("../src/app/lib/booking-sync.ts");
const { loadTemplates, addTemplate } = await import("../src/app/lib/booking.ts");
const MOD = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ME = "b1b1b1b1b1b1b1b1b1b1b1b1";
store.set("aregoland_booking_templates", JSON.stringify([{ id: "other-house", spaceId: "h2", createdBy: MOD, slots: [] }]));
events.length = 0;
applyIncomingSync("h1", MOD, [
  { id: "t1", spaceId: "h1", createdBy: MOD, slots: [] }, { id: "forged", spaceId: "h1", createdBy: "someone-else", slots: [] },
], [], ME);
ok(loadTemplates().map((t) => t.id).join(",") === "other-house,t1", "3: a sync lays only the sender's own templates of that Haus");
ok(events.length === 1, "3: and fires the change event");
events.length = 0;
ok(applyRelayAction({ kind: "book_slot", spaceId: "h1", templateId: "t1", slotId: "s", memberId: "x" }, ME) === false, "3: an action on a template I do not moderate is not mine to distribute");
ok(events.length === 0, "3: and changes nothing");

let n = 0;
globalThis.crypto.randomUUID = () => `id-${++n}`;
const made = addTemplate({ spaceId: "h1", title: "Sprechtag", createdBy: "m", date: "2026-11-05", startTime: "14:00", endTime: "14:40", slotDuration: 20, slotFlex: "fixed", breakBetween: 0, maxBookingsPerMember: 1 });
ok(made.slots.map((s) => s.id).join(",") === "id-1,id-2" && made.id === "id-3" && made.slots.every((s) => s.templateId === "id-3"), "4: slot ids first, then the template's");

if (fails) { console.log(`\n${fails} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
