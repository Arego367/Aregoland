/**
 * Day task vectors (N2, card 5 part 2 „tasks", 3897b; card 5 5.34, 5.40,
 * 5.49, 5.50, 5.57, 5.59, 1086a, 1108c, 1155a, 805, 803, 3300c, 3300n): the
 * personal tasks and lists as the web app keeps them, written by the web app's
 * own functions —
 *
 *   * `tasks.ts` — `aregoland_tasks` and `aregoland_task_lists`: the loader
 *     (the old completion list and the old single trigger lifted, a store that
 *     cannot be read put aside under `…_corrupt`, a refused write read back
 *     from the shelf), every writer step by step (add with the one-level rule
 *     for sub-tasks, update — on an occurrence it acts on its master's maps —,
 *     remove with the sub-tasks it takes along, the occurrence maps of a series
 *     with their per-date stamps, done / undone / snooze / call off / reopen
 *     with the cascades and the trigger stamp, a shared task's call-off mark,
 *     the lists and the items a removed list sets free), and the rules the views
 *     read (triggers, visibility and since when, the priority that climbs with
 *     missed occurrences, the completion count, whether an appointment is past);
 *   * `day-task-cap.ts` — the „Aufgaben" card's cap;
 *   * `calendar-done-tasks-bridge.ts` — done tasks as calendar entries.
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * adapter's call — part `tasks`, act or question `k`, name `q`, the argument
 * text `a` (`src/app/lib/day-core.ts` marks) — with what the web call gave
 * (`ret`, the same marks), the events it sent (`ev`), what it handed the
 * own-devices distributor in order (`sync`: `<op> <pot> <id>`), the
 * notifications it showed (`shown`: title and tag),
 * and the stored texts after (`after`). What the adapter hands in besides
 * (`today`, the local today, a new id, the local instants of wall-clock times,
 * the local days of stamps, `Date.parse` of stamps) stands in the arguments or
 * in `in`.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_tasks.rs`); the same writer gives the same bytes
 * on both sides of the switch.
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_tasks', 'aregoland_task_lists', 'aregoland_tasks_corrupt', 'aregoland_task_lists_corrupt', 'aregoland_calendar_events'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; in?: unknown; full?: boolean; ev: string[]; sync: string[]; shown: string[]; after: { store: Record<string, string | null>; shelf: Record<string, string> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

/** `new Date()` at the writer's fixed time (the env fixes only `Date.now`). */
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const T = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `T ${id}`, status: 'open', createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z', ...over });

export async function build() {
  // The local days of stamps and the local instants of wall-clock times are
  // the device zone's: the file is written in one zone, whatever the machine's
  // (Europe/Berlin, as the diary's — it also holds the clock change of 25.10).
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-tasks-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  const sync: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { const d = (e as CustomEvent).detail; events.push(d === undefined || d === null ? e.type : `${e.type} ${JSON.stringify(d)}`); return true; },
    configurable: true, writable: true,
  });
  // A notification the device would show (title and tag), recorded in order.
  const shown: string[] = [];
  const hadNotification = Object.getOwnPropertyDescriptor(g, 'Notification');
  Object.defineProperty(g, 'Notification', {
    value: class { static permission = 'granted'; onclose: unknown = null; onclick: unknown = null; constructor(title: string, o: { tag?: string } = {}) { shown.push(`${title} ${o.tag ?? ''}`); } close() {} },
    configurable: true, writable: true,
  });
  const realSet = Storage.prototype.setItem;
  const quietError = console.error;
  const quietWarn = console.warn;
  const quietInfo = console.info;
  console.error = () => {};
  console.info = () => {};
  console.warn = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const TS = await import('../../../src/app/lib/tasks');
    const CAP = await import('../../../src/app/lib/day-task-cap');
    const DB = await import('../../../src/app/lib/calendar-done-tasks-bridge');
    const { toDateStr } = await import('../../../src/app/lib/calendar-grid');
    // The two task pots are registered as at start; what the distributor would
    // send to the own devices is recorded in order instead (op, pot, id).
    (await import('../../../src/app/lib/tasks-sync')).initTasksSync();
    const ds = (await import('../../../src/app/lib/device-sync')).getDeviceSync() as unknown as { broadcast: (e: { op: string; pot: string; id: string }) => Promise<void> };
    ds.broadcast = async (e) => { sync.push(`${e.op} ${e.pot} ${e.id}`); };

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
    };
    const after = () => ({
      store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])),
      shelf: Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, store.readLocal(k) as string])),
    });
    const ownEvents = () => events.filter((e) => !e.startsWith('aregoland-local-'));
    const today = toDateStr(new Date());

    /** What the adapter hands in about the device's clock: the local instants of
     *  today's appointments' wall-clock starts, the local days of task stamps. */
    const clockIn = (extraEvents: unknown[] = [], extraParses: unknown[] = []) => {
      const localMs: Record<string, number | null> = {};
      let stored: unknown[] = [];
      try { stored = JSON.parse(localStorage.getItem('aregoland_calendar_events') ?? '[]'); } catch { stored = []; }
      for (const ev of [...(Array.isArray(stored) ? stored : []), ...extraEvents]) {
        const e = ev as { date?: unknown; startTime?: unknown } | null;
        if (!e || typeof e !== 'object') continue;
        const wall = `${String(e.date)}T${(e.startTime as string) || '00:00'}:00`;
        const ms = Date.parse(wall);
        localMs[wall] = Number.isNaN(ms) ? null : ms;
      }
      const localDays: Record<string, string | null> = {};
      const parses: Record<string, number | null> = {};
      const parse = (s: unknown) => { const ms = Date.parse(String(s)); parses[String(s)] = Number.isNaN(ms) ? null : ms; };
      let tasks: unknown[] = [];
      try { tasks = JSON.parse(localStorage.getItem('aregoland_tasks') ?? '[]'); } catch { tasks = []; }
      for (const t of Array.isArray(tasks) ? tasks : []) {
        const x = t as { completedAt?: unknown; updatedAt?: unknown; cancelMarks?: Record<string, { at?: unknown }> } | null;
        for (const s of [x?.completedAt, x?.updatedAt]) {
          if (typeof s !== 'string' || !s) continue;
          const d = new Date(s);
          localDays[s] = Number.isNaN(d.getTime()) ? null : toDateStr(d);
        }
        for (const m of Object.values(x?.cancelMarks ?? {})) parse(m?.at);
      }
      for (const s of extraParses) parse(s);
      return { localMs, localDays, parses };
    };

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, string | null> = {}) => {
      setFull(false);
      localStorage.clear();
      store.resetLocalWriteState();
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) if (v !== null) { localStorage.setItem(k, v); clean[k] = v; }
      cur = { name, seed: clean, steps: [] };
      scenarios.push(cur);
    };
    const step = (k: 'q' | 'a', q: string, args: Record<string, unknown>, call: () => unknown, opts: { full?: boolean; inn?: unknown } = {}) => {
      events.length = 0;
      sync.length = 0;
      shown.length = 0;
      const inn = opts.inn ?? clockIn();
      if (opts.full) setFull(true);
      let ret: string;
      try {
        ret = dayText({ v: call() });
      } catch (e) {
        ret = j({ throws: (e as Error).name, ...((e as Error).name === 'Error' ? { message: (e as Error).message } : {}) });
      }
      if (opts.full) setFull(false);
      cur.steps.push({ k, q, a: dayText(args), ret, in: inn, ...(opts.full ? { full: true } : {}), ev: ownEvents(), sync: [...sync], shown: [...shown], after: after() });
    };
    const seedTasks = (list: unknown[]) => ({ aregoland_tasks: j(list) });

    // ── the loader ──────────────────────────────────────────────────────────
    for (const text of [
      null, '', '[]', '{}', 'x', '5', 'null', '[null]', '[1]',
      j([T('a', { completedDates: ['2026-10-01', '2026-10-01', 5, '2026-10-02'] })]),
      j([T('a', { completedDates: { '2026-10-01': 2 } })]),
      j([T('a', { dependsOn: { sourceTaskId: 'b', threshold: 2 } })]),
      j([T('a', { dependsOn: [] })]),
      j([T('a', { dependsOn: [{ sourceTaskId: 'b' }] })]),
      j([T('a', { dependsOn: null })]),
      j([T('a', { dependsOn: { 0: { sourceTaskId: 'b' }, 1: { sourceTaskId: 'c', intervalDays: 3 }, 10: 'x', lastResolvedAt: '2026-10-05T00:00:00.000Z' } })]),
      j([T('a', { dependsOn: { 1: { sourceTaskId: 'c' }, 0: null, x: 1 } })]),
      j([T('a', { dependsOn: 'x' })]),
      j([T('a', { completedDates: [] , dependsOn: { sourceEventId: 'e1' } })]),
    ]) {
      scenario(`tasks load ${text === null ? '(none)' : text.slice(0, 40)}`, { aregoland_tasks: text });
      step('q', 'load', {}, () => TS.loadTasks());
      step('q', 'load', {}, () => TS.loadTasks());
    }
    for (const text of [null, '', '[]', 'x', '{"a":1}', j([{ id: 'l1', title: 'Einkauf', createdAt: 'c', updatedAt: 'u' }])]) {
      scenario(`lists load ${text ?? '(none)'}`, { aregoland_task_lists: text, ...seedTasks([T('a', { listId: 'l1' }), T('b'), T('c', { listId: 'l1' })]) });
      step('q', 'listsFull', {}, () => TS.loadTaskLists());
    }
    scenario('tasks save, refused write read from the shelf', seedTasks([T('a')]));
    step('a', 'save', { tasks: [T('b', { x: undefined })] }, () => TS.saveTasks([T('b', { x: undefined })] as never));
    step('a', 'save', { tasks: [T('c')] }, () => TS.saveTasks([T('c')] as never), { full: true });
    step('q', 'load', {}, () => TS.loadTasks());

    // ── add, update, remove ─────────────────────────────────────────────────
    scenario('add and the one-level rule', seedTasks([T('p'), T('c', { parentTaskId: 'p' })]));
    const add = (input: Record<string, unknown>) => {
      // The adapter draws the id first; the web drew it in the literal — same draw.
      let id = '';
      step('a', 'add', { input, newId: '<id>' }, () => { const t = TS.addTask(input as never); id = t.id; return t; });
      const last = cur.steps[cur.steps.length - 1];
      last.a = dayText(id ? { input, newId: id } : { input });
    };
    add({ title: 'Neu', priority: 7 });
    add({ title: 'Kind', parentTaskId: 'p' });
    add({ title: 'Enkel', parentTaskId: 'c' });
    add({ title: 'Waise', parentTaskId: 'nirgends' });
    add({ title: 'Erledigt', status: 'done', x: undefined, parentTaskId: undefined });
    add({ title: 'Leer', parentTaskId: '' });
    scenario('update', seedTasks([T('p'), T('c', { parentTaskId: 'p' }), T('s'), T('r', { recurrence: 'FREQ=DAILY', dueDate: '2026-10-20', completedDates: { '2026-10-21': 1 } })]));
    for (const [id, patch] of [
      ['s', { title: 'Neu', note: undefined }], ['s', { parentTaskId: 'p' }], ['p', { parentTaskId: 's' }], ['s', { parentTaskId: 's' }],
      ['s', { parentTaskId: 'c' }], ['s', { parentTaskId: 'nope' }], ['s', { parentTaskId: undefined }], ['nope', { title: 'x' }],
      ['r@2026-10-21', { status: 'done' }], ['r@2026-10-22', { status: 'done' }], ['r@2026-10-21', { status: 'open' }],
      ['r@2026-10-23', { status: 'snoozed', snoozedUntil: '2026-10-24' }], ['r@2026-10-23', { status: 'snoozed' }],
      ['r@2026-10-23', { title: 'Serie' }], ['nope@2026-10-21', { status: 'done' }], ['r@2026-1-1', { title: 'x' }],
    ] as Array<[string, Record<string, unknown>]>) {
      step('a', 'update', { id, patch }, () => TS.updateTask(id, patch as never));
    }
    scenario('remove', seedTasks([
      T('p'), T('c1', { parentTaskId: 'p' }), T('c2', { parentTaskId: 'p', requiresApproval: true }), T('x'),
      T('r', { recurrence: 'FREQ=DAILY', dueDate: '2026-10-20' }),
      T('sh', { invitedMembers: [{ deviceId: 'abababababababababababab', name: 'B', status: 'open' }] }),
    ]));
    for (const id of ['nope', 'r@2026-10-21', 'p', 'x', 'sh', 'p']) step('a', 'remove', { id }, () => TS.removeTask(id));

    // ── occurrences of a series ─────────────────────────────────────────────
    const series = T('r', { recurrence: 'FREQ=DAILY', dueDate: '2026-10-20', completedDates: { '2026-10-20': 2 }, snoozedDates: { '2026-10-21': '2026-10-22' }, cancelledDates: { '2026-10-22': '2026-10-01T00:00:00.000Z' }, occStamps: { '2026-10-20': 'old' } });
    scenario('occurrence maps', seedTasks([series]));
    for (const date of ['2026-10-20', '2026-10-21', '2026-10-22', '2026-10-25']) {
      step('a', 'occDone', { masterId: 'r', date }, () => TS.markTaskOccurrenceDone('r', date));
      step('a', 'occUnmark', { masterId: 'r', date }, () => TS.unmarkTaskOccurrence('r', date));
      step('a', 'occUnmark', { masterId: 'r', date }, () => TS.unmarkTaskOccurrence('r', date));
      step('a', 'occSnooze', { masterId: 'r', date, until: '2026-10-30' }, () => TS.snoozeTaskOccurrence('r', date, '2026-10-30'));
      step('a', 'occCancel', { masterId: 'r', date }, () => TS.cancelTaskOccurrence('r', date));
      step('a', 'occClear', { masterId: 'r', date }, () => TS.clearTaskOccurrence('r', date));
    }
    step('a', 'occDone', { masterId: 'nope', date: '2026-10-20' }, () => TS.markTaskOccurrenceDone('nope', '2026-10-20'));
    scenario('expand', seedTasks([]));
    for (const tasks of [
      [series, T('o'), T('n', { recurrence: 'FREQ=WEEKLY', dueDate: '' }), T('w', { recurrence: 'FREQ=WEEKLY;BYDAY=MO', dueDate: '2026-10-05', note: 'n' })],
      [T('bad', { recurrence: 'junk', dueDate: '2026-10-05' })],
    ]) step('q', 'expand', { tasks, rangeStart: '2026-10-18', rangeEnd: '2026-10-28' }, () => TS.expandTaskOccurrences(tasks as never, '2026-10-18', '2026-10-28'));

    // ── done, undone, snooze, call off, reopen ──────────────────────────────
    const family = () => seedTasks([
      T('p'), T('c1', { parentTaskId: 'p' }), T('c2', { parentTaskId: 'p' }), T('cr', { parentTaskId: 'p', recurrence: 'FREQ=DAILY', dueDate: '2026-10-01' }),
      T('r', { recurrence: 'FREQ=WEEKLY;BYDAY=WE', dueDate: '2026-10-07' }),
      T('dep', { dependsOn: [{ sourceTaskId: 'o', threshold: 1 }] }),
      T('dep2', { dependsOn: [{ sourceTaskId: 'r', threshold: 2 }] }),
      T('o', { dependsOn: [{ sourceTaskId: 'zzz' }] }),
    ]);
    scenario('status moves', family());
    const today2 = today;
    for (const [q, id, extra] of [
      ['done', 'o', {}], ['done', 'c1', {}], ['done', 'c2', {}], ['unmark', 'c2', {}], ['done', 'p', {}], ['unmark', 'p', {}],
      ['done', 'r', {}], ['done', 'r', { date: '2026-10-28' }], ['done', 'r@2026-10-14', {}], ['done', 'r@2026-10-14', {}],
      ['unmark', 'r@2026-10-14', {}], ['unmark', 'r', { date: '2026-10-28' }], ['done', 'nope', {}],
      ['snooze', 'o', { until: '2026-10-25' }], ['snooze', 'r@2026-10-21', { until: '2026-10-22' }],
      ['cancel', 'o', {}], ['cancel', 'r@2026-10-28', {}], ['reopen', 'o', {}], ['reopen', 'r@2026-10-28', {}], ['reopen', 'c1', {}], ['reopen', 'nope', {}],
    ] as Array<[string, string, Record<string, unknown>]>) {
      if (q === 'done') step('a', 'done', { id, date: extra.date, today: today2, localToday: today }, () => TS.markTaskDone(id, extra.date as string | undefined));
      else if (q === 'unmark') step('a', 'unmark', { id, date: extra.date, today: today2 }, () => TS.unmarkTaskDone(id, extra.date as string | undefined));
      else if (q === 'snooze') step('a', 'snooze', { id, until: extra.until }, () => TS.snoozeTask(id, extra.until as string));
      else if (q === 'cancel') step('a', 'cancel', { id }, () => TS.cancelTask(id));
      else step('a', 'reopen', { id, today: today2 }, () => TS.reopenTask(id));
    }
    scenario('a threshold reached shows the dependent', seedTasks([
      T('src'), T('d1', { dependsOn: [{ sourceTaskId: 'src', threshold: 1 }] }), T('d2', { dependsOn: [{ sourceTaskId: 'src', threshold: 1 }, { sourceEventId: 'ev1' }] }),
      T('d3', { dependsOn: [{ sourceTaskId: 'src', threshold: 1 }] }),
    ]));
    step('a', 'done', { id: 'src', date: undefined, today, localToday: today }, () => TS.markTaskDone('src'));
    step('a', 'done', { id: 'd3', date: undefined, today, localToday: today }, () => TS.markTaskDone('d3'));
    step('a', 'cascadeUp', { taskId: 'd1' }, () => TS.resolveCascadeUp('d1'));
    scenario('cascade up', seedTasks([T('p'), T('a', { parentTaskId: 'p', status: 'done' }), T('b', { parentTaskId: 'p', status: 'done' }), T('x', { parentTaskId: 'q' }), T('q', { status: 'done' }), T('e')]));
    for (const id of ['a', 'x', 'e', 'nope', 'p']) step('a', 'cascadeUp', { taskId: id }, () => TS.resolveCascadeUp(id));

    // ── a shared task's call-off mark ───────────────────────────────────────
    scenario('cancel marks', seedTasks([T('one'), T('ser', { recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', cancelledDates: { '2026-10-03': 'a' } }), T('m', { cancelMarks: { '*': { at: '2026-10-10T00:00:00.000Z', by: 'x' } } })]));
    for (const [taskId, key, mark] of [
      ['one', '*', { at: '2026-10-20T00:00:00.000Z', by: 'b' }], ['one', '*', { at: '2026-10-19T00:00:00.000Z', by: 'b' }], ['one', '*', { at: '2026-10-21T00:00:00.000Z', by: 'b', lifted: true }],
      ['one', '2026-10-05', { at: '2026-10-22T00:00:00.000Z' }], ['ser', '*', { at: '2026-10-22T00:00:00.000Z' }], ['ser', '2026-10-05', { at: '2026-10-22T00:00:00.000Z' }],
      ['ser', '2026-10-03', { at: '2026-10-23T00:00:00.000Z', lifted: true }], ['ser', '2026-1-5', { at: '2026-10-22T00:00:00.000Z' }], ['ser', '2026-10-06', { at: 'nonsense' }],
      ['m', '*', { at: '2026-10-10T00:00:00.000Z' }], ['m', '*', { at: '2026-10-11T00:00:00.000Z' }], ['nope', '*', { at: '2026-10-11T00:00:00.000Z' }],
    ] as Array<[string, string, Record<string, unknown>]>) {
      step('a', 'cancelMark', { taskId, key, mark }, () => TS.applyTaskCancelMark(taskId, key, mark as never), { inn: clockIn([], [mark.at]) });
    }

    // ── lists ───────────────────────────────────────────────────────────────
    scenario('lists', { ...seedTasks([T('i1', { listId: 'l1' }), T('i2', { listId: 'shared', invitedMembers: [{ deviceId: 'cdcdcdcdcdcdcdcdcdcdcdcd' }], invitedBy: 'x' }), T('i3')]), aregoland_task_lists: j([{ id: 'l1', title: 'Eins', createdAt: 'c', updatedAt: 'u' }, { id: 'shared', title: 'Geteilt', createdAt: 'c', updatedAt: 'u', invitedMembers: [{ deviceId: 'cdcdcdcdcdcdcdcdcdcdcdcd', name: 'C' }] }]) });
    let listId = '';
    step('a', 'addList', { input: { title: 'Neu' }, newId: '<id>' }, () => { const l = TS.addTaskList({ title: 'Neu' } as never); listId = l.id; return l; });
    cur.steps[cur.steps.length - 1].a = dayText({ input: { title: 'Neu' }, newId: listId });
    for (const [id, patch] of [['l1', { title: 'Umbenannt' }], ['nope', { title: 'x' }], ['l1', { title: undefined, x: 1 }]] as Array<[string, Record<string, unknown>]>) {
      step('a', 'updateList', { id, patch }, () => TS.updateTaskList(id, patch as never));
    }
    for (const id of ['l1', 'shared', 'nope']) step('a', 'removeList', { id }, () => TS.removeTaskList(id));

    // ── the rules the views read ────────────────────────────────────────────
    scenario('rules');
    for (const task of [T('a'), T('a', { dependsOn: { sourceTaskId: 'b' } }), T('a', { dependsOn: [{ sourceTaskId: 'b' }, null] }), T('a', { dependsOn: { 0: { x: 1 }, 2: 5, lastResolvedAt: 7 } }), T('a', { dependsOn: { 0: { x: 1 }, lastResolvedAt: 'S' } })]) {
      step('q', 'deps', { task }, () => TS.taskDependencies(task as never));
    }
    for (const [task, t] of [
      [T('a', { priority: 3 }), '2026-10-21'], [T('a'), '2026-10-21'], [T('a', { priority: 12.6 }), '2026-10-21'], [T('a', { priority: 'x' }), '2026-10-21'],
      [T('a', { priority: 4, priorityEscalation: true, recurrence: 'FREQ=DAILY', dueDate: '2026-10-15' }), '2026-10-21'],
      [T('a', { priority: 4, priorityEscalation: true, recurrence: 'FREQ=DAILY', dueDate: '2026-10-15', completedDates: { '2026-10-18': 1, '2026-10-16': 0 } }), '2026-10-21'],
      [T('a', { priority: 9, priorityEscalation: true, recurrence: 'FREQ=WEEKLY', dueDate: '2026-09-01' }), '2026-10-21'],
      [T('a', { priority: 10, priorityEscalation: true, recurrence: 'FREQ=DAILY', dueDate: '2026-10-15' }), '2026-10-21'],
      [T('a', { priorityEscalation: true, recurrence: 'FREQ=DAILY', dueDate: '2026-10-21' }), '2026-10-21'],
    ] as Array<[Record<string, unknown>, string]>) {
      step('q', 'priority', { task, today: t }, () => TS.effectiveTaskPriority(task as never, t));
    }
    for (const [task, since] of [
      [T('a', { completedDates: { '2026-10-01': 2, '2026-10-05': 1 } }), undefined], [T('a', { completedDates: { '2026-10-01': 2, '2026-10-05': 1 } }), '2026-10-01T10:00:00Z'],
      [T('a', { status: 'done', completedAt: '2026-10-03T00:00:00Z' }), '2026-10-03'], [T('a', { status: 'done', completedAt: '2026-10-03T00:00:00Z' }), '2026-10-02'],
      [T('a', { status: 'done' }), undefined], [T('a', { status: 'open' }), undefined], [T('a', { status: 'done', updatedAt: undefined, completedAt: undefined }), '2026-10-02'],
      [T('a', { completedDates: {} , status: 'done' }), undefined],
    ] as Array<[Record<string, unknown>, string | undefined]>) {
      step('q', 'completions', { task, sinceDate: since }, () => TS.getTotalCompletionCount(task as never, since));
    }
    const evs = [
      { id: 'past', date: '2026-10-20', startTime: '10:00', duration: '1h' }, { id: 'future', date: '2026-10-22', startTime: '10:00', duration: '1h' },
      { id: 'early', date: today, startTime: '10:00', duration: '1h' }, { id: 'late', date: today, startTime: '13:00', duration: '30min' },
      { id: 'allday', date: today, startTime: '00:00', duration: 'allday' }, { id: 'custom', date: today, startTime: '11:00', duration: 'custom', customDurationMinutes: 61 },
      { id: 'custom0', date: today, startTime: '11:58', duration: 'custom', customDurationMinutes: 0 }, { id: 'nostart', date: today, startTime: '', duration: '2h' },
      { id: 'bad', date: today, startTime: '7', duration: '15min' }, { id: 'weird', date: today, startTime: '09:00', duration: 'week' },
      { id: 'ser', date: '2026-10-01', startTime: '10:00', duration: '1h', rrule: 'FREQ=DAILY' },
    ];
    for (const ev of evs) {
      for (const occ of [undefined, '2026-10-19', today, '2026-10-23']) {
        step('q', 'eventPast', { ev, occurrenceDate: occ, localToday: today }, () => TS.isCalendarEventPast(ev as never, occ), { inn: clockIn([{ ...ev, date: occ ?? ev.date }]) });
      }
    }
    const pool = [
      T('src', { completedDates: { '2026-10-10': 1, '2026-10-12': 2 } }), T('one', { status: 'done', completedAt: '2026-10-11T08:00:00Z' }), T('open1'),
      T('one2', { status: 'done', updatedAt: '2026-10-19T23:30:00Z' }),
    ];
    const deps: Array<Record<string, unknown>> = [
      { sourceTaskId: 'src' }, { sourceTaskId: 'src', threshold: 3 }, { sourceTaskId: 'src', threshold: 4 }, { sourceTaskId: 'src', threshold: 2, lastResolvedAt: '2026-10-10T09:00:00Z' },
      { sourceTaskId: 'src', intervalDays: 10 }, { sourceTaskId: 'src', intervalDays: 12 }, { sourceTaskId: 'src', intervalDays: 3, lastResolvedAt: '2026-10-19T00:00:00Z' },
      { sourceTaskId: 'one' }, { sourceTaskId: 'one', intervalDays: 5 }, { sourceTaskId: 'open1' }, { sourceTaskId: 'open1', intervalDays: 2 }, { sourceTaskId: 'gone' },
      { sourceTaskId: 'one2', threshold: 1 }, { sourceTaskId: 'one2', threshold: 2 }, { sourceTaskId: 'src', threshold: 0 }, { sourceTaskId: 'src', intervalDays: 0, threshold: 2 },
      { sourceEventId: 'past' }, { sourceEventId: 'future' }, { sourceEventId: 'early' }, { sourceEventId: 'late' }, { sourceEventId: 'allday' }, { sourceEventId: 'gone' },
      { sourceEventId: 'ser', sourceEventDate: '2026-10-25' }, { sourceEventId: 'ser', sourceEventDate: '2026-10-02' },
    ];
    for (const dep of deps) {
      step('q', 'depMet', { dep, allTasks: pool, today, events: evs, localToday: today }, () => TS.isTaskDependencyMet(dep as never, pool as never, today, evs as never), { inn: clockIn(evs) });
      const task = T('t', { dependsOn: [dep] });
      step('q', 'visible', { task, allTasks: pool, today, events: evs, localToday: today }, () => TS.isTaskVisible(task as never, pool as never, today, evs as never), { inn: clockIn(evs) });
      step('q', 'becameVisible', { task, allTasks: pool, events: evs }, () => TS.getTaskBecameVisibleDate(task as never, pool as never, evs as never));
    }
    const both = T('t', { dependsOn: [deps[0], deps[17], deps[4]] });
    step('q', 'visible', { task: both, allTasks: pool, today: '2026-10-30', events: evs, localToday: today }, () => TS.isTaskVisible(both as never, pool as never, '2026-10-30', evs as never), { inn: clockIn(evs) });
    step('q', 'becameVisible', { task: both, allTasks: pool, events: evs }, () => TS.getTaskBecameVisibleDate(both as never, pool as never, evs as never));
    step('q', 'becameVisible', { task: T('t'), allTasks: pool, events: evs }, () => TS.getTaskBecameVisibleDate(T('t') as never, pool as never, evs as never));
    // Without events handed in, the rules read the stored appointments.
    scenario('visibility reads the stored appointments', { aregoland_calendar_events: j(evs) });
    for (const dep of [{ sourceEventId: 'past' }, { sourceEventId: 'early' }, { sourceEventId: 'late' }, { sourceTaskId: 'src' }]) {
      const task = T('t', { dependsOn: [dep] });
      step('q', 'visible', { task, allTasks: pool, today, events: undefined, localToday: today }, () => TS.isTaskVisible(task as never, pool as never, today));
      step('q', 'becameVisible', { task, allTasks: pool, events: undefined }, () => TS.getTaskBecameVisibleDate(task as never, pool as never));
    }

    // ── the cap, the done-tasks bridge ──────────────────────────────────────
    scenario('cap');
    const items = [{ id: 'a' }, { id: 'b@2026-10-21' }, { id: 'c@x' }, { id: 'd' }];
    for (const max of [0, 2, 3, 10, -1, 2.5]) step('q', 'cap', { open: items, max }, () => CAP.splitAtCap(items, max));
    for (const id of ['a', 'b', 'b@2026-10-21', 'c@x', 'c', 'zz']) step('q', 'includes', { items, taskId: id }, () => CAP.includesTask(items as never, id));
    scenario('done tasks in the calendar', seedTasks([
      T('one', { status: 'done', completedAt: '2026-10-05T22:30:00.000Z' }), T('upd', { status: 'done', completedAt: undefined, updatedAt: '2026-10-06T10:00:00.000Z' }),
      T('sub', { status: 'done', parentTaskId: 'one', completedAt: '2026-10-05T10:00:00.000Z' }), T('inlist', { status: 'done', listId: 'l', completedAt: '2026-10-05T10:00:00.000Z' }),
      T('ser', { recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', completedDates: { '2026-10-04': 1, '2026-10-05': 0, '2026-10-30': 2 }, color: 'blue' }),
      T('nostamp', { status: 'done', completedAt: undefined, updatedAt: undefined }), T('badstamp', { status: 'done', completedAt: 'nonsense' }), T('open', { completedAt: '2026-10-05T10:00:00.000Z' }),
    ]));
    for (const [a, b] of [['2026-10-01', '2026-10-31'], ['2026-10-05', '2026-10-05'], ['2026-10-07', '2026-10-01']]) {
      step('q', 'doneEvents', { rangeStart: a, rangeEnd: b }, () => DB.buildDoneTaskCalendarEvents(a, b));
    }

    return {
      note: 'Card 5 tasks (3897b): each scenario starts on an empty store with seed; each step is the adapter call (part tasks, act or question k, name q, argument text a with day-core.ts marks), the web answer ret, what the adapter hands in besides (in: local instants of wall-clock times, local days of stamps), the web events ev, the distributor hand-overs sync in order, and the stored texts after.',
      sources: ['src/app/lib/tasks.ts', 'src/app/lib/day-task-cap.ts', 'src/app/lib/calendar-done-tasks-bridge.ts', 'src/app/lib/day-core.ts'],
      keys: [...KEYS],
      scenarios,
    };
  } finally {
    console.error = quietError;
    console.warn = quietWarn;
    console.info = quietInfo;
    Storage.prototype.setItem = realSet;
    if (hadNotification) Object.defineProperty(g, 'Notification', hadNotification);
    else delete g.Notification;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 300) problems.push('day-tasks: fewer steps than written');
  const lifted = steps.find((s) => s.q === 'load' && s.ret.includes('"completedDates":{"2026-10-01":2,"2026-10-02":1}'));
  if (!lifted) problems.push('day-tasks: the old completion list is no longer lifted');
  if (!steps.some((s) => s.q === 'remove' && s.sync.filter((x) => x.startsWith('remove task ')).length === 3)) problems.push('day-tasks: a removed parent no longer takes its sub-tasks along');
  return problems;
}
