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

// Für den Waisen-Lauf (2950d, unten).
import { localKey, readLocal, writeLocal, type LocalKey } from "@/app/lib/local-store";
import { listLocalKeys, readLocalList, writeLocalList, localKeyFamily } from "@/app/lib/local-store";
import { deliveryFanOut } from "@/app/lib/delivery-targets";
import { ATTACHMENT_ID_RE } from "@/app/lib/day-wire-guard";
import { announceCirclePending, stampReceipt, type WithReceipt } from "@/app/lib/circle-receipts";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { ATTACHMENT_NOT_STORED_WHY, FILED, notYetFiled, type ReceiptVerdict } from "@/app/lib/receipt-verdict";

const DB_NAME = "aregoland-attachments";
const STORE = "blobs";
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const ATTACHMENT_PENDING_PREFIX = "aregoland_attachment_pending_";
const PENDING_PREFIX = ATTACHMENT_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung mit den Kennungen noch nicht zugestellter Anhänge.",
});
/**
 * Höchstzahl wartender Anhänge je Leitung. Ein Eintrag ist nur eine Kennung
 * (die Bytes liegen in IndexedDB). 2944e #19: bis dahin warf `slice(-20)` beim
 * 21. Anhang still den ÄLTESTEN aus der Warteschlange — er kam nie an, und
 * niemand erfuhr es. Jetzt bleibt alles Vorgemerkte liegen, und erst ein
 * Anhang über dem (großzügigen) Deckel wird abgewiesen — mit `false`.
 */
const PENDING_CAP_PER_ROOM = 200;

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
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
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
  const r = crypto.getRandomValues(new Uint8Array(10));
  return `att-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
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

export function loadAttachmentPending(roomId: string): WithReceipt<PendingAttachment>[] {
  return readLocalList<unknown>(PENDING_PREFIX + roomId).flatMap((x): WithReceipt<PendingAttachment>[] => {
    // Vor 2950q lag nur die Kennung da — ohne Marken räumt sie der eigene Sende-Erfolg.
    if (typeof x === "string") return [{ attachmentId: x }];
    if (x && typeof x === "object" && typeof (x as PendingAttachment).attachmentId === "string") return [x as WithReceipt<PendingAttachment>];
    return [];
  });
}

export function writeAttachmentPending(roomId: string, items: WithReceipt<PendingAttachment>[]): boolean {
  const ok = writeLocalList(pendingKey(roomId), items);
  announceCirclePending();
  return ok;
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
  const all = loadAttachmentPending(roomId);
  if (all.some((x) => x.attachmentId === item.attachmentId)) return true;
  // 2944e #19: voll heisst abweisen und es sagen — nicht still den ältesten opfern.
  if (all.length >= PENDING_CAP_PER_ROOM) return false;
  return writeAttachmentPending(roomId, [...all, stampReceipt(item, "group-area", ack)]);
}

export function removeAttachmentPending(roomId: string, attachmentId: string): void {
  writeAttachmentPending(roomId, loadAttachmentPending(roomId).filter((x) => x.attachmentId !== attachmentId));
}

export function listAttachmentPendingRooms(): string[] {
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
}

/**
 * Alle Anhang-Blobs eines Containers (Gruppe bzw. Freigabe-Aufgabe) löschen —
 * Aufräumen beim eigenen Austritt (11.26). Geht über den ganzen Speicher statt
 * über die Ids am Objekt: ein Blob, dessen Eintrag schon weg ist, wäre sonst
 * eine Waise, die niemand mehr findet — genau das, was liegen bleiben würde.
 * Liefert die Ids der gelöschten Blobs, damit der Aufrufer sie auch aus den
 * wartenden Outboxen nehmen kann.
 */
export async function deleteAttachmentsForGroup(groupId: string): Promise<string[]> {
  if (!groupId) return [];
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
        if (blob?.groupId === groupId) {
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
    for (const roomId of listAttachmentPendingRooms()) {
      const items = loadAttachmentPending(roomId);
      const keep = items.filter((x) => !removed.includes(x.attachmentId));
      if (keep.length !== items.length) writeAttachmentPending(roomId, keep);
    }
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

const ORPHANS_KEY = localKey("aregoland_attachment_orphans", {
  stays: "cache",
  why: "Wann der Waisen-Lauf einen Anhang ohne Container zuerst sah — er räumt erst nach einer Frist.",
});
/** So lange muss ein Blob verwaist sein, bevor er fällt — deckt einen Umzug oder Wieder-Beitritt. */
const ORPHAN_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Blobs ohne lebenden Container löschen (nach {@link ORPHAN_GRACE_MS}).
 * `isLiveContainer` sagt, ob es die Gruppe bzw. (bei `scope: 'task'`) die
 * Aufgabe hier noch gibt; wirft er, wird nichts geräumt. Liefert die Kennungen
 * der gelöschten Blobs.
 */
export async function sweepOrphanedAttachments(
  isLiveContainer: (containerId: string, scope: 'group' | 'task') => boolean,
  now: number = Date.now(),
): Promise<string[]> {
  const seenBefore = readLocalRecord(ORPHANS_KEY);
  const seen: Record<string, number> = {};
  const doomed: string[] = [];
  try {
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
        const blob = cursor.value as AttachmentBlob | undefined;
        out.push({
          id: String(cursor.key),
          container: typeof blob?.groupId === "string" ? blob.groupId : "",
          scope: blob?.scope === "task" ? "task" : "group",
        });
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error("attachment listing aborted"));
    });
    for (const { id, container, scope } of all) {
      if (container && isLiveContainer(container, scope)) continue;
      const first = typeof seenBefore[id] === "number" ? seenBefore[id] : now;
      if (now - first >= ORPHAN_GRACE_MS) doomed.push(id);
      else seen[id] = first;
    }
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
  writeLocal(ORPHANS_KEY, JSON.stringify(seen));
  for (const id of doomed) notifyHolding(id, false);
  if (doomed.length > 0) {
    for (const roomId of listAttachmentPendingRooms()) {
      const items = loadAttachmentPending(roomId);
      const keep = items.filter((x) => !doomed.includes(x.attachmentId));
      if (keep.length !== items.length) writeAttachmentPending(roomId, keep);
    }
    notify();
  }
  return doomed;
}

function readLocalRecord(key: LocalKey): Record<string, number> {
  try {
    const raw = JSON.parse(readLocal(key) ?? "{}") as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, number> : {};
  } catch {
    return {};
  }
}
