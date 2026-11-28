/**
 * The live line's signal frame gates (4931ak; `src/app/lib/p2p-manager.ts`,
 * `handleSignal`, `processIdRelay`; 538/550y/680/2912w/3309/448bs): a frame
 * of the room says the other side is there — an offer, a reoffer, a
 * candidate, and an answer only while a connection stands — even when its
 * contents are refused; a reoffer is answered only by the pair's initiator
 * and not while its own fresh build runs; an answer is taken only to an
 * offer of ours still open; a relayed call signal is opened only with a
 * line key or session and taken only as a call frame; a relayed
 * introduction only as an introduction.
 *
 * Every step hands one room frame to the real manager's `handleSignal`
 * (the frame reader the core's, a real ephemeral key pair for answers),
 * the line's own steps standing in (WebRTC start, renegotiation, ICE,
 * unsealing, the id frame, the call dispatch). Replayed by the core in
 * `core/tests/vectors_signal_gate.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');

export async function build() {
  const env = installEnv('signal-gate-4931ak');
  for (const k of ['log', 'debug', 'info'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const X = await import('../../../src/app/lib/p2p-crypto');
    const mine = await X.generateEphemeralKeyPair();
    const theirs = await X.generateEphemeralKeyPair();
    const ek = await X.exportECDHPublicKey(theirs.publicKey);
    const M = await import('../../../src/app/lib/p2p-manager');
    const { callSignalText } = await import('../../../src/app/lib/p2p-signal');
    const callText = callSignalText({ _t: 'call', action: 'hangup', callType: 'audio', nonce: 'n1' });
    const steps: Array<Record<string, unknown>> = [];
    type Set_ = { pc?: string | null; initiator?: boolean; fresh?: boolean; key?: boolean; session?: boolean; inner?: string; peers?: number };
    const drive = async (name: string, frame: unknown, set: Set_ = {}) => {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const log: unknown[] = [];
      m.startWebRTC = async (_c: unknown, initiator: boolean, sig?: { type?: string }) => { log.push(['startWebRTC', initiator, sig?.type ?? null]); };
      m.cancelRenegotiate = () => { log.push(['cancelRenegotiate']); };
      m.isPairInitiator = () => set.initiator ?? false;
      m.renegotiateBuildFresh = () => set.fresh ?? false;
      m.addOrQueueIce = async () => { log.push(['ice']); };
      m.flushPendingIce = async () => { log.push(['flushIce']); };
      m.sendIdHandshake = async () => { log.push(['introduction']); };
      m.flushPendingIdRelay = async () => { log.push(['flushIdRelay']); };
      m.ensureSignalSessionLoaded = async () => { log.push(['loadSession']); };
      m.decryptForConn = async () => ({ text: set.inner === 'call' ? callText : JSON.stringify({ t: set.inner ?? 'id' }), innerMsg: { t: set.inner ?? 'id' } });
      m.processIdFrame = async () => { log.push(['idFrame']); };
      m.noteCallFrameOpened = () => {};
      m.noteCallFrameUnopened = () => { log.push(['callUnopened']); };
      m.dispatchCallSignal = (_c: unknown, s: { action?: string }) => { log.push(['callSignal', s?.action ?? null]); };
      const c: Record<string, unknown> = { roomId: ROOM, destroyed: false, _ephKP: mine, peersInRoom: set.peers, sessionKey: set.key ? { k: 1 } : null, signalSession: set.session ? { olm: true } : null };
      if (set.pc !== undefined && set.pc !== null) {
        c.pc = { signalingState: set.pc, setRemoteDescription: async (d: { type: string }) => { log.push(['remoteDescription', d.type]); } };
      }
      try {
        await (m.handleSignal as (c: unknown, msg: unknown) => Promise<void>).call(m, c, frame);
      } catch (e) { log.push(['threw', (e as Error).name]); }
      steps.push({ name, frame: J(frame), set: J(set), log: J(log), line: J({ peersInRoom: c.peersInRoom ?? null, otherSideOnLine: c.otherSideOnLine ?? null, sessionKey: !!c.sessionKey }) });
    };
    const offer = { type: 'offer', sdp: 'v=0', ek };
    const answer = { type: 'answer', sdp: 'v=0', ek };
    const ice = { type: 'ice', candidate: { candidate: 'candidate:1 1 udp 1 10.0.0.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 } };

    // ── presence from the frame kind ───────────────────────────────────────
    await drive('presence: an offer', offer);
    await drive('presence: a reoffer', { type: 'reoffer' });
    await drive('presence: a candidate', ice);
    await drive('presence: an answer without a connection', answer);
    await drive('presence: an answer with a connection', answer, { pc: 'stable' });
    await drive('presence: an offer, two already counted', offer, { peers: 2 });
    await drive('presence: a refused offer', { type: 'offer', sdp: 5, ek });
    await drive('presence: another type', { type: 'bye' });
    await drive('presence: no frame', null);
    // ── a reoffer ──────────────────────────────────────────────────────────
    await drive('reoffer: the initiator', { type: 'reoffer' }, { initiator: true });
    await drive('reoffer: not the initiator', { type: 'reoffer' }, { initiator: false });
    await drive('reoffer: the initiator in a fresh build', { type: 'reoffer' }, { initiator: true, fresh: true });
    // ── an answer ──────────────────────────────────────────────────────────
    for (const st of ['have-local-offer', 'stable', 'have-remote-offer', 'closed']) await drive(`answer: in ${st}`, answer, { pc: st });
    // ── relayed frames ─────────────────────────────────────────────────────
    const relay = (type: string) => ({ type, payload: 'c2VhbGVk' });
    await drive('call relay: a call with a key', relay('call_relay'), { key: true, inner: 'call' });
    await drive('call relay: a call on a session', relay('call_relay'), { session: true, inner: 'call' });
    await drive('call relay: no key nor session', relay('call_relay'), { inner: 'call' });
    await drive('call relay: an introduction inside', relay('call_relay'), { key: true, inner: 'id' });
    await drive('call relay: a message inside', relay('call_relay'), { key: true, inner: 'msg' });
    await drive('id relay: an introduction', relay('id_relay'), { key: true, inner: 'id' });
    await drive('id relay: a call inside', relay('id_relay'), { key: true, inner: 'call' });
    await drive('id relay: a message inside', relay('id_relay'), { session: true, inner: 'msg' });
    await drive('id relay: no key yet', relay('id_relay'), { inner: 'id' });
    return { note: 'the live line\'s signal frame gates (4931ak): each step one room frame through the real manager\'s handleSignal, the line\'s own steps standing in.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; log: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`signal-gate: no step where ${what}`); };
  any('an answer was taken', steps.some((s) => s.name === 'answer: in have-local-offer' && s.log.includes('remoteDescription')));
  any('a relayed call was dispatched', steps.some((s) => s.log.includes('callSignal')));
  if (steps.length < 20) problems.push(`signal-gate: only ${steps.length} steps`);
  return problems;
}
