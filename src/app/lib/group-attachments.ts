/**
 * Gemeinsamer Anhang-Transport für Gruppen-Objekte (11.20) — Foto/Datei an
 * einem Pinnwand-Eintrag (11.18) ODER einem Kosten-Beleg (11.21). EIN Weg, zwei
 * Nutzer: der Anhang reist NUR P2P an die Gruppen-Mitglieder, in 14-KB-Chunks
 * (wie Chat-Dateien/Momente-Medien), liegt lokal in IndexedDB (nicht in
 * localStorage — sonst Quota), nie am Server — auch kein Index.
 *
 * Am Objekt hängt nur eine kleine Referenz (`attachmentId` + `mime`); der Blob
 * selbst wandert getrennt. Fehlt der Blob beim Empfänger noch (Chunks unterwegs
 * / offline), zeigt die UI einen Platzhalter, bis er da ist.
 *
 * Die EIGENEN anderen Geräte stehen in keiner Empfänger-Menge. Sie holen die
 * Bytes auf Antippen über denselben Rückholweg wie ein Chat-Anhang (10.14a):
 * dieser Speicher meldet, was er hält, in den Halter-Topf (`media-holders.ts`),
 * und `mreq` am Byte-Transport beantwortet seine Kennungen mit.
 */

import { houseRoles, houseText } from "@/app/lib/core/house-core";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { deliveryFanOut } from "@/app/lib/delivery-targets";
import { ATTACHMENT_ID_RE } from "@/app/lib/day-wire-guard";
import { announceCirclePending, stampReceipt, type WithReceipt } from "@/app/lib/circle-receipts";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { ATTACHMENT_NOT_STORED_WHY, FILED, notYetFiled, type ReceiptVerdict } from "@/app/lib/receipt-verdict";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";
import { parseRoomTaskPhotoContainer } from "@/app/lib/room-tasks";

/**
 * Card 11 (4006): the records run in the core — the queue of every line and
 * the orphan run's record (`core/src/cards/circle/attachments.rs`, cards
 * module), the sender binding (`attachment_head.rs`, start module: the line
 * asks it at every head). The functions below are adapters; the keys are
 * declared here for the store door (card 0.78).
 *
 * The bytes stay here, in IndexedDB: the core has no door there (11.37). So do
 * which container still lives (the group and task stores answer), the receipt
 * marks of a queued entry (`circle-receipts.ts`), the events, a fresh id
 * (randomness) and the holder notices. Before the cards module stands the
 * queue reads empty — the flush and the state lines try again once it does.
 */

const DB_NAME = "aregoland-attachments";
const STORE = "blobs";
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const ATTACHMENT_PENDING_PREFIX = "aregoland_attachment_pending_";
const PENDING_PREFIX = ATTACHMENT_PENDING_PREFIX;
localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung mit den Kennungen noch nicht zugestellter Anhänge.",
});
/*
 * Waiting attachments per line: 200 at most (the core's
 * `PENDING_CAP_PER_ROOM`); an entry is only an id, the bytes lie in IndexedDB.
 * 2944e #19: until then `slice(-20)` silently threw the OLDEST out at the 21st
 * — it never arrived, and nobody knew. Now everything queued stays, and only an
 * attachment over the (generous) cap is refused — with `false`.
 */

export const ATTACHMENT_EVENT = "aregoland-attachment-changed";

/** Form einer Anhang-Kennung ({@link newAttachmentId}: „att-" + 20 Hex) — eine
 *  Quelle mit der Eingangs-Prüfung des Anhang-Kopfs (`day-wire-guard.ts`). */
export { ATTACHMENT_ID_RE };

export interface AttachmentBlob {
  /** Komprimierte DataURL (Foto: JPEG; sonstige Datei: base64-DataURL). */
  dataUrl: string;
  mime: string;
  /** Zuordnung zum Container (für die Empfangs-Bindung): Gruppen-ID — bzw. bei
   *  `scope: 'task'` die Task-ID der Freigabe-Aufgabe (5.60). */
  groupId: string;
  /** Woran der Anhang hängt (fehlend = `group`, Bestand 11.20). Liegt AM Blob,
   *  damit der Offline-Flush (liest per Id aus IndexedDB nach) den richtigen
   *  Empfangs-Prüfpfad mitsendet. */
  scope?: 'group' | 'task';
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(ATTACHMENT_EVENT)); } catch { /* noop */ }
}

// ── Halter-Meldung (Rückholweg, 10.14a) ──────────────────────────────────────

/** Wer wissen will, welche Anhänge dieses Gerät hält. Gesetzt von `media-holders.ts`. */
export type AttachmentHoldingListener = (attachmentId: string, held: boolean) => void;

let holdingListener: AttachmentHoldingListener | null = null;

/** Dasselbe Muster wie `setChatMediaHoldingListener`: gemeldet wird am Speicher-Punkt. */
export function setAttachmentHoldingListener(fn: AttachmentHoldingListener | null): void {
  holdingListener = fn;
}

function notifyHolding(id: string, held: boolean): void {
  try { holdingListener?.(id, held); } catch { /* der Speicher ist geschrieben — die Meldung ist Nebensache */ }
}

// ── IndexedDB (Blob-Speicher) ────────────────────────────────────────────────

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        // 4483: closed by the browser (storage cleared, disk error) — opened anew next time.
        req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
  const opening = dbPromise;
  // 4483: a failed open is not kept either.
  dbPromise.catch(() => { if (dbPromise === opening) dbPromise = null; });
  return dbPromise;
}

/**
 * Blob speichern (put by attachmentId). `true` = liegt wirklich da; erst dann
 * meldet dieses Gerät sich als Halter (P16).
 */
export async function putAttachment(id: string, blob: AttachmentBlob): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      // 2944e #19: eine abgebrochene Transaktion (Quota, Tab schliesst) meldet
      // sich NUR über `onabort` — ohne ihn blieb das Versprechen ewig offen.
      tx.onabort = () => reject(tx.error ?? new Error("attachment tx aborted"));
    });
  } catch {
    return false; // Quota/IDB-Fehler: der Anhang fehlt dann, der Text bleibt
  }
  notifyHolding(id, true);
  notify();
  return true;
}

/**
 * One blob dropped on this device (5265: a photo taken off a subject). The
 * reference is gone already; other devices drop their copy with the group
 * (`deleteAttachmentsForGroup`) or the orphan run. Also out of the waiting
 * outboxes, so a dropped photo is not sent on. A failed delete leaves the
 * bytes — the safe side.
 */
export async function deleteAttachment(id: string): Promise<void> {
  if (!id) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    return;
  }
  notifyHolding(id, false);
  dropAttachmentsFromPending([id]);
  notify();
}

/**
 * Einen EMPFANGENEN Anhang ablegen — nur, wenn unter der Kennung noch nichts
 * liegt (2944e #2). `put` überschrieb: ein Mitglied konnte mit der Kennung
 * eines fremden Beweis-Fotos dessen Bytes ersetzen. Eine Kennung wird einmal
 * vergeben ({@link newAttachmentId}); ein Nachsenden bringt dieselben Bytes,
 * also ändert das Liegenlassen nichts. `true` = liegt (jetzt oder schon) da.
 */
export async function putReceivedAttachment(id: string, blob: AttachmentBlob): Promise<boolean> {
  if (!ATTACHMENT_ID_RE.test(id)) return false;
  let stored = false;
  try {
    const db = await openDb();
    stored = await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      let added = false;
      const probe = store.getKey(id);
      probe.onsuccess = () => {
        if (probe.result !== undefined) return; // liegt schon — nicht überschreiben
        store.add(blob, id);
        added = true;
      };
      tx.oncomplete = () => resolve(added);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("attachment tx aborted"));
    });
  } catch {
    return false;
  }
  if (stored) {
    notifyHolding(id, true);
    notify();
  }
  return true;
}

/**
 * 2950q: einen empfangenen Anhang ablegen und sagen, ob dafür eine Quittung
 * hinausgeht. Nur ein Anhang, der wirklich liegt (jetzt oder schon), ist
 * `yes`; ein voller oder unerreichbarer Speicher ist `not-yet` — der Absender
 * behält ihn und schickt ihn wieder, statt ihn für zugestellt zu halten.
 */
export async function fileReceivedAttachment(id: string, blob: AttachmentBlob): Promise<ReceiptVerdict> {
  return (await putReceivedAttachment(id, blob)) ? FILED : notYetFiled(ATTACHMENT_NOT_STORED_WHY);
}

/** Blob laden (null, wenn noch nicht da). */
export async function getAttachment(id: string): Promise<AttachmentBlob | null> {
  try {
    const db = await openDb();
    return await new Promise<AttachmentBlob | null>((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve((req.result as AttachmentBlob) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}

export async function hasAttachment(id: string): Promise<boolean> {
  return (await getAttachment(id)) !== null;
}

/** Alle Kennungen, zu denen hier Bytes liegen — für den Abgleich des Halter-Topfs. */
export async function listAttachmentIds(): Promise<string[]> {
  const db = await openDb();
  return await new Promise<string[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAllKeys();
    req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
    req.onerror = () => reject(req.error);
  });
}

// ── Fanout ───────────────────────────────────────────────────────────────────

/**
 * Einen Anhang an die Container-Mitglieder-Geräte fächern (der Outbox-Hook
 * fängt das Event, chunkt + sendet je Gerät, offline → Pending + Weck-Ruf).
 * Der Blob reist im Event mit (in-memory); offline wird er über die Id aus
 * IndexedDB nachgelesen. Kein Server.
 *
 * Die übergebenen Kennungen sind ANKER: jede wird hier über die Empfänger-Tür
 * ({@link deliveryFanOut}) um die belegten Geschwister-Geräte ihrer Person
 * erweitert. Das steht an der Senke und nicht beim Aufrufer, weil ein Aufrufer
 * es vergessen kann — die Freigabe-Aufgabe (5.60) gab je Person genau die eine
 * hinterlegte Kennung weiter, und der Urheber sah auf seinem Zweitgerät das
 * Foto nie. Wer schon aufgefächert übergibt (Kreis: `recipientDevicesOf`),
 * bekommt dieselbe Menge zurück. Die EIGENEN anderen Geräte sind hier nicht
 * drin: meine Liste ist keine Kontakt-Liste und damit keine Quelle der Tür.
 */
export function announceAttachment(
  attachmentId: string,
  blob: AttachmentBlob,
  recipientDeviceIds: string[],
  /**
   * 3347g: a task's proof goes as the identity the task speaks as
   * (`itemSpeakerOf`) — the same one its report goes as. Without it the
   * attachment went from the page while the report went as the profile, and
   * the recipient could tie page and profile together.
   */
  speakerDeviceId?: string,
): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-attachment", {
      detail: {
        attachmentId, dataUrl: blob.dataUrl, mime: blob.mime, groupId: blob.groupId, scope: blob.scope,
        ...(speakerDeviceId ? { speakerDeviceId } : {}),
        recipientDeviceIds: deliveryFanOut(recipientDeviceIds),
      },
    }));
  } catch { /* noop */ }
}

export function newAttachmentId(): string {
  return attachmentIdOf(Array.from(crypto.getRandomValues(new Uint8Array(10))));
}

/** `att-` and the ten random bytes in lower hex. */
export function attachmentIdOf(random: number[]): string {
  return houseRoles<string>("attachmentIdOf", { random: houseText(random) });
}

/** What the orphan run lists of one stored blob: its container and kind. */
export function attachmentListingEntry(key: unknown, blob: AttachmentBlob | undefined): { id: string; container: string; scope: 'group' | 'task' } {
  // 4014e: the record rule is the core's (`core/src/cards/house/group_fanout.rs`).
  return houseRoles("attachmentListingEntry", { key: houseText(key), blob: houseText(blob) });
}

// ── Pending-Outbox (Mitglied offline) — nur die Id, Blob liegt in IndexedDB ──

/**
 * Ein wartender Anhang je Leitung. 2950q: er wartet auf die Quittung des
 * Empfängers (Zeile `group-area`, Marken in `_receipt`) — die kommt erst, wenn
 * die Bytes dort im Speicher liegen. Container und Art stehen dabei, damit die
 * Zeile über der Gruppenliste weiß, zu welchem Kreis er gehört.
 */
export interface PendingAttachment {
  attachmentId: string;
  groupId?: string;
  scope?: 'group' | 'task';
}

/** A writer's answer: `ok` as the web's returned, `told` = a write was tried (the state lines re-read). */
function told(done: { ok: boolean; told: boolean }): boolean {
  if (done.told) announceCirclePending();
  return done.ok;
}

/** Before 2950q only the id lay there — without marks, its own send clears it. */
export function loadAttachmentPending(roomId: string): WithReceipt<PendingAttachment>[] {
  if (!cardsReady()) return [];
  return JSON.parse(circleRead<string>("attachments", { q: "pending", room: roomId })) as WithReceipt<PendingAttachment>[];
}

export function writeAttachmentPending(roomId: string, items: WithReceipt<PendingAttachment>[]): boolean {
  return told(circleAct("attachments", { op: "write", room: roomId, items: jsonOrNull(items) }));
}

/**
 * 1445: `false` = die Anhang-Kennung liegt NICHT dauerhaft in der
 * Warteschlange. Der Anhang ist hier ein Sonderfall — die BYTES liegen in
 * IndexedDB und werden weiter angenommen, während der localStorage schon voll
 * ist. Verloren geht der Eintrag, der auf sie zeigt: ein verwaister Anhang, den
 * nichts mehr findet, belegt Platz, ohne jemandem zu nützen. Der abgelehnte
 * Stand bleibt darum diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listAttachmentPendingRooms()` sieht den Raum weiter.
 */
export function addAttachmentPending(roomId: string, item: PendingAttachment, ack: AckId = null): boolean {
  // 2944e #19: voll heisst abweisen und es sagen — nicht still den ältesten opfern.
  return told(circleAct("attachments", {
    op: "add", room: roomId, item: jsonOrNull(item), stamped: jsonOrNull(stampReceipt(item, "group-area", ack)),
  }));
}

export function removeAttachmentPending(roomId: string, attachmentId: string): void {
  told(circleAct("attachments", { op: "remove", room: roomId, id: jsonOrNull(attachmentId) }));
}

export function listAttachmentPendingRooms(): string[] {
  if (!cardsReady()) return [];
  return circleRead<string[]>("attachments", { q: "rooms" });
}

/** Take these attachments out of every line's queue (their bytes are gone). */
export function dropAttachmentsFromPending(ids: string[]): void {
  const { told: n } = circleAct<{ told: number }>("attachments", { op: "drop", ids: jsonOrNull(ids) });
  for (let i = 0; i < n; i++) announceCirclePending();
}

/**
 * 6929: the task `taskId` was withdrawn from the member behind `roomId` — its
 * photos still waiting there go too. The queue is the cards module's; a flush
 * waits for that module as well, so nothing overtakes this.
 */
export function withdrawTaskAttachments(roomId: string, taskId: string): void {
  void whenCards()
    .then(() => { told(circleAct("attachments", { op: "withdraw", room: roomId, task: taskId })); })
    .catch((err) => { console.warn("[6929] waiting photos of a withdrawn task stay queued", err); });
}

/**
 * The sender binding of an attachment (2944e #2, 5.60), at its head and again
 * once it is whole: the claimed sender must be the line's peer by account,
 * and a member of the container — the group's member list, or for
 * `scope: 'task'` the shared task's invited members and its author.
 */
export function isAttachmentSenderAdmitted(
  info: { senderDeviceId: string; groupId: string; scope?: 'group' | 'task' },
  peerId: string | null,
): boolean {
  return circleAsk<boolean>("attachmentHead", { q: "admit", info: JSON.stringify(info), peer: peerId });
}

/**
 * Alle Anhang-Blobs eines Containers (Gruppe bzw. Freigabe-Aufgabe) löschen —
 * Aufräumen beim eigenen Austritt (11.26). Geht über den ganzen Speicher statt
 * über die Ids am Objekt: ein Blob, dessen Eintrag schon weg ist, wäre sonst
 * eine Waise, die niemand mehr findet — genau das, was liegen bleiben würde.
 * Liefert die Ids der gelöschten Blobs, damit der Aufrufer sie auch aus den
 * wartenden Outboxen nehmen kann.
 *
 * 7128: only blobs of the named `scope`. Who shares a task chooses its id, so a
 * task may carry the id of a group: its end must not take the group's photos.
 */
export async function deleteAttachmentsForGroup(groupId: string, scope: 'group' | 'task'): Promise<string[]> {
  if (!groupId) return [];
  return deleteBlobs((_id, blob) => blob.groupId === groupId && (blob.scope ?? 'group') === scope);
}

/**
 * The photos of a day task that is gone (its id is their container). A shared
 * task's id comes from its sharer: one that reads as a house task's photo
 * container takes nothing — those go only with the house task itself.
 */
export async function deleteTaskAttachments(taskId: string): Promise<string[]> {
  if (!taskId) return [];
  await whenCards();
  return parseRoomTaskPhotoContainer(taskId) ? [] : deleteAttachmentsForGroup(taskId, 'task');
}

/**
 * 7128: the photos an ended share named, each only where it lies as a photo of
 * exactly that share's task — ids and task come from the sharer, so neither
 * alone may delete anything.
 */
export async function deleteNamedTaskPhotos(named: readonly { task: string; photo: string }[]): Promise<string[]> {
  await whenCards();
  const task = new Map(named.filter((p) => !parseRoomTaskPhotoContainer(p.task)).map((p) => [p.photo, p.task]));
  if (task.size === 0) return [];
  return deleteBlobs((id, blob) => blob.scope === 'task' && task.get(id) === blob.groupId);
}

/** Deletes every blob `goes` says yes to, and what still waits to be sent of it. */
async function deleteBlobs(goes: (id: string, blob: AttachmentBlob) => boolean): Promise<string[]> {
  await whenCards();
  const removed: string[] = [];
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const blob = cursor.value as AttachmentBlob | undefined;
        if (blob && goes(String(cursor.key), blob)) {
          removed.push(String(cursor.key));
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch { /* IDB nicht erreichbar — dann bleiben die Bytes liegen */ }
  for (const id of removed) notifyHolding(id, false);
  if (removed.length > 0) {
    dropAttachmentsFromPending(removed);
    notify();
  }
  return removed;
}

/**
 * Alle Anhang-Blobs einer Gruppe auf eine NEUE Kennung umschreiben (Umzug,
 * 1414). Gegenstück zu {@link deleteAttachmentsForGroup}: dieselben Bytes unter
 * derselben Anhang-Id, nur mit neuer Gruppen-Zuordnung. Liefert die Zahl der
 * umgeschriebenen Blobs.
 *
 * Die Id bleibt, weil die Einträge, die auf sie zeigen (Pinnwand-Foto,
 * Kosten-Beleg), sie behalten — sie ziehen nur ihre Gruppe um. Nur das Feld
 * `groupId` im Blob wandert, sonst wäre das Bild nach dem Umzug eine Waise, die
 * die nächste Räumung der alten Kennung mitnimmt.
 */
export async function moveAttachmentsForGroup(from: string, to: string): Promise<number> {
  if (!from || !to || from === to) return 0;
  let moved = 0;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const blob = cursor.value as AttachmentBlob | undefined;
        if (blob?.groupId === from) {
          cursor.update({ ...blob, groupId: to });
          moved++;
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch { /* IDB nicht erreichbar — dann bleiben die Bytes, wo sie sind */ }
  if (moved > 0) notify();
  return moved;
}

// ── Waisen-Lauf (2950d) ─────────────────────────────────────────────────────
//
// Ein Blob fällt bis dahin nur mit seinem GANZEN Container
// ({@link deleteAttachmentsForGroup} beim Austritt). Lief das nicht durch (die
// Räumung ist `void`, IDB kurz nicht erreichbar, App zu), oder kam ein Anhang
// für einen Container an, den es hier später nicht mehr gibt (Aufgabe gelöscht,
// Gruppe nach einem Umzug unter alter Kennung), lag er für immer. Der Lauf hier
// räumt GENAU das: Blobs, deren Container dieses Gerät nicht mehr kennt — und
// erst, wenn er beim ersten Sehen UND nach einer Frist noch verwaist ist. Ein
// Blob mit lebendem Container bleibt immer liegen: welcher Eintrag auf ihn
// zeigt, weiß nur sein Modul (Pinnwand, Kosten, Stundenplan, Tag), und ein
// geratenes „zeigt nichts mehr drauf" wäre ein verlorenes Foto.

localKey("aregoland_attachment_orphans", {
  stays: "cache",
  why: "Wann der Waisen-Lauf einen Anhang ohne Container zuerst sah — er räumt erst nach einer Frist.",
});
// A blob must be orphaned 14 days before it falls (the core's `ORPHAN_GRACE_MS`)
// — that covers a move or a rejoin.

/**
 * Blobs ohne lebenden Container löschen (nach der Frist von 14 Tagen, im Kern).
 * `isLiveContainer` sagt, ob es die Gruppe bzw. (bei `scope: 'task'`) die
 * Aufgabe hier noch gibt; wirft er, wird nichts geräumt. Liefert die Kennungen
 * der gelöschten Blobs.
 */
export async function sweepOrphanedAttachments(
  isLiveContainer: (containerId: string, scope: 'group' | 'task') => boolean,
  now: number = Date.now(),
): Promise<string[]> {
  let doomed: string[] = [];
  try {
    await whenCards();
    const db = await openDb();
    // Erst lesen, dann entscheiden: der Rückruf läuft nicht in der Transaktion.
    // Ein Cursor, kein `getAll` — die DataURLs aller Anhänge auf einmal im
    // Speicher wären beim Start ein Ausschlag; gemerkt wird nur der Container.
    const all = await new Promise<{ id: string; container: string; scope: 'group' | 'task' }[]>((resolve, reject) => {
      const out: { id: string; container: string; scope: 'group' | 'task' }[] = [];
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(out); return; }
        out.push(attachmentListingEntry(cursor.key, cursor.value as AttachmentBlob | undefined));
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error("attachment listing aborted"));
    });
    doomed = noteOrphanedAttachments(all.map(({ id, container, scope }) => ({ id, live: !!container && isLiveContainer(container, scope) })), now);
    if (doomed.length > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        for (const id of doomed) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    }
  } catch {
    return []; // nicht aufräumen ist die sichere Seite
  }
  for (const id of doomed) notifyHolding(id, false);
  if (doomed.length > 0) {
    dropAttachmentsFromPending(doomed);
    notify();
  }
  return doomed;
}

/**
 * The orphan run's record (2950d): which blobs stand without a living
 * container now (`live: false`), when it first saw each, and which have been
 * orphaned past the grace of 14 days — those it returns, for the caller to
 * delete. The record keeps only the orphans still in their grace.
 */
export function noteOrphanedAttachments(listing: { id: string; live: boolean }[], now: number): string[] {
  return JSON.parse(circleAct<string>("attachments", { op: "orphans", listing: jsonOrNull(listing), now })) as string[];
}
