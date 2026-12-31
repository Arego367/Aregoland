// 1216: MLS-Commit-Broadcast über den WS-Raum `space-mls:<spaceId>`.
//
// Commits (RFC 9420 §12.4) sind die Schreib-Operationen, die den Group-State
// fortschreiben (Add/Remove/Update). Alle Mitglieder müssen jeden Commit in
// derselben Reihenfolge anwenden, sonst divergieren ihre Group-States. Der
// Signaling-Server relayt das WS-Room-Pattern bereits seit 1175a (siehe
// `space-chat:`, `space-meta:`) — wir hängen `space-mls:` an. Reihenfolge
// wird vom Server-WS-Relay sequenziell ausgeliefert (Multi-Writer-Konflikte
// löst MLS selbst über die Epoch-Counter — wer „zu früh" commitet sieht
// auf der nächsten Epoch-Boundary, dass sein Commit zurückgewiesen wurde).
//
// Application-Messages laufen ebenfalls über diesen Raum — Wire-Format
// unterscheidet sie über `kind`.
//
// ── 1521 Schritt D: Diese Leitung meldet sich an, bevor sie beitritt ────────
//
// Sie tat es nicht — sie machte auf und trat sofort bei. Genau der Befund, den
// 1273 an `space-chat:`/`space-meta:` geschlossen hat, nur an dem Raum, den
// jene Messung nicht kannte: der Server kannte das Präfix `space-mls:`
// überhaupt nicht, es lief als beliebiger Raum durch. Gemessen (Tester, 1521b):
// hier kam JEDER hinein — eine nie angemeldete Leitung, ein dauerhaft
// Gebannter, ein Knoten eines fremden Hauses.
//
// Der Inhalt bleibt verschlüsselt, aber der Rahmen ist es nicht: `senderDeviceId`
// steht im Klartext darin (siehe unten). Ein Fremder erfuhr also nicht „jemand
// hat die Gruppe geändert", sondern WER — dazu Zeitpunkt, Haus und wer gerade
// da ist (`joined`/`peer_joined`/`peer_left` samt Anwesenheitszahl).
//
// Verlangt wird der NACHGEWIESENE Zutritt, nicht die Zugehörigkeit. Ein
// angemeldeter Fremder, der die Haus-Kennung kennt, kommt weiterhin herein —
// dieselbe Lage wie an `space-meta:`, und dieselbe eine Frage steht dafür auf
// einem eigenen Deckblatt (1535). Zwei Deckblätter, die dieselbe Frage getrennt
// beantworten, geben zwei verschiedene Antworten.
//
// DIE FALLEN beim Anhängen stehen in `space-socket-auth.ts` und gelten hier
// wörtlich: `auth` vor `join`, `join` erst nach `auth_ok` — und `auth_ok` heißt
// NICHT „Nachweis angenommen" (das Feld `proven` entscheidet). Wer das
// übersieht, tritt bei, wird mit 4001 zugemacht und wundert sich über eine
// stille Gruppe.
//
// WARUM DIE IDENTITÄT HIER GEHOLT WIRD statt durchgereicht: `publishMlsBroadcast`
// wird aus `auto-switch.ts` gerufen, das keine `UserIdentity` führt, sondern nur
// `myDeviceId`/`registrationId`/`signingKey`. Ein zusätzlicher Parameter wäre an
// jeder dieser Stellen nachzureichen — und die eine, die ihn vergisst, bricht die
// Schlüssel-Verteilung still. `loadIdentity()` ist dieselbe eine Identität des
// Geräts und in `src/app/lib/` der übliche Weg; der Eigentums-Nachweis wird
// ohnehin modulweit gemerkt, kostet also keine zweite Unterschrift.
// 3301 (H1): seit es Haus-Identitäten gibt, ist es `hausIdentity(spaceId)` —
// die Identität, unter der DIESES Haus mich kennt (ohne Bindung dieselbe).

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { bytesToBase64 } from './group-store';
import { signalingWsUrl } from '@/app/lib/server-base';
import { attachSpaceSocketAuth } from '@/app/lib/space-socket-auth';
import { sendToHouseRoom, tapHouseRoom, wakeWithHouseLine } from '@/app/lib/house-rooms';
import { type WiederverbindePlan } from '@/app/lib/reconnect-plan';
import { shortId } from '@/app/lib/diagnostics';
import { keepSocketOpen } from '@/app/lib/persistent-socket';
import { markMlsLineFull, clearMlsLineFull } from './line-refusal';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { mlsPublishAnswer, mlsPublishAnswerMs } from './small-rules';
// 4018a: the broadcast's wire form, which frame is one and the receiver's route are the core's
// (`core/src/cards/house/mls_group.rs`, card 6 6.141 part 11); the sockets stay here.


// 596b: Neben Commit/Application zwei Epoch-Reconciliation-Marker. Fällt ein
// Gerät aus dem Epoch-Takt (WS-Down über den 3-s-Reconnect hinaus, Join-Fenster
// vor dem ersten Subscriber, paralleler Multi-Writer-Commit), kann es einen
// Commit verpassen — und holt ihn NIE nach, weil der Server nichts speichert
// (eiserne Regel). `resync-request` ruft die Raum-Mitglieder, `resync-tree`
// liefert die Antwort: das aktuelle GroupInfo mit öffentlichem RatchetTree, mit
// dem das hinterherhängende Gerät per External-Commit (RFC 9420 §12.4.3.2,
// `joinGroupExternal` resync) wieder aufschließt. Reiner P2P-Live-Austausch über
// denselben WS-Raum — kein Server-Speicher, kein Briefkasten.
//
// 7095: `rejoin-request` — a member's device holds no state of the group
// although it may have a leaf in it (its Welcome did not open). It only asks;
// the device acting for the founder takes it in anew (`auto-switch.ts` `noteRejoinRequest`).
export type MlsBroadcastKind = 'commit' | 'application' | 'resync-request' | 'resync-tree' | 'rejoin-request';

export interface MlsBroadcastMessage {
  /** Wire-Marker; Foundation 1215 hat 'mls-rfc9420-v1'. */
  algo: 'mls-rfc9420-v1';
  kind: MlsBroadcastKind;
  /** MLSMessage-Wire-Form (Base64): bei `commit` ein `mls_public_message`-
   *  oder `mls_private_message`-Envelope, bei `application` ein
   *  `mls_private_message`-Envelope, bei `resync-tree` ein `mls_group_info`-
   *  Envelope (öffentlicher RatchetTree + external_pub). Bei `resync-request`
   *  leer (''). */
  msg: string;
  /** Group-Epoch zum Zeitpunkt des Erzeugens — Empfänger nutzt ihn zur
   *  Out-of-Order-Erkennung. Bei `resync-request` die aktuelle (zurückliegende)
   *  Epoch des Anfragers, damit nur tatsächlich weiter-fortgeschrittene
   *  Mitglieder antworten. */
  epoch: number;
  /** Aregoland-Geräte-Kennung des Senders (die `registrationId` der Identität, `signal/signal-store.ts`). */
  senderRegistrationId: number;
  /** Aregoland-ID des Senders. Wird nicht von MLS gebraucht, hilft aber
   *  beim UI-Routing (Eigenes-Echo ignorieren). */
  senderDeviceId: string;
  /** Nur bei `resync-tree`: deviceId des Anfragers, an den die Tree-Antwort
   *  gerichtet ist. Andere Mitglieder ignorieren sie (kein blindes Mit-Resync). */
  targetDeviceId?: string;
}

/** A socket frame that is a broadcast: the wire marker and one of the five kinds. */
export function isMlsBroadcastMessage(data: unknown): boolean {
  return houseRoles<boolean>('isMlsBroadcastMessage', { data: T(data) });
}

/** What the receiver does with a broadcast: its own echo and a tree answer for another device are ignored. */
export type MlsBroadcastRoute = 'ignore' | 'commit' | 'resync-request' | 'resync-tree' | 'rejoin-request';

export function mlsBroadcastRoute(msg: MlsBroadcastMessage, myDeviceId: string): MlsBroadcastRoute {
  return houseRoles<MlsBroadcastRoute>('mlsBroadcastRoute', { msg: T(msg), myDeviceId: T(myDeviceId) });
}

function roomId(spaceId: string): string {
  return `space-mls:${spaceId}`;
}

/** Verbindung pro Raum. App.tsx hält genau einen Subscriber je Raum offen
 *  (parallel zum `space-chat:`-Subscriber). Reconnect wird hier nicht
 *  gehandhabt — der Aufrufer hängt `onCloseRetry` an, falls gewünscht. */
export interface MlsBroadcastSubscription {
  ws: WebSocket;
  spaceId: string;
  close(): void;
}

export interface MlsBroadcastSubscribeOptions {
  spaceId: string;
  onMessage(msg: MlsBroadcastMessage): void;
  onError?(err: unknown): void;
  onOpen?(): void;
  /** 2107b: the server refused the join because the house room is full. It
   *  says so only to a proven member of the house; the close follows. */
  onRoomFull?(): void;
  /** 2107b: the server confirmed the join (`joined`) — the room took us.
   *  6832: with the newest commit epoch it relayed there, `null` when it knows none. */
  onJoined?(newestEpoch: number | null): void;
  /** 5530bh: the newest epoch the house's NODE knows, named when the house line
   *  joins. It may know less than the server (fresh or updated node), so it can
   *  only tell of a gap: it is neither the server's join nor proof of being level. */
  onNodeEpoch?(newestEpoch: number): void;
  /** 6832: this device's own epoch, named with the join — from it the server
   *  knows the newest one again after its restart, without keeping any. */
  ownEpoch?(): Promise<number | null>;
}

export function subscribeMlsBroadcast(opts: MlsBroadcastSubscribeOptions): MlsBroadcastSubscription {
  const ws = new WebSocket(signalingWsUrl());
  // Beigetreten wird erst nach `auth_ok` MIT `proven` — `attachSpaceSocketAuth`
  // ruft `onReady` genau dann. Kommt kein Nachweis zustande, schließt es die
  // Leitung und `onReady` fällt aus; der Aufrufer hängt seinen Neuversuch an das
  // `close`-Ereignis (`use-mls-commit-receiver.ts`), die Gruppe bleibt also nicht
  // still stehen.
  // 3301 (H1): the MLS line of a Haus logs in as the identity that Haus knows me as.
  const authPruefer = attachSpaceSocketAuth(ws, hausIdentity(opts.spaceId), () => {
    const join = (epoch: number | null) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ type: 'join', roomId: roomId(opts.spaceId), ...(epoch !== null ? { mls_epoch: epoch } : {}) }));
      } catch (err) {
        opts.onError?.(err);
      }
      opts.onOpen?.();
    };
    if (opts.ownEpoch) void opts.ownEpoch().then(join, () => join(null));
    else join(null);
  });
  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(String(event.data));
      // Erst der Anmelde-Prüfer: `auth_ok`/`auth_error` gehören ihm, und er
      // entscheidet daran, ob überhaupt beigetreten wird.
      if (authPruefer(data)) return;
      if (data?.type === 'join_rejected' && data.reason === 'full'
          && (data.room === undefined || data.room === roomId(opts.spaceId))) {
        opts.onRoomFull?.();
        return;
      }
      if (data?.type === 'joined'
          && (data.room === undefined || data.room === roomId(opts.spaceId))) {
        opts.onJoined?.(Number.isSafeInteger(data.mls_epoch) ? data.mls_epoch : null);
        return;
      }
      if (isMlsBroadcastMessage(data)) {
        opts.onMessage(data as MlsBroadcastMessage);
      }
    } catch {
      /* ignore — nicht jede WS-Nachricht ist MLS */
    }
  };
  ws.onerror = (err) => opts.onError?.(err);
  // 5642a: the MLS room also over the house's node line (card 6.73).
  // 5530bh: the node names the newest epoch too — a commit missed while the
  // house line was away is asked for; a node that knows none says nothing.
  tapHouseRoom(ws, opts.spaceId, roomId(opts.spaceId),
    (newest) => { if (newest !== null) opts.onNodeEpoch?.(newest); }, opts.ownEpoch);
  return {
    ws,
    spaceId: opts.spaceId,
    close: () => { try { ws.close(); } catch { /* */ } },
  };
}

/**
 * Dieselbe Leitung, aber sie bleibt bestehen: fällt sie, wird sie nach einer
 * wachsenden Wartezeit neu aufgebaut (`reconnect-plan.ts`).
 *
 * ── WARUM DAS HIER STEHT UND NICHT IM EMPFÄNGER-HAKEN ──────────────────────
 *
 * Es stand dort — als drei Zeilen im `close`-Ereignis von
 * `use-mls-commit-receiver.ts`, mit einem festen Abstand von 3 s. Zwei Gründe
 * haben es hierher gezogen:
 *
 *  1. **Es war nicht messbar.** Der Haken lebt in React und liest seine Räume
 *     aus der IndexedDB; ein Prüflauf hätte einen Browser samt vorbereitetem
 *     MLS-Stand gebraucht, um drei Zeilen Zeitrechnung zu sehen. Hier ist es ein
 *     gewöhnliches Modul: `tests/mls-wiederverbinden.smoke.mjs` fährt es gegen
 *     einen ECHTEN Signaling-Server und liest die Abstände am Draht ab.
 *  2. **Der Takt gehörte dem Server, nicht dem Empfänger.** Seit 1535 weist das
 *     Beitritts-Gate ab, wer nicht (mehr) zum Haus gehört — mit dem
 *     `close`-Rahmen, an dem der Wiederaufbau hängt. Wie oft dagegen angeklopft
 *     wird, ist eine Frage an die Leitung und nicht an den Empfänger.
 *
 * Der Haken ruft jetzt nur noch hier herein; er hält keinen Zeitgeber mehr.
 *
 * Seit 1671 liegt der Wiederaufbau noch eine Ebene tiefer: in
 * `persistent-socket.ts`, weil die Haus-Meta-Leitung dieselben vier
 * Entscheidungen braucht und die Kanal-Leitung (1684) die dritte ist. Hier
 * steht davon nur noch die Übersetzung.
 *
 * ── WAS „ES HAT GEKLAPPT" HEISST ──────────────────────────────────────────
 *
 * Nicht `onOpen`. Der feuert, sobald der `join` RAUS ist — bei einem
 * Ausgeschlossenen also auch, unmittelbar bevor der Server zumacht. Gemessen
 * wird darum die LEBENSDAUER der Leitung; die Begründung steht im Kopf von
 * `reconnect-plan.ts`.
 */
export interface MlsBroadcastPersistentOptions extends MlsBroadcastSubscribeOptions {
  /** Vorgabe: der gemeinsame Plan aus `reconnect-plan.ts`. Prüfläufe geben
   *  einen eigenen mit, um ohne echtes Warten zu messen. */
  plan?: WiederverbindePlan;
  /** Wird vor JEDEM Aufbau-Versuch gerufen (auch dem ersten) — für Prüfläufe
   *  und für die Fehlersuche. `wartezeitMs` ist die Pause, die vor diesem
   *  Versuch lag (0 beim ersten). */
  onVersuch?(nr: number, wartezeitMs: number): void;
  /** Zeitgeber, damit ein Prüflauf nicht in Echtzeit warten muss. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  jetzt?: () => number;
}

export interface MlsBroadcastPersistentSubscription {
  /** Die AKTUELLE Leitung — wechselt bei jedem Wiederaufbau. Kann `null` sein,
   *  solange gewartet wird. */
  aktuelle(): MlsBroadcastSubscription | null;
  /** Endgültig abbauen: kein weiterer Versuch, offener Zeitgeber gelöscht. */
  close(): void;
}

export function subscribeMlsBroadcastPersistent(
  opts: MlsBroadcastPersistentOptions,
): MlsBroadcastPersistentSubscription {
  // Der Wiederaufbau selbst steht in `persistent-socket.ts` und gehört keiner
  // Leitung allein: die Haus-Meta-Leitung hängt seit 1671 an demselben Stück
  // Code, und die Kanal-Leitung (1684) ist die dritte. Was hier bleibt, ist die
  // Übersetzung — welche Leitung gebaut wird und wo ihr `close` sitzt.
  const leitung = keepSocketOpen<MlsBroadcastSubscription>({
    open: () => subscribeMlsBroadcast({
      spaceId: opts.spaceId,
      onMessage: opts.onMessage,
      onError: opts.onError,
      onOpen: opts.onOpen,
      ownEpoch: opts.ownEpoch,
      onNodeEpoch: opts.onNodeEpoch,
      // 2107b: kept HERE, not in the caller — this is the one place that knows
      // both the house and the line, and a caller that forgot to pass it on
      // would be the silent refusal again (`line-refusal.ts`).
      onRoomFull: () => {
        markMlsLineFull(opts.spaceId);
        opts.onRoomFull?.();
      },
      // The refusal ends where the server takes the line: `joined` for this
      // room. Not the socket opening — a refused line opens too.
      onJoined: (newestEpoch) => {
        clearMlsLineFull(opts.spaceId);
        opts.onJoined?.(newestEpoch);
      },
    }),
    name: `space-mls ${shortId(opts.spaceId)}`,
    socketOf: (s) => s.ws,
    closeLine: (s) => s.close(),
    plan: opts.plan,
    onAttempt: opts.onVersuch,
    onOpenFailed: opts.onError,
    setTimer: opts.setTimer,
    clearTimer: opts.clearTimer,
    now: opts.jetzt,
    wakeOn: wakeWithHouseLine(opts.spaceId),
  });

  return {
    aktuelle: () => leitung.current(),
    close: () => {
      leitung.close();
      // Torn down for good (house left, MLS state gone): nothing is refused.
      clearMlsLineFull(opts.spaceId);
    },
  };
}

/** 2107b: the house room refused the line because it is full. */
export class MlsRoomFullError extends Error {
  constructor(readonly spaceId: string) {
    super('mls-broadcast: house room full');
    this.name = 'MlsRoomFullError';
  }
}

/** 2298: the relay could not take the frame — it is at what the server can
 *  hold, and nothing of it went out. Nobody in the house got it. */
export class MlsRelayBusyError extends Error {
  constructor(readonly spaceId: string) {
    super('mls-broadcast: relay at its limit, frame not sent');
    this.name = 'MlsRelayBusyError';
  }
}

/** 2298: how long a sent frame waits for the server's answer. Nobody looks at
 *  a commit going out — it runs in the background (P20) — and a server that
 *  takes it answers within one round trip. No answer is a no (S10). The
 *  core's value (5986h, `mls/small-rules.ts`; no web copy). */
export { mlsPublishAnswerMs };

/** Sends a commit or an application message to every member of the room.
 *  The line is transient: opened, sent, closed. It resolves only once the
 *  server has taken the frame (`relay_accepted`, 2298) — every copy sent or
 *  waiting its turn. It rejects when the room is full (`MlsRoomFullError`),
 *  when the relay is at its limit (`MlsRelayBusyError`), and when no answer
 *  comes (S10). Before 2298 it resolved 50 ms after sending, whatever the
 *  server did with the frame (P16). */
export async function publishMlsBroadcast(args: {
  spaceId: string;
  message: MlsBroadcastMessage;
  /** Only for tests: the answer deadline (`mlsPublishAnswerMs()`). */
  answerMs?: number;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(signalingWsUrl());
    // Genau EIN Ausgang, und er kommt genau einmal. Ohne diese Klammer bliebe
    // das Versprechen hängen, sobald der Nachweis scheitert: `onReady` fällt dann
    // aus, und alle Aufrufer stehen im `await` (**S10** — keine Antwort ist ein
    // Nein, nicht ein Warten ohne Ende).
    let fertig = false;
    let frist: ReturnType<typeof setTimeout> | null = null;
    const ack = crypto.randomUUID();
    const beenden = (err?: unknown) => {
      if (fertig) return;
      fertig = true;
      if (frist) clearTimeout(frist);
      try { ws.close(); } catch { /* */ }
      if (err) reject(err); else resolve();
    };
    // 3301 (H1): as the identity that Haus knows me as.
    const authPruefer = attachSpaceSocketAuth(ws, hausIdentity(args.spaceId), () => {
      try {
        ws.send(JSON.stringify({ type: 'join', roomId: roomId(args.spaceId) }));
        const text = JSON.stringify({ ...args.message, ack });
        ws.send(text);
        // 5642a: … and over the house's node line, where it stands (card 6.73).
        // The answer that counts is still the server's.
        sendToHouseRoom(args.spaceId, roomId(args.spaceId), text);
        frist = setTimeout(
          () => beenden(new Error('mls-broadcast: no answer from the server — not sent')),
          args.answerMs ?? mlsPublishAnswerMs(),
        );
      } catch (err) {
        beenden(err);
      }
    });
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data));
        if (authPruefer(data)) return;
        // 2107b: the room is full — this commit did not go out, and a promise
        // that resolved after 50 ms would say it had (P16). 2298: the
        // server's answer to exactly this frame. (5986h: the core reads it.)
        const answer = mlsPublishAnswer(data, ack);
        if (answer === 'full') {
          markMlsLineFull(args.spaceId);
          beenden(new MlsRoomFullError(args.spaceId));
          return;
        }
        if (answer === 'accepted') { beenden(); return; }
        if (answer === 'refused') { beenden(new MlsRelayBusyError(args.spaceId)); return; }
      } catch { /* nicht jede Nachricht ist JSON */ }
    };
    ws.onerror = (err) => beenden(err);
    // Schließt der Nachweis-Weg die Leitung, ist das hier der einzige Ort, an
    // dem der Aufrufer davon erfährt.
    ws.onclose = () => beenden(new Error('mls-broadcast: Leitung ohne anerkannten Nachweis geschlossen'));
  });
}

/** Hilfe für Sender: encodet eine MLSMessage (Commit/ApplicationMessage)
 *  in die Broadcast-Wire-Form. */
export function encodeBroadcastMessage(args: {
  kind: MlsBroadcastKind;
  /** Leer lassen (`new Uint8Array(0)`) bei `resync-request` — keine Nutzlast. */
  mlsMessageBytes: Uint8Array;
  epoch: number;
  senderRegistrationId: number;
  senderDeviceId: string;
  /** Nur `resync-tree`: Anfrager-deviceId, an den die Tree-Antwort geht. */
  targetDeviceId?: string;
}): MlsBroadcastMessage {
  return houseRoles<MlsBroadcastMessage>('encodeBroadcastMessage', {
    kind: T(args.kind), msg: T(bytesToBase64(args.mlsMessageBytes)), epoch: T(args.epoch),
    senderRegistrationId: T(args.senderRegistrationId), senderDeviceId: T(args.senderDeviceId), targetDeviceId: T(args.targetDeviceId),
  });
}
