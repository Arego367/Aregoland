// 4012f — a circle group moving onto a bound id runs on the core (card 6
// 6.141 part 5f, for card 11.36): `group-move.ts` is the adapter, the core
// asks every read and write of the other modules one at a time. This drives
// the real adapters over the real core with a small recording world.
//
//   1 my own move: the book first, stamm data, founder proof, every pot, the old id taken down — in that order
//   2 a follow onto a target the book already sends elsewhere moves nothing
//   3 an announcement passes on the account-signed proof over exactly this move, and not on a bent one
//   4 the proof an announcement carries signs the move's own text
//
// MUTANT (tests/mutants/tests/circle-group-move-adapter.smoke.mjs.patch): the
// adapter hands the core's turn on to the module → ✗ 1.
//
// Lauf: npx tsx tests/circle-group-move-adapter.smoke.mjs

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
const M = await import("../src/app/lib/group-move.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const OLD = "group-old11111111", NEW = "group-gold11111";
function world(o = {}) {
  const log = [];
  const w = { metas: {}, members: {}, moves: {}, ...o };
  const wr = (fn, ret) => (...a) => { log.push([fn, ...a]); return typeof ret === "function" ? ret(...a) : ret; };
  const pots = Object.fromEntries(["moments", "pinboard", "polls", "bring", "food", "timetable", "costs", "budget", "areaState", "settings", "attachments", "chatMove", "pendingFiles"].map((k) => [k, wr(k)]));
  const d = {
    ...pots,
    muted: () => false, setMuted: wr("setMuted"), readDraft: () => null, writeDraft: wr("writeDraft"), clearDraft: wr("clearDraft"),
    derive: async () => NEW, begin: wr("begin", (f, t) => (w.moves[f] ??= t)), meta: (id) => w.metas[id] ?? null,
    saveMeta: wr("saveMeta", (m) => { w.metas[m.id] = m; }), members: (id) => w.members[id] ?? [],
    saveMembers: wr("saveMembers", (id, m) => { w.members[id] = m; }), refreshProof: wr("refreshProof", async () => {}),
    deleteMembers: wr("deleteMembers"), deleteMeta: wr("deleteMeta"), removePending: wr("removePending"), purge: wr("purge"), finish: wr("finish"),
    isRoom: (id) => id.startsWith("group-"), isBound: (id) => id.startsWith("group-g"), allMoves: () => [], chat: () => null, saveChat: wr("saveChat"),
    openMoves: () => [], memberGroupIds: () => Object.keys(w.members), kreisIdentity: () => null, kreisDevice: () => "dev",
    mine: async () => true, foreignOwner: () => false, unannounced: () => [], ownLinked: () => [], finishAnnounce: wr("finishAnnounce"),
    movedTo: (id) => w.moves[id] ?? "", verifySignature: async (_k, sig, text) => sig === `sig:${text}`,
    verifyCert: async (a) => a.accountKeyCert === "cert1", rosterEntry: () => ({ publicKeyJwk: { kty: "EC" }, accountKeyCert: "cert1" }),
    sign: async (text) => `sig:${text}`,
  };
  return { d, log, w };
}

{
  const { d, log } = world({ metas: { [OLD]: { id: OLD, name: "Kreis", createdAt: "2026-01-01" } }, members: { [OLD]: [{ deviceId: "me1", role: "owner" }] } });
  const r = await M.migrateGroupsToBoundIdsFrom(d, "me1");
  const order = log.map((x) => x[0]).join(",");
  const want = "begin,saveMeta,saveMembers,refreshProof,moments,pinboard,polls,bring,food,timetable,costs,budget,areaState,settings,attachments,chatMove,pendingFiles,deleteMembers,deleteMeta,removePending,purge,finish";
  const begin = log.find((x) => x[0] === "begin");
  ok(order === want && begin.length === 3 && r[0]?.to === NEW && r[0].name === "Kreis",
    "1: the book first, stamm data, founder proof, every pot, the old id taken down", JSON.stringify({ order, begin, r }));
}
{
  const { d, log } = world({ moves: { [OLD]: "group-gelsewhere" } });
  M.followGroupMoveFrom(d, OLD, NEW);
  ok(log.map((x) => x[0]).join(",") === "begin", "2: booked elsewhere: nothing moves", JSON.stringify(log));
}
{
  const { d } = world();
  const proof = await M.buildGroupMoveProofFrom(d, { movedFrom: OLD, newGroupId: NEW, announcer: "snd", ownerDeviceId: "own1" });
  const args = { movedFrom: OLD, newGroupId: NEW, senderDeviceId: "snd", ownerDeviceIds: ["own1"], proof, founderAccountKeyJwk: { kty: "EC" } };
  const yes = await M.mayAnnounceGroupMoveFrom(d, args);
  const bent = await M.mayAnnounceGroupMoveFrom(d, { ...args, movedFrom: "group-other222", proof: { ...proof, movedFrom: "group-other222" } });
  ok(yes === true && bent === false, "3: the signed proof over exactly this move passes, a bent one does not", JSON.stringify({ yes, bent }));
  ok(proof?.signature === `sig:${JSON.stringify({ v: 1, t: "group_move", group_id: NEW, moved_from: OLD, announcer: "snd" })}` && proof.owner.deviceId === "own1",
    "4: the proof signs the move's own text", JSON.stringify(proof));
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
