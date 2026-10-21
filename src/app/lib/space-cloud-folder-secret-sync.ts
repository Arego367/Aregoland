/**
 * Haus-Wolke-Anbieter-Geheimnisse — client-seitiger kanonischer Speicher (524bi).
 *
 * Schwester von `cloud-folder-secret-sync.ts` (Nutzer-Wolke, 524ax), aber für die
 * HAUS-Wolke und mit einem anderen Verteil-Modell:
 *
 *  - NUTZER-Wolke: die Secrets gehören dem Nutzer und gleichen sich P2P zwischen
 *    seinen EIGENEN Geräten ab (device-sync, EUDI-Kanal).
 *  - HAUS-Wolke: die Speicher-Geheimnisse (S3 `secretKey`, WebDAV/SFTP
 *    `password`/`privateKey`/`passphrase`) dürfen NICHT an alle Mitglieder — das
 *    wäre ein Sicherheitsloch (jedes Mitglied könnte den Haus-Speicher an den
 *    App-Regeln vorbei lesen/löschen, CEO 524bk). Stattdessen das BRÜCKEN-Modell
 *    (Weg B, Aras 524bs / CEO 524bt): nur die speicher-besitzenden Geräte —
 *    Gründer + ausdrücklich delegierte Verwalter (CAP_MANAGE) — halten das
 *    Geheimnis und sind der Transfer-Punkt. Mitglieder schieben ihre Bytes P2P
 *    über die Brücke (Wiring-Schritt), bekommen das Geheimnis aber NIE.
 *
 * Transport deshalb NICHT device-sync, sondern die bestehende HAUS-Sync
 * (`sendSpaceSync` / `space_sync_enc`, libsignal 1:1) — derselbe Kanal wie die
 * Ordner-Schlüssel- und Delegations-Verteilung (`space-cloud-folder-key-sync.ts`,
 * `space-cloud-delegation-sync.ts`). Jede Zustellung wird zusätzlich per ECIES für
 * genau den Brücken-Empfänger verpackt (`encryptForRecipient`), damit selbst
 * innerhalb des Hauses nur das beabsichtigte Brücken-Gerät das Geheimnis öffnet.
 *
 * EISERNE REGEL (CEO 524bc/524aw): Die Speicher-Geheimnisse laufen NIE über den
 * Server — auch nicht als verschlüsselter Catch-up-Blob. Ein Speicher-Zugang
 * erlaubt VOLLEN Lese-/Schreib-/Lösch-Zugriff auf den gesamten Eimer, außerhalb
 * der App-Regeln. KEINE Server-Ablage: rein live-P2P. Ein Brücken-Gerät, das
 * beim Setzen offline war, bekommt das Geheimnis erst, wenn es einmal mit dem
 * Gründer zusammen online ist (Catch-up mit Empfänger-Gating, 524bw). Dieselbe
 * rein-P2P-Linie tragen inzwischen auch die Ordner-Schlüssel und Delegationen —
 * ihre früheren Server-Blob-Ablagen (`space_cloud_folder_keys`/
 * `space_cloud_delegations`) sind ausgebaut, das request/respond-Muster von
 * hier ist dort übernommen.
 *
 * Speicherung lokal: unverschlüsselt in `localStorage`, konsistent mit
 * `cloud-folder-secret-sync.ts`. Konfliktauflösung: Last-Write-Wins via `updatedAt`
 * + Lösch-Notizen (Tombstones, Aufgabe 370).
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { extractProviderSecrets, FOLDER_PROVIDER_SECRET_FIELDS } from '@/app/lib/cloud-folder-secret-sync';
import { encryptForRecipient, decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadSpaces, memberHasDevice, memberRoleList, type Space } from '@/app/lib/spaces-domain';
import { isSpaceMemberDevice } from '@/app/lib/space-member-gate';
import { loadDelegationPolicy, saveDelegationPolicy, type DelegationPolicy } from '@/app/lib/space-cloud-delegation-policy';

import { CAP_MANAGE } from '@/app/lib/space-cloud-delegation';
import { loadUsableDelegation } from '@/app/lib/space-cloud-delegation-cache';
import {
  markTombstone,
  clearTombstone,
  isResurrection,
} from '@/app/lib/device-sync-tombstones';
import { readLocalList, writeLocal, localKey } from "@/app/lib/local-store";

const STORE_KEY = localKey("aregoland_space_cloud_folder_secrets", {
  travels: "space",
  how: "Speicher-Geheimnisse der Haus-Wolke reisen verschlüsselt im Haus-Abgleich an die Brücken-Geräte.",
});
const POT = 'space_folder_secret'; // Lösch-Notiz-Topf (370)
const NOTIFY = 'aregoland-space-cloud-folder-secrets-changed'; // UI-Reaktivität

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Ein lokal gehaltenes Haus-Anbieter-Geheimnis (nur auf Brücken-Geräten). */
export interface SpaceFolderProviderSecretRecord {
  /** `${spaceId}:${folderId}:${position}`. */
  id: string;
  spaceId: string;
  folderId: string;
  position: number;
  provider: string;
  /** Nur die geheimen Felder (Spiegel von `CRED_SECRET_FIELDS`). */
  secrets: Record<string, unknown>;
  /**
   * 524bv: NON-SECRET Provider-Config (S3 `endpoint`/`region`/`bucket`/`accessKey`
   * bzw. WebDAV `url`/`username`). Reist im selben ECIES-Blob NUR an die Brücken —
   * damit ein Brücken-Gerät den Direkt-Adapter ohne Server-Round-Trip bauen kann
   * (anders als die Nutzer-Wolke gibt es für die Haus-Wolke keinen
   * providerAccountRef-Index; nach A6b ist die maskierte Server-Config ohnehin weg).
   */
  config?: Record<string, unknown>;
  updatedAt: string;
}

/**
 * Nutzlast über den Haus-Sync-Envelope. `kind` unterscheidet sie vom Voll-Sync,
 * von Ordner-Schlüsseln und Delegationen. Der eigentliche Geheimnis-Inhalt steckt
 * im ECIES-`wrapped_blob` (bei `upsert`); auf der Wire stehen nur die Routing-/
 * Debug-Felder (space/folder/position), die nicht geheim sind.
 */
export interface SpaceFolderProviderSecretOpMessage {
  kind: 'space-folder-secret';
  op: 'upsert' | 'remove';
  space_id: string;
  folder_id: string;
  position: number;
  recipient_device_id: string;
  /** ECIES-verpackter JSON-Record (nur bei `op:'upsert'`). */
  wrapped_blob?: string;
  set_by: string;
  set_at: string;
}

/**
 * Catch-up-Anfrage (524bw): ein Brücken-Gerät, das beim Setzen offline war oder neu
 * installiert wurde, bittet den Gründer um die Geheimnisse. Trägt KEINEN Inhalt —
 * nur die Routing-Felder. Der Gründer gated die Antwort (Empfänger-Gating), siehe
 * `isEligibleBridgeRequester`.
 */
export interface SpaceFolderProviderSecretRequestMessage {
  kind: 'space-folder-secret';
  op: 'request';
  space_id: string;
  /** Wer die Geheimnisse anfragt — dorthin gehen die (neu gewrappten) Antworten. */
  requester_id: string;
  ts: string;
}

export type SpaceFolderProviderSecretMessage =
  | SpaceFolderProviderSecretOpMessage
  | SpaceFolderProviderSecretRequestMessage;

/** True, wenn ein entschlüsselter Haus-Sync-Payload ein Anbieter-Geheimnis ist. */
export function isSpaceFolderProviderSecretMessage(
  payload: unknown,
): payload is SpaceFolderProviderSecretMessage {
  return (
    !!payload &&
    typeof payload === 'object' &&
    (payload as { kind?: unknown }).kind === 'space-folder-secret'
  );
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

/** Fehlender Zeitstempel → epoch (= verliert immer). */
function ts(updatedAt?: string): number { return updatedAt ? Date.parse(updatedAt) || 0 : 0; }

function safeRead(): SpaceFolderProviderSecretRecord[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return readLocalList<SpaceFolderProviderSecretRecord>(STORE_KEY);
}

/** Ablegen — `false` heisst, das Geheimnis liegt NICHT da (1409g). */
function safeWrite(list: SpaceFolderProviderSecretRecord[]): boolean {
  return writeLocal(STORE_KEY, JSON.stringify(list));
}

function dispatch(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NOTIFY));
}

/** Stabiler Schlüssel — Haus-skopiert (anders als die Nutzer-Wolke). */
export function spaceFolderProviderSecretId(spaceId: string, folderId: string, position: number): string {
  return `${spaceId}:${folderId}:${position}`;
}

/**
 * Anbieter ohne Zugangsdaten. Dieser Store ist die EINZIGE client-seitige Quelle
 * der Haus-Kette (es gibt keinen providerAccountRef-Index wie in der Nutzer-Wolke)
 * — ein Anbieter, der gar kein Geheimnis hat, bekommt darum trotzdem einen Slot,
 * sonst verschwände sein Ketten-Eintrag beim Speichern wieder. „Eigener PC"
 * (`aregoland-desktop`) hat als Speicher einen Ordner auf der Platte des
 * Verwalter-PCs; sein Slot trägt nur die Geräte-Bindung, keine Zugangsdaten.
 */
const SECRETLESS_PROVIDERS = new Set(['aregoland-desktop']);

/**
 * 524bv: Komplement zu `extractProviderSecrets` — alle Config-Felder OHNE die
 * geheimen. Diese non-secret Felder darf ein Brücken-Gerät behalten, um den
 * Direkt-Adapter zu bauen; sie sind kein Geheimnis, reisen aber trotzdem nur an
 * Brücken (selber ECIES-Blob), weil nur Brücken überhaupt einen Adapter brauchen.
 */
export function extractNonSecretConfig(
  provider: string,
  config: Record<string, unknown> | null | undefined,
): Record<string, unknown> | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const secretFields = new Set<string>(FOLDER_PROVIDER_SECRET_FIELDS[provider] ?? []);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (secretFields.has(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** How far a record time may lie in the future before it is clamped to now on
 *  arrival. A far-future `updatedAt`/`set_at` used to win every later LWW compare
 *  (or, as a removal tombstone, block every later save of the slot) for good. */
const MAX_TIME_SKEW_MS = 5 * 60 * 1000;

function clampToNowIso(ms: number, now: number = Date.now()): string {
  return new Date(ms > now + MAX_TIME_SKEW_MS ? now : ms).toISOString();
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

function internalSave(record: SpaceFolderProviderSecretRecord): boolean {
  if (isResurrection(POT, record.id, ts(record.updatedAt))) return false;
  const all = safeRead();
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  // Erst ablegen, dann die Loesch-Notiz raeumen und „uebernommen" melden
  // (1409g). Hier ist es MEHR als eine Meldung zu viel: das Ordner-Geheimnis ist
  // der Schluessel zum Ordner. Galt es als uebernommen, ohne zu liegen, fragte
  // dieses Geraet nicht wieder danach — der Ordner bliebe hier zu, waehrend
  // ueberall sonst alles in Ordnung aussieht. Mit `false` schreibt der Verteiler
  // nichts in die Historie, und das Geheimnis kommt beim naechsten Abgleich
  // wieder.
  if (!safeWrite(all)) return false;
  clearTombstone(POT, record.id);
  dispatch();
  return true;
}

function internalRemove(id: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT, id, deletedAtMs);
  const all = safeRead();
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  // Die Loesch-Notiz steht schon (`markTombstone`) — bleibt der Satz liegen,
  // holt ihn der naechste Durchgang. Gemeldet wird trotzdem ehrlich (1409g).
  if (!safeWrite(filtered)) return false;
  dispatch();
  return true;
}

// ── Brücken-Identität ─────────────────────────────────────────────────────────

/**
 * Die Brücken-Geräte eines Hauses (Weg B): der Gründer plus die Geräte, denen der
 * Gründer ausdrücklich CAP_MANAGE delegiert hat. Quelle der Wahrheit ist die lokale
 * Notiz des Gründers (`space-cloud-delegation-policy.ts` → `issuedDeviceIds`); der
 * Server führt KEINE Rechte-Liste (Aras-Linie 418). Auf einem Nicht-Gründer-Gerät
 * ist die Liste evtl. unvollständig — das Geheimnis verteilt aber ohnehin der
 * Gründer (Founder-Pfad), für den die Liste vollständig ist.
 */
export function listBridgeDeviceIds(spaceId: string): string[] {
  const ids = new Set<string>();
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (space?.founderId) ids.add(space.founderId);
  const policy = loadDelegationPolicy(spaceId);
  if (space && policy && policy.expiresAt > Date.now()) {
    for (const d of policy.issuedDeviceIds) {
      if (d && isCurrentBridgeDelegate(space, policy, d)) ids.add(d);
    }
  }
  ids.delete('aregoland');
  return Array.from(ids);
}

/**
 * Is this device STILL a delegated bridge? `issuedDeviceIds` is only rewritten
 * when the founder saves the dialog or the renewal runs — nothing reacts to a
 * removal or a role change. So the list alone kept a kicked member, or one who
 * lost the role, as a bridge for up to a whole grant lifetime: served the full
 * storage secret on request and pushed every new one. Now the device must also
 * be a current member of the house holding one of the policy's roles today
 * (the same test `respondToDelegationRequest` applies).
 */
function isCurrentBridgeDelegate(space: Space, policy: DelegationPolicy, deviceId: string): boolean {
  if (!policy.issuedDeviceIds.includes(deviceId)) return false;
  const member = (space.members ?? []).find((m) => memberHasDevice(m, deviceId));
  if (!member) return false;
  const roles = memberRoleList(member);
  return policy.roles.some((r) => roles.includes(r));
}

/** The founder, from any of the founder's own devices (sibling devices count). */
function isFounderDevice(space: Space, deviceId: string): boolean {
  if (!space.founderId || !deviceId) return false;
  if (space.founderId === deviceId) return true;
  const founder = (space.members ?? []).find((m) => memberHasDevice(m, space.founderId));
  return !!founder && memberHasDevice(founder, deviceId);
}

/** Is `deviceId` one of the founder's devices of this house (2949r)? */
export function isSpaceFounderDevice(spaceId: string, deviceId: string): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  return !!space && isFounderDevice(space, deviceId);
}

/**
 * May `senderDeviceId` hand this device a storage secret (or take one away)?
 * The founder always — he sets up the house storage and is the distributor of
 * the bridge model. A delegated bridge (CAP_MANAGE) only where this device can
 * check the delegation, which is the founder's own device (the policy lives
 * there). A manager's change therefore reaches the founder live; the other
 * bridges get it from the founder on their next catch-up request. Anyone else
 * — any member, an ex-member with an old session — was able to redirect the
 * bridge's uploads to a storage of his choice, or wipe a slot.
 */
function maySendSecrets(spaceId: string, senderDeviceId: string): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || !senderDeviceId) return false;
  if (isFounderDevice(space, senderDeviceId)) return true;
  return listBridgeDeviceIds(spaceId).includes(senderDeviceId);
}

/**
 * SICHERHEITS-KERN des Catch-ups (524bw): Wer darf einen Geheimnis-Snapshot
 * anfordern? NUR der Gründer antwortet (er hält die kanonische Rechte-Notiz), und
 * NUR an ein Gerät aus seiner eigenen `issuedDeviceIds`-Liste mit noch GÜLTIGEM
 * (nicht abgelaufenem) CAP_MANAGE-Grant, das HEUTE noch Mitglied ist und eine der
 * berechtigten Rollen hält. Ein normales Mitglied — nicht in der Liste, Grant
 * abgelaufen, entfernt oder Rolle verloren — wird abgewiesen; sonst könnte es per
 * `request` das Speicher-Geheimnis abgreifen (= das Loch, das Weg B verhindert).
 *
 * Maßgeblich ist die Sicht des GRÜNDERS (sein `DelegationPolicy`-Merker), nicht der
 * vom Anfrager behauptete Grant — die echte Quelle der Wahrheit, wer aktuell Brücke
 * ist, liegt beim Gründer (Aras-Linie 418: der Server führt keine Rechte-Liste).
 */
export function isEligibleBridgeRequester(
  spaceId: string,
  requesterId: string,
  myDeviceId: string,
  now: number = Date.now(),
): boolean {
  if (!requesterId || requesterId === 'aregoland' || requesterId === myDeviceId) return false;
  // Nur der Gründer antwortet auf Geheimnis-Anfragen (3510ab: jedes seiner Geräte).
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || !space.founderId || !isFounderDevice(space, myDeviceId)) return false;
  // Der Anfrager muss ein delegiertes Brücken-Gerät mit noch gültigem Grant sein.
  const policy = loadDelegationPolicy(spaceId);
  if (!policy) return false;
  if (!(policy.expiresAt > now)) return false;
  return isCurrentBridgeDelegate(space, policy, requesterId);
}

// ── Lese-Seite (für das Wiring) ───────────────────────────────────────────────

/** Die geheimen Felder eines Haus-Ordner-Provider-Slots, oder `null`. */
export function getSpaceFolderProviderSecret(
  spaceId: string,
  folderId: string,
  position: number,
): Record<string, unknown> | null {
  const id = spaceFolderProviderSecretId(spaceId, folderId, position);
  const rec = safeRead().find((r) => r.id === id);
  return rec ? rec.secrets : null;
}

/**
 * 524bv: Die VOLLE Provider-Config (non-secret + secret) eines Haus-Ordner-Slots,
 * fertig für `resolveStorageAdapter`. `null`, wenn dieses Gerät keine Brücke ist
 * (kein Geheimnis lokal) — dann gibt es keinen Direkt-Adapter und der Aufrufer
 * fällt auf den Server-Proxy / das Brücken-Relay zurück.
 */
export function getSpaceFolderProviderFullConfig(
  spaceId: string,
  folderId: string,
  position: number,
): Record<string, unknown> | null {
  const id = spaceFolderProviderSecretId(spaceId, folderId, position);
  const rec = safeRead().find((r) => r.id === id);
  if (!rec) return null;
  return { ...(rec.config ?? {}), ...rec.secrets };
}

/** Alle gespeicherten Haus-Anbieter-Geheimnisse (Export/Debug). */
export function readSpaceFolderProviderSecrets(): SpaceFolderProviderSecretRecord[] {
  return safeRead();
}

// ── Verteilung an die Brücken-Geräte (Gründer-Pfad, live-P2P) ─────────────────

export interface DistributeSpaceSecretResult {
  /** Brücken-Empfänger, an die das Geheimnis live gepusht wurde. */
  delivered: string[];
  /** Empfänger ohne gelernten P-256-Schlüssel (nie zusammen online) — folgt
   *  automatisch, sobald sie einmal online waren. */
  skippedNoKey: string[];
}

/**
 * Wrappt einen Geheimnis-Record per ECIES für genau einen Brücken-Empfänger und
 * pusht ihn live über die Haus-Sync. KEINE Server-Ablage (eiserne Regel).
 */
async function pushSecretToBridge(
  record: SpaceFolderProviderSecretRecord,
  recipientDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
  setBy: string,
): Promise<void> {
  const plaintext = textEncoder.encode(JSON.stringify(record));
  const blob = await encryptForRecipient(
    recipientDeviceId,
    recipientPublicKeyJwk,
    plaintext.buffer as ArrayBuffer,
  );
  const wrapped = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
  const message: SpaceFolderProviderSecretMessage = {
    kind: 'space-folder-secret',
    op: 'upsert',
    space_id: record.spaceId,
    folder_id: record.folderId,
    position: record.position,
    recipient_device_id: recipientDeviceId,
    wrapped_blob: wrapped,
    set_by: setBy,
    set_at: record.updatedAt,
  };
  const res = await sendSpaceSync(recipientDeviceId, message);
  if (!res.ok) throw new Error(`space_folder_secret_send_${res.reason ?? 'failed'}`);
}

/**
 * Teilt einem Brücken-Gerät mit, dass ein Slot entfernt wurde (Kette gekürzt/
 * umsortiert). Die Routing-Felder (space/folder/position) sind nicht geheim, also
 * kein `wrapped_blob` nötig — der Empfänger setzt nur seine lokale Lösch-Notiz.
 */
async function pushRemovalToBridge(
  spaceId: string,
  folderId: string,
  position: number,
  recipientDeviceId: string,
  setBy: string,
): Promise<void> {
  const message: SpaceFolderProviderSecretMessage = {
    kind: 'space-folder-secret',
    op: 'remove',
    space_id: spaceId,
    folder_id: folderId,
    position,
    recipient_device_id: recipientDeviceId,
    set_by: setBy,
    set_at: nowIso(),
  };
  const res = await sendSpaceSync(recipientDeviceId, message);
  if (!res.ok) throw new Error(`space_folder_secret_send_${res.reason ?? 'failed'}`);
}

/**
 * Verteilt einen lokal vorhandenen Geheimnis-Record an die übrigen Brücken-Geräte.
 * Wird vom Gründer/Verwalter-Gerät aufgerufen, das das Geheimnis selbst gesetzt hat.
 */
export async function distributeSpaceFolderProviderSecret(args: {
  record: SpaceFolderProviderSecretRecord;
  bridgeDeviceIds: string[];
  setByDeviceId: string;
}): Promise<DistributeSpaceSecretResult> {
  const { record, setByDeviceId } = args;
  const recipients = Array.from(new Set(args.bridgeDeviceIds)).filter(
    (id) => id && id !== setByDeviceId && id !== 'aregoland',
  );
  const delivered: string[] = [];
  const skippedNoKey: string[] = [];
  for (const recipient of recipients) {
    try {
      const info = await lookupRecipientPublicKey(recipient);
      await pushSecretToBridge(record, recipient, info.public_key_jwk, setByDeviceId);
      delivered.push(recipient);
    } catch {
      // P-256-Schlüssel noch nicht gelernt o. ä. — kein harter Fehler; folgt, sobald
      // beide einmal online waren (gleiche Semantik wie Ordner-Schlüssel-Verteilung).
      skippedNoKey.push(recipient);
    }
  }
  return { delivered, skippedNoKey };
}

// ── Capture (vom Setzen der Provider-Kette aufgerufen) ────────────────────────

/**
 * Trägt das Geheimnis eines Haus-Ordner-Provider-Slots LOKAL ein (Brücken-Gerät)
 * und gibt den Record zurück (oder `null`, wenn der Provider keine Secrets kennt
 * bzw. kein Secret-Feld befüllt ist — leeres Editor-Feld = bestehendes behalten).
 * Verteilt NICHT von selbst — der Aufrufer entscheidet über die Brücken-Fan-out.
 */
export function setSpaceFolderProviderSecret(
  spaceId: string,
  folderId: string,
  position: number,
  provider: string,
  config: Record<string, unknown> | null | undefined,
): SpaceFolderProviderSecretRecord | null {
  const secrets = extractProviderSecrets(provider, config);
  if (!secrets) return null;
  const record: SpaceFolderProviderSecretRecord = {
    id: spaceFolderProviderSecretId(spaceId, folderId, position),
    spaceId,
    folderId,
    position,
    provider,
    secrets,
    // 524bv: non-secret Config mitführen, damit die Brücke ohne Server den
    // Direkt-Adapter bauen kann.
    config: extractNonSecretConfig(provider, config),
    updatedAt: nowIso(),
  };
  // `null` also when the record did NOT land (storage full, or a stored copy that
  // claims a later time) — the caller must not distribute what this device lacks.
  return saveLocalIntent(record) ? record : null;
}

/**
 * A secret set HERE by the person at this device. Unlike a received copy it is
 * not subject to LWW against what lies here: the stored copy may carry a time
 * from the future (a pre-clamp push) or a removal note may cover the slot — the
 * deliberate local save wins anyway. Its time is lifted just past the stored
 * one, so the copy also wins on the other bridges. `false` = not stored.
 */
function saveLocalIntent(record: SpaceFolderProviderSecretRecord): boolean {
  const existing = safeRead().find((r) => r.id === record.id);
  if (existing && ts(existing.updatedAt) >= ts(record.updatedAt)) {
    record.updatedAt = new Date(ts(existing.updatedAt) + 1).toISOString();
  }
  clearTombstone(POT, record.id);
  return internalSave(record);
}

/** Entfernt das Geheimnis eines Slots lokal (kein Broadcast — siehe prune). */
export function removeSpaceFolderProviderSecret(spaceId: string, folderId: string, position: number): void {
  internalRemove(spaceFolderProviderSecretId(spaceId, folderId, position));
}

/**
 * Entfernt alle Geheimnisse eines Haus-Ordners, deren id NICHT in `keepIds` ist —
 * für den Fall, dass die Provider-Kette gekürzt/umsortiert wurde.
 */
export function pruneSpaceFolderProviderSecrets(spaceId: string, folderId: string, keepIds: Set<string>): void {
  const prefix = `${spaceId}:${folderId}:`;
  for (const rec of safeRead()) {
    if (rec.id.startsWith(prefix) && !keepIds.has(rec.id)) {
      internalRemove(rec.id);
    }
  }
}

/** Ergebnis der synchronen lokalen Capture — Eingabe für die Brücken-Verteilung. */
export interface SpaceProviderChainCaptureResult {
  /** Frisch gesetzte Geheimnis-Records (an die Brücken zu verteilen). */
  stored: SpaceFolderProviderSecretRecord[];
  /** Slots, die mit der Ketten-Änderung weggefallen sind (Lösch-Push an die Brücken). */
  removed: Array<{ folderId: string; position: number }>;
  /** Record ids that could NOT be written here (storage full). Not empty = the
   *  chain is not saved on this device; the caller reports the save as failed. */
  notStored: string[];
}

/**
 * 524ct: Identitäts-Schlüssel eines Anbieters aus seiner NON-SECRET Config —
 * `custom-s3` über endpoint/region/bucket/accessKey, `webdav` über url/username.
 * Über einen Reorder hinweg folgt ein NICHT neu eingetipptes Geheimnis dieser
 * Identität auf die neue Position, statt an der alten Position liegen zu bleiben.
 * Anders als die Nutzer-Wolke (die einen unbedingt geschriebenen
 * providerAccountRef-Index hat) ist der Geheimnis-Store hier die EINZIGE
 * client-seitige Quelle der Haus-Kette, darum muss die Zuordnung beim Umsortieren
 * mitwandern (Befund Review 524cs).
 */
export function spaceProviderIdentity(
  provider: string,
  config: Record<string, unknown> | null | undefined,
): string {
  const c = config && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  const s = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
  switch (provider) {
    case 'custom-s3':
      return `custom-s3|${s(c.endpoint)}|${s(c.region)}|${s(c.bucket)}|${s(c.accessKey)}`;
    case 'webdav':
      return `webdav|${s(c.url)}|${s(c.username)}`;
    default:
      return `${provider}|${Object.keys(c).sort().map((k) => `${k}=${s(c[k])}`).join('&')}`;
  }
}

/**
 * 524ct: Den bestehenden Geheimnis-Record finden, der zur neuen Position gehört —
 * primär über die Anbieter-IDENTITÄT (reorder-robust), als Rückfall über die
 * gleiche Position (gleicher Provider; deckt fehlende Identitäts-Felder ab, etwa
 * wenn die Config nicht mitgesendet wurde). Bereits zugeordnete Records (`consumed`)
 * werden nicht ein zweites Mal vergeben.
 */
function findCarrySecret(
  existing: SpaceFolderProviderSecretRecord[],
  consumed: Set<string>,
  provider: string,
  nonSecretConfig: Record<string, unknown> | undefined,
  position: number,
): SpaceFolderProviderSecretRecord | null {
  const wantId = spaceProviderIdentity(provider, nonSecretConfig);
  for (const r of existing) {
    if (consumed.has(r.id) || r.provider !== provider) continue;
    if (spaceProviderIdentity(r.provider, r.config) === wantId) return r;
  }
  for (const r of existing) {
    if (consumed.has(r.id) || r.provider !== provider) continue;
    if (r.position === position) return r;
  }
  return null;
}

/** Plan-Ergebnis der reinen Capture-Logik (kein localStorage, kein Netz). */
export interface SpaceChainSecretPlan {
  /** Soll-Records (unbedingt zu schreiben — auch reines Umsortieren). */
  save: SpaceFolderProviderSecretRecord[];
  /** Record-ids, die zu entfernen sind (weggefallene Positionen). */
  removeIds: string[];
  /** Lösch-Push-Liste für die Brücken-Verteilung. */
  removed: Array<{ folderId: string; position: number }>;
}

/**
 * 524ct: REINE Planung (kein localStorage, kein Netz, deterministisch testbar) —
 * bildet aus den bestehenden Geheimnis-Records eines Ordners + der neuen Eingabe-
 * Kette die Soll-Records. Reorder-robust: ein nicht neu eingetipptes Geheimnis
 * FOLGT seinem Anbieter (Identität) auf die neue Position. Die non-secret Config
 * wird bei JEDEM Save aktualisiert (unbedingt), damit `getSpaceFolderProviderChain`
 * und das Seeding auch nach reinem Umsortieren die richtige Kette lesen — der frühere
 * Bug war, dass beim Reorder ohne Secret-Eingabe gar nicht geschrieben wurde und die
 * Position↔Anbieter-Zuordnung stale blieb.
 */
export function planSpaceProviderChainSecrets(args: {
  spaceId: string;
  folderId: string;
  /** Bestehende Records NUR dieses Ordners (Snapshot vor der Mutation). */
  existing: SpaceFolderProviderSecretRecord[];
  inputProviders: Array<{ provider: string; config?: Record<string, unknown> }>;
  resultProviders: Array<{ position: number; provider: string }>;
  nowIso: string;
}): SpaceChainSecretPlan {
  const { spaceId, folderId, existing, inputProviders, resultProviders, nowIso: now } = args;
  const consumed = new Set<string>();
  const keep = new Set<string>();
  const save: SpaceFolderProviderSecretRecord[] = [];

  for (const p of resultProviders) {
    const id = spaceFolderProviderSecretId(spaceId, folderId, p.position);
    const input = inputProviders[p.position];
    const nonSecret = extractNonSecretConfig(p.provider, input?.config);
    const freshSecret = extractProviderSecrets(p.provider, input?.config);

    // Den passenden Alt-Record bestimmen (für Carry bzw. um ihn zu konsumieren).
    const match = findCarrySecret(existing, consumed, p.provider, nonSecret, p.position);
    if (match) consumed.add(match.id);

    const secrets = freshSecret ?? match?.secrets ?? (SECRETLESS_PROVIDERS.has(p.provider) ? {} : null);
    if (!secrets) continue; // weder eingegeben noch übertragbar → kein Record (wie bisher)

    keep.add(id);
    save.push({
      id,
      spaceId,
      folderId,
      position: p.position,
      provider: p.provider,
      secrets,
      // non-secret Config aus der Eingabe bevorzugen (aktuell), sonst die des
      // übernommenen Records — so bleibt die Config beim reinen Reorder erhalten.
      config: nonSecret ?? match?.config,
      updatedAt: now,
    });
  }

  const removeIds: string[] = [];
  const removed: Array<{ folderId: string; position: number }> = [];
  for (const rec of existing) {
    if (keep.has(rec.id)) continue;
    removeIds.push(rec.id);
    removed.push({ folderId: rec.folderId, position: rec.position });
  }
  return { save, removeIds, removed };
}

/**
 * SYNCHRON, KEIN Netz: trägt die Geheimnisse der gesetzten Kette lokal ein und
 * prunet weggefallene Slots. Der lokale Store ist damit GESCHRIEBEN, BEVOR
 * `setSpaceFolderProviderChain` zurückkehrt — das Wiring (A6b) liest danach kein
 * stale/leeres Geheimnis (Befund Review 524bi). Reorder-robust seit 524ct: die
 * Soll-Records werden UNBEDINGT geschrieben (auch reines Umsortieren) und ein nicht
 * neu eingetipptes Geheimnis folgt seinem Anbieter auf die neue Position. Gibt
 * zurück, was an die Brücken zu verteilen ist (Soll-Records + weggefallene Slots).
 */
export function captureSpaceProviderChainSecretsLocal(args: {
  spaceId: string;
  folderId: string;
  /** Eingabe-Kette (Klartext-Config mit Secrets, vor dem Server-Posting). */
  inputProviders: Array<{ provider: string; config?: Record<string, unknown> }>;
  /** Server-bestätigte Positionen (zur id-Bildung). */
  resultProviders: Array<{ position: number; provider: string }>;
}): SpaceProviderChainCaptureResult {
  const { spaceId, folderId, inputProviders, resultProviders } = args;
  const prefix = `${spaceId}:${folderId}:`;
  // Snapshot der Alt-Records dieses Ordners VOR der Mutation (für Carry-by-Identity).
  const existing = readSpaceFolderProviderSecrets().filter((r) => r.id.startsWith(prefix));
  const plan = planSpaceProviderChainSecrets({
    spaceId,
    folderId,
    existing,
    inputProviders,
    resultProviders,
    nowIso: nowIso(),
  });
  const stored: SpaceFolderProviderSecretRecord[] = [];
  const notStored: string[] = [];
  for (const rec of plan.save) {
    if (saveLocalIntent(rec)) stored.push(rec);
    else notStored.push(rec.id);
  }
  for (const id of plan.removeIds) internalRemove(id);
  return { stored, removed: plan.removed, notStored };
}

/**
 * ASYNC, best-effort: verteilt das Ergebnis der lokalen Capture an die übrigen
 * Brücken-Geräte (Gründer + CAP_MANAGE-Verwalter) — frische Geheimnisse als
 * `upsert`, weggefallene Slots als `remove`, damit kein Brücken-Gerät ein stale
 * Geheimnis behält (Befund Review 524bi). Nie brechend; lokal liegt alles bereits.
 */
export async function distributeSpaceProviderChainSecrets(
  capture: SpaceProviderChainCaptureResult,
  spaceId: string,
  setByDeviceId: string,
): Promise<DistributeSpaceSecretResult> {
  const result: DistributeSpaceSecretResult = { delivered: [], skippedNoKey: [] };
  const bridges = listBridgeDeviceIds(spaceId).filter(
    (d) => d && d !== setByDeviceId && d !== 'aregoland',
  );
  for (const recipient of bridges) {
    let publicKeyJwk: JsonWebKey | null = null;
    try {
      publicKeyJwk = (await lookupRecipientPublicKey(recipient)).public_key_jwk;
    } catch {
      // P-256-Schlüssel noch nicht gelernt — diesen Empfänger überspringen; die
      // Verteilung folgt automatisch, sobald beide einmal online waren.
      result.skippedNoKey.push(recipient);
      continue;
    }
    let allSent = true;
    for (const rec of capture.stored) {
      try { await pushSecretToBridge(rec, recipient, publicKeyJwk, setByDeviceId); } catch { allSent = false; }
    }
    for (const rm of capture.removed) {
      try { await pushRemovalToBridge(spaceId, rm.folderId, rm.position, recipient, setByDeviceId); } catch { allSent = false; }
    }
    if (allSent) result.delivered.push(recipient);
    else console.warn('[space-folder-secret] Verteilung an eine Brücke unvollständig — sie holt per Catch-up nach', recipient);
  }
  return result;
}

/**
 * 2949r: Founder side — devices that were handed a manage grant but are no
 * longer a member holding a delegated role leave `issuedDeviceIds`, and each
 * gets a `remove` for every storage slot of the house this device holds. Before,
 * the list was never pruned and an ex-manager kept the storage secrets with
 * nothing telling his device to drop them. A device that ignores the removal
 * still holds what it had: only changing the access at the provider takes it
 * away (Card 10). Best effort; called when the founder opens the house cloud.
 */
export async function revokeStaleBridges(spaceId: string, myDeviceId: string): Promise<string[]> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const policy = loadDelegationPolicy(spaceId);
  if (!space || !policy || !isFounderDevice(space, myDeviceId)) return [];
  const stale = policy.issuedDeviceIds.filter((d) => d && !isCurrentBridgeDelegate(space, policy, d));
  if (stale.length === 0) return [];
  saveDelegationPolicy(spaceId, { ...policy, issuedDeviceIds: policy.issuedDeviceIds.filter((d) => !stale.includes(d)) });
  const slots = safeRead().filter((r) => r.spaceId === spaceId);
  for (const device of stale) {
    if (device === myDeviceId || device === 'aregoland') continue;
    for (const slot of slots) {
      try { await pushRemovalToBridge(spaceId, slot.folderId, slot.position, device, myDeviceId); } catch { /* offline — gone from the list anyway */ }
    }
  }
  return stale;
}

// ── Catch-up (Offline-Brücke holt das Geheimnis nach) ────────────────────────

/**
 * Requester-Seite (524bw): ein Brücken-Gerät, das beim Setzen offline war oder neu
 * installiert wurde, bittet den Gründer um die Haus-Anbieter-Geheimnisse. Beim
 * Öffnen der Haus-Wolke aufrufen (analog `requestSpaceCloudIndex`). Fire-and-forget.
 *
 * Es wird NUR angefragt, wenn dieses Gerät plausibel eine Brücke ist (es hält einen
 * noch gültigen CAP_MANAGE-Nachweis) — sonst wäre es sinnloser Verkehr, den der
 * Gründer ohnehin abweist. Die Anfrage geht direkt an den Gründer (er ist der
 * einzige Antworter). Idempotent: trifft die Antwort ein, mergt sie per LWW.
 */
export async function requestSpaceFolderProviderSecrets(spaceId: string): Promise<void> {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  const founderId = space?.founderId;
  // Der Gründer hält das Geheimnis selbst — er fragt nicht nach.
  if (!founderId || founderId === me) return;
  // Nur eine echte Brücke fragt (gültiger CAP_MANAGE-Grant) — sonst Verkehr umsonst.
  const grant = await loadUsableDelegation(spaceId, me, CAP_MANAGE);
  if (!grant) return;
  const message: SpaceFolderProviderSecretRequestMessage = {
    kind: 'space-folder-secret',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: nowIso(),
  };
  try {
    await sendSpaceSync(founderId, message);
  } catch {
    // Gründer gerade offline — der Catch-up folgt beim nächsten Öffnen.
  }
}

/**
 * Responder-Seite (524bw): der Gründer beantwortet eine Geheimnis-Anfrage, NACHDEM
 * das Empfänger-Gating (`isEligibleBridgeRequester`) bestanden ist. Jeder lokale
 * Geheimnis-Record des Hauses wird für genau den Anfrager neu per ECIES gewrappt und
 * als `upsert` zugestellt — gleiche Mechanik wie die Live-Verteilung. KEINE
 * Server-Ablage (eiserne Regel). Best-effort, nie brechend.
 */
async function respondToSecretRequest(
  spaceId: string,
  requesterId: string,
  myDeviceId: string,
): Promise<void> {
  if (!isEligibleBridgeRequester(spaceId, requesterId, myDeviceId)) return;
  let publicKeyJwk: JsonWebKey;
  try {
    publicKeyJwk = (await lookupRecipientPublicKey(requesterId)).public_key_jwk;
  } catch {
    // P-256-Schlüssel des Anfragers noch nicht gelernt — Catch-up folgt beim nächsten
    // Versuch, sobald beide einmal zusammen online waren.
    return;
  }
  const records = safeRead().filter((r) => r.spaceId === spaceId);
  for (const rec of records) {
    try {
      await pushSecretToBridge(rec, requesterId, publicKeyJwk, myDeviceId);
    } catch {
      /* best-effort pro Record */
    }
  }
}

// ── Empfänger-Pfad (Live, über den Inbox-Listener) ────────────────────────────

/** The envelope a secret message arrived in: its house and the
 *  libsignal-authenticated sender (the only fields the sender cannot claim). */
export interface SpaceFolderProviderSecretEnvelope {
  spaceId: string;
  senderDeviceId: string;
}

/**
 * Verarbeitet eine über die Haus-Sync zugestellte Geheimnis-Nachricht. `upsert`
 * entpackt den ECIES-Blob mit dem eigenen Private-Key und legt ihn lokal ab;
 * `remove` löscht den Slot. Der ECIES-Blob beweist NICHT, wer ihn gebaut hat
 * (jeder mit meinem Public-Key kann einen bauen) — darum zählt der Umschlag:
 * das Haus muss das des Umschlags sein, der Absender ein Mitglied, und ein
 * `upsert`/`remove` kommt nur vom Gründer (bzw. auf dem Gründer-Gerät von einer
 * geprüften Brücke, {@link maySendSecrets}). Zeiten aus der Zukunft werden auf
 * „jetzt" gekürzt.
 */
export async function applyIncomingSpaceFolderProviderSecret(
  message: SpaceFolderProviderSecretMessage,
  myDeviceId: string,
  myPrivateKeyJwk: JsonWebKey,
  envelope: SpaceFolderProviderSecretEnvelope,
): Promise<boolean> {
  if (!message || !message.space_id) return false;
  const spaceId = envelope?.spaceId ?? '';
  const sender = (envelope?.senderDeviceId ?? '').trim();
  if (!spaceId || message.space_id !== spaceId) return false;
  if (!sender || sender === myDeviceId) return false;
  if (!isSpaceMemberDevice(spaceId, sender)) return false;
  // Catch-up-Anfrage (524bw): nur der Gründer beantwortet sie, und nur an gültige
  // Brücken-Geräte (Gating in respondToSecretRequest). Geantwortet wird dem
  // beglaubigten Absender, nie dem `requester_id` aus dem Rumpf.
  if (message.op === 'request') {
    await respondToSecretRequest(spaceId, sender, myDeviceId);
    return true;
  }
  if (message.recipient_device_id !== myDeviceId) return false;
  if (typeof message.folder_id !== 'string' || !message.folder_id) return false;
  if (typeof message.position !== 'number' || !Number.isInteger(message.position) || message.position < 0) return false;
  if (!maySendSecrets(spaceId, sender)) return false;
  const now = Date.now();
  if (message.op === 'remove') {
    const at = Date.parse(message.set_at);
    internalRemove(
      spaceFolderProviderSecretId(spaceId, message.folder_id, message.position),
      Number.isFinite(at) ? Date.parse(clampToNowIso(at, now)) : now,
    );
    return true;
  }
  if (typeof message.wrapped_blob !== 'string' || !message.wrapped_blob) return false;
  try {
    const buf = base64ToBytes(message.wrapped_blob);
    const plain = await decryptFromSender(myPrivateKeyJwk, myDeviceId, new Blob([buf as BlobPart]));
    const raw = JSON.parse(textDecoder.decode(plain)) as Partial<SpaceFolderProviderSecretRecord>;
    if (!raw || typeof raw !== 'object') return false;
    if (typeof raw.provider !== 'string' || !raw.provider) return false;
    if (!raw.secrets || typeof raw.secrets !== 'object' || Array.isArray(raw.secrets)) return false;
    if (raw.config !== undefined && (raw.config === null || typeof raw.config !== 'object' || Array.isArray(raw.config))) return false;
    const updatedMs = typeof raw.updatedAt === 'string' ? Date.parse(raw.updatedAt) : NaN;
    if (!Number.isFinite(updatedMs)) return false;
    // Nur die bekannten Felder; id und Ort aus den Routing-Feldern.
    const record: SpaceFolderProviderSecretRecord = {
      id: spaceFolderProviderSecretId(spaceId, message.folder_id, message.position),
      spaceId,
      folderId: message.folder_id,
      position: message.position,
      provider: raw.provider,
      secrets: raw.secrets as Record<string, unknown>,
      ...(raw.config ? { config: raw.config as Record<string, unknown> } : {}),
      updatedAt: clampToNowIso(updatedMs, now),
    };
    return internalSave(record);
  } catch (err) {
    console.warn('[space-folder-secret] Entpacken/Ablegen fehlgeschlagen', err);
    return false;
  }
}
