/**
 * Day answers vectors (N2 follow-up 4460j; card 5 5.27, 1080b, 1083, 1190,
 * 2944c #5/#6): two decisions the web kept after the day store moved, written
 * by the web app's own functions —
 *
 *   * `calendar-conflict-actions.ts`' `declineConflictEvent`: an appointment
 *     another device organises is answered `declined` under its bare id, my
 *     own with invitees sends the decline to every invitee but me, any other
 *     has no way; values of the wrong kind where the web threw;
 *   * `calendar-events-store.ts`' `applyReceivedProposalResponse`: a
 *     guardian's answer to a child's proposal — no outbox entry, no line, the
 *     line not the asked guardian's, a decline, a repeat, the first approval
 *     of a group with the guardian's appointment id (filed as his invitation,
 *     once) or without it (an own copy), a later approval of the group.
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * question `q` of part `alt`, its argument text `a`, the answer text `r` the
 * core gives (`{"v": …}` or `{"throws": "TypeError"}`; where the web had no
 * answer of that shape, the core's half read from what the web call did), the
 * events the web sent (`ev`) and the stores after (`after`). Since 4460j both
 * functions are adapters over the core (card 5 part `alt`,
 * `core/src/cards/day/answers.rs`, `core/tests/vectors_day_answers.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = [
  'aregoland_calendar_events',
  'aregoland_calendar_invitations',
  'aregoland_calendar_proposals_outbox',
] as const;

interface Step { q: string; a: string; r: string; ev: string[]; after: Record<string, string | null> }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

/** The line an answer comes in on; it proves the same device. */
const PEER = 'f00df00df00df00df00df00d';
const OTHER = 'beefbeefbeefbeefbeefbeef';
const ME = 'abcabcabcabcabcabcabcabc';

const j = (v: unknown) => JSON.stringify(v);

const own = (o: Record<string, unknown> = {}) => ({ id: 'cal-1', title: 'Zahnarzt', date: '2026-10-22', startTime: '09:00', duration: '1h', reminder: 'none', ...o });
const invitees = (...ids: unknown[]) => ids.map((deviceId) => ({ deviceId, displayName: 'X', status: 'pending' }));

const DECLINES: [unknown, unknown, unknown[]?][] = [
  [own({ id: 'invite-ev-7', organizerDeviceId: OTHER }), ME, [{ eventId: 'ev-7', title: 'Zahnarzt', date: '2026-10-22', startTime: '09:00', duration: '1h', organizerDeviceId: OTHER, organizerName: 'Ute', myStatus: 'pending', receivedAt: '2026-10-20T10:00:00.000Z' }]],
  [own({ id: 'invite-ev-7', organizerDeviceId: OTHER }), ME],
  [own({ id: 'invite-ev-7', organizerDeviceId: OTHER }), undefined],
  [own({ id: 'ev-invite-invite-9', organizerDeviceId: OTHER }), ME],
  [own({ id: 'plain', organizerDeviceId: OTHER }), ME],
  [own({ id: 'invite-ev-7', organizerDeviceId: ME }), ME],
  [own({ organizerDeviceId: ME, invitees: invitees(OTHER, ME, PEER) }), ME],
  [own({ invitees: invitees(OTHER, PEER) }), ME],
  [own({ invitees: invitees(OTHER, PEER) }), undefined],
  [own({ invitees: invitees(OTHER, PEER) }), ''],
  [own({ invitees: invitees(ME) }), ME],
  [own({ invitees: [] }), ME],
  [own({ invitees: null }), ME],
  [own({ organizerDeviceId: '', invitees: invitees(OTHER) }), ME],
  [own({ invitees: [{ displayName: 'no id' }, ...invitees(OTHER)] }), ME],
  [own({ invitees: 'ab' }), ME],
  [own({ invitees: { length: 2 } }), ME],
  [own({ invitees: { length: 0 } }), ME],
  [own({ invitees: [null] }), ME],
  [own({ invitees: [null] }), undefined],
  [own(), ME],
  [own({ id: 5, organizerDeviceId: OTHER }), ME],
  [own({ id: undefined, organizerDeviceId: OTHER }), ME],
  [null, ME],
];

const entry = (o: Record<string, unknown> = {}) => ({
  proposalId: 'p1', childDeviceId: ME, parentDeviceId: PEER, title: 'Kino', date: '2026-10-24', startTime: '18:00', duration: '2h',
  note: 'mit Lea', createdAt: '2026-10-20T10:00:00.000Z', status: 'pending', ...o,
});
const res = (o: Record<string, unknown> = {}) => ({ proposalId: 'p1', parentDeviceId: OTHER, parentName: 'Mama', approved: true, ...o });

/** Outbox, answer, line, invitations seeded. */
const ANSWERS: { name: string; outbox: unknown[]; res: Record<string, unknown>; peer: string | null; invitations?: unknown[] }[] = [
  { name: 'no outbox entry', outbox: [entry({ proposalId: 'p0' })], res: res(), peer: PEER },
  { name: 'no line', outbox: [entry()], res: res(), peer: null },
  { name: 'an empty line', outbox: [entry()], res: res(), peer: '' },
  { name: 'the line is not the asked guardian', outbox: [entry()], res: res(), peer: OTHER },
  { name: 'a decline with a note', outbox: [entry()], res: res({ approved: false, declineNote: 'Schule' }), peer: PEER },
  { name: 'a decline without a note', outbox: [entry()], res: res({ approved: false }), peer: PEER },
  { name: 'a decline after an approval', outbox: [entry({ status: 'approved' })], res: res({ approved: 0 }), peer: PEER },
  { name: 'a repeated approval', outbox: [entry({ status: 'approved' })], res: res({ eventId: 'ev-1' }), peer: PEER },
  { name: 'the first approval with an appointment', outbox: [entry({ proposalGroupId: 'g' }), entry({ proposalId: 'p2', proposalGroupId: 'g', parentDeviceId: OTHER })], res: res({ eventId: 'ev-1' }), peer: PEER },
  { name: 'with an appointment and its own minutes', outbox: [entry({ duration: 'custom', customDurationMinutes: 50 })], res: res({ eventId: 'ev-2', parentName: 7 }), peer: PEER },
  { name: 'with an appointment, minutes 0', outbox: [entry({ duration: 'custom', customDurationMinutes: 0, note: undefined })], res: res({ eventId: 'ev-3', parentName: undefined }), peer: PEER },
  { name: 'with an appointment already filed', outbox: [entry()], res: res({ eventId: 'ev-1' }), peer: PEER, invitations: [{ eventId: 'ev-1', title: 'Kino', date: '2026-10-24', startTime: '18:00', duration: '2h', organizerDeviceId: PEER, organizerName: 'Mama', myStatus: 'accepted', receivedAt: '2026-10-20T10:00:00.000Z' }] },
  { name: 'a guardian before 2944', outbox: [entry()], res: res(), peer: PEER },
  { name: 'before 2944 with its own minutes', outbox: [entry({ customDurationMinutes: 50, proposalGroupId: '' })], res: res({ eventId: '', parentName: null }), peer: PEER },
  { name: 'a sibling approved first', outbox: [entry({ proposalId: 'p2', proposalGroupId: 'g', parentDeviceId: OTHER, status: 'approved' }), entry({ proposalGroupId: 'g' })], res: res({ eventId: 'ev-1' }), peer: PEER },
  { name: 'a sibling only declined', outbox: [entry({ proposalId: 'p2', proposalGroupId: 'g', status: 'declined' }), entry({ proposalGroupId: 'g' })], res: res(), peer: PEER },
  { name: 'another group approved', outbox: [entry({ proposalId: 'p2', proposalGroupId: 'h', status: 'approved' }), entry({ proposalGroupId: 'g' })], res: res({ eventId: 'ev-4' }), peer: PEER },
  { name: 'the packet names another organiser', outbox: [entry()], res: res({ parentDeviceId: ME, eventId: 'ev-5' }), peer: PEER },
];

export async function build() {
  const env = installEnv('day-answers-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { const d = (e as CustomEvent).detail; events.push(d === undefined || d === null ? e.type : `${e.type} ${JSON.stringify(d)}`); return true; },
    configurable: true, writable: true,
  });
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
    const CA = await import('../../../src/app/lib/calendar-conflict-actions');
    const { loadInvitations } = await import('../../../src/app/lib/calendar-invitations');

    const after = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const ownEvents = () => events.filter((e) => !e.startsWith('aregoland-local-'));
    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, string> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      cur = { name, seed, steps: [] };
      scenarios.push(cur);
    };
    const push = (q: string, args: Record<string, unknown>, r: string) => {
      cur.steps.push({ q, a: dayText(args), r, ev: ownEvents(), after: after() });
      events.length = 0;
    };

    // ── the conflict's decline ─────────────────────────────────────────────
    let n = 0;
    for (const [ev, me, invs] of DECLINES) {
      scenario(`decline ${++n}`, invs ? { aregoland_calendar_invitations: JSON.stringify(invs) } : {});
      events.length = 0;
      let r: string;
      try {
        const way = CA.declineConflictEvent(ev as never, me as never, () => `alt-${n}`);
        // The core's half: the way, the bare id answered, the invitees the
        // decline went to (read from the packets the web sent).
        const plan: Record<string, unknown> = { way };
        if (way === 'answer') plan.id = (ev as { id: string }).id.replace('invite-', '');
        if (way === 'to-invitees') {
          plan.targets = events.filter((e) => e.startsWith('aregoland-send-event-alternative-proposal '))
            .map((e) => (JSON.parse(e.slice(e.indexOf(' ') + 1)) as { targetDeviceId: unknown }).targetDeviceId);
        }
        r = dayText({ v: plan });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        r = j({ throws: 'TypeError' });
      }
      push('declineWay', { ev, me }, r);
    }

    // ── a guardian's answer to a proposal ─────────────────────────────────
    for (const c of ANSWERS) {
      const seed: Record<string, string> = { aregoland_calendar_proposals_outbox: JSON.stringify(c.outbox) };
      if (c.invitations) seed.aregoland_calendar_invitations = JSON.stringify(c.invitations);
      scenario(`answer: ${c.name}`, seed);
      events.length = 0;
      const outbox = JSON.parse(seed.aregoland_calendar_proposals_outbox) as Record<string, unknown>[];
      const found = outbox.find((o) => o.proposalId === c.res.proposalId);
      const args = { outbox, res: c.res, peer: c.peer };
      // The core first names the asked guardian's device for card 4's proof.
      let proven: boolean | undefined;
      if (found && c.peer) {
        cur.steps.push({ q: 'proposalAnswer', a: dayText(args), r: dayText({ v: { need: [found.parentDeviceId] } }), ev: [], after: after() });
        const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
        proven = isSenderAccountProven(found.parentDeviceId as string, c.peer);
      }
      const invitationsBefore = loadInvitations().map((i) => i.eventId);
      const verdict = ES.applyReceivedProposalResponse(c.res as never, c.peer);
      let plan: Record<string, unknown>;
      if (verdict.filed === 'never') plan = { verdict: 'never' };
      else if (verdict.filed === 'not-yet') plan = { verdict: 'notYet' };
      else {
        // The core's half, restated from the answer and the entry, then held
        // against what the web call wrote: the status set, the invitation
        // filed (its argument), the own copy saved (without id and stamp).
        const e = found as Record<string, unknown>;
        const name = typeof c.res.parentName === 'string' ? c.res.parentName : '';
        plan = { verdict: 'filed' };
        if (!c.res.approved) plan.status = 'declined';
        else if (e.status !== 'approved') {
          plan.status = 'approved';
          const sibling = e.proposalGroupId
            ? outbox.some((o) => o.proposalGroupId === e.proposalGroupId && o.proposalId !== e.proposalId && o.status === 'approved')
            : false;
          if (!sibling && c.res.eventId) {
            if (!invitationsBefore.includes(c.res.eventId as string)) {
              plan.invitation = {
                eventId: c.res.eventId, title: e.title, date: e.date, startTime: e.startTime, duration: e.duration,
                ...(e.customDurationMinutes ? { customDurationMinutes: e.customDurationMinutes } : {}),
                organizerDeviceId: e.parentDeviceId, organizerName: name, note: e.note,
              };
            }
          } else if (!sibling) {
            plan.copy = {
              title: e.title, date: e.date, startTime: e.startTime, duration: e.duration, customDurationMinutes: e.customDurationMinutes,
              reminder: 'none', reminders: [], color: 'pink', note: e.note, organizerDeviceId: e.parentDeviceId,
              invitees: [{ deviceId: e.parentDeviceId, displayName: name, status: 'accepted' }],
            };
          }
        }
        const now = (JSON.parse(localStorage.getItem('aregoland_calendar_proposals_outbox') as string) as Record<string, unknown>[])
          .find((o) => o.proposalId === c.res.proposalId)?.status;
        if ((plan.status ?? e.status) !== now) throw new Error(`day-answers ${c.name}: status ${String(now)} written`);
        const added = loadInvitations().filter((i) => !invitationsBefore.includes(i.eventId));
        const inv = plan.invitation as Record<string, unknown> | undefined;
        if (added.length !== (inv ? 1 : 0) || (inv && Object.entries(inv).some(([k, v]) => JSON.stringify((added[0] as unknown as Record<string, unknown>)[k]) !== JSON.stringify(v)))) {
          throw new Error(`day-answers ${c.name}: invitation ${JSON.stringify(added)} filed`);
        }
        const copies = (JSON.parse(localStorage.getItem('aregoland_calendar_events') ?? '[]') as Record<string, unknown>[]);
        const copy = plan.copy as Record<string, unknown> | undefined;
        if (copies.length !== (copy ? 1 : 0) || (copy && JSON.stringify({ id: copies[0].id, ...copy, updatedAt: copies[0].updatedAt }) !== JSON.stringify(copies[0]))) {
          throw new Error(`day-answers ${c.name}: events ${JSON.stringify(copies)} saved`);
        }
      }
      push('proposalAnswer', proven === undefined ? args : { ...args, proven }, dayText({ v: plan }));
    }

    return {
      note: 'Card 5 answers (4460j): each scenario starts on an empty store with seed; each step is question q of part alt, the argument text a and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers), the web events ev (the adapter sends them) and the stored texts after.',
      sources: ['src/app/lib/calendar-conflict-actions.ts', 'src/app/lib/calendar-events-store.ts', 'src/app/lib/day-core.ts'],
      peer: PEER,
      keys: [...KEYS],
      scenarios,
    };
  } finally {
    console.error = quietError;
    console.warn = quietWarn;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
  }
}

/** The clock stands still: a status's and a copy's stamp. */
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

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 50) problems.push('day-answers: fewer steps than written');
  if (!steps.some((s) => s.q === 'declineWay' && s.r.includes('"targets":["beefbeefbeefbeefbeefbeef","f00df00df00df00df00df00d"]'))) problems.push('day-answers: the decline no longer goes to every invitee but me');
  if (!steps.some((s) => s.q === 'proposalAnswer' && s.r.includes('"invitation"') && s.r.includes('"organizerDeviceId":"f00df00df00df00df00df00d"') && s.a.includes('"parentDeviceId":"abcabcabcabcabcabcabcabc"'))) problems.push('day-answers: the organiser is no longer the asked guardian');
  if (!steps.some((s) => s.q === 'proposalAnswer' && s.r.includes('"copy"') && s.r.includes('"color":"pink"'))) problems.push('day-answers: a guardian before 2944 no longer gets an own copy');
  return problems;
}
