// 5659a — the house call's questions on the node's line (house-call-line.js
// `space_call_qa_*`, card 6.25 „Fragen im Anruf").
//
// The node's call line with lines that write into an inbox and the server's
// call roster as the node holds it (participants, moderator set, start):
//   * a sync answers meta + snapshot to the asking line only;
//   * the first key claim wins and goes to everyone; a second fingerprint is
//     answered to its line only;
//   * a question goes to everyone in its own view — anonymous without an
//     asker id anywhere, the asker's own view `mine`; its id is the nonce of
//     its sealed text (the server names it alike); the copy that comes again
//     is no refusal and no second question;
//   * a vote counts once; moderate and the approval switch only from the
//     call's moderators; a held question reaches moderator and asker only;
//   * the key request reaches holders in the call, a share only its target;
//     no holder present → the questions go (meta reset to all);
//   * a sender not in the call, another house: nothing; the minute's cap;
//   * a new call (another start) begins with no questions.
//
// Run: `node daemon/house-call-questions.smoke.mjs`.

import { createHouseCallLine, QA_PER_MIN } from './house-call-line.js';

let ok = 0, fail = 0;
function check(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); }
}

const SPACE = 'space-qa-1';
const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const sealedN = (n) => ({ v: 1, iv: `AAAAAAAAAAAAAA+${'ABCDEFGHIJ'[n]}`, ct: 'QUJDRA==' });
const idN = (n) => `qAAAAAAAAAAAAAA-${'ABCDEFGHIJ'[n]}`;

const MOD = 'AC-1111-1111-1111-1111-1111-1111';
const M2 = 'AC-2222-2222-2222-2222-2222-2222';
const M3 = 'AC-3333-3333-3333-3333-3333-3333';
const OUT = 'AC-4444-4444-4444-4444-4444-4444';

function fakeLine() {
  const inbox = [];
  return { readyState: 1, bufferedAmount: 0, inbox, send: (t) => inbox.push(JSON.parse(t)) };
}
const lines = new Map([[MOD, fakeLine()], [M2, fakeLine()], [M3, fakeLine()], [OUT, fakeLine()]]);
let roster = { participants: [MOD, M2, M3], moderatorIds: [MOD], guestIds: [], moderatorId: MOD, startTime: 1000 };
let t = 0;
const calls = createHouseCallLine({
  spaceId: SPACE,
  linesOf: (id) => (lines.has(id) ? [lines.get(id)] : []),
  callRoster: () => roster,
  now: () => t,
});

const send = (who, frame) => calls.onFrame(who, { spaceId: SPACE, ...frame }, lines.get(who), JSON.stringify(frame));
const clear = () => { for (const l of lines.values()) l.inbox.length = 0; };
const got = (who, type) => lines.get(who).inbox.filter((m) => m.type === type);
const lastQ = (who, id) => got(who, 'space_call_qa_question').filter((m) => m.question.id === id).at(-1)?.question;

// ── sync and key ──────────────────────────────────────────────────────────
send(M2, { type: 'space_call_qa_sync' });
check(got(M2, 'space_call_qa_meta').length === 1 && got(M2, 'space_call_qa_snapshot')[0]?.questions.length === 0, 'sync: meta + empty snapshot to the asker');
check(got(MOD, 'space_call_qa_meta').length === 0, 'sync: nobody else');
clear();

check(send(M2, { type: 'space_call_qa_ask', sealed: sealedN(1), keyId: KEY_A }) === true, 'a question frame is taken here');
check(got(M2, 'space_call_qa_refused')[0]?.reason === 'no_key', 'ask before any key: no_key');
clear();
send(M2, { type: 'space_call_qa_key', keyId: KEY_A });
check([MOD, M2, M3].every((p) => got(p, 'space_call_qa_meta').at(-1)?.keyId === KEY_A), 'first claim: meta to everyone');
check(got(OUT, 'space_call_qa_meta').length === 0, 'not to a line outside the call');
clear();
send(M3, { type: 'space_call_qa_key', keyId: KEY_B });
check(got(M3, 'space_call_qa_meta')[0]?.keyId === KEY_A && got(MOD, 'space_call_qa_meta').length === 0, 'second fingerprint: the key in use, to its line only');
clear();

// ── questions ─────────────────────────────────────────────────────────────
send(M2, { type: 'space_call_qa_ask', sealed: sealedN(1), keyId: KEY_A });
check(lastQ(MOD, idN(1))?.by === M2 && lastQ(M3, idN(1))?.by === M2, 'named question: everyone sees the asker');
check(lastQ(M2, idN(1))?.mine === true && lastQ(MOD, idN(1))?.mine === false, 'mine for the asker only');
check(lastQ(MOD, idN(1))?.id === idN(1), 'the id is the nonce of the sealed text');
send(M2, { type: 'space_call_qa_ask', sealed: sealedN(1), keyId: KEY_A });
check(got(M2, 'space_call_qa_refused').length === 0 && calls.questions().questions.size === 1, 'the same ask again: no refusal, no second question');
clear();
send(M3, { type: 'space_call_qa_ask', sealed: sealedN(2), keyId: KEY_A, anon: true });
const anonFrames = [MOD, M2].flatMap((p) => lines.get(p).inbox).map((m) => JSON.stringify(m));
check(lastQ(MOD, idN(2))?.by === null && lastQ(M2, idN(2))?.by === null, 'anonymous: no asker, the moderator included');
check(anonFrames.length > 0 && anonFrames.every((l) => !l.includes(M3)), 'the asker id in no frame to the others');
check(lastQ(M3, idN(2))?.mine === true, 'anonymous: the asker sees it as his');
clear();

send(M3, { type: 'space_call_qa_vote', id: idN(1), on: true });
send(M3, { type: 'space_call_qa_vote', id: idN(1), on: true });
check(lastQ(MOD, idN(1))?.votes === 1 && lastQ(MOD, idN(1))?.voted === false, 'vote: count to all, once');
check(lastQ(M3, idN(1))?.voted === true, 'voted for the voter');
check(got(MOD, 'space_call_qa_question').length === 1, 'the second vote is nothing');
clear();

// ── moderation ────────────────────────────────────────────────────────────
send(M2, { type: 'space_call_qa_moderate', id: idN(1), action: 'hide' });
send(M2, { type: 'space_call_qa_settings', approval: true });
check([MOD, M2, M3].every((p) => lines.get(p).inbox.length === 0), 'a non-moderator moderates: nothing');
send(MOD, { type: 'space_call_qa_settings', approval: true });
check([MOD, M2, M3].every((p) => got(p, 'space_call_qa_meta').at(-1)?.approval === true), 'approval on: to everyone');
clear();
send(M2, { type: 'space_call_qa_ask', sealed: sealedN(3), keyId: KEY_A });
check(lastQ(MOD, idN(3))?.status === 'pending' && lastQ(M2, idN(3))?.mine, 'held: moderator and asker have it');
check(!lastQ(M3, idN(3)), 'held: the third has nothing');
send(MOD, { type: 'space_call_qa_moderate', id: idN(3), action: 'reject' });
check(got(M2, 'space_call_qa_gone').some((m) => m.id === idN(3)) && !got(M3, 'space_call_qa_gone').length, 'reject: gone for the asker, nothing to who never saw it');
clear();
send(MOD, { type: 'space_call_qa_moderate', id: idN(1), action: 'hide' });
check(got(M3, 'space_call_qa_gone').some((m) => m.id === idN(1)) && lastQ(MOD, idN(1))?.status === 'hidden', 'hide: gone for the others, kept for the moderator');
send(MOD, { type: 'space_call_qa_moderate', id: idN(2), action: 'now' });
check(lastQ(M2, idN(2))?.now === true, 'now: pinned for all');
clear();

// ── key request and share ─────────────────────────────────────────────────
send(M3, { type: 'space_call_qa_key_request' });
check(got(M2, 'space_call_qa_key_request').some((m) => m.fromId === M3), 'key request reaches the holder');
check(got(MOD, 'space_call_qa_key_request').length === 0, 'not who holds no key');
send(MOD, { type: 'space_call_qa_key_share', targetId: M3, sealed: sealedN(5) });
check(got(M3, 'space_call_qa_key_share').length === 0, 'a share from a non-holder: nothing');
send(M2, { type: 'space_call_qa_key_share', targetId: M3, sealed: sealedN(5) });
check(got(M3, 'space_call_qa_key_share').some((m) => m.fromId === M2 && m.keyId === KEY_A), 'a holder\'s share reaches its target');
check(got(MOD, 'space_call_qa_key_share').length === 0, 'and nobody else');
send(M3, { type: 'space_call_qa_key_have', keyId: KEY_A });
clear();
send(M3, { type: 'space_call_qa_sync' });
check(got(M3, 'space_call_qa_snapshot')[0]?.questions.map((q) => q.id).join(',') === idN(2), 'late sync: m3 sees only the open one');
clear();

// ── gates ─────────────────────────────────────────────────────────────────
send(OUT, { type: 'space_call_qa_vote', id: idN(2), on: true });
send(OUT, { type: 'space_call_qa_sync' });
check(lines.get(OUT).inbox.length === 0 && got(MOD, 'space_call_qa_question').length === 0, 'a sender not in the call: nothing');
calls.onFrame(M2, { type: 'space_call_qa_sync', spaceId: 'other' }, lines.get(M2), '{}');
check(lines.get(M2).inbox.length === 0, 'another house: nothing');
check(calls.onFrame(M2, { type: 'space_chat', spaceId: SPACE }, lines.get(M2), '{}') === false, 'no question frame: not taken here');
calls.resetRate();
for (let i = 0; i < QA_PER_MIN + 5; i++) send(M2, { type: 'space_call_qa_sync' });
check(got(M2, 'space_call_qa_snapshot').length === QA_PER_MIN, `the minute's cap: ${QA_PER_MIN}`);
t += 61_000;
clear();

// ── nobody holds the key any more ─────────────────────────────────────────
roster = { ...roster, participants: [MOD, M3] };
send(MOD, { type: 'space_call_qa_key_request' });
check(got(MOD, 'space_call_qa_key_request').length === 0 && got(M3, 'space_call_qa_key_request').some((m) => m.fromId === MOD), 'm3 still holds it (key_have)');
roster = { ...roster, participants: [MOD, M2] };
clear();
send(MOD, { type: 'space_call_qa_key_request' });
check(got(M2, 'space_call_qa_key_request').some((m) => m.fromId === MOD), 'm2 is back and holds it');
roster = { ...roster, participants: [MOD] };
clear();
send(MOD, { type: 'space_call_qa_key_request' });
check(got(MOD, 'space_call_qa_meta').at(-1)?.reset === true && got(MOD, 'space_call_qa_meta').at(-1)?.keyId === null, 'no holder present: the questions go');
check(calls.questions().questions.size === 0, 'none kept');

// ── a new call ────────────────────────────────────────────────────────────
send(MOD, { type: 'space_call_qa_key', keyId: KEY_B });
roster = { participants: [MOD, M2], moderatorIds: [MOD], guestIds: [], moderatorId: MOD, startTime: 9000 };
clear();
send(M2, { type: 'space_call_qa_sync' });
check(got(M2, 'space_call_qa_meta')[0]?.keyId === null, 'another start: a new call without a key');
roster = null;
send(M2, { type: 'space_call_qa_sync' });
check(calls.questions() === null, 'no call: nothing kept');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
