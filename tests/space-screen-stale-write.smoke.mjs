// 2945: Regression smoke for the house screen's write path and render guards.
//
//   A. `persistSpace` writes ONE house onto the list read from the store AT
//      WRITE TIME — never the render-time `spaces` array of an old closure
//      (the channel line outlives its render). Other houses keep their
//      current state, a house stored meanwhile is not dropped, a house that
//      is gone is not brought back.
//   B. Device-local chat state (preview, last time, unread) goes through
//      `patchChannelLocal`: no `updateSpace` (no version bump, no probe), and
//      it reaches a channel of a room as well.
//   C. `safeChatMsgForRender` hands a well-formed message back unchanged and
//      drops wrong-typed ciphertext fields to their empty form.
//   D. Static: the founder handover section is not behind a founder-only
//      gate; the invite unit switch passes the new unit; no `updateSpace`
//      call writes chat preview/unread fields.
//
// Run: npx tsx tests/space-screen-stale-write.smoke.mjs
import { cut, drive, findAll, parse, spy, ts } from "./harness/source-reader.mjs";

const SCREEN = "src/app/components/SpacesScreen.tsx";

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const sf = parse(SCREEN);
const constInit = (name) => {
  const decl = findAll(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText(sf) === name && !!n.initializer)[0];
  return decl ? decl.initializer.getText(sf) : "";
};

// ── A. persistSpace ─────────────────────────────────────────────────────────
const persistText = constInit("persistSpace");
ok(persistText.length > 0, "A: persistSpace found");
const house = (id, extra = {}) => ({ id, name: id, members: [], channels: [], rooms: [], ...extra });
let stored = [house("A", { v: 1 }), house("B", { v: 2 }), house("C", { v: 1 })];
const staleSpaces = [house("A", { v: 1 }), house("B", { v: 1 })]; // render-time closure: B old, C missing
const log = [];
let saved = null;
let stateSet = null;
let selected = null;
const scopeA = {
  spaces: staleSpaces,
  isSpaceDead: () => false,
  loadSpaces: () => stored.map((s) => ({ ...s })),
  applyOrder: (l) => l,
  setSpaces: spy("setSpaces", (l) => { stateSet = l; }, log),
  saveSpaces: spy("saveSpaces", (l) => { saved = l; stored = l; return true; }, log),
  setSelectedSpace: spy("setSelectedSpace", (v) => { selected = typeof v === "function" ? v(selected) : v; }, log),
  console,
};
const persistSpace = drive(persistText, scopeA, { log }).value;
const wrote = persistSpace(house("A", { v: 9 }));
ok(wrote === true, "A: write of a stored house reports true");
ok(saved && saved.length === 3, "A: the saved list keeps all three stored houses (C, stored after the closure, is not dropped)");
ok(saved?.find((s) => s.id === "B")?.v === 2, "A: house B keeps its CURRENT state, not the stale closure copy");
ok(saved?.find((s) => s.id === "A")?.v === 9, "A: house A carries the written change");
ok(stateSet?.length === 3, "A: state is set from the same current list");
ok(!log.some((e) => e.name === "spaces"), "A: the render-time `spaces` array is never read");
saved = null;
const gone = persistSpace(house("Z"));
ok(gone === false && saved === null, "A: a house no longer stored is not written back");

// ── B. patchSpace / patchChannelLocal ───────────────────────────────────────
const patchSpaceText = constInit("patchSpace");
const patchLocalText = constInit("patchChannelLocal");
ok(patchSpaceText.length > 0 && patchLocalText.length > 0, "B: patchSpace and patchChannelLocal found");
stored = [house("H", {
  channels: [{ id: "c1", unreadCount: 3 }],
  rooms: [{ id: "r1", channels: [{ id: "rc1", unreadCount: 0 }] }],
  members: [{ deviceId: "m-new" }],
})];
const logB = [];
const updateSpace = spy("updateSpace", () => {}, logB);
const patchSpace = drive(patchSpaceText, {
  loadSpaces: scopeA.loadSpaces,
  persistSpace,
  updateSpace,
}, { log: logB }).value;
const patchChannelLocal = drive(patchLocalText, { patchSpace }, { log: logB }).value;
patchChannelLocal("H", "rc1", { lastMessage: "hi", lastMessageTime: "2026-10-05T10:00:00Z" });
const afterB = stored.find((s) => s.id === "H");
ok(afterB?.rooms[0].channels[0].lastMessage === "hi", "B: the preview reaches a channel inside a room");
ok(afterB?.members.length === 1 && afterB.members[0].deviceId === "m-new", "B: the rest of the stored house stays as it is");
patchChannelLocal("H", "c1", { unreadCount: 0 });
ok(stored.find((s) => s.id === "H")?.channels[0].unreadCount === 0, "B: the unread reset lands on the stored house");
ok(!logB.some((e) => e.name === "updateSpace" && e.call), "B: local chat state never goes through updateSpace (no version bump, no probe)");
patchSpace("H", (fresh) => ({ ...fresh, name: "renamed" }), { gossip: true });
ok(logB.some((e) => e.name === "updateSpace" && e.call), "B: patchSpace with gossip goes through updateSpace");

// ── C. safeChatMsgForRender ─────────────────────────────────────────────────
const safeText = cut(SCREEN, "safeChatMsgForRender").text;
ok(safeText.length > 0, "C: safeChatMsgForRender found");
const safe = drive(safeText, { NO_NAME: "" }).value;
const good = { id: "m1", authorId: "a", authorName: "Ann", text: "hello", timestamp: "t", type: "text" };
ok(safe(good) === good, "C: a well-formed message comes back as the same object");
const bad = safe({ id: "m2", authorId: "a", authorName: { x: 1 }, text: { evil: true }, timestamp: "t", type: "weird", fileName: 1, fileMime: 2, fileSize: "big", relatedTaskId: {}, mentions: [1] });
ok(bad.text === "" && bad.authorName === "" && bad.type === "text", "C: text/authorName/type fall back to their empty form");
ok(bad.fileName === undefined && bad.fileMime === undefined && bad.fileSize === undefined, "C: wrong-typed file fields are dropped");
ok(bad.relatedTaskId === undefined && bad.mentions === undefined, "C: wrong-typed task id and mentions are dropped");

// ── D. Static checks ────────────────────────────────────────────────────────
const handover = findAll(sf, (n) => ts.isJsxAttribute(n) && n.name.getText(sf) === "id"
  && n.initializer && n.initializer.getText(sf) === '"founderHandover"')[0];
ok(!!handover, "D: founderHandover section found");
let founderOnlyGate = false;
for (let p = handover?.parent; p; p = p.parent) {
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    const left = p.left.getText(sf).replace(/\s+/g, " ").replace(/^\((.*)\)$/, "$1");
    if (left === 'myRole === "founder"') founderOnlyGate = true;
  }
}
ok(handover && !founderOnlyGate, "D: the handover section is not behind a founder-only gate (the receiver is an admin)");

const unitSwitch = findAll(sf, (n) => ts.isCallExpression(n) && n.expression.getText(sf) === "setCustomTtlUnit")[0];
let unitFn = unitSwitch?.parent;
while (unitFn && !ts.isArrowFunction(unitFn)) unitFn = unitFn.parent;
const unitText = unitFn ? unitFn.getText(sf) : "";
ok(unitText.includes("regenerateInvite(undefined, \"custom\", u)") && !unitText.includes("setTimeout"),
  "D: the invite unit switch registers with the NEW unit (passed as argument, no stale timeout)");

const updateCalls = findAll(sf, (n) => ts.isCallExpression(n) && n.expression.getText(sf) === "updateSpace");
const chatStateViaUpdate = updateCalls.filter((c) => /lastMessage|unreadCount:\s*0/.test(c.getText(sf)));
ok(chatStateViaUpdate.length === 0, `D: no updateSpace call writes chat preview/unread fields (${chatStateViaUpdate.length})`);

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
