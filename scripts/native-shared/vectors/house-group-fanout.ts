/**
 * The circle's group event fan-out and the attachment ids, slice e (N2,
 * 4014e; card 6 part 7e for card 11): written by the web app's own functions
 * in `group-fanout.ts` and `group-attachments.ts` —
 *
 * * what an event to the members sends, in order: the frame around the
 *   caller's part (`_t`, the group, my device, my name, the time), for
 *   `member_added` the full invitation to the new member (meta and the
 *   member list, not waited for) and the event to the rest, each split by
 *   whether its recipient may see my name (`facts.mayCarry`) — the sent
 *   form; the same split alone; whether every recipient is served by the
 *   delivery door's outcome;
 * * an attachment id from ten random bytes and what the orphan run lists of
 *   one stored blob.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`) and its answer (`ret`, JSON text, or `throws <name>`).
 * The sending, the founder proof's refresh, the blob store and the queues
 * (card 11's `attachments.rs`) stay where they are.
 *
 * Since 4014e these functions are adapters over the core
 * (`core/src/cards/house/group_fanout.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_group_fanout.rs`).
 */

const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));
type Facts = { mayCarry?: string[] };
type Case = { fn: string; args: Record<string, string>; ret: string | null; facts?: Facts };

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const Q = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const N = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const G = 'group-0123456789abcdef01234567';
const TS = '2026-11-06T10:00:00.000Z';
const t = (id: string) => ({ deviceId: id, roomId: [ME, id].sort().join(':') });

export async function build() {
  const g = globalThis as Record<string, unknown>;
  if (!g.window) g.window = globalThis;
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards?.();
  const F = await import('../../../src/app/lib/group-fanout');
  const A = await import('../../../src/app/lib/group-attachments');
  const cases: Case[] = [];
  const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown, facts?: Facts) => {
    const argText: Record<string, string> = {};
    for (const [k, v] of Object.entries(args)) {
      const x = J(v);
      if (x !== undefined) argText[k] = x;
    }
    const fresh = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]));
    let ret: string | null;
    try {
      const v = run(fresh);
      ret = v === undefined ? null : JSON.stringify(v);
    } catch (err) {
      ret = `throws ${(err as Error)?.name ?? 'Error'}`;
    }
    cases.push(facts ? { fn, args: argText, ret, facts } : { fn, args: argText, ret });
  };

  const MES: unknown[] = [{ deviceId: ME, displayName: 'Ana' }, { deviceId: ME, displayName: '' }, { deviceId: ME, displayName: { first: 'Ana' } }];
  const RECIPIENTS: unknown[] = [[], [t(P)], [t(P), t(Q)], [t(P), t(Q), t(N)], [t(N)], [t(P), t(P)]];
  const PARTIALS: unknown[] = [
    { action: 'left' }, { action: 'renamed', name: 'Kreis 2' }, { action: 'member_added', member: { deviceId: N, displayName: 'Neu', role: 'member' } },
    { action: 'member_added', member: { deviceId: 'nobody-here', displayName: 'X' } }, { action: 'member_added' }, { action: 'member_added', member: null },
    { action: 'member_removed', member: { deviceId: Q } }, { action: 'left', senderName: 'forged', _t: 'other', groupId: 'other-group', ts: 'old' },
  ];
  const MEMBERS: unknown = [
    { deviceId: ME, displayName: 'Ana', role: 'owner', avatar: 'a.png', extra: 'weg' },
    { deviceId: P, displayName: 'Pia', role: 'member' }, { deviceId: N, displayName: 'Neu', role: 'member', avatar: undefined },
  ];
  const META: unknown = { name: 'Kreis', createdAt: 1, founderProof: { sig: 'x' } };
  const FACTS: Facts[] = [{ mayCarry: [] }, { mayCarry: [P, N] }, { mayCarry: [P, Q, N] }];
  for (const f of FACTS) {
    for (const me of MES) {
      for (const recipients of RECIPIENTS) {
        for (const partial of PARTIALS) {
          add('groupEventSends', { me, groupId: G, partial, recipients, ts: TS, members: MEMBERS, groupMeta: META },
            (a) => F.groupEventSends(a.me as never, a.groupId as string, a.partial as never, a.recipients as never, a.ts as string, a.members as never, a.groupMeta as never, (d) => f.mayCarry!.includes(d)), f);
        }
      }
    }
    for (const recipients of RECIPIENTS) {
      for (const evt of [{ _t: 'group_event', groupId: G, senderDeviceId: ME, senderName: 'Ana', ts: TS, action: 'left' }, { _t: 'group_event', groupId: G, senderName: '', action: 'left' }, { senderName: { first: 'A' } }]) {
        add('nameGateParts', { evt, recipients }, (a) => F.nameGateParts(a.evt as never, a.recipients as never, (d) => f.mayCarry!.includes(d)), f);
      }
    }
  }
  for (const recipients of RECIPIENTS) {
    for (const outcome of [
      { targets: [{ deviceId: P }, { deviceId: Q }, { deviceId: N }], pendingDeviceIds: [], parkedDeviceIds: [] },
      { targets: [{ deviceId: P }], pendingDeviceIds: [], parkedDeviceIds: [] },
      { targets: [{ deviceId: P }, { deviceId: Q }], pendingDeviceIds: [Q], parkedDeviceIds: [Q] },
      { targets: [{ deviceId: P }, { deviceId: Q }], pendingDeviceIds: [Q], parkedDeviceIds: [] },
      { targets: [], pendingDeviceIds: [], parkedDeviceIds: [] },
    ]) add('groupFanoutServed', { recipients, outcome }, (a) => F.groupFanoutServed(a.recipients as never, a.outcome as never));
  }
  for (const random of [Array(10).fill(0), Array(10).fill(255), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [16, 15, 160, 10, 171, 205, 239, 0, 1, 127]]) {
    add('attachmentIdOf', { random }, (a) => A.attachmentIdOf(a.random as number[]));
  }
  for (const [key, blob] of [['att-1', { groupId: G, scope: 'group' }], ['att-2', { groupId: G, scope: 'task' }], [5, { groupId: 5 }], ['att-3', undefined], ['att-4', null], ['att-5', { scope: 'TASK' }], [null, {}]] as const) {
    add('attachmentListingEntry', { key, blob }, (a) => A.attachmentListingEntry(a.key, a.blob as never));
  }
  return {
    note: 'Card 6 / card 11 group event fan-out and attachment ids (4014e): every case is one web function (fn), its arguments as JSON text (absent = undefined), its answer ret (JSON text, null = undefined, or throws <name>), whom my name may reach as facts (mayCarry).',
    sources: ['src/app/lib/group-fanout.ts', 'src/app/lib/group-attachments.ts'],
    cases,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const any = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-group-fanout: no case where ${what}`);
  };
  any('a new member got the invitation', (c) => c.fn === 'groupEventSends' && (c.ret ?? '').includes('group_announce'));
  any('a name was held back', (c) => c.fn === 'nameGateParts' && (c.ret ?? '').includes('"senderName":""'));
  any('a recipient was not served', (c) => c.fn === 'groupFanoutServed' && c.ret === 'false');
  if (doc.cases.length < 400) problems.push(`house-group-fanout: only ${doc.cases.length} cases`);
  return problems;
}
