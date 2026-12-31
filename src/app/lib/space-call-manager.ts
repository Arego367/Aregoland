/**
 * SpaceCallManager — Multi-Party Space-Call Orchestrierung
 *
 * State-Machine: idle → joining → active → leaving — N2 (3851k): its
 * decisions (state, roster, moderators, guests, mesh/SFU, reconnect) are the
 * core's machine (`space-call-machine.ts`); this manager carries them out.
 * Mesh-Modus: RTCPeerConnection pro Teilnehmer, Track-Management.
 *   Harter Teilnehmer-Cap (Server: MAX_SPACE_CALL_PARTICIPANTS = 8); ab 9.
 *   Joiner liefert der Server `space_call_error` mit `error: 'call_full'`.
 * Frame-E2EE (AES-GCM-256, `RTCRtpScriptTransform`):
 *   Sender-Pfad verschluesselt mit unserem eigenen Call-Sender-Key
 *   (synth. Channel `call:<spaceId>`, Verteilung ueber 6.24 `distributeOwnSenderKey`).
 *   Empfaenger-Pfad entschluesselt mit dem vom jeweiligen Teilnehmer empfangenen
 *   Sender-Key. Knoten/Helfer und Aregoland selbst sehen nur Ciphertext.
 *   Bei Teilnehmer-Austritt rotiert jedes Geraet seinen eigenen Sender-Key
 *   und verteilt neu — der Ausgetretene kann ab dann keine Frames mehr lesen.
 * Moderator-Aktionen: mute-remote, kick (ueber Signaling-Server).
 *
 * Signaling-Protokoll:
 *   Join:  WS join room "space-call:{spaceId}"
 *   Server→Client: space_call_joined, space_call_participant_joined,
 *                  space_call_participant_left,
 *                  space_call_kicked, space_call_muted_by_moderator, space_call_error
 *   Client→Server: space_call_sdp, space_call_ice, space_call_leave,
 *                  space_call_mute_remote, space_call_kick
 *   5657a/5658a: the same over the house's node line too (house-call-line.ts),
 *   the join there as `space_call_join`; the first copy either way is taken.
 */

import { LinuxPictures, linuxVoice, offerOnlyVp8, picturesSent, sameRemoteSession } from '@/app/lib/linux-line';
import { applyHeldOffer, forgetHeldOffer, holdUntilAnswered, nameSentStreams, newHeldOffer, RepeatedAnswers, type ChangeOptions, type HeldOffer } from '@/app/lib/line-streams';
import { audioEnergyOf, loudnessBetween, type AudioEnergy } from '@/app/lib/call-speaker';
import { MediaStreamManager, MediaAcquireCancelledError } from '@/app/lib/media-stream-manager';
import { cameraProblemOf, cameraSwitchProblemOf, type CameraProblem } from '@/app/lib/camera-problem';
import { CallMic, type MicLoss } from '@/app/lib/call-mic';
import type { ScreenProblem } from '@/app/lib/screen-problem';
import { spaceAdmissionTicket } from '@/app/lib/space-admission';
import { logDiag } from '@/app/lib/diagnostics';
import { candidateTypesText, ICE_PAIRS_EVENT, LEFT_COPY_DROPPED, LEFT_TAKEN, logCallDiag, pairTallyText } from '@/app/lib/call-diagnostics';
import { callIceServers, NEST_CONNECT_MS, nestFallbackServers } from '@/app/lib/nest/nest-call-relay';
import { callStart, loadRelayStart, readStats, routeIsRelayed, routeText, selectedRoute } from '@/app/lib/call-path';
import type { LiveKitManager } from '@/app/lib/livekit-manager';
import { signalingWsUrl } from '@/app/lib/server-base';
import { keepSessionTokenOf } from '@/app/lib/identities/haus-identity';
import { loadFskLevel } from '@/app/lib/child-lock';
import { isScreenCaptureCancel, isScreenShareSupported, openScreenCapture, screenCaptureErrorText } from '@/app/lib/screen-capture';
import { CallQuestions, EMPTY_CALL_QUESTIONS, type CallQuestionsView } from '@/app/lib/call-questions';
import {
  houseIceFrame,
  houseSdpFrame,
  openHouseSignal,
  readHouseSignal,
  sealHouseSignal,
  type SealedHouseSignal,
} from '@/app/lib/p2p-signal';
import FrameWorker from './e2ee-worker?worker&inline';
import { FRAMES_UNSUPPORTED_ERROR, hasPlainFramesMark, isLinuxWebKit, markPlainFrames, ownFrameTransformsWork, stripPlainFramesMark } from './frame-e2ee';
import {
  SpaceCallMachine,
  type CallMediaType,
  type SpaceCallCommand,
  type SpaceCallEvent,
  type SpaceCallError,
  type SpaceCallMode,
  type SpaceCallState,
  type SpaceCallView,
} from '@/app/lib/space-call-machine';

// ── 448bs: SDP/ICE versiegeln (Server sieht keine Verbindungsdaten) ───────────
// Aras (448bp/br): der Server soll beim Anruf reiner Vermittler sein — auch beim
// Gruppen-Anruf darf er die Aufbau-Zettel (SDP/ICE mit z.B. IP-Adressen) NICHT
// mehr im Klartext sehen. Wir versiegeln sie mit AES-256-GCM unter dem Call-
// Sender-Key des ABSENDERS (`call:<spaceId>`, 6.24-Verteilung). Der Empfänger
// entsiegelt mit dem bereits Ende-zu-Ende verteilten Sender-Key des Absenders —
// denselben Schlüssel, mit dem er ohnehin schon dessen Bild/Ton-Frames liest.
// Der Server hat KEINEN Sender-Key → kann SDP/ICE nicht lesen. Das Gespräch
// bleibt direktes P2P-Mesh zwischen den Geräten.
// N2 P2P step: sealing, opening and the frames' shapes run in the shared core
// (`p2p-signal.ts` → `core/src/formats/p2p_signal.rs`).

// ── Typen ───────────────────────────────────────────────────────────────────

// N2 (3851k): the call's states, modes and roster constants are the machine's.
import { houseRoles, houseText } from "@/app/lib/core/house-core";
import { holdIce } from "@/app/lib/core/ice-hold-core";
import { admitGuestOnHouseLine, askSfuTokenOnHouseLine, HouseCallDedupe, houseRelayFor, copyCallFrameToHouseLine, joinCallOverHouseLine, onHouseCallFrame, onHouseQuestionFrame, takeHouseQuestionFrame } from '@/app/lib/house-call-line';
import { closeGuestLine, houseLineDoor, houseLineOpen, onHouseLineOpen, openGuestLine, sendOnHouseLine, type HouseDoor } from '@/app/lib/house-line';
import { timedMuxPart } from '@/app/lib/mux-dispatch-watch';
import { closeLine, lineSignal, promptClearing } from '@/app/lib/close-line';
export type { SpaceCallState, SpaceCallMode, CallMediaType, SpaceCallError } from '@/app/lib/space-call-machine';
export { MESH_PARTICIPANT_CAP } from '@/app/lib/space-call-machine';
/**
 * Medien-Transport des Calls (Aufgabe 529):
 *  - `mesh`: heutiges 8er-WebRTC-Mesh (P2P, bis zur SFU-Schwelle)
 *  - `sfu`:  Gruppen-Video ueber die SFU des EIGENEN Haus-Knotens (LiveKit),
 *            ab Schwelle+1 Teilnehmern und nur wenn ein SFU-Knoten online ist.
 * Der Modus ist eine reine Funktion von (sfuAvailable, sfuThreshold,
 * Teilnehmerzahl) — alle Clients sehen dieselbe Teilnehmerliste vom Server und
 * schalten darum konsistent zur selben Zeit um (kein Server-Schaltbefehl noetig).
 */
/** Timeout fuer eine SFU-Token-Anfrage an den eigenen Knoten. */
const SFU_TOKEN_TIMEOUT_MS = 10_000;
/** 5530aa: not seated by our server for this long — the house's node is asked for the token. */
const SFU_TOKEN_NODE_AFTER_MS = 3_000;
/** 7089: the pauses before another try to reach the SFU, and how long after the first one a new try may still start. */
const SFU_RETRY_PAUSES_MS = [1_000, 3_000];
const SFU_RETRY_WITHIN_MS = 20_000;

// ── The manager's own decisions beside the machine (4014f) ──
//
// They run in the core (`core/src/cards/house/call_signals.rs`, part `roles`):
// the sealed-signal buffer, the early candidates, the offer/answer/glare plans,
// the roster's tiles and the key channel. The connections, tracks, workers and
// the SFU — and the states they report — stay here.
function cask<R>(op: string, args: Record<string, unknown>): R {
  return houseRoles<R>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));
}

/** A sealed SDP/ICE waiting for its key: at most 200, the oldest out first. */
export function sealedSignalBuffer(pending: { msg: unknown; at: number }[], msg: unknown, now: number): { msg: unknown; at: number }[] {
  // The core sees positions, not the sealed bodies: the entries stay the same objects.
  const out = cask<{ msg: number; at: unknown }[]>('sealedSignalBuffer', { pending: pending.map((p, i) => ({ msg: i, at: p.at })), msg: -1, now });
  return out.map((o) => (o.msg === -1 ? { msg, at: now } : pending[o.msg]));
}

/** What a flush hands on, in order: an SDP to its chain, an ICE to its handler; a minute old or another kind goes. */
export function sealedSignalFlush(pending: { msg: unknown; at: number }[], now: number): { route: 'sdp' | 'ice'; msg: unknown }[] {
  // The core sees each signal's kind and position; what it hands on is the original message.
  const view = pending.map((p, i) => ({ msg: p.msg && typeof p.msg === 'object' ? { type: (p.msg as { type?: unknown }).type, i } : p.msg, at: p.at }));
  const out = cask<{ route: 'sdp' | 'ice'; msg: { i: number } }[]>('sealedSignalFlush', { pending: view, now });
  return out.map((o) => ({ route: o.route, msg: pending[o.msg.i].msg }));
}

/** Candidates that arrive before their peer: at most 64 peers, 64 candidates each. */
export function earlyIceAdd(early: [string, unknown[]][], peerId: string, candidate: unknown): [string, unknown[]][] {
  // The core sees the peers and positions; the candidates stay the same objects.
  const out = cask<[string, number[]][]>('earlyIceAdd', { early: early.map(([p, l]) => [p, l.map((_, j) => j)]), peerId, candidate: -1 });
  return out.map(([p, l], k) => [p, l.map((j) => (j === -1 ? candidate : early[k][1][j]))]);
}

/** An offer from a peer: answer on the live connection, replace a stale one, or open a new one. */
export function sdpOfferPlan(existing: { signalingState: string; hasRemote: boolean } | null): 'renegotiate' | 'replace' | 'new' {
  return cask('sdpOfferPlan', { existing });
}

/**
 * 5421: an offer comes from the same connection over there as the line's
 * current remote description — the same DTLS certificate fingerprints. A fresh
 * connection (the other side restarted) brings a new certificate. Without a
 * remote description or without fingerprints: not the same.
 */
export function sameRemoteCertificate(offerSdp: string, remoteSdp: string | null | undefined): boolean {
  const prints = (sdp: string) => new Set(sdp.split(/\r?\n/).filter((l) => l.startsWith('a=fingerprint:')).map((l) => l.slice(14).trim().toLowerCase()));
  if (!remoteSdp) return false;
  const now = prints(remoteSdp), offered = prints(offerSdp);
  if (!now.size || now.size !== offered.size) return false;
  for (const p of offered) if (!now.has(p)) return false;
  return true;
}

/** Glare on a live connection: the side with the smaller device id is polite — its offer goes ('rollback'), it was never applied (6946). */
export function renegotiationPlan(myDeviceId: string | null, peerId: string, signalingState: string): 'answer' | 'rollback' | 'ignore' {
  return cask('renegotiationPlan', { myDeviceId, peerId, signalingState });
}

/** 6946: where the line stands for the two ends: a held offer counts as an open one of ours. */
function lineState(peer: { pc: RTCPeerConnection; heldOffer?: unknown }): RTCSignalingState {
  const state = peer.pc.signalingState;
  return state === 'stable' && peer.heldOffer ? 'have-local-offer' : state;
}

/** An answer is taken only by a peer that waits for one. */
export function sdpAnswerPlan(peer: { signalingState: string } | null): 'apply' | 'drop' {
  return cask('sdpAnswerPlan', { peer });
}

/** Whose tiles the call shows from the server's roster (SFU, or stranded without it); `null` = the mesh peers. */
export function callParticipantIds(view: { mode: string; sfuStranded: boolean; participantIds: string[]; myDeviceId: string | null }): string[] | null {
  return cask('callParticipantIds', { view });
}

/** The synthetic channel of the call's sender keys (6.24). */
export function callChannelOf(spaceId: string | null): string | null {
  return cask('callChannelOf', { spaceId });
}

export interface SpaceCallParticipant {
  deviceId: string;
  stream: MediaStream | null;
  screenStream: MediaStream | null;
  /** 6818: how the mesh line to this person stands. Not set in SFU mode (no line of its own per person). */
  line?: ParticipantLine;
}

/**
 * 6818: `connecting` = being built or built again, `connected` = it stands,
 * `unreachable` = LOST_LINE_TRIES new lines found no way. Both are still in the
 * call; it is tried on every LOST_LINE_LATER_MS and turns `connected` by itself.
 */
export type ParticipantLine = 'connecting' | 'connected' | 'unreachable';

/**
 * E2EE-Bruecke fuer den Call. Konsument (i.d.R. `SpacesScreen`) liefert die
 * Hooks; der Manager triggert Verteilung/Rotation zu den richtigen Momenten
 * und keyt die Insertable-Streams-Worker pro Peer.
 */
export interface SpaceCallE2EE {
  /** Rohe 32 Bytes (AES-GCM-256) unseres eigenen Call-Sender-Keys, oder null wenn nicht verfuegbar. */
  loadOwnKey: () => Promise<Uint8Array | null>;
  /** Rohe 32 Bytes des empfangenen Sender-Keys des angegebenen Teilnehmers, oder null. */
  loadPeerKey: (peerDeviceId: string) => Promise<Uint8Array | null>;
  /** Verteilt unseren aktuellen Sender-Key an die angegebenen Teilnehmer (ohne Rotation). */
  distribute: (peerIds: string[]) => Promise<void>;
  /** Rotiert unseren Sender-Key und verteilt an die verbleibenden Teilnehmer (z.B. nach Leave). */
  rotateAndDistribute: (remainingPeerIds: string[]) => Promise<void>;
  /**
   * Abonniert Aenderungen am Sender-Key-Storage (eigen + empfangen). Der Handler
   * bekommt die Channel-ID des Aenderungs-Events, oder null fuer „unbekannt".
   * Liefert eine unsubscribe-Funktion.
   */
  subscribeKeyChanges: (handler: (changedChannelId: string | null) => void) => () => void;
}

/**
 * 202g: Eigentums-Nachweis für den Call-WS-auth. Der Server gated den space-call-
 * Join auf die Mitglieder-Allowlist (`CALL_ACL_CHANNEL`); damit das Gate nicht
 * durch Angabe einer fremden Mitglieds-ID umgangen werden kann, muss die WS-auth
 * den Besitz der ID belegen (`session.auth_owner`). Wird pro Socket-Öffnung
 * frisch geholt (auch beim Reconnect). Liefert der Provider null (Signieren
 * abgebrochen), meldet sich der Client unsigniert an — der Join scheitert dann
 * am Gate, sobald eine Allowlist publiziert ist.
 *
 * 2955bq: the provider gets the line and binds the proof to it
 * (`getLineProof(ws, identity, 'auth')`): the app's one session proof — one
 * touch for all lines instead of one per call line — plus this line's nonce.
 */
export type CallAuthProof = Record<string, unknown>;
export type CallAuthProvider = (ws: WebSocket) => Promise<CallAuthProof | null>;

/**
 * 1197: Ein Anruf-Fehler ist eine KENNUNG, kein Satz (`SpaceCallError` of the
 * machine). Zwei Kennungen kommen bewusst NICHT mehr an: `space_banned` und
 * (im Haus) `not_a_member` — der Server weist beide still ab (P14).
 */
export interface SpaceCallCallbacks {
  onStateChange: (state: SpaceCallState) => void;
  onParticipantsChange: (participants: SpaceCallParticipant[]) => void;
  onLocalStream: (stream: MediaStream | null) => void;
  onError: (error: SpaceCallError) => void;
  /** 6809: why the own camera could not be turned on (or changed); `null` — a new try, or the call is over. */
  onCameraProblem?: (problem: CameraProblem | null) => void;
  /** 6831: the own microphone was lost in the running call — being fetched again, or gone and why; `null`: it runs. */
  onMicLoss?: (loss: MicLoss | null) => void;
  /** 6831: why the own screen could not be shared; `null` — a new try, or the call is over. */
  onScreenProblem?: (problem: ScreenProblem | null) => void;
  onModeratorsChange: (moderatorIds: string[]) => void;
  onKicked: () => void;
  onMutedByModerator: (track: 'audio' | 'video') => void;
  onScreenShareChange: (sharing: boolean, deviceId: string) => void;
  /**
   * Signaling-Verbindung weg und Wiederaufbau läuft (Server-Neustart o.ä.).
   * Der laufende Anruf bleibt über das P2P-Mesh bestehen; sobald die
   * Verbindung steht und wir uns neu beim Signaling angemeldet haben,
   * kommt `false`. Optional — UI darf einen Hinweis zeigen.
   */
  onReconnectingChange?: (reconnecting: boolean) => void;
  /**
   * 2956: Who in this house call is a GUEST (in the call, not in the house) —
   * from the server's `guestIds` on every roster frame. Every member's device
   * marks them „Gast"; the guest's own device marks the others it sees.
   */
  onGuestsChange?: (guestIds: string[]) => void;
  /**
   * 3278: Die SFU ist mitten im Call weggefallen und es sind mehr Teilnehmer
   * da, als das Mesh traegt — `true`: ohne Bild und Ton, die Oberflaeche sagt
   * es und bietet den Neu-Beitritt an. `false`: genug sind gegangen, das Mesh
   * steht (oder der Call ist zu Ende). Passt der Call ins Mesh, kommt nichts —
   * er laeuft dort einfach weiter.
   */
  onSfuStrandedChange?: (stranded: boolean) => void;
  /**
   * 3397: Der Anruf laeuft ab jetzt ueber den Knoten des Hauses. Dessen
   * Betreiber sieht die IP-Adressen und wer wann kommt und geht — das muss
   * jeder Teilnehmer erfahren, bevor er weiterspricht (DSGVO Art. 13).
   */
  onSfuJoined?: () => void;
  /**
   * 556: the questions of this call changed (`call-questions.ts`). Only a
   * consumer that shows them passes it — without it the manager keeps no
   * question state and sends no question frame (the circle's group call).
   */
  onQuestionsChange?: (view: CallQuestionsView) => void;
}

/** 2956: The answer to a guest admission (`admitGuest`). 5530du: `node` = the door of the house's node and the devices it holds a seat for. */
export type GuestAdmission =
  | { admitted: string[]; node?: { door: HouseDoor; deviceIds: string[] } }
  | { refused: 'not_possible' | 'no_answer' };

/** How long the inviter waits for the server's answer to an admission. */
const GUEST_ADMISSION_TIMEOUT_MS = 8000;

// ── Konstanten ──────────────────────────────────────────────────────────────


/**
 * 3799: how long a signaling line may stay „connecting". WebKit (iPhone) can
 * leave a WebSocket hanging with neither open nor error nor close — without
 * this limit the join stood on „joining" for good. A first join gets one
 * fresh line, then fails; a running call goes back to its reconnect backoff.
 */
const LINE_OPEN_TIMEOUT_MS = 10_000;

/** The open line's join promise, where an event of the machine concerns it. */
interface LineContext {
  resolveJoin?: (value: void) => void;
  rejectJoin?: (err: Error) => void;
  closeCode?: number;
  authError?: unknown;
}

// ── Mesh-Peer Verbindung ────────────────────────────────────────────────────

interface MeshPeer {
  deviceId: string;
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  pendingIce: RTCIceCandidateInit[];
  encryptWorkers: Worker[];
  decryptWorkers: Worker[];
  /** 6764: workers of this line that stand ready (keyed, also in the two lists above) and serve no sender or receiver yet (`armLine`). */
  spareEncrypt: Worker[];
  spareDecrypt: Worker[];
  /**
   * 6764: the worker on each sender and receiver, and the sound a receiver had
   * at the last look (6743). Maps of the line, not `WeakMap`s: WebKit throws
   * the page's object for a sender or receiver away while the line runs and
   * makes a new one at the next `getTransceivers()` — a weak entry was gone
   * with it, and a sealed line read as „ohne Schicht". Held here, the object
   * stays the same; all three go with the line.
   */
  encryptWorkerOf: Map<RTCRtpSender, Worker>;
  decryptWorkerOf: Map<RTCRtpReceiver, Worker>;
  heardBefore: Map<RTCRtpReceiver, AudioEnergy>;
  /** 6764: Linux app only: the peer's pictures on this line (`linux-line.ts`). */
  linuxPictures: LinuxPictures;
  /**
   * 6800: candidates that came when this line's first offer and answer were
   * through. The other end may already be building the next line: they go out
   * beside its offer and may come before it (`rebuildLine`).
   */
  laterIce: RTCIceCandidateInit[];
  /** 6800: this end built the line anew (`rebuildLine`) and its offer is out. */
  rebuilding: boolean;
  /** 6813: the places for the other end's pictures this end put into its rebuilt offer: a next try without an answer needs them again. */
  receive?: number;
  /** 6764: the line's first offer and answer are through — tracks added from here on renegotiate it. */
  negotiated: boolean;
  /** 6889: a change waits for the answer to the offer before it (`offerWhenSettled`). */
  offerDue?: boolean;
  /** 6946: our change offer is out and unanswered; the line itself knows it only with its answer (`sendMeshOffer`). */
  heldOffer?: HeldOffer;
  /** 6946: further answers to an offer that went out more than once. */
  repeated?: RepeatedAnswers;
  /** 6946: the waiter of `offerWhenSettled`, for a held offer that goes without an answer. */
  settled?: () => void;
  /** 4893: the id of the peer's own stream (its microphone's) — its camera comes on it, a screen share on another. */
  mainStreamId?: string;
  /**
   * 5133: this pair runs without the frame layer — one of the two (this device
   * or the peer, whose sealed SDP says so) has frame transforms that never see
   * a frame (WebKit on Linux, `frame-e2ee.ts`). DTLS-SRTP between the two stays.
   */
  plainFrames: boolean;
  /** 5286: this line was built relay-only and has not yet been opened to all candidate types. */
  relayStart: boolean;
  /** 5286: this line's direct way was looked for once (on its secured line). */
  directLooked: boolean;
  /** 5286: this device made the line's first offer — it is the one that looks for the direct way. */
  offerer: boolean;
  /** 5382: the line reported 'disconnected' — it goes when this runs out before it is 'connected' again. */
  shakyTimer?: ReturnType<typeof setTimeout>;
  /** 5586: this line started on the own Nest's relay only (fallback to ours armed). */
  nestRelay: boolean;
  /** 5586: the fallback deadline, armed at the line's first connectivity check. */
  nestTimer?: ReturnType<typeof setTimeout>;
}

/**
 * 5395: what an encrypt worker told of its sender transform (`e2ee-worker.ts`
 * `tell`), or `error` when the worker itself failed (its script did not load
 * or threw). Absent: it said nothing yet.
 */
type EncryptWorkerState = 'run' | 'nokey' | 'sent' | 'error';

/**
 * 5395: the short mark after `v<n>` in `peerAudioSendState` — nothing when the
 * worker sent a frame; `!` it failed, `-` its transform never started, `0`
 * started but no frame came, `k-` frames came and were dropped for a missing key.
 */
export function encryptWorkerMark(state: EncryptWorkerState | undefined): string {
  switch (state) {
    case 'sent': return '';
    case 'error': return '!';
    case 'nokey': return 'k-';
    case 'run': return '0';
    default: return '-';
  }
}

/** 5705: how long a frame worker may take to say its handlers stand before another one takes its place. */
export const FRAME_WORKER_READY_MS = 5_000;
/** 6802: so many frame workers are started for one place before the line is closed (`dropSilentWorker`). */
const FRAME_WORKER_TRIES = 3;

/**
 * 5705: resolves true once the frame worker (`e2ee-worker.ts`) said `ready` —
 * its `onrtctransform` stands, so the `rtctransform` event of a transform set
 * now reaches it. A transform on a worker whose code never comes (first call
 * after a build switch) never starts and the line sends 0 B. false when the
 * worker failed or did not answer within `waitMs`.
 */
export function frameWorkerReady(worker: Worker, waitMs = FRAME_WORKER_READY_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ready: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      resolve(ready);
    };
    const onMessage = (e: MessageEvent) => { if ((e.data as { type?: string } | null)?.type === 'ready') finish(true); };
    const onError = () => finish(false);
    const timer = setTimeout(() => finish(false), waitMs);
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
  });
}

/** 6418: the call's server line sends an app ping this often (as the mux line, 455)… */
const LINE_PING_MS = 15_000;
/** 6418: …and counts as dead when its pong does not come within this. */
const LINE_PONG_TIMEOUT_MS = 10_000;
/** 6087/6418: the diagnosis entry of a server line that closed under the call (partner-half counts it). */
const CALL_LINE_CLOSED_DIAG = 'Haus-Anruf Leitung zu';
/** 5382: how long a mesh line may stand 'disconnected' before it counts as lost (the 1:1 call's grace). */
const MESH_SHAKY_GRACE_MS = 15_000; // as call-machine.ts RECONNECT_GRACE_MS

/**
 * 6800: how long a line that was built anew may take to stand. Real calls took
 * 1 to 3 s, up to 6.6 s on a slow machine; WebKitGTK itself gives up after
 * about 7 s, but no engine does when it never got a relay address.
 */
const REBUILT_LINE_STANDS_MS = 12_000;
/**
 * 6818: how long any other new line may take, from its making. Chromium says
 * `failed` after about 15 s, but the end that answered can stand in
 * `connecting` for good, and an offer nobody answers in `new`.
 */
const NEW_LINE_STANDS_MS = 25_000;
/** 6800: so often in a row a lost line is built again before its participant counts as unreachable. */
const LOST_LINE_TRIES = 3;
/** 6818: a line that got its offer or answer and found no way until now. */
const neverStood = ({ pc }: MeshPeer): boolean => !!pc.remoteDescription && /^(new|connecting|failed)$/.test(pc.connectionState);
/** 6818: the pause between two tries to reach an unreachable participant. */
const LOST_LINE_LATER_MS = 30_000;
/**
 * 7007: how long a participant whose server line dropped stays in the call
 * while the line to it still stands. The re-join is tried after 0.5, 1.5, 3.5,
 * 7.5 and 15.5 s (`RECONNECT_DELAYS_MS`).
 */
const HELD_LEAVE_MS = 20_000;
/** 7007: whose line stood through such a drop is heard again within this time, else the line is built anew. */
const BACK_HEARD_MS = 5_000;

/** 6818: a participant whose line was lost and does not stand again yet. */
interface LostLine {
  /** New lines in a row that did not come to stand. */
  tries: number;
  unreachable: boolean;
  /** For the next line, while there is no `MeshPeer` (`createMeshOffer`). */
  again: { receive: number; plain: boolean };
  timer?: ReturnType<typeof setTimeout>;
}

/** 5286: how long after a line's direct-way restart its answer may take before the offer is rolled back; 6889: also an unanswered offer another change waits for. */
const MESH_DIRECT_ANSWER_MS = 8_000;

/** 5133: how long, after a description of a mesh line was applied, its receivers are looked at for a track no `ontrack` announced. */
const UNANNOUNCED_TRACK_WATCH_MS = 15_000;
/** 5133: how often within that time. */
const UNANNOUNCED_TRACK_LOOK_MS = 1_000;
/** 5661v: the question frames replayed to our server once it seats this line (see `preSeatQa`). */
const PRE_SEAT_QA = new Set([
  'space_call_qa_key', 'space_call_qa_key_have', 'space_call_qa_ask', 'space_call_qa_vote',
  'space_call_qa_moderate', 'space_call_qa_settings',
]);
const PRE_SEAT_QA_MAX = 32;

/** 6764: the mids of an SDP's audio and video sections. */
export function mediaMids(sdp: string): string[] {
  return String(sdp || '').split(/\r?\nm=/).slice(1)
    .filter((part) => /^(audio|video) /.test(part))
    .map((part) => /\r?\na=mid:([^\r\n]*)/.exec(part)?.[1].trim() ?? '');
}

// ── Manager ─────────────────────────────────────────────────────────────────

/** 5530fy: does this line carry nothing any more? One still being set up is not down. */
function lineIsDown(pc: RTCPeerConnection): boolean {
  return pc.signalingState === 'closed' || pc.connectionState === 'closed' || pc.connectionState === 'failed' || pc.connectionState === 'disconnected';
}

export class SpaceCallManager {
  /** N2 (3851k): every decision — state, roster, moderators, guests, mesh/SFU, reconnect — is the machine's. */
  private machine = new SpaceCallMachine();
  /** 5133: do this device's frame transforms reach the frames (`frame-e2ee.ts`)? */
  private readonly ownFramesWork = ownFrameTransformsWork();
  /** 6764: is this the Linux app (WebKitGTK)? See `adoptLinuxPictures`. */
  private readonly linuxWebKit = isLinuxWebKit(typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '');
  /**
   * Gruppen-Call (11.12): Beitritts-Allowlist (reine Geräte-Ids), die JEDER
   * Teilnehmer beim join mitschickt. Der Server nimmt sie nur beim ERSTEN
   * Joiner (Call-Erstellung, RAM-only) — so übersteht der Call auch einen
   * Server-Neustart, egal welcher Teilnehmer zuerst re-joint.
   */
  private allowedDeviceIds: string[] | null = null;
  /**
   * 5042: joined a running video call „Nur mit Ton" — no camera of mine, but
   * the others' pictures come: my offers carry a receive-only video line.
   */
  private receiveVideo = false;
  /** 2956: admissions waiting for the server's answer, by request id. */
  private pendingAdmissions = new Map<string, (a: GuestAdmission) => void>();
  private ws: WebSocket | null = null;
  private media = new MediaStreamManager();
  private callbacks: SpaceCallCallbacks;

  // Mesh-Modus
  private meshPeers = new Map<string, MeshPeer>();
  /** 5395: what each encrypt worker told (`encryptWorkerMark`). */
  private encryptWorkerState = new WeakMap<Worker, EncryptWorkerState>();
  /** 6764: the decrypt workers that opened a frame (`frameLayer`). */
  private decryptOpened = new WeakSet<Worker>();
  /** 5382: a line's grace while it stands 'disconnected' (a field, so a test can shorten it). */
  private meshShakyGraceMs = MESH_SHAKY_GRACE_MS;

  // ── SFU-Modus (Aufgabe 529) ────────────────────────────────────────────────
  /** SFU-Verbindung zur Knoten-SFU (nur im SFU-Modus belegt). */
  private livekit: LiveKitManager | null = null;
  /** Im SFU-Modus: pro Teilnehmer der Kamera/Mic-Stream (deviceId→stream). */
  private sfuRemoteStreams = new Map<string, MediaStream>();
  /** Offene SFU-Token-Anfragen (requestId → Promise-Resolver). */
  private sfuTokenWaiters = new Map<string, { resolve: (v: { url: string; token: string }) => void; reject: (e: Error) => void; nodeNoWaits: boolean }>();

  // Signaling-Reconnect (Server-Neustart überleben); the backoff is the machine's.
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** 3799: see LINE_OPEN_TIMEOUT_MS (a field, so a test can shorten it). */
  private lineOpenTimeoutMs = LINE_OPEN_TIMEOUT_MS;

  // E2EE: synth. Channel call:<spaceId> ueber distributeOwnSenderKey
  private e2ee: SpaceCallE2EE | null = null;
  private e2eeUnsubscribe: (() => void) | null = null;
  /** 5657a: the call's frames from the house's node line, and which copy of a frame is taken. */
  private houseCallOff: (() => void) | null = null;
  /** 5659a: the node's question frames (house-call-line.ts). */
  private houseQaOff: (() => void) | null = null;
  /** 5659a: the questions read the node's view (our server's line was down) since its last snapshot. */
  private questionsFromHouse = false;
  /**
   * 6540: our server seated THIS line in the call (its own `space_call_joined`
   * came on it). An open line alone is not a seat: the server drops every
   * question frame of a line that holds no seat (`holdsCallSeat`), so until it
   * seats us the call's questions are the node's.
   */
  private serverSeated = false;
  /** 6540: question frames our server sent on the call's line since the join (diagnostics). */
  private serverQaFrames = 0;
  /**
   * 5661v: the question frames that change the call's questions (a key claim,
   * a question, a vote, …) sent while our server had not seated this line —
   * it dropped them, only the node took them. A node that answers before our
   * server (NestHaus behind the app server, faster than the laptop tunnel)
   * hands its key over first and the question is asked on it alone; once the
   * server seats us its view stands and knew neither. Replayed to the server,
   * in order, when it seats this line (the same sealed text, so the same id).
   */
  private preSeatQa: Record<string, unknown>[] = [];
  /**
   * 5661ad: SFU token requests made before our server seated this line. The
   * house's node may answer the join first, and the call moves to the SFU at
   * once; our server drops the request of a device it has not seated without
   * a word, so it goes with the server's `space_call_joined`.
   */
  private preSeatSfu: { requestId: string; [k: string]: unknown }[] = [];
  private houseDedupe: HouseCallDedupe | null = null;
  /**
   * 6087: why the server (or the house line) said a participant left — its
   * `reason` (disconnected, kicked, call_ended; none = it hung up) and the way
   * the frame came. The „Teilnehmer gegangen" entry names it: safari-mac read
   * kind gone while kind's own watch still saw the call running.
   */
  private leftWhy = new Map<string, string>();
  private noteLeft(frame: any, via: 'server' | 'house', taken = true): void {
    if (frame?.type !== 'space_call_participant_left' || typeof frame.deviceId !== 'string') return;
    const why = `grund=${typeof frame.reason === 'string' && frame.reason ? frame.reason : 'aufgelegt'} über=${via === 'server' ? 'Server' : 'Haus-Leitung'}`;
    // 6093: every leave that reaches this device, taken or dropped as the other way's copy.
    logCallDiag(taken ? LEFT_TAKEN : LEFT_COPY_DROPPED, `von=${frame.deviceId.slice(0, 12)}… ${why}`);
    if (taken) this.leftWhy.set(frame.deviceId, why);
  }
  /**
   * 7007: participants the server took out only because their server line
   * dropped (`disconnected`, or missing from the roster of our own re-join)
   * while sound and picture still flow between us. Taking them out at once
   * closed a line that carried the call, and the end that kept its own never
   * offered a new one until that ran out: about 17 s of silence for a drop of a
   * second. The leave waits here; the re-join throws it away.
   */
  private heldLeaves = new Map<string, { why: string; timer: ReturnType<typeof setTimeout> }>();
  /** 7007: the server's newest word on moderators and guests, for a held leave that comes true later. */
  private rosterNow: { moderatorIds?: unknown; moderatorId?: unknown; guestIds?: unknown } = {};

  /** One frame of the call, from the server's line or the house's. */
  private takeFrame(raw: any): void {
    const frame = this.holdLeaves(this.forMachine(raw));
    if (frame) this.act({ e: 'frame', frame });
  }

  /** The frame as the machine is to see it, null when it is a leave that waits. */
  private holdLeaves(frame: any): any {
    const type = frame?.type;
    if (type !== 'space_call_joined' && type !== 'space_call_participant_joined' && type !== 'space_call_participant_left') return frame;
    const { moderatorIds, moderatorId, guestIds } = frame;
    this.rosterNow = { moderatorIds, moderatorId, guestIds };
    if (type === 'space_call_joined') {
      if (this.state !== 'active' || !Array.isArray(frame.participants)) return frame;
      const there: unknown[] = frame.participants;
      for (const id of [...this.heldLeaves.keys()]) if (there.includes(id)) this.backInCall(id);
      const { participantIds, myDeviceId } = this.machine.read();
      const missing = participantIds.filter((id) => id !== myDeviceId && !there.includes(id));
      for (const id of missing) this.holdLeave(id, 'grund=nicht mehr im Raum beim Wiederbeitritt');
      const held = missing.filter((id) => this.heldLeaves.has(id));
      return this.withHeldGuests(held.length ? { ...frame, participants: [...there, ...held] } : frame);
    }
    const id = frame.deviceId;
    if (typeof id !== 'string') return frame;
    if (type === 'space_call_participant_joined') this.backInCall(id);
    else if (frame.reason === 'disconnected' && this.holdLeave(id, this.leftWhy.get(id) ?? 'grund=disconnected')) return null;
    else this.dropHeldLeave(id);
    return this.withHeldGuests(frame);
  }

  /** Whether this participant's leave waits (from now on, or already). */
  private holdLeave(id: string, why: string): boolean {
    if (this.heldLeaves.has(id)) return true;
    const { participantIds, myDeviceId } = this.machine.read();
    if (this.state !== 'active' || this.shuttingDown || id === myDeviceId || !participantIds.includes(id)) return false;
    if (this.mode === 'sfu' ? !this.sfuRemoteStreams.has(id) : !this.isPeerConnected(id)) return false;
    logCallDiag('Haus-Anruf Teilnehmer ohne Server-Leitung, bleibt', `an=${id.slice(0, 12)}… ${why}`);
    this.heldLeaves.set(id, { why, timer: setTimeout(() => this.letGo(id, 'kam nicht zurück'), HELD_LEAVE_MS) });
    return true;
  }

  private dropHeldLeave(id: string): boolean {
    const held = this.heldLeaves.get(id);
    if (!held) return false;
    clearTimeout(held.timer);
    return this.heldLeaves.delete(id);
  }

  /** A held leave comes true: its line ended too, or the time is up. False when none was held. */
  private letGo(id: string, cause: string): boolean {
    const held = this.heldLeaves.get(id);
    if (!held) return false;
    this.dropHeldLeave(id);
    this.leftWhy.set(id, `${held.why}, ${cause}`);
    this.act({ e: 'frame', frame: this.withHeldGuests({ type: 'space_call_participant_left', spaceId: this.spaceId, deviceId: id, ...this.rosterNow }) });
    return true;
  }

  /** Back on the server: nothing was taken down. Its app may have started anew meanwhile, and this end's line not know it (WebKitGTK). */
  private backInCall(id: string): void {
    if (!this.dropHeldLeave(id)) return;
    this.leftWhy.delete(id);
    logCallDiag('Haus-Anruf Teilnehmer wieder da, Leitung blieb', `an=${id.slice(0, 12)}…`);
    const peer = this.meshPeers.get(id);
    if (peer) void this.checkBackLine(peer);
  }

  private async checkBackLine(peer: MeshPeer): Promise<void> {
    const before = await this.bytesFrom(peer.deviceId);
    if (!before) return; // this browser counts nothing, so it says nothing
    await new Promise((r) => setTimeout(r, BACK_HEARD_MS));
    if (this.meshPeers.get(peer.deviceId) !== peer || !this.isPeerConnected(peer.deviceId)) return;
    if (await this.bytesFrom(peer.deviceId) !== before) return;
    logCallDiag('Haus-Anruf Leitung stumm nach der Rückkehr', `an=${peer.deviceId.slice(0, 12)}…`);
    if (!this.retryLostLine(peer)) this.dropMeshLine(peer);
  }

  /** Every packet counts where the browser says it, the sound's own count where only that is there (WebKitGTK). */
  private async bytesFrom(id: string): Promise<number> {
    const [line, sound] = await Promise.all([this.peerLineBytesIn(id), this.peerAudioBytesReceived(id)]).catch(() => [null, null]);
    return (line?.bytes ?? 0) + (sound ?? 0);
  }

  /** The server names only the guests it seats: a held one stays a guest, its key goes out as a guest's. */
  private withHeldGuests(frame: any): any {
    if (!Array.isArray(frame.guestIds) || !this.heldLeaves.size) return frame;
    const kept = this.machine.read().guestIds.filter((id) => this.heldLeaves.has(id) && !frame.guestIds.includes(id));
    return kept.length ? { ...frame, guestIds: [...frame.guestIds, ...kept] } : frame;
  }

  /** 5658a: the house line coming (back) open re-joins the call there. */
  private houseOpenOff: (() => void) | null = null;
  /** 5658a: the call this device joined over the house line (the machine forgets it before the teardown runs). */
  private houseSeat: { spaceId: string; deviceId: string } | null = null;
  /** 6784: the node's no to the running join, kept until our server's line has answered or failed. */
  private nodeNo: Record<string, unknown> | null = null;
  /** 6784: counts the joins, so a late failure of an ended one touches no later one. */
  private joinRun = 0;

  /**
   * 5658a/6784: does the node's no count now? Our server's word on a join
   * stands, and the node answers before our line is even open: it refused the
   * third person of a call our server would seat (a device without a call cap
   * ticket is taken as cap 2 there). So while the join runs its no only waits;
   * it becomes the reason when our server's line fails (`join`). A running
   * call is not ended by the node having no seat left, only by a block while
   * our server is away. `already_joined` only says the node seats us already.
   */
  private takeNodeNo(frame: Record<string, unknown>): boolean {
    if (frame.error === 'already_joined') return false;
    logCallDiag('Haus-Anruf Nein des Knotens', `${String(frame.error ?? '?')}${typeof frame.cap === 'number' ? ` cap=${frame.cap}` : ''} (${this.state})`);
    if (this.state === 'joining') {
      this.nodeNo = frame;
      return false;
    }
    return frame.error !== 'call_full' && this.ws?.readyState !== WebSocket.OPEN;
  }

  /** 5658a: the pending join's resolve — the node's `space_call_joined` settles it too. */
  private settleJoin: (() => void) | null = null;
  /** 556: the questions of this call, while it runs (only with `onQuestionsChange`). */
  private questions: CallQuestions | null = null;

  // 448bs: versiegelte SDP/ICE-Pakete, die noch nicht entsiegelt werden konnten,
  // weil der Sender-Key des Absenders noch nicht eingetrudelt ist. Sobald ein
  // Key-Wechsel kommt (subscribeKeyChanges → flushPendingSealedSignals), erneut
  // versucht. Begrenzt, damit ein dauerhaft fehlender Key nicht unbegrenzt wächst.
  // 3005j: also when the key we hold does not open it — see `resolveIncoming`.
  // Each entry carries its arrival time; a flush drops what is older than
  // the core's `SEALED_SIGNAL_MAX_AGE_MS`, so a signal no key will ever open dies there.
  private pendingSealedSignals: { msg: any; at: number }[] = [];
  /** 5019: senders whose missing key was already named in the diagnostics. */
  private keyWaitLogged = new Set<string>();

  // ICE candidates that arrive before the peer entry exists (the offer is
  // still being unsealed / the PC built — offer and candidates are sealed and
  // delivered independently). Kept per sender and handed to the peer when it
  // is created; trickle candidates are sent once, a dropped one is gone.
  private earlyIce = new Map<string, RTCIceCandidateInit[]>();
  /** 6800/6818: per device the line that was lost, until one stands again or the person leaves (`retryLostLine`). */
  private lostLines = new Map<string, LostLine>();
  /** 6800: devices whose line did not stand on the own Nest's relay: their next lines in this call take our servers too (`meshConfig`). */
  private nestCarriesNot = new Set<string>();
  // SDP handling per peer runs one after another: an offer, a renegotiation
  // offer and an answer for the same peer must not interleave their awaits.
  private sdpChains = new Map<string, Promise<void>>();

  // 202g: liefert den Eigentums-Nachweis für den Call-WS-auth (Mitglieds-Gate).
  private authProvider: CallAuthProvider | null = null;

  private activeSince: number | null = null;

  // Screen Sharing
  private screenStream: MediaStream | null = null;
  private screenSharing = false;
  private remoteScreenStreams = new Map<string, MediaStream>();

  /** `openWire`: a stand-in for the server's line (scenario `calls.mid-call-media`, two calls in one page). */
  constructor(callbacks: SpaceCallCallbacks, private readonly openWire: () => WebSocket = () => new WebSocket(signalingWsUrl())) {
    this.callbacks = callbacks;
  }

  // ── The machine's view, as the code below reads it ───────────────────────

  private get state(): SpaceCallState { return this.machine.read().state; }
  private get mode(): SpaceCallMode { return this.machine.read().mode; }
  private get spaceId(): string | null { return this.machine.read().spaceId; }
  private get myDeviceId(): string | null { return this.machine.read().myDeviceId; }
  private get shuttingDown(): boolean { return this.machine.read().shuttingDown; }

  // ── Getter ──────────────────────────────────────────────────────────────

  getState(): SpaceCallState { return this.state; }

  /** 6765: when this device's call began to stand (ms), null while none does — see `use-call-elapsed.ts`. */
  getActiveSince(): number | null { return this.activeSince; }
  getMode(): SpaceCallMode { return this.mode; }
  /**
   * 5661d (test devices, `house.node-call` step `sfu`): this call moves to the
   * house's SFU above `n` participants instead of above the node's own
   * threshold (6), so two devices walk the way a big call takes. Set before
   * `join`; the app itself never sets it.
   */
  setSfuAbove(n: number): void { this.sfuAbove = n; }
  private sfuAbove: number | null = null;
  /** A frame as the machine takes it: the call's threshold replaced where {@link setSfuAbove} set one. */
  private forMachine<T>(frame: T): T {
    if (this.sfuAbove === null || (frame as { type?: unknown } | null)?.type !== 'space_call_joined') return frame;
    return { ...frame, sfuThreshold: this.sfuAbove };
  }
  /** 5661d: why the last move to the SFU failed (diagnostics), or null. */
  private sfuError: string | null = null;
  sfuWay(): { mode: SpaceCallMode; available: boolean; error: string | null; tries: number; failed: number } {
    return { mode: this.mode, available: this.machine.read().sfuAvailable, error: this.sfuError, tries: this.sfuTries, failed: this.sfuFailed };
  }
  /** 7089: over the whole call, not per move — a call may go to the SFU, back to the mesh and there again. */
  private sfuTries = 0;
  private sfuFailed = 0;
  /** 7089 (test devices, `house.node-call` step `sfu`): the next try to reach the SFU fails, as when the way there blips. */
  loseNextSfuTry(): void { this.sfuTryLost = true; }
  private sfuTryLost = false;
  /** 5661d: the statistics of `deviceId`'s sound as it arrives over the SFU, or null. */
  async sfuSoundStats(deviceId: string): Promise<RTCStatsReport | null> {
    const named = this.participantNamed(deviceId);
    return (named && await this.livekit?.microphoneStats(named)) || null;
  }
  /** 6802: the same for `deviceId`'s camera. */
  async sfuPictureStats(deviceId: string): Promise<RTCStatsReport | null> {
    const named = this.participantNamed(deviceId);
    return (named && await this.livekit?.cameraStats(named)) || null;
  }
  /** 6873: whether the SFU holds `deviceId`'s microphone (the own without one) muted, null while none is there. */
  sfuMicMuted(deviceId?: string): boolean | null {
    return this.livekit?.microphoneMuted(deviceId === undefined ? undefined : this.participantNamed(deviceId) ?? deviceId) ?? null;
  }
  /** `deviceId` as this call's roster spells it. */
  private participantNamed(deviceId: string): string | undefined {
    const hex = (id: string) => id.replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
    return this.machine.read().participantIds.find((id) => hex(id) === hex(deviceId));
  }
  /** 5661an: the statistics of the whole connection to the SFU, or null. */
  async sfuConnectionStats(): Promise<RTCStatsReport | null> { return (await this.livekit?.connectionStats()) ?? null; }
  getModeratorId(): string | null { return this.machine.read().moderatorId; }
  isModerator(): boolean { return this.machine.read().isModerator; }
  /** 556: the questions of the running call, or null (no call, or no consumer for them). */
  getQuestions(): CallQuestions | null { return this.questions; }
  /** 6540: whose questions the call reads — our server's seat on this line, its question frames, the node's view. */
  questionsWay(): { serverSeated: boolean; serverQaFrames: number; fromHouse: boolean } {
    return { serverSeated: this.serverSeated, serverQaFrames: this.serverQaFrames, fromHouse: this.questionsFromHouse };
  }
  /** 6760f: who the server names in the call — also those no mesh line stands to yet ({@link getParticipants} lacks them). */
  getRoster(): Pick<SpaceCallView, 'participantIds' | 'myDeviceId'> { return this.machine.read(); }
  getGuestIds(): string[] { return this.machine.read().guestIds; }
  isGuest(deviceId: string): boolean { return this.machine.read().guestIds.includes(deviceId); }
  getLocalStream(): MediaStream | null { return this.media.getStream(); }
  isScreenSharing(): boolean { return this.screenSharing; }
  getScreenStream(): MediaStream | null { return this.screenStream; }

  /** Can this device share its screen? (5043: the one door, `screen-capture.ts`.) */
  static isScreenShareSupported(): boolean {
    return isScreenShareSupported();
  }

  /**
   * 5202au: may an account at this level share its screen in a house call?
   * „Nur ab FSK ≥ 16" (card 6 6.25) — the core's rule
   * (`houseCallScreenShareAllowed`, `core/src/cards/house/call_ring.rs`).
   */
  static screenShareAllowedAt(level: number): boolean {
    return houseRoles<boolean>('houseCallScreenShareAllowed', { level: houseText(level) });
  }

  /**
   * 5019: does the mesh line to this participant stand (ICE connected)? Both
   * sides then opened each other's sealed candidates, so each holds the
   * other's call key — the group call's key sender stops repeating there.
   */
  isPeerConnected(deviceId: string): boolean {
    return this.meshPeers.get(deviceId)?.pc.connectionState === 'connected';
  }

  /** 5345: the mesh line's connectionState to this participant, null when none stands. */
  peerLineState(deviceId: string): string | null {
    return this.meshPeers.get(deviceId)?.pc.connectionState ?? null;
  }

  /** 6800: the codec of the sound that comes from this peer („audio/opus"), null while none is named. For the test devices. */
  async peerAudioCodec(deviceId: string): Promise<string | null> {
    const stats = await this.meshPeers.get(deviceId)?.pc.getStats().catch(() => null);
    let id: string | undefined;
    stats?.forEach((r: { type?: string; kind?: string; codecId?: string }) => { if (r.type === 'inbound-rtp' && r.kind === 'audio' && r.codecId) id = r.codecId; });
    return (id && (stats?.get(id) as { mimeType?: string } | undefined)?.mimeType) || null;
  }

  /**
   * 5021: the audio bytes received from this participant so far (its
   * inbound-rtp reports), null without a mesh line or before any audio
   * report — the test mode reads whether they rise.
   */
  async peerAudioBytesReceived(deviceId: string): Promise<number | null> {
    const pc = this.meshPeers.get(deviceId)?.pc;
    if (!pc) return null;
    let bytes = 0, seen = false;
    (await pc.getStats()).forEach((r: { type?: string; kind?: string; bytesReceived?: number }) => {
      if (r.type === 'inbound-rtp' && r.kind === 'audio') { bytes += r.bytesReceived ?? 0; seen = true; }
    });
    return seen ? bytes : null;
  }

  /**
   * 6743: how loud everybody else is since the last look (RMS, 0–1) — the
   * speaking mark's source. Every mesh participant is in the answer, a silent
   * or muted one with 0, and so is one whose engine reports no audio energy.
   */
  async participantAudioLevels(): Promise<Map<string, number>> {
    if (this.mode === 'sfu') return this.livekit?.audioLevels() ?? new Map();
    const levels = new Map<string, number>();
    await Promise.all(Array.from(this.meshPeers.values(), async ({ deviceId, pc, heardBefore }) => {
      let level = 0;
      for (const receiver of pc.getReceivers()) {
        if (receiver.track?.kind !== 'audio') continue;
        try {
          const reports: Record<string, unknown>[] = [];
          (await receiver.getStats()).forEach((r: Record<string, unknown>) => reports.push(r));
          const now = audioEnergyOf(reports);
          if (!now) continue;
          level = Math.max(level, loudnessBetween(heardBefore.get(receiver), now));
          heardBefore.set(receiver, now);
        } catch { /* the line closed while looking */ }
      }
      levels.set(deviceId, level);
    }));
    return levels;
  }

  /**
   * 6764: does the frame layer of the line to this participant really carry
   * frames — `sealed`: every track sent went out through its encrypt worker,
   * `opened`: a frame of every arriving track was opened here. A transform
   * that is set but never sees a frame leaves the media without the layer and
   * looks no different anywhere else. Null: no line, or a pair without it (5133).
   */
  frameLayer(deviceId: string): { sealed: boolean; opened: boolean } | null {
    const peer = this.meshPeers.get(deviceId);
    if (!peer || peer.plainFrames) return null;
    const senders = peer.pc.getSenders().filter((s) => !!s.track);
    const receivers = peer.pc.getTransceivers()
      .filter((t) => (t.currentDirection === 'sendrecv' || t.currentDirection === 'recvonly') && !t.receiver.track.muted)
      .map((t) => t.receiver);
    const stateOf = (s: RTCRtpSender) => { const w = peer.encryptWorkerOf.get(s); return w ? this.encryptWorkerState.get(w) : undefined; };
    return {
      sealed: senders.length > 0 && senders.every((s) => stateOf(s) === 'sent'),
      opened: receivers.length > 0 && receivers.every((r) => { const w = peer.decryptWorkerOf.get(r); return !!w && this.decryptOpened.has(w); }),
    };
  }

  /**
   * 6764: the pictures decoded from this participant so far, per receiving
   * video line that stands (its camera, its screen); null without a mesh line.
   */
  async peerPicturesDecoded(deviceId: string): Promise<number[] | null> {
    const pc = this.meshPeers.get(deviceId)?.pc;
    if (!pc) return null;
    const out: number[] = [];
    (await pc.getStats()).forEach((r: { type?: string; kind?: string; framesDecoded?: number }) => {
      if (r.type === 'inbound-rtp' && r.kind === 'video') out.push(r.framesDecoded ?? 0);
    });
    return out;
  }

  /**
   * 5519: everything the line to this participant received so far (its
   * transports' bytesReceived — every packet, not only audio) and whether it
   * runs direct or over the relay; null without a line or stats. grosseltern
   * had no audio report from freund for 30 s while its line stood connected —
   * this says whether any packet came in at all.
   */
  async peerLineBytesIn(deviceId: string): Promise<{ bytes: number; route: string } | null> {
    const pc = this.meshPeers.get(deviceId)?.pc;
    if (!pc) return null;
    const stats = await readStats(pc);
    if (!stats) return null;
    let bytes = 0;
    for (const r of stats.values()) if (r.type === 'transport' && typeof r.bytesReceived === 'number') bytes += r.bytesReceived;
    const route = selectedRoute(stats);
    return { bytes, route: !route ? 'kein Paar' : routeIsRelayed(route) ? 'Relay' : 'direkt' };
  }

  /**
   * 5155: the audio bytes this device sent to this participant so far (its
   * outbound-rtp reports), null without a mesh line or report — beside
   * `peerAudioBytesReceived` the test mode says which side stays silent.
   */
  async peerAudioBytesSent(deviceId: string): Promise<number | null> {
    const pc = this.meshPeers.get(deviceId)?.pc;
    if (!pc) return null;
    let bytes = 0, seen = false;
    (await pc.getStats()).forEach((r: { type?: string; kind?: string; bytesSent?: number }) => {
      if (r.type === 'outbound-rtp' && r.kind === 'audio') { bytes += r.bytesSent ?? 0; seen = true; }
    });
    return seen ? bytes : null;
  }

  /**
   * 5204: why audio to this participant may stand — short, the telling part
   * first, as only ~15 characters of it survive the cut of the caller's red:
   * the microphone track (`stumm` muted — iOS took it —, `laut` delivering,
   * `aus` disabled — the test devices' rule —, `aus+stumm` both, `ende`
   * ended, `keine` no track), the seconds of audio the
   * microphone gave (`q<s>`, media-source totalSamplesDuration; none read: `q?`),
   * the frame layer (`v<n>` encrypt workers, `ohneFS` without it) and the audio
   * line's direction (`sr` sendrecv, `so`, `ro`, `in`). E.g. „laut q12 v1 sr":
   * the microphone gives sound and nothing leaves — the frame layer drops it.
   * 6028: a line not connected leads with its ICE state and candidate types
   * („ice checking: lokal keine, fern relay 4 | aus q1 ohneFS sr").
   * Content-free. null without a line.
   */
  async peerAudioSendState(deviceId: string): Promise<string | null> {
    const peer = this.meshPeers.get(deviceId);
    if (!peer) return null;
    const dirs: Record<string, string> = { sendrecv: 'sr', sendonly: 'so', recvonly: 'ro', inactive: 'in', stopped: 'st' };
    const lines: string[] = [];
    for (const t of peer.pc.getTransceivers()) {
      const kind = t.sender.track?.kind ?? t.receiver.track?.kind;
      if (kind !== 'audio') continue;
      const s = t.sender.track;
      // `aus` is the test devices' rule (5144: every call starts with the microphone off), so it never hides `stumm`.
      const track = !s ? 'keine' : s.readyState !== 'live' ? 'ende' : s.muted ? (s.enabled ? 'stumm' : 'aus+stumm') : s.enabled ? 'laut' : 'aus';
      // 5395: what this line's encrypt worker did — none attached: no mark.
      const worker = peer.encryptWorkerOf.get(t.sender);
      const mark = worker ? encryptWorkerMark(this.encryptWorkerState.get(worker)) : '';
      lines.push(`${track}|${dirs[t.currentDirection ?? t.direction] ?? '?'}|${mark}`);
    }
    let samples: number | null = null;
    const stats = new Map<string, Record<string, unknown>>();
    try {
      (await peer.pc.getStats()).forEach((r: { id?: string; type?: string; kind?: string; totalSamplesDuration?: number }, key: string) => {
        stats.set(String(r.id ?? key), r as Record<string, unknown>);
        if (r.type === 'media-source' && r.kind === 'audio' && typeof r.totalSamplesDuration === 'number') samples = (samples ?? 0) + r.totalSamplesDuration;
      });
    } catch { /* no stats */ }
    const q = samples === null ? 'q?' : `q${Math.round(samples)}`;
    const frames = peer.plainFrames ? 'ohneFS' : `v${peer.encryptWorkers.length}`;
    // 6028: a line that never connected — which candidates this end had. The
    // caller's own failed line said „lokal relay 4, fern keine" (grosseltern↔kind2,
    // 7.12), and the callee's half of the story stood cut off behind „Leitung …";
    // here it stands first, inside the ~146 characters the cut keeps.
    const state = peer.pc.connectionState;
    const ice = typeof state === 'string' && state !== 'connected'
      ? `ice ${peer.pc.iceConnectionState}: ${candidateTypesText(stats)} | `
      : '';
    if (!lines.length) return `${ice}keine Audio-Zeile ${q} ${frames}`;
    return ice + lines.map((l) => { const [track, dir, mark] = l.split('|'); return `${track} ${q} ${frames}${peer.plainFrames ? '' : mark} ${dir}`; }).join(', ');
  }

  getParticipants(): SpaceCallParticipant[] {
    const v = this.machine.read();
    return this.participantsOf(callParticipantIds({ mode: v.mode, sfuStranded: !!v.sfuStranded, participantIds: v.participantIds, myDeviceId: v.myDeviceId ?? null }));
  }

  /**
   * Im SFU-Modus gibt es keine Mesh-PCs — die Teilnehmer-Liste kommt aus dem
   * Server-Roster (`roster`), die Streams vom LiveKitManager (deviceId =
   * LiveKit-identity). 3278: ebenso ohne SFU und ohne Mesh — alle bleiben
   * sichtbar, ohne Bild. `null`: die Mesh-Peers.
   */
  private participantsOf(roster: string[] | null): SpaceCallParticipant[] {
    if (roster) {
      return roster.map(id => ({
        deviceId: id,
        stream: this.sfuRemoteStreams.get(id) ?? null,
        screenStream: this.remoteScreenStreams.get(id) ?? null,
      }));
    }
    const lines: SpaceCallParticipant[] = Array.from(this.meshPeers.values()).map(p => ({
      deviceId: p.deviceId,
      stream: p.remoteStream.getTracks().length > 0 ? p.remoteStream : null,
      screenStream: this.remoteScreenStreams.get(p.deviceId) ?? null,
      line: this.lineOf(p.deviceId),
    }));
    // 6818: whose line is lost is still in the call.
    const { participantIds } = this.machine.read();
    for (const deviceId of this.lostLines.keys()) {
      if (this.meshPeers.has(deviceId) || !participantIds.includes(deviceId)) continue;
      lines.push({ deviceId, stream: null, screenStream: null, line: this.lineOf(deviceId) });
    }
    return lines;
  }

  private lineOf(deviceId: string): ParticipantLine {
    if (this.isPeerConnected(deviceId)) return 'connected';
    return this.lostLines.get(deviceId)?.unreachable ? 'unreachable' : 'connecting';
  }

  /** Channel-ID fuer den synthetischen Call-Sender-Key (6.24-Verteilung). */
  private callChannelId(): string | null {
    return callChannelOf(this.spaceId);
  }

  // ── 448bs: SDP/ICE versiegeln/entsiegeln ──────────────────────────────────

  /**
   * Versiegelt einen Klartext (SDP oder ICE-Kandidat) mit unserem eigenen Call-
   * Sender-Key. Rückgabe:
   *   - SealedHouseSignal → versiegelt senden.
   *   - null             → der eigene Key fehlt (noch) oder das Versiegeln
   *                        schlug fehl. Fail-closed: der Aufrufer sendet das
   *                        Signal dann NICHT — nie Klartext über den Server,
   *                        SDP/ICE tragen IP/Port (3887: einen Klartext-Weg
   *                        gibt es nicht mehr, `join` verlangt E2EE).
   *                        Praktisch tot: `buildCallE2EE` erzeugt den eigenen
   *                        Key synchron vor dem Join (getOrCreateOwnSenderKey).
   */
  /**
   * 5133: an SDP of ours, sealed — with the mark „no frame layer" where this
   * device's frame transforms do nothing (`frame-e2ee.ts`).
   */
  private sealSdp(sdp: string): Promise<SealedHouseSignal | null> {
    return this.sealOutgoing(this.ownFramesWork ? sdp : markPlainFrames(sdp));
  }

  private async sealOutgoing(plaintext: string): Promise<SealedHouseSignal | null> {
    if (!this.e2ee) return null;
    const ownKey = await this.e2ee.loadOwnKey().catch(() => null);
    if (!ownKey) return null;
    try { return await sealHouseSignal(ownKey, plaintext); }
    catch { return null; }
  }

  /**
   * Entsiegelt ein eingehendes SDP/ICE. Rückgabe:
   *   - { text }      → entsiegelter Klartext.
   *   - 'buffer'      → versiegelt, aber Sender-Key des Absenders fehlt noch →
   *                     der Aufrufer puffert und versucht es beim Key-Wechsel erneut.
   *                     3005j: ebenso, wenn der vorhandene Key es NICHT öffnet —
   *                     beim Wieder-Beitritt überholt das Angebot den rotierten
   *                     (bzw. pro Beitritt frischen) Key des Absenders; verworfen
   *                     kam die Verbindung nie zustande.
   *   - null          → nichts Brauchbares (verwerfen). 3887: ein Klartext-SDP
   *                     kommt gar nicht erst hierher — der Kern weist ihn ab, ein
   *                     vom Server eingeschobener Klartext stuft den Anruf nie herab.
   */
  private async resolveIncoming(fromId: string, sealed: unknown): Promise<{ text: string } | 'buffer' | null> {
    if (!sealed || typeof sealed !== 'object' || !this.e2ee) return null;
    const peerKey = await this.e2ee.loadPeerKey(fromId).catch(() => null);
    if (!peerKey) return 'buffer';
    try { return { text: await openHouseSignal(peerKey, sealed) }; }
    catch { return 'buffer'; } // 3005j: Key veraltet — der neue ist unterwegs
  }

  /** 448bs: einen versiegelten SDP/ICE-Block puffern, bis der Sender-Key da ist. */
  private bufferSealedSignal(msg: any): void {
    // 5019: the sender's call key is missing (or old) here — while it is, no
    // line to it can stand and nothing of it is heard or seen. Once per sender
    // and call into the call diagnostics; short ids only.
    const from = typeof msg?.fromId === 'string' ? msg.fromId : '';
    if (from && !this.keyWaitLogged.has(from)) {
      this.keyWaitLogged.add(from);
      logCallDiag('Haus-Anruf wartet auf Schlüssel', `von=${from.slice(0, 12)}…`);
    }
    this.pendingSealedSignals = sealedSignalBuffer(this.pendingSealedSignals, msg, Date.now()) as { msg: any; at: number }[];
  }

  /** 448bs: gepufferte versiegelte SDP/ICE erneut zustellen (nach Key-Wechsel). */
  private flushPendingSealedSignals(): void {
    if (!this.pendingSealedSignals.length) return;
    const pending = this.pendingSealedSignals;
    this.pendingSealedSignals = [];
    for (const { route, msg } of sealedSignalFlush(pending, Date.now())) {
      if (route === 'sdp') this.queueSdp(msg);
      else void this.handleIce(msg);
    }
  }

  /**
   * 5530fy: a new offer is about to go to `peerId` — an answer or a candidate
   * of theirs that still waits for their key belongs to the line before it.
   * Opened later, that old answer was taken for the new offer's, and the right
   * one came to a line that asked for none any more. An offer of theirs stays.
   */
  private dropSignalsOfOldLine(peerId: string): void {
    const theirs = this.pendingSealedSignals.filter(({ msg }) => msg?.fromId === peerId);
    if (!theirs.length || theirs.some(({ msg }) => msg.sdpType === 'offer')) return;
    this.pendingSealedSignals = this.pendingSealedSignals.filter(({ msg }) => msg?.fromId !== peerId);
  }

  /** Run SDP handling for one peer in arrival order (see `sdpChains`). */
  private queueSdp(msg: any): void {
    const fromId = typeof msg?.fromId === 'string' ? msg.fromId : '';
    this.queueSdpTask(fromId, () => this.handleSdp(msg));
  }

  /** Hand the candidates that arrived before the peer existed to the new peer entry. */
  private takeEarlyIce(peerId: string): RTCIceCandidateInit[] {
    const early = this.earlyIce.get(peerId) ?? [];
    this.earlyIce.delete(peerId);
    return early;
  }


  // ── The machine's commands ────────────────────────────────────────────

  /**
   * Feeds the machine one event and carries out what it says, in its order.
   * `line` holds the open line's join promise, where the event concerns it.
   */
  private act(ev: SpaceCallEvent, line?: LineContext): SpaceCallCommand[] {
    if (!this.callbacks) return []; // destroyed: a roster run may still end after it
    const before = this.state;
    const cmds = this.machine.act(ev);
    let from = before;
    for (const cmd of cmds) {
      switch (cmd.c) {
        case 'state':
          console.log(`[SpaceCallManager] ${from} → ${cmd.state}`);
          logCallDiag('Haus-Anruf state', `${from} → ${cmd.state} (${this.machine.read().mediaType})`);
          from = cmd.state;
          if (cmd.state === 'active') this.activeSince ??= Date.now();
          else if (cmd.state === 'idle') this.activeSince = null;
          this.callbacks.onStateChange(cmd.state);
          break;
        case 'error': this.callbacks.onError(cmd.error); break;
        case 'rejectJoin':
          if (!line?.rejectJoin) break;
          line.rejectJoin(new Error(
            cmd.why === 'timeout' ? `Leitung ging nicht auf (${Math.round(this.lineOpenTimeoutMs / 1000)} s, zwei Versuche)`
              : cmd.why === 'closed' ? `Leitung zu vor dem Beitritt (code ${line.closeCode ?? '?'})`
                : String(line.authError ?? 'auth_failed'),
          ));
          break;
        case 'openLine': this.openLine(cmd.second, cmd.reconnect, line); break;
        case 'reconnecting': this.callbacks.onReconnectingChange?.(cmd.on); break;
        case 'arm': {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          const v = this.machine.read();
          console.log(`[SpaceCallManager] Signaling-Reconnect-Versuch ${v.reconnectAttempt} in ${cmd.ms}ms`);
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.act({ e: 'reconnectTimer' });
          }, cmd.ms);
          break;
        }
        case 'clear':
          if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
          break;
        case 'moderators': this.callbacks.onModeratorsChange(cmd.ids); break;
        case 'guests': this.callbacks.onGuestsChange?.(cmd.ids); break;
        case 'questionsSync': this.questions?.sync(); break;
        case 'rosterKeys': void this.runRoster(cmd.frame, cmd.distribute, cmd.rotate); break;
        case 'peerGone': {
          const peer = this.meshPeers.get(cmd.id);
          if (peer) {
            // 5345: a line closed here leaves no state change behind — say it.
            logCallDiag('Haus-Anruf Teilnehmer gegangen, Leitung zu', `an=${cmd.id.slice(0, 12)}… ${this.leftWhy.get(cmd.id) ?? (cmd.why ? `grund=${cmd.why}` : 'grund=?')}`);
            this.terminatePeerWorkers(peer);
            timedMuxPart('house-pc.close', () => closeLine(peer.pc));
            this.meshPeers.delete(cmd.id);
          }
          this.remoteScreenStreams.delete(cmd.id);
          this.sfuRemoteStreams.delete(cmd.id);
          this.earlyIce.delete(cmd.id);
          this.forgetLostLine(cmd.id);
          this.leftWhy.delete(cmd.id);
          break;
        }
        case 'refreshSfuKeys': void this.refreshSfuKeys(); break;
        case 'refreshMeshKeys': void this.refreshAllPeerKeys(); break;
        case 'participants': this.callbacks.onParticipantsChange(this.participantsOf(cmd.roster)); break;
        case 'switchToSfu': void this.runSwitchToSfu(); break;
        case 'leaveSfu':
          try { this.livekit?.disconnect(); } catch { /* ok */ }
          this.livekit = null;
          this.sfuRemoteStreams.clear();
          // SFU-Remote-Screen-Streams verwerfen — ihre Tracks sind mit dem Disconnect
          // tot; das Mesh fuellt `remoteScreenStreams` bei Bedarf neu. Holt ein
          // laufendes Mesh nur Fehlende nach (3278), bleiben seine Screen-Streams.
          if (cmd.wasSfu) this.remoteScreenStreams.clear();
          break;
        case 'meshKeys': void this.runMeshKeys(cmd.distribute); break;
        case 'stranded':
          if (cmd.on) console.warn('[SpaceCallManager] SFU weg, zu viele fuers Mesh (Teilnehmer:', this.machine.read().participantIds.length, ')');
          this.callbacks.onSfuStrandedChange?.(cmd.on);
          break;
        case 'moveSfu': void this.runMove(); break;
        case 'sdp': this.queueSdp(cmd.frame); break;
        case 'ice': void this.handleIce(cmd.frame); break;
        case 'questions':
          // 5659a: the server's questions again — the node's view is left.
          this.questionsFromHouse = false;
          this.serverQaFrames++;
          this.questions?.handleFrame(cmd.frame as any);
          break;
        case 'kicked':
          console.log('[SpaceCallManager] Gekickt vom Moderator');
          this.callbacks.onKicked();
          break;
        case 'muted': this.handleMutedByModerator(cmd.track); break;
        case 'admission': {
          const settle = this.pendingAdmissions.get(cmd.requestId);
          if (!settle) break;
          this.pendingAdmissions.delete(cmd.requestId);
          settle(cmd.result);
          break;
        }
        case 'sfuToken': {
          const waiter = this.sfuTokenWaiters.get(cmd.requestId);
          if (!waiter) break; // unbekannt / abgelaufen
          this.sfuTokenWaiters.delete(cmd.requestId);
          if (cmd.error !== undefined) waiter.reject(new Error(cmd.error));
          else waiter.resolve({ url: cmd.url!, token: cmd.token! });
          break;
        }
        case 'sendLeave': this.wsSend({ type: 'space_call_leave', spaceId: cmd.spaceId }); break;
        case 'teardown': this.teardown(cmd.mode); break;
        // Carried out by the step that fed the event (join, the roster and mode runs).
        case 'joinIgnored': case 'prepareJoin': case 'meshOffers': case 'sfuTakeover': case 'sfuAbandon': break;
      }
    }
    return cmds;
  }

  // ── Call beitreten ────────────────────────────────────────────────────

  /**
   * Einem Space-Call beitreten.
   * @param spaceId  Space-ID
   * @param deviceId  Eigene Arego-ID
   * @param mediaType  'audio' oder 'video'
   * @param e2ee  Hooks fuer die Sender-Key-Verteilung (synth. Channel call:<spaceId>);
   *              ohne sie kein Beitritt (3887, fail-closed)
   * @param authProvider  202g: liefert den Eigentums-Nachweis für die WS-auth
   *                      (Mitglieds-Gate). Wird pro Socket-Öffnung frisch geholt.
   */
  async join(
    spaceId: string,
    deviceId: string,
    mediaType: CallMediaType,
    e2ee?: SpaceCallE2EE,
    authProvider?: CallAuthProvider,
    opts?: { allowedDeviceIds?: string[]; receiveVideo?: boolean; guestDoor?: HouseDoor },
  ): Promise<void> {
    if (this.state !== 'idle') {
      console.warn('[SpaceCallManager] join ignoriert — State:', this.state);
      return;
    }
    // 3887: a house call without E2EE does not start — its SDP/ICE would have
    // to cross the server in plain text (the IP addresses), and the server no
    // longer passes that on. Unreachable from the callers (both always hand
    // the hooks); `buildCallE2EE` answers undefined only without an identity.
    if (!e2ee) {
      console.warn('[SpaceCallManager] join abgelehnt — ohne E2EE kein Haus-Anruf');
      logCallDiag('Haus-Anruf ohne Schlüssel abgelehnt');
      this.callbacks.onError({ code: 'no_e2ee' });
      return;
    }

    this.e2ee = e2ee;
    this.authProvider = authProvider ?? null;
    this.allowedDeviceIds = opts?.allowedDeviceIds ?? null;
    this.receiveVideo = opts?.receiveVideo === true;
    const run = ++this.joinRun;
    this.sfuTries = 0;
    this.sfuFailed = 0;
    this.nodeNo = null;
    this.act({ e: 'join', spaceId, deviceId, mediaType, e2ee: !!this.e2ee });

    // 5657a: the node's copies of the call frames over the house line (house-call-line.ts);
    // whichever way brings a frame first is taken, the other copy dropped.
    this.houseDedupe = new HouseCallDedupe();
    this.houseCallOff?.();
    this.houseCallOff = onHouseCallFrame(spaceId, deviceId, (frame) => {
      if (this.state === 'idle') return;
      if (frame.type === 'space_call_error' && !this.takeNodeNo(frame)) return;
      // 5530du: until the cut our server says itself when only guests are left in a call it holds.
      if (frame.type === 'space_call_ended' && this.serverSeated && this.ws?.readyState === WebSocket.OPEN) return;
      if (frame.type === 'space_call_joined') this.nodeNo = null;
      // 5530aa: asked beside our server, the node's no leaves the answer to it.
      if (frame.type === 'space_call_sfu_token' && frame.error && this.sfuTokenWaiters.get(String(frame.requestId))?.nodeNoWaits) return;
      if (!this.houseDedupe?.pass('house', frame)) { this.noteLeft(frame, 'house', false); return; }
      this.noteLeft(frame, 'house');
      this.takeFrame(frame);
      if (frame.type === 'space_call_joined') { const s = this.settleJoin; this.settleJoin = null; s?.(); }
    });

    if (this.e2ee) {
      const myChannel = this.callChannelId();
      this.e2eeUnsubscribe = this.e2ee.subscribeKeyChanges((changedChannel) => {
        if (changedChannel != null && changedChannel !== myChannel) return;
        if (this.mode === 'sfu') void this.refreshSfuKeys();
        else void this.refreshAllPeerKeys();
        // 448bs: ein neu eingetroffener Sender-Key kann gepufferte, bisher nicht
        // entsiegelbare SDP/ICE-Pakete jetzt verwertbar machen.
        this.flushPendingSealedSignals();
        // 556: a waiting share of the question key may open with it too.
        this.questions?.onKeysChanged();
      });
    }

    // 556: the questions need the call sender keys (the question key is handed
    // over sealed under them) — no E2EE, no questions.
    const onQuestionsChange = this.callbacks.onQuestionsChange;
    if (onQuestionsChange && this.e2ee) {
      this.questions = new CallQuestions({
        spaceId,
        // 5659a: every question frame both ways — the node keeps the call's questions too.
        send: (frame) => {
          if (!this.serverSeated && PRE_SEAT_QA.has(String((frame as { type?: unknown }).type)) && this.preSeatQa.length < PRE_SEAT_QA_MAX) {
            this.preSeatQa.push(frame as Record<string, unknown>);
          }
          const viaServer = this.wsTrySend(frame);
          const viaHouse = copyCallFrameToHouseLine(spaceId, deviceId, frame as { type?: unknown });
          return viaServer || viaHouse;
        },
        lineOpen: () => this.ws?.readyState === WebSocket.OPEN || houseLineOpen(spaceId),
        e2ee: this.e2ee,
        onChange: onQuestionsChange,
      }, deviceId);
      // 5659a: the node's questions — read while our server's line is down (house-call-line.ts).
      this.questionsFromHouse = false;
      this.serverSeated = false;
      this.serverQaFrames = 0;
      this.preSeatQa = [];
      this.houseQaOff?.();
      this.houseQaOff = onHouseQuestionFrame(spaceId, (frame) => {
        if (this.state === 'idle' || !this.questions) return;
        // 6540: the server's questions stand only once it seated this line.
        const serverOpen = this.ws?.readyState === WebSocket.OPEN && this.serverSeated;
        if (!takeHouseQuestionFrame(frame.type, serverOpen)) return;
        // The first of the node's views since the server's: its whole state, then the changes.
        if (!serverOpen && !this.questionsFromHouse && frame.type !== 'space_call_qa_snapshot') {
          this.questionsFromHouse = true;
          sendOnHouseLine(spaceId, { type: 'space_call_qa_sync', spaceId });
        }
        this.questions.handleFrame(frame);
      });
    }

    try {
      // 1. Media anfordern
      const { cameraProblem } = await this.media.acquire(mediaType);
      this.callbacks.onCameraProblem?.(cameraProblem);
      logCallDiag('Haus-Anruf Mikrofon da');
      this.callbacks.onLocalStream(this.media.getStream());
      this.mic.start(this.media.getStream()?.getAudioTracks()[0]);

      // 5658a: the call on the house's node too — now and whenever its line comes back.
      const stillIn = () => run === this.joinRun && (this.state === 'joining' || this.state === 'active');
      this.houseOpenOff?.();
      this.houseOpenOff = onHouseLineOpen((lineSpace) => {
        if (lineSpace === spaceId && this.state !== 'idle') joinCallOverHouseLine(spaceId, deviceId, stillIn);
      }, { guests: true });
      this.houseSeat = { spaceId, deviceId };
      // 5530du: a guest: the line to the house's node, its door came with the ring.
      if (opts?.guestDoor) openGuestLine(spaceId, deviceId, opts.guestDoor);
      joinCallOverHouseLine(spaceId, deviceId, stillIn);

      // 2. WebSocket zum Signaling-Server oeffnen
      await this.connectSignaling(spaceId);
    } catch (err) {
      // 2943 — left while the permission prompt was open: acquire() already
      // stopped the late tracks and cleanup() ran; no error toast.
      if (err instanceof MediaAcquireCancelledError) return;
      // 6784: this join is over already (left, or its own error said): closing a
      // line that was still opening fails it once more, which is no news.
      if (run !== this.joinRun || this.state === 'idle') return;
      console.error('[SpaceCallManager] join FEHLER:', err);
      logCallDiag('Haus-Anruf beitreten gescheitert', err instanceof Error ? err.message : String(err));
      // 6784: our server is out of reach, so the node's no stands and names the reason.
      const no = this.state === 'joining' ? this.nodeNo : null;
      this.nodeNo = null;
      this.act(no ? { e: 'frame', frame: no } : { e: 'joinFailed' });
    }
  }

  // ── WebSocket Signaling ───────────────────────────────────────────────

  private connectSignaling(spaceId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.settleJoin = resolve;
      this.openSocket(spaceId, resolve, reject);
    });
  }

  /** The machine's `openLine`: the first join's second try, or a reconnect on a fresh line. */
  private openLine(second: boolean, reconnect: boolean, line?: LineContext): void {
    const spaceId = this.spaceId;
    if (!spaceId) return;
    if (reconnect) {
      // Alte Socket-Handler kappen, damit deren close-Event keinen zweiten
      // Reconnect auslöst.
      if (this.ws) {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        try { this.ws.close(); } catch { /* ok */ }
        this.ws = null;
      }
      this.openSocket(spaceId);
      return;
    }
    this.openSocket(spaceId, line?.resolveJoin, line?.rejectJoin, second);
  }

  /**
   * Öffnet eine Signaling-WS und meldet sich an. Wird sowohl beim initialen
   * Beitritt (mit `resolveJoin`/`rejectJoin` für das `join()`-Promise) als auch
   * beim Reconnect (ohne Promise) verwendet.
   *
   * Ablauf: `auth` direkt vor `join` — der Server gated den space-call-Join auf
   * eine authentifizierte WS-Session (sonst Close 4001). `join` wird ERST nach
   * `auth_ok` gesendet: die Eigentums-Prüfung des signierten auth (202g) läuft
   * server-seitig asynchron, ein sofort hinterhergeschicktes `join` könnte die
   * Session-Erstellung überholen und am Gate scheitern. FSK und Teilnehmer-Deckel liest
   * der Server aus der bestehenden Kontodatenbank. Was ein Abbruch, ein Zeitlimit
   * oder ein Schließen bedeutet, entscheidet die Maschine (3687, 3799).
   */
  private openSocket(
    spaceId: string,
    resolveJoin?: (value: void) => void,
    rejectJoin?: (err: Error) => void,
    secondLine = false,
  ) {
    const ws = this.openWire();
    this.ws = ws;
    // 6540: a new line holds no seat until the server's joined comes on it.
    this.serverSeated = false;

    // 3799: a line that neither opens nor fails is dropped after the limit.
    const openTimer = setTimeout(() => {
      if (this.ws !== ws || ws.readyState !== ws.CONNECTING) return;
      const secs = Math.round(this.lineOpenTimeoutMs / 1000);
      logCallDiag('Haus-Anruf Leitung ging nicht auf', `${secs} s${secondLine ? ', zweiter Versuch' : ''}`);
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try { ws.close(); } catch { /* ok */ }
      this.ws = null;
      this.act({ e: 'lineTimeout', secondLine, joinPending: !!rejectJoin }, { resolveJoin, rejectJoin });
    }, this.lineOpenTimeoutMs);

    // 6418: a line that died silently (kind2, WebKitGTK: no close event, no
    // frame in — the leave never came, or the server had dropped the seat while
    // this side still sat in its call). The mux and inbox lines catch such a
    // zombie with the app ping (455); the call's own line now does the same:
    // a ping every LINE_PING_MS, no pong within LINE_PONG_TIMEOUT_MS → the line
    // counts as closed and the machine reconnects and re-joins as on any close.
    let pongDue = 0;
    const liveness = setInterval(() => {
      if (this.ws !== ws || ws.readyState === ws.CLOSING || ws.readyState === ws.CLOSED) { clearInterval(liveness); return; }
      if (ws.readyState !== ws.OPEN) return;
      if (pongDue && Date.now() > pongDue) {
        clearInterval(liveness);
        logCallDiag(CALL_LINE_CLOSED_DIAG, `stumm: kein pong in ${Math.round(LINE_PONG_TIMEOUT_MS / 1000)} s`);
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try { ws.close(); } catch { /* ok */ }
        this.ws = null;
        if (this.shuttingDown) return;
        this.act({ e: 'lineClosed', joinPending: !!rejectJoin }, { resolveJoin, rejectJoin, closeCode: 4800 });
        return;
      }
      if (pongDue) return;
      pongDue = Date.now() + LINE_PONG_TIMEOUT_MS;
      try { ws.send(JSON.stringify({ type: 'ping' })); } catch { /* the close comes */ }
    }, LINE_PING_MS);

    ws.onopen = async () => {
      clearTimeout(openTimer);
      console.log('[SpaceCallManager] WS offen — auth space-call:', spaceId);
      // 202g: Eigentums-Nachweis frisch holen (Zeitstempel ±5 min) und in die
      // auth packen, damit der Server-seitige Mitglieds-Gate die ID als bewiesen
      // akzeptiert. Schlägt das Signieren fehl, melden wir uns unsigniert an.
      logCallDiag('Haus-Anruf Leitung offen');
      let proof: CallAuthProof | null = null;
      try { proof = this.authProvider ? await this.authProvider(ws) : null; } catch { proof = null; }
      if (ws.readyState !== ws.OPEN) return;
      ws.send(JSON.stringify({ type: 'auth', deviceId: this.myDeviceId, ...(proof ?? {}) }));
      logCallDiag('Haus-Anruf Anmeldung gesendet', proof ? 'mit Nachweis' : 'ohne Nachweis');
    };

    ws.onmessage = (ev) => {
      let msg: any;
      try { msg = JSON.parse(ev.data); } catch { return; }
      // 6418: the liveness answer — the line lives, nothing for the machine.
      if (msg?.type === 'pong') { pongDue = 0; return; }
      // 2955bq: the line's nonce — `getLineProof` reads it.
      if (msg?.type === 'auth_challenge') return;

      // 202g: Session steht — jetzt erst dem Call-Raum beitreten.
      if (msg?.type === 'auth_ok') {
        // 1171e: Den mitgelieferten Session-Token ablegen. Ein Gerät hält
        // mehrere WS-Sitzungen (Inbox-Verbindung, dieser Anruf) und der Server
        // gibt seit 1171e allen dieselbe — wer als Erster nach dem Ablauf der
        // alten anmeldet, bringt die neue mit. `auth_ok` einer unbewiesenen
        // Sitzung trägt gar kein Token-Feld — dann bleibt der gespeicherte stehen.
        // 3301 (H2): the line is logged in as the identity this device is in
        // the Haus — a profile's token goes to its own slot, never the page's.
        if (typeof msg.session_token === 'string' && msg.session_token) {
          keepSessionTokenOf(this.myDeviceId, msg.session_token, msg.session_token_ttl_ms);
        }
        logCallDiag('Haus-Anruf angemeldet');
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({
            type: 'join',
            room: `space-call:${spaceId}`,
            ...(this.allowedDeviceIds ? { allowedDeviceIds: this.allowedDeviceIds } : {}),
          }));
        }
        return;
      }
      if (msg?.type === 'auth_error') {
        console.error('[SpaceCallManager] Auth-Fehler:', msg.error);
        this.act({ e: 'authError' }, { resolveJoin, rejectJoin, authError: msg.error ?? 'auth_failed' });
        return;
      }
      if (msg?.type === 'space_call_error') console.error('[SpaceCallManager] Server-Fehler:', msg.error);
      // 5658a: the server seated us — the join is settled even when the node's joined came first.
      if (msg?.type === 'space_call_joined') {
        this.settleJoin = null;
        // 6540: the server's questions from here on.
        if (this.ws === ws && !this.serverSeated) {
          this.serverSeated = true;
          // 5661v: what the server dropped before the seat, now on its own line.
          const replay = this.preSeatQa;
          this.preSeatQa = [];
          for (const f of replay) this.wsTrySend(f);
          const tokens = this.preSeatSfu;
          this.preSeatSfu = [];
          for (const f of tokens) if (this.sfuTokenWaiters.has(f.requestId)) this.wsTrySend(f);
        }
      }
      // 5657a: the house line brought this one first.
      if (msg && this.houseDedupe && !this.houseDedupe.pass('server', msg)) {
        this.noteLeft(msg, 'server', false);
        if (msg.type === 'space_call_joined') {
          resolveJoin?.();
          // 6540: the node's joined came first — the call's question sync went
          // while our server had not seated this line yet (dropped there), and
          // this joined is no news to the call. Ask the server for its questions
          // now, on its own line only.
          if (this.questions && this.ws === ws) this.wsTrySend({ type: 'space_call_qa_sync', spaceId });
        }
        return;
      }

      this.noteLeft(msg, 'server');
      this.takeFrame(msg);
      if (msg?.type === 'space_call_joined') resolveJoin?.();
    };

    ws.onerror = () => {
      clearTimeout(openTimer);
      rejectJoin?.(new Error('WebSocket-Fehler'));
    };

    ws.onclose = (ev) => {
      clearTimeout(openTimer);
      clearInterval(liveness);
      console.log('[SpaceCallManager] WS geschlossen');
      if (this.shuttingDown) return;
      logCallDiag(CALL_LINE_CLOSED_DIAG, `code=${ev.code}${ev.reason ? ` ${ev.reason}` : ''}`);
      // 3687: closed before the server seated us — the join fails (the machine
      // decides); a running call reconnects and re-joins — the mesh runs on
      // without the server, which rebuilds its roster from the re-joins.
      this.act({ e: 'lineClosed', joinPending: !!rejectJoin }, { resolveJoin, rejectJoin, closeCode: ev.code });
    };
  }

  // ── Roster frames: keys, offers, the mode ─────────────────────────────

  /**
   * One roster frame's asynchronous part, in the order the machine set:
   * our key to the others (or rotated after a leave), then the mesh offers
   * it asks for, then the roster settles (participants, the mode).
   */
  private async runRoster(frame: unknown, distribute: string[] | null, rotate: string[] | null): Promise<void> {
    if (distribute && this.e2ee) {
      try { await this.e2ee.distribute(distribute); }
      catch (err) { console.warn('[SpaceCallManager] Sender-Key-Verteilung fehlgeschlagen', err); }
    }
    if (rotate && this.e2ee) {
      try { await this.e2ee.rotateAndDistribute(rotate); }
      catch (err) { console.warn('[SpaceCallManager] Sender-Key-Rotation nach Leave fehlgeschlagen', err); }
    }
    const cmds = this.act({ e: 'rosterKeysOut', frame });
    await this.makeOffers(cmds);
    this.act({ e: 'rosterDone', frame });
  }

  /**
   * The mesh offers a command list asks for: one after another, to peers
   * without a connection. 5530fy: a line that is down counts as none. After our
   * network was away the others have dropped their end, and only this end
   * offers: skipped because its dead line still lay here, nobody ever did.
   */
  private async makeOffers(cmds: SpaceCallCommand[]): Promise<void> {
    for (const cmd of cmds) {
      if (cmd.c !== 'meshOffers') continue;
      for (const peerId of cmd.ids) {
        const held = this.meshPeers.get(peerId);
        if (held && !lineIsDown(held.pc)) continue;
        if (held) await this.rebuildLine(held, 'lag nach der Rückkehr am Boden');
        else await this.createMeshOffer(peerId);
      }
    }
  }

  // ── SFU-Modus: Umschaltung Mesh ↔ SFU (Aufgabe 529) ──────────────────────
  //
  // Wann umgeschaltet wird, entscheidet die Maschine: eine reine Funktion von
  // (sfuAvailable, sfuThreshold, Teilnehmerzahl) — alle Clients rechnen dasselbe
  // Ergebnis aus derselben Server-Teilnehmerliste und schalten darum konsistent.

  /**
   * 3278/3510ex: this call's SFU connection is gone. The machine decides
   * whether to move to the call's next server first.
   */
  private handleSfuLost(livekit: LiveKitManager): void {
    if (this.livekit !== livekit) return;
    this.act({ e: 'sfuLost' });
  }

  /** The machine's `moveSfu`: over to the call's next server, or the SFU is lost for this call. */
  private async runMove(): Promise<void> {
    const old = this.livekit;
    if (!old) { this.act({ e: 'moveResult', ok: false, same: false }); return; }
    const ok = await this.moveSfu(old);
    if (!ok) console.warn('[SpaceCallManager] SFU mitten im Call weg — zurueck aufs Mesh (Teilnehmer:', this.machine.read().participantIds.length, ')');
    this.act({ e: 'moveResult', ok, same: this.livekit === old });
  }

  /** 3510ex: a token for the call's (new) server, connect, keys and tracks over; the old connection goes. `true` on success. */
  private async moveSfu(old: LiveKitManager): Promise<boolean> {
    let next: LiveKitManager | null = null;
    try {
      const { url, token } = await this.requestSfuToken();
      next = await this.newLiveKit();
      await next.connect(url, token, await this.sfuRtcConfig());
      if (this.livekit !== old || this.state !== 'active' || this.shuttingDown) { next.disconnect(); return false; }
      try { old.disconnect(); } catch { /* ok */ }
      this.livekit = next;
      this.sfuRemoteStreams.clear();
      this.remoteScreenStreams.clear();
      await this.refreshSfuKeys();
      const localStream = this.media.getStream();
      if (localStream) await next.publishTracks(localStream);
      if (this.screenSharing && this.screenStream) {
        const screenTrack = this.screenStream.getVideoTracks()[0];
        if (screenTrack) { try { await next.publishScreenTrack(screenTrack); } catch { /* ok */ } }
      }
      console.log('[SpaceCallManager] SFU-Server gewechselt (Teilnehmer:', this.machine.read().participantIds.length, ')');
      this.emitParticipants();
      return true;
    } catch (err) {
      console.warn('[SpaceCallManager] kein anderer SFU-Server', err);
      try { next?.disconnect(); } catch { /* ok */ }
      return false;
    }
  }

  private emitParticipants() {
    if (!this.callbacks) return; // destroyed
    this.callbacks.onParticipantsChange(this.getParticipants());
  }

  /** One LiveKit connection with this call's callbacks (3510ex: also for a move to the next server). */
  private async newLiveKit(): Promise<LiveKitManager> {
    // Die SFU-Bibliothek wird erst hier geholt statt beim App-Start: sie ist
    // das groesste Fremd-Paket der App und wird nur gebraucht, wenn ein
    // Gruppen-Anruf ueber die Schwelle waechst (im Kern). Der
    // Normal-Anruf laeuft im Mesh und fasst sie nie an.
    const { LiveKitManager } = await import('@/app/lib/livekit-manager');
    let made: LiveKitManager | null = null;
    made = new LiveKitManager({
      onStatusChange: (status) => {
        // SFU-Reconnect auf die bestehende „Verbindung wackelt"-Pille mappen.
        if (status === 'reconnecting') this.callbacks.onReconnectingChange?.(true);
        else if (status === 'connected') this.callbacks.onReconnectingChange?.(false);
      },
      onParticipantStream: (identity, stream) => {
        if (stream) this.sfuRemoteStreams.set(identity, stream);
        else this.sfuRemoteStreams.delete(identity);
        this.emitParticipants();
      },
      onParticipantScreenShare: (identity, stream) => {
        if (stream) this.remoteScreenStreams.set(identity, stream);
        else this.remoteScreenStreams.delete(identity);
        this.callbacks.onScreenShareChange(!!stream, identity);
        this.emitParticipants();
      },
      onParticipantLeft: (identity) => {
        this.sfuRemoteStreams.delete(identity);
        this.letGo(identity, 'SFU-Leitung auch zu'); // 7007
        this.emitParticipants();
      },
      onLost: () => { if (made) this.handleSfuLost(made); },
    });
    return made;
  }

  /**
   * Mesh → SFU: Token vom eigenen Knoten holen, LiveKit verbinden, eigenen +
   * bekannte Fremd-Sender-Keys setzen, lokale Tracks publishen, danach das Mesh
   * abreissen. Schlaegt etwas fehl, bleiben wir im Mesh (Fallback).
   */
  private async runSwitchToSfu(): Promise<void> {
    if (!this.ownFramesWork) {
      // 5134: the SFU call's end-to-end layer is the frame transform
      // (livekit-client's E2EE). Here it does nothing (frame-e2ee.ts): this
      // device would publish its voice and picture to the SFU without that
      // layer — the SFU ends SRTP and could read them — and get only frames
      // it cannot open. So it never connects to the SFU: it leaves the call
      // and says why. The mesh (up to the SFU threshold) stays open to it.
      // Out of the running `act` first — this command came from inside one.
      await Promise.resolve();
      logCallDiag('Haus-Anruf: SFU ohne Frame-Schicht abgelehnt', `Teilnehmer=${this.machine.read().participantIds.length}`);
      this.callbacks.onError({ code: FRAMES_UNSUPPORTED_ERROR });
      this.act({ e: 'leave' });
      return;
    }
    // 7089: one try that failed kept this device off the SFU for the whole call,
    // while the others went there: they no longer heard it, nor it them. So it
    // tries again; the mesh stands meanwhile.
    const run = this.joinRun;
    const stillIn = () => run === this.joinRun && this.state === 'active' && !this.shuttingDown;
    const lastStart = Date.now() + SFU_RETRY_WITHIN_MS;
    try {
      for (let tries = 0; ; tries++) {
        this.sfuTries++;
        try {
          await this.joinSfu();
          return;
        } catch (err) {
          const pause = SFU_RETRY_PAUSES_MS[tries];
          this.sfuFailed++;
          this.sfuError = err instanceof Error ? err.message : String(err);
          logCallDiag('Haus-Anruf: SFU nicht erreicht', `Versuch=${tries + 1} ${this.sfuError}`);
          if (pause === undefined || !stillIn() || Date.now() + pause > lastStart) throw err;
          await new Promise((r) => setTimeout(r, pause));
          if (!stillIn()) throw err;
        }
      }
    } catch (err) {
      console.warn('[SpaceCallManager] SFU-Wechsel fehlgeschlagen — bleibe Mesh:', err);
      // Another call by now: its machine is not told of this one's end.
      if (run !== this.joinRun) return;
      // Im Mesh bleiben (3278: die Maschine markiert die SFU als verloren und
      // holt das Mesh nach).
      this.act({ e: 'sfuFailed' });
    } finally {
      // Hat sich das Roster waehrend des Wechsels geaendert, jetzt nachziehen.
      if (run === this.joinRun) this.act({ e: 'sfuSwitchEnd' });
    }
  }

  /** One try of {@link runSwitchToSfu}; throws with its half-built connection taken down. */
  private async joinSfu(): Promise<void> {
    let livekit: LiveKitManager | null = null;
    try {
      if (this.sfuTryLost) {
        this.sfuTryLost = false;
        throw new Error('test: try lost');
      }
      const { url, token } = await this.requestSfuToken();
      livekit = await this.newLiveKit();

      await livekit.connect(url, token, await this.sfuRtcConfig());

      // Wurde der Call waehrend des Token-Holens/Connects beendet, die frisch
      // verbundene SFU sofort wieder trennen — sonst bliebe eine besitzerlose
      // LiveKit-Verbindung offen (Leak).
      if (this.act({ e: 'sfuConnected' }).some((c) => c.c === 'sfuAbandon')) {
        try { livekit.disconnect(); } catch { /* ok */ }
        return;
      }

      // Modus erst NACH erfolgreichem Connect umstellen (die Maschine tat es eben).
      this.livekit = livekit;
      this.remoteScreenStreams.clear(); // evtl. Mesh-Screen-Streams; SFU fuellt neu

      // Eigener + bekannte Fremd-Sender-Keys an LiveKit (per-Teilnehmer-E2EE).
      await this.refreshSfuKeys();

      // Lokale Tracks publishen (derselbe Stream wie im Mesh).
      const localStream = this.media.getStream();
      if (localStream) await livekit.publishTracks(localStream);

      // Eigenen Screen-Share, falls aktiv, in die SFU mitnehmen.
      if (this.screenSharing && this.screenStream) {
        const screenTrack = this.screenStream.getVideoTracks()[0];
        if (screenTrack) { try { await livekit.publishScreenTrack(screenTrack); } catch { /* ok */ } }
      }

      // Mesh abreissen — ab jetzt laeuft Medien ueber die SFU.
      this.teardownMesh();

      console.log('[SpaceCallManager] Modus → SFU (Teilnehmer:', this.machine.read().participantIds.length, ')');
      this.emitParticipants();
      this.callbacks.onSfuJoined?.();
    } catch (err) {
      try { livekit?.disconnect(); } catch { /* ok */ }
      if (this.livekit === livekit) this.livekit = null;
      throw err;
    }
  }

  /**
   * SFU → Mesh, after the machine dropped the SFU connection (`leaveSfu`):
   * our key to the others, then the mesh to them (deterministic initiator
   * rule). 3278: only up to `MESH_PARTICIPANT_CAP` — above it the machine
   * leaves the call standing without media (`stranded`).
   */
  private async runMeshKeys(distribute: string[] | null): Promise<void> {
    let ok = false;
    try {
      if (distribute && this.e2ee) {
        try { await this.e2ee.distribute(distribute); }
        catch (err) { console.warn('[SpaceCallManager] Sender-Key-Verteilung (SFU→Mesh) fehlgeschlagen', err); }
      }
      await this.makeOffers(this.act({ e: 'meshKeysOut' }));
      console.log('[SpaceCallManager] Modus → Mesh (Teilnehmer:', this.machine.read().participantIds.length, ')');
      ok = true;
    } finally {
      this.act({ e: 'meshDone', ok });
    }
  }

  /**
   * Schiebt den eigenen + alle bekannten Fremd-Sender-Keys an die LiveKit-E2EE.
   * Eigener Key unter unserer deviceId (= Verschluesselung), Fremd-Keys unter der
   * jeweiligen deviceId (= Entschluesselung). Idempotent; wird beim Wechsel, bei
   * neuen Teilnehmern und bei jedem Key-Wechsel (subscribeKeyChanges) gerufen.
   */
  private async refreshSfuKeys(): Promise<void> {
    if (this.mode !== 'sfu' || !this.livekit || !this.e2ee || !this.myDeviceId) return;
    const ownKey = await this.e2ee.loadOwnKey().catch(() => null);
    if (ownKey) {
      try { await this.livekit.setParticipantKey(this.myDeviceId, ownKey); } catch { /* ok */ }
    }
    for (const peerId of this.machine.read().participantIds) {
      if (peerId === this.myDeviceId) continue;
      const peerKey = await this.e2ee.loadPeerKey(peerId).catch(() => null);
      if (peerKey) {
        try { await this.livekit.setParticipantKey(peerId, peerKey); } catch { /* ok */ }
      }
    }
  }

  /**
   * SFU-Token beim eigenen Knoten anfragen (ueber den Signaling-Server, der die
   * Anfrage an die Haus-Knoten relayt und die `identity` server-seitig stempelt).
   * Loest mit `{url, token}` oder verwirft bei Absage/Timeout.
   * 5530aa: our server first, it knows which of several servers carries the
   * call; when it says no or does not seat us, the house's node is asked on its
   * own line and answers for its own SFU.
   */
  private async requestSfuToken(): Promise<{ url: string; token: string }> {
    // 3299: the node wants our admission ticket (signed after the ban check,
    // checked offline by the node). Without one the request still goes — the
    // node refuses it, and we stay in the mesh.
    const admission = this.spaceId ? await spaceAdmissionTicket(this.spaceId) : null;
    if (!this.serverSeated) return this.askSfuToken(admission, 'both');
    try { return await this.askSfuToken(admission, 'server'); } catch (no) {
      if (this.state !== 'active' || !this.spaceId || !houseLineOpen(this.spaceId)) throw no;
      return this.askSfuToken(admission, 'node');
    }
  }

  private askSfuToken(admission: Awaited<ReturnType<typeof spaceAdmissionTicket>>, way: 'server' | 'node' | 'both'): Promise<{ url: string; token: string }> {
    return new Promise((resolve, reject) => {
      const requestId = `sfu-${this.myDeviceId ?? 'x'}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        this.sfuTokenWaiters.delete(requestId);
        reject(new Error('SFU-Token Timeout'));
      }, SFU_TOKEN_TIMEOUT_MS);
      this.sfuTokenWaiters.set(requestId, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
        nodeNoWaits: way === 'both',
      });
      const frame = { type: 'space_call_sfu_token_request', spaceId: this.spaceId, requestId, ...(admission ? { admission } : {}) };
      // 5661ad: only our server hands it to the node, and only for a device it has seated.
      const { spaceId } = this;
      const askNode = () => !!spaceId && askSfuTokenOnHouseLine(spaceId, this.myDeviceId, frame);
      if (way === 'node') {
        if (askNode()) return;
        this.sfuTokenWaiters.get(requestId)?.reject(new Error('SFU-Token: no house line'));
        this.sfuTokenWaiters.delete(requestId);
      } else if (this.serverSeated) this.wsSend(frame);
      else {
        this.preSeatSfu.push(frame);
        setTimeout(() => { if (this.sfuTokenWaiters.has(requestId) && !this.serverSeated) askNode(); }, SFU_TOKEN_NODE_AFTER_MS);
      }
    });
  }

  /** Alle Mesh-PCs schliessen + Worker beenden (beim Wechsel auf SFU). */
  private teardownMesh(): void {
    for (const peer of this.meshPeers.values()) {
      this.terminatePeerWorkers(peer);
      try { timedMuxPart('house-pc.close', () => closeLine(peer.pc)); } catch { /* ok */ }
    }
    this.meshPeers.clear();
    this.earlyIce.clear();
    for (const id of [...this.lostLines.keys()]) this.forgetLostLine(id);
    this.nestCarriesNot.clear();
    this.keyWaitLogged.clear();
  }

  // ── Mesh: SDP Handling ────────────────────────────────────────────────

  /**
   * `again` (6800, `rebuildLine`): a line to the Linux app or from it, built
   * anew with everything this device sends now, and room for the pictures the
   * other end sends (`receive`).
   */
  private async createMeshOffer(peerId: string, again?: { receive: number; plain: boolean }) {
    const { config, relay, nest } = await this.meshConfig(peerId);
    this.dropSignalsOfOldLine(peerId);
    const pc = new RTCPeerConnection(config);
    const remoteStream = new MediaStream();

    const meshPeer: MeshPeer = {
      deviceId: peerId,
      pc,
      remoteStream,
      pendingIce: this.takeEarlyIce(peerId),
      encryptWorkers: [],
      decryptWorkers: [],
      spareEncrypt: [],
      spareDecrypt: [],
      encryptWorkerOf: new Map(),
      decryptWorkerOf: new Map(),
      heardBefore: new Map(),
      linuxPictures: new LinuxPictures(),
      laterIce: [],
      rebuilding: !!again,
      receive: again?.receive,
      negotiated: false,
      plainFrames: !this.ownFramesWork || !!again?.plain,
      relayStart: relay,
      directLooked: false,
      offerer: true,
      nestRelay: nest,
    };
    this.meshPeers.set(peerId, meshPeer);

    this.setupMeshPcCallbacks(meshPeer);
    this.lookLineStands(meshPeer, NEW_LINE_STANDS_MS);

    // Lokale Tracks hinzufuegen — each with its frame encryption (6764).
    await this.addLocalTracks(meshPeer);
    const localStream = this.media.getStream();
    // 5042: without a camera of mine the offer would have no video line, and
    // the others' cameras could not come to me.
    if (this.receiveVideo && !localStream?.getVideoTracks().length) {
      await this.loadLineWorkers(meshPeer, 1);
      if ((pc.signalingState as RTCSignalingState) !== 'closed') pc.addTransceiver('video', { direction: 'recvonly' });
      this.armLine(meshPeer);
    }
    if ((pc.signalingState as RTCSignalingState) === 'closed') return; // 6802: no frame worker came (`dropSilentWorker`), or the call ended

    if (again) {
      const own = pc.getTransceivers().filter((t) => t.receiver.track?.kind === 'video').length;
      await this.loadLineWorkers(meshPeer, again.receive - own); // 6813: a line with the frame layer needs them in this turn (`armLine`)
      if ((pc.signalingState as RTCSignalingState) === 'closed') return;
      for (let n = own; n < again.receive; n++) pc.addTransceiver('video', { direction: 'recvonly' });
      this.armLine(meshPeer);
    }

    // Offer erstellen und senden — 448bs: SDP versiegelt, Server sieht keine IP.
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    const sealedSdp = await this.sealSdp(offer.sdp ?? '');
    if (!sealedSdp) {
      // Halb aufgebauten Peer entfernen — ein haengender Eintrag wuerde den
      // Neuaufbau blockieren (handleJoined ueberspringt vorhandene meshPeers).
      console.warn('[SpaceCallManager] Offer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
      logCallDiag('Haus-Anruf Angebot ohne Schlüssel, Leitung verworfen', `an=${peerId.slice(0, 12)}…`);
      this.terminatePeerWorkers(meshPeer);
      try { timedMuxPart('house-pc.close', () => closeLine(pc)); } catch { /* ok */ }
      this.meshPeers.delete(peerId);
      return;
    }
    this.wsSend(houseSdpFrame(this.spaceId, peerId, 'offer', sealedSdp));
  }

  private async handleSdp(msg: any) {
    // N2 P2P step: the frame's shape is read by the core (`p2p-signal.ts`).
    const read = readHouseSignal(msg);
    if (read.type !== 'sdp') return;
    const { fromId, sdpType } = read;

    // 448bs: SDP entsiegeln. Fehlt der Sender-Key des
    // Absenders noch, puffern und beim nächsten Key-Wechsel erneut versuchen.
    const resolved = await this.resolveIncoming(fromId, read.sealed);
    if (resolved === 'buffer') { this.bufferSealedSignal(msg); return; }
    if (!resolved) return;
    // 5133: the peer's frame transforms do nothing — this pair runs without
    // the frame layer. The mark comes inside the sealed SDP; the browser never sees it.
    const peerPlain = hasPlainFramesMark(resolved.text);
    const sdp = peerPlain ? stripPlainFramesMark(resolved.text) : resolved.text;

    if (sdpType === 'offer') {
      // 529: Im stabilen SFU-Modus entstehen ohnehin keine Offers (handleJoined/
      // handleParticipantJoined bauen dann kein Mesh auf). Ein verspaeteter Offer
      // ueber die Wechsel-Grenze baut hoechstens eine halb-offene Mesh-PC, deren
      // Gegenseite die Answer ignoriert — sie laeuft in `failed` und raeumt sich
      // ueber `onconnectionstatechange` selbst ab. Darum KEIN harter Guard hier:
      // beim Herunterstufen (SFU→Mesh) muss der Offer durchkommen, sonst bliebe
      // ein Paar ohne Verbindung haengen (Initiator-Regel verteilt die Offers nur
      // einseitig).

      // Renegotiation (screen share start/stop) on an established peer: answer
      // on the SAME connection. A fresh PC per offer replaced the running one
      // without closing it, and a removed track never reached the other side.
      const existing = this.meshPeers.get(fromId);
      if (this.linuxWebKit && !peerPlain) { await this.offerInstead(fromId, sdp); return; } // 6800
      const plan = sdpOfferPlan(existing ? { signalingState: lineState(existing), hasRemote: !!existing.pc.remoteDescription } : null);
      // 6800: a line with the Linux app is never renegotiated, its other end built it anew (`rebuildLine`).
      // 6813: any other line is built anew when it was lost: another session and another certificate than
      // the one it had, or an offer that meets our own rebuilt one.
      const had = existing?.pc.remoteDescription?.sdp;
      const rebuilt = !!existing && !sameRemoteSession(sdp, had)
        && (existing.plainFrames || peerPlain || existing.rebuilding || (!!had && !sameRemoteCertificate(sdp, had)));
      // Both ends built anew at once: the offer of the larger device id stands (glare as in `renegotiationPlan`),
      // but the Linux app's always does (`offerInstead`).
      if (rebuilt && !(peerPlain && this.ownFramesWork) && existing.rebuilding && existing.pc.signalingState === 'have-local-offer'
        && renegotiationPlan(this.myDeviceId ?? null, fromId, 'have-local-offer') === 'ignore') return;
      if (existing && plan === 'renegotiate' && !rebuilt) {
        if (peerPlain) this.dropFrameLayer(existing);
        try {
          await this.answerRenegotiation(existing, sdp);
          return;
        } catch (err) {
          // Not a renegotiation of THIS connection (the other side started a
          // fresh one, e.g. after its own restart): fall through and replace it.
          console.warn('[SpaceCallManager] Renegotiation fehlgeschlagen — Verbindung wird neu aufgebaut', err);
          const why = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 120) : 'Fehler';
          // 5421: the offer comes from the SAME connection over there (its
          // certificate unchanged) — e.g. its direct-way restart (5286). The
          // running line is kept: replacing it closed a line that carried the
          // call, and the fresh one waited in vain for an answer its other
          // end drops (WebKit pairs red since 5286: „Leitung nicht verbunden (new)").
          // The other end rolls its offer back after its answer time; the line runs on over the relay.
          if (existing.pc.connectionState !== 'closed' && sameRemoteCertificate(sdp, existing.pc.remoteDescription?.sdp)) {
            logCallDiag('Haus-Anruf Nachverhandlung gescheitert, Leitung bleibt', `von=${fromId.slice(0, 12)}… ${why}`);
            await this.backToStable(existing);
            return;
          }
          logCallDiag('Haus-Anruf Nachverhandlung gescheitert', `von=${fromId.slice(0, 12)}… ${why}`);
        }
      }
      // A half-built entry (no remote description yet) is replaced — closed
      // first, and with its callbacks detached, so its later 'failed' cannot
      // delete the new entry.
      if (existing) {
        // 5345: a replaced line leaves no state change behind (its callbacks go first) — say it here.
        logCallDiag('Haus-Anruf Leitung ersetzt', `an=${fromId.slice(0, 12)}… war=${existing.pc.connectionState}/${existing.pc.signalingState} plan=${plan}`);
        // 6818: the other end gave a line up that never stood: this end counts it too, so both know at the same time.
        if (rebuilt && neverStood(existing)) this.countLostLine(existing);
        this.takeLineDown(existing);
      }

      // Incoming Offer — erstelle Answer
      const { config, relay, nest } = await this.meshConfig(fromId);
      const pc = new RTCPeerConnection(config);
      const remoteStream = new MediaStream();

      const meshPeer: MeshPeer = {
        deviceId: fromId,
        pc,
        remoteStream,
        pendingIce: [...(rebuilt ? [...existing.pendingIce, ...existing.laterIce] : []), ...this.takeEarlyIce(fromId)],
        encryptWorkers: [],
        decryptWorkers: [],
        spareEncrypt: [],
        spareDecrypt: [],
        encryptWorkerOf: new Map(),
        decryptWorkerOf: new Map(),
        heardBefore: new Map(),
        linuxPictures: new LinuxPictures(),
        laterIce: [],
        rebuilding: false,
        negotiated: false,
        plainFrames: !this.ownFramesWork || peerPlain,
        relayStart: relay,
        directLooked: false,
        offerer: false,
        nestRelay: nest,
      };
      this.meshPeers.set(fromId, meshPeer);
      this.setupMeshPcCallbacks(meshPeer);
      this.lookLineStands(meshPeer, NEW_LINE_STANDS_MS);

      // Lokale Tracks hinzufuegen — each with its frame encryption (6764).
      // The Linux app is here only for another Linux app (`offerInstead`); its picture goes on below.
      await this.addLocalTracks(meshPeer, !this.linuxWebKit);
      await this.loadLineWorkers(meshPeer, this.newLines(meshPeer, sdp));

      await pc.setRemoteDescription({ type: 'offer', sdp });
      // 6813: another Linux app gets the picture with the answer, but it goes on only now: with it on
      // the line already, WebKitGTK's page stands still for good in the call above.
      if (this.linuxWebKit) await this.addLocalTracks(meshPeer);
      this.armLine(meshPeer);

      // Gepufferte ICE Candidates
      for (const candidate of meshPeer.pendingIce) {
        try { await pc.addIceCandidate(candidate); } catch { /* ok */ }
      }
      meshPeer.pendingIce = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      const sealedSdp = await this.sealSdp(answer.sdp ?? '');
      if (!sealedSdp) {
        console.warn('[SpaceCallManager] Answer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
        logCallDiag('Haus-Anruf Antwort ohne Schlüssel, Leitung verworfen', `an=${fromId.slice(0, 12)}…`);
        this.terminatePeerWorkers(meshPeer);
        try { timedMuxPart('house-pc.close', () => closeLine(pc)); } catch { /* ok */ }
        this.meshPeers.delete(fromId);
        // 5345: the tile of the dropped line goes with it.
        this.emitParticipants();
        return;
      }
      this.wsSend(houseSdpFrame(this.spaceId, fromId, 'answer', sealedSdp));
      this.adoptUnannouncedTracks(meshPeer);
      this.lineNegotiated(meshPeer);

      this.emitParticipants();
    } else if (sdpType === 'answer') {
      const peer = this.meshPeers.get(fromId);
      // An answer only fits an offer of ours that is still open.
      if (!peer || sdpAnswerPlan({ signalingState: lineState(peer) }) !== 'apply') return;
      if (peerPlain) this.dropFrameLayer(peer);

      // 6946: our change is applied only now, together with its answer.
      const held = peer.heldOffer;
      if (held && peer.repeated?.isOne(sdp)) return;
      peer.heldOffer = undefined;
      if (held) (peer.repeated ??= new RepeatedAnswers()).taken(held, sdp);
      if (held) await applyHeldOffer(peer.pc, held, sdp);
      else await peer.pc.setRemoteDescription({ type: 'answer', sdp });
      this.adoptUnannouncedTracks(peer);
      this.lineNegotiated(peer);

      // Gepufferte ICE Candidates
      for (const candidate of peer.pendingIce) {
        try { await peer.pc.addIceCandidate(candidate); } catch { /* ok */ }
      }
      peer.pendingIce = [];
    }
  }

  /**
   * Answer a renegotiation offer on an established peer connection.
   *
   * Glare (both sides offered at once): the side with the smaller device id is
   * "polite" — it drops its own offer, answers, and offers again; the other
   * side keeps its offer and ignores the incoming one. 6946: the dropped offer
   * was never applied, so nothing is rolled back (`sendMeshOffer`).
   */
  private async answerRenegotiation(peer: MeshPeer, sdp: string): Promise<void> {
    const { pc } = peer;
    await this.loadLineWorkers(peer, this.newLines(peer, sdp));
    const plan = renegotiationPlan(this.myDeviceId ?? null, peer.deviceId, lineState(peer));
    if (plan === 'ignore') return;
    const dropped = peer.heldOffer;
    peer.heldOffer = undefined;
    await forgetHeldOffer(pc, dropped);
    // 5286: the other end's direct-way restart may come before this end saw
    // its own secured line — the answer must carry all candidate types.
    this.openMeshPaths(peer);
    await pc.setRemoteDescription({ type: 'offer', sdp });
    this.armLine(peer);
    for (const candidate of peer.pendingIce) {
      try { await pc.addIceCandidate(candidate); } catch { /* ok */ }
    }
    peer.pendingIce = [];
    nameSentStreams(pc, [this.media.getStream(), this.screenStream]);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    const sealedSdp = await this.sealSdp(answer.sdp ?? '');
    if (!sealedSdp) {
      console.warn('[SpaceCallManager] Renegotiation-Answer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
      return;
    }
    this.wsSend(houseSdpFrame(this.spaceId, peer.deviceId, 'answer', sealedSdp));
    this.pruneEndedRemoteScreen(peer);
    this.adoptUnannouncedTracks(peer);
    if (dropped) await this.sendMeshOffer(peer, dropped.options);
  }

  /**
   * 5421: a failed renegotiation may leave the remote offer half taken
   * (`have-remote-offer`) — step back, so the running line stays usable for
   * the next offer. A line that cannot step back stays as it is.
   */
  private async backToStable(peer: MeshPeer): Promise<void> {
    if (peer.pc.signalingState !== 'have-remote-offer') return;
    try { await peer.pc.setRemoteDescription({ type: 'rollback' }); }
    catch { /* stays as it is */ }
  }

  /**
   * After a renegotiation: if the transceiver that carried the peer's screen
   * no longer receives (the sender removed the track), drop the screen view.
   * A removed track does not fire `ended`, so without this the last frame
   * stayed frozen on screen.
   */
  private pruneEndedRemoteScreen(peer: MeshPeer): void {
    const screen = this.remoteScreenStreams.get(peer.deviceId);
    const track = screen?.getVideoTracks()[0];
    if (!track) return;
    const transceiver = peer.pc.getTransceivers().find((t) => t.receiver.track === track);
    const dir = transceiver?.currentDirection;
    const receiving = !!transceiver && (dir === 'sendrecv' || dir === 'recvonly');
    if (receiving) return;
    this.remoteScreenStreams.delete(peer.deviceId);
    this.callbacks.onScreenShareChange(false, peer.deviceId);
    this.emitParticipants();
  }

  // ── 5286: each line relay first, its direct way in the running call ──

  /**
   * A new line's configuration (call-path.ts): relay-only whenever relay
   * credentials are there, so a person who joins hears the others at once
   * over the relay. Only lines that are built now get it — the lines already
   * running in the call are never touched.
   */
  private async meshConfig(peerId: string): Promise<{ config: RTCConfiguration; relay: boolean; nest: boolean }> {
    // 5764a: a house with a node line takes the node's relay (or none, direct
    // only) — never ours; a house without one keeps our relay until the cut.
    // 5586: without a node line, the own Nest's relay when its probe was green.
    const node = await houseRelayFor(this.spaceId);
    const own = node ? null : await callIceServers();
    if (own?.nest && this.nestCarriesNot.has(peerId)) {
      const all = await nestFallbackServers(own.servers);
      // WebKitGTK takes its relay candidate from the first TURN server alone (measured on 2.52.6): ours goes first there.
      own.servers = this.linuxWebKit ? [...all.slice(own.servers.length), ...own.servers] : all;
      own.nest = false;
    }
    const iceServers = node ? node.iceServers : own!.servers;
    const via = node ? node.via : own!.nest ? 'nest' : 'server';
    const start = callStart(iceServers, false, loadRelayStart());
    logCallDiag('Haus-Anruf Leitungsweg beim Start', `an=${peerId.slice(0, 12)}… relay=${via} ${start.why}`);
    return { config: { iceServers, iceTransportPolicy: start.policy }, relay: start.policy === 'relay', nest: !!own?.nest };
  }

  /**
   * 5586: a line on the own Nest's relay gets NEST_CONNECT_MS from its first
   * connectivity check; the end that made the first offer falls back then,
   * the other end only after twice that (so two ends on their Nests never
   * restart at once). Our servers come in and the line restarts ICE once.
   */
  private watchNestLine(meshPeer: MeshPeer): void {
    const { pc, deviceId } = meshPeer;
    pc.addEventListener('iceconnectionstatechange', () => {
      if (!meshPeer.nestRelay || this.meshPeers.get(deviceId) !== meshPeer) return;
      const ice = pc.iceConnectionState;
      if (ice === 'connected' || ice === 'completed') {
        if (meshPeer.nestTimer) clearTimeout(meshPeer.nestTimer);
        meshPeer.nestTimer = undefined;
        return;
      }
      if (ice !== 'checking' || meshPeer.nestTimer) return;
      const wait = meshPeer.offerer ? NEST_CONNECT_MS : 2 * NEST_CONNECT_MS;
      meshPeer.nestTimer = setTimeout(() => {
        meshPeer.nestTimer = undefined;
        if (this.meshPeers.get(deviceId) !== meshPeer || pc.connectionState === 'connected' || pc.connectionState === 'closed') return;
        void this.nestFallbackMesh(meshPeer, wait);
      }, wait);
    }, { signal: lineSignal(pc) });
  }

  private async nestFallbackMesh(meshPeer: MeshPeer, waited: number): Promise<void> {
    if (!meshPeer.nestRelay) return;
    meshPeer.nestRelay = false;
    const { pc, deviceId } = meshPeer;
    if (meshPeer.plainFrames) {
      // 6800: with the Linux app no restart but a new line (`refitLine`):
      // Chromium refuses WebKitGTK's restart offer, and the line never stood.
      logCallDiag('Haus-Anruf Nest-Relay trägt nicht', `an=${deviceId.slice(0, 12)}… steht nach ${waited} ms nicht — neue Leitung mit unseren Servern`);
      this.nestCarriesNot.add(deviceId);
      this.queueSdpTask(deviceId, async () => {
        if (this.meshPeers.get(deviceId) !== meshPeer || lineState(meshPeer) !== 'stable' || pc.connectionState === 'connected') return;
        if (this.mode !== 'mesh' || this.state !== 'active') return;
        await this.rebuildLine(meshPeer, 'Nest-Relay trägt nicht');
      });
      return;
    }
    logCallDiag('Haus-Anruf Nest-Relay trägt nicht', `an=${deviceId.slice(0, 12)}… steht nach ${waited} ms nicht — unsere Server dazu, ICE-Neustart`);
    const servers = await nestFallbackServers(pc.getConfiguration().iceServers ?? []);
    if (this.meshPeers.get(deviceId) !== meshPeer || pc.signalingState === 'closed') return;
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), iceServers: servers });
    } catch (err) {
      logCallDiag('Haus-Anruf Nest-Rückfall nicht gesetzt', `an=${deviceId.slice(0, 12)}… ${String(err).slice(0, 80)}`);
      return;
    }
    this.queueSdpTask(deviceId, async () => {
      if (this.meshPeers.get(deviceId) !== meshPeer || lineState(meshPeer) !== 'stable') return;
      await this.sendMeshOffer(meshPeer, { iceRestart: true });
    });
  }

  /**
   * 5764a: the SFU connection's ICE servers. A house with a node line: the
   * node's relay (its coturn reaches the SFU's public address; LiveKit's own
   * TURN is off), or none at all (`[]`: the SFU's public address directly) —
   * never ours and never what the SFU's answer names. Without a node line:
   * undefined, LiveKit as before.
   */
  private async sfuRtcConfig(): Promise<RTCConfiguration | undefined> {
    const node = await houseRelayFor(this.spaceId);
    if (!node) return undefined;
    logCallDiag('Haus-Anruf SFU-Leitungsweg', `relay=${node.via}`);
    return { iceServers: node.iceServers };
  }

  /** A relay-only line takes all candidate types from now on. Answers whether it does. */
  private openMeshPaths(peer: MeshPeer): boolean {
    if (!peer.relayStart) return true;
    // 5442: this end has no frame layer — it is WebKitGTK (GStreamer webrtcbin).
    // There setConfiguration on a running line rebuilds it: measured on the
    // test app's own WebKitGTK 2.52.6, a connected line's audio stopped for
    // good after setConfiguration({...getConfiguration(), iceTransportPolicy:
    // 'all'}) (its stats began again at 0, then not one byte), and kind2's
    // group calls had no line from 5286 on. The line keeps its configuration
    // and stays on the relay.
    if (!this.ownFramesWork) {
      logCallDiag('Haus-Anruf Direktweg nicht freigegeben', `an=${peer.deviceId.slice(0, 12)}… WebKitGTK baut die Leitung beim Umstellen neu, bleibt auf dem Relay`);
      return false;
    }
    try {
      peer.pc.setConfiguration({ ...peer.pc.getConfiguration(), iceTransportPolicy: 'all' });
      peer.relayStart = false;
      return true;
    } catch (err) {
      logCallDiag('Haus-Anruf Direktweg nicht freigegeben', `an=${peer.deviceId.slice(0, 12)}… ${String(err).slice(0, 80)}`);
      return false;
    }
  }

  /**
   * One line's secured connection stands: both ends open it to all candidate
   * types; the end that made its first offer, if the media runs through the
   * relay, makes one ICE restart on this line alone. The media stays on the
   * relay until a direct pair is writable and then moves over by itself,
   * without a break. Each line does this on its own, so a joiner's lines go
   * direct one by one; no direct way (strict NAT) — the line stays on the relay.
   */
  private async lookForDirectMesh(peer: MeshPeer): Promise<void> {
    if (peer.directLooked || this.meshPeers.get(peer.deviceId) !== peer) return;
    peer.directLooked = true;
    const opened = this.openMeshPaths(peer);
    if (!peer.offerer || !opened) return;
    // 5436: a line without the frame layer has a WebKitGTK end (GStreamer
    // webrtcbin): Apple WebKit refuses its restart offer („SyntaxError: Failed
    // to parse codecs correctly"), and its rollback does not hold — the line
    // went to 'connecting' and carried nothing. Such a line stays on the relay.
    if (peer.plainFrames) {
      logCallDiag('Haus-Anruf Direktweg nicht gesucht', `an=${peer.deviceId.slice(0, 12)}… ohne Frame-Schicht, bleibt auf dem Relay`);
      return;
    }
    const stats = await readStats(peer.pc);
    if (this.meshPeers.get(peer.deviceId) !== peer || !stats) return;
    const route = selectedRoute(stats);
    if (route && !routeIsRelayed(route)) return; // direct already
    logCallDiag('Haus-Anruf Direktweg wird gesucht', `an=${peer.deviceId.slice(0, 12)}… ${routeText(route)}`);
    const restart = async (tries: number): Promise<void> => {
      const { pc } = peer;
      // Read fresh each time: the state changes across the awaits below.
      const state = (): RTCSignalingState => lineState(peer);
      if (this.meshPeers.get(peer.deviceId) !== peer) return;
      if (state() !== 'stable') {
        // 6764: a screen or camera is being added to this line — after its answer.
        if (tries > 0 && state() !== 'closed') setTimeout(() => this.queueSdpTask(peer.deviceId, () => restart(tries - 1)), 1_000);
        return;
      }
      await this.sendMeshOffer(peer, { iceRestart: true, once: true });
      const ours = peer.heldOffer;
      if (!ours) return;
      setTimeout(() => {
        if (this.meshPeers.get(peer.deviceId) !== peer) return;
        // The answer never came: step back, so a later share is not held behind
        // it; the line runs on over the relay.
        if (peer.heldOffer === ours) {
          logCallDiag('Haus-Anruf Direktweg-Antwort kam nicht', `an=${peer.deviceId.slice(0, 12)}… bleibt auf dem Relay`);
          this.dropHeldOffer(peer);
          return;
        }
        void readStats(pc).then((after) => {
          if (!after || this.meshPeers.get(peer.deviceId) !== peer) return;
          logCallDiag('Haus-Anruf Leitungsweg nach Direktweg-Suche', `an=${peer.deviceId.slice(0, 12)}… ${routeText(selectedRoute(after))}`);
        });
      }, MESH_DIRECT_ANSWER_MS);
    };
    this.queueSdpTask(peer.deviceId, () => restart(5));
  }

  /**
   * Create, seal and send a (re)negotiation offer on an established peer.
   *
   * 6889: never over an offer of ours that is still unanswered. The answer to
   * the first was then taken for the second's and the second's dropped: camera
   * off and on again within one round trip left the line `inactive`, the
   * camera on here and no picture over there for the rest of the call.
   *
   * 6946: THE OFFER IS HELD, not applied, until its answer is here. Applied at
   * once it had to be rolled back when both ends changed something within one
   * round trip, and Chromium does not come back from that: both cameras on,
   * `sendrecv` at both ends, and the end that rolled back decoded nothing or
   * sent nothing for the rest of the call. An offer never applied is just
   * forgotten. The other end sees no difference.
   */
  private async sendMeshOffer(peer: MeshPeer, options?: ChangeOptions): Promise<void> {
    if (peer.pc.signalingState === 'closed') return;
    if (lineState(peer) !== 'stable') { this.offerWhenSettled(peer); return; }
    peer.offerDue = false;
    nameSentStreams(peer.pc, [this.media.getStream(), this.screenStream]);
    const offer = await peer.pc.createOffer(options);
    const sealedSdp = await this.sealSdp(offer.sdp ?? '');
    if (!sealedSdp) {
      console.warn('[SpaceCallManager] Renegotiation-Offer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
      return;
    }
    this.holdOffer(peer, await newHeldOffer(peer.pc, offer.sdp ?? '', options));
    this.wsSend(houseSdpFrame(this.spaceId, peer.deviceId, 'offer', sealedSdp));
  }

  /** 6946: our change offer is out: repeated while its answer is missing, then dropped (`holdUntilAnswered`). */
  private holdOffer(peer: MeshPeer, held: HeldOffer): void {
    const to = `an=${peer.deviceId.slice(0, 12)}…`;
    const open = () => this.meshPeers.get(peer.deviceId) === peer && peer.heldOffer === held;
    peer.heldOffer = held;
    holdUntilAnswered(held, MESH_DIRECT_ANSWER_MS, {
      open,
      again: (sdp) => this.queueSdpTask(peer.deviceId, async () => {
        const sealed = open() ? await this.sealSdp(sdp) : null;
        if (!sealed || !open()) return;
        logCallDiag('Haus-Anruf Medien-Wechsel ohne Antwort', `${to} dasselbe Angebot geht noch einmal`);
        this.wsSend(houseSdpFrame(this.spaceId, peer.deviceId, 'offer', sealed));
      }),
      drop: () => {
        logCallDiag('Haus-Anruf Medien-Wechsel ohne Antwort', `${to} Angebot verworfen`);
        this.dropHeldOffer(peer);
      },
    });
  }

  /** 6946: our offer got no answer: it is forgotten, and what waited behind it goes on. */
  private dropHeldOffer(peer: MeshPeer): void {
    const held = peer.heldOffer;
    peer.heldOffer = undefined;
    void forgetHeldOffer(peer.pc, held).catch(() => {}).then(() => peer.settled?.());
  }

  /**
   * 6889: what changed on the line meanwhile is offered once it is settled —
   * one waiter per line, one offer for all changes (1:1: `offerWhenStable`).
   * An answer that never comes does not hold it: the old offer is dropped
   * (never a line's first one, `lookLineStands` watches that).
   */
  private offerWhenSettled(peer: MeshPeer): void {
    if (peer.offerDue) return;
    peer.offerDue = true;
    const { pc } = peer;
    const current = () => this.meshPeers.get(peer.deviceId) === peer;
    const onChange = () => {
      if (lineState(peer) !== 'stable' && pc.signalingState !== 'closed') return;
      pc.removeEventListener('signalingstatechange', onChange);
      peer.settled = undefined;
      this.queueSdpTask(peer.deviceId, async () => {
        if (!current() || !peer.offerDue) return;
        peer.offerDue = false;
        await this.sendMeshOffer(peer);
      });
    };
    pc.addEventListener('signalingstatechange', onChange, { signal: lineSignal(pc) });
    peer.settled = onChange;
  }

  private async handleIce(msg: any) {
    // N2 P2P step: read by the core (`p2p-signal.ts`). Only a sealed candidate
    // is taken — a plain one never was, a plain SDP neither since 3887.
    const read = readHouseSignal(msg);
    if (read.type !== 'ice') return;
    const { fromId } = read;

    // 448bs: ICE-Kandidat entsiegeln; fehlt der Sender-Key des Absenders,
    // puffern und beim Key-Wechsel erneut versuchen.
    const resolved = await this.resolveIncoming(fromId, read.sealed);
    if (resolved === 'buffer') { this.bufferSealedSignal(msg); return; }
    if (!resolved) return;
    let candidate: RTCIceCandidateInit;
    try { candidate = JSON.parse(resolved.text); }
    catch { return; }

    const peer = this.meshPeers.get(fromId);
    if (!peer) {
      // The offer is still on its way (or being built) — keep the candidate
      // for the peer entry instead of dropping it. Bounded per sender and in
      // the number of senders.
      this.earlyIce = new Map(earlyIceAdd([...this.earlyIce], fromId, candidate) as [string, RTCIceCandidateInit[]][]);
      return;
    }

    if (peer.negotiated) holdIce(peer.laterIce, candidate); // 6800, 6813: any line may be built anew
    // 5410: at most 64 held per peer (the core's `iceHold`); a further one pushes out the oldest.
    if (!peer.pc.remoteDescription) {
      holdIce(peer.pendingIce, candidate);
    } else {
      try { await peer.pc.addIceCandidate(candidate); } catch { /* ok */ }
    }
  }

  /**
   * A remote track of a mesh peer goes into its stream (or is its screen) —
   * from `ontrack`, and (5133) from `adoptUnannouncedTracks` where the engine
   * never raised `ontrack` for it.
   */
  private takeRemoteTrack(meshPeer: MeshPeer, track: MediaStreamTrack, receiver: RTCRtpReceiver, streams: readonly Pick<MediaStream, 'id'>[]): void {
    const { deviceId } = meshPeer;

    // 4893: a track that comes again (its line sends again after camera off)
    // is the one we hold — no second worker, no second place.
    if (meshPeer.remoteStream.getTracks().includes(track)) {
      meshPeer.remoteStream = new MediaStream(meshPeer.remoteStream.getTracks());
      this.emitParticipants();
      return;
    }

    // 6764: `ontrack` runs before `setRemoteDescription` answers — a line that
    // is new with this description is armed here, in the turn it was made.
    this.armLine(meshPeer);

    // 4893: the peer's own stream (its microphone's) carries its camera; a
    // video track of another stream is a screen share. Where the stream is
    // not known yet: the old rule — a second video track is the screen.
    if (track.kind === 'audio' && streams[0]) meshPeer.mainStreamId = streams[0].id;
    const existingVideoTracks = meshPeer.remoteStream.getVideoTracks();
    const screen = track.kind === 'video' && (meshPeer.mainStreamId && streams[0]
      ? streams[0].id !== meshPeer.mainStreamId
      : existingVideoTracks.length > 0);
    if (screen) {
      const screenStream = new MediaStream([track]);
      this.remoteScreenStreams.set(deviceId, screenStream);
      track.onended = () => {
        this.remoteScreenStreams.delete(deviceId);
        this.emitParticipants();
      };
      this.emitParticipants();
      return;
    }

    // 6764: one person has one camera. A Linux app on a build before 6800 brings it
    // on a further line when turned on again; the old line's track would stay the shown one.
    if (track.kind === 'video') existingVideoTracks.forEach((old) => meshPeer.remoteStream.removeTrack(old));
    // 4893: the stream of the moment — the first one is replaced on every new track.
    meshPeer.remoteStream.addTrack(track);
    // Neuen Stream erzeugen damit React re-rendert
    meshPeer.remoteStream = new MediaStream(meshPeer.remoteStream.getTracks());
    this.emitParticipants();
  }

  /**
   * 5133: WebKitGTK (the Linux app, GStreamer backend) raises no `ontrack` on
   * the side that ANSWERS — its receiving transceiver appears only after the
   * answer, beside a muted one, and no event names it (measured with the build
   * probe on the Linux app's WebKit: no `ontrack` either way round, the
   * unmuted receiver's track carries the sound). Every other engine announced
   * such a track already. So after each description of a line has been
   * applied, the peer's receivers are looked at for a while: a live, unmuted
   * track the call does not hold yet is taken as if `ontrack` had brought it.
   * A muted one is left: that is a line nothing arrives on (a camera that is off).
   */
  private adoptUnannouncedTracks(meshPeer: MeshPeer): void {
    const until = Date.now() + UNANNOUNCED_TRACK_WATCH_MS;
    const again = () => { if (Date.now() < until) setTimeout(look, UNANNOUNCED_TRACK_LOOK_MS); };
    const look = () => {
      if (this.meshPeers.get(meshPeer.deviceId) !== meshPeer || meshPeer.pc.signalingState === 'closed') return;
      if (this.linuxWebKit) {
        this.adoptLinuxPictures(meshPeer);
        this.adoptLinuxVoice(meshPeer);
        again();
        return;
      }
      const known = new Set([
        ...meshPeer.remoteStream.getTracks(),
        ...(this.remoteScreenStreams.get(meshPeer.deviceId)?.getTracks() ?? []),
      ]);
      for (const transceiver of meshPeer.pc.getTransceivers()) {
        const dir = transceiver.currentDirection;
        if (dir !== 'sendrecv' && dir !== 'recvonly') continue;
        const { receiver } = transceiver;
        const track = receiver.track;
        if (!track || track.readyState !== 'live' || track.muted || known.has(track)) continue;
        logCallDiag('Haus-Anruf Spur ohne Meldung', `von=${meshPeer.deviceId.slice(0, 12)}… art=${track.kind}`);
        this.takeRemoteTrack(meshPeer, track, receiver, []);
        known.add(track);
      }
      again();
    };
    setTimeout(look, UNANNOUNCED_TRACK_LOOK_MS);
  }

  /** 6764: a picture that arrives in the Linux app, which no event names (`LinuxPictures`). */
  private adoptLinuxPictures(meshPeer: MeshPeer): void {
    const { deviceId } = meshPeer;
    meshPeer.linuxPictures.look(meshPeer.pc, {
      came: (track, receiver, streamId, mainStreamId) => {
        if (mainStreamId) meshPeer.mainStreamId = mainStreamId;
        logCallDiag('Haus-Anruf Spur ohne Meldung', `von=${deviceId.slice(0, 12)}… art=video`);
        this.takeRemoteTrack(meshPeer, track, receiver, streamId ? [{ id: streamId }] : []);
      },
      gone: (track) => {
        // The share ended: `pruneEndedRemoteScreen` reads `currentDirection`, which stays `sendrecv` here.
        if (!this.remoteScreenStreams.get(deviceId)?.getTracks().includes(track)) return;
        this.remoteScreenStreams.delete(deviceId);
        this.callbacks.onScreenShareChange(false, deviceId);
        this.emitParticipants();
      },
    });
  }

  /** 6797: the track the voice is heard on in the Linux app; its silent double goes (`linuxVoice`). */
  private adoptLinuxVoice(meshPeer: MeshPeer): void {
    const receiver = linuxVoice(meshPeer.pc)?.receiver;
    if (!receiver || meshPeer.remoteStream.getTracks().includes(receiver.track)) return;
    meshPeer.remoteStream.getAudioTracks().forEach((t) => meshPeer.remoteStream.removeTrack(t));
    logCallDiag('Haus-Anruf Spur ohne Meldung', `von=${meshPeer.deviceId.slice(0, 12)}… art=audio`);
    this.takeRemoteTrack(meshPeer, receiver.track, receiver, []);
  }

  private setupMeshPcCallbacks(meshPeer: MeshPeer) {
    const { pc, remoteStream, deviceId } = meshPeer;
    this.watchNestLine(meshPeer); // 5586

    pc.ontrack = ({ track, receiver, streams }) => {
      console.log(`[SpaceCallManager] Mesh ontrack von ${deviceId}:`, track.kind, track.label);
      logCallDiag('Haus-Anruf Spur da', `von=${deviceId.slice(0, 12)}… art=${track.kind}`);
      if (this.linuxWebKit && track.kind === 'video') return; // 6764: `adoptLinuxPictures` finds the one of its doubles that carries the picture
      this.takeRemoteTrack(meshPeer, track, receiver, streams);
    };

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        // 448bs: ICE-Kandidat versiegeln — er trägt IP/Port, die der Server nicht
        // sehen soll. Fehlt der eigene Key, wird der Kandidat
        // verworfen (fail-closed) statt Klartext gesendet.
        void (async () => {
          const sealedCandidate = await this.sealOutgoing(JSON.stringify(candidate.toJSON()));
          if (!sealedCandidate) {
            console.warn('[SpaceCallManager] ICE-Kandidat nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
            return;
          }
          this.wsSend(houseIceFrame(this.spaceId, deviceId, sealedCandidate));
        })();
      }
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      console.log(`[SpaceCallManager] Mesh PC ${deviceId} connectionState:`, s);
      // 5019: whether the line to each participant stood — the 18.11 calls had
      // everyone signed in and nobody heard anybody, and nothing said why.
      if (s === 'connected' || s === 'failed' || s === 'disconnected') {
        logCallDiag('Haus-Anruf Leitung zu Teilnehmer', `an=${deviceId.slice(0, 12)}… ${s}`);
      }
      // 5286: this line stands (over the relay) — now it looks for its direct way.
      if (s === 'connected') void this.lookForDirectMesh(meshPeer);
      if (s === 'connected') this.forgetLostLine(deviceId);
      if (s === 'connected' || s === 'disconnected') this.emitParticipants(); // 6818: `line`
      if (s === 'connected' && meshPeer.shakyTimer) {
        clearTimeout(meshPeer.shakyTimer);
        meshPeer.shakyTimer = undefined;
        logCallDiag('Haus-Anruf Leitung wieder da', `an=${deviceId.slice(0, 12)}…`);
      }
      // 7007: its server line is gone and now this one: it left.
      if (s === 'disconnected' && this.meshPeers.get(deviceId) === meshPeer && this.letGo(deviceId, 'Leitung auch zu')) return;
      // 5382: 'disconnected' is mostly a short blip (a lost packet, a network
      // switch, a restart's change of path) and recovers by itself. The line is
      // given the 1:1 call's grace before it counts as lost; 'failed' is lost at
      // once. A lost line is built again (`retryLostLine`).
      // Dropped at once, the participant vanished for good from the call
      // although both still stood in it („elternteil fiel vor dem Auflegen aus
      // dem Anruf").
      if (s === 'disconnected' && !meshPeer.shakyTimer) {
        meshPeer.shakyTimer = setTimeout(() => {
          meshPeer.shakyTimer = undefined;
          if (this.meshPeers.get(deviceId) !== meshPeer || pc.connectionState === 'connected') return;
          logCallDiag('Haus-Anruf Leitung kam nicht wieder', `an=${deviceId.slice(0, 12)}… ${pc.connectionState} nach ${Math.round(this.meshShakyGraceMs / 1000)} s`);
          if (!this.retryLostLine(meshPeer)) this.dropMeshLine(meshPeer);
        }, this.meshShakyGraceMs);
      }
      if (s === 'failed') void this.reportAndDropFailedLine(meshPeer);
    };
  }

  /**
   * 6027: a line that failed said only „failed" — the pc was closed at once
   * and with it every word of why (safari-mac↔kind, 7.12: neither side ever
   * connected). Its candidates and pairs go into the trail first, then the
   * line goes. The stats wait at most 1 s.
   */
  private async reportAndDropFailedLine(meshPeer: MeshPeer): Promise<void> {
    const { pc, deviceId } = meshPeer;
    const stats = await Promise.race([
      readStats(pc),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
    ]).catch(() => null);
    logCallDiag(
      ICE_PAIRS_EVENT,
      `Haus-Leitung an=${deviceId.slice(0, 12)}… ${stats ? `${pairTallyText(stats)}; ${candidateTypesText(stats)}` : 'Statistik kam nicht'}; ice=${pc.iceConnectionState} sammeln=${pc.iceGatheringState}`,
    );
    if (!this.retryLostLine(meshPeer)) this.dropMeshLine(meshPeer);
  }

  /**
   * 6813, for the test run (`calls.mid-call-media`): the line to this participant
   * counts as lost, as when its network went. Answers when the new line's offer
   * is out. Not closed here first: WebKitGTK's page stands still for good at the
   * stats of a closed connection.
   */
  async loseLine(deviceId: string): Promise<void> {
    const peer = this.meshPeers.get(deviceId);
    if (!peer) return;
    if (!this.retryLostLine(peer)) this.dropMeshLine(peer);
    await this.sdpChains.get(deviceId);
  }

  /** 5382: this line is lost — its workers and its connection go. Its participant stays while still in the call (6818, `participantsOf`). */
  private dropMeshLine(meshPeer: MeshPeer): void {
    if (meshPeer.shakyTimer) { clearTimeout(meshPeer.shakyTimer); meshPeer.shakyTimer = undefined; }
    // 6491ab: kind's page stood still 10.1 s in here — each piece timed for the page-load measure.
    timedMuxPart('house-workers', () => this.terminatePeerWorkers(meshPeer));
    timedMuxPart('house-pc.close', () => closeLine(meshPeer.pc));
    if (this.meshPeers.get(meshPeer.deviceId) === meshPeer) {
      this.meshPeers.delete(meshPeer.deviceId);
      timedMuxPart('house-participants', () => this.emitParticipants());
    }
  }

  // ── E2EE: Insertable Streams (per-Peer Sender-Key) ────────────────────

  /**
   * THE FRAME LAYER OF A LINE (6764). Every audio and video frame is encrypted
   * once more inside a worker (`e2ee-worker.ts`): with our own call sender key
   * on the way out, opened with the peer's on the way in. Without our key the
   * encrypt worker drops the frames (fail-closed, never plain); the key comes
   * by `refreshAllPeerKeys`. A pair without the layer (5133) gets no workers.
   *
   * THE RULE: a sender and a receiver take their transform in the very turn
   * their transceiver is MADE — after `addTrack`, `addTransceiver` or a remote
   * offer — both of them, also the one that carries nothing yet. Chromium
   * gives a transform set even one task later no frame at all, ever, and says
   * nothing: a sender then sends without the layer, a receiver hands sealed
   * frames to its decoder. Both ends late looked fine (every call's first
   * lines ran without the layer); one end late was the black shared screen and
   * the voice lost with „Kamera an".
   *
   * THE CODEC: a picture sealed as a whole travels only as VP8. WebKit names
   * H264 first, and its H264 packetizer looks for the start codes of the
   * picture's parts: in a sealed one it finds none and sends nothing, without
   * a word (measured on macOS: 45 pictures encoded, 4 packets, 0 received).
   * So `armLine` also leaves VP8 as the line's only video codec, and no byte
   * of a picture has to stay readable (`offerOnlyVp8`).
   *
   * So: `loadLineWorkers` first (it waits), then the change, then `armLine`
   * without an await between. Only `RTCRtpScriptTransform` is used (Chrome,
   * Safari, Firefox), never the old `createEncodedStreams`.
   */
  private async loadLineWorkers(meshPeer: MeshPeer, lines: number): Promise<void> {
    if (!this.hasFrameLayer(meshPeer)) return;
    const missing = (have: Worker[], load: () => Promise<void>) => Array.from({ length: Math.max(0, lines - have.length) }, load);
    await Promise.all([
      ...missing(meshPeer.spareEncrypt, () => this.addSpareEncryptWorker(meshPeer)),
      ...missing(meshPeer.spareDecrypt, () => this.addSpareDecryptWorker(meshPeer)),
    ]);
  }

  private hasFrameLayer(meshPeer: MeshPeer): boolean {
    return typeof RTCRtpScriptTransform !== 'undefined' && !!this.e2ee && !meshPeer.plainFrames;
  }

  /** How many transceivers applying this offer may add. */
  private newLines(meshPeer: MeshPeer, sdp: string): number {
    const known = new Set(meshPeer.pc.getTransceivers().map((t) => t.mid));
    return mediaMids(sdp).filter((mid) => !known.has(mid)).length;
  }

  /** Both transforms on every transceiver that lacks one — in the turn that made it (see `loadLineWorkers`). */
  private armLine(meshPeer: MeshPeer): void {
    if (meshPeer.pc.signalingState === 'closed') return;
    // 6800: VP8 only with the Linux app as well. In an offer with sound and all
    // its video codecs WebKitGTK gives one payload type to two of them, and
    // Chromium refuses the whole offer: no line at all.
    if (meshPeer.plainFrames) meshPeer.pc.getTransceivers().forEach((t) => { if (t.receiver.track?.kind === 'video') offerOnlyVp8(t); });
    if (!this.hasFrameLayer(meshPeer)) return;
    let short = 0;
    for (const transceiver of meshPeer.pc.getTransceivers()) {
      const { sender, receiver } = transceiver;
      if (!sender.transform && receiver.track?.kind === 'video') offerOnlyVp8(transceiver);
      if (!sender.transform) {
        const worker = meshPeer.spareEncrypt.shift();
        if (worker) {
          meshPeer.encryptWorkerOf.set(sender, worker);
          sender.transform = new RTCRtpScriptTransform(worker, { operation: 'encrypt' });
        } else short++;
      }
      if (!receiver.transform) {
        const worker = meshPeer.spareDecrypt.shift();
        if (worker) {
          meshPeer.decryptWorkerOf.set(receiver, worker);
          receiver.transform = new RTCRtpScriptTransform(worker, { operation: 'decrypt' });
        } else short++;
      }
    }
    if (!short) return;
    // Never expected: a line nobody announced. Late helps where the engine takes it.
    logCallDiag('Haus-Anruf Verschlüsselungs-Worker fehlte', `an=${meshPeer.deviceId.slice(0, 12)}… ${short}`);
    void this.loadLineWorkers(meshPeer, short).then(() => { if (meshPeer.spareEncrypt.length || meshPeer.spareDecrypt.length) this.armLine(meshPeer); });
  }

  /** Our tracks onto a new line. */
  private async addLocalTracks(meshPeer: MeshPeer, pictures = true): Promise<void> {
    const { pc } = meshPeer;
    if (typeof RTCRtpScriptTransform === 'undefined') console.warn('[SpaceCallManager] RTCRtpScriptTransform nicht verfuegbar — E2EE inaktiv');
    await this.loadLineWorkers(meshPeer, Math.max(1, this.media.getStream()?.getTracks().length ?? 0));
    const stream = this.media.getStream();
    if (!stream || pc.signalingState === 'closed') return;
    const sent = pc.getSenders().map((s) => s.track);
    // A camera that came while the workers loaded needs one more.
    // 6800: the sound first. WebKit names a stream's picture first, and an offer
    // in that order leaves the sound's track muted for good in the Linux app.
    const tracks = () => [...stream.getAudioTracks(), ...(pictures ? stream.getVideoTracks() : [])].filter((t) => !sent.includes(t));
    await this.loadLineWorkers(meshPeer, tracks().length);
    if ((pc.signalingState as RTCSignalingState) === 'closed') return;
    for (const track of tracks()) pc.addTrack(track, stream);
    // 6800: a line with the Linux app takes nothing on later, so the shared screen goes on it now.
    const screen = this.screenStream?.getVideoTracks()[0];
    if (pictures && meshPeer.plainFrames && this.screenStream && screen?.readyState === 'live') pc.addTrack(screen, this.screenStream);
    this.armLine(meshPeer);
  }

  /**
   * 5705: a worker counts as ready once its handlers stand
   * (`frameWorkerReady`), else the sender stalls at 0 B.
   *
   * 6802: the worker's code is part of this file (`?worker&inline`), never a
   * file of its own: a request for it that stalls and breaks off (freund, first
   * call after a new build) left a line without its frame layer. One that says nothing
   * all the same is replaced (`dropSilentWorker`).
   */
  private async addSpareEncryptWorker(meshPeer: MeshPeer, tries = FRAME_WORKER_TRIES): Promise<void> {
    const worker = new FrameWorker();
    // In the line's list from the start: a key that comes meanwhile, the end of the frame layer and the line's end reach it.
    meshPeer.encryptWorkers.push(worker);
    // 5395: the worker says what its transform did; a worker that fails says so in the call diagnostics.
    worker.onmessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; state?: EncryptWorkerState } | null;
      if (d?.type === 'state' && d.state && this.encryptWorkerState.get(worker) !== 'error') this.encryptWorkerState.set(worker, d.state);
    };
    worker.onerror = (e: ErrorEvent) => {
      this.encryptWorkerState.set(worker, 'error');
      logCallDiag('Haus-Anruf Verschlüsselungs-Worker fehlgeschlagen', `an=${meshPeer.deviceId.slice(0, 12)}… ${(e.message || 'ohne Meldung').slice(0, 80)}`);
    };
    const started = Date.now();
    if (!(await frameWorkerReady(worker))) {
      if (this.encryptWorkerState.get(worker) !== 'error') {
        logCallDiag('Haus-Anruf Verschlüsselungs-Worker nicht bereit', `an=${meshPeer.deviceId.slice(0, 12)}… nach ${Math.round((Date.now() - started) / 1000)} s, ${tries > 1 ? 'neuer Worker' : 'Leitung geschlossen'}`);
      }
      return this.dropSilentWorker(meshPeer, meshPeer.encryptWorkers, worker, tries) ? this.addSpareEncryptWorker(meshPeer, tries - 1) : undefined;
    }
    const ownKey = await this.e2ee?.loadOwnKey().catch(() => null);
    if (!meshPeer.encryptWorkers.includes(worker)) return; // the line ended, the worker with it
    if (ownKey) worker.postMessage({ type: 'setKey', keyData: ownKey });
    meshPeer.spareEncrypt.push(worker);
  }

  /**
   * 6802: a worker that never said `ready` goes; true: another one may take its
   * place. After the last try the line is closed, never run on it: Chromium
   * lets the sound of a transform whose worker died out WITHOUT the frame layer.
   */
  private dropSilentWorker(meshPeer: MeshPeer, workers: Worker[], worker: Worker, tries: number): boolean {
    const at = workers.indexOf(worker);
    if (at < 0) return false; // the line ended meanwhile, its workers with it
    workers.splice(at, 1);
    worker.terminate();
    if (tries > 1) return true;
    // 6813: a new line may still come to stand. This one is closed right here,
    // so whoever is building it stops; its entry stays until the new one takes it.
    if (this.retryLostLine(meshPeer)) {
      this.terminatePeerWorkers(meshPeer);
      try { timedMuxPart('house-pc.close', () => closeLine(meshPeer.pc)); } catch { /* ok */ }
      return false;
    }
    this.takeLineDown(meshPeer);
    this.emitParticipants();
    return false;
  }

  private async addSpareDecryptWorker(meshPeer: MeshPeer, tries = FRAME_WORKER_TRIES): Promise<void> {
    const worker = new FrameWorker();
    meshPeer.decryptWorkers.push(worker);
    worker.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { type?: string; state?: string } | null;
      if (d?.type === 'state' && d.state === 'opened') this.decryptOpened.add(worker);
    });
    const ready = await frameWorkerReady(worker);
    if (!ready) {
      logCallDiag('Haus-Anruf Entschlüsselungs-Worker nicht bereit', `von=${meshPeer.deviceId.slice(0, 12)}…, ${tries > 1 ? 'neuer Worker' : 'Leitung geschlossen'}`);
      return this.dropSilentWorker(meshPeer, meshPeer.decryptWorkers, worker, tries) ? this.addSpareDecryptWorker(meshPeer, tries - 1) : undefined;
    }
    const peerKey = await this.e2ee?.loadPeerKey(meshPeer.deviceId).catch(() => null);
    if (!meshPeer.decryptWorkers.includes(worker)) return; // the line ended, the worker with it
    if (peerKey) worker.postMessage({ type: 'setKey', keyData: peerKey });
    meshPeer.spareDecrypt.push(worker);
  }

  /**
   * Pushed aktualisierte Sender-Keys an alle Worker — wird durch den
   * `subscribeKeyChanges`-Handler getriggert, wenn unser eigener Key oder ein
   * empfangener Key neu/aktualisiert in den Storage wandert.
   */
  private async refreshAllPeerKeys() {
    if (!this.e2ee) return;
    const ownKey = await this.e2ee.loadOwnKey().catch(() => null);
    for (const peer of this.meshPeers.values()) {
      if (ownKey) {
        for (const w of peer.encryptWorkers) {
          w.postMessage({ type: 'setKey', keyData: ownKey });
        }
      }
      const peerKey = await this.e2ee.loadPeerKey(peer.deviceId).catch(() => null);
      if (peerKey) {
        for (const w of peer.decryptWorkers) {
          w.postMessage({ type: 'setKey', keyData: peerKey });
        }
      }
    }
  }

  /**
   * 5133: the peer said its frame transforms do nothing — the frame layer of
   * this pair goes off in both directions. The encrypt workers already on our
   * senders (our offer went out before its answer came) pass the frames on as
   * they are; no transform is set any more (`armLine`),
   * and one already there passes on too.
   */
  private dropFrameLayer(peer: MeshPeer): void {
    if (peer.plainFrames) return;
    peer.plainFrames = true;
    for (const w of [...peer.encryptWorkers, ...peer.decryptWorkers]) w.postMessage({ type: 'plain' });
    logCallDiag('Haus-Anruf: ohne Frame-Schicht', `mit=${peer.deviceId.slice(0, 12)}… (Gegenseite kann sie nicht)`);
  }

  private terminatePeerWorkers(peer: MeshPeer) {
    for (const w of peer.encryptWorkers) w.terminate();
    for (const w of peer.decryptWorkers) w.terminate();
    peer.encryptWorkers = [];
    peer.decryptWorkers = [];
    peer.spareEncrypt = [];
    peer.spareDecrypt = [];
    peer.encryptWorkerOf.clear();
    peer.linuxPictures.end();
    peer.decryptWorkerOf.clear();
  }

  // ── Call verlassen ────────────────────────────────────────────────────

  async leave(): Promise<void> {
    this.act({ e: 'leave' });
  }

  // ── Moderator-Aktionen ────────────────────────────────────────────────

  /** Teilnehmer remote muten (nur Moderator). */
  muteRemote(targetId: string, track: 'audio' | 'video' = 'audio') {
    if (!this.isModerator()) {
      console.warn('[SpaceCallManager] muteRemote — nicht Moderator');
      return;
    }
    this.wsSend({
      type: 'space_call_mute_remote',
      spaceId: this.spaceId,
      targetId,
      track,
    });
  }

  /**
   * 2956: Ask the server for a call-only seat for one person (all his
   * devices) in THIS running house call. Never writes the roster — the seat
   * lives on the call and dies with it. Resolves with the devices that got a
   * seat, or the reason why none did.
   */
  async admitGuest(deviceIds: string[]): Promise<GuestAdmission> {
    const { spaceId } = this;
    if (this.state !== 'active' || !spaceId) return { refused: 'no_answer' };
    const requestId = crypto.randomUUID();
    // 5530du: the house's node seats them too; its door goes out with the ring.
    const door = houseLineDoor(spaceId);
    const onNode = admitGuestOnHouseLine(spaceId, { requestId, deviceIds });
    const server = await this.admitOnServer(spaceId, requestId, deviceIds);
    // Until the cut our server's word stands: its no is a no, the node alone counts only when it does not answer.
    if ('refused' in server && server.refused !== 'no_answer') return server;
    const seats = await onNode;
    if ('refused' in server) {
      if (seats === null) return server;
      return seats.length && door ? { admitted: seats, node: { door, deviceIds: seats } } : { refused: 'not_possible' };
    }
    return seats?.length && door ? { ...server, node: { door, deviceIds: seats } } : server;
  }

  private admitOnServer(spaceId: string, requestId: string, deviceIds: string[]): Promise<GuestAdmission> {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.resolve({ refused: 'no_answer' });
    return new Promise((resolveAdmission) => {
      const timer = setTimeout(() => {
        if (this.pendingAdmissions.delete(requestId)) resolveAdmission({ refused: 'no_answer' });
      }, GUEST_ADMISSION_TIMEOUT_MS);
      this.pendingAdmissions.set(requestId, (a) => { clearTimeout(timer); resolveAdmission(a); });
      this.wsSend({ type: 'space_call_admit_guest', spaceId, requestId, deviceIds });
    });
  }

  /** Teilnehmer kicken (nur Moderator). */
  kick(targetId: string) {
    if (!this.isModerator()) {
      console.warn('[SpaceCallManager] kick — nicht Moderator');
      return;
    }
    this.wsSend({
      type: 'space_call_kick',
      spaceId: this.spaceId,
      targetId,
    });
  }

  // ── Eingehende Moderator-Aktionen ─────────────────────────────────────

  /** The machine's `muted`: the track as the frame named it (`audio` when it named none). */
  private handleMutedByModerator(trackIn: unknown) {
    const track = trackIn as 'audio' | 'video';
    console.log('[SpaceCallManager] Gemutet vom Moderator:', track);

    this.switchTrack(track === 'audio' ? 'audio' : 'video', false);
    this.callbacks.onMutedByModerator(track);
  }

  // ── Media Controls ────────────────────────────────────────────────────

  toggleMic(): boolean {
    // 6831: gone for good the button shows it off — the tap asks for it again.
    if (this.mic.retry()) return this.switchTrack('audio', true);
    return this.switchTrack('audio', !this.media.isMicEnabled());
  }

  toggleCamera(): boolean {
    return this.switchTrack('video', !this.media.isCameraEnabled());
  }

  /** 6873: the own microphone or camera, by the own tap and by a moderator alike — over the SFU its publication goes along. */
  private switchTrack(kind: 'audio' | 'video', on: boolean): boolean {
    const now = this.media.switchTrack(kind, on);
    if (this.mode === 'sfu') void this.livekit?.switchPublication(kind, now).catch(() => {});
    return now;
  }

  /**
   * 4893 (Aras/CEO 4893i) — the own camera on or off while the house call
   * runs, in a voice call as in a video call: voice ↔ video without leaving.
   * On: the camera is asked for and joins the call's stream (peers that join
   * later get it with the stream). Off: the camera is stopped (its light goes
   * out) and leaves the stream; the microphone runs on.
   *
   * SFU: the camera publication comes and goes (the others subscribe or
   * unsubscribe it). Mesh: per peer the camera's video line — the one that
   * carried our camera, else the one the peer's camera came on, else a new
   * one (`addTrack`, with its encrypt worker like the screen share) — takes
   * the camera or is emptied, its direction says whether we send, and the
   * peer gets a renegotiation offer in its SDP order. The peer's picture
   * track goes mute when we stop sending (its tile shows the avatar).
   * Answers whether the camera is now as asked.
   */
  async setCamera(on: boolean): Promise<boolean> {
    if (this.state !== 'active') return false;
    const stream = this.media.getStream();
    if (!stream) return false;
    const old = stream.getVideoTracks()[0] ?? null;
    let track: MediaStreamTrack | null = null;
    this.callbacks.onCameraProblem?.(null);
    try {
      if (on) track = await this.media.cameraOn();
      else this.media.cameraOff();
    } catch (err) {
      if ((err as Error)?.name !== 'MediaAcquireCancelledError') {
        console.warn('[SpaceCallManager] Kamera umschalten fehlgeschlagen:', err);
        logCallDiag('Haus-Anruf: Kamera nicht verfügbar', String(err));
        if (on) this.callbacks.onCameraProblem?.(cameraProblemOf(err));
      }
      return false;
    }
    if (this.state !== 'active') return false;
    try {
      if (this.mode === 'sfu' && this.livekit) {
        if (track) await this.livekit.publishCameraTrack(track);
        else await this.livekit.unpublishCameraTrack();
      } else {
        for (const [, peer] of this.meshPeers) {
          if (peer.pc.signalingState === 'closed') continue;
          if (peer.plainFrames) { this.refitLine(peer); continue; } // 6800
          const tx = this.cameraTransceiver(peer, old);
          if (track) {
            if (tx) {
              await tx.sender.replaceTrack(track);
              tx.sender.setStreams?.(stream);
              tx.direction = 'sendrecv';
            } else {
              // 6764: a line still in its first offer/answer gets the camera when that is through (`lineNegotiated`).
              if (peer.negotiated) this.addTrackToPeer(peer, track, stream);
              continue; // its offer goes with it
            }
          } else if (tx) {
            await tx.sender.replaceTrack(null);
            tx.direction = 'recvonly';
          } else {
            continue;
          }
          this.queueSdpTask(peer.deviceId, () => this.sendMeshOffer(peer));
        }
      }
    } catch (err) {
      console.warn('[SpaceCallManager] Kamera umschalten — Weitergabe fehlgeschlagen:', err);
    }
    logCallDiag(on ? 'Haus-Anruf: Kamera an' : 'Haus-Anruf: Kamera aus', `mode=${this.mode}`);
    this.callbacks.onLocalStream(this.media.getStream());
    return true;
  }

  /**
   * 4893 — a mesh peer's camera line: the one carrying our camera (`own`), else
   * the video line the peer's camera arrives on; never a screen share's line.
   */
  private cameraTransceiver(peer: MeshPeer, own: MediaStreamTrack | null): RTCRtpTransceiver | null {
    const screenOut = this.screenStream?.getVideoTracks()[0] ?? null;
    const screenIn = this.remoteScreenStreams.get(peer.deviceId)?.getVideoTracks()[0] ?? null;
    // 6847: the line our camera is on, also when their screen arrives on it (the
    // browser puts a screen on a line that sends nothing yet) — else „Kamera aus" left our last picture standing.
    const carrying = own && peer.pc.getTransceivers().find((t) => t.sender.track === own && t.currentDirection !== 'stopped');
    if (carrying) return carrying;
    const video = peer.pc.getTransceivers().filter((t) => t.receiver.track?.kind === 'video'
      && t.currentDirection !== 'stopped'
      && !(screenOut && t.sender.track === screenOut)
      && !(screenIn && t.receiver.track === screenIn));
    return video.find((t) => peer.remoteStream.getVideoTracks().includes(t.receiver.track))
      ?? video.find((t) => !t.sender.track && t.mid !== null)
      ?? null;
  }

  /** 5204/6831: the microphone of the running call — taken by the system, fetched again, or gone. */
  private readonly mic = new CallMic({
    media: this.media,
    state: () => this.state,
    swap: (track) => this.swapMic(track),
    changed: (loss) => this.callbacks.onMicLoss?.(loss),
    name: 'Haus-Anruf',
  });

  /** 5204: the fresh microphone on every line of the call. */
  private async swapMic(track: MediaStreamTrack): Promise<void> {
    if (this.mode === 'sfu' && this.livekit) {
      await this.livekit.replaceMicTrack(track).catch(() => {});
    } else {
      for (const [, peer] of this.meshPeers) {
        const tx = peer.pc.getTransceivers().find((t) => (t.sender.track?.kind ?? t.receiver.track?.kind) === 'audio');
        if (tx) await tx.sender.replaceTrack(track).catch(() => {});
      }
    }
    this.callbacks.onLocalStream(this.media.getStream());
  }

  /** 6831: the tracks on the lines to the others (mesh), for the test mode. */
  sentTracks(): (MediaStreamTrack | null)[] { return [...this.meshPeers.values()].flatMap((p) => p.pc.getSenders().map((s) => s.track)); }

  isMicEnabled(): boolean { return this.media.isMicEnabled(); }
  isCameraEnabled(): boolean { return this.media.isCameraEnabled(); }

  async switchCamera(): Promise<void> {
    this.callbacks.onCameraProblem?.(null);
    const old = this.media.getStream()?.getVideoTracks()[0] ?? null;
    let newTrack: MediaStreamTrack;
    try {
      const got = await this.media.switchCamera();
      if (!got) return;
      newTrack = got.track;
      if (got.refused) {
        logCallDiag('Haus-Anruf: Kamera-Wechsel nicht möglich', String(got.refused));
        this.callbacks.onCameraProblem?.(cameraSwitchProblemOf(got.refused));
      }
    } catch (err) {
      if (err instanceof MediaAcquireCancelledError) return;
      // 6964: neither camera came back — off for the others too, and the window says why.
      logCallDiag('Haus-Anruf: Kamera nach dem Wechsel weg', String(err));
      await this.setCamera(false);
      this.callbacks.onCameraProblem?.(cameraProblemOf(err));
      return;
    }

    if (this.mode === 'sfu' && this.livekit) {
      // Im SFU-Modus den Kamera-Track in der LiveKit-Publication tauschen.
      await this.livekit.replaceCameraTrack(newTrack);
    } else {
      // Track bei allen Mesh-Peers ersetzen
      for (const [, peer] of this.meshPeers) {
        // 6964: the camera's own line — the first video sender may carry the shared screen.
        const sender = peer.pc.getSenders().find((s) => old && s.track === old);
        if (sender) await sender.replaceTrack(newTrack);
        else if (peer.negotiated && !peer.plainFrames) this.addTrackToPeer(peer, newTrack, this.media.getStream()!); // the old one was still waiting for its line
      }
    }

    this.callbacks.onLocalStream(this.media.getStream());
  }

  // ── Screen Sharing ────────────────────────────────────────────────────

  /**
   * Screen Sharing starten. Nur ab FSK >= 16, nur im aktiven Call.
   * Screen-Share ist ein separater Video-Track (ersetzt nicht die Kamera).
   */
  async startScreenShare(capture: () => Promise<MediaStream> = openScreenCapture): Promise<void> {
    if (this.state !== 'active') {
      console.warn('[SpaceCallManager] startScreenShare — Call nicht aktiv');
      return;
    }
    if (this.screenSharing) {
      console.warn('[SpaceCallManager] startScreenShare — bereits aktiv');
      return;
    }
    this.callbacks.onScreenProblem?.(null);
    if (capture === openScreenCapture && !SpaceCallManager.isScreenShareSupported()) {
      this.callbacks.onScreenProblem?.('unsupported');
      return;
    }
    // FSK gate here as well, not only in the overlay: other callers start the
    // share directly; the rule („Nur ab FSK ≥ 16") is the core's (5202au).
    // 2943cx: the stricter of the stored level and the last server answer (D8).
    if (!SpaceCallManager.screenShareAllowedAt(loadFskLevel())) {
      console.warn('[SpaceCallManager] startScreenShare — erst ab FSK 16');
      return;
    }

    try {
      this.screenStream = await capture();

      const screenTrack = this.screenStream.getVideoTracks()[0];
      if (!screenTrack) {
        this.screenStream.getTracks().forEach((t) => t.stop());
        this.screenStream = null;
        logCallDiag('Haus-Anruf: Bildschirm teilen nicht möglich', 'keine Bildspur');
        if (this.state === 'active') this.callbacks.onScreenProblem?.('noTrack');
        return;
      }
      // 571 sensors-Sonde: Bildschirm-Freigabe an.
      logDiag('sensors', 'screen share on');

      // Track-Ende erkennen (User klickt "Sharing beenden" im Browser-Dialog)
      screenTrack.onended = () => {
        this.stopScreenShare();
      };

      // 5043 (Aras Q927): leaving the app, switching the tab or minimising no
      // longer ends the share — only „Teilen beenden", the system's stop
      // (`onended` above) or leaving the call.

      // Track verbreiten — im SFU-Modus ueber die SFU publishen, sonst ans Mesh.
      if (this.mode === 'sfu' && this.livekit) {
        await this.livekit.publishScreenTrack(screenTrack);
      } else {
        this.addScreenTrackToMesh(screenTrack);
      }

      // No separate notice to the peers: the server relays no such frame. In
      // mesh mode the renegotiated track itself announces the share (ontrack),
      // in SFU mode the publication does.

      this.screenSharing = true;
      this.callbacks.onScreenShareChange(true, this.myDeviceId!);
      console.log('[SpaceCallManager] Screen Sharing gestartet');
    } catch (err) {
      // User hat Dialog abgebrochen — kein Fehler
      if (isScreenCaptureCancel(err)) {
        console.log('[SpaceCallManager] Screen-Share vom User abgebrochen');
        return;
      }
      console.error('[SpaceCallManager] Screen Sharing Fehler:', err);
      // A capture that did not go out is stopped (no capture indicator left on).
      if (this.screenStream && !this.screenSharing) {
        this.screenStream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
        this.screenStream = null;
      }
      logCallDiag('Haus-Anruf: Bildschirm teilen nicht möglich', screenCaptureErrorText(err));
      if (this.state === 'active') this.callbacks.onScreenProblem?.('failed');
    }
  }

  /** Screen Sharing beenden (`mode`: as the share went out; by default the call's mode now). */
  stopScreenShare(mode: SpaceCallMode = this.mode): void {
    if (!this.screenSharing) return;

    // Screen-Track stoppen
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
      // 571 sensors-Sonde: Bildschirm-Freigabe aus.
      logDiag('sensors', 'screen share off');
    }

    // Track entfernen — SFU-Publication aufloesen bzw. von den Mesh-Peers nehmen
    // (dort mit Renegotiation, damit die Gegenseite das Ende erfährt).
    if (mode === 'sfu' && this.livekit) {
      void this.livekit.unpublishScreenTrack();
    } else {
      this.removeScreenTrackFromMesh();
    }

    this.screenStream = null;
    this.screenSharing = false;
    this.callbacks.onScreenShareChange(false, this.myDeviceId!);
    console.log('[SpaceCallManager] Screen Sharing gestoppt');
  }

  private addScreenTrackToMesh(screenTrack: MediaStreamTrack): void {
    const stream = this.screenStream;
    if (!stream) return;
    for (const [, peer] of this.meshPeers) {
      // 6764: a line still in its first offer/answer gets the screen when that is through (`lineNegotiated`).
      if (peer.plainFrames) this.refitLine(peer); // 6800
      else if (peer.negotiated) this.addTrackToPeer(peer, screenTrack, stream);
    }
  }

  /**
   * A further track (camera, screen) onto a running line, with its frame
   * encryption and the new offer (448bs: sealed). In the peer's SDP order, so
   * nobody else takes the workers loaded for it (6764). Skipped when the
   * track left its stream meanwhile (camera off, sharing stopped).
   */
  private addTrackToPeer(peer: MeshPeer, track: MediaStreamTrack, stream: MediaStream): void {
    const wanted = () => this.meshPeers.get(peer.deviceId) === peer && peer.pc.signalingState !== 'closed'
      && stream.getTracks().includes(track) && track.readyState === 'live'
      && !peer.pc.getSenders().some((s) => s.track === track);
    this.queueSdpTask(peer.deviceId, async () => {
      if (!wanted()) return;
      await this.loadLineWorkers(peer, 1);
      if (!wanted()) return;
      peer.pc.addTrack(track, stream);
      this.armLine(peer);
      await this.sendMeshOffer(peer);
    });
  }

  /**
   * 6764: a line's first offer and answer are through. What this device sends
   * and the line does not carry yet goes onto it now: a screen that was
   * already shared when the other joined (a new line carries only microphone
   * and camera — the joiner never saw it), a camera or screen turned on while
   * the line was being built.
   */
  private lineNegotiated(peer: MeshPeer): void {
    if (peer.negotiated) return;
    peer.negotiated = true;
    const first = !peer.rebuilding; // a rebuilt line is looked at since its offer (`rebuildLine`)
    peer.rebuilding = false;
    if (this.mode !== 'mesh') return;
    if (peer.plainFrames) { // 6800
      if (peer.offerer && first) this.lookLineStands(peer);
      this.refitLine(peer);
      return;
    }
    let unplaced = false;
    for (const stream of [this.media.getStream(), this.screenStream]) {
      const track = stream?.getVideoTracks()[0];
      if (!stream || !track) continue;
      const placed = peer.pc.getTransceivers().find((t) => t.sender.track === track);
      if (!placed) this.addTrackToPeer(peer, track, stream);
      else if (placed.mid === null) unplaced = true;
    }
    // 6813: the offer had no place for a picture this end already put on the line (a camera turned on
    // while the line was lost): an offer of our own names it.
    if (unplaced) this.queueSdpTask(peer.deviceId, async () => {
      if (this.meshPeers.get(peer.deviceId) === peer && peer.pc.signalingState !== 'closed') await this.sendMeshOffer(peer);
    });
  }

  /**
   * 6800: A LINE WITH THE LINUX APP IS BUILT ANEW, NEVER CHANGED.
   *
   * WebKitGTK (GStreamer webrtcbin, measured on 2.52.6 against Chromium) builds
   * a line well and changes a running one badly, each change in its own way: a
   * camera added by the other end got a transport of its own without a way,
   * and some seconds later the whole line failed (the app lost the person); an
   * answer named codecs, header extensions or a DTLS role Chromium refuses; a
   * picture line that went off and on again ended all receiving, one taken off
   * all sending. So where either end is the Linux app, a camera or screen that
   * comes or goes takes the line down and builds a fresh one that carries
   * everything from its first offer on. The sound of this one pair pauses for
   * that moment; the call and all other lines run on.
   *
   * Only when the line does not carry what this device sends, and only after
   * its first offer and answer (`lineNegotiated` looks again then).
   */
  private refitLine(peer: MeshPeer): void {
    this.queueSdpTask(peer.deviceId, async () => {
      if (!peer.negotiated || this.mode !== 'mesh' || this.state !== 'active' || this.meshPeers.get(peer.deviceId) !== peer) return;
      if (this.carriesOurPictures(peer)) return;
      await this.rebuildLine(peer);
    });
  }

  /**
   * Exactly the pictures this device sends now are on this peer's line. The end
   * that made the offer put them all in; the one that answered had only the
   * places the offer named, so there each must have come through. 6847: a line
   * the offer had no place for has no `mid`; WebKitGTK calls it `sendrecv` all the same.
   */
  private carriesOurPictures(peer: MeshPeer): boolean {
    const wanted = [this.media.getStream(), this.screenStream]
      .map((stream) => stream?.getVideoTracks()[0])
      .filter((track) => track?.readyState === 'live');
    const sent = peer.pc.getTransceivers()
      .filter((t) => t.sender.track?.kind === 'video' && (peer.offerer || (t.mid !== null && /send/.test(t.currentDirection ?? ''))))
      .map((t) => t.sender.track);
    return wanted.length === sent.length && wanted.every((track) => sent.includes(track ?? null));
  }

  private async rebuildLine(peer: MeshPeer, why = 'Bild wechselt'): Promise<void> {
    const again = this.nextLine(peer);
    this.takeLineDown(peer);
    await this.buildLineAgain(peer.deviceId, again, why);
  }

  /** What the line after this one needs to know of it. */
  private nextLine(peer: MeshPeer): LostLine['again'] {
    const had = peer.pc.remoteDescription?.sdp;
    return { receive: had ? picturesSent(had) : peer.receive ?? 0, plain: peer.plainFrames };
  }

  private async buildLineAgain(deviceId: string, again: LostLine['again'], why: string): Promise<void> {
    logCallDiag('Haus-Anruf Leitung neu gebaut', `an=${deviceId.slice(0, 12)}… ${why}${again.plain ? ', Linux-App dabei' : ''}`);
    await this.createMeshOffer(deviceId, again);
    this.emitParticipants();
    const fresh = this.meshPeers.get(deviceId);
    if (fresh?.rebuilding) this.lookLineStands(fresh);
    if (!fresh && this.lostLines.has(deviceId)) this.tryLineLater(deviceId); // our key was missing, no offer went out
  }

  /**
   * 6800: THE LINUX APP NEVER ANSWERS ANOTHER ENGINE, it offers. WebKitGTK
   * (2.52.6) has its Opus sender fixed on payload number 96 before it reads an
   * offer, and Chromium's Opus is 111: the two do not match. It then answers
   * with PCMU (telephone quality), or, when only Opus is left to it, receives
   * on a second line and sends no voice at all; a picture of its own is
   * refused by Chromium in an answer. Its own offers carry all of it. So the
   * other end's offer only says that a line is wanted and how many pictures
   * come, and the other end takes ours in its place.
   */
  private async offerInstead(deviceId: string, sdp: string): Promise<void> {
    const existing = this.meshPeers.get(deviceId);
    // Both offered at once: ours stands and the other end takes it. A second one would get the answer to the first.
    // Room for a picture it lacks: the other end asks again (`lineNegotiated`).
    if (existing?.pc.signalingState === 'have-local-offer') return;
    if (existing && neverStood(existing)) this.countLostLine(existing); // 6818
    if (existing) this.takeLineDown(existing);
    this.takeEarlyIce(deviceId); // they belong to the offer nobody answers
    logCallDiag('Haus-Anruf Linux-App bietet selbst an', `an=${deviceId.slice(0, 12)}…`);
    await this.createMeshOffer(deviceId, { receive: picturesSent(sdp), plain: true });
    this.emitParticipants();
    const fresh = this.meshPeers.get(deviceId);
    if (fresh) this.lookLineStands(fresh);
    else if (this.lostLines.has(deviceId)) this.tryLineLater(deviceId);
  }

  /** 6800/6818: a line that does not stand after this time is built again — one that got no relay address, or no answer, never fails by itself, it hangs. */
  private lookLineStands(peer: MeshPeer, within = REBUILT_LINE_STANDS_MS): void {
    const { deviceId } = peer;
    const looked = new WeakRef(peer); // 6824: a line that ended before is not held until then
    setTimeout(() => {
      const peer = looked.deref();
      if (!peer || this.meshPeers.get(deviceId) !== peer) return;
      const { pc } = peer;
      // 'disconnected' stood before and has its own grace (`shakyTimer`).
      if (pc.connectionState === 'connected' || pc.connectionState === 'disconnected') return;
      // 7138: no own address after all this time = this device got none (relay or its own network process), not the other end.
      const own = [...(pc.localDescription?.sdp ?? '').matchAll(/^a=candidate:.* typ (\w+)/gm)].map((m) => m[1]);
      logCallDiag('Haus-Anruf neue Leitung steht nicht', `an=${deviceId.slice(0, 12)}… ${pc.connectionState}/${pc.signalingState} nach ${within / 1000} s, eigene Adressen=${own.length ? [...new Set(own)].map((t) => `${t}:${own.filter((o) => o === t).length}`).join(' ') : 'keine'} sammeln=${pc.iceGatheringState}`);
      if (!this.retryLostLine(peer)) this.dropMeshLine(peer);
    }, within);
  }

  /**
   * 6800/6813: A LOST LINE IS BUILT AGAIN while its participant is still in the
   * call. Dropped at once, the person vanished from the call for good though
   * both still stood in it. With the Linux app one of many new lines finds no
   * way in the about 7 s WebKitGTK gives it; between all others a network that
   * is away for about 17 s is enough (measured in Chromium 151: 'disconnected'
   * after 7.5 s, 'failed' 10 s later, on both ends). Both ends may build at
   * once: `handleSdp` lets one offer stand. Answers false when the line is to
   * go: the participant has left, or LOST_LINE_TRIES are used up.
   *
   * 6818: used up, the participant is `unreachable`, stays in the list, and is
   * tried again every LOST_LINE_LATER_MS. The count ends only when a line
   * stands: ended by giving up, the other end's next offer began it anew, and
   * two devices without a way to each other took turns for good, the person
   * going and coming back every few seconds.
   */
  private retryLostLine(peer: MeshPeer): boolean {
    const { deviceId } = peer;
    if (this.meshPeers.get(deviceId) !== peer) return true; // replaced meanwhile, nothing to drop
    if (this.letGo(deviceId, 'Leitung auch zu')) return true; // 7007
    if (this.mode !== 'mesh' || this.state !== 'active' || this.shuttingDown
      || !this.machine.read().participantIds.includes(deviceId)) {
      this.forgetLostLine(deviceId);
      return false;
    }
    const lost = this.countLostLine(peer);
    const { tries } = lost;
    if (tries > LOST_LINE_TRIES) {
      if (!lost.unreachable) logCallDiag('Haus-Anruf Teilnehmer nicht erreichbar', `an=${deviceId.slice(0, 12)}… nach ${LOST_LINE_TRIES} neuen Leitungen, weiter alle ${LOST_LINE_LATER_MS / 1000} s`);
      lost.unreachable = true;
      this.tryLineLater(deviceId);
      return false;
    }
    if (peer.nestRelay) this.nestCarriesNot.add(deviceId); // 6800: not again over the relay alone that did not carry it
    this.queueSdpTask(deviceId, async () => {
      if (this.meshPeers.get(deviceId) !== peer || this.mode !== 'mesh' || this.state !== 'active') return;
      await this.rebuildLine(peer, `kam nicht zustande, Versuch ${tries}`);
    });
    return true;
  }

  private countLostLine(peer: MeshPeer): LostLine {
    const lost = this.lostLines.get(peer.deviceId) ?? { tries: 0, unreachable: false, again: this.nextLine(peer) };
    lost.tries++;
    lost.again = this.nextLine(peer);
    this.lostLines.set(peer.deviceId, lost);
    return lost;
  }

  /** 6818: the next try to reach this participant. One running then, of either end, is left alone and comes back here if it fails. */
  private tryLineLater(deviceId: string): void {
    const lost = this.lostLines.get(deviceId);
    if (!lost) return;
    if (lost.timer) clearTimeout(lost.timer);
    lost.timer = setTimeout(() => {
      lost.timer = undefined;
      this.queueSdpTask(deviceId, async () => {
        if (this.lostLines.get(deviceId) !== lost || this.meshPeers.has(deviceId)) return;
        if (this.mode !== 'mesh' || this.state !== 'active' || this.shuttingDown) return;
        await this.buildLineAgain(deviceId, lost.again, 'war nicht erreichbar');
      });
    }, LOST_LINE_LATER_MS);
  }

  private forgetLostLine(deviceId: string): void {
    clearTimeout(this.lostLines.get(deviceId)?.timer);
    this.lostLines.delete(deviceId);
  }

  /** A line goes for a new one: its callbacks first, so its end reports nothing and touches no new entry. */
  private takeLineDown(peer: MeshPeer): void {
    const { deviceId, pc } = peer;
    if (peer.shakyTimer) { clearTimeout(peer.shakyTimer); peer.shakyTimer = undefined; }
    this.terminatePeerWorkers(peer);
    try { timedMuxPart('house-pc.close', () => closeLine(pc)); } catch { /* ok */ }
    this.meshPeers.delete(deviceId);
    if (this.remoteScreenStreams.delete(deviceId)) this.callbacks.onScreenShareChange(false, deviceId);
  }

  /**
   * Take the screen track off every mesh peer and renegotiate. `removeTrack`
   * alone changes nothing on the other side — only the new offer tells it the
   * transceiver stopped sending (`pruneEndedRemoteScreen` there). Skipped when
   * the call is being torn down anyway.
   */
  private removeScreenTrackFromMesh(): void {
    const screenTrack = this.screenStream?.getVideoTracks()[0];
    if (!screenTrack) return;
    for (const [, peer] of this.meshPeers) {
      if (peer.plainFrames && !this.shuttingDown) { this.refitLine(peer); continue; } // 6800
      const sender = peer.pc.getSenders().find(s => s.track === screenTrack);
      if (!sender) continue;
      try { peer.pc.removeTrack(sender); } catch { continue; }
      if (this.shuttingDown) continue;
      const deviceId = peer.deviceId;
      this.queueSdpTask(deviceId, () => this.sendMeshOffer(peer));
    }
  }

  /** Run a local negotiation step in the same per-peer order as incoming SDP. */
  private queueSdpTask(peerId: string, task: () => Promise<void>): void {
    const prev = this.sdpChains.get(peerId) ?? Promise.resolve();
    const next = prev
      .then(task)
      .catch((err) => { console.warn('[SpaceCallManager] Renegotiation failed', err); });
    this.sdpChains.set(peerId, next);
    void next.finally(() => { if (this.sdpChains.get(peerId) === next) this.sdpChains.delete(peerId); });
  }

  // ── WebSocket-Hilfe ───────────────────────────────────────────────────

  private wsSend(msg: object) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
    // 5657a: SDP/ICE, leave, mute and kick also over the house's node line —
    // also when the server's line is down (house-call-line.ts).
    const frame = msg as { type?: unknown; spaceId?: unknown };
    if (typeof frame.spaceId === 'string') copyCallFrameToHouseLine(frame.spaceId, this.myDeviceId, frame);
  }

  /** Like `wsSend`, and says whether the frame went out (556). */
  private wsTrySend(msg: object): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    try { this.ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  // ── Cleanup ───────────────────────────────────────────────────────────

  /**
   * The machine's `teardown`: what the call held on this device goes. The
   * machine has already stopped the reconnect, and resets its own state right
   * after (stranded, guests, 'idle', the participants). `mode` is the mode the
   * call was in — the screen share is taken back the way it went out.
   */
  private teardown(mode: SpaceCallMode) {
    for (const id of [...this.heldLeaves.keys()]) this.dropHeldLeave(id);
    this.rosterNow = {};
    // Screen Sharing aufraeumen
    if (this.screenSharing) {
      this.stopScreenShare(mode);
    }
    this.remoteScreenStreams.clear();

    // Mesh aufraeumen
    for (const peer of this.meshPeers.values()) {
      this.terminatePeerWorkers(peer);
      timedMuxPart('house-pc.close', () => closeLine(peer.pc));
    }
    this.meshPeers.clear();
    this.earlyIce.clear();
    for (const id of [...this.lostLines.keys()]) this.forgetLostLine(id);
    this.nestCarriesNot.clear();
    this.keyWaitLogged.clear();
    this.sdpChains.clear();

    // SFU aufraeumen (Aufgabe 529)
    if (this.livekit) {
      try { this.livekit.disconnect(); } catch { /* ok */ }
      this.livekit = null;
      promptClearing(); // 6824: its lines are LiveKit's own, not closed by `closeLine`
    }
    this.sfuRemoteStreams.clear();
    for (const waiter of this.sfuTokenWaiters.values()) {
      try { waiter.reject(new Error('Call beendet')); } catch { /* ok */ }
    }
    this.sfuTokenWaiters.clear();
    this.preSeatSfu = [];

    // 556: the questions end with the call.
    if (this.questions) {
      this.questions.destroy();
      this.questions = null;
      this.callbacks.onQuestionsChange?.(EMPTY_CALL_QUESTIONS);
    }

    // 5658a: a call that ends without its leave (the server refused the join,
    // a kick, an error) gives back the node's seat too — the house line stays
    // open, so the node would keep a seat nobody sits in. A second leave after
    // the ordinary one finds no seat there and does nothing.
    if (this.houseSeat) {
      const { spaceId, deviceId } = this.houseSeat;
      this.houseSeat = null;
      copyCallFrameToHouseLine(spaceId, deviceId, { type: 'space_call_leave', spaceId });
      closeGuestLine(spaceId); // 5530du
    }

    // 5657a: the house line's call frames end with the call.
    if (this.houseQaOff) {
      try { this.houseQaOff(); } catch { /* ok */ }
      this.houseQaOff = null;
    }
    if (this.houseCallOff) {
      try { this.houseCallOff(); } catch { /* ok */ }
      this.houseCallOff = null;
    }
    this.houseDedupe = null;
    if (this.houseOpenOff) {
      try { this.houseOpenOff(); } catch { /* ok */ }
      this.houseOpenOff = null;
    }
    this.settleJoin = null;
    this.nodeNo = null;

    // E2EE Subscription aufloesen
    if (this.e2eeUnsubscribe) {
      try { this.e2eeUnsubscribe(); } catch { /* ok */ }
      this.e2eeUnsubscribe = null;
    }
    this.e2ee = null;

    // Media stoppen
    this.media.cleanup();
    this.callbacks.onLocalStream(null);
    this.callbacks.onCameraProblem?.(null);
    this.callbacks.onScreenProblem?.(null);
    this.mic.stop();

    // WebSocket schliessen
    if (this.ws) {
      this.ws.onclose = null; // Prevent recursive cleanup
      this.ws.close();
      this.ws = null;
    }

    // 2956: open admissions end with the call.
    for (const settle of this.pendingAdmissions.values()) settle({ refused: 'no_answer' });
    this.pendingAdmissions.clear();
  }

  /** Manager komplett zerstoeren (bei Unmount). */
  destroy() {
    this.act({ e: 'destroy' });
    this.callbacks = null!;
  }
}
