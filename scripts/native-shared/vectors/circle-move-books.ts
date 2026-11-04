/**
 * Circle move book vectors (N2, 4012g; card 6 part 5, slice g — for card
 * 11.36): written by the web app's own functions in `group-move-log.ts` (the
 * move book `aregoland_group_moves`: the intent before the first write, the
 * first target winning, done and announced as two stages, the redirect, junk
 * read as no entry) and `group-move-refused.ts` (the refused moves
 * `aregoland_group_move_refused`: the newest refusal winning, cleared by the
 * held group or by the announced one, and which of the five sentences the
 * circle shows).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step (or stands at `now`),
 * every step records its answer (`ret`, JSON text, or the error's name), the
 * events fired and the stored texts after (`after.store`, `after.shelf`).
 * Arguments are JSON text (absent = `undefined`). Both books read the store
 * as it really is (`localStorage.getItem`, past the shelf), as the web did.
 *
 * Since 4012g these functions are adapters over the core
 * (`core/src/cards/house/move_books.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_move_books.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig } from './people';

const MOVES = 'aregoland_group_moves';
const REFUSED = 'aregoland_group_move_refused';
export const KEYS = [MOVES, REFUSED] as const;

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...args(o) });

const A = 'group-old11111111', B = 'fg-two2222222', N = 'group-gnew1111', M = 'group-gother222';

// ── the move book ────────────────────────────────────────────────────────────
const readers = (id = A): Step[] => [st('unannounced'), st('movedTo', { from: id }), st('movedAway', { id }), st('open'), st('all')];

const LOG: Scenario = {
  name: 'the move book',
  steps: [
    ...readers(),
    st('begin', { from: A, to: N }),
    ...readers(),
    // A second attempt keeps the first target.
    st('begin', { from: A, to: M }),
    st('begin', { from: '', to: N }), st('begin', { from: A, to: '' }), st('begin', { from: A, to: A }),
    st('finish', { from: A }), st('finish', { from: A }), st('finish', { from: 'nope' }),
    ...readers(),
    st('announced', { from: A }), st('announced', { from: A }), st('announced', { from: 'nope' }),
    ...readers(),
    st('begin', { from: B, to: N }),
    st('announced', { from: B }),
    ...readers(B),
    st('movedTo', { from: '' }), st('movedAway', { id: '' }),
    // An id that names a member of Object.prototype reads as present in a plain object.
    st('movedAway', { id: 'constructor' }), st('movedTo', { from: 'toString' }),
    st('begin', { from: 'constructor', to: N }), st('finish', { from: 'constructor' }), st('announced', { from: 'valueOf' }),
    st('begin', { from: '__proto__', to: N }), st('finish', { from: '__proto__' }),
    ...readers('constructor'),
    // A full device: the write waits on the shelf, the book reads the store as it is.
    { op: 'full', on: true },
    st('begin', { from: 'group-full111', to: N }),
    st('movedTo', { from: 'group-full111' }),
    st('open'),
    { op: 'full', on: false },
  ],
};

const LOG_JUNK: Scenario = {
  name: 'the move book as stored',
  steps: ['', '{}', 'kaputt', '[]', '"x"', 'null', '5',
    j({ [A]: { to: N, startedAt: 5, doneAt: 6 }, '': { to: N }, [B]: null, 'g-3': { to: 7 }, 'g-4': { to: '' }, 'g-5': { to: 'g-5' },
      'g-6': { to: N, startedAt: '5', doneAt: 1e999, announcedAt: true }, 'g-7': { to: N, doneAt: 3, announcedAt: 4, extra: 1 }, __proto__: { to: N } }),
    j({ [A]: { to: N, startedAt: -1, doneAt: 0 } }),
  ].flatMap((v) => [
    raw(MOVES, v), ...readers(), ...readers('g-6'),
    raw(MOVES, v), st('begin', { from: 'g-6', to: M }),
    raw(MOVES, v), st('finish', { from: A }),
    raw(MOVES, v), st('announced', { from: 'g-7' }),
  ]),
};

// ── the refused moves ────────────────────────────────────────────────────────
const rReaders = (id = A): Step[] => [st('refusedFor', { held: id }), st('refusedAll')];

const REF: Scenario = {
  name: 'the refused moves',
  steps: [
    ...rReaders(),
    st('note', { held: A, announced: N }),
    ...rReaders(),
    // The same pair again: nothing changes, no event.
    st('note', { held: A, announced: N }),
    // The newest refusal wins.
    st('note', { held: A, announced: M }),
    st('note', { held: B, announced: M }),
    st('note', { held: '', announced: N }), st('note', { held: A, announced: '' }), st('note', { held: A, announced: A }),
    ...rReaders(), ...rReaders(B),
    st('clear', { held: 'nope' }), st('clear', { held: '' }),
    st('refusedFor', { held: 'constructor' }), st('clear', { held: 'toString' }), st('note', { held: 'hasOwnProperty', announced: N }),
    st('note', { held: '__proto__', announced: N }), st('clear', { held: '__proto__' }), ...rReaders('hasOwnProperty'),
    st('clear', { held: A }), st('clear', { held: A }),
    ...rReaders(), ...rReaders(B),
    st('note', { held: A, announced: M }),
    st('clearByAnnounced', { announced: 'nope' }), st('clearByAnnounced', { announced: '' }),
    st('clearByAnnounced', { announced: M }),
    ...rReaders(), ...rReaders(B),
    { op: 'full', on: true },
    st('note', { held: A, announced: N }),
    ...rReaders(),
    { op: 'full', on: false },
  ],
};

const REF_JUNK: Scenario = {
  name: 'the refused moves as stored',
  steps: ['', '{}', 'kaputt', '[]', 'null',
    j({ [A]: { announced: N, at: 5 }, '': { announced: N }, [B]: null, 'g-3': { announced: 7 }, 'g-4': { announced: '' }, 'g-5': { announced: 'g-5' }, 'g-6': { announced: M, at: 'x', extra: 1 } }),
  ].flatMap((v) => [
    raw(REFUSED, v), ...rReaders(), ...rReaders('g-6'),
    raw(REFUSED, v), st('note', { held: 'g-6', announced: M }),
    raw(REFUSED, v), st('clear', { held: A }),
    raw(REFUSED, v), st('clearByAnnounced', { announced: M }),
  ]),
};

// ── which sentence ───────────────────────────────────────────────────────────
const line = (a: unknown): Step => st('line', { args: a });
const LINE: Scenario = {
  name: 'which sentence',
  steps: [
    line({}),
    line({ ownName: 'Kreis' }),
    line({ ownName: 'Kreis', waitingInvitation: { name: 'Kreis' } }),
    line({ ownName: 'Kreis', waitingInvitation: { name: 'Anders' } }),
    line({ ownName: 'Kreis', waitingInvitation: {} }),
    line({ waitingInvitation: { name: '' } }),
    line({ ownName: '', waitingInvitation: { name: '' } }),
    line({ ownName: 'Kreis', announcedGroup: { name: 'Kreis' } }),
    line({ ownName: 'Kreis', announcedGroup: { name: 'KLICK-HIER-GEWINNSPIEL' } }),
    line({ ownName: 'Kreis', announcedGroup: {} }),
    line({ ownName: 'Kreis', waitingInvitation: { name: 'Kreis' }, announcedGroup: { name: 'Kreis' } }),
    line({ ownName: 'Kreis', waitingInvitation: null, announcedGroup: null }),
    line({ ownName: 'Kreis', waitingInvitation: 0, announcedGroup: '' }),
    line({ ownName: 5, waitingInvitation: { name: 5 } }),
    line({ ownName: 'K'.repeat(20000), announcedGroup: { name: 'K'.repeat(20000) } }),
  ],
};

export const SCENARIOS = [LOG, LOG_JUNK, REF, REF_JUNK, LINE];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const L = await import('../../../src/app/lib/group-move-log');
  const R = await import('../../../src/app/lib/group-move-refused');
  return async (s: Step): Promise<{ ret: unknown }> => {
    const a = s as Record<string, unknown>;
    const v = (k: string) => val(a[k]) as string;
    switch (s.op) {
      case 'begin': return { ret: text(L.beginGroupMove(v('from'), v('to'))) };
      case 'finish': L.finishGroupMove(v('from')); return { ret: null };
      case 'announced': L.finishGroupMoveAnnounce(v('from')); return { ret: null };
      case 'unannounced': return { ret: text(L.unannouncedGroupMoves()) };
      case 'movedTo': return { ret: text(L.groupMovedTo(v('from'))) };
      case 'movedAway': return { ret: text(L.isMovedAwayGroupId(v('id'))) };
      case 'open': return { ret: text(L.openGroupMoves()) };
      case 'all': return { ret: text(L.allGroupMoves()) };
      case 'note': R.noteRefusedGroupMove(v('held'), v('announced')); return { ret: null };
      case 'refusedFor': return { ret: text(R.refusedGroupMoveFor(v('held'))) };
      case 'clear': R.clearRefusedGroupMove(v('held')); return { ret: null };
      case 'clearByAnnounced': R.clearRefusedGroupMoveByAnnounced(v('announced')); return { ret: null };
      case 'refusedAll': return { ret: text(R.allRefusedGroupMoves()) };
      case 'line': return { ret: text(R.refusedGroupMoveLine(val(a.args) as never)) };
      default: throw new Error(`move books vectors: no op ${s.op}`);
    }
  };
}

export async function build() {
  const scenarios = await withRig('circle-move-books-4012g', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  return {
    note: 'Card 11 circle move books (4012g, card 6 part 5g). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the stored texts after (store = committed, shelf = waiting writes).',
    sources: ['src/app/lib/group-move-log.ts', 'src/app/lib/group-move-refused.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc as never, 'circle-move-books', [
    ['a first target kept', (s) => s.op === 'begin' && s.ret === j(N)],
    ['an open move', (s) => s.op === 'open' && typeof s.ret === 'string' && s.ret.includes(N)],
    ['a move owed to announce', (s) => s.op === 'unannounced' && typeof s.ret === 'string' && s.ret.includes(N)],
    ['a refusal read back', (s) => s.op === 'refusedFor' && s.ret === j(M)],
    ['the same-name sentence', (s) => s.op === 'line' && s.ret === j('kreis.groupMoveUnverifiedTwiceSameName')],
    ['a refusal event', (s) => s.op === 'note' && Array.isArray((s as never as { events: unknown[] }).events) && (s as never as { events: unknown[] }).events.length > 0],
  ]);
}
