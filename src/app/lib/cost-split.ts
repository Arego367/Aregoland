/**
 * Kosten teilen (11.22, Baustein 0.1.24) — reine Übersicht/Kassenbuch je Gruppe,
 * KEIN echtes Geld (keine Bank-/Zahlungs-Anbindung). Wer hat was bezahlt, wer war
 * dabei, wer schuldet wem. Reist NUR P2P an die Gruppen-Mitglieder (wie die
 * anderen Bereiche), liegt lokal, nie am Server — kein Index (eiserne Regel).
 *
 * Zwei Item-Sorten, beide Union-nach-Id + LWW über `updatedAt`:
 *  - `Expense`  — eine Ausgabe (Betrag, Zahler, Teilnehmer, Aufteilung, Beleg).
 *  - `Settlement` — ein Rückzahl-Ausgleich (Schuldner → Gläubiger), zweiseitig:
 *    der Schuldner meldet „bezahlt" (`claimed`), der Gläubiger bestätigt
 *    (`confirmed`) — wie der Taschengeld-Ausgleich. Nur `confirmed` verrechnet.
 *
 * Beträge immer in Cent. Die Aufteilung verteilt Restcents DETERMINISTISCH
 * (größter Bruchteil zuerst, Gleichstand nach Geräte-Id) — so zeigen alle Geräte
 * dieselbe Schuld-Übersicht. Die Schuld-Übersicht (`computeDebts`) rechnet aus
 * allen Ausgaben + bestätigten Ausgleichen die vereinfachten Paar-Schulden.
 *
 * Card 11 (4004a): the records `aregoland_cost_expenses` and
 * `aregoland_cost_settlements`, the readers, the own writers, the split, the
 * debt overview, the refusal with its roles, the merge and the group
 * clean-up and move run in the core (`core/src/cards/circle/cost_split.rs`,
 * cards module); the functions here are adapters. The events, the ids, the
 * distributor's pots, the outgoing wire form, who is a member of the group
 * and the pending queues per line stay here. Nothing here calls the core
 * while modules load.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { costItemWithOwnNameGated, groupAudience } from "@/app/lib/own-name-gate";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

export interface CostParticipant {
  deviceId: string;
  name: ShareableName;
  /** Nur bei `splitMode: 'shares'` relevant (Standard 1). */
  shares?: number;
}

export interface Expense {
  id: string;
  groupId: string;
  note: string;
  amountCents: number;
  payerDeviceId: string;
  payerName: ShareableName;
  participants: CostParticipant[];
  splitMode: "equal" | "shares";
  receiptId?: string;
  receiptMime?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}

export type SettlementStatus = "claimed" | "confirmed";

export interface Settlement {
  id: string;
  groupId: string;
  /** Schuldner (zahlt zurück). */
  fromDeviceId: string;
  fromName: ShareableName;
  /** Gläubiger (bekommt zurück, bestätigt). */
  toDeviceId: string;
  toName: ShareableName;
  amountCents: number;
  status: SettlementStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}

export interface Debt {
  fromDeviceId: string;
  toDeviceId: string;
  amountCents: number;
}

export type CostItemKind = "expense" | "settlement";

export const EXPENSE_KEY = localKey("aregoland_cost_expenses", { travels: "pot", pot: "cost_expense" });
const SETTLE_KEY = localKey("aregoland_cost_settlements", { travels: "pot", pot: "cost_settlement" });
/**
 * 2950b: no silent cap on the two lists — each group holds at most 2000 items
 * per list (live and tombstones), a NEW item beyond it is refused, nothing
 * that lies here is thrown away. The cap and the bounds are the core's
 * (`cost_split.rs`); the bounds stand here for the screens.
 */
/**
 * 2950b: bounds of an amount in cents (10 million €). Until 2950 `1e999`
 * (Infinity) passed, `computeDebts` subtracted Infinity from Infinity, got NaN
 * and looped for ever — in the render path of every member. With the bound
 * every sum `computeDebts` builds stays a safe integer.
 */
export const MAX_COST_CENTS = 1_000_000_000;
/** 2950b: at most this many participants per expense, shares 0..this per participant. */
export const MAX_COST_PARTICIPANTS = 200;
export const MAX_COST_SHARES = 1000;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const COST_PENDING_PREFIX = "aregoland_cost_pending_";
const PENDING_PREFIX = COST_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für Kosten-Pakete an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
/**
 * 2950c: safety cap of one line's queue. Above it the NEW packet is refused
 * (`false` = not queued, **P16**) — until 2950 the oldest waiting packets were
 * cut off silently and never reached the member.
 */
const PENDING_CAP_PER_ROOM = 500;
/** Toepfe am Daten-Verteiler — der Weg auf meine EIGENEN Geraete (1655). Zwei,
 *  weil hier zwei Datenarten unter zwei Schluesseln liegen: die Ausgabe und die
 *  Begleichung. Ein gemeinsamer Topf muesste die Art im Eintrag mitfuehren und
 *  beim Anwenden wieder auseinandersortieren — genau die Stelle, an der zwei
 *  Bestaende auseinanderlaufen. */
const POT_EXPENSE = definePot<Expense>("cost_expense");
const POT_SETTLEMENT = definePot<Settlement>("cost_settlement");

export const COST_EVENT = "aregoland-cost-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(COST_EVENT)); } catch { /* noop */ }
}

/** The kind's list as it lies here (the distributor's state and backfill). */
function readArr<T>(kind: CostItemKind): T[] {
  return JSON.parse(circleRead<string>("costSplit", { q: "list", kind })) as T[];
}

/** Erst abgelegt, dann gemeldet (1409g): der Aufrufer fächert die Rückgabe an die Gruppe. */
function written<T>(made: string | null): T | null {
  if (made === null) return null;
  notify();
  return JSON.parse(made) as T;
}

// ── Lesen ────────────────────────────────────────────────────────────────────

/** Ausgaben einer Gruppe (nicht gelöscht), neueste zuerst. */
export function loadExpenses(groupId: string): Expense[] {
  return JSON.parse(circleRead<string>("costSplit", { q: "load", groupId })) as Expense[];
}

/** Ausgleiche einer Gruppe (nicht gelöscht). */
export function loadSettlements(groupId: string): Settlement[] {
  return JSON.parse(circleRead<string>("costSplit", { q: "settlements", groupId })) as Settlement[];
}

/**
 * Der Name, den die Kosten-Posten einer Gruppe für ein Gerät mitbringen —
 * Zahler oder Teilnehmer einer Ausgabe, sonst Schuldner/Gläubiger eines
 * Ausgleichs; die neueste Ausgabe zuerst. Rückfall für ein Mitglied, das
 * kein Kontakt ist: ohne ihn stünden mehrere Schuldner als gleiches
 * „Unbekannt" in der Übersicht (2828). `null`, wenn kein Posten einen trägt.
 */
export function costStoredName(groupId: string, deviceId: string): ShareableName | null {
  const named = circleRead<string | null>("costSplit", { q: "name", groupId, deviceId });
  // The core hands back a name a stored item carried (a non-empty text): read in through `wireName`.
  return named === null ? null : wireName(JSON.parse(named));
}

/** Zahl der Ausgaben — fürs Aktivitäts-Signal des Bereichs. */
export function costCount(groupId: string): number {
  return circleRead<number>("costSplit", { q: "count", groupId });
}

/** Offene (vom Gläubiger noch nicht bestätigte) Ausgleiche einer Gruppe. */
export function claimedSettlements(groupId: string): Settlement[] {
  return JSON.parse(circleRead<string>("costSplit", { q: "claimed", groupId })) as Settlement[];
}

// ── Schreiben (eigene Änderungen; liefern die Wire-Form für den Fanout) ───────

/** Neue Ausgabe anlegen. */
export function createExpense(
  groupId: string,
  input: {
    note: string;
    amountCents: number;
    payerDeviceId: string;
    payerName: ShareableName;
    participants: CostParticipant[];
    splitMode: "equal" | "shares";
    receiptId?: string;
    receiptMime?: string;
  },
  me: { deviceId: string },
): Expense | null {
  // 2950b: the same bounds the receiver checks — what this device stores, every
  // member takes. `null` = out of bounds, out of room or stored nowhere: nothing
  // to announce. The id is drawn (`rid`) only once the bounds hold.
  return written<Expense>(circleAct<string | null>("costSplit", {
    op: "create", groupId, input: jsonOrNull(input), deviceId: jsonOrNull(me.deviceId),
  }));
}

/** Eine Ausgabe löschen (deleted-LWW-Marke). */
export function removeExpense(id: string): Expense | null {
  return written<Expense>(circleAct<string | null>("costSplit", { op: "remove", id }));
}

/** Schuldner meldet „bezahlt" (Ausgleich `claimed`). */
export function claimSettlement(
  groupId: string,
  from: { deviceId: string; name: ShareableName },
  to: { deviceId: string; name: ShareableName },
  amountCents: number,
  me: { deviceId: string },
): Settlement | null {
  return written<Settlement>(circleAct<string | null>("costSplit", {
    op: "claim", groupId, from: jsonOrNull(from), to: jsonOrNull(to), amount: jsonOrNull(amountCents), deviceId: jsonOrNull(me.deviceId),
  }));
}

/** Gläubiger bestätigt einen Ausgleich (`confirmed`) — erst dann verrechnet. */
export function confirmSettlement(id: string): Settlement | null {
  return written<Settlement>(circleAct<string | null>("costSplit", { op: "confirm", id }));
}

/**
 * Einen (noch nicht bestätigten) Ausgleich zurücknehmen. 2950b: nur solange er
 * `claimed` ist — ein bestätigter Ausgleich ist verrechnet und bleibt stehen
 * (die Empfänger nähmen die Rücknahme ohnehin nicht an).
 */
export function removeSettlement(id: string): Settlement | null {
  return written<Settlement>(circleAct<string | null>("costSplit", { op: "retract", id }));
}

// ── Aufteilung + Schuld-Übersicht (deterministisch) ──────────────────────────

/**
 * Verteilt `amountCents` proportional zu den Gewichten. Restcents (durch Abrunden)
 * gehen an die größten Bruchteile zuerst, Gleichstand nach Geräte-Id — so ist die
 * Verteilung auf allen Geräten identisch.
 */
export function splitByWeight(amountCents: number, weights: { deviceId: string; weight: number }[]): Map<string, number> {
  // NaN and the infinities do not cross as JSON: absent = not a number.
  const amount = typeof amountCents === "number" && Number.isFinite(amountCents) ? amountCents : undefined;
  return new Map(JSON.parse(circleRead<string>("costSplit", { q: "split", ...(amount === undefined ? {} : { amount }), weights: jsonOrNull(weights) })) as [string, number][]);
}

/** Wie viel jeder Teilnehmer an dieser Ausgabe schuldet (deterministisch). */
export function splitExpense(e: Expense): Map<string, number> {
  return new Map(JSON.parse(circleRead<string>("costSplit", { q: "splitExpense", expense: jsonOrNull(e) })) as [string, number][]);
}

/**
 * Die vereinfachte Schuld-Übersicht der Gruppe: aus allen Ausgaben + BESTÄTIGTEN
 * Ausgleichen die Netto-Salden, dann greedy zu Paar-Schulden „A → B: X"
 * aufgelöst. Deterministisch (Sortierung nach Geräte-Id), also auf allen Geräten
 * gleich.
 *
 * 2950b: läuft im Render-Pfad — darum rechnet sie nur mit Posten in den
 * Grenzen, nimmt nur sichere Ganzzahlen in die Salden und hat eine feste
 * Höchstzahl an Schritten (im Kern, `cost_split.rs`).
 */
export function computeDebts(groupId: string): Debt[] {
  return JSON.parse(circleRead<string>("costSplit", { q: "debts", groupId })) as Debt[];
}

// ── Empfang / Merge ──────────────────────────────────────────────────────────

/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
export function isCostItemCovered(kind: CostItemKind, item: { id?: unknown; updatedAt?: unknown }): boolean {
  return circleAsk<boolean>("costSplit", { q: "covered", kind, item: jsonOrNull(item) });
}

/**
 * Why a received cost item is not taken (2950b), or `null` when nothing
 * stands in its way:
 *  - `malformed` — form or bounds broken (amount, participants, shares, stamp
 *    not a date). The same packet is refused the same way every time.
 *  - `future` — stamped more than `FUTURE_TOLERANCE_MS` ahead of this device's
 *    clock (the group areas' stamp rule, `cards::circle::stamp`). A later try can pass.
 *  - `unauthorized` — the sender may not make this change. Only the CREATOR of
 *    an expense changes or deletes it; a settlement is claimed and retracted
 *    only by the debtor (`fromDeviceId`), confirmed only by the creditor
 *    (`toDeviceId`); a confirmed or retracted settlement is final; who, what
 *    and how much never change. The sender counts as the named device when it
 *    IS it or is account-proven for it (`isSenderAccountProven`).
 *
 * `senderDeviceId: null` = the item comes from one of MY devices (sync): no
 * sender binding, the same as before 2950. An item that is not newer than what
 * lies here is never refused — `apply` skips it and the receipt says "covered".
 */
export type CostRefusal = "malformed" | "future" | "unauthorized";

export function costItemRefusal(kind: CostItemKind, item: unknown, senderDeviceId: string | null): CostRefusal | null {
  return circleAsk<CostRefusal | null>("costSplit", {
    q: "refusal", kind, item: jsonOrNull(item), ...(senderDeviceId === null ? {} : { sender: senderDeviceId }),
  });
}

/**
 * Eingehendes Kosten-Item übernehmen (Ausgabe ODER Ausgleich). Die Mitglieds-
 * Bindung prüft der Aufrufer (use-p2p-handlers); Form, Grenzen und Rollen prüft
 * {@link costItemRefusal} hier (2950b) — darum braucht es den Absender
 * (`null` nur für meine eigenen Geräte). true, wenn übernommen.
 */
export function applyReceivedCostItem(kind: CostItemKind, item: unknown, senderDeviceId: string | null): boolean {
  const done = circleAct<{ ok: boolean; clean: string | null }>("costSplit", {
    op: "merge", kind, item: jsonOrNull(item), ...(senderDeviceId === null ? {} : { sender: senderDeviceId }),
  });
  if (!done.ok || done.clean === null) return false;
  notify();
  // Auch ein FREMDER Posten geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`): der Absender kennt meine Zweitgeräte nur, soweit
  // meine Geräte-Liste bei ihm angekommen ist.
  if (!applyingSynced) mirrorCostItem(kind, JSON.parse(done.clean) as Expense | Settlement);
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel). Der MERGE ist
 * derselbe wie beim Weg vom Mitglied (`applyReceivedCostItem`), damit die
 * Kosten nicht je nach Weg anders dastehen.
 */
export function applySyncedCostItem(kind: CostItemKind, item: unknown): boolean {
  // Die Flagge WÄHREND des Anwendens: `applyReceivedCostItem` spiegelt sonst den
  // eben empfangenen Posten postwendend zurück. Kaputt wäre das nicht (der
  // Gegenüber verwirft ihn als nicht neuer), aber es ist eine Runde Verkehr, für
  // die es keinen Grund gibt.
  applyingSynced = true;
  try { return applyReceivedCostItem(kind, item, null); } finally { applyingSynced = false; }
}

/**
 * Den Stand eines Kosten-Postens an meine anderen Geräte geben.
 *
 * **Was hier NICHT mitreist: die Beleg-BYTES.** An der Ausgabe hängt nur
 * `receiptId`; der Blob liegt in der IndexedDB dieses Geräts
 * (`group-attachments.ts`) und wandert in Chunks über die Mitglieder-Leitungen
 * (**P14**).
 */
function mirrorCostItem(kind: CostItemKind, item: Expense | Settlement | null | undefined): void {
  if (!item) return;
  if (kind === "expense") syncUpsert(POT_EXPENSE, item as Expense);
  else syncUpsert(POT_SETTLEMENT, item as Settlement);
}

/** Ein Kosten-Item an die Gruppen-Mitglieder-Geräte fächern (Outbox fängt das Event). */
export function announceCostItem(kind: CostItemKind, item: Expense | Settlement | null, recipientDeviceIds: string[]): void {
  if (!item) return;
  // Meine eigenen Geräte sind NICHT in `recipientDeviceIds` (1655) — sie gehen
  // über den Verteiler, und zwar HIER: durch diese eine Stelle läuft jede
  // Änderung an einem Posten auf ihrem Weg nach draußen.
  mirrorCostItem(kind, item);
  if (typeof window === "undefined") return;
  try {
    // 3005ai: a settlement goes on via its creditor's confirmation — the whole-list rule.
    const wire = costItemWithOwnNameGated(item, groupAudience(loadGroupMembers(item.groupId).map((m) => m.deviceId), recipientDeviceIds));
    window.dispatchEvent(new CustomEvent("aregoland-send-cost-item", { detail: { kind, item: wire, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export interface PendingCostItem { kind: CostItemKind; item: Expense | Settlement; }

export function loadCostPending(roomId: string): PendingCostItem[] {
  return loadCircleQueue<PendingCostItem>(roomId, "cost");
}

/**
 * 2950c: writes the queue as given — no silent cut; the cap is checked where a
 * NEW packet comes in (`addCostPending`). `false` = the queue lies NOWHERE.
 */
export function writeCostPending(roomId: string, items: PendingCostItem[]): boolean {
  const stored = writeCircleQueue(roomId, "cost", "group-area", items);
  announceCirclePending();
  return stored;
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listCostPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addCostPending(roomId: string, kind: CostItemKind, item: Expense | Settlement, ack: AckId = null): boolean {
  const rest = loadCostPending(roomId).filter((p) => p.item.id !== item.id);
  // 2950c: a full line refuses the NEW packet instead of dropping the oldest.
  if (rest.length >= PENDING_CAP_PER_ROOM) return false;
  // 2754 (0.1.68): the expense carries its state at its place — note the park.
  // A settlement has no place of its own — it folds into the row above the group list.
  const stamped = stampReceipt({ kind, item }, "group-area", ack, kind === "expense" ? circleSending("cost", item.id) : undefined);
  const stored = writeCostPending(roomId, [...rest, stamped]);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}


export function removeCostPending(roomId: string, itemId: string): void {
  writeCostPending(roomId, loadCostPending(roomId).filter((p) => p.item.id !== itemId));
}

export function listCostPendingRooms(): string[] {
  return circleQueueRooms("cost");
}

/** 4348: the old device-local queue (`PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyCostPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "cost", "group-area");
}

/** Absender-/Mitglieds-Bindung: der Sender muss ein Mitglied dieser Gruppe sein. */
export function isCostSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
}

/**
 * Alle Kosten-Einträge (Ausgaben + Ausgleiche) einer Gruppe LOKAL wegräumen —
 * hart, ohne Fanout und ohne `deleted`-Marke: Aufräumen beim eigenen Austritt
 * (11.26), kein „für alle löschen". Wartende Stände dieser Gruppe fliegen aus
 * allen Outboxen. Liefert die Beleg-Ids der entfernten Ausgaben.
 */
export function removeGroupCostsLocal(groupId: string): string[] {
  // The record half is the core's (cards module): before it stands, it
  // follows once it does, in call order (see `removeGroupPinboardLocal`); the
  // receipt ids are then none. The queues are cleared now.
  let receipts: string[] = [];
  if (cardsReady()) receipts = removeGroupRecordsLocal(groupId);
  else void whenCards().then(() => { removeGroupRecordsLocal(groupId); }).catch((err: unknown) => console.warn("[cost] group clean-up failed", err));
  for (const roomId of listCostPendingRooms()) {
    const items = loadCostPending(roomId);
    const keep = items.filter((p) => p.item?.groupId !== groupId);
    if (keep.length !== items.length) writeCostPending(roomId, keep);
  }
  return receipts;
}

/**
 * 2950c: only what really left the store counts as gone — a failed write keeps
 * the expenses (and their receipts), sends no delete note and is retried by
 * the next cleanup.
 */
function removeGroupRecordsLocal(groupId: string): string[] {
  const gone = circleAct<{ expenses: string; settlements: string; receipts: string }>("costSplit", { op: "removeGroup", groupId });
  const goneExpenses = JSON.parse(gone.expenses) as Expense[];
  const goneSettlements = JSON.parse(gone.settlements) as Settlement[];
  if (goneExpenses.length > 0 || goneSettlements.length > 0) {
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
    // ohne sie böte ein Schwestergerät seinen Bestand beim nächsten Treffen an,
    // und die Kosten der verlassenen Gruppe lägen hier wieder als unsichtbare
    // Waisen (**R6**).
    if (!applyingSynced) {
      for (const e of goneExpenses) syncRemove(POT_EXPENSE, e.id);
      for (const st of goneSettlements) syncRemove(POT_SETTLEMENT, st.id);
    }
  }
  return JSON.parse(gone.receipts) as string[];
}

/**
 * Die Ausgaben und Ausgleiche einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupCostsLocal}: derselbe Bestand, nur unter einer anderen
 * Gruppe. Liefert die Zahl der umgeschriebenen Einträge.
 *
 * Die Warteschlangen ziehen NICHT mit um — ein dort wartender Eintrag ginge an
 * eine Gruppe, die der Empfänger noch nicht hat, und fiele dort fail-closed
 * durch. Sie werden mit der alten Kennung geräumt (`purgeGroupContentLocal`
 * läuft im Anschluss an den Umzug).
 */
export function moveGroupCostsLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  // Before the cards module stands, the move follows once it does (in call
  // order, see `removeGroupPinboardLocal`); the count is then 0.
  if (!cardsReady()) {
    void whenCards().then(() => { moveGroupRecordsLocal(from, to); }).catch((err: unknown) => console.warn("[cost] group move failed", err));
    return 0;
  }
  return moveGroupRecordsLocal(from, to);
}

/** 2950c: a list whose write failed did not move — it counts 0 and is not mirrored under the new id. */
function moveGroupRecordsLocal(from: string, to: string): number {
  const moved = circleAct<{ n: number; expenses: string; settlements: string }>("costSplit", { op: "move", from, to });
  if (moved.n > 0) notify();
  if (!applyingSynced) {
    for (const e of JSON.parse(moved.expenses) as Expense[]) mirrorCostItem("expense", e);
    for (const st of JSON.parse(moved.settlements) as Settlement[]) mirrorCostItem("settlement", st);
  }
  return moved.n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Einen Posten LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropCostItemLocal(kind: CostItemKind, id: string): boolean {
  if (!circleAct<boolean>("costSplit", { op: "drop", kind, id: jsonOrNull(id) })) return false;
  notify();
  return true;
}

let costSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initCostSync(): void {
  if (costSyncWired) return;
  costSyncWired = true;
  // The records are card 11's in the core's cards module — wired once it stands.
  void whenCards().then(wireCostSync);
}

function wireCostSync(): void {
  registerSyncPot<Expense>({
    pot: POT_EXPENSE,
    idOf: (e) => e?.id ?? "",
    updatedAtOf: (e) => e?.updatedAt ?? e?.createdAt ?? "",
    applyUpsert: (e) => applySyncedCostItem("expense", e),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropCostItemLocal("expense", id); } finally { applyingSynced = false; }
    },
    readState: () => readArr<Expense>("expense"),
  });
  registerSyncPot<Settlement>({
    pot: POT_SETTLEMENT,
    idOf: (st) => st?.id ?? "",
    updatedAtOf: (st) => st?.updatedAt ?? st?.createdAt ?? "",
    applyUpsert: (st) => applySyncedCostItem("settlement", st),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropCostItemLocal("settlement", id); } finally { applyingSynced = false; }
    },
    readState: () => readArr<Settlement>("settlement"),
  });
  syncBackfillOnce(POT_EXPENSE, () => readArr<Expense>("expense"));
  syncBackfillOnce(POT_SETTLEMENT, () => readArr<Settlement>("settlement"));
}
