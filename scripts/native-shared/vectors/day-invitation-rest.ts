/**
 * Day invitation rest vectors (4460cj; card 5 5.6, 5.32, 817h, 2076bf,
 * 4115r, 5373): what `calendar-invitations.ts` still decided on the web
 * after its store and queue moved (cover 4098), written by the web app's own
 * functions —
 *
 *   * the own answer (`answerInvitation`): none without an invitation, a
 *     viewer's answer stays on my own devices, else it goes to the organizer;
 *   * a received cancellation (`handleCalendarInviteCancel`): without an
 *     invitation it may be held elsewhere, a line that is not the organizer's
 *     account is refused, else the banner state with the origin (`deleted`
 *     unless named) and the sender's time (when it parses, else now);
 *   * „Löschen" on many withdrawn invitations at once
 *     (`deleteRevokedInvitations`): only withdrawn ones, in one write.
 *
 * Each scenario starts on its seed of `aregoland_calendar_invitations`; each
 * step is the adapter call (`k` q|a, `q`, the argument text `a` with
 * `day-core.ts` marks — with `ans` where the web answered a need), the
 * answer text `r` and the stored text after. The answer is derived from what
 * the web call visibly did (its value, the event it sent, the stored text).
 *
 * Since 4460cj these functions ask the core (`core/src/cards/day/
 * invitations.rs`, `core/tests/vectors_day_invitation_rest.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { k: 'q' | 'a'; q: string; a: string; r: string; after: string | null }
interface Scenario { name: string; seed: string | null; steps: Step[] }

export const KEY = 'aregoland_calendar_invitations';
const ME = 'me0me0me0me0me0me0me0me0';
const PEER = 'f00df00df00df00df00df00d';
const OTHER = 'abcabcabcabcabcabcabcabc';

const j = (v: unknown) => JSON.stringify(v);
const D = '2026-10-05';

const INV = (eventId: string, more: Rec = {}): Rec => ({
  eventId, title: 'Zahnarzt', date: D, startTime: '09:30', duration: '1h', organizerDeviceId: PEER, organizerName: 'Ola',
  myStatus: 'pending', receivedAt: '2026-10-01T08:00:00.000Z', ...more,
});
const REV = (origin: string, at = 3) => ({ revoked: { origin, at } });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = process.env.TZ || 'Europe/Berlin';
  const env = installEnv('day-invitation-rest-vectors');
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
  }
  (globalThis as Rec).Date = FixedDate;
  const g = globalThis as Rec;
  const sent: Rec[] = [];
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => {
      if (e.type === 'aregoland-send-calendar-rsvp') sent.push((e as CustomEvent).detail as Rec);
      return true;
    },
    configurable: true, writable: true,
  });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const realWarn = console.warn;
  const realError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const LS = await import('../../../src/app/lib/local-store');
    const CI = await import('../../../src/app/lib/calendar-invitations');
    const CS = await import('../../../src/app/lib/calendar-sync');
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
    CS.initCalendarSync();

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const stored = () => localStorage.getItem(KEY);
    const scenario = (name: string, seed: string | null = null) => {
      localStorage.clear();
      LS.resetLocalWriteState();
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
      if (seed !== null) localStorage.setItem(KEY, seed);
      cur = { name, seed, steps: [] };
      scenarios.push(cur);
    };
    const tErr = j({ throws: 'TypeError' });
    /** One adapter call whose answer is given (derived from what the web call did). */
    const said = (k: 'q' | 'a', q: string, args: Rec, r: unknown, after: string | null = stored()) => {
      cur.steps.push({ k, q, a: dayText(args), r: r === tErr ? tErr : dayText({ v: r }), after });
    };
    const storedEntry = (id: unknown): Rec | undefined => {
      const t = stored();
      if (!t) return undefined;
      const list = JSON.parse(t) as Rec[];
      return list.find((i) => i && i.eventId === id);
    };

    // ── the own answer ──────────────────────────────────────────────────────
    const answerSeed = j([
      INV('a'), INV('v', { viewer: true }), INV('o', { organizerDeviceId: undefined }), INV('z', { viewer: 0 }),
      INV('y', { viewer: 'ja', myStatus: 'accepted' }),
    ]);
    for (const [eventId, status] of [['a', 'accepted'], ['v', 'declined'], ['o', 'maybe'], ['z', 'accepted'], ['y', 'declined'], ['nicht', 'accepted'], ['', 'accepted'], [5, 'accepted'], [null, 'accepted'], [undefined, 'accepted']] as Array<[unknown, string]>) {
      scenario(`answer ${String(eventId)}`, answerSeed);
      sent.length = 0;
      const before = stored();
      const ok = CI.answerInvitation(eventId as string, status as never);
      const way = !ok ? null : sent.length ? { send: true, organizer: sent[0].organizerDeviceId } : { send: false };
      said('q', 'answerWay', { eventId }, way, before);
      if (ok) said('a', 'rsvp', { eventId, status }, storedEntry(eventId)?.updatedAt);
    }

    // ── a received cancellation ─────────────────────────────────────────────
    const cancelSeed = j([INV('a'), INV('b', REV('removed')), INV('c', { organizerDeviceId: OTHER }), INV('d', REV('deleted', 9))]);
    const cancels: Array<[string, Rec, string | null]> = [
      ['no invitation', { eventId: 'fehlt', origin: 'deleted', deletedAt: '2026-10-20T10:00:00.000Z' }, PEER],
      ['not the organizer', { eventId: 'c', origin: 'deleted', deletedAt: '2026-10-20T10:00:00.000Z' }, PEER],
      ['no line', { eventId: 'a', origin: 'removed' }, null],
      ['removed, with its time', { eventId: 'a', origin: 'removed', deletedAt: '2026-10-20T10:00:00.000Z' }, PEER],
      ['no origin', { eventId: 'a', deletedAt: '2026-10-19T00:00:00.000Z' }, PEER],
      ['origin null', { eventId: 'a', origin: null, deletedAt: '2026-10-19T00:00:00.000Z' }, PEER],
      ['no time', { eventId: 'a', origin: 'deleted' }, PEER],
      ['time that is no date', { eventId: 'a', origin: 'deleted', deletedAt: 'gestern' }, PEER],
      ['empty time', { eventId: 'a', origin: 'deleted', deletedAt: '' }, PEER],
      ['time at the epoch', { eventId: 'a', origin: 'deleted', deletedAt: '1970-01-01T00:00:00.000Z' }, PEER],
      ['a day only', { eventId: 'a', origin: 'deleted', deletedAt: '2026-10-18' }, PEER],
      ['another origin than stands', { eventId: 'b', origin: 'deleted', deletedAt: '2026-10-20T10:00:00.000Z' }, PEER],
      ['the organizer of c', { eventId: 'c', origin: 'removed', deletedAt: '2026-10-20T10:00:00.000Z' }, OTHER],
    ];
    for (const [name, msg, peer] of cancels) {
      scenario(`cancel ${name}`, cancelSeed);
      const before = stored();
      const beforeEntry = storedEntry(msg.eventId);
      const ok = CI.handleCalendarInviteCancel(msg as never, peer);
      const args = { eventId: msg.eventId, origin: msg.origin, deletedAt: msg.deletedAt, parsed: Date.parse(msg.deletedAt as string) };
      if (!beforeEntry) {
        said('q', 'cancelWay', args, { do: 'held' }, before);
        continue;
      }
      const proven = isSenderAccountProven(beforeEntry.organizerDeviceId as string, peer);
      said('q', 'cancelWay', args, { need: [{ k: 'proven', t: beforeEntry.organizerDeviceId }] }, before);
      const rec = storedEntry(msg.eventId);
      if (!proven) {
        if (ok || stored() !== before) throw new Error(`cancel ${name}: refused, yet something happened`);
        said('q', 'cancelWay', { ...args, ans: [false] }, { do: 'refuse' }, before);
        continue;
      }
      const revoked = rec?.revoked as { origin: unknown; at: unknown } | undefined;
      if (!ok || !revoked || stored() === before) throw new Error(`cancel ${name}: the banner state is not visible`);
      said('q', 'cancelWay', { ...args, ans: [true] }, { do: 'cancel', origin: revoked.origin, at: revoked.at }, before);
      said('a', 'cancel', { eventId: msg.eventId, origin: revoked.origin, at: revoked.at }, { rec });
    }

    // ── „Löschen" on many ───────────────────────────────────────────────────
    const dropSeeds: Array<[string, string | null, unknown[]]> = [
      ['nothing stored', null, [['a'], []]],
      ['a mix', j([INV('a', REV('deleted')), INV('b'), INV('c', REV('removed')), INV('d', { revoked: null }), INV('e', { revoked: 0 })]), [
        [], ['b'], ['x'], ['a'], ['c', 'b', 'c', 'zz'], ['d', 'e'],
      ]],
      ['all withdrawn', j([INV('a', REV('deleted')), INV('b', REV('removed')), INV('c', REV('deleted'))]), [['c', 'a', 'b']]],
      ['twice under one id', j([INV('a', REV('deleted')), INV('a', { title: 'Zwilling' }), INV('b', REV('removed')), INV('b', REV('deleted', 4))]), [['a'], ['b']]],
      ['a broken entry stays out', j([INV('a', REV('deleted')), INV('k', { date: 'kaputt', ...REV('deleted') }), INV('b')]), [['k'], ['a']]],
      ['odd ids', j([INV('a', REV('deleted')), INV('ab', REV('deleted'))]), [null, undefined, 'ab', 'xa']],
      ['ids that are no list', j([INV('a', REV('deleted'))]), [5, {}, true]],
    ];
    for (const [name, seed, calls] of dropSeeds) {
      scenario(`delete many: ${name}`, seed);
      for (const eventIds of calls) {
        let r: unknown;
        try { r = CI.deleteRevokedInvitations(eventIds as never); } catch (e) { if (!(e instanceof TypeError)) throw e; r = tErr; }
        said('a', 'dropRevoked', { eventIds }, r);
      }
    }

    return {
      note: 'Card 5 invitation rest (4460cj): each scenario starts on its seed of aregoland_calendar_invitations; each step is the adapter call (k q|a, q, argument text a with day-core.ts marks; ans where the web answered a need), the answer text r ({"v":…} or {"throws":"TypeError"}) and the stored text after. The clock stands at 2026-10-21T12:00:00.000Z.',
      sources: ['src/app/lib/calendar-invitations.ts', 'src/app/lib/day-core.ts'],
      key: KEY,
      me: ME,
      scenarios,
    };
  } finally {
    (globalThis as Rec).Date = RealDate;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadWindow) delete g.window;
    console.warn = realWarn;
    console.error = realError;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  for (const q of ['answerWay', 'rsvp', 'cancelWay', 'cancel', 'dropRevoked']) {
    if (!steps.some((st) => st.q === q)) problems.push(`day-invitation-rest: no ${q} step`);
  }
  for (const d of ['"held"', '"refuse"', '"cancel"']) {
    if (!steps.some((st) => st.q === 'cancelWay' && st.r.includes(`"do":${d}`))) problems.push(`day-invitation-rest: no cancel answered ${d}`);
  }
  if (!steps.some((st) => st.q === 'answerWay' && st.r.includes('"send":false'))) problems.push('day-invitation-rest: no viewer answer');
  if (!steps.some((st) => st.q === 'dropRevoked' && st.r.includes('TypeError'))) problems.push('day-invitation-rest: no refused id list');
  if (steps.length < 60) problems.push(`day-invitation-rest: only ${steps.length} steps`);
  return problems;
}
