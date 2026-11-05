/**
 * House task templates and the room-task aggregator (N2, 4013f; card 6 part
 * 6, slice f): written by the web app's own functions in
 * `room-task-templates.ts` (a house's templates `aregoland_room_task_templates_<house>`:
 * reading, saving, creating, editing, deleting, taking a house sync's list in,
 * every field cleaned; applying a template — its items become room tasks with
 * due dates from the anchor, assignees from a role or an override, reward
 * points where rewards are on) and `room-tasks-aggregator.ts` (my open room
 * tasks over all houses, and my linked children's in the houses we share,
 * sorted by due date).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step, every step records its
 * answer (`ret`, JSON text, or the error's name), the events fired and the
 * stored texts after. Arguments are JSON text (absent = `undefined`). `ids`
 * are the ids the step drew; `in` is what the adapter hands the core from the
 * web (`child`, `children`); `asked` are the web's answers the rules need —
 * my device in a house (`myIdIn`), a due date (`dueDate`, local calendar
 * days), whether an id is my child (`isMyChild`) and a drawn id (`uuid`).
 * `collation` ranks every text the aggregator may sort by `localeCompare`:
 * the ranks of any subset sort the same as ICU, ties included.
 *
 * Since 4013f these functions are adapters over the core
 * (`core/src/cards/house/room_templates.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_room_templates.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig, withUndef, T0, MIN, iso } from './people';

const S = 'space-fam';
const S2 = 'space-club';
const F = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const L = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const K = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const K2 = 'e6e6e6e6e6e6e6e6e6e6e6e6';
const X = '9a9a9a9a9a9a9a9a9a9a9a9a';
const TPL = (s: string) => `aregoland_room_task_templates_${s}`;
const TASKS = (s: string) => `aregoland_room_tasks_${s}`;
export const KEYS = [TPL(S), TPL(S2), TASKS(S), TASKS(S2), 'aregoland_spaces'] as const;

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...args(o) });
const at = (m: number) => iso(T0 + m * MIN);

const HOUSES = [
  { id: S, name: 'Familie', color: 'from-blue-600 to-cyan-500', template: 'family', founderId: F, members: [
    { deviceId: F, role: 'founder' }, { deviceId: L, role: 'Elternteil', roles: ['Elternteil', 'admin'] },
    { deviceId: K, role: 'guest', roles: ['Kind', 'Kind'], memberDevices: { devices: [{ deviceId: K2 }] } }, { deviceId: X, role: 'guest' },
  ] },
  { id: S2, name: 'Verein', template: 'club', founderId: X, members: [{ deviceId: X, role: 'founder' }, { deviceId: K, role: 'guest' }, { deviceId: L }] },
];
const houses = (h: unknown = HOUSES): Step => raw('aregoland_spaces', h);
const item = (o: Record<string, unknown>) => ({ title: 'Aufgabe', ...o });

// ── templates ───────────────────────────────────────────────────────────────
const ITEMS = [
  item({ title: 'Müll', relativeDueDays: 0, defaultAssigneeRole: 'Kind', defaultRewardPoints: 3.7 }),
  item({ title: 'Rasen', description: 'hinten', relativeDueDays: 2.9, defaultAssigneeRole: 'Elternteil' }),
  item({ title: 'Nur Rolle', defaultAssigneeRole: 'founder' }),
  item({ title: 'Niemand', relativeDueDays: -1 }),
  { title: 5, description: '   ', relativeDueDays: 'x', defaultAssigneeRole: ' ', defaultRewardPoints: -2, extra: 'weg' },
  { description: 7, relativeDueDays: 1e308, defaultAssigneeRole: 5, defaultRewardPoints: '4' },
  item({ title: 'Lang', relativeDueDays: 400, defaultRewardPoints: 0 }),
];
const TEMPLATES: Scenario = {
  name: 'a house\'s templates',
  steps: [
    st('tLoad', { spaceId: S }),
    st('tCreate', { spaceId: S, input: { name: 'Wochenplan', description: 'jede Woche', items: ITEMS, createdBy: F } }),
    st('tCreate', { spaceId: S, input: { name: 'Leer', items: [], createdBy: L } }),
    st('tLoad', { spaceId: S }),
    { op: 'nth', n: 0, then: 'tGet' }, st('tGet', { spaceId: S, templateId: 'nope' }),
    { op: 'nth', n: 0, then: 'tUpdate', patch: { name: 'Neu', items: [item({ title: 'Eins', relativeDueDays: 1 })] } },
    { op: 'nth', n: 0, then: 'tUpdate', patch: { description: 'anders' } },
    { op: 'nth', n: 0, then: 'tUpdate', patch: {}, undefBack: ['description', 'items'] },
    { op: 'nth', n: 1, then: 'tUpdate', patch: { id: 'gefälscht', spaceId: S2, createdBy: X } },
    st('tUpdate', { spaceId: S, templateId: 'nope', patch: { name: 'x' } }),
    { op: 'nth', n: 1, then: 'tDelete' }, st('tDelete', { spaceId: S, templateId: 'nope' }),
    st('tLoad', { spaceId: S }),
    // A house sync's list replaces the own.
    st('tReplace', { spaceId: S2, templates: [
      { id: 'tp-1', spaceId: S2, name: 'Sync', items: ITEMS, createdAt: at(0), updatedAt: at(1), createdBy: X },
      { id: 7, spaceId: null, name: null, description: 5, items: 'x', createdBy: null },
      { id: 'tp-3', spaceId: S2, items: [], createdAt: at(2) },
      { id: { a: 1 }, spaceId: [1, 2], name: true, items: [item({})], createdAt: 5, updatedAt: null, createdBy: 9 },
    ] }),
    st('tLoad', { spaceId: S2 }),
    st('tReplace', { spaceId: S2, templates: [] }),
    st('tSave', { spaceId: S, templates: [{ id: 'roh', anything: true }] }), st('tLoad', { spaceId: S }),
    // Broken input throws as the web threw.
    st('tCreate', { spaceId: S, input: { name: 'x', items: 'nope', createdBy: F } }), st('tCreate', { spaceId: S, input: null }),
    st('tReplace', { spaceId: S, templates: [null] }), st('tReplace', { spaceId: S, templates: [{ id: 'a', items: [null] }] }),
    // The store as it lies.
    ...['', 'kaputt', '{}', 'null', j([null]), j([5, { id: 'roh' }])].flatMap((v) => [
      raw(TPL(S), v), st('tLoad', { spaceId: S }), raw(TPL(S), v), st('tGet', { spaceId: S, templateId: 'roh' }),
      raw(TPL(S), v), st('tUpdate', { spaceId: S, templateId: 'roh', patch: { name: 'neu' } }),
      raw(TPL(S), v), st('tDelete', { spaceId: S, templateId: 'roh' }),
    ]),
    { op: 'full', on: true }, st('tCreate', { spaceId: S, input: { name: 'Voll', items: [], createdBy: F } }), st('tLoad', { spaceId: S }), { op: 'full', on: false },
  ],
};

// ── applying a template ─────────────────────────────────────────────────────
const tpl = (id: string, items: unknown) => ({ id, spaceId: S, name: id, items, createdAt: at(0), updatedAt: at(0), createdBy: F });
const apply = (templateId: string, options: unknown, spaceId = S) => st('tApply', { spaceId, templateId, options });
const APPLY: Scenario = {
  name: 'applying a template',
  steps: [
    apply('w', { anchorDate: '2026-10-21', createdBy: F }),
    houses(),
    raw(TPL(S), [tpl('w', ITEMS.slice(0, 4).concat([ITEMS[6]])), tpl('empty', []), tpl('bad', 'xy'), tpl('nul', [null]), tpl('noitems', undefined)]),
    apply('none', { anchorDate: '2026-10-21', createdBy: F }),
    apply('w', { anchorDate: '2026-10-21', createdBy: F }),
    st('load', { spaceId: S }),
    apply('w', { anchorDate: '2026-10-25', createdBy: L, assigneeOverrides: { 0: [X, X, K], 2: [], 3: 'ab' } }),
    apply('w', { anchorDate: '2026-02-30', createdBy: F }),
    apply('w', { anchorDate: '', createdBy: F }),
    apply('w', { anchorDate: 'kaputt', createdBy: F }),
    apply('w', { createdBy: F }),
    apply('empty', { anchorDate: '2026-10-21', createdBy: F }),
    apply('bad', { anchorDate: '2026-10-21', createdBy: F }),
    apply('nul', { anchorDate: '2026-10-21', createdBy: F }),
    apply('noitems', { anchorDate: '2026-10-21', createdBy: F }),
    apply('w', null),
    apply('w', { anchorDate: '2026-10-21', createdBy: F, assigneeOverrides: { 0: { a: 1 } } }),
    // Rewards off: a club, and no child of mine.
    raw(TPL(S2), [{ ...tpl('c', [ITEMS[0]]), spaceId: S2 }]),
    apply('c', { anchorDate: '2026-10-21', createdBy: X }, S2),
    raw('aregoland_linked_children', [{ childId: K }]), raw('aregoland_identity', { deviceId: L }),
    apply('c', { anchorDate: '2026-10-21', createdBy: X }, S2),
    raw('aregoland_linked_children', null), raw('aregoland_identity', { deviceId: K, is_child: true }),
    apply('c', { anchorDate: '2026-10-21', createdBy: X }, S2),
    raw('aregoland_identity', null),
    // A house whose roles are odd.
    houses([{ id: S, founderId: 'f-only', members: [null, 'xy', { deviceId: '' }, { deviceId: L, roles: [], role: 'Kind' }, { deviceId: K, roles: 'Kind' }, { deviceId: X, roles: [5, 'Kind'] }] }]),
    apply('w', { anchorDate: '2026-10-21', createdBy: F }),
    houses([{ id: S, members: { a: 1 } }]), apply('w', { anchorDate: '2026-10-21', createdBy: F }),
    houses(), { op: 'full', on: true }, apply('w', { anchorDate: '2026-10-21', createdBy: F }), { op: 'full', on: false },
  ],
};

// ── the aggregator ──────────────────────────────────────────────────────────
const task = (id: string, o: Record<string, unknown> = {}) => ({ id, spaceId: S, title: id, assignedTo: [K], status: 'open', createdBy: F, createdAt: at(0), updatedAt: at(0), ...o });
const AGG: Scenario = {
  name: 'my and my children\'s open room tasks',
  steps: [
    st('aMine', { myId: K }), st('aKids', { myId: F }),
    houses(),
    raw(TASKS(S), [task('a', { dueDate: '2026-10-25' }), task('b'), task('c', { dueDate: '2026-10-22', createdAt: at(5) }), task('d', { dueDate: '2026-10-22', createdAt: at(1) }),
      task('e', { status: 'done' }), task('f', { assignedTo: [L] }), task('g', { assignedTo: 'xx' + K }), task('h', { assignedTo: [K, L], status: 'in_progress', dueDate: '2026-10-21' })]),
    raw(TASKS(S2), [task('z', { spaceId: S2, dueDate: '2026-10-23' }), task('y', { spaceId: S2, assignedTo: [L] })]),
    ...[K, K2, L, X, F, '', 'nobody'].map((myId) => st('aMine', { myId })),
    raw('aregoland_spaces', [{ id: S, name: 'Familie', founderId: F, members: [{ deviceId: F }, { deviceId: K }] }, { id: S2, members: [{ deviceId: K }] }, null, { name: 'ohne id' }, { id: 'space-x', founderId: K }]),
    raw(TASKS('space-x'), [task('x1', { spaceId: 'space-x' })]),
    st('aMine', { myId: K }),
    houses(),
    // My linked children: K in both houses, a child I share no house with, myself listed.
    raw('aregoland_linked_children', [{ childId: K, displayName: 'Kim' }, { childId: 'c-elsewhere', displayName: 'Weg' }, { childId: F, displayName: 'Ich' }, { childId: '' }]),
    st('aKids', { myId: F }), st('aKids', { myId: L }), st('aKids', { myId: X }), st('aKids', { myId: '' }), st('aFlat', { myId: L }),
    raw('aregoland_linked_children', null), st('aKids', { myId: F }),
    // The stores as they lie.
    ...[j([null]), j([{ id: 't', assignedTo: { a: 1 } }]), j([{ id: 't', assignedTo: [K], dueDate: 5 }, { id: 'u', assignedTo: [K] }]), 'kaputt'].flatMap((v) => [raw(TASKS(S), v), st('aMine', { myId: K })]),
    raw('aregoland_spaces', [{ id: S, members: [{ deviceId: 'q', memberDevices: { devices: 'xy' } }] }]), st('aMine', { myId: K }),
    raw('aregoland_spaces', 'kaputt'), st('aMine', { myId: K }),
  ],
};

export const SCENARIOS = [TEMPLATES, APPLY, AGG];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps(universe: Set<string>) {
  await (await import('../../../src/app/lib/core/app-core')).whenCards?.();
  const T = await import('../../../src/app/lib/room-task-templates');
  const A = await import('../../../src/app/lib/room-tasks-aggregator');
  const R = await import('../../../src/app/lib/room-tasks');
  const { isChildAccount } = await import('../../../src/app/lib/child-lock');
  const { isMyChild } = await import('../../../src/app/lib/space-child-guardians');
  const { loadLinkedChildren } = await import('../../../src/app/lib/guardian-children');
  const realUUID = crypto.randomUUID;
  let drawn: string[] = [];
  let all: string[] = [];
  let scenarioOf: unknown = null;
  Object.defineProperty(crypto, 'randomUUID', {
    value: () => { const u = realUUID.call(crypto); drawn.push(u); all.push(u); return u; }, configurable: true, writable: true,
  });
  const parse = (k: string): unknown => { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } };
  return async (s: Step): Promise<{ ret: unknown; in?: unknown; extra?: Record<string, unknown> }> => {
    if (scenarioOf !== s.scenario) { scenarioOf = s.scenario; all = []; }
    let a = s as Record<string, unknown>;
    if (s.op === 'nth') {
      const id = all[s.n as number];
      a = { ...s, op: s.then, spaceId: j(S), templateId: j(id), ...(s.patch !== undefined ? { patch: j(s.patch) } : {}) };
    }
    const v = (k: string) => val(a[k]) as never;
    // The web's answers the core will ask for.
    const asked: Array<{ fn: string; args: Array<string | null>; answer: unknown }> = [];
    const put = (fn: string, xs: unknown[], answer: unknown) => {
      const arg = xs.map((x) => (x === undefined ? null : JSON.stringify(x)));
      if (!asked.some((o) => o.fn === fn && JSON.stringify(o.args) === JSON.stringify(arg))) asked.push({ fn, args: arg, answer: answer === undefined ? null : answer });
    };
    const spaces = parse('aregoland_spaces');
    const list = Array.isArray(spaces) ? spaces : [];
    for (const sp of list) {
      const id = sp && typeof sp === 'object' ? (sp as { id?: unknown }).id : undefined;
      if (typeof id === 'string' && id) {
        if (typeof val(a.myId) === 'string') put('myIdIn', [id, val(a.myId)], A.myIdIn(id, val(a.myId) as string));
        for (const t of [parse(TASKS(id))].flat()) {
          // What `localeCompare` may be handed: a text, or `String(x)` of the value on its right.
          if (t && typeof t === 'object') for (const k of ['dueDate', 'createdAt'] as const) { const x = (t as Record<string, unknown>)[k]; if (x !== undefined && x !== null) universe.add(String(x)); }
        }
      }
      const ms = sp && typeof sp === 'object' ? (sp as { members?: unknown }).members : undefined;
      for (const m of Array.isArray(ms) ? ms : []) {
        const d = m && typeof m === 'object' ? (m as { deviceId?: unknown }).deviceId : undefined;
        if (typeof d === 'string') put('isMyChild', [d], isMyChild(d));
      }
    }
    if (a.op === 'tApply') {
      const tpls = parse(TPL(val(a.spaceId) as string));
      const opts = val(a.options) as { anchorDate?: unknown } | null;
      for (const t of Array.isArray(tpls) ? tpls : []) {
        const items = t && typeof t === 'object' ? (t as { items?: unknown }).items : undefined;
        if (!Array.isArray(items)) continue;
        items.forEach((it, i) => {
          const days = it && typeof it === 'object' ? (it as { relativeDueDays?: unknown }).relativeDueDays : undefined;
          put('dueDate', [opts && typeof opts === 'object' ? opts.anchorDate : undefined, days], T.computeDueDate((opts as { anchorDate: string } | null)?.anchorDate as string, days as number));
          put('uuid', [i], null);
        });
      }
    }
    const given: Record<string, unknown> = { child: isChildAccount() };
    if (a.op === 'aKids' || a.op === 'aFlat') given.children = loadLinkedChildren();
    drawn = [];
    let ret: unknown;
    try {
      switch (a.op) {
        case 'tLoad': ret = text(T.loadTemplatesForSpace(v('spaceId'))); break;
        case 'tGet': ret = text(T.getTemplate(v('spaceId'), v('templateId'))); break;
        case 'tSave': T.saveTemplates(v('spaceId'), v('templates')); ret = null; break;
        case 'tCreate': ret = text(T.createTemplate(v('spaceId'), v('input'))); break;
        case 'tUpdate': ret = text(T.updateTemplate(v('spaceId'), v('templateId'), withUndef(a as Step, v('patch')) as never)); break;
        case 'tDelete': T.deleteTemplate(v('spaceId'), v('templateId')); ret = null; break;
        case 'tReplace': T.replaceTemplates(v('spaceId'), v('templates')); ret = null; break;
        case 'tApply': ret = text(T.instantiateTemplate(v('spaceId'), v('templateId'), v('options'))); break;
        case 'load': ret = text(R.loadRoomTasks(v('spaceId'))); break;
        case 'aMine': ret = text(A.loadMyAssignedRoomTasks(v('myId'))); break;
        case 'aKids': ret = text(A.loadChildrenAssignedRoomTasks(v('myId'))); break;
        case 'aFlat': ret = text(A.loadChildrenAssignedRoomTasksFlat(v('myId'))); break;
        default: throw new Error(`room templates vectors: no op ${String(a.op)}`);
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('room templates vectors:')) throw e;
      ret = { throws: (e as Error).name };
    }
    // The ids the apply drew are its `uuid` answers, in item order.
    if (a.op === 'tApply') {
      for (const o of asked) if (o.fn === 'uuid') o.answer = drawn[Number(JSON.parse(o.args[0] as string))] ?? null;
    }
    const shown = a === s ? {} : { resolved: Object.fromEntries(Object.entries(a).filter(([k]) => !['n', 'then', 'scenario'].includes(k))) };
    return { ret, in: given, extra: { ids: [...drawn], asked, ...shown } };
  };
}

export async function build() {
  const universe = new Set<string>(['￿', '']);
  const scenarios = await withRig('house-room-templates-4013f', KEYS, async (rig) => {
    const op = await rigOps(universe);
    const common = commonOps(rig, () => ({}));
    const named = SCENARIOS.map((sc) => ({ ...sc, steps: sc.steps.map((st) => ({ ...st, scenario: sc.name })) }));
    const out = await play(rig, named, common, op);
    return out.map((sc) => ({ ...sc, steps: sc.steps.map((st) => { const rest = { ...(st as Record<string, unknown>) }; delete rest.scenario; return rest; }) }));
  });
  // One ICU rank per text: equal texts (to `localeCompare`) share a rank.
  const sorted = [...universe].sort((x, y) => x.localeCompare(y));
  const collation: Record<string, number> = {};
  let rank = -1;
  let prev: string | undefined;
  for (const t of sorted) {
    if (prev === undefined || prev.localeCompare(t) !== 0) rank++;
    collation[t] = rank;
    prev = t;
  }
  return {
    note: 'Card 6 task templates and the room-task aggregator (4013f, card 6 part 6f). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined; an `nth` step names the n-th id the scenario drew, `resolved` shows its call), its answer ret (JSON text, or the error it threw), the ids it drew, what the adapter hands in (in: child, children), the web\'s answers it needed (asked: myIdIn, dueDate, isMyChild, uuid), the events and the stored texts after. collation: the ICU rank of every text the aggregator may sort.',
    sources: ['src/app/lib/room-task-templates.ts', 'src/app/lib/room-tasks-aggregator.ts'],
    collation,
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const opOf = (s: Record<string, unknown>) => ((s.resolved as { op?: string } | undefined)?.op ?? s.op) as string;
  const problems = problemsOf(doc as never, 'house-room-templates', [
    ['a template made', (s) => s.op === 'tCreate' && typeof s.ret === 'string' && s.ret.startsWith('{')],
    ['a template applied', (s) => s.op === 'tApply' && typeof s.ret === 'string' && s.ret.includes('"count":5')],
    ['my tasks aggregated', (s) => s.op === 'aMine' && typeof s.ret === 'string' && s.ret.includes('"task"')],
    ['a child\'s tasks', (s) => s.op === 'aKids' && typeof s.ret === 'string' && s.ret.includes('"child"')],
    ['a throw', (s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in (s.ret as object)],
  ]);
  if (!steps.some((s) => opOf(s) === 'tUpdate' && Array.isArray(s.events) && (s.events as string[]).length > 0)) problems.push('house-room-templates: no templates event');
  return problems;
}
