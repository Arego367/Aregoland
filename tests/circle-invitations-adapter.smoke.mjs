// 4012a — a circle invitation's records on this device run on the core
// (card 6 6.141 part 5a, for card 11): `group-invite-uncheckable.ts`,
// `group-invite-status.ts` and `group-invitation-done.ts` are the adapters.
// This drives the real adapters over the real core.
//
//   1 an uncheckable invitation: noted with the event, one row per sender, dropped with the event, an unknown drop fires nothing
//   2 the invite result: noted with the event; „lost" when not every member was supplied; the outbox's own state decides between „arrived" and „on-the-way"; dropped with the event
//   3 a done invitation: noted once, the group store's predicate clears only the groups it calls over, dismissed with the event
//
// MUTANT (tests/mutants/tests/circle-invitations-adapter.smoke.mjs.patch):
// the status adapter answers the outbox's question without the outbox → ✗ 2.
//
// Lauf: npx tsx tests/circle-invitations-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e?.type); return true; };
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const unc = await import("../src/app/lib/group-invite-uncheckable.ts");
const st = await import("../src/app/lib/group-invite-status.ts");
const done = await import("../src/app/lib/group-invitation-done.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const mine = (prefix) => events.filter((e) => typeof e === "string" && e.startsWith(prefix)).length;

events.length = 0;
const a = unc.noteUncheckableInvitation("dev-A", 1000);
const b = unc.noteUncheckableInvitation("dev-B", 2000);
const again = unc.noteUncheckableInvitation("dev-A", 3000);
const rows = unc.loadUncheckableInvitations();
const unknown = unc.dropUncheckableInvitation("nope");
const firedBefore = mine("aregoland-uncheckable");
const gone = unc.dropUncheckableInvitation("dev-B");
ok(a && b && again && rows.length === 2 && rows[1].senderDeviceId === "dev-A" && rows[1].at === 3000 && unknown && firedBefore === 3 && gone
  && mine("aregoland-uncheckable") === 4 && unc.loadUncheckableInvitations().length === 1,
  "1: one row per sender, the event on every change and on no other", JSON.stringify({ rows, events }));

events.length = 0;
st.noteGroupInviteResult("grp-1", false);
const lost = st.groupInviteStatus("grp-1");
st.noteGroupInviteResult("grp-1", true);
const arrived = st.groupInviteStatus("grp-1");
// 4348: the outbox lies in the travelling pot, on a pair room of this device.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "me1" }));
const pe = await import("../src/app/lib/group-event-pending.ts");
pe.writeGroupEventPending("me1:peer1", [{ key: "announce:grp-1", evt: { action: "group_announce", groupId: "grp-1" } }]);
const onTheWay = st.groupInviteStatus("grp-1");
pe.writeGroupEventPending("me1:peer1", []);
st.dropGroupInviteResult("grp-1");
st.dropGroupInviteResult("grp-1");
ok(lost === "lost" && arrived === "arrived" && onTheWay === "on-the-way" && st.groupInviteStatus("grp-1") === null && mine("aregoland-group-invite-status") === 3,
  "2: lost, then arrived, then on the way while the outbox holds it; dropped once with the event", JSON.stringify({ lost, arrived, onTheWay, events }));

events.length = 0;
done.noteDoneGroupInvitation("g1");
done.noteDoneGroupInvitation("g1");
done.noteDoneGroupInvitation("g2");
done.noteDoneGroupInvitation("g3");
const asked = [];
done.clearDoneGroupInvitationsWhere((id) => { asked.push(id); return id === "g2"; });
const left = done.loadDoneGroupInvitations().map((d) => d.groupId);
const dismissed = done.dismissDoneGroupInvitation("g1");
ok(left.join() === "g1,g3" && asked.join() === "g1,g2,g3" && dismissed && done.loadDoneGroupInvitations().map((d) => d.groupId).join() === "g3"
  && mine("aregoland-group-invitations-held") === 5,
  "3: noted once, the predicate clears only what it calls over, dismissed with the event", JSON.stringify({ left, asked, events }));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
