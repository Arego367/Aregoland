/**
 * House chat unread mark and the report that travels on its own, slice c
 * (N2, 4014c; card 6 part 7c): written by the web app's own functions in
 * `space-chat-unread.ts` and `space-report-send.ts` —
 *
 * * the read marks `aregoland_space_chat_read` (only forwards; a time from
 *   the author's clock at most ten minutes ahead, a stored mark beyond that
 *   overwritten; read back from every shape), whether a channel has something
 *   unseen (a known gap first, then the channel's time against the mark — a
 *   channel never seen is seeded, not lit; a time far ahead says nothing),
 *   the seeding, the count per house, the gap marker
 *   `aregoland_space_chat_gap` and forgetting both for channels that went;
 * * the report message (the sent form: one report, `versionMeta` stale on
 *   purpose) and a received one taken into `aregoland_spaces` (the sender in
 *   the roster and me too, every report naming this house, a named reporter
 *   the sender's own account, at most 20, only reports for my roles — the
 *   stored form).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step (or stands at `now`),
 * every step records its answer and the stored texts after. Every time in it
 * names its zone (or is no time at all): `Date.parse` of a local form would
 * tie the file to the machine that writes it.
 *
 * Since 4014c these functions are adapters over the core
 * (`core/src/cards/house/chat_unread.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_chat_unread.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, withRig, T0, MIN, iso } from './people';

const READ = 'aregoland_space_chat_read';
const GAP = 'aregoland_space_chat_gap';
const SPACES = 'aregoland_spaces';
export const KEYS = [READ, GAP, SPACES] as const;

const S = 'space-1';
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const ME2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const P = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const _P2 = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const X = 'c1c1c1c1c1c1c1c1c1c1c1c1';

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const arg = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...arg(o) });
const at = (min: number) => iso(T0 + min * MIN);
const ch = (id: unknown, last?: unknown) => (last === undefined ? { id } : { id, lastMessageTime: last });

const READS: Scenario = {
  name: 'the read marks',
  steps: [
    st('readAt', { channelId: 'c1' }), st('unseen', { channel: ch('c1', at(0)) }),
    st('mark', { channelId: 'c1', upTo: at(1) }), st('readAt', { channelId: 'c1' }),
    // only forwards
    st('mark', { channelId: 'c1', upTo: at(-60) }), st('readAt', { channelId: 'c1' }),
    st('mark', { channelId: 'c1', upTo: at(3) }), st('readAt', { channelId: 'c1' }),
    // without a time: now; a time not readable: now
    st('mark', { channelId: 'c2' }), st('mark', { channelId: 'c3', upTo: 'kaputt' }), st('mark', { channelId: 'c4', upTo: '' }),
    // a time from the author's clock far ahead is held to now + 10 minutes
    st('mark', { channelId: 'c5', upTo: at(60 * 24 * 365) }), st('readAt', { channelId: 'c5' }),
    st('mark', { channelId: 'c6', upTo: at(12) }), st('mark', { channelId: 'c7', upTo: 'Wed, 21 Oct 2026 12:30:00 GMT' }),
    st('mark', { channelId: '' }), st('mark', { channelId: 'c8', upTo: '2026-10-21' }),
    // a stored mark beyond the allowed future (written before the clamp) is overwritten, not kept
    raw(READ, { c1: at(60 * 24 * 30), c9: 'kaputt', c10: true, c11: null }),
    st('mark', { channelId: 'c1', upTo: at(20) }), st('readAt', { channelId: 'c9' }), st('readAt', { channelId: 'c10' }), st('readAt', { channelId: 'c11' }),
    st('mark', { channelId: 'c9', upTo: at(21) }), st('mark', { channelId: 'c10', upTo: at(21) }),
    raw(READ, '{kaputt'), st('readAt', { channelId: 'c1' }), st('mark', { channelId: 'c1', upTo: at(30) }),
    raw(READ, '[1,2]'), st('readAt', { channelId: '0' }), st('mark', { channelId: 'c2', upTo: at(31) }),
    raw(READ, 'null'), st('mark', { channelId: 'c3', upTo: at(32) }),
    { op: 'full', on: true }, st('mark', { channelId: 'c4', upTo: at(33) }), st('readAt', { channelId: 'c4' }), { op: 'full', on: false },
  ],
};

const UNSEEN: Scenario = {
  name: 'something unseen',
  steps: [
    st('seed', { channels: [ch('c1', at(0)), ch('c2'), ch('c3', 'kaputt'), ch('c4', at(60 * 24)), ch(''), null, ch('c1', at(5))] }),
    st('readAt', { channelId: 'c1' }), st('readAt', { channelId: 'c2' }), st('readAt', { channelId: 'c4' }),
    st('unseen', { channel: ch('c1', at(0)) }), st('unseen', { channel: ch('c1', at(4)) }), st('unseen', { channel: ch('c1') }),
    st('unseen', { channel: ch('c1', 'kaputt') }), st('unseen', { channel: ch('c1', at(60 * 24)) }), st('unseen', { channel: ch('none', at(9)) }),
    st('unseen', { channel: ch('') }), st('unseen', { channel: null }), st('unseen', { channel: {} }),
    st('count', { channels: [ch('c1', at(4)), ch('c2', at(9)), ch('c3', at(9)), ch('none', at(9))] }), st('count', { channels: [] }), st('count', {}),
    // a known gap is a no to "have I seen everything", whatever the times say
    st('gap', { channelId: 'c1', hasGap: true }), st('hasGap', { channelId: 'c1' }), st('unseen', { channel: ch('c1') }),
    st('gap', { channelId: 'c1', hasGap: true }), st('gap', { channelId: 'c2', hasGap: false }), st('gap', { channelId: '', hasGap: true }),
    st('count', { channels: [ch('c1'), ch('c2')] }), st('gap', { channelId: 'c1', hasGap: false }), st('unseen', { channel: ch('c1') }),
    st('gap', { channelId: 'c5', hasGap: true }), st('gap', { channelId: 'c6', hasGap: true }),
    st('forget', { channelIds: ['c1', 'c5', 'none'] }), st('readAt', { channelId: 'c1' }), st('hasGap', { channelId: 'c5' }), st('hasGap', { channelId: 'c6' }),
    st('forget', { channelIds: [] }), st('forget', {}),
    raw(GAP, '{kaputt'), st('hasGap', { channelId: 'c6' }), st('gap', { channelId: 'c6', hasGap: true }),
    raw(GAP, { c7: 'yes', c8: 0 }), st('hasGap', { channelId: 'c7' }), st('hasGap', { channelId: 'c8' }), st('gap', { channelId: 'c8', hasGap: true }),
  ],
};

// ── the report that travels on its own ──────────────────────────────────────
const m = (deviceId: string, role = 'member', o: Record<string, unknown> = {}) => ({ deviceId, role, ...o });
const report = (o: Record<string, unknown> = {}) => ({
  id: 'r-1', spaceId: S, targetRoleId: 'founder', reporterId: P, reason: 'spam', text: 'x', createdAt: at(0), ...o,
});
const house = (o: Record<string, unknown> = {}) => ({
  id: S, name: 'Haus', founderId: ME, members: [m(ME, 'founder'), m(P), m(X, 'guest'), m(ME2, 'admin', { roles: ['admin'] })], ...o,
});
const msg = (reports: unknown[], o: Record<string, unknown> = {}) => ({
  kind: 'space-report', space_id: S, reports, versionMeta: { version: -1, lastChangedBy: '', lastChangedRole: 'guest', lastChangedAt: '' }, ...o,
});
const apply = (message: unknown, sender: string, me: string = ME, env: string = S) => st('apply', { message, envelopeSpaceId: env, senderId: sender, myDeviceId: me });

const REPORTS: Scenario = {
  name: 'the report message',
  steps: [
    st('message', { spaceId: S, report: report() }),
    ...[msg([]), msg([report()]), { kind: 'space-report', reports: {} }, { kind: 'other', reports: [] }, null, 5, 'space-report', [], { kind: 'space-report' }].map((payload) => st('isReport', { payload })),
    apply(msg([report()]), P),
    raw(SPACES, [house(), { id: 'space-2', members: [m(P)] }]),
    apply(msg([report()]), P), apply(msg([report()]), P),
    // anonymous: names nobody
    apply(msg([report({ id: 'r-2', reporterId: undefined })]), P),
    // as someone else, into another house, from a stranger, to a device that is no member, through a wrong envelope
    apply(msg([report({ id: 'r-3', reporterId: X })]), P), apply(msg([report({ id: 'r-4', spaceId: 'space-2' })]), P),
    apply(msg([report({ id: 'r-5', reporterId: 'zzz' })]), 'zzz'), apply(msg([report({ id: 'r-6' })]), P, 'nobody'),
    apply(msg([report({ id: 'r-7' })]), P, ME, 'space-2'), apply(msg([report({ id: 'r-8' })], { space_id: 'space-2' }), P),
    // for my roles only: the founder sees founder reports, a guest none
    apply(msg([report({ id: 'r-9', targetRoleId: 'admin' })]), P), apply(msg([report({ id: 'r-10', targetRoleId: 'admin' })]), P, ME2),
    apply(msg([report({ id: 'r-11' })]), P, X),
    // more than 20 in one message are not taken
    apply(msg(Array.from({ length: 21 }, (_, i) => report({ id: `b-${i}` }))), P),
    apply(msg(Array.from({ length: 20 }, (_, i) => report({ id: `c-${i}` }))), P),
    apply(msg([null, 5, 'x', report({ id: 'r-12' }), report({ id: 'r-12', text: 'again' })]), P),
    { op: 'full', on: true }, apply(msg([report({ id: 'r-13' })]), P), { op: 'full', on: false },
    apply(msg([report({ id: 'r-14' })]), ''), apply(msg([report({ id: 'r-15' })]), P, ''),
    raw(SPACES, '{kaputt'), apply(msg([report({ id: 'r-16' })]), P),
    raw(SPACES, { id: S }), apply(msg([report({ id: 'r-17' })]), P),
    raw(SPACES, [null, house({ members: undefined })]), apply(msg([report({ id: 'r-18' })]), P),
  ],
};

export async function build() {
  return withRig('house-chat-unread', KEYS, async (rig) => {
    const U = await import('../../../src/app/lib/space-chat-unread');
    const R = await import('../../../src/app/lib/space-report-send');
    const p = (step: Step, k: string) => (step[k] === undefined ? undefined : JSON.parse(step[k] as string));
    const scenarios = await play(rig, [READS, UNSEEN, REPORTS], commonOps(rig, () => ({})), async (step) => {
      switch (step.op) {
        case 'mark': U.markChannelRead(p(step, 'channelId'), p(step, 'upTo')); return { ret: undefined };
        case 'readAt': return { ret: U.channelReadAt(p(step, 'channelId')) };
        case 'unseen': return { ret: U.channelHasUnseen(p(step, 'channel')) };
        case 'seed': U.seedChannelRead(p(step, 'channels')); return { ret: undefined };
        case 'count': return { ret: U.countUnseenChannels(p(step, 'channels')) };
        case 'gap': U.noteChannelGap(p(step, 'channelId'), p(step, 'hasGap')); return { ret: undefined };
        case 'hasGap': return { ret: U.channelHasGap(p(step, 'channelId')) };
        case 'forget': U.forgetChannelRead(p(step, 'channelIds')); return { ret: undefined };
        case 'isReport': return { ret: R.isSpaceReportMessage(p(step, 'payload')) };
        case 'message': return { ret: R.spaceReportMessage(p(step, 'spaceId'), p(step, 'report')) };
        case 'apply': return { ret: R.applyIncomingSpaceReportRecord(p(step, 'message'), p(step, 'envelopeSpaceId'), p(step, 'senderId'), p(step, 'myDeviceId')) };
        default: throw new Error(`people vectors: house-chat-unread has no op ${step.op}`);
      }
    });
    return {
      note: 'Card 6 house chat unread mark and report message (4014c): scenarios step by step — each step its arguments as JSON text (absent = undefined), its answer and the stored texts after.',
      sources: ['src/app/lib/space-chat-unread.ts', 'src/app/lib/space-report-send.ts'],
      scenarios,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  const problems: string[] = [];
  const has = (what: string, ok: (s: { op: string; ret: unknown }) => boolean) => {
    if (!steps.some(ok)) problems.push(`house-chat-unread: no step where ${what}`);
  };
  has('a channel had something unseen', (s) => s.op === 'unseen' && s.ret === true);
  has('a gap lit a channel', (s) => s.op === 'hasGap' && s.ret === true);
  has('a report was taken', (s) => s.op === 'apply' && Array.isArray(s.ret) && s.ret.length > 0);
  has('a report was refused', (s) => s.op === 'apply' && Array.isArray(s.ret) && s.ret.length === 0);
  if (steps.length < 100) problems.push(`house-chat-unread: only ${steps.length} steps`);
  return problems;
}
