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

import { bytesToBase64 } from './group-store';

const SIGNALING_BASE_URL =
  (import.meta as unknown as { env?: { VITE_SIGNALING_URL?: string } }).env?.VITE_SIGNALING_URL ??
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws-signal`;

// 596b: Neben Commit/Application zwei Epoch-Reconciliation-Marker. Fällt ein
// Gerät aus dem Epoch-Takt (WS-Down über den 3-s-Reconnect hinaus, Join-Fenster
// vor dem ersten Subscriber, paralleler Multi-Writer-Commit), kann es einen
// Commit verpassen — und holt ihn NIE nach, weil der Server nichts speichert
// (eiserne Regel). `resync-request` ruft die Raum-Mitglieder, `resync-tree`
// liefert die Antwort: das aktuelle GroupInfo mit öffentlichem RatchetTree, mit
// dem das hinterherhängende Gerät per External-Commit (RFC 9420 §12.4.3.2,
// `joinGroupExternal` resync) wieder aufschließt. Reiner P2P-Live-Austausch über
// denselben WS-Raum — kein Server-Speicher, kein Briefkasten.
export type MlsBroadcastKind = 'commit' | 'application' | 'resync-request' | 'resync-tree';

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
  /** Aregoland-Geräte-Kennung des Senders (libsignal-`registrationId`). */
  senderRegistrationId: number;
  /** Aregoland-ID des Senders. Wird nicht von MLS gebraucht, hilft aber
   *  beim UI-Routing (Eigenes-Echo ignorieren). */
  senderDeviceId: string;
  /** Nur bei `resync-tree`: deviceId des Anfragers, an den die Tree-Antwort
   *  gerichtet ist. Andere Mitglieder ignorieren sie (kein blindes Mit-Resync). */
  targetDeviceId?: string;
}

const BROADCAST_KINDS: ReadonlySet<string> = new Set<MlsBroadcastKind>([
  'commit', 'application', 'resync-request', 'resync-tree',
]);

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
}

export function subscribeMlsBroadcast(opts: MlsBroadcastSubscribeOptions): MlsBroadcastSubscription {
  const ws = new WebSocket(SIGNALING_BASE_URL);
  ws.onopen = () => {
    try {
      ws.send(JSON.stringify({ type: 'join', roomId: roomId(opts.spaceId) }));
    } catch (err) {
      opts.onError?.(err);
    }
    opts.onOpen?.();
  };
  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(String(event.data));
      if (data?.algo === 'mls-rfc9420-v1' && typeof data.kind === 'string' && BROADCAST_KINDS.has(data.kind)) {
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

/** Schickt einen Commit oder eine Application-Message an alle Raum-Mitglieder.
 *  Die WS-Verbindung ist transient — wir öffnen sie, senden und schließen
 *  wieder. Für hohe Frequenz hält der `subscribeMlsBroadcast`-Caller eine
 *  Dauer-Verbindung, ein zweiter Connect kostet auf demselben Host nur
 *  einen TCP-Roundtrip. */
export async function publishMlsBroadcast(args: {
  spaceId: string;
  message: MlsBroadcastMessage;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(SIGNALING_BASE_URL);
    const send = () => {
      try {
        ws.send(JSON.stringify({ type: 'join', roomId: roomId(args.spaceId) }));
        ws.send(JSON.stringify(args.message));
        setTimeout(() => { try { ws.close(); } catch { /* */ } resolve(); }, 50);
      } catch (err) {
        try { ws.close(); } catch { /* */ }
        reject(err);
      }
    };
    ws.onopen = send;
    ws.onerror = (err) => reject(err);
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
  return {
    algo: 'mls-rfc9420-v1',
    kind: args.kind,
    msg: bytesToBase64(args.mlsMessageBytes),
    epoch: args.epoch,
    senderRegistrationId: args.senderRegistrationId,
    senderDeviceId: args.senderDeviceId,
    ...(args.targetDeviceId ? { targetDeviceId: args.targetDeviceId } : {}),
  };
}
