/**
 * Aregoland — Cross-Owner-Zustellung (Aufgabe 548l, Option A)
 *
 * Wenn ein Haus eine Datei an ein Mitglied schickt („An ein Mitglied senden" /
 * Patienten-Wolke), wandert die Kopie seit Option A (CEO 548l) in die EIGENE
 * Wolke des Mitglieds — P2P direkt vom Haus-Gerät, NICHTS über den Server. Damit
 * gehört die Kopie wirklich dem Mitglied: sie bleibt, auch wenn es das Haus
 * verlässt (das eigentliche Patienten-Wolke-Versprechen, Card 10.7).
 *
 * VORHER (1226b, mit A6b kaputt): Der Sender holte vom Server zwei Upload-URLs
 * (Haus-Kopie + Patient-Kopie in der Haus-Wolke), lud beide hoch und commit-tete
 * über den Server. A6b (524cs) hat diese Endpunkte (/space-cloud-file/cross-
 * owner/upload-urls + /commit) entfernt → 404, Feature kaputt. Der Empfang lief
 * ebenso über einen Server-Download-Descriptor (jetzt tot).
 *
 * JETZT (548l): Reines P2P über denselben opaken `space_sync_enc`-Envelope wie
 * die Haus-Wolke-Synchronisation (Olm 1:1, der Server sieht nur `space_id`
 * + Ciphertext). Der Sender und der Empfänger sind beide Haus-Mitglieder, teilen
 * also den Haus-Sync-Kanal.
 *
 *   Sender (Haus-Gerät)                     Empfänger (Mitglied)
 *   ─────────────────────                    ────────────────────
 *   PWCv1-verschlüsseln (encryptForRecipient — nur der Empfänger entschlüsselt)
 *   in lokale Outbox legen ───── offer ────▶ eigene Wolke vorhanden?
 *                              ◀── accept ── ja  → annehmen
 *                              ◀── reject ── nein → 'no_cloud' (ehrliche Meldung)
 *   Chunks streamen ─────────── chunk(s) ──▶ wieder zusammensetzen
 *                              ◀──── ack ─── in eigene Wolke laden + Index-Eintrag
 *   Outbox-Eintrag löschen                   (storeIncomingCrossOwnerFile)
 *
 * EISERNE REGEL erfüllt:
 *  - Kein Byte über den Server: die Datei reist als Chunks im E2E-Envelope.
 *  - Kein Server-Puffer: ist der Empfänger offline, hält der SENDER die Sendung
 *    LOKAL in der Outbox (localStorage), bis beide mal zusammen online sind. Die
 *    Zustellung wird beim Online-Gehen des Empfängers erneut versucht
 *    (flushCrossOwnerOutbox; the occasions: startCrossOwnerResends below).
 *  - Kein 404-Knopf / kein „kommt später": Hat der Empfänger keine eigene Wolke,
 *    bleibt der Auftrag als 'no_cloud' in der Outbox und der Absender sieht
 *    „noch nicht zustellbar" (Aras 524bq).
 *
 * Der Lösch-Antrag (548f) ist davon getrennt und bleibt am Haus-Index (DSGVO-
 * Bitte ans Absender-Haus, SEINE Kopie zu löschen) — siehe space-cloud-api.ts.
 */

import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadIdentity } from '@/app/auth/identity';
import { encryptForRecipient, encryptStringForRecipient, decryptFromSender, decryptStringFromSender, isPwcv1Blob } from '@/app/lib/cross-owner-crypto';
import { storeIncomingCrossOwnerFile, hasOwnCloudInbox } from '@/app/lib/cloud-api';
import { localKey, readLocal } from "@/app/lib/local-store";
import { isSpaceMemberDevice, isRemovedFromSpace } from '@/app/lib/space-member-gate';
import { subscribeSpacesChanged } from '@/app/lib/spaces-events';
import { setHouseMemberWatch, houseMemberWatchChanged } from '@/app/lib/house-member-watch';
import { getOpeningKey, getOwnSealingKey } from '@/app/lib/device-seal-key';
import { hausIdentity, hausDeviceId } from '@/app/lib/identities/haus-identity';
import { actCard, cardsReady, queryCard, queryCardOr, whenCards, CoreCard } from '@/app/lib/core/app-core';
import { definePot, registerSyncPot, syncRemove, syncUpsert } from '@/app/lib/sync-engine';
import { loadSpaceFilePlain, spaceFileIn } from '@/app/lib/space-cloud-api';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { xoCarriedAnswer, xoCarriedGate, xoChunksWhole, xoFileCheck, xoFiled, xoFinalAnswer, xoIncomingGate, xoReplyRoute, xoReseal, xoShares, xoTransferFrom } from '@/app/lib/cross-owner-receive-rules';
import { onIdentityTokenArrived } from '@/app/lib/identities/inbox-identities';
import { xoBytesWay, xoCarryDone, xoCarryMay, xoCarryReceipt, xoCarryRetryMs, xoChunkLast, xoFlushCarries, xoFlushTakes, xoHoldsBytes, xoMayAttempt, xoRebuiltFits, xoReplySettles, xoReplyVerdict, xoResendGapMs, xoTravels } from '@/app/lib/cross-owner-send-rules';

// ── Parameter ────────────────────────────────────────────────────────────────
//
// 3835cb: die Grenzen, die drei Speicher und die Entscheidungen liegen im Kern
// (`core/src/cards/cloud/cross_owner_outbox.rs`, Karte 10 10.51): höchstens 50
// wartende Kopien, ohne Frist (6575); 100 MiB je Datei; je Absender-Gerät 50 Dateien und
// 500 MiB in 24 h, 2 Empfänge gleichzeitig (3 insgesamt); Chunks zu 256 KiB;
// die letzten 500 Zustellungen für einen idempotenten Empfang. Diese Datei
// fragt ihn und behält, was beim Web bleibt: den Geräte-Kanal, die Zeitgeber,
// die Bytes, den IndexedDB-Blob-Speicher und das Hochladen in die Wolke.

const OUTBOX_KEY = localKey("aregoland_cross_owner_outbox", {
  stays: "transport",
  why: "Der Absender hält die Datei-Sendung an ein Mitglied, bis beide online sind.",
});
const QUOTA_KEY = localKey("aregoland_cross_owner_quota", {
  stays: "transport",
  why: "Empfangs-Kontingent je Absender-Gerät für Datei-Kopien aus einem Haus, rollend über 24 Stunden.",
});
/** Bereits abgelegte Zustellungen (deliveryId) — für idempotenten Empfang:
 *  geht das `ack` verloren, bietet der Sender erneut an; der Empfänger
 *  bestätigt dann sofort wieder, OHNE die Datei ein zweites Mal abzulegen. */
const RECEIVED_KEY = localKey("aregoland_cross_owner_received", {
  stays: "transport",
  why: "Liste schon abgelegter Zustellungen für einen idempotenten Empfang.",
});
// The core names the keys itself (3835cb); declared here for the door list.
void OUTBOX_KEY;
void QUOTA_KEY;
void RECEIVED_KEY;
const OUTBOX_CHANGED_EVENT = 'aregoland-cross-owner-outbox-changed';

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { crossOwnerOutbox: q });
/** A `null` in the stored outbox made the web code throw a `TypeError`; the core refuses the same. */
function act<T>(a: Record<string, unknown>): T {
  try {
    return actCard<T>(CoreCard.Cloud, { crossOwnerOutbox: a });
  } catch (err) {
    if (String((err as Error)?.message ?? err).includes('TypeError')) throw new TypeError('Cannot read properties of null (a stored cross-owner copy)');
    throw err;
  }
}

// ── Drahtformat ──────────────────────────────────────────────────────────────

interface DeliveryBase {
  kind: 'cross-owner-delivery';
  space_id: string;   // Herkunfts-Haus — Envelope-Routing/Enforcement
  deliveryId: string;
}
interface OfferMsg extends DeliveryBase {
  op: 'offer';
  sourceSpaceFileId: string;
  encName: string;            // PWCv1 (enc:pw1:…) — nur der Empfänger liest ihn
  encSourceSpaceName: string; // PWCv1 — Herkunfts-Haus-Name
  mimeType: string;
  plaintextSize: number;
  totalBytes: number;         // Größe des PWCv1-Blobs
}
interface AcceptMsg extends DeliveryBase { op: 'accept' }
/** 2949: 'quota' / 'too_large' sind neu; ein älterer Absender
 *  behandelt jeden Grund außer 'no_cloud' als vorübergehend (erneuter Versuch). */
interface RejectMsg extends DeliveryBase { op: 'reject'; reason: 'no_cloud' | 'error' | 'quota' | 'too_large' }
interface ChunkMsg extends DeliveryBase { op: 'chunk'; seq: number; data: string; last: boolean }
interface AckMsg extends DeliveryBase { op: 'ack' }
interface FailMsg extends DeliveryBase { op: 'fail'; error: string }
interface CancelMsg extends DeliveryBase { op: 'cancel' }

export type CrossOwnerDeliveryMessage =
  | OfferMsg | AcceptMsg | RejectMsg | ChunkMsg | AckMsg | FailMsg | CancelMsg;

/** Its kind and a delivery id — the wire form, read at once by the inbox
 *  (before the cards module may stand); the core reads it alike for a
 *  carried copy (5987c, `cross_owner_receive.rs` `is_delivery`). */
export function isCrossOwnerDeliveryMessage(payload: unknown): payload is CrossOwnerDeliveryMessage {
  return (
    !!payload &&
    typeof payload === 'object' &&
    (payload as { kind?: unknown }).kind === 'cross-owner-delivery' &&
    typeof (payload as { deliveryId?: unknown }).deliveryId === 'string'
  );
}

// ── base64-Helfer (wie space-cloud-relay.ts) ─────────────────────────────────

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
function decodeBase64(data: string): Uint8Array {
  const bin = atob(data);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

// ── Pro-Ziel serialisierter Versand ──────────────────────────────────────────
//
// Olm ist zustandsbehaftet: zwei gleichzeitige `encryptSpaceSync` auf
// DERSELBEN Session zerstören die Reihenfolge. Jede Nachricht an ein Ziel läuft
// daher durch eine pro-Ziel serialisierte Kette (wie space-cloud-relay.ts).

const sendChains = new Map<string, Promise<void>>();
function enqueueSend(target: string, msg: CrossOwnerDeliveryMessage, still = false): Promise<void> {
  const prev = sendChains.get(target) ?? Promise.resolve();
  // 1221: KEINE Auffächerung auf die Geschwister des Ziels — eine Zustellung
  // geht an genau ein Gerät, und der Empfänger quittiert sie. Aufgefächert
  // quittierten mehrere Geräte dieselbe Sendung.
  const next = prev.then(() => sendSpaceSync(target, msg, { noFanout: true, ...(still ? { still: true } : {}) })).then(() => {}, () => {});
  sendChains.set(target, next);
  void next.then(() => { if (sendChains.get(target) === next) sendChains.delete(target); });
  return next;
}
function send(target: string, msg: CrossOwnerDeliveryMessage, still = false): void { void enqueueSend(target, msg, still); }
async function sendSeq(target: string, msg: CrossOwnerDeliveryMessage): Promise<void> { await enqueueSend(target, msg); }

function myDeviceId(): string { return loadIdentity()?.deviceId ?? ''; }
/** 3764h: the id this device has in the house — its house identity's when it
 *  joined under its own profile (3301), else the page's. The house's roster,
 *  the offer's target and the seal of the copy all name that one. */
function myDeviceIdIn(spaceId: string): string { return hausDeviceId(spaceId) ?? myDeviceId(); }

// ── Outbox (localStorage-Metadaten + IndexedDB-Blob) ────────────────────────
//
// 2949 (D6): Bis hierher lag der ganze PWCv1-Blob base64 in EINEM
// localStorage-Wert, und das Schreib-Ergebnis wurde verworfen. Ab ~3,5 MB passte
// die Datei nicht mehr hinein — der Auftrag war still weg, die Oberfläche sagte
// trotzdem „wird zugestellt". Jetzt liegt der Blob roh in IndexedDB (für
// MB-Größen gedacht, wie pending-file-store.ts), in localStorage nur noch die
// kleinen Metadaten. Fehlt IndexedDB (Prüflauf, sehr alte WebView), bleibt der
// Blob wie bisher inline — dann aber mit geprüftem Schreib-Ergebnis. Landet der
// Auftrag nirgends, wirft `sendCrossOwnerCopy`, statt „queued" zu melden.

export interface CrossOwnerOutboxItem {
  /** 4350g: the folder of the house file (`sourceSpaceFileId`) — a sister device finds the file by it (the house index lists per folder). */
  sourceFolderId?: string;
  deliveryId: string;
  recipientDeviceId: string;
  recipientName: string;      // nur für die Absender-Anzeige
  spaceId: string;            // Herkunfts-Haus (Envelope-Routing)
  sourceSpaceFileId: string;
  encName: string;
  encSourceSpaceName: string;
  mimeType: string;
  plaintextSize: number;
  /** PWCv1-Blob, base64 — nur, wenn kein IndexedDB da war (und Bestand). */
  blobB64?: string;
  /** 2949: der Blob liegt in IndexedDB unter `deliveryId`. */
  blobInIdb?: boolean;
  totalBytes: number;
  queuedAt: number;
  /** 'pending' = wartet auf Online-Fenster; 'no_cloud' = Empfänger hat noch
   *  keine eigene Wolke (zustellbar, sobald er eine einrichtet). */
  status: 'pending' | 'no_cloud';
}

const BLOB_DB_NAME = 'aregoland-cross-owner-outbox';
const BLOB_DB_VERSION = 1;
const BLOB_STORE = 'blobs';

function openBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no_indexeddb')); return; }
    const req = indexedDB.open(BLOB_DB_NAME, BLOB_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Eine Transaktion, danach die Verbindung schließen (eine offene Verbindung
 *  blockierte das Löschen der Datenbank beim Konto-Löschen). */
async function withBlobStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest | null,
): Promise<T | undefined> {
  const db = await openBlobDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(BLOB_STORE, mode);
      const req = run(tx.objectStore(BLOB_STORE));
      tx.oncomplete = () => resolve(req ? (req.result as T) : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** `true` = der Blob liegt in IndexedDB. `false` = kein IndexedDB / abgelehnt. */
async function putOutboxBlob(deliveryId: string, bytes: Uint8Array): Promise<boolean> {
  try {
    await withBlobStore('readwrite', (st) => st.put(bytes, deliveryId));
    return true;
  } catch {
    return false;
  }
}
async function getOutboxBlob(deliveryId: string): Promise<Uint8Array | null> {
  try {
    const v = await withBlobStore<unknown>('readonly', (st) => st.get(deliveryId));
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    return null;
  } catch {
    return null;
  }
}
async function deleteOutboxBlob(deliveryId: string): Promise<void> {
  try { await withBlobStore('readwrite', (st) => st.delete(deliveryId)); } catch { /* nichts da */ }
}

function loadOutbox(): CrossOwnerOutboxItem[] {
  // Through the shelf: a refused write laid on it still counts as queued
  // (else the outbox would report a queued copy as gone).
  return JSON.parse(ask<string>({ q: 'outbox' }));
}
function outboxChanged(): void {
  try { window.dispatchEvent(new Event(OUTBOX_CHANGED_EVENT)); } catch { /* SSR */ }
}
/** The copies whose recipient the house removed (tombstone): its device drops
 *  the offer silently, no answer ever comes. */
function removedRecipients(): string[] {
  return loadOutbox().filter((i) => isRemovedFromSpace(i.spaceId, i.recipientDeviceId)).map((i) => i.deliveryId);
}
/** What copies that left the outbox unsent leave behind: bytes, the carry, the entry on the own devices. */
function dropExpiredBlobs(expired: CrossOwnerOutboxItem[]): void {
  if (expired.length === 0) return;
  console.warn(`[Cross-Owner-548l] ${expired.length} Auftrag/Aufträge aus der Outbox entfernt (Empfänger nicht mehr im Haus).`);
  for (const it of expired) {
    if (it.blobInIdb) void deleteOutboxBlob(it.deliveryId);
    dropCopyCarry(it); // 4896: and off my Nest
    if (copyTravels(it)) syncRemove(POT_OUTBOX, it.deliveryId);
  }
}
/**
 * 6575: a house cleared from this device (`purgeSpaceData`: left, closed,
 * removed) takes the copies it still sends along — no member takes one from a
 * sender outside the house, and no age ends them. Answers how many went.
 */
export async function dropCopiesOfSpace(spaceId: string): Promise<number> {
  if (!spaceId) return 0;
  if (!cardsReady()) await whenCards();
  const leaving = loadOutbox().filter((i) => i.spaceId === spaceId);
  for (const i of leaving) removeOutbox(i.deliveryId);
  if (leaving.length) houseMemberWatchChanged();
  return leaving.length;
}
/** Aufträge, die nie mehr zugestellt werden, aus der Outbox nehmen (samt Blob). */
function dropExpiredOutbox(): void {
  dropExpiredBlobs(crossOwnerRules.expire(removedRecipients()));
}
function enqueueOutbox(item: CrossOwnerOutboxItem, removed: string[]): { ok: boolean; full: boolean; expired: CrossOwnerOutboxItem[] } {
  const done = act<{ ok: boolean; full: boolean; expired: string }>({ op: 'enqueue', item: JSON.stringify(item), removed });
  const expired = JSON.parse(done.expired) as CrossOwnerOutboxItem[];
  if (expired.length) outboxChanged();
  if (!done.full) outboxChanged();
  if (done.ok) { restartGaps(); armResend(); }
  return { ok: done.ok, full: done.full, expired };
}
/** `false` = Outbox voll oder der Auftrag ließ sich nicht ablegen. */
function upsertOutbox(item: CrossOwnerOutboxItem): boolean {
  const done = enqueueOutbox(item, removedRecipients());
  dropExpiredBlobs(done.expired);
  if (done.full) {
    console.warn(`[Cross-Owner-548l] Outbox voll — neuer Auftrag an ${item.recipientDeviceId} abgewiesen.`);
    return false;
  }
  // 2802i: the recipient may be no contact — name it with its house, so its
  // presence wakes the flush below.
  if (done.ok) houseMemberWatchChanged();
  return done.ok;
}
function removeOutbox(deliveryId: string): void {
  const it = crossOwnerRules.remove(deliveryId);
  if (it?.blobInIdb) void deleteOutboxBlob(deliveryId);
  if (it) dropCopyCarry(it); // 4896: and off my Nest
  // 4350g: a copy taken (or ended) here is off the own devices too.
  if (it && copyTravels(it)) syncRemove(POT_OUTBOX, deliveryId);
}
function setOutboxStatus(deliveryId: string, status: CrossOwnerOutboxItem['status']): void {
  crossOwnerRules.setStatus(deliveryId, status);
}
async function loadOutboxBytes(item: CrossOwnerOutboxItem): Promise<Uint8Array | null> {
  if (item.blobInIdb) return getOutboxBlob(item.deliveryId);
  if (typeof item.blobB64 === 'string' && item.blobB64) {
    try { return decodeBase64(item.blobB64); } catch { return null; }
  }
  return null;
}

// ── 4350g: the outbox entry travels to the own devices ──────────────────────
//
// The send box rule (Aras 4220cr): any own device may deliver what one of them
// parked. The entry goes to the own devices WITHOUT its bytes (the sealed copy
// can be up to 100 MiB; pot `cross_owner_outbox`); a sister device that holds
// no bytes rebuilds the copy from the house-cloud file the entry names
// (`sourceSpaceFileId` in `sourceFolderId`) and seals it for the member itself
// — the same plaintext, the same delivery id, so the member's idempotent
// receive (`aregoland_cross_owner_received`) takes it once. Two devices offering
// at once are kept apart by the member: a running transfer belongs to the one
// who began it. A house this device is in under a further identity (a profile)
// keeps its copies on this device (its keys live here only).

const POT_OUTBOX = definePot<CrossOwnerOutboxItem>('cross_owner_outbox');

/** May this parked copy travel to the own devices? Not one of a house joined as a further identity. */
function copyTravels(item: CrossOwnerOutboxItem): boolean {
  return xoTravels({ spaceId: item.spaceId ?? '', me: myDeviceId(), meIn: item.spaceId ? myDeviceIdIn(item.spaceId) : '' });
}

/** The travelling form: the entry without its bytes (a sister rebuilds them). */
export function travellingCopy(item: CrossOwnerOutboxItem): CrossOwnerOutboxItem {
  const { blobB64: _b, blobInIdb: _i, ...rest } = item;
  void _b; void _i;
  return rest as CrossOwnerOutboxItem;
}

let potWired = false;

/** 4350g: the outbox's pot at the device sync. Idempotent; called once at app start. */
export function initCrossOwnerOutboxSync(): void {
  if (potWired) return;
  potWired = true;
  registerSyncPot<CrossOwnerOutboxItem>({
    pot: POT_OUTBOX,
    idOf: (i) => i.deliveryId,
    updatedAtOf: (i) => (Number.isFinite(i.queuedAt) ? new Date(i.queuedAt).toISOString() : ''),
    readState: () => loadOutbox().filter(copyTravels).map(travellingCopy),
    applyUpsert: (i) => {
      if (!i?.deliveryId || loadOutbox().some((x) => x.deliveryId === i.deliveryId)) return false;
      const done = enqueueOutbox(travellingCopy(i), removedRecipients());
      dropExpiredBlobs(done.expired);
      if (done.ok) { askForHouseFile(i); houseMemberWatchChanged(); void flushCrossOwnerOutbox(i.recipientDeviceId).catch(() => {}); }
      return done.ok;
    },
    applyRemove: (id) => {
      const it = crossOwnerRules.remove(id);
      if (it?.blobInIdb) void deleteOutboxBlob(id);
      if (it) dropCopyCarry(it);
      return !!it;
    },
  });
  // 4896: a carried order gone (my Nest delivered the copy) — the copy leaves the outbox.
  try {
    void import('@/app/lib/delivery-queue').then((q) => {
      window.addEventListener(q.DELIVERY_QUEUE_CHANGED, () => { void settleCarriedCopies().catch(() => 0); });
    });
  } catch { /* SSR */ }
}

/**
 * 4350g: the sealed copy rebuilt on a device that holds no bytes for it (a
 * sister device): the house-cloud file the entry names, sealed again for the
 * member. `null` when it cannot be rebuilt here (no folder named — an entry from
 * before 4350g —, the file gone or not readable on this device, the member's
 * key not learned): the entry stays for its author.
 * 6575: the file's record lies here only when this device was on while the
 * first one wrote it, so a device handed a waiting copy asks for it at once —
 * the first one is usually still on then — and again when a rebuild fails.
 */
export async function rebuildCopyBytes(item: CrossOwnerOutboxItem): Promise<Uint8Array | null> {
  if (!item.sourceFolderId || !item.sourceSpaceFileId || !item.spaceId) return null;
  try {
    const file = spaceFileIn(item.spaceId, item.sourceFolderId, item.sourceSpaceFileId);
    if (!file) { askForHouseFile(item); return null; }
    const plain = await (await loadSpaceFilePlain(item.spaceId, file)).arrayBuffer();
    if (plain.byteLength !== item.plaintextSize) return null;
    const blob = await encryptForRecipient(item.recipientDeviceId, await memberKey(item), plain);
    return new Uint8Array(await blob.arrayBuffer());
  } catch (err) {
    askForHouseFile(item);
    console.warn(`[Cross-Owner-4350g] Kopie ${item.deliveryId} lässt sich hier nicht neu bauen`, err);
    return null;
  }
}

/** The member's identity key: learned, else the self-certifying one of the house roster (a member is often no contact, and a further device learns only its own). */
async function memberKey(item: CrossOwnerOutboxItem): Promise<JsonWebKey> {
  const learned = await lookupRecipientPublicKey(item.recipientDeviceId).catch(() => null);
  if (learned) return learned.public_key_jwk;
  const { loadSpaces } = await import('@/app/lib/spaces-domain');
  const { rosterDeviceKey } = await import('@/app/lib/space-leave-sync');
  const jwk = await rosterDeviceKey(loadSpaces().find((sp) => sp.id === item.spaceId) ?? null, item.recipientDeviceId);
  if (!jwk) throw new Error('cross_owner_recipient_key_not_learned');
  return jwk;
}

const ASK_GAP_MS = 60_000;
const askedHouse = new Map<string, number>();

/** Asks the house for the index and the folder keys a rebuild needs, at most once a minute per house; it wakes nobody. */
function askForHouseFile(item: CrossOwnerOutboxItem): void {
  const now = Date.now();
  if (!item.spaceId || now - (askedHouse.get(item.spaceId) ?? 0) < ASK_GAP_MS) return;
  askedHouse.set(item.spaceId, now);
  void Promise.all([import('@/app/lib/space-cloud-index-sync'), import('@/app/lib/space-cloud-folder-key-sync')])
    .then(([index, keys]) => { index.requestSpaceCloudIndex(item.spaceId, { still: true }); return keys.requestSpaceCloudFolderKeys(item.spaceId, [], { still: true }); })
    .catch(() => {});
}

/** At the login: a waiting copy of an own device whose house file is not known here — asked while that device may still be on. */
async function askForMissingHouseFiles(): Promise<void> {
  if (!cardsReady()) await whenCards();
  for (const i of loadOutbox()) {
    if (i.sourceFolderId && i.sourceSpaceFileId && !xoHoldsBytes(i) && !spaceFileIn(i.spaceId, i.sourceFolderId, i.sourceSpaceFileId)) askForHouseFile(i);
  }
}

// ── 4896: my Nest carries the copy ──────────────────────────────────────────
//
// The send box rule (Aras 4220cr; ceo 4355d: every kind but calls waits in the
// send box, and the Nest is just another device): while all my devices are
// off, my Nest delivers the copy. The device that parked it (it holds the
// sealed bytes) lays ONE order of family `relay` in the travelling pot
// `delivery_order` for the member's device, receipt `xo:<deliveryId>`, whose
// carry has a BODY (4354f): the sealed copy goes up to my Nest sealed at rest
// once more (the hidden transit folder, `nest-transit.ts`, under the order's
// id), and the carried packet — sealed to the member's device, signed by this
// one — holds the offer and the one object key. My Nest streams the body over
// the contact line (`daemon/nest/nest-carrier.js`, `deliverCarry`); the member
// files it through the same receive as a live offer
// ({@link takeCarriedCrossOwnerCopy}), kept once by its delivery id.
//
//  - The member is often no contact: the key the carry is sealed to comes from
//    the house roster (`rosterDeviceKey`, self-certifying), never `deviceKeyOf`.
//  - The member holds no card of my Nest (cards travel only between contacts),
//    so the order carries a DOOR (`buildNestDoor`): my Nest's id, key and line
//    key, sealed to the member's device and signed by mine. My Nest hands it on
//    with its knock; the member's device opens the line under that key only
//    when my device is a member of the house in ITS roster, and takes over it
//    only this copy from me.
//  - The member's receipt (`nest_carry_ack`) makes my Nest remove the order,
//    and the removal reaches every own device: an own device that sees the
//    order gone while the copy still waits here takes the copy out of the
//    outbox — delivered ({@link settleCarriedCopies}).
//  - 'no_cloud' (the member has no own cloud): the member's device refuses the
//    carry so; my Nest ends its tries for that order (nest-carrier.js), and the
//    copy stays in the outbox with my devices' next live offer answered as today.
//  - NOT carried: a copy of a house joined as a further identity (its entries
//    stay on this device, 3301), and a copy for a member device that is a
//    further identity of its person — its device answers no knock for it (the
//    line would run as the person's main identity and link the profile).

/** 4896: the tag of the carried packet (`nest-carry-receive.ts` COPY_CARRY_TAG). */
export const COPY_CARRY_TAG = 'space_file_copy';
const COPY_ORDER_POT = 'delivery_order';

/** The receipt of the order that carries this copy (5987b: the core's). */
export function copyCarryReceipt(deliveryId: string): string {
  return xoCarryReceipt(deliveryId);
}

/** Bytes of a carry this run put up once already (per order id) — not listed again. */
const bodyPut = new Set<string>();
/** Test seam: the last background put of a carried copy's bytes. */
export let lastCopyPut: Promise<boolean> = Promise.resolve(false);

/**
 * Lays the carried order of one parked copy — `true` when it stands (now or
 * already). Nothing without a Nest of mine with a line key, for a copy that
 * does not travel, without the member's key in the roster, or when the copy
 * left the outbox meanwhile.
 */
export async function carryCopyForOwnNest(item: CrossOwnerOutboxItem, bytes: Uint8Array): Promise<boolean> {
  const me = loadIdentity();
  const target = item.recipientDeviceId;
  if (!xoCarryMay({ travels: copyTravels(item), status: item.status, target: target ?? '', me: me?.deviceId ?? '' }) || !me) return false;
  const { getOwnNestCard } = await import('@/app/lib/nest/nest-card');
  if (!cardsReady()) await whenCards(); // 4459g: the own card is read by the core
  const own = getOwnNestCard();
  if (!own?.nestId || !own.line?.key) return false;
  const queue = await import('@/app/lib/delivery-queue');
  const receipt = copyCarryReceipt(item.deliveryId);
  const had = queue.loadOrders(target).find((o) => o.receipt === receipt);
  if (had?.carry) { await putCopyBody(had.id, bytes).catch(() => false); return true; }
  const { tombstonedAt } = await import('@/app/lib/device-sync-tombstones');
  if (!had && xoCarryDone({ recipient: target, hasOrder: false, tombstonedAt: tombstonedAt(COPY_ORDER_POT, queue.orderId(target, receipt)) })) return false; // my Nest delivered it already
  const { loadSpaces } = await import('@/app/lib/spaces-domain');
  const { rosterDeviceKey } = await import('@/app/lib/space-leave-sync');
  const jwk = await rosterDeviceKey(loadSpaces().find((sp) => sp.id === item.spaceId) ?? null, target);
  if (!jwk) { console.warn(`[Cross-Owner-4896] Kopie ${item.deliveryId}: kein Schlüssel des Mitglieds im Haus — mein Nest trägt sie nicht.`); return false; }
  const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
  const rest = await getNestByteTransport().restKeysOfNest(own.nestId);
  if (!rest) return false;
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' });
  const { sha256HexOfBlob } = await import('@/app/lib/sha256-stream');
  const crypt = await import('@/app/lib/nest/nest-rest-crypto');
  const sha = await sha256HexOfBlob(blob);
  const sealedBody = await crypt.nestRestSealedDigest(rest.keys, sha, blob);
  const addr = await crypt.nestRestAddress(rest.keys, sha);
  const keyRaw = await crypt.nestRestObjectKeyRaw(rest.keys, sha);
  let key = '';
  for (let i = 0; i < keyRaw.length; i++) key += String.fromCharCode(keyRaw[i]);
  keyRaw.fill(0);
  const payload = JSON.stringify({ offer: crossOwnerRules.offerMessage(item), body: sealedBody, rest: { key: btoa(key), size: blob.size, sha } });
  const { buildCarry, buildNestDoor } = await import('@/app/lib/nest/nest-carry-send');
  const door = await buildNestDoor({ target, targetJwk: jwk, space: item.spaceId });
  if (!door) return false;
  const { deriveRoomId } = await import('@/app/auth/share');
  const carry = await buildCarry({ roomId: deriveRoomId(me.deviceId, target), target, tag: COPY_CARRY_TAG, payload, targetJwk: jwk, body: { addr, ...sealedBody }, door });
  if (!carry) return false;
  // The copy may have left meanwhile (a live answer came during the sealing).
  if (!loadOutbox().some((i) => i.deliveryId === item.deliveryId)) return false;
  if (!had && !queue.enqueueOrder('relay', null, target, receipt, { source: 'space-file-copy', spaceId: item.spaceId, deliveryId: item.deliveryId })) return false;
  // 6575: no deadline — my Nest carries the copy until the member's device has it.
  // Never taken out again here when this fails: an order gone reads as delivered
  // on every own device ({@link settleCarriedCopies}) — it waits without a carry for the next round.
  if (!queue.attachCarry(target, [receipt], carry)) return false;
  // The bytes up in the background (the live try does not wait for them); once more a minute later when that failed.
  const o = queue.loadOrders(target).find((x) => x.receipt === receipt);
  if (o) {
    lastCopyPut = putCopyBody(o.id, bytes, blob, sha).catch(() => false).then((ok) => {
      if (!ok) setTimeout(() => { void putCopyBody(o.id, bytes, blob, sha).catch(() => false); }, xoCarryRetryMs());
      return ok;
    });
  }
  console.info(`[Cross-Owner-4896] Kopie ${item.deliveryId} hängt an meinem Nest.`);
  return true;
}

/** The sealed copy up to my Nest under the order's id — once per run, unless it is not there. */
async function putCopyBody(orderId: string, bytes: Uint8Array, blob?: Blob, sha?: string): Promise<boolean> {
  if (bodyPut.has(orderId)) return true;
  const { getOwnNestCard } = await import('@/app/lib/nest/nest-card');
  if (!cardsReady()) await whenCards(); // 4459g: the own card is read by the core
  const own = getOwnNestCard();
  if (!own?.nestId) return false;
  const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
  const t = getNestByteTransport();
  const rest = await t.restKeysOfNest(own.nestId);
  if (!rest) return false;
  const transit = await import('@/app/lib/nest/nest-transit');
  const there = await t.folderEntries(rest.url, transit.TRANSIT_FOLDER_ID).catch(() => null);
  if (there?.some((e) => e.path === orderId)) { bodyPut.add(orderId); return true; }
  const b = blob ?? new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' });
  const h = sha ?? await (await import('@/app/lib/sha256-stream')).sha256HexOfBlob(b);
  const ok = await transit.putCarriedBody(t, rest.url, { orderId, hash: h, mime: 'application/octet-stream', blob: b });
  if (ok) bodyPut.add(orderId);
  return ok;
}

/** 4896: the carried order of a copy that left the outbox (taken, ended, member gone) — off my Nest too. */
function dropCopyCarry(item: Pick<CrossOwnerOutboxItem, 'deliveryId' | 'recipientDeviceId'>): void {
  if (!item.recipientDeviceId) return;
  void import('@/app/lib/delivery-queue').then((queue) => {
    const receipt = copyCarryReceipt(item.deliveryId);
    if (queue.loadOrders(item.recipientDeviceId).some((o) => o.receipt === receipt)) queue.removeOrders(item.recipientDeviceId, [receipt]);
  }).catch(() => { /* the next round */ });
}

/**
 * 4896: copies my Nest delivered — their carried order is gone (the Nest took
 * it out on the member's receipt, and the removal reached this device) while
 * the copy still waits here: out of the outbox, as a live `ack` takes it.
 * Answers how many.
 */
export async function settleCarriedCopies(): Promise<number> {
  if (!cardsReady()) return 0;
  const queue = await import('@/app/lib/delivery-queue');
  const { tombstonedAt } = await import('@/app/lib/device-sync-tombstones');
  let n = 0;
  for (const item of loadOutbox()) {
    const receipt = copyCarryReceipt(item.deliveryId);
    const recipient = item.recipientDeviceId ?? '';
    const hasOrder = !!recipient && queue.loadOrders(recipient).some((o) => o.receipt === receipt);
    if (!xoCarryDone({ recipient, hasOrder, tombstonedAt: recipient && !hasOrder ? tombstonedAt(COPY_ORDER_POT, queue.orderId(recipient, receipt)) : 0 })) continue;
    console.info(`[Cross-Owner-4896] Kopie ${item.deliveryId} von meinem Nest zugestellt — aus der Outbox.`);
    removeOutbox(item.deliveryId);
    n++;
  }
  return n;
}

/** Offene Cross-Owner-Sendungen (für die Absender-Anzeige „noch nicht zustellbar");
 *  leer, solange der Kern noch lädt. */
export function listCrossOwnerOutbox(): CrossOwnerOutboxItem[] {
  return JSON.parse(queryCardOr<string, string>(CoreCard.Cloud, { crossOwnerOutbox: { q: 'outbox' } }, '[]'));
}

// 2802i: every recipient a copy still waits for stands on the presence watch
// list with its house as the reason — a member who is no contact was never
// watched, so its going online never flushed the copy. 3835cb: the outbox is
// the core's, so the list is named once the cards module stands (and asked
// again then, if a copy waits).
void whenCards().then(() => {
  setHouseMemberWatch('cross-owner-outbox', () => {
    const out: Record<string, string> = {};
    for (const i of loadOutbox()) if (i.recipientDeviceId && i.spaceId) out[i.recipientDeviceId] = i.spaceId;
    return out;
  });
  if (loadOutbox().length) houseMemberWatchChanged();
  // 6575: a member who left gets nothing more — the copy goes with the roster
  // change (here and off my Nest), not only when somebody comes online.
  subscribeSpacesChanged(() => { if (loadOutbox().length) dropExpiredOutbox(); });
});

// ─────────────────────────────────────────────────────────────────────────────
// SENDER-SEITE
// ─────────────────────────────────────────────────────────────────────────────

interface SenderTransfer {
  /** 2949: nur dieses Gerät darf auf die Sendung antworten (der Empfänger). */
  target: string;
  onReply: (msg: AcceptMsg | RejectMsg | AckMsg | FailMsg | CancelMsg) => void;
}
const senderTransfers = new Map<string, SenderTransfer>();
/** deliveryIds mit gerade laufendem Zustellversuch — verhindert Doppel-Sendung. */
const inFlight = new Set<string>();

export type DeliveryResult = 'sent' | 'queued_offline' | 'no_cloud';

/**
 * Eine Cross-Owner-Kopie an ein Mitglied schicken. Verschlüsselt den Klartext
 * PWCv1 für den Empfänger, legt den Auftrag in die lokale Outbox und versucht
 * sofort zuzustellen. Gelingt das nicht (Empfänger offline / noch keine eigene
 * Wolke), bleibt der Auftrag in der Outbox und wird später erneut versucht.
 *
 * 2949: Wirft statt still zu verlieren —
 *  - `cross_owner_file_too_large`: größer als 100 MiB (die Grenze des Kerns);
 *  - `cross_owner_outbox_full`: der Auftrag ließ sich nicht ablegen (Outbox voll
 *    oder Speicher lehnt ab). Dann ist NICHTS eingereiht, und die Oberfläche darf
 *    nicht „wird zugestellt" sagen.
 */
export async function sendCrossOwnerCopy(args: {
  recipientDeviceId: string;
  recipientName: string;
  recipientPublicKeyJwk: JsonWebKey;
  spaceId: string;
  spaceName: string;       // Herkunfts-Haus-Name (Klartext)
  /** Id der Haus-Datei, von der die Kopie stammt — die Lösch-Anfrage des
   *  Empfängers (548f) nennt genau diese Datei beim Haus. */
  sourceSpaceFileId: string;
  /** 4350g: the folder of that house file (a sister device rebuilds the copy from it). */
  sourceFolderId?: string;
  fileName: string;        // Klartext
  mimeType: string;
  plaintext: ArrayBuffer;
}): Promise<DeliveryResult> {
  if (!cardsReady()) await whenCards();
  if (!crossOwnerRules.fileFits(args.plaintext.byteLength)) throw new Error('cross_owner_file_too_large');
  const blob = await encryptForRecipient(args.recipientDeviceId, args.recipientPublicKeyJwk, args.plaintext);
  const blobBytes = new Uint8Array(await blob.arrayBuffer());
  // Name + Herkunfts-Haus-Name PWCv1 für den Empfänger verschlüsseln (er liest
  // sie unabhängig von einer Haus-Mitgliedschaft — Patienten-Wolke-Versprechen).
  const encName = await encryptStringForRecipient(args.recipientDeviceId, args.recipientPublicKeyJwk, args.fileName);
  const encSourceSpaceName = args.spaceName
    ? await encryptStringForRecipient(args.recipientDeviceId, args.recipientPublicKeyJwk, args.spaceName)
    : '';
  const deliveryId = crypto.randomUUID();
  const inIdb = await putOutboxBlob(deliveryId, blobBytes);
  const item: CrossOwnerOutboxItem = {
    deliveryId,
    recipientDeviceId: args.recipientDeviceId,
    recipientName: args.recipientName,
    spaceId: args.spaceId,
    sourceSpaceFileId: args.sourceSpaceFileId,
    ...(args.sourceFolderId ? { sourceFolderId: args.sourceFolderId } : {}),
    encName,
    encSourceSpaceName,
    mimeType: args.mimeType,
    plaintextSize: args.plaintext.byteLength,
    ...(inIdb ? { blobInIdb: true } : { blobB64: encodeBase64(blobBytes) }),
    totalBytes: blobBytes.length,
    queuedAt: Date.now(),
    status: 'pending',
  };
  if (!upsertOutbox(item)) {
    if (inIdb) await deleteOutboxBlob(deliveryId);
    throw new Error('cross_owner_outbox_full');
  }
  // 4350g: the parked copy (without its bytes) to the own devices.
  if (copyTravels(item)) syncUpsert(POT_OUTBOX, travellingCopy(item));
  // 4896: and to my Nest, which delivers it while all my devices are off.
  // Laid before the first try: this phone may go off right after.
  await carryCopyForOwnNest(item, blobBytes).catch(() => false);
  return attemptDelivery(item, blobBytes);
}

/** A try that is not the copy's first: it wakes nobody, and notes who gave no answer. */
interface Repeat { silent: Set<string> }

/** The offer and the member's answer to it — `null`: none came. */
async function offerCopy(item: CrossOwnerOutboxItem, repeat?: Repeat): Promise<AcceptMsg | RejectMsg | AckMsg | null> {
  const target = item.recipientDeviceId;
  const reply = await new Promise<AcceptMsg | RejectMsg | AckMsg | null>((resolve) => {
    let settled = false;
    const finish = (r: AcceptMsg | RejectMsg | AckMsg | null) => { if (!settled) { settled = true; resolve(r); } };
    senderTransfers.set(item.deliveryId, {
      target,
      onReply: (m) => { if (xoReplySettles('offer', m.op)) finish(m as AcceptMsg | RejectMsg | AckMsg); },
    });
    send(target, crossOwnerRules.offerMessage(item), !!repeat);
    setTimeout(() => finish(null), crossOwnerRules.timing().offerWaitMs);
  });
  if (!reply) repeat?.silent.add(target);
  return reply;
}

/** Einen Outbox-Auftrag (erneut) zuzustellen versuchen. Mutiert die Outbox je
 *  nach Ausgang (entfernen bei Erfolg, Status setzen bei „keine Wolke"). */
async function attemptDelivery(item: CrossOwnerOutboxItem, knownBytes?: Uint8Array, repeat?: Repeat): Promise<DeliveryResult> {
  if (!cardsReady()) await whenCards();
  const target = item.recipientDeviceId;
  if (!xoMayAttempt({ target: target ?? '', me: myDeviceId(), meIn: myDeviceIdIn(item.spaceId), running: inFlight.has(item.deliveryId) })) return 'queued_offline';
  inFlight.add(item.deliveryId);
  try {
    // Die Bytes VOR dem Angebot holen — nichts anbieten, was nicht mehr da ist.
    const own = knownBytes ?? await loadOutboxBytes(item);
    // 4350g: an entry that came from an own device holds no bytes here — rebuild
    // them from the house file; when that is not possible here, it stays for its
    // author (never removed for it: that would end it on every own device).
    let bytes = own;
    if (xoBytesWay({ own: !!own, holds: xoHoldsBytes(item) }) === 'rebuild') {
      // 6575: the file comes out of the house cloud only once the member is
      // there — repeats go on for as long as the copy waits.
      const there = await offerCopy(item, repeat);
      const seen = xoReplyVerdict('offer', there);
      if (seen.next === 'done') return settleOutbox(item.deliveryId, seen);
      send(target, crossOwnerRules.reply(item.spaceId, item.deliveryId, 'cancel'));
      const rebuilt = await rebuildCopyBytes(item);
      if (!rebuilt) return 'queued_offline';
      if (!xoRebuiltFits(rebuilt.length, item.totalBytes)) {
        console.warn(`[Cross-Owner-4350g] neu gebaute Kopie ${item.deliveryId} hat ${rebuilt.length} statt ${item.totalBytes} Bytes — bleibt für ihr Ursprungsgerät.`);
        return 'queued_offline';
      }
      bytes = rebuilt;
    }
    if (!bytes) {
      console.warn(`[Cross-Owner-548l] Auftrag ${item.deliveryId} an ${target}: Datei-Inhalt nicht mehr lesbar — aus der Outbox entfernt.`);
      removeOutbox(item.deliveryId);
      throw new Error('cross_owner_outbox_blob_missing');
    }
    // 1) Angebot → auf accept/reject warten. `ack` als Antwort aufs Angebot
    //    heißt „schon zugestellt" (verlorenes ack beim letzten Mal, idempotenter
    //    Empfang) → Auftrag fertig, keine erneute Übertragung.
    const reply = await offerCopy(item, repeat);
    // 5987b: what the answer comes to is the core's — none (offline) or a
    // passing refusal keeps the copy, an `ack` (stored already) ends it, no
    // own cloud marks it; an accept streams the chunks.
    const offered = xoReplyVerdict('offer', reply);
    if (offered.next === 'done') return settleOutbox(item.deliveryId, offered);
    // 2) Chunks streamen.
    const plan = crossOwnerRules.plan(bytes.length);
    const totalChunks = plan.chunks;
    const ackPromise = new Promise<AckMsg | FailMsg | CancelMsg | null>((resolve) => {
      let settled = false;
      const finish = (r: AckMsg | FailMsg | CancelMsg | null) => { if (!settled) { settled = true; resolve(r); } };
      senderTransfers.set(item.deliveryId, {
        target,
        onReply: (m) => { if (xoReplySettles('stream', m.op)) finish(m as AckMsg | FailMsg | CancelMsg); },
      });
      setTimeout(() => finish(null), plan.ackWaitMs);
    });
    for (let seq = 0; seq < totalChunks; seq++) {
      const start = seq * plan.chunkSize;
      const slice = bytes.subarray(start, Math.min(start + plan.chunkSize, bytes.length));
      await sendSeq(target, {
        ...crossOwnerRules.chunkHead(item.spaceId, item.deliveryId, seq),
        data: encodeBase64(slice), last: xoChunkLast(seq, totalChunks),
      });
    }
    // 3) Auf Bestätigung warten.
    return settleOutbox(item.deliveryId, xoReplyVerdict('stream', await ackPromise));
  } finally {
    senderTransfers.delete(item.deliveryId);
    inFlight.delete(item.deliveryId);
  }
}

/** A try's end as the core judged it: the parked copy leaves, is marked „no own cloud“, or stays. */
function settleOutbox(deliveryId: string, v: { result: DeliveryResult | null; outbox: 'remove' | 'noCloud' | 'keep' }): DeliveryResult {
  if (v.outbox === 'remove') removeOutbox(deliveryId);
  else if (v.outbox === 'noCloud') setOutboxStatus(deliveryId, 'no_cloud');
  return v.result ?? 'queued_offline';
}

/**
 * Offers the waiting copies again — to `onlineDeviceId` alone, or to every
 * recipient. A recipient that leaves one offer unanswered is not there: its
 * further copies wait for the next run (6575). `carries: false` leaves the
 * own Nest's part out (it reads every copy's bytes).
 */
export async function flushCrossOwnerOutbox(onlineDeviceId?: string, opts: { carries?: boolean } = {}): Promise<void> {
  if (!cardsReady()) await whenCards();
  dropExpiredOutbox();
  await settleCarriedCopies().catch(() => 0);
  // 4896: a copy whose bytes lie here and that my Nest does not carry yet (no
  // Nest card at the time, the member's key learned since) gets its carry now.
  if (opts.carries !== false && xoFlushCarries(onlineDeviceId)) {
    for (const item of loadOutbox()) {
      if (!xoHoldsBytes(item)) continue;
      const bytes = await loadOutboxBytes(item);
      if (bytes) await carryCopyForOwnNest(item, bytes).catch(() => false);
    }
  }
  const items = loadOutbox().filter((i) => xoFlushTakes(i.recipientDeviceId ?? '', onlineDeviceId));
  const repeat: Repeat = { silent: new Set() };
  for (const item of items) {
    if (inFlight.has(item.deliveryId) || repeat.silent.has(item.recipientDeviceId)) continue;
    try { await attemptDelivery(item, undefined, repeat); } catch { /* nächster Versuch beim nächsten Online-Fenster */ }
  }
}

// ── 6575: when a waiting copy is offered again ──────────────────────────────
//
// The server says that a house member is there only while that member has the
// house open itself, and only as the answer to a question of ours (1377f). So
// a member who came back later was never noticed, and its copies waited for
// good (P421). Now the sender asks by itself: at the line's login, in growing
// gaps while a copy waits (the core's `resendGapMs`), and at once when any
// house message of that member arrives ({@link noteHouseMemberHere}).

let resendOn = false;
let resendTries = 0;
let resendTimer: ReturnType<typeof setTimeout> | null = null;
let resendRun: Promise<void> | null = null;
let tokenWired = false;
let carriesLaid = false;

function restartGaps(): void {
  resendTries = 0;
  if (resendTimer) clearTimeout(resendTimer);
  resendTimer = null;
}

/** The next run, when a copy waits and none is set. */
function armResend(): void {
  if (!resendOn || resendTimer || resendRun || !cardsReady() || !loadOutbox().length) return;
  resendTimer = setTimeout(() => { resendTimer = null; runResend(false); }, xoResendGapMs(resendTries++));
}

function runResend(carries: boolean): void {
  if (resendRun) return;
  resendRun = flushCrossOwnerOutbox(undefined, { carries }).catch(() => {}).then(() => { resendRun = null; armResend(); });
}

/** At the inbox line's login: every waiting copy now, then again and again. */
export function startCrossOwnerResends(): void {
  resendOn = true;
  restartGaps();
  if (!tokenWired) {
    tokenWired = true;
    // A house joined under a profile sends with that profile's token, which comes after the login.
    onIdentityTokenArrived((id) => {
      if (resendOn && cardsReady() && loadOutbox().some((i) => myDeviceIdIn(i.spaceId) === id)) {
        void (resendRun ?? Promise.resolve()).then(() => runResend(false));
      }
    });
  }
  void askForMissingHouseFiles();
  // The own Nest's part reads every copy's bytes: once per app start, not at every reconnect.
  runResend(!carriesLaid);
  carriesLaid = true;
}

export function stopCrossOwnerResends(): void {
  resendOn = false;
  restartGaps();
}

const HERE_GAP_MS = 30_000;
const lastHere = new Map<string, number>();

/** A house message of `memberDeviceId` just arrived: it is there — its waiting copies now, at most twice a minute. */
export function noteHouseMemberHere(memberDeviceId: string): void {
  const now = Date.now();
  if (!memberDeviceId || !cardsReady() || now - (lastHere.get(memberDeviceId) ?? 0) < HERE_GAP_MS) return;
  lastHere.set(memberDeviceId, now);
  if (loadOutbox().some((i) => i.recipientDeviceId === memberDeviceId)) void flushCrossOwnerOutbox(memberDeviceId).catch(() => {});
}

// ─────────────────────────────────────────────────────────────────────────────
// EMPFÄNGER-SEITE
// ─────────────────────────────────────────────────────────────────────────────

interface ReceiverTransfer {
  sender: string;
  spaceId: string;
  meta: OfferMsg;
  chunks: Map<number, Uint8Array>;
  /** Summe der Bytes in `chunks` — nie mehr als `meta.totalBytes`. */
  receivedBytes: number;
  lastSeq: number | null;
  timer: ReturnType<typeof setTimeout>;
}
const receiverTransfers = new Map<string, ReceiverTransfer>();

function clearReceiver(deliveryId: string): void {
  const st = receiverTransfers.get(deliveryId);
  if (st) { clearTimeout(st.timer); receiverTransfers.delete(deliveryId); }
}

// ── 2949 (H4): Wer darf mir eine Datei in die eigene Wolke legen? ────────────
//
// Bis hierher nahm der Empfänger jedes Angebot jedes Absenders an, ohne Grenze,
// und schrieb das vom Absender gewählte Herkunfts-Haus samt Namen als Marker an
// die Datei. Ein Fremder mit einer Olm-Leitung konnte so die eigene Wolke
// eines (auch minderjährigen) Mitglieds füllen und sich als beliebiges Haus
// ausgeben.
//
// Jetzt gilt:
//  1. Das Herkunfts-Haus muss ein Haus sein, in dem ICH Mitglied bin, und der
//     beglaubigte Absender (`senderDeviceId`, libsignal) muss dort Mitglied sein
//     (Gründer, Mitglied oder Geschwister-Gerät; `isSpaceMemberDevice`, die
//     eine Tür) und darf keinen Entfernungs-Grabstein tragen. Steht das Haus
//     auch im Umschlag, muss es mit dem Rumpf übereinstimmen. Sonst: stilles
//     Verwerfen (keine Antwort an Fremde).
//     Ein blosser Kontakt ohne gemeinsames Haus reicht NICHT: die Funktion ist
//     „Haus → Mitglied", und ohne gemeinsames Haus gibt es kein Herkunfts-Haus,
//     das der Empfänger selbst bestätigen könnte.
//  2. Kinder-Konten: dieselbe Regel und keine lockerere. Ein Kind unter 12 kommt
//     nur mit Zustimmung des Verwalters in ein Haus (space-join-guardian.ts), und
//     Haus-Mitglieder gelten auch im Kind-Filter nicht als Fremde
//     (`filterEntriesForChildLock`: Räume bleiben). Wer kein Mitglied eines
//     gemeinsamen Hauses ist, kommt gar nicht durch — auch nicht über den
//     Verwalter-Umweg, den Fremd-Nachrichten nehmen.
//  3. Grenzen: höchstens 100 MiB pro Datei, höchstens 500 MiB / 50 Dateien je
//     Absender-Gerät in 24 h, und nur wenige Empfänge gleichzeitig (3835cb: im
//     Kern; ein schon gebuchter Auftrag, der mit MEHR Bytes erneut angeboten
//     wird, bucht den Unterschied nach).
//  4. Das Herkunfts-Etikett kommt aus dem EIGENEN Haus-Stand: Haus-Id = das
//     geprüfte Haus, Haus-Name = der lokal gespeicherte Name dieses Hauses. Der
//     mitgeschickte (verschlüsselte) Haus-Name wird nicht mehr gelesen.

/** Haus-Speicher — muss zu `SPACES_KEY` in `spaces-domain.ts` passen (wie space-member-gate.ts). */
const SPACES_KEY = 'aregoland_spaces';

function localSpaceName(spaceId: string): string {
  try {
    const arr = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
    if (!Array.isArray(arr)) return '';
    const sp = arr.find((x: { id?: unknown }) => x && x.id === spaceId) as { name?: unknown } | undefined;
    return typeof sp?.name === 'string' ? sp.name.slice(0, 200) : '';
  } catch {
    return '';
  }
}

/** Darf `sender` mir aus dem Haus `spaceId` eine Kopie zustellen? */
function senderSharesSpace(spaceId: string, sender: string, me: string): boolean {
  // 5987c: the rule is the core's; the roster facts are card 6's.
  const known = !!spaceId && !!sender && !!me;
  return xoShares({
    spaceId: spaceId ?? '', sender: sender ?? '', me: me ?? '',
    meMember: known && isSpaceMemberDevice(spaceId, me),
    senderMember: known && isSpaceMemberDevice(spaceId, sender),
    senderRemoved: known && isRemovedFromSpace(spaceId, sender),
  });
}

function activeTransfersFrom(sender: string): number {
  let n = 0;
  for (const st of receiverTransfers.values()) if (st.sender === sender) n++;
  return n;
}

// ─────────────────────────────────────────────────────────────────────────────
// DISPATCHER (aus use-inbox-listener, nach decryptSpaceSync)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Eingehende Cross-Owner-Nachricht verarbeiten. `senderDeviceId` ist die
 * Olm-AUTHENTIFIZIERTE Absender-ID des Envelopes (nicht fälschbar).
 * `envelope.spaceId` ist das Haus aus dem Umschlag; ist es angegeben, muss der
 * Rumpf es wiederholen. Ohne Absender wird alles verworfen.
 */
export async function applyIncomingCrossOwnerDelivery(
  msg: CrossOwnerDeliveryMessage,
  senderDeviceId: string,
  envelope?: { spaceId?: string },
): Promise<void> {
  // 3642: the receive side reads the own cloud index (card 10, the core's cards
  // module) — a delivery that comes before the module stands waits for it.
  // 5987c: so do its rules — whether it is looked at is the core's (a sender,
  // not this device under either id, a delivery id, the envelope's house).
  if (!cardsReady()) await whenCards();
  const me = myDeviceId();
  if (!xoIncomingGate({ sender: senderDeviceId ?? '', me, meIn: msg ? myDeviceIdIn(msg.space_id) : '', msg, envelopeSpace: envelope?.spaceId })) return;

  // ── Sender-Seite: Antwort des Empfängers auf eine eigene laufende Sendung ──
  // 2949: nur der Empfänger selbst darf antworten.
  const own = senderTransfers.get(msg.deliveryId);
  const route = xoReplyRoute({ op: msg.op, running: own ? own.target : null, sender: senderDeviceId });
  if (route === 'deliver' && own) { own.onReply(msg as AcceptMsg | RejectMsg | AckMsg | FailMsg | CancelMsg); return; }
  if (route === 'drop') return;

  // ── Empfänger-Seite: Sendung eines Haus-Geräts ──
  if (msg.op === 'offer') {
    const id = loadIdentity();
    if (!id?.deviceId) { return; }
    // 2949 (H4): erst die Form, dann die Haus-Grenze — Fremde bekommen gar
    // keine Antwort; dann der idempotente Empfang (schon abgelegt → sofort
    // erneut bestätigen, NICHT ein zweites Mal speichern), Größe, eigene Wolke,
    // eine laufende Sendung gehört dem, der sie begonnen hat, gleichzeitige
    // Empfänge und das Kontingent (3835cb: im Kern, er bucht es beim Annehmen).
    const running = receiverTransfers.get(msg.deliveryId);
    const answer = crossOwnerRules.offer(msg, senderDeviceId, {
      shares: typeof msg.space_id === 'string' && senderSharesSpace(msg.space_id, senderDeviceId, myDeviceIdIn(msg.space_id)),
      hasCloud: hasOwnCloudInbox(id.deviceId),
      running: running ? running.sender : null,
      fromSender: activeTransfersFrom(senderDeviceId),
      total: receiverTransfers.size,
    });
    if (answer === null) return;
    if (answer === 'ack') { send(senderDeviceId, crossOwnerRules.reply(msg.space_id, msg.deliveryId, 'ack')); return; }
    // Keine eigene Wolke → ehrliche Ablehnung (Absender → „noch nicht
    // zustellbar"); kein stiller Fehlschlag, kein Server-Puffer.
    if (answer !== 'accept') { send(senderDeviceId, crossOwnerRules.reply(msg.space_id, msg.deliveryId, 'reject', answer)); return; }
    clearReceiver(msg.deliveryId);
    receiverTransfers.set(msg.deliveryId, {
      sender: senderDeviceId, spaceId: msg.space_id, meta: msg,
      chunks: new Map(), receivedBytes: 0, lastSeq: null,
      timer: setTimeout(() => clearReceiver(msg.deliveryId), crossOwnerRules.timing().idleMs),
    });
    send(senderDeviceId, crossOwnerRules.reply(msg.space_id, msg.deliveryId, 'accept'));
    return;
  }
  if (msg.op === 'chunk') {
    const st = receiverTransfers.get(msg.deliveryId);
    if (!st || !xoTransferFrom(st.sender, senderDeviceId)) return;
    if (!crossOwnerRules.chunk(msg.seq, msg.data)) return;
    let bytes: Uint8Array;
    try { bytes = decodeBase64(msg.data); } catch { return; }
    const prev = st.chunks.get(msg.seq)?.length ?? 0;
    if (!crossOwnerRules.fits(st.receivedBytes, prev, bytes.length, st.meta.totalBytes)) {
      // Mehr als angekündigt — abbrechen, nichts ablegen.
      clearReceiver(msg.deliveryId);
      send(senderDeviceId, crossOwnerRules.reply(st.spaceId, msg.deliveryId, 'fail', 'too_large'));
      return;
    }
    st.chunks.set(msg.seq, bytes);
    st.receivedBytes += bytes.length - prev;
    if (msg.last) st.lastSeq = msg.seq;
    clearTimeout(st.timer);
    st.timer = setTimeout(() => clearReceiver(msg.deliveryId), crossOwnerRules.timing().idleMs);
    if (xoChunksWhole(st.lastSeq, st.chunks.size)) {
      clearReceiver(msg.deliveryId);
      await finalizeReceive(st, senderDeviceId);
    }
    return;
  }
  if (msg.op === 'cancel') {
    const st = receiverTransfers.get(msg.deliveryId);
    if (st && xoTransferFrom(st.sender, senderDeviceId)) clearReceiver(msg.deliveryId);
    return;
  }
}

/** Alle Chunks da → in die eigene Wolke laden + Index-Eintrag, dann bestätigen. */
async function finalizeReceive(st: ReceiverTransfer, sender: string): Promise<void> {
  const deliveryId = st.meta.deliveryId;
  // Chunks ordnen + zusammensetzen.
  let total = 0;
  for (let i = 0; i <= (st.lastSeq ?? -1); i++) total += st.chunks.get(i)?.length ?? 0;
  const buf = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i <= (st.lastSeq ?? -1); i++) { const c = st.chunks.get(i); if (c) { buf.set(c, pos); pos += c.length; } }
  const out = await fileCopy(st.meta, st.spaceId, sender, buf);
  const answer = xoFinalAnswer(out);
  if (answer === 'ack') send(sender, crossOwnerRules.reply(st.spaceId, deliveryId, 'ack'));
  else if (answer === 'fail' && out) send(sender, crossOwnerRules.reply(st.spaceId, deliveryId, 'fail', out));
}

/**
 * The sealed copy whole → into the own cloud + index entry. `'ack'` = filed
 * (and marked received, before any answer — a lost answer survives it); a
 * fail's error otherwise; `null` = the sender left the house meanwhile (no answer).
 * The live chunks (`finalizeReceive`) and a carried copy (4896,
 * {@link takeCarriedCrossOwnerCopy}) file the same way.
 */
async function fileCopy(meta: OfferMsg, spaceId: string, sender: string, buf: Uint8Array<ArrayBuffer>): Promise<'ack' | string | null> {
  const id = loadIdentity();
  const deliveryId = meta.deliveryId;
  try {
    // 3764h: the copy is sealed to the id the house knows this device by (its
    // house identity, 3301) — that one opens it; the own cloud belongs to the
    // page's identity, so the bytes are sealed again for it before they land.
    const house = hausIdentity(spaceId);
    const houseOpeningKey = getOpeningKey(house);
    // 5987c: the checks and their order are the core's — the identity, the
    // house border once more (the sender may have been removed DURING the
    // transfer; no answer then), the announced length, the sealed form.
    const identity = !!id?.deviceId && !!house?.deviceId && !!houseOpeningKey;
    const check = xoFileCheck({
      identity,
      shares: identity && senderSharesSpace(spaceId, sender, house!.deviceId),
      len: buf.length, total: meta.totalBytes,
      pwcv1: isPwcv1Blob(buf),
    });
    if (check === 'silent') return null;
    if (check !== 'go') return check;
    if (!id || !house || !houseOpeningKey) return 'no_identity';
    let blob = new Blob([buf], { type: 'application/octet-stream' });
    if (xoReseal(house.deviceId, id.deviceId)) {
      const plain = await decryptFromSender(houseOpeningKey, house.deviceId, blob);
      // The page's own sealing key: its software key, else its seal key (2952).
      const ownKey = await getOwnSealingKey(id);
      if (!ownKey) return 'no_identity';
      blob = await encryptForRecipient(id.deviceId, ownKey, plain);
    }
    // Den Namen mit eigenem Private-Key entschlüsseln (Klartext landet nur
    // lokal im eigenen Index). Das Herkunfts-Etikett kommt aus dem eigenen
    // Haus-Stand (2949), nicht aus der Sendung.
    const name = (await decryptStringFromSender(houseOpeningKey, house.deviceId, meta.encName)).slice(0, 1024);
    const stored = await storeIncomingCrossOwnerFile(id.deviceId, {
      name, mimeType: meta.mimeType, blob,
      sourceSpaceId: spaceId, sourceSpaceFileId: meta.sourceSpaceFileId,
      sourceSpaceName: localSpaceName(spaceId),
    });
    if (xoFiled(!!stored) === 'no_cloud') return 'no_cloud'; // Wolke zwischenzeitlich weg
    crossOwnerRules.markReceived(deliveryId); // VOR dem ack — übersteht ein verlorenes ack
    return 'ack';
  } catch {
    return 'store_failed';
  }
}

/**
 * 4896 — a house copy my Nest did not bring, but the SENDER's Nest: the offer
 * and the sealed copy came in one carried packet (`nest-carry-receive.ts`,
 * tag {@link COPY_CARRY_TAG}), its author proven there by key and signature.
 * The same decisions as for a live offer (the house both share, the copy kept
 * once by its delivery id, the size, the own cloud, the quota — the core's
 * `offer`), then filed as the chunks file.
 *
 *  - `filed`: in my cloud now, or already (the receipt goes either way);
 *  - `no_cloud`: I have no own cloud — the order ends at the Nest, and the
 *    sender's next live offer is answered as today;
 *  - `refused`: not from a member of a house we share, or not a copy offer;
 *  - `not-filed`: anything passing (quota, store) — the Nest tries again later.
 */
export async function takeCarriedCrossOwnerCopy(offer: unknown, senderDeviceId: string, sealedCopy: Blob): Promise<'filed' | 'no_cloud' | 'refused' | 'not-filed'> {
  const id = loadIdentity();
  if (!cardsReady()) await whenCards();
  // 5987c: the gates are the core's — a sender other than this device, an
  // offer with its house, not this device under its house id, the announced size.
  const space = offer && typeof offer === 'object' ? (offer as { space_id?: unknown }).space_id : undefined;
  if (!xoCarriedGate({ me: id?.deviceId ?? '', sender: senderDeviceId ?? '', meIn: typeof space === 'string' ? myDeviceIdIn(space) : '', offer, size: sealedCopy.size })) return 'refused';
  if (!id || !isCrossOwnerDeliveryMessage(offer) || offer.op !== 'offer') return 'refused';
  const answer = crossOwnerRules.offer(offer, senderDeviceId, {
    shares: senderSharesSpace(offer.space_id, senderDeviceId, myDeviceIdIn(offer.space_id)),
    hasCloud: hasOwnCloudInbox(id.deviceId),
    running: receiverTransfers.get(offer.deliveryId)?.sender ?? null,
    fromSender: activeTransfersFrom(senderDeviceId),
    total: receiverTransfers.size,
  });
  const taken = xoCarriedAnswer('offer', answer);
  if (taken !== 'file') return taken;
  const out = await fileCopy(offer, offer.space_id, senderDeviceId, new Uint8Array(await sealedCopy.arrayBuffer()));
  const filed = xoCarriedAnswer('file', out);
  return filed === 'file' ? 'not-filed' : filed;
}

// ── 3835cb: the rules, one call each (the core's part `crossOwnerOutbox`) ────

export interface CrossOwnerOfferFacts {
  /** `senderSharesSpace` for this offer. */
  shares: boolean;
  /** `hasOwnCloudInbox` of this device. */
  hasCloud: boolean;
  /** The sender of a transfer already running under this deliveryId. */
  running: string | null;
  /** Transfers running from this sender / in total. */
  fromSender: number;
  total: number;
}

export const crossOwnerRules = {
  outbox: (): CrossOwnerOutboxItem[] => loadOutbox(),
  /** Takes the copies in `removed` out and gives them back; age ends none (6575). */
  expire(removed: string[]): CrossOwnerOutboxItem[] {
    const expired = JSON.parse(act<string>({ op: 'expire', removed })) as CrossOwnerOutboxItem[];
    if (expired.length) outboxChanged();
    return expired;
  },
  enqueue(item: CrossOwnerOutboxItem, removed: string[]): { ok: boolean; expired: CrossOwnerOutboxItem[] } {
    const done = enqueueOutbox(item, removed);
    return { ok: done.ok, expired: done.expired };
  },
  remove(deliveryId: string): CrossOwnerOutboxItem | null {
    const text = act<string | null>({ op: 'remove', id: deliveryId });
    outboxChanged();
    return text === null ? null : JSON.parse(text);
  },
  setStatus(deliveryId: string, status: CrossOwnerOutboxItem['status']): void {
    if (act<boolean>({ op: 'status', id: deliveryId, status })) outboxChanged();
  },
  isReceived: (deliveryId: string): boolean => ask<boolean>({ q: 'isReceived', id: deliveryId }),
  markReceived: (deliveryId: string): void => { act({ op: 'markReceived', id: deliveryId }); },
  offer: (m: OfferMsg, sender: string, f: CrossOwnerOfferFacts): 'accept' | 'ack' | RejectMsg['reason'] | null =>
    act({ op: 'offer', msg: JSON.stringify(m), sender, facts: f }),
  chunk: (seq: unknown, data: unknown): boolean =>
    ask({ q: 'chunk', seq: typeof seq === 'number' && Number.isFinite(seq) ? seq : null, chars: typeof data === 'string' ? data.length : null }),
  fits: (received: number, prev: number, len: number, total: number): boolean => ask({ q: 'fits', received, prev, len, total }),
  plan: (bytes: number): { chunks: number; chunkSize: number; ackWaitMs: number } => ask({ q: 'plan', bytes }),
  timing: (): { offerWaitMs: number; idleMs: number } => ask({ q: 'timing' }),
  fileFits: (bytes: number): boolean => ask({ q: 'fileFits', bytes }),
  offerMessage: (item: CrossOwnerOutboxItem): OfferMsg => JSON.parse(ask<string>({ q: 'offerMessage', item: JSON.stringify(item) })),
  /** An answer or the end of a transfer: `why` is a reject's reason or a fail's error. */
  reply: (spaceId: string, deliveryId: string, op: 'accept' | 'reject' | 'ack' | 'fail' | 'cancel', why?: string): CrossOwnerDeliveryMessage =>
    JSON.parse(ask<string>({ q: 'reply', spaceId, deliveryId, op, why })),
  /** A chunk's members before its bytes (`data`, `last` follow). */
  chunkHead: (spaceId: string, deliveryId: string, seq: number): { kind: 'cross-owner-delivery'; space_id: string; deliveryId: string; op: 'chunk'; seq: number } =>
    JSON.parse(ask<string>({ q: 'chunkHead', spaceId, deliveryId, seq })),
};
