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
 * (`sendSpaceSync` / `space_sync_enc`, Olm 1:1) — derselbe Kanal wie die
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
import { encryptForRecipient, decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { isSpaceMemberDevice } from '@/app/lib/space-member-gate';
import { loadDelegationPolicy, saveDelegationPolicy } from '@/app/lib/space-cloud-delegation-policy';

import { CAP_MANAGE } from '@/app/lib/space-cloud-delegation';
import { loadUsableDelegation } from '@/app/lib/space-cloud-delegation-cache';
import { localKey } from "@/app/lib/local-store";
import { actCard, cardsReady, whenCards, queryCard, queryCardOr, CoreCard } from '@/app/lib/core/app-core';

const STORE_KEY = localKey("aregoland_space_cloud_folder_secrets", {
  travels: "space",
  how: "Speicher-Geheimnisse der Haus-Wolke reisen verschlüsselt im Haus-Abgleich an die Brücken-Geräte.",
});
// 3835cs: the store, its deletion notes (pot `space_folder_secret`) and the
// rules are the core's (`core/src/cards/cloud/house_secrets.rs`, part
// `houseSecrets`, card 10 10.55); the core names the key itself — declared
// here for the door list.
void STORE_KEY;
const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseSecrets: q });
/** A question with its closed answer while the cards module loads. */
const askOr = <T>(q: Record<string, unknown>, whileLoading: T): T => queryCardOr<T, T>(CoreCard.Cloud, { houseSecrets: q }, whileLoading);
function act<T>(a: Record<string, unknown>): T {
  const done = actCard<{ out: T; events: string[] }>(CoreCard.Cloud, { houseSecrets: a });
  for (const name of done.events) { try { window.dispatchEvent(new Event(name)); } catch { /* SSR */ } }
  return done.out;
}
const J = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);
/** The house record (card 6) the bridge rules read. */
const houseOf = (spaceId: string): string | null => J(loadSpaces().find((sp) => sp.id === spaceId) ?? null);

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

function safeRead(): SpaceFolderProviderSecretRecord[] {
  // Through the shelf; nothing while the cards module loads.
  return JSON.parse(askOr<string>({ q: 'all' }, '[]'));
}

/** Ablegen — `false` heisst, das Geheimnis liegt NICHT da (1409g). */


/** Stabiler Schlüssel — Haus-skopiert (anders als die Nutzer-Wolke). */
export function spaceFolderProviderSecretId(spaceId: string, folderId: string, position: number): string {
  return `${spaceId}:${folderId}:${position}`;
}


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
  const t = ask<string | null>({ q: 'nonSecret', provider, config: J(config ?? null) });
  return t === null ? undefined : JSON.parse(t);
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



// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

function internalSave(record: SpaceFolderProviderSecretRecord): boolean {
  return act<boolean>({ op: 'save', record: J(record) });
}

function internalRemove(id: string, deletedAtMs = Date.now()): boolean {
  return act<boolean>({ op: 'remove', id, at: deletedAtMs });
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
  // No bridge while the cards module loads (closed: nothing is handed on).
  return askOr<string[]>({ q: 'bridges', spaceId, space: houseOf(spaceId) }, []);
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

/** The founder, from any of the founder's own devices (sibling devices count). */

/** Is `deviceId` one of the founder's devices of this house (2949r)? */
export function isSpaceFounderDevice(spaceId: string, deviceId: string): boolean {
  return askOr<boolean>({ q: 'founderDevice', space: houseOf(spaceId), deviceId: deviceId ?? '' }, false);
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
  return askOr<boolean>({ q: 'eligible', spaceId, space: houseOf(spaceId), requester: requesterId ?? '', me: myDeviceId ?? '', now }, false);
}

// ── Lese-Seite (für das Wiring) ───────────────────────────────────────────────

/** Die geheimen Felder eines Haus-Ordner-Provider-Slots, oder `null`. */
export function getSpaceFolderProviderSecret(
  spaceId: string,
  folderId: string,
  position: number,
): Record<string, unknown> | null {
  const t = askOr<string | null>({ q: 'secret', id: spaceFolderProviderSecretId(spaceId, folderId, position) }, null);
  return t === null ? null : JSON.parse(t);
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
  const t = askOr<string | null>({ q: 'fullConfig', id: spaceFolderProviderSecretId(spaceId, folderId, position) }, null);
  return t === null ? null : JSON.parse(t);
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
  if (!cardsReady()) await whenCards();
  const recipients = ask<string[]>({ q: 'recipients', ids: [...args.bridgeDeviceIds], setBy: setByDeviceId });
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
  const t = act<string | null>({ op: 'set', spaceId, folderId, position: J(position), provider, config: J(config ?? null) });
  return t === null ? null : JSON.parse(t);
}

/**
 * A secret set HERE by the person at this device. Unlike a received copy it is
 * not subject to LWW against what lies here: the stored copy may carry a time
 * from the future (a pre-clamp push) or a removal note may cover the slot — the
 * deliberate local save wins anyway. Its time is lifted just past the stored
 * one, so the copy also wins on the other bridges. `false` = not stored.
 */

/** Entfernt das Geheimnis eines Slots lokal (kein Broadcast — siehe prune). */
export function removeSpaceFolderProviderSecret(spaceId: string, folderId: string, position: number): void {
  internalRemove(spaceFolderProviderSecretId(spaceId, folderId, position));
}

/**
 * Entfernt alle Geheimnisse eines Haus-Ordners, deren id NICHT in `keepIds` ist —
 * für den Fall, dass die Provider-Kette gekürzt/umsortiert wurde.
 */
export function pruneSpaceFolderProviderSecrets(spaceId: string, folderId: string, keepIds: Set<string>): void {
  act({ op: 'prune', spaceId, folderId, keep: [...keepIds] });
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
  return ask({ q: 'identity', provider, config: J(config ?? null) });
}

/**
 * 524ct: Den bestehenden Geheimnis-Record finden, der zur neuen Position gehört —
 * primär über die Anbieter-IDENTITÄT (reorder-robust), als Rückfall über die
 * gleiche Position (gleicher Provider; deckt fehlende Identitäts-Felder ab, etwa
 * wenn die Config nicht mitgesendet wurde). Bereits zugeordnete Records (`consumed`)
 * werden nicht ein zweites Mal vergeben.
 */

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
  return JSON.parse(ask<string>({
    q: 'plan', spaceId: J(args.spaceId), folderId: J(args.folderId), existing: J(args.existing),
    input: J(args.inputProviders), result: J(args.resultProviders), nowIso: args.nowIso,
  }));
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
  return JSON.parse(act<string>({ op: 'capture', spaceId: args.spaceId, folderId: args.folderId, input: J(args.inputProviders), result: J(args.resultProviders) }));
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
  if (!cardsReady()) await whenCards();
  const bridges = ask<string[]>({ q: 'recipients', ids: listBridgeDeviceIds(spaceId), setBy: setByDeviceId });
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
  if (!cardsReady()) await whenCards();
  // The founder's choice drops the delegates no longer current (the core
  // says which); each is told the house's slots are gone.
  const policy = loadDelegationPolicy(spaceId);
  const stale = ask<string[]>({ q: 'stale', spaceId, space: houseOf(spaceId), me: myDeviceId });
  if (!policy || stale.length === 0) return [];
  saveDelegationPolicy(spaceId, { ...policy, issuedDeviceIds: policy.issuedDeviceIds.filter((d) => !stale.includes(d)) });
  const slots = safeRead().filter((r) => r.spaceId === spaceId);
  // 5201f: to whom the removal goes (never this device or the server) is the core's.
  for (const device of ask<string[]>({ q: 'staleTargets', stale, me: myDeviceId })) {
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
  // Der Gründer hält das Geheimnis selbst — er fragt nicht nach (5201f: the core's).
  if (!cardsReady()) await whenCards();
  if (!founderId || !ask<boolean>({ q: 'secretRequest', founderId, me })) return;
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
 *  Olm-authenticated sender (the only fields the sender cannot claim). */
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
  if (!cardsReady()) await whenCards();
  // The house is the envelope's; only a current member is heard, a request is
  // answered to the AUTHENTICATED sender; a secret only from a founder device
  // or a bridge, for this device, at a whole position (the core's verdict).
  const spaceId = envelope?.spaceId ?? '';
  const sender = (envelope?.senderDeviceId ?? '').trim();
  const verdict = ask<{ action: 'drop' } | { action: 'request' } | { action: 'remove'; id: string; at: number } | { action: 'upsert'; id: string }>({
    q: 'verdict', message: J(message ?? null), space: houseOf(spaceId), envelopeSpaceId: spaceId, sender, me: myDeviceId,
    senderIsMember: !!spaceId && !!sender && isSpaceMemberDevice(spaceId, sender),
  });
  if (verdict.action === 'drop') return false;
  if (verdict.action === 'request') {
    await respondToSecretRequest(spaceId, sender, myDeviceId);
    return true;
  }
  if (verdict.action === 'remove') {
    internalRemove(verdict.id, verdict.at);
    return true;
  }
  const m = message as SpaceFolderProviderSecretOpMessage;
  try {
    const buf = base64ToBytes(m.wrapped_blob as string);
    const plain = await decryptFromSender(myPrivateKeyJwk, myDeviceId, new Blob([buf as BlobPart]));
    // The record the core makes of it: provider, secrets, config, a readable stamp clamped to now.
    const record = ask<string | null>({ q: 'fromWire', raw: textDecoder.decode(plain), spaceId, folderId: J(m.folder_id), position: J(m.position) });
    if (record === null) return false;
    return internalSave(JSON.parse(record));
  } catch (err) {
    console.warn('[space-folder-secret] Entpacken/Ablegen fehlgeschlagen', err);
    return false;
  }
}
