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
 * die Haus-Wolke-Synchronisation (libsignal 1:1, der Server sieht nur `space_id`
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
 *    (flushCrossOwnerOutbox, getriggert aus dem presence_update-Pfad).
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
import { writeLocal, placeLocal, readLocal, localKey } from "@/app/lib/local-store";
import { isSpaceMemberDevice, isRemovedFromSpace } from '@/app/lib/space-member-gate';
import { setHouseMemberWatch, houseMemberWatchChanged } from '@/app/lib/house-member-watch';
import { getOpeningKey, getOwnSealCert, ensureSealCert } from '@/app/lib/device-seal-key';
import { hausIdentity, hausDeviceId } from '@/app/lib/identities/haus-identity';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';

// ── Parameter ────────────────────────────────────────────────────────────────

/** Roh-Größe pro Chunk; base64 bläht ~4/3 auf (wie space-cloud-relay.ts). */
const CHUNK_SIZE = 256 * 1024;
/** Wartezeit auf die Annahme/Ablehnung des Empfängers nach dem Angebot. */
const OFFER_TIMEOUT_MS = 8000;
/** Wartezeit auf die Bestätigung, nachdem alle Chunks raus sind. */
const ACK_TIMEOUT_MS = 30000;

const OUTBOX_KEY = localKey("aregoland_cross_owner_outbox", {
  stays: "transport",
  why: "Der Absender hält die Datei-Sendung an ein Mitglied, bis beide online sind.",
});
const OUTBOX_CHANGED_EVENT = 'aregoland-cross-owner-outbox-changed';
/** Obergrenze der Outbox. 2949 (D6): beim Überlauf wird der NEUE Auftrag
 *  abgewiesen (Fehler an den Aufrufer) — früher fiel still der älteste weg. */
const OUTBOX_MAX = 50;
/**
 * 2949: Wie lange ein Auftrag höchstens auf seine Zustellung wartet. Ein Empfänger,
 * der nie mehr antwortet (Gerät weg; ein Fremder bekommt gar keine Antwort, siehe
 * Empfänger-Seite), hielte seinen Platz sonst für immer; mit 50 solchen nähme die
 * Outbox nichts mehr an. Ältere Aufträge fallen beim nächsten Einreihen/Zustellen
 * weg — ebenso sofort jeder an ein Gerät, das aus dem Herkunfts-Haus entfernt ist
 * (Grabstein): dessen Gerät verwirft das Angebot still, es kommt nie eine Antwort.
 */
const OUTBOX_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 2949 (H4): Größen- und Mengen-Grenzen. Gelten auf BEIDEN Seiten: der Absender
 * nimmt eine größere Datei gar nicht erst an, der Empfänger lehnt sie ab — der
 * Empfänger hält alle Chunks bis zum Zusammensetzen im Arbeitsspeicher, und
 * niemand soll die eigene Wolke eines Mitglieds unbegrenzt füllen können.
 */
export const CROSS_OWNER_MAX_FILE_BYTES = 100 * 1024 * 1024;
/** PWCv1-Aufschlag (Header 81 + GCM-Tag 16) mit Reserve. */
const MAX_BLOB_BYTES = CROSS_OWNER_MAX_FILE_BYTES + 1024;
/** Mehr Chunks als das kann ein Blob unter {@link MAX_BLOB_BYTES} nie haben. */
const MAX_CHUNKS = Math.ceil(MAX_BLOB_BYTES / CHUNK_SIZE) + 1;
/** Größte base64-Länge eines Chunks (CHUNK_SIZE roh). */
const MAX_CHUNK_B64 = Math.ceil(CHUNK_SIZE / 3) * 4 + 4;
/** Empfänger-Kontingent pro Absender-Gerät im rollenden 24-h-Fenster. */
const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;
const QUOTA_BYTES_PER_SENDER = 500 * 1024 * 1024;
const QUOTA_FILES_PER_SENDER = 50;
/** Gleichzeitig laufende Empfänge (je Absender / insgesamt). */
const MAX_CONCURRENT_PER_SENDER = 2;
const MAX_CONCURRENT_TOTAL = 3;
const QUOTA_KEY = localKey("aregoland_cross_owner_quota", {
  stays: "transport",
  why: "Empfangs-Kontingent je Absender-Gerät für Datei-Kopien aus einem Haus, rollend über 24 Stunden.",
});
const QUOTA_MAX_ENTRIES = 1000;
/** Bereits abgelegte Zustellungen (deliveryId) — für idempotenten Empfang:
 *  geht das `ack` verloren, bietet der Sender erneut an; der Empfänger
 *  bestätigt dann sofort wieder, OHNE die Datei ein zweites Mal abzulegen. */
const RECEIVED_KEY = localKey("aregoland_cross_owner_received", {
  stays: "transport",
  why: "Liste schon abgelegter Zustellungen für einen idempotenten Empfang.",
});
const RECEIVED_MAX = 500;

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
// libsignal ist zustandsbehaftet: zwei gleichzeitige `encryptSpaceSync` auf
// DERSELBEN Session zerstören die Reihenfolge. Jede Nachricht an ein Ziel läuft
// daher durch eine pro-Ziel serialisierte Kette (wie space-cloud-relay.ts).

const sendChains = new Map<string, Promise<void>>();
function enqueueSend(target: string, msg: CrossOwnerDeliveryMessage): Promise<void> {
  const prev = sendChains.get(target) ?? Promise.resolve();
  // 1221: KEINE Auffächerung auf die Geschwister des Ziels — eine Zustellung
  // geht an genau ein Gerät, und der Empfänger quittiert sie. Aufgefächert
  // quittierten mehrere Geräte dieselbe Sendung.
  const next = prev.then(() => sendSpaceSync(target, msg, { noFanout: true })).then(() => {}, () => {});
  sendChains.set(target, next);
  void next.then(() => { if (sendChains.get(target) === next) sendChains.delete(target); });
  return next;
}
function send(target: string, msg: CrossOwnerDeliveryMessage): void { void enqueueSend(target, msg); }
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
  try {
    // readLocal: ein vom Speicher abgelehnter, aufs Brett gelegter Stand zählt
    // als vorhanden (sonst meldete die Outbox einen eingereihten Auftrag als weg).
    const raw = readLocal(OUTBOX_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
/** `false` = der Stand liegt NIRGENDS (weder im Speicher noch auf dem Brett). */
function saveOutbox(items: CrossOwnerOutboxItem[]): boolean {
  const placed = placeLocal(OUTBOX_KEY, JSON.stringify(items)) !== 'nowhere';
  try { window.dispatchEvent(new Event(OUTBOX_CHANGED_EVENT)); } catch { /* SSR */ }
  return placed;
}
/** Aufträge, die nie mehr zugestellt werden, aus der Outbox nehmen (samt Blob):
 *  älter als {@link OUTBOX_TTL_MS} oder an einen entfernten Empfänger. */
function dropExpiredOutbox(now: number): void {
  const items = loadOutbox();
  const expired = items.filter((i) =>
    !(typeof i.queuedAt === 'number' && now - i.queuedAt < OUTBOX_TTL_MS)
    || isRemovedFromSpace(i.spaceId, i.recipientDeviceId));
  if (expired.length === 0) return;
  console.warn(`[Cross-Owner-548l] ${expired.length} Auftrag/Aufträge aus der Outbox entfernt (über 30 Tage nicht zugestellt oder Empfänger aus dem Haus entfernt).`);
  saveOutbox(items.filter((i) => !expired.includes(i)));
  for (const it of expired) if (it.blobInIdb) void deleteOutboxBlob(it.deliveryId);
}
/** `false` = Outbox voll oder der Auftrag ließ sich nicht ablegen. */
function upsertOutbox(item: CrossOwnerOutboxItem): boolean {
  dropExpiredOutbox(Date.now());
  const items = loadOutbox().filter((i) => i.deliveryId !== item.deliveryId);
  if (items.length >= OUTBOX_MAX) {
    console.warn(`[Cross-Owner-548l] Outbox voll (${OUTBOX_MAX}) — neuer Auftrag an ${item.recipientDeviceId} abgewiesen.`);
    return false;
  }
  items.push(item);
  const saved = saveOutbox(items);
  // 2802i: the recipient may be no contact — name it with its house, so its
  // presence wakes the flush below.
  if (saved) houseMemberWatchChanged();
  return saved;
}
function removeOutbox(deliveryId: string): void {
  const items = loadOutbox();
  const it = items.find((i) => i.deliveryId === deliveryId);
  saveOutbox(items.filter((i) => i.deliveryId !== deliveryId));
  if (it?.blobInIdb) void deleteOutboxBlob(deliveryId);
}
function setOutboxStatus(deliveryId: string, status: CrossOwnerOutboxItem['status']): void {
  const items = loadOutbox();
  const it = items.find((i) => i.deliveryId === deliveryId);
  if (it && it.status !== status) { it.status = status; saveOutbox(items); }
}
async function loadOutboxBytes(item: CrossOwnerOutboxItem): Promise<Uint8Array | null> {
  if (item.blobInIdb) return getOutboxBlob(item.deliveryId);
  if (typeof item.blobB64 === 'string' && item.blobB64) {
    try { return decodeBase64(item.blobB64); } catch { return null; }
  }
  return null;
}

/** Offene Cross-Owner-Sendungen (für die Absender-Anzeige „noch nicht zustellbar"). */
export function listCrossOwnerOutbox(): CrossOwnerOutboxItem[] { return loadOutbox(); }

// 2802i: every recipient a copy still waits for stands on the presence watch
// list with its house as the reason — a member who is no contact was never
// watched, so its going online never flushed the copy.
setHouseMemberWatch('cross-owner-outbox', () => {
  const out: Record<string, string> = {};
  for (const i of loadOutbox()) if (i.recipientDeviceId && i.spaceId) out[i.recipientDeviceId] = i.spaceId;
  return out;
});

function loadReceived(): string[] {
  try { const raw = localStorage.getItem(RECEIVED_KEY); const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function isReceived(deliveryId: string): boolean { return loadReceived().includes(deliveryId); }
function markReceived(deliveryId: string): void {
  const list = loadReceived().filter((id) => id !== deliveryId);
  list.push(deliveryId);
  while (list.length > RECEIVED_MAX) list.shift(); // FIFO-Ringpuffer
  writeLocal(RECEIVED_KEY, JSON.stringify(list));
}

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
 *  - `cross_owner_file_too_large`: größer als {@link CROSS_OWNER_MAX_FILE_BYTES};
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
  fileName: string;        // Klartext
  mimeType: string;
  plaintext: ArrayBuffer;
}): Promise<DeliveryResult> {
  if (args.plaintext.byteLength > CROSS_OWNER_MAX_FILE_BYTES) throw new Error('cross_owner_file_too_large');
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
  return attemptDelivery(item, blobBytes);
}

/** Einen Outbox-Auftrag (erneut) zuzustellen versuchen. Mutiert die Outbox je
 *  nach Ausgang (entfernen bei Erfolg, Status setzen bei „keine Wolke"). */
async function attemptDelivery(item: CrossOwnerOutboxItem, knownBytes?: Uint8Array): Promise<DeliveryResult> {
  const target = item.recipientDeviceId;
  if (!target || target === myDeviceId() || target === myDeviceIdIn(item.spaceId)) return 'queued_offline';
  if (inFlight.has(item.deliveryId)) return 'queued_offline';
  inFlight.add(item.deliveryId);
  try {
    // Die Bytes VOR dem Angebot holen — nichts anbieten, was nicht mehr da ist.
    const bytes = knownBytes ?? await loadOutboxBytes(item);
    if (!bytes) {
      console.warn(`[Cross-Owner-548l] Auftrag ${item.deliveryId} an ${target}: Datei-Inhalt nicht mehr lesbar — aus der Outbox entfernt.`);
      removeOutbox(item.deliveryId);
      throw new Error('cross_owner_outbox_blob_missing');
    }
    // 1) Angebot → auf accept/reject warten. `ack` als Antwort aufs Angebot
    //    heißt „schon zugestellt" (verlorenes ack beim letzten Mal, idempotenter
    //    Empfang) → Auftrag fertig, keine erneute Übertragung.
    const reply = await new Promise<AcceptMsg | RejectMsg | AckMsg | null>((resolve) => {
      let settled = false;
      const finish = (r: AcceptMsg | RejectMsg | AckMsg | null) => { if (!settled) { settled = true; resolve(r); } };
      senderTransfers.set(item.deliveryId, {
        target,
        onReply: (m) => { if (m.op === 'accept' || m.op === 'reject' || m.op === 'ack') finish(m); },
      });
      send(target, {
        kind: 'cross-owner-delivery', space_id: item.spaceId, deliveryId: item.deliveryId,
        op: 'offer', sourceSpaceFileId: item.sourceSpaceFileId, encName: item.encName,
        encSourceSpaceName: item.encSourceSpaceName, mimeType: item.mimeType,
        plaintextSize: item.plaintextSize, totalBytes: item.totalBytes,
      });
      setTimeout(() => finish(null), OFFER_TIMEOUT_MS);
    });
    if (!reply) { return 'queued_offline'; }            // offline → in der Outbox lassen
    if (reply.op === 'ack') { removeOutbox(item.deliveryId); return 'sent'; } // schon da
    if (reply.op === 'reject') {
      if (reply.reason === 'no_cloud') { setOutboxStatus(item.deliveryId, 'no_cloud'); return 'no_cloud'; }
      return 'queued_offline';                          // transienter Fehler → erneut versuchen
    }
    // 2) Chunks streamen.
    const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_SIZE));
    const ackPromise = new Promise<AckMsg | FailMsg | CancelMsg | null>((resolve) => {
      let settled = false;
      const finish = (r: AckMsg | FailMsg | CancelMsg | null) => { if (!settled) { settled = true; resolve(r); } };
      senderTransfers.set(item.deliveryId, {
        target,
        onReply: (m) => { if (m.op === 'ack' || m.op === 'fail' || m.op === 'cancel') finish(m); },
      });
      setTimeout(() => finish(null), ACK_TIMEOUT_MS + totalChunks * 200);
    });
    for (let seq = 0; seq < totalChunks; seq++) {
      const start = seq * CHUNK_SIZE;
      const slice = bytes.subarray(start, Math.min(start + CHUNK_SIZE, bytes.length));
      await sendSeq(target, {
        kind: 'cross-owner-delivery', space_id: item.spaceId, deliveryId: item.deliveryId,
        op: 'chunk', seq, data: encodeBase64(slice), last: seq === totalChunks - 1,
      });
    }
    // 3) Auf Bestätigung warten.
    const ack = await ackPromise;
    if (ack && ack.op === 'ack') { removeOutbox(item.deliveryId); return 'sent'; }
    if (ack && ack.op === 'fail' && ack.error === 'no_cloud') { setOutboxStatus(item.deliveryId, 'no_cloud'); return 'no_cloud'; }
    return 'queued_offline';
  } finally {
    senderTransfers.delete(item.deliveryId);
    inFlight.delete(item.deliveryId);
  }
}

/**
 * Offene Sendungen erneut zustellen — getriggert, wenn ein Empfänger online geht
 * (presence_update) oder beim App-Start. `onlineDeviceId` begrenzt auf genau
 * diesen Empfänger; ohne Argument werden alle offenen Aufträge versucht.
 */
export async function flushCrossOwnerOutbox(onlineDeviceId?: string): Promise<void> {
  dropExpiredOutbox(Date.now());
  const items = loadOutbox().filter((i) => !onlineDeviceId || i.recipientDeviceId === onlineDeviceId);
  for (const item of items) {
    if (inFlight.has(item.deliveryId)) continue;
    try { await attemptDelivery(item); } catch { /* nächster Versuch beim nächsten Online-Fenster */ }
  }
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
// die Datei. Ein Fremder mit einer libsignal-Leitung konnte so die eigene Wolke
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
//  3. Grenzen: höchstens {@link CROSS_OWNER_MAX_FILE_BYTES} pro Datei, höchstens
//     {@link QUOTA_BYTES_PER_SENDER} / {@link QUOTA_FILES_PER_SENDER} je
//     Absender-Gerät in 24 h, und nur wenige Empfänge gleichzeitig.
//  4. Das Herkunfts-Etikett kommt aus dem EIGENEN Haus-Stand: Haus-Id = das
//     geprüfte Haus, Haus-Name = der lokal gespeicherte Name dieses Hauses. Der
//     mitgeschickte (verschlüsselte) Haus-Name wird nicht mehr gelesen.

/** Haus-Speicher — muss zu `SPACES_KEY` in `spaces-domain.ts` passen (wie space-member-gate.ts). */
const SPACES_KEY = 'aregoland_spaces';

function localSpaceName(spaceId: string): string {
  try {
    const arr = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
    if (!Array.isArray(arr)) return '';
    const sp = arr.find((x: { id?: unknown }) => x && x.id === spaceId) as { name?: unknown } | undefined;
    return typeof sp?.name === 'string' ? sp.name.slice(0, 200) : '';
  } catch {
    return '';
  }
}

/** Darf `sender` mir aus dem Haus `spaceId` eine Kopie zustellen? */
function senderSharesSpace(spaceId: string, sender: string, me: string): boolean {
  if (!spaceId || !sender || !me) return false;
  if (!isSpaceMemberDevice(spaceId, me)) return false;          // ich kenne/bin in dem Haus nicht
  if (!isSpaceMemberDevice(spaceId, sender)) return false;      // Absender ist kein Mitglied
  if (isRemovedFromSpace(spaceId, sender)) return false;        // entfernt (Grabstein)
  return true;
}

function isValidOffer(m: OfferMsg): boolean {
  const str = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
  return (
    typeof m.space_id === 'string' && !!m.space_id && m.space_id.length <= 200 &&
    m.deliveryId.length > 0 && m.deliveryId.length <= 100 &&
    str(m.sourceSpaceFileId, 200) && !!m.sourceSpaceFileId &&
    str(m.encName, 4096) && !!m.encName &&
    (m.encSourceSpaceName === undefined || str(m.encSourceSpaceName, 4096)) &&
    str(m.mimeType, 255) &&
    Number.isSafeInteger(m.totalBytes) && m.totalBytes > 0
  );
}

interface QuotaEntry { s: string; d: string; b: number; at: number }

function loadQuota(now: number): QuotaEntry[] {
  try {
    const raw = readLocal(QUOTA_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.filter((e: QuotaEntry) =>
      e && typeof e.s === 'string' && typeof e.d === 'string' && typeof e.b === 'number' &&
      typeof e.at === 'number' && e.at <= now && now - e.at < QUOTA_WINDOW_MS);
  } catch { return []; }
}

/**
 * Kontingent prüfen und — wenn frei — die Zustellung darauf buchen. Eine schon
 * gebuchte `deliveryId` (Wiederholung nach Abbruch) zählt nicht doppelt.
 * Gebucht wird beim Annehmen, nicht erst beim Ablegen: ein Absender, der immer
 * kurz vor dem Ende abbricht, verbraucht sein Kontingent trotzdem.
 */
function reserveQuota(sender: string, deliveryId: string, bytes: number, now: number): boolean {
  const list = loadQuota(now);
  if (list.some((e) => e.s === sender && e.d === deliveryId)) return true;
  const mine = list.filter((e) => e.s === sender);
  if (mine.length >= QUOTA_FILES_PER_SENDER) return false;
  if (mine.reduce((sum, e) => sum + e.b, 0) + bytes > QUOTA_BYTES_PER_SENDER) return false;
  list.push({ s: sender, d: deliveryId, b: bytes, at: now });
  while (list.length > QUOTA_MAX_ENTRIES) list.shift();
  // Lässt sich die Buchung nicht ablegen, wird nicht angenommen (P16: im
  // Zweifel der sichere Zustand — sonst wäre das Kontingent wirkungslos).
  return placeLocal(QUOTA_KEY, JSON.stringify(list)) !== 'nowhere';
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
 * libsignal-AUTHENTIFIZIERTE Absender-ID des Envelopes (nicht fälschbar).
 * `envelope.spaceId` ist das Haus aus dem Umschlag; ist es angegeben, muss der
 * Rumpf es wiederholen. Ohne Absender wird alles verworfen.
 */
export async function applyIncomingCrossOwnerDelivery(
  msg: CrossOwnerDeliveryMessage,
  senderDeviceId: string,
  envelope?: { spaceId?: string },
): Promise<void> {
  const me = myDeviceId();
  if (!senderDeviceId || senderDeviceId === me) return;
  if (!msg || typeof msg.deliveryId !== 'string') return;
  if (senderDeviceId === myDeviceIdIn(msg.space_id)) return;
  if (envelope?.spaceId && msg.space_id !== envelope.spaceId) return;
  // 3642: the receive side reads the own cloud index (card 10, the core's cards
  // module) — a delivery that comes before the module stands waits for it.
  if (!cardsReady()) await whenCards();

  // ── Sender-Seite: Antwort des Empfängers auf eine eigene laufende Sendung ──
  // 2949: nur der Empfänger selbst darf antworten.
  const own = senderTransfers.get(msg.deliveryId);
  if (own && (msg.op === 'accept' || msg.op === 'reject' || msg.op === 'ack' || msg.op === 'fail' || msg.op === 'cancel')) {
    if (own.target === senderDeviceId) own.onReply(msg);
    return;
  }

  // ── Empfänger-Seite: Sendung eines Haus-Geräts ──
  if (msg.op === 'offer') {
    const id = loadIdentity();
    if (!id?.deviceId) { return; }
    if (!isValidOffer(msg)) return;
    // 2949 (H4): erst die Haus-Grenze — Fremde bekommen gar keine Antwort.
    if (!senderSharesSpace(msg.space_id, senderDeviceId, myDeviceIdIn(msg.space_id))) return;
    const reject = (reason: RejectMsg['reason']) =>
      send(senderDeviceId, { kind: 'cross-owner-delivery', space_id: msg.space_id, deliveryId: msg.deliveryId, op: 'reject', reason });
    // Schon einmal abgelegt (verlorenes ack beim letzten Mal) → sofort erneut
    // bestätigen, NICHT ein zweites Mal speichern (idempotenter Empfang).
    if (isReceived(msg.deliveryId)) {
      send(senderDeviceId, { kind: 'cross-owner-delivery', space_id: msg.space_id, deliveryId: msg.deliveryId, op: 'ack' });
      return;
    }
    if (msg.totalBytes > MAX_BLOB_BYTES) { reject('too_large'); return; }
    // Eigene Wolke vorhanden? Sonst ehrliche Ablehnung (Absender → „noch nicht
    // zustellbar"); kein stiller Fehlschlag, kein Server-Puffer.
    if (!hasOwnCloudInbox(id.deviceId)) { reject('no_cloud'); return; }
    // Eine laufende Sendung gehört dem, der sie begonnen hat — ein anderes
    // Gerät kann sie mit derselben deliveryId nicht übernehmen oder abbrechen.
    const running = receiverTransfers.get(msg.deliveryId);
    if (running && running.sender !== senderDeviceId) return;
    if (!running && (
      activeTransfersFrom(senderDeviceId) >= MAX_CONCURRENT_PER_SENDER ||
      receiverTransfers.size >= MAX_CONCURRENT_TOTAL
    )) { reject('quota'); return; }
    if (!reserveQuota(senderDeviceId, msg.deliveryId, msg.totalBytes, Date.now())) { reject('quota'); return; }
    clearReceiver(msg.deliveryId);
    receiverTransfers.set(msg.deliveryId, {
      sender: senderDeviceId, spaceId: msg.space_id, meta: msg,
      chunks: new Map(), receivedBytes: 0, lastSeq: null,
      timer: setTimeout(() => clearReceiver(msg.deliveryId), ACK_TIMEOUT_MS),
    });
    send(senderDeviceId, { kind: 'cross-owner-delivery', space_id: msg.space_id, deliveryId: msg.deliveryId, op: 'accept' });
    return;
  }
  if (msg.op === 'chunk') {
    const st = receiverTransfers.get(msg.deliveryId);
    if (!st || st.sender !== senderDeviceId) return;
    if (!Number.isSafeInteger(msg.seq) || msg.seq < 0 || msg.seq >= MAX_CHUNKS) return;
    if (typeof msg.data !== 'string' || msg.data.length > MAX_CHUNK_B64) return;
    let bytes: Uint8Array;
    try { bytes = decodeBase64(msg.data); } catch { return; }
    const prev = st.chunks.get(msg.seq)?.length ?? 0;
    if (st.receivedBytes - prev + bytes.length > st.meta.totalBytes) {
      // Mehr als angekündigt — abbrechen, nichts ablegen.
      clearReceiver(msg.deliveryId);
      send(senderDeviceId, { kind: 'cross-owner-delivery', space_id: st.spaceId, deliveryId: msg.deliveryId, op: 'fail', error: 'too_large' });
      return;
    }
    st.chunks.set(msg.seq, bytes);
    st.receivedBytes += bytes.length - prev;
    if (msg.last) st.lastSeq = msg.seq;
    clearTimeout(st.timer);
    st.timer = setTimeout(() => clearReceiver(msg.deliveryId), ACK_TIMEOUT_MS);
    if (st.lastSeq != null && st.chunks.size === st.lastSeq + 1) {
      clearReceiver(msg.deliveryId);
      await finalizeReceive(st, senderDeviceId);
    }
    return;
  }
  if (msg.op === 'cancel') {
    const st = receiverTransfers.get(msg.deliveryId);
    if (st && st.sender === senderDeviceId) clearReceiver(msg.deliveryId);
    return;
  }
}

/** Alle Chunks da → in die eigene Wolke laden + Index-Eintrag, dann bestätigen. */
async function finalizeReceive(st: ReceiverTransfer, sender: string): Promise<void> {
  const id = loadIdentity();
  const deliveryId = st.meta.deliveryId;
  const reply = (op: 'ack') => send(sender, { kind: 'cross-owner-delivery', space_id: st.spaceId, deliveryId, op });
  const replyFail = (error: string) => send(sender, { kind: 'cross-owner-delivery', space_id: st.spaceId, deliveryId, op: 'fail', error });
  try {
    // 3764h: the copy is sealed to the id the house knows this device by (its
    // house identity, 3301) — that one opens it; the own cloud belongs to the
    // page's identity, so the bytes are sealed again for it before they land.
    const house = hausIdentity(st.spaceId);
    const houseOpeningKey = getOpeningKey(house);
    if (!id?.deviceId || !house?.deviceId || !houseOpeningKey) { replyFail('no_identity'); return; }
    // Die Haus-Grenze noch einmal — der Absender kann WÄHREND der Übertragung
    // entfernt worden sein.
    if (!senderSharesSpace(st.spaceId, sender, house.deviceId)) return;
    // Chunks ordnen + zusammensetzen.
    let total = 0;
    for (let i = 0; i <= (st.lastSeq ?? -1); i++) total += st.chunks.get(i)?.length ?? 0;
    if (total !== st.meta.totalBytes) { replyFail('size_mismatch'); return; }
    const buf = new Uint8Array(total);
    let pos = 0;
    for (let i = 0; i <= (st.lastSeq ?? -1); i++) { const c = st.chunks.get(i); if (c) { buf.set(c, pos); pos += c.length; } }
    if (!isPwcv1Blob(buf)) { replyFail('bad_blob'); return; }
    let blob = new Blob([buf], { type: 'application/octet-stream' });
    if (house.deviceId !== id.deviceId) {
      const plain = await decryptFromSender(houseOpeningKey, house.deviceId, blob);
      // The page's own sealing key: its software key, else its seal key (2952).
      const ownKey = id.privateKeyJwk ? id.publicKeyJwk : (getOwnSealCert() ?? await ensureSealCert())?.jwk;
      if (!ownKey) { replyFail('no_identity'); return; }
      blob = await encryptForRecipient(id.deviceId, ownKey, plain);
    }
    // Den Namen mit eigenem Private-Key entschlüsseln (Klartext landet nur
    // lokal im eigenen Index). Das Herkunfts-Etikett kommt aus dem eigenen
    // Haus-Stand (2949), nicht aus der Sendung.
    const name = (await decryptStringFromSender(houseOpeningKey, house.deviceId, st.meta.encName)).slice(0, 1024);
    const stored = await storeIncomingCrossOwnerFile(id.deviceId, {
      name, mimeType: st.meta.mimeType, blob,
      sourceSpaceId: st.spaceId, sourceSpaceFileId: st.meta.sourceSpaceFileId,
      sourceSpaceName: localSpaceName(st.spaceId),
    });
    if (!stored) { replyFail('no_cloud'); return; } // Wolke zwischenzeitlich weg
    markReceived(deliveryId); // VOR dem ack — übersteht ein verlorenes ack
    reply('ack');
  } catch {
    replyFail('store_failed');
  }
}
