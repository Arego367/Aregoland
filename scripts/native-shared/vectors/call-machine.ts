/**
 * The 1:1 call's state machine (N2 step "P2P and calls", fourth part):
 * sequences of events — the person's, the peer's call signals, the media
 * connection's reports, deadlines that ran out, the manager's own setup
 * steps finishing — and after each the commands the machine gave and what
 * it reads, written from the web app's own code (`src/app/lib/call-machine.ts`,
 * lifted out of `call-manager.ts`; the manager driving it ran the call smokes
 * and specs green before the core took it over).
 */
import { CallMachine, type CallEvent } from '../../../src/app/lib/call-machine';

const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
const SDP2 = 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';

type Step = CallEvent | ((m: CallMachine) => CallEvent);
interface Scenario { label: string; ids?: [string, string]; steps: Step[] }

const sig = (action: string, extra: Record<string, unknown> = {}): CallEvent => ({ e: 'signal', signal: { action, callType: 'audio', ...extra } });
const gen = (f: (g: number) => CallEvent) => (m: CallMachine) => f(m.read().gen);
const tok = (f: (t: number) => CallEvent) => (m: CallMachine) => f(m.read().incoming ?? 0);

/** A caller up to its offer. */
const dialled = (type: 'audio' | 'video' = 'audio'): Step[] => [
  { e: 'start', callType: type },
  gen((g) => ({ e: 'outgoingPc', gen: g })),
  gen((g) => ({ e: 'offerMade', gen: g, sdp: SDP })),
];
/** A callee up to its built connection. */
const rung = (type: 'audio' | 'video' = 'audio'): Step[] => [
  { e: 'signal', signal: { action: 'offer', callType: type, sdp: SDP } },
  tok((t) => ({ e: 'incomingPc', token: t })),
  tok((t) => ({ e: 'incomingDone', token: t })),
];
/** A caller in a running call. */
const callerActive: Step[] = [...dialled(), sig('ringing'), sig('accepted'), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: false })), { e: 'mediaConnected' }];
/** A callee in a running call. */
const calleeActive: Step[] = [...rung(), { e: 'accept' }, gen((g) => ({ e: 'answerMade', gen: g, sdp: SDP2 })), { e: 'mediaConnected' }];

const SCENARIOS: Scenario[] = [
  { label: 'caller: the whole call', steps: [...callerActive, { e: 'hangup' }] },
  { label: 'caller: video, the peer hangs up', steps: [...dialled('video'), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: false })), { e: 'mediaConnected' }, sig('hangup')] },
  { label: 'caller: the line was up before the answer was set (3425bh)', steps: [...dialled(), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: true }))] },
  { label: 'caller: hung up while the answer was being set — no ghost call (3851j)', steps: [...dialled(), sig('answer', { sdp: SDP2 }), { e: 'hangup' }, { e: 'answerApplied', gen: 0, connected: false }, { e: 'answerApplied', gen: 0, connected: true }] },
  { label: 'caller: the offer resend, dense then calm, stops on ringing', steps: [...dialled(), ...Array.from({ length: 11 }, (): CallEvent => ({ e: 'timer', timer: 'resend' })), sig('ringing'), { e: 'timer', timer: 'resend' }] },
  { label: 'caller: the resend stops on accepted', steps: [...dialled(), { e: 'timer', timer: 'resend' }, sig('accepted'), sig('accepted'), { e: 'timer', timer: 'resend' }] },
  { label: 'caller: the ring confirmation falls back', steps: [...dialled(), { e: 'timer', timer: 'ringConfirm' }, sig('ringing'), { e: 'timer', timer: 'ringConfirm' }] },
  { label: 'caller: nobody answers (ring deadline)', steps: [...dialled(), { e: 'timer', timer: 'ring' }, { e: 'timer', timer: 'ring' }] },
  { label: 'caller: a second start while ringing', steps: [...dialled(), { e: 'start', callType: 'video' }] },
  { label: 'caller: hung up while the media was asked (stale setup)', steps: [{ e: 'start', callType: 'audio' }, { e: 'hangup' }, { e: 'outgoingPc', gen: 0 }, { e: 'offerMade', gen: 0, sdp: SDP }, { e: 'setupFailed', gen: 0, phase: 'start' }] },
  { label: 'caller: the setup threw', steps: [{ e: 'start', callType: 'audio' }, gen((g) => ({ e: 'setupFailed', gen: g, phase: 'start' }))] },
  { label: 'caller: accepted on the locked device, extended, then capped (666)', steps: [...dialled(), { e: 'acceptPending', now: 1_000 }, { e: 'acceptPending', now: 61_000 }, { e: 'acceptPending', now: 121_000 }, { e: 'acceptPending', now: 121_001 }] },
  { label: 'caller: accept-pending after the in-call accepted changes nothing', steps: [...dialled(), sig('accepted'), { e: 'acceptPending', now: 5 }] },
  { label: 'caller: accept-pending outside ringing', steps: [{ e: 'acceptPending', now: 5 }] },
  { label: 'caller: the media line drops and comes back', steps: [...callerActive, { e: 'mediaDisconnected', now: 50_000 }, { e: 'mediaDisconnected', now: 51_000 }, { e: 'restartOfferMade', sdp: SDP }, sig('answer', { sdp: SDP2 }), { e: 'mediaConnected' }, { e: 'timer', timer: 'reconnect' }, { e: 'hangup' }] },
  { label: 'caller: the media line drops for good (2958kl)', steps: [...callerActive, { e: 'mediaDisconnected', now: 70_000 }, { e: 'timer', timer: 'reconnect', connected: false }] },
  { label: 'caller: the reconnect deadline finds the line back', steps: [...callerActive, { e: 'mediaDisconnected', now: 70_000 }, { e: 'timer', timer: 'reconnect', connected: true }, { e: 'hangup' }] },
  { label: 'caller: failed while connecting waits for the watchdog (3766h)', steps: [...dialled(), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: false })), { e: 'mediaFailed' }, { e: 'mediaConnected' }, { e: 'mediaFailed' }] },
  { label: 'caller: failed while connecting, the watchdog ends it', steps: [...dialled(), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: false })), { e: 'timer', timer: 'connect' }, { e: 'mediaFailed' }] },
  { label: 'caller: the watchdog after it cleared', steps: [...dialled(), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: false })), { e: 'mediaFailed' }, { e: 'timer', timer: 'connect' }] },
  { label: 'glare: the lower id keeps its call', ids: ['AL-A', 'AL-B'], steps: [...dialled(), { e: 'signal', signal: { action: 'offer', callType: 'video', sdp: SDP2 } }] },
  { label: 'glare: the higher id yields and rings', ids: ['AL-B', 'AL-A'], steps: [...dialled(), sig('ringing'), { e: 'signal', signal: { action: 'offer', callType: 'video', sdp: SDP2 } }, tok((t) => ({ e: 'incomingPc', token: t })), { e: 'accept' }] },
  { label: 'glare without ids: busy', steps: [...dialled(), { e: 'signal', signal: { action: 'offer', callType: 'video', sdp: SDP2 } }] },
  { label: 'callee: the whole call', steps: [...calleeActive, sig('hangup'), sig('hangup')] },
  { label: 'callee: video, hangs up itself', steps: [...rung('video'), { e: 'accept' }, gen((g) => ({ e: 'answerMade', gen: g, sdp: SDP2 })), { e: 'mediaConnected' }, { e: 'hangup' }, { e: 'hangup' }] },
  { label: 'callee: declines', steps: [...rung(), { e: 'reject' }, { e: 'reject' }] },
  { label: 'callee: declines before its connection stands', steps: [{ e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP } }, { e: 'reject' }, tok((t) => ({ e: 'incomingPc', token: t })), { e: 'incomingDone', token: 1 }] },
  { label: 'callee: an accept before its connection stands is not taken', steps: [{ e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP } }, { e: 'accept' }, tok((t) => ({ e: 'incomingPc', token: t })), { e: 'accept' }] },
  { label: 'callee: the connection could not be built', steps: [{ e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP } }, tok((t) => ({ e: 'incomingPc', token: t })), { e: 'incomingFailed' }, { e: 'incomingDone', token: 1 }] },
  { label: 'callee: a new offer after the first ended — the old run is stale', steps: [{ e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP } }, sig('hangup'), { e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP2 } }, { e: 'incomingPc', token: 1 }, { e: 'incomingDone', token: 1 }, { e: 'incomingPc', token: 2 }, { e: 'incomingDone', token: 2 }] },
  { label: 'callee: nobody accepts (ring deadline)', steps: [...rung(), { e: 'timer', timer: 'ring' }] },
  { label: 'callee: the doubled offer is dropped, another is busy (750)', steps: [...rung(), { e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP } }, { e: 'signal', signal: { action: 'offer', callType: 'video', sdp: SDP2 } }] },
  { label: 'callee: hung up while making the answer (stale)', steps: [...rung(), { e: 'accept' }, sig('hangup'), { e: 'answerMade', gen: 1, sdp: SDP2 }, { e: 'setupFailed', gen: 1, phase: 'accept' }] },
  { label: 'callee: the camera could not be opened', steps: [...rung('video'), { e: 'accept' }, gen((g) => ({ e: 'setupFailed', gen: g, phase: 'accept' }))] },
  { label: 'callee: the peer restarts ICE in the call (renegotiation)', steps: [...calleeActive, { e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP2, restart: true } }, { e: 'renegotiated', sdp: SDP2 }, { e: 'renegotiationAnswer', sdp: SDP }, { e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: SDP2, restart: true } }, { e: 'mediaDisconnected', now: 9 }] },
  { label: 'callee: failed in the running call ends it', steps: [...calleeActive, { e: 'mediaFailed' }, { e: 'hangup' }] },
  { label: 'an ICE-restart offer without a call is answered with a hangup (2958)', steps: [{ e: 'signal', signal: { action: 'offer', callType: 'video', sdp: SDP, restart: true } }] },
  { label: 'an offer without a call type leaves the type unset', steps: [{ e: 'signal', signal: { action: 'offer', sdp: SDP } }, tok((t) => ({ e: 'incomingPc', token: t })), { e: 'accept' }, { e: 'timer', timer: 'connect' }] },
  { label: 'signals without a call', steps: [sig('answer', { sdp: SDP }), sig('ice'), sig('hangup'), sig('ringing'), sig('accepted'), sig('nonsense'), { e: 'hangup' }, { e: 'reject' }, { e: 'accept' }, { e: 'mediaConnected' }, { e: 'mediaFailed' }, { e: 'mediaDisconnected', now: 1 }, { e: 'timer', timer: 'ring' }, { e: 'timer', timer: 'connect' }, { e: 'answerApplied', gen: 0, connected: true }, { e: 'outgoingPc', gen: 0 }, { e: 'offerMade', gen: 0, sdp: SDP }, { e: 'answerMade', gen: 0, sdp: SDP }, { e: 'destroy' }] },
  { label: 'an answer in connecting is a renegotiation answer', steps: [...calleeActive.slice(0, -1), sig('answer', { sdp: SDP })] },
  { label: 'destroyed in a running call', steps: [...callerActive, { e: 'destroy' }, { e: 'start', callType: 'video' }] },
  { label: 'two calls in a row keep their own state', steps: [...callerActive, { e: 'mediaDisconnected', now: 3 }, { e: 'hangup' }, ...rung('video'), { e: 'accept' }, gen((g) => ({ e: 'answerMade', gen: g, sdp: SDP2 })), { e: 'mediaConnected' }, sig('hangup')] },
  // 4880: the callee's answer resend — again on its beat while connecting, nothing on a connected tick.
  // 4909: 'mediaConnected' (the ICE path alone may send it) does not stop it — only a tick on a secured line does.
  { label: 'callee: the answer goes again until the secured line stands (4880, 4909)', steps: [...rung('video'), { e: 'accept' }, gen((g) => ({ e: 'answerMade', gen: g, sdp: SDP2 })), { e: 'timer', timer: 'resend', connected: false }, { e: 'timer', timer: 'resend', connected: false }, { e: 'mediaConnected' }, { e: 'timer', timer: 'resend', connected: false }, sig('hangup')] },
  { label: 'callee: a resend tick on a line already up stops it (4880)', steps: [...rung(), { e: 'accept' }, gen((g) => ({ e: 'answerMade', gen: g, sdp: SDP2 })), { e: 'timer', timer: 'resend', connected: true }, { e: 'timer', timer: 'resend', connected: false }, { e: 'timer', timer: 'connect' }] },
  // 4963: the caller's own candidates again once it holds the answer — on its beat until the secured line stands.
  { label: 'caller: its candidates go again until the secured line stands (4963)', steps: [...dialled(), sig('ringing'), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: false })), { e: 'timer', timer: 'resend', connected: false }, { e: 'mediaConnected' }, { e: 'timer', timer: 'resend', connected: false }, { e: 'timer', timer: 'resend', connected: true }, { e: 'timer', timer: 'resend', connected: false }, { e: 'hangup' }] },
  { label: 'caller: the line was up with the answer — no candidate resend (4963)', steps: [...dialled(), sig('answer', { sdp: SDP2 }), gen((g) => ({ e: 'answerApplied', gen: g, connected: true })), { e: 'timer', timer: 'resend', connected: false }] },
];

function run(s: Scenario) {
  const m = new CallMachine();
  if (s.ids) m.setDeviceIds(s.ids[0], s.ids[1]);
  const steps = s.steps.map((step) => {
    const event = typeof step === 'function' ? step(m) : step;
    const commands = m.act(event);
    return { event, commands, view: m.read() };
  });
  return { label: s.label, ...(s.ids ? { ids: s.ids } : {}), steps };
}

export async function build() {
  return {
    format: 'call-machine',
    sources: ['src/app/lib/call-machine.ts (lifted out of call-manager.ts: startCall, handleSignal, handleOffer, acceptCall, handleAnswer, the deadlines, the offer resend, noteRemoteAcceptPending, the media line, cleanup; and call-ring-confirm.ts: the ring confirmation)'],
    note: 'Each scenario starts a fresh machine (with ids: setDeviceIds(local, peer)); every step is an event, the commands the machine gave in their order, and its view after it. A timer event for a deadline that is not armed answers nothing.',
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
    const m = new CallMachine();
    if ('ids' in s && s.ids) m.setDeviceIds(s.ids[0], s.ids[1]);
    s.steps.forEach((st, i) => {
      const got = { commands: m.act(st.event as CallEvent), view: m.read() };
      if (canon(got) !== canon({ commands: st.commands, view: st.view })) bad.push(`call-machine: ${s.label}, step ${i}`);
    });
  }
  return bad;
}
