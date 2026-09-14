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
import { encryptForRecipient, encryptStringForRecipient, decryptStringFromSender } from '@/app/lib/cross-owner-crypto';
import { storeIncomingCrossOwnerFile, hasOwnCloudInbox } from '@/app/lib/cloud-api';
import { writeLocal, localKey } from "@/app/lib/local-store";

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
/** Obergrenze der Outbox — ganze Datei-Blobs liegen darin, also knapp halten;
 *  beim Überlauf den ältesten Auftrag verwerfen (mit Log). */
const OUTBOX_MAX = 50;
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
interface RejectMsg extends DeliveryBase { op: 'reject'; reason: 'no_cloud' | 'error' }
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

// ── Outbox (localStorage) ────────────────────────────────────────────────────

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
  blobB64: string;            // PWCv1-Blob, base64
  totalBytes: number;
  queuedAt: number;
  /** 'pending' = wartet auf Online-Fenster; 'no_cloud' = Empfänger hat noch
   *  keine eigene Wolke (zustellbar, sobald er eine einrichtet). */
  status: 'pending' | 'no_cloud';
}

function loadOutbox(): CrossOwnerOutboxItem[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function saveOutbox(items: CrossOwnerOutboxItem[]): void {
  writeLocal(OUTBOX_KEY, JSON.stringify(items));
  try { window.dispatchEvent(new Event(OUTBOX_CHANGED_EVENT)); } catch { /* SSR */ }
}
function upsertOutbox(item: CrossOwnerOutboxItem): void {
  const items = loadOutbox().filter((i) => i.deliveryId !== item.deliveryId);
  items.push(item);
  // Überlauf-Schutz: ganze Datei-Blobs liegen in der Outbox. Beim Überlauf den
  // ältesten Auftrag verwerfen (kein stiller Quota-Crash) — sichtbar geloggt.
  while (items.length > OUTBOX_MAX) {
    const dropped = items.shift();
    if (dropped) console.warn(`[Cross-Owner-548l] Outbox voll (${OUTBOX_MAX}) — ältester Auftrag an ${dropped.recipientDeviceId} verworfen.`);
  }
  saveOutbox(items);
}
function removeOutbox(deliveryId: string): void {
  saveOutbox(loadOutbox().filter((i) => i.deliveryId !== deliveryId));
}
function setOutboxStatus(deliveryId: string, status: CrossOwnerOutboxItem['status']): void {
  const items = loadOutbox();
  const it = items.find((i) => i.deliveryId === deliveryId);
  if (it && it.status !== status) { it.status = status; saveOutbox(items); }
}

/** Offene Cross-Owner-Sendungen (für die Absender-Anzeige „noch nicht zustellbar"). */
export function listCrossOwnerOutbox(): CrossOwnerOutboxItem[] { return loadOutbox(); }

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
 */
export async function sendCrossOwnerCopy(args: {
  recipientDeviceId: string;
  recipientName: string;
  recipientPublicKeyJwk: JsonWebKey;
  spaceId: string;
  spaceName: string;       // Herkunfts-Haus-Name (Klartext)
  fileName: string;        // Klartext
  mimeType: string;
  plaintext: ArrayBuffer;
}): Promise<DeliveryResult> {
  const blob = await encryptForRecipient(args.recipientDeviceId, args.recipientPublicKeyJwk, args.plaintext);
  const blobBytes = new Uint8Array(await blob.arrayBuffer());
  // Name + Herkunfts-Haus-Name PWCv1 für den Empfänger verschlüsseln (er liest
  // sie unabhängig von einer Haus-Mitgliedschaft — Patienten-Wolke-Versprechen).
  const encName = await encryptStringForRecipient(args.recipientDeviceId, args.recipientPublicKeyJwk, args.fileName);
  const encSourceSpaceName = args.spaceName
    ? await encryptStringForRecipient(args.recipientDeviceId, args.recipientPublicKeyJwk, args.spaceName)
    : '';
  const item: CrossOwnerOutboxItem = {
    deliveryId: crypto.randomUUID(),
    recipientDeviceId: args.recipientDeviceId,
    recipientName: args.recipientName,
    spaceId: args.spaceId,
    sourceSpaceFileId: `xown-${crypto.randomUUID()}`,
    encName,
    encSourceSpaceName,
    mimeType: args.mimeType,
    plaintextSize: args.plaintext.byteLength,
    blobB64: encodeBase64(blobBytes),
    totalBytes: blobBytes.length,
    queuedAt: Date.now(),
    status: 'pending',
  };
  upsertOutbox(item);
  return attemptDelivery(item);
}

/** Einen Outbox-Auftrag (erneut) zuzustellen versuchen. Mutiert die Outbox je
 *  nach Ausgang (entfernen bei Erfolg, Status setzen bei „keine Wolke"). */
async function attemptDelivery(item: CrossOwnerOutboxItem): Promise<DeliveryResult> {
  const target = item.recipientDeviceId;
  if (!target || target === myDeviceId()) return 'queued_offline';
  if (inFlight.has(item.deliveryId)) return 'queued_offline';
  inFlight.add(item.deliveryId);
  try {
    // 1) Angebot → auf accept/reject warten. `ack` als Antwort aufs Angebot
    //    heißt „schon zugestellt" (verlorenes ack beim letzten Mal, idempotenter
    //    Empfang) → Auftrag fertig, keine erneute Übertragung.
    const reply = await new Promise<AcceptMsg | RejectMsg | AckMsg | null>((resolve) => {
      let settled = false;
      const finish = (r: AcceptMsg | RejectMsg | AckMsg | null) => { if (!settled) { settled = true; resolve(r); } };
      senderTransfers.set(item.deliveryId, {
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
    const bytes = decodeBase64(item.blobB64);
    const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_SIZE));
    const ackPromise = new Promise<AckMsg | FailMsg | CancelMsg | null>((resolve) => {
      let settled = false;
      const finish = (r: AckMsg | FailMsg | CancelMsg | null) => { if (!settled) { settled = true; resolve(r); } };
      senderTransfers.set(item.deliveryId, {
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
  lastSeq: number | null;
  timer: ReturnType<typeof setTimeout>;
}
const receiverTransfers = new Map<string, ReceiverTransfer>();

function clearReceiver(deliveryId: string): void {
  const st = receiverTransfers.get(deliveryId);
  if (st) { clearTimeout(st.timer); receiverTransfers.delete(deliveryId); }
}

// ─────────────────────────────────────────────────────────────────────────────
// DISPATCHER (aus use-inbox-listener, nach decryptSpaceSync)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Eingehende Cross-Owner-Nachricht verarbeiten. `senderDeviceId` ist die
 * libsignal-AUTHENTIFIZIERTE Absender-ID des Envelopes (nicht fälschbar).
 */
export async function applyIncomingCrossOwnerDelivery(
  msg: CrossOwnerDeliveryMessage,
  senderDeviceId: string,
): Promise<void> {
  const me = myDeviceId();
  if (!senderDeviceId || senderDeviceId === me) return;

  // ── Sender-Seite: Antwort des Empfängers auf eine eigene laufende Sendung ──
  const own = senderTransfers.get(msg.deliveryId);
  if (own && (msg.op === 'accept' || msg.op === 'reject' || msg.op === 'ack' || msg.op === 'fail' || msg.op === 'cancel')) {
    own.onReply(msg);
    return;
  }

  // ── Empfänger-Seite: Sendung eines Haus-Geräts ──
  if (msg.op === 'offer') {
    const id = loadIdentity();
    if (!id?.deviceId) { return; }
    // Schon einmal abgelegt (verlorenes ack beim letzten Mal) → sofort erneut
    // bestätigen, NICHT ein zweites Mal speichern (idempotenter Empfang).
    if (isReceived(msg.deliveryId)) {
      send(senderDeviceId, { kind: 'cross-owner-delivery', space_id: msg.space_id, deliveryId: msg.deliveryId, op: 'ack' });
      return;
    }
    // Eigene Wolke vorhanden? Sonst ehrliche Ablehnung (Absender → „noch nicht
    // zustellbar"); kein stiller Fehlschlag, kein Server-Puffer.
    if (!hasOwnCloudInbox(id.deviceId)) {
      send(senderDeviceId, { kind: 'cross-owner-delivery', space_id: msg.space_id, deliveryId: msg.deliveryId, op: 'reject', reason: 'no_cloud' });
      return;
    }
    clearReceiver(msg.deliveryId);
    receiverTransfers.set(msg.deliveryId, {
      sender: senderDeviceId, spaceId: msg.space_id, meta: msg,
      chunks: new Map(), lastSeq: null,
      timer: setTimeout(() => clearReceiver(msg.deliveryId), ACK_TIMEOUT_MS),
    });
    send(senderDeviceId, { kind: 'cross-owner-delivery', space_id: msg.space_id, deliveryId: msg.deliveryId, op: 'accept' });
    return;
  }
  if (msg.op === 'chunk') {
    const st = receiverTransfers.get(msg.deliveryId);
    if (!st || st.sender !== senderDeviceId) return;
    st.chunks.set(msg.seq, decodeBase64(msg.data));
    if (msg.last) st.lastSeq = msg.seq;
    clearTimeout(st.timer);
    st.timer = setTimeout(() => clearReceiver(msg.deliveryId), ACK_TIMEOUT_MS);
    if (st.lastSeq != null && st.chunks.size === st.lastSeq + 1) {
      clearReceiver(msg.deliveryId);
      await finalizeReceive(st, senderDeviceId);
    }
    return;
  }
  if (msg.op === 'cancel') { clearReceiver(msg.deliveryId); return; }
}

/** Alle Chunks da → in die eigene Wolke laden + Index-Eintrag, dann bestätigen. */
async function finalizeReceive(st: ReceiverTransfer, sender: string): Promise<void> {
  const id = loadIdentity();
  const deliveryId = st.meta.deliveryId;
  const reply = (op: 'ack') => send(sender, { kind: 'cross-owner-delivery', space_id: st.spaceId, deliveryId, op });
  const replyFail = (error: string) => send(sender, { kind: 'cross-owner-delivery', space_id: st.spaceId, deliveryId, op: 'fail', error });
  try {
    if (!id?.deviceId || !id.privateKeyJwk) { replyFail('no_identity'); return; }
    // Chunks ordnen + zusammensetzen.
    let total = 0;
    for (let i = 0; i <= (st.lastSeq ?? -1); i++) total += st.chunks.get(i)?.length ?? 0;
    const buf = new Uint8Array(total);
    let pos = 0;
    for (let i = 0; i <= (st.lastSeq ?? -1); i++) { const c = st.chunks.get(i); if (c) { buf.set(c, pos); pos += c.length; } }
    const blob = new Blob([buf], { type: 'application/octet-stream' });
    // Name + Herkunfts-Haus-Name mit eigenem Private-Key entschlüsseln (Klartext
    // landet nur lokal im eigenen Index).
    const name = await decryptStringFromSender(id.privateKeyJwk, id.deviceId, st.meta.encName);
    const sourceSpaceName = st.meta.encSourceSpaceName
      ? await decryptStringFromSender(id.privateKeyJwk, id.deviceId, st.meta.encSourceSpaceName)
      : '';
    const stored = await storeIncomingCrossOwnerFile(id.deviceId, {
      name, mimeType: st.meta.mimeType, blob,
      sourceSpaceId: st.spaceId, sourceSpaceFileId: st.meta.sourceSpaceFileId, sourceSpaceName,
    });
    if (!stored) { replyFail('no_cloud'); return; } // Wolke zwischenzeitlich weg
    markReceived(deliveryId); // VOR dem ack — übersteht ein verlorenes ack
    reply('ack');
  } catch {
    replyFail('store_failed');
  }
}
