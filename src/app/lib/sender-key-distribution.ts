// 1175c: Sender-Key-Verteilung über 1:1-libsignal-Sessions.
//
// Sender-Seite (Hauptgerät): pro Channel wird genau ein eigener AES-GCM-256-
// Sender-Key erzeugt und an alle anderen Raum-Mitglieder einzeln zugestellt.
// Transport: jedes Mitglied bekommt den Sender-Key in einem X3DH-/Double-
// Ratchet-Envelope (libsignal). Der Server (`POST /space-sender-key-share`)
// ist Relay — Online-Push per WS, sonst nichts.
//
// 2114: What happens to a share whose recipient is offline: it is GONE. The
// relay pushes to online sockets and buffers nothing (379a removed the inbox
// buffer; S2), and the sender does not remember the miss. The reader gets the
// key again either when the author redistributes (opens the channel, a removal,
// a narrowed reader set, a main-device change) or — since 2114d — by ASKING the
// author's device for it (`sender-key-ask.ts`), which answers through
// `distributeOwnSenderKey` below.
//
// Empfänger-Seite: jeder Client (egal Hauptgerät oder Client-Gerät) empfängt
// `space_sender_key_share` über die normale WS-Verbindung, entschlüsselt mit
// seiner libsignal-Session und speichert in `aregoland_received_sender_keys`.
//
// 1221 (löst die frühere Multi-Device-Lücke ab): Beides ist jetzt pro GERÄT
// aufgelöst, nicht mehr pro Hauptgerät.
//
//   * **Erzeugen** — JEDES Gerät ist Key-Originator für die Kanäle, die es
//     lesen darf. Vorher waren Origination und Rotation auf `isMainDevice`
//     gegated, die Mitglieds-Identität im Raum ist aber die Geräte-ID des
//     BEITRETENDEN Geräts: wer von einem Zweitgerät beitrat, bekam nie einen
//     Key und konnte nicht verschlüsselt senden (fail-closed seit 664), und der
//     Ready-Check der anderen wartete ewig. Genau der Weg, den der Raum-Call
//     (Card 6.25) längst geht: eigener Key je Gerät, Empfänger entschlüsseln
//     anhand des Keys, den sie pro Absender-Geräte-ID bekommen haben.
//   * **Verteilen** — Empfänger sind ALLE GERÄTE der lese-berechtigten
//     Mitglieder (`spaceMemberDeviceIds`), nicht mehr nur deren Mitglieds-IDs.
//     Die Geräte-Menge steht konto-signiert und lokal geprüft im Roster
//     (`space-member-devices.ts`); der Server sagt dazu nichts (S2/S11).
//
// Damit kann ein Mitglied den Raum-Chat von jedem seiner Geräte lesen UND
// schreiben. Die Rollen-/Sicht-Regel bleibt unverändert am MITGLIED hängen
// (`memberCanReadChannel`) — ein Gerät erbt genau die Sicht seines Mitglieds,
// nie mehr.

import {
  generateSenderKeyBase64,
  signData,
} from '@/app/auth/crypto';
import { getSigningKey, requiresTouchToSign } from '@/app/auth/identity';
import { hausSessionToken, ownIdentityForDevice, signalStoreScope } from '@/app/lib/identities/haus-identity';
import {
  loadOwnSenderKey,
  saveOwnSenderKey,
  noteOwnSenderKeyShared,
  saveReceivedSenderKey,
  pruneReceivedSenderKeysOfNonMembers,
  type OwnSenderKey,
} from './sender-keys';
import { canSeeChannel, memberHasDevice, spaceMemberDeviceIds } from './spaces-domain';
import { houseNodeReadersOf, shareSenderKeyToNode } from './node-sender-keys';
import { isNodeId } from './node-grant';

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
  /** libsignal-Ciphertext für `inner` (JSON-Stringify(WireShareInner)) — der Signal-Port. */
  signal_message?: { type: number; body: string };
  /** 3534e: dasselbe über Olm, wo das Ziel es kann (`olm/one-to-one.ts`). */
  olm_message?: { type: number; body: string };
}

/**
 * Sender-Key für einen Channel laden — und falls noch keiner existiert,
 * erzeugen + persistieren.
 *
 * 1221: Ohne Hauptgerät-Bedingung. Jedes Gerät hält seinen eigenen Sender-Key
 * je Kanal; der Empfänger merkt sich Keys pro Absender-Geräte-ID
 * (`saveReceivedSenderKey`), zwei Geräte desselben Mitglieds kommen sich also
 * nicht ins Gehege. Vorher gab diese Funktion auf Zweitgeräten `null` zurück,
 * und der Verschlüsselungs-Pfad blockierte das Senden fail-closed.
 */
export function getOrCreateOwnSenderKey(channelId: string): OwnSenderKey | null {
  const existing = loadOwnSenderKey(channelId);
  if (existing) return existing;
  const entry: OwnSenderKey = {
    channelId,
    keyBase64: generateSenderKeyBase64(),
    generatedAt: new Date().toISOString(),
    sharedWith: [],
  };
  saveOwnSenderKey(entry);
  return entry;
}

/**
 * 3005: A fresh own sender key for this channel, the old one replaced. For a
 * house call at every join: a guest who sat in the last call holds the key
 * that call ended with (no leave rotates when the call ends around him), and
 * his SFU token outlives the call — the next call must not reuse it.
 */
export function freshOwnSenderKey(channelId: string): OwnSenderKey {
  const entry: OwnSenderKey = {
    channelId,
    keyBase64: generateSenderKeyBase64(),
    generatedAt: new Date().toISOString(),
    sharedWith: [],
  };
  saveOwnSenderKey(entry);
  return entry;
}

/**
 * 1273 Schritt C: Absender-Nachweis für einen Sender-Key-Umschlag. Die
 * kanonische Zeichenkette ist bit-identisch zur Nachrechnung im Server
 * (`space-sender-key-share|<space>|<sender>|<target>|<ts>`) — läuft eine Seite
 * aus dem Tritt, kommt kein Schlüssel mehr an.
 *
 * Liefert ein leeres Objekt, wenn nicht signiert werden kann oder darf; dann
 * trägt der `x-session-token` allein (siehe Begründung an der Aufruf-Stelle).
 *
 * Ausgeführt (`export`) für einen Prüflauf (im Schnitt 2870a69d gelöscht):
 * die kanonische Zeichenkette wird auf beiden Seiten getrennt zusammengesetzt,
 * und ein Zeichen Unterschied ließe die Schlüssel-Verteilung still scheitern.
 * Ohne diesen Ausgang ließe sie sich nur gegen eine Abschrift prüfen — also
 * gegen dieselbe Annahme, die der Prüflauf gerade widerlegen soll.
 */
export async function buildSenderKeyShareProof(
  spaceId: string, senderDeviceId: string, targetUserId: string,
): Promise<Record<string, unknown>> {
  try {
    // 3301 (H2): signed by the own identity the sender id names (a profile in
    // a Haus signs as itself, never with the main key).
    const identity = ownIdentityForDevice(senderDeviceId);
    if (!identity) return {};
    if (requiresTouchToSign(identity)) return {};
    const timestamp = Date.now();
    // `?? ''` muss auf BEIDEN Seiten stehen. Der Server rechnet mit
    // `String(payload?.space_id ?? '')`; ohne dieselbe Behandlung hier ergäbe ein
    // fehlendes Haus auf der einen Seite `undefined` und auf der anderen einen
    // leeren Text — heute unerreichbar (das Feld ist Pflicht), aber die
    // Ungleichheit sähe symmetrisch aus und wäre es nicht.
    const canonical = `space-sender-key-share|${spaceId ?? ''}|${senderDeviceId}|${targetUserId}|${timestamp}`;
    const signature = await signData(getSigningKey(identity), canonical);
    return { signature, timestamp, sender_public_key_jwk: identity.publicKeyJwk };
  } catch {
    return {};
  }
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
  /** 1221: GERÄTE-IDs der Empfänger — bereits über die Mitglieder aufgefächert. */
  memberIds: string[];
}): Promise<{ delivered: string[]; skipped: string[] }> {
  const result = { delivered: [] as string[], skipped: [] as string[] };
  const own = getOrCreateOwnSenderKey(args.channelId);
  if (!own) return result;

  // 3510co: the house's node takes the key over its own way (node-sender-keys.ts).
  const nodeTargets = args.memberIds.filter(id => isNodeId(id));
  for (const nodeId of nodeTargets) {
    const ok = await shareSenderKeyToNode({
      myDeviceId: args.myDeviceId, spaceId: args.spaceId, nodeId, channelId: args.channelId,
      keyBase64: own.keyBase64, generatedAt: own.generatedAt,
    }).catch(() => false);
    (ok ? result.delivered : result.skipped).push(nodeId);
  }
  const recipients = args.memberIds.filter(id => id !== args.myDeviceId && !isNodeId(id));
  if (recipients.length === 0) {
    if (result.delivered.length > 0) noteOwnSenderKeyShared(args.channelId, own.keyBase64, result.delivered);
    return result;
  }

  let seal: typeof import('@/app/lib/olm/one-to-one').sealOneToOne;
  try {
    ({ sealOneToOne: seal } = await import('@/app/lib/olm/one-to-one'));
  } catch (err) {
    console.warn('[sender-keys] 1:1-Modul nicht ladbar', err);
    for (const id of recipients) result.skipped.push(id);
    return result;
  }

  // 3301 (H2): sessions of the identity this device is in that Haus.
  const scope = signalStoreScope(args.myDeviceId);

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
      // 3534e: Olm where the target can, else the Signal port — one chooser
      // for every 1:1 envelope (`olm/one-to-one.ts`). No session to be had
      // (no bundle learned) → skipped, as before.
      const sealed = await seal(scope, target, innerJson, 'sender-key');
      if (!sealed) {
        result.skipped.push(target);
        continue;
      }
      const envelope: WireShareEnvelope = {
        sender_device_id: args.myDeviceId,
        channel_id: args.channelId,
        space_id: args.spaceId,
        ...sealed,
      };
      // 1273 Schritt C: Der Umschlag nennt oben `sender_device_id`. Wer einen
      // Absender NENNT, muss belegen, dass er es ist (S17) — sonst schiebt
      // jeder jedem einen Umschlag unter fremdem Namen zu.
      //
      // Zwei Formen, weil eine allein nicht trägt: der `x-session-token` ist der
      // Regelweg (kostenlos, kein Antippen), die Signatur der Rückfall für den
      // Moment, in dem gerade kein frischer Token liegt. Bei einem Schlüssel, der
      // zum Signieren ein Antippen verlangt (WebAuthn/Keystore), wird NICHT
      // signiert: die Verteilung läuft im Hintergrund und je Empfänger einmal —
      // ein Fingerabdruck-Dialog pro Mitglied wäre unbenutzbar. Dort trägt der
      // Token allein, und der liegt genau dann, wenn die App überhaupt verbunden
      // ist (also immer, wenn Verteilen Sinn hat).
      const shareProof = await buildSenderKeyShareProof(
        args.spaceId, args.myDeviceId, target,
      );
      const shareHeaders: Record<string, string> = { ...JSON_HEADERS };
      const shareToken = hausSessionToken(args.spaceId);
      if (shareToken) shareHeaders['x-session-token'] = shareToken;
      const res = await fetch(`${SIGNALING_BASE_URL}/space-sender-key-share`, {
        method: 'POST',
        headers: shareHeaders,
        body: JSON.stringify({ target_user_id: target, payload: envelope, ...shareProof }),
      });
      if (res.ok) result.delivered.push(target);
      else {
        // 1273 Schritt C: Seit der Endpunkt einen Absender-Nachweis verlangt,
        // gibt es einen NEUEN Grund zu scheitern — ein abgelaufener
        // Sitzungs-Nachweis (die Marken des Servers leben nur im Arbeitsspeicher
        // und sterben mit jedem Neustart). Der Empfänger bekommt dann keinen
        // Kanal-Schlüssel und kann nichts entschlüsseln; ohne diese Zeile stünde
        // dazu nirgends etwas. Der nächste Abgleich versucht es von selbst erneut.
        console.warn('[sender-keys] Schlüssel-Umschlag abgewiesen', { target, status: res.status });
        result.skipped.push(target);
      }
    } catch (err) {
      console.warn('[sender-keys] share fehlgeschlagen für', target, err);
      result.skipped.push(target);
    }
  }
  // 3510cf: remember who holds this key — a holder who stops reading makes it rotate.
  if (result.delivered.length > 0) noteOwnSenderKeyShared(args.channelId, own.keyBase64, result.delivered);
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
}): Promise<void> {
  const fresh: OwnSenderKey = {
    channelId: args.channelId,
    keyBase64: generateSenderKeyBase64(),
    generatedAt: new Date().toISOString(),
    sharedWith: [],
  };
  saveOwnSenderKey(fresh);
  await distributeOwnSenderKey(args);
}

/**
 * 3510cf: the devices that may read this channel — all devices of its reading
 * members. 3510co: and the house's node, of every channel, while its grant
 * holds (node-sender-keys.ts).
 */
function channelReaderDevices(channel: SenderKeyChannel, members: SenderKeyMember[], nodes: readonly string[] = []): Set<string> {
  return new Set([...spaceMemberDeviceIds(members.filter(m => memberCanReadChannel(m, channel))), ...nodes]);
}

/**
 * 3510cf: Did my current key for this channel go to a device that no longer
 * reads it? A key from before the list existed takes the current readers as
 * its list (from here on a leave is seen; nothing rotates for it now).
 */
function ownKeyHolderLeft(channelId: string, readers: ReadonlySet<string>, myDeviceId: string): boolean {
  const own = loadOwnSenderKey(channelId);
  if (!own) return false;
  if (!own.sharedWith) {
    noteOwnSenderKeyShared(channelId, own.keyBase64, [...readers].filter(id => id !== myDeviceId));
    return false;
  }
  return own.sharedWith.some(id => !readers.has(id));
}

/**
 * 3510cf: ROTATION WHEN A HOLDER STOPS READING. Every path that takes a reader
 * away on THIS device rotated already (own removal, leave, role edit) — but a
 * device leaving a member's device list (removed from that member's account:
 * the member's renewed device proof arrives by sync, or my own account drops a
 * sibling) took nothing away anywhere, and the removed device kept reading
 * every new message with the key it held. So each own key remembers whom it
 * went to (`OwnSenderKey.sharedWith`), and any channel whose key went to a
 * device that is no longer among its readers gets a fresh key, sent only to
 * the readers now. Whatever made the reader go — a device proof, a removal, a
 * role change that arrived from another device — the rule is the same.
 * Returns the channels that rotated.
 */
export async function rotateOwnSenderKeysWhereReadersLeft(args: {
  myDeviceId: string;
  spaceId: string;
  channels: SenderKeyChannel[];
  members: SenderKeyMember[];
}): Promise<string[]> {
  const me = args.members.find(m => memberHasDevice(m, args.myDeviceId));
  const nodes = houseNodeReadersOf(args.spaceId);
  const rotated: string[] = [];
  for (const ch of args.channels) {
    if (!me || !memberCanReadChannel(me, ch)) continue;
    const readers = channelReaderDevices(ch, args.members, nodes);
    if (!ownKeyHolderLeft(ch.id, readers, args.myDeviceId)) continue;
    // The fresh key is stored before it is sent: a failed send leaves it to
    // the next channel open or key ask, and the other channels still rotate.
    await rotateAndDistributeOwnSenderKey({
      myDeviceId: args.myDeviceId,
      spaceId: args.spaceId,
      channelId: ch.id,
      memberIds: [...readers],
    }).catch(err => console.warn('[sender-keys] fresh key not sent', ch.id, err));
    rotated.push(ch.id);
  }
  return rotated;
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

/**
 * 1221: Ein Mitglied, so wie die Sender-Key-Verteilung es braucht — Rollen für
 * die Sicht-Regel, `memberDevices` für die Zustellung. Strukturell kompatibel
 * mit `SpaceMember`.
 */
export interface SenderKeyMember {
  deviceId: string;
  role: string;
  roles?: (string)[];
  memberDevices?: { devices?: readonly { deviceId?: string }[] };
}

/** 182i: Darf dieses Mitglied den Kanal lesen? Spiegelt exakt die UI-Sicht
 *  (`SpacesScreen` Kanal-Filter): erst der explizite Member-Ausschluss eines
 *  Raum-Kanals, dann die strikte Rollen-Regel `canSeeChannel`. Single Source of
 *  Truth fuer die Sicht-Permission, damit Schluessel-Verteilung und Anzeige
 *  nicht auseinanderlaufen.
 *  2114d: exported for the answer to a key ask (`sender-key-ask.ts`) — the push
 *  and the answer read the same rule. */
export function memberCanReadChannel(
  member: SenderKeyMember,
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
  members: SenderKeyMember[];
  rotate?: boolean;
}): Promise<void> {
  // 1262: DIE GEGENRICHTUNG. Was hier unten passiert, ist der eigene Schluessel:
  // er wird rotiert und nur noch an Berechtigte verteilt, damit ein
  // Rausgeworfener nichts Neues mehr LESEN kann. Die andere Haelfte fehlte —
  // seinen Schluessel behielten die Verbliebenen, und damit blieb SEIN
  // Mitschreiben lesbar. Weil hier ohnehin jede Mitglieder-Aenderung
  // vorbeikommt, wird er im selben Zug weggeworfen. Der Riegel selbst haengt
  // nicht daran (er sitzt im Lese-Weg, `loadReceivedSenderKey`) — das hier ist
  // das Aufraeumen, damit nutzloses Schluesselmaterial nicht liegen bleibt (R6).
  //
  // Bewusst UEBER ALLE Haeuser und nicht nur ueber `args.channels`: die Aufrufer
  // reichen mal einen einzelnen Kanal herein (Kanal-Oeffnen), mal nur die
  // Haus-Kanaele (Mitglied entfernt) — die Kanaele der RAEUME sind in keinem
  // dieser Aufrufe dabei. Ein Aufraeumen entlang der uebergebenen Liste haette
  // genau die ausgelassen, und niemandem waere es aufgefallen.
  pruneReceivedSenderKeysOfNonMembers();
  // 187j: das ganze Mitglied (inkl. roles) statt nur der Primaer-Rolle, damit der
  // Originator-Check dieselbe Multi-Role-Sicht nutzt wie die Empfaenger-Auswahl.
  // 1221: Auch ein GESCHWISTER-Gerät findet hier sein Mitglied — es erbt dessen
  // Rollen und ist damit Key-Originator fuer dieselben Kanaele.
  const me = args.members.find(m => memberHasDevice(m, args.myDeviceId));
  // 3510co: the house's node reads every channel while its grant holds.
  const nodes = houseNodeReadersOf(args.spaceId);
  for (const ch of args.channels) {
    // Wer den Kanal selbst nicht lesen darf, ist nicht Key-Originator dafuer.
    if (!me || !memberCanReadChannel(me, ch)) {
      continue;
    }
    // 1221: ALLE Geraete der lese-berechtigten Mitglieder — sonst kann ein
    // Mitglied den Kanal nur von dem einen Geraet lesen, mit dem es beigetreten
    // ist. Die Sicht-Regel bleibt am Mitglied: wer den Kanal nicht sehen darf,
    // bekommt auf keinem seiner Geraete einen Schluessel.
    const readers = channelReaderDevices(ch, args.members, nodes);
    const memberIds = [...readers];
    // 3510cf: a former holder of my key no longer reads here → a fresh key.
    if (args.rotate || ownKeyHolderLeft(ch.id, readers, args.myDeviceId)) {
      await rotateAndDistributeOwnSenderKey({
        myDeviceId: args.myDeviceId,
        spaceId: args.spaceId,
        channelId: ch.id,
        memberIds,
      });
    } else {
      await distributeOwnSenderKey({
        myDeviceId: args.myDeviceId,
        spaceId: args.spaceId,
        channelId: ch.id,
        memberIds,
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
    members: SenderKeyMember[];
  };
  after: {
    channels: SenderKeyChannel[];
    members: SenderKeyMember[];
  };
}): Promise<void> {
  // 1221: Der Leser-Satz zaehlt GERAETE, nicht Mitglieder — sonst bliebe ein
  // abgehaengtes Zweitgeraet unbemerkt Leser und die Rotation unterbliebe.
  const readersOf = (
    channel: SenderKeyChannel,
    members: SenderKeyMember[],
  ): Set<string> =>
    new Set(spaceMemberDeviceIds(members.filter(m => memberCanReadChannel(m, channel))));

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
    rotate: true,
  });
}

/**
 * Handles a `space_sender_key_share` frame pushed by the relay. Opens the
 * libsignal envelope and stores the received sender key. Tolerant of
 * duplicates — a second share of the same key (a push on channel open and the
 * answer to an ask crossing each other) is an ordinary, idempotent save.
 */
export async function handleIncomingSenderKeyShare(
  envelope: WireShareEnvelope,
  myDeviceId: string,
): Promise<boolean> {
  if (envelope.sender_device_id === myDeviceId) return false;
  if (!envelope.signal_message && !envelope.olm_message) return false;
  try {
    const { openOneToOne } = await import('@/app/lib/olm/one-to-one');
    const innerJson = await openOneToOne(envelope, envelope.sender_device_id, signalStoreScope(myDeviceId), 'sender-key');
    if (innerJson === null) return false;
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
