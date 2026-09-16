/**
 * Pinnwand (11.18) — angepinnte Infos/Links einer Gruppe, EIGENER Bereich
 * (ausdrücklich NICHT im Chat, Aras). Einträge reisen NUR P2P an die Gruppen-
 * Mitglieder (wie Momente / der Bereichs-Schalter-Stand), liegen lokal, nie am
 * Server — auch kein Index. Ein Eintrag gehört zu genau EINER Gruppe
 * (`groupId`); LWW über `updatedAt` je Eintrag. Löschen ist eine `deleted`-
 * Marke (LWW), damit ein Outbox-Nachzügler den gelöschten Eintrag nicht
 * wiederbelebt. Foto/Datei-Anhang folgt (teilt den chunked Anhang-Transport
 * mit den Kosten-Belegen) — dieser erste Bau trägt Text + Link.
 */
import { receiptQueue, stampReceipt, type WithReceipt } from "@/app/lib/circle-receipts";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { listLocalKeys, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";

export interface PinboardEntry {
  id: string;
  groupId: string;
  authorDeviceId: string;
  authorName: ShareableName;
  text?: string;
  link?: string;
  /** Foto-Anhang (11.20): Referenz auf den Blob in IndexedDB; der Blob reist getrennt. */
  photoId?: string;
  photoMime?: string;
  /** Anheft-/Sortier-Reihenfolge (größer = weiter oben). */
  order: number;
  createdAt: string;
  /** LWW-Stempel (Änderung + Löschen). */
  updatedAt: string;
  /** Löschen als LWW-Marke (ein Nachzügler kann nicht wiederbeleben). */
  deleted?: boolean;
}

export const PINBOARD_KEY = localKey("aregoland_pinboard", { travels: "pot", pot: "pinboard_entry" });
/** Deckel — die neuesten N Einträge bleiben (lokaler Gruppen-Speicher). */
const PINBOARD_CAP = 300;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const PINBOARD_PENDING_PREFIX = "aregoland_pinboard_pending_";
const PENDING_PREFIX = PINBOARD_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Pinnwand-Einträge an Mitglieder.",
});
const PENDING_CAP_PER_ROOM = 40;
/** Topf am Daten-Verteiler — der Weg auf meine EIGENEN Geraete (1655). */
const POT_PINBOARD = definePot<PinboardEntry>("pinboard_entry");

export const PINBOARD_EVENT = "aregoland-pinboard-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(PINBOARD_EVENT)); } catch { /* noop */ }
}

function readAll(): PinboardEntry[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return readLocalList<PinboardEntry>(PINBOARD_KEY);
}

/** Ablegen — `false` heisst, die Pinnwand liegt NICHT so da (1409g). */
function writeAll(entries: PinboardEntry[]): boolean {
  return writeLocal(PINBOARD_KEY, JSON.stringify(entries.slice(-PINBOARD_CAP)));
}

function randomId(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `pin-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Sichtbare Einträge einer Gruppe (nicht gelöscht), oberste/neueste zuerst. */
export function loadPinboardEntries(groupId: string): PinboardEntry[] {
  return readAll()
    .filter((e) => e.groupId === groupId && !e.deleted)
    .sort((a, b) => (b.order - a.order) || (a.createdAt < b.createdAt ? 1 : -1));
}

/** Zahl der sichtbaren Einträge — fürs Aktivitäts-Signal des Bereichs. */
export function pinboardCount(groupId: string): number {
  return readAll().filter((e) => e.groupId === groupId && !e.deleted).length;
}

/** Neuen Eintrag anlegen (liefert die Wire-Form für den Fanout). */
export function addOwnPinboardEntry(
  groupId: string,
  input: { text?: string; link?: string; photoId?: string; photoMime?: string },
  me: { deviceId: string; name: ShareableName },
): PinboardEntry | null {
  const now = new Date().toISOString();
  const existing = loadPinboardEntries(groupId);
  const topOrder = existing.length > 0 ? Math.max(...existing.map((e) => e.order)) : 0;
  const entry: PinboardEntry = {
    id: randomId(),
    groupId,
    authorDeviceId: me.deviceId,
    authorName: me.name,
    text: input.text?.trim() || undefined,
    link: input.link?.trim() || undefined,
    photoId: input.photoId,
    photoMime: input.photoMime,
    order: topOrder + 1,
    createdAt: now,
    updatedAt: now,
  };
  const all = readAll();
  all.push(entry);
  // Erst ablegen, dann melden (1409g): der Aufrufer faechert die Rueckgabe an
  // die Gruppe — was hier nicht liegt, darf dort nicht ankommen.
  if (!writeAll(all)) return null;
  notify();
  return entry;
}

/** Eigenen Eintrag löschen (LWW-Marke; liefert die Wire-Form für den Fanout). */
export function removeOwnPinboardEntry(id: string): PinboardEntry | null {
  const all = readAll();
  const idx = all.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const next: PinboardEntry = { ...all[idx], deleted: true, updatedAt: new Date().toISOString() };
  all[idx] = next;
  if (!writeAll(all)) return null;
  notify();
  return next;
}

/**
 * Der reine MERGE — LWW über `updatedAt`, ohne jede Absender-Frage.
 *
 * Herausgelöst (1655), damit der Weg vom Kontakt und der Weg vom eigenen Gerät
 * dieselbe Zusammenführung benutzen. Zwei Fassungen liefen sonst auseinander,
 * und die Pinnwand stünde je nach Weg anders da.
 */
function mergeIncomingPinboardEntry(incoming: PinboardEntry): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  const all = readAll();
  const idx = all.findIndex((e) => e.id === incoming.id);
  if (idx >= 0) {
    if ((all[idx].updatedAt ?? "") >= (incoming.updatedAt ?? "")) return false; // LWW
    all[idx] = incoming;
  } else {
    all.push(incoming);
  }
  if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/**
 * Eingehenden Eintrag übernehmen — Absender-Bindung (Autor konto-gebunden zum
 * Transport-Peer) + Gruppen-Mitgliedschaft + LWW über `updatedAt`.
 */
export function applyReceivedPinboardEntry(incoming: PinboardEntry, transportPeerId: string): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  if (!isSenderAccountProven(incoming.authorDeviceId, transportPeerId)) return false;
  const isMember = loadGroupMembers(incoming.groupId).some(
    (m) => m.deviceId === incoming.authorDeviceId || isSenderAccountProven(m.deviceId, incoming.authorDeviceId),
  );
  if (!isMember) return false;
  if (!mergeIncomingPinboardEntry(incoming)) return false;
  // Auch ein FREMDER Eintrag geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`): der Absender kennt meine Zweitgeräte nur, soweit
  // meine Geräte-Liste bei ihm angekommen ist — und ein gerade offline
  // gewesenes eigenes Gerät bekommt ihn so beim nächsten Treffen.
  mirrorPinboardEntry(incoming);
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel und bei den Momenten).
 */
/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
export function isPinboardEntryCovered(incoming: PinboardEntry): boolean {
  return readAll().some((e) => e.id === incoming?.id && (e.updatedAt ?? "") >= (incoming.updatedAt ?? ""));
}

export function applySyncedPinboardEntry(incoming: PinboardEntry): boolean {
  return mergeIncomingPinboardEntry(incoming);
}

/**
 * Den Stand eines Eintrags an meine anderen Geräte geben.
 *
 * **Was hier NICHT mitreist: die Foto-BYTES.** Am Eintrag hängt nur `photoId`;
 * der Blob liegt in der IndexedDB dieses Geräts (`group-attachments.ts`) und
 * wandert in Chunks über die Mitglieder-Leitungen. Drüben steht darum dieselbe
 * Verfassung, die ein Mitglied hat, solange die Chunks unterwegs sind: Text und
 * Link stehen, an der Bild-Stelle ein Platzhalter. Das ist der ehrliche Rest
 * dieses Baus (**P14**) und ein eigenes Thema, kein stiller Verlust.
 */
function mirrorPinboardEntry(entry: PinboardEntry | null | undefined): void {
  if (!entry) return;
  syncUpsert(POT_PINBOARD, entry);
}

/**
 * Einen Eintrag (neu oder gelöscht) an die Gruppen-Mitglieder-Geräte fächern
 * (der Outbox-Hook fängt das Event, sendet je Gerät, offline → Pending +
 * Weck-Ruf). `recipientDeviceIds` = alle Mitglieder-Geräte. Kein Server.
 */
export function announcePinboardEntry(entry: PinboardEntry | null, recipientDeviceIds: string[]): void {
  if (!entry) return;
  // Meine eigenen Geräte sind NICHT in `recipientDeviceIds` (1655): die Menge
  // kommt aus dem Personen-Index, und der löst Kontakte auf — mein Konto ist
  // kein Kontakt von mir. Sie gehen darum über den Verteiler, und zwar HIER:
  // durch diese eine Stelle läuft jede Änderung an einem Eintrag auf ihrem Weg
  // nach draußen. Damit ist „erreicht die Mitglieder" und „erreicht meine
  // anderen Geräte" EINE Entscheidung statt zweier, die auseinanderlaufen.
  mirrorPinboardEntry(entry);
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-pinboard", { detail: { entry, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadPinboardPending(roomId: string): PinboardEntry[] {
  return readLocalList<PinboardEntry>(PENDING_PREFIX + roomId);
}

function writePinboardPending(roomId: string, items: PinboardEntry[]): boolean {
  return writeLocalList(pendingKey(roomId), items.slice(-PENDING_CAP_PER_ROOM));
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listPinboardPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addPinboardPending(roomId: string, entry: PinboardEntry, ack: AckId = null): boolean {
  const rest = loadPinboardPending(roomId).filter((e) => e.id !== entry.id);
  return writePinboardPending(roomId, [...rest, stampReceipt(entry, "group-area", ack)]);
}

/**
 * 1758l: `ack` is the receipt id the door minted for THIS target, `null` when the
 * target does not acknowledge circle areas — then the own send success clears
 * the entry. Marks live in `_receipt` (`circle-receipts.ts`).
 */
export const pinboardReceipts = receiptQueue<PinboardEntry>("group-area", {
  load: (roomId) => loadPinboardPending(roomId) as WithReceipt<PinboardEntry>[],
  write: writePinboardPending,
});

export function removePinboardPending(roomId: string, id: string, updatedAt: string): void {
  writePinboardPending(roomId, loadPinboardPending(roomId).filter((e) => !(e.id === id && e.updatedAt === updatedAt)));
}

export function listPinboardPendingRooms(): string[] {
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
}

/**
 * Alle Pinnwand-Einträge einer Gruppe LOKAL wegräumen — hart, ohne Fanout und
 * ohne LWW-Marke: das ist kein „für alle löschen", sondern das Aufräumen beim
 * eigenen Austritt (11.26). Die anderen Mitglieder behalten ihre Einträge.
 * Räumt auch die noch wartenden Einträge dieser Gruppe aus allen Outboxen —
 * sonst schickte der nächste Reconnect Inhalte einer Gruppe nach, die es hier
 * nicht mehr gibt. Liefert die Foto-Ids der entfernten Einträge.
 */
export function removeGroupPinboardLocal(groupId: string): string[] {
  const all = readAll();
  const gone = all.filter((e) => e.groupId === groupId);
  if (gone.length > 0) {
    writeAll(all.filter((e) => e.groupId !== groupId));
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`).
    // Sie ist nicht nur Bequemlichkeit: ein Schwestergerät, das die Räumung noch
    // nicht mitbekommen hat, bietet seinen Bestand beim nächsten Treffen an —
    // ohne Notiz käme die Pinnwand der verlassenen Gruppe hier zurück und läge
    // als unsichtbare Waise da (**R6**).
    if (!applyingSynced) for (const e of gone) syncRemove(POT_PINBOARD, e.id);
  }
  for (const roomId of listPinboardPendingRooms()) {
    const items = loadPinboardPending(roomId);
    const rest = items.filter((e) => e.groupId !== groupId);
    if (rest.length !== items.length) writePinboardPending(roomId, rest);
  }
  return gone.map((e) => e.photoId).filter((id): id is string => !!id);
}

/**
 * Die Pinnwand-Einträge einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupPinboardLocal}: derselbe Bestand, nur unter einer anderen
 * Gruppe. Liefert die Zahl der umgeschriebenen Einträge.
 *
 * Die Warteschlangen ziehen NICHT mit um — ein dort wartender Eintrag ginge an
 * eine Gruppe, die der Empfänger noch nicht hat, und fiele dort fail-closed
 * durch. Sie werden mit der alten Kennung geräumt (`purgeGroupContentLocal`
 * läuft im Anschluss an den Umzug).
 */
export function moveGroupPinboardLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const all = readAll();
  let n = 0;
  const next = all.map((e) => (e?.groupId === from ? (n++, { ...e, groupId: to }) : e));
  if (n === 0) return 0;
  writeAll(next);
  notify();
  if (!applyingSynced) for (const e of next) { if (e?.groupId === to) mirrorPinboardEntry(e); }
  return n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Einen Eintrag LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropEntryLocal(id: string): boolean {
  const all = readAll();
  const rest = all.filter((e) => e.id !== id);
  if (rest.length === all.length) return false;
  if (!writeAll(rest)) return false;
  notify();
  return true;
}

let pinboardSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initPinboardSync(): void {
  if (pinboardSyncWired) return;
  pinboardSyncWired = true;
  registerSyncPot<PinboardEntry>({
    pot: POT_PINBOARD,
    idOf: (e) => e?.id ?? "",
    updatedAtOf: (e) => e?.updatedAt ?? e?.createdAt ?? "",
    applyUpsert: (e) => applySyncedPinboardEntry(e),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropEntryLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => readAll(),
  });
  syncBackfillOnce(POT_PINBOARD, () => readAll());
}
