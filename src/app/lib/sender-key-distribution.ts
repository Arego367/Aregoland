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
//
// HINWEIS HAUS-GENERALÜBERHOLUNG (678, aufgefallen bei 664): Multi-Device-
// Lücke dieser Architektur — Origination + Rotation sind auf das HAUPTGERÄT
// gegated (alle `isMainDevice`-Gates unten), die Mitglieds-Identität im Raum
// ist aber die Geräte-ID des BEITRETENDEN Geräts:
//   1. Beitritt von einem Nicht-Hauptgerät: für diese Mitglieds-ID entsteht
//      nie ein Sender-Key → das Mitglied kann nicht verschlüsselt senden
//      (fail-closed seit 664), und der Ready-Check der anderen
//      (`isChannelEncryptedReady`) wartet ewig auf einen Key unter seiner
//      Mitglieds-ID (Amber-Schloss bleibt).
//   2. Zweitgeräte generell: Key-Shares gehen nur an die Mitglieds-Geräte-
//      IDs, nie an Geschwister-Geräte desselben Kontos — ein Zweitgerät kann
//      Raum-Nachrichten weder lesen (kein empfangener Key) noch schreiben.
//   3. Rotation bei Hauptgerät-Wechsel verteilt unter der NEUEN Hauptgerät-
//      ID, die Mitglieds-ID im Raum bleibt die alte — gleiche Schieflage.
// Vorgeschlagener Weg (bei der Haus-Überholung zusammen mit der Rollen-
// Umstellung umsetzen, Aras/CEO 678b): Key-Origination pro Mitglieds-GERÄT
// statt pro Hauptgerät (wie beim Raum-Call, Card 6.25) und/oder Konto→Geräte-
// Auflösung bei der Key-Verteilung (wie MLS, `ep:mls/account-devices`).
// Rotations-Pfade (`rotateAndDistributeOwnSenderKey`, `reconcile…` mit
// rotate:true, `rotateSenderKeysForRevokedReaders`) mitziehen. Bis dahin gilt:
// Multi-Device-Mitglieder können Raum-Chat nur vom Hauptgerät nutzen.

import {
  generateSenderKeyBase64,
} from '@/app/auth/crypto';
import {
  loadOwnSenderKey,
  saveOwnSenderKey,
  saveReceivedSenderKey,
  type OwnSenderKey,
} from './sender-keys';
import { canSeeChannel } from './spaces-domain';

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
  sender_device_id: string;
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
  // Multi-Device-Lücke: trat das Mitglied von einem Nicht-Hauptgerät bei,
  // entsteht hier NIE ein Key — siehe HINWEIS HAUS-GENERALÜBERHOLUNG oben.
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
  myDeviceId: string;
  spaceId: string;
  channelId: string;
  memberIds: string[];
  isMainDevice: boolean;
}): Promise<{ delivered: string[]; skipped: string[] }> {
  const result = { delivered: [] as string[], skipped: [] as string[] };
  // Multi-Device-Lücke: Empfänger sind nur die Mitglieds-Geräte-IDs, keine
  // Konto→Geräte-Auflösung — siehe HINWEIS HAUS-GENERALÜBERHOLUNG oben.
  if (!args.isMainDevice) return result;

  const own = getOrCreateOwnSenderKey(args.channelId, { isMainDevice: true });
  if (!own) return result;

  const recipients = args.memberIds.filter(id => id !== args.myDeviceId);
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
        sender_device_id: args.myDeviceId,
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
  myDeviceId: string;
  spaceId: string;
  channelId: string;
  memberIds: string[];
  isMainDevice: boolean;
}): Promise<void> {
  // Multi-Device-Lücke im Rotations-Pfad — siehe HINWEIS HAUS-GENERAL-
  // ÜBERHOLUNG oben (Punkt 3: Hauptgerät-Wechsel vs. Raum-Mitglieds-ID).
  if (!args.isMainDevice) return;
  const fresh: OwnSenderKey = {
    channelId: args.channelId,
    keyBase64: generateSenderKeyBase64(),
    generatedAt: new Date().toISOString(),
  };
  saveOwnSenderKey(fresh);
  await distributeOwnSenderKey(args);
}

/** Channel-Metadaten, die der Reconciler braucht, um pro Kanal die lese-
 *  berechtigten Empfaenger zu bestimmen (182i). Strukturell kompatibel mit
 *  `SpaceChannel` — wir ziehen nur die Sicht-relevanten Felder heraus. */
export interface SenderKeyChannel {
  id: string;
  isGlobal?: boolean;
  public?: boolean;
  readRoles?: readonly (string)[];
  /** Raum-Kanaele koennen einzelne Mitglieder ausschliessen (6.4). */
  excludedMemberIds?: readonly string[];
}

/** 182i: Darf dieses Mitglied den Kanal lesen? Spiegelt exakt die UI-Sicht
 *  (`SpacesScreen` Kanal-Filter): erst der explizite Member-Ausschluss eines
 *  Raum-Kanals, dann die strikte Rollen-Regel `canSeeChannel`. Single Source of
 *  Truth fuer die Sicht-Permission, damit Schluessel-Verteilung und Anzeige
 *  nicht auseinanderlaufen. */
function memberCanReadChannel(
  member: { deviceId: string; role: string; roles?: (string)[] },
  channel: SenderKeyChannel,
): boolean {
  if (channel.excludedMemberIds?.includes(member.deviceId)) return false;
  // 187j: ganze Rollen-Liste (multi-role) — konsistent mit den ACLs
  // (computeRestrictedChannelAcls) und der UI-Sicht. Ein Mitglied liest den
  // Kanal, wenn IRGENDEINE seiner Rollen ihn lesen darf. Fallback [role] für
  // Bestand/Sync ohne `roles` (Spiegel von memberRoleList, ohne strikten Typ).
  const roles = (member.roles && member.roles.length > 0) ? member.roles : (member.role ? [member.role] : []);
  return canSeeChannel(roles, channel);
}

/**
 * Reconciler fuer alle Channels eines Raums. Wird beim Oeffnen eines Channels,
 * nach Mitglied-Entfernung und nach Hauptgeraet-Wechsel aufgerufen.
 *
 *  * `rotate: true` erzeugt fuer jeden Channel einen frischen Sender-Key
 *    (Austritt eines Mitglieds, Hauptgeraet-Wechsel).
 *  * `rotate: false` (Default) reicht den bestehenden Key an Empfaenger, die
 *    ihn noch nicht haben — Beitritt-Pfad und Idempotent-Refresh.
 *
 * 182i: Der eigene Sender-Key eines beschraenkten Kanals geht NUR an Mitglieder,
 * deren Rolle den Kanal lesen darf (`memberCanReadChannel`) — keine Rolle, kein
 * Schluessel. Globale/oeffentliche Kanaele (`isGlobal`/`public`) gehen weiter an
 * alle (dort gibt `canSeeChannel` true). Kann ICH den Kanal selbst nicht lesen,
 * erzeuge/verteile ich auch keinen Key dafuer (der Channel wird uebersprungen).
 */
export async function reconcileSpaceSenderKeys(args: {
  myDeviceId: string;
  spaceId: string;
  channels: SenderKeyChannel[];
  members: { deviceId: string; role: string; roles?: (string)[] }[];
  isMainDevice: boolean;
  rotate?: boolean;
}): Promise<void> {
  // Multi-Device-Lücke: Beitritt-/Rotations-Reconcile nur vom Hauptgerät —
  // siehe HINWEIS HAUS-GENERALÜBERHOLUNG oben.
  if (!args.isMainDevice) return;
  // 187j: das ganze Mitglied (inkl. roles) statt nur der Primaer-Rolle, damit der
  // Originator-Check dieselbe Multi-Role-Sicht nutzt wie die Empfaenger-Auswahl.
  const me = args.members.find(m => m.deviceId === args.myDeviceId);
  for (const ch of args.channels) {
    // Wer den Kanal selbst nicht lesen darf, ist nicht Key-Originator dafuer.
    if (!me || !memberCanReadChannel(me, ch)) {
      continue;
    }
    const memberIds = args.members
      .filter(m => memberCanReadChannel(m, ch))
      .map(m => m.deviceId);
    if (args.rotate) {
      await rotateAndDistributeOwnSenderKey({
        myDeviceId: args.myDeviceId,
        spaceId: args.spaceId,
        channelId: ch.id,
        memberIds,
        isMainDevice: true,
      });
    } else {
      await distributeOwnSenderKey({
        myDeviceId: args.myDeviceId,
        spaceId: args.spaceId,
        channelId: ch.id,
        memberIds,
        isMainDevice: true,
      });
    }
  }
}

/**
 * 182j (Weg A, Teil 2): Rotation bei Rollen- oder Kanal-Rechte-Wechsel.
 *
 * Verliert ein Mitglied die Lese-Berechtigung eines Kanals — weil seine Rolle
 * gewechselt wurde ODER `readRoles`/`excludedMemberIds` des Kanals enger gesetzt
 * wurden — muss der Sender-Key dieses Kanals rotiert und nur noch an die jetzt
 * Berechtigten verteilt werden. Sonst entschluesselt das verlorene Mitglied mit
 * dem alten Schluessel weiter (das blosse Filtern kuenftiger Verteilungen aus
 * Teil 1 reicht dafuer nicht).
 *
 * Verglichen wird der Leser-Satz pro Kanal VORHER/NACHHER (Mitglied-Rolle ×
 * `readRoles` × `excludedMemberIds`, exakt `memberCanReadChannel`). Rotiert wird
 * NUR fuer Kanaele, aus denen mindestens ein vormaliger Leser herausgefallen ist
 * — wer nur MEHR Rechte bekommt (Rolle aufgewertet, Kanal weiter geoeffnet) oder
 * ein reiner Umbenenn-/Sichtbarkeits-Edit loest keine Rotation aus. Globale/
 * oeffentliche Kanaele haben immer den vollen Leser-Satz und rotieren hier nie.
 * Neue Kanaele (ohne Vorher-Eintrag) koennen niemandem etwas entziehen → ueber-
 * sprungen. Kein-Op wenn ich kein Hauptgeraet bin.
 */
export async function rotateSenderKeysForRevokedReaders(args: {
  myDeviceId: string;
  spaceId: string;
  before: {
    channels: SenderKeyChannel[];
    members: { deviceId: string; role: string }[];
  };
  after: {
    channels: SenderKeyChannel[];
    members: { deviceId: string; role: string }[];
  };
  isMainDevice: boolean;
}): Promise<void> {
  // Multi-Device-Lücke im Rechte-Entzug-Rotations-Pfad — siehe HINWEIS
  // HAUS-GENERALÜBERHOLUNG oben.
  if (!args.isMainDevice) return;
  const readersOf = (
    channel: SenderKeyChannel,
    members: { deviceId: string; role: string }[],
  ): Set<string> =>
    new Set(
      members.filter(m => memberCanReadChannel(m, channel)).map(m => m.deviceId),
    );

  const beforeById = new Map(args.before.channels.map(c => [c.id, c]));
  const revokedChannels: SenderKeyChannel[] = [];
  for (const ch of args.after.channels) {
    const old = beforeById.get(ch.id);
    if (!old) continue; // neuer Kanal: kann niemandem Zugriff entziehen
    const beforeReaders = readersOf(old, args.before.members);
    const afterReaders = readersOf(ch, args.after.members);
    const revoked = [...beforeReaders].some(id => !afterReaders.has(id));
    if (revoked) revokedChannels.push(ch);
  }
  if (revokedChannels.length === 0) return;

  // Rotation + Verteilung erbt den readRoles-Filter aus Teil 1: der frische Key
  // geht nur an die jetzt noch lese-berechtigten Mitglieder.
  await reconcileSpaceSenderKeys({
    myDeviceId: args.myDeviceId,
    spaceId: args.spaceId,
    channels: revokedChannels,
    members: args.after.members,
    isMainDevice: true,
    rotate: true,
  });
}

/**
 * Verarbeitet eine vom Server gepushte `space_sender_key_share`-WS-Nachricht.
 * Entschlüsselt das libsignal-Envelope und persistiert den empfangenen
 * Sender-Key. Tolerant gegenüber Duplikaten — Duplikat-Shares aus dem Inbox-
 * Buffer werden wie ein normaler Save behandelt (idempotent).
 */
export async function handleIncomingSenderKeyShare(
  envelope: WireShareEnvelope,
  myDeviceId: string,
): Promise<boolean> {
  if (envelope.sender_device_id === myDeviceId) return false;
  if (!envelope.signal_message) return false;
  try {
    const signal = await loadSignal();
    const identity = await signal.initializeSignal();
    const session = signal.getSessionCipher(identity.store, envelope.sender_device_id, 1);
    const innerJson = await signal.signalDecrypt(session, envelope.signal_message);
    const inner = JSON.parse(innerJson) as WireShareInner;
    if (inner?.v !== 1 || typeof inner.keyBase64 !== 'string' || !inner.channelId) return false;
    saveReceivedSenderKey({
      senderDeviceId: envelope.sender_device_id,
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
