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

export type MlsBroadcastKind = 'commit' | 'application';

export interface MlsBroadcastMessage {
  /** Wire-Marker; Foundation 1215 hat 'mls-rfc9420-v1'. */
  algo: 'mls-rfc9420-v1';
  kind: MlsBroadcastKind;
  /** MLSMessage-Wire-Form (Base64): bei `commit` ein `mls_public_message`-
   *  oder `mls_private_message`-Envelope, bei `application` ein
   *  `mls_private_message`-Envelope. */
  msg: string;
  /** Group-Epoch zum Zeitpunkt des Erzeugens — Empfänger nutzt ihn zur
   *  Out-of-Order-Erkennung. */
  epoch: number;
  /** Aregoland-Geräte-Kennung des Senders (libsignal-`registrationId`). */
  senderRegistrationId: number;
  /** Aregoland-ID des Senders. Wird nicht von MLS gebraucht, hilft aber
   *  beim UI-Routing (Eigenes-Echo ignorieren). */
  senderDeviceId: string;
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
      if (data?.algo === 'mls-rfc9420-v1' && (data.kind === 'commit' || data.kind === 'application')) {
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
  mlsMessageBytes: Uint8Array;
  epoch: number;
  senderRegistrationId: number;
  senderDeviceId: string;
}): MlsBroadcastMessage {
  return {
    algo: 'mls-rfc9420-v1',
    kind: args.kind,
    msg: bytesToBase64(args.mlsMessageBytes),
    epoch: args.epoch,
    senderRegistrationId: args.senderRegistrationId,
    senderDeviceId: args.senderDeviceId,
  };
}
