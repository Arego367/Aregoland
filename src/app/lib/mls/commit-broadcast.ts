// 1216: the house's MLS group traffic in its room `space-mls:<spaceId>`.
//
// Commits (RFC 9420 §12.4) move the group state on (add, remove, update). Every
// member applies each commit in the same order, or their states part; the node
// hands them on in the order they came, and two writers at once are settled by
// MLS itself over the epoch counter.
//
// 5530ac: the room is on the line to the house's own node alone
// (`house-rooms.ts`, daemon/house-rooms.js); our server sees none of it. The
// line has proven who this device is in THIS house (3301) before any room is
// joined, and the node lets members in only. The content is sealed for the
// group; `senderDeviceId` stands in the clear for the node and the members.

import { bytesToBase64 } from './group-store';
import { openHouseRoom, publishToHouseRoom, wakeWithHouseLine } from '@/app/lib/house-rooms';
import { type WiederverbindePlan } from '@/app/lib/reconnect-plan';
import { shortId } from '@/app/lib/diagnostics';
import { keepSocketOpen } from '@/app/lib/persistent-socket';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { mlsPublishAnswerMs } from './small-rules';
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
  /** The node confirmed the join (`joined`) — the room took us. 6832: with the
   *  newest commit epoch it knows there, `null` when it knows none. */
  onJoined?(newestEpoch: number | null): void;
  /** 6832: this device's own epoch, named with the join — the node learns
   *  from it, should it know less. */
  ownEpoch?(): Promise<number | null>;
}

export function subscribeMlsBroadcast(opts: MlsBroadcastSubscribeOptions): MlsBroadcastSubscription {
  // 5530ac: on the line to the house's node alone; the line has proven who this
  // device is in the house (3301), so the join goes out as soon as it is open.
  const ws = openHouseRoom(opts.spaceId, roomId(opts.spaceId));
  ws.onopen = () => {
    const join = (epoch: number | null) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ type: 'join', ...(epoch !== null ? { mls_epoch: epoch } : {}) }));
      } catch (err) {
        opts.onError?.(err);
      }
      opts.onOpen?.();
    };
    if (opts.ownEpoch) void opts.ownEpoch().then(join, () => join(null));
    else join(null);
  };
  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(String(event.data));
      // Refused: the line ends here, and the rebuild knocks again (ever more seldom).
      if (data?.type === 'join_rejected') { ws.close(); return; }
      if (data?.type === 'joined') {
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
      onJoined: opts.onJoined,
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
    close: () => leitung.close(),
  };
}

/** 2298: how long a sent frame waits for the node's answer. Nobody looks at
 *  a commit going out — it runs in the background (P20) — and a node that
 *  takes it answers within one round trip. No answer is a no (S10). The
 *  core's value (5986h, `mls/small-rules.ts`; no web copy). */
export { mlsPublishAnswerMs };

/** Sends a commit or an application message to every member of the room, over
 *  the line to the house's node (5530ac). It resolves only once the node has
 *  taken the frame (`relay_accepted`, 2298). It rejects when the line is not
 *  there, ends first, or no answer comes (S10). */
export async function publishMlsBroadcast(args: {
  spaceId: string;
  message: MlsBroadcastMessage;
  /** Only for tests: the answer deadline (`mlsPublishAnswerMs()`). */
  answerMs?: number;
}): Promise<void> {
  await publishToHouseRoom(args.spaceId, roomId(args.spaceId), args.message, args.answerMs ?? mlsPublishAnswerMs());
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
