/**
 * House chat and calls, slice a (N2, 4014a; card 6 part 7a): the ring and
 * key rules of the group call and the house call's guest line, written by
 * the web app's own functions —
 *
 * * `group-call-ring-gate.ts`: whether a circle group is really mine on this
 *   device (`groupNotMineReason`, `groupCountsAsMine`) and whether a ring
 *   naming a group passes (`groupRingRefusal`, `groupRingAllowedFrom`);
 * * `group-ring-give-up.ts`: when a ring gives up (`createRingGiveUp`, driven
 *   event by event);
 * * `group-call.ts`: the virtual id of a group call and its channel, to whom
 *   the own key goes and what each message carries (`groupCallKeyPlan`, the
 *   sent form), where a received key goes and the record it is filed as (the
 *   stored form);
 * * `house-call-guest.ts`: the house call's channel, whether a key over the
 *   guest line may be filed, filed / parked / dropped, and what becomes of
 *   the parked keys when the call changes.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`) and its answer (`ret`, JSON text, `null` for
 * `undefined`, or `throws <name>`). `facts` are what other cards answer,
 * as tables: `blocked` ids (card 4), `removed` groups (the removal
 * tombstone), `ended` [group, me] pairs (my membership ended), `known`
 * [id, me] pairs (NOT an unknown sender, card 4's contact rule), `proven`
 * [member, peer] pairs (the peer proven to be the member's account), `further`
 * own ids that are a profile, `mayCarry` peers that may see my name. A pair
 * not in its table answers `false`.
 *
 * Since 4014a these functions are adapters over the core
 * (`core/src/cards/house/call_ring.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_call_ring.rs`).
 */

const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));

type Facts = {
  blocked?: unknown[];
  removed?: unknown[];
  ended?: unknown[][];
  known?: unknown[][];
  proven?: unknown[][];
  further?: unknown[];
  mayCarry?: unknown[];
};
type Case = { fn: string; args: Record<string, string>; ret: string | null; facts?: Facts };

const has = (list: unknown[] | undefined, ...v: unknown[]) => {
  const key = JSON.stringify(v.length === 1 ? v[0] : v);
  return (list ?? []).some((x) => JSON.stringify(x) === key);
};

// ── the ring gate's world ───────────────────────────────────────────────────
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const ME2 = 'a2a2a2a2a2a2a2a2a2a2a2a2'; // my other device
const OWNER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const PEER = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const PEER2 = 'c2c2c2c2c2c2c2c2c2c2c2c2'; // PEER's other device
const STRANGER = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const G = 'group-0123456789abcdef01234567';
const GB = 'group-g0123456789abcdef01234567fedcba9876543210';
const GF = 'fg-0123456789abcdef01234567';

const m = (deviceId: unknown, role: unknown = 'member') => ({ deviceId, role });
const META = { name: 'Kreis', createdAt: 1 };
const LISTS: [string, unknown][] = [
  ['me and an owner', [m(OWNER, 'owner'), m(ME), m(PEER)]],
  ['my other device', [m(OWNER, 'owner'), m(ME2), m(PEER)]],
  ['I own it', [m(ME, 'owner'), m(PEER)]],
  ['my other device owns it', [m(ME2, 'owner'), m(PEER)]],
  ['two owners', [m(STRANGER, 'owner'), m(OWNER, 'owner'), m(ME), m(PEER)]],
  ['no owner', [m(ME), m(PEER)]],
  ['not me', [m(OWNER, 'owner'), m(PEER)]],
  ['empty', []],
  ['an admin is no owner', [m(OWNER, 'admin'), m(ME), m(PEER)]],
  ['odd ids', [m(5, 'owner'), m(null), m(ME), m(PEER, 'OWNER')]],
];
const METAS: unknown[] = [META, { ...META, arrival: { byContact: true } }, { ...META, arrival: { byContact: 'true' } }, { ...META, arrival: null }, null, undefined, 'x', 0];
const FACTS: [string, Facts][] = [
  ['nothing', {}],
  ['owner a contact', { known: [[OWNER, ME]] }],
  ['the stranger a contact', { known: [[STRANGER, ME]] }],
  ['owner a contact, removed', { known: [[OWNER, ME]], removed: [G, GB, GF] }],
  ['owner a contact, ended', { known: [[OWNER, ME]], ended: [[G, ME], [GB, ME], [GF, ME]] }],
  ['owner a contact, peer blocked', { known: [[OWNER, ME]], blocked: [PEER, PEER2] }],
  ['owner a contact, peer2 proven', { known: [[OWNER, ME]], proven: [[PEER, PEER2]] }],
  ['owner a contact, the wrong pair proven', { known: [[OWNER, ME]], proven: [[PEER2, PEER]] }],
];

export async function build() {
  const g = globalThis as Record<string, unknown>;
  if (!g.window) g.window = globalThis;
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards?.();
  const Gate = await import('../../../src/app/lib/group-call-ring-gate');
  const GiveUp = await import('../../../src/app/lib/group-ring-give-up');
  const Call = await import('../../../src/app/lib/group-call');
  const Guest = await import('../../../src/app/lib/house-call-guest');
  const Live = await import('../../../src/app/lib/group-call-live');

  const cases: Case[] = [];
  const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown, facts?: Facts) => {
    const argText: Record<string, string> = {};
    for (const [k, v] of Object.entries(args)) {
      const t = J(v);
      if (t !== undefined) argText[k] = t;
    }
    // The web gets the arguments as the core does: fresh from JSON.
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
  const gateFacts = (f: Facts, a: Record<string, unknown>) => ({
    meta: a.meta,
    members: a.members,
    own: a.own as string[],
    blocked: (id: string) => has(f.blocked, id),
    removed: (gid: string) => has(f.removed, gid),
    ended: (gid: string, me: string) => has(f.ended, gid, me),
    unknown: (id: string, me: string) => !has(f.known, id, me),
    accountProven: (member: string, peer: string) => has(f.proven, member, peer),
  });

  // ── is the group mine ──
  for (const [, f] of FACTS) {
    for (const gid of [G, GB, GF]) {
      for (const [, members] of LISTS) {
        for (const meta of METAS) {
          for (const own of [[ME], [ME, ME2]]) {
            const args = { groupId: gid, myDeviceId: ME, meta, members, own };
            add('groupNotMineReason', args, (a) => Gate.groupNotMineReasonFrom(a.groupId as string, a.myDeviceId as string, gateFacts(f, a)), f);
          }
        }
      }
    }
  }
  // ids and devices the gate refuses before it reads anything
  for (const gid of ['', 'room-x', 'space-1', 'GROUP-x', 'gb-0123', 5, null, undefined, true, [G], { id: G }]) {
    for (const me of [ME, '', undefined]) {
      add('groupNotMineReason', { groupId: gid, myDeviceId: me, meta: META, members: LISTS[0][1], own: [ME] },
        (a) => Gate.groupNotMineReasonFrom(a.groupId as string, a.myDeviceId as string, gateFacts({ known: [[OWNER, ME]] }, a)), { known: [[OWNER, ME]] });
    }
  }
  // stored shapes the web could not read
  for (const members of [null, undefined, 'abc', 5, { a: 1 }, [null], [5], ['x'], [{}], [{ deviceId: ME }, null]]) {
    for (const meta of [META, { ...META, arrival: { byContact: true } }]) {
      const f: Facts = { known: [[OWNER, ME]] };
      add('groupNotMineReason', { groupId: G, myDeviceId: ME, meta, members, own: [ME] }, (a) => Gate.groupNotMineReasonFrom(a.groupId as string, a.myDeviceId as string, gateFacts(f, a)), f);
    }
  }

  // ── does a ring pass ──
  for (const [, f] of FACTS) {
    for (const [, members] of LISTS) {
      for (const meta of [META, { ...META, arrival: { byContact: true } }, null]) {
        for (const peer of [PEER, PEER2, OWNER, STRANGER, ME, '']) {
          const args = { groupId: G, peerId: peer, myDeviceId: ME, meta, members, own: [ME, ME2] };
          add('groupRingRefusal', args, (a) => Gate.groupRingRefusalFrom(a.groupId, a.peerId as string, a.myDeviceId as string, gateFacts(f, a)), f);
        }
      }
    }
  }
  for (const gid of ['', 5, null, undefined, [G], { g: G }, 'room-x', GB]) {
    for (const peer of [PEER, '', undefined]) {
      const f: Facts = { known: [[OWNER, ME]] };
      add('groupRingRefusal', { groupId: gid, peerId: peer, myDeviceId: ME, meta: META, members: LISTS[0][1], own: [ME] },
        (a) => Gate.groupRingRefusalFrom(a.groupId, a.peerId as string, a.myDeviceId as string, gateFacts(f, a)), f);
    }
  }
  for (const members of [[null], [5], [{ role: 'owner' }], 'abc']) {
    const f: Facts = { known: [[OWNER, ME]] };
    add('groupRingRefusal', { groupId: G, peerId: STRANGER, myDeviceId: ME, meta: { arrival: { byContact: true } }, members: [m(ME), ...(Array.isArray(members) ? members : [])], own: [ME] },
      (a) => Gate.groupRingRefusalFrom(a.groupId, a.peerId as string, a.myDeviceId as string, gateFacts(f, a)), f);
  }

  // ── when a ring gives up ──
  const SEQS: unknown[][] = [
    [], [['gaveUp', 'ecdh']], [['gaveUp', 'signal']], [['gaveUp', 'none']],
    [['gaveUp', 'ecdh'], ['gaveUp', 'ecdh']], [['gaveUp', 'ecdh'], ['gaveUp', 'signal']], [['gaveUp', 'signal'], ['gaveUp', 'ecdh']],
    [['rang'], ['gaveUp', 'ecdh'], ['gaveUp', 'ecdh']], [['gaveUp', 'ecdh'], ['rang'], ['gaveUp', 'ecdh']],
    [['gaveUp', 'ecdh'], ['gaveUp', 'ecdh'], ['gaveUp', 'ecdh'], ['gaveUp', 'ecdh']],
    [['gaveUp', 'none'], ['gaveUp', 'none'], ['gaveUp', 'ecdh'], ['gaveUp', 'ecdh']],
    [['gaveUp', 'ecdh'], ['gaveUp', 'none'], ['gaveUp', 'ecdh']],
    [['gaveUp', 5], ['gaveUp', null], ['gaveUp', 'ECDH']],
    [['rang'], ['rang'], ['gaveUp', 'none'], ['gaveUp', 'none']],
  ];
  for (const targets of [0, 1, 2, 3]) {
    for (const events of SEQS) {
      for (const push of [true, false]) {
        add('ringGiveUp', { targets, events, push }, (a) => {
          const fired: unknown[] = [];
          const r = GiveUp.createRingGiveUp(a.targets as number, () => fired.push('allFailed'), a.push ? () => fired.push('pushOnly') : undefined);
          const out: unknown[] = [];
          for (const e of a.events as unknown[][]) {
            const before = fired.length;
            if (e[0] === 'rang') r.rang();
            else r.gaveUp(e[1] as never);
            out.push(fired.slice(before));
          }
          return out;
        });
      }
    }
  }

  // ── a group call's ids ──
  const realGet = crypto.getRandomValues.bind(crypto);
  for (const bytes of [Array(12).fill(0), Array(12).fill(255), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [16, 15, 160, 10, 171, 205, 239, 0, 1, 127, 128, 254]]) {
    add('groupCallSpaceIdOf', { random: bytes }, (a) => {
      (crypto as { getRandomValues: unknown }).getRandomValues = (arr: Uint8Array) => { arr.set(a.random as number[]); return arr; };
      try { return Call.generateGroupCallSpaceId(); } finally { (crypto as { getRandomValues: unknown }).getRandomValues = realGet; }
    });
  }
  for (const id of ['group:ab', 'group:', 'group', 'Group:ab', 'space-1', '', 'call:group:ab', 5, null, undefined, ['group:'], {}]) {
    add('isGroupCallSpaceId', { id }, (a) => Call.isGroupCallSpaceId(a.id as string));
  }
  for (const id of ['group:ab', 'space-1', '', 5, null, undefined, true, ['a', 'b'], [null, 1], {}, 'ä🎉']) {
    add('groupCallChannelId', { callSpaceId: id }, (a) => Call.groupCallChannelId(a.callSpaceId as string));
    add('houseCallChannelId', { spaceId: id }, (a) => Guest.houseCallChannelId(a.spaceId as string));
  }

  // ── to whom the own key goes, and what it carries ──
  const OWN = { channelId: 'call:group:ab', keyBase64: 'a2V5', generatedAt: '2026-11-05T10:00:00.000Z' };
  const NAME_FACTS: Facts[] = [{}, { further: [ME] }, { mayCarry: [PEER] }, { mayCarry: [PEER, PEER2], further: [ME] }, { mayCarry: [PEER2] }];
  const PEER_LISTS: unknown[] = [[], [PEER], [PEER, PEER2], [ME, PEER], ['', PEER, null, PEER], [PEER, PEER], [STRANGER, PEER2, PEER]];
  for (const f of NAME_FACTS) {
    for (const peerIds of PEER_LISTS) {
      for (const channelId of ['call:group:ab', 'call:space-1']) {
        add('groupCallKeyPlan', { channelId, myDeviceId: ME, peerIds, own: OWN }, (a) => Call.groupCallKeyPlan(a.channelId as string, a.myDeviceId as string, a.peerIds as string[], a.own as never, {
          further: (me) => has(f.further, me),
          mayCarry: (peer) => has(f.mayCarry, peer),
        }), f);
      }
    }
  }
  add('groupCallKeyPlan', { channelId: 'c', myDeviceId: ME, peerIds: 'ab', own: OWN }, (a) => Call.groupCallKeyPlan(a.channelId as string, a.myDeviceId as string, a.peerIds as string[], a.own as never, { further: () => false, mayCarry: () => true }), { mayCarry: ['a', 'b'] });
  add('groupCallKeyPlan', { channelId: 'c', myDeviceId: ME, peerIds: null, own: OWN }, (a) => Call.groupCallKeyPlan(a.channelId as string, a.myDeviceId as string, a.peerIds as string[], a.own as never, { further: () => false, mayCarry: () => true }), {});
  add('groupCallKeyPlan', { channelId: 'c', myDeviceId: ME, peerIds: [PEER], own: null }, (a) => Call.groupCallKeyPlan(a.channelId as string, a.myDeviceId as string, a.peerIds as string[], a.own as never, { further: () => false, mayCarry: () => true }), {});
  add('groupCallKeyPlan', { channelId: 'c', myDeviceId: ME, peerIds: [PEER], own: { keyBase64: 5 } }, (a) => Call.groupCallKeyPlan(a.channelId as string, a.myDeviceId as string, a.peerIds as string[], a.own as never, { further: () => false, mayCarry: () => false }), {});

  // ── a key that arrives ──
  const KEY = { _t: 'group_call_key', channelId: 'call:group:ab', senderDeviceId: PEER, keyBase64: 'a2V5', generatedAt: '2026-11-05T10:00:00.000Z', senderName: { name: 'P' } };
  for (const channelId of ['call:group:ab', 'call:group:', 'call:space-1', 'call:groupx', '', 'call:GROUP:ab', 5, null, undefined, ['call:group:a']]) {
    add('groupCallKeyRoute', { msg: { ...KEY, channelId } }, (a) => Call.groupCallKeyRoute(a.msg as never));
  }
  for (const msg of [null, undefined, 5, 'x']) {
    add('groupCallKeyRoute', { msg }, (a) => Call.groupCallKeyRoute(a.msg as never));
  }
  for (const msg of [KEY, { ...KEY, extra: 'weg', senderName: undefined }, { channelId: 'call:group:ab' }, { ...KEY, keyBase64: 5, senderDeviceId: null }, {}, null]) {
    for (const at of ['2026-11-05T10:00:00.000Z', '']) {
      add('receivedGroupCallKey', { msg, receivedAt: at }, (a) => Call.receivedGroupCallKey(a.msg as never, a.receivedAt as string));
    }
  }

  // ── the house call's guest line ──
  const S = 'space-1';
  const CALLS: unknown[] = [
    null,
    { spaceId: S, guestIds: [], asGuest: false },
    { spaceId: S, guestIds: [PEER], asGuest: false },
    { spaceId: S, guestIds: [PEER, STRANGER], asGuest: false },
    { spaceId: S, guestIds: [], asGuest: true },
    { spaceId: 'space-2', guestIds: [PEER], asGuest: true },
  ];
  const CHANNELS: unknown[] = ['call:space-1', 'call:space-2', 'call:group:ab', 'space-1', '', 5, null];
  for (const call of CALLS) {
    for (const channelId of CHANNELS) {
      for (const sender of [PEER, STRANGER, '', 5]) {
        add('mayFileHouseCallKeyIn', { call, channelId, senderDeviceId: sender }, (a) => Guest.mayFileHouseCallKeyIn(a.call as never, a.channelId as string, a.senderDeviceId as string));
        add('houseCallKeyRouteIn', { call, channelId, senderDeviceId: sender, now: 1_000_000 }, (a) => Guest.houseCallKeyRouteIn(a.call as never, a.channelId as string, a.senderDeviceId as string, a.now as number));
      }
    }
  }
  for (const now of [0, 1.5, -1, 8.64e15]) {
    add('houseCallKeyRouteIn', { call: CALLS[1], channelId: 'call:space-1', senderDeviceId: PEER, now }, (a) => Guest.houseCallKeyRouteIn(a.call as never, a.channelId as string, a.senderDeviceId as string, a.now as number));
  }
  const PARKED: unknown[] = [
    [],
    [[PEER, { channelId: 'call:space-1', until: 1_030_000 }]],
    [[PEER, { channelId: 'call:space-1', until: 999_999 }], [STRANGER, { channelId: 'call:space-1', until: 1_000_000 }]],
    [[STRANGER, { channelId: 'call:space-1', until: 2_000_000 }], [PEER, { channelId: 'call:space-2', until: 2_000_000 }], [ME, { channelId: 'call:space-1', until: 2_000_000 }]],
  ];
  for (const call of CALLS) {
    for (const parked of PARKED) {
      add('parkedKeyFates', { call, parked, now: 1_000_000 }, (a) => Guest.parkedKeyFates(a.call as never, a.parked as never, a.now as number));
    }
  }
  // the real module's state, driven: a key parked before the roster names its sender
  add('guestLine', {}, () => {
    const filed: string[] = [];
    const t0 = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
      Guest.setActiveHouseCall({ spaceId: S, guestIds: [], asGuest: false });
      Guest.fileOrParkHouseCallKey('call:space-1', PEER, () => filed.push('peer-1'));
      Guest.fileOrParkHouseCallKey('call:space-1', PEER, () => filed.push('peer-2'));
      Guest.fileOrParkHouseCallKey('call:space-2', STRANGER, () => filed.push('wrong-call'));
      Guest.fileOrParkHouseCallKey('call:space-1', STRANGER, () => filed.push('stranger'));
      now += 10_000;
      Guest.setActiveHouseCall({ spaceId: S, guestIds: [PEER], asGuest: false });
      now += 40_000;
      Guest.setActiveHouseCall({ spaceId: S, guestIds: [PEER, STRANGER], asGuest: false });
      Guest.fileOrParkHouseCallKey('call:space-1', STRANGER, () => filed.push('stranger-now'));
      Guest.setActiveHouseCall(null);
      return { filed, guest: Guest.isActiveHouseCallGuest(PEER) };
    } finally {
      Date.now = t0;
    }
  });

  // 5984i: the group-call-live records' own rules.
  for (const [ats, now] of [[[1000], 1000], [[1000, 30_000], 50_000], [[1000], 70_000], [[100_000, 5000], 64_000], [[0], 59_500]] as const) {
    add('groupCallLiveSweepMs', { ats, now }, (a) => Live.groupCallLiveSweepMs(a.ats as number[], a.now as number));
  }
  for (const ended of [false, true]) for (const current of [null, 'call-1', 'call-2']) {
    add('groupCallLiveFile', { s: { ended, current, call: 'call-1' } }, (a) => Live.groupCallLiveFile(a.s as never));
  }
  for (const ended of [false, true]) for (const stale of [false, true]) for (const own of [false, true]) for (const mine of [false, true]) {
    add('groupCallLiveShown', { s: { ended, stale, own, mine } }, (a) => Live.groupCallLiveShown(a.s as never));
  }

  // 5984k: people per group call at most.
  add('maxGroupCallMembers', {}, () => Call.maxGroupCallMembers());

  return {
    note: 'Card 6 house chat and calls, slice a (4014a): every case is one web function (fn) with its arguments as JSON text (absent = undefined), its answer ret (JSON text, null = undefined, or throws <name>) and the other cards\' answers as tables (facts; a pair not listed is false; `known` = not an unknown sender).',
    sources: ['src/app/lib/group-call-ring-gate.ts', 'src/app/lib/group-ring-give-up.ts', 'src/app/lib/group-call.ts', 'src/app/lib/house-call-guest.ts', 'src/app/lib/group-call-live.ts'],
    cases,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const any = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-call-ring: no case where ${what}`);
  };
  for (const reason of ['"keine-gruppen-kennung"', '"gruppe-nicht-hier"', '"gruppe-entfernt"', '"mitgliedschaft-beendet"', '"ich-nicht-in-liste"', '"kein-gruender-in-liste"', '"gruender-kein-kontakt"']) {
    any(`a group is not mine for ${reason}`, (c) => c.fn === 'groupNotMineReason' && c.ret === reason);
  }
  any('a group is mine', (c) => c.fn === 'groupNotMineReason' && c.ret === 'null');
  for (const reason of ['"ohne-gruppe"', '"ohne-absender"', '"blockiert"', '"absender-nicht-in-liste"']) {
    any(`a ring is refused for ${reason}`, (c) => c.fn === 'groupRingRefusal' && c.ret === reason);
  }
  any('a ring passes', (c) => c.fn === 'groupRingRefusal' && c.ret === 'null');
  any('a ring gave up', (c) => c.fn === 'ringGiveUp' && (c.ret ?? '').includes('allFailed'));
  any('a ring settled on the push', (c) => c.fn === 'ringGiveUp' && (c.ret ?? '').includes('pushOnly'));
  any('a key went with the profile name', (c) => c.fn === 'groupCallKeyPlan' && (c.ret ?? '').includes('"name":"as"'));
  any('a house key was parked', (c) => c.fn === 'houseCallKeyRouteIn' && (c.ret ?? '').includes('park'));
  any('a parked key was filed', (c) => c.fn === 'parkedKeyFates' && (c.ret ?? '').includes('"file"'));
  any('something threw', (c) => String(c.ret).startsWith('throws'));
  if (doc.cases.length < 3000) problems.push(`house-call-ring: only ${doc.cases.length} cases`);
  return problems;
}
