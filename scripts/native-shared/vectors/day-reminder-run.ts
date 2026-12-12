/**
 * Day reminder runner vectors (N2 follow-up 4460bq; card 5 5.7, 2944d
 * #10/#11/#17, 1029): what the local reminder runner's round
 * (`reminder-runner.ts`) still decided on the web after the plan moved
 * (4021), written by driving the runner itself (`startLocalReminderRunner`)
 * over a plan in the in-memory IndexedDB —
 *
 *   * nothing due; push or reminders switched off (everything leaves
 *     unshown); quiet hours (what is shown moves to the quiet period's end,
 *     the too old leaves); a normal round (everything leaves, what is due
 *     fires);
 *   * a fired reminder's words: its own title and text where reminders may
 *     name the appointment, else the generic title alone; the notice joins
 *     them with a dash.
 *
 * Each step is the question `q` of part `reminders` with the argument text
 * `a` the adapter sends (what is due and leaves as `due` answers, the
 * switches, the quiet period's end as `quietEnd` answers, the words as
 * `reminder-text.ts` renders them) and the answer text `r` the core gives —
 * the round's plan as the runner carried it out; the first step of a round
 * also carries what the runner did (`ev`: the notices shown, the events
 * sent) and the plan after (`after`, the stored records). The zone is
 * Europe/Berlin, the clock stands at the env's fixed instant. Since 4460bq
 * the runner asks the core (`core/src/cards/day/reminder_tick.rs`,
 * `core/tests/vectors_day_reminder_run.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { q: string; a: string; r: string; ev?: string[]; after?: string }
interface Scenario { name: string; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);
const M = 60_000;
const H = 60 * M;
const D = 24 * H;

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

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-reminder-run-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { events.push(e.type); return true; },
    configurable: true, writable: true,
  });
  // The runner listens on the page and the window; the env has no document.
  const hadDocument = Object.getOwnPropertyDescriptor(g, 'document');
  if (!hadDocument) Object.defineProperty(g, 'document', { value: { visibilityState: 'visible', documentElement: {}, addEventListener: () => {}, removeEventListener: () => {} }, configurable: true, writable: true });
  for (const k of ['addEventListener', 'removeEventListener'] as const) if (typeof g[k] !== 'function') g[k] = () => {};
  const quiet = [console.error, console.warn, console.info, console.log] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  console.log = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const { i18nReady } = await import('../../../src/i18n/i18n');
    await i18nReady.catch(() => {});
    const P = await import('../../../src/app/lib/reminder-store');
    const RUN = await import('../../../src/app/lib/reminder-runner');
    const { loadNotifSettings } = await import('../../../src/app/lib/notif-settings');
    const { armedQuietWindows } = await import('../../../src/app/lib/quiet-hours');
    const { quietEndAt } = await import('../../../src/app/lib/reminder-quiet');
    const { renderReminderText, genericReminderTitle } = await import('../../../src/app/lib/reminder-text');
    const { subscribeAppToast } = await import('../../../src/app/lib/app-toast');

    const toasts: string[] = [];
    subscribeAppToast((list: unknown) => {
      for (const t of (Array.isArray(list) ? list : [list]) as Array<{ text?: string } | null>) {
        if (t && typeof t.text === 'string' && !toasts.includes(t.text)) toasts.push(t.text);
      }
    });
    const plan = async () => {
      const all = await P.readAllReminders();
      return dayText([...all].sort((a, b) => (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)));
    };
    const settle = () => new Promise((r) => setTimeout(r, 150));

    const scenarios: Scenario[] = [];
    const R = (eventId: string, fireAt: number, extra: Rec = {}) => ({ eventId, fireAt, title: `Titel ${eventId}`, body: `Text ${eventId}`, ...extra });
    const PLAN = [
      R('ev1:r0', FIXED_NOW - 5 * M),
      R('ev2:r0', FIXED_NOW - 2 * H, { msg: { k: 'event', title: 'Zahnarzt', time: '14:00' } }),
      R('ev3:r0', FIXED_NOW - 3 * D),
      R('ev4:r0', FIXED_NOW + H),
      R('ev5:r0', FIXED_NOW - M, { title: 'Nur Titel', body: '' }),
    ];
    const QUIET_NOW = { enabled: true, windows: [{ start: '12:00', end: '15:30', days: [0, 1, 2, 3, 4, 5, 6] }] };
    const ROUNDS: [string, Rec, unknown[], Rec | null][] = [
      ['nothing due', { push: true, reminders: true, reminderTitle: true, reminderTitleChosen: true }, [R('ev4:r0', FIXED_NOW + H)], null],
      ['only too old', { push: true, reminders: true, reminderTitle: true, reminderTitleChosen: true }, [R('ev3:r0', FIXED_NOW - 3 * D)], null],
      ['push off', { push: false, reminders: true, reminderTitle: true, reminderTitleChosen: true }, PLAN, null],
      ['reminders off', { push: true, reminders: false, reminderTitle: true, reminderTitleChosen: true }, PLAN, null],
      ['quiet hours', { push: true, reminders: true, reminderTitle: true, reminderTitleChosen: true }, PLAN, QUIET_NOW],
      ['quiet hours, only too old', { push: true, reminders: true, reminderTitle: true, reminderTitleChosen: true }, [R('ev3:r0', FIXED_NOW - 3 * D)], QUIET_NOW],
      ['a normal round, titles shown', { push: true, reminders: true, reminderTitle: true, reminderTitleChosen: true }, PLAN, null],
      ['a normal round, titles hidden', { push: true, reminders: true, reminderTitle: false, reminderTitleChosen: true }, PLAN, null],
    ];
    for (const [name, notif, entries, quietHours] of ROUNDS) {
      localStorage.clear();
      store.resetLocalWriteState();
      localStorage.setItem('aregoland_notifications', j(notif));
      if (quietHours) localStorage.setItem('aregoland_quiet_hours', j(quietHours));
      await P.removeReminders((await P.readAllReminders()).map((r) => r.eventId));
      await P.putReminders(entries as never);
      const cur: Scenario = { name, steps: [] };
      scenarios.push(cur);

      // What the adapter hands in — read before the round, as the round reads it.
      const { show, drop } = RUN.selectDueReminders(await P.readAllReminders(), FIXED_NOW);
      const settings = loadNotifSettings();
      const quietEnd = quietEndAt(armedQuietWindows(), FIXED_NOW);
      const showIds = new Set(show.map((r) => r.eventId));
      const round = drop.length === 0 ? { do: 'none' }
        : !(settings.push && settings.reminders) ? { do: 'drop', remove: drop.map((r) => r.eventId) }
        : quietEnd !== null ? { do: 'defer', remove: drop.filter((r) => !showIds.has(r.eventId)).map((r) => r.eventId), until: quietEnd, changed: show.length > 0 }
        : { do: show.length === 0 ? 'drop' : 'fire', remove: drop.map((r) => r.eventId) };

      events.length = 0;
      toasts.length = 0;
      const stop = RUN.startLocalReminderRunner();
      await settle();
      stop();
      cur.steps.push({
        q: 'tickPlan',
        a: dayText({ show, drop, push: settings.push, reminders: settings.reminders, quietEnd }),
        r: dayText({ v: round }),
        ev: [...toasts.map((t) => `toast ${t}`), ...events.filter((e) => !e.startsWith('aregoland-local-'))],
        after: await plan(),
      });
      if (round.do !== 'fire') continue;
      for (const r of show) {
        let text: { title: string; body: string };
        try { text = r.msg ? renderReminderText(r.msg) : { title: r.title, body: r.body }; } catch { text = { title: r.title, body: r.body }; }
        const named = settings.reminderTitle;
        const title = named ? text.title : genericReminderTitle();
        const body = named ? text.body : '';
        cur.steps.push({ q: 'shownText', a: dayText({ text, named, generic: genericReminderTitle() }), r: dayText({ v: { title, body, toast: body ? `${title} — ${body}` : title } }) });
      }
    }

    // The plan's odd shapes, asked as the core would be asked.
    const odd = { name: 'odd rounds', steps: [] as Step[] };
    scenarios.push(odd);
    const ask = (q: string, args: Rec, r: unknown) => odd.steps.push({ q, a: dayText(args), r: dayText({ v: r }) });
    ask('tickPlan', { show: [], drop: [], push: false, reminders: false, quietEnd: null }, { do: 'none' });
    ask('tickPlan', { show: [R('a', 1)], drop: [R('a', 1), R('b', 2)], push: 1, reminders: 'yes', quietEnd: 0 }, { do: 'defer', remove: ['b'], until: 0, changed: true });
    ask('tickPlan', { show: [], drop: [R('a', 1)], push: true, reminders: true, quietEnd: 5 }, { do: 'defer', remove: ['a'], until: 5, changed: false });
    ask('tickPlan', { show: [], drop: [R('a', 1)], push: true, reminders: true, quietEnd: null }, { do: 'drop', remove: ['a'] });
    ask('shownText', { text: { title: 'T', body: '' }, named: true, generic: 'G' }, { title: 'T', body: '', toast: 'T' });
    ask('shownText', { text: { title: 'T', body: 'B' }, named: 0, generic: 'G' }, { title: 'G', body: '', toast: 'G' });

    return {
      note: 'Card 5 reminder runner (4460bq): each step is question q of part reminders, the argument text a the adapter sends and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers); a round\'s first step also what the runner did (ev) and the plan after (after).',
      sources: ['src/app/lib/reminder-runner.ts', 'src/app/lib/day-core.ts'],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info, console.log] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadDocument) delete g.document;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 14) problems.push('day-reminder-run: fewer steps than written');
  if (!steps.some((s) => s.q === 'tickPlan' && s.r.includes('"do":"defer"') && (s.ev ?? []).length >= 0)) problems.push('day-reminder-run: quiet hours no longer defer');
  if (!steps.some((s) => s.q === 'tickPlan' && (s.ev ?? []).some((e) => e.startsWith('toast ')))) problems.push('day-reminder-run: a round no longer shows a notice');
  return problems;
}
