// 4014g — the house call's questions and their up-votes run on the core
// (card 6 part 7g): the rules of `call-questions.ts` are adapters. This
// drives the real adapters over the real core.
//
//   1 an asked text is trimmed and cut; the body opens to its text, a foreign one to nothing
//   2 a frame of another call or a half one takes no path
//   3 a key share is taken only with the call's fingerprint and 32 bytes
//   4 the sheet: open questions with the pin first, then votes; the badge
//   5 a sent frame goes in its form
//
// MUTANT (tests/mutants/tests/house-call-questions-adapter.smoke.mjs.patch):
// the key is taken without its fingerprint → ✗ 3.
//
// Lauf: npx tsx tests/house-call-questions-adapter.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const Q = await import("../src/app/lib/call-questions.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const SP = "space-1";
// 1
ok(Q.callQaAskText("  Frage?  ") === "Frage?" && Q.callQaAskText("x".repeat(900)).length === 500, "1 the asked text");
ok(Q.callQaOpened(Q.callQaBody("Wann?")) === "Wann?" && Q.callQaOpened('{"x":1}') === null && Q.callQaOpened("kaputt") === null, "1 the body opens");
ok(Q.callQaAad(SP) === "call-question|space-1" && Q.callQaKeyAad(SP, "dev-2") === "call-question-key|space-1|dev-2", "1 the additional data");

// 2
const q = { id: "q1", sealed: { v: 1, iv: "aQ==", ct: "Yw==" }, keyId: "k", by: null, anon: true, mine: false, status: "open", now: false, votes: 0, voted: false, at: 1 };
ok(Q.callQaFrame({ type: "space_call_qa_question", spaceId: SP, question: q }, SP, false) === "question", "2 a whole question of this call");
ok(Q.callQaFrame({ type: "space_call_qa_question", spaceId: "other", question: q }, SP, false) === null
  && Q.callQaFrame({ type: "space_call_qa_question", spaceId: SP, question: { id: "q1" } }, SP, false) === null, "2 another call or a half one: nothing");

// 3
const key = Array(32).fill(3);
const fp = await Q.callQaKeyId(key);
ok(fp.length === 64 && fp === await Q.questionKeyId(new Uint8Array(key)), "3 the fingerprint");
ok(await Q.callQaKeyTake(key, fp, false) === true, "3 the call's key is taken");
ok(await Q.callQaKeyTake(Array(32).fill(4), fp, false) === false && await Q.callQaKeyTake(key.slice(1), fp, false) === false, "3 another key is not");

// 4
const view = Q.callQaView([q, { ...q, id: "q2", votes: 3 }, { ...q, id: "q3", now: true }, { ...q, id: "q4", status: "pending" }], [["q2", "Zwei"]], true, null);
ok(view.approval === true && view.questions[1].text === "Zwei" && view.questions[0].text === null, "4 the view");
const s = Q.sortCallQuestions(view.questions);
ok(s.open.map((x) => x.id).join() === "q3,q2,q1" && s.pending.length === 1, "4 the sections", JSON.stringify(s.open.map((x) => x.id)));
ok(Q.callQuestionsBadgeCount(view.questions, false) === 3 && Q.callQuestionsBadgeCount(view.questions, true) === 4, "4 the badge");

// 5
ok(JSON.stringify(Q.callQaOut("vote", SP, { id: "q1", on: true })) === '{"type":"space_call_qa_vote","spaceId":"space-1","id":"q1","on":true}', "5 a vote as it goes");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
