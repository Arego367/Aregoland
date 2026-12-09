/**
 * The house call's questions and their up-votes, slice g (N2, 4014g; card 6
 * part 7g): written by the web app's own functions in `call-questions.ts`
 * (556) — what an asked text becomes (trimmed, at most 500 characters), the
 * additional data that binds a sealed question to its call and a key share
 * to its call and receiver, the sealed plaintext and what an opened one
 * yields, the door for a question from the server, which path a frame takes
 * (only frames of this call, and only whole ones), a snapshot's questions,
 * what a meta frame changes (approval, reset, the key in use, the claim,
 * asking for the key, claiming a new one), the gates of a key share (worth
 * opening, may wait — at most 8 —, taken only with the server's fingerprint
 * and 32 bytes), the fingerprint itself, the key requests (at most 5), what
 * happens to one question's text, the sheet's view, its sections and the
 * badge, and every frame the device sends — the sent form.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`) and its answer (`ret`, JSON text, or `throws <name>`).
 * AES-GCM sealing and the timers stay on the web; the server
 * (`signaling-server/call-questions.js`) keeps the order and who moderates.
 *
 * Since 4014g these functions are adapters over the core
 * (`core/src/cards/house/call_questions.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_call_questions.rs`).
 */
const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));
type Case = { fn: string; args: Record<string, string>; ret: string | null };

const SP = 'space-0123456789abcdef';
const K1 = 'a'.repeat(64);
const K2 = 'b'.repeat(64);
const sealed = { v: 1, iv: 'aXY=', ct: 'Y3Q=' };
const wq = (id: string, o: Record<string, unknown> = {}) => ({ id, sealed, keyId: K1, by: null, anon: true, mine: false, status: 'open', now: false, votes: 0, voted: false, at: 1000, ...o });

export async function build() {
  const g = globalThis as Record<string, unknown>;
  if (!g.window) g.window = globalThis;
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards?.();
  const Q = await import('../../../src/app/lib/call-questions');
  const cases: Case[] = [];
  const add = async (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown) => {
    const argText: Record<string, string> = {};
    for (const [k, v] of Object.entries(args)) {
      const x = J(v);
      if (x !== undefined) argText[k] = x;
    }
    const fresh = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]));
    let ret: string | null;
    try {
      const v = await run(fresh);
      ret = v === undefined ? null : JSON.stringify(v);
    } catch (err) {
      ret = `throws ${(err as Error)?.name ?? 'Error'}`;
    }
    cases.push({ fn, args: argText, ret });
  };

  const TEXTS: unknown[] = ['Wann ist das nächste Treffen?', '  leer vorn und hinten \n\t', '', '   ', ' ﻿x ', 'x'.repeat(500), 'y'.repeat(501),
    'a'.repeat(499) + '😀', '😀'.repeat(300), 5, null];
  for (const text of TEXTS) await add('callQaAskText', { text }, (a) => Q.callQaAskText(a.text as string));
  for (const spaceId of [SP, '', 'a|b', 5, null]) {
    await add('callQaAad', { spaceId }, (a) => Q.callQaAad(a.spaceId as string));
    for (const targetId of ['dev-1', '', null]) await add('callQaKeyAad', { spaceId, targetId }, (a) => Q.callQaKeyAad(a.spaceId as string, a.targetId as string));
  }
  for (const text of ['Frage', '', '"quote" \\ back', 'ü😀 ', 'x'.repeat(500)]) await add('callQaBody', { text }, (a) => Q.callQaBody(a.text as string));
  for (const plain of ['{"t":"Frage"}', '{"t":""}', '{"t":5}', '{"x":"y"}', 'null', '"t"', '[]', 'kein json', '', '{"t":"' + 'z'.repeat(600) + '"}', '{"t":"a","t":"b"}', ' {"t":"leer"} ', '{"t":"\\ud83d"}']) {
    await add('callQaOpened', { plain }, (a) => Q.callQaOpened(a.plain as string));
  }
  const WIRES: unknown[] = [wq('q1'), { id: 'q2', sealed: {}, status: 'open', votes: 0 }, { id: 5, sealed, status: 'open', votes: 0 }, { id: 'q3', sealed: null, status: 'open', votes: 0 },
    { id: 'q4', sealed: 'text', status: 'open', votes: 0 }, { id: 'q5', sealed: [], status: 'open', votes: 0 }, { id: 'q6', sealed, status: 1, votes: 0 }, { id: 'q7', sealed, status: 'open', votes: '3' },
    { id: 'q8', sealed, status: 'open' }, null, 'q9', [], 7];
  for (const q of WIRES) await add('callQaIsWire', { question: q }, (a) => Q.callQaIsWire(a.question));
  const FRAMES: unknown[] = [
    { type: 'space_call_qa_meta', spaceId: SP, approval: true }, { type: 'space_call_qa_snapshot', spaceId: SP, questions: [] },
    { type: 'space_call_qa_question', spaceId: SP, question: wq('q1') }, { type: 'space_call_qa_question', spaceId: SP, question: { id: 'q1' } },
    { type: 'space_call_qa_gone', spaceId: SP, id: 'q1' }, { type: 'space_call_qa_gone', spaceId: SP, id: 1 },
    { type: 'space_call_qa_refused', spaceId: SP, reason: 'too_many' }, { type: 'space_call_qa_refused', spaceId: SP, reason: 'other' },
    { type: 'space_call_qa_key_request', spaceId: SP, fromId: 'dev-2' }, { type: 'space_call_qa_key_request', spaceId: SP },
    { type: 'space_call_qa_key_share', spaceId: SP, fromId: 'dev-2', keyId: K1, sealed }, { type: 'space_call_qa_key_share', spaceId: SP, fromId: 'dev-2', keyId: K1, sealed: 'x' },
    { type: 'space_call_qa_key_share', spaceId: SP, fromId: 'dev-2', sealed }, { type: 'space_call_qa_key_share', spaceId: SP, keyId: K1, sealed },
    { type: 'space_call_qa_meta', spaceId: 'other-space' }, { type: 'space_call_qa_meta' }, { type: 'space_call_qa_ask', spaceId: SP }, { type: 'SPACE_CALL_QA_META', spaceId: SP }, { spaceId: SP },
  ];
  for (const msg of FRAMES) for (const destroyed of [false, true]) await add('callQaFrame', { msg, spaceId: SP, destroyed }, (a) => Q.callQaFrame(a.msg as never, a.spaceId as string, a.destroyed as boolean));
  for (const questions of [[], [wq('q1'), wq('q2')], [wq('q1'), wq('q2'), wq('q1', { votes: 9 })], [wq('q1'), null, { id: 'q2' }, wq('q3', { status: 'pending' })], 'x', null, undefined, { 0: wq('q1'), length: 1 }]) {
    await add('callQaSnapshot', { questions }, (a) => Q.callQaSnapshot(a.questions));
  }
  const METAS: unknown[] = [{}, { approval: true }, { approval: 'true', keyId: K1 }, { keyId: K1 }, { keyId: K2 }, { keyId: 5 }, { keyId: '' }, { keyId: K1, reset: true }, { reset: true }, { reset: 'yes', keyId: K2 }, { keyId: null }];
  const STATES: unknown[] = [];
  for (const keyId of [null, K1]) for (const haveKey of [false, true]) for (const claimedKeyId of [null, K1, K2]) for (const outbox of [0, 2]) for (const wire of [0, 3]) {
    if (haveKey && !keyId) continue;
    STATES.push({ keyId, haveKey, claimedKeyId, outbox, wire });
  }
  for (const msg of METAS) for (const st of STATES) await add('callQaMeta', { msg, st }, (a) => Q.callQaMeta(a.msg as never, a.st as never));
  for (const haveKey of [false, true]) for (const [keyId, current] of [[K1, K1], [K1, K2], [K1, null], ['', '']]) await add('callQaShareGate', { haveKey, keyId, current }, (a) => Q.callQaShareGate(a.haveKey as boolean, a.keyId as string, a.current as string | null));
  for (const pending of [0, 7, 8, 9, 100]) await add('callQaSharePark', { pending }, (a) => Q.callQaSharePark(a.pending as number));
  const KEYS: number[][] = [Array(32).fill(0), Array(32).fill(255), Array.from({ length: 32 }, (_, i) => i), Array(31).fill(1), Array(33).fill(1), [], [1, 2, 3]];
  for (const key of KEYS) await add('callQaKeyId', { key }, (a) => Q.callQaKeyId(a.key as number[]));
  const FP0 = await Q.callQaKeyId(Array(32).fill(0));
  for (const key of [Array(32).fill(0), Array(32).fill(1), Array(31).fill(0), Array(33).fill(0)]) {
    for (const current of [FP0, K1, null]) for (const haveKey of [false, true]) await add('callQaKeyTake', { key, current, haveKey }, (a) => Q.callQaKeyTake(a.key as number[], a.current as string | null, a.haveKey as boolean));
  }
  for (const tries of [0, 4, 5, 6]) for (const haveKey of [false, true]) for (const keyId of [K1, null, '']) for (const destroyed of [false, true]) {
    await add('callQaRequestTick', { tries, haveKey, keyId, destroyed }, (a) => Q.callQaRequestTick(a.tries as number, a.haveKey as boolean, a.keyId as string | null, a.destroyed as boolean));
  }
  for (const hasText of [false, true]) for (const haveKey of [false, true]) for (const [qKeyId, keyId] of [[K1, K1], [K1, K2], [K1, null], [null, null], [5, K1]]) {
    await add('callQaOpenPlan', { hasText, haveKey, qKeyId, keyId }, (a) => Q.callQaOpenPlan(a.hasText as boolean, a.haveKey as boolean, a.qKeyId, a.keyId as string | null));
  }
  const LIST = [
    wq('a', { status: 'pending', at: 30 }), wq('b', { status: 'pending', at: 10 }), wq('c', { votes: 2, at: 50 }), wq('d', { votes: 5, at: 60 }), wq('e', { votes: 2, at: 40 }),
    wq('f', { now: true, votes: 0, at: 70 }), wq('g', { status: 'answered', at: 20 }), wq('h', { status: 'answered', at: 5 }), wq('i', { status: 'hidden', at: 1 }), wq('j', { status: 'other' }),
    wq('k', { votes: 2, at: 40, by: 'dev-9', anon: false, mine: true, voted: true }),
  ];
  for (const [texts, approval, refused] of [[[], false, null], [[['a', 'Frage A'], ['d', 'Frage D'], ['zz', 'weg']], true, 'too_many'], [[['c', '']], false, 'no_line']] as const) {
    await add('callQaView', { questions: LIST, texts, approval, refused }, (a) => Q.callQaView(a.questions as never, a.texts as never, a.approval as boolean, a.refused as never));
  }
  await add('callQaView', { questions: [], texts: [], approval: false, refused: null }, (a) => Q.callQaView(a.questions as never, a.texts as never, a.approval as boolean, a.refused as never));
  const views = (list: unknown[]) => Q.callQaView(list as never, [], false, null).questions;
  const LISTS: unknown[][] = [[], LIST, [...LIST].reverse(), Array.from({ length: 40 }, (_, i) => wq(`n${i}`, { votes: i % 4, at: (i * 7) % 11, now: i === 17 })),
    [wq('x', { at: 'zwei' }), wq('y', { at: 2 }), wq('z', { at: null })], [wq('p', { now: 'ja' }), wq('q', { now: 0 }), wq('r', { now: true })]];
  for (const l of LISTS) {
    const list = views(l);
    await add('sortCallQuestions', { list }, (a) => Q.sortCallQuestions(a.list as never));
    for (const isModerator of [false, true]) await add('callQuestionsBadgeCount', { list, isModerator }, (a) => Q.callQuestionsBadgeCount(a.list as never, a.isModerator as boolean));
  }
  const OUT: [string, Record<string, unknown>][] = [
    ['sync', {}], ['vote', { id: 'q1', on: true }], ['vote', { id: 'q1', on: false }], ['moderate', { id: 'q1', action: 'approve' }], ['moderate', { id: 'q2', action: 'hide' }],
    ['settings', { approval: true }], ['key', { keyId: K1 }], ['keyRequest', {}], ['keyShare', { targetId: 'dev-2', sealed }], ['keyHave', { keyId: K1 }],
    ['ask', { keyId: K1, sealed, anon: true }], ['ask', { keyId: K1, sealed, anon: false }], ['vote', {}], ['sync', { extra: 'weg' }],
  ];
  for (const [kind, f] of OUT) await add('callQaOut', { kind, spaceId: SP, f }, (a) => Q.callQaOut(a.kind as never, a.spaceId as string, a.f as never));
  // 5984i: the class's own gates and numbers.
  await add('callQaNumbers', {}, () => Q.callQaNumbers());
  for (const text of [false, true]) for (const key of [false, true]) for (const line of [false, true]) for (const keyId of [false, true]) {
    await add('callQaAskPlan', { s: { text, key, line, keyId } }, (a) => Q.callQaAskPlan(a.s as never));
  }
  for (const timer of [false, true]) for (const key of [false, true]) await add('callQaGate', { s: { what: 'request', timer, key } }, (a) => Q.callQaGate(a.s as never));
  for (const claimed of [false, true]) await add('callQaGate', { s: { what: 'claim', claimed } }, (a) => Q.callQaGate(a.s as never));
  for (const what of ['share', 'send']) for (const key of [false, true]) for (const keyId of [false, true]) await add('callQaGate', { s: { what, key, keyId } }, (a) => Q.callQaGate(a.s as never));
  for (const pending of [0, 1, 3, undefined]) await add('callQaGate', { s: { what: 'shares', pending } }, (a) => Q.callQaGate(a.s as never));
  await add('callQaGate', { s: { what: 'other', key: true, keyId: true } }, (a) => Q.callQaGate(a.s as never));
  return {
    note: 'Card 6 house call questions and votes (4014g): every case is one web function (fn), its arguments as JSON text (absent = undefined), its answer ret (JSON text, null = undefined, or throws <name>).',
    sources: ['src/app/lib/call-questions.ts'],
    cases,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const any = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-call-questions: no case where ${what}`);
  };
  any('a foreign key was refused', (c) => c.fn === 'callQaKeyTake' && c.ret === 'false');
  any('a key was taken', (c) => c.fn === 'callQaKeyTake' && c.ret === 'true');
  any('a frame of another call was ignored', (c) => c.fn === 'callQaFrame' && c.ret === 'null' && (c.args.msg ?? '').includes('other-space'));
  any('a meta frame claimed the own key', (c) => c.fn === 'callQaMeta' && (c.ret ?? '').includes('"key":"claimed"'));
  if (doc.cases.length < 400) problems.push(`house-call-questions: only ${doc.cases.length} cases`);
  return problems;
}
