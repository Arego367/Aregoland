/**
 * House room-task record vectors (N2, 4013b; card 6 part 6, slice b): written
 * by the web app's own functions in `room-tasks.ts` — the records of a house's
 * tasks (`aregoland_room_tasks_<house>`), their comments
 * (`aregoland_room_task_comments_<house>`) and the deletion marks
 * (`aregoland_room_task_tombstones_<house>`): adding, reading, editing,
 * completing an occurrence (a series moves on), removing with its tombstone
 * and its cap; what a member may change of a task that arrives (founder,
 * admin, creator, assignee, nobody else; deletion wins; last writer wins with
 * a fixed tie-break), a removal and a comment that arrive; who may create, the
 * member ids, and to whom an upsert goes (the proof only to who may see it).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step, every step records its
 * answer (`ret`, JSON text, or the error's name), the events fired and the
 * stored texts after. Arguments are JSON text (absent = `undefined`). `ids`
 * are the ids the step drew (`crypto.randomUUID`); `asked` are the answers of
 * the web's other parts the step's rules need — the attachment check
 * (`room-task-attachments.ts`, slice d), the series' next date (`rrule.ts`,
 * card 5) and `Date.parse` — recorded per question, as the core asks them.
 *
 * Since 4013b these functions are adapters over the core
 * (`core/src/cards/house/room_tasks.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_room_tasks.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig, withUndef, T0, MIN, iso } from './people';

const S = 'space-tasks';
const S2 = 'space-other';
const F = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const F2 = 'f2f2f2f2f2f2f2f2f2f2f2f2';
const A = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const L = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const L2 = 'c4c4c4c4c4c4c4c4c4c4c4c4';
const K = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const G = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const X = '9a9a9a9a9a9a9a9a9a9a9a9a';

const SPACES = 'aregoland_spaces';
const TASKS = `aregoland_room_tasks_${S}`;
const COMMENTS = `aregoland_room_task_comments_${S}`;
const TOMBS = `aregoland_room_task_tombstones_${S}`;
const TASKS2 = `aregoland_room_tasks_${S2}`;
const TOMBS2 = `aregoland_room_task_tombstones_${S2}`;
const IDENTITY = 'aregoland_identity';
export const KEYS = [SPACES, TASKS, COMMENTS, TOMBS, TASKS2, TOMBS2, `aregoland_room_task_comments_${S2}`] as const;

const HOUSES = [
  {
    id: S, founderId: F, template: 'family',
    members: [
      { deviceId: F, role: 'founder', memberDevices: { devices: [{ deviceId: F2 }] } },
      { deviceId: A, role: 'admin' },
      { deviceId: L, role: 'Lehrer', roles: ['Lehrer'], memberDevices: { devices: [{ deviceId: L2 }] } },
      { deviceId: K, role: 'guest' },
      { deviceId: G, roles: ['guest', 'admin'] },
    ],
  },
  { id: S2, founderId: A, members: [{ deviceId: A, role: 'founder' }, { deviceId: F, role: 'guest' }] },
];

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...args(o) });
const houses = (h: unknown = HOUSES): Step => raw(SPACES, h);
const child = (on: boolean): Step => raw(IDENTITY, on ? { deviceId: K, is_child: true } : null);

const at = (min: number) => iso(T0 + min * MIN);
const ATT = { id: 'att-0123456789abcdef', s3Key: `room-task-attachments/${S}/att-0123456789abcdef`, mimeType: 'image/jpeg', size: 1200, keyB64: 'a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2U=', ivB64: 'aXZpdml2aXZpdml2', uploadedBy: L, fileName: 'beweis.jpg' };

/** A task as a peer sends it. */
const task = (o: Record<string, unknown> = {}) => ({
  id: 't-1', spaceId: S, title: 'Spülmaschine', assignedTo: [L], status: 'open', proofRequired: false,
  proofVisibility: 'requester_and_assignee', tags: [], createdBy: F, createdAt: at(0), updatedAt: at(1), public: false, ...o,
});
const reads = (id = 't-1'): Step[] => [st('load', { spaceId: S }), st('get', { spaceId: S, taskId: id }), st('tomb', { spaceId: S, taskId: id }), st('comments', { spaceId: S })];
const inc = (raw: unknown, sender: string, spaceId = S) => st('apply', { spaceId, raw, senderId: sender });

// ── adding, editing, completing, removing on this device ────────────────────
const CRUD: Scenario = {
  name: 'the own records',
  steps: [
    houses(),
    ...reads(),
    st('add', { spaceId: S, input: { title: 'Müll', assignedTo: [L], createdBy: F } }),
    st('add', { spaceId: S, input: { title: 'Rasen', description: 'hinten', assignedTo: [L, K], dueDate: '2026-11-10', status: 'in_progress', proofRequired: true, proofVisibility: 'whole_space', tags: ['garten'], createdBy: A, public: true, recurrence: 'FREQ=WEEKLY;COUNT=3', rewardPoints: 5 } }),
    st('add', { spaceId: S, input: { title: 'Ohne Datum', assignedTo: [], createdBy: F, recurrence: 'FREQ=DAILY' } }),
    st('add', { spaceId: S, input: { title: 'Belohnt', assignedTo: [K], createdBy: F, rewardPoints: 3 } }),
    st('load', { spaceId: S }),
    st('occurrence', { task: task() }), st('occurrence', { task: task({ recurrence: 'FREQ=DAILY', dueDate: '2026-11-04' }) }), st('occurrence', { task: task({ recurrence: 'FREQ=DAILY' }) }),
    // The ids the adds drew are the 1st…4th of this scenario's stream; address them by place.
    { op: 'nth', n: 1, then: 'update', patch: { title: 'Rasen mähen' } },
    { op: 'nth', n: 1, then: 'update', patch: { dueDate: '2026-11-11', recurrence: 'FREQ=WEEKLY;COUNT=3' } },
    { op: 'nth', n: 1, then: 'update', patch: { recurrence: 'FREQ=WEEKLY;COUNT=2' } },
    // A patch whose members are `undefined` clears them (the spread copies `undefined`).
    { op: 'nth', n: 1, then: 'update', patch: {}, undefBack: ['recurrence', 'dueDate'] },
    { op: 'nth', n: 2, then: 'update', patch: { title: 'mit Lücke' }, undefFront: ['description', 'tags'] },
    { op: 'nth', n: 1, then: 'update', patch: { recurrence: 'FREQ=DAILY;COUNT=2', dueDate: '2026-11-12' } },
    { op: 'nth', n: 2, then: 'update', patch: { status: 'done' } },
    st('update', { spaceId: S, taskId: 'nope', patch: { title: 'x' } }),
    // A series moves on, then runs out.
    { op: 'nth', n: 1, then: 'complete' },
    { op: 'nth', n: 1, then: 'complete' },
    { op: 'nth', n: 1, then: 'complete' },
    // A plain task with a reward: points once, also after reopening.
    { op: 'nth', n: 3, then: 'complete' },
    { op: 'nth', n: 3, then: 'update', patch: { status: 'open' } },
    { op: 'nth', n: 3, then: 'complete' },
    { op: 'nth', n: 0, then: 'complete' },
    st('complete', { spaceId: S, taskId: 'nope' }),
    // Comments, then removing the task takes them along.
    { op: 'nth', n: 0, then: 'comment', input: { authorId: F, text: 'bitte heute' } },
    { op: 'nth', n: 0, then: 'comment', input: { authorId: L, text: 'mit Anhang', attachmentId: 'att-1' } },
    st('comment', { spaceId: S, input: { roomTaskId: 'other', authorId: A, text: 'anderswo' } }),
    st('comments', { spaceId: S }),
    { op: 'nth', n: 0, then: 'remove' },
    { op: 'nth', n: 0, then: 'tomb' },
    st('comments', { spaceId: S }),
    st('remove', { spaceId: S, taskId: 'never-there', deletedAt: at(-5) }),
    st('remove', { spaceId: S, taskId: 'never-there', deletedAt: at(-9) }),
    st('remove', { spaceId: S, taskId: 'never-there', deletedAt: at(9) }),
    st('tomb', { spaceId: S, taskId: 'never-there' }), st('tomb', { spaceId: S, taskId: 'constructor' }), st('tomb', { spaceId: S, taskId: '__proto__' }),
    st('remove', { spaceId: S, taskId: 'constructor' }), st('remove', { spaceId: S, taskId: '__proto__' }), st('remove', { spaceId: S, taskId: 'hasOwnProperty' }),
    // Saving whole lists as the callers hand them in.
    st('save', { spaceId: S2, tasks: [task({ spaceId: S2 })] }), st('saveComments', { spaceId: S2, comments: [{ id: 'c-1', roomTaskId: 't-1', authorId: A, text: 'x', createdAt: at(0) }] }),
    st('load', { spaceId: S2 }),
    // A full device: the writes wait on the shelf and are read back from there.
    { op: 'full', on: true },
    st('add', { spaceId: S, input: { title: 'Voll', assignedTo: [], createdBy: F } }),
    st('load', { spaceId: S }),
    st('save', { spaceId: S, tasks: [] }),
    st('remove', { spaceId: S, taskId: 'full-gone' }),
    st('tomb', { spaceId: S, taskId: 'full-gone' }),
    { op: 'full', on: false },
  ],
};

// ── what a member may change of a task that arrives ─────────────────────────
const RECEIVE: Scenario = {
  name: 'a task that arrives',
  steps: [
    // No house yet: nothing.
    inc(task(), F),
    houses(),
    // A new task: founder, a founder sibling, an admin — not a member, not a stranger.
    inc(task({ id: 'by-l' }), L), inc(task({ id: 'by-x' }), X), inc(task({ id: 'by-k' }), K),
    inc(task(), F), ...reads(),
    inc(task({ id: 't-2', createdBy: F2 }), F2), inc(task({ id: 't-3', createdBy: A }), A), inc(task({ id: 't-4', createdBy: G }), G),
    inc(task({ id: 't-5', createdBy: X }), F),
    // The same version again, an older one, the same moment with a smaller and a larger text.
    inc(task(), F), inc(task({ updatedAt: at(0), title: 'älter' }), F),
    inc(task({ title: 'Aaa' }), F), inc(task({ title: 'Zzz' }), F),
    st('get', { spaceId: S, taskId: 't-1' }),
    // The creator may edit, but not the reward.
    inc(task({ id: 't-3', createdBy: A, title: 'vom Admin', updatedAt: at(20) }), A),
    inc(task({ id: 't-3', createdBy: A, rewardPoints: 7, updatedAt: at(21) }), A),
    // A creator that is a plain member: an existing task made by L, edited by L and L's sibling.
    raw(TASKS, [task({ id: 't-6', createdBy: L, assignedTo: [K], updatedAt: at(1) })]),
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], title: 'von L', updatedAt: at(30) }), L),
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], title: 'von L2', updatedAt: at(31) }), L2),
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], rewardPoints: 2, updatedAt: at(32) }), L),
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], rewardPoints: 0, updatedAt: at(33) }), L),
    // The assignee: status and proof yes, the title no; the creator fields never.
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], status: 'done', updatedAt: at(34) }), K),
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], title: 'Kind', updatedAt: at(35) }), K),
    inc(task({ id: 't-6', createdBy: K, assignedTo: [K], updatedAt: at(36) }), K),
    inc(task({ id: 't-6', createdBy: L, createdAt: at(-1), assignedTo: [K], updatedAt: at(37) }), F),
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], status: 'open', updatedAt: at(38) }), X),
    inc(task({ id: 't-6', createdBy: L, assignedTo: [K], status: 'open', updatedAt: at(39) }), G),
    st('get', { spaceId: S, taskId: 't-6' }),
    // A series: the assignee moves the date forward only.
    raw(TASKS, [task({ id: 't-7', createdBy: F, assignedTo: [K], recurrence: 'FREQ=DAILY', dueDate: '2026-11-04', updatedAt: at(1) }),
      task({ id: 't-8', createdBy: F, assignedTo: [K], dueDate: '2026-11-04', updatedAt: at(1) })]),
    inc(task({ id: 't-7', createdBy: F, assignedTo: [K], recurrence: 'FREQ=DAILY', dueDate: '2026-11-03', updatedAt: at(40) }), K),
    inc(task({ id: 't-7', createdBy: F, assignedTo: [K], recurrence: 'FREQ=DAILY', dueDate: '2026-11-05', status: 'open', updatedAt: at(41) }), K),
    inc(task({ id: 't-8', createdBy: F, assignedTo: [K], dueDate: '2026-11-05', updatedAt: at(42) }), K),
    inc(task({ id: 't-8', createdBy: F, assignedTo: [K], updatedAt: at(43) }), K),
    // The one-time fill of a legacy series' anchor is no edit.
    inc(task({ id: 't-7', createdBy: F, assignedTo: [K], recurrence: 'FREQ=DAILY', dueDate: '2026-11-05', recurrenceStart: '2026-11-05', updatedAt: at(44) }), K),
    inc(task({ id: 't-7', createdBy: F, assignedTo: [K], recurrence: 'FREQ=DAILY', dueDate: '2026-11-05', recurrenceStart: '2026-11-01', updatedAt: at(45) }), K),
    st('load', { spaceId: S }),
    // A restricted proof: a member who may not see it does not wipe it.
    raw(TASKS, [task({ id: 't-9', createdBy: F, assignedTo: [K], proofAttachment: ATT, updatedAt: at(1) })]),
    inc(task({ id: 't-9', createdBy: F, assignedTo: [K], title: 'vom Admin', updatedAt: at(50) }), A),
    inc(task({ id: 't-9', createdBy: F, assignedTo: [K], status: 'done', updatedAt: at(51) }), K),
    inc(task({ id: 't-9', createdBy: F, assignedTo: [K], status: 'done', title: 'nochmal', updatedAt: at(52) }), A),
    inc(task({ id: 't-9', createdBy: F, assignedTo: [K], proofVisibility: 'whole_space', title: 'alle', updatedAt: at(53) }), A),
    inc(task({ id: 't-9', createdBy: F, assignedTo: [K], proofVisibility: 'whole_space', title: 'leer', updatedAt: at(54) }), A),
    inc(task({ id: 't-9', createdBy: F, assignedTo: [K], proofAttachment: ATT, title: 'mit', updatedAt: at(55) }), F),
    st('get', { spaceId: S, taskId: 't-9' }),
    // Deletion wins.
    st('remove', { spaceId: S, taskId: 't-9' }),
    inc(task({ id: 't-9', createdBy: F, assignedTo: [K], updatedAt: at(60) }), F),
    // Another house's sender.
    inc(task({ id: 'x-1', spaceId: S2 }), A, S2), inc(task({ id: 'x-2', spaceId: S2 }), F, S2), inc(task({ id: 'x-3' }), A, S2),
    st('load', { spaceId: S2 }),
  ],
};

// ── the shape of a task off the wire ────────────────────────────────────────
const SHAPES: unknown[] = [
  null, 5, 'task', [task()], {},
  task({ spaceId: S2 }), task({ id: '' }), task({ id: 7 }), task({ id: 'x'.repeat(201) }), task({ id: 'x'.repeat(200) }),
  task({ title: 5 }), task({ title: 'T'.repeat(1001) }), task({ title: 'T'.repeat(1000) }), task({ title: undefined }),
  task({ description: 5 }), task({ description: 'd'.repeat(20001) }), task({ description: null }),
  task({ assignedTo: 'L' }), task({ assignedTo: [5] }), task({ assignedTo: [''] }), task({ assignedTo: Array.from({ length: 501 }, (_, i) => `m${i}`) }),
  task({ dueDate: 5 }), task({ dueDate: 'd'.repeat(65) }), task({ recurrence: 'R'.repeat(2001) }), task({ recurrenceStart: 7 }),
  task({ status: 'weg' }), task({ status: undefined }), task({ status: 'rejected' }), task({ status: 'in_progress' }),
  task({ proofRequired: 'ja' }), task({ proofRequired: true }), task({ proofVisibility: 'alle' }), task({ proofVisibility: 'whole_space' }), task({ proofVisibility: undefined }),
  task({ proofAttachment: ATT }), task({ proofAttachment: { ...ATT, s3Key: `room-task-attachments/${S2}/att-0123456789abcdef` } }), task({ proofAttachment: { ...ATT, mimeType: 'text/html' } }),
  task({ proofAttachment: null }), task({ proofAttachment: 'x' }), task({ proofAttachment: { ...ATT, keyB64: '' } }), task({ proofAttachment: { ...ATT, extra: 'weg', provider: 'nest' } }),
  task({ tags: 'a' }), task({ tags: [5] }), task({ tags: ['t'.repeat(1001)] }), task({ tags: undefined }),
  task({ createdBy: '' }), task({ createdBy: undefined }), task({ createdAt: 5 }), task({ createdAt: undefined }),
  task({ public: 'ja' }), task({ public: true }),
  task({ rewardPoints: -1 }), task({ rewardPoints: 10001 }), task({ rewardPoints: 10000 }), task({ rewardPoints: '5' }), task({ rewardPoints: 0.5 }),
  task({ rewardedAt: 5 }), task({ rewardedAt: at(2) }),
  task({ updatedAt: undefined }), task({ updatedAt: 5 }), task({ updatedAt: 'gestern' }), task({ updatedAt: 'u'.repeat(65) }),
  task({ updatedAt: '2026-11-04' }), task({ updatedAt: 'Wed, 04 Nov 2026 10:00:00 GMT' }), task({ updatedAt: '2099-01-01T00:00:00.000Z' }), task({ updatedAt: at(4) }), task({ updatedAt: at(6) }),
  task({ extra: { tief: [1, { b: 2, a: 1 }] }, zahl: 1e21, leer: '' }),
];
const SHAPE: Scenario = {
  name: 'the shape of a task off the wire',
  steps: [
    houses(),
    ...SHAPES.flatMap((t, i) => [raw(TASKS, null), raw(TOMBS, null), inc(t, F), ...(i % 9 === 0 ? [st('load', { spaceId: S })] : [])]),
    // An own `__proto__` member (JSON.parse makes one) travels as a plain field.
    raw(TASKS, null),
    { op: 'apply', spaceId: j(S), raw: `{"__proto__":{"title":"geerbt"},${j(task()).slice(1)}`, senderId: j(F) },
    st('load', { spaceId: S }),
    // The same task known here already: an edit judged on its fields.
    raw(TASKS, [task()]),
    ...SHAPES.slice(5).map((t) => inc(t && typeof t === 'object' ? { ...(t as object), updatedAt: (t as { updatedAt?: unknown }).updatedAt === at(1) ? at(3) : (t as { updatedAt?: unknown }).updatedAt } : t, L)),
    st('load', { spaceId: S }),
  ],
};

// ── a removal and a comment that arrive ─────────────────────────────────────
const REMOVE: Scenario = {
  name: 'a removal that arrives',
  steps: [
    st('removeIn', { spaceId: S, taskId: 't-1', removedAt: at(0), senderId: F }),
    houses(),
    raw(TASKS, [task({ id: 't-1', createdBy: L }), task({ id: 't-2', createdBy: F }), task({ id: 't-3', createdBy: L })]),
    raw(COMMENTS, [{ id: 'c-1', roomTaskId: 't-1', authorId: L, text: 'a', createdAt: at(0) }, { id: 'c-2', roomTaskId: 't-2', authorId: K, text: 'b', createdAt: at(0) }]),
    st('removeIn', { spaceId: S, taskId: 't-2', removedAt: at(0), senderId: L }),
    st('removeIn', { spaceId: S, taskId: 't-2', removedAt: at(0), senderId: X }),
    st('removeIn', { spaceId: S, taskId: 't-2', removedAt: at(0), senderId: '' }),
    st('removeIn', { spaceId: S, taskId: 't-1', removedAt: at(0), senderId: L2 }),
    st('removeIn', { spaceId: S, taskId: 't-3', removedAt: '2099-01-01T00:00:00.000Z', senderId: A }),
    st('removeIn', { spaceId: S, taskId: 'unknown', removedAt: 'gestern', senderId: F }),
    st('removeIn', { spaceId: S, taskId: 'unknown-2', senderId: F2 }),
    st('removeIn', { spaceId: S, taskId: 'unknown-3', removedAt: 'Wed, 04 Nov 2026 10:00:00 GMT', senderId: F }),
    st('removeIn', { spaceId: S, taskId: 'unknown-4', removedAt: 5, senderId: G }),
    st('removeIn', { spaceId: S, taskId: 'unknown-5', removedAt: at(0), senderId: L }),
    st('removeIn', { spaceId: S, taskId: '', removedAt: at(0), senderId: F }),
    st('removeIn', { spaceId: S, taskId: 7, removedAt: at(0), senderId: F }),
    st('removeIn', { spaceId: S, taskId: 'x'.repeat(201), removedAt: at(0), senderId: F }),
    st('load', { spaceId: S }), st('comments', { spaceId: S }),
    st('tomb', { spaceId: S, taskId: 'unknown' }), st('tomb', { spaceId: S, taskId: 'unknown-5' }),
  ],
};

const comment = (o: Record<string, unknown> = {}) => ({ id: 'c-9', roomTaskId: 't-1', authorId: L, text: 'erledigt?', createdAt: at(2), ...o });
const COMMENT: Scenario = {
  name: 'a comment that arrives',
  steps: [
    st('commentIn', { spaceId: S, raw: comment(), senderId: L }),
    houses(),
    st('commentIn', { spaceId: S, raw: comment(), senderId: L }),
    raw(TASKS, [task({ id: 't-1' })]),
    st('commentIn', { spaceId: S, raw: comment(), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment(), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-10' }), senderId: L2 }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-11' }), senderId: A }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-12', authorId: X }), senderId: X }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-13', attachmentId: 'att-2', extra: 1 }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-14', attachmentId: '' }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-15', attachmentId: 5 }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-16', text: 5 }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-17', text: 't'.repeat(20001) }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-18', createdAt: 'gestern' }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-19', createdAt: '2099-01-01T00:00:00.000Z' }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-20', roomTaskId: 'weg' }), senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: '' }), senderId: L }),
    st('commentIn', { spaceId: S, raw: [comment()], senderId: L }),
    st('commentIn', { spaceId: S, raw: null, senderId: L }),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-21' }), senderId: '' }),
    st('comments', { spaceId: S }),
    st('remove', { spaceId: S, taskId: 't-1' }),
    raw(TASKS, [task({ id: 't-1' })]),
    st('commentIn', { spaceId: S, raw: comment({ id: 'c-22' }), senderId: L }),
    st('comments', { spaceId: S }),
  ],
};

// ── who may create, the member ids, to whom an upsert goes ──────────────────
const PEOPLE: Scenario = {
  name: 'who may create and who gets a task',
  steps: [
    st('createAllowed', { spaceId: S, userId: F }), st('memberIds', { spaceId: S }),
    houses(),
    ...[F, F2, A, L, L2, K, G, X, ''].map((u) => st('createAllowed', { spaceId: S, userId: u })),
    st('createAllowed', { spaceId: S2, userId: A }), st('createAllowed', { spaceId: S2, userId: F }), st('createAllowed', { spaceId: 'none', userId: F }),
    child(true),
    st('createAllowed', { spaceId: S, userId: F }),
    child(false),
    st('memberIds', { spaceId: S }), st('memberIds', { spaceId: S2 }), st('memberIds', { spaceId: 'none' }),
    houses([{ id: S, members: [{ deviceId: A }, { deviceId: A }, { deviceId: '' }, {}, { deviceId: L, role: 'admin' }] }, { id: S2, founderId: X }]),
    st('memberIds', { spaceId: S }), st('memberIds', { spaceId: S2 }), st('createAllowed', { spaceId: S, userId: L }), st('createAllowed', { spaceId: S2, userId: X }),
    houses(),
    st('fanOut', { spaceId: S, task: task() }),
    st('fanOut', { spaceId: S, task: task({ proofAttachment: ATT }) }),
    st('fanOut', { spaceId: S, task: task({ proofAttachment: ATT, proofVisibility: 'whole_space' }) }),
    st('fanOut', { spaceId: S, task: task({ proofAttachment: ATT, createdBy: X, assignedTo: [] }) }),
    st('fanOut', { spaceId: S, task: task({ proofAttachment: ATT, createdBy: F, assignedTo: [A, L, K, G] }) }),
    st('fanOut', { spaceId: 'none', task: task({ proofAttachment: ATT }) }),
  ],
};

// ── the stores as they lie ──────────────────────────────────────────────────
const JUNK_TASKS = ['', 'kaputt', '{}', '"x"', 'null', '5', '[]', j([null]), j([5, 'x', task()]), j([task(), null]), j([{ id: 't-1' }])];
const JUNK_TOMBS = ['', 'kaputt', '[]', '"x"', j({ 't-1': 5 }), j({ 't-1': 'zz' }), j({ 't-1': at(-1) }), j({ __proto__: 'x', 't-2': true }), j({ 10: at(1), 2: at(3), b: at(2), a: at(0) })];
const JUNK_SPACES = ['', 'kaputt', '{}', j([null, 5]), j([{ id: S }]), j([{ id: S, founderId: F, members: {} }]), j([{ id: S, founderId: F, members: 'x' }]), j([{ id: S, founderId: F, members: [null, { deviceId: F }] }])];
const JUNK: Scenario = {
  name: 'the stores as they lie',
  steps: [
    houses(),
    ...JUNK_TASKS.flatMap((v) => [
      raw(TASKS, v), ...reads(), raw(TASKS, v), st('update', { spaceId: S, taskId: 't-1', patch: { title: 'neu' } }),
      raw(TASKS, v), st('complete', { spaceId: S, taskId: 't-1' }), raw(TASKS, v), st('remove', { spaceId: S, taskId: 't-1' }),
      raw(TASKS, v), raw(TOMBS, null), inc(task({ updatedAt: at(90) }), F), raw(TASKS, v), st('removeIn', { spaceId: S, taskId: 't-1', removedAt: at(0), senderId: L }),
      raw(TASKS, v), raw(TOMBS, null), st('add', { spaceId: S, input: { title: 'neu', assignedTo: [], createdBy: F } }),
      raw(TASKS, v), raw(COMMENTS, v), st('commentIn', { spaceId: S, raw: comment({ roomTaskId: 't-1' }), senderId: L }),
      raw(COMMENTS, v), st('comments', { spaceId: S }), raw(COMMENTS, v), st('comment', { spaceId: S, input: { roomTaskId: 't-1', authorId: F, text: 'x' } }),
      raw(TASKS, null), raw(COMMENTS, null),
    ]),
    ...JUNK_TOMBS.flatMap((v) => [
      raw(TOMBS, v), st('tomb', { spaceId: S, taskId: 't-1' }), st('tomb', { spaceId: S, taskId: '__proto__' }), st('tomb', { spaceId: S, taskId: 'b' }),
      raw(TOMBS, v), st('remove', { spaceId: S, taskId: 't-1', deletedAt: at(0) }), raw(TOMBS, v), st('remove', { spaceId: S, taskId: '__proto__', deletedAt: at(0) }),
      raw(TOMBS, v), inc(task({ updatedAt: at(90) }), F), raw(TASKS, null),
    ]),
    ...JUNK_SPACES.flatMap((v) => [
      raw(SPACES, v), inc(task({ id: 'j-1', updatedAt: at(90) }), F), st('removeIn', { spaceId: S, taskId: 'j-2', removedAt: at(0), senderId: F }),
      st('createAllowed', { spaceId: S, userId: F }), st('memberIds', { spaceId: S }), st('fanOut', { spaceId: S, task: task({ proofAttachment: ATT }) }),
      raw(TASKS, null), raw(TOMBS, null),
    ]),
  ],
};

// ── the tombstone cap ───────────────────────────────────────────────────────
const many = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`old-${String(i).padStart(4, '0')}`, iso(T0 - (1000 - i) * MIN)]));
const CAP: Scenario = {
  name: 'a thousand tombstones',
  steps: [
    raw(TOMBS, many),
    st('remove', { spaceId: S, taskId: 'newest', deletedAt: at(0) }),
    st('tomb', { spaceId: S, taskId: 'newest' }), st('tomb', { spaceId: S, taskId: 'old-0000' }), st('tomb', { spaceId: S, taskId: 'old-0001' }),
    raw(TOMBS, many),
    st('remove', { spaceId: S, taskId: 'ancient', deletedAt: iso(T0 - 5000 * MIN) }),
    st('tomb', { spaceId: S, taskId: 'ancient' }),
    raw(TOMBS, many),
    st('remove', { spaceId: S, taskId: 'old-0500', deletedAt: at(0) }),
    st('tomb', { spaceId: S, taskId: 'old-0000' }),
  ],
};

export const SCENARIOS = [CRUD, RECEIVE, SHAPE, REMOVE, COMMENT, PEOPLE, JUNK, CAP];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  // The series' next date is card 5's (cards module): load it, as the app has by then.
  await (await import('../../../src/app/lib/core/app-core')).whenCards?.();
  const T = await import('../../../src/app/lib/room-tasks');
  const { sanitizeIncomingRoomTaskAttachment } = await import('../../../src/app/lib/room-task-attachments');
  const { nextOccurrenceAfter } = await import('../../../src/app/lib/rrule');
  // The ids drawn in a step, and every id this scenario drew (for `nth`).
  const realUUID = crypto.randomUUID;
  let drawn: string[] = [];
  let all: string[] = [];
  Object.defineProperty(crypto, 'randomUUID', {
    value: () => { const u = realUUID.call(crypto); drawn.push(u); all.push(u); return u; }, configurable: true, writable: true,
  });
  let scenarioOf: unknown = null;
  // What the core will ask the web, answered by the web's own functions.
  const asked = (s: Record<string, unknown>) => {
    const out: Array<{ fn: string; args: Array<string | null>; answer: unknown }> = [];
    const put = (fn: string, args: unknown[], answer: unknown) => {
      const a = args.map((x) => (x === undefined ? null : JSON.stringify(x)));
      if (!out.some((o) => o.fn === fn && JSON.stringify(o.args) === JSON.stringify(a))) out.push({ fn, args: a, answer: answer === undefined ? null : answer });
    };
    const time = (v: unknown) => { if (typeof v === 'string') { const ms = Date.parse(v); put('dateParse', [v], Number.isNaN(ms) ? null : ms); } };
    const r = val(s.raw) as Record<string, unknown> | undefined;
    if (r && typeof r === 'object' && !Array.isArray(r)) {
      // The record crosses as JSON text: its member order is the web's.
      if (r.proofAttachment !== undefined) { const ok = sanitizeIncomingRoomTaskAttachment(r.proofAttachment, val(s.spaceId) as string); put('attachment', [r.proofAttachment, val(s.spaceId)], ok ? JSON.stringify(ok) : null); }
      time(r.updatedAt); time(r.createdAt);
    }
    time(val(s.removedAt));
    if (s.op === 'complete') {
      const id = val(s.taskId);
      let list: unknown[] = [];
      try { const p = JSON.parse(localStorage.getItem(`aregoland_room_tasks_${val(s.spaceId)}`) ?? '[]'); if (Array.isArray(p)) list = p; } catch { /* none */ }
      const t = list.find((x) => x && (x as { id?: unknown }).id === id) as Record<string, string> | undefined;
      if (t && t.recurrence && t.dueDate) {
        const anchor = t.recurrenceStart ?? t.dueDate;
        put('nextOccurrence', [anchor, t.recurrence, t.dueDate], nextOccurrenceAfter(anchor, t.recurrence, t.dueDate));
      }
    }
    return out;
  };
  return async (s: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    if (scenarioOf !== s.scenario) { scenarioOf = s.scenario; all = []; }
    drawn = [];
    let a = s as Record<string, unknown>;
    if (s.op === 'nth') {
      // A step that names an id drawn earlier in the scenario.
      const id = all[s.n as number];
      a = { ...s, op: s.then, spaceId: j(S), taskId: j(id), ...(s.patch !== undefined ? { patch: j(s.patch) } : {}), ...(s.input !== undefined ? { input: j({ roomTaskId: id, ...(s.input as object) }) } : {}) };
    }
    const v = (k: string) => val(a[k]) as never;
    const ask = asked(a);
    const run = (): unknown => {
      switch (a.op) {
        case 'load': return text(T.loadRoomTasks(v('spaceId')));
        case 'save': return text(T.saveRoomTasks(v('spaceId'), v('tasks')));
        case 'get': return text(T.getRoomTask(v('spaceId'), v('taskId')));
        case 'add': return text(T.addRoomTask(v('spaceId'), v('input')));
        case 'occurrence': return text(T.roomTaskOccurrenceId(v('task')));
        case 'complete': return text(T.completeRoomTaskOccurrence(v('spaceId'), v('taskId')));
        case 'update': return text(T.updateRoomTask(v('spaceId'), v('taskId'), withUndef(a as Step, v('patch')) as never));
        case 'remove': return text(T.removeRoomTask(v('spaceId'), v('taskId'), v('deletedAt')));
        case 'tomb': return text(T.isRoomTaskTombstoned(v('spaceId'), v('taskId')));
        case 'apply': return text(T.applyIncomingRoomTask(v('spaceId'), v('raw'), v('senderId')));
        case 'removeIn': return text(T.applyIncomingRoomTaskRemove(v('spaceId'), v('taskId'), v('removedAt'), v('senderId')));
        case 'comments': return text(T.loadRoomTaskComments(v('spaceId')));
        case 'saveComments': return text(T.saveRoomTaskComments(v('spaceId'), v('comments')));
        case 'comment': return text(T.addRoomTaskComment(v('spaceId'), v('input')));
        case 'commentIn': return text(T.applyIncomingRoomTaskComment(v('spaceId'), v('raw'), v('senderId')));
        case 'createAllowed': return text(T.createAllowed(v('spaceId'), v('userId')));
        case 'memberIds': return text(T.loadRoomMemberIds(v('spaceId')));
        case 'fanOut': T.fanOutRoomTaskUpsert(v('spaceId'), v('task')); return null;
        default: throw new Error(`room tasks vectors: no op ${String(a.op)}`);
      }
    };
    const shown = { ...(a === s ? {} : { resolved: Object.fromEntries(Object.entries(a).filter(([k]) => !['n', 'then', 'scenario'].includes(k))) }) };
    let ret: unknown;
    try {
      ret = run();
    } catch (e) {
      // Recorded as `play` records a throw — here, so the ids and answers stay with the step.
      if (e instanceof Error && e.message.startsWith('room tasks vectors:')) throw e;
      ret = { throws: (e as Error).name };
    }
    return { ret, extra: { ids: [...drawn], asked: ask, ...shown } };
  };
}

export async function build() {
  const scenarios = await withRig('house-room-tasks-4013b', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    // Each step knows its scenario (the `nth` ids are counted per scenario).
    const named = SCENARIOS.map((sc) => ({ ...sc, steps: sc.steps.map((st) => ({ ...st, scenario: sc.name })) }));
    const out = await play(rig, named, common, op);
    return out.map((sc) => ({ ...sc, steps: sc.steps.map((st) => { const rest = { ...(st as Record<string, unknown>) }; delete rest.scenario; return rest; }) }));
  });
  return {
    note: 'Card 6 room-task records (4013b, card 6 part 6b). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined; an `nth` step names the n-th id the scenario drew, `resolved` shows its call), its answer ret (JSON text, or the error it threw), the ids it drew, the answers of the web\'s other parts it needed (asked: the attachment check, the series\' next date, Date.parse), the events and the stored texts after (store = committed, shelf = waiting writes).',
    sources: ['src/app/lib/room-tasks.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const opOf = (s: Record<string, unknown>) => ((s.resolved as { op?: string } | undefined)?.op ?? s.op) as string;
  const problems = problemsOf(doc as never, 'house-room-tasks', [
    ['a task taken in', (s) => s.op === 'apply' && s.ret === 'true'],
    ['a task refused', (s) => s.op === 'apply' && s.ret === 'false'],
    ['a removal taken in', (s) => s.op === 'removeIn' && s.ret === 'true'],
    ['a comment taken in', (s) => s.op === 'commentIn' && s.ret === 'true'],
    ['a creator allowed', (s) => s.op === 'createAllowed' && s.ret === 'true'],
    ['a stored list that throws', (s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in (s.ret as object)],
  ]);
  if (!steps.some((s) => opOf(s) === 'complete' && typeof s.ret === 'string' && s.ret.includes('"advanced":true'))) problems.push('house-room-tasks: no series moved on');
  if (!steps.some((s) => s.op === 'fanOut' && Array.isArray(s.events) && (s.events as string[]).length === 2)) problems.push('house-room-tasks: no split upsert');
  if (!steps.some((s) => Array.isArray(s.asked) && (s.asked as Array<{ fn: string }>).some((x) => x.fn === 'nextOccurrence'))) problems.push('house-room-tasks: no series date asked');
  if (steps.length < 400) problems.push(`house-room-tasks: only ${steps.length} steps`);
  return problems;
}
