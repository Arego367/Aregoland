/**
 * Asking an author for a sender key (4930f; `src/app/lib/sender-key-ask.ts`,
 * 2114d/3510ee/4012ce): the ask's shape at the entry (S13), the
 * discriminator, what a report mark carries, the asker's pacer (15 s first,
 * doubling to 2 min, 256 pairs, the oldest gives way), whom one scan asks
 * (only current members' devices, never this device or `aregoland`, at most
 * 16, the house's node on the same pacer), and the author's answer: its
 * verdict chain (wrong house, no house, not a member, no channel, not a
 * reader, not mine, no own key, throttled) and its limiter (one answer per
 * asker and channel per 10 s, 30 a minute, 512 remembered).
 *
 * Every step names its function (`fn`), its arguments (`args`, JSON text
 * each) and what came out (`ret`, JSON text or `throws <name>`); the pacer's
 * and limiter's steps run on one instance each, in order, and the scans and
 * answers record what they sent. Replayed by the core in
 * `core/tests/vectors_sender_key_ask.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('sender-key-ask-4930f');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const A = await import('../../../src/app/lib/sender-key-ask');
    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, extra?: () => Record<string, unknown>) => {
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, J(v)])), ret, ...(extra ? extra() : {}) });
    };

    // ── the ask's shape ────────────────────────────────────────────────────
    const ok = { kind: 'sender-key-ask', v: 1, space_id: 'space-1', channel_id: 'ch-1' };
    const long = 'x'.repeat(200);
    for (const [label, p] of [
      ['an ask', ok], ['v 2', { ...ok, v: 2 }], ['v as text', { ...ok, v: '1' }], ['another kind', { ...ok, kind: 'sender-key' }], ['an extra member', { ...ok, x: 1 }],
      ['no channel', { kind: 'sender-key-ask', v: 1, space_id: 'space-1' }], ['an empty house', { ...ok, space_id: '' }], ['a house of 200', { ...ok, space_id: long }],
      ['a house of 201', { ...ok, space_id: `${long}y` }], ['a channel as number', { ...ok, channel_id: 5 }], ['null', null], ['a list', [ok]], ['a text', 'sender-key-ask'],
      ['members in another order', { channel_id: 'ch-1', v: 1, kind: 'sender-key-ask', space_id: 'space-1' }], ['a lone surrogate id', { ...ok, channel_id: 'ch-\ud800' }],
    ] as Array<[string, unknown]>) {
      await add(`parse: ${label}`, 'parse', { payload: p }, () => A.parseSenderKeyAsk(p));
      await add(`is an ask: ${label}`, 'isAsk', { payload: p }, () => A.isSenderKeyAskMessage(p));
    }
    for (const [label, p] of [
      ['an ask', ok], ['a report', { kind: 'space-report', space_id: 'space-1', reports: [], versionMeta: { version: 0, lastModified: '1970-01-01T00:00:00.000Z', modifiedBy: '' } }], ['a leave', { kind: 'space-leave', space_id: 'space-1', leave: { space_id: 'space-1', member_id: 'AC-1', at: 1 } }], ['a bare report kind', { kind: 'space-report' }], ['a full sync', { space: { id: 'x' } }], ['null', null],
    ] as Array<[string, unknown]>) {
      await add(`report mark carries: ${label}`, 'markCarries', { payload: p }, () => A.reportMarkCarries(p));
    }

    // ── the pacer, one instance, in order ──────────────────────────────────
    const pacer = new A.SenderKeyAskPacer();
    const T = 1_000_000;
    for (const [label, op, key, at] of [
      ['first ask', 'due', 'a', T], ['at once again', 'due', 'a', T], ['after 15 s', 'due', 'a', T + 15_000], ['after 15 s more', 'due', 'a', T + 30_000],
      ['30 s after that', 'due', 'a', T + 60_000], ['and 60 s', 'due', 'a', T + 120_000], ['120 s', 'due', 'a', T + 240_000], ['120 s again (capped)', 'due', 'a', T + 360_000],
      ['another key', 'due', 'b', T + 360_001], ['next due of both', 'next', 'a,b', 0], ['next due of none', 'next', 'zz', 0], ['forget a', 'forget', 'a', 0],
      ['a after forgetting', 'due', 'a', T + 360_002], ['a clock gone back', 'due', 'b', T], ['next due of nothing', 'next', '', 0],
    ] as Array<[string, string, string, number]>) {
      if (op === 'due') await add(`pacer: ${label}`, 'pacerDue', { key, now: at }, () => pacer.due(key, at));
      else if (op === 'next') await add(`pacer: ${label}`, 'pacerNext', { keys: key ? key.split(',') : [] }, () => pacer.nextDue(key ? key.split(',') : []));
      else await add(`pacer: ${label}`, 'pacerForget', { key }, () => pacer.forget(key));
    }
    const full = new A.SenderKeyAskPacer();
    for (let i = 0; i < 258; i++) full.due(`k${i}`, T);
    await add('pacer: 258 keys, the oldest gave way', 'pacerFill', { n: 258, now: T }, () => [full.nextDue(['k0']), full.nextDue(['k1']), full.nextDue(['k2']), full.nextDue(['k257'])]);
    await add('pacer key', 'pacerKey', { channelId: 'ch-1', author: 'AC-1' }, () => A.askPacerKey('ch-1', 'AC-1'));

    // ── whom a scan asks ───────────────────────────────────────────────────
    const members = [
      { deviceId: 'AC-ME' }, { deviceId: 'AC-1' }, { deviceId: 'AC-2', memberDevices: { devices: [{ deviceId: 'AC-2b' }] } }, { deviceId: 'aregoland' },
      ...Array.from({ length: 20 }, (_, i) => ({ deviceId: `AC-M${i}` })),
    ];
    for (const [label, authors, at] of [
      ['two authors', ['AC-1', 'AC-2'], T], ['the same again at once', ['AC-1', 'AC-2'], T + 1], ['a member\'s second device', ['AC-2b'], T],
      ['this device, aregoland, a stranger, empty, doubles', ['AC-ME', 'aregoland', 'AC-STRANGER', '', 'AC-1', 'AC-1'], T + 20_000],
      ['twenty members at once', Array.from({ length: 20 }, (_, i) => `AC-M${i}`), T + 30_000], ['nobody', [], T + 40_000],
    ] as Array<[string, string[], number]>) {
      const sent: string[] = [];
      const nodes: string[][] = [];
      await add(`scan: ${label}`, 'scan', { members, authors, me: 'AC-ME', now: at }, () => A.askForMissingSenderKeys({
        space: { id: 'space-1', members } as never, channelId: 'ch-scan', authorDeviceIds: authors, myDeviceId: 'AC-ME', now: at,
        send: async (t) => { sent.push(t); }, askNodes: async (_s, _c, ids) => { nodes.push(ids); return []; },
      }), () => ({ sent: JSON.stringify(sent), nodes: JSON.stringify(nodes) }));
    }
    await add('scan: a send that throws', 'scan', { members, authors: ['AC-M0'], me: 'AC-ME', now: T + 900_000 }, () => A.askForMissingSenderKeys({
      space: { id: 'space-1', members } as never, channelId: 'ch-throw', authorDeviceIds: ['AC-M0'], myDeviceId: 'AC-ME', now: T + 900_000,
      send: async () => { throw new Error('offline'); }, askNodes: async () => { throw new Error('node offline'); },
    }));

    // ── the author's answer ────────────────────────────────────────────────
    const house = {
      id: 'space-1', founderId: 'AC-ME',
      members: [
        { deviceId: 'AC-ME', role: 'founder', roles: ['founder'] }, { deviceId: 'AC-1', role: 'member', roles: ['member'] },
        { deviceId: 'AC-G', role: 'guest', roles: ['guest'] }, { deviceId: 'AC-2', role: 'member', memberDevices: { devices: [{ deviceId: 'AC-2b' }] } },
      ],
      channels: [
        { id: 'ch-all', name: 'Alle', isGlobal: true }, { id: 'ch-founders', name: 'Gründer', readRoles: ['founder'] }, { id: 'ch-ex', name: 'Ohne', public: true, excludedMemberIds: ['AC-1'] },
        { id: 'ch-members', name: 'Mitglieder', readRoles: ['member', 'founder'] },
      ],
      rooms: [{ id: 'room-1', name: 'Raum', channels: [{ id: 'ch-room', name: 'Raum-Kanal', public: true }] }],
    };
    const limiter = new A.SenderKeyAnswerLimiter();
    const answers: string[] = [];
    let clock = T;
    for (const [label, payload, envelope, asker, haveKey] of [
      ['an ask from a member', ok, 'space-1', 'AC-1', true], ['the same at once', ok, 'space-1', 'AC-1', true],
      ['a malformed one', { ...ok, v: 2 }, 'space-1', 'AC-1', true], ['the wrong house', ok, 'space-2', 'AC-1', true],
      ['from this device', { ...ok, channel_id: 'ch-all' }, 'space-1', 'AC-ME', true], ['from aregoland', { ...ok, channel_id: 'ch-all' }, 'space-1', 'aregoland', true],
      ['from nobody', { ...ok, channel_id: 'ch-all' }, 'space-1', '', true], ['from a stranger', { ...ok, channel_id: 'ch-all' }, 'space-1', 'AC-X', true],
      ['an unknown channel', ok, 'space-1', 'AC-1', true], ['a channel for founders', { ...ok, channel_id: 'ch-founders' }, 'space-1', 'AC-1', true],
      ['a channel the asker is kept out of', { ...ok, channel_id: 'ch-ex' }, 'space-1', 'AC-1', true], ['no own key', { ...ok, channel_id: 'ch-all' }, 'space-1', 'AC-G', false],
      ['a member\'s second device', { ...ok, channel_id: 'ch-all' }, 'space-1', 'AC-2b', true], ['an unknown house', { ...ok, space_id: 'space-9' }, 'space-9', 'AC-1', true],
      ['the guest', { ...ok, channel_id: 'ch-all' }, 'space-1', 'AC-G', true], ['the guest again at once', { ...ok, channel_id: 'ch-all' }, 'space-1', 'AC-G', true],
      ['a members\' channel', { ...ok, channel_id: 'ch-members' }, 'space-1', 'AC-1', true], ['the guest in the members\' channel', { ...ok, channel_id: 'ch-members' }, 'space-1', 'AC-G', true],
      ['a room channel', { ...ok, channel_id: 'ch-room' }, 'space-1', 'AC-1', true], ['a public channel', { ...ok, channel_id: 'ch-ex' }, 'space-1', 'AC-2b', true],
    ] as Array<[string, unknown, string, string, boolean]>) {
      clock += 1000;
      const at = clock;
      answers.length = 0;
      await add(`answer: ${label}`, 'answer', { payload, envelope, asker, me: 'AC-ME', now: at, haveKey, house },
        () => A.answerSenderKeyAsk(payload, { envelopeSpaceId: envelope, askerDeviceId: asker, myDeviceId: 'AC-ME', now: at }, {
          findSpace: (id) => (id === 'space-1' ? (house as never) : undefined), hasOwnKey: () => haveKey, limiter,
          distribute: (async (a: { memberIds: string[]; channelId: string }) => { answers.push(`${a.channelId}>${a.memberIds.join(',')}`); }) as never,
        }), () => ({ distributed: JSON.stringify([...answers]) }));
    }
    // The limiter on its own: 30 a minute, the window moving, 10 s per pair.
    const lim = new A.SenderKeyAnswerLimiter();
    const seq: boolean[] = [];
    for (let i = 0; i < 32; i++) seq.push(lim.allow(`AC-${i}`, 'ch', T + i));
    seq.push(lim.allow('AC-0', 'ch', T + 60_000));
    seq.push(lim.allow('AC-40', 'ch', T + 60_001));
    seq.push(lim.allow('AC-41', 'ch', T + 60_002));
    await add('limiter: 30 a minute, the window moving', 'limiterRun', { n: 32 }, () => seq);
    const pair = new A.SenderKeyAnswerLimiter();
    await add('limiter: one pair, 9.999 s and 10 s', 'limiterPair', {}, () => [pair.allow('AC-1', 'ch', T), pair.allow('AC-1', 'ch', T + 9_999), pair.allow('AC-1', 'ch', T + 10_000), pair.allow('AC-1', 'ch-2', T + 10_000)]);

    return { note: 'sender-key-ask (4930f): each step one function of sender-key-ask.ts with its arguments and answer; pacer and limiter steps in order on one instance; scans and answers with what they sent.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`sender-key-ask: no step where ${what}`); };
  any('an ask was answered', steps.some((s) => s.fn === 'answer' && s.ret === '"answered"'));
  any('an ask was throttled', steps.some((s) => s.fn === 'answer' && s.ret === '"throttled"'));
  any('the pacer held', steps.some((s) => s.fn === 'pacerDue' && s.ret === 'false'));
  if (steps.length < 60) problems.push(`sender-key-ask: only ${steps.length} steps`);
  return problems;
}
