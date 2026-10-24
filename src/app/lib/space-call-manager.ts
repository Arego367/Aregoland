/**
 * SpaceCallManager — Multi-Party Space-Call Orchestrierung
 *
 * State-Machine: idle → joining → active → leaving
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
 */

import { MediaStreamManager, MediaAcquireCancelledError } from '@/app/lib/media-stream-manager';
import { spaceAdmissionTicket } from '@/app/lib/space-admission';
import { logDiag } from '@/app/lib/diagnostics';
import { logCallDiag } from '@/app/lib/call-diagnostics';
import { buildIceServers } from '@/app/lib/p2p-manager';
import type { LiveKitManager } from '@/app/lib/livekit-manager';
import { signalingWsUrl } from '@/app/lib/server-base';
import { keepSessionTokenOf } from '@/app/lib/identities/haus-identity';
import { loadFskLevel } from '@/app/lib/child-lock';
import { CallQuestions, EMPTY_CALL_QUESTIONS, type CallQuestionsView } from '@/app/lib/call-questions';

// ── 448bs: SDP/ICE versiegeln (Server sieht keine Verbindungsdaten) ───────────
// Aras (448bp/br): der Server soll beim Anruf reiner Vermittler sein — auch beim
// Gruppen-Anruf darf er die Aufbau-Zettel (SDP/ICE mit z.B. IP-Adressen) NICHT
// mehr im Klartext sehen. Wir versiegeln sie mit AES-256-GCM unter dem Call-
// Sender-Key des ABSENDERS (`call:<spaceId>`, 6.24-Verteilung). Der Empfänger
// entsiegelt mit dem bereits Ende-zu-Ende verteilten Sender-Key des Absenders —
// denselben Schlüssel, mit dem er ohnehin schon dessen Bild/Ton-Frames liest.
// Der Server hat KEINEN Sender-Key → kann SDP/ICE nicht lesen. Das Gespräch
// bleibt direktes P2P-Mesh zwischen den Geräten.
interface SealedCallSignal { v: 1; iv: string; ct: string }

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function b64ToBytes(b64: string) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sealCallSignal(keyBytes: Uint8Array, plaintext: string): Promise<SealedCallSignal> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(keyBytes), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return { v: 1, iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ct)) };
}

async function unsealCallSignal(keyBytes: Uint8Array, sealed: SealedCallSignal): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(keyBytes), 'AES-GCM', false, ['decrypt']);
  const iv = b64ToBytes(sealed.iv);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, b64ToBytes(sealed.ct));
  return new TextDecoder().decode(pt);
}

// ── Typen ───────────────────────────────────────────────────────────────────

export type SpaceCallState = 'idle' | 'joining' | 'active' | 'leaving';
/**
 * Medien-Transport des Calls (Aufgabe 529):
 *  - `mesh`: heutiges 8er-WebRTC-Mesh (P2P, bis zur SFU-Schwelle)
 *  - `sfu`:  Gruppen-Video ueber die SFU des EIGENEN Haus-Knotens (LiveKit),
 *            ab Schwelle+1 Teilnehmern und nur wenn ein SFU-Knoten online ist.
 * Der Modus ist eine reine Funktion von (sfuAvailable, sfuThreshold,
 * Teilnehmerzahl) — alle Clients sehen dieselbe Teilnehmerliste vom Server und
 * schalten darum konsistent zur selben Zeit um (kein Server-Schaltbefehl noetig).
 */
export type SpaceCallMode = 'mesh' | 'sfu';
export type CallMediaType = 'audio' | 'video';

/** Default-Schwelle, ab der (mit SFU-Knoten) auf die SFU gewechselt wird. */
const DEFAULT_SFU_THRESHOLD = 6;
/** Timeout fuer eine SFU-Token-Anfrage an den eigenen Knoten. */
const SFU_TOKEN_TIMEOUT_MS = 10_000;
/**
 * 3278: So viele traegt das Mesh — der Server-Cap ohne SFU
 * (MAX_SPACE_CALL_PARTICIPANTS). Faellt die SFU mitten im Call weg, geht der
 * Call nur bis hierher zurueck aufs Mesh; ein 9er-Mesh rauscht ab.
 */
export const MESH_PARTICIPANT_CAP = 8;

/**
 * 3005j: how long a sealed SDP/ICE waits for the key that opens it. A rejoin's
 * offer and the rotated key land in the same second; a minute is far past any
 * real delay, and a signal no key opens is dropped at the next flush after it.
 */
export const SEALED_SIGNAL_MAX_AGE_MS = 60_000;

export interface SpaceCallParticipant {
  deviceId: string;
  stream: MediaStream | null;
  screenStream: MediaStream | null;
}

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
 * 1197: Ein Anruf-Fehler ist eine KENNUNG, kein Satz. Vorher schickte der Server
 * fertiges Deutsch (samt `de-DE`-Datum), das ungefiltert in eine Meldung wanderte
 * — in 26 Sprachen unübersetzbar, und bei einer Sperre hätte der Server über
 * einen Menschen geredet. Jetzt kommt nur die Kennung plus die nötigen Daten; den
 * Satz baut die Oberfläche aus ihren eigenen Texten.
 *
 * Zwei Kennungen kommen bewusst NICHT mehr an: `space_banned` und (im Haus)
 * `not_a_member`. Der Server weist beide still ab — sie hätten einem Gesperrten
 * bzw. still Rausgeworfenen genau seinen Zustand verraten (P14). Die Oberfläche
 * kennt sie trotzdem und schweigt zu ihnen, falls ein älterer Server sie schickt.
 */
export interface SpaceCallError {
  /** Maschinen-Kennung, z.B. `soft_blocked`, `call_full`, `calls_disabled`. */
  code: string;
  /** Bei `soft_blocked`: bis wann die Sperre läuft (ISO). */
  expiresAt?: string;
  /** Bei `soft_blocked`: der Grund, den das Haus eingetippt hat. */
  reason?: string;
  /** Bei `call_full`: die geltende Obergrenze. */
  cap?: number;
}

export interface SpaceCallCallbacks {
  onStateChange: (state: SpaceCallState) => void;
  onParticipantsChange: (participants: SpaceCallParticipant[]) => void;
  onLocalStream: (stream: MediaStream | null) => void;
  onError: (error: SpaceCallError) => void;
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

/** 2956: The answer to a guest admission (`admitGuest`). */
export type GuestAdmission =
  | { admitted: string[] }
  | { refused: 'calls_disabled' | 'not_possible' | 'no_answer' };

/** How long the inviter waits for the server's answer to an admission. */
const GUEST_ADMISSION_TIMEOUT_MS = 8000;

// ── Konstanten ──────────────────────────────────────────────────────────────


/**
 * Backoff für den Signaling-Reconnect, wenn die WS-Verbindung während eines
 * laufenden Anrufs wegbricht (z.B. Server-Neustart). Letzter Wert wird
 * wiederholt — wir geben nicht auf, solange der Anruf läuft, damit das Gerät
 * sich nach einem Server-Neustart selbst wieder beim Signaling registriert.
 */
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15000];

/**
 * 3799: how long a signaling line may stay „connecting". WebKit (iPhone) can
 * leave a WebSocket hanging with neither open nor error nor close — without
 * this limit the join stood on „joining" for good. A first join gets one
 * fresh line, then fails; a running call goes back to its reconnect backoff.
 */
const LINE_OPEN_TIMEOUT_MS = 10_000;

// ── Mesh-Peer Verbindung ────────────────────────────────────────────────────

interface MeshPeer {
  deviceId: string;
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  pendingIce: RTCIceCandidateInit[];
  encryptWorkers: Worker[];
  decryptWorkers: Worker[];
}

// ── Manager ─────────────────────────────────────────────────────────────────

export class SpaceCallManager {
  private state: SpaceCallState = 'idle';
  private spaceId: string | null = null;
  /**
   * Gruppen-Call (11.12): Beitritts-Allowlist (reine Geräte-Ids), die JEDER
   * Teilnehmer beim join mitschickt. Der Server nimmt sie nur beim ERSTEN
   * Joiner (Call-Erstellung, RAM-only) — so übersteht der Call auch einen
   * Server-Neustart, egal welcher Teilnehmer zuerst re-joint.
   */
  private allowedDeviceIds: string[] | null = null;
  /** 2956: guests currently in the call (server `guestIds`). */
  private guestIds = new Set<string>();
  /** 2956: admissions waiting for the server's answer, by request id. */
  private pendingAdmissions = new Map<string, (a: GuestAdmission) => void>();
  private myDeviceId: string | null = null;
  private moderatorId: string | null = null;
  // 202k: rollengebundene Moderation — Server schickt die ganze Moderatoren-Menge
  // (Founder/Admin + Custom-Rollen mit `moderateCalls`). `moderatorId` bleibt für
  // die Anzeige/Alt-Clients der erste Eintrag.
  private moderatorIds = new Set<string>();
  private ws: WebSocket | null = null;
  private media = new MediaStreamManager();
  private callbacks: SpaceCallCallbacks;
  private mediaType: CallMediaType = 'audio';

  // Mesh-Modus
  private meshPeers = new Map<string, MeshPeer>();

  // ── SFU-Modus (Aufgabe 529) ────────────────────────────────────────────────
  /** Aktueller Medien-Transport. Startet immer als Mesh. */
  private mode: SpaceCallMode = 'mesh';
  /** SFU-Verbindung zur Knoten-SFU (nur im SFU-Modus belegt). */
  private livekit: LiveKitManager | null = null;
  /** Vom Server gemeldet: ist ein SFU-Knoten dieses Hauses online? */
  private sfuAvailable = false;
  /** Schwelle (Teilnehmerzahl), ab der auf die SFU gewechselt wird. */
  private sfuThreshold = DEFAULT_SFU_THRESHOLD;
  /** WebSocket-URL der Knoten-SFU (informativ; die echte URL kommt im Token). */
  private sfuUrl: string | null = null;
  /** Volle Teilnehmer-Menge inkl. uns selbst — Quelle fuer die Modus-Entscheidung. */
  private participantIds = new Set<string>();
  /** Im SFU-Modus: pro Teilnehmer der Kamera/Mic-Stream (deviceId→stream). */
  private sfuRemoteStreams = new Map<string, MediaStream>();
  /** Offene SFU-Token-Anfragen (requestId → Promise-Resolver). */
  private sfuTokenWaiters = new Map<string, { resolve: (v: { url: string; token: string }) => void; reject: (e: Error) => void }>();
  /** Schuetzt vor parallelen/ueberlappenden Moduswechseln. */
  private sfuTransitioning = false;
  /** 3510ex: a move to the call's next server is running. */
  private sfuMoving = false;
  /** 3278: Die SFU dieses Calls ist weggefallen oder war beim Wechsel nicht zu erreichen. */
  private sfuLost = false;
  /** 3278: Seit dem Verlust steht das Mesh noch aus. */
  private meshOwed = false;
  /** 3278: SFU weg und zu viele fuers Mesh — der Call steht ohne Medien. */
  private sfuStranded = false;

  // Signaling-Reconnect (Server-Neustart überleben)
  private reconnecting = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** true sobald wir den Anruf bewusst beenden — verhindert Reconnect-Versuche. */
  private shuttingDown = false;
  /** 3799: see LINE_OPEN_TIMEOUT_MS (a field, so a test can shorten it). */
  private lineOpenTimeoutMs = LINE_OPEN_TIMEOUT_MS;

  // E2EE: synth. Channel call:<spaceId> ueber distributeOwnSenderKey
  private e2ee: SpaceCallE2EE | null = null;
  private e2eeUnsubscribe: (() => void) | null = null;
  /** 556: the questions of this call, while it runs (only with `onQuestionsChange`). */
  private questions: CallQuestions | null = null;

  // 448bs: versiegelte SDP/ICE-Pakete, die noch nicht entsiegelt werden konnten,
  // weil der Sender-Key des Absenders noch nicht eingetrudelt ist. Sobald ein
  // Key-Wechsel kommt (subscribeKeyChanges → flushPendingSealedSignals), erneut
  // versucht. Begrenzt, damit ein dauerhaft fehlender Key nicht unbegrenzt wächst.
  // 3005j: also when the key we hold does not open it — see `resolveIncoming`.
  // Each entry carries its arrival time; a flush drops what is older than
  // `SEALED_SIGNAL_MAX_AGE_MS`, so a signal no key will ever open dies there.
  private pendingSealedSignals: { msg: any; at: number }[] = [];

  // ICE candidates that arrive before the peer entry exists (the offer is
  // still being unsealed / the PC built — offer and candidates are sealed and
  // delivered independently). Kept per sender and handed to the peer when it
  // is created; trickle candidates are sent once, a dropped one is gone.
  private earlyIce = new Map<string, RTCIceCandidateInit[]>();
  // SDP handling per peer runs one after another: an offer, a renegotiation
  // offer and an answer for the same peer must not interleave their awaits.
  private sdpChains = new Map<string, Promise<void>>();

  // 202g: liefert den Eigentums-Nachweis für die Call-WS-auth (Mitglieds-Gate).
  private authProvider: CallAuthProvider | null = null;

  // Screen Sharing
  private screenStream: MediaStream | null = null;
  private screenSharing = false;
  private remoteScreenStreams = new Map<string, MediaStream>();
  private visibilityHandler: (() => void) | null = null;

  constructor(callbacks: SpaceCallCallbacks) {
    this.callbacks = callbacks;
  }

  // ── Getter ──────────────────────────────────────────────────────────────

  getState(): SpaceCallState { return this.state; }
  getMode(): SpaceCallMode { return this.mode; }
  getModeratorId(): string | null { return this.moderatorId; }
  isModerator(): boolean { return this.myDeviceId != null && this.moderatorIds.has(this.myDeviceId); }
  /** 556: the questions of the running call, or null (no call, or no consumer for them). */
  getQuestions(): CallQuestions | null { return this.questions; }

  /** 202k: Moderatoren-Menge aus einer Server-Nachricht übernehmen und melden.
   *  Bevorzugt das `moderatorIds`-Array; Alt-Nachrichten mit nur `moderatorId`
   *  werden als Einer-Menge behandelt (Abwärtskompatibilität). */
  /** 2956: guest set from a server roster frame; old servers send none. */
  private applyGuests(msg: any) {
    if (!Array.isArray(msg.guestIds)) return;
    this.guestIds = new Set(msg.guestIds.map((x: any) => String(x)));
    this.callbacks.onGuestsChange?.(Array.from(this.guestIds));
  }
  getGuestIds(): string[] { return Array.from(this.guestIds); }
  isGuest(deviceId: string): boolean { return this.guestIds.has(deviceId); }

  private applyModerators(msg: any) {
    const wasModerator = this.isModerator();
    if (Array.isArray(msg.moderatorIds)) {
      this.moderatorIds = new Set(msg.moderatorIds.map((x: any) => String(x)));
      this.moderatorId = msg.moderatorIds.length > 0 ? String(msg.moderatorIds[0]) : null;
    } else if (msg.moderatorId !== undefined && msg.moderatorId !== null) {
      this.moderatorId = String(msg.moderatorId);
      this.moderatorIds = new Set([this.moderatorId]);
    }
    this.callbacks.onModeratorsChange(Array.from(this.moderatorIds));
    // 556: a device that became (or stopped being) a moderator sees other
    // questions — the held and the hidden ones. Fetch its view anew.
    if (wasModerator !== this.isModerator() && this.state === 'active') this.questions?.sync();
  }
  getLocalStream(): MediaStream | null { return this.media.getStream(); }
  isScreenSharing(): boolean { return this.screenSharing; }
  getScreenStream(): MediaStream | null { return this.screenStream; }

  /** Prueft ob der Browser getDisplayMedia unterstuetzt. */
  static isScreenShareSupported(): boolean {
    return typeof navigator !== 'undefined'
      && !!navigator.mediaDevices
      && typeof navigator.mediaDevices.getDisplayMedia === 'function';
  }

  getParticipants(): SpaceCallParticipant[] {
    if (this.mode === 'sfu' || this.sfuStranded) {
      // Im SFU-Modus gibt es keine Mesh-PCs — die Teilnehmer-Liste kommt aus dem
      // Server-Roster, die Streams vom LiveKitManager (deviceId = LiveKit-identity).
      // 3278: ebenso ohne SFU und ohne Mesh — alle bleiben sichtbar, ohne Bild.
      return Array.from(this.participantIds)
        .filter(id => id !== this.myDeviceId)
        .map(id => ({
          deviceId: id,
          stream: this.sfuRemoteStreams.get(id) ?? null,
          screenStream: this.remoteScreenStreams.get(id) ?? null,
        }));
    }
    return Array.from(this.meshPeers.values()).map(p => ({
      deviceId: p.deviceId,
      stream: p.remoteStream.getTracks().length > 0 ? p.remoteStream : null,
      screenStream: this.remoteScreenStreams.get(p.deviceId) ?? null,
    }));
  }

  /** Channel-ID fuer den synthetischen Call-Sender-Key (6.24-Verteilung). */
  private callChannelId(): string | null {
    return this.spaceId ? `call:${this.spaceId}` : null;
  }

  // ── 448bs: SDP/ICE versiegeln/entsiegeln ──────────────────────────────────

  /**
   * Versiegelt einen Klartext (SDP oder ICE-Kandidat) mit unserem eigenen Call-
   * Sender-Key. Rückgabe:
   *   - SealedCallSignal → versiegelt senden.
   *   - 'plain'          → E2EE ist gar nicht aktiv (keine Hooks übergeben) —
   *                        nur dann darf der Aufrufer Klartext senden.
   *   - null             → E2EE ist aktiv, aber der eigene Key fehlt (noch)
   *                        oder das Versiegeln schlug fehl. Fail-closed: der
   *                        Aufrufer sendet das Signal dann NICHT — nie still
   *                        Klartext über den Server, SDP/ICE tragen IP/Port.
   *                        Praktisch tot: `buildCallE2EE` erzeugt den eigenen
   *                        Key synchron vor dem Join (getOrCreateOwnSenderKey).
   */
  private async sealOutgoing(plaintext: string): Promise<SealedCallSignal | 'plain' | null> {
    if (!this.e2ee) return 'plain';
    const ownKey = await this.e2ee.loadOwnKey().catch(() => null);
    if (!ownKey) return null;
    try { return await sealCallSignal(ownKey, plaintext); }
    catch { return null; }
  }

  /**
   * Entsiegelt ein eingehendes SDP/ICE. Rückgabe:
   *   - { text }      → Klartext liegt vor (entsiegelt oder Alt-Client-Klartext).
   *   - 'buffer'      → versiegelt, aber Sender-Key des Absenders fehlt noch →
   *                     der Aufrufer puffert und versucht es beim Key-Wechsel erneut.
   *                     3005j: ebenso, wenn der vorhandene Key es NICHT öffnet —
   *                     beim Wieder-Beitritt überholt das Angebot den rotierten
   *                     (bzw. pro Beitritt frischen) Key des Absenders; verworfen
   *                     kam die Verbindung nie zustande.
   *   - null          → nichts Brauchbares (verwerfen).
   */
  private async resolveIncoming(fromId: string, sealed: unknown, plain: unknown): Promise<{ text: string } | 'buffer' | null> {
    if (sealed && typeof sealed === 'object') {
      const peerKey = this.e2ee ? await this.e2ee.loadPeerKey(fromId).catch(() => null) : null;
      if (!peerKey) return 'buffer';
      try { return { text: await unsealCallSignal(peerKey, sealed as SealedCallSignal) }; }
      catch { return 'buffer'; } // 3005j: Key veraltet — der neue ist unterwegs
    }
    // Abwärtskompatibel / degradiert (E2EE aus): unversiegelter Klartext.
    if (typeof plain === 'string') return { text: plain };
    return null;
  }

  /** 448bs: einen versiegelten SDP/ICE-Block puffern, bis der Sender-Key da ist. */
  private bufferSealedSignal(msg: any): void {
    if (this.pendingSealedSignals.length >= 200) this.pendingSealedSignals.shift();
    this.pendingSealedSignals.push({ msg, at: Date.now() });
  }

  /** 448bs: gepufferte versiegelte SDP/ICE erneut zustellen (nach Key-Wechsel). */
  private flushPendingSealedSignals(): void {
    if (!this.pendingSealedSignals.length) return;
    const pending = this.pendingSealedSignals;
    this.pendingSealedSignals = [];
    const cutoff = Date.now() - SEALED_SIGNAL_MAX_AGE_MS;
    for (const { msg, at } of pending) {
      if (at < cutoff) continue;
      if (msg.type === 'space_call_sdp') this.queueSdp(msg);
      else if (msg.type === 'space_call_ice') void this.handleIce(msg);
    }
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

  // ── State-Machine ─────────────────────────────────────────────────────

  private setState(s: SpaceCallState) {
    if (this.state === s) return;
    console.log(`[SpaceCallManager] ${this.state} → ${s}`);
    logCallDiag('Haus-Anruf state', `${this.state} → ${s} (${this.mediaType})`);
    this.state = s;
    this.callbacks.onStateChange(s);
  }

  private emitParticipants() {
    this.callbacks.onParticipantsChange(this.getParticipants());
  }

  // ── Call beitreten ────────────────────────────────────────────────────

  /**
   * Einem Space-Call beitreten.
   * @param spaceId  Space-ID
   * @param deviceId  Eigene Arego-ID
   * @param mediaType  'audio' oder 'video'
   * @param e2ee  Hooks fuer die Sender-Key-Verteilung (synth. Channel call:<spaceId>)
   * @param authProvider  202g: liefert den Eigentums-Nachweis für die WS-auth
   *                      (Mitglieds-Gate). Wird pro Socket-Öffnung frisch geholt.
   */
  async join(
    spaceId: string,
    deviceId: string,
    mediaType: CallMediaType,
    e2ee?: SpaceCallE2EE,
    authProvider?: CallAuthProvider,
    opts?: { allowedDeviceIds?: string[] },
  ): Promise<void> {
    if (this.state !== 'idle') {
      console.warn('[SpaceCallManager] join ignoriert — State:', this.state);
      return;
    }

    this.spaceId = spaceId;
    this.myDeviceId = deviceId;
    this.mediaType = mediaType;
    this.e2ee = e2ee ?? null;
    this.authProvider = authProvider ?? null;
    this.allowedDeviceIds = opts?.allowedDeviceIds ?? null;
    this.shuttingDown = false;
    this.reconnecting = false;
    this.reconnectAttempt = 0;
    this.setState('joining');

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
        send: (frame) => this.wsTrySend(frame),
        lineOpen: () => this.ws?.readyState === WebSocket.OPEN,
        e2ee: this.e2ee,
        onChange: onQuestionsChange,
      }, deviceId);
    }

    try {
      // 1. Media anfordern
      await this.media.acquire(mediaType);
      logCallDiag('Haus-Anruf Mikrofon da');
      this.callbacks.onLocalStream(this.media.getStream());

      // 2. WebSocket zum Signaling-Server oeffnen
      await this.connectSignaling(spaceId);
    } catch (err) {
      // 2943 — left while the permission prompt was open: acquire() already
      // stopped the late tracks and cleanup() ran; no error toast.
      if (err instanceof MediaAcquireCancelledError) return;
      console.error('[SpaceCallManager] join FEHLER:', err);
      logCallDiag('Haus-Anruf beitreten gescheitert', err instanceof Error ? err.message : String(err));
      this.callbacks.onError({ code: 'join_failed' });
      this.cleanup();
    }
  }

  // ── WebSocket Signaling ───────────────────────────────────────────────

  private connectSignaling(spaceId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.openSocket(spaceId, resolve, reject);
    });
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
   * Session-Erstellung überholen und am Gate scheitern. FSK/calls_enabled liest
   * der Server aus der bestehenden Kontodatenbank.
   */
  private openSocket(
    spaceId: string,
    resolveJoin?: (value: void) => void,
    rejectJoin?: (err: Error) => void,
    secondLine = false,
  ) {
    const ws = new WebSocket(signalingWsUrl());
    this.ws = ws;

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
      if (this.shuttingDown) return;
      if (this.state === 'joining' && rejectJoin) {
        if (!secondLine) { this.openSocket(spaceId, resolveJoin, rejectJoin, true); return; }
        rejectJoin(new Error(`Leitung ging nicht auf (${secs} s, zwei Versuche)`));
        return;
      }
      if (this.state === 'active') this.scheduleReconnect(spaceId);
    }, this.lineOpenTimeoutMs);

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
      // 2955bq: the line's nonce — `getLineProof` reads it.
      if (msg?.type === 'auth_challenge') return;

      // 202g: Session steht — jetzt erst dem Call-Raum beitreten.
      if (msg.type === 'auth_ok') {
        // 1171e: Den mitgelieferten Session-Token ablegen. Ein Gerät hält
        // mehrere WS-Sitzungen (Inbox-Verbindung, dieser Anruf) und der Server
        // gibt seit 1171e allen dieselbe — wer als Erster nach dem Ablauf der
        // alten anmeldet, bringt die neue mit. Ohne diese Zeile hinge der
        // Token allein an der Inbox-Verbindung, und ein Anruf im
        // Ablauf-Moment ließe die Geräte-Liste bis zu deren nächstem
        // Neuaufbau auf 401 laufen. `auth_ok` einer unbewiesenen Sitzung
        // trägt gar kein Token-Feld — dann bleibt der gespeicherte stehen.
        // 3301 (H2): the line is logged in as the identity this device is in
        // the Haus — a profile's token goes to its own slot, never the page's.
        if (typeof msg.session_token === 'string' && msg.session_token) {
          keepSessionTokenOf(this.myDeviceId, msg.session_token);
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
      if (msg.type === 'auth_error') {
        console.error('[SpaceCallManager] Auth-Fehler:', msg.error);
        rejectJoin?.(new Error(String(msg.error ?? 'auth_failed')));
        this.callbacks.onError({ code: 'auth_failed' });
        this.cleanup();
        return;
      }

      this.handleSignalingMessage(msg, resolveJoin);
    };

    ws.onerror = () => {
      clearTimeout(openTimer);
      rejectJoin?.(new Error('WebSocket-Fehler'));
    };

    ws.onclose = (ev) => {
      clearTimeout(openTimer);
      console.log('[SpaceCallManager] WS geschlossen');
      if (this.shuttingDown) return;
      logCallDiag('Haus-Anruf Leitung zu', `code=${ev.code}${ev.reason ? ` ${ev.reason}` : ''}`);
      // 3687: closed before the server seated us (no error event — a server
      // close, a line dropped while the proof was signed): the join fails
      // instead of standing on „joining" for good.
      if (this.state === 'joining' && rejectJoin) {
        rejectJoin(new Error(`Leitung zu vor dem Beitritt (code ${ev.code})`));
        return;
      }
      // Laufenden Anruf NICHT abbauen: das P2P-Mesh läuft unabhängig vom
      // Signaling-Server weiter. Wir verbinden uns neu und re-joinen — der
      // Server baut sein Teilnehmer-Roster aus den Re-Joins selbst wieder auf
      // (kein persistentes Server-Roster nötig).
      if (this.state === 'active') {
        this.scheduleReconnect(spaceId);
      }
    };
  }

  /**
   * Plant einen Reconnect-Versuch mit Backoff. Während der laufende Anruf
   * aktiv ist, geben wir nicht auf — der letzte Backoff-Wert wird wiederholt.
   */
  private scheduleReconnect(spaceId: string) {
    if (this.shuttingDown || this.reconnectTimer) return;

    if (!this.reconnecting) {
      this.reconnecting = true;
      this.callbacks.onReconnectingChange?.(true);
    }

    const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    this.reconnectAttempt++;
    console.log(`[SpaceCallManager] Signaling-Reconnect-Versuch ${this.reconnectAttempt} in ${delay}ms`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shuttingDown || this.state !== 'active') return;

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
    }, delay);
  }

  private handleSignalingMessage(msg: any, resolveJoin?: (value: void) => void) {
    switch (msg.type) {
      case 'space_call_joined':
        void this.handleJoined(msg);
        resolveJoin?.();
        break;
      case 'space_call_participant_joined':
        void this.handleParticipantJoined(msg);
        break;
      case 'space_call_participant_left':
        void this.handleParticipantLeft(msg);
        break;
      case 'space_call_sdp':
        this.queueSdp(msg);
        break;
      case 'space_call_ice':
        void this.handleIce(msg);
        break;
      case 'space_call_kicked':
        this.handleKicked();
        break;
      case 'space_call_ended':
        // 2956: the last member left — a guest's call ends with the house's.
        this.cleanup();
        break;
      case 'space_call_guest_admitted':
      case 'space_call_guest_refused': {
        const requestId = typeof msg.requestId === 'string' ? msg.requestId : '';
        const settle = this.pendingAdmissions.get(requestId);
        if (!settle) break;
        this.pendingAdmissions.delete(requestId);
        if (msg.type === 'space_call_guest_admitted') {
          settle({ admitted: Array.isArray(msg.deviceIds) ? msg.deviceIds.map((x: any) => String(x)) : [] });
        } else {
          settle({ refused: msg.reason === 'calls_disabled' ? 'calls_disabled' : 'not_possible' });
        }
        break;
      }
      case 'space_call_muted_by_moderator':
        this.handleMutedByModerator(msg);
        break;
      case 'space_call_sfu_token':
        this.handleSfuToken(msg);
        break;
      case 'space_call_sfu_moved':
        // 3510ex: the call's server went — the server pinned the next one.
        if (this.mode === 'sfu' && this.livekit) void this.moveOrMesh(this.livekit);
        break;
      default:
        // 556: everything about the call's questions goes to its own module.
        if (typeof msg.type === 'string' && msg.type.startsWith('space_call_qa_')) this.questions?.handleFrame(msg);
        break;
      case 'space_call_error':
        console.error('[SpaceCallManager] Server-Fehler:', msg.error);
        this.callbacks.onError({
          code: String(msg.error ?? 'unknown'),
          ...(typeof msg.expires_at === 'string' ? { expiresAt: msg.expires_at } : {}),
          ...(typeof msg.reason === 'string' ? { reason: msg.reason } : {}),
          ...(typeof msg.cap === 'number' ? { cap: msg.cap } : {}),
        });
        this.cleanup();
        break;
    }
  }

  // ── Joined: Initialer Call-State vom Server ───────────────────────────

  private async handleJoined(msg: any) {
    const participants: string[] = msg.participants ?? [];
    this.applyModerators(msg);
    // 2956: before the keys go out — the bridge sends a guest's key its own way.
    this.applyGuests(msg);

    // 529: SFU-Eckdaten vom Server uebernehmen. `sfuAvailable` ist nur true, wenn
    // ein SFU-Knoten DIESES Hauses online ist; die Schwelle gibt der Server vor.
    this.participantIds = new Set(participants);
    // 3278: eine mitten im Call weggefallene SFU bleibt fuer diesen Call weg —
    // auch wenn der Server ihren Knoten nach einem Re-Join noch meldet.
    this.sfuAvailable = !this.sfuLost && !!msg.sfuAvailable;
    this.sfuThreshold = typeof msg.sfuThreshold === 'number' ? msg.sfuThreshold : DEFAULT_SFU_THRESHOLD;
    this.sfuUrl = typeof msg.sfuUrl === 'string' ? msg.sfuUrl : null;

    this.setState('active');
    // 556: the server's question state — after a rejoin it may have forgotten it.
    this.questions?.sync();

    // Reconnect geglückt: wir sind wieder beim Signaling angemeldet.
    if (this.reconnecting) {
      this.reconnecting = false;
      this.reconnectAttempt = 0;
      this.callbacks.onReconnectingChange?.(false);
      console.log('[SpaceCallManager] Signaling-Reconnect erfolgreich — re-joined.');
    }

    const others = participants.filter(p => p !== this.myDeviceId);

    // Sender-Key an alle bestehenden Teilnehmer verteilen — transport-unabhaengig.
    // Im Mesh kennen die Empfaenger so unseren Key bei den ersten Frames; im SFU
    // dient derselbe Per-Sender-Key als LiveKit-E2EE-Key (siehe refreshSfuKeys).
    if (this.e2ee && others.length > 0) {
      try { await this.e2ee.distribute(others); }
      catch (err) { console.warn('[SpaceCallManager] Sender-Key-Verteilung fehlgeschlagen', err); }
    }

    // Mesh nur aufbauen, wenn wir (noch) NICHT in den SFU-Modus gehoeren — so
    // bauen wir bei einem grossen Call nicht erst Mesh-PCs auf, die `reconcileMode`
    // sofort wieder abreissen wuerde.
    if (this.mode === 'mesh' && !this.desiredSfu() && !this.sfuStranded) {
      // Mesh-Verbindungen aufbauen. Peers mit einer noch offenen (Neustart-
      // überlebenden) Verbindung überspringen — sonst würden wir das laufende
      // P2P-Mesh unnötig neu aushandeln. Für fehlende Peers gilt die
      // deterministische Initiator-Regel (siehe `shouldInitiateTo`).
      if (!this.meshCarries()) {
        // 3278: nach einem SFU-Verlust nur bis 8 — das Fehlende holt `reconcileMode`.
        this.meshOwed = true;
      } else {
        for (const peerId of others) {
          if (this.meshPeers.has(peerId)) continue;
          if (this.shouldInitiateTo(peerId)) await this.createMeshOffer(peerId);
        }
      }
    } else if (this.mode === 'sfu') {
      // Schon im SFU-Modus (z.B. nach Signaling-Reconnect): die LiveKit-Verbindung
      // laeuft unabhaengig weiter — nur die Keys frisch ziehen.
      void this.refreshSfuKeys();
    }

    this.emitParticipants();
    this.reconcileMode();
  }

  /**
   * Deterministische Mesh-Initiator-Regel: pro Teilnehmer-Paar bietet genau
   * die Seite mit der kleineren Arego-ID an, die andere wartet auf das Offer.
   * Verhindert Glare (beide bieten gleichzeitig an) — besonders nach einem
   * Server-Neustart, wenn alle Geräte quasi gleichzeitig re-joinen.
   */
  private shouldInitiateTo(peerId: string): boolean {
    return (this.myDeviceId ?? '') < peerId;
  }

  // ── Neuer Teilnehmer ──────────────────────────────────────────────────

  private async handleParticipantJoined(msg: any) {
    const peerId = msg.deviceId as string;

    if (peerId !== this.myDeviceId) this.participantIds.add(peerId);
    this.applyGuests(msg);

    // Unseren Sender-Key an den Neuzugang verteilen, damit er unsere Frames
    // ab dem ersten Moment dekodieren kann (Mesh wie SFU).
    if (this.e2ee && peerId !== this.myDeviceId) {
      try { await this.e2ee.distribute([peerId]); }
      catch (err) { console.warn('[SpaceCallManager] Sender-Key-Verteilung an Neu-Peer fehlgeschlagen', err); }
    }

    if (this.mode === 'mesh' && !this.desiredSfu() && !this.sfuStranded) {
      // Mesh-Aufbau symmetrisch zur `handleJoined`-Regel: wenn unsere Arego-ID
      // kleiner ist, bieten wir dem Neuzugang an; sonst warten wir auf dessen
      // Offer (kommt über space_call_sdp). So entsteht pro Paar genau ein Offer.
      if (!this.meshCarries()) {
        // 3278: nach einem SFU-Verlust traegt das Mesh keinen Neunten — der
        // Neue bekommt sein Mesh, sobald einer gegangen ist (`reconcileMode`).
        this.meshOwed = true;
      } else if (peerId !== this.myDeviceId && !this.meshPeers.has(peerId) && this.shouldInitiateTo(peerId)) {
        await this.createMeshOffer(peerId);
      }
    } else if (this.mode === 'sfu' && peerId !== this.myDeviceId) {
      // Im SFU-Modus dem Neuzugang seinen empfangenen Sender-Key zuordnen, sobald
      // er da ist (subscribeKeyChanges feuert ohnehin) — hier ein erster Versuch.
      void this.refreshSfuKeys();
    }

    this.applyModerators(msg);
    this.emitParticipants();
    this.reconcileMode();
  }

  // ── Teilnehmer verlassen ──────────────────────────────────────────────

  private async handleParticipantLeft(msg: any) {
    const peerId = msg.deviceId as string;

    this.participantIds.delete(peerId);
    this.applyGuests(msg);

    // Mesh-Peer aufraeumen
    const peer = this.meshPeers.get(peerId);
    if (peer) {
      this.terminatePeerWorkers(peer);
      peer.pc.close();
      this.meshPeers.delete(peerId);
    }
    this.remoteScreenStreams.delete(peerId);
    this.sfuRemoteStreams.delete(peerId);
    this.earlyIce.delete(peerId);

    // Forward Secrecy: eigenen Sender-Key rotieren + an verbleibende Teilnehmer
    // neu verteilen (analog zum Chat-Pfad, 1175c). Jedes Geraet rotiert seinen
    // eigenen Call-Sender-Key — Haupt- wie Zweit-/Drittgeraet (Aufgabe 49). Greift
    // in beiden Modi (expliziter Refresh unten): im SFU wandert der rotierte
    // eigene Key an LiveKit, der Ausgetretene kann ab dann auch ueber die SFU
    // keine Frames mehr lesen.
    if (this.e2ee) {
      const remaining = Array.from(this.participantIds).filter(id => id !== this.myDeviceId);
      try { await this.e2ee.rotateAndDistribute(remaining); }
      catch (err) { console.warn('[SpaceCallManager] Sender-Key-Rotation nach Leave fehlgeschlagen', err); }
      // Eigenen rotierten Key explizit nachschieben: das Speichern des EIGENEN
      // Sender-Keys feuert kein Storage-Change-Event (nur empfangene Keys tun
      // das) — ohne diesen Aufruf verschluesselten die Encrypt-Worker bis zum
      // naechsten Fremd-Key-Event mit dem alten Key und die Gegenseiten
      // (die den neuen Key schon haben) verwerfen unsere Frames.
      if (this.mode === 'sfu') void this.refreshSfuKeys();
      else void this.refreshAllPeerKeys();
    }

    this.applyModerators(msg);
    this.emitParticipants();
    this.reconcileMode();
  }

  // ── SFU-Modus: Umschaltung Mesh ↔ SFU (Aufgabe 529) ──────────────────────

  /**
   * Soll der Call (mit der aktuellen Teilnehmerzahl) ueber die SFU laufen?
   * Reine Funktion von (sfuAvailable, sfuThreshold, Teilnehmerzahl) — alle
   * Clients rechnen dasselbe Ergebnis aus derselben Server-Teilnehmerliste und
   * schalten darum konsistent. Bis einschliesslich der Schwelle bleibt es Mesh;
   * ab Schwelle+1 (und nur mit online SFU-Knoten) geht es auf die SFU.
   */
  private desiredSfu(): boolean {
    return this.sfuAvailable && this.participantIds.size > this.sfuThreshold;
  }

  /**
   * Gleicht den tatsaechlichen Modus an den gewuenschten an. Wird nach jeder
   * Roster-Aenderung (joined / participant_joined / participant_left) gerufen.
   * Ueberlappende Wechsel sind durch `sfuTransitioning` ausgeschlossen.
   */
  private reconcileMode(): void {
    if (this.state !== 'active' || this.sfuTransitioning) return;
    const wantSfu = this.desiredSfu();
    if (wantSfu && this.mode === 'mesh') void this.switchToSfu();
    else if (!wantSfu && this.mode === 'sfu') void this.switchToMesh();
    // 3278: das Mesh nach einem SFU-Verlust — sofort, oder sobald genug gegangen sind.
    else if (this.meshOwed && this.participantIds.size <= MESH_PARTICIPANT_CAP) void this.switchToMesh();
  }

  /**
   * 3278: Die SFU ist mitten im Call weg (LiveKit `Disconnected`, ohne dass wir
   * getrennt haben). Nicht wieder auf sie wechseln — `sfuAvailable` faellt fuer
   * diesen Call — und zurueck aufs Mesh; `switchToMesh` entscheidet, ob es traegt.
   * Laeuft gerade ein Wechsel, zieht dessen `finally` den Modus nach.
   */
  private handleSfuLost(livekit: LiveKitManager): void {
    if (this.livekit !== livekit || this.state !== 'active' || this.shuttingDown) return;
    void this.moveOrMesh(livekit);
  }

  /**
   * 3510ex: the call's server is gone (LiveKit lost, or the server says the
   * call moved). First a token for the server the call is pinned to now — the
   * house may have another one (3510ew) — and over to it; only when that fails
   * the SFU is lost for this call and the mesh takes over as before (3278).
   */
  private async moveOrMesh(livekit: LiveKitManager): Promise<void> {
    if (this.sfuMoving || this.livekit !== livekit || this.state !== 'active' || this.shuttingDown) return;
    this.sfuMoving = true;
    try {
      if (await this.moveSfu(livekit)) return;
      if (this.livekit !== livekit || this.state !== 'active' || this.shuttingDown) return;
      console.warn('[SpaceCallManager] SFU mitten im Call weg — zurueck aufs Mesh (Teilnehmer:', this.participantIds.size, ')');
      this.markSfuLost();
      this.reconcileMode();
    } finally {
      this.sfuMoving = false;
    }
  }

  /** 3510ex: a token for the call's (new) server, connect, keys and tracks over; the old connection goes. `true` on success. */
  private async moveSfu(old: LiveKitManager): Promise<boolean> {
    let next: LiveKitManager | null = null;
    try {
      const { url, token } = await this.requestSfuToken();
      next = await this.newLiveKit();
      await next.connect(url, token);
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
      console.log('[SpaceCallManager] SFU-Server gewechselt (Teilnehmer:', this.participantIds.size, ')');
      this.emitParticipants();
      return true;
    } catch (err) {
      console.warn('[SpaceCallManager] kein anderer SFU-Server', err);
      try { next?.disconnect(); } catch { /* ok */ }
      return false;
    }
  }

  /** 3278: Traegt das Mesh die Teilnehmerzahl? Ohne SFU-Verlust gilt die Schwelle wie bisher. */
  private meshCarries(): boolean {
    return !this.sfuLost || this.participantIds.size <= MESH_PARTICIPANT_CAP;
  }

  /** 3278: Diese SFU nicht wieder versuchen; das Mesh steht aus. */
  private markSfuLost(): void {
    this.sfuLost = true;
    this.sfuAvailable = false;
    this.meshOwed = true;
  }

  private setSfuStranded(stranded: boolean): void {
    if (this.sfuStranded === stranded) return;
    this.sfuStranded = stranded;
    this.callbacks.onSfuStrandedChange?.(stranded);
  }

  /** One LiveKit connection with this call's callbacks (3510ex: also for a move to the next server). */
  private async newLiveKit(): Promise<LiveKitManager> {
    // Die SFU-Bibliothek wird erst hier geholt statt beim App-Start: sie ist
    // das groesste Fremd-Paket der App und wird nur gebraucht, wenn ein
    // Gruppen-Anruf ueber die Schwelle waechst (DEFAULT_SFU_THRESHOLD). Der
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
  private async switchToSfu(): Promise<void> {
    if (this.mode === 'sfu' || this.sfuTransitioning || !this.spaceId) return;
    this.sfuTransitioning = true;
    let livekit: LiveKitManager | null = null;
    try {
      const { url, token } = await this.requestSfuToken();
      livekit = await this.newLiveKit();

      await livekit.connect(url, token);

      // Wurde der Call waehrend des Token-Holens/Connects beendet (leave/cleanup
      // hat `this.livekit=null`/`mode='mesh'` schon gesetzt), die frisch
      // verbundene SFU sofort wieder trennen — sonst bliebe eine besitzerlose
      // LiveKit-Verbindung offen (Leak).
      if (this.state !== 'active' || this.shuttingDown) {
        try { livekit.disconnect(); } catch { /* ok */ }
        return;
      }

      // Modus erst NACH erfolgreichem Connect umstellen — bis hierhin koennen wir
      // sauber im Mesh bleiben, falls der Connect scheitert.
      this.livekit = livekit;
      this.mode = 'sfu';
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

      console.log('[SpaceCallManager] Modus → SFU (Teilnehmer:', this.participantIds.size, ')');
      this.emitParticipants();
      this.callbacks.onSfuJoined?.();
    } catch (err) {
      console.warn('[SpaceCallManager] SFU-Wechsel fehlgeschlagen — bleibe Mesh:', err);
      // Teil-Verbindung sauber abbauen, im Mesh bleiben.
      try { livekit?.disconnect(); } catch { /* ok */ }
      if (this.livekit === livekit) this.livekit = null;
      if (this.mode === 'sfu') this.mode = 'mesh';
      // 3278: Ueber der Schwelle baut niemand das Mesh zu den Neuen — das holt
      // `reconcileMode` im `finally` nach, statt den Call halb stehen zu lassen.
      // Traegt es die Zahl nicht, steht der Call ohne Medien und sagt es.
      if (this.state === 'active' && !this.shuttingDown) {
        this.markSfuLost();
        if (!this.meshCarries()) { this.setSfuStranded(true); this.emitParticipants(); }
      }
    } finally {
      this.sfuTransitioning = false;
      // Hat sich das Roster waehrend des Wechsels geaendert, jetzt nachziehen.
      this.reconcileMode();
    }
  }

  /**
   * SFU → Mesh: LiveKit trennen und das 8er-Mesh zu den verbliebenen Teilnehmern
   * neu aufbauen (deterministische Initiator-Regel). Greift, wenn die
   * Teilnehmerzahl wieder auf/unter die Schwelle faellt — und wenn die SFU
   * mitten im Call wegfaellt (3278): dann nur bis `MESH_PARTICIPANT_CAP`,
   * darueber bleibt der Call ohne Medien stehen (`sfuStranded`), bis genug
   * gegangen sind.
   */
  private async switchToMesh(): Promise<void> {
    if ((this.mode === 'mesh' && !this.meshOwed) || this.sfuTransitioning) return;
    this.sfuTransitioning = true;
    try {
      try { this.livekit?.disconnect(); } catch { /* ok */ }
      this.livekit = null;
      this.sfuRemoteStreams.clear();
      // SFU-Remote-Screen-Streams verwerfen — ihre Tracks sind mit dem Disconnect
      // tot; das Mesh fuellt `remoteScreenStreams` bei Bedarf neu (sonst bliebe
      // ein eingefrorenes Screen-Bild stehen). Holt ein laufendes Mesh nur
      // Fehlende nach (3278), bleiben seine Screen-Streams stehen.
      if (this.mode === 'sfu') this.remoteScreenStreams.clear();
      this.mode = 'mesh';

      if (!this.meshCarries()) {
        console.warn('[SpaceCallManager] SFU weg, zu viele fuers Mesh (Teilnehmer:', this.participantIds.size, ')');
        this.setSfuStranded(true);
        this.emitParticipants();
        return;
      }
      this.meshOwed = false;
      this.setSfuStranded(false);

      const others = Array.from(this.participantIds).filter(id => id !== this.myDeviceId);
      if (this.e2ee && others.length > 0) {
        try { await this.e2ee.distribute(others); }
        catch (err) { console.warn('[SpaceCallManager] Sender-Key-Verteilung (SFU→Mesh) fehlgeschlagen', err); }
      }
      for (const peerId of others) {
        if (this.meshPeers.has(peerId)) continue;
        if (this.shouldInitiateTo(peerId)) await this.createMeshOffer(peerId);
      }

      console.log('[SpaceCallManager] Modus → Mesh (Teilnehmer:', this.participantIds.size, ')');
      this.emitParticipants();
    } finally {
      this.sfuTransitioning = false;
      this.reconcileMode();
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
    for (const peerId of this.participantIds) {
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
   */
  private async requestSfuToken(): Promise<{ url: string; token: string }> {
    // 3299: the node wants our admission ticket (signed after the ban check,
    // checked offline by the node). Without one the request still goes — the
    // node refuses it, and we stay in the mesh.
    const admission = this.spaceId ? await spaceAdmissionTicket(this.spaceId) : null;
    return new Promise((resolve, reject) => {
      const requestId = `sfu-${this.myDeviceId ?? 'x'}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        this.sfuTokenWaiters.delete(requestId);
        reject(new Error('SFU-Token Timeout'));
      }, SFU_TOKEN_TIMEOUT_MS);
      this.sfuTokenWaiters.set(requestId, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.wsSend({ type: 'space_call_sfu_token_request', spaceId: this.spaceId, requestId, ...(admission ? { admission } : {}) });
    });
  }

  /** Antwort auf eine SFU-Token-Anfrage einsortieren (url+token oder Absage). */
  private handleSfuToken(msg: any): void {
    const requestId = msg.requestId != null ? String(msg.requestId) : '';
    const waiter = this.sfuTokenWaiters.get(requestId);
    if (!waiter) return; // unbekannt / abgelaufen
    this.sfuTokenWaiters.delete(requestId);
    if (msg.error) { waiter.reject(new Error(String(msg.error))); return; }
    if (typeof msg.url !== 'string' || typeof msg.token !== 'string') {
      waiter.reject(new Error('SFU-Token unvollstaendig'));
      return;
    }
    waiter.resolve({ url: msg.url, token: msg.token });
  }

  /** Alle Mesh-PCs schliessen + Worker beenden (beim Wechsel auf SFU). */
  private teardownMesh(): void {
    for (const peer of this.meshPeers.values()) {
      this.terminatePeerWorkers(peer);
      peer.pc.onconnectionstatechange = null;
      peer.pc.onicecandidate = null;
      peer.pc.ontrack = null;
      try { peer.pc.close(); } catch { /* ok */ }
    }
    this.meshPeers.clear();
    this.earlyIce.clear();
  }

  // ── Mesh: SDP Handling ────────────────────────────────────────────────

  private async createMeshOffer(peerId: string) {
    const iceServers = await buildIceServers();
    const pc = new RTCPeerConnection({ iceServers });
    const remoteStream = new MediaStream();

    const meshPeer: MeshPeer = {
      deviceId: peerId,
      pc,
      remoteStream,
      pendingIce: this.takeEarlyIce(peerId),
      encryptWorkers: [],
      decryptWorkers: [],
    };
    this.meshPeers.set(peerId, meshPeer);

    this.setupMeshPcCallbacks(meshPeer);

    // Lokale Tracks hinzufuegen
    const localStream = this.media.getStream();
    if (localStream) {
      localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    }

    // E2EE: per-Peer keying ueber Insertable Streams
    await this.setupInsertableStreams(meshPeer);

    // Offer erstellen und senden — 448bs: SDP versiegelt, Server sieht keine IP.
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    const sealedSdp = await this.sealOutgoing(offer.sdp ?? '');
    if (!sealedSdp) {
      // Halb aufgebauten Peer entfernen — ein haengender Eintrag wuerde den
      // Neuaufbau blockieren (handleJoined ueberspringt vorhandene meshPeers).
      console.warn('[SpaceCallManager] Offer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
      this.terminatePeerWorkers(meshPeer);
      try { pc.close(); } catch { /* ok */ }
      this.meshPeers.delete(peerId);
      return;
    }
    this.wsSend({
      type: 'space_call_sdp',
      spaceId: this.spaceId,
      targetId: peerId,
      sdpType: 'offer',
      ...(sealedSdp === 'plain' ? { sdp: offer.sdp } : { sealedSdp }),
    });
  }

  private async handleSdp(msg: any) {
    const fromId = msg.fromId as string;
    const sdpType = msg.sdpType as 'offer' | 'answer';

    // 448bs: SDP entsiegeln (oder Alt-Client-Klartext). Fehlt der Sender-Key des
    // Absenders noch, puffern und beim nächsten Key-Wechsel erneut versuchen.
    const resolved = await this.resolveIncoming(fromId, msg.sealedSdp, msg.sdp);
    if (resolved === 'buffer') { this.bufferSealedSignal(msg); return; }
    if (!resolved) return;
    const sdp = resolved.text;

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
      if (existing && existing.pc.signalingState !== 'closed' && existing.pc.remoteDescription) {
        try {
          await this.answerRenegotiation(existing, sdp);
          return;
        } catch (err) {
          // Not a renegotiation of THIS connection (the other side started a
          // fresh one, e.g. after its own restart): fall through and replace it.
          console.warn('[SpaceCallManager] Renegotiation fehlgeschlagen — Verbindung wird neu aufgebaut', err);
        }
      }
      // A half-built entry (no remote description yet) is replaced — closed
      // first, and with its callbacks detached, so its later 'failed' cannot
      // delete the new entry.
      if (existing) {
        existing.pc.onconnectionstatechange = null;
        existing.pc.onicecandidate = null;
        existing.pc.ontrack = null;
        this.terminatePeerWorkers(existing);
        try { existing.pc.close(); } catch { /* ok */ }
        this.meshPeers.delete(fromId);
        this.remoteScreenStreams.delete(fromId);
      }

      // Incoming Offer — erstelle Answer
      const iceServers = await buildIceServers();
      const pc = new RTCPeerConnection({ iceServers });
      const remoteStream = new MediaStream();

      const meshPeer: MeshPeer = {
        deviceId: fromId,
        pc,
        remoteStream,
        pendingIce: this.takeEarlyIce(fromId),
        encryptWorkers: [],
        decryptWorkers: [],
      };
      this.meshPeers.set(fromId, meshPeer);
      this.setupMeshPcCallbacks(meshPeer);

      // Lokale Tracks hinzufuegen
      const localStream = this.media.getStream();
      if (localStream) {
        localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
      }

      // E2EE
      await this.setupInsertableStreams(meshPeer);

      await pc.setRemoteDescription({ type: 'offer', sdp });

      // Gepufferte ICE Candidates
      for (const candidate of meshPeer.pendingIce) {
        try { await pc.addIceCandidate(candidate); } catch { /* ok */ }
      }
      meshPeer.pendingIce = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      const sealedSdp = await this.sealOutgoing(answer.sdp ?? '');
      if (!sealedSdp) {
        console.warn('[SpaceCallManager] Answer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
        this.terminatePeerWorkers(meshPeer);
        try { pc.close(); } catch { /* ok */ }
        this.meshPeers.delete(fromId);
        return;
      }
      this.wsSend({
        type: 'space_call_sdp',
        spaceId: this.spaceId,
        targetId: fromId,
        sdpType: 'answer',
        ...(sealedSdp === 'plain' ? { sdp: answer.sdp } : { sealedSdp }),
      });

      this.emitParticipants();
    } else if (sdpType === 'answer') {
      const peer = this.meshPeers.get(fromId);
      if (!peer) return;
      // An answer only fits an offer of ours that is still open.
      if (peer.pc.signalingState !== 'have-local-offer') return;

      await peer.pc.setRemoteDescription({ type: 'answer', sdp });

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
   * "polite" — it rolls its own offer back, answers, and offers again; the
   * other side keeps its offer and ignores the incoming one.
   */
  private async answerRenegotiation(peer: MeshPeer, sdp: string): Promise<void> {
    const { pc } = peer;
    let rolledBack = false;
    if (pc.signalingState === 'have-local-offer') {
      const polite = (this.myDeviceId ?? '') < peer.deviceId;
      if (!polite) return;
      await pc.setLocalDescription({ type: 'rollback' });
      rolledBack = true;
    }
    await pc.setRemoteDescription({ type: 'offer', sdp });
    for (const candidate of peer.pendingIce) {
      try { await pc.addIceCandidate(candidate); } catch { /* ok */ }
    }
    peer.pendingIce = [];
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    const sealedSdp = await this.sealOutgoing(answer.sdp ?? '');
    if (!sealedSdp) {
      console.warn('[SpaceCallManager] Renegotiation-Answer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
      return;
    }
    this.wsSend({
      type: 'space_call_sdp',
      spaceId: this.spaceId,
      targetId: peer.deviceId,
      sdpType: 'answer',
      ...(sealedSdp === 'plain' ? { sdp: answer.sdp } : { sealedSdp }),
    });
    this.pruneEndedRemoteScreen(peer);
    if (rolledBack) await this.sendMeshOffer(peer);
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

  /** Create, seal and send a (re)negotiation offer on an established peer. */
  private async sendMeshOffer(peer: MeshPeer): Promise<void> {
    if (peer.pc.signalingState === 'closed') return;
    const offer = await peer.pc.createOffer();
    await peer.pc.setLocalDescription(offer);
    const sealedSdp = await this.sealOutgoing(offer.sdp ?? '');
    if (!sealedSdp) {
      console.warn('[SpaceCallManager] Renegotiation-Offer nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
      return;
    }
    this.wsSend({
      type: 'space_call_sdp',
      spaceId: this.spaceId,
      targetId: peer.deviceId,
      sdpType: 'offer',
      ...(sealedSdp === 'plain' ? { sdp: offer.sdp } : { sealedSdp }),
    });
  }

  private async handleIce(msg: any) {
    const fromId = msg.fromId as string;

    // 448bs: ICE-Kandidat entsiegeln (oder Alt-Client-Klartext); fehlt der
    // Sender-Key des Absenders, puffern und beim Key-Wechsel erneut versuchen.
    const resolved = await this.resolveIncoming(fromId, msg.sealedCandidate, msg.candidate);
    if (resolved === 'buffer') { this.bufferSealedSignal(msg); return; }
    if (!resolved) return;
    let candidate: RTCIceCandidateInit;
    try { candidate = msg.sealedCandidate ? JSON.parse(resolved.text) : (msg.candidate as RTCIceCandidateInit); }
    catch { return; }

    const peer = this.meshPeers.get(fromId);
    if (!peer) {
      // The offer is still on its way (or being built) — keep the candidate
      // for the peer entry instead of dropping it. Bounded per sender and in
      // the number of senders.
      if (!this.earlyIce.has(fromId) && this.earlyIce.size >= 64) return;
      const list = this.earlyIce.get(fromId) ?? [];
      if (list.length < 64) list.push(candidate);
      this.earlyIce.set(fromId, list);
      return;
    }

    if (!peer.pc.remoteDescription) {
      peer.pendingIce.push(candidate);
    } else {
      try { await peer.pc.addIceCandidate(candidate); } catch { /* ok */ }
    }
  }

  private setupMeshPcCallbacks(meshPeer: MeshPeer) {
    const { pc, remoteStream, deviceId } = meshPeer;

    pc.ontrack = ({ track, receiver }) => {
      console.log(`[SpaceCallManager] Mesh ontrack von ${deviceId}:`, track.kind, track.label);

      // Decrypt-Worker fuer diesen Receiver setzen (RTCRtpReceiver existiert
      // erst nach SDP-Aushandlung — daher hier statt in setupInsertableStreams).
      void this.attachDecryptWorker(meshPeer, receiver);

      // Screen-Share-Track erkennen: zweiter Video-Track
      const existingVideoTracks = remoteStream.getVideoTracks();
      if (track.kind === 'video' && existingVideoTracks.length > 0) {
        const screenStream = new MediaStream([track]);
        this.remoteScreenStreams.set(deviceId, screenStream);
        track.onended = () => {
          this.remoteScreenStreams.delete(deviceId);
          this.emitParticipants();
        };
        this.emitParticipants();
        return;
      }

      remoteStream.addTrack(track);
      // Neuen Stream erzeugen damit React re-rendert
      meshPeer.remoteStream = new MediaStream(remoteStream.getTracks());
      this.emitParticipants();
    };

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        // 448bs: ICE-Kandidat versiegeln — er trägt IP/Port, die der Server nicht
        // sehen soll. Fehlt der eigene Key bei aktivem E2EE, wird der Kandidat
        // verworfen (fail-closed) statt Klartext gesendet.
        void (async () => {
          const sealedCandidate = await this.sealOutgoing(JSON.stringify(candidate.toJSON()));
          if (!sealedCandidate) {
            console.warn('[SpaceCallManager] ICE-Kandidat nicht gesendet — Call-Sender-Key fehlt (fail-closed)');
            return;
          }
          this.wsSend({
            type: 'space_call_ice',
            spaceId: this.spaceId,
            targetId: deviceId,
            ...(sealedCandidate === 'plain' ? { candidate: candidate.toJSON() } : { sealedCandidate }),
          });
        })();
      }
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      console.log(`[SpaceCallManager] Mesh PC ${deviceId} connectionState:`, s);
      if (s === 'disconnected' || s === 'failed') {
        // Peer-Verbindung verloren — aufraeumen
        this.terminatePeerWorkers(meshPeer);
        pc.close();
        this.meshPeers.delete(deviceId);
        this.emitParticipants();
      }
    };
  }

  // ── E2EE: Insertable Streams (per-Peer Sender-Key) ────────────────────

  /**
   * Setzt Encrypt-Worker fuer alle aktuellen Sender des Mesh-Peers auf —
   * Sender-Pfad verschluesselt mit unserem eigenen Call-Sender-Key (`loadOwnKey`).
   * Decrypt-Worker pro Receiver werden lazy im `pc.ontrack`-Callback haengen
   * (`attachDecryptWorker`), weil `RTCRtpReceiver`-Instanzen erst nach
   * SDP-Aushandlung existieren.
   *
   * Wenn der eigene Key noch nicht da ist, verwirft der Encrypt-Worker die
   * Frames (fail-closed — nie Klartext senden); sobald der Key per
   * `subscribeKeyChanges` eintrudelt, schiebt `refreshAllPeerKeys` ihn via
   * `setKey` nach und die Medien laufen an. Ohne E2EE-Hooks (`this.e2ee`
   * fehlt) wird gar kein Transform angehaengt — dann bleibt es beim reinen
   * DTLS-SRTP-Schutz der P2P-Strecke.
   *
   * `encryptedInsertableStreams` in der `RTCConfiguration` wird bewusst NICHT
   * gesetzt — wir nutzen ausschliesslich die moderne `RTCRtpScriptTransform`-API
   * (Chrome 110+, Safari 15.4+, Firefox 117+). Der Legacy-`createEncodedStreams`-Pfad
   * unterstuetzt kein Key-Update zur Laufzeit und ist mit 25c entfernt.
   */
  private async setupInsertableStreams(meshPeer: MeshPeer) {
    if (typeof RTCRtpScriptTransform === 'undefined') {
      console.warn('[SpaceCallManager] RTCRtpScriptTransform nicht verfuegbar — E2EE inaktiv');
      return;
    }

    const ownKey = this.e2ee ? await this.e2ee.loadOwnKey().catch(() => null) : null;

    const senders = meshPeer.pc.getSenders();
    for (const sender of senders) {
      if (!sender.track) continue;
      this.attachEncryptWorker(meshPeer, sender, ownKey);
    }

    console.log(
      `[SpaceCallManager] E2EE Peer ${meshPeer.deviceId}: %d sender (ownKey=%s)`,
      meshPeer.encryptWorkers.length,
      !!ownKey,
    );
  }

  /**
   * Haengt einen Encrypt-Worker an einen einzelnen Sender — gemeinsam genutzt
   * von `setupInsertableStreams` (PC-Aufbau) und `addScreenTrackToMesh` (spaeter
   * hinzugefuegter Screen-Track). Ohne diesen Schritt geht der Track unverschluesselt
   * raus, waehrend die Gegenseite jeden Receiver entschluesselt — der Frame
   * faellt die AES-GCM-Auth durch und wird verworfen (Screen-Share kaeme nie an).
   */
  private attachEncryptWorker(meshPeer: MeshPeer, sender: RTCRtpSender, ownKey: Uint8Array | null) {
    if (typeof RTCRtpScriptTransform === 'undefined') return;
    // Ohne E2EE-Hooks keinen Worker anhaengen: der Worker ist fail-closed
    // (droppt ohne Key) und wuerde sonst jeden Nicht-E2EE-Call stummschalten.
    if (!this.e2ee) return;
    const worker = new Worker(
      new URL('./e2ee-worker.ts', import.meta.url),
      { type: 'module' },
    );
    if (ownKey) worker.postMessage({ type: 'setKey', keyData: ownKey });
    sender.transform = new RTCRtpScriptTransform(worker, { operation: 'encrypt' });
    meshPeer.encryptWorkers.push(worker);
  }

  /**
   * Haengt einen Decrypt-Worker an einen frisch aufgetauchten Receiver —
   * gerufen aus `pc.ontrack`. Der Worker bekommt den empfangenen Sender-Key
   * des Peers (sofern bereits in `aregoland_received_sender_keys` liegt);
   * Spaetzuendung erledigt `refreshAllPeerKeys` ueber `setKey`-postMessage.
   */
  private async attachDecryptWorker(meshPeer: MeshPeer, receiver: RTCRtpReceiver) {
    if (typeof RTCRtpScriptTransform === 'undefined') return;
    if (!this.e2ee) return;
    const peerKey = this.e2ee ? await this.e2ee.loadPeerKey(meshPeer.deviceId).catch(() => null) : null;
    const worker = new Worker(
      new URL('./e2ee-worker.ts', import.meta.url),
      { type: 'module' },
    );
    if (peerKey) worker.postMessage({ type: 'setKey', keyData: peerKey });
    receiver.transform = new RTCRtpScriptTransform(worker, { operation: 'decrypt' });
    meshPeer.decryptWorkers.push(worker);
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

  private terminatePeerWorkers(peer: MeshPeer) {
    for (const w of peer.encryptWorkers) w.terminate();
    for (const w of peer.decryptWorkers) w.terminate();
    peer.encryptWorkers = [];
    peer.decryptWorkers = [];
  }

  // ── Call verlassen ────────────────────────────────────────────────────

  async leave(): Promise<void> {
    if (this.state === 'idle' || this.state === 'leaving') return;

    this.setState('leaving');

    // Server informieren
    this.wsSend({
      type: 'space_call_leave',
      spaceId: this.spaceId,
    });

    this.cleanup();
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

  /** Teilnehmer kicken (nur Moderator). */
  /**
   * 2956: Ask the server for a call-only seat for one person (all his
   * devices) in THIS running house call. Never writes the roster — the seat
   * lives on the call and dies with it. Resolves with the devices that got a
   * seat, or the reason why none did.
   */
  admitGuest(deviceIds: string[]): Promise<GuestAdmission> {
    if (this.state !== 'active' || !this.spaceId || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ refused: 'no_answer' });
    }
    const requestId = crypto.randomUUID();
    return new Promise((resolveAdmission) => {
      const timer = setTimeout(() => {
        if (this.pendingAdmissions.delete(requestId)) resolveAdmission({ refused: 'no_answer' });
      }, GUEST_ADMISSION_TIMEOUT_MS);
      this.pendingAdmissions.set(requestId, (a) => { clearTimeout(timer); resolveAdmission(a); });
      this.wsSend({ type: 'space_call_admit_guest', spaceId: this.spaceId, requestId, deviceIds });
    });
  }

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

  private handleKicked() {
    console.log('[SpaceCallManager] Gekickt vom Moderator');
    this.callbacks.onKicked();
    this.cleanup();
  }

  private handleMutedByModerator(msg: any) {
    const track = (msg.track as 'audio' | 'video') ?? 'audio';
    console.log('[SpaceCallManager] Gemutet vom Moderator:', track);

    if (track === 'audio') {
      const audioTrack = this.media.getStream()?.getAudioTracks()[0];
      if (audioTrack) audioTrack.enabled = false;
    } else {
      const videoTrack = this.media.getStream()?.getVideoTracks()[0];
      if (videoTrack) videoTrack.enabled = false;
    }

    this.callbacks.onMutedByModerator(track);
  }

  // ── Media Controls ────────────────────────────────────────────────────

  toggleMic(): boolean {
    return this.media.toggleMic();
  }

  toggleCamera(): boolean {
    return this.media.toggleCamera();
  }

  isMicEnabled(): boolean { return this.media.isMicEnabled(); }
  isCameraEnabled(): boolean { return this.media.isCameraEnabled(); }

  async switchCamera(): Promise<void> {
    const newTrack = await this.media.switchCamera();
    if (!newTrack) return;

    if (this.mode === 'sfu' && this.livekit) {
      // Im SFU-Modus den Kamera-Track in der LiveKit-Publication tauschen.
      await this.livekit.replaceCameraTrack(newTrack);
    } else {
      // Track bei allen Mesh-Peers ersetzen
      for (const [, peer] of this.meshPeers) {
        const sender = peer.pc.getSenders().find(s => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(newTrack);
        }
      }
    }

    this.callbacks.onLocalStream(this.media.getStream());
  }

  // ── Screen Sharing ────────────────────────────────────────────────────

  /**
   * Screen Sharing starten. Nur ab FSK >= 16, nur im aktiven Call.
   * Screen-Share ist ein separater Video-Track (ersetzt nicht die Kamera).
   */
  async startScreenShare(): Promise<void> {
    if (this.state !== 'active') {
      console.warn('[SpaceCallManager] startScreenShare — Call nicht aktiv');
      return;
    }
    if (this.screenSharing) {
      console.warn('[SpaceCallManager] startScreenShare — bereits aktiv');
      return;
    }
    if (!SpaceCallManager.isScreenShareSupported()) {
      this.callbacks.onError({ code: 'screenshare_unsupported' });
      return;
    }
    // FSK gate here as well, not only in the overlay: other callers start the
    // share directly, and the rule is "Nur ab FSK >= 16".
    // 2943cx: the stricter of the stored level and the last server answer (D8).
    if (loadFskLevel() < 16) {
      console.warn('[SpaceCallManager] startScreenShare — erst ab FSK 16');
      return;
    }

    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });

      const screenTrack = this.screenStream.getVideoTracks()[0];
      if (!screenTrack) {
        this.callbacks.onError({ code: 'screenshare_no_track' });
        return;
      }
      // 571 sensors-Sonde: Bildschirm-Freigabe an.
      logDiag('sensors', 'screen share on');

      // Track-Ende erkennen (User klickt "Sharing beenden" im Browser-Dialog)
      screenTrack.onended = () => {
        this.stopScreenShare();
      };

      // Tab-Wechsel: automatisch stoppen
      this.visibilityHandler = () => {
        if (document.hidden && this.screenSharing) {
          console.log('[SpaceCallManager] Tab versteckt — Screen Sharing gestoppt');
          this.stopScreenShare();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);

      // Track verbreiten — im SFU-Modus ueber die SFU publishen, sonst ans Mesh.
      if (this.mode === 'sfu' && this.livekit) {
        await this.livekit.publishScreenTrack(screenTrack);
      } else {
        await this.addScreenTrackToMesh(screenTrack);
      }

      // No separate notice to the peers: the server relays no such frame. In
      // mesh mode the renegotiated track itself announces the share (ontrack),
      // in SFU mode the publication does.

      this.screenSharing = true;
      this.callbacks.onScreenShareChange(true, this.myDeviceId!);
      console.log('[SpaceCallManager] Screen Sharing gestartet');
    } catch (err) {
      // User hat Dialog abgebrochen — kein Fehler
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        console.log('[SpaceCallManager] Screen-Share vom User abgebrochen');
        return;
      }
      console.error('[SpaceCallManager] Screen Sharing Fehler:', err);
      this.callbacks.onError({ code: 'screenshare_failed' });
    }
  }

  /** Screen Sharing beenden. */
  stopScreenShare(): void {
    if (!this.screenSharing) return;

    // Visibility-Listener entfernen
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }

    // Screen-Track stoppen
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
      // 571 sensors-Sonde: Bildschirm-Freigabe aus.
      logDiag('sensors', 'screen share off');
    }

    // Track entfernen — SFU-Publication aufloesen bzw. von den Mesh-Peers nehmen
    // (dort mit Renegotiation, damit die Gegenseite das Ende erfährt).
    if (this.mode === 'sfu' && this.livekit) {
      void this.livekit.unpublishScreenTrack();
    } else {
      this.removeScreenTrackFromMesh();
    }

    this.screenStream = null;
    this.screenSharing = false;
    this.callbacks.onScreenShareChange(false, this.myDeviceId!);
    console.log('[SpaceCallManager] Screen Sharing gestoppt');
  }

  private async addScreenTrackToMesh(screenTrack: MediaStreamTrack): Promise<void> {
    const ownKey = this.e2ee ? await this.e2ee.loadOwnKey().catch(() => null) : null;
    for (const [, peer] of this.meshPeers) {
      const sender = peer.pc.addTrack(screenTrack, this.screenStream!);
      // Spaeter hinzugefuegter Track braucht denselben Encrypt-Worker wie die
      // PC-Aufbau-Sender — sonst geht er unverschluesselt raus und die Gegenseite
      // verwirft den Frame (AES-GCM-Auth-Fehler).
      this.attachEncryptWorker(peer, sender, ownKey);
      // Renegotiation noetig — neuen Offer erstellen (448bs: SDP versiegelt),
      // in derselben Reihenfolge je Peer wie eingehende SDP.
      this.queueSdpTask(peer.deviceId, () => this.sendMeshOffer(peer));
    }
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
  }

  /** Like `wsSend`, and says whether the frame went out (556). */
  private wsTrySend(msg: object): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    try { this.ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  // ── Cleanup ───────────────────────────────────────────────────────────

  private cleanup() {
    // Reconnect-Schleife stoppen — der Anruf endet bewusst.
    this.shuttingDown = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.reconnecting) {
      this.reconnecting = false;
      this.callbacks.onReconnectingChange?.(false);
    }
    this.reconnectAttempt = 0;

    // Screen Sharing aufraeumen
    if (this.screenSharing) {
      this.stopScreenShare();
    }
    this.remoteScreenStreams.clear();

    // Mesh aufraeumen
    for (const peer of this.meshPeers.values()) {
      this.terminatePeerWorkers(peer);
      peer.pc.close();
    }
    this.meshPeers.clear();
    this.earlyIce.clear();
    this.sdpChains.clear();

    // SFU aufraeumen (Aufgabe 529)
    if (this.livekit) {
      try { this.livekit.disconnect(); } catch { /* ok */ }
      this.livekit = null;
    }
    this.sfuRemoteStreams.clear();
    for (const waiter of this.sfuTokenWaiters.values()) {
      try { waiter.reject(new Error('Call beendet')); } catch { /* ok */ }
    }
    this.sfuTokenWaiters.clear();
    this.sfuTransitioning = false;
    this.mode = 'mesh';
    this.sfuLost = false;
    this.meshOwed = false;
    this.setSfuStranded(false);
    this.sfuAvailable = false;
    this.sfuThreshold = DEFAULT_SFU_THRESHOLD;
    this.sfuUrl = null;
    this.participantIds.clear();

    // 556: the questions end with the call.
    if (this.questions) {
      this.questions.destroy();
      this.questions = null;
      this.callbacks.onQuestionsChange?.(EMPTY_CALL_QUESTIONS);
    }

    // E2EE Subscription aufloesen
    if (this.e2eeUnsubscribe) {
      try { this.e2eeUnsubscribe(); } catch { /* ok */ }
      this.e2eeUnsubscribe = null;
    }
    this.e2ee = null;

    // Media stoppen
    this.media.cleanup();
    this.callbacks.onLocalStream(null);

    // WebSocket schliessen
    if (this.ws) {
      this.ws.onclose = null; // Prevent recursive cleanup
      this.ws.close();
      this.ws = null;
    }

    this.spaceId = null;
    this.moderatorId = null;
    this.moderatorIds = new Set();
    // 2956: guests and open admissions end with the call.
    for (const settle of this.pendingAdmissions.values()) settle({ refused: 'no_answer' });
    this.pendingAdmissions.clear();
    if (this.guestIds.size > 0) {
      this.guestIds = new Set();
      this.callbacks.onGuestsChange?.([]);
    }

    this.setState('idle');
    this.emitParticipants();
  }

  /** Manager komplett zerstoeren (bei Unmount). */
  destroy() {
    if (this.state !== 'idle') {
      this.leave();
    }
    this.callbacks = null!;
  }
}
