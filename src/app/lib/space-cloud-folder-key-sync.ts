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
 *     einzeln einen `CloudFolderKeyMessage` über `sendSpaceSync` (1:1-Olm-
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
import { cardsReady, whenCards, queryCard, CoreCard } from '@/app/lib/core/app-core';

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
 *  of the envelope and the Olm-authenticated sender — the only two things
 *  the sender cannot claim himself. */
export interface CloudFolderKeyEnvelope {
  spaceId: string;
  senderDeviceId: string;
}

// A distribution time more than 5 minutes ahead is clamped to "now" on
// arrival (clock skew; without it a `set_at` in the year 9999 made a pushed key
// the newest generation for good) — the core's, 3835cr.

/** Answered catch-up requests (5201f: how often is the core's). */
const lastAnswered = new Map<string, number>();

// 3835cr: these rules are the core's (`core/src/cards/cloud/house_keys.rs`,
// part `houseKeys`, card 10 10.54); the roster facts they need (member,
// founder or admin) are card 6's and asked here.
const askKeys = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseKeys: q });

/** Who receives a distribution: each id once, none empty, never the distributor. */
function keyRecipients(ids: readonly string[], distributor: string): string[] {
  return askKeys({ q: 'keyRecipients', ids: [...ids], distributor });
}

/**
 * A new member does not get a restricted folder's key (by marker or the
 * signed house policy), nor — without a marker here — one another founder or
 * admin device set (it may be restricted there).
 */
function skipForNewMember(f: { restricted: boolean; hasMarker: boolean; setBy: string; founderDeviceId: string; setterIsAuthority: boolean }): boolean {
  return askKeys({ q: 'skipForNewMember', ...f });
}

/** Whom a catch-up request asks: the founder, then the admins; never myself or the server. */
function requestTargets(founderId: string | undefined, adminIds: readonly string[], me: string): Set<string> {
  return new Set(askKeys<string[]>({ q: 'requestTargets', founderId: founderId ?? null, admins: [...adminIds], me }));
}

type KeyVerdict =
  | { action: 'drop' }
  | { action: 'request' }
  | { action: 'take'; folderId: string; setAt: string; setBy: string; trust: FolderKeyTrust };

/**
 * What an arriving folder-key message is: dropped, a request, or a key to
 * take — its stamp at most 5 minutes ahead (else now), its setter the named
 * one only from an authority, its trust.
 */
function keyMessageVerdict(a: {
  message: CloudFolderKeySyncMessage;
  envelopeSpaceId: string;
  sender: string;
  me: string;
  senderIsMember: () => boolean;
  senderIsAuthority: () => boolean;
  now: number;
}): KeyVerdict {
  const asked = !!a.sender && !!a.envelopeSpaceId;
  return askKeys({
    q: 'keyVerdict', message: JSON.stringify(a.message ?? null), envelopeSpaceId: a.envelopeSpaceId, sender: a.sender, me: a.me,
    senderIsMember: asked && a.senderIsMember(), senderIsAuthority: asked && a.senderIsAuthority(), now: a.now,
  });
}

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
  // 5201f: the core's (3510ab: any founder device; the member entry holding the founder's id; an admin).
  const space = loadSpaces().find((s) => s.id === spaceId);
  return askKeys<boolean>({ q: 'keyAuthority', space: space ? JSON.stringify(space) : null, deviceId });
}

/** 5201f: the house's name key goes to every member, past the forward gate (the core's). */
function isNameKey(folderId: string): boolean {
  return askKeys<boolean>({ q: 'nameKey', folderId });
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
  if (!cardsReady()) await whenCards();
  const { spaceId, folderId, folderKey, founderDeviceId } = args;
  const setAt = args.setAt || new Date().toISOString();
  const setBy = args.setBy || founderDeviceId;
  const trust: FolderKeyTrust = isFolderKeyAuthority(spaceId, founderDeviceId) ? 'authority' : 'member';

  // Verteiler cached den eigenen Schlüssel direkt — er muss nicht für sich selbst
  // wrappen und bleibt auch ohne Netz lesefähig. Liegt die Generation schon da,
  // bleibt ihr Eintrag unverändert (`cacheFolderKey`).
  await cacheFolderKey({ spaceId, folderId, folderKey, setBy, setAt, trust });

  // Empfänger-Liste dedupliziert + ohne den Verteiler selbst.
  const recipients = keyRecipients(args.recipientDeviceIds, founderDeviceId);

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
 * are still cached, redistributed to newcomers and answered on catch-up; no
 * sealed name is opened any more (6757).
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
    // Eingeschränkte Ordner überspringen — Beitritt gewährt sie nicht (der
    // Namens-Schlüssel ist nie eingeschränkt und wird immer nachgereicht);
    // 2957: the local marker OR the founder-signed house policy restricts.
    // Without a marker here, a key ANOTHER founder/admin device set is not
    // forwarded either (it may be restricted there); its setter answers the
    // newcomer's catch-up request with its own marker.
    if (!isNameKey(folderId) && skipForNewMember({
      restricted: folderRestrictedForForwarding(spaceId, folderId),
      hasMarker: !!loadFolderSharePolicy(spaceId, folderId),
      setBy: gen.setBy,
      founderDeviceId,
      setterIsAuthority: isFolderKeyAuthority(spaceId, gen.setBy),
    })) {
      result.skippedRestricted.push(folderId);
      continue;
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
    // 5201f: no key before a failed send before delivered (the core's).
    const outcome = askKeys<string>({ q: 'outcome', noKey: dist.skippedNoKey.includes(newMemberDeviceId), failed: dist.failed.includes(newMemberDeviceId) });
    if (outcome === 'noKey') result.skippedNoKey = true;
    else if (outcome === 'failed') result.sendFailed = true;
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
  if (!cardsReady()) await whenCards();
  // The house is the envelope's; the message may only repeat it. Only a
  // current member of this house (founder, member or sibling device) is
  // heard; a request is answered to the AUTHENTICATED sender, never to
  // `requester_id`. The ECIES wrap authenticates nobody: what a key may do
  // depends on WHO sent it — the founder or an admin distributes with
  // authority; a plain member's key stays readable, never outranks an
  // authority key for new uploads, and is filed under the sender himself.
  const spaceId = envelope?.spaceId ?? '';
  const sender = (envelope?.senderDeviceId ?? '').trim();
  const verdict = keyMessageVerdict({
    message, envelopeSpaceId: spaceId, sender, me: myDeviceId,
    senderIsMember: () => isSpaceMemberDevice(spaceId, sender),
    senderIsAuthority: () => isFolderKeyAuthority(spaceId, sender),
    now: Date.now(),
  });
  if (verdict.action === 'drop') return false;
  if (verdict.action === 'request') {
    await respondToFolderKeyRequest(spaceId, sender, myDeviceId);
    return true;
  }
  const { setAt, setBy, trust } = verdict;
  const authority = trust === 'authority';
  message = message as CloudFolderKeyMessage;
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
 *
 * `alsoAsk` (7092): devices asked besides them. Whoever uploads the first file
 * of a folder sets its key, a plain member too, and each device answers only
 * for the keys it set itself. `still` (6575): the ask wakes nobody.
 */
export async function requestSpaceCloudFolderKeys(spaceId: string, alsoAsk: readonly string[] = [], opts: { still?: boolean } = {}): Promise<void> {
  if (!cardsReady()) await whenCards();
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const targets = requestTargets(
    space.founderId,
    [
      ...askKeys<string[]>({ q: 'adminDevices', space: JSON.stringify(space) }),
      ...alsoAsk.filter((id) => isSpaceMemberDevice(spaceId, id)),
    ],
    me,
  );
  const message: CloudFolderKeyRequestMessage = {
    kind: 'cloud-folder-key',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: new Date().toISOString(),
  };
  for (const target of targets) {
    try { await sendSpaceSync(target, message, opts.still ? { still: true } : undefined); } catch { /* offline — nächstes Öffnen */ }
  }
  // 3510de: the house's node holds the keys too and answers under the signed
  // folder policies (node-folder-keys.ts) — founder and admins may be away.
  try {
    const { askNodesForFolderKeys } = await import('@/app/lib/node-folder-keys');
    await askNodesForFolderKeys(spaceId, me);
  } catch { /* nächstes Öffnen */ }
}

// ── 7092: a file is here, its folder key is not ─────────────────────────────
//
// A folder key is pushed once, when it is set. A device offline at that moment
// got the file's record afterwards (the house index holds failed sends and is
// asked for again when back online) but not the key: that was asked for only on
// opening the house cloud. Now the open view asks for the keys together with the
// index, keeps asking while a listed file's key is missing, and a read that
// meets a missing key asks and waits a moment before it says so.

/** A file of this folder cannot be opened or stored: its key is not on this device. */
export class FolderKeyMissingError extends Error {
  /** `true`: the folder is restricted and does not name this member, so the key will not come. */
  readonly notForMe: boolean;
  constructor(notForMe: boolean) {
    super('space_cloud_folder_key_missing');
    this.name = 'FolderKeyMissingError';
    this.notForMe = notForMe;
  }
}

/** Two asks to the same devices closer than this are one (a gallery opens many files at once). */
const KEY_ASK_GAP_MS = 10_000;
/** How long a read waits for the answer; both sides online, it comes within a second or two. */
const KEY_WAIT_MS = 8_000;
/** First pause between two asks of an open view: past the 30 s in which a device answers a member once. Doubles. */
const KEY_CHASE_FIRST_MS = 35_000;
const KEY_CHASE_ASKS = 6;
const lastKeyAsk = new Map<string, number>();

/** `still` (7168): wakes nobody. It never holds back an ask that may wake, only the other way round. */
function askForFolderKeys(spaceId: string, setters: readonly string[], still = false): void {
  const tag = `${spaceId}|${[...setters].sort().join(',')}`;
  const now = Date.now();
  const recent = (key: string) => now - (lastKeyAsk.get(key) ?? -Infinity) < KEY_ASK_GAP_MS;
  if (recent(tag) || (still && recent(`${tag}|still`))) return;
  lastKeyAsk.set(still ? `${tag}|still` : tag, now);
  void requestSpaceCloudFolderKeys(spaceId, setters, { still }).catch(() => {});
}

/** Does a restriction on one of these folders leave this member out? The founder and the admins are never left out. */
function foldersNotForMe(spaceId: string, folderIds: readonly string[]): boolean {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me || isFolderKeyAuthority(spaceId, me)) return false;
  const own = (loadSpaces().find((s) => s.id === spaceId)?.members ?? []).find((m) => memberHasDevice(m, me));
  const roles = own ? memberRoleList(own) : [];
  return folderIds.some((f) => folderRestrictedForForwarding(spaceId, f) && !folderKeyForwardAllowed(spaceId, f, me, roles));
}

/**
 * Asks for a missing folder key and waits for it. `look` reads what is needed
 * from the cache (`null` = still missing) and is read again whenever a key
 * arrives. Throws {@link FolderKeyMissingError} when it did not come in time.
 */
export async function awaitFolderKey<T>(args: {
  spaceId: string;
  /** The folder and its ancestors: the key may belong to any of them. */
  folderIds: readonly string[];
  /** The device that uploaded the file; it may have set the key. */
  uploader?: string | null;
  look: () => Promise<T | null>;
}): Promise<T> {
  if (!cardsReady()) await whenCards();
  if (foldersNotForMe(args.spaceId, args.folderIds)) throw new FolderKeyMissingError(true);
  const end = Date.now() + KEY_WAIT_MS;
  let arrived = false;
  let wake: (() => void) | null = null;
  const onKeys = () => { arrived = true; wake?.(); };
  window.addEventListener(FOLDER_KEYS_CHANGED_EVENT, onKeys);
  try {
    askForFolderKeys(args.spaceId, args.uploader ? [args.uploader] : []);
    for (;;) {
      arrived = false;
      const hit = await args.look();
      if (hit) return hit;
      const left = end - Date.now();
      if (left <= 0) throw new FolderKeyMissingError(false);
      if (arrived) continue;
      await new Promise<void>((done) => {
        const timer = setTimeout(done, left);
        wake = () => { clearTimeout(timer); done(); };
      });
      wake = null;
    }
  } finally {
    window.removeEventListener(FOLDER_KEYS_CHANGED_EVENT, onKeys);
  }
}

/**
 * An open view lists files whose key may be missing: asks for it at once and
 * again in growing pauses until every key is here; the repeats wake nobody. `missing` names the
 * uploaders of the files still without a key. Returns the stop.
 */
export function chaseFolderKeys(spaceId: string, folderIds: readonly string[], missing: () => Promise<string[]>): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const go = async (asked: number) => {
    if (!cardsReady()) await whenCards();
    const setters = await missing().catch(() => [] as string[]);
    if (stopped || !setters.length || foldersNotForMe(spaceId, folderIds)) return;
    askForFolderKeys(spaceId, setters, asked > 0); // 7168: only the first ask may wake the uploader
    if (asked + 1 < KEY_CHASE_ASKS) timer = setTimeout(() => { void go(asked + 1); }, KEY_CHASE_FIRST_MS * 2 ** asked);
  };
  void go(0);
  return () => { stopped = true; if (timer) clearTimeout(timer); };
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
  // 3835cp: the house's folder policies are the core's — wait for its cards module.
  if (!cardsReady()) await whenCards();
  // 5201f: never nobody, this device or the server (the core's).
  if (!askKeys<boolean>({ q: 'answerable', requester: requesterId ?? '', me: myDeviceId ?? '' })) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const requester = (space.members ?? []).find(m => memberHasDevice(m, requesterId));
  if (!requester) return; // kein aktuelles Mitglied — keine Schlüssel
  const requesterRoles = memberRoleList(requester);
  // Every answer costs one ECIES wrap and one send per generation — a member
  // asking in a loop gets one answer per interval.
  // 5201f: once in 30 s per member, the memory wiped past 500 (the core's).
  const throttleKey = `${spaceId}|${requesterId}`;
  const now = Date.now();
  const gate = askKeys<{ answer: boolean; clear: boolean }>({ q: 'throttle', last: lastAnswered.get(throttleKey), now, size: lastAnswered.size });
  if (!gate.answer) return;
  if (gate.clear) lastAnswered.clear();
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
    if (!isNameKey(gen.folderId)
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
