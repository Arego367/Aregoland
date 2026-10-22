// 3534f attack test — REPLAY (Native-Umbau.md §6). Someone who saw a message
// on the wire (the relay, a captured frame) sends it again.
//
//   1. A normal message delivered twice is read once; the second copy is
//      refused — also after a reload (the state that consumed it was stored
//      before the plaintext was handed out).
//   2. The first (pre-key) message replayed after the session stands does not
//      open a second session and is not read again — the glue checks
//      `matchesPreKey` before it would open an inbound session (vodozemac would
//      happily open one more on the same fallback key).
//
// Runs as:  npx tsx tests/olm-attack-replay.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-replay.smoke.mjs.patch (no matchesPreKey check)

const kit = await import("./olm-attack-kit.mjs");
const { ok, rejects, finish, S, enc, dec, BOB, ALICE, bobRows, openLine, freshPage } = kit;

const first = await openLine();
const m = await S.olmEncrypt(BOB, enc("einmal"), "alice");
ok(m.type === 1, "setup: a normal message");
ok(dec(await S.olmDecrypt(ALICE, m, null)) === "einmal", "1: the message is read once");
ok(await rejects(S.olmDecrypt(ALICE, m, null)), "1: the same message again is refused");
const page = await freshPage();
ok(await rejects(page.olmDecrypt(ALICE, m, null)), "1: and after a reload too");

const before = bobRows(ALICE).sessions?.sessions.length;
let replayed = null;
try { replayed = await page.olmDecrypt(ALICE, first, null); } catch { replayed = null; }
ok(replayed === null, "2: the replayed first message is not read again");
ok(bobRows(ALICE).sessions?.sessions.length === before, "2: and opens no second session");
const after = await S.olmEncrypt(BOB, enc("weiter"), "alice");
ok(dec(await page.olmDecrypt(ALICE, after, null)) === "weiter", "2: the line itself still works");

finish();
