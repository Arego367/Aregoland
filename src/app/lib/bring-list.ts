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
 *
 * Card 11 part 2: the record `aregoland_bring_lists`, the writers, the
 * readers, the merge with who may change which item and the receipt's
 * questions run in the core (`core/src/cards/circle/bring.rs`, cards
 * module); the functions here are adapters. The events, the ids, the
 * distributor's pot and its stamp, the outgoing wire form, who is a member
 * and the pending queues per line stay here. Nothing here calls the core
 * while modules load.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { bringListWithOwnNameGated, groupAudience } from "@/app/lib/own-name-gate";
import { audienceRecipients } from "@/app/lib/item-audience";
import { readLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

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
  /**
   * The members ticked in „… zuweisen" (4115t, wire ids) — the only ones the
   * item travels to; missing = the whole group. Set once at creation: the
   * core keeps the one stored first (`area.rs`).
   */
  audience?: string[];
}

/** The cap (200, removed lists trimmed first), the tombstone age and the wire limits (2950c) are the core's (`bring.rs`). */
export const BRING_KEY = localKey("aregoland_bring_lists", { travels: "pot", pot: "bring_list" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const BRING_PENDING_PREFIX = "aregoland_bring_pending_";
const PENDING_PREFIX = BRING_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für „Wer bringt was“-Pakete an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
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
  return JSON.parse(circleRead<string>("bring", { q: "list" })) as BringList[];
}

function rid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Sichtbare Listen einer Gruppe (nicht gelöscht), neueste zuerst; Posten ohne entfernte. */
export function loadBringLists(groupId: string): BringList[] {
  return JSON.parse(circleRead<string>("bring", { q: "load", groupId })) as BringList[];
}

/** Zahl der sichtbaren Listen — fürs Aktivitäts-Signal des Bereichs. */
export function bringListCount(groupId: string): number {
  return circleRead<number>("bring", { q: "count", groupId });
}

/** What a writer of the core answers: the list as written, `null` = none or not stored. Stored first, then announced (1409g). */
function written(made: string | null): BringList | null {
  if (made === null) return null;
  notify();
  return JSON.parse(made) as BringList;
}

/** Neue „Wer bringt was"-Liste anlegen (liefert die Wire-Form für den Fanout). */
export function createBringList(
  groupId: string,
  title: string,
  itemLabels: string[],
  me: { deviceId: string },
  audience?: string[],
): BringList | null {
  // The ids in the order the code drew them: the list's, then one per item
  // that is not empty once trimmed. Above the cap nothing is pushed out
  // silently (2950c) — the core refuses then.
  const id = rid("bring");
  const itemIds = itemLabels.filter((l) => l.trim()).map(() => rid("bi"));
  return written(circleAct<string | null>("bring", {
    op: "create", groupId, title, labels: itemLabels, id, itemIds, deviceId: jsonOrNull(me.deviceId),
    ...(audience === undefined ? {} : { audience: jsonOrNull(audience) }),
  }));
}

/** Einen Posten hinzufügen. */
export function addBringItem(listId: string, label: string): BringList | null {
  const trimmed = label.trim();
  if (!trimmed) return null;
  // An id is drawn only for a list that lies here, as the code drew it.
  if (!circleRead<boolean>("bring", { q: "has", id: listId })) return null;
  return written(circleAct<string | null>("bring", { op: "addItem", listId, label, id: rid("bi") }));
}

/** Einen Posten beanspruchen (claimer) oder freigeben (null). */
export function setBringClaim(
  listId: string,
  itemId: string,
  claimer: { deviceId: string; name: ShareableName } | null,
): BringList | null {
  return written(circleAct<string | null>("bring", {
    op: "claim", listId, itemId,
    claimer: claimer === null ? null : { deviceId: jsonOrNull(claimer.deviceId), name: jsonOrNull(claimer.name) },
  }));
}

/** Einen Posten entfernen (removed-LWW-Marke). */
export function removeBringItem(listId: string, itemId: string): BringList | null {
  return written(circleAct<string | null>("bring", { op: "removeItem", listId, itemId }));
}

/** Eine ganze Liste löschen (deleted-LWW-Marke). */
export function removeBringList(listId: string): BringList | null {
  return written(circleAct<string | null>("bring", { op: "removeList", listId }));
}

/**
 * Der reine MERGE, im Kern (`bring.rs`) — Titel per LWW, Löschung per LWW,
 * POSTEN per Union nach Id (je Posten LWW); vom Mitglied (`sender`) nur, was
 * es nach 2950c ändern darf. Derselbe für den Weg vom Kontakt und vom
 * eigenen Gerät (1655).
 */
function merge(incoming: BringList, sender?: string): { ok: boolean; placed: string | null } {
  const done = circleAct<{ ok: boolean; placed: string | null }>("bring", {
    op: "merge", incoming: jsonOrNull(incoming), ...(sender === undefined ? {} : { sender }),
  });
  if (done.ok) notify();
  return done;
}

/**
 * Can `sender` NEVER place this list? (2950c) — a known id from another group.
 * Sending it again changes nothing; the receipt says so.
 */
export function isBringListRefused(incoming: BringList, sender: string): boolean {
  void sender;
  return circleRead<boolean>("bring", { q: "refused", incoming: jsonOrNull(incoming) });
}

/**
 * A list this device does not hold yet, sent by someone who is not its creator
 * (2950x) — a claim that overtook the list, or the list still waits for
 * „Annehmen" here. Not taken now, but NOT refused: it places once the
 * creator's list is stored.
 */
export function bringListWaitsForCreator(incoming: BringList, sender: string): boolean {
  return circleAsk<boolean>("bring", { q: "waits", incoming: jsonOrNull(incoming), sender });
}

/**
 * Eingehende Liste eines MITGLIEDS übernehmen — PRO FELD + PRO POSTEN per LWW.
 * Die Leitungs-/Mitglieds-Bindung prüft der Aufrufer (use-p2p-handlers);
 * `senderDeviceId` ist der dort belegte Absender, an ihm hängen Ersteller- und
 * Claim-Rechte (2950c). Liefert true, wenn die Liste danach so dasteht.
 */
export function applyReceivedBringList(incoming: BringList, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  const done = merge(incoming, senderDeviceId);
  if (!done.ok) return false;
  // Auch eine FREMDE Liste geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`) — gespiegelt wird der zusammengeführte Stand, nicht
  // das eingegangene Paket: sonst verlöre das Zweitgerät meinen eigenen Claim.
  mirrorBringList(done.placed === null ? null : (JSON.parse(done.placed) as BringList));
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 */
export function applySyncedBringList(incoming: BringList): boolean {
  return merge(incoming).ok;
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
    // 4115t: an assigned item goes only to its audience — first send and every later one.
    const to = audienceRecipients(recipientDeviceIds, list.audience);
    // 3005ai: the list goes on from member to member — the whole-list rule.
    const wire = bringListWithOwnNameGated(list, groupAudience(loadGroupMembers(list.groupId).map((m) => m.deviceId), to, list.audience));
    window.dispatchEvent(new CustomEvent("aregoland-send-bring-list", { detail: { list: wire, recipientDeviceIds: to } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadBringPending(roomId: string): BringList[] {
  return loadCircleQueue<BringList>(roomId, "bring");
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 40 still die älteste wartende Liste heraus. Die Schlange
 * hält je Liste nur den neuesten Stand, ist also durch den Deckel der Listen
 * begrenzt.
 */
export function writeBringPending(roomId: string, items: BringList[]): boolean {
  const stored = writeCircleQueue(roomId, "bring", "group-area", items);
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
  return circleQueueRooms("bring");
}

/** 4348: the old device-local queue (`PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyBringPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "bring", "group-area");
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
  // The record half is the core's (cards module): before it stands, it
  // follows once it does, in call order (see `removeGroupPinboardLocal`); the
  // queues are cleared now.
  if (cardsReady()) removeGroupRecordsLocal(groupId);
  else void whenCards().then(() => removeGroupRecordsLocal(groupId)).catch((err: unknown) => console.warn("[bring] group clean-up failed", err));
  for (const roomId of listBringPendingRooms()) {
    const items = loadBringPending(roomId);
    const keep = items.filter((l) => l.groupId !== groupId);
    if (keep.length !== items.length) writeBringPending(roomId, keep);
  }
}

function removeGroupRecordsLocal(groupId: string): void {
  // Nicht abgelegt ⇒ die Listen stehen noch (2950c): keine Lösch-Notiz — the core answers none gone then.
  const gone = JSON.parse(circleAct<{ gone: string }>("bring", { op: "removeGroup", groupId }).gone) as BringList[];
  if (gone.length === 0) return;
  notify();
  // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
  // ohne sie böte ein Schwestergerät seinen Bestand beim nächsten Treffen an,
  // und die Listen der verlassenen Gruppe lägen hier wieder als unsichtbare
  // Waisen (**R6**).
  if (!applyingSynced) for (const l of gone) syncRemove(POT_BRING, l.id);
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
  // Before the cards module stands, the move follows once it does (in call order); the count is then 0.
  if (!cardsReady()) {
    void whenCards().then(() => { moveGroupRecordsLocal(from, to); }).catch((err: unknown) => console.warn("[bring] group move failed", err));
    return 0;
  }
  return moveGroupRecordsLocal(from, to);
}

function moveGroupRecordsLocal(from: string, to: string): number {
  // Nicht abgelegt ⇒ nicht umgezogen (2950c) — the core answers 0 then.
  const done = circleAct<{ n: number; moved: string }>("bring", { op: "move", from, to });
  if (done.n === 0) return 0;
  notify();
  if (!applyingSynced) for (const l of JSON.parse(done.moved) as BringList[]) mirrorBringList(l);
  return done.n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Eine Liste LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropBringListLocal(id: string): boolean {
  if (!circleAct<boolean>("bring", { op: "drop", id: jsonOrNull(id) })) return false;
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
  // The lists are the core's (cards module): the pot is registered once it stands.
  void whenCards().then(wireBringListSync);
}

function wireBringListSync(): void {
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
