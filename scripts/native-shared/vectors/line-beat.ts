/**
 * The live line's beat (4454b, card 0 part `line`): how long a dropped line
 * waits before it is built again, how a burst of pair rooms is staggered,
 * the WebRTC renegotiate ladder with its notes, and the inbox line's watch
 * list — written by the web app's own functions:
 *
 *   * `reconnect-plan.ts` — `erzeugeWiederverbindePlan().nachAbbruch` over
 *     lifetimes (short, stable, not finite) and fixed random draws, with the
 *     defaults and with a caller's own base/cap/stable (the channel line);
 *     each step records the failures before and after and the wait;
 *   * `connect-stagger.ts` — `connectStaggerDelayMs` over a grid,
 *     `preferRooms`, and `staggerConnects`' plan (which room at which delay,
 *     doubles once) under a recording timer;
 *   * `renegotiate-ladder.ts` — the ladder walked as the P2P manager walks
 *     it (delay, next step, the cleanup's state) and every note; since 5984aw
 *     also the arm gate (`renegotiateMayArm`), the glare role
 *     (`isPairInitiator`) and the build's freshness (`renegotiateBuildFresh`);
 *   * `line-transitions.ts` (5984ax) — the room's count after joined /
 *     peer_joined / peer_left, the presence reading, the gates back to
 *     'waiting', what a pc state and a channel close mean for the line;
 *   * `presence-watch-list.ts` — the list over seeded stores (children,
 *     guardians and their devices, outbox targets with their houses, house
 *     members, contacts) and the contacts' rotation past the server's 200.
 *     The rotation is module state, so this writer runs in a process of its
 *     own and the replay carries it from call to call in file order.
 *
 * Every answer is recorded as JSON TEXT. Since 4454b these functions are
 * adapters over the core; the committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_line_beat.rs`).
 */
import { FIXED_NOW, installEnv, p256FromScalar, pattern } from './env';

type Rec = Record<string, unknown>;
/** A number as the core takes it: JSON has no Infinity or NaN, so those travel as their names. */
const jsNum = (n: number): number | string => (Number.isFinite(n) ? n : String(n));

/** One reconnect scenario: [lifetime, random] per drop. */
const RECONNECT: Array<{ label: string; opt?: { basisMs?: number; deckelMs?: number; stabilMs?: number }; drops: Array<[number, number]> }> = [
  { label: 'refused at the gate, again and again (warm-up to the cap)', drops: Array.from({ length: 12 }, (_, i): [number, number] => [5, i % 2 ? 1 : 0]) },
  { label: 'a stable line starts over', drops: [[5, 0.5], [5, 0.5], [5, 0.5], [10_000, 0.5], [9_999, 0.5], [60_000, 0.5]] },
  { label: 'lifetime not finite never resets', drops: [[5, 1], [Infinity, 1], [NaN, 1], [-Infinity, 1], [-3, 1]] },
  { label: 'forty and more failures sit on the cap', drops: Array.from({ length: 45 }, (_, i): [number, number] => [0, (i * 37 % 100) / 100]) },
  { label: 'the channel line overrides the cap', opt: { deckelMs: 60_000 }, drops: Array.from({ length: 8 }, (): [number, number] => [1, 0.999]) },
  { label: 'own base and stable', opt: { basisMs: 1_000, stabilMs: 500, deckelMs: 7_000 }, drops: [[100, 0.25], [100, 0.75], [499, 0.1], [500, 0.9], [100, 0.3333], [100, 0.6666], [100, 0.5]] },
  { label: 'rounding at the half', opt: { basisMs: 2 }, drops: [[0, 0], [0, 0.5], [0, 1], [0, 0.2], [0, 0.6]] },
];

const STAGGER_GRID: Array<[number, number]> = [];
for (const total of [0, 1, 2, 3, 5, 17, 18, 19, 40, 200]) for (const index of [-1, 0, 1, 2, 4, 16, 17, 18, 39, 199]) STAGGER_GRID.push([index, total]);
STAGGER_GRID.push([1.5, 4], [3, 2.5], [2, 1.0001]);

const PREFER: Array<[string[], string[]]> = [
  [[], []],
  [['a', 'b', 'c'], []],
  [['a', 'b', 'c'], ['c']],
  [['a', 'b', 'a', 'c', 'b'], ['b', 'x']],
  [['r1', 'r2', 'r3', 'r4'], ['r4', 'r2']],
  [['', 'a', ''], ['']],
];

const STAGGER_RUNS: string[][] = [
  [],
  ['only'],
  ['a', 'b', 'c'],
  ['a', 'a', 'b', 'a', 'c', 'b'],
  Array.from({ length: 25 }, (_, i) => `room-${i}`),
];

/** The ladder as `scheduleRenegotiate` / `armRenegotiateCleanup` walk it. */
const LADDER_RUNS: Array<{ label: string; start: { attempts: number; slow: boolean }; tries: number }> = [
  { label: 'from a fresh start through the fast ladder into the slow loop', start: { attempts: 0, slow: false }, tries: 14 },
  { label: 'a stored count past the ladder', start: { attempts: 9, slow: false }, tries: 3 },
  { label: 'a negative count', start: { attempts: -2, slow: false }, tries: 2 },
  { label: 'slow with a small count', start: { attempts: 1, slow: true }, tries: 3 },
  { label: 'slow far out', start: { attempts: 40, slow: true }, tries: 2 },
];

const LATE = [0, 9_999, 10_000, 10_001, 124_000, 1_500, 10_499.9, 10_500, NaN, Infinity, -50_000];
const PAUSE: Array<{ lineOpen: boolean; peersInRoom: number | undefined }> = [
  { lineOpen: false, peersInRoom: 0 }, { lineOpen: false, peersInRoom: undefined }, { lineOpen: true, peersInRoom: 0 },
  { lineOpen: true, peersInRoom: 1 }, { lineOpen: true, peersInRoom: undefined },
];
const ROOM_PAUSE: Array<{ roomJoined: boolean; rejection: string | undefined }> = [
  { roomJoined: true, rejection: 'proof_required' }, { roomJoined: false, rejection: 'proof_required' },
  { roomJoined: false, rejection: undefined }, { roomJoined: false, rejection: '' }, { roomJoined: true, rejection: undefined },
];
const HANG: Array<{ channelState: string | undefined; pcState: string | undefined; step: string | undefined }> = [
  { channelState: 'open', pcState: 'connected', step: 'x' },
  { channelState: 'connecting', pcState: 'new', step: 'Answer angenommen' },
  { channelState: undefined, pcState: undefined, step: undefined },
  { channelState: 'closed', pcState: 'failed', step: '' },
  { channelState: undefined, pcState: 'new', step: 'Offer gesendet' },
];

/** 5984aw: `scheduleRenegotiate`'s gate — every flag combination over counts and rooms. */
const ARM_ROOMS: Array<{ roomId: string; me: string | undefined }> = [
  { roomId: 'aa:bb', me: 'aa' }, { roomId: 'aa:bb', me: 'bb' }, { roomId: 'aa:bb', me: 'cc' }, { roomId: 'aa:bb', me: undefined },
  { roomId: 'aa:bb', me: '' }, { roomId: 'aa:bb:cc', me: 'aa' }, { roomId: 'aa', me: 'aa' }, { roomId: ':bb', me: '' },
  { roomId: 'aa:aa', me: 'aa' }, { roomId: '', me: 'aa' }, { roomId: 'space-1:channel', me: 'space-1' },
];
const ARM_PEERS: Array<number | undefined> = [undefined, 0, 1, 2, -1];
/** 5984aw: `isPairInitiator` — the glare role. */
const ROLE: Array<{ roomId: string; me: string | undefined }> = [
  ...ARM_ROOMS, { roomId: 'bb:aa', me: 'aa' }, { roomId: 'aa:', me: 'aa' }, { roomId: 'aa:', me: '' },
];
/** 5984aw: `renegotiateBuildFresh` — age × channel × status × pc. */
const FRESH_AGES: Array<number | undefined> = [undefined, 0, 19_999, 20_000, NaN, -5, Infinity, 1e9];
const FRESH_CHANNELS: Array<string | undefined> = [undefined, 'open', 'connecting', 'closing', 'closed'];
const FRESH_STATUS = ['handshake', 'connecting', 'waiting', 'connected'];
const FRESH_PC: Array<string | undefined> = [undefined, 'new', 'connecting', 'connected', 'disconnected', 'failed', 'closed'];

/** 5984ax: the line's transitions — counts, presence, the waiting gates, pc and channel. */
const COUNT_PEERS: Array<number | undefined> = [undefined, 0, 1, 2, 3, -1, 0.5];
const COUNT_SIDE: Array<boolean | undefined> = [undefined, true, false];
const COUNT_BEFORE: Array<number | undefined> = [undefined, 0, 1, 2];
const STATUSES = ['connecting', 'waiting', 'handshake', 'connected', 'disconnected'];
const PC_STATES = ['new', 'connecting', 'connected', 'disconnected', 'failed', 'closed', ''];

function jwk(n: number): JsonWebKey {
  return p256FromScalar(pattern(32, n)).publicJwk;
}

export async function build() {
  const env = installEnv('line-beat-vectors-4454');
  try {
    const plan = await import('../../../src/app/lib/reconnect-plan');
    const stagger = await import('../../../src/app/lib/connect-stagger');
    const ladder = await import('../../../src/app/lib/renegotiate-ladder');

    const reconnect = RECONNECT.map(({ label, opt, drops }) => {
      let draw = 0;
      const p = plan.erzeugeWiederverbindePlan({ ...opt, zufall: () => drops[draw][1] });
      const steps = drops.map(([lifetime, random], i) => {
        draw = i;
        const before = p.stand().erfolgloseVersuche;
        const waitMs = p.nachAbbruch(lifetime);
        return { failures: before, lifetimeMs: jsNum(lifetime), random, ret: JSON.stringify({ failures: p.stand().erfolgloseVersuche, waitMs }) };
      });
      return { label, opt: opt ?? {}, steps };
    });

    const staggerDelay = STAGGER_GRID.map(([index, total]) => ({ index, total, ret: JSON.stringify(stagger.connectStaggerDelayMs(index, total)) }));
    const prefer = PREFER.map(([rooms, preferred]) => ({ rooms, preferred, ret: JSON.stringify(stagger.preferRooms(rooms, new Set(preferred))) }));
    const staggerPlan = STAGGER_RUNS.map((rooms) => {
      const fired: Array<{ room: string; delayMs: number }> = [];
      const timers = { set: (fn: () => void, ms: number) => { fired.push({ room: '', delayMs: ms }); const at = fired.length - 1; return { fn, at }; }, clear: () => {} };
      const now: string[] = [];
      const pending: Array<{ fn: () => void; at: number }> = [];
      stagger.staggerConnects(rooms, (r) => now.push(r), { set: (fn, ms) => { const h = timers.set(fn, ms); pending.push(h); return h; }, clear: timers.clear });
      const immediate = [...now];
      for (const h of pending) { now.length = 0; h.fn(); fired[h.at].room = now[0]; }
      return { rooms, ret: JSON.stringify([...immediate.map((room) => ({ room, delayMs: 0 })), ...fired]) };
    });

    const renegotiate = LADDER_RUNS.map(({ label, start, tries }) => {
      let l = { ...start };
      const steps: Rec[] = [];
      for (let t = 0; t < tries; t++) {
        const delay = ladder.renegotiateDelayMs(l);
        // scheduleRenegotiate counts the try before it asks for the next step.
        l = { attempts: l.attempts + 1, slow: l.slow };
        const next = ladder.renegotiateNextStep(l);
        let after: { attempts: number; slow: boolean } | null = null;
        if (next === 'cleanup') { after = ladder.renegotiateAfterCleanup(l); l = after; }
        steps.push({ ret: JSON.stringify({ delay, attempts: l.attempts, next, after }) });
      }
      return { label, start, steps };
    });
    const reset = JSON.stringify(ladder.renegotiateReset());
    const lateNotes = LATE.map((lateMs) => ({ lateMs: jsNum(lateMs), ret: JSON.stringify(ladder.renegotiateLateNote(lateMs)) }));
    const pauseNotes = PAUSE.map((s) => ({ ...s, ret: JSON.stringify(ladder.renegotiatePauseNote(s)) }));
    const roomPauseNotes = ROOM_PAUSE.map((s) => ({ ...s, ret: JSON.stringify(ladder.renegotiateRoomPauseNote(s)) }));
    const hangNotes = HANG.map((s) => ({ ...s, ret: JSON.stringify(ladder.buildHangNote(s)) }));

    const watch = await watchList();

    // 5984aw: the arm gate, the glare role and the build's freshness.
    const arm: Rec[] = [];
    for (const destroyed of [false, true]) for (const pending of [false, true]) for (const refused of [false, true]) {
      for (const peersInRoom of ARM_PEERS) for (const { roomId, me } of ARM_ROOMS) {
        arm.push({ destroyed, pending, refused, peersInRoom: peersInRoom ?? null, roomId, me: me ?? null,
          ret: JSON.stringify(ladder.renegotiateMayArm({ destroyed, pending, refused, peersInRoom, roomId, me })) });
      }
    }
    const role = ROLE.map(({ roomId, me }) => ({ roomId, me: me ?? null, ret: JSON.stringify(ladder.isPairInitiator(roomId, me)) }));
    const lt = await import('../../../src/app/lib/line-transitions');
    const roomCount: Rec[] = [];
    for (const event of ['joined', 'peerJoined', 'peerLeft'] as const) for (const peers of COUNT_PEERS) for (const gegenseite of COUNT_SIDE) for (const before of COUNT_BEFORE) {
      roomCount.push({ event, peers: peers ?? null, gegenseite: gegenseite ?? null, before: before ?? null, ret: JSON.stringify(lt.roomCountAfter(event, peers, gegenseite, before)) });
    }
    const presence: Rec[] = [];
    for (const known of [true, false]) for (const peersInRoom of [undefined, 0, 1, 2]) for (const otherSideOnLine of COUNT_SIDE) {
      presence.push({ known, peersInRoom: peersInRoom ?? null, otherSideOnLine: otherSideOnLine ?? null, ret: JSON.stringify(lt.peerPresenceOf({ known, peersInRoom, otherSideOnLine })) });
    }
    const waiting: Rec[] = [];
    for (const event of ['lineOpen', 'joined'] as const) for (const channelOpen of [false, true]) for (const status of STATUSES) {
      waiting.push({ event, channelOpen, status, ret: JSON.stringify(lt.toWaiting({ event, channelOpen, status })) });
    }
    const pcChanges: Rec[] = [];
    for (const state of PC_STATES) for (const channelOpen of [false, true]) pcChanges.push({ state, channelOpen, ret: JSON.stringify(lt.pcChange({ state, channelOpen })) });
    const closes: Rec[] = [];
    for (const current of [true, false]) for (const destroyed of [false, true]) for (const status of STATUSES) {
      closes.push({ current, destroyed, status, ret: JSON.stringify(lt.channelClose({ current, destroyed, status })) });
    }
    const transitions = { roomCount, presence, waiting, pcChanges, closes };

    const fresh: Rec[] = [];
    for (const ageMs of FRESH_AGES) for (const channelState of FRESH_CHANNELS) for (const status of FRESH_STATUS) for (const pcState of FRESH_PC) {
      fresh.push({ ageMs: ageMs === undefined ? null : jsNum(ageMs), channelState: channelState ?? null, status, pcState: pcState ?? null,
        ret: JSON.stringify(ladder.renegotiateBuildFresh({ ageMs, channelState, status, pcState })) });
    }

    return {
      about: "the live line's beat (4454b, card 0 part `line`): reconnect waits, the connect stagger, the renegotiate ladder and its notes, the inbox line's watch list",
      names: {
        // 5984av: the reconnect numbers are the core's now (`reconnectNumbers`).
        reconnect: { baseMs: plan.reconnectNumbers().baseMs, capMs: plan.reconnectNumbers().capMs, stableMs: plan.reconnectNumbers().stableMs },
        // 5984au: the stagger's numbers are the core's now (`staggerNumbers`).
        stagger: { stepMs: stagger.staggerNumbers().stepMs, windowMs: stagger.staggerNumbers().windowMs },
        renegotiate: {
          // 5984d: the ladder's numbers are the core's now (`renegotiateNumbers`), written in the same order.
          delaysMs: [...ladder.renegotiateNumbers().delaysMs], idleRetryMs: ladder.renegotiateNumbers().idleRetryMs, idleRetryMaxMs: ladder.renegotiateNumbers().idleRetryMaxMs,
          cleanupMs: ladder.renegotiateNumbers().cleanupMs, lateMs: ladder.renegotiateNumbers().lateMs, buildFreshMs: ladder.renegotiateNumbers().buildFreshMs, buildHangMs: ladder.renegotiateNumbers().buildHangMs,
        },
      },
      reconnect, staggerDelay, prefer, staggerPlan, renegotiate, reset, lateNotes, pauseNotes, roomPauseNotes, hangNotes, watch, arm, role, fresh, transitions,
    };
  } finally {
    env.restore();
  }
}

/**
 * The watch list over seeded stores. Each step records what the list's
 * sources answered (the core's inputs) and the list.
 */
async function watchList() {
  const { presenceWatchList } = await import('../../../src/app/lib/presence-watch-list');
  const { getVerwalter } = await import('../../../src/app/auth/identity');
  const { loadContacts } = await import('../../../src/app/auth/contacts');
  const { loadLinkedChildren, LINKED_CHILDREN_KEY } = await import('../../../src/app/lib/guardian-children');
  const { getContactDevices } = await import('../../../src/app/lib/contact-device-rosters');
  const outbox = await import('../../../src/app/lib/contact-outbox');
  const houseWatch = await import('../../../src/app/lib/house-member-watch');

  const dev = (n: number) => `d${String(n).padStart(4, '0')}${'0'.repeat(19)}`;
  const contact = (n: number) => ({ deviceId: dev(n), displayName: `K${n}`, publicKeyJwk: jwk(n), addedAt: new Date(FIXED_NOW).toISOString() });
  const me = { deviceId: dev(9000), displayName: 'Ich', publicKeyJwk: jwk(9000), keyType: 'jwk' };

  const sources = () => {
    const verwalter = getVerwalter();
    return {
      children: loadLinkedChildren().map((c) => c.childId),
      guardians: verwalter,
      guardianDevices: verwalter.flatMap((g) => getContactDevices(g).map((d) => d.deviceId)),
      outboxTargets: outbox.contactOutboxTargets(),
      houseMembers: Object.entries(houseWatch.houseMemberWatch()),
      contacts: loadContacts().map((c) => c.deviceId),
      outboxSpaces: Object.entries(outbox.contactOutboxSpaces()),
    };
  };
  const steps: Rec[] = [];
  const take = (label: string) => {
    const inputs = sources();
    const got = presenceWatchList();
    steps.push({ label, inputs, ret: JSON.stringify(got) });
  };

  localStorage.setItem('aregoland_identity', JSON.stringify(me));
  take('nothing seeded');

  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, guardians: [dev(1), dev(1), ''] }));
  localStorage.setItem('aregoland_contact_device_rosters', JSON.stringify({
    [dev(1)]: { devices: [{ deviceId: dev(2), publicKeyJwk: jwk(2), isMain: false, updatedAt: '2026-01-01T00:00:00.000Z' }, { deviceId: dev(1), publicKeyJwk: jwk(1), isMain: true, updatedAt: '2026-01-01T00:00:00.000Z' }], updatedAt: '2026-01-01T00:00:00.000Z' },
  }));
  localStorage.setItem(LINKED_CHILDREN_KEY, JSON.stringify([{ childId: dev(3), displayName: 'Kind' }, { childId: dev(4), displayName: 'Kind 2' }, { childId: dev(3), displayName: 'doppelt' }]));
  outbox.addContactOutbox({ kind: 'contact-request', targetDeviceId: dev(5), spaceId: 'space-a', queuedAt: FIXED_NOW } as never);
  outbox.addContactOutbox({ kind: 'contact-request', targetDeviceId: dev(6), queuedAt: FIXED_NOW } as never);
  localStorage.setItem('aregoland_contacts', JSON.stringify([contact(7), contact(1), contact(5), contact(8), contact(7)]));
  take('family, outbox and contacts, doubles once');

  houseWatch.setHouseMemberWatch('space-cloud:h1', () => ({ [dev(10)]: 'space-h1', [dev(5)]: 'space-h1', [dev(8)]: 'space-h1', '17': 'space-num', '3': 'space-num' }));
  take('house members before the contacts, a member also an outbox target');

  houseWatch.setHouseMemberWatch('space-cloud:h1', null);
  localStorage.setItem('aregoland_contacts', JSON.stringify(Array.from({ length: 230 }, (_, i) => contact(100 + i))));
  for (let i = 0; i < 4; i++) take(`past the server's 200: round ${i + 1}`);

  houseWatch.setHouseMemberWatch('space-cloud:many', () => Object.fromEntries(Array.from({ length: 60 }, (_, n) => [dev(500 + n), 'space-many'])));
  for (let i = 0; i < 3; i++) take(`a big house and many contacts: round ${i + 1}`);

  localStorage.setItem('aregoland_contacts', JSON.stringify(Array.from({ length: 3 }, (_, i) => contact(700 + i))));
  take('few contacts again, the rotation stays');
  houseWatch.setHouseMemberWatch('space-cloud:many', null);
  localStorage.setItem('aregoland_contacts', JSON.stringify(Array.from({ length: 300 }, (_, i) => contact(800 + i))));
  for (let i = 0; i < 2; i++) take(`only contacts past 200: round ${i + 1}`);
  return steps;
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const capped = doc.reconnect[0].steps.at(-1);
  if (!capped || !capped.ret.includes(`"waitMs":${doc.names.reconnect.capMs}`)) bad.push('line-beat: the warm-up never reaches the cap');
  const rounds = doc.watch.filter((s) => String(s.label).startsWith("past the server's 200")).map((s) => s.ret);
  if (rounds.length < 2 || new Set(rounds).size !== rounds.length) bad.push("line-beat: the contacts past the server's 200 do not rotate");
  // 5984aw: each gate answers both ways, or the grid proves nothing.
  for (const [name, list] of [['arm', doc.arm], ['role', doc.role], ['fresh', doc.fresh]] as const) {
    const answers = new Set(list.map((r) => r.ret));
    if (!answers.has('true') || !answers.has('false')) bad.push(`line-beat: the ${name} grid never answers both ways`);
  }
  const t = doc.transitions;
  if (!t.presence.some((r) => r.ret === '"present"') || !t.closes.some((r) => r.ret === '"rebuild"')) bad.push('line-beat: the transitions grid misses a case');
  return bad;
}
