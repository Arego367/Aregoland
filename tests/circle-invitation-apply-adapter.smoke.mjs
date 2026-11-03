// 4012e — a circle invitation taken in on this device runs on the core (card 6
// 6.141 part 5e, for card 11): `group-invitation-apply.ts` is the adapter, the
// core asks every read and write of the other modules one at a time. This
// drives the real adapters over the real core with a small recording world.
//
//   1 applying a fresh invitation writes meta → mirror → chat card → areas, each with exactly its own arguments
//   2 a founder proof that no longer holds writes nothing
//   3 parking records the FACT of the question: one that did not get out is not „asked"
//   4 the drain takes back a yes it stored itself when the proof no longer holds
//
// MUTANT (tests/mutants/tests/circle-invitation-apply-adapter.smoke.mjs.patch):
// the adapter hands the core's turn on to the module → ✗ 1.
//
// Lauf: npx tsx tests/circle-invitation-apply-adapter.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const A = await import("../src/app/lib/group-invitation-apply.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

/** A fresh device: nothing stands, every write is taken; `log` gets each write with its arguments. */
function world(o = {}) {
  const log = [];
  const w = { metas: {}, members: {}, admitted: [], ...o };
  const wr = (fn, ret) => (...a) => { log.push([fn, ...a]); return typeof ret === "function" ? ret(...a) : ret; };
  const d = {
    mayJoin: (g) => w.admitted.includes(g), admission: () => w.admission ?? "guardian",
    myGuardian: (s) => s === "par1", markAdmitted: wr("markAdmitted", (g) => { w.admitted.push(g); return true; }),
    held: () => null, accountProven: (a, b) => a === b, undismiss: wr("undismiss"), dismissed: () => false,
    askGuardian: wr("askGuardian", () => w.askOk ?? true), digest: () => "rd", hold: wr("hold"),
    removedByMe: () => false, binding: async () => w.verdict ?? { kind: "unbound" }, rejections: () => 0,
    ended: () => false, readmit: wr("readmit"), meta: (g) => w.metas[g] ?? null,
    saveMeta: wr("saveMeta", (m) => { w.metas[m.id] = m; }), avatar: () => undefined, unknown: () => false,
    arrival: (by, c) => ({ by, c }), iso: () => "2026-11-03T12:00:00.000Z", members: (g) => w.members[g] ?? [],
    mirror: wr("mirror", (a) => { w.members[a.groupId] = a.members; }), addMember: wr("addMember"),
    hasChat: () => false, saveChat: wr("saveChat", () => true), clock: () => "12:00", now: () => 5,
    areas: wr("areas"), heldAll: () => w.held ?? [], clearAdmission: wr("clearAdmission"), retire: wr("retire", () => true),
  };
  return { d, log };
}

const inv = (o = {}) => ({ groupId: "g1", name: "Kreis", members: [{ deviceId: "inv1", role: "owner" }, { deviceId: "me1" }], senderDeviceId: "inv1", fromInvitation: true, heldAt: 1, areas: { kochen: true }, ...o });
const ME = { deviceId: "me1", displayName: "Ich" };

{
  const { d, log } = world();
  const r = await A.applyHeldGroupInvitationFrom(d, inv(), ME);
  const order = log.map((x) => x[0]).join(",");
  const areas = log.find((x) => x[0] === "areas");
  ok(order === "readmit,saveMeta,mirror,saveChat,areas" && r?.name === "Kreis" && r.chatWasNew === true
    && areas.length === 4 && areas[1] === "g1" && areas[2].kochen === true && areas[3] === "inv1",
    "1: meta → mirror → chat card → areas, each with exactly its own arguments", JSON.stringify({ order, r, areas }));
}
{
  const { d, log } = world({ verdict: { kind: "reject" } });
  const r = await A.applyHeldGroupInvitationFrom(d, inv(), ME);
  ok(r === null && log.length === 0, "2: a founder proof that no longer holds writes nothing", JSON.stringify(log));
}
{
  const { d, log } = world({ askOk: false });
  A.parkGroupInvitationFrom(d, inv({ guardianAsked: true }), { me: "me1", inviterName: "Ina" });
  const held = log.find((x) => x[0] === "hold")?.[1];
  ok(held?.guardianAsked === false && log.some((x) => x[0] === "askGuardian"), "3: a question that did not get out is not „asked\"", JSON.stringify(log));
}
{
  const { d, log } = world({ held: [inv({ senderDeviceId: "par1" })], verdict: { kind: "reject" } });
  const r = await A.drainOnceFrom(d, ME);
  ok(Array.isArray(r) && r.length === 0 && log.map((x) => x[0]).join(",") === "markAdmitted,clearAdmission,retire,undismiss",
    "4: the drain takes back a yes it stored itself", JSON.stringify(log.map((x) => x[0])));
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
