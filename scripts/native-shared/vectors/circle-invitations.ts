/**
 * Circle invitation records of this device (N2, 4012a; card 6 part 5, slice
 * a — „Einladungen", for card 11): written by the web app's own functions in
 * `group-invite-uncheckable.ts` (an invitation this device could not check,
 * one row per sender, `aregoland_group_invites_uncheckable`, cap 20),
 * `group-invite-status.ts` (what the inviter learns of the own sending,
 * `aregoland_group_invite_result`, read against the outbox) and
 * `group-invitation-done.ts` (a held invitation that went through and became
 * no group, `aregoland_group_invitations_done`).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step, every step records its
 * answer (`ret`, JSON text, or the error's name), the events fired and the
 * stored texts after (`after.store`, `after.shelf`). Arguments are JSON text
 * (absent = `undefined`). A status step records what the outbox said of the
 * group (`pending`, `pendingGroupEventState(groupId, "group_announce")`); a
 * `clearWhere` step names the groups its predicate calls over (`over`) and
 * the groups it was asked about, each once (`asked`).
 *
 * Since 4012a these functions are adapters over the core
 * (`core/src/cards/house/invitations.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_invitations.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig, T0, MIN } from './people';

const U = 'aregoland_group_invites_uncheckable';
const R = 'aregoland_group_invite_result';
const D = 'aregoland_group_invitations_done';
// The outbox is the web's: a status step records what it said (`pending`).
// 4348: it lies in the travelling pot — laid through its writer on a pair room of this device.
const ME = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const LINE = `${ME}:c3c3c3c3c3c3c3c3c3c3c3c3`;
export const KEYS = [U, R, D] as const;
const DAYS = 24 * 60 * MIN;

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const id = (v: unknown) => (v === undefined ? {} : { id: j(v) });

// ── an invitation this device could not check ──────────────────────────────

const note = (v: unknown, now?: unknown): Step => ({ op: 'uNote', ...id(v), ...(now === undefined ? {} : { at: j(now) }) });
const drop = (v: unknown): Step => ({ op: 'uDrop', ...id(v) });
const uLoad: Step = { op: 'uLoad' };

const UNCHECKABLE: Scenario = {
  name: 'the uncheckable invitations',
  steps: [
    uLoad,
    note('c1'),
    note('c2', T0 + 5 * MIN),
    uLoad,
    // A second refused invitation of the same sender replaces the row.
    note('c1', T0 + 9 * MIN),
    uLoad,
    note(''),
    note(undefined),
    note('c3', 0),
    note('c4', -5),
    note('c5', 2.5),
    uLoad,
    drop('nope'),
    drop('c1'),
    drop('c1'),
    drop(''),
    drop(undefined),
    uLoad,
    drop('c2'), drop('c3'), drop('c4'), drop('c5'),
    uLoad,
    // A sender id that is no text: stored, and read back out.
    note(5, T0),
    uLoad,
    drop(5),
    // The cap: the oldest goes, not the newest.
    ...Array.from({ length: 22 }, (_, i) => note(`s${i}`, T0 + i * MIN)),
    uLoad,
    note('late', T0 - MIN),
    uLoad,
    ...Array.from({ length: 22 }, (_, i) => note(`d${i}`, T0 + 1000 * MIN - i * MIN)),
    uLoad,
    note('same', T0 + 1000 * MIN),
    uLoad,
    // A full device: the write waits on the shelf — no event, `false`.
    { op: 'full', on: true },
    note('full1', T0),
    uLoad,
    drop('d0'),
    uLoad,
    { op: 'full', on: false },
    raw(U, null),
    { op: 'full', on: true },
    note('only', T0),
    drop('only'),
    uLoad,
    { op: 'full', on: false },
    // What a store can hold.
    ...['kaputt', '', 'null', '5', '"text"', '{}', '{"senderDeviceId":"a"}', '[]',
      j([null, 0, 1, 'x', [], ['a'], { senderDeviceId: 5 }, { senderDeviceId: '' }, { senderDeviceId: 'a', at: '12' }, { senderDeviceId: 'b', at: null },
        { senderDeviceId: 'c', at: 'x' }, { senderDeviceId: 'd', at: true }, { senderDeviceId: 'e', at: [7] }, { senderDeviceId: 'f', at: {} },
        { senderDeviceId: 'g', at: -0 }, { senderDeviceId: 'h', at: ' 0x10 ' }, { senderDeviceId: '__proto__', at: 3 }, { senderDeviceId: 'a', at: 4, extra: 1 },
        { at: 9, senderDeviceId: 'i' }, { senderDeviceId: 'j', at: '1e3' }, { senderDeviceId: 'k', at: '' }, { senderDeviceId: 'l', at: [] }, { senderDeviceId: 'm', at: false }]),
      '[{"senderDeviceId":"z","at":1e999}]',
      '[{"__proto__":{"senderDeviceId":"p"},"at":1},{"senderDeviceId":"q","__proto__":5}]',
    ].flatMap((value) => [
      raw(U, value),
      uLoad,
      note('a', T0 + 3 * MIN),
      raw(U, value),
      drop('a'),
      raw(U, value),
      drop('nope'),
    ]),
  ],
};

// ── the inviter's own sending ──────────────────────────────────────────────

const rNote = (v: unknown, supplied?: unknown): Step => ({ op: 'rNote', ...id(v), ...(supplied === undefined ? {} : { supplied: j(supplied) }) });
const rDrop = (v: unknown): Step => ({ op: 'rDrop', ...id(v) });
const status = (v: unknown): Step => ({ op: 'status', ...id(v) });
const pending = (items: unknown[] | null): Step => ({ op: 'pending', items: j(items ?? []) });
const queued = (groupId: string, triesUntil?: unknown, action = 'group_announce') => ({
  key: `announce:${groupId}`, evt: { action, groupId }, ...(triesUntil === undefined ? {} : { _receipt: { triesUntil } }),
});

const STATUS: Scenario = {
  name: 'the invite results',
  steps: [
    status('g1'),
    rNote('g1', true),
    status('g1'),
    pending([queued('g1')]),
    status('g1'),
    pending([queued('g1', T0 - DAYS)]),
    status('g1'),
    pending([queued('g1', T0 + 1000 * MIN)]),
    status('g1'),
    pending([queued('g2'), queued('g1', T0 - DAYS)]),
    status('g1'),
    status('g2'),
    pending([queued('g1', undefined, 'meta_updated')]),
    status('g1'),
    pending(null),
    rNote('g1', false),
    status('g1'),
    pending([queued('g1')]),
    status('g1'),
    pending(null),
    rNote('g2', true),
    rNote('g1', true),
    status('g1'),
    rDrop('g1'),
    rDrop('g1'),
    status('g1'),
    status('g2'),
    rNote('', true),
    rDrop(''),
    status(''),
    rNote('g3'),
    rNote('g4', 1),
    rNote('g5', 'x'),
    rNote('g6', 0),
    ...['g3', 'g4', 'g5', 'g6'].map(status),
    // Names of the object prototype.
    status('toString'),
    status('__proto__'),
    status('constructor'),
    rDrop('toString'),
    rDrop('hasOwnProperty'),
    rNote('__proto__', true),
    status('__proto__'),
    rNote('constructor', true),
    status('constructor'),
    rDrop('constructor'),
    status('constructor'),
    rNote('5', true),
    rNote(5, false),
    status(5),
    status('5'),
    rDrop(5),
    rDrop(undefined),
    rNote('undefined', true),
    status(undefined),
    rDrop(undefined),
    // A full device: the event still goes, the result waits on the shelf.
    { op: 'full', on: true },
    rNote('g7', true),
    status('g7'),
    rDrop('g7'),
    status('g7'),
    { op: 'full', on: false },
    // What a store can hold.
    ...['kaputt', '', 'null', '5', '"text"', '[]', '[1]', 'true',
      j({ g1: 'abc', g2: 0, g3: null, g4: [1], g5: { supplied: 1 }, g6: { supplied: 0 }, g7: { at: 5 }, g8: true, g9: { supplied: true, at: 'x', extra: 1 } }),
      '{"__proto__":{"supplied":true},"g1":{"supplied":true}}',
    ].flatMap((value) => [
      raw(R, value),
      ...['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', '__proto__'].map(status),
      rNote('g2', true),
      raw(R, value),
      rDrop('g1'),
      raw(R, value),
      rDrop('g3'),
    ]),
  ],
};

// ── a held invitation that went through and became no group ────────────────

const dLoad: Step = { op: 'dLoad' };
const dNote = (v: unknown): Step => ({ op: 'dNote', ...id(v) });
const dClear = (v: unknown): Step => ({ op: 'dClear', ...id(v) });
const dDismiss = (v: unknown): Step => ({ op: 'dDismiss', ...id(v) });
const dWhere = (over: unknown[]): Step => ({ op: 'dWhere', over: j(over) });

const DONE: Scenario = {
  name: 'the done invitations',
  steps: [
    dLoad,
    dClear('g1'),
    dWhere(['g1']),
    dDismiss('g1'),
    dNote('g1'),
    dLoad,
    dNote('g1'),
    dNote('g2'),
    dNote('g3'),
    dLoad,
    dDismiss('g1'),
    dDismiss('g1'),
    dDismiss(''),
    dDismiss(undefined),
    dClear('g2'),
    dClear('g2'),
    dClear(''),
    dLoad,
    dNote('g4'),
    dNote('g5'),
    dWhere([]),
    dWhere(['nope']),
    dWhere(['g3', 'g5']),
    dLoad,
    dWhere(['g4']),
    dLoad,
    // An id that is no text, and an empty one: written, read back out.
    dNote(''),
    dNote(5),
    dNote(undefined),
    dLoad,
    dNote(''),
    dDismiss(5),
    dWhere(['', 5]),
    // A full device.
    raw(D, null),
    dNote('f1'),
    { op: 'full', on: true },
    dNote('f2'),
    dLoad,
    dDismiss('f1'),
    dLoad,
    dDismiss('f2'),
    dClear('f1'),
    dWhere(['f1']),
    dLoad,
    { op: 'full', on: false },
    // What a store can hold.
    ...['kaputt', '', 'null', '5', '"text"', '{}', '{"groupId":"a"}', '[]', 'false',
      j([null, 0, 1, 'g', [], { groupId: 5 }, { groupId: '' }, { groupId: 'a', at: '5' }, { groupId: 'c', at: -0 }, { groupId: 'd', at: 2.5 },
        { groupId: 'a', at: 7 }, { groupId: 'e', at: null }, { at: 3, groupId: 'f', extra: true }, { groupId: 'h', at: true }, { groupId: '__proto__', at: 1 }]),
      '[{"groupId":"z","at":1e999},{"groupId":"y","at":-1e999}]',
    ].flatMap((value) => [
      raw(D, value),
      dLoad,
      dNote('a'),
      raw(D, value),
      dNote('n'),
      raw(D, value),
      dDismiss('a'),
      raw(D, value),
      dClear('c'),
      raw(D, value),
      dWhere(['a', 'd', 'nope']),
    ]),
  ],
};


export const SCENARIOS = [UNCHECKABLE, STATUS, DONE];

/** The JSON text a step hands in as a value, parsed (absent = `undefined`). */
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const UC = await import('../../../src/app/lib/group-invite-uncheckable');
  const ST = await import('../../../src/app/lib/group-invite-status');
  const DN = await import('../../../src/app/lib/group-invitation-done');
  const PE = await import('../../../src/app/lib/group-event-pending');
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    const g = val(a.id) as string;
    switch (st.op) {
      case 'uLoad': return { ret: text(UC.loadUncheckableInvitations()) };
      case 'uNote': return { ret: text(a.at === undefined ? UC.noteUncheckableInvitation(g) : UC.noteUncheckableInvitation(g, val(a.at) as number)) };
      case 'uDrop': return { ret: text(UC.dropUncheckableInvitation(g)) };
      case 'rNote': ST.noteGroupInviteResult(g, val(a.supplied) as boolean); return { ret: null };
      case 'rDrop': ST.dropGroupInviteResult(g); return { ret: null };
      case 'pending': {
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));
        PE.writeGroupEventPending(LINE, val(a.items) as never);
        return { ret: null };
      }
      case 'status': {
        const pending = PE.pendingGroupEventState(g, 'group_announce');
        return { ret: text(ST.groupInviteStatus(g)), extra: { pending } };
      }
      case 'dLoad': return { ret: text(DN.loadDoneGroupInvitations()) };
      case 'dNote': return { ret: text(DN.noteDoneGroupInvitation(g)) };
      case 'dClear': DN.clearDoneGroupInvitation(g); return { ret: null };
      case 'dDismiss': return { ret: text(DN.dismissDoneGroupInvitation(g)) };
      case 'dWhere': {
        const over = val(a.over) as unknown[];
        const asked: unknown[] = [];
        // The groups asked about, each once (a group's answer does not change within one call).
        DN.clearDoneGroupInvitationsWhere((x) => { if (!asked.includes(x)) asked.push(x); return over.includes(x); });
        return { ret: null, extra: { asked } };
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  const scenarios = await withRig('circle-invitations-4012a', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  return {
    note: 'Card 11 circle invitation records of this device (4012a, card 6 part 5a). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the stored texts after (store = committed, shelf = waiting writes). A status step names what the outbox said of the group (pending); a clearWhere step the groups its predicate was asked about, each once (asked) and the ones it called over (over).',
    sources: ['src/app/lib/group-invite-uncheckable.ts', 'src/app/lib/group-invite-status.ts', 'src/app/lib/group-invitation-done.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc as never, 'circle-invitations', [
    ['an uncheckable invitation noted', (s) => s.op === 'uNote' && s.ret === 'true'],
    ['an uncheckable invitation refused by a full device', (s) => s.op === 'uNote' && s.ret === 'false'],
    ['the cap reached', (s) => s.op === 'uLoad' && typeof s.ret === 'string' && (JSON.parse(s.ret) as unknown[]).length === 20],
    ['an invitation arrived', (s) => s.op === 'status' && s.ret === '"arrived"'],
    ['an invitation on the way', (s) => s.op === 'status' && s.ret === '"on-the-way"'],
    ['an invitation stopped', (s) => s.op === 'status' && s.ret === '"stopped"'],
    ['an invitation lost', (s) => s.op === 'status' && s.ret === '"lost"'],
    ['a done invitation noted', (s) => s.op === 'dNote' && s.ret === 'true'],
    ['a done invitation refused by a full device', (s) => s.op === 'dNote' && s.ret === 'false'],
    ['a done invitation cleared over', (s) => s.op === 'dWhere' && (s as unknown as { events: string[] }).events.length > 0],
  ]);
}
