/**
 * The house call's state machine (N2 step "P2P and calls", fifth part):
 * sequences of events — the person's, the server's frames, the line opening,
 * closing or timing out, the reconnect deadline, the manager's own steps
 * finishing (keys out, offers made, the SFU connected or not, a move done) —
 * and after each the commands the machine gave and what it reads, written
 * from the web app's own code (`src/app/lib/space-call-machine.ts`, lifted
 * out of `space-call-manager.ts`; the manager driving it ran the house-call
 * smokes and specs green before the core took it over).
 */
import { SpaceCallMachine, type SpaceCallEvent } from '../../../src/app/lib/space-call-machine';

const ME = 'dev-b';
interface Scenario { label: string; steps: SpaceCallEvent[] }

const join = (e2ee = true): SpaceCallEvent => ({ e: 'join', spaceId: 'space-1', deviceId: ME, mediaType: 'video', e2ee });
const frame = (f: unknown): SpaceCallEvent => ({ e: 'frame', frame: f });
const joinedFrame = (participants: unknown, extra: Record<string, unknown> = {}) => ({ type: 'space_call_joined', spaceId: 'space-1', participants, moderatorIds: ['dev-a'], guestIds: [], ...extra });
/** A roster frame through its three steps: the frame, its keys out, its offers made. */
const roster = (f: unknown): SpaceCallEvent[] => [frame(f), { e: 'rosterKeysOut', frame: f }, { e: 'rosterDone', frame: f }];
const pj = (id: unknown, extra: Record<string, unknown> = {}) => ({ type: 'space_call_participant_joined', deviceId: id, ...extra });
const pl = (id: unknown, extra: Record<string, unknown> = {}) => ({ type: 'space_call_participant_left', deviceId: id, ...extra });
/** In a running mesh call of four (a, b = me, c, d). */
const running = (e2ee = true): SpaceCallEvent[] => [join(e2ee), ...roster(joinedFrame(['dev-a', ME, 'dev-c', 'dev-d']))];
/** In a call that went over the SFU (threshold 2, five in it). */
const overSfu: SpaceCallEvent[] = [join(), ...roster(joinedFrame(['dev-a', ME, 'dev-c', 'dev-d', 'dev-e'], { sfuAvailable: true, sfuThreshold: 2, sfuUrl: 'wss://sfu.example' })), { e: 'sfuConnected' }, { e: 'sfuSwitchEnd' }];
const nine = ['dev-a', ME, 'dev-c', 'dev-d', 'dev-e', 'dev-f', 'dev-g', 'dev-h', 'dev-i', 'dev-j'];

const SCENARIOS: Scenario[] = [
  { label: 'join, roster changes, leave (mesh, keys)', steps: [...running(), ...roster(pj('dev-e', { guestIds: ['dev-e'] })), ...roster(pl('dev-c', { guestIds: [] })), ...roster(pj('dev-0')), { e: 'leave' }, { e: 'leave' }] },
  { label: 'join without keys (no E2EE)', steps: [...running(false), ...roster(pj('dev-e')), ...roster(pl('dev-a')), { e: 'leave' }] },
  { label: 'a second join while one runs', steps: [...running(), join()] },
  { label: 'the join failed', steps: [join(), { e: 'joinFailed' }, { e: 'joinFailed' }] },
  { label: 'the first line never opens, nor the second (3799)', steps: [join(), { e: 'lineTimeout', secondLine: false, joinPending: true }, { e: 'lineTimeout', secondLine: true, joinPending: true }, { e: 'joinFailed' }] },
  { label: 'closed before the server seated us (3687)', steps: [join(), { e: 'lineClosed', joinPending: true }, { e: 'joinFailed' }] },
  { label: 'the sign-in was refused', steps: [join(), { e: 'authError' }, { e: 'joinFailed' }] },
  {
    label: 'the line drops in a running call: backoff, reconnect, re-join',
    steps: [
      ...running(),
      { e: 'lineClosed', joinPending: false }, { e: 'lineClosed', joinPending: false }, { e: 'reconnectTimer' },
      { e: 'lineTimeout', secondLine: false, joinPending: false }, { e: 'reconnectTimer' },
      ...Array.from({ length: 6 }, (): SpaceCallEvent[] => [{ e: 'lineClosed', joinPending: false }, { e: 'reconnectTimer' }]).flat(),
      ...roster(joinedFrame(['dev-a', ME, 'dev-c', 'dev-d'])), { e: 'reconnectTimer' },
      { e: 'lineClosed', joinPending: false }, { e: 'leave' }, { e: 'reconnectTimer' },
    ],
  },
  { label: 'a reconnect deadline after the call ended', steps: [...running(), { e: 'lineClosed', joinPending: false }, frame({ type: 'space_call_ended' }), { e: 'reconnectTimer' }, { e: 'lineClosed', joinPending: false }] },
  { label: 'over the SFU, and back to the mesh when it shrinks', steps: [...overSfu, ...roster(pj('dev-f')), ...roster(pl('dev-c')), ...roster(pl('dev-d')), ...roster(pl('dev-e')), { e: 'meshKeysOut' }, { e: 'meshDone', ok: true }, { e: 'leave' }] },
  { label: 'the switch back to the mesh throws', steps: [...overSfu, ...roster(pl('dev-c')), ...roster(pl('dev-d')), ...roster(pl('dev-e')), { e: 'meshKeysOut' }, { e: 'meshDone', ok: false }] },
  { label: 'the SFU cannot be reached: lost, the mesh owed (3278)', steps: [join(), ...roster(joinedFrame(['dev-a', ME, 'dev-c', 'dev-d'], { sfuAvailable: true, sfuThreshold: 3 })), { e: 'sfuFailed' }, { e: 'sfuSwitchEnd' }, { e: 'meshKeysOut' }, { e: 'meshDone', ok: true }, ...roster(joinedFrame(['dev-a', ME, 'dev-c', 'dev-d'], { sfuAvailable: true, sfuThreshold: 3 }))] },
  { label: 'the SFU fails with too many for the mesh: stranded until enough left', steps: [join(), ...roster(joinedFrame(nine, { sfuAvailable: true, sfuThreshold: 6 })), { e: 'sfuFailed' }, { e: 'sfuSwitchEnd' }, ...roster(pj('dev-k')), ...roster(pl('dev-j')), ...roster(pl('dev-i')), ...roster(pl('dev-h')), { e: 'meshKeysOut' }, { e: 'meshDone', ok: true }] },
  { label: 'the call ended while the SFU connected', steps: [join(), ...roster(joinedFrame(['dev-a', ME, 'dev-c'], { sfuAvailable: true, sfuThreshold: 1 })), { e: 'leave' }, { e: 'sfuConnected' }, { e: 'sfuFailed' }, { e: 'sfuSwitchEnd' }] },
  { label: 'the SFU lost mid-call: moved to the next server (3510ex)', steps: [...overSfu, { e: 'sfuLost' }, { e: 'sfuLost' }, { e: 'moveResult', ok: true, same: false }, frame({ type: 'space_call_sfu_moved' }), { e: 'moveResult', ok: true, same: false }] },
  { label: 'the SFU lost mid-call, no other server: back to the mesh', steps: [...overSfu, { e: 'sfuLost' }, { e: 'moveResult', ok: false, same: true }, { e: 'meshKeysOut' }, { e: 'meshDone', ok: true }, ...roster(joinedFrame(['dev-a', ME, 'dev-c', 'dev-d', 'dev-e'], { sfuAvailable: true, sfuThreshold: 2 }))] },
  { label: 'the SFU lost, but the connection was replaced meanwhile', steps: [...overSfu, { e: 'sfuLost' }, { e: 'moveResult', ok: false, same: false }] },
  { label: 'a move announced in the mesh changes nothing', steps: [...running(), frame({ type: 'space_call_sfu_moved' }), { e: 'sfuLost' }] },
  {
    label: 'moderators and guests',
    steps: [
      join(), ...roster(joinedFrame(['dev-a', ME], { moderatorIds: ['dev-a', 'dev-a', 7] })),
      ...roster(pj('dev-c', { moderatorIds: [ME, 'dev-a'], guestIds: ['dev-c', 'dev-c', 5] })),
      ...roster(pj('dev-d', { moderatorId: 'dev-d' })), ...roster(pj('dev-e', { moderatorIds: [] })),
      ...roster(pl('dev-c', { moderatorId: null, guestIds: 'dev-c' })), { e: 'leave' },
    ],
  },
  {
    label: 'every other server frame',
    steps: [
      ...running(),
      frame({ type: 'space_call_sdp', fromId: 'dev-a', sdpType: 'offer', sealedSdp: { v: 1, iv: 'x', ct: 'y' } }),
      frame({ type: 'space_call_ice', fromId: 'dev-a', sealedCandidate: { v: 1, iv: 'x', ct: 'y' } }),
      frame({ type: 'space_call_qa_asked', id: 'q1' }), frame({ type: 'space_call_qa' }), frame({ type: 'something_else' }),
      frame({ type: 'space_call_guest_admitted', requestId: 'r1', deviceIds: ['dev-x', 9] }),
      frame({ type: 'space_call_guest_admitted', requestId: 7 }),
      frame({ type: 'space_call_guest_refused', requestId: 'r2', reason: 'calls_disabled' }),
      frame({ type: 'space_call_guest_refused', requestId: 'r3', reason: 'full' }),
      frame({ type: 'space_call_muted_by_moderator', track: 'video' }), frame({ type: 'space_call_muted_by_moderator' }),
      frame({ type: 'space_call_muted_by_moderator', track: 5 }), frame({ type: 'space_call_muted_by_moderator', track: null }),
      frame({ type: 'space_call_sfu_token', requestId: 'sfu-1', url: 'wss://n', token: 't' }),
      frame({ type: 'space_call_sfu_token', requestId: 12, error: 'not_admitted' }),
      frame({ type: 'space_call_sfu_token', requestId: 'sfu-3', url: 'wss://n' }),
      frame({ type: 'space_call_sfu_token', error: 0, url: 'wss://n', token: 't' }),
      frame(null), frame([1]), frame('space_call_ended'), frame({ type: 7 }),
      frame({ type: 'space_call_kicked' }), frame({ type: 'space_call_kicked' }),
    ],
  },
  { label: 'a server error with its data (1197)', steps: [...running(), frame({ type: 'space_call_error', error: 'soft_blocked', expires_at: '2026-10-26T00:00:00Z', reason: 'Lärm', cap: 'x' })] },
  { label: 'a server error without a code', steps: [join(), frame({ type: 'space_call_error', cap: 8 })] },
  { label: 'the house ended the call', steps: [...running(), frame({ type: 'space_call_ended' }), frame({ type: 'space_call_ended' })] },
  {
    label: 'malformed roster frames',
    steps: [
      join(), ...roster(joinedFrame('dev-a', { sfuThreshold: '3', sfuUrl: 5 })), ...roster(joinedFrame([ME, 'dev-a', 'dev-a', 7, null, 'dev-c'], { sfuThreshold: 2.5, sfuAvailable: 1 })),
      ...roster(pj(7)), ...roster(pj(ME)), ...roster(pj('dev-a')), ...roster(pl(null)), ...roster(pl('nobody')),
      { e: 'rosterKeysOut', frame: null }, { e: 'rosterDone', frame: 'x' },
    ],
  },
  { label: 'roster steps after the call ended', steps: [...running(), frame(pj('dev-e')), { e: 'leave' }, { e: 'rosterKeysOut', frame: pj('dev-e') }, { e: 'rosterDone', frame: pj('dev-e') }, { e: 'meshKeysOut' }, { e: 'meshDone', ok: true }, { e: 'sfuSwitchEnd' }] },
  { label: 'destroyed', steps: [{ e: 'destroy' }, ...running(), { e: 'destroy' }, { e: 'destroy' }] },
];

function run(s: Scenario) {
  const m = new SpaceCallMachine();
  const steps = s.steps.map((event) => ({ event, commands: m.act(event), view: m.read() }));
  return { label: s.label, steps };
}

export async function build() {
  return {
    format: 'space-call-machine',
    sources: ['src/app/lib/space-call-machine.ts (lifted out of space-call-manager.ts: join, the line\'s timeouts and closes, scheduleReconnect, handleSignalingMessage, handleJoined, handleParticipantJoined/Left, applyModerators/Guests, desiredSfu, reconcileMode, switchToSfu/Mesh, moveOrMesh, leave, cleanup)'],
    note: 'Each scenario starts a fresh machine; every step is an event, the commands the machine gave in their order, and its view after it. A roster frame runs through three steps: the frame, rosterKeysOut (its keys out) and rosterDone (its offers made). Participant lists keep only string ids, each once.',
    scenarios: SCENARIOS.map(run),
  };
}

type Doc = Awaited<ReturnType<typeof build>>;

/** JSON with sorted members — the files are written that way. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** The app's machine over the file: every step gives the same commands and view again. */
export async function check(doc: Doc): Promise<string[]> {
  const bad: string[] = [];
  for (const s of doc.scenarios) {
    const m = new SpaceCallMachine();
    s.steps.forEach((st, i) => {
      const got = { commands: m.act(st.event as SpaceCallEvent), view: m.read() };
      if (canon(got) !== canon({ commands: st.commands, view: st.view })) bad.push(`space-call-machine: ${s.label}, step ${i}`);
    });
  }
  return bad;
}
