/**
 * Day reminder sync vectors (N2 follow-up 4460br; card 5 5.7, 1243, 2944d
 * #4/#10/#21, 2944ab): what the reminder sync (`reminder-sync.ts`) still
 * decided on the web after the plan's rules moved (4021), written by the web
 * app's own functions —
 *
 *   * the not-debounced sync's gap (`planImmediateSync`): now, once at the
 *     gap's end, nothing when that run is booked; a clock jump backwards;
 *   * the quiet deferrals (`selectQuietDeferrals`): what is due and fell into
 *     a quiet period still running, with that period's end, and their
 *     grouping by end;
 *   * whole syncs (`syncReminderSchedule`) against a server whose answers
 *     come from a queue: accepted, 409 twice, 413 halving down, 413 until the
 *     sends run out, 400 `timestamp_expired` with the remembered stamp far
 *     ahead and at the clock, another refusal; push switched off, a device
 *     without web push, quiet hours moving a due reminder; the same set
 *     again.
 *
 * Each step is the question `q` of part `reminders`, the argument text `a`
 * the adapter sends and the answer text `r` the core gives. A whole sync's
 * first step also carries what happened (`ev`: each send's entry count and
 * stamp, the sync's result, the remembered stamp after) and the plan after
 * (`after`). The zone is Europe/Berlin, the clock stands at the env's fixed
 * instant. Since 4460br the sync asks the core
 * (`core/src/cards/day/reminder_sync.rs`,
 * `core/tests/vectors_day_reminder_sync.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { q: string; a: string; r: string; ev?: string[]; after?: string }
interface Scenario { name: string; steps: Step[] }
type Entry = { id: string; fireAt: number };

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

/** The server's answer as `postReminders` reads it. */
function outcomeOf(a: { status: number; error?: string }): string {
  if (a.status >= 200 && a.status < 300) return 'ok';
  if (a.status === 409) return 'stale';
  if (a.status === 400 && a.error === 'timestamp_expired') return 'expired';
  if (a.status === 413) return 'tooLarge';
  return 'failed';
}

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-reminder-sync-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const stub = (k: string, value: unknown) => {
    if (!saved.has(k)) saved.set(k, Object.getOwnPropertyDescriptor(g, k));
    Object.defineProperty(g, k, { value, configurable: true, writable: true });
  };
  stub('dispatchEvent', () => true);
  if (!g.document) stub('document', { visibilityState: 'visible', documentElement: {}, addEventListener: () => {}, removeEventListener: () => {} });
  for (const k of ['addEventListener', 'removeEventListener'] as const) if (typeof g[k] !== 'function') stub(k, () => {});
  stub('navigator', { userAgent: 'node', language: 'de', onLine: true, serviceWorker: {} });
  const win = (g.window ?? g) as Record<string, unknown>;
  const setWebPush = (on: boolean) => {
    for (const o of new Set([g, win])) {
      if (on) { o.PushManager = function PushManager() {}; o.Notification = { permission: 'granted' }; }
      else { delete o.PushManager; delete o.Notification; }
    }
  };
  // The server: answers from a queue, each send recorded.
  const posts: { n: number; ts: number; list: Entry[] }[] = [];
  let answers: { status: number; error?: string }[] = [];
  let onPost: ((i: number) => Promise<void>) | null = null;
  stub('fetch', async (url: string, init: { body?: string } = {}) => {
    if (!String(url).includes('/push/reminders')) return { ok: true, status: 200, json: async () => ({}) };
    const body = JSON.parse(init.body ?? '{}');
    const list = JSON.parse(body.reminders) as Entry[];
    posts.push({ n: list.length, ts: Date.parse(body.timestamp), list });
    const a = answers.length ? answers.shift()! : { status: 200 };
    if (onPost) await onPost(posts.length);
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => (a.error ? { error: a.error } : {}) };
  });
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
    const P = await import('../../../src/app/lib/reminder-store');
    const S = await import('../../../src/app/lib/reminder-sync');
    const { armedQuietWindows } = await import('../../../src/app/lib/quiet-hours');
    const { quietEndAt } = await import('../../../src/app/lib/reminder-quiet');
    const { defaultPushEnabled } = await import('../../../src/app/lib/notif-settings');

    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const signingKey = { keyType: 'jwk' as const, privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
    const DEVICE = 'dev-vectors';

    const scenarios: Scenario[] = [];
    const plan = async () => {
      const all = await P.readAllReminders();
      return dayText([...all].sort((a, b) => (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)).map((r) => ({ eventId: r.eventId, fireAt: r.fireAt })));
    };
    const R = (eventId: string, fireAt: unknown) => ({ eventId, fireAt, title: `Titel ${eventId}`, body: '' });
    const QUIET_NOW = { enabled: true, windows: [{ start: '12:00', end: '15:30', days: [0, 1, 2, 3, 4, 5, 6] }] };
    const QUIET_OVERNIGHT = { enabled: true, windows: [{ start: '13:00', end: '13:30', days: [0, 1, 2, 3, 4, 5, 6] }, { start: '13:30', end: '16:00', days: [3] }] };

    // ── the not-debounced sync's gap ────────────────────────────────────────
    const gap: Scenario = { name: 'the immediate sync', steps: [] };
    scenarios.push(gap);
    for (const [now, lastSyncAt, trailingPending] of [
      [10_000, 0, false], [10_000, 5_000, false], [10_000, 5_001, false], [10_000, 5_001, true], [10_000, 9_999, false],
      [10_000, 10_000, true], [10_000, 20_000, false], [10_000, 20_000, true], [10_000, 1e15, false], [0, 0, false],
    ] as const) {
      const opts = { now, lastSyncAt, trailingPending };
      gap.steps.push({ q: 'immediateSync', a: dayText(opts), r: dayText({ v: S.planImmediateSync(opts) }) });
    }

    // ── the quiet deferrals ─────────────────────────────────────────────────
    const ALL = [
      R('due-in-quiet', FIXED_NOW - 5 * M), R('due-before-quiet', FIXED_NOW - 3 * H), R('too-old', FIXED_NOW - 2 * D),
      R('ahead', FIXED_NOW + H), R('text-time', 'x'), R('at-now', FIXED_NOW), R('also-in-quiet', FIXED_NOW - 90 * M),
      null, R('edge-old', FIXED_NOW - D),
    ] as unknown as Parameters<typeof S.selectQuietDeferrals>[0];
    for (const [name, quietHours, catchUp] of [
      ['no quiet hours', null, undefined], ['quiet hours now', QUIET_NOW, undefined],
      ['quiet hours now, an hour of catch-up', QUIET_NOW, H], ['two windows, the second on one weekday only', QUIET_OVERNIGHT, undefined],
    ] as const) {
      localStorage.clear();
      store.resetLocalWriteState();
      if (quietHours) localStorage.setItem('aregoland_quiet_hours', j(quietHours));
      const windows = armedQuietWindows();
      const sc: Scenario = { name: `quiet deferrals: ${name}`, steps: [] };
      scenarios.push(sc);
      const catchUpMs = catchUp ?? D;
      const picks = catchUp === undefined ? S.selectQuietDeferrals(ALL, windows, FIXED_NOW) : S.selectQuietDeferrals(ALL, windows, FIXED_NOW, catchUp);
      const args = { all: ALL, windowCount: windows.length, now: FIXED_NOW, catchUp: catchUpMs };
      const cands = windows.length === 0 ? [] : (ALL as unknown as Array<{ fireAt?: unknown } | null>).filter((r) => !(typeof r?.fireAt !== 'number' || r.fireAt > FIXED_NOW || r.fireAt < FIXED_NOW - catchUpMs)).map((r) => r!.fireAt as number);
      const groupsOf = (ps: typeof picks) => {
        const byEnd = new Map<number, unknown[]>();
        for (const p of ps) byEnd.set(p.until, [...(byEnd.get(p.until) ?? []), p.entry]);
        return [...byEnd].map(([until, entries]) => ({ until, entries }));
      };
      if (cands.length === 0) {
        sc.steps.push({ q: 'quietDeferrals', a: dayText(args), r: dayText({ v: { picks, groups: groupsOf(picks) } }) });
        continue;
      }
      sc.steps.push({ q: 'quietDeferrals', a: dayText(args), r: dayText({ v: { need: cands } }) });
      const ends = cands.map((at) => quietEndAt(windows, at));
      sc.steps.push({ q: 'quietDeferrals', a: dayText({ ...args, ends }), r: dayText({ v: { picks, groups: groupsOf(picks) } }) });
    }

    // ── whole syncs ─────────────────────────────────────────────────────────
    const SYNCS: [string, { notif?: Rec; quietHours?: Rec; webPush?: boolean; plan: number; stamp?: string; answers: { status: number; error?: string }[]; again?: boolean; late?: boolean }][] = [
      ['accepted', { plan: 3, answers: [{ status: 200 }] }],
      ['the same set again', { plan: 2, answers: [{ status: 200 }, { status: 200 }], again: true }],
      ['409, the plan read again', { plan: 2, answers: [{ status: 409, error: 'stale_sync' }, { status: 200 }], late: true }],
      ['409 twice', { plan: 2, answers: [{ status: 409, error: 'stale_sync' }, { status: 409, error: 'stale_sync' }] }],
      ['413 once', { plan: 5, answers: [{ status: 413 }, { status: 200 }] }],
      ['413 down to one', { plan: 4, answers: [{ status: 413 }, { status: 413 }, { status: 413 }, { status: 413 }] }],
      ['413 until the sends run out', { plan: 40, answers: [{ status: 413 }, { status: 413 }, { status: 413 }, { status: 413 }, { status: 413 }, { status: 200 }] }],
      ['expired, the stamp an hour ahead', { plan: 2, stamp: String(FIXED_NOW + H), answers: [{ status: 400, error: 'timestamp_expired' }, { status: 200 }] }],
      ['expired twice, the stamp an hour ahead', { plan: 2, stamp: String(FIXED_NOW + H), answers: [{ status: 400, error: 'timestamp_expired' }, { status: 400, error: 'timestamp_expired' }] }],
      ['expired, the stamp at the clock', { plan: 2, stamp: '0', answers: [{ status: 400, error: 'timestamp_expired' }] }],
      ['expired, a stamp half a minute ahead', { plan: 2, stamp: String(FIXED_NOW + 30_000), answers: [{ status: 400, error: 'timestamp_expired' }] }],
      ['another refusal', { plan: 2, answers: [{ status: 400, error: 'bad_signature' }] }],
      ['a server error', { plan: 2, answers: [{ status: 500 }] }],
      ['push switched off', { plan: 3, notif: { push: false }, answers: [{ status: 200 }] }],
      ['push null, the default', { plan: 1, notif: { push: null }, answers: [{ status: 200 }] }],
      ['no web push', { plan: 3, webPush: false, answers: [{ status: 200 }] }],
      ['quiet hours move a due reminder', { plan: 2, quietHours: QUIET_NOW, answers: [{ status: 200 }] }],
      ['an unreadable stamp', { plan: 1, stamp: 'abc', answers: [{ status: 200 }] }],
    ];
    for (const [name, o] of SYNCS) {
      await S.wipeDeviceReminderMirrors();
      localStorage.clear();
      store.resetLocalWriteState();
      setWebPush(o.webPush ?? true);
      if (o.notif) localStorage.setItem('aregoland_notifications', j(o.notif));
      if (o.quietHours) localStorage.setItem('aregoland_quiet_hours', j(o.quietHours));
      if (o.stamp !== undefined) store.writeLocal(S.REMINDER_SYNC_STAMP_KEY, o.stamp);
      await P.removeReminders((await P.readAllReminders()).map((r) => r.eventId));
      const entries = [];
      for (let i = 0; i < o.plan; i++) entries.push(R(`${name.replace(/[^a-z0-9]+/gi, '-')}-${String(i).padStart(2, '0')}`, FIXED_NOW + (o.plan - i) * H));
      if (o.quietHours) entries.push(R('due-in-quiet', FIXED_NOW - 5 * M));
      await P.putReminders(entries as never);
      const cur: Scenario = { name: `sync: ${name}`, steps: [] };
      scenarios.push(cur);
      posts.length = 0;
      answers = [...o.answers];
      const asked = [...o.answers];
      onPost = o.late ? async (i) => { if (i === 1) await P.putReminder(R('late', FIXED_NOW + 9 * H) as never); } : null;
      const stampBefore = store.readLocal(S.REMINDER_SYNC_STAMP_KEY);
      const results: unknown[] = [await S.syncReminderSchedule(DEVICE, signingKey)];
      if (o.again) results.push(await S.syncReminderSchedule(DEVICE, signingKey));
      const ev = [
        ...posts.map((p, i) => `send ${i + 1}: ${p.n} entries, stamp ${p.ts - FIXED_NOW}`),
        `result ${results.join(',')}`,
        `stamp after ${Number(store.readLocal(S.REMINDER_SYNC_STAMP_KEY)) - FIXED_NOW}`,
      ];
      // What the adapter asks, in order.
      const notifText = localStorage.getItem('aregoland_notifications');
      const pass = { locked: false, notif: notifText, pushDefault: defaultPushEnabled() };
      const pushOff = (() => { try { return !(JSON.parse(notifText ?? '{}').push ?? defaultPushEnabled()); } catch { return !defaultPushEnabled(); } })();
      const passR = pushOff ? { do: 'pushOff', note: 'push=off' } : { do: 'plan' };
      cur.steps.push({ q: 'passPlan', a: dayText(pass), r: dayText({ v: passR }), ev, after: await plan() });
      cur.steps.push({ q: 'lastStamp', a: dayText({ text: stampBefore }), r: dayText({ v: ((n) => (Number.isFinite(n) && n > 0 ? n : 0))(Number(stampBefore)) }) });
      if (!pushOff) {
        const way = { nativeLocal: false, androidShell: false, webPush: o.webPush ?? true };
        cur.steps.push({ q: 'serverWay', a: dayText(way), r: dayText({ v: way.webPush ? { server: true, note: '' } : { server: false, note: 'lokal=geraet' } }) });
      }
      // Each send's answer, as the retry loop asks it.
      let expiredRetried = false;
      let attempt = 0;
      for (const [i, p] of posts.entries()) {
        if (i > 0 && attempt === 0 && !o.again) { /* the second pass after a 409 */ }
        const out = outcomeOf(asked[i] ?? { status: 200 });
        const args = { outcome: out, attempt, expiredRetried, ts: p.ts, now: FIXED_NOW, list: p.list };
        let r: Rec;
        if (out === 'ok') r = { do: 'ok' };
        else if (out === 'stale') r = { do: 'stale' };
        else if (out === 'expired' && !expiredRetried && p.ts > FIXED_NOW + 60_000) r = { do: 'reset', stampTo: FIXED_NOW - 1, again: attempt + 1 < 5 };
        else if (out === 'tooLarge' && p.list.length > 1) r = { do: 'halve', list: [...p.list].sort((a, b) => a.fireAt - b.fireAt).slice(0, Math.ceil(p.list.length / 2)), again: attempt + 1 < 5 };
        else r = { do: 'refused', reason: out };
        cur.steps.push({ q: 'retryStep', a: dayText(args), r: dayText({ v: r }) });
        if (r.do === 'reset') expiredRetried = true;
        // A new pass (after a 409, or the next sync) starts its loop afresh.
        attempt = r.do === 'reset' || r.do === 'halve' ? attempt + 1 : 0;
        if (r.do !== 'reset' && r.do !== 'halve') expiredRetried = false;
      }
    }

    // ── the odd shapes, asked as the core would be asked ──────────────────
    const odd = { name: 'odd shapes', steps: [] as Step[] };
    scenarios.push(odd);
    const ask = (q: string, args: Rec, r: unknown) => odd.steps.push({ q, a: dayText(args), r: dayText({ v: r }) });
    ask('passPlan', { locked: true, notif: null, pushDefault: true }, { do: 'locked' });
    ask('passPlan', { locked: false, notif: 'null', pushDefault: true }, { do: 'plan' });
    ask('passPlan', { locked: false, notif: 'null', pushDefault: false }, { do: 'pushOff', note: 'push=off' });
    ask('passPlan', { locked: false, notif: '{kaputt', pushDefault: true }, { do: 'plan' });
    ask('passPlan', { locked: false, notif: '{"push":0}', pushDefault: true }, { do: 'pushOff', note: 'push=off' });
    ask('passPlan', { locked: false, notif: '{"push":"ja"}', pushDefault: false }, { do: 'plan' });
    ask('passPlan', { locked: false, notif: '[1]', pushDefault: false }, { do: 'pushOff', note: 'push=off' });
    ask('passPlan', { locked: 1, notif: '{"push":false}', pushDefault: false }, { do: 'locked' });
    ask('serverWay', { nativeLocal: true, androidShell: true, webPush: true }, { server: false, note: 'lokal=huelle' });
    ask('serverWay', { nativeLocal: false, androidShell: true, webPush: false }, { server: true, note: '' });
    for (const t of [null, '', '0', '-5', '1e400', ' 42 ', '0x10', 'Infinity', '12.5']) {
      const n = Number(t);
      ask('lastStamp', { text: t }, Number.isFinite(n) && n > 0 ? n : 0);
    }
    ask('retryStep', { outcome: 'tooLarge', attempt: 0, expiredRetried: false, ts: 1, now: 0, list: [{ id: 'a', fireAt: 3 }, { id: 'b', fireAt: 1 }, { id: 'c', fireAt: 2 }] }, { do: 'halve', list: [{ id: 'b', fireAt: 1 }, { id: 'c', fireAt: 2 }], again: true });
    ask('retryStep', { outcome: 'tooLarge', attempt: 0, expiredRetried: false, ts: 1, now: 0, list: [{ id: 'a', fireAt: 3 }] }, { do: 'refused', reason: 'tooLarge' });
    ask('retryStep', { outcome: 'expired', attempt: 1, expiredRetried: true, ts: 1e15, now: 0 }, { do: 'refused', reason: 'expired' });
    ask('retryStep', { outcome: 'expired', attempt: 4, expiredRetried: false, ts: 60_001, now: 0 }, { do: 'reset', stampTo: -1, again: false });
    ask('retryStep', { outcome: 'expired', attempt: 0, expiredRetried: false, ts: 60_000, now: 0 }, { do: 'refused', reason: 'expired' });
    ask('immediateSync', { now: 5, lastSyncAt: 'x', trailingPending: false }, NaN);

    return {
      note: 'Card 5 reminder sync (4460br): each step is question q of part reminders, the argument text a the adapter sends and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers); a whole sync\'s first step also what happened (ev) and the plan after (after).',
      sources: ['src/app/lib/reminder-sync.ts', 'src/app/lib/day-core.ts'],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info, console.log] = quiet;
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(g, k, d);
      else delete g[k];
    }
    setWebPush(false);
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 60) problems.push('day-reminder-sync: fewer steps than written');
  if (!steps.some((s) => s.q === 'retryStep' && s.r.includes('"halve"'))) problems.push('day-reminder-sync: 413 no longer halves');
  if (!steps.some((s) => s.q === 'retryStep' && s.r.includes('"reset"'))) problems.push('day-reminder-sync: an expired stamp ahead is no longer reset');
  if (!steps.some((s) => s.q === 'passPlan' && s.r.includes('"pushOff"') && (s.ev ?? []).some((e) => e.startsWith('send 1: 0 entries')))) problems.push('day-reminder-sync: push off no longer empties the server');
  if (!steps.some((s) => s.q === 'quietDeferrals' && s.r.includes('"groups":[{'))) problems.push('day-reminder-sync: quiet hours no longer defer');
  return problems;
}
