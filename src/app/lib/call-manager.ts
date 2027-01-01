/**
 * Call-Manager — P2P + Media Orchestrierung, SDP, ICE, State-Machine
 *
 * Orchestriert P2PManager (Signaling ueber verschluesselten DataChannel)
 * und MediaStreamManager (lokaler Audio/Video-Stream).
 *
 * Erstellt einen SEPARATEN RTCPeerConnection fuer Media —
 * der DataChannel-PC vom P2PManager wird NICHT wiederverwendet.
 *
 * ICE Candidates laufen ueber den verschluesselten DataChannel,
 * NICHT ueber den Signaling-Server.
 *
 * State-Machine:
 *   Anrufer:    idle → ringing → connecting → active → ended
 *   Angerufener: idle → incoming → connecting → active → ended
 * 'active' wird erst beim ECHTEN Verbindungs-Ereignis bestätigt
 * (connectionState 'connected' bzw. iceConnectionState 'connected'/'completed'),
 * NICHT schon beim SDP-Austausch — sonst zeigt die Oberfläche „verbunden",
 * während ICE/DTLS noch laufen (454d, Befund 2).
 * 30s Klingel-Timeout: kein Abnehmen → ended + hangup senden.
 * Reconnect (454d, Befund 1): 'disconnected' ist meist nur ein kurzer Aussetzer
 * (Paketverlust, WLAN↔Mobilfunk). Wir legen NICHT sofort auf, sondern geben eine
 * Frist + stoßen anrufer-seitig einen ICE-Neustart an. Nur 'failed' und das
 * Verstreichen der Frist sind endgültig.
 *
 * Nutzung:
 *   const cm = new CallManager();
 *   cm.onStateChange((state, type) => { ... });
 *   cm.onStreamsChange((local, remote, cameraProblem) => { ... });
 *   await cm.startCall('video', sendFn);
 *   cm.handleSignal(signal);      // eingehende Signale vom P2PManager
 *   await cm.acceptCall();
 *   cm.hangup();
 *   cm.destroy();
 */

import { applyHeldOffer, forgetHeldOffer, holdUntilAnswered, nameSentStreams, newHeldOffer, RepeatedAnswers, type ChangeOptions, type HeldOffer } from '@/app/lib/line-streams';
import { candidateFits, LinuxPictures, linuxVoice, markLine, offerOnlyVp8, picturesSent, readLineMarks, remotePictureLines, sameRemoteSession, sessionId } from '@/app/lib/linux-line';
import { MediaStreamManager, type AcquireResult } from '@/app/lib/media-stream-manager';
import { cameraProblemOf, cameraSwitchProblemOf, type CameraProblem } from '@/app/lib/camera-problem';
import { CallMic, micAsk, type MicLoss } from '@/app/lib/call-mic';
import type { ScreenProblem } from '@/app/lib/screen-problem';
import { type CallSignal } from '@/app/lib/p2p-manager';
import { callIceServers, NEST_CONNECT_MS, nestFallbackServers } from '@/app/lib/nest/nest-call-relay';
import { ICE_PAIRS_EVENT, iceTallyText, ICE_TALLY_EVENT, logCallDiag, notePendingOffer, pairTallyText, newIceTally, tallyCandidate, tallyIceError, tallyRemoteSdp } from '@/app/lib/call-diagnostics';
import { nativeSetCallAudioMode } from '@/app/lib/native/bridge';
import {
  CallMachine,
  type CallCommand,
  type CallEvent,
  type CallSignalOut,
  type CallState,
  type CallTimer,
  type CallType,
} from '@/app/lib/call-machine';
import { armHeldAwareTimer, HELD_GRACE_MS, lateText } from '@/app/lib/held-page-timer';
import { isScreenCaptureCancel, isScreenShareSupported, openScreenCapture, screenCaptureErrorText } from '@/app/lib/screen-capture';
import { loadFskLevel } from '@/app/lib/child-lock';
import { logDiag } from '@/app/lib/diagnostics';
import { holdIce } from '@/app/lib/core/ice-hold-core';
import { callStart, loadRelayStart, readStats, routeIsRelayed, routeText, selectedRoute } from '@/app/lib/call-path';
import { CoreCard, queryCard } from '@/app/lib/core/app-core';
import { isLinuxWebKit } from '@/app/lib/frame-e2ee';
import { acceptGo, acceptWait, callNote, directPin, iceFlush, iceOwn, iceTheirs, startGo } from '@/app/lib/call-care';
import { closeLine, lineSignal, quietLine } from '@/app/lib/close-line';

/*
 * 4932q: the in-call media changes are the core's (card App part `callmedia`,
 * `core/src/cards/app/call_media.rs`, card 0 0.134.8): when the camera and
 * the own screen may switch, which transceiver is the camera's and how its
 * direction turns, whether the other's screen stays, when a media change is
 * offered (again) and who steps back when both offered. The peer connection
 * and the tracks stay here.
 */
function mediaAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { callmedia: { q, a: JSON.stringify(a) } });
}

/*
 * 4932s: the outgoing call-signal queue is the core's (card App part
 * `callqueue`, `core/src/cards/app/call_queue.rs`): one flush at a time,
 * the head kept on refusal, the flush again after 400 ms while the call
 * lives, a resend never queued twice, and which list keeps an own candidate.
 */
function queueAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { callqueue: { q, a: JSON.stringify(a) } });
}

/*
 * 4932t: the line states and incoming tracks are the core's (card App part
 * `callline`, `core/src/cards/app/call_line.rs`): which connection or ICE
 * state becomes which machine event, when the line counts as secured, and
 * which incoming video is the other side's screen.
 */
function lineAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { callline: { q, a: JSON.stringify(a) } });
}

/*
 * 4932u: the direct way is the core's (card App part `calldirect`,
 * `core/src/cards/app/call_direct.rs`): how long the chat line is asked, the
 * callee's candidate pool, when the paths open, who looks for the direct way
 * on which route, when the restart goes and when it steps back.
 */
function directAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { calldirect: { q, a: JSON.stringify(a) } });
}

// ── Typen ───────────────────────────────────────────────────────────────────

// N2 (3851j): the state machine is the core's (`call-machine.ts`); its states,
// types and deadlines are its own.
export type { CallState, CallType } from '@/app/lib/call-machine';
export { RING_TIMEOUT_MS } from '@/app/lib/call-machine';
export { ringAcceptMaxMs } from '@/app/lib/call-care';

/** 6831: the own microphone lost in the running call, and why the last try to share the screen failed. */
export interface OwnCallTrouble { mic: MicLoss | null; screen: ScreenProblem | null }

type SendSignalFn = (signal: CallSignal) => Promise<boolean>;
type StateChangeCb = (state: CallState, callType: CallType) => void;
type StreamsChangeCb = (
  localStream: MediaStream | null,
  remoteStream: MediaStream | null,
  cameraProblem: CameraProblem | null,
  /** 6831: what else of this device's own does not go; `null` — the call is over. */
  trouble: OwnCallTrouble | null,
) => void;
type ErrorCb = (err: unknown, phase: 'start' | 'accept') => void;
/** 5043: the own shared screen (null: not sharing) and the other side's, if any. */
type ScreenShareCb = (ownScreen: MediaStream | null, remoteScreen: MediaStream | null) => void;
type PeerRingingCb = (ringing: boolean) => void;
type RemoteAcceptedCb = () => void;

/** 3766 — how long a failed line's statistics may take before the hang-up goes on. */
const PAIRS_READ_MS = 1_000;

/** 6797: how often in a row a line with the Linux app that does not come to stand is built again, and after which time it is looked at. */
const NEW_LINE_TRIES = 3;
const NEW_LINE_STANDS_MS = 12_000;
/** 6797: in the Linux app no event names an arriving track: how long and how often it is looked for after each description. */
const TRACK_WATCH_MS = 15_000;
const TRACK_LOOK_MS = 500;

/**
 * 5285 — the secured line stands (DTLS over the chosen pair: the media flows).
 * An engine without `connectionState` has only the ICE path to go by.
 */
function lineSecured(pc: RTCPeerConnection): boolean {
  return lineAsk<boolean>('secured', { conn: pc.connectionState, ice: pc.iceConnectionState });
}

// ── Manager ─────────────────────────────────────────────────────────────────

/** 6946: what one line of a call has under way (`CallManager.lineOffers`). */
interface LineOffers {
  held: HeldOffer | null;
  repeated: RepeatedAnswers;
  /** What waits for the line to settle, and how to look again. */
  due: { look: () => void; options?: ChangeOptions } | null;
  run: Promise<void>;
  /** 6797: this end offered the line (with the Linux app). */
  offerer?: boolean;
  /** 6797: our answer to the line the Linux app offered. */
  answer?: string;
}

export class CallManager {
  /** N2 (3851j): every decision — state, guards, deadlines, what to send — is the machine's. */
  private machine = new CallMachine();
  private pc: RTCPeerConnection | null = null;
  private media = new MediaStreamManager();
  private remoteStream: MediaStream | null = null;
  // 5043 — screen share in the 1:1 call. Ours goes out on a video line of its
  // own (its own stream id); the other side's arrives on a video line whose
  // stream is not the one its microphone came on — never mixed into
  // `remoteStream`, whose one <video> carries the call's sound.
  private screenStream: MediaStream | null = null;
  private remoteScreenStream: MediaStream | null = null;
  /** The stream id the other side's microphone (and camera) arrive on. */
  private remoteMainStreamId: string | null = null;
  private screenShareCb: ScreenShareCb | null = null;
  /** 6809: why this call has no camera here (`null`: nothing is wrong with it). */
  private cameraProblem: CameraProblem | null = null;
  private screenProblem: ScreenProblem | null = null;
  /** 5219/6831: the microphone of the running call — taken by the system, fetched again, or gone. */
  private readonly mic = new CallMic({
    media: this.media,
    state: () => this.getState(),
    swap: (track, old) => this.swapMic(track, old),
    changed: () => this.emitStreams(),
    name: 'Anruf',
  });
  private sendSignal: SendSignalFn | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  // Ausgehende Warteschlange fuer kritische Signale (offer/answer/ice).
  // Der DataChannel meldet 'connected', bevor die E2E-Verschluesselung steht —
  // ein in dieser Luecke gesendetes Signal wirft sendCallSignal weg (false).
  // Genau das liess den Anruf haengen: Offer/Answer kamen nie an, der Anrufer
  // klingelte endlos. Wir puffern und reichen in Reihenfolge nach, sobald der
  // Kanal das Signal annimmt.
  private outgoing: CallSignal[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  // 750 — genau EIN flushOutgoing-Lauf zur Zeit. Vorher stieß jede enqueueSignal
  // einen weiteren Lauf an; zwei gleichzeitige Läufe warteten auf DASSELBE
  // Kopf-Signal, sendeten es doppelt und shifteten danach ZWEI Elemente — das
  // zweite (z.B. ein ICE-Kandidat) ging ungesendet verloren.
  private flushing = false;
  // 538af — der ausgehende Offer (Anrufer), für die periodische Wiederholung im
  // Klingeln. Dieselbe Objekt-Referenz behält ihren beim ersten Senden gesetzten
  // Nonce, sodass jede Wiederholung als Doppelgänger desselben Offers erkennbar ist.
  private offerSignal: CallSignal | null = null;
  // Der Angerufene steht schon auf 'incoming' — und zeigt damit den Annehmen-Knopf —,
  // bevor seine RTCPeerConnection existiert: der Aufbau holt erst die TURN-
  // Zugangsdaten übers Netz. Dieses Versprechen wird eingelöst, sobald der Aufbau
  // durch ist (geglückt ODER gescheitert); acceptCall wartet darauf. Wann es
  // entsteht und wann es eingelöst wird, sagt die Maschine (`pcReady`,
  // `releasePcReady`).
  private pcReady: Promise<void> | null = null;
  private resolvePcReady: (() => void) | null = null;
  // Anruf-Schnellstart — im Klingeln getrickelte EIGENE ICE-Kandidaten (Anrufer).
  // Der Notweg-Relay puffert nichts: Joint der Angerufene den Signaling-Room erst
  // nach dem Kaltstart, sind früher relayte Kandidaten verpufft. Sie werden darum
  // mit dem Offer wiederholt (feste Nonces → Empfänger-Dedup verwirft Doppel).
  // 4963: the caller keeps its later ones here too — after the answer the core
  // has them sent again (`resendIce`) until the secured line stands.
  private ringingIce: CallSignal[] = [];
  // 5950: the caller's own candidates the connection gave before its offer
  // stood (setLocalDescription not yet resolved — WebKitGTK does that). Sent
  // first, they reached the callee before any offer: the callee drops a
  // candidate without a call, its nonce already burnt, so no resend carried it
  // again („fern keine"). They wait here and go right behind the offer.
  private iceBeforeOffer: CallSignal[] = [];
  // 4880 — the callee's answer and its own candidates, held for the answer
  // resend: an answer lost on the way (a sealed frame the caller could not
  // open) was never sent again — the caller rang on, the callee's line failed.
  // Fixed nonces → the caller drops what it already has.
  private answerSignal: CallSignal | null = null;
  private answerIce: CallSignal[] = [];
  /** The deadlines the machine armed: their cancels. */
  private timers = new Map<CallTimer, () => void>();
  // 3766 — this call's ICE candidates by type, logged once at cleanup.
  private iceTally = newIceTally();
  /** 7142: how the last line of this manager stood when it was taken down, for `iceReport`. */
  private lastLine: string | null = null;
  /** 6169: the other side's candidates this call's connection refused. */
  private iceRefused = 0;
  /** The error a setup run threw, for the machine's `error` command. */
  private setupError: unknown = null;
  private mediaReported = false;
  private stateChangeCb: StateChangeCb | null = null;
  private activeSince: number | null = null;
  private streamsChangeCb: StreamsChangeCb | null = null;
  private errorCb: ErrorCb | null = null;
  private peerRingingCb: PeerRingingCb | null = null;
  private remoteAcceptedCb: RemoteAcceptedCb | null = null;
  /** 5285: this call's connection started relay-only (its policy is opened once the line stands). */
  private relayStart = false;
  /**
   * 6946: the change offers of one line. An offer is HELD: sent, but applied to
   * the line only with its answer. Applied at once it had to be rolled back when
   * both ends changed something within one round trip (a camera here, one there),
   * and Chromium does not come back from that: both cameras on, `sendrecv` at
   * both ends, and no picture for either. An offer never applied is just
   * forgotten. `run` keeps the steps of a line in their order.
   */
  private readonly lineOffers = new WeakMap<RTCPeerConnection, LineOffers>();
  /** 5479: this end is WebKitGTK (the Linux app) — setConfiguration rebuilds its running line. */
  private readonly gtkEnd = isLinuxWebKit(typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '');
  /** 6797: what the other end's descriptions say of it: it is the Linux app; it takes a line built anew. */
  private peer = { plain: false, anew: false };
  /** 6797: a new line is on its way; candidates wait for it. */
  private lineComing = false;
  /** 6797: the line `remoteStream` is of. */
  private heardLine: RTCPeerConnection | null = null;
  /** 6797: the pictures the other end sends, as the last line was built for. */
  private places = 0;
  /** 6797: new lines in a row that did not come to stand. */
  private lineTries = 0;
  /** The other end's lines this end took (session ids): each offer is taken once. */
  private readonly takenLines = new Set<string>();
  /** 6797: the own Nest's relay did not carry a line of this call: the next ones take our servers too. */
  private nestCarriesNot = false;
  private linuxPictures = new LinuxPictures();
  /** 5285: the direct way was looked for on this call's line (once per call). */
  private directLooked = false;
  /** 5586: this call's line started on the own Nest's relay only (fallback to ours armed). */
  private nestRelay = false;
  /** 5586: the fallback deadline, armed at the line's first connectivity check. */
  private nestTimer: ReturnType<typeof setTimeout> | null = null;
  /** 5285: does the chat line to this device run direct now? (none: never) */
  private chatLineDirect: (() => Promise<boolean>) | null = null;

  /** 5285: how to ask whether the chat line to this call's device runs direct. */
  setChatLineProbe(probe: (() => Promise<boolean>) | null) { this.chatLineDirect = probe; }

  // ── Callbacks registrieren ──────────────────────────────────────────────

  onStateChange(cb: StateChangeCb) { this.stateChangeCb = cb; }
  onStreamsChange(cb: StreamsChangeCb) { this.streamsChangeCb = cb; }
  /** 5043: own screen share on/off and the other side's shared screen. */
  onScreenShareChange(cb: ScreenShareCb) { this.screenShareCb = cb; }
  isScreenSharing(): boolean { return !!this.screenStream; }
  /** 5043: the other side's shared screen, if it shares. */
  getRemoteScreenStream(): MediaStream | null { return this.remoteScreenStream; }
  onError(cb: ErrorCb) { this.errorCb = cb; }
  onPeerRingingChange(cb: PeerRingingCb) { this.peerRingingCb = cb; }
  /** 3426aa: the callee's person pressed Accept — before its line stands. */
  onRemoteAccepted(cb: RemoteAcceptedCb) { this.remoteAcceptedCb = cb; }

  /** Arego-IDs fuer Glare-Resolution setzen (niedrigere ID = Caller gewinnt). */
  setDeviceIds(localId: string, peerId: string) {
    this.machine.setDeviceIds(localId, peerId);
    this.peerTag = peerId ? ` ziel=${peerId.slice(0, 6)}…` : '';
  }

  /**
   * 4222c: which callee device a line belongs to. A call to a person with two
   * devices runs one manager per device (call-orchestrator), and every line
   * below came twice with nothing to tell them apart — #160 read as a double
   * startCall. The same short form as the delivery report's `ziel=`.
   */
  private peerTag = '';

  // ── Getter ──────────────────────────────────────────────────────────────

  getState(): CallState { return this.machine.read().state; }
  getCallType(): CallType { return this.machine.read().callType; }
  /** 2958kl — when the media of the call that ended last had dropped (null: it ran to the end). */
  getLastMediaLostAt(): number | null { return this.machine.read().lastMediaLostAt; }
  getLocalStream(): MediaStream | null { return this.media.getStream(); }
  getRemoteStream(): MediaStream | null { return this.remoteStream; }
  isCameraUnavailable(): boolean { return this.cameraProblem !== null; }
  getCameraProblem(): CameraProblem | null { return this.cameraProblem; }
  getTrouble(): OwnCallTrouble { return { mic: this.mic.loss, screen: this.screenProblem }; }
  /** 6831: the tracks on this call's lines, for the test mode. */
  sentTracks(): (MediaStreamTrack | null)[] { return this.pc?.getSenders().map((s) => s.track) ?? []; }
  /** 6831: the person wants to be heard — a microphone that is gone is asked for again. */
  retryMic(): boolean { return this.mic.retry(); }
  /** 6797: the statistics of the line; what is read last is waited for before the line is closed for a new one (`replaceLine`). */
  private lineStats(pc: RTCPeerConnection): Promise<RTCStatsReport> {
    const read = pc.getStats();
    this.statsRun = read;
    return read;
  }
  private statsRun: Promise<unknown> | null = null;

  /**
   * 4910 — the network path of the running call in one line: the candidate
   * tally (TURN, local/remote types, gathering) and the candidate pairs by
   * state, for an error text when a call stays at „connecting".
   */
  async iceReport(): Promise<string> {
    const pc = this.pc;
    // 7142: a call that gave up has no line left; how it stood says why.
    if (!pc) return this.lastLine ? `keine Verbindung mehr, zuletzt: ${this.lastLine}` : 'keine Verbindung';
    const pairs: Record<string, number> = {};
    const dtls: string[] = [];
    try {
      (await this.lineStats(pc)).forEach((r: { type?: string; state?: string; dtlsState?: string }) => {
        if (r.type === 'candidate-pair') pairs[r.state ?? '?'] = (pairs[r.state ?? '?'] ?? 0) + 1;
        if (r.type === 'transport' && r.dtlsState) dtls.push(r.dtlsState);
      });
    } catch { /* an engine without getStats */ }
    const pairText = Object.entries(pairs).map(([s, n]) => `${s} ${n}`).join(' ') || 'keine';
    // 5816: ICE completed with a succeeded pair on both sides, yet the call
    // stayed at „connecting" (2nd such kind2 case after 5651) — the overall
    // connection state and the DTLS state say whether the handshake on top
    // of the path is what never finished.
    return `${iceTallyText(this.iceTally, pc.iceConnectionState, pc.iceGatheringState)}, Paare ${pairText}, Verbindung ${pc.connectionState ?? '?'}, DTLS ${dtls.join(' ') || '?'}`;
  }
  /**
   * 5188 — the picture path of the running call in one line, for an error
   * text when the other side sees no picture: the own camera track's state,
   * the signaling state and the video counters out (encoded/sent frames)
   * and in (received/decoded frames). Counts and states only.
   */
  async videoReport(): Promise<string> {
    const pc = this.pc;
    if (!pc) return 'keine Verbindung';
    const cam = this.media.getStream()?.getVideoTracks()[0];
    const camText = cam ? `${cam.readyState}${cam.muted ? ' stumm' : ''}${cam.enabled ? '' : ' aus'}` : 'keine';
    const counts: string[] = [];
    try {
      (await this.lineStats(pc)).forEach((r: Record<string, unknown>) => {
        if (r.kind !== 'video' && r.mediaType !== 'video') return;
        if (r.type === 'outbound-rtp') counts.push(`raus ${r.framesEncoded ?? '?'}/${r.framesSent ?? '?'} Bilder ${r.bytesSent ?? '?'} B`);
        if (r.type === 'inbound-rtp') counts.push(`rein ${r.framesReceived ?? '?'}/${r.framesDecoded ?? '?'} Bilder ${r.bytesReceived ?? '?'} B`);
      });
    } catch { /* an engine without getStats */ }
    return `Kamera ${camText}, ${pc.signalingState}, ${counts.join(', ') || 'keine Bildzähler'}`;
  }
  /**
   * 5225 — how many video frames the own side has encoded on this call so
   * far (summed over its outbound video counters); null without a connection
   * or counters. A live camera track that encodes 0 frames gave no picture
   * at all — on a computer whose camera another program holds, Firefox hands
   * out such a track instead of refusing.
   */
  async videoFramesOut(): Promise<number | null> {
    const pc = this.pc;
    if (!pc) return null;
    let frames: number | null = null;
    try {
      (await this.lineStats(pc)).forEach((r: Record<string, unknown>) => {
        if (r.type !== 'outbound-rtp' || (r.kind !== 'video' && r.mediaType !== 'video')) return;
        frames = (frames ?? 0) + (typeof r.framesEncoded === 'number' ? r.framesEncoded : 0);
      });
    } catch { /* an engine without getStats */ }
    return frames;
  }
  /** Caller: the callee's device confirmed it rings (or the fallback passed). */
  isPeerRinging(): boolean { return this.machine.read().peerRinging; }

  // ── 4893: Kamera an/aus im laufenden Anruf ──────────────────────────────

  /** 4893 — how often one camera switch is offered again after a crossing offer. */
  private cameraReoffers = 0;

  /**
   * 4893 (Aras 4893a) — the own camera on or off while the call runs, in a
   * voice call as in a video call: a voice call becomes a video call and back,
   * without hanging up. On: the camera is asked for and goes onto the call's
   * video sender (a voice call gets its video line by a renegotiation). Off:
   * the camera is stopped (its light goes out) and the sender stays empty;
   * the renegotiation says „I send no picture", so the other side's picture
   * track goes mute and its view goes back to the voice call.
   *
   * The renegotiation is the running call's own (454d): an offer marked as a
   * restart — never a new call — that the other side answers in its
   * renegotiation branch. Answers whether the camera is now as asked; a
   * refused or missing camera is kept as `cameraProblem` (the window says why;
   * the button stays, and each try starts without the old reason).
   */
  async setCamera(on: boolean): Promise<boolean> {
    const pc = this.pc;
    if (!mediaAsk<boolean>('cameraGate', { pc: !!pc, state: this.getState(), stream: !!this.media.getStream() })) return false;
    const { gen } = this.machine.read();
    if (this.cameraProblem) {
      // 6809: a new try — the same reason again must show (and be read out) as a new one.
      this.cameraProblem = null;
      this.emitStreams();
    }
    try {
      const track = on ? await this.media.cameraOn() : null;
      const line = this.pc; // 6797: with the Linux app it may be a new one by now
      if (!line || this.machine.read().gen !== gen) return false;
      const tx = this.cameraTransceiver(line);
      const plan = mediaAsk<{ way: string; dir: RTCRtpTransceiverDirection | null }>('cameraDir', { on, tx: !!tx, dir: tx?.direction });
      if (this.buildsAnew()) {
        // 6797: the line stays as it is, the next one carries what is on now.
        if (!track) this.media.cameraOff();
        logCallDiag(on ? 'Kamera an im Anruf' : 'Kamera aus im Anruf', 'neue Leitung (Linux-App)');
      } else if (track) {
        const stream = this.media.getStream()!;
        if (tx && plan.way === 'replace') {
          await tx.sender.replaceTrack(track);
          tx.sender.setStreams?.(stream);
          if (plan.dir) tx.direction = plan.dir;
        } else {
          line.addTrack(track, stream);
        }
        logCallDiag('Kamera an im Anruf', tx ? 'Bildleitung steht' : 'neue Bildleitung');
      } else {
        this.media.cameraOff();
        if (tx && plan.way === 'remove') {
          await tx.sender.replaceTrack(null);
          if (this.machine.read().gen !== gen) return false;
          if (plan.dir) tx.direction = plan.dir;
        }
        logCallDiag('Kamera aus im Anruf');
      }
    } catch (err) {
      if ((err as Error)?.name !== 'MediaAcquireCancelledError') {
        console.warn('[CallManager] Kamera umschalten fehlgeschlagen:', err);
        logCallDiag('Kamera im Anruf nicht verfügbar', String(err));
        if (on) this.cameraProblem = cameraProblemOf(err);
      }
      this.emitStreams();
      return false;
    }
    this.cameraReoffers = 0;
    this.emitStreams();
    await this.offerMediaChange();
    return true;
  }

  /** 6847 — a line for the other side's picture while this device sends none. */
  private addReceivingVideoLine(pc: RTCPeerConnection, stream: MediaStream): void {
    // The call's own stream is named at once: a camera turned on later comes on it, not as a screen.
    pc.addTransceiver('video', { direction: 'recvonly', streams: [stream] });
    logCallDiag('Bildleitung nur zum Empfangen', 'ohne eigene Kamera');
  }

  /**
   * 4893/5043 — the video line the camera goes on: the one it is on already, else
   * never the line our screen share sends on or the other side's screen arrives on.
   */
  private cameraTransceiver(pc: RTCPeerConnection): RTCRtpTransceiver | undefined {
    const screenOut = this.screenStream?.getVideoTracks()[0] ?? null;
    const screenIn = this.remoteScreenStream?.getVideoTracks()[0] ?? null;
    const all = pc.getTransceivers();
    // 6847: the line the camera is on, whatever arrives on it. The browser puts a
    // shared screen on a line that sends nothing yet, so their screen may come in
    // where our camera goes out; „Kamera aus" then left our last picture standing.
    const carrying = all.find((t) => t.sender.track?.kind === 'video' && t.sender.track !== screenOut && t.currentDirection !== 'stopped');
    if (carrying) return carrying;
    const txs = all.map((t) => ({
      kind: t.receiver.track?.kind,
      cur: t.currentDirection,
      ownScreen: !!screenOut && t.sender.track === screenOut,
      theirScreen: !!screenIn && t.receiver.track === screenIn,
    }));
    const at = mediaAsk<number | null>('cameraTx', { txs });
    return at == null ? undefined : all[at];
  }

  /**
   * 5043 (Aras Q926/Q927) — share the own screen in the running 1:1 call, on
   * the computer (the browser's picker: screen / window / tab) and in the
   * phone app. From FSK 16 on, checked here as well as at the button. The
   * screen goes out on a video line of its own, so the camera (if on) keeps
   * its line; one renegotiation of the running call (as the camera's, 4893).
   * Ends only by `stopScreenShare` (the button), the system's own stop (the
   * track's `ended`) or hanging up — never by leaving the app or the tab.
   * `capture` opens the picture (the system's picker); the test mode hands
   * in a drawn one (`calls.screen-share`).
   */
  async startScreenShare(capture: () => Promise<MediaStream> = openScreenCapture): Promise<boolean> {
    const pc = this.pc;
    if (!mediaAsk<boolean>('screenGate', {
      pc: !!pc, state: this.getState(), sharing: !!this.screenStream,
      custom: capture !== openScreenCapture, supported: isScreenShareSupported(), fsk: loadFskLevel(),
    })) return false;
    // 6831: a new try — the same reason again must show (and be read out) as a new one.
    this.setScreenProblem(null);
    let stream: MediaStream;
    try {
      stream = await capture();
    } catch (err) {
      if (!isScreenCaptureCancel(err)) {
        console.warn('[CallManager] Bildschirm teilen fehlgeschlagen:', err);
        logCallDiag('Bildschirm teilen nicht möglich', screenCaptureErrorText(err));
        if (this.pc === pc) this.setScreenProblem('failed');
      }
      return false;
    }
    const track = stream.getVideoTracks()[0];
    // Hung up (or a second share) while the picker was open: nothing goes out.
    if (!mediaAsk<boolean>('screenKeep', { track: !!track, samePc: this.pc === pc, state: this.getState(), sharing: !!this.screenStream })) {
      stream.getTracks().forEach((t) => t.stop());
      if (!track && this.pc === pc && !this.screenStream) {
        logCallDiag('Bildschirm teilen nicht möglich', 'keine Bildspur');
        this.setScreenProblem('noTrack');
      }
      return false;
    }
    this.screenStream = stream;
    track.onended = () => { if (this.screenStream === stream) void this.stopScreenShare(); };
    logDiag('sensors', 'screen share on');
    logCallDiag('Bildschirm teilen an (Anruf zu zweit)');
    try {
      // 6797: in the Linux app the next line carries it (`offerMediaChange` builds that).
      if (!this.buildsAnew()) pc!.addTrack(track, stream);
    } catch (err) {
      console.warn('[CallManager] Bildschirm-Spur nicht angelegt:', err);
      this.dropOwnScreen();
      this.emitScreen();
      logCallDiag('Bildschirm teilen nicht möglich', screenCaptureErrorText(err));
      this.setScreenProblem('failed');
      return false;
    }
    this.emitScreen();
    this.cameraReoffers = 0;
    await this.offerMediaChange();
    return true;
  }

  /** 5043 — end the own screen share: the line goes quiet, the capture stops. */
  async stopScreenShare(): Promise<void> {
    const stream = this.screenStream;
    if (!stream) return;
    const pc = this.pc;
    const track = stream.getVideoTracks()[0];
    const sender = pc?.getSenders().find((s) => s.track === track);
    this.dropOwnScreen();
    this.emitScreen();
    if (pc && sender) {
      if (!this.buildsAnew()) try { pc.removeTrack(sender); } catch { /* the line is gone already */ }
      this.cameraReoffers = 0;
      await this.offerMediaChange();
    }
  }

  private dropOwnScreen(): void {
    if (!this.screenStream) return;
    this.screenStream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.screenStream = null;
    logDiag('sensors', 'screen share off');
    logCallDiag('Bildschirm teilen aus (Anruf zu zweit)');
  }

  /** 5043 — the call ended: the own capture stops, the other side's screen view goes. */
  private dropScreens(): void {
    const had = !!this.screenStream || !!this.remoteScreenStream;
    this.dropOwnScreen();
    this.remoteScreenStream = null;
    this.remoteMainStreamId = null;
    if (had) this.emitScreen();
  }

  private setScreenProblem(problem: ScreenProblem | null): void {
    if (this.screenProblem === problem) return;
    this.screenProblem = problem;
    this.emitStreams();
  }

  private emitScreen(): void {
    this.screenShareCb?.(this.screenStream, this.remoteScreenStream);
  }

  /**
   * 5043 — after a renegotiation settled: does the line the other side's
   * screen came on still receive? It no longer does once they ended the
   * share (their sender was taken off) — then the screen view goes, instead
   * of standing frozen on its last picture.
   */
  private checkRemoteScreen(): void {
    const pc = this.pc;
    const track = this.remoteScreenStream?.getVideoTracks()[0];
    const tx = pc && track ? pc.getTransceivers().find((t) => t.receiver.track === track) : undefined;
    const way = mediaAsk<string>('remoteScreen', { pc: !!pc, track: !!track, found: !!tx, cur: tx?.currentDirection, live: track?.readyState === 'live' });
    if (way !== 'drop') return;
    this.remoteScreenStream = null;
    this.emitScreen();
  }

  private offersOf(pc: RTCPeerConnection): LineOffers {
    let line = this.lineOffers.get(pc);
    if (!line) this.lineOffers.set(pc, line = { held: null, repeated: new RepeatedAnswers(), due: null, run: Promise.resolve() });
    return line;
  }

  /** 6946: where the line stands for the two ends: a held offer counts as an open one of ours. */
  private lineState(pc: RTCPeerConnection): RTCSignalingState {
    return pc.signalingState === 'stable' && this.offersOf(pc).held ? 'have-local-offer' : pc.signalingState;
  }

  /**
   * 6946: one step of the call's line after the other. 6797: each gets the line
   * of its moment, a new one (Linux app) goes on in the old one's order; a step
   * of a call that is over is left out.
   */
  private inLineOrder(step: (pc: RTCPeerConnection) => Promise<void>): Promise<void> {
    if (!this.pc) return Promise.resolve();
    const line = this.offersOf(this.pc);
    const { gen } = this.machine.read();
    line.run = line.run.then(() => (this.pc && this.machine.read().gen === gen ? step(this.pc) : undefined))
      .catch((err) => { console.warn('[CallManager] Renegotiation fehlgeschlagen:', err); });
    return line.run;
  }

  /** 4893 — a renegotiation offer for a change of our own media (camera on/off), or an ICE restart. */
  private offerMediaChange(options?: ChangeOptions): Promise<void> {
    return this.inLineOrder((pc) => this.makeChangeOffer(pc, options));
  }

  private async makeChangeOffer(pc: RTCPeerConnection, options?: ChangeOptions): Promise<void> {
    // 5060bm: a change offered while the line was mid-negotiation was dropped in
    // silence — the other side then kept a stopped screen share frozen for minutes.
    // Now it waits for the line to settle and is offered then.
    const now = () => mediaAsk<string>('offerNow', { samePc: this.pc === pc, signaling: this.lineState(pc) });
    const first = now();
    if (first === 'skip') return;
    if (first === 'wait') { this.offerWhenStable(pc, options); return; }
    if (this.buildsAnew()) {
      if (options?.iceRestart || !this.carriesOurPictures(pc)) await this.buildLine(options?.iceRestart ? 'Weg verloren' : 'Bild wechselt');
      return;
    }
    try {
      nameSentStreams(pc, [this.media.getStream(), this.screenStream]);
      const offer = await pc.createOffer(options);
      const again = now();
      if (again === 'skip') return;
      if (again === 'wait') { this.offerWhenStable(pc, options); return; }
      this.holdOffer(pc, await newHeldOffer(pc, offer.sdp ?? '', options));
      console.log(options?.iceRestart ? '[CallManager] ICE-Neustart — neuer Offer' : '[CallManager] Kamera-Wechsel — neuer Offer');
      logCallDiag(options?.iceRestart ? 'ICE-Neustart angeboten' : 'Medien-Wechsel angeboten');
      // 2958 — marked as a restart, so a device without this call never takes it for a new one.
      this.act({ e: 'restartOfferMade', sdp: offer.sdp ?? '' });
    } catch (err) {
      console.warn('[CallManager] Wechsel — Offer fehlgeschlagen:', err);
      logCallDiag('Medien-Wechsel nicht angeboten', String(err).slice(0, 80));
    }
  }

  /**
   * 5060bm: offer a change once the line is stable again (one waiter per line,
   * one offer for all changes). An offer without an answer does not hold it for
   * the rest of the call (`holdOffer`).
   */
  private offerWhenStable(pc: RTCPeerConnection, options?: ChangeOptions): void {
    logCallDiag('Medien-Wechsel wartet', this.lineState(pc));
    const line = this.offersOf(pc);
    if (line.due) {
      // The restart of a lost connection is not made less by the search for the direct way.
      if (options && !(line.due.options && options.once)) line.due.options = options;
      return;
    }
    const look = () => {
      const way = mediaAsk<string>('waitStable', { samePc: this.pc === pc, signaling: this.lineState(pc) });
      if (way === 'wait') return;
      pc.removeEventListener('signalingstatechange', look);
      const due = line.due;
      line.due = null;
      if (way !== 'drop') void this.offerMediaChange(due?.options);
    };
    line.due = { look, options };
    pc.addEventListener('signalingstatechange', look, { signal: lineSignal(pc) });
  }

  /** 6946: our change offer is out: repeated while its answer is missing, then dropped (`holdUntilAnswered`). */
  private holdOffer(pc: RTCPeerConnection, held: HeldOffer): void {
    const line = this.offersOf(pc);
    line.held = held;
    holdUntilAnswered(held, directAsk<number>('reportMs', {}), {
      open: () => this.pc === pc && line.held === held,
      again: (sdp) => {
        logCallDiag('Medien-Wechsel ohne Antwort', 'dasselbe Angebot geht noch einmal');
        this.act({ e: 'restartOfferMade', sdp });
      },
      drop: () => {
        logCallDiag('Medien-Wechsel ohne Antwort', 'Angebot verworfen');
        this.dropHeldOffer(pc);
      },
    });
  }

  /** 6946: our offer got no answer: it is forgotten, and what waited behind it goes on. */
  private dropHeldOffer(pc: RTCPeerConnection): void {
    const line = this.offersOf(pc);
    const { held } = line;
    line.held = null;
    void forgetHeldOffer(pc, held).catch(() => {}).then(() => line.due?.look());
  }

  /**
   * 4893 — after a renegotiation settled: does a camera switch of ours still
   * miss in it (both sides offered at once, one offer was dropped)? Then it
   * is offered again, after a short random pause so two crossing offers do not
   * cross again; at most `CAMERA_REOFFER_MAX` times per switch.
   */
  private checkMediaNegotiated(): void {
    const pc = this.pc;
    if (!pc) return;
    if (this.buildsAnew()) {
      if (this.cameraReoffers < NEW_LINE_TRIES && !this.carriesOurPictures(pc)) {
        this.cameraReoffers++;
        void this.offerMediaChange();
      }
      return;
    }
    // Open: our sender holds a camera the line does not send, or the line still
    // sends what we took off. Never a far side that only receives — that is no switch of ours.
    const txs = pc.getTransceivers().map((t) => ({ kind: t.receiver.track?.kind, cur: t.currentDirection, mid: t.mid, hasTrack: !!t.sender.track }));
    if (!mediaAsk<boolean>('reoffer', { signaling: this.lineState(pc), txs, reoffers: this.cameraReoffers })) return;
    this.cameraReoffers++;
    setTimeout(() => { if (this.pc) void this.offerMediaChange(); }, mediaAsk<number>('reofferDelay', { r: Math.random() }));
  }

  // ── The machine's commands ────────────────────────────────────────────

  /**
   * Feeds the machine one event and carries out what it says, in its order.
   * Commands that start an asynchronous step return its promise (a caller
   * that awaited the step before still does).
   */
  private act(ev: CallEvent, signal?: CallSignal): { cmds: CallCommand[]; runs: Promise<void>[] } {
    const before = this.machine.read().state;
    const cmds = this.machine.act(ev);
    const runs: Promise<void>[] = [];
    let from = before;
    for (const cmd of cmds) {
      switch (cmd.c) {
        case 'state':
          console.log(`[CallManager] ${from} → ${cmd.state}`);
          logCallDiag('state', `${from} → ${cmd.state} (${cmd.callType})${this.peerTag}`);
          from = cmd.state;
          if (cmd.state === 'active') this.activeSince ??= Date.now();
          else if (cmd.state === 'idle' || cmd.state === 'ended') this.activeSince = null;
          this.stateChangeCb?.(cmd.state, cmd.callType);
          this.emitStreams();
          break;
        case 'enqueue': this.enqueueSignal(this.wire(cmd.signal)); break;
        case 'send': this.sendSignal?.(this.wire(cmd.signal)); break;
        case 'arm': this.arm(cmd.timer, cmd.ms); break;
        case 'clear': this.disarm(cmd.timer); break;
        case 'peerRinging':
          if (cmd.reason) logCallDiag('Klingeln bestätigt', (cmd.reason === 'peer' ? 'Angerufener meldet Klingeln' : 'keine Meldung — Rückfall') + this.peerTag);
          this.peerRingingCb?.(cmd.ringing);
          break;
        case 'sendOffer':
          // 538af — Offer als feste Referenz halten und periodisch wiederholen,
          // damit ein über einen Zombie-Socket verlorenes erstes Offer nachkommt.
          this.offerSignal = { _t: 'call', action: 'offer', callType: this.machine.read().callType, sdp: markLine(cmd.sdp, this.gtkEnd, false) };
          this.enqueueSignal(this.offerSignal);
          // 5950: the candidates the connection gave before the offer, behind it.
          for (const ice of this.iceBeforeOffer.splice(0)) this.enqueueSignal(ice);
          break;
        case 'resendOffer': this.resendOfferNow(); break;
        case 'sendAnswer':
          // 6797: the Linux app's own offer goes where the answer is due (`buildLine`).
          this.answerSignal = this.answerWire(cmd.sdp, !!this.pc && this.offersOf(this.pc).held?.sdp === cmd.sdp);
          this.enqueueSignal(this.answerSignal);
          break;
        case 'resendAnswer': this.resendAnswerNow(); break;
        case 'resendIce': this.resendOwnIceNow(); break;
        case 'yieldGlare':
          console.log('[CallManager] Glare-Resolution: Wir sind Callee (hoehere ID), eigenen Call abbrechen');
          this.ringingIce = [];
          this.iceBeforeOffer = [];
          this.relayStart = false; // 5285
          this.directLooked = false;
          this.dropNestRelay(); // 5586
          this.forgetLinux();
          this.clearOutgoing();
          this.media.cleanup();
          if (this.pc) closeLine(this.pc);
          this.pc = null;
          this.remoteStream = null;
          this.dropScreens();
          this.cameraProblem = null;
          this.screenProblem = null;
          this.mic.stop();
          this.pendingIceCandidates = [];
          from = 'idle'; // the machine went to 'idle' quietly (no 'ended' flicker)
          break;
        case 'pcReady':
          this.pendingIceCandidates = [];
          this.pcReady = new Promise<void>((res) => { this.resolvePcReady = res; });
          break;
        case 'prepareIncoming': runs.push(this.setupIncoming(cmd.token, cmd.sdp)); break;
        case 'releasePcReady': this.releasePcReady(); break;
        case 'renegotiate': runs.push(this.renegotiate(cmd.sdp)); break;
        case 'applyAnswer': runs.push(this.applyAnswer(cmd.sdp, cmd.initial)); break;
        case 'addIce': if (signal) runs.push(this.handleIce(signal)); break;
        case 'streams': this.emitStreams(); break;
        case 'error': this.errorCb?.(this.setupError, cmd.phase); break;
        case 'remoteAccepted':
          logCallDiag('Angenommen (Angerufener hat Annehmen gedrückt)');
          this.remoteAcceptedCb?.();
          break;
        case 'reportMediaPath': this.reportMediaPath(); break;
        case 'logPairs':
          logCallDiag('Verbindung failed im Aufbau — Watchdog entscheidet');
          if (this.pc) void this.logPairs(this.pc);
          break;
        case 'failHangup': {
          // 454d/2958: final — the pairs first (the closed connection has none
          // left), at most PAIRS_READ_MS; the hang-up follows either way.
          console.log('[CallManager] Verbindung endgültig fehlgeschlagen — beenden');
          const pc = this.pc;
          if (pc) void this.logPairs(pc).finally(() => { if (this.pc === pc) this.hangup(); });
          break;
        }
        case 'iceRestart': void this.attemptIceRestart(); break;
        case 'acceptPendingCapped':
          logCallDiag('Angenommen-Signal (Server) — Warte-Deckel erreicht, keine weitere Verlängerung');
          break;
        case 'teardown': this.teardown(); break;
        // Carried out by the step that fed the event (startCall, acceptCall, setupIncoming).
        case 'startIgnored': case 'prepareOutgoing': case 'prepareAnswer': case 'buildIncoming': break;
      }
    }
    return { cmds, runs };
  }

  /** A machine signal as it goes on the wire. */
  private wire(s: CallSignalOut): CallSignal {
    return { _t: 'call', ...s, ...(s.sdp ? { sdp: markLine(s.sdp, this.gtkEnd, false) } : {}) } as CallSignal;
  }

  private answerWire(sdp: string, own: boolean): CallSignal {
    return { _t: 'call', action: 'answer', callType: this.machine.read().callType, sdp: markLine(sdp, this.gtkEnd, own) };
  }

  private arm(timer: CallTimer, ms: number): void {
    this.disarm(timer);
    if (timer === 'ring') {
      // 3789: a page the system held fires this in the same breath as the
      // callee's decline that queued meanwhile — the decline goes first.
      this.timers.set(timer, armHeldAwareTimer(ms, (lateMs) => {
        this.timers.delete(timer);
        if (callNote({ what: 'ring', state: this.getState() })) {
          console.log('[CallManager] Ring-Timeout (30s) — Anruf beenden');
          logCallDiag(`Ring-Timeout (30s, nicht angenommen${lateText(lateMs)}) — beenden`);
        }
        this.act({ e: 'timer', timer });
      }, (lateMs) => {
        logCallDiag(`Ring-Timeout kam ${Math.round(lateMs / 1000)} s zu spät — ${HELD_GRACE_MS / 1000} s Nachfrist`);
      }));
      return;
    }
    const handle = setTimeout(() => {
      this.timers.delete(timer);
      if (timer === 'connect' && callNote({ what: 'connect', state: this.getState() })) {
        console.log('[CallManager] Verbindungsaufbau-Timeout — Anruf beenden');
        logCallDiag('Verbindungsaufbau-Timeout (30s) — beenden', 'ICE/DTLS kam nie auf connected');
      }
      const connected = this.pc?.connectionState === 'connected';
      if (timer === 'reconnect' && !connected) console.log('[CallManager] Reconnect-Frist abgelaufen — Anruf beenden');
      this.act({ e: 'timer', timer, connected });
    }, ms);
    this.timers.set(timer, () => clearTimeout(handle));
  }

  private disarm(timer: CallTimer): void {
    const cancel = this.timers.get(timer);
    if (!cancel) return;
    this.timers.delete(timer);
    cancel();
  }

  private emitStreams() {
    this.streamsChangeCb?.(
      this.media.getStream(),
      this.remoteStream,
      this.cameraProblem,
      this.getTrouble(),
    );
  }

  /**
   * 568 — Echo-Pre-Arm. Schaltet die native Ton-Route der Android-Hülle schon VOR dem
   * getUserMedia in den Telefonat-Modus (MODE_IN_COMMUNICATION, beste Route: Kopfhörer vor
   * Hörer, 4470), damit die
   * Hardware-Echo-Cancellation den Mikrofon-Aufnahme-Pfad von Anfang an bindet. Vorher
   * setzte erst CallOverlay den Modus beim Übergang auf 'active' — also NACH der Aufnahme;
   * der Filter griff zu spät und der Nutzer hörte sich selbst (nur am Handy, das als
   * einziges nativ umschaltet). CallOverlay verfeinert später auf die echte Hörer/
   * Lautsprecher-Wahl, cleanup() gibt die Route wieder frei. No-Op auf Web/Desktop
   * (nativeSetCallAudioMode prüft die Hülle selbst).
   */
  private preArmCallAudio(): void {
    void nativeSetCallAudioMode(true);
  }

  // ── Ausgehender Anruf ─────────────────────────────────────────────────

  /**
   * Anruf starten (Caller-Seite).
   * @param type         'audio' oder 'video'
   * @param send         Funktion zum Senden von CallSignal ueber DataChannel
   * @param preAcquired  739ae: bereits angeforderter lokaler Stream (Multi-Device-
   *                     Fan-out — der Orchestrator fordert das Mikrofon EINMAL an
   *                     und verteilt Klone, statt dass 2-3 Ziel-Manager parallel
   *                     getUserMedia rufen). Der Manager übernimmt den Stream als
   *                     seinen eigenen (Cleanup stoppt ihn wie gewohnt).
   */
  async startCall(type: CallType, send: SendSignalFn, preAcquired?: AcquireResult): Promise<void> {
    if (!startGo(this.getState())) {
      console.warn('[CallManager] startCall ignoriert — State:', this.getState());
      // 739ae: Einen mitgegebenen geteilten Stream nicht verwaisen lassen — sonst
      // hielte der nie übernommene Klon Mikrofon/Kamera dauerhaft offen.
      preAcquired?.stream.getTracks().forEach((t) => t.stop());
      return;
    }

    this.sendSignal = send;
    this.cameraProblem = null;
    this.lastLine = null;
    logCallDiag('startCall (Anrufer)', `type=${type}${this.peerTag}`);
    this.act({ e: 'start', callType: type });
    // 2943 — setup token: hangup/reject/timeout (cleanup) or a glare takeover
    // while an await below is pending makes this run stale; it must then stop
    // without creating a PC or sending an offer.
    const myGen = this.machine.read().gen;
    const cancelled = () => this.machine.read().gen !== myGen;

    try {
      // 568 — Echo-Pre-Arm: native Ton-Route VOR getUserMedia in den Telefonat-Modus
      // schalten, damit die Hardware-Echo-Cancellation den Mikrofon-Pfad ab der Aufnahme
      // bindet (s. preArmCallAudio).
      this.preArmCallAudio();

      // 1. Media anfordern (bzw. den vom Orchestrator geteilten Stream übernehmen)
      let stream: MediaStream;
      let cameraProblem: CameraProblem | null;
      if (preAcquired) {
        this.media.adopt(preAcquired.stream);
        stream = preAcquired.stream;
        cameraProblem = preAcquired.cameraProblem;
      } else {
        logCallDiag('getUserMedia anfordern (Anrufer)');
        ({ stream, cameraProblem } = await this.media.acquire(type));
        logCallDiag('getUserMedia erhalten (Anrufer)', `tracks=${stream.getTracks().map((t) => t.kind).join('+') || 'keine'} camUnavail=${cameraProblem ?? 'nein'}`);
      }
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', 'aufgelegt während getUserMedia');
        return;
      }
      this.cameraProblem = cameraProblem;
      this.mic.start(stream.getAudioTracks()[0]);

      // 2. RTCPeerConnection erstellen (separater PC fuer Media)
      // 5285: relay-only at the start (call-path.ts) — the direct way follows in the call.
      const config = await this.callConfig(false);
      // cleanup() already stopped the adopted/acquired stream; nothing else to release.
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', 'aufgelegt während TURN-Abruf');
        return;
      }
      this.act({ e: 'outgoingPc', gen: myGen });
      const pc = new RTCPeerConnection(config);
      this.pc = pc;
      this.setupPcCallbacks(pc);

      // 3. Lokale Tracks hinzufuegen
      this.putOwnTracks(pc);
      // 6847: without a camera of mine the offer would have no video line, and the
      // answer could not bring the other side's picture (house call: 5042).
      if (type === 'video' && !stream.getVideoTracks().length) this.addReceivingVideoLine(pc, stream);
      if (this.gtkEnd) this.offerVp8(pc); // 6797: without a camera too, else the other engine refuses the offer

      // 4. SDP Offer erstellen und senden
      // 3884: an offer still unmade after 8 s names its step in the trail.
      let offerStep = 'createOffer';
      const making = (async () => {
        const made = await pc.createOffer();
        offerStep = 'setLocalDescription';
        await pc.setLocalDescription(made);
        return made;
      })();
      notePendingOffer(making, () => offerStep);
      const offer = await making;
      // cleanup() closed this pc; never enqueue an offer for a dead call.
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', 'aufgelegt während Offer-Erstellung');
        return;
      }
      console.log('[CallManager] Offer erstellt — SDP:', offer.sdp?.length, 'chars');
      logCallDiag('Offer erstellt+gesendet', `sdp=${offer.sdp?.length}B${this.peerTag}`);
      // The offer, its resend, the ring confirmation and the ring deadline.
      this.act({ e: 'offerMade', gen: myGen, sdp: offer.sdp ?? '' });
    } catch (err) {
      // 2943 — a cancelled run (incl. MediaAcquireCancelledError) is not an error:
      // the call was already torn down; no "could not start" and no second cleanup.
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', String(err));
        return;
      }
      console.error('[CallManager] startCall FEHLER:', err);
      logCallDiag('FEHLER startCall', String(err));
      this.setupError = err;
      this.act({ e: 'setupFailed', gen: myGen, phase: 'start' });
      this.setupError = null;
    }
  }

  // ── Eingehender Anruf ─────────────────────────────────────────────────

  /**
   * Eingehende Call-Signale verarbeiten.
   * Wird vom P2PManager-Callback aufgerufen.
   * @param signal   Das empfangene CallSignal
   * @param send     Funktion zum Senden (muss bei erstem Signal gesetzt sein)
   */
  async handleSignal(signal: CallSignal, send?: SendSignalFn): Promise<void> {
    if (send) this.sendSignal = send;

    const state = this.getState();
    console.log('[CallManager] Signal empfangen:', signal.action, 'callType:', signal.callType, 'state:', state);
    // ICE trickelt in Mengen — nicht jeden einzelnen protokollieren (Rauschen).
    if (signal.action !== 'ice') {
      logCallDiag('Signal empfangen', `${signal.action} type=${signal.callType ?? '?'} state=${state}`);
    }
    if (signal.action === 'offer' && callNote({ what: 'restartOffer', state, restart: !!signal.restart, pc: !!this.pc })) {
      console.log('[CallManager] ICE-Neustart-Offer ohne laufenden Anruf — Auflegen gemeldet, State:', state);
      logCallDiag('ICE-Neustart-Offer ohne laufenden Anruf', `state=${state} → hangup an Anrufer`);
    }
    if (signal.action === 'hangup' && callNote({ what: 'hangupHeard', state })) {
      console.log('[CallManager] Hangup empfangen');
      logCallDiag('Hangup von Gegenseite empfangen');
    }
    const { runs } = this.act({ e: 'signal', signal }, signal);
    await Promise.all(runs);
  }

  /** The callee's setup run for one offer (its token): ICE servers, the connection, the offer set. */
  private async setupIncoming(token: number, sdp: string): Promise<void> {
    this.lastLine = null;
    try {
      // PC erstellen und Offer setzen — Media erst bei acceptCall()
      // 5285: relay-only at the start; the relay candidate is gathered while it rings.
      const config = await this.callConfig(true);
      // In dieser Wartezeit kann der Anruf längst abgeräumt sein (Gegenseite legt
      // auf, Ablehnen, destroy(), Klingel-Frist) oder ein NEUES Offer einen neuen
      // Aufbau begonnen haben — die Maschine sagt, ob dieser Lauf noch zuständig
      // ist. Sonst bliebe die erst jetzt entstehende Verbindung für immer offen
      // und hielte eine TURN-Allokation auf unserem coturn.
      if (!this.act({ e: 'incomingPc', token }).cmds.some((c) => c.c === 'buildIncoming')) {
        logCallDiag('Offer-Aufbau abgebrochen', `nicht mehr zuständig (state=${this.getState()})`);
        return;
      }
      const pc = new RTCPeerConnection(config);
      this.pc = pc;
      this.setupPcCallbacks(pc);
      const offer = this.readPeer(sdp);
      tallyRemoteSdp(this.iceTally, offer);
      if (this.offersInstead()) {
        // 6797: the offer only says that a line is wanted, and for which pictures; `acceptCall` offers ours.
        this.places = picturesSent(offer);
        return;
      }
      await pc.setRemoteDescription({ type: 'offer', sdp: offer });
      console.log('[CallManager] Offer gesetzt — signalingState:', pc.signalingState);

      // 538: vor dem Offer getrickelte Kandidaten jetzt nachschieben.
      await this.flushPendingIce();
    } catch (err) {
      console.error('[CallManager] Offer verarbeiten FEHLER:', err);
      this.act({ e: 'incomingFailed' });
    } finally {
      // In JEDEM Fall: ein wartendes acceptCall darf nicht hängen bleiben — aber
      // nur das Versprechen DIESES Laufs (die Maschine kennt es am Token).
      this.act({ e: 'incomingDone', token });
    }
  }

  /** 454d — a renegotiation offer (the peer's ICE restart, a camera or screen of theirs) on the running call. */
  private async renegotiate(sdp: string): Promise<void> {
    await this.inLineOrder((pc) => this.answerChange(pc, sdp));
  }

  private async answerChange(pc: RTCPeerConnection, marked: string): Promise<void> {
    const sdp = this.readPeer(marked);
    if (this.withLinux()) { await this.answerAnew(pc, sdp, marked); return; }
    const line = this.offersOf(pc);
    // 4893, 6946: both sides offered at once (a camera switch here, one there). The
    // caller's offer stands and gets its answer; the called side's is dropped and
    // made again after it. Dropped at both ends, the two lines no longer fitted.
    const crossed = mediaAsk<boolean>('glare', { signaling: this.lineState(pc) });
    if (crossed && this.machine.read().isCaller) {
      logCallDiag('Medien-Wechsel zugleich', 'unser Angebot gilt');
      this.act({ e: 'renegotiated', sdp: marked });
      return;
    }
    const dropped = crossed ? line.held : null;
    if (dropped) {
      line.held = null;
      logCallDiag('Medien-Wechsel zugleich', 'unser Angebot kommt danach');
    }
    // 5285: the caller looks for the direct way — our own candidates go with the answer.
    this.openAllPaths(pc);
    try {
      await forgetHeldOffer(pc, dropped);
      await pc.setRemoteDescription({ type: 'offer', sdp });
      tallyRemoteSdp(this.iceTally, sdp);
      this.act({ e: 'renegotiated', sdp: marked ?? null }); // 750 — Doppel dieses Offers künftig verwerfen
      nameSentStreams(pc, [this.media.getStream(), this.screenStream]);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      console.log('[CallManager] Renegotiation — Answer auf ICE-Neustart-Offer');
      this.act({ e: 'renegotiationAnswer', sdp: answer.sdp ?? '' });
      if (!dropped) this.checkMediaNegotiated();
      this.checkRemoteScreen();
    } catch (err) {
      console.warn('[CallManager] Renegotiation (Offer) fehlgeschlagen:', err);
    }
    if (dropped) await this.makeChangeOffer(pc, dropped.options);
  }

  /**
   * Eingehenden Anruf annehmen (Callee-Seite).
   * Fordert Media an, erstellt SDP Answer.
   */
  async acceptCall(): Promise<void> {
    // Annehmen kann eintreffen, BEVOR der Aufbau den PC fertig hat: der Zustand
    // 'incoming' (und damit der Annehmen-Knopf) steht früher als die fertige
    // Verbindung (s. pcReady). Auf den Aufbau warten, statt den Tastendruck
    // still zu verschlucken. Das Warten ist durch die Klingel-Frist begrenzt.
    if (acceptWait({ state: this.getState(), pc: !!this.pc, ready: !!this.pcReady })) {
      logCallDiag('acceptCall wartet auf Verbindungsaufbau', 'PC noch nicht bereit');
      await this.pcReady;
    }

    const pc = this.pc;
    if (!pc || !acceptGo({ state: this.getState(), pc: !!pc })) {
      console.warn('[CallManager] acceptCall ignoriert — State:', this.getState(), 'PC:', !!pc);
      logCallDiag('acceptCall IGNORIERT', `state=${this.getState()} pc=${!!pc}`);
      return;
    }

    logCallDiag('acceptCall (Annehmen → verbinden)', `type=${this.getCallType()}`);
    this.act({ e: 'accept' });
    this.cameraProblem = null;
    // 2943 — the caller can hang up while getUserMedia is pending; cleanup() then
    // nulls the PC. Hold this call's PC and token; stop quietly if overtaken.
    const myGen = this.machine.read().gen;
    const cancelled = () => this.machine.read().gen !== myGen;
    const type = this.getCallType();

    try {
      // 568 — Echo-Pre-Arm (Angerufener): native Ton-Route VOR getUserMedia in den
      // Telefonat-Modus schalten (s. preArmCallAudio).
      this.preArmCallAudio();

      // 1. Media anfordern
      logCallDiag('getUserMedia anfordern (Angerufener)');
      const { stream, cameraProblem } = await this.media.acquire(type);
      if (cancelled()) {
        logCallDiag('acceptCall abgebrochen', 'aufgelegt während getUserMedia');
        return;
      }
      this.cameraProblem = cameraProblem;
      this.mic.start(stream.getAudioTracks()[0]);
      logCallDiag('getUserMedia erhalten (Angerufener)', `tracks=${stream.getTracks().map((t) => t.kind).join('+') || 'keine'} camUnavail=${cameraProblem ?? 'nein'}`);

      if (this.offersInstead()) {
        logCallDiag('Linux-App bietet selbst an', `${this.places} Bild(er) der Gegenseite`);
        this.pendingIceCandidates = []; // they belong to the offer nobody answers
        await this.offerLine(pc, myGen);
        return;
      }

      // 2. Lokale Tracks dem PC hinzufuegen
      stream.getTracks().forEach((t) => {
        pc.addTrack(t, stream);
        console.log('[CallManager] addTrack (Callee):', t.kind, t.label);
      });

      // 3. SDP Answer erstellen und senden
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (cancelled()) {
        logCallDiag('acceptCall abgebrochen', 'aufgelegt während Answer-Erstellung');
        return;
      }
      console.log('[CallManager] Answer erstellt — SDP:', answer.sdp?.length, 'chars');
      logCallDiag('Answer erstellt+gesendet', `sdp=${answer.sdp?.length}B`);
      // 454d (Befund 2): NICHT sofort 'active' — das echte Verbindungs-Ereignis
      // stuft auf; der Watchdog beendet einen ewig hängenden Aufbau.
      this.act({ e: 'answerMade', gen: myGen, sdp: answer.sdp ?? '' });
      this.watchTracks(pc);
      if (this.buildsAnew()) this.checkMediaNegotiated(); // 6797: a picture the caller's offer had no place for
    } catch (err) {
      // 2943 — overtaken by hangup/cleanup: not an accept failure.
      if (cancelled()) {
        logCallDiag('acceptCall abgebrochen', String(err));
        return;
      }
      console.error('[CallManager] acceptCall FEHLER:', err);
      logCallDiag('FEHLER acceptCall (Mikro/Media?)', String(err));
      this.setupError = err;
      this.act({ e: 'setupFailed', gen: myGen, phase: 'accept' });
      this.setupError = null;
    }
  }

  /** The peer's answer: the first one (caller in 'ringing') or a renegotiation's. */
  private async applyAnswer(marked: string, initial: boolean): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    const { own } = readLineMarks(marked);
    const sdp = this.readPeer(marked);
    if (initial) {
      // 3851j: a hang-up during the awaits below makes this run stale.
      const myGen = this.machine.read().gen;
      try {
        if (own) {
          await this.inLineOrder((line) => this.answerAnew(line, sdp, marked));
          this.act({ e: 'answerApplied', gen: myGen, connected: !!this.pc && lineSecured(this.pc) });
          return;
        }
        console.log('[CallManager] Answer empfangen — SDP:', sdp.length, 'chars');
        await pc.setRemoteDescription({ type: 'answer', sdp });
        tallyRemoteSdp(this.iceTally, sdp);
        // 538: vor der Answer getrickelte Kandidaten der Gegenseite nachschieben.
        await this.flushPendingIce();
        // 3425bh: the media line can come up WHILE the two awaits above run.
        // 5285: the secured line, as for 'active' (lineSecured).
        const pcNow = this.pc;
        const connected = !!pcNow && lineSecured(pcNow);
        this.act({ e: 'answerApplied', gen: myGen, connected });
        this.watchTracks(pc);
        if (this.buildsAnew()) this.lookLineStands(pc);
      } catch (err) {
        console.error('[CallManager] Answer verarbeiten FEHLER:', err);
      }
      return;
    }
    // 454d — Renegotiation-Answer (Antwort der Gegenseite auf unseren ICE-Neustart).
    await this.inLineOrder((line) => (own ? this.answerAnew(line, sdp, marked) : this.applyChangeAnswer(line, sdp)));
  }

  private async applyChangeAnswer(pc: RTCPeerConnection, sdp: string): Promise<void> {
    const line = this.offersOf(pc);
    const { held } = line;
    // 6946: an answer without an offer of ours (a double, or one to an offer we dropped) changes nothing.
    if (!held || line.repeated.isOne(sdp)) return;
    line.held = null;
    line.repeated.taken(held, sdp);
    try {
      await applyHeldOffer(pc, held, sdp);
      tallyRemoteSdp(this.iceTally, sdp);
      console.log('[CallManager] Renegotiation-Answer angewandt');
      if (this.withLinux()) await this.flushPendingIce();
      this.checkMediaNegotiated();
      this.checkRemoteScreen();
      this.dropGoneTracks(pc);
      this.watchTracks(pc);
    } catch (err) {
      console.warn('[CallManager] Renegotiation (Answer) fehlgeschlagen:', err);
      logCallDiag('Antwort auf neue Leitung nicht angenommen', String(err).slice(0, 80));
    }
  }

  // ── 6797: the line with the Linux app is built anew, never changed ────
  //
  // WebKitGTK builds a line well and changes a running one badly (card 6.25,
  // measured there and in the 1:1 call): a camera the other end added never
  // arrived or took the line down, a sender emptied once never sent again. So
  // in a pair with it, as in the house call:
  //  * a camera or screen that comes or goes, a lost way and a relay that does
  //    not carry each take the line down for a new one with everything on it;
  //  * the Linux app never answers another engine, it offers: its voice would
  //    go out as PCMU or not at all, its picture not at all. The offer of the
  //    other end says only that a line is wanted, and for how many pictures.
  // Two Linux apps answer each other; offer both at once, the caller's stands.

  /** The other end is or this end is the Linux app, and both take a line built anew. */
  private withLinux(): boolean { return this.peer.anew && (this.gtkEnd || this.peer.plain); }
  /** This end builds the lines of this call. */
  private buildsAnew(): boolean { return this.gtkEnd && this.peer.anew; }
  /** This end never answers the other one. */
  private offersInstead(): boolean { return this.buildsAnew() && !this.peer.plain; }

  /** What the other end's description says of it; answers the description as the browser gets it. */
  private readPeer(marked: string): string {
    const { sdp, plain, anew } = readLineMarks(marked);
    this.peer = { plain, anew };
    return sdp;
  }

  private forgetLinux(): void {
    this.peer = { plain: false, anew: false };
    this.places = 0;
    this.lineTries = 0;
    this.nestCarriesNot = false;
    this.heardLine = null;
    this.takenLines.clear();
    this.linuxPictures.end();
  }

  /** Every picture this end sends now is on the line, and none more. */
  private carriesOurPictures(pc: RTCPeerConnection): boolean {
    const { offerer } = this.offersOf(pc);
    const wanted = [this.media.getStream(), this.screenStream]
      .map((s) => s?.getVideoTracks()[0]).filter((t) => t?.readyState === 'live');
    // The end that answered had only the places the offer named; WebKitGTK calls a line without one `sendrecv` all the same.
    const sent = pc.getTransceivers()
      .filter((t) => t.sender.track?.kind === 'video' && (offerer || (t.mid !== null && /send/.test(t.currentDirection ?? ''))))
      .map((t) => t.sender.track);
    return wanted.length === sent.length && wanted.every((t) => sent.includes(t ?? null));
  }

  /** The running line goes, a new one stands in its place; null when the call ended meanwhile. */
  private async replaceLine(why: string): Promise<RTCPeerConnection | null> {
    const old = this.pc;
    const { gen } = this.machine.read();
    this.lineComing = true;
    try {
      const config = await this.callConfig(false);
      // WebKitGTK's page ends when a line is closed while its statistics are read.
      if (this.gtkEnd) await Promise.race([this.statsRun?.catch(() => {}), new Promise((done) => setTimeout(done, PAIRS_READ_MS))]);
      if (!old || this.pc !== old || this.machine.read().gen !== gen) return null;
      logCallDiag('Leitung neu gebaut (Linux-App)', `${why}${this.peerTag}`);
      quietLine(old);
      const { run } = this.offersOf(old);
      const pc = new RTCPeerConnection(config);
      this.lineOffers.set(pc, { held: null, repeated: new RepeatedAnswers(), due: null, run });
      this.pc = pc;
      this.linuxPictures.end();
      this.linuxPictures = new LinuxPictures();
      // The candidates kept for a resend are the old line's.
      this.ringingIce = [];
      this.answerIce = [];
      // So is the description repeated until the line stands: the other end would take it for the newest one.
      this.answerSignal = null;
      closeLine(old);
      this.setupPcCallbacks(pc);
      return pc;
    } finally {
      this.lineComing = false;
    }
  }

  /** What this end sends now goes onto the line, the voice first: behind a picture its track stays muted in the Linux app. */
  private putOwnTracks(pc: RTCPeerConnection): void {
    const stream = this.media.getStream();
    if (stream) for (const track of [...stream.getAudioTracks(), ...stream.getVideoTracks()]) pc.addTrack(track, stream);
    const screen = this.screenStream?.getVideoTracks()[0];
    if (screen) pc.addTrack(screen, this.screenStream!);
  }

  private offerVp8(pc: RTCPeerConnection): void {
    pc.getTransceivers().forEach((t) => { if (t.receiver.track?.kind === 'video') offerOnlyVp8(t); });
  }

  private async buildLine(why: string, receive?: number): Promise<void> {
    const had = this.pc?.remoteDescription?.sdp;
    this.places = receive ?? (had ? picturesSent(had) : this.places);
    const pc = await this.replaceLine(why);
    if (!pc) return;
    try {
      await this.offerLine(pc);
    } catch (err) {
      console.warn('[CallManager] Neue Leitung nicht angeboten:', err); // `lookLineStands` builds it again
      logCallDiag('Neue Leitung nicht angeboten', String(err).slice(0, 80));
    }
  }

  /** The Linux app's offer of a line; `first`: in place of its answer to the call (the setup token). */
  private async offerLine(pc: RTCPeerConnection, first?: number): Promise<void> {
    this.lookLineStands(pc);
    this.putOwnTracks(pc);
    const pictures = () => pc.getTransceivers().filter((t) => t.receiver.track?.kind === 'video');
    for (let n = pictures().length; n < this.places; n++) pc.addTransceiver('video', { direction: 'recvonly' });
    this.offerVp8(pc);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (this.pc !== pc) return;
    const line = this.offersOf(pc);
    const sdp = offer.sdp ?? '';
    const held: HeldOffer = { sdp, applied: true, sent: 1 };
    line.offerer = true;
    line.held = held;
    if (first !== undefined) {
      this.act({ e: 'answerMade', gen: first, sdp });
    } else if (this.getState() === 'connecting' && !this.machine.read().isCaller) {
      // The caller may still wait for the first one: this one goes in its place, repeated as that.
      this.answerSignal = this.answerWire(sdp, true);
      this.enqueueSignal(this.answerSignal);
    } else {
      this.holdOffer(pc, held);
      this.act({ e: 'restartOfferMade', sdp });
    }
  }

  /** An offer in a pair with the Linux app. */
  private async answerAnew(pc: RTCPeerConnection, sdp: string, marked: string): Promise<void> {
    this.act({ e: 'renegotiated', sdp: marked });
    const line = this.offersOf(pc);
    const oursIsOut = !!line.held && !!line.offerer;
    if (this.offersInstead()) {
      // Ours is out already: the other end takes it, and asks again if a picture finds no place.
      if (!oursIsOut) await this.buildLine('Gegenseite ändert', picturesSent(sdp));
      return;
    }
    if (sameRemoteSession(sdp, pc.remoteDescription?.sdp)) {
      // Repeated: our answer was lost.
      if (line.answer) this.enqueueSignal(this.answerWire(line.answer, false));
      return;
    }
    if (oursIsOut && this.machine.read().isCaller) return;
    if (this.takenLines.has(sessionId(sdp) ?? '')) return; // a late double of a line that is over
    line.held = null;
    await this.takeLine(sdp);
  }

  /** The Linux app's new line in place of the running one. */
  private async takeLine(sdp: string): Promise<void> {
    const pc = await this.replaceLine('Angebot der Gegenseite');
    if (!pc) return;
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      tallyRemoteSdp(this.iceTally, sdp);
      // Only now: with a picture on the line already WebKitGTK stands still in the call above (6813).
      this.putOwnTracks(pc);
      if (this.gtkEnd) this.offerVp8(pc);
      await this.flushPendingIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (this.pc !== pc) return;
      this.offersOf(pc).answer = answer.sdp ?? '';
      this.takenLines.add(sessionId(sdp) ?? '');
      if (this.buildsAnew()) this.lookLineStands(pc);
      const signal = this.answerWire(answer.sdp ?? '', false);
      if (this.getState() !== 'active') this.answerSignal = signal; // goes again with our candidates until the line stands
      this.enqueueSignal(signal);
      this.dropGoneTracks(pc);
      this.watchTracks(pc);
      this.checkMediaNegotiated();
    } catch (err) {
      console.warn('[CallManager] Leitung der Linux-App nicht angenommen:', err);
      logCallDiag('Leitung der Linux-App nicht angenommen', String(err).slice(0, 80));
    }
  }

  /** What a line before this one brought is over. */
  private dropGoneTracks(pc: RTCPeerConnection): void {
    if (!this.withLinux()) return;
    const here = new Set(pc.getReceivers().map((r) => r.track));
    if (this.heardLine !== pc && this.remoteStream) {
      this.remoteStream = new MediaStream(this.remoteStream.getTracks().filter((t) => here.has(t)));
      this.emitStreams();
    }
    const screen = this.remoteScreenStream?.getVideoTracks()[0];
    if (screen && !here.has(screen)) {
      this.remoteScreenStream = null;
      this.emitScreen();
    }
  }

  /** In the Linux app no event names an arriving picture, nor the voice where it answered: the line is looked at (6764, 5133). */
  private watchTracks(pc: RTCPeerConnection): void {
    if (!this.gtkEnd) return;
    const until = Date.now() + TRACK_WATCH_MS;
    const look = () => {
      if (this.pc !== pc) return;
      this.linuxPictures.look(pc, {
        came: (track, receiver, streamId, main) => {
          if (this.heardLine === pc && main) this.remoteMainStreamId = main;
          const mid = pc.getTransceivers().find((t) => t.receiver === receiver)?.mid ?? null;
          this.takeRemoteTrack(pc, track, streamId, mid);
        },
        gone: (track) => {
          if (this.remoteScreenStream?.getVideoTracks()[0] !== track) return;
          this.remoteScreenStream = null;
          this.emitScreen();
        },
      });
      const voice = linuxVoice(pc);
      const had = this.heardLine === pc ? this.remoteStream?.getAudioTracks() ?? [] : [];
      if (voice && !had.includes(voice.receiver.track)) {
        had.forEach((t) => this.remoteStream!.removeTrack(t)); // its silent double
        this.takeRemoteTrack(pc, voice.receiver.track, remotePictureLines(pc.remoteDescription?.sdp ?? '').mainStreamId, voice.mid);
      }
      if (Date.now() < until) setTimeout(look, TRACK_LOOK_MS);
    };
    setTimeout(look, TRACK_LOOK_MS);
  }

  /** A new line without a relay address never fails, it hangs: it is looked at. */
  private lookLineStands(pc: RTCPeerConnection): void {
    setTimeout(() => {
      // 'disconnected' stood before and has the call's own grace.
      if (this.pc !== pc || pc.connectionState === 'connected' || pc.connectionState === 'disconnected') return;
      logCallDiag('Neue Leitung steht nicht', `${pc.connectionState}/${pc.signalingState} nach ${NEW_LINE_STANDS_MS / 1000} s`);
      if (!this.retryLine(pc)) this.act({ e: 'mediaFailed' });
    }, NEW_LINE_STANDS_MS);
  }

  /** A line with the Linux app that failed is built again, a few times in a row; false: it stays lost. */
  private retryLine(pc: RTCPeerConnection): boolean {
    if (this.pc !== pc || !this.withLinux() || this.lineTries >= NEW_LINE_TRIES) return false;
    this.lineTries++;
    if (this.nestRelay) this.nestCarriesNot = true;
    this.askNewLine(pc, `kam nicht zustande, Versuch ${this.lineTries}`);
    return true;
  }

  /** The Linux app builds; another end asks it to, with an offer for this line. */
  private askNewLine(pc: RTCPeerConnection, why: string): void {
    void this.inLineOrder(async (now) => {
      if (now !== pc) return;
      if (this.buildsAnew()) await this.buildLine(why);
      else await this.makeChangeOffer(pc, { iceRestart: true });
    });
  }

  private async handleIce(signal: CallSignal): Promise<void> {
    if (!signal.candidate) return;
    if (signal.candidate.candidate && tallyCandidate(this.iceTally.remote, signal.candidate.candidate)) this.iceTally.mdns++;

    // 538: Puffern, solange die Remote-Description noch fehlt — nicht nur wenn der
    // PC ganz fehlt. Auf der Anrufer-Seite existiert der PC schon (Offer gesendet),
    // aber die Remote-Description steht erst mit der Answer; die davor getrickelten
    // ICE-Kandidaten der Gegenseite würden sonst werfen und verloren gehen.
    // 5410: at most 64 held (the core's `iceHold`); a further one pushes out the oldest.
    // 5984h: hold or add is the core's (`iceTheirs`).
    // 6797: a new line's candidates may come before its offer, they wait for it.
    if (!this.pc || this.lineComing || iceTheirs({ pc: !!this.pc, remote: !!this.pc.remoteDescription }) === 'hold'
      || (this.withLinux() && !candidateFits(signal.candidate, this.pc.remoteDescription?.sdp))) {
      holdIce(this.pendingIceCandidates, signal.candidate);
      return;
    }

    try {
      await this.pc.addIceCandidate(signal.candidate);
    } catch (err) {
      console.warn('[CallManager] ICE Candidate Fehler:', err);
      this.noteIceRefused(err);
    }
  }

  /**
   * 6169: a candidate of the other side the connection refused — once a call
   * in the trail. #385 (08.12) counted the callee's candidates and still had
   * „keine Paare"; whether the connection took them stood nowhere.
   */
  private noteIceRefused(err: unknown): void {
    if (this.iceRefused++ === 0) logCallDiag('ICE-Kandidat der Gegenseite abgelehnt', `${String(err).slice(0, 100)}${this.peerTag}`);
  }

  /** 538: Gepufferte ICE-Kandidaten nachschieben, sobald die Remote-Description
   *  steht (Offer- wie Answer-Seite). */
  private async flushPendingIce(): Promise<void> {
    if (!this.pc || !iceFlush({ pc: !!this.pc, held: this.pendingIceCandidates.length })) return;
    const queued = this.pendingIceCandidates.filter((c) => !this.withLinux() || candidateFits(c, this.pc?.remoteDescription?.sdp));
    this.pendingIceCandidates = [];
    for (const candidate of queued) {
      try { await this.pc.addIceCandidate(candidate); } catch (err) {
        console.warn('[CallManager] ICE Candidate Fehler (flush):', err);
        this.noteIceRefused(err);
      }
    }
  }

  // ── Auflegen ──────────────────────────────────────────────────────────

  /** Anruf beenden (von lokaler Seite). Sendet hangup-Signal. */
  hangup(): void {
    const s = this.getState();
    if (callNote({ what: 'hangupSent', state: s })) console.log('[CallManager] hangup — sende Signal');
    this.act({ e: 'hangup' });
  }

  /** Eingehenden Anruf ablehnen. Sendet hangup-Signal mit `reason: 'rejected'` (3483, call-decline.ts). */
  reject(): void {
    if (callNote({ what: 'reject', state: this.getState() })) console.log('[CallManager] reject');
    this.act({ e: 'reject' });
  }

  // ── Media-Controls (Proxy zum MediaStreamManager) ─────────────────────

  toggleMic(): boolean { return this.media.toggleMic(); }
  toggleCamera(): boolean { return this.media.toggleCamera(); }
  isMicEnabled(): boolean { return this.media.isMicEnabled(); }

  /** 6765: when this device's call began to stand (ms), null while none does — see `use-call-elapsed.ts`. */
  getActiveSince(): number | null { return this.activeSince; }
  isCameraEnabled(): boolean { return this.media.isCameraEnabled(); }

  /** 5219: the fresh microphone on the call's audio sender. */
  private async swapMic(track: MediaStreamTrack, old: MediaStreamTrack | undefined): Promise<void> {
    const pc = this.pc;
    if (pc) {
      const senders = pc.getSenders();
      const txs = pc.getTransceivers();
      const at = old ? senders.findIndex((s) => s.track === old) : -1;
      const pick = micAsk<{ sender?: number; tx?: number } | null>('sender', {
        oldSender: at >= 0 ? at : null,
        kinds: txs.map((t) => ({ sent: t.sender.track?.kind, recv: t.receiver.track?.kind })),
      });
      const sender = pick?.sender != null ? senders[pick.sender] : pick?.tx != null ? txs[pick.tx].sender : undefined;
      if (sender) await sender.replaceTrack(track).catch(() => {});
    }
    this.emitStreams();
  }

  /** Kamera wechseln (Front ↔ Back) und Track auf PC ersetzen. */
  async switchCamera(): Promise<void> {
    let newTrack: MediaStreamTrack;
    if (this.cameraProblem) {
      this.cameraProblem = null; // a new try, as in `setCamera`
      this.emitStreams();
    }
    try {
      const got = await this.media.switchCamera();
      if (!got) return;
      if (got.refused) {
        // The old camera runs again, and the window says why.
        logCallDiag('Kamera-Wechsel im Anruf nicht möglich', String(got.refused));
        this.cameraProblem = cameraSwitchProblemOf(got.refused);
      }
      newTrack = got.track;
    } catch (err) {
      if ((err as Error)?.name === 'MediaAcquireCancelledError') return;
      // 6964: neither camera came back — off for the others too, and the window says why.
      logCallDiag('Kamera nach dem Wechsel weg', String(err));
      await this.setCamera(false);
      this.cameraProblem = cameraProblemOf(err);
      this.emitStreams();
      return;
    }
    if (!this.pc) return;

    // Track auf dem RTCPeerConnection ersetzen (kein Renegotiation noetig).
    // 5984h: on the camera's own line as the core picks it (`cameraTx`) — the
    // first video sender could be the own screen share's.
    const camera = this.cameraTransceiver(this.pc)?.sender;
    const sender = camera?.track?.kind === 'video' ? camera : undefined;
    if (sender) {
      await sender.replaceTrack(newTrack);
      console.log('[CallManager] Kamera-Track ersetzt:', newTrack.label);
    }
    this.emitStreams();
  }

  // ── Zuverlaessiges Signal-Senden ──────────────────────────────────────

  /**
   * Kritisches Signal (offer/answer/ice) in die Warteschlange legen und einen
   * Flush anstossen. Nimmt der verschluesselte Kanal das Signal noch nicht an
   * (Verschluesselung beim 'connected' noch nicht fertig), bleibt es in der
   * Schlange und wird kurz darauf erneut versucht — in Reihenfolge, damit der
   * Offer immer vor seinen ICE-Kandidaten ankommt.
   */
  private enqueueSignal(signal: CallSignal): void {
    this.outgoing.push(signal);
    void this.flushOutgoing();
  }

  private async flushOutgoing(): Promise<void> {
    if (!queueAsk<boolean>('flushGo', { flushing: this.flushing, canSend: !!this.sendSignal })) return;
    const send = this.sendSignal!;
    this.flushing = true;
    try {
      while (this.outgoing.length > 0) {
        const ok = await send(this.outgoing[0]);
        // Kanal/Verschluesselung noch nicht bereit → drin lassen
        if (!queueAsk<boolean>('sent', { ok })) break;
        this.outgoing.shift();
      }
    } finally {
      this.flushing = false;
    }
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    // Solange der Anruf lebt und noch etwas aussteht: gleich nochmal versuchen.
    // Fängt auch ein Signal, das exakt zwischen Schleifen-Ende und Guard-Freigabe
    // eingereiht wurde (dessen eigener Flush-Anstoß prallte am Guard ab).
    const again = queueAsk<number | null>('retry', { left: this.outgoing.length, state: this.getState() });
    if (again != null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flushOutgoing();
      }, again);
    }
  }

  private clearOutgoing(): void {
    this.outgoing = [];
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
  }

  // ── 538af: Offer-Wiederholung (Anrufer) ───────────────────────────────────

  /**
   * Offer + Klingel-Phase-Kandidaten sofort erneut einreihen (Dedup über die
   * Warteschlange; feste Nonces → der Empfänger verwirft Doppel). Wann, sagt
   * die Maschine: ihr Wiederholungs-Takt (739ad) und das „ich komme"-Signal.
   */
  private resendOfferNow(): void {
    this.resendHeld(this.offerSignal, this.ringingIce);
  }

  /**
   * 538af/4880/4963: a held signal (if any) and own candidates once more, each only when not queued yet.
   * 6169: after the ring (`after`) the core sends each candidate as a new signal (`fresh`) — the far end
   * burnt the old nonce on the way in, so a copy with it never reached a call that lost the first one.
   */
  private resendHeld(held: CallSignal | null | undefined, ice: CallSignal[], after = false): void {
    const plan = queueAsk<{ held: boolean; ice: number[]; fresh?: boolean }>('resend', {
      held: held === undefined ? undefined : !!held,
      heldQueued: !!held && this.outgoing.includes(held),
      iceQueued: held === null ? [] : ice.map((s) => this.outgoing.includes(s)),
      after,
    });
    if (plan.held && held) this.enqueueSignal(held);
    const list = [...ice];
    for (const i of plan.ice) {
      if (this.outgoing.includes(list[i])) continue;
      // The copy stands in the list, so the next resend finds it queued.
      if (plan.fresh) ice[i] = { ...list[i], nonce: undefined };
      this.enqueueSignal(ice[i]);
    }
  }

  /** 4880: the held answer and the callee's own candidates once more (dedup via the queue and the nonces). */
  private resendAnswerNow(): void {
    // 6797: with a line built anew in the running call there is no answer to repeat, only the candidates.
    this.resendHeld(this.answerSignal ?? (this.withLinux() ? undefined : null), this.answerIce, true);
  }

  /** 4963: the caller's own candidates once more (dedup via the queue and the nonces). */
  private resendOwnIceNow(): void {
    this.resendHeld(this.answerSignal ?? undefined, this.ringingIce, true); // 6797: an answer of the caller's is one to the Linux app's line
  }

  /**
   * 666 — Der Angerufene meldet per Server-Signal (callaccept, P2P-unabhängig):
   * „Ich habe ANGENOMMEN, meine Leitung steht gleich." Jedes Signal startet das
   * Klingelfenster neu, gedeckelt auf ringAcceptMaxMs() ab dem ersten
   * (die Maschine rechnet), und schickt das Offer sofort erneut (739ad).
   */
  noteRemoteAcceptPending(): void {
    const { cmds } = this.act({ e: 'acceptPending', now: Date.now() });
    if (cmds.some((c) => c.c === 'arm' && c.timer === 'ring')) {
      logCallDiag('Angenommen-Signal (Server) — Klingelfenster verlängert', 'Angerufener baut Leitung auf');
    }
  }

  // ── RTCPeerConnection Callbacks ───────────────────────────────────────

  /** A track of the other side: microphone and camera into one stream, its screen into another. */
  private takeRemoteTrack(pc: RTCPeerConnection, track: MediaStreamTrack, streamId: string | null, lineMid: string | null): void {
    if (this.pc !== pc) return;
    if (this.heardLine !== pc) { // the first track of this line: what the one before brought is over
      this.heardLine = pc;
      this.remoteStream = new MediaStream();
      this.remoteMainStreamId = null;
    }
    // 5043: the microphone's stream is the other side's main one (its camera
    // comes on it too); a video track on another stream is its screen share.
    const sorted = lineAsk<{ main: string | null; screen: boolean }>('track', { kind: track.kind, stream: streamId, main: this.remoteMainStreamId });
    this.remoteMainStreamId = sorted.main;
    if (sorted.screen) {
      logCallDiag('Bildschirm der Gegenseite kommt an');
      this.remoteStream = new MediaStream(this.remoteStream!.getTracks().filter((t) => t !== track));
      this.remoteScreenStream = new MediaStream([track]);
      track.addEventListener('ended', () => {
        if (this.remoteScreenStream?.getVideoTracks()[0] !== track) return;
        this.remoteScreenStream = null;
        this.emitScreen();
      });
      this.emitStreams();
      this.emitScreen();
      return;
    }
    // The line that carried their screen now carries their camera (a reused line).
    if (this.remoteScreenStream?.getVideoTracks()[0] === track) {
      this.remoteScreenStream = null;
      this.emitScreen();
    }
    // Wichtigstes Diagnose-Signal für „ich höre den anderen nicht": kommt der
    // Remote-Audio-Track überhaupt an? Fehlt diese Zeile, fließt kein fremder Ton.
    logCallDiag('ontrack (Ton/Bild der Gegenseite kommt an)', `${track.kind} enabled=${track.enabled} state=${track.readyState}`);
    // 6847h: one person has one camera (as in the house call, 6764). It comes back on another
    // line when our screen went out on its first one; the silent old track would stay the shown one.
    if (track.kind === 'video') {
      for (const { mid, receiver } of pc.getTransceivers()) {
        if (receiver.track !== track && receiver.track?.kind === 'video' && mid !== lineMid) this.remoteStream!.removeTrack(receiver.track);
      }
    }
    this.remoteStream!.addTrack(track);
    // Neuen Stream erzeugen damit React re-rendert
    this.remoteStream = new MediaStream(this.remoteStream!.getTracks());
    this.emitStreams();
  }

  private setupPcCallbacks(pc: RTCPeerConnection): void {
    // Remote-Tracks empfangen
    pc.ontrack = ({ track, streams, transceiver }) => {
      console.log('[CallManager] ontrack — Remote:', track.kind, 'enabled:', track.enabled);
      if (this.gtkEnd && track.kind === 'video') return; // 6797: `watchTracks` finds the one that carries the picture
      this.takeRemoteTrack(pc, track, streams?.[0]?.id ?? null, transceiver.mid);
    };

    // ICE Candidates ueber DataChannel senden
    let localCandidateCount = 0;
    try {
      this.iceTally.turn = (pc.getConfiguration().iceServers ?? []).some((s) => !!s.credential);
    } catch { /* an engine without getConfiguration */ }
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        if (candidate.candidate) tallyCandidate(this.iceTally.local, candidate.candidate);
        console.log('[CallManager] ICE Candidate senden:', candidate.type, candidate.protocol);
        // Nur die ersten paar Kandidaten protokollieren (darunter typ. host/srflx/
        // relay — relay = TURN-Bote, entscheidend für Cross-Netz/Mobilfunk); sonst
        // flutet ICE den Mitschnitt.
        if (localCandidateCount < 4) {
          logCallDiag('ICE-Kandidat (lokal)', `${candidate.type} ${candidate.protocol}`);
        }
        localCandidateCount++;
        const iceSignal: CallSignal = {
          _t: 'call',
          action: 'ice',
          callType: this.getCallType(),
          candidate: candidate.toJSON(),
        };
        // 6797: WebKitGTK does not name the line a candidate is of; the other end sorts by it.
        if (this.gtkEnd) iceSignal.candidate!.usernameFragment ??= /^a=ice-ufrag:(\S+)/m.exec(pc.localDescription?.sdp ?? '')?.[1];
        // Anruf-Schnellstart: Kandidaten aus der Klingel-Phase fürs Offer-Resend
        // vormerken (nur der Anrufer klingelt — der Angerufene ist nie 'ringing').
        // 4963: the caller's later ones go again too (resendIce); 4880: the
        // callee's candidates go again with its answer (4932s: the core says which list).
        const keep = queueAsk<string>('keepIce', { state: this.getState(), caller: this.machine.read().isCaller, ringing: this.ringingIce.length, answer: this.answerIce.length });
        if (keep === 'ringing') this.ringingIce.push(iceSignal);
        else if (keep === 'answer') this.answerIce.push(iceSignal);
        // 5950: never before the own offer — the callee would drop it for good.
        if (iceOwn({ caller: this.machine.read().isCaller, offer: !!this.offerSignal }) === 'hold') holdIce(this.iceBeforeOffer, iceSignal);
        else this.enqueueSignal(iceSignal);
      }
    };

    // 6493: why a side gathers nothing (a TURN name that does not resolve: 701).
    pc.onicecandidateerror = (e) => {
      if (this.pc === pc) tallyIceError(this.iceTally, e as RTCPeerConnectionIceErrorEvent);
    };

    // Verbindungsstatus ueberwachen. connectionState ist der maßgebliche Layer
    // für Auf-/Abbau (wie p2p-manager.ts); iceConnectionState dient zusätzlich
    // als plattform-robustes 'verbunden'-Signal. Was daraus folgt, entscheidet
    // die Maschine (454d, 2958, 3766h).
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      console.log('[CallManager] PC connectionState:', s);
      logCallDiag('Verbindung (connectionState)', s);
      const step = lineAsk<{ event: 'mediaConnected' | 'mediaFailed' | 'mediaDisconnected' | null; lookDirect: boolean }>('conn', { conn: s });
      if (s === 'connected') this.lineTries = 0;
      if (s === 'failed' && this.retryLine(pc)) return; // 6797
      if (step.event === 'mediaDisconnected') {
        if (callNote({ what: 'dropped', state: this.getState(), reconnecting: this.timers.has('reconnect') })) {
          console.log('[CallManager] Verbindung unterbrochen — Reconnect-Frist läuft');
        }
        this.act({ e: 'mediaDisconnected', now: Date.now() });
      } else if (step.event) {
        this.act({ e: step.event });
      }
      if (step.lookDirect) void this.lookForDirect(pc);
    };

    pc.oniceconnectionstatechange = () => {
      const ice = pc.iceConnectionState;
      console.log('[CallManager] PC iceConnectionState:', ice);
      logCallDiag('Netzpfad (iceConnectionState)', ice);
      // 454d (Befund 2): nur Aufstufung; Abbau/Reconnect entscheidet connectionState.
      // 5285: only on an engine without connectionState. The ICE path alone stood
      // on the callee before the caller even held the answer — the callee showed
      // the running call while the caller still showed „connecting", and neither
      // heard the other yet. Both now go 'active' with the secured line (DTLS),
      // which stands on both ends within one round trip.
      if (lineAsk<boolean>('ice', { ice, conn: pc.connectionState })) this.act({ e: 'mediaConnected' });
      // 5586: a line on the own Nest's relay gets NEST_CONNECT_MS from its first check.
      if (this.nestRelay && this.pc === pc) {
        if (ice === 'failed') void this.nestFallback(pc, 'ICE failed');
        else if (ice === 'checking' && !this.nestTimer) {
          this.nestTimer = setTimeout(() => {
            this.nestTimer = null;
            if (this.pc === pc && !lineSecured(pc)) void this.nestFallback(pc, `steht nach ${NEST_CONNECT_MS} ms nicht`);
          }, NEST_CONNECT_MS);
        } else if (lineSecured(pc)) this.dropNestTimer();
      }
    };
  }

  /** 3766 — a failed line's candidate pairs into the call diagnostics (pairTallyText). */
  private async logPairs(pc: RTCPeerConnection): Promise<void> {
    try {
      const read = (async () => {
        const out = new Map<string, Record<string, unknown>>();
        (await this.lineStats(pc)).forEach((r: Record<string, unknown>) => out.set(String(r.id), r));
        return out;
      })();
      const stats = await Promise.race([read, new Promise<null>((r) => setTimeout(() => r(null), PAIRS_READ_MS))]);
      logCallDiag(ICE_PAIRS_EVENT, stats ? pairTallyText(stats) : 'Statistik kam nicht');
    } catch {
      logCallDiag(ICE_PAIRS_EVENT, 'Statistik nicht lesbar');
    }
  }

  /**
   * 3426aa — once per call, into the device's call diagnostics: which path the
   * media took (candidate types only — never an address) and, 10 s later, what
   * holds the video back (encoder limit, frame rates). A slow call can then be
   * told apart: relay detour, a busy processor, or our signalling.
   */
  private reportMediaPath(): void {
    if (this.mediaReported || !this.pc) return;
    this.mediaReported = true;
    const pc = this.pc;
    const myGen = this.machine.read().gen;
    // 6797: also when a new line stands in its place: the Linux app's page ends when a closed one is asked for its statistics.
    const stale = () => this.machine.read().gen !== myGen || this.pc !== pc;
    const read = async (): Promise<Map<string, Record<string, unknown>> | null> => {
      try {
        const out = new Map<string, Record<string, unknown>>();
        (await this.lineStats(pc)).forEach((r: Record<string, unknown>) => out.set(String(r.id), r));
        return out;
      } catch { return null; }
    };
    void read().then((stats) => {
      if (!stats || stale()) return;
      const route = selectedRoute(stats);
      if (route) logCallDiag('Medienweg', routeText(route));
    });
    if (this.getCallType() !== 'video') return;
    setTimeout(() => {
      if (stale()) return;
      void read().then((stats) => {
        if (!stats || stale()) return;
        for (const r of stats.values()) {
          if (r.kind !== 'video') continue;
          if (r.type === 'outbound-rtp') {
            logCallDiag('Video gesendet (10 s)', `bremse=${r.qualityLimitationReason ?? '?'} fps=${r.framesPerSecond ?? '?'} kodiert=${r.framesEncoded ?? '?'} kodierer=${r.encoderImplementation ?? '?'} bytes=${r.bytesSent ?? '?'}`);
          } else if (r.type === 'inbound-rtp') {
            logCallDiag('Video empfangen (10 s)', `fps=${r.framesPerSecond ?? '?'} dekodiert=${r.framesDecoded ?? '?'} verloren=${r.packetsLost ?? '?'} bytes=${r.bytesReceived ?? '?'}`);
          }
        }
      });
    }, 10_000);
  }

  // ── 5285: relay first, the direct way in the running call ─────────────

  /**
   * The call connection's configuration (call-path.ts): relay-only when relay
   * credentials are there and the chat line to this device does not already
   * run direct. The callee pools one candidate set at once, so its relay
   * allocation is made while it rings and the answer goes out with it.
   */
  private async callConfig(callee: boolean): Promise<RTCConfiguration> {
    const [ice, chatDirect] = await Promise.all([callIceServers(), this.probeChatLine()]);
    if (ice.nest && this.nestCarriesNot) {
      // 6797: WebKitGTK takes its relay candidate from the first TURN server alone: ours goes first there.
      const all = await nestFallbackServers(ice.servers);
      ice.servers = this.gtkEnd ? [...all.slice(ice.servers.length), ...ice.servers] : all;
      ice.nest = false;
      ice.why = 'Nest-Relay trug nicht';
    }
    const iceServers = ice.servers;
    const start = callStart(iceServers, chatDirect, loadRelayStart());
    const plan = directAsk<{ relayStart: boolean; pool: number | null }>('config', { policy: start.policy, callee });
    this.relayStart = plan.relayStart;
    // 5586: the own Nest's relay carries this side's leg; ours step in if it does not stand.
    this.dropNestRelay();
    this.nestRelay = ice.nest;
    logCallDiag('Anruf-Weg beim Start', `${start.why} · Relay-Quelle: ${ice.nest ? 'eigenes Nest' : `unser Server (${ice.why})`}${this.peerTag}`);
    const config: RTCConfiguration = { iceServers, iceTransportPolicy: start.policy };
    if (plan.pool != null) config.iceCandidatePoolSize = plan.pool;
    return config;
  }

  /** 5586: the Nest fallback is off for this line (it stood, or the call is over). */
  private dropNestTimer(): void {
    if (this.nestTimer) clearTimeout(this.nestTimer);
    this.nestTimer = null;
  }

  private dropNestRelay(): void {
    this.dropNestTimer();
    this.nestRelay = false;
  }

  /**
   * 5586: the line started on the own Nest's relay does not stand: it takes
   * our servers in as well and restarts ICE once (either end may, the other
   * answers it as a renegotiation). The media then finds our relay, and later
   * the direct way as ever (5285).
   */
  private async nestFallback(pc: RTCPeerConnection, why: string): Promise<void> {
    if (!this.nestRelay || this.pc !== pc) return;
    this.dropNestRelay();
    if (this.withLinux()) {
      logCallDiag('Nest-Relay trägt nicht', `${why} — neue Leitung mit unseren Servern${this.peerTag}`);
      this.nestCarriesNot = true;
      this.askNewLine(pc, 'Nest-Relay trägt nicht');
      return;
    }
    logCallDiag('Nest-Relay trägt nicht', `${why} — unsere Server dazu, ICE-Neustart${this.peerTag}`);
    const servers = await nestFallbackServers(pc.getConfiguration().iceServers ?? []);
    if (this.pc !== pc || pc.signalingState === 'closed') return;
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), iceServers: servers });
    } catch (err) {
      logCallDiag('Nest-Rückfall nicht gesetzt', String(err).slice(0, 80));
      return;
    }
    if (this.lineState(pc) !== 'stable') {
      logCallDiag('Nest-Rückfall wartet', `signalingState=${this.lineState(pc)} — der nächste Neustart nimmt unsere Server mit${this.peerTag}`);
      return;
    }
    await this.attemptIceRestart();
  }

  /** Does the chat line to this device run direct? At most the core's probe time (`call_direct.rs`, 300 ms); never throws. */
  private async probeChatLine(): Promise<boolean> {
    const probe = this.chatLineDirect;
    if (!probe) return false;
    try {
      return await Promise.race([
        probe(),
        new Promise<boolean>((r) => setTimeout(() => r(false), directAsk<number>('probeMs', {}))),
      ]);
    } catch { return false; }
  }

  /**
   * A relay-only line takes all candidate types from now on: they go out with
   * the next gathering (the direct-way restart). Answers whether the line
   * takes all types now.
   */
  private openAllPaths(pc: RTCPeerConnection): boolean {
    if (directAsk<string>('open', { relayStart: this.relayStart }) === 'already') return true;
    // 5479 (as 5442 for the group call): on WebKitGTK (GStreamer webrtcbin)
    // setConfiguration on a running line rebuilds it — measured in 5442 on the
    // test app's own WebKitGTK 2.52.6, the connected line's audio stats began
    // again at 0 and not one byte followed. The line keeps its configuration
    // and stays on the relay; as caller it then makes no restart (afterOpen).
    if (directPin({ gtk: this.gtkEnd }) === 'stay') {
      logCallDiag('Direktweg bleibt beim Relay', `WebKitGTK baut die Leitung beim Umstellen neu${this.peerTag}`);
      return false;
    }
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), iceTransportPolicy: 'all' });
      this.relayStart = false;
      return true;
    } catch (err) {
      logCallDiag('Direktweg nicht freigegeben', String(err).slice(0, 80));
      return false;
    }
  }

  /**
   * The secured line stands: both ends open their line to all candidate
   * types; the caller, if the media runs through the relay, looks for the
   * direct way once — an ICE restart in the running call. The media stays on
   * the relay pair until a direct pair is writable; then the line takes it
   * over by itself, without a break. No direct way (strict NAT): it stays on
   * the relay, the call runs on.
   */
  private async lookForDirect(pc: RTCPeerConnection): Promise<void> {
    if (this.withLinux()) { // 6797: with the Linux app no change of a running line, and the restart is one
      logCallDiag('Direktweg bleibt beim Relay', `mit der Linux-App wird die laufende Leitung nicht geändert${this.peerTag}`);
      return;
    }
    if (!directAsk<boolean>('look', { samePc: this.pc === pc, looked: this.directLooked })) return;
    this.directLooked = true;
    const opened = this.openAllPaths(pc);
    if (!directAsk<boolean>('afterOpen', { caller: this.machine.read().isCaller, opened })) return;
    const myGen = this.machine.read().gen;
    const stats = await readStats(pc);
    const route = stats ? selectedRoute(stats) : null;
    // direct already, or nothing to tell by — the line stays as it is
    const way = directAsk<string>('route', {
      samePc: this.pc === pc, sameGen: this.machine.read().gen === myGen, state: this.getState(),
      stats: !!stats, route: route ? { relayed: routeIsRelayed(route) } : null,
    });
    if (way !== 'search') return;
    logCallDiag('Direktweg wird im Gespräch gesucht', routeText(route));
    const restart = () => {
      if (!directAsk<boolean>('restartGo', { samePc: this.pc === pc, sameGen: this.machine.read().gen === myGen })) return;
      void this.attemptIceRestart(true).then(() => {
        const ours = directAsk<boolean>('ours', { signaling: this.lineState(pc) }) ? this.offersOf(pc).held : null;
        setTimeout(() => {
          // The restart's answer never came: step back, so a later camera switch
          // is not held behind it; the media runs on over the relay.
          const next = directAsk<string>('after', {
            samePc: this.pc === pc, sameGen: this.machine.read().gen === myGen, ours: !!ours,
            signaling: this.lineState(pc), sameSdp: this.offersOf(pc).held === ours,
          });
          if (next === 'stop') return;
          if (next === 'rollback') {
            logCallDiag('Direktweg-Antwort kam nicht', 'bleibt auf dem Relay');
            this.dropHeldOffer(pc);
            return;
          }
          void readStats(pc).then((after) => {
            if (!after || this.pc !== pc) return;
            logCallDiag('Medienweg nach Direktweg-Suche', routeText(selectedRoute(after)));
          });
        }, directAsk<number>('reportMs', {}));
      });
    };
    if (directAsk<string>('restartWhen', { signaling: this.lineState(pc) }) === 'now') { restart(); return; }
    // A camera switch or share is mid-negotiation: once it settled.
    const onChange = () => {
      if (!directAsk<boolean>('waitDone', { signaling: this.lineState(pc), samePc: this.pc === pc })) return;
      pc.removeEventListener('signalingstatechange', onChange);
      restart();
    };
    pc.addEventListener('signalingstatechange', onChange, { signal: lineSignal(pc) });
  }

  /**
   * 454d — ICE-Neustart auf Anrufer-Seite: neuen Offer mit `iceRestart` erzeugen
   * und über den Signal-Kanal nachreichen. Die Gegenseite beantwortet ihn im
   * Renegotiation-Zweig. Best-effort — die Reconnect-Frist ist der Auffangschirm.
   */
  private async attemptIceRestart(once = false): Promise<void> {
    await this.offerMediaChange({ iceRestart: true, once });
  }

  /**
   * Bereitschafts-Versprechen einlösen (s. pcReady). Idempotent — der Aufbau
   * löst es normal ein, das Abräumen notfalls, und beides zusammen ist harmlos.
   */
  private releasePcReady(): void {
    this.resolvePcReady?.();
    this.resolvePcReady = null;
  }

  // ── Cleanup ───────────────────────────────────────────────────────────

  /**
   * What the machine's `teardown` says: tracks stopped, connection closed,
   * queue and audio route released. The machine has already cleared its
   * deadlines and goes ended → idle right after (not from idle, 3536d).
   */
  private teardown(): void {
    this.pcReady = null;
    this.offerSignal = null;
    this.ringingIce = [];
    this.iceBeforeOffer = [];
    this.answerSignal = null;
    this.answerIce = [];
    // 4487: what of our own candidates never left (the queue holds them until a way is open).
    this.iceTally.unsent = this.outgoing.filter((s) => s.action === 'ice').length;
    this.clearOutgoing();
    this.mediaReported = false; // 3426aa
    this.relayStart = false; // 5285
    this.directLooked = false;
    this.dropNestRelay(); // 5586
    this.forgetLinux();

    // 568 — Echo-Pre-Arm zurücknehmen: die beim Anruf-Start gesetzte native Telefonat-
    // Route wieder freigeben, damit der Telefonat-Modus nicht über den Anruf hinaus klebt
    // (CallOverlay tut dasselbe beim Unmount — idempotent). No-Op auf Web/Desktop.
    void nativeSetCallAudioMode(false);
    this.media.cleanup();
    if (this.pc) {
      this.lastLine = iceTallyText(this.iceTally, this.pc.iceConnectionState, this.pc.iceGatheringState);
      logCallDiag(ICE_TALLY_EVENT, this.lastLine);
    }
    this.iceTally = newIceTally();
    this.iceRefused = 0;
    if (this.pc) closeLine(this.pc);
    this.pc = null;
    this.remoteStream = null;
    this.dropScreens();
    this.cameraProblem = null;
    this.screenProblem = null;
    this.mic.stop();
    this.pendingIceCandidates = [];
  }

  /** Manager komplett zerstoeren (bei Unmount). */
  destroy(): void {
    this.act({ e: 'destroy' });
    this.sendSignal = null;
    this.stateChangeCb = null;
    this.streamsChangeCb = null;
    this.errorCb = null;
    this.peerRingingCb = null;
    this.remoteAcceptedCb = null;
    this.screenShareCb = null;
  }
}
