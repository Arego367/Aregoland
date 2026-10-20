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
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { bringListWithOwnNameGated, groupAudience } from "@/app/lib/own-name-gate";
import { listLocalKeys, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";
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
/** Deckel; gekürzt wird zuerst bei gelöschten Listen (2950c). */
const BRING_CAP = 200;
/** Gelöschte Listen, die so alt sind, fallen weg (2950c). */
const TOMBSTONE_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
/** Grenzen am Draht (2950c). */
const TITLE_MAX = 200;
const LABEL_MAX = 200;
const ITEMS_MAX = 200;
const NAME_MAX = 200;
const ID_MAX = 128;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const BRING_PENDING_PREFIX = "aregoland_bring_pending_";
const PENDING_PREFIX = BRING_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für „Wer bringt was“-Pakete an Mitglieder.",
});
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

/**
 * Hat dieses Gerät den Stand übernommen? (Muster 1889x, `pocket-money.ts`.)
 * Ein Stand auf dem Nachhol-Brett ist DA — `readLocalList` liest ihn — und muss
 * darum auch an die Gruppe gehen; nur `nowhere` heißt „nicht übernommen" (2950c).
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

/**
 * Auf den Deckel kürzen (2950c): alte gelöschte Listen fallen weg, dann die
 * übrigen gelöschten (älteste zuerst), erst danach die ältesten.
 */
function trimToCap(lists: BringList[]): BringList[] {
  const cutoff = Date.now() - TOMBSTONE_KEEP_MS;
  let rest = lists.filter((l) => !(l?.deleted && areaStampMs(l.deletedAt) < cutoff));
  if (rest.length <= BRING_CAP) return rest;
  const marks = rest.filter((l) => l?.deleted).sort((a, b) => areaStampMs(a.deletedAt) - areaStampMs(b.deletedAt));
  const dropMarks = new Set(marks.slice(0, rest.length - BRING_CAP));
  rest = rest.filter((l) => !dropMarks.has(l));
  return rest.slice(-BRING_CAP);
}

/** Ablegen — `false` heisst, die Listen liegen NIRGENDS (1409g, 1889x). */
function writeAll(lists: BringList[]): boolean {
  return heldOnDevice(placeLocal(BRING_KEY, JSON.stringify(trimToCap(lists))));
}

/** Dasselbe Konto? Gleiche Kennung oder belegt zusammengehörig. */
function sameAccount(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && (a === b || isSenderAccountProven(a, b));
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
  // Über dem Deckel wird nichts still verdrängt (2950c).
  if (all.filter((l) => !l?.deleted).length >= BRING_CAP) return null;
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
  const seen = new Set<string>();
  for (const i of items) {
    if (
      i && typeof i.id === "string" && i.id && i.id.length <= ID_MAX && !seen.has(i.id) &&
      typeof i.label === "string" && isAcceptableAreaStamp(i.updatedAt)
    ) {
      seen.add(i.id);
      const claimer = typeof i.claimedByDeviceId === "string" && i.claimedByDeviceId ? i.claimedByDeviceId : undefined;
      out.push({
        id: i.id,
        label: i.label.slice(0, LABEL_MAX),
        claimedByDeviceId: claimer,
        claimedByName: claimer && typeof i.claimedByName === "string" ? i.claimedByName.slice(0, NAME_MAX) : undefined,
        updatedAt: i.updatedAt,
        removed: i.removed === true ? true : undefined,
      });
      if (out.length >= ITEMS_MAX) break;
    }
  }
  return out;
}

/**
 * Darf das MITGLIED `sender` einen Posten von `cur` auf `next` bringen? (2950c)
 *  * einen Posten DAZU legen darf jedes Mitglied — beansprucht höchstens für sich;
 *  * beanspruchen darf jeder nur für sich selbst (auch einen schon vergebenen
 *    Posten: zwei gleichzeitige Claims löst die LWW, und die muss überall
 *    gleich ausgehen);
 *  * freigeben darf nur, wer den Posten hält — oder der Ersteller der Liste;
 *  * umbenennen und entfernen (auch wieder hervorholen) nur der Ersteller.
 * Ein mitgereister Posten-Stand eines Dritten fällt damit durch; den bringt der
 * Dritte selbst.
 */
function memberMayChangeItem(cur: BringItem | undefined, next: BringItem, sender: string, senderIsCreator: boolean): boolean {
  if (!cur) {
    if (next.removed && !senderIsCreator) return false;
    return !next.claimedByDeviceId || sameAccount(next.claimedByDeviceId, sender);
  }
  if (next.label !== cur.label && !senderIsCreator) return false;
  if (!!next.removed !== !!cur.removed && !senderIsCreator) return false;
  const was = cur.claimedByDeviceId;
  const now = next.claimedByDeviceId;
  if (now === was) return true;
  if (now) return sameAccount(now, sender);
  return senderIsCreator || sameAccount(was, sender);
}

/**
 * Der reine MERGE — Titel per LWW, Löschung per LWW, POSTEN per Union nach Id
 * (je Posten LWW). Herausgelöst (1655), damit der Weg vom Kontakt und der Weg
 * vom eigenen Gerät dieselbe Zusammenführung benutzen: ein „neuester Stempel
 * gewinnt" über die ganze Liste würde beim Zusammenführen zweier Geräte einen
 * Claim wegwerfen.
 *
 * `sender` (2950c) ist der belegte Absender, wenn der Stand von einem MITGLIED
 * kommt (`undefined` = vom eigenen Gerät über den Verteiler). Dann gilt: eine
 * NEUE Liste nur vom Ersteller (Konto), Titel und Löschen nur vom Ersteller,
 * Posten nach {@link memberMayChangeItem}, und keine Liste wechselt über die
 * gleiche Kennung die Gruppe. Für alle Wege: Stempel gültig und nicht zu weit
 * voraus, Texte begrenzt.
 */
function mergeIncomingBringList(incoming: BringList, sender?: string): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  if (!incoming.id || incoming.id.length > ID_MAX || !incoming.groupId) return false;
  const clean: BringList = {
    id: incoming.id,
    groupId: incoming.groupId,
    title: typeof incoming.title === "string" ? incoming.title.slice(0, TITLE_MAX) : "—",
    titleUpdatedAt: isAcceptableAreaStamp(incoming.titleUpdatedAt) ? incoming.titleUpdatedAt : "",
    items: sanitizeItems(incoming.items),
    createdBy: typeof incoming.createdBy === "string" ? incoming.createdBy : "",
    createdAt: isAcceptableAreaStamp(incoming.createdAt) ? incoming.createdAt : new Date().toISOString(),
    deleted: incoming.deleted === true && isAcceptableAreaStamp(incoming.deletedAt) ? true : undefined,
    deletedAt: incoming.deleted === true && isAcceptableAreaStamp(incoming.deletedAt) ? incoming.deletedAt : undefined,
  };
  const fromMember = sender !== undefined;
  const all = readAll();
  const idx = all.findIndex((l) => l.id === clean.id);
  if (idx < 0) {
    if (fromMember && !sameAccount(clean.createdBy, sender)) return false;
    const items = fromMember ? clean.items.filter((i) => memberMayChangeItem(undefined, i, sender, true)) : clean.items;
    all.push({ ...clean, items });
    if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
    notify();
    return true;
  }
  const local = all[idx];
  if (fromMember && local.groupId !== clean.groupId) return false;
  // Ersteller-Autorität (2950c): Titel und Löschen nur vom Konto des Erstellers.
  const byCreator = !fromMember || (sameAccount(local.createdBy, sender) && sameAccount(local.createdBy, clean.createdBy));
  // Titel per LWW.
  const titleNewer = byCreator && isAreaStampNewer(clean.titleUpdatedAt, local.titleUpdatedAt);
  const title = titleNewer ? clean.title : local.title;
  const titleUpdatedAt = titleNewer ? clean.titleUpdatedAt : local.titleUpdatedAt;
  // Löschen per LWW.
  const delNewer = byCreator && isAreaStampNewer(clean.deletedAt, local.deletedAt);
  const deleted = delNewer ? clean.deleted : local.deleted;
  const deletedAt = delNewer ? clean.deletedAt : local.deletedAt;
  // Posten per Id union, je Posten LWW über updatedAt.
  const byId = new Map<string, BringItem>();
  for (const i of local.items) byId.set(i.id, i);
  for (const i of clean.items) {
    const cur = byId.get(i.id);
    if (cur && !isAreaStampNewer(i.updatedAt, cur.updatedAt)) continue;
    if (fromMember && !memberMayChangeItem(cur, i, sender, byCreator)) continue;
    byId.set(i.id, i);
  }
  all[idx] = { ...local, title, titleUpdatedAt, deleted, deletedAt, items: Array.from(byId.values()) };
  if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/**
 * Can `sender` NEVER place this list? (2950c) — a known id from another group.
 * Sending it again changes nothing; the receipt says so.
 */
export function isBringListRefused(incoming: BringList, sender: string): boolean {
  void sender;
  const local = readAll().find((l) => l.id === incoming?.id);
  return !!local && local.groupId !== incoming.groupId;
}

/**
 * A list this device does not hold yet, sent by someone who is not its creator
 * (2950x) — a claim that overtook the list, or the list still waits for
 * „Annehmen" here. Not taken now, but NOT refused: it places once the
 * creator's list is stored.
 */
export function bringListWaitsForCreator(incoming: BringList, sender: string): boolean {
  if (readAll().some((l) => l.id === incoming?.id)) return false;
  return !sameAccount(typeof incoming?.createdBy === "string" ? incoming.createdBy : "", sender);
}

/**
 * Eingehende Liste eines MITGLIEDS übernehmen — PRO FELD + PRO POSTEN per LWW.
 * Die Leitungs-/Mitglieds-Bindung prüft der Aufrufer (use-p2p-handlers);
 * `senderDeviceId` ist der dort belegte Absender, an ihm hängen Ersteller- und
 * Claim-Rechte (2950c). Liefert true, wenn die Liste danach so dasteht.
 */
export function applyReceivedBringList(incoming: BringList, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  if (!mergeIncomingBringList(incoming, senderDeviceId)) return false;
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
    // 3005ai: the list goes on from member to member — the whole-list rule.
    const wire = bringListWithOwnNameGated(list, groupAudience(loadGroupMembers(list.groupId).map((m) => m.deviceId), recipientDeviceIds));
    window.dispatchEvent(new CustomEvent("aregoland-send-bring-list", { detail: { list: wire, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadBringPending(roomId: string): BringList[] {
  return readLocalList<BringList>(PENDING_PREFIX + roomId);
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 40 still die älteste wartende Liste heraus. Die Schlange
 * hält je Liste nur den neuesten Stand, ist also durch den Deckel der Listen
 * begrenzt.
 */
export function writeBringPending(roomId: string, items: BringList[]): boolean {
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), items));
  announceCirclePending();
  return stored;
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
  // 2754 (0.1.68): the list carries its state at its place — note the park.
  const stamped = stampReceipt(list, "group-area", ack, circleSending("bring", list.id));
  const stored = writeBringPending(roomId, [...rest, stamped]);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}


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
  // Nicht abgelegt ⇒ die Listen stehen noch (2950c): keine Lösch-Notiz.
  if (rest.length !== all.length && writeAll(rest)) {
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
  if (!writeAll(next)) return 0; // nicht abgelegt ⇒ nicht umgezogen (2950c)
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
