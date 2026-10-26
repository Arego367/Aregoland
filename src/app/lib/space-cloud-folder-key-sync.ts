/**
 * Aregoland — Ordner-Schlüssel-Verteilung über die Haus-Sync
 * (Aufgabe 418f, Wolke-Krypto Schritt 2/5, Card 6.74 / 10.7).
 *
 * Baut auf Schritt 1 auf (`space-cloud-folder-key.ts`): pro eingeschränktem
 * Ordner gibt es einen AES-256-Zufalls-Schlüssel (`FolderKey`), den der Gründer
 * per ECIES für jeden berechtigten Leser einzeln „verpackt".
 *
 * Dieser Schritt verteilt diese verpackten Schlüssel — REIN P2P, der Server
 * hält NICHTS (eiserne Regel; die frühere server-seitige Blob-Ablage
 * `space_cloud_folder_keys` ist ausgebaut):
 *
 *  1. LIVE über die bestehende Haus-Sync — der Verteiler schickt jedem Empfänger
 *     einzeln einen `CloudFolderKeyMessage` über `sendSpaceSync` (1:1-libsignal-
 *     Session, gleicher opaker `SpaceSyncEnvelope` wie der Voll-Sync). Der
 *     Server routet nur Ciphertext, sieht weder Schlüssel noch wer-darf-was.
 *  2. CATCH-UP per P2P-Anfrage (Muster wie die Anbieter-Geheimnisse,
 *     `space-cloud-folder-secret-sync.ts`): ein Mitglied, das beim Verteilen
 *     offline war oder neu installiert hat, bittet beim Raum-Öffnen die
 *     Verteiler-Geräte (Gründer + Admins) um seine Schlüssel
 *     (`requestSpaceCloudFolderKeys`). Ein Verteiler antwortet NUR mit
 *     Generationen, die er selbst gesetzt hat, und NUR wenn der Anfrager nach
 *     seinem lokalen Freigabe-Merker berechtigt ist — frisch per ECIES für den
 *     Anfrager gewrappt. Ist gerade kein Verteiler online, wartet der Catch-up
 *     aufs nächste Öffnen (gewollte Regel-Folge: zugestellt wird, wenn beide
 *     mal gleichzeitig erreichbar sind).
 *
 * „An eine Rolle" = der Aufrufer (UI, Schritt 4) löst die Rolle in die aktuellen
 * Mitglieder-DeviceIds auf und übergibt sie als `recipientDeviceIds`; „an einen
 * einzelnen Nutzer" = eine einelementige Liste.
 *
 * Recht entziehen: der Aufrufer erzeugt einen NEUEN `FolderKey` (neue `keyId`,
 * `generateFolderKey()`) und ruft `distributeFolderKey` nur mit der verbleibenden
 * Menge auf. Alte Dateien bleiben für den Entzogenen lesbar (er hat den alten
 * Schlüssel gecacht) — „wirkt für künftige Daten".
 *
 * Empfänger entpackt (`unwrapFolderKey`) und cached den Ordner-Schlüssel lokal
 * (`space-cloud-folder-key-cache.ts`, analog MLS-Epoch-Cache). Schritt 3 zieht
 * daraus beim Up-/Download den passenden Schlüssel.
 */
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import {
  wrapFolderKeyForRecipient,
  unwrapFolderKey,
  SPACE_NAME_FOLDER_ID,
  type FolderKey,
} from '@/app/lib/space-cloud-folder-key';
import {
  cacheFolderKey,
  loadLatestFolderKeyGenerationsForSpace,
  loadAllFolderKeyGenerationsForSpace,
  type FolderKeyTrust,
} from '@/app/lib/space-cloud-folder-key-cache';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadSpaces, memberRoleList, memberHasDevice } from '@/app/lib/spaces-domain';
import { isSpaceMemberDevice } from '@/app/lib/space-member-gate';

import {
  loadFolderSharePolicy,
  folderRestrictedForForwarding,
  folderKeyForwardAllowed,
  publishFolderSharePoliciesForSpace,
} from '@/app/lib/space-cloud-folder-share-policy';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';
import { isFounderSender } from "@/app/lib/founder-acting";

/** UI-Reaktivität: feuert, wenn ein empfangener Ordner-Schlüssel gecacht wurde —
 *  die offene Wolke-Ansicht liest dann neu (verschlüsselte Namen erscheinen). */
export const FOLDER_KEYS_CHANGED_EVENT = 'aregoland-space-cloud-folder-keys-changed';

/**
 * Nutzlast, die über den Haus-Sync-Envelope reist. `kind` unterscheidet sie vom
 * Voll-Sync (der kein `kind` trägt); `space_id` ist die Klartext-Routing-Hilfe,
 * die der Envelope ohnehin braucht.
 */
export interface CloudFolderKeyMessage {
  kind: 'cloud-folder-key';
  space_id: string;
  folder_id: string;
  key_id: string;
  /** Genau für diesen Empfänger gewrappter Schlüssel (Base64-PWv1-Blob). */
  wrapped_blob: string;
  recipient_device_id: string;
  set_by: string;
  set_at: string;
}

/**
 * Catch-up-Anfrage (Ersatz der früheren Server-Blob-Ablage): ein Mitglied, das
 * beim Verteilen offline war oder neu installiert hat, bittet die Verteiler-
 * Geräte um seine Ordner-Schlüssel. Trägt KEINEN Inhalt — nur Routing-Felder.
 * Der Verteiler gated die Antwort (`respondToFolderKeyRequest`). Answered is
 * the authenticated envelope sender; `requester_id` is only a legacy field.
 */
export interface CloudFolderKeyRequestMessage {
  kind: 'cloud-folder-key';
  op: 'request';
  space_id: string;
  requester_id: string;
  ts: string;
}

export type CloudFolderKeySyncMessage = CloudFolderKeyMessage | CloudFolderKeyRequestMessage;

/** True, wenn ein entschlüsselter Sync-Payload ein Ordner-Schlüssel (oder eine
 *  Schlüssel-Anfrage) ist. */
export function isCloudFolderKeyMessage(payload: unknown): payload is CloudFolderKeySyncMessage {
  return !!payload && typeof payload === 'object' && (payload as { kind?: unknown }).kind === 'cloud-folder-key';
}

export interface DistributeFolderKeyResult {
  /** Empfänger, bei denen die Zustellung bestätigt ist (Haus-Sync `ok`). */
  delivered: string[];
  /** Empfänger ohne gelernten P-256-Schlüssel (nie zusammen online) — Freigabe
   *  folgt automatisch, sobald sie einmal online waren. Die UI (Schritt 4) zeigt
   *  das an, statt einen Fehler zu werfen. */
  skippedNoKey: string[];
  /** Recipients whose key was learned, but wrapping or sending failed (offline,
   *  no session, rejected). They fetch the key with the catch-up request on
   *  their next open of the house cloud. */
  failed: string[];
}

/** The envelope a folder-key message arrived in (`space_sync_enc`): the house
 *  of the envelope and the libsignal-authenticated sender — the only two things
 *  the sender cannot claim himself. */
export interface CloudFolderKeyEnvelope {
  spaceId: string;
  senderDeviceId: string;
}

/** How far a distribution time may lie in the future before it is clamped to
 *  "now" on arrival (clock skew). Without the clamp a `set_at` in the year 9999
 *  made a pushed key the newest generation for good. */
const MAX_SET_AT_SKEW_MS = 5 * 60 * 1000;

/** A catch-up request of the same member is answered at most this often. */
const REQUEST_ANSWER_INTERVAL_MS = 30 * 1000;
const lastAnswered = new Map<string, number>();

/**
 * Who distributes folder keys with authority: the founder (any of the founder's
 * devices) or a member holding the admin role — the same set the catch-up
 * request goes to and the set that may restrict folders. A key from anyone else
 * (a plain member's first-upload mint in a small house) stays readable but never
 * becomes the key others upload with once an authority key exists
 * (`space-cloud-folder-key-cache.ts`, `trust`).
 */
export function isFolderKeyAuthority(spaceId: string, deviceId: string): boolean {
  if (!spaceId || !deviceId) return false;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return false;
  if (isFounderSender(space, deviceId)) return true; // 3510ab: any founder device
  const member = (space.members ?? []).find((m) => memberHasDevice(m, deviceId));
  if (!member) return false;
  if (space.founderId && memberHasDevice(member, space.founderId)) return true;
  return memberRoleList(member).includes('admin');
}

/**
 * Verteiler-Pfad (Gründer/Admin). Wrappt `folderKey` für jeden Empfänger und
 * pusht jeden Schlüssel live über die Haus-Sync — KEINE Server-Ablage (eiserne
 * Regel); wer offline ist, holt per `requestSpaceCloudFolderKeys` nach. Cached
 * den Schlüssel zusätzlich lokal beim Verteiler selbst, damit er eingeschränkte
 * Ordner ver-/entschlüsseln kann (Schritt 3) und Catch-up-Anfragen beantworten
 * kann (`respondToFolderKeyRequest` filtert auf `setBy === eigenes Gerät`).
 */
export async function distributeFolderKey(args: {
  spaceId: string;
  folderId: string;
  folderKey: FolderKey;
  recipientDeviceIds: string[];
  founderDeviceId: string;
  /** Original setter of an EXISTING generation (redistribution). Default: the
   *  distributing device — a fresh generation. */
  setBy?: string;
  /** Original distribution time of an EXISTING generation. Default: now. */
  setAt?: string;
}): Promise<DistributeFolderKeyResult> {
  const { spaceId, folderId, folderKey, founderDeviceId } = args;
  const setAt = args.setAt || new Date().toISOString();
  const setBy = args.setBy || founderDeviceId;
  const trust: FolderKeyTrust = isFolderKeyAuthority(spaceId, founderDeviceId) ? 'authority' : 'member';

  // Verteiler cached den eigenen Schlüssel direkt — er muss nicht für sich selbst
  // wrappen und bleibt auch ohne Netz lesefähig. Liegt die Generation schon da,
  // bleibt ihr Eintrag unverändert (`cacheFolderKey`).
  await cacheFolderKey({ spaceId, folderId, folderKey, setBy, setAt, trust });

  // Empfänger-Liste dedupliziert + ohne den Verteiler selbst.
  const recipients = Array.from(new Set(args.recipientDeviceIds)).filter(
    (id) => id && id !== founderDeviceId,
  );

  const wrappedByRecipient = new Map<string, string>();
  const skippedNoKey: string[] = [];
  const failed: string[] = [];

  for (const recipient of recipients) {
    let publicKeyJwk: JsonWebKey;
    try {
      publicKeyJwk = (await lookupRecipientPublicKey(recipient)).public_key_jwk;
    } catch {
      // Schlüssel des Mitglieds noch nicht gelernt (nie zusammen online) — Freigabe
      // zurückhalten, kein harter Fehler (gleiche Semantik wie der Cross-Owner-Upload).
      skippedNoKey.push(recipient);
      continue;
    }
    try {
      wrappedByRecipient.set(recipient, await wrapFolderKeyForRecipient(folderKey, recipient, publicKeyJwk));
    } catch (err) {
      // The key IS learned — a wrap error is not "never online together".
      console.warn('[folder-key] Wrappen fehlgeschlagen', err);
      failed.push(recipient);
    }
  }

  // Live-Push pro Empfänger über die Haus-Sync. Als zugestellt zählt nur, was der
  // Haus-Sync bestätigt; wer offline ist, holt beim nächsten Öffnen über
  // requestSpaceCloudFolderKeys nach.
  const delivered: string[] = [];
  await Promise.all(Array.from(wrappedByRecipient, async ([recipient, wrapped]) => {
    const message: CloudFolderKeyMessage = {
      kind: 'cloud-folder-key',
      space_id: spaceId,
      folder_id: folderId,
      key_id: folderKey.keyId,
      wrapped_blob: wrapped,
      recipient_device_id: recipient,
      set_by: setBy,
      set_at: setAt,
    };
    const res = await sendSpaceSync(recipient, message).catch(() => null);
    if (res?.ok) delivered.push(recipient);
    else failed.push(recipient);
  }));

  return { delivered, skippedNoKey, failed };
}

/*
 * The former `ensureSpaceNameKey` (418m) is gone: names live in the house cloud
 * index, which only travels end-to-end encrypted in the house sync, so no new
 * name key is minted. Existing name-key generations (`SPACE_NAME_FOLDER_ID`)
 * are still cached, redistributed to newcomers and answered on catch-up, so old
 * `enc:fn1:` names stay readable.
 */

export interface RedistributeToMemberResult {
  /** Ordner-Ids, deren geltender Schlüssel an das neue Mitglied verteilt wurde. */
  folderIds: string[];
  /** Eingeschränkte Ordner (Freigabe-Merker `mode === 'restricted'`, 418h), die
   *  bewusst übersprungen wurden — ein Beitritt gewährt sie NICHT automatisch,
   *  das bleibt die ausdrückliche Freigabe-Entscheidung des Gründers. Also
   *  folders whose restriction this device cannot know (no marker here, key set
   *  by another founder/admin device) — see `redistributeFolderKeysToMember`. */
  skippedRestricted: string[];
  /** Mindestens ein Schlüssel konnte noch nicht verteilt werden, weil der
   *  P-256-Schlüssel des Neuen noch nicht gelernt ist (nie zusammen online). Die
   *  Verteilung folgt automatisch, sobald er einmal online war. */
  skippedNoKey: boolean;
  /** At least one send failed; the newcomer's catch-up request fetches it. */
  sendFailed: boolean;
}

/**
 * 418n — Nachverteilung bei Beitritt. Tritt ein neues Mitglied einem kleinen Raum
 * (ohne MLS-Gruppe) bei, bekommt es die geltenden RAUM-WEITEN Ordner-Schlüssel
 * nachgereicht, damit es bereits abgelegte verschlüsselte Dateien (und Namen,
 * 418m) lesen kann. Konsistent mit dem MLS-Welcome großer Räume, das den
 * Gruppen-Schlüssel beim Beitritt selbst zustellt — beim Klein-Raum-Pfad fehlte
 * dieses Nachreichen bisher (der Neue blieb ausgesperrt, bis der Gründer erneut
 * freigab).
 *
 * Verteilt wird die JÜNGSTE Generation jedes raum-weiten Ordner-Schlüssels, den
 * der Annehmende gecacht hat — inklusive Space-Namens-Schlüssel
 * (`SPACE_NAME_FOLDER_ID`, 418m). KEIN Schlüssel-Wechsel: der bestehende
 * `folderKey` wird nur zusätzlich für das neue Mitglied gewrappt (über
 * `distributeFolderKey`), nicht rotiert — der Neue soll ja die ALTEN Dateien
 * lesen.
 *
 * EINGESCHRÄNKTE Ordner (`mode === 'restricted'`, 418h) werden ÜBERSPRUNGEN: ein
 * Beitritt gewährt keine eingeschränkten Ordner automatisch. Großer Raum (MLS
 * deckt Inhalt + Namen) oder Annehmender ohne gecachte Schlüssel → No-op.
 */
export async function redistributeFolderKeysToMember(args: {
  spaceId: string;
  newMemberDeviceId: string;
  founderDeviceId: string;
}): Promise<RedistributeToMemberResult> {
  const { spaceId, newMemberDeviceId, founderDeviceId } = args;
  const result: RedistributeToMemberResult = { folderIds: [], skippedRestricted: [], skippedNoKey: false, sendFailed: false };
  // 3835cp: the house's folder policies are the core's — wait for its cards module.
  if (!cardsReady()) await whenCards();
  if (!newMemberDeviceId || newMemberDeviceId === founderDeviceId) return result;

  // 2957: the founder's device signs restrictions it still holds only as a
  // local marker (best effort, the marker gates here meanwhile).
  void publishFolderSharePoliciesForSpace(spaceId).catch(() => {});
  const latestByFolder = await loadLatestFolderKeyGenerationsForSpace(spaceId);
  for (const [folderId, gen] of latestByFolder) {
    if (folderId !== SPACE_NAME_FOLDER_ID) {
      // Eingeschränkte Ordner überspringen — Beitritt gewährt sie nicht (der
      // Namens-Schlüssel ist nie eingeschränkt und wird immer nachgereicht).
      // 2957: restricted by the local marker OR by the founder-signed house
      // policy — the latter also holds on a device without (or after losing)
      // the marker.
      const policy = loadFolderSharePolicy(spaceId, folderId);
      if (folderRestrictedForForwarding(spaceId, folderId)) {
        result.skippedRestricted.push(folderId);
        continue;
      }
      // The restriction marker lives only on the device that restricted the
      // folder. No marker here does not mean "open to all" when the key was set
      // by ANOTHER founder/admin device — that is exactly how a restricted key
      // reaches an admin in the restricted set. Forward only what this device
      // set itself, or a plain member's first-upload key (never restricted:
      // only the founder/admin restrict). The setter answers the newcomer's
      // catch-up request for the rest, with its own marker.
      if (!policy && gen.setBy !== founderDeviceId && isFolderKeyAuthority(spaceId, gen.setBy)) {
        result.skippedRestricted.push(folderId);
        continue;
      }
    }
    // The generation travels with its ORIGINAL setter and time: a redistribution
    // is a copy, not a new generation (else an old key turned "newest").
    const dist = await distributeFolderKey({
      spaceId,
      folderId,
      folderKey: gen.folderKey,
      recipientDeviceIds: [newMemberDeviceId],
      founderDeviceId,
      setBy: gen.setBy,
      setAt: gen.setAt,
    });
    if (dist.skippedNoKey.includes(newMemberDeviceId)) result.skippedNoKey = true;
    else if (dist.failed.includes(newMemberDeviceId)) result.sendFailed = true;
    else result.folderIds.push(folderId);
  }
  return result;
}

/**
 * Empfänger-Pfad (Live + Anfrage). Entpackt einen über die Haus-Sync
 * zugestellten Ordner-Schlüssel und cached ihn lokal; eine Catch-up-Anfrage
 * (`op:'request'`) wird stattdessen beantwortet (`respondToFolderKeyRequest`).
 * `myPrivateKeyJwk` is the own opening key (`getOpeningKey(identity)`: the
 * identity key, or the seal key on a keystore/passkey device).
 */
export async function applyIncomingCloudFolderKey(
  message: CloudFolderKeySyncMessage,
  myDeviceId: string,
  myPrivateKeyJwk: JsonWebKey,
  envelope: CloudFolderKeyEnvelope,
): Promise<boolean> {
  if (!message || !message.space_id) return false;
  // The house is the envelope's; the message may only repeat it. Otherwise a
  // harmless house in the envelope passed the dead-house and removal gates of
  // the listener while the body named another house.
  const spaceId = envelope?.spaceId ?? '';
  const sender = (envelope?.senderDeviceId ?? '').trim();
  if (!spaceId || message.space_id !== spaceId) return false;
  if (!sender || sender === myDeviceId) return false;
  // Only a current member of this house (founder, member or sibling device).
  if (!isSpaceMemberDevice(spaceId, sender)) return false;
  if ('op' in message) {
    if (message.op !== 'request') return false;
    // The answer goes to the AUTHENTICATED sender, never to `requester_id`.
    await respondToFolderKeyRequest(spaceId, sender, myDeviceId);
    return true;
  }
  if (message.recipient_device_id !== myDeviceId) return false;
  if (typeof message.folder_id !== 'string' || !message.folder_id) return false;
  if (typeof message.wrapped_blob !== 'string' || !message.wrapped_blob) return false;
  const setAtMs = typeof message.set_at === 'string' ? Date.parse(message.set_at) : NaN;
  if (!Number.isFinite(setAtMs)) return false;
  const now = Date.now();
  const setAt = new Date(setAtMs > now + MAX_SET_AT_SKEW_MS ? now : setAtMs).toISOString();
  // The ECIES wrap authenticates nobody — anyone who knows my public key can
  // build one. What a key may do here depends on WHO sent it: the founder or an
  // admin distributes with authority; a plain member's key stays readable, but
  // never outranks an authority key for new uploads, and is filed under the
  // sender himself (he may not name another setter — the setter answers
  // catch-ups for it).
  const authority = isFolderKeyAuthority(spaceId, sender);
  const setBy = authority && typeof message.set_by === 'string' && message.set_by ? message.set_by : sender;
  try {
    const folderKey = await unwrapFolderKey(message.wrapped_blob, myPrivateKeyJwk, myDeviceId);
    await cacheFolderKey({
      spaceId,
      folderId: message.folder_id,
      folderKey,
      setBy,
      setAt,
      trust: authority ? 'authority' : 'member',
    });
    try { window.dispatchEvent(new Event(FOLDER_KEYS_CHANGED_EVENT)); } catch { /* SSR */ }
    return true;
  } catch (err) {
    console.warn('[folder-key] Entpacken/Cachen fehlgeschlagen', err);
    return false;
  }
}

/**
 * Requester-Seite (Catch-up, Ersatz der früheren Server-Blob-Ablage): bittet
 * die Verteiler-Geräte des Hauses (Gründer + Admin-Rollen — nur die verteilen
 * Ordner-Schlüssel) um die eigenen Schlüssel. Beim Öffnen der Haus-Wolke
 * aufrufen (analog `requestSpaceCloudIndex`). Fire-and-forget: sind die
 * Verteiler gerade offline, folgt der Catch-up beim nächsten Öffnen.
 */
export async function requestSpaceCloudFolderKeys(spaceId: string): Promise<void> {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const targets = new Set<string>();
  if (space.founderId) targets.add(space.founderId);
  for (const m of space.members ?? []) {
    if (m.deviceId && memberRoleList(m).includes('admin')) targets.add(m.deviceId);
  }
  targets.delete(me);
  targets.delete('aregoland');
  const message: CloudFolderKeyRequestMessage = {
    kind: 'cloud-folder-key',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: new Date().toISOString(),
  };
  for (const target of targets) {
    try { await sendSpaceSync(target, message); } catch { /* offline — nächstes Öffnen */ }
  }
  // 3510de: the house's node holds the keys too and answers under the signed
  // folder policies (node-folder-keys.ts) — founder and admins may be away.
  try {
    const { askNodesForFolderKeys } = await import('@/app/lib/node-folder-keys');
    await askNodesForFolderKeys(spaceId, me);
  } catch { /* nächstes Öffnen */ }
}

/**
 * Responder-Seite: ein Verteiler-Gerät beantwortet die Schlüssel-Anfrage eines
 * Mitglieds. Sicherheits-Gating (die Rechte-Notiz liegt NUR beim Verteiler,
 * Aras-Linie 418 — der Server führt keine Liste):
 *  - beantwortet werden NUR Generationen, die dieses Gerät SELBST gesetzt hat
 *    (`setBy === myDeviceId`) — fremde Verteilungen beantwortet ihr Setzer;
 *  - der Anfrager muss aktuelles Haus-Mitglied sein;
 *  - eingeschränkte Ordner (`mode === 'restricted'`, lokaler Freigabe-Merker)
 *    nur, wenn der Anfrager laut Merker berechtigt ist (Rolle oder Person);
 *    2957: ebenso gegen die vom Gründer signierte Haus-Fassung
 *    (`folderKeyForwardAllowed`) — sie gilt auch ohne Merker.
 * Jeder berechtigte Schlüssel wird frisch per ECIES für den Anfrager gewrappt
 * und als normaler `CloudFolderKeyMessage` zugestellt — `set_at` bleibt das
 * Original, damit die Generations-Ordnung (jüngste zuerst) erhalten bleibt.
 * Best-effort, nie brechend.
 */
async function respondToFolderKeyRequest(
  spaceId: string,
  requesterId: string,
  myDeviceId: string,
): Promise<void> {
  if (!requesterId || requesterId === myDeviceId || requesterId === 'aregoland') return;
  // 3835cp: the house's folder policies are the core's — wait for its cards module.
  if (!cardsReady()) await whenCards();
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const requester = (space.members ?? []).find(m => memberHasDevice(m, requesterId));
  if (!requester) return; // kein aktuelles Mitglied — keine Schlüssel
  const requesterRoles = memberRoleList(requester);
  // Every answer costs one ECIES wrap and one send per generation — a member
  // asking in a loop gets one answer per interval.
  const throttleKey = `${spaceId}|${requesterId}`;
  const now = Date.now();
  if (now - (lastAnswered.get(throttleKey) ?? 0) < REQUEST_ANSWER_INTERVAL_MS) return;
  if (lastAnswered.size > 500) lastAnswered.clear();
  lastAnswered.set(throttleKey, now);

  // 2957: see `redistributeFolderKeysToMember`.
  void publishFolderSharePoliciesForSpace(spaceId).catch(() => {});
  const generations = (await loadAllFolderKeyGenerationsForSpace(spaceId)).filter(
    (g) => g.setBy === myDeviceId,
  );
  if (generations.length === 0) return;

  let publicKeyJwk: JsonWebKey;
  try {
    publicKeyJwk = (await lookupRecipientPublicKey(requesterId)).public_key_jwk;
  } catch {
    // P-256-Schlüssel des Anfragers noch nicht gelernt — Catch-up folgt beim
    // nächsten Versuch, sobald beide einmal zusammen online waren.
    return;
  }

  for (const gen of generations) {
    // Eingeschränkte Ordner nur an laut Merker Berechtigte (der Namens-Schlüssel
    // ist nie eingeschränkt). Ohne Merker (mode 'all' oder verloren) gilt die
    // Freigabe für alle Mitglieder — wie bei der Beitritts-Nachverteilung (418n).
    // 2957: the local marker AND the founder-signed house policy must both
    // admit the requester — a lost marker no longer opens the folder.
    if (gen.folderId !== SPACE_NAME_FOLDER_ID
      && !folderKeyForwardAllowed(spaceId, gen.folderId, requesterId, requesterRoles)) {
      continue;
    }
    try {
      const wrapped = await wrapFolderKeyForRecipient(gen.folderKey, requesterId, publicKeyJwk);
      const message: CloudFolderKeyMessage = {
        kind: 'cloud-folder-key',
        space_id: spaceId,
        folder_id: gen.folderId,
        key_id: gen.folderKey.keyId,
        wrapped_blob: wrapped,
        recipient_device_id: requesterId,
        set_by: gen.setBy,
        set_at: gen.setAt,
      };
      await sendSpaceSync(requesterId, message);
    } catch {
      /* best-effort pro Generation */
    }
  }
}
