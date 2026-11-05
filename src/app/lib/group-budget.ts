/**
 * Budget-Modus (11.23) — optionaler persönlicher Frei-Betrag je GRUPPEN-MITGLIED.
 * Reines Kassenbuch/Übersicht wie das Taschengeld: KEIN echtes Geld, keine Bank-/
 * Zahlungs-Anbindung. Jedes Mitglied setzt seinen EIGENEN Frei-Betrag (Aras' Bild:
 * Paar, jeder 200 €/Monat frei); persönliche Ausgaben laufen davon ab, der Rest ist
 * „noch frei". Gilt für Familien- UND normale Gruppen.
 *
 * Auf dem Taschengeld-Unterbau (`pocket-money.ts`): dieselbe Gutschrift-Rechnung
 * (`scheduledCredits` über den geteilten `CreditSchedule`, samt Vorgeschichte),
 * dieselbe Cent-Buchhaltung (`formatCents`) — und derselbe DREI-SCHICHTEN-Schutz
 * gegen Doppel-Gutschrift, nur vom „je Kind" aufs „je Mitglied" verallgemeinert:
 *   1. FESTE Gutschrift-Id `gb-<groupId>-<memberDeviceId>-<date>`.
 *   2. Ein Tag zählt EINMAL — Altbestand, abgelöste Zeiträume, laufender Zeitraum,
 *      der erste Treffer gilt. ZÄSUR: jede Änderung setzt `startDate` auf HEUTE
 *      und schließt die bisherige Einstellung bis heute in `history` ab.
 *   3. Gutschriften reisen NIE als Buchung — jedes Gerät rechnet sie aus der
 *      Einstellung. Über die Leitung gehen nur EINSTELLUNG (mit Vorgeschichte,
 *      nur vom Eigentümer) + AUSGABEN.
 *
 * Eiserne Regel: alles lokal/P2P zwischen den Gruppen-Mitgliedern — kein Server,
 * kein Server-Index, KEIN echtes Geld.
 *
 * Autorität: jedes Mitglied besitzt NUR sein eigenes Budget. Einstellung und
 * Ausgaben trägt ausschließlich der Eigentümer ein; der Empfang nimmt ein Paket nur
 * an, wenn der Absender konto-gebunden zum `memberDeviceId` ist (niemand setzt oder
 * bebucht ein fremdes Budget) UND Mitglied der Gruppe ist.
 *
 * Card 11 (4004a): the config map `aregoland_budget_config` and the ledger
 * `aregoland_budget_ledger`, their readers, the credit schedule
 * (`core/src/cards/circle/credit.rs`), the own writers, the receive rules and
 * the group clean-up and move run in the core
 * (`core/src/cards/circle/group_budget.rs`, cards module); the functions here
 * are adapters. The events, the expense ids, the LOCAL calendar day, the
 * distributor's pots and mirror, the outgoing send event, who is a member of
 * the group and the pending queues per line with their slots stay here.
 * Nothing here calls the core while modules load.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { todayLocal } from "@/app/lib/calendar-grid";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import type { CarriedCredit, ClosedCreditPeriod, PocketMoneyRhythm } from "@/app/lib/pocket-money";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

export type BudgetRhythm = PocketMoneyRhythm;

/** Der Frei-Betrag EINES Mitglieds in EINER Gruppe. Erfüllt `CreditSchedule`. */
export interface BudgetConfig {
  groupId: string;
  /** Wessen Budget — zugleich der einzige, der es setzen/bebuchen darf. */
  memberDeviceId: string;
  /** Frei-Betrag je Rhythmus-Termin, in Cent (immer positiv). */
  amountCents: number;
  rhythm: BudgetRhythm;
  /** 0-6, nur bei `weekly`. */
  weekday?: number;
  /** 1-28, nur bei `monthly` (29+ gibt es nicht in jedem Monat). */
  dayOfMonth?: number;
  /** YYYY-MM-DD — die Zäsur; jede Änderung setzt sie auf heute. */
  startDate: string;
  active: boolean;
  updatedAt: string;
  /** Die abgelösten Einstellungen (11.14). Fehlt das Feld: Altbestand. */
  history?: ClosedCreditPeriod[];
  /** Altbestand: Gutschriften, die gebucht wurden, bevor es `history` gab. */
  carried?: CarriedCredit[];
}

export type BudgetEntryKind = "credit" | "expense";

export interface BudgetEntry {
  id: string;
  groupId: string;
  memberDeviceId: string;
  kind: BudgetEntryKind;
  /** IMMER positiv — das Vorzeichen steckt in `kind`. */
  amountCents: number;
  /** YYYY-MM-DD. */
  date: string;
  note?: string;
  createdAt: string;
  updatedAt?: string;
  deleted?: boolean;
}

export type BudgetItemKind = "config" | "entry";

const CONFIG_KEY = localKey("aregoland_budget_config", { travels: "pot", pot: "budget_config" });
const LEDGER_KEY = localKey("aregoland_budget_ledger", { travels: "pot", pot: "budget_entry" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const BUDGET_PENDING_PREFIX = "aregoland_budget_pending_";
const PENDING_PREFIX = BUDGET_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für Budget-Posten an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
/**
 * 2950c: safety cap of one line's queue. Above it the NEW packet is refused
 * (`false` = not queued, **P16**) — until 2950 the oldest waiting packets were
 * cut off silently and never reached the member.
 */
const PENDING_CAP_PER_ROOM = 500;
/**
 * The bounds (a config's amount per due day up to 1000 €, ONE expense up to
 * 10 000 €, 2950f), the id bands (`gbe-` expenses, `gb-` credits) and the
 * quota of 3000 live rows one member holds in one group (2950b) are the
 * core's (`group_budget.rs`).
 */
/** Toepfe am Daten-Verteiler — der Weg auf meine EIGENEN Geraete (1655). Zwei,
 *  weil hier zwei Datenarten unter zwei Schluesseln liegen: die Einstellung des
 *  Frei-Betrags und die Zeile im Kassenbuch. */
const POT_BUDGET_CONFIG = definePot<BudgetConfig>("budget_config");
const POT_BUDGET_ENTRY = definePot<BudgetEntry>("budget_entry");

export const BUDGET_EVENT = "aregoland-budget-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(BUDGET_EVENT)); } catch { /* noop */ }
}

function rid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** 2950f: der LOKALE Kalendertag — UTC verschob Buchungen nach Mitternacht auf gestern. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Erst abgelegt, dann gemeldet (1409g): der Aufrufer fächert die Rückgabe an die Gruppe. */
function written<T>(made: string | null): T | null {
  if (made === null) return null;
  notify();
  return JSON.parse(made) as T;
}

/** A receive rule's answer: `true` = taken (and announced on this device). */
function taken(ok: boolean): boolean {
  if (ok) notify();
  return ok;
}

export function budgetConfigKey(groupId: string, memberDeviceId: string): string {
  return `${groupId}:${memberDeviceId}`;
}

// ── Einstellung ─────────────────────────────────────────────────────────────

export function getBudgetConfig(groupId: string, memberDeviceId: string): BudgetConfig | null {
  return JSON.parse(circleRead<string>("groupBudget", { q: "get", groupId, memberDeviceId })) as BudgetConfig | null;
}

/** Alle Budget-Einstellungen EINER Gruppe (für die Übersicht je Mitglied). */
export function listBudgetConfigs(groupId: string): BudgetConfig[] {
  return JSON.parse(circleRead<string>("groupBudget", { q: "list", groupId })) as BudgetConfig[];
}

/** ALLE bekannten Einstellungen (jede Gruppe, jedes Mitglied). */
export function listAllBudgetConfigs(): BudgetConfig[] {
  return JSON.parse(circleRead<string>("groupBudget", { q: "listAll" })) as BudgetConfig[];
}

/**
 * Eigenen Frei-Betrag setzen/ändern. ZÄSUR: `startDate` ist IMMER heute — ein
 * geänderter Betrag gilt ab jetzt, nie rückwirkend. Die bisherige Einstellung
 * wird bis heute in `history` abgeschlossen: die anderen Mitglieder haben nur die
 * neueste Fassung und müssen daraus auch die Gutschriften davor rechnen können.
 */
export function setBudgetConfig(input: {
  groupId: string;
  memberDeviceId: string;
  amountCents: number;
  rhythm: BudgetRhythm;
  weekday?: number;
  dayOfMonth?: number;
  active?: boolean;
}): BudgetConfig | null {
  return written<BudgetConfig>(circleAct<string | null>("groupBudget", { op: "set", input: jsonOrNull(input), today: today() }));
}

/**
 * Altbestand in die Vorgeschichte heben und eine zu arm gehobene Fassung heilen
 * (11.14, 1889d): die gespeicherten Gutschriften bis zum Beginn der
 * Vorgeschichte werden mit `carried` VEREINIGT, nie ersetzt. Der Aufrufer meldet
 * die Rückgabe an die Mitglieder (`announceBudgetItem`). `null` = nichts zu tun
 * oder nicht abgelegt. Der Stempel der Heilung ist an ihren Vorgänger gebunden,
 * nicht an die Uhr (1889y): `updatedAt + 1 ms`.
 */
export function migrateBudgetConfig(groupId: string, memberDeviceId: string): BudgetConfig | null {
  return written<BudgetConfig>(circleAct<string | null>("groupBudget", { op: "migrate", groupId, memberDeviceId }));
}

/**
 * Empfang einer fremden Einstellung — die Einstellung nach LWW über
 * `updatedAt`, `carried` vereinigt (`mergeIncomingSchedule`, 1889d): eine
 * ärmere Fassung gewinnt nie gegen eine reichere.
 */
export function applyIncomingBudgetConfig(raw: unknown): boolean {
  return taken(circleAct<boolean>("groupBudget", { op: "incoming", kind: "config", item: jsonOrNull(raw), own: false }));
}

// ── Kassenbuch ──────────────────────────────────────────────────────────────

/** Feste Gutschrift-Id — auf jedem Gerät identisch (Schutz 1 gegen Doppel-Gutschrift). */
export function budgetCreditIdFor(groupId: string, memberDeviceId: string, date: string): string {
  return `gb-${groupId}-${memberDeviceId}-${date}`;
}

/**
 * Das Kassenbuch eines Mitglieds: die Ausgaben und die Gutschriften, die
 * zählen — gerechnet auf jedem Gerät, auch für die ANDEREN Mitglieder; neueste
 * zuerst.
 */
export function loadBudgetLedger(groupId: string, memberDeviceId: string, at = today()): BudgetEntry[] {
  return JSON.parse(circleAsk<string>("groupBudget", { q: "ledger", groupId, memberDeviceId, at })) as BudgetEntry[];
}

/** Noch frei = Gutschriften − Ausgaben (in Cent). */
export function budgetBalanceCents(groupId: string, memberDeviceId: string, at = today()): number {
  // 4004d: a stored amount that is no number is skipped in the sum; a
  // non-finite sum crosses by its name.
  const sum = circleAsk<number | string | { nonFinite: string }>("groupBudget", { q: "balance", groupId, memberDeviceId, at });
  return (typeof sum === "object" && sum !== null ? Number(sum.nonFinite) : sum) as number;
}

/** Eigene persönliche Ausgabe gegen den eigenen Frei-Betrag. Liefert den Eintrag zum Fanout. */
export function addBudgetExpense(input: {
  groupId: string;
  memberDeviceId: string;
  amountCents: number;
  note?: string;
}): BudgetEntry | null {
  // 2950f: dieselben Grenzen wie am Empfang. The id is drawn (`rid`) only once they hold.
  return written<BudgetEntry>(circleAct<string | null>("groupBudget", { op: "add", input: jsonOrNull(input), today: today() }));
}

/**
 * EIGENE Ausgabe zurücknehmen (Grabstein, LWW). Liefert den Eintrag zum Fanout.
 * `ownerDeviceId` ist Pflicht: die Id allein erteilt keine Autorität — sonst nähme
 * die nächste Verdrahtung versehentlich eine FREMDE Ausgabe zurück.
 */
export function removeBudgetExpense(id: string, ownerDeviceId: string): BudgetEntry | null {
  return written<BudgetEntry>(circleAct<string | null>("groupBudget", { op: "remove", id: jsonOrNull(id), owner: jsonOrNull(ownerDeviceId) }));
}

/**
 * 2950f: Ist die Zeile so geformt, dass KEIN Versuch sie je annehmen kann?
 * Ganze Cent über 0 bis 10 000 €, ein echtes Kalenderdatum, ein Stempel, der
 * eine Zeit ist. Ein Stempel aus der ZUKUNFT ist nicht kaputt — er wird
 * später angenommen.
 */
export function isBudgetEntryMalformed(raw: unknown): boolean {
  return isBudgetItemMalformed("entry", raw);
}

/**
 * Empfang eines fremden Eintrags. Insert-only-Union per Id; die EINZIGE erlaubte
 * Änderung an einem bekannten Eintrag ist der Grabstein (LWW über `updatedAt`) —
 * nur unter ihrem Eigentümer, in derselben Gruppe und Art. GUTSCHRIFTEN werden
 * NIE übernommen (Schutz 3) — jedes Gerät rechnet sie selbst.
 */
export function applyIncomingBudgetEntry(raw: unknown, fromOwnDevice = false): boolean {
  return taken(circleAct<boolean>("groupBudget", { op: "incoming", kind: "entry", item: jsonOrNull(raw), own: fromOwnDevice }));
}

/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
export function isBudgetItemCovered(kind: BudgetItemKind, item: unknown): boolean {
  return circleAsk<boolean>("groupBudget", { q: "covered", kind, item: jsonOrNull(item) });
}

/**
 * 2950b: kann KEIN späterer Versuch dieses Paket annehmen? (Form, Grenzen,
 * Stempel, der keine Zeit ist.) Dann quittiert der Empfang `never`. Ein Stempel
 * aus der Zukunft, ein fremdes Budget oder ein volles Kontingent sind KEIN
 * Formfehler: das kann sich ändern.
 */
export function isBudgetItemMalformed(kind: BudgetItemKind, item: unknown): boolean {
  return circleAsk<boolean>("groupBudget", { q: "malformed", kind, item: jsonOrNull(item) });
}

/**
 * Empfangs-Einstieg. Die Absender-/Mitglieds-Bindung prüft der Aufrufer
 * (use-p2p-handlers); hier gilt zusätzlich die EIGENTÜMER-Regel: ein Paket zählt
 * nur, wenn der Absender konto-gebunden zum `memberDeviceId` ist — niemand setzt
 * oder bebucht ein fremdes Budget.
 */
export function applyReceivedBudgetItem(kind: BudgetItemKind, item: unknown, senderDeviceId: string): boolean {
  if (!taken(circleAct<boolean>("groupBudget", { op: "receive", kind, item: jsonOrNull(item), sender: senderDeviceId }))) return false;
  // Auch ein FREMDER Posten geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`): der Absender kennt meine Zweitgeräte nur, soweit
  // meine Geräte-Liste bei ihm angekommen ist.
  mirrorBudgetItem(kind, item as BudgetConfig | BudgetEntry);
  return true;
}

/** Ist der Absender Mitglied dieser Gruppe? (wie beim Kosten-Strang). */
export function isBudgetSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
}

/** Aktivitäts-Signal fürs Bereichs-Register (11.17). */
export function budgetCount(groupId: string): number {
  return circleRead<number>("groupBudget", { q: "count", groupId });
}

// ── Fanout ──────────────────────────────────────────────────────────────────

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 *
 * Die EIGENTÜMER-Regel fällt damit NICHT weg: die Zeile wird weiter gegen die
 * GESPEICHERTE geprüft (Gruppe + Eigentümer + Art), und Gutschriften werden
 * überhaupt nicht angenommen. Was hier entfällt, ist allein die Frage nach dem
 * ABSENDER — und die ist auf diesem Kanal beantwortet.
 */
export function applySyncedBudgetItem(kind: BudgetItemKind, item: unknown): boolean {
  return taken(circleAct<boolean>("groupBudget", { op: "synced", kind, item: jsonOrNull(item) }));
}

/** Den Stand eines Budget-Postens an meine anderen Geräte geben. */
function mirrorBudgetItem(kind: BudgetItemKind, item: BudgetConfig | BudgetEntry | null | undefined): void {
  if (!item) return;
  if (kind === "config") syncUpsert(POT_BUDGET_CONFIG, item as BudgetConfig);
  // Gutschriften reisen NIE als Buchung — jedes Gerät rechnet sie aus der
  // Einstellung samt Vorgeschichte, und `applyIncomingBudgetEntry` lehnt
  // sie ohnehin ab. Sie mitzuschicken hieße, denselben Betrag zweimal in
  // Umlauf zu bringen.
  else if ((item as BudgetEntry).kind === "expense") syncUpsert(POT_BUDGET_ENTRY, item as BudgetEntry);
}

/**
 * Einstellung/Ausgabe an die Gruppen-Mitglieder-Geräte melden. Detail-Schlüssel ist
 * `recipientDeviceIds` — die Konvention von Momente/Pinnwand/Kosten (NICHT
 * `targetDeviceIds`); der Outbox-Handler liest denselben Schlüssel, die Smokes
 * bewachen den Vertrag (Regr. 757ad).
 */
export function announceBudgetItem(
  kind: BudgetItemKind,
  item: BudgetConfig | BudgetEntry | null,
  recipientDeviceIds: string[],
  /** 3313: delivered without waking anyone (a migration, not news). */
  silent = false,
): void {
  if (!item) return;
  // Meine eigenen Geräte sind NICHT in `recipientDeviceIds` (1655) — sie gehen
  // über den Verteiler, und zwar HIER: durch diese eine Stelle läuft jede
  // Änderung an einem Budget-Posten auf ihrem Weg nach draußen.
  mirrorBudgetItem(kind, item);
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-budget-item", {
      detail: { kind, item, recipientDeviceIds, ...(silent ? { silent: true } : {}) },
    }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Empfänger offline) ──────────────────────────────────────

export interface PendingBudgetItem { kind: BudgetItemKind; item: BudgetConfig | BudgetEntry }

export function loadBudgetPending(roomId: string): PendingBudgetItem[] {
  return loadCircleQueue<PendingBudgetItem>(roomId, "budget");
}

/**
 * 2754 (0.1.68): the key of a budget line's ledger record — the same slot the
 * queue keeps one entry per, so a newer state of the same line re-parks it.
 */
export function budgetSendingKey(p: PendingBudgetItem): string {
  return slotOf(p);
}

function slotOf(p: PendingBudgetItem): string {
  return p.kind === "config"
    ? `c:${budgetConfigKey((p.item as BudgetConfig).groupId, (p.item as BudgetConfig).memberDeviceId)}`
    : `e:${(p.item as BudgetEntry).id}`;
}

/** Einreihen — je Slot nur der NEUESTE Stand (ersetzt Wartendes). */
/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`) — was nicht eingereiht werden konnte, gilt als nicht
 * abgeschickt und wird weiter versucht (**P16**).
 */
export function addBudgetPending(roomId: string, item: PendingBudgetItem, ack: AckId = null): boolean {
  const queue = loadBudgetPending(roomId).filter((p) => slotOf(p) !== slotOf(item));
  // 2754 (0.1.68): the budget line carries its state at its place — note the park.
  const stamped = stampReceipt(item, "group-area", ack, circleSending("budget", budgetSendingKey(item)));
  // 2950c: a full line refuses the NEW packet instead of dropping the oldest.
  if (queue.length >= PENDING_CAP_PER_ROOM) return false;
  queue.push(stamped);
  const stored = writeCircleQueue(roomId, "budget", "group-area", queue);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}

/** 1758l: write the whole queue of one line — the writer the receipt operations need (`circle-receipt-queues.ts`). */
export function writeBudgetPending(roomId: string, items: PendingBudgetItem[]): boolean {
  const stored = writeCircleQueue(roomId, "budget", "group-area", items);
  announceCirclePending();
  return stored;
}

export function removeBudgetPending(roomId: string, item: PendingBudgetItem): boolean {
  return writeBudgetPending(roomId, loadBudgetPending(roomId).filter((p) => slotOf(p) !== slotOf(item)));
}

/** Alle Leitungen mit wartenden Budget-Ständen (nur fürs Aufräumen gebraucht). */
export function listBudgetPendingRooms(): string[] {
  return circleQueueRooms("budget");
}

/** 4348: the old device-local queue (`PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyBudgetPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "budget", "group-area");
}

/**
 * Budget einer Gruppe LOKAL wegräumen — Konfigurationen ALLER Mitglieder plus
 * das ganze Buch. Hart, ohne Fanout und ohne Grabstein: Aufräumen beim eigenen
 * Austritt (11.26), kein „für alle löschen". Wartende Stände dieser Gruppe
 * fliegen aus allen Outboxen.
 */
export function removeGroupBudgetLocal(groupId: string): void {
  // The record half is the core's (cards module): before it stands, it
  // follows once it does, in call order (see `removeGroupPinboardLocal`); the
  // queues are cleared now.
  if (cardsReady()) removeGroupRecordsLocal(groupId);
  else void whenCards().then(() => removeGroupRecordsLocal(groupId)).catch((err: unknown) => console.warn("[budget] group clean-up failed", err));
  for (const roomId of listBudgetPendingRooms()) {
    const queue = loadBudgetPending(roomId);
    const keep = queue.filter((p) => p.item?.groupId !== groupId);
    if (keep.length === queue.length) continue;
    // Aufräumen einer verschwundenen Gruppe: schlägt es fehl, bleibt der
    // Wartestand stehen und der nächste Durchgang nimmt ihn — nichts geht
    // verloren, es liegt nur länger da.
    writeBudgetPending(roomId, keep);
  }
}

/**
 * 2950c: only what really left the store counts as gone — no delete note for a
 * config or line that still lies here; the next cleanup tries again. Only
 * EXPENSES get a note: credits never saw a pot.
 */
function removeGroupRecordsLocal(groupId: string): void {
  const gone = circleAct<{ touched: boolean; keys: string[]; gone: string }>("groupBudget", { op: "removeGroup", groupId });
  if (!gone.touched) return;
  notify();
  // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
  // ohne sie böte ein Schwestergerät seinen Bestand beim nächsten Treffen an,
  // und das Budget der verlassenen Gruppe läge hier wieder als unsichtbare
  // Waise (**R6**).
  if (!applyingSynced) {
    for (const key of gone.keys) syncRemove(POT_BUDGET_CONFIG, key);
    for (const e of JSON.parse(gone.gone) as BudgetEntry[]) syncRemove(POT_BUDGET_ENTRY, e.id);
  }
}

/**
 * Budget-Einstellungen und Kassenbuch einer Gruppe auf eine NEUE Kennung
 * umschreiben (Umzug, 1414). Gegenstück zu {@link removeGroupBudgetLocal}.
 * Liefert die Zahl der umgeschriebenen Einträge (Einstellungen + Buchungen).
 *
 * ZWEI Stellen tragen die Kennung: der Schlüssel der Einstellung
 * (`<groupId>:<member>`) und die Id einer GUTSCHRIFT
 * (`gb-<groupId>-<member>-<datum>`) — gespeicherte Alt-Gutschriften und die
 * `carried`-Einträge werden darum neu abgeleitet (im Kern). Die Ausgaben
 * behalten ihre Zufalls-Id.
 */
export function moveGroupBudgetLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  // Before the cards module stands, the move follows once it does (in call
  // order, see `removeGroupPinboardLocal`); the count is then 0.
  if (!cardsReady()) {
    void whenCards().then(() => { moveGroupRecordsLocal(from, to); }).catch((err: unknown) => console.warn("[budget] group move failed", err));
    return 0;
  }
  return moveGroupRecordsLocal(from, to);
}

/** 2950c: a store whose write failed did not move — it counts 0 and is not mirrored under the new id. */
function moveGroupRecordsLocal(from: string, to: string): number {
  const moved = circleAct<{ n: number; configs: string; entries: string }>("groupBudget", { op: "move", from, to });
  if (moved.n > 0) notify();
  if (!applyingSynced) {
    for (const c of JSON.parse(moved.configs) as BudgetConfig[]) mirrorBudgetItem("config", c);
    for (const e of JSON.parse(moved.entries) as BudgetEntry[]) mirrorBudgetItem("entry", e);
  }
  return moved.n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Eine Einstellung LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropBudgetConfigLocal(key: string): boolean {
  return taken(circleAct<boolean>("groupBudget", { op: "dropConfig", key }));
}

/** Eine Kassenbuch-Zeile LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropBudgetEntryLocal(id: string): boolean {
  return taken(circleAct<boolean>("groupBudget", { op: "dropEntry", id: jsonOrNull(id) }));
}

/**
 * Nur AUSGABEN: Gutschriften rechnet jedes Gerät selbst aus der Einstellung
 * samt Vorgeschichte, und die Empfangs-Seite lehnt sie ab. Sie in den
 * Voll-Stand zu legen hieße, bei jedem Treffen Zeilen anzubieten, die der
 * Gegenüber garantiert verwirft.
 */
function budgetExpenses(): BudgetEntry[] {
  return JSON.parse(circleRead<string>("groupBudget", { q: "expenses" })) as BudgetEntry[];
}

let budgetSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initGroupBudgetSync(): void {
  if (budgetSyncWired) return;
  budgetSyncWired = true;
  // The records are card 11's in the core's cards module — wired once it stands.
  void whenCards().then(wireGroupBudgetSync);
}

function wireGroupBudgetSync(): void {
  registerSyncPot<BudgetConfig>({
    pot: POT_BUDGET_CONFIG,
    idOf: (c) => (c?.groupId && c?.memberDeviceId ? budgetConfigKey(c.groupId, c.memberDeviceId) : ""),
    updatedAtOf: (c) => c?.updatedAt ?? "",
    applyUpsert: (c) => applySyncedBudgetItem("config", c),
    applyRemove: (key) => {
      applyingSynced = true;
      try { return dropBudgetConfigLocal(key); } finally { applyingSynced = false; }
    },
    readState: () => listAllBudgetConfigs(),
  });
  registerSyncPot<BudgetEntry>({
    pot: POT_BUDGET_ENTRY,
    idOf: (e) => e?.id ?? "",
    updatedAtOf: (e) => e?.updatedAt ?? e?.createdAt ?? "",
    applyUpsert: (e) => applySyncedBudgetItem("entry", e),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropBudgetEntryLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => budgetExpenses(),
  });
  syncBackfillOnce(POT_BUDGET_CONFIG, () => listAllBudgetConfigs());
  syncBackfillOnce(POT_BUDGET_ENTRY, () => budgetExpenses());
}
