/**
 * SignalingMux — EINE WebSocket ohne Sitzung, die mehrere logische Rooms multiplext.
 *
 * WARUM (Aufgabe 740): Bis hierher hielt die App pro Chat-Pair-Room (p2p-manager)
 * UND pro Eigengerät (device-sync-mesh) eine EIGENE Signaling-WS — 6-7 parallele
 * Sockets zum selben Server, die beim App-Aufwachen alle gleichzeitig neu
 * verbinden (Verbindungs-Sturm, Anruf-Diagnose Support #75). Der Mux legt sie auf
 * EINE Leitung: ein Reconnect statt 6-7, ein Heartbeat-Takt statt sieben, und der
 * Server hält bei Millionen Nutzern ~1 Verbindung pro Gerät statt ~7-10 (Eiserne
 * Regel: der Server bleibt klein).
 *
 * WIE: Der Signaling-Server multiplext seit 740 additiv mehrere Rooms pro WS
 * (`join` mit `mux:true`, jeder Frame trägt ein `room`-Feld, `joined`/`peer_joined`/
 * `peer_left` ebenso). Diese Klasse ist die Client-Seite: Room-Kanäle registrieren
 * sich mit Handlern, ausgehende Frames werden mit `room` getaggt, eingehende nach
 * `room` demultiplext. Heartbeat, Zombie-Erkennung und Backoff-Reconnect laufen
 * EINMAL pro Leitung (übernommen aus p2p-manager 455/654/740) statt pro Room.
 *
 * OHNE SITZUNG, ABER NICHT MEHR ANONYM (1378): Die Leitung sendet weiterhin KEIN
 * `auth` — sie legt beim Server also keine Sitzung an und bleibt aus dessen
 * Anwesenheits-, Zustell- und Sitzungs-Tabellen heraus (`onlineUsers`,
 * `hiddenPresenceUsers`, Sitzungs-Token). Die identitätstragenden Leitungen
 * (Inbox, Space-Call, Helfer) bleiben dafür bewusst getrennt.
 *
 * Was sie seit 1378 sehr wohl tut: JEDEN `join` mit dem Eigentums-Nachweis
 * dieses Geräts unterschreiben (`ownership-proof.ts`). Vorher war sie im
 * Wortsinn anonym, und ein Paar-Raum `<idA>:<idB>` verlangte gar nichts — ein
 * Fremder, der beide Kennungen kannte, setzte sich in die Leitung zweier
 * Menschen, las ihr Signaling mit (SDP/ICE, darin die IP-Adressen) und sperrte
 * mit dem zweiten Platz die echte Gegenseite aus. Der Nachweis gibt dem Server
 * nichts preis, was er nicht ohnehin liest: beide Kennungen stehen im Raumnamen.
 * Ist er nicht zu leisten (Antippen abgebrochen), geht der `join` trotzdem raus
 * — welche Räume einen brauchen, entscheidet der Server, und seine Ablehnung ist
 * eine Antwort, ein verschluckter Join wäre keine (**P14**).
 *
 * VERDRAHTET in `p2p-manager.ts` (Chat-Paar-Räume) und `device-sync-mesh.ts`
 * (Geräte-Abgleich + Nest-Byte-Transport) über das geteilte Singleton
 * `getSignalingMux()` — beide öffnen keine eigenen Sockets mehr.
 */

import { SERVER_BACK_EVENT } from '@/app/lib/server-back-event';
import { ownIdentityForRoom } from '@/app/lib/identities/haus-identity';
import { logDiag } from '@/app/lib/diagnostics';
import { signalingWsUrl } from '@/app/lib/server-base';
import { getLineProof, resetOwnershipProof } from '@/app/auth/ownership-proof';
import { IDENTITY_REPROVE_EVENT } from '@/app/lib/identity-proof-state';
import { isListening, whenListening } from '@/app/lib/listen-latch';
import { noteLineElsewhere, SIGNALING_LINE_TAKEOVER_EVENT } from '@/app/lib/signaling-line-state';
import {
  muxAskLock, muxBoot, muxConnectDrop, muxDropLock, muxEnsure, muxFullRetry, muxFullRetryDelays, muxJoinState, muxJoinWait,
  muxOccasionNote, muxProbe, muxReconnect, muxReconnectGate, muxRejected, muxResets, muxResume, muxRetryRejected,
  muxRoute, muxStale, muxUnproven, muxWake,
} from '@/app/lib/mux-care';
import { muxDispatchWatched, noteMuxDispatch } from '@/app/lib/mux-dispatch-watch';


// 4454c — the line's policy is the core's (card 0's part `line`, questions
// `mux*`, `core/src/cards/app/line_mux.rs`, card 0 0.134.8): the reconnect
// wait by the count, jittered half fixed, half random (740); the wait for a
// `join` without an answer (1847); the follow-up after `full` and its end
// (1902); what a `join_rejected` does (the one fresh signature, 1378); which
// rooms an occasion joins again (3536e/3536t); the occasion's line; the
// room's state; which room a frame belongs to. This class keeps the socket,
// the Web Lock, the page events, its timers and its fields. The timer names
// below are names; `tests/line-beat-core.smoke.mjs` holds them equal to the
// core's (`muxFullRetryDelays` and the other `mux*` of `mux-care.ts`).
const HEARTBEAT_INTERVAL_MS = 15_000;
// 740: Auf 10 s vereinheitlicht (p2p-manager nutzte 10 s, device-sync-mesh 5 s) —
// klar unter dem 15-s-Heartbeat-Intervall, gibt dem Pong unter Last (Reconnect,
// langsames Mobilfunknetz) realistisch Zeit, ohne einen lebenden Socket zu killen.
const PONG_TIMEOUT_MS = 10_000;
// 2943 (G MED 2): how long a new socket may stay CONNECTING before it is
// dropped and the next attempt goes out.
const CONNECT_TIMEOUT_MS = 10_000;
/** 2943 (G LOW 9): how long the line lock stays held after the last room left. */
const LINE_IDLE_RELEASE_MS = 5_000;

/** 3536e: the shell's unlock (`ACTION_USER_PRESENT`, bridged in `native/bridge.ts`). */
const USER_UNLOCKED_EVENT = 'aregolandnative:user-unlocked';

/**
 * 1902: Name der Web-Lock, die festlegt, welches Fenster eines Browser-Profils
 * die gemeinsame Leitung hält. Siehe {@link SignalingMux} `lineLock`.
 */
export const SIGNALING_LINE_LOCK = 'aregoland-signaling-line';

/** Callbacks eines logischen Room-Kanals auf der gemeinsamen Leitung. */
export interface MuxRoomHandlers {
  /** Server hat unseren Join bestätigt (`peers` = Room-Größe inkl. uns; `undefined`
   *  nur, falls das Feld fehlt — der Konsument hält dann seine fail-open-Semantik). */
  onJoined?(peers: number | undefined, gegenseite?: boolean): void;
  /** Ein anderer Peer ist dem Room beigetreten (`peers` = neue Room-Größe). */
  onPeerJoined?(peers: number | undefined, gegenseite?: boolean): void;
  /** Ein Peer hat den Room verlassen (`peers` = neue Room-Größe). */
  onPeerLeft?(peers: number | undefined): void;
  /** Ein Signaling-Frame für diesen Room (offer/answer/ice/reoffer/id_relay/
   *  call_relay/_dsrelay …) — bereits nach `room` demultiplext. */
  onSignal(msg: any): void;
  /** Der Server hat den Join abgelehnt (Room voll) — die Leitung bleibt offen. */
  onRejected?(reason: string): void;
  /**
   * 1831: Dieser Paar-Raum ist durch eine SPERRE getrennt — über diese Leitung
   * kommt nichts hinüber, und zwar nicht nur gerade eben.
   *
   * Kein Fall für {@link onRejected}: der Beitritt hat geklappt, die Leitung
   * steht, und der Raum lebt weiter (eine aufgehobene Sperre meldet sich beim
   * nächsten `joined` gar nicht erst). Was hier gemeldet wird, ist eine Aussage
   * über die ZUSTELLUNG, nicht über den Beitritt — und der Empfänger der
   * Meldung beendet damit das Versuchen (**S2**).
   *
   * Der Server sagt NICHT, wer gesperrt hat und nicht warum.
   */
  onRefused?(): void;
  /** Die Leitung ist (neu) offen und dieser Room wurde (re)gejoint. Nach einem
   *  Reconnect ist die WebRTC-Schicht evtl. neu aufzubauen (der Konsument
   *  entscheidet). */
  onLineOpen?(): void;
  /** Die Leitung ist weg (Reconnect läuft) — die WebRTC-Schicht liegt still. */
  onLineDown?(): void;
}

export class SignalingMux {
  private ws: WebSocket | null = null;
  private readonly rooms = new Map<string, MuxRoomHandlers>();
  private destroyed = false;
  private reconnectAttempts = 0;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private pongTimer?: ReturnType<typeof setTimeout>;
  private pongPending = false;
  /** 2943 (G MED 2): watchdog for a socket stuck in CONNECTING. */
  private connectTimer?: ReturnType<typeof setTimeout>;
  /**
   * Räume, für die auf dieser Leitung schon einmal mit einer FRISCHEN
   * Unterschrift nachgelegt wurde (1378). Genau ein Nachschlag je Raum und
   * Leitung: ohne diese Bremse antwortete ein Server, der den Nachweis
   * grundsätzlich nicht annimmt (falsch gestellte Uhr), mit einer endlosen
   * Unterschrift-Ablehnung-Schleife — bei einem Schlüssel mit Antippen sogar mit
   * einer endlosen Reihe Fingerabdruck-Abfragen.
   */
  private readonly reproved = new Set<string>();

  /**
   * Räume, deren Beitritt der Server auf DIESER Leitung bestätigt hat (1847).
   *
   * Registriert ist nicht beigetreten. Bis 1847 galt ein Raum als angemeldet,
   * sobald sein `join` hinausging — kam weder `joined` noch `join_rejected`
   * zurück, stand er für immer da: der Mux hielt ihn für drin und meldete ihn
   * nie neu an, der Server hatte ihn nie eingetragen und warf jedes Offer und
   * jeden Stups weg. Gemessen: das Gegenüber online, in keiner Richtung etwas
   * live, und keiner von sechs alltäglichen Wegen heilte es. Keine Antwort ist
   * ein Nein (**S10**) — gezählt wird darum erst die Bestätigung.
   */
  private readonly joinedRooms = new Set<string>();
  /**
   * Offene `join` je Raum: der Zeitgeber, der ihn ohne Antwort neu schickt, und
   * wie oft das auf dieser Leitung schon geschah. Jede Antwort räumt den
   * Eintrag, eine neue Leitung fängt leer an.
   */
  private readonly pendingJoins = new Map<string, { attempts: number; timer?: ReturnType<typeof setTimeout> }>();
  /**
   * 3536t: joins whose proof is being signed (`sendJoin` before the frame goes
   * out). Without it an occasion could not tell a join on its way from a room
   * nothing was ever sent for. The value is the start time; each call has its
   * own entry object, so a late signature never clears a newer one.
   */
  private readonly signingJoins = new Map<string, { at: number }>();

  /**
   * Nachfassen nach einem VORÜBERGEHENDEN Nein (1902): wie oft ein Raum auf
   * dieser Leitung schon neu angemeldet wurde, und der Zeitgeber für den
   * nächsten Versuch. Ein `joined`, ein `leaveRoom` oder eine neue Leitung
   * räumen den Eintrag.
   */
  private readonly rejectedRetries = new Map<string, { attempts: number; timer?: ReturnType<typeof setTimeout> }>();

  /**
   * Der letzte Ablehnungsgrund je Raum (1902) — lesbar über
   * {@link joinRejection}, bis er behoben ist: erst ein `joined` oder das
   * Abmelden des Raums löscht ihn. Eine neue Leitung löscht ihn NICHT; bis sie
   * eine Antwort hat, ist der Grund nicht behoben (**P14**).
   */
  private readonly rejections = new Map<string, string>();

  private readonly fullRetryDelaysMs: readonly number[];

  /**
   * Welches Fenster die Leitung hält (1902) — über die Web Locks API des
   * Browsers, nicht selbst erfunden (**A13**).
   *
   * WARUM: Ein Paar-Raum hat einen Platz je Gerät, und zwei Fenster desselben
   * Browser-Profils SIND dasselbe Gerät (eine Identität, ein Schlüssel). Hielten
   * beide eine Leitung, nahm die zweite der Gegenseite den Platz weg (1902a/e:
   * Anna bekam `full`, Bens Fenster bauten die Verbindung miteinander auf). Der
   * Server verdrängt seit 1902 nach dem NACHGEWIESENEN Gerät — das allein
   * machte aus der Aussperrung einen Wechsel „wer zuletzt kam", und das
   * verdrängte Fenster stünde ohne Weg zurück da. Die Sperre beantwortet die
   * Frage, bevor eine Leitung aufgeht: genau ein Fenster hält sie, die übrigen
   * warten in der Schlange des Browsers und bekommen sie, sobald es geht.
   *
   * KEIN KRIEG: Ein zurückgetretenes Fenster drängt nicht nach — es wartet, bis
   * die Sperre frei ist (das haltende Fenster geht zu), oder bis der Mensch
   * dort „Hier verwenden" drückt (`steal`). Das bestohlene Fenster schließt
   * seine Leitung und stellt sich hinten an, statt zurückzustehlen.
   *
   * `null` = keine Sperre (direkt gebaute Instanzen, Tests). Die App-weite
   * Instanz ({@link getSignalingMux}) trägt sie. Ohne Web Locks im Browser hält
   * jedes Fenster seine Leitung wie vor 1902; die Verdrängung im Server fängt
   * das auf.
   */
  private readonly lineLock: string | null;
  /** `held`: dieses Fenster darf die Leitung öffnen. */
  private lineState: 'none' | 'held' | 'elsewhere' = 'none';
  private lineAsked = false;
  /** Bricht das Warten in der Schlange ab (beim Stehlen, beim Zerstören). */
  private lineQueue?: AbortController;
  /** Gibt die gehaltene Sperre frei. */
  private lineRelease?: () => void;
  /** Zählt Halte-Vorgänge; ein alter, abgebrochener darf den neuen nicht räumen. */
  private lineHold = 0;
  /** 2943 (G LOW 9): grace timer before the lock is given back with zero rooms. */
  private lineIdleTimer?: ReturnType<typeof setTimeout>;
  /**
   * 3382bu: the page is going (`pagehide`). The line is closed and the Web
   * Lock given back while the document still lives — WebKit did not start the
   * NEXT document of the tab (reload, any navigation, even a static page) while
   * the leaving one still held this exclusive lock: blank for good (full check
   * 3382z … 3382bu, measured with the probe: releasing exactly this lock before
   * navigating made the next page load in 5 s; closing only the sockets did
   * not). Nothing re-opens the line until `pageshow` brings a kept page back.
   */
  private suspended = false;

  /**
   * Instanz-stabile Zufallskennung (654): geht in jeden `join` mit, damit der
   * Server bei einem Reconnect einen noch als toten „Zombie" hängenden EIGENEN
   * Vorgänger-Socket PRO Room sofort verdrängt, statt dem frischen Socket
   * „Room full" zu geben. Eine pro Leitung (nicht pro Room).
   */
  private readonly selfId =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);

  // Stabile Handler-Referenzen, damit `destroy()` sie wieder abmelden kann.
  private readonly onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    this.onOccasion('App vorn');
  };
  /** 3536e: the phone was unlocked — its key signs again (see {@link retryUnproven}). */
  private readonly onUnlocked = () => this.onOccasion('entsperrt');
  /** 3382bu: see {@link suspended}. */
  private readonly onPageHide = () => this.suspendForPageHide();
  /** 3382bu: a page the browser kept (back/forward cache) comes back — the line resumes. */
  private readonly onPageShow = (e: Event) => {
    if (!muxResume({ suspended: !!this.suspended, why: 'pageshow', persisted: (e as PageTransitionEvent).persisted })) return;
    this.resumeAfterPageHide('nach pageshow');
  };
  private readonly onOnline = () => {
    // 7197: an attempt begun without a network hangs on into the new one, and
    // the wake leaves a connecting line alone: it waited for its timeout and
    // then for the backoff, 26 s after the network was back.
    if (this.ws?.readyState === WebSocket.CONNECTING) this.killAndReconnect();
    this.onOccasion('Netz zurück');
  };
  /**
   * „Jetzt ausweisen" aus dem stehenden Hinweis (1247) — die Leitung neu aufbauen
   * (1378).
   *
   * Ohne das bliebe der Mensch vor einem Knopf stehen, der die halbe Wahrheit
   * repariert. Ein Raum, den der Server mangels Nachweis abgelehnt hat, wird auf
   * einer STEHENDEN Leitung nie wieder versucht: `setPeers` überspringt einen
   * Link, den es schon gibt, und `nudgeAll` weckt nur die Leitung und versucht
   * WebRTC bei ANWESENDEN Peers — beide joinen nichts neu. Chat und
   * Geräte-Abgleich lägen also weiter still, obwohl der Mensch gerade das Nötige
   * getan hat. Der Neuaufbau joint alle Räume in einer Welle, jeden mit der
   * frisch unterschriebenen Fassung.
   */
  /** „Hier verwenden" aus dem stehenden Hinweis (1902). */
  private readonly onTakeover = () => { this.takeLine(); };
  private readonly onReprove = () => { if (!this.destroyed && this.rooms.size > 0) this.killAndReconnect(); };

  /**
   * @param opts.fullRetryDelaysMs nur für Tests: die Stufen des Nachfassens nach `full`.
   * @param opts.lineLock Name der Web-Lock, die das haltende Fenster bestimmt; ohne
   *   Angabe keine (siehe `lineLock`).
   */
  constructor(opts: { fullRetryDelaysMs?: readonly number[]; lineLock?: string | null } = {}) {
    // 1902: the follow-up's steps after `full` — the core's table unless a test hands its own.
    this.fullRetryDelaysMs = opts.fullRetryDelaysMs ?? muxFullRetryDelays();
    this.lineLock = opts.lineLock ?? null;
    if (this.lineLock && typeof window !== 'undefined') window.addEventListener(SIGNALING_LINE_TAKEOVER_EVENT, this.onTakeover);
    // Beim App-Foreground / Netz-Wiederkehr sofort prüfen (statt auf den Backoff-
    // Tick zu warten): Android friert die WebView im Hintergrund ein, die eine
    // Leitung ist beim Zurückkehren oft ein Zombie. EINE Probe statt N (der
    // Sturm-Kern aus 740 ist damit strukturell weg — es gibt nur noch eine WS).
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisible);
    if (typeof window !== 'undefined') window.addEventListener('online', this.onOnline);
    if (typeof window !== 'undefined') window.addEventListener(USER_UNLOCKED_EVENT, this.onUnlocked);
    if (typeof window !== 'undefined') window.addEventListener(IDENTITY_REPROVE_EVENT, this.onReprove);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onPageHide);
    if (typeof window !== 'undefined') window.addEventListener('pageshow', this.onPageShow);
  }

  // ── Öffentliches API ────────────────────────────────────────────────────────

  /** Einen logischen Room auf der gemeinsamen Leitung registrieren + joinen. */
  joinRoom(roomId: string, handlers: MuxRoomHandlers): void {
    if (this.destroyed) return;
    this.rooms.set(roomId, handlers);
    clearTimeout(this.lineIdleTimer);
    this.lineIdleTimer = undefined;
    this.ensureLine();
    if (this.ws?.readyState === WebSocket.OPEN) this.sendJoin(roomId);
    // Ist die Leitung noch nicht offen, holt `ws.onopen` den Join nach.
  }

  /** Einen Room verlassen (die Leitung bleibt für die übrigen Rooms offen). */
  leaveRoom(roomId: string): void {
    if (!this.rooms.has(roomId)) return;
    this.rooms.delete(roomId);
    this.forgetJoin(roomId);
    this.forgetRejection(roomId);
    if (this.ws?.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify({ type: 'leave', roomId })); } catch { /* Socket weg */ }
    }
    // Kein Room mehr → die Leitung schließen (bei Bedarf öffnet joinRoom neu).
    if (this.rooms.size === 0) {
      this.closeLine();
      // 2943 (G LOW 9): with no room left, the Web Lock goes back too, so a
      // second window that still needs the line gets it. After a short grace
      // period: an immediate re-join would otherwise find its own lock still
      // held and flash the "used in another window" notice.
      if (this.lineLock) {
        clearTimeout(this.lineIdleTimer);
        this.lineIdleTimer = setTimeout(() => this.dropLineLock(), LINE_IDLE_RELEASE_MS);
      }
    }
  }

  /** Einen Signaling-Frame in einen Room senden. Gibt `false` zurück, wenn die
   *  Leitung gerade nicht offen ist (der Aufrufer behandelt das wie bisher —
   *  z.B. Nachricht bleibt in der Pending-Queue). */
  sendToRoom(roomId: string, frame: Record<string, any>): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify({ ...frame, room: roomId }));
      return true;
    } catch {
      return false;
    }
  }

  /** 6674h: the line's socket as it stands — read by the test mode's `connection.line-rebuild` only. */
  lineSocket(): WebSocket | null {
    return this.ws;
  }

  /** Ist die gemeinsame Leitung gerade offen? */
  isLineOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Ist dieser Room aktuell registriert? Sagt NICHT, dass der Server ihn
   *  eingetragen hat — dafür {@link isRoomJoined}. */
  hasRoom(roomId: string): boolean {
    return this.rooms.has(roomId);
  }

  /**
   * Hat der Server den Beitritt zu diesem Room auf der offenen Leitung
   * bestätigt (1847)? Nur dann kommt ein `sendToRoom` bei der Gegenseite an —
   * ein Rahmen in einen Raum, in dem die Leitung nicht steht, verwirft der
   * Server still.
   */
  isRoomJoined(roomId: string): boolean {
    return this.ws?.readyState === WebSocket.OPEN && this.joinedRooms.has(roomId);
  }

  /**
   * Warum der Server den Beitritt zu diesem Raum zuletzt abgelehnt hat (1902)
   * — `undefined`, solange er nicht abgelehnt ist. Bleibt stehen, auch wenn
   * das Nachfassen aufgehört hat, bis ein `joined` kommt oder der Raum
   * abgemeldet wird (**P14**).
   */
  joinRejection(roomId: string): string | undefined {
    return this.rejections.get(roomId);
  }

  /**
   * 3489: where this line stands in a room — for the test mode's callee side:
   * a reloaded page whose old instance still held the 1:1 seat was refused
   * „full" and heard no call, while the old one rang.
   */
  joinState(roomId: string): string {
    return muxJoinState({
      joined: this.joinedRooms.has(roomId), reason: this.rejections.get(roomId) ?? null,
      pending: this.pendingJoins.has(roomId), registered: this.rooms.has(roomId),
    });
  }

  /**
   * Einen Raum, der aus einem VORÜBERGEHENDEN Grund abgelehnt ist, jetzt noch
   * einmal anmelden (1902) — für einen Anlass von außen: der Mensch sendet,
   * ruft an, oder die Gegenseite hat sich gerade gemeldet. Genau EIN `join`,
   * und nur, wenn weder einer offen ist noch das Nachfassen gerade läuft; ein
   * dauerhaftes Nein wird nicht wiederholt. Ein neues `full` darauf beginnt
   * die Reihe des Nachfassens nicht neu.
   */
  retryRejected(roomId: string): void {
    const reason = this.rejections.get(roomId);
    const go = muxRetryRejected({
      destroyed: this.destroyed, registered: this.rooms.has(roomId), joined: this.joinedRooms.has(roomId),
      reason: reason ?? null, pending: this.pendingJoins.has(roomId), retrying: !!this.rejectedRetries.get(roomId)?.timer,
      lineOpen: this.ws?.readyState === WebSocket.OPEN,
    });
    if (!go) return;
    logDiag('connection', 'mux join abgelehnt — auf Anlass neu anmelden', `room=${roomId} ${reason}`);
    this.sendJoin(roomId);
  }

  /**
   * 3536e: rooms the server refused for a missing proof, after their one fresh
   * signature (1378) was refused as well, join again — on an occasion, never on
   * a timer. The common cause is a LOCKED phone: its Android key is made with
   * `setUnlockedDeviceRequired` and signs nothing until it is unlocked, so a
   * wake on the lock screen sent both joins without a proof (#106: all four
   * rooms `proof_required` 220 ms after the line opened, then no line for the
   * rest of that line's life). Unlock, the app in front or the network back is
   * when a signature can work again; each such occasion gets one more round
   * per room (the 1378 brake starts over), so a server that never takes the
   * proof (a wrong clock) still meets no loop.
   */
  private retryUnproven(occasion: string): void {
    const rooms = [...this.rooms.keys()].map((roomId) => ({
      room: roomId,
      joined: this.joinedRooms.has(roomId),
      pending: this.pendingJoins.has(roomId),
      signingAt: this.signingJoins.get(roomId)?.at ?? null,
      reason: this.rejections.get(roomId) ?? null,
      mayJoin: !!ownIdentityForRoom(roomId),
    }));
    const plan = muxUnproven({
      destroyed: this.destroyed, lineOpen: this.ws?.readyState === WebSocket.OPEN, now: Date.now(), occasion, rooms,
    });
    for (const step of plan) {
      if (step.reprove) this.reproved.delete(step.room);
      logDiag('connection', step.ev, step.detail);
      this.sendJoin(step.room);
    }
  }

  /**
   * 3536t: an occasion from outside — the app in front, the phone unlocked,
   * the network back. A line suspended by a `pagehide` whose page stayed
   * (Android WebView around the lock-screen call screen) comes back here: a
   * visible document is a living page. Then the line is woken and the refused
   * or stuck rooms join again.
   *
   * Diagnose #156 (29.10.): after unlock no `mux join ohne Nachweis` line and
   * no line change at all, with four rooms refused — nothing said why. So
   * each occasion that finds something not standing says what it found, in
   * one line.
   */
  private onOccasion(occasion: string): void {
    if (this.destroyed) return;
    if (muxResume({ suspended: !!this.suspended, why: 'occasion', visible: typeof document === 'undefined' ? undefined : document.visibilityState === 'visible' })) {
      this.resumeAfterPageHide(`anlass=${occasion}`);
    }
    this.noteOccasion(occasion);
    this.wake();
    this.retryUnproven(occasion);
  }

  /** 3536t: one line when an occasion finds the line or a room not standing. */
  private noteOccasion(occasion: string): void {
    const detail = muxOccasionNote({
      occasion, suspended: !!this.suspended, readyState: this.ws?.readyState ?? null,
      reconnectPlanned: this.reconnectTimer !== undefined,
      rooms: [...this.rooms.keys()].map((r) => ({ joined: this.joinedRooms.has(r), reason: this.rejections.get(r) ?? null })),
      pending: this.pendingJoins.size, signing: this.signingJoins.size,
      lock: this.lineLock ? { state: this.lineState, asked: this.lineAsked } : null,
      listening: isListening(),
    });
    if (detail !== null) logDiag('connection', 'mux Anlass', detail);
  }

  /** Alle registrierten Room-IDs. */
  getRoomIds(): string[] {
    return [...this.rooms.keys()];
  }

  /**
   * Die Leitung sofort prüfen und bei totem Socket neu aufbauen (Anruf-Weck-Pfad
   * / App-Foreground). Anders als der stille Backoff greift das ohne Wartezeit.
   * `urgent` = kurze Pong-Frist (Anruf-Wecken trifft fast sicher einen gerade
   * aufgetauten Zombie; die volle Frist verbrennt sonst das Klingelfenster).
   */
  wake(urgentPongMs?: number): void {
    // 5984g: what a wake does is the core's (`muxWake`); a connecting line is left as is.
    const step = muxWake({ destroyed: !!this.destroyed, rooms: this.rooms.size, readyState: this.ws?.readyState ?? null });
    if (step === 'probe') {
      this.probe(urgentPongMs ?? PONG_TIMEOUT_MS);
    } else if (step === 'boot') {
      // Geschlossen / kein Socket → sofort neu aufbauen (Backoff überspringen).
      // 3630g: skip the wait, keep the count. Every send and the 30-s heal
      // tick wake the line; resetting the count there started the fast ladder
      // again and again while the network stayed away (#126: four series of
      // `reconnect#1..#5` in a minute). Only a `joined` resets it.
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
      this.boot();
    }
  }

  /** Die Leitung endgültig schließen (App-Teardown). */
  destroy(): void {
    this.destroyed = true;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisible);
    if (typeof window !== 'undefined') window.removeEventListener('online', this.onOnline);
    if (typeof window !== 'undefined') window.removeEventListener(USER_UNLOCKED_EVENT, this.onUnlocked);
    if (typeof window !== 'undefined') window.removeEventListener(IDENTITY_REPROVE_EVENT, this.onReprove);
    if (typeof window !== 'undefined') window.removeEventListener(SIGNALING_LINE_TAKEOVER_EVENT, this.onTakeover);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onPageHide);
    if (typeof window !== 'undefined') window.removeEventListener('pageshow', this.onPageShow);
    this.lineQueue?.abort();
    this.lineRelease?.();
    clearTimeout(this.lineIdleTimer);
    clearTimeout(this.reconnectTimer);
    this.stopHeartbeat();
    this.rooms.clear();
    this.resetJoins();
    this.closeLine();
  }

  // ── Leitungs-Lebenszyklus ────────────────────────────────────────────────────

  private ensureLine(): void {
    // 5984g: the gate is the core's (`muxEnsure`).
    // 3630g: a reconnect is already planned — the rooms join when it opens.
    // A cold start registers its rooms one by one while the network is not
    // there yet; each registration booted a socket past the backoff
    // (#126: `reconnect#1..#7` within one second, rooms 1 → 8).
    if (!muxEnsure({ destroyed: !!this.destroyed, readyState: this.ws?.readyState ?? null, planned: this.reconnectTimer !== undefined })) return;
    this.boot();
  }

  private closeLine(): void {
    this.stopHeartbeat();
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    if (muxResets('closeLine')) this.reconnectAttempts = 0; // frischer Start beim nächsten joinRoom (nicht mit altem Backoff)
    this.resetJoins();
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch { /* toter Socket */ }
    }
  }

  /** Waits for the listen latch — one waiter, however often boot is asked (1966). */
  private readonly bootWhenListening = () => this.ensureLine();

  private boot(): void {
    // 3536t: a suspended line stays shut without a word — `suspendForPageHide`
    // said so once, and each occasion's `mux Anlass` line says it again.
    // 5984g: the order of these gates is the core's (`muxBoot`).
    const gate = muxBoot({ destroyed: !!this.destroyed, suspended: !!this.suspended, rooms: this.rooms.size, listening: isListening(), lock: !!this.lineLock, held: this.lineState === 'held' });
    if (gate === 'stop') return;
    // 1966: Die Leitung oeffnet erst, wenn alles registriert ist, was auf ihr
    // hoert (`listen-latch.ts`). Vorher bleibt sie im selben Zustand wie eine
    // Leitung, die noch verbindet: die Raeume stehen in `rooms`, `sendToRoom`
    // liefert `false`, und `onopen` joint sie alle, sobald der Riegel aufgeht.
    // Das ist die EINE Stelle, an der ein Socket dieser Leitung entsteht — kein
    // Aufrufer kommt daran vorbei, auch kein Anruf-Wecken (`wake`) (S12).
    if (gate === 'latch') {
      whenListening(this.bootWhenListening);
      return;
    }
    // 1902: Nur das Fenster, das die Leitung hält, öffnet sie. Die übrigen
    // stehen wie eine noch verbindende Leitung da — Räume registriert,
    // `sendToRoom` liefert `false` — und warten auf die Sperre.
    if (gate === 'askLock') {
      this.askLine();
      return;
    }
    // 740: Jeden noch anstehenden Reconnect-Timer verwerfen — dieser boot IST der
    // maßgebliche Verbindungsversuch. Sonst öffnet ein per `joinRoom`/`wake`
    // ausgelöster boot einen Socket, und der noch laufende Backoff-Timer (aus dem
    // vorigen `onclose`) feuert danach `boot()` erneut → zwei parallele Sockets
    // (genau der Verbindungs-Sturm, den 740 beseitigt; heilt zwar über die
    // selfId-Verdrängung, ist aber ein echter Doppelaufbau).
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    // 1378: Eine neue Leitung ist ein neuer Anlauf, auch für den Nachweis — der
    // Nachschlag-Merker gilt je Leitung.
    //
    // Er gehört HIERHIN und nicht in `onclose`: `killAndReconnect` hängt den
    // `onclose` des alten Sockets ab, bevor es ihn schließt (sonst risse der
    // Zombie-Abbau seine eigene Neu-Verbindung wieder ein). Stünde der Merker
    // dort, bliebe er ausgerechnet auf dem Weg stehen, der ihn am nötigsten
    // braucht: „Jetzt ausweisen" baut über genau diesen Pfad neu auf — und der
    // Mensch hätte den Knopf gedrückt, ohne einen zweiten Versuch zu bekommen.
    this.reproved.clear();
    // 1847: Beitritte gelten je Leitung — was die alte bestätigt bekam, ist auf
    // der neuen noch nicht eingetragen.
    this.resetJoins();
    let ws: WebSocket;
    try {
      ws = new WebSocket(signalingWsUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    // 2943 (G MED 2): a connect that hangs (captive portal, network switch
    // mid-handshake) stays CONNECTING for minutes — `wake()` does nothing then
    // and the heartbeat only starts at `onopen`. After CONNECT_TIMEOUT_MS the
    // attempt is dropped and the next one goes out through the backoff.
    clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => {
      this.connectTimer = undefined;
      if (!muxConnectDrop({ destroyed: !!this.destroyed, same: this.ws === ws, readyState: ws.readyState })) return;
      logDiag('connection', 'mux connect timeout', `rooms=${this.rooms.size}`);
      this.ws = null;
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try { ws.close(); } catch { /* hanging socket */ }
      this.resetJoins();
      if (muxReconnectGate({ destroyed: !!this.destroyed, rooms: this.rooms.size })) this.scheduleReconnect();
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.destroyed || this.ws !== ws) { try { ws.close(); } catch { /* egal */ } return; }
      clearTimeout(this.connectTimer);
      this.connectTimer = undefined;
      logDiag('connection', 'mux line open', `rooms=${this.rooms.size}`);
      // Backoff NICHT hier zurücksetzen — `onopen` feuert schon beim TCP-Handshake,
      // vor der Server-Join-Entscheidung. Reset erst bei der ersten `joined`-
      // Bestätigung (analog p2p-manager 654). Alle registrierten Rooms (re)joinen —
      // EINE Join-Welle auf EINEM Socket statt 6-7 parallele Sockets (der Sturm-
      // Kern aus 740 ist damit weg).
      for (const roomId of this.rooms.keys()) this.sendJoin(roomId);
      for (const h of this.rooms.values()) { try { h.onLineOpen?.(); } catch { /* Handler-Fehler isolieren */ } }
      this.startHeartbeat();
    };

    ws.onmessage = ({ data }) => {
      if (this.destroyed || this.ws !== ws) return;
      let msg: any;
      try { msg = JSON.parse(typeof data === 'string' ? data : String(data)); } catch { return; }
      // 6491d: the page-load measure names the frames that hold the page.
      if (!muxDispatchWatched()) { this.dispatch(msg); return; }
      const t0 = performance.now();
      try { this.dispatch(msg); } finally { noteMuxDispatch(msg?.type, performance.now() - t0); }
    };

    ws.onerror = () => {
      logDiag('connection', 'mux line error', `rooms=${this.rooms.size}`);
    };

    ws.onclose = () => {
      if (this.destroyed || this.ws !== ws) return;
      clearTimeout(this.connectTimer);
      this.connectTimer = undefined;
      logDiag('connection', 'mux line close', `reconnect#${this.reconnectAttempts + 1}`);
      this.stopHeartbeat();
      this.resetJoins();
      for (const h of this.rooms.values()) { try { h.onLineDown?.(); } catch { /* isolieren */ } }
      this.ws = null;
      if (muxReconnectGate({ destroyed: !!this.destroyed, rooms: this.rooms.size })) this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (!muxReconnectGate({ destroyed: !!this.destroyed, rooms: this.rooms.size })) return;
    const next = muxReconnect({ attempts: this.reconnectAttempts, random: Math.random() });
    this.reconnectAttempts = next.attempts;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (muxReconnectGate({ destroyed: !!this.destroyed, rooms: this.rooms.size })) this.boot();
    }, next.delayMs);
  }

  /**
   * Einen Room joinen — mit dem Eigentums-Nachweis dieses Geräts im selben
   * Rahmen (1378).
   *
   * WARUM IM `join` UND NICHT ALS `auth`: Die Leitung soll aus den Anwesenheits-,
   * Zustell- und Sitzungs-Tabellen des Servers herausbleiben (siehe Kopf). Ein
   * `auth`-Handshake legte dort eine Sitzung an und rührte damit an
   * `onlineUsers` (die Inbox-Zustellung), `hiddenPresenceUsers` (die Einstellung
   * „nicht sichtbar", die diese Leitung gar nicht kennt) und den Sitzungs-Token
   * — viel Nebenwirkung für ein Türschloss. Der Nachweis im `join` beweist
   * dasselbe und legt nichts an.
   *
   * WARUM AN JEDEM `join` UND NICHT NUR AM ERSTEN: Es gibt keine Reihenfolge, auf
   * die man sich verlassen könnte — der Server bearbeitet Rahmen einer Leitung
   * nebenläufig, ein „erst der Nachweis, dann die Joins" könnte sich überholen.
   * Kosten hat es keine: unterschrieben wird nur alle vier Minuten
   * (`ownership-proof.ts`), die übrigen Joins reichen dieselbe Unterschrift
   * weiter, und der Server prüft sie je Leitung nur einmal.
   *
   * OHNE NACHWEIS WIRD TROTZDEM GESENDET. Der Server entscheidet, welche Räume
   * einen brauchen — `inbox:<fremd>` etwa nicht. Ein hier
   * verschluckter Join machte aus einem klaren Nein des Servers ein stilles
   * Nichts (**P14**).
   */
  private sendJoin(roomId: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const ws = this.ws;
    // 2955bq: bound to THIS line (its nonce, `getLineProof`). The nonce is
    // asked once per line; the join wave shares it.
    // 3301 (H4b): a pair room of a further own identity (a profile's 1:1) is
    // joined as that identity, proven with its key — the server keeps it beside
    // the line's own id (H4a).
    // 3301 (H5g): a room nobody of this device may speak in is not joined.
    const joinAs = ownIdentityForRoom(roomId);
    if (!joinAs) return;
    const signing = { at: Date.now() };
    this.signingJoins.set(roomId, signing);
    void getLineProof(ws, joinAs, 'join').then((proof) => {
      if (this.signingJoins.get(roomId) === signing) this.signingJoins.delete(roomId);
      // Zwischen dem Anfordern und dem Senden liegt eine Unterschrift; die
      // Leitung kann in der Zeit gewechselt oder zugegangen sein. Dann NICHT
      // senden — `onopen` des Nachfolgers holt den Join ohnehin nach.
      if (this.destroyed || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      // 2943 (G LOW 9): left while the proof was being signed → no ghost join.
      if (!this.rooms.has(roomId)) return;
      try {
        ws.send(JSON.stringify({
          type: 'join',
          roomId,
          selfId: this.selfId,
          mux: true,
          ...(proof ?? {}),
        }));
      } catch { /* Socket weg — onopen/reconnect holt es nach */ return; }
      this.awaitJoinAnswer(roomId, ws);
    });
  }

  /**
   * Nach dem Senden eines `join` auf seine Antwort warten (1847). Bleibt sie
   * aus, gilt das als Nein (**S10**), und derselbe Raum wird auf derselben
   * Leitung neu angemeldet — ohne Neustart und ohne dass der Mensch etwas tut.
   *
   * WARUM DER ZEITGEBER ERST HIER STEHT UND NICHT BEIM ANFORDERN: zwischen
   * beiden kann ein Antippen liegen (`getLineProof`). Ein Mensch, der
   * seinen Fingerabdruck sucht, ist keine ausbleibende Antwort des Servers.
   *
   * WARUM KEINE NEUE WELLE (1826): jeder Raum hat seinen eigenen, entzerrten
   * Zeitgeber, und jede weitere Stufe wartet länger. Eine ganze Welle ohne
   * Antwort kommt so über mehrere Sekunden verteilt zurück und wird mit jedem
   * Versuch dünner. Eine Leitung, die gar nichts mehr beantwortet, räumt
   * ohnehin der Herzschlag ab — dann fängt die neue Leitung von vorn an.
   *
   * Ein Server, der den Raum doch eingetragen und nur die Antwort verloren hat,
   * antwortet auf den zweiten `join` mit einem weiteren `joined` und meldet der
   * Gegenseite keinen neuen Beitritt (`server.js`, Beitritt einer Leitung, die
   * schon drin steht).
   */
  private awaitJoinAnswer(roomId: string, ws: WebSocket): void {
    const entry = this.pendingJoins.get(roomId) ?? { attempts: 0 };
    clearTimeout(entry.timer);
    const wait = muxJoinWait({ attempts: entry.attempts, random: Math.random() });
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (this.destroyed || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      if (!this.rooms.has(roomId) || this.joinedRooms.has(roomId)) return;
      if (this.pendingJoins.get(roomId) !== entry) return;
      entry.attempts++;
      logDiag('connection', 'mux join ohne Antwort — neu anmelden', `room=${roomId} versuch#${entry.attempts}`);
      this.sendJoin(roomId);
    }, wait);
    this.pendingJoins.set(roomId, entry);
  }

  /** Ein `join` ist beantwortet (bestätigt oder abgelehnt) — nicht mehr nachfragen. */
  private settleJoin(roomId: string): void {
    const entry = this.pendingJoins.get(roomId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pendingJoins.delete(roomId);
  }

  /** Den Raum ganz vergessen: nicht beigetreten, nichts offen. */
  private forgetJoin(roomId: string): void {
    this.settleJoin(roomId);
    this.joinedRooms.delete(roomId);
  }

  /** Alle Beitritte gelten nicht mehr (Leitung weg oder neu). */
  private resetJoins(): void {
    for (const entry of this.pendingJoins.values()) clearTimeout(entry.timer);
    this.pendingJoins.clear();
    this.signingJoins.clear();
    this.joinedRooms.clear();
    for (const entry of this.rejectedRetries.values()) clearTimeout(entry.timer);
    this.rejectedRetries.clear();
  }

  /** Der Raum ist beigetreten oder abgemeldet — kein Nachfassen, kein Grund mehr. */
  private forgetRejection(roomId: string): void {
    clearTimeout(this.rejectedRetries.get(roomId)?.timer);
    this.rejectedRetries.delete(roomId);
    this.rejections.delete(roomId);
  }

  /**
   * Nach einem VORÜBERGEHENDEN Nein denselben Raum auf derselben Leitung neu
   * anmelden (1902) — mit wachsendem Abstand, und nach der letzten Stufe
   * Schluss. `true`, wenn ein weiterer Versuch geplant ist.
   *
   * WARUM ÜBERHAUPT: Ein `full` blieb bis 1902 für immer stehen. Der Raum war
   * registriert, also meldete ihn `ensureFreshConnection` nie neu an, und kein
   * anderer Weg tat es — gemessen 228 s, genau ein `join`. Gerade der häufigste
   * Grund vergeht von selbst: die tote Leitung der Gegenseite, die ihren Platz
   * hält, bis der Server sie abräumt.
   *
   * WARUM MIT ENDE: Ein Nachfassen ohne Ende wäre derselbe stille Dauerzustand
   * mit mehr Verkehr. Danach steht der Raum ehrlich abgelehnt da
   * (`isRoomJoined` = `false`, {@link joinRejection} nennt den Grund), und
   * erst ein Anlass von außen ({@link retryRejected}) oder eine neue Leitung
   * versucht es wieder.
   */
  private scheduleRejectedRetry(roomId: string): boolean {
    const ws = this.ws;
    if (!ws) return false;
    const entry = this.rejectedRetries.get(roomId) ?? { attempts: 0 };
    clearTimeout(entry.timer);
    entry.timer = undefined;
    this.rejectedRetries.set(roomId, entry);
    const next = muxFullRetry({ attempts: entry.attempts, delays: [...this.fullRetryDelaysMs], random: Math.random() });
    if (!next) return false;
    entry.attempts = next.attempts;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (this.destroyed || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      if (!this.rooms.has(roomId) || this.joinedRooms.has(roomId)) return;
      if (this.rejectedRetries.get(roomId) !== entry) return;
      logDiag('connection', 'mux join abgelehnt — neu anmelden', `room=${roomId} versuch#${entry.attempts}`);
      this.sendJoin(roomId);
    }, next.delayMs);
    return true;
  }

  // ── Eingehende Frames demultiplexen ──────────────────────────────────────────

  private dispatch(msg: any): void {
    if (msg.type === 'pong') { this.notePong(); return; }
    // 2955bq: the line's nonce — `getLineProof` reads it, no room's business.
    if (msg.type === 'auth_challenge') return;

    // Der Server hat unseren Join bestätigt → Signaling-Leitung steht, Backoff
    // zurück (nicht schon beim TCP-`onopen`, das auch einer Ablehnung vorausgeht).
    if (msg.type === 'joined') {
      // 6832: after an outage — the lines waiting out a long pause go now.
      const wasGone = this.reconnectAttempts > 0;
      if (muxResets('joined')) this.reconnectAttempts = 0;
      // 1378: Der Raum steht — der Nachschlag-Merker für ihn darf wieder frei
      // werden, sonst hätte eine später abgelaufene Unterschrift auf derselben
      // Leitung keinen zweiten Versuch mehr.
      if (typeof msg.room === 'string') {
        this.reproved.delete(msg.room);
        // 1847: erst jetzt ist der Raum beigetreten.
        this.settleJoin(msg.room);
        // 1902: beigetreten — ein früheres Nein ist behoben.
        this.forgetRejection(msg.room);
        if (this.rooms.has(msg.room)) this.joinedRooms.add(msg.room);
      }
      if (wasGone && this.reconnectAttempts === 0 && typeof window !== 'undefined') window.dispatchEvent(new Event(SERVER_BACK_EVENT));
      const h = this.roomHandler(msg.room);
      if (h) {
        try { h.onJoined?.(this.peersOf(msg), this.gegenseiteOf(msg)); } catch { /* isolieren */ }
        // 1831: getrennt in einem EIGENEN try — eine werfende Zustands-Meldung
        // darf das Nein nicht verschlucken, und umgekehrt.
        if (msg.abgewiesen === true) { try { h.onRefused?.(); } catch { /* isolieren */ } }
      }
      return;
    }

    if (msg.type === 'peer_joined') {
      const h = this.roomHandler(msg.room);
      if (h) { try { h.onPeerJoined?.(this.peersOf(msg), this.gegenseiteOf(msg)); } catch { /* isolieren */ } }
      return;
    }

    if (msg.type === 'peer_left') {
      const h = this.roomHandler(msg.room);
      if (h) { try { h.onPeerLeft?.(this.peersOf(msg)); } catch { /* isolieren */ } }
      return;
    }

    if (msg.type === 'join_rejected') {
      const room = typeof msg.room === 'string' ? msg.room : null;
      // What the refusal does is the core's (reason, the one re-sign, kept, followed up).
      const raw = msg.reason;
      const verdict = muxRejected({
        reason: raw === undefined || raw === null ? null : String(raw),
        room: !!room, registered: !!room && this.rooms.has(room), reproved: !!room && this.reproved.has(room),
      });
      const reason = verdict.reason;
      // 1847: auch ein Nein ist eine Antwort — nicht weiter nachfragen. Der
      // Nachschlag darunter meldet sich über `sendJoin` selbst neu an.
      if (room) this.forgetJoin(room);
      // 1378: `proof_required` heißt, der Server hat unseren Eigentums-Nachweis
      // nicht gesehen oder nicht angenommen — der häufigste Grund ist ein
      // abgelaufener Stempel (eine Leitung, die lange stand und deren Uhr sich
      // verschoben hat). Einmal frisch unterschreiben und denselben Raum erneut
      // versuchen; hilft das nicht, geht die Ablehnung an den Konsumenten und
      // bleibt sichtbar, statt in einer Schleife zu verschwinden.
      if (verdict.reprove && room) {
        this.reproved.add(room);
        logDiag('connection', 'mux join proof abgelehnt — neu unterschreiben', `room=${room}`);
        resetOwnershipProof();
        this.sendJoin(room);
        return;
      }
      logDiag('connection', 'mux join rejected', `room=${room ?? '?'} ${reason}`);
      // 1902: Ein vorübergehendes Nein wird begrenzt nachgefasst; der Grund
      // bleibt lesbar, auch nach dem letzten Versuch.
      if (verdict.keep && room) {
        this.rejections.set(room, reason);
        if (verdict.followUp && !this.scheduleRejectedRetry(room)) {
          logDiag('connection', 'mux join abgelehnt — Nachfassen beendet', `room=${room} ${reason}`);
        }
      }
      const h = this.roomHandler(msg.room);
      if (h) { try { h.onRejected?.(reason); } catch { /* isolieren */ } }
      return;
    }

    // Alles übrige ist ein Signaling-Frame (offer/answer/ice/reoffer/id_relay/
    // call_relay/_dsrelay …). Er trägt das `room`-Feld — vom sendenden Mux-Client
    // gesetzt ODER vom Server injiziert, wenn ein Legacy-Sender es weglässt.
    const h = this.roomHandler(msg.room);
    if (h) { try { h.onSignal(msg); } catch { /* isolieren */ } }
  }

  /** Room-Handler zu einem `room`-Feld — mit Ein-Room-Fallback: trägt ein Frame
   *  (wider Erwarten) kein `room`, aber es ist genau EIN Room registriert, geht
   *  er an den. Robustheit gegen einen Server, der das Tag mal nicht setzt. */
  private roomHandler(room: unknown): MuxRoomHandlers | undefined {
    const by = muxRoute({ room: typeof room === 'string' ? room : null, count: this.rooms.size });
    if (by === 'name') return this.rooms.get(room as string);
    if (by === 'only') return this.rooms.values().next().value;
    return undefined;
  }

  /** Live-Room-Größe aus einem Event — `undefined`, wenn das Feld fehlt (der
   *  Konsument fällt dann auf seine fail-open-Semantik zurück, statt fälschlich
   *  „Room leer" anzunehmen). */
  private peersOf(msg: any): number | undefined {
    return typeof msg.peers === 'number' ? msg.peers : undefined;
  }

  /** 1377f: Paar-Raum — sitzt die ANDERE Kennung da (nicht nur eine eigene
   *  weitere Leitung)? `undefined`, wenn der Server es nicht sagt. */
  private gegenseiteOf(msg: any): boolean | undefined {
    return typeof msg.gegenseite === 'boolean' ? msg.gegenseite : undefined;
  }

  // ── Welches Fenster die Leitung hält (1902) ─────────────────────────────────

  /**
   * Die Sperre einmal anfragen: frei → halten; belegt → das sagen und sich in
   * die Schlange des Browsers stellen.
   */
  private askLine(): void {
    if (!this.lineLock || !muxAskLock({ destroyed: !!this.destroyed, suspended: !!this.suspended, asked: !!this.lineAsked, lock: !!this.lineLock })) return;
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (!locks) { void this.holdLine(); return; }
    this.lineAsked = true;
    const hold = ++this.lineHold;
    locks.request(this.lineLock, { ifAvailable: true }, (lock) => {
      if (lock) return this.holdLine(hold);
      this.setLineElsewhere();
      this.queueLine();
      return undefined;
    }).catch(() => this.lineLost(hold));
  }

  /** Hinten anstellen — ohne Stehlen, ohne Nachdrängen. */
  private queueLine(): void {
    if (this.destroyed || !this.lineLock) return;
    this.lineQueue?.abort();
    const queue = new AbortController();
    this.lineQueue = queue;
    const hold = ++this.lineHold;
    navigator.locks.request(this.lineLock, { signal: queue.signal }, () => {
      if (this.lineQueue === queue) this.lineQueue = undefined;
      return this.holdLine(hold);
    }).catch(() => {
      // Abgebrochen (gestohlen von uns selbst, zerstört) oder uns wieder
      // weggenommen, nachdem wir sie aus der Schlange bekamen.
      if (queue.signal.aborted) return;
      this.lineLost(hold);
    });
  }

  /**
   * Die Leitung in dieses Fenster holen — nur auf den ausdrücklichen Wunsch
   * des Menschen („Hier verwenden"). Das andere Fenster gibt sie ab und stellt
   * sich an; es stiehlt nicht zurück.
   */
  takeLine(): void {
    if (this.destroyed || !this.lineLock || this.lineState === 'held') return;
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (!locks) return;
    this.lineQueue?.abort();
    this.lineQueue = undefined;
    this.lineAsked = true;
    const hold = ++this.lineHold;
    logDiag('connection', 'mux line hierher geholt', `rooms=${this.rooms.size}`);
    locks.request(this.lineLock, { steal: true }, () => this.holdLine(hold)).catch(() => this.lineLost(hold));
  }

  /**
   * 2943 (G LOW 9): give the Web Lock back (held or queued) once no room is
   * left. The next `joinRoom` asks for it again through `boot` → `askLine`.
   */
  private dropLineLock(): void {
    this.lineIdleTimer = undefined;
    if (!muxDropLock({ destroyed: !!this.destroyed, lock: !!this.lineLock, rooms: this.rooms.size })) return;
    this.lineHold++; // late callbacks of the old request are stale now
    this.lineQueue?.abort();
    this.lineQueue = undefined;
    const release = this.lineRelease;
    this.lineRelease = undefined;
    this.lineAsked = false;
    if (this.lineState !== 'none') {
      this.lineState = 'none';
      noteLineElsewhere(false);
      logDiag('connection', 'mux line freigegeben', 'rooms=0');
    }
    release?.();
  }

  /**
   * 3382bu: the page goes — close the line and give the Web Lock back NOW
   * (held or queued), see {@link suspended}. The rooms stay registered: a page
   * the browser keeps resumes on `pageshow`; a page that is really gone takes
   * all of it with it anyway.
   */
  private suspendForPageHide(): void {
    if (this.destroyed || this.suspended) return;
    this.suspended = true;
    // 3536t: said, so a report shows a line that a pagehide shut.
    logDiag('connection', 'mux line beim Verlassen der Seite geschlossen', `rooms=${this.rooms.size}`);
    clearTimeout(this.lineIdleTimer);
    this.lineIdleTimer = undefined;
    this.closeLine();
    if (!this.lineLock) return;
    this.lineHold++; // a grant still on its way is stale now (handed straight back)
    this.lineQueue?.abort();
    this.lineQueue = undefined;
    const release = this.lineRelease;
    this.lineRelease = undefined;
    this.lineAsked = false;
    this.lineState = 'none';
    release?.();
  }

  /** 3382bu/3536t: the page is still there — the suspended line comes back. */
  private resumeAfterPageHide(how: string): void {
    this.suspended = false;
    logDiag('connection', 'mux line wieder aufgenommen', `${how} rooms=${this.rooms.size}`);
    if (this.rooms.size > 0) this.ensureLine();
  }

  /** Die Sperre ist unser: bis zum Zerstören halten, und die Leitung öffnen. */
  private holdLine(hold?: number): Promise<void> {
    // 2943 (G LOW 9): a grant that arrives after `dropLineLock` is stale —
    // hand it straight back instead of holding it with zero rooms.
    if (muxStale({ hold, current: this.lineHold })) return Promise.resolve();
    this.lineState = 'held';
    noteLineElsewhere(false);
    logDiag('connection', 'mux line gehalten', `rooms=${this.rooms.size}`);
    const held = new Promise<void>((resolve) => { this.lineRelease = resolve; });
    if (!this.destroyed && this.rooms.size > 0) queueMicrotask(() => this.ensureLine());
    return held;
  }

  /**
   * Ein anderes Fenster hat die Leitung geholt (1902). Die eigene schließen —
   * die Räume bleiben registriert —, den Räumen sagen, dass die Leitung weg ist,
   * und sich hinten anstellen.
   */
  private lineLost(hold: number): void {
    if (this.destroyed || muxStale({ hold, current: this.lineHold })) return;
    logDiag('connection', 'mux line an ein anderes Fenster abgegeben', `rooms=${this.rooms.size}`);
    this.lineRelease = undefined;
    const hadLine = !!this.ws;
    this.closeLine();
    this.setLineElsewhere();
    if (hadLine) {
      for (const h of this.rooms.values()) { try { h.onLineDown?.(); } catch { /* isolieren */ } }
    }
    this.queueLine();
  }

  private setLineElsewhere(): void {
    this.lineState = 'elsewhere';
    noteLineElsewhere(true);
  }

  /** Hält gerade ein anderes Fenster desselben Geräts die Leitung? */
  isLineElsewhere(): boolean {
    return this.lineState === 'elsewhere';
  }

  // ── Liveness-Heartbeat (455/654, jetzt EINMAL pro Leitung) ───────────────────

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      // 6674: a socket WebKit closed without its close event stood shut for
      // good — the probe goes out only on an open line. Torn down like a zombie.
      if (!this.destroyed && this.ws?.readyState === WebSocket.CLOSED) { this.killAndReconnect(); return; }
      this.probe();
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    clearTimeout(this.connectTimer);
    this.connectTimer = undefined;
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = undefined; }
    if (this.pongTimer) { clearTimeout(this.pongTimer); this.pongTimer = undefined; }
    this.pongPending = false;
  }

  /** Einen App-Level-Ping schicken und auf das Pong warten; bleibt es aus, ist
   *  die Leitung tot (Netzwechsel ohne TCP-RST) → killAndReconnect. */
  private probe(timeoutMs: number = PONG_TIMEOUT_MS): void {
    if (!this.ws || !muxProbe({ destroyed: !!this.destroyed, readyState: this.ws.readyState, pongPending: !!this.pongPending })) return;
    this.pongPending = true;
    clearTimeout(this.pongTimer);
    this.pongTimer = setTimeout(() => {
      if (!this.destroyed && this.pongPending) this.killAndReconnect();
    }, timeoutMs);
    try { this.ws.send(JSON.stringify({ type: 'ping' })); }
    catch { this.killAndReconnect(); }
  }

  private notePong(): void {
    this.pongPending = false;
    if (this.pongTimer) { clearTimeout(this.pongTimer); this.pongTimer = undefined; }
  }

  /** Toten Socket hart wegräumen und sofort (ohne Backoff) neu aufbauen. */
  private killAndReconnect(): void {
    if (this.destroyed) return;
    logDiag('connection', 'mux zombie → reconnect', `rooms=${this.rooms.size}`);
    this.stopHeartbeat();
    this.resetJoins();
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch { /* toter Socket */ }
    }
    // 2943 (G LOW 9): deliberately NO onLineDown here — a dead signaling
    // socket says nothing about a live WebRTC channel, and onLineDown would
    // tear that down. The consumer's onLineOpen keeps an open channel as is.
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    if (muxResets('kill')) this.reconnectAttempts = 0;
    this.boot();
  }
}

// ── Geteiltes Singleton ────────────────────────────────────────────────────────
// EINE Leitung app-weit: p2p-manager (Chat-Pair-Rooms) UND device-sync-mesh
// (Geräte-Pair-Rooms) holen sich denselben Mux, sodass alle anonymen Pair-Rooms
// über GENAU EINE WebSocket laufen (Aras' Auftrag 740: „alle Chats + Geräteabgleich
// eine Leitung"). Modul-Singleton → pro Browser-Kontext (window) eine Instanz; in
// Tests hat jeder Kontext seinen eigenen.
let _sharedMux: SignalingMux | null = null;

export function getSignalingMux(): SignalingMux {
  // 1902: die App-weite Leitung hält genau ein Fenster je Browser-Profil.
  if (!_sharedMux) _sharedMux = new SignalingMux({ lineLock: SIGNALING_LINE_LOCK });
  return _sharedMux;
}
