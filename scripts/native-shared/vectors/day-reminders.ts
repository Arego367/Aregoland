/**
 * Day reminder vectors (N2, card 5 part 4, cover 4021; card 5 5.7, 5.10.3,
 * 5.36, 5.47, 5.66, 1108c, 2944d #1/#5/#10/#15/#25, 3300f, 3412): the rules
 * of the reminder plan, written by the web app's own functions
 * (`reminder-scheduler.ts`, `reminder-store.ts`, `reminder-runner.ts`,
 * `reminder-sync.ts`, `reminder-units.ts`) —
 *
 *   * the planners: an appointment's reminders (each occurrence and each day
 *     of a span in the 60-day horizon, all-day at 09:00, a day before at the
 *     same wall-clock time, only what is still ahead, none for the organiser
 *     who does not attend), a birthday's (next occurrence at 09:00, the
 *     lead times of Settings → Alltag, 29 February in a common year), a time
 *     block's (the next day in 14 that really reminds, a substitute's own
 *     reminders), a task's daily nudges (7 days at 11:00, only for MY open
 *     state, not before a snooze) and a task's reminders (each occurrence
 *     at its time, done/snoozed days skipped); each replaces the set under
 *     its ids and prefixes and keeps what is already due;
 *   * the plan's own rules: which entries a change removes (ids, prefixes,
 *     what is due by the original time stays), a deferral to the end of a
 *     quiet period, what is pruned, what is due now, whose plan it is;
 *   * the forms that leave the plan: the entries the shell gets (titles only
 *     when allowed, the nearest first, at most 500), the times the server
 *     gets (an opaque hash and the instant, only what lies in the window)
 *     and when a set goes out at all.
 *
 * Wall-clock times are local to Europe/Berlin, whose clock goes back on
 * 25.10.2026 (02:30 is then read with the summer offset, as the engine reads
 * a repeated time). Each step is the adapter's call — question `q`, the
 * argument text `a` (`day-core.ts` marks; `zone` = the device's offsets, see
 * `local-zone.ts`) — with the web answer `ret`, or for a planner and a store
 * change the plan before and after (`before`/`after`, the stored records),
 * or for a sync pass the plan before, the plan after and the times the server
 * got (`server`).
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_reminders.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { k: 'q' | 'plan' | 'sync'; q: string; a: string; ret?: string; before?: string; after?: string; server?: string | null }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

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

const ME = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const T0 = '2026-10-10T08:00:00.000Z';
const H = 3_600_000;
const D = 86_400_000;
const JWK = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };
const PRIV = { ...JWK, d: 'jpsQnnGQmL-YBIffH1136cspYG6-0iY7X1fCE9-E9LI' };

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-reminders-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  const hadNavigator = Object.getOwnPropertyDescriptor(g, 'navigator');
  const nav: Rec = { userAgent: 'node', language: 'de', onLine: true };
  Object.defineProperty(g, 'navigator', { value: nav, configurable: true, writable: true });
  const hadFetch = g.fetch;
  const hadPush = g.PushManager;
  const hadNotification = g.Notification;
  const posts: string[] = [];
  g.fetch = async (url: string, init: { body?: string } = {}) => {
    if (String(url).includes('/push/reminders')) posts.push(String((JSON.parse(init.body ?? '{}') as { reminders?: string }).reminders));
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const quiet = [console.error, console.warn, console.info, console.log] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const { reminderZoneTable } = await import('../../../src/app/lib/local-zone');
    const { i18nReady } = await import('../../../src/i18n/i18n');
    await i18nReady.catch(() => {});
    const U = await import('../../../src/app/lib/reminder-units');
    const S = await import('../../../src/app/lib/reminder-scheduler');
    const P = await import('../../../src/app/lib/reminder-store');
    const RUN = await import('../../../src/app/lib/reminder-runner');
    const SY = await import('../../../src/app/lib/reminder-sync');
    const { resolveBlockOnDate } = await import('../../../src/app/lib/block-substitute');
    const { ownDeviceIds } = await import('../../../src/app/lib/tasks');
    const store = await import('../../../src/app/lib/local-store');

    const zone = reminderZoneTable(FIXED_NOW);
    const plan = async () => {
      const all = await P.readAllReminders();
      return dayText([...all].sort((a, b) => (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)));
    };
    const clearPlan = async () => { await P.removeReminders((await P.readAllReminders()).map((r) => r.eventId)); };

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = async (name: string, seed: Record<string, unknown> = {}, entries: unknown[] = []) => {
      localStorage.clear();
      store.resetLocalWriteState();
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Anna', publicKeyJwk: JWK, privateKeyJwk: PRIV, keyType: 'jwk', createdAt: T0 }));
      const s: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) { s[k] = typeof v === 'string' ? v : j(v); localStorage.setItem(k, s[k]); }
      await clearPlan();
      if (entries.length) await P.putReminders(entries as never);
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const ret = (call: () => unknown): string => {
      try { return dayText({ v: call() }); } catch (e) { if (!(e instanceof TypeError)) throw e; return j({ throws: 'TypeError' }); }
    };
    const q = (name: string, args: Rec, call: () => unknown) => { cur.steps.push({ k: 'q', q: name, a: dayText(args), ret: ret(call) }); };
    /** A planner or a change of the plan: the plan before, the call, the plan after. */
    const planStep = async (name: string, args: Rec, call: () => Promise<unknown>) => {
      const before = await plan();
      let thrown = false;
      try { await call(); } catch (e) { if (!(e instanceof TypeError)) throw e; thrown = true; }
      cur.steps.push({ k: 'plan', q: name, a: dayText(args), before, after: await plan(), ...(thrown ? { ret: j({ throws: 'TypeError' }) } : {}) });
    };
    const R = (eventId: string, fireAt: number, over: Rec = {}) => ({ eventId, title: 't', body: 'b', fireAt, ...over });
    const now = FIXED_NOW;

    // ── units ───────────────────────────────────────────────────────────────
    await scenario('units');
    for (const [v, u] of [[2, 'minutes'], [2, 'hours'], [3, 'days'], [2, 'weeks'], [1.5, 'hours'], [4, 'years']] as Array<[number, string]>) {
      q('unitsToMinutes', { value: v, unit: u }, () => U.toCustomReminderMinutes(v, u as never));
    }
    for (const m of [0, 15, 59, 60, 90, 1440, 2940, 10080, 20160, 21600, -60, 1.5, NaN]) q('unitsFromMinutes', { minutes: m }, () => U.fromCustomReminderMinutes(m));
    for (const u of ['minutes', 'hours', 'days', 'weeks', 'x', '']) q('unitKey', { unit: u }, () => U.reminderUnitKey(u as never));

    // ── whether an appointment reminds ──────────────────────────────────────
    for (const ev of [
      { reminders: [{ preset: '10min' }] }, { reminders: [{ preset: 'none' }] }, { reminders: [], reminder: '1h' }, { reminder: 'none' }, {},
      { reminders: [{ preset: 'bogus' }], reminder: '1h' }, { reminders: [{ preset: 'none' }, { preset: 'custom' }] }, { reminder: 5 },
    ]) q('active', { ev }, () => S.eventHasActiveReminder(ev as never));

    // ── appointments ────────────────────────────────────────────────────────
    const stale = (id: string) => [
      R(id, now - 1000), R(`${id}:r5`, now + 3 * D), R(`${id}:2026-10-20:r0`, now + 5000), R(`${id}:old`, now + 2 * H, { deferredFrom: now - 2 * H }),
      R(`${id}x:r0`, now + D), R('other:1', now + H),
    ];
    const E = (id: string, over: Rec) => ({ id, title: `Termin ${id}`, date: '2026-10-22', startTime: '10:00', duration: '1h', color: 'blue', updatedAt: T0, ...over });
    const events: Array<[string, Rec]> = [
      ['single', E('e1', { reminders: [{ preset: '10min' }] })],
      ['two', E('e2', { reminders: [{ preset: '30min' }, { preset: '1day' }] })],
      ['legacy', E('e3', { reminder: '1h' })],
      ['legacy custom', E('e3c', { reminder: 'custom', customReminderMinutes: 120 })],
      ['custom', E('e4', { reminders: [{ preset: 'custom' }, { preset: 'none' }, { preset: 'custom', customMinutes: 120 }] })],
      ['all day', E('e5', { date: '2026-10-24', duration: 'allday', reminders: [{ preset: '1day' }, { preset: '10min' }] })],
      ['weekly over the clock change', E('e6', { date: '2026-10-04', startTime: '08:00', rrule: 'FREQ=WEEKLY;BYDAY=SU', reminders: [{ preset: '1day' }, { preset: '10min' }] })],
      ['span', E('e7', { date: '2026-10-26', endDate: '2026-10-28', startTime: '09:00', duration: 'custom', customDurationMinutes: 480, reminders: [{ preset: '10min' }] })],
      ['night window', E('e8', { date: '2026-10-23', endDate: '2026-10-24', startTime: '22:00', duration: 'custom', customDurationMinutes: 600, reminders: [{ preset: '30min' }] })],
      ['not attending', E('e9', { organizerAttending: false, reminders: [{ preset: '10min' }] })],
      ['switched off', E('e10', { reminders: [{ preset: 'none' }] })],
      ['repeated time', E('e11', { date: '2026-10-25', startTime: '02:30', reminders: [{ preset: '10min' }] })],
      ['a day before into the repeated time', E('e12', { date: '2026-10-26', startTime: '02:30', reminders: [{ preset: '1day' }] })],
      ['past', E('e13', { date: '2026-10-20', reminders: [{ preset: '10min' }] })],
      ['daily with gaps', E('e14', { date: '2026-10-21', startTime: '18:00', rrule: 'FREQ=DAILY;COUNT=5', exdates: ['2026-10-23'], reminders: [{ preset: '1h' }] })],
      ['all-day span', E('e15', { date: '2026-10-29', endDate: '2026-10-31', duration: 'allday', reminders: [{ preset: '30min' }] })],
      ['soon', E('e16', { date: '2026-10-21', startTime: '14:20', reminders: [{ preset: '10min' }, { preset: '30min' }] })],
      ['monthly far', E('e17', { date: '2026-09-15', startTime: '07:00', rrule: 'FREQ=MONTHLY;BYMONTHDAY=15', reminders: [{ preset: '1day' }] })],
      ['reminders a text', E('e18', { reminders: 'abc' })],
      ['no title', E('e19', { title: undefined, reminders: [{ preset: '10min' }] })],
    ];
    for (const [name, ev] of events) {
      await scenario(`event ${name}`, {}, stale(String(ev.id)));
      await planStep('planEvent', { ev, zone }, () => S.scheduleReminder(ev as never));
    }
    await scenario('event cancel', {}, stale('e2'));
    await planStep('cancelEvent', { id: 'e2' }, () => S.cancelReminder('e2'));
    // 4021e: an appointment id in the plan's own namespaces is refused — planning
    // and cancelling it leave every other source's entries; a lookalike plans.
    const others = [
      R('task:t1:2026-10-22', now + D), R('task-rem:t1:2026-10-22:r0', now + D), R('birthday:b1:2026:r0', now + D),
      R('block:k1:2026-10-22:r0', now + D), R('cancel:x', now + H), R('e1:r0', now + D),
    ];
    for (const id of ['task', 'task-rem', 'birthday', 'block', 'cancel', 'task:t1', 'birthday:b1', 'task-x']) {
      const ev = E(id, { reminders: [{ preset: '10min' }] });
      await scenario(`event reserved ${id}`, {}, others);
      await planStep('planEvent', { ev, zone }, () => S.scheduleReminder(ev as never));
      await planStep('cancelEvent', { id }, () => S.cancelReminder(id));
    }

    // ── birthdays ───────────────────────────────────────────────────────────
    const rules = [{ count: 1, unit: 'days' }, { count: 2, unit: 'weeks' }, { count: 1, unit: 'months' }];
    const bds = [
      { id: 'b1', name: 'Ana', date: '10-23' }, { id: 'b2', name: 'Ben', date: '12-31', year: 1990 }, { id: 'b3', name: 'Cem', date: '02-29', year: 2000 },
      { id: 'b4', name: 'Dora', date: '10-21' }, { id: 'b5', name: 'Eli', date: '13-40' }, { id: 'b6', name: 'Fay', date: '11-26', year: 2030 },
      { id: 'b7', name: 'Gus', date: '03-31' }, { id: 'b8', name: 'Hal', date: '11-23' },
    ];
    await scenario('birthdays all', {}, [R('birthday:gone:2026:r0', now + D), R('birthday:b1:2026:r9', now + D), R('event:1', now + D), R('birthday:b2:2025:r0', now - 500)]);
    await planStep('planBirthdays', { birthdays: bds, rules, zone }, () => S.replanAllBirthdayReminders(bds as never, rules as never));
    await planStep('planBirthdays', { birthdays: bds, rules: [{ count: 3, unit: 'months' }, { count: 99, unit: 'days' }], zone }, () => S.replanAllBirthdayReminders(bds as never, [{ count: 3, unit: 'months' }, { count: 99, unit: 'days' }] as never));
    await planStep('planBirthdays', { birthdays: bds, rules: [], zone }, () => S.replanAllBirthdayReminders(bds as never, []));
    await scenario('birthday one', {}, [R('birthday:b8:2026:r4', now + D), R('birthday:b80:2026:r0', now + D)]);
    await planStep('planBirthday', { bd: bds[7], rules, zone }, () => S.scheduleBirthdayReminder(bds[7] as never, rules as never));
    await planStep('cancelBirthday', { id: 'b8' }, () => S.cancelBirthdayReminder('b8'));

    // ── time blocks ─────────────────────────────────────────────────────────
    const K = (id: string, over: Rec) => ({ id, name: `Block ${id}`, type: 'school', color: 'blue', startTime: '08:00', endTime: '13:00', daysOfWeek: [0, 2, 4], priority: 1, updatedAt: T0, ...over });
    const sub = K('k2', { name: 'Ersatz', daysOfWeek: [5], reminders: [{ preset: '5min' }] });
    const blocks = [
      K('k1', { reminders: [{ preset: '10min' }, { preset: 'none' }, { preset: 'custom', customMinutes: 45 }, { preset: 'custom' }], exceptions: [{ id: 'x1', startDate: '2026-10-26', endDate: '2026-10-26' }, { id: 'x2', startDate: '2026-10-22', endDate: '2026-10-22', substituteBlockId: 'k2' }] }),
      sub,
      K('k3', { startTime: '02:30', endTime: '04:00', daysOfWeek: [6], reminders: [{ preset: '1h' }] }),
      K('k4', { reminders: [], exceptions: [{ id: 'x3', startDate: '2026-10-21', endDate: '2026-10-30', substituteBlockId: 'k2' }] }),
      K('k5', { daysOfWeek: [], reminders: [{ preset: '10min' }] }),
      K('k6', { daysOfWeek: [2], startTime: '14:05', reminders: [{ preset: '10min' }, { preset: '5min' }] }),
      K('k7', { daysOfWeek: [1], exceptions: [{ id: 'x4', startDate: '2026-10-01', endDate: '2026-11-30' }], reminders: [{ preset: '30min' }] }),
    ];
    const localDays: string[] = [];
    // As the adapter hands them in: 16 local days from today.
    for (let i = 0; i < 16; i++) {
      const d = new Date(now);
      d.setDate(d.getDate() + i);
      localDays.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    }
    for (const b of blocks) {
      if (b.id === 'k2') continue;
      await scenario(`block ${b.id}`, {}, [R(`block:${b.id}:2026-10-21:r0`, now + 3 * H), R(`block:${b.id}:2026-10-20:r0`, now - 3 * H), R(`block:${b.id}0:2026-10-22:r0`, now + D)]);
      const days: Rec = {};
      for (const ds of localDays) {
        const eff = resolveBlockOnDate(b as never, ds, blocks as never) as Rec | null;
        days[ds] = eff ? { name: eff.name, reminders: eff.reminders } : null;
      }
      await planStep('planBlock', { block: b, days, zone }, () => S.scheduleBlockReminder(b as never, blocks as never));
    }
    await scenario('block cancel', {}, [R('block:k1:2026-10-22:r0', now + D), R('block:k10:2026-10-22:r0', now + D)]);
    await planStep('cancelBlock', { id: 'k1' }, () => S.cancelBlockReminder('k1'));

    // ── task nudges ─────────────────────────────────────────────────────────
    const T = (id: string, over: Rec) => ({ id, title: `Aufgabe ${id}`, status: 'open', priority: 5, createdAt: T0, ...over });
    const tasks = [
      T('t1', {}), T('t2', { dueDate: '2026-10-30' }), T('t3', { status: 'snoozed', snoozedUntil: '2026-10-23' }),
      T('t4', { status: 'snoozed', snoozedUntil: '2026-10-20T10:00:00.000Z' }), T('t5', { status: 'done' }),
      T('t6', { invitedMembers: [{ deviceId: PEER, name: 'P', status: 'done' }, { deviceId: ME, name: 'A', status: 'open' }] }),
      T('t7', { invitedMembers: [{ deviceId: PEER, name: 'P', status: 'open' }] }),
      T('t8', { snoozedUntil: '2026-10-24T08:00:00.000Z' }), T('t9', { dueDate: '2026-10-21' }), T('t10', { dueDate: '2026-10-01', snoozedUntil: 'kaputt' }),
      T('t11', { invitedMembers: [{ deviceId: ME, name: 'A', status: 'done' }] }), T('t12', { status: 'snoozed', snoozedUntil: '2026-10-21T22:30:00' }),
    ];
    const notif = (taskNudges: boolean) => ({ aregoland_notifications: { push: true, reminders: true, taskNudges } });
    for (const on of [true, false]) {
      await scenario(`nudges ${on ? 'on' : 'off'}`, notif(on), [R('task:t1:2026-10-20', now - H), R('task:t1:2026-10-29', now + 8 * D), R('task:gone:2026-10-22', now + D), R('task-rem:t1:2026-10-22', now + D)]);
      const parses: Rec = {};
      for (const t of tasks) if (typeof t.snoozedUntil === 'string') parses[t.snoozedUntil] = Date.parse(t.snoozedUntil);
      await planStep('planNudges', { tasks, on, me: ME, own: [...ownDeviceIds()], parses, zone }, () => S.rescheduleAllTaskNudges(tasks as never));
      await planStep('planNudge', { task: tasks[0], on, me: ME, own: [...ownDeviceIds()], parses: {}, zone }, () => S.scheduleTaskNudge(tasks[0] as never));
    }
    await scenario('nudge cancel', notif(true), [R('task:t1:2026-10-22', now + D), R('task:t10:2026-10-22', now + D), R('task-rem:t1:2026-10-22', now + D)]);
    await planStep('cancelNudge', { id: 't1' }, () => S.cancelTaskNudge('t1'));
    await planStep('cancelNudges', {}, () => S.cancelAllTaskNudges());

    // ── task reminders ──────────────────────────────────────────────────────
    const rtasks = [
      T('r1', { dueDate: '2026-10-23', reminder: { atMinutes: 600 } }),
      T('r2', { dueDate: '2026-10-19', recurrence: 'FREQ=WEEKLY;BYDAY=MO,TH', reminder: { atMinutes: 450 }, completedDates: { '2026-10-22': 1 }, snoozedDates: { '2026-10-26': '2026-10-26T12:00:00.000Z', '2026-10-29': '2026-10-29T05:00:00.000Z' } }),
      T('r3', { dueDate: '2026-10-22', reminder: { offsetMinutes: 60 } }),
      T('r4', { dueDate: '2026-10-22', reminder: { atMinutes: '600' } }),
      T('r5', { dueDate: '2027-02-01', reminder: { atMinutes: 600 } }),
      T('r6', { dueDate: '2026-10-22', status: 'snoozed', snoozedUntil: '2026-10-22T12:00:00.000Z', reminder: { atMinutes: 600 } }),
      T('r7', { dueDate: '2026-10-22', status: 'done', reminder: { atMinutes: 600 } }),
      T('r8', { dueDate: '2026-10-25', reminder: { atMinutes: 150 } }),
      T('r9', { dueDate: '2026-10-21', reminder: { atMinutes: 840 } }),
      T('r10', { dueDate: '2026-10-21', recurrence: 'FREQ=DAILY;COUNT=4', reminder: { atMinutes: 1500.7 }, invitedMembers: [{ deviceId: ME, name: 'A', status: 'open', occurrences: { '2026-10-22': { status: 'done' } } }] }),
      T('r11', { dueDate: '2026-10-22', reminder: { atMinutes: 600 }, invitedMembers: [{ deviceId: PEER, name: 'P', status: 'open' }] }),
      T('r12', { reminder: { atMinutes: 600 } }), T('r13', { dueDate: '2026-10-22', reminder: { offsetMinutes: 'x' } }),
      T('r14', { dueDate: '2026-10-19', recurrence: 'FREQ=DAILY', status: 'done', reminder: { atMinutes: 600 } }),
      T('r15', { dueDate: '2026-10-22', description: 'x'.repeat(130), reminder: { atMinutes: -20 } }),
    ];
    await scenario('task reminders', {}, [R('task-rem:r1:2026-10-01', now - 2 * H), R('task-rem:gone:2026-10-22', now + D), R('task-rem:r1:2026-10-24', now + D), R('task:r1:2026-10-22', now + D)]);
    const rparses: Rec = {};
    for (const t of rtasks) {
      if (typeof t.snoozedUntil === 'string') rparses[t.snoozedUntil] = Date.parse(t.snoozedUntil);
      for (const v of Object.values((t.snoozedDates ?? {}) as Rec)) if (typeof v === 'string') rparses[v] = Date.parse(v);
    }
    await planStep('planTaskReminders', { tasks: rtasks, me: ME, own: [...ownDeviceIds()], parses: rparses, zone }, () => S.rescheduleAllTaskReminders(rtasks as never));
    await planStep('planTaskReminder', { task: rtasks[1], me: ME, own: [...ownDeviceIds()], parses: rparses, zone }, () => S.scheduleTaskReminder(rtasks[1] as never));
    await planStep('cancelTaskReminder', { id: 'r1' }, () => S.cancelTaskReminder('r1'));

    // ── a cancelled lesson ──────────────────────────────────────────────────
    await scenario('cancellation');
    for (const info of [
      { entryId: 'l1', spaceId: 's', subject: 'Mathe', startTime: '08:00', newStatus: 'cancelled' },
      { entryId: 'l2', spaceId: 's', subject: 'Deutsch', startTime: '09:45', newStatus: 'substitution', substituteTeacherName: 'Frau K' },
      { entryId: 'l3', spaceId: 's', subject: 'Kunst', startTime: '11:30', newStatus: 'substitution' },
    ]) await planStep('planCancellation', { info }, () => S.notifyCancellation(info as never));

    // ── the plan's own rules ────────────────────────────────────────────────
    const plan0 = [R('a', now - H), R('a:r0', now + H), R('a:x', now - 2 * H, { deferredFrom: now - 3 * H }), R('a:y', now + H, { deferredFrom: now - H }), R('ab', now + H), R('b:1', now + 2 * H), R('c', now + 3 * H, { msg: { k: 'block', name: 'n', time: '08:00' } })];
    for (const [name, change] of [
      ['ids', { removeIds: ['a', 'nope'], put: [R('n', now + D)] }],
      ['prefix', { removePrefixes: ['a:'] }],
      ['prefix keep due', { removeIds: ['a'], removePrefixes: ['a:'], keepDueAt: now }],
      ['keep due only', { removeIds: ['a', 'a:r0', 'b:1'], keepDueAt: now + H }],
      ['two prefixes', { removePrefixes: ['a', 'b:'], put: [R('a:new', now + D)], keepDueAt: now - 90 * 60_000 }],
      ['empty', {}],
      ['put replaces', { put: [R('c', now + 4 * H, { title: 'neu' })] }],
    ] as Array<[string, Rec]>) {
      await scenario(`change ${name}`, {}, plan0);
      await planStep('change', change, () => P.applyReminderChanges(change as never));
    }
    await scenario('defer', {}, plan0);
    await planStep('defer', { entries: [plan0[0], plan0[3]], until: now + 5 * H }, () => P.deferReminders([plan0[0], plan0[3]] as never, now + 5 * H));
    await planStep('defer', { entries: [], until: now }, () => P.deferReminders([], now));
    await scenario('prune', {}, [...plan0, R('old', now - 2 * D), { eventId: 'nofire', title: 't', body: '' }, R('str', '5' as never)]);
    await planStep('prune', { cutoff: now - D }, () => P.prunePastReminders(now - D));
    for (const [name, owner, id] of [['first', null, 'p1'], ['same', 'p1', 'p1'], ['other', 'p1', 'p2'], ['no id', 'p1', '']] as Array<[string, string | null, string]>) {
      await scenario(`claim ${name}`, owner ? { aregoland_reminder_plan_owner: owner } : {}, plan0.slice(0, 2));
      const before = await plan();
      const cleared = await P.claimReminderPlan(id);
      cur.steps.push({ k: 'plan', q: 'claim', a: dayText({ owner, ownerId: id }), ret: dayText({ v: cleared }), before, after: await plan() });
      cur.steps.push({ k: 'q', q: 'claimOwner', a: dayText({}), ret: dayText({ v: localStorage.getItem('aregoland_reminder_plan_owner') }) });
    }

    // ── what is due ─────────────────────────────────────────────────────────
    await scenario('due');
    const dueAll = [R('late', now - 2 * D), R('day', now - D), R('just', now - D + 1), R('now', now), R('ahead', now + 1), R('b', now - H), R('a', now - 2 * H), { eventId: '', fireAt: now - 5 }, { eventId: 'x', fireAt: String(now - 5) }, null];
    q('due', { all: dueAll, now }, () => RUN.selectDueReminders(dueAll as never, now));
    q('due', { all: [], now }, () => RUN.selectDueReminders([], now));

    // ── what leaves the plan ────────────────────────────────────────────────
    await scenario('leave');
    const up = [R('e1:2026-10-23:r0', now + 2 * H, { title: 'Termin: A', body: '10:00' }), R('birthday:b1:2026:r0', now + H, { title: 'B', body: '' }), R('task:t1:2026-10-22', now + 3 * H), R('task-rem:r1:2026-10-23', now + 3 * H), R('block:k1:2026-10-22:r0', now + 4 * H), R('cancel:l1', now + 500)];
    for (const titles of [true, false]) q('nativePayload', { upcoming: up, showTitles: titles }, () => SY.buildNativeReminderPayload(up as never, titles));
    const many = Array.from({ length: 503 }, (_, i) => R(`m${i}`, now + (503 - i) * 60_000));
    q('nativePayload', { upcoming: many, showTitles: true }, () => SY.buildNativeReminderPayload(many as never, true));
    for (const o of [{ nativeLocal: true, androidShell: true, webPush: true }, { nativeLocal: false, androidShell: true, webPush: false }, { nativeLocal: false, androidShell: false, webPush: true }, { nativeLocal: false, androidShell: false, webPush: false }]) {
      q('serverNeeded', o, () => SY.needsServerSchedule(o));
    }
    for (const o of [{ next: '[]', lastSent: null, lastSentAt: 0, now }, { next: '[1]', lastSent: '[]', lastSentAt: now, now }, { next: '[]', lastSent: '[]', lastSentAt: now - 1000, now }, { next: '[]', lastSent: '[]', lastSentAt: now - 6 * H, now }, { next: '[]', lastSent: '[]', lastSentAt: now - 6 * H + 1, now }]) {
      q('postNeeded', o, () => SY.shouldPostReminders(o));
    }
    for (const [n, l] of [[1000, 0], [1000, 1000], [900, 1000], [2000, 1000]]) q('stamp', { now: n, last: l }, () => SY.nextReminderStamp(n, l));

    // ── a sync pass: the plan pruned, the times the server gets ─────────────
    const syncPlan = [R('gone', now - 2 * D), R('kept-past', now - 3 * H), R('grace', now - 30_000), R('soon', now + H), R('far', now + 89 * D), R('too-far', now + 91 * D), R('soon2', now + 2 * H, { title: 'Geheim' }), ...Array.from({ length: 4 }, (_, i) => R(`n${i}`, now + (i + 3) * H))];
    const syncCase = async (name: string, push: boolean, webPush: boolean, entries: unknown[]) => {
      await scenario(`sync ${name}`, { aregoland_notifications: { push, reminders: true, reminderTitle: false } }, entries);
      if (webPush) { g.PushManager = function PushManager() {}; g.Notification = { permission: 'granted' }; nav.serviceWorker = {}; } else { delete g.PushManager; delete g.Notification; delete nav.serviceWorker; }
      await SY.wipeDeviceReminderMirrors();
      if (entries.length) await P.putReminders(entries as never);
      posts.length = 0;
      // In the database's order: the sync reads it so, and the server's list follows it.
      const before = dayText(await P.readAllReminders());
      await SY.syncReminderSchedule('dev-1', { keyType: 'jwk', privateKeyJwk: PRIV } as never);
      cur.steps.push({ k: 'sync', q: 'sync', a: dayText({ push, webPush, now }), before, after: await plan(), server: posts.length ? posts[posts.length - 1] : null });
    };
    await syncCase('web push', true, true, syncPlan);
    await syncCase('push off', false, true, syncPlan);
    await syncCase('no web push', true, false, syncPlan);
    await syncCase('cap', true, true, Array.from({ length: 505 }, (_, i) => R(`c${i}`, now + (505 - i) * 60_000)));
    await syncCase('empty', true, true, []);
    delete g.PushManager;
    delete g.Notification;
    delete nav.serviceWorker;

    return {
      note: 'Card 5 reminders (4021): each scenario starts on an empty store with seed (an identity of my device) and its plan; a step is the adapter call (question q, argument text a with day-core.ts marks, zone = the device offsets [utcMs, minutes east]); k q: the web answer ret; k plan: the plan before and after (the stored records, sorted by eventId; title/body are the web\'s words); k sync: a sync pass on the plan before, the plan after, and the times the server got (null: nothing sent). Local time is Europe/Berlin.',
      sources: ['src/app/lib/reminder-scheduler.ts', 'src/app/lib/reminder-store.ts', 'src/app/lib/reminder-runner.ts', 'src/app/lib/reminder-sync.ts', 'src/app/lib/reminder-units.ts', 'src/app/lib/local-zone.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info, console.log] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (hadNavigator) Object.defineProperty(g, 'navigator', hadNavigator);
    else delete g.navigator;
    g.fetch = hadFetch;
    if (hadPush === undefined) delete g.PushManager;
    else g.PushManager = hadPush;
    if (hadNotification === undefined) delete g.Notification;
    else g.Notification = hadNotification;
    if (!hadWindow) delete g.window;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 110) problems.push('day-reminders: fewer steps than written');
  const e6 = steps.find((s) => s.q === 'planEvent' && s.a.includes('"e6"'));
  if (!e6?.after?.includes('e6:2026-10-25:r1')) problems.push('day-reminders: the weekly appointment over the clock change lost its reminder');
  if (!steps.some((s) => s.k === 'sync' && s.server && s.server.length > 2)) problems.push('day-reminders: no times reached the server');
  const reserved = steps.find((s) => s.q === 'cancelEvent' && s.a.includes('"task"'));
  if (!reserved?.after?.includes('task:t1:2026-10-22')) problems.push('day-reminders: an appointment id "task" cleared the task nudges');
  return problems;
}
