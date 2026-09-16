/**
 * „Wer bringt was" (11.19) — eine geteilte Liste beanspruchbarer Posten je
 * Gruppe (Grillfest: Salat, Getränke, Kohle). Jeder Posten kann von EINEM
 * Mitglied beansprucht werden („Ich bring's"). Reist NUR P2P an die Gruppen-
 * Mitglieder (wie Pinnwand/Momente), liegt lokal, nie am Server — kein Index.
 *
 * Merge: EIN Paket trägt die ganze Liste; der Empfänger merged PRO FELD und PRO
 * POSTEN per LWW (jeder Posten hat sein eigenes `updatedAt`). So überleben zwei
 * gleichzeitige Claims auf VERSCHIEDENE Posten beide (verschiedene Posten-Ids);
 * beim selben Posten gewinnt der neuere Claim. Titel/Löschen tragen eigene
 * Zeitstempel (`titleUpdatedAt`/`deletedAt`). Posten werden nie hart gelöscht,
 * sondern `removed`-markiert (LWW), damit ein Nachzügler nichts wiederbelebt.
 */
import { receiptQueue, stampReceipt, type WithReceipt } from "@/app/lib/circle-receipts";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { listLocalKeys, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";

export interface BringItem {
  id: string;
  label: string;
  claimedByDeviceId?: string;
  claimedByName?: ShareableName;
  /** LWW-Stempel je Posten (Claim, Umbenennen, Entfernen). */
  updatedAt: string;
  removed?: boolean;
}

export interface BringList {
  id: string;
  groupId: string;
  title: string;
  /** LWW-Stempel für den Titel. */
  titleUpdatedAt: string;
  items: BringItem[];
  createdBy: string;
  createdAt: string;
  deleted?: boolean;
  deletedAt?: string;
}

export const BRING_KEY = localKey("aregoland_bring_lists", { travels: "pot", pot: "bring_list" });
const BRING_CAP = 200;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const BRING_PENDING_PREFIX = "aregoland_bring_pending_";
const PENDING_PREFIX = BRING_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für „Wer bringt was“-Pakete an Mitglieder.",
});
const PENDING_CAP_PER_ROOM = 40;
/** Topf am Daten-Verteiler — der Weg auf meine EIGENEN Geraete (1655). */
const POT_BRING = definePot<BringList>("bring_list");

export const BRING_EVENT = "aregoland-bring-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(BRING_EVENT)); } catch { /* noop */ }
}

function readAll(): BringList[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return readLocalList<BringList>(BRING_KEY);
}

/** Ablegen — `false` heisst, die Listen liegen NICHT so da (1409g). */
function writeAll(lists: BringList[]): boolean {
  return writeLocal(BRING_KEY, JSON.stringify(lists.slice(-BRING_CAP)));
}

function rid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Sichtbare Listen einer Gruppe (nicht gelöscht), neueste zuerst; Posten ohne entfernte. */
export function loadBringLists(groupId: string): BringList[] {
  return readAll()
    .filter((l) => l.groupId === groupId && !l.deleted)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((l) => ({ ...l, items: l.items.filter((i) => !i.removed) }));
}

/** Zahl der sichtbaren Listen — fürs Aktivitäts-Signal des Bereichs. */
export function bringListCount(groupId: string): number {
  return readAll().filter((l) => l.groupId === groupId && !l.deleted).length;
}

/** Interne Mutation einer Liste; schreibt + notify + liefert die neue Liste. */
function mutateList(listId: string, fn: (l: BringList) => BringList): BringList | null {
  const all = readAll();
  const idx = all.findIndex((l) => l.id === listId);
  if (idx < 0) return null;
  const next = fn(all[idx]);
  all[idx] = next;
  // Erst ablegen, dann melden (1409g): der Aufrufer faechert die Rueckgabe an
  // die Gruppe.
  if (!writeAll(all)) return null;
  notify();
  return next;
}

/** Neue „Wer bringt was"-Liste anlegen (liefert die Wire-Form für den Fanout). */
export function createBringList(
  groupId: string,
  title: string,
  itemLabels: string[],
  me: { deviceId: string },
): BringList | null {
  const now = new Date().toISOString();
  const list: BringList = {
    id: rid("bring"),
    groupId,
    title: title.trim() || "—",
    titleUpdatedAt: now,
    items: itemLabels
      .map((l) => l.trim())
      .filter(Boolean)
      .map((label) => ({ id: rid("bi"), label, updatedAt: now })),
    createdBy: me.deviceId,
    createdAt: now,
  };
  const all = readAll();
  all.push(list);
  if (!writeAll(all)) return null;
  notify();
  return list;
}

/** Einen Posten hinzufügen. */
export function addBringItem(listId: string, label: string): BringList | null {
  const trimmed = label.trim();
  if (!trimmed) return null;
  return mutateList(listId, (l) => ({
    ...l,
    items: [...l.items, { id: rid("bi"), label: trimmed, updatedAt: new Date().toISOString() }],
  }));
}

/** Einen Posten beanspruchen (claimer) oder freigeben (null). */
export function setBringClaim(
  listId: string,
  itemId: string,
  claimer: { deviceId: string; name: ShareableName } | null,
): BringList | null {
  const now = new Date().toISOString();
  return mutateList(listId, (l) => ({
    ...l,
    items: l.items.map((i) =>
      i.id === itemId
        ? { ...i, claimedByDeviceId: claimer?.deviceId, claimedByName: claimer?.name, updatedAt: now }
        : i,
    ),
  }));
}

/** Einen Posten entfernen (removed-LWW-Marke). */
export function removeBringItem(listId: string, itemId: string): BringList | null {
  const now = new Date().toISOString();
  return mutateList(listId, (l) => ({
    ...l,
    items: l.items.map((i) => (i.id === itemId ? { ...i, removed: true, updatedAt: now } : i)),
  }));
}

/** Eine ganze Liste löschen (deleted-LWW-Marke). */
export function removeBringList(listId: string): BringList | null {
  return mutateList(listId, (l) => ({ ...l, deleted: true, deletedAt: new Date().toISOString() }));
}

/** Nur bekannte/gültige Posten übernehmen (Struktur-Schutz). */
function sanitizeItems(items: unknown): BringItem[] {
  if (!Array.isArray(items)) return [];
  const out: BringItem[] = [];
  for (const i of items) {
    if (i && typeof i.id === "string" && typeof i.label === "string" && typeof i.updatedAt === "string") {
      out.push({
        id: i.id,
        label: i.label,
        claimedByDeviceId: typeof i.claimedByDeviceId === "string" ? i.claimedByDeviceId : undefined,
        claimedByName: typeof i.claimedByName === "string" ? i.claimedByName : undefined,
        updatedAt: i.updatedAt,
        removed: i.removed === true ? true : undefined,
      });
    }
  }
  return out;
}

/**
 * Der reine MERGE — Titel per LWW, Löschung per LWW, POSTEN per Union nach Id
 * (je Posten LWW). Herausgelöst (1655), damit der Weg vom Kontakt und der Weg
 * vom eigenen Gerät dieselbe Zusammenführung benutzen: ein „neuester Stempel
 * gewinnt" über die ganze Liste würde beim Zusammenführen zweier Geräte einen
 * Claim wegwerfen.
 */
function mergeIncomingBringList(incoming: BringList): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  const clean: BringList = {
    id: incoming.id,
    groupId: incoming.groupId,
    title: typeof incoming.title === "string" ? incoming.title : "—",
    titleUpdatedAt: typeof incoming.titleUpdatedAt === "string" ? incoming.titleUpdatedAt : "",
    items: sanitizeItems(incoming.items),
    createdBy: typeof incoming.createdBy === "string" ? incoming.createdBy : "",
    createdAt: typeof incoming.createdAt === "string" ? incoming.createdAt : new Date().toISOString(),
    deleted: incoming.deleted === true ? true : undefined,
    deletedAt: typeof incoming.deletedAt === "string" ? incoming.deletedAt : undefined,
  };
  const all = readAll();
  const idx = all.findIndex((l) => l.id === clean.id);
  if (idx < 0) {
    all.push(clean);
    if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
    notify();
    return true;
  }
  const local = all[idx];
  // Titel per LWW.
  const title = clean.titleUpdatedAt > (local.titleUpdatedAt ?? "") ? clean.title : local.title;
  const titleUpdatedAt = clean.titleUpdatedAt > (local.titleUpdatedAt ?? "") ? clean.titleUpdatedAt : local.titleUpdatedAt;
  // Löschen per LWW.
  const localDel = local.deletedAt ?? "";
  const incDel = clean.deletedAt ?? "";
  const deleted = incDel > localDel ? clean.deleted : local.deleted;
  const deletedAt = incDel > localDel ? clean.deletedAt : local.deletedAt;
  // Posten per Id union, je Posten LWW über updatedAt.
  const byId = new Map<string, BringItem>();
  for (const i of local.items) byId.set(i.id, i);
  for (const i of clean.items) {
    const cur = byId.get(i.id);
    if (!cur || (i.updatedAt ?? "") > (cur.updatedAt ?? "")) byId.set(i.id, i);
  }
  all[idx] = { ...local, title, titleUpdatedAt, deleted, deletedAt, items: Array.from(byId.values()) };
  if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/**
 * Eingehende Liste eines MITGLIEDS übernehmen — PRO FELD + PRO POSTEN per LWW.
 * Die Absender-/Mitglieds-Bindung prüft der Aufrufer (use-p2p-handlers).
 * Liefert true, wenn sich etwas geändert hat.
 */
export function applyReceivedBringList(incoming: BringList): boolean {
  if (!mergeIncomingBringList(incoming)) return false;
  // Auch eine FREMDE Liste geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`) — gespiegelt wird der zusammengeführte Stand, nicht
  // das eingegangene Paket: sonst verlöre das Zweitgerät meinen eigenen Claim.
  mirrorBringList(readAll().find((l) => l.id === incoming?.id) ?? null);
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 */
export function applySyncedBringList(incoming: BringList): boolean {
  return mergeIncomingBringList(incoming);
}

/** Den Stand einer Liste an meine anderen Geräte geben. */
function mirrorBringList(list: BringList | null | undefined): void {
  if (!list) return;
  syncUpsert(POT_BRING, list);
}

/**
 * Eine Liste an die Gruppen-Mitglieder-Geräte fächern (Outbox fängt das Event).
 * Kein Server.
 */
export function announceBringList(list: BringList | null, recipientDeviceIds: string[]): void {
  if (!list) return;
  // Meine eigenen Geräte sind NICHT in `recipientDeviceIds` (1655) — sie gehen
  // über den Verteiler, und zwar HIER: durch diese eine Stelle läuft jede
  // Änderung an einer Liste auf ihrem Weg nach draußen.
  mirrorBringList(list);
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-bring-list", { detail: { list, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadBringPending(roomId: string): BringList[] {
  return readLocalList<BringList>(PENDING_PREFIX + roomId);
}

function writeBringPending(roomId: string, items: BringList[]): boolean {
  return writeLocalList(pendingKey(roomId), items.slice(-PENDING_CAP_PER_ROOM));
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listBringPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addBringPending(roomId: string, list: BringList, ack: AckId = null): boolean {
  const rest = loadBringPending(roomId).filter((l) => l.id !== list.id);
  return writeBringPending(roomId, [...rest, stampReceipt(list, "group-area", ack)]);
}

/**
 * 1758l: `ack` is the receipt id the door minted for THIS target, `null` when the
 * target does not acknowledge circle areas — then the own send success clears
 * the entry. Marks live in `_receipt` (`circle-receipts.ts`).
 */
export const bringReceipts = receiptQueue<BringList>("group-area", {
  load: (roomId) => loadBringPending(roomId) as WithReceipt<BringList>[],
  write: writeBringPending,
});

export function removeBringPending(roomId: string, listId: string): void {
  writeBringPending(roomId, loadBringPending(roomId).filter((l) => l.id !== listId));
}

export function listBringPendingRooms(): string[] {
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
}

/** Absender-/Mitglieds-Bindung: der Sender muss ein Mitglied dieser Gruppe sein. */
export function isBringSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
}

/**
 * Alle „Wer bringt was"-Listen einer Gruppe LOKAL wegräumen — hart, ohne Fanout
 * und ohne `deleted`-Marke: Aufräumen beim eigenen Austritt (11.26), kein „für
 * alle löschen". Wartende Stände dieser Gruppe fliegen aus allen Outboxen.
 */
export function removeGroupBringListsLocal(groupId: string): void {
  const all = readAll();
  const gone = all.filter((l) => l.groupId === groupId);
  const rest = all.filter((l) => l.groupId !== groupId);
  if (rest.length !== all.length) {
    writeAll(rest);
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
    // ohne sie böte ein Schwestergerät seinen Bestand beim nächsten Treffen an,
    // und die Listen der verlassenen Gruppe lägen hier wieder als unsichtbare
    // Waisen (**R6**).
    if (!applyingSynced) for (const l of gone) syncRemove(POT_BRING, l.id);
  }
  for (const roomId of listBringPendingRooms()) {
    const items = loadBringPending(roomId);
    const keep = items.filter((l) => l.groupId !== groupId);
    if (keep.length !== items.length) writeBringPending(roomId, keep);
  }
}

/**
 * Die Wer-bringt-was-Listen einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupBringListsLocal}: derselbe Bestand, nur unter einer anderen
 * Gruppe. Liefert die Zahl der umgeschriebenen Einträge.
 *
 * Die Warteschlangen ziehen NICHT mit um — ein dort wartender Eintrag ginge an
 * eine Gruppe, die der Empfänger noch nicht hat, und fiele dort fail-closed
 * durch. Sie werden mit der alten Kennung geräumt (`purgeGroupContentLocal`
 * läuft im Anschluss an den Umzug).
 */
export function moveGroupBringListsLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const all = readAll();
  let n = 0;
  const next = all.map((l) => (l?.groupId === from ? (n++, { ...l, groupId: to }) : l));
  if (n === 0) return 0;
  writeAll(next);
  notify();
  if (!applyingSynced) for (const l of next) { if (l?.groupId === to) mirrorBringList(l); }
  return n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Eine Liste LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropBringListLocal(id: string): boolean {
  const all = readAll();
  const rest = all.filter((l) => l.id !== id);
  if (rest.length === all.length) return false;
  if (!writeAll(rest)) return false;
  notify();
  return true;
}

/** Der jüngste Stempel einer Liste — Titel, Löschung oder ein Posten. */
function bringStamp(list: BringList): string {
  let at = list?.titleUpdatedAt ?? "";
  if ((list?.deletedAt ?? "") > at) at = list.deletedAt ?? "";
  for (const i of list?.items ?? []) if ((i.updatedAt ?? "") > at) at = i.updatedAt ?? "";
  return at || list?.createdAt || "";
}

let bringSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initBringListSync(): void {
  if (bringSyncWired) return;
  bringSyncWired = true;
  registerSyncPot<BringList>({
    pot: POT_BRING,
    idOf: (l) => l?.id ?? "",
    // Kein `updatedAt` am Kopf: die Liste ändert sich auch, wenn nur ein Posten
    // dazukommt oder jemand einen Claim setzt. Genommen wird darum der jüngste
    // Stempel, den sie trägt.
    updatedAtOf: (l) => bringStamp(l),
    applyUpsert: (l) => applySyncedBringList(l),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropBringListLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => readAll(),
  });
  syncBackfillOnce(POT_BRING, () => readAll());
}
