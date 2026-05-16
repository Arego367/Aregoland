// 1175c: Sender-Key-Verteilung über 1:1-libsignal-Sessions.
//
// Sender-Seite (Hauptgerät): pro Channel wird genau ein eigener AES-GCM-256-
// Sender-Key erzeugt und an alle anderen Raum-Mitglieder einzeln zugestellt.
// Transport: jedes Mitglied bekommt den Sender-Key in einem X3DH-/Double-
// Ratchet-Envelope (libsignal). Der Server (`POST /space-sender-key-share`)
// ist Relay — Online-Push per WS, Offline-Buffer im Inbox-Channel.
//
// Empfänger-Seite: jeder Client (egal Hauptgerät oder Client-Gerät) empfängt
// `space_sender_key_share` über die normale WS-Verbindung, entschlüsselt mit
// seiner libsignal-Session und speichert in `aregoland_received_sender_keys`.

import {
  generateSenderKeyBase64,
} from '@/app/auth/crypto';
import {
  loadOwnSenderKey,
  saveOwnSenderKey,
  saveReceivedSenderKey,
  type OwnSenderKey,
} from './sender-keys';

const SIGNALING_BASE_URL =
  (import.meta as any).env?.VITE_SIGNALING_HTTP_URL ?? '';

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

interface WireShareInner {
  /** Schema-Marker, falls wir später erweitern. */
  v: 1;
  channelId: string;
  spaceId: string;
  /** Base64 der AES-GCM-256-Key-Bytes. */
  keyBase64: string;
  /** ISO Timestamp der Erzeugung. */
  generatedAt: string;
}

interface WireShareEnvelope {
  sender_aregoland_id: string;
  channel_id: string;
  space_id: string;
  /** libsignal-Ciphertext für `inner` (JSON-Stringify(WireShareInner)). */
  signal_message: { type: number; body: string };
}

/**
 * Lazy-Import des Signal-Moduls. Wird nur beim ersten Sender-Key-Versand /
 * -Empfang geladen — der Bundle bleibt im Plaintext-Pfad schlank.
 */
async function loadSignal() {
  return import('@/app/lib/signal');
}

/**
 * Sender-Key für einen Channel laden — und falls noch keiner existiert, vom
 * Hauptgerät erzeugen + persistieren. Auf Nicht-Hauptgeräten gibt diese
 * Funktion `null` zurück (Client-Geräte verteilen nicht selbst).
 */
export function getOrCreateOwnSenderKey(
  channelId: string,
  options: { isMainDevice: boolean },
): OwnSenderKey | null {
  const existing = loadOwnSenderKey(channelId);
  if (existing) return existing;
  if (!options.isMainDevice) return null;
  const entry: OwnSenderKey = {
    channelId,
    keyBase64: generateSenderKeyBase64(),
    generatedAt: new Date().toISOString(),
  };
  saveOwnSenderKey(entry);
  return entry;
}

/**
 * Verteilt den aktuellen eigenen Sender-Key für einen Channel an alle anderen
 * Raum-Mitglieder. Kein-Op wenn ich kein Hauptgerät bin oder keinen Key habe.
 * Jeder Empfänger wird einzeln über die 1:1-libsignal-Session adressiert.
 *
 * Wenn ein Empfänger noch kein Pre-Key-Bundle veröffentlicht hat, wird er hier
 * übersprungen — der nächste Versand-Versuch (z.B. nach erneutem Beitritt
 * oder Membership-Tick) fängt ihn dann auf.
 */
export async function distributeOwnSenderKey(args: {
  myAregolandId: string;
  spaceId: string;
  channelId: string;
  memberIds: string[];
  isMainDevice: boolean;
}): Promise<{ delivered: string[]; skipped: string[] }> {
  const result = { delivered: [] as string[], skipped: [] as string[] };
  if (!args.isMainDevice) return result;

  const own = getOrCreateOwnSenderKey(args.channelId, { isMainDevice: true });
  if (!own) return result;

  const recipients = args.memberIds.filter(id => id !== args.myAregolandId);
  if (recipients.length === 0) return result;

  let signal: Awaited<ReturnType<typeof loadSignal>>;
  try {
    signal = await loadSignal();
  } catch (err) {
    console.warn('[sender-keys] signal-Modul nicht ladbar', err);
    for (const id of recipients) result.skipped.push(id);
    return result;
  }

  const identity = await signal.initializeSignal();

  const inner: WireShareInner = {
    v: 1,
    channelId: args.channelId,
    spaceId: args.spaceId,
    keyBase64: own.keyBase64,
    generatedAt: own.generatedAt,
  };
  const innerJson = JSON.stringify(inner);

  for (const target of recipients) {
    try {
      let session = signal.getSessionCipher(identity.store, target, 1);
      // Bestehende Session wiederverwenden — wenn keine offene Session
      // existiert, X3DH aufbauen.
      const hasOpen = await signal.hasSignalSession(identity.store, target, 1);
      if (!hasOpen) {
        const built = await signal.establishSession(identity.store, target, 1);
        if (!built) {
          result.skipped.push(target);
          continue;
        }
        session = built;
      }
      const signalMessage = await signal.signalEncrypt(session, innerJson);
      const envelope: WireShareEnvelope = {
        sender_aregoland_id: args.myAregolandId,
        channel_id: args.channelId,
        space_id: args.spaceId,
        signal_message: signalMessage,
      };
      const res = await fetch(`${SIGNALING_BASE_URL}/space-sender-key-share`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ target_user_id: target, payload: envelope }),
      });
      if (res.ok) result.delivered.push(target);
      else result.skipped.push(target);
    } catch (err) {
      console.warn('[sender-keys] share fehlgeschlagen für', target, err);
      result.skipped.push(target);
    }
  }
  return result;
}

/**
 * Rotation: bei Mitglied-Austritt oder Hauptgerät-Wechsel wird der eigene
 * Sender-Key neu erzeugt und an die verbleibenden Mitglieder verteilt — das
 * ausgetretene Mitglied bzw. das alte Hauptgerät kann ab jetzt keine neuen
 * Nachrichten mehr entschlüsseln.
 */
export async function rotateAndDistributeOwnSenderKey(args: {
  myAregolandId: string;
  spaceId: string;
  channelId: string;
  memberIds: string[];
  isMainDevice: boolean;
}): Promise<void> {
  if (!args.isMainDevice) return;
  const fresh: OwnSenderKey = {
    channelId: args.channelId,
    keyBase64: generateSenderKeyBase64(),
    generatedAt: new Date().toISOString(),
  };
  saveOwnSenderKey(fresh);
  await distributeOwnSenderKey(args);
}

/**
 * Reconciler fuer alle Channels eines Raums. Wird beim Oeffnen eines Channels,
 * nach Mitglied-Entfernung und nach Hauptgeraet-Wechsel aufgerufen.
 *
 *  * `rotate: true` erzeugt fuer jeden Channel einen frischen Sender-Key
 *    (Austritt eines Mitglieds, Hauptgeraet-Wechsel).
 *  * `rotate: false` (Default) reicht den bestehenden Key an Empfaenger, die
 *    ihn noch nicht haben — Beitritt-Pfad und Idempotent-Refresh.
 */
export async function reconcileSpaceSenderKeys(args: {
  myAregolandId: string;
  spaceId: string;
  channels: { id: string }[];
  memberIds: string[];
  isMainDevice: boolean;
  rotate?: boolean;
}): Promise<void> {
  if (!args.isMainDevice) return;
  for (const ch of args.channels) {
    if (args.rotate) {
      await rotateAndDistributeOwnSenderKey({
        myAregolandId: args.myAregolandId,
        spaceId: args.spaceId,
        channelId: ch.id,
        memberIds: args.memberIds,
        isMainDevice: true,
      });
    } else {
      await distributeOwnSenderKey({
        myAregolandId: args.myAregolandId,
        spaceId: args.spaceId,
        channelId: ch.id,
        memberIds: args.memberIds,
        isMainDevice: true,
      });
    }
  }
}

/**
 * Verarbeitet eine vom Server gepushte `space_sender_key_share`-WS-Nachricht.
 * Entschlüsselt das libsignal-Envelope und persistiert den empfangenen
 * Sender-Key. Tolerant gegenüber Duplikaten — Duplikat-Shares aus dem Inbox-
 * Buffer werden wie ein normaler Save behandelt (idempotent).
 */
export async function handleIncomingSenderKeyShare(
  envelope: WireShareEnvelope,
  myAregolandId: string,
): Promise<boolean> {
  if (envelope.sender_aregoland_id === myAregolandId) return false;
  if (!envelope.signal_message) return false;
  try {
    const signal = await loadSignal();
    const identity = await signal.initializeSignal();
    const session = signal.getSessionCipher(identity.store, envelope.sender_aregoland_id, 1);
    const innerJson = await signal.signalDecrypt(session, envelope.signal_message);
    const inner = JSON.parse(innerJson) as WireShareInner;
    if (inner?.v !== 1 || typeof inner.keyBase64 !== 'string' || !inner.channelId) return false;
    saveReceivedSenderKey({
      senderAregolandId: envelope.sender_aregoland_id,
      channelId: inner.channelId,
      keyBase64: inner.keyBase64,
      receivedAt: new Date().toISOString(),
    });
    return true;
  } catch (err) {
    console.warn('[sender-keys] incoming share konnte nicht entschluesselt werden', err);
    return false;
  }
}
