/**
 * The house call manager's decisions beside the call machine, slice f (N2,
 * 4014f; card 6 part 7f): written by the web app's own functions in
 * `space-call-manager.ts` — the buffer of sealed SDP/ICE waiting for their
 * key (at most 200, the oldest out; a flush hands on what is not a minute
 * old, an SDP to its chain and an ICE to its handler, nothing else), the
 * candidates that arrive before their peer (64 peers, 64 each), what an offer
 * does (answer on the live connection, replace a stale one, open a new one),
 * glare (the smaller device id is polite and rolls back), when an answer is
 * taken, whose tiles the call shows from the server's roster, and the call's
 * key channel.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`) and its answer (`ret`, JSON text, or `throws <name>`).
 * The peer connections, tracks, workers, the SFU and the machine itself
 * (`core/src/calls/house.rs`, 3851k) are not in here.
 *
 * Since 4014f these functions are adapters over the core
 * (`core/src/cards/house/call_signals.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_call_signals.rs`).
 */
const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));
type Case = { fn: string; args: Record<string, string>; ret: string | null };

const NOW = 1_793_000_000_000;
const sdp = (i: number) => ({ type: 'space_call_sdp', fromId: `p${i}`, sdpType: 'offer', sealed: { iv: 'i', ct: `c${i}` } });
const ice = (i: number) => ({ type: 'space_call_ice', fromId: `p${i}`, sealed: { iv: 'i', ct: `x${i}` } });

export async function build() {
  const g = globalThis as Record<string, unknown>;
  if (!g.window) g.window = globalThis;
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards?.();
  const M = await import('../../../src/app/lib/space-call-manager');
  const cases: Case[] = [];
  const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown) => {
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
    cases.push({ fn, args: argText, ret });
  };

  const full = Array.from({ length: 200 }, (_, i) => ({ msg: i % 2 ? ice(i) : sdp(i), at: NOW - i * 1000 }));
  for (const pending of [[], [{ msg: sdp(1), at: NOW - 5 }], full.slice(0, 199), full]) {
    for (const msg of [sdp(9), ice(9), { type: 'other' }, null]) add('sealedSignalBuffer', { pending, msg, now: NOW }, (a) => M.sealedSignalBuffer(a.pending as never, a.msg, a.now as number));
  }
  const mixed = [
    { msg: sdp(1), at: NOW - 59_999 }, { msg: ice(2), at: NOW - 60_000 }, { msg: sdp(3), at: NOW - 60_001 }, { msg: { type: 'space_call_offer' }, at: NOW },
    { msg: null, at: NOW }, { msg: 5, at: NOW }, { msg: ice(4), at: NOW + 5000 }, { msg: { type: 'SPACE_CALL_SDP' }, at: NOW }, { msg: sdp(5), at: 'x' },
  ];
  for (const now of [NOW, NOW + 120_000, 0]) for (const pending of [[], mixed, full]) add('sealedSignalFlush', { pending, now }, (a) => M.sealedSignalFlush(a.pending as never, a.now as number));
  const peers = (n: number, each = 1) => Array.from({ length: n }, (_, i) => [`p${i}`, Array.from({ length: each }, (_, j) => ({ candidate: `c${j}` }))]);
  for (const early of [[], peers(3), peers(64), peers(63), [['p0', Array.from({ length: 64 }, (_, j) => ({ candidate: `c${j}` }))]]]) {
    for (const peerId of ['p0', 'p2', 'new']) add('earlyIceAdd', { early, peerId, candidate: { candidate: 'z', sdpMid: '0' } }, (a) => M.earlyIceAdd(a.early as never, a.peerId as string, a.candidate));
  }
  for (const existing of [null, { signalingState: 'stable', hasRemote: true }, { signalingState: 'stable', hasRemote: false }, { signalingState: 'closed', hasRemote: true },
    { signalingState: 'have-local-offer', hasRemote: true }, { signalingState: 'have-remote-offer', hasRemote: false }]) add('sdpOfferPlan', { existing }, (a) => M.sdpOfferPlan(a.existing as never));
  for (const me of ['a1', 'b1', 'b1b', '', null, 'B1', 'ä']) for (const peer of ['b1', 'a1', 'b1', 'b']) for (const state of ['have-local-offer', 'stable', 'have-remote-offer', 'closed']) {
    add('renegotiationPlan', { myDeviceId: me, peerId: peer, signalingState: state }, (a) => M.renegotiationPlan(a.myDeviceId as string, a.peerId as string, a.signalingState as string));
  }
  for (const peer of [null, { signalingState: 'have-local-offer' }, { signalingState: 'stable' }, { signalingState: 'closed' }]) add('sdpAnswerPlan', { peer }, (a) => M.sdpAnswerPlan(a.peer as never));
  for (const mode of ['mesh', 'sfu']) for (const sfuStranded of [false, true]) for (const myDeviceId of ['a1', null]) {
    add('callParticipantIds', { view: { mode, sfuStranded, participantIds: ['a1', 'b1', 'c1', 'a1'], myDeviceId } }, (a) => M.callParticipantIds(a.view as never));
  }
  for (const spaceId of ['space-1', '', null, 'group:ab']) add('callChannelOf', { spaceId }, (a) => M.callChannelOf(a.spaceId as string));
  return {
    note: 'Card 6 house call manager decisions (4014f): every case is one web function (fn), its arguments as JSON text (absent = undefined), its answer ret (JSON text, null = undefined, or throws <name>).',
    sources: ['src/app/lib/space-call-manager.ts'],
    cases,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const any = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-call-signals: no case where ${what}`);
  };
  any('glare rolled back', (c) => c.fn === 'renegotiationPlan' && c.ret === '"rollback"');
  any('glare was ignored', (c) => c.fn === 'renegotiationPlan' && c.ret === '"ignore"');
  any('a stale signal was dropped', (c) => c.fn === 'sealedSignalFlush' && c.ret === '[]' && (c.args.pending ?? '').length > 2);
  if (doc.cases.length < 150) problems.push(`house-call-signals: only ${doc.cases.length} cases`);
  return problems;
}
