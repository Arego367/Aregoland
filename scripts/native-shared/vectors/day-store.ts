/**
 * Day store vectors (N2, card 5 part 2 „the event store and the day frame",
 * 3897a; card 5 5.1–5.4, 5.27, 5.59, 5.66, 5.71, 1080b, 1740, 2076, 3634): the
 * stores of the Alltag frame as the web app keeps them, written by the web
 * app's own functions —
 *
 *   * `calendar-events-store.ts` — `aregoland_calendar_events`: the loader
 *     (shapes, the legacy single reminder lifted into `reminders`, a refused
 *     write read back from the shelf), the strict loader (nothing stored ≠
 *     unreadable), the writer, and a received RSVP bound to the invitees the
 *     line proves (1740: which entries, the same answer twice, the stamp);
 *   * `calendar-labels.ts` — `aregoland_calendar_labels` (load, save, remove);
 *   * `event-alternative-proposals.ts` — the counter-proposal inbox
 *     `aregoland_calendar_alt_proposals_inbox` (read past the shelf, add with
 *     merge, resolve), and `calendar-conflict-actions.ts`' `altApplyState`;
 *   * `day-layout.ts` — Settings → Alltag `aregoland_day_layout` (defaults with
 *     the old collapse key, the normaliser over any stored or received value,
 *     card states and moves, the task form's cards, the cooking switch);
 *   * `days-config.ts` / `day-preferences.ts` — the „Tage" view
 *     `aregoland_calendar_days_config` and the widget filter
 *     `aregoland_day_widget_filter`;
 *   * `calendar-grid.ts` — the rolling days of the „Tage" view;
 *   * `calendar-withdrawn-bridge.ts`, `day-shown-diag.ts`, `weekday-summary.ts`
 *     — the cancelled appointment's display entry, the probe's count lines,
 *     the weekday choice's short form.
 *
 * Each scenario starts on an empty store with its `seed` (raw stored texts);
 * each step is what the adapter sends — part `p`, act or question `k`, name
 * `q`, the argument text `a` (`src/app/lib/day-core.ts`: members holding
 * `undefined` and non-finite numbers marked) — the answer text `r` the core
 * gives (`{"v": …}` or `{"throws": "TypeError"}`), the events the web sent
 * (`ev`, the adapter's part) and the store after (`after`: committed texts of
 * this part's keys and what lies on the shelf). Where the web's answer is
 * composed from the core's (a receipt verdict, a write's outcome), `r` is the
 * core's half derived from what the web call did.
 *
 * Once the web switch (3897n) lands these functions are adapters over the
 * core, so writing this file runs the core — the committed file is the web
 * app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_store.rs`); the same writer gives the same bytes
 * on both sides of the switch.
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = [
  'aregoland_calendar_events',
  'aregoland_calendar_labels',
  'aregoland_calendar_alt_proposals_inbox',
  'aregoland_day_layout',
  'aregoland_day_collapse_default',
  'aregoland_calendar_days_config',
  'aregoland_day_widget_filter',
] as const;

type Part = 'events' | 'labels' | 'alt' | 'layout' | 'days' | 'grid' | 'frame';
interface Step { p: Part; k: 'q' | 'a'; q: string; a: string; r: string; full?: boolean; ev: string[]; after: { store: Record<string, string | null>; shelf: Record<string, string> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

/** The line an answer comes in on, and a device it proves (same device). */
const PEER = 'f00df00df00df00df00df00d';
const OTHER = 'abcabcabcabcabcabcabcabc';

const j = (v: unknown) => JSON.stringify(v);

const STORED_EVENT_TEXTS: Array<string | null> = [
  null, '', '[]', '{}', '5', 'null', 'not json', '[null]', '[1]', '["x"]', '[[]]', '[true]',
  j([{ id: 'a', title: 'T', reminder: '15min', customReminderMinutes: 5 }]),
  j([{ id: 'a', reminder: 'custom', customReminderMinutes: 90 }]),
  j([{ id: 'a', reminder: 'none' }]),
  j([{ id: 'a' }]),
  '[{"id":"a","reminders":null,"x":1}]',
  '[{"id":"a","reminders":[],"reminder":"1h"}]',
  '[{"id":"a","reminders":0,"reminder":"1h"}]',
  '[{"id":"a","reminders":"","reminder":true,"customReminderMinutes":null}]',
  '[{"id":"a","reminder":0},{"id":"b","reminder":""}]',
  '[{"__proto__":{"x":1},"id":"p","reminder":"5min"}]',
  '[{"2":"z","id":"n","reminder":"5min","1":"y"}]',
  j([{ id: 'a', reminder: '30min' }, { id: 'b', reminders: [{ preset: '1h' }] }]),
  '[{"id":"a","n":1e400,"m":-0}]',
  '[{"id":"\\ud800x","t":"\\udc00"}]',
  '[{"id":"a","reminders":{"x":1}}]',
  '[{"id":"a"},null]',
  '[{"id":"a","id":"b"}]',
  '  [ {"id":"w"} ]  ',
];

const INV = (deviceId: unknown, status = 'pending', more: Record<string, unknown> = {}) => ({ deviceId, displayName: 'N', status, ...more });

/** Events for the RSVP: eventId → event. */
const RSVP_EVENTS: Array<Record<string, unknown>> = [
  { id: 'e1', title: 'T', date: '2026-10-30', invitees: [INV(PEER), INV(OTHER)] },
  { id: 'e2', title: 'T', invitees: [] },
  { id: 'e3', title: 'T' },
  { id: 'e4', invitees: [INV(OTHER)] },
  { id: 'e5', invitees: [INV(PEER, 'accepted')], updatedAt: '2020-01-01T00:00:00.000Z', after: 1 },
  { id: 'e6', invitees: 'ab' },
  { id: 'e7', invitees: {} },
  { id: 'e8', invitees: null },
  { id: 'e9', invitees: [null] },
  { id: 'e10', invitees: [5, INV(PEER)] },
  { id: 'e11', invitees: [INV(PEER, 'pending', { note: 'x' }), INV(PEER, 'declined'), INV(OTHER, 'accepted')] },
  { id: 'e12', invitees: [INV(PEER, 'accepted'), INV(PEER, 'pending')] },
  { id: 'e13', invitees: [{ status: 'pending', deviceId: PEER, x: undefined }] },
  { id: 'e1', title: 'Zweiter mit gleicher Kennung', invitees: [INV(PEER)] },
  { id: 'e14', invitees: [INV('')] },
];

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

export async function build() {
  const env = installEnv('day-store-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { const d = (e as CustomEvent).detail; events.push(d === undefined || d === null ? e.type : `${e.type} ${JSON.stringify(d)}`); return true; },
    configurable: true, writable: true,
  });
  const realSet = Storage.prototype.setItem;
  const quietError = console.error;
  const quietWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const ES = await import('../../../src/app/lib/calendar-events-store');
    const LB = await import('../../../src/app/lib/calendar-labels');
    const AP = await import('../../../src/app/lib/event-alternative-proposals');
    const CA = await import('../../../src/app/lib/calendar-conflict-actions');
    const DL = await import('../../../src/app/lib/day-layout');
    const DC = await import('../../../src/app/lib/days-config');
    const DP = await import('../../../src/app/lib/day-preferences');
    const GR = await import('../../../src/app/lib/calendar-grid');
    const WB = await import('../../../src/app/lib/calendar-withdrawn-bridge');
    const SD = await import('../../../src/app/lib/day-shown-diag');
    const WS = await import('../../../src/app/lib/weekday-summary');
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');

    // The store refuses while `full`; what it refused stays on the shelf
    // until the scenario ends.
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
    /** One adapter call: its arguments, the web call and the core's half of the answer. */
    const step = (p: Part, k: 'q' | 'a', q: string, args: Record<string, unknown>, call: () => unknown, map: (v: unknown) => unknown = (v) => v, full = false) => {
      events.length = 0;
      if (full) setFull(true);
      let r: string;
      try {
        r = dayText({ v: map(call()) });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        r = j({ throws: 'TypeError' });
      }
      if (full) setFull(false);
      cur.steps.push({ p, k, q, a: dayText(args), r, ...(full ? { full: true } : {}), ev: ownEvents(), after: after() });
    };

    // ── events ──────────────────────────────────────────────────────────────
    for (const text of STORED_EVENT_TEXTS) {
      scenario(`events load ${text === null ? '(none)' : text.slice(0, 40)}`, { aregoland_calendar_events: text });
      step('events', 'q', 'load', {}, () => ES.loadCalendarEvents());
      step('events', 'q', 'strict', {}, () => ES.loadCalendarEventsStrict());
    }
    scenario('events save and read back');
    for (const list of [
      [], [{ id: 'a', title: 'T', reminder: 'none', reminders: [] }],
      [{ id: 'a', x: undefined, y: NaN, z: [undefined, 1, Infinity], w: -0, s: '\ud800' }],
      [{ b: 1, a: 2, 1: 'eins' }],
    ]) {
      step('events', 'a', 'save', { events: list }, () => ES.saveCalendarEvents(list as never));
      step('events', 'q', 'load', {}, () => ES.loadCalendarEvents());
    }
    scenario('events refused write, read from the shelf', { aregoland_calendar_events: j([{ id: 'old', reminder: 'none' }]) });
    step('events', 'a', 'save', { events: [{ id: 'new', reminder: '1h' }] }, () => ES.saveCalendarEvents([{ id: 'new', reminder: '1h' }] as never), (v) => v, true);
    step('events', 'q', 'load', {}, () => ES.loadCalendarEvents());
    step('events', 'q', 'strict', {}, () => ES.loadCalendarEventsStrict());

    // A received RSVP: first without the proofs (the core names the
    // invitees it needs them for), then with them.
    const rsvpStatuses = ['accepted', 'declined', 'pending', 5];
    for (const ev of RSVP_EVENTS) {
      for (const status of rsvpStatuses) {
        for (const eventId of [ev.id, 'missing']) {
          const seedList = RSVP_EVENTS.filter((e) => e === ev || (ev.id === 'e1' && e.id === 'e1'));
          scenario(`rsvp ${String(ev.id)} ${String(status)} → ${String(eventId)}`, { aregoland_calendar_events: j(seedList) });
          const before = localStorage.getItem('aregoland_calendar_events');
          // What the core needs: the invitees of the event it finds.
          let need: unknown[] | null = null;
          let needThrows = false;
          try {
            const found = ES.loadCalendarEvents().find((e) => e.id === eventId);
            if (found) {
              const invitees = (found.invitees ?? []) as unknown[];
              if (!Array.isArray(invitees)) throw new TypeError('invitees');
              if (invitees.length > 0) need = invitees.map((i) => (i as { deviceId: unknown }).deviceId);
            }
          } catch {
            needThrows = true;
          }
          const args = { eventId, status };
          let verdict: unknown;
          let thrown = false;
          events.length = 0;
          try {
            verdict = ES.applyReceivedRsvp({ eventId: eventId as string, responderDeviceId: PEER, status: status as never }, PEER);
          } catch (e) {
            if (!(e instanceof TypeError)) throw e;
            thrown = true;
          }
          const ev1 = ownEvents();
          const changed = localStorage.getItem('aregoland_calendar_events') !== before;
          const final = (() => {
            if (thrown) return null;
            const v = verdict as { filed: string; why?: string };
            if (v.filed === 'yes') {
              if (!changed) return 'same';
              const stored = ES.loadCalendarEvents();
              return { ev: stored.find((e) => e.id === eventId) };
            }
            return v.why?.includes('kein Termin') ? 'noEvent' : 'noInvitee';
          })();
          const afterNow = after();
          const r = (v: unknown) => dayText({ v });
          const tErr = j({ throws: 'TypeError' });
          if (needThrows) {
            cur.steps.push({ p: 'events', k: 'a', q: 'rsvp', a: dayText(args), r: thrown ? tErr : r(final), ev: ev1, after: afterNow });
          } else if (need === null) {
            cur.steps.push({ p: 'events', k: 'a', q: 'rsvp', a: dayText(args), r: r(final), ev: ev1, after: afterNow });
          } else {
            const proven = need.map((id) => isSenderAccountProven(id as string, PEER));
            cur.steps.push({ p: 'events', k: 'a', q: 'rsvp', a: dayText(args), r: r({ need }), ev: [], after: { store: { ...afterNow.store, aregoland_calendar_events: before }, shelf: {} } });
            cur.steps.push({ p: 'events', k: 'a', q: 'rsvp', a: dayText({ ...args, proven }), r: thrown ? tErr : r(final), ev: ev1, after: afterNow });
          }
        }
      }
    }

    // ── labels ──────────────────────────────────────────────────────────────
    for (const text of [null, '', '[]', '{}', 'x', '[null]', j([{ id: 'l1', name: 'Arbeit', color: 'blue' }, { id: 'l2', name: 'Sport', color: 'green' }]), '[{"id":"l1"},5,"s"]', '[{"name":"ohne"},{"id":"l3","x":{"b":1,"a":2}}]']) {
      scenario(`labels ${text ?? '(none)'}`, { aregoland_calendar_labels: text });
      step('labels', 'q', 'load', {}, () => LB.loadLabels());
      for (const id of ['l1', 'l9', '']) step('labels', 'a', 'remove', { id }, () => LB.removeLabel(id));
    }
    scenario('labels save');
    for (const list of [[{ id: 'l1', name: 'A', color: 'red', updatedAt: 'x' }], [], [{ id: 'l2', name: '\ud800', u: undefined }]]) {
      step('labels', 'a', 'save', { labels: list }, () => LB.saveLabels(list as never));
      step('labels', 'q', 'load', {}, () => LB.loadLabels());
    }
    scenario('labels refused', { aregoland_calendar_labels: j([{ id: 'l1' }]) });
    step('labels', 'a', 'save', { labels: [{ id: 'l2' }] }, () => LB.saveLabels([{ id: 'l2' }] as never), (v) => v, true);
    step('labels', 'q', 'load', {}, () => LB.loadLabels());
    step('labels', 'a', 'remove', { id: 'l2' }, () => LB.removeLabel('l2'));

    // ── the counter-proposal inbox ──────────────────────────────────────────
    // The core answers whether it marked an entry; the web tells it by its event.
    const resolved = () => events.includes('aregoland-alt-proposals-changed');
    const prop = (over: Record<string, unknown> = {}) => ({ proposalId: 'p1', eventId: 'e1', fromDeviceId: PEER, fromName: 'Ben', kind: 'counter', counterDate: '2026-11-02', counterStartTime: '10:00', receivedAt: '2026-10-21T12:00:00.000Z', ...over });
    for (const text of [null, '', '[]', '{}', 'x', '[null]', '[5,"s"]', j([prop({ resolved: false })]), j([prop(), prop({ proposalId: 'p2', kind: 'decline' })])]) {
      scenario(`alt ${text ?? '(none)'}`, { aregoland_calendar_alt_proposals_inbox: text });
      step('alt', 'q', 'load', {}, () => AP.loadAlternativeProposals());
      for (const entry of [prop({ note: 'neu' }), prop({ proposalId: 'p3', occurrenceDate: '2026-11-09', counterDurationMinutes: undefined })]) {
        step('alt', 'a', 'add', { entry }, () => AP.addEventAlternativeProposal(entry as never));
      }
      for (const id of ['p2', 'p9', 'p1']) step('alt', 'a', 'resolve', { id }, () => AP.resolveAlternativeProposal(id), resolved);
    }
    scenario('alt shelf: a refused write is not read back', { aregoland_calendar_alt_proposals_inbox: j([prop()]) });
    step('alt', 'a', 'save', { items: [prop({ proposalId: 'p5' })] }, () => AP.saveAlternativeProposals([prop({ proposalId: 'p5' })] as never), (v) => v, true);
    step('alt', 'q', 'load', {}, () => AP.loadAlternativeProposals());
    step('alt', 'a', 'resolve', { id: 'p1' }, () => AP.resolveAlternativeProposal('p1'), resolved);
    scenario('alt save');
    step('alt', 'a', 'save', { items: [prop({ x: undefined })] }, () => AP.saveAlternativeProposals([prop({ x: undefined })] as never));

    // Whether a counter-proposal can be applied (on the caller's events).
    scenario('alt apply state');
    const ownEv = (over: Record<string, unknown> = {}) => ({ id: 'e1', title: 'T', date: '2026-10-05', startTime: '10:00', duration: '1h', reminder: 'none', color: 'blue', invitees: [INV(OTHER), INV(PEER)], ...over });
    const applyCases: Array<[unknown[], Record<string, unknown>]> = [
      [[], prop()],
      [[ownEv()], prop()],
      [[ownEv({ id: 'x' }), ownEv()], prop()],
      [[ownEv({ invitees: [INV(OTHER)] })], prop()],
      [[ownEv({ invitees: [INV(OTHER)] })], prop({ fromDeviceId: OTHER })],
      [[ownEv({ invitees: undefined })], prop()],
      [[ownEv({ invitees: [] })], prop()],
      [[ownEv({ invitees: [INV(PEER), null] })], prop()],
      [[ownEv({ invitees: [null, INV(PEER)] })], prop()],
      [[ownEv({ invitees: [INV(OTHER), null] })], prop()],
      [[ownEv({ invitees: 'ab' })], prop()],
      [[ownEv({ rrule: 'FREQ=WEEKLY;BYDAY=MO' })], prop()],
      [[ownEv({ rrule: 'FREQ=WEEKLY;BYDAY=MO' })], prop({ occurrenceDate: '2026-10-12' })],
      [[ownEv({ rrule: 'FREQ=WEEKLY;BYDAY=MO' })], prop({ occurrenceDate: '2026-10-13' })],
      [[ownEv({ rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2026-10-12'] })], prop({ occurrenceDate: '2026-10-12' })],
      [[ownEv({ rrule: 'FREQ=DAILY;COUNT=2', endDate: '2026-10-07' })], prop({ occurrenceDate: '2026-10-06' })],
      [[ownEv({ rrule: '' })], prop({ occurrenceDate: 'x' })],
      [[null, ownEv()], prop()],
      [[ownEv(), null], prop()],
    ];
    for (const [evs, p] of applyCases) {
      // The core names the invitees it needs proofs for — up to the first one
      // that matches by id, or the first it cannot read.
      let found: Record<string, unknown> | undefined;
      let findThrows = false;
      try { found = (evs as Array<{ id: unknown }>).find((e) => e.id === p.eventId) as never; } catch { findThrows = true; }
      const args = { events: evs, prop: p };
      if (!findThrows && found) {
        const inv = found.invitees ?? [];
        if (Array.isArray(inv) && inv.length > 0) {
          const need: unknown[] = [];
          let broken = false;
          for (const i of inv) {
            if (i === null || i === undefined) { broken = true; break; }
            const id = (i as { deviceId: unknown }).deviceId;
            need.push(id);
            if (id === p.fromDeviceId) break;
          }
          cur.steps.push({ p: 'alt', k: 'q', q: 'applyState', a: dayText(args), r: dayText({ v: { need, ...(broken ? { broken: true } : {}) } }), ev: [], after: after() });
          const proven = need.map((id) => isSenderAccountProven(id as string, p.fromDeviceId as string));
          step('alt', 'q', 'applyState', { ...args, proven }, () => CA.altApplyState(evs as never, p as never));
          continue;
        }
      }
      step('alt', 'q', 'applyState', args, () => CA.altApplyState(evs as never, p as never));
    }

    // ── Settings → Alltag ────────────────────────────────────────────────────
    const RAW_LAYOUTS: unknown[] = [
      null, undefined, 5, 'x', [], {},
      { order: ['lists', 'tasks', 'x', 'tasks', 5], cards: { events: 'off', meals: 'closed', lists: 'open', tasks: 'weird', x: 'open' } },
      { weekPlan: false, birthdays: { show: false, reminders: [{ count: 3, unit: 'days' }, { count: 0, unit: 'days' }, { count: 100, unit: 'weeks' }, { count: 2.5, unit: 'months' }, { count: 1.49, unit: 'weeks' }, { count: '2', unit: 'days' }, null, { count: 7, unit: 'years' }, { count: 99.4, unit: 'days' }] } },
      { birthdays: { reminders: [{ count: 1, unit: 'days' }, { count: 2, unit: 'days' }, { count: 3, unit: 'days' }, { count: 4, unit: 'days' }, { count: 5, unit: 'days' }, { count: 6, unit: 'days' }] } },
      { birthdays: { reminders: [] } }, { birthdays: 'x' }, { birthdays: { reminders: 'x', show: 1 } }, { birthdays: { reminders: [{ count: Infinity, unit: 'days' }, { count: -0.4, unit: 'days' }, { count: 0.5, unit: 'days' }] } },
      { shoppingList: true }, { shoppingList: 'yes' }, { shoppingList: false, cooking: { use: false, suggest: 'x', shop: true } }, { cooking: null }, { cooking: [] },
      { taskForm: { order: ['invite', 'color', 'x', 'color'], shown: { color: false, invite: 'no', dueDate: true } } }, { taskForm: { order: 'x', shown: 5 } }, { taskForm: [] },
      { order: [], cards: [] }, { cards: { events: 'off' }, order: ['events'] }, { __proto__: null, weekPlan: true },
      JSON.parse('{"__proto__":{"weekPlan":false},"cards":{"__proto__":"off"}}'),
    ];
    for (const legacy of [null, 'collapsed', 'open']) {
      scenario(`layout normalize, legacy ${legacy ?? '(none)'}`, { aregoland_day_collapse_default: legacy });
      for (const raw of RAW_LAYOUTS) step('layout', 'q', 'normalize', { raw }, () => DL.normalizeDayLayout(raw));
      step('layout', 'q', 'load', {}, () => DL.loadDayLayout());
    }
    for (const text of [null, '', 'x', 'null', '5', '{}', j({ weekPlan: false, cards: { tasks: 'off' } }), '{"order":["tasks"],"cards":{"tasks":"closed"},"taskForm":{"order":["color"],"shown":{"color":false}}}']) {
      scenario(`layout load ${text ?? '(none)'}`, { aregoland_day_layout: text, aregoland_day_collapse_default: 'collapsed' });
      step('layout', 'q', 'load', {}, () => DL.loadDayLayout());
      step('layout', 'q', 'cookingShops', { layout: undefined }, () => DL.cookingShopsIngredients());
      for (const editing of [false, true]) step('layout', 'q', 'cardOrder', { layout: DL.loadDayLayout(), editing }, () => DL.taskFormCardOrder(DL.loadDayLayout(), editing));
    }
    scenario('layout cooking and card order on given values');
    for (const layout of [{ cooking: { use: true, shop: true } }, { cooking: { use: 0, shop: true } }, { cooking: { use: 'a', shop: 'b' } }, { cooking: null }, {}, null]) {
      step('layout', 'q', 'cookingShops', { layout }, () => DL.cookingShopsIngredients(layout as never));
    }
    for (const layout of [{ taskForm: { order: ['color', 'x', 'dueDate'], shown: { color: true, x: 1, dueDate: 0 } } }, { taskForm: { order: 'ab', shown: { a: true } } }, { taskForm: {} }, {}]) {
      for (const editing of [false, true, 0, 'x']) step('layout', 'q', 'cardOrder', { layout, editing }, () => DL.taskFormCardOrder(layout as never, editing as never));
    }
    scenario('layout writers', { aregoland_day_collapse_default: 'collapsed' });
    const writes: Array<[string, Record<string, unknown>, () => unknown]> = [
      ['setCard', { key: 'tasks', state: 'off' }, () => DL.setDayCardState('tasks', 'off')],
      ['setCard', { key: 'meals', state: 'weird' }, () => DL.setDayCardState('meals', 'weird' as never)],
      ['setCard', { key: 'x', state: 'open' }, () => DL.setDayCardState('x' as never, 'open')],
      ['setCard', { key: '__proto__', state: 'open' }, () => DL.setDayCardState('__proto__' as never, 'open')],
      ['moveCard', { from: 0, to: 3 }, () => DL.moveDayCard(0, 3)],
      ['moveCard', { from: 5, to: 0 }, () => DL.moveDayCard(5, 0)],
      ['moveCard', { from: -1, to: 1 }, () => DL.moveDayCard(-1, 1)],
      ['moveCard', { from: 9, to: 1 }, () => DL.moveDayCard(9, 1)],
      ['moveCard', { from: 1.7, to: 99 }, () => DL.moveDayCard(1.7, 99)],
      ['moveCard', { from: NaN, to: NaN }, () => DL.moveDayCard(NaN, NaN)],
      ['moveCard', { from: -Infinity, to: -5 }, () => DL.moveDayCard(-Infinity, -5)],
      ['moveCard', { from: Infinity, to: 2 }, () => DL.moveDayCard(Infinity, 2)],
      ['moveCard', { from: -9, to: 2.9 }, () => DL.moveDayCard(-9, 2.9)],
      ['moveCard', { from: '2', to: '0' }, () => DL.moveDayCard('2' as never, '0' as never)],
      ['setTaskFormShown', { key: 'color', shown: false }, () => DL.setTaskFormCardShown('color', false)],
      ['setTaskFormShown', { key: 'invite', shown: 'no' }, () => DL.setTaskFormCardShown('invite', 'no' as never)],
      ['setTaskFormShown', { key: 'zzz', shown: false }, () => DL.setTaskFormCardShown('zzz' as never, false)],
      ['moveTaskForm', { from: 9, to: 0 }, () => DL.moveTaskFormCard(9, 0)],
      ['moveTaskForm', { from: 0, to: -3 }, () => DL.moveTaskFormCard(0, -3)],
      ['moveTaskForm', { from: 20, to: 0 }, () => DL.moveTaskFormCard(20, 0)],
      ['moveTaskForm', { from: -2, to: 4.5 }, () => DL.moveTaskFormCard(-2, 4.5)],
    ];
    for (const [q, args, call] of writes) step('layout', 'a', q, args, call);
    // updateDayLayout's write (and the value pot's apply): normalised, stored.
    const okOf = (v: unknown) => ({ layout: v, ok: localStorage.getItem('aregoland_day_layout') === j(v) });
    for (const value of [{ weekPlan: false }, null, { shoppingList: true, order: ['lists'] }, 'x']) {
      step('layout', 'a', 'save', { value }, () => DL.updateDayLayout(() => value as never), okOf);
    }
    step('layout', 'a', 'save', { value: { weekPlan: true, shoppingList: false } }, () => DL.updateDayLayout(() => ({ weekPlan: true, shoppingList: false }) as never), okOf, true);
    step('layout', 'q', 'load', {}, () => DL.loadDayLayout());
    step('layout', 'a', 'setCard', { key: 'events', state: 'closed' }, () => DL.setDayCardState('events', 'closed'), (v) => v, true);

    // ── the „Tage" view and the widget filter ───────────────────────────────
    for (const text of [
      null, '', 'x', 'null', '5', '"s"', '[]', '{}', j({ count: 3 }), j({ count: 3, selectedDays: [] }),
      j({ count: 3, selectedDays: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 }),
      j({ count: 2.5, selectedDays: [6, 6, 2, 7, -1, 1.5, '3', null, 0], startHour: 8.5, endHour: 18.4 }),
      j({ count: 0, selectedDays: [3], startHour: -4, endHour: 40 }), j({ count: 99, selectedDays: [3], startHour: 23, endHour: 23 }),
      j({ count: 4, selectedDays: [1], startHour: 12, endHour: 6 }), j({ count: 4, selectedDays: [1], startHour: '8', endHour: null }),
      '{"count":1e400,"selectedDays":[2],"startHour":1e400,"endHour":-1e400}', '{"count":-1e400,"selectedDays":[2],"startHour":-0.5,"endHour":0.5}',
      j({ count: '3', selectedDays: [1] }), j({ count: 3, selectedDays: { 0: 1 } }), j({ count: 1, selectedDays: [4], startHour: 22.5, endHour: 23.5 }),
    ]) {
      scenario(`days config ${text ?? '(none)'}`, { aregoland_calendar_days_config: text });
      step('days', 'q', 'config', {}, () => DC.loadDaysConfig());
    }
    scenario('days config save');
    for (const cfg of [{ count: 2, selectedDays: [0, 2], startHour: 6, endHour: 20 }, { count: 9, selectedDays: [], x: undefined, startHour: NaN, endHour: 1 }]) {
      step('days', 'a', 'saveConfig', { cfg }, () => DC.saveDaysConfig(cfg as never));
      step('days', 'q', 'config', {}, () => DC.loadDaysConfig());
    }
    step('days', 'a', 'saveConfig', { cfg: { count: 1, selectedDays: [1], startHour: 0, endHour: 24 } }, () => DC.saveDaysConfig({ count: 1, selectedDays: [1], startHour: 0, endHour: 24 }), (v) => v, true);
    step('days', 'q', 'config', {}, () => DC.loadDaysConfig());
    for (const text of [null, '', 'x', 'null', '5', '[]', '{}', j({ events: false }), j({ events: false, tasks: false, lists: false }), j({ events: 0, tasks: null, lists: 'false' })]) {
      scenario(`widget filter ${text ?? '(none)'}`, { aregoland_day_widget_filter: text });
      step('days', 'q', 'widgetFilter', {}, () => DP.loadDayWidgetFilter());
    }
    scenario('widget filter save, refused write not read back');
    step('days', 'a', 'saveWidgetFilter', { value: { events: false, tasks: true, lists: true } }, () => DP.saveDayWidgetFilter({ events: false, tasks: true, lists: true }));
    step('days', 'q', 'widgetFilter', {}, () => DP.loadDayWidgetFilter());
    step('days', 'a', 'saveWidgetFilter', { value: { events: true, tasks: false, lists: true, x: undefined } }, () => DP.saveDayWidgetFilter({ events: true, tasks: false, lists: true, x: undefined } as never), (v) => v, true);
    step('days', 'q', 'widgetFilter', {}, () => DP.loadDayWidgetFilter());

    // ── the rolling days of „Tage" ──────────────────────────────────────────
    scenario('rolling days');
    const ymd = (d: Date) => GR.toDateStr(d);
    for (const anchor of ['2026-10-26', '2026-03-29', '2026-12-30', '2024-02-28', '0001-01-02', '9999-12-30']) {
      for (const [count, days] of [[3, [0, 1, 2, 3, 4, 5, 6]], [5, [0, 2, 4]], [1, [6]], [0, [1]], [2.9, [5, 5, 1]], [40, [0]], [3, []], [3, [7, -1, 1.5]], ['4', [2]], [NaN, [3]], [Infinity, [3]], [3, 'x'], [3, null], [[2], [1]], [null, [1]], [true, [1]]] as Array<[unknown, unknown]>) {
        const a = GR.parseDate(anchor);
        step('grid', 'q', 'rolling', { anchor, count, days }, () => GR.computeRollingDates(a, count as never, days as never), (v) => (v as Date[]).map(ymd));
        step('grid', 'q', 'rollingBefore', { anchor, count, days }, () => GR.computeRollingDatesBefore(a, count as never, days as never), (v) => (v as Date[]).map(ymd));
      }
    }
    for (const count of [3, 0, -2, 2.5, 31, 32, '7', '', ' 8 ', 'x', null, undefined, true, [4], [1, 2], {}, NaN, Infinity, -Infinity, 1e21, '0x10']) {
      step('grid', 'q', 'count', { count }, () => GR.rollingCount(count));
    }
    for (const days of [[0, 1], [6, 6, 0], [7, -1, 2.5, '3', null], [], 'x', null, undefined, { 0: 1 }, [3, 1, 2]]) {
      step('grid', 'q', 'days', { days }, () => GR.rollingDays(days));
    }

    // ── the cancelled appointment's entry, the probe's count lines ──────────
    scenario('withdrawn entries and the shown counts');
    const echo = (over: Record<string, unknown> = {}) => ({ object: 'event', id: 'e1', title: 'Weg', at: 1, date: '2026-10-30', startTime: '10:00', duration: '1h', cancel: { eventId: 'e1', origin: 'deleted', deletedAt: 'x' }, state: 'in-delivery', endedTargets: [], ...over });
    for (const echoes of [[], [echo()], [echo({ object: 'task' }), echo({ id: 'e2', duration: 'custom', customDurationMinutes: 45, state: 'not-delivered' }), echo({ id: '', title: '\ud800' })], [echo({ customDurationMinutes: undefined })]]) {
      step('frame', 'q', 'withdrawn', { echoes }, () => WB.withdrawnCalendarEntries(echoes as never));
    }
    for (const id of ['withdrawn-event:e1', 'withdrawn-event:', 'withdrawn-event:a:b', 'e1', '', 'Withdrawn-event:e1', 5, null]) {
      step('frame', 'q', 'withdrawnId', { id }, () => WB.parseWithdrawnEventId(id as never));
    }
    const shownCal: Array<Record<string, unknown>> = [
      { events: [], spaceEvents: [], layers: [], invitations: [] },
      {
        events: [{ id: 'a' }, { id: 'b', organizerAttending: false }, { id: 'c', organizerAttending: 0 }, { id: 'd', organizerAttending: true }],
        spaceEvents: [{ spaceId: 's1' }, { spaceId: 's2' }, { spaceId: 's3' }, { spaceId: 's1' }],
        layers: [{ spaceId: 's1', visible: true }, { spaceId: 's2', visible: false }, { spaceId: 's1', visible: false }, { spaceId: 's4', visible: 0 }],
        invitations: [{ myStatus: 'declined' }, { myStatus: 'accepted' }, {}, { myStatus: 'declined' }],
      },
      { events: [null], spaceEvents: [], layers: [], invitations: [] },
      { events: [5, 'x'], spaceEvents: [null], layers: [], invitations: [] },
    ];
    for (const i of shownCal) step('frame', 'q', 'shownCalendar', i, () => SD.calendarShownText({ ...(i as never), inMyCalendar: ES.inMyCalendar }));
    const shownTasks: Array<Record<string, unknown>> = [
      { tasks: [], lists: 0, today: '2026-10-21' },
      {
        tasks: [
          { status: 'open' }, { status: 'done', listId: 'l' }, { status: 'snoozed', parentTaskId: 'p' }, { status: 'cancelled', recurrence: { f: 1 } },
          { status: 'open', dueDate: '2026-10-22' }, { status: 'open', dueDate: '2026-10-21' }, { status: 'open', dueDate: '2026-10-22', listId: 'l' },
          { status: 'open', dueDate: '2026-10-22', recurrence: 0 }, { status: 'open', dueDate: '' }, { status: 5, listId: '' },
        ],
        lists: 3, today: '2026-10-21',
      },
      { tasks: [null], lists: 1, today: 'x' },
      { tasks: [{ status: 'open', dueDate: 20261022 }, { status: 'open', dueDate: 'b' }], lists: 2.5, today: 'a' },
    ];
    for (const i of shownTasks) step('frame', 'q', 'shownTasks', i, () => SD.dayTasksShownText(i as never));

    // ── the weekday summary ─────────────────────────────────────────────────
    scenario('weekday summary');
    const NAMES = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
    for (const selected of [
      [0, 1, 2, 3, 4, 5, 6], [6, 5, 4, 3, 2, 1, 0, 0], [0, 1, 2, 3, 4], [0, 2, 4, 6], [0, 1], [0, 1, 2], [5, 6, 0], [], [3],
      [0, 1, 2, 4, 5, 6], [7, -1, 2.5, 3, 3], [1, 2, 3, NaN], ['2', '3', 4], [0, 1, 2, 3, 4, 5, 6, 7],
    ]) {
      step('frame', 'q', 'weekdays', { selected, shortNames: NAMES, everyDay: 'täglich' }, () => WS.compactWeekdays(selected as never, NAMES, 'täglich'));
    }
    step('frame', 'q', 'weekdays', { selected: [0, 1, 2], shortNames: ['A', 'B'], everyDay: 'alle' }, () => WS.compactWeekdays([0, 1, 2], ['A', 'B'], 'alle'));
    step('frame', 'q', 'weekdays', { selected: [0, 1], shortNames: ['A', 'B'], everyDay: 'alle' }, () => WS.compactWeekdays([0, 1], ['A', 'B'], 'alle'));

    return {
      note: 'Card 5 event store and day frame (3897a): each scenario starts on an empty store with seed; each step is part p, act or question k, name q, the argument text a and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers), the web events ev (the adapter sends them) and the stored texts after (store, shelf).',
      sources: [
        'src/app/lib/calendar-events-store.ts', 'src/app/lib/calendar-labels.ts', 'src/app/lib/event-alternative-proposals.ts',
        'src/app/lib/calendar-conflict-actions.ts', 'src/app/lib/day-layout.ts', 'src/app/lib/days-config.ts', 'src/app/lib/day-preferences.ts',
        'src/app/lib/calendar-grid.ts', 'src/app/lib/calendar-withdrawn-bridge.ts', 'src/app/lib/day-shown-diag.ts', 'src/app/lib/weekday-summary.ts', 'src/app/lib/day-core.ts',
      ],
      peer: PEER,
      keys: [...KEYS],
      scenarios,
    };
  } finally {
    console.error = quietError;
    console.warn = quietWarn;
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 700) problems.push('day-store: fewer steps than written');
  const lifted = steps.find((s) => s.q === 'load' && s.p === 'events' && s.r.includes('"preset":"15min"'));
  if (!lifted || !lifted.r.includes('"customMinutes":5')) problems.push('day-store: the old single reminder is no longer lifted into reminders');
  const applied = steps.find((s) => s.q === 'rsvp' && s.a.includes('"proven"') && s.r.includes('"status":"accepted"'));
  if (!applied || !applied.r.includes('"updatedAt":"2026-10-21T12:00:00.000Z"')) problems.push('day-store: a proven RSVP no longer lands with its stamp');
  return problems;
}
