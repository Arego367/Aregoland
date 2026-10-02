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
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { listLocalKeys, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";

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
const CAP = 400;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const COST_PENDING_PREFIX = "aregoland_cost_pending_";
const PENDING_PREFIX = COST_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Kosten-Pakete an Mitglieder.",
});
const PENDING_CAP_PER_ROOM = 60;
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

function rid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function readArr<T>(key: string): T[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  // Roh gelesen saehe `readState()` am Verteiler das Nachhol-Brett nicht und
  // boete einem Geschwistergeraet einen Posten an, den der Mensch auf seinem
  // eigenen Schirm nicht hat. Festgenagelt in `tests/lese-seite.smoke.mjs`.
  return readLocalList<T>(key);
}

function writeArr<T>(key: LocalKey, items: T[]): void {
  writeLocal(key, JSON.stringify(items.slice(-CAP)));
}

// ── Lesen ────────────────────────────────────────────────────────────────────

/** Ausgaben einer Gruppe (nicht gelöscht), neueste zuerst. */
export function loadExpenses(groupId: string): Expense[] {
  return readArr<Expense>(EXPENSE_KEY)
    .filter((e) => e.groupId === groupId && !e.deleted)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Ausgleiche einer Gruppe (nicht gelöscht). */
export function loadSettlements(groupId: string): Settlement[] {
  return readArr<Settlement>(SETTLE_KEY).filter((s) => s.groupId === groupId && !s.deleted);
}

/**
 * Der Name, den die Kosten-Posten einer Gruppe für ein Gerät mitbringen —
 * Zahler oder Teilnehmer einer Ausgabe, sonst Schuldner/Gläubiger eines
 * Ausgleichs; die neueste Ausgabe zuerst. Rückfall für ein Mitglied, das
 * kein Kontakt ist: ohne ihn stünden mehrere Schuldner als gleiches
 * „Unbekannt" in der Übersicht (2828). `null`, wenn kein Posten einen trägt.
 */
export function costStoredName(groupId: string, deviceId: string): ShareableName | null {
  const named = (n: ShareableName | undefined) => (n && n.trim() ? n : null);
  for (const e of loadExpenses(groupId)) {
    if (e.payerDeviceId === deviceId && named(e.payerName)) return e.payerName;
    const p = e.participants.find((x) => x.deviceId === deviceId && named(x.name));
    if (p) return p.name;
  }
  for (const s of loadSettlements(groupId)) {
    if (s.fromDeviceId === deviceId && named(s.fromName)) return s.fromName;
    if (s.toDeviceId === deviceId && named(s.toName)) return s.toName;
  }
  return null;
}

/** Zahl der Ausgaben — fürs Aktivitäts-Signal des Bereichs. */
export function costCount(groupId: string): number {
  return readArr<Expense>(EXPENSE_KEY).filter((e) => e.groupId === groupId && !e.deleted).length;
}

/** Offene (vom Gläubiger noch nicht bestätigte) Ausgleiche einer Gruppe. */
export function claimedSettlements(groupId: string): Settlement[] {
  return loadSettlements(groupId).filter((s) => s.status === "claimed");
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
): Expense {
  const now = new Date().toISOString();
  const expense: Expense = {
    id: rid("exp"),
    groupId,
    note: input.note.trim() || "—",
    amountCents: Math.max(0, Math.round(input.amountCents)),
    payerDeviceId: input.payerDeviceId,
    payerName: input.payerName,
    participants: input.participants,
    splitMode: input.splitMode === "shares" ? "shares" : "equal",
    receiptId: input.receiptId,
    receiptMime: input.receiptMime,
    createdBy: me.deviceId,
    createdAt: now,
    updatedAt: now,
  };
  const all = readArr<Expense>(EXPENSE_KEY);
  all.push(expense);
  writeArr(EXPENSE_KEY, all);
  notify();
  return expense;
}

/** Eine Ausgabe löschen (deleted-LWW-Marke). */
export function removeExpense(id: string): Expense | null {
  const all = readArr<Expense>(EXPENSE_KEY);
  const idx = all.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const next: Expense = { ...all[idx], deleted: true, updatedAt: new Date().toISOString() };
  all[idx] = next;
  writeArr(EXPENSE_KEY, all);
  notify();
  return next;
}

/** Schuldner meldet „bezahlt" (Ausgleich `claimed`). */
export function claimSettlement(
  groupId: string,
  from: { deviceId: string; name: ShareableName },
  to: { deviceId: string; name: ShareableName },
  amountCents: number,
  me: { deviceId: string },
): Settlement {
  const now = new Date().toISOString();
  const settlement: Settlement = {
    id: rid("stl"),
    groupId,
    fromDeviceId: from.deviceId,
    fromName: from.name,
    toDeviceId: to.deviceId,
    toName: to.name,
    amountCents: Math.max(0, Math.round(amountCents)),
    status: "claimed",
    createdBy: me.deviceId,
    createdAt: now,
    updatedAt: now,
  };
  const all = readArr<Settlement>(SETTLE_KEY);
  all.push(settlement);
  writeArr(SETTLE_KEY, all);
  notify();
  return settlement;
}

/** Gläubiger bestätigt einen Ausgleich (`confirmed`) — erst dann verrechnet. */
export function confirmSettlement(id: string): Settlement | null {
  const all = readArr<Settlement>(SETTLE_KEY);
  const idx = all.findIndex((s) => s.id === id);
  if (idx < 0 || all[idx].status !== "claimed") return null;
  const next: Settlement = { ...all[idx], status: "confirmed", updatedAt: new Date().toISOString() };
  all[idx] = next;
  writeArr(SETTLE_KEY, all);
  notify();
  return next;
}

/** Einen (noch nicht bestätigten) Ausgleich zurücknehmen. */
export function removeSettlement(id: string): Settlement | null {
  const all = readArr<Settlement>(SETTLE_KEY);
  const idx = all.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const next: Settlement = { ...all[idx], deleted: true, updatedAt: new Date().toISOString() };
  all[idx] = next;
  writeArr(SETTLE_KEY, all);
  notify();
  return next;
}

// ── Aufteilung + Schuld-Übersicht (deterministisch) ──────────────────────────

/**
 * Verteilt `amountCents` proportional zu den Gewichten. Restcents (durch Abrunden)
 * gehen an die größten Bruchteile zuerst, Gleichstand nach Geräte-Id — so ist die
 * Verteilung auf allen Geräten identisch.
 */
export function splitByWeight(amountCents: number, weights: { deviceId: string; weight: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  const total = weights.reduce((s, w) => s + Math.max(0, w.weight), 0);
  if (total <= 0 || amountCents <= 0) {
    for (const w of weights) out.set(w.deviceId, 0);
    return out;
  }
  let allocated = 0;
  const fracs: { deviceId: string; frac: number }[] = [];
  for (const w of weights) {
    const exact = (amountCents * Math.max(0, w.weight)) / total;
    const floor = Math.floor(exact);
    out.set(w.deviceId, floor);
    allocated += floor;
    fracs.push({ deviceId: w.deviceId, frac: exact - floor });
  }
  const remainder = amountCents - allocated;
  fracs.sort((a, b) => b.frac - a.frac || (a.deviceId < b.deviceId ? -1 : 1));
  for (let i = 0; i < remainder && i < fracs.length; i++) {
    const d = fracs[i].deviceId;
    out.set(d, (out.get(d) ?? 0) + 1);
  }
  return out;
}

/** Wie viel jeder Teilnehmer an dieser Ausgabe schuldet (deterministisch). */
export function splitExpense(e: Expense): Map<string, number> {
  const weights = e.participants.map((p) => ({
    deviceId: p.deviceId,
    weight: e.splitMode === "shares" ? Math.max(0, p.shares ?? 1) : 1,
  }));
  return splitByWeight(e.amountCents, weights);
}

/**
 * Die vereinfachte Schuld-Übersicht der Gruppe: aus allen Ausgaben + BESTÄTIGTEN
 * Ausgleichen die Netto-Salden, dann greedy zu Paar-Schulden „A → B: X"
 * aufgelöst. Deterministisch (Sortierung nach Geräte-Id), also auf allen Geräten
 * gleich.
 */
export function computeDebts(groupId: string): Debt[] {
  const net = new Map<string, number>(); // >0 = bekommt (Gläubiger), <0 = schuldet
  const add = (d: string, c: number) => net.set(d, (net.get(d) ?? 0) + c);
  for (const e of loadExpenses(groupId)) {
    // Der Zahler bekommt GENAU die Summe gutgeschrieben, die auf die Teilnehmer
    // verteilt wurde — nicht `amountCents`. So nettet JEDE Ausgabe strukturell auf
    // 0, auch bei fehlerhaften/manipulierten Empfangs-Items (leere Teilnehmer,
    // doppelte Geräte-Id): die Schuld-Übersicht bleibt immer ausgeglichen.
    let distributed = 0;
    for (const [d, c] of splitExpense(e)) { add(d, -c); distributed += c; }
    add(e.payerDeviceId, distributed);
  }
  for (const s of loadSettlements(groupId)) {
    if (s.status !== "confirmed") continue;
    add(s.fromDeviceId, s.amountCents); // Schuldner hat zurückgezahlt → Saldo hoch
    add(s.toDeviceId, -s.amountCents);  // Gläubiger hat erhalten → Saldo runter
  }
  const creditors: { d: string; amt: number }[] = [];
  const debtors: { d: string; amt: number }[] = [];
  for (const [d, c] of Array.from(net.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (c > 0) creditors.push({ d, amt: c });
    else if (c < 0) debtors.push({ d, amt: -c });
  }
  const debts: Debt[] = [];
  let ci = 0, di = 0;
  while (ci < creditors.length && di < debtors.length) {
    const give = Math.min(creditors[ci].amt, debtors[di].amt);
    if (give > 0) debts.push({ fromDeviceId: debtors[di].d, toDeviceId: creditors[ci].d, amountCents: give });
    creditors[ci].amt -= give;
    debtors[di].amt -= give;
    if (creditors[ci].amt === 0) ci++;
    if (debtors[di].amt === 0) di++;
  }
  return debts;
}

// ── Empfang / Merge ──────────────────────────────────────────────────────────

function sanitizeParticipants(p: unknown): CostParticipant[] {
  if (!Array.isArray(p)) return [];
  const out: CostParticipant[] = [];
  const seen = new Set<string>();
  for (const x of p) {
    // Doppelte Geräte-Ids entfernen (erste gewinnt) — sonst überschriebe die
    // Aufteilung Cents und die Summe ginge nicht mehr auf.
    if (x && typeof x.deviceId === "string" && !seen.has(x.deviceId)) {
      seen.add(x.deviceId);
      out.push({
        deviceId: x.deviceId,
        name: wireName(x.name),
        shares: typeof x.shares === "number" ? x.shares : undefined,
      });
    }
  }
  return out;
}

/** Union-nach-Id + LWW über `updatedAt` in eine der beiden Sammlungen. */
function mergeById<T extends { id: string; updatedAt: string }>(key: LocalKey, clean: T): boolean {
  const all = readArr<T>(key);
  const idx = all.findIndex((x) => x.id === clean.id);
  if (idx < 0) {
    all.push(clean);
    writeArr(key, all);
    notify();
    return true;
  }
  if ((clean.updatedAt ?? "") > (all[idx].updatedAt ?? "")) {
    all[idx] = clean;
    writeArr(key, all);
    notify();
    return true;
  }
  return false;
}

/**
 * Eingehendes Kosten-Item übernehmen (Ausgabe ODER Ausgleich). Die Absender-/
 * Mitglieds-Bindung prüft der Aufrufer (use-p2p-handlers). true, wenn übernommen.
 */
/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
export function isCostItemCovered(kind: CostItemKind, item: { id?: unknown; updatedAt?: unknown }): boolean {
  const stored = readArr<Expense | Settlement>(kind === "expense" ? EXPENSE_KEY : SETTLE_KEY);
  const at = typeof item?.updatedAt === "string" ? item.updatedAt : "";
  return stored.some((s) => s.id === item?.id && (s.updatedAt ?? "") >= at);
}

export function applyReceivedCostItem(kind: CostItemKind, item: unknown): boolean {
  const i = item as Record<string, unknown>;
  if (!i || typeof i.id !== "string" || typeof i.groupId !== "string") return false;
  const base = {
    id: i.id as string,
    groupId: i.groupId as string,
    createdBy: typeof i.createdBy === "string" ? i.createdBy : "",
    createdAt: typeof i.createdAt === "string" ? i.createdAt : new Date().toISOString(),
    updatedAt: typeof i.updatedAt === "string" ? i.updatedAt : "",
    deleted: i.deleted === true ? true : undefined,
  };
  if (kind === "expense") {
    const clean: Expense = {
      ...base,
      note: typeof i.note === "string" ? i.note : "—",
      amountCents: typeof i.amountCents === "number" ? Math.max(0, Math.round(i.amountCents)) : 0,
      payerDeviceId: typeof i.payerDeviceId === "string" ? i.payerDeviceId : "",
      payerName: wireName(i.payerName),
      participants: sanitizeParticipants(i.participants),
      splitMode: i.splitMode === "shares" ? "shares" : "equal",
      receiptId: typeof i.receiptId === "string" ? i.receiptId : undefined,
      receiptMime: typeof i.receiptMime === "string" ? i.receiptMime : undefined,
    };
    if (!mergeById(EXPENSE_KEY, clean)) return false;
    // Auch ein FREMDER Posten geht an meine anderen Geräte weiter (Muster
    // `applyReceivedMoment`): der Absender kennt meine Zweitgeräte nur, soweit
    // meine Geräte-Liste bei ihm angekommen ist.
    if (!applyingSynced) mirrorCostItem("expense", clean);
    return true;
  }
  const clean: Settlement = {
    ...base,
    fromDeviceId: typeof i.fromDeviceId === "string" ? i.fromDeviceId : "",
    fromName: wireName(i.fromName),
    toDeviceId: typeof i.toDeviceId === "string" ? i.toDeviceId : "",
    toName: wireName(i.toName),
    amountCents: typeof i.amountCents === "number" ? Math.max(0, Math.round(i.amountCents)) : 0,
    status: i.status === "confirmed" ? "confirmed" : "claimed",
  };
  if (!mergeById(SETTLE_KEY, clean)) return false;
  if (!applyingSynced) mirrorCostItem("settlement", clean);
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
  try { return applyReceivedCostItem(kind, item); } finally { applyingSynced = false; }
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
    window.dispatchEvent(new CustomEvent("aregoland-send-cost-item", { detail: { kind, item, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export interface PendingCostItem { kind: CostItemKind; item: Expense | Settlement; }

export function loadCostPending(roomId: string): PendingCostItem[] {
  return readLocalList<PendingCostItem>(PENDING_PREFIX + roomId);
}

export function writeCostPending(roomId: string, items: PendingCostItem[]): boolean {
  const stored = writeLocalList(pendingKey(roomId), items.slice(-PENDING_CAP_PER_ROOM));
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
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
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
  const expenses = readArr<Expense>(EXPENSE_KEY);
  const goneExpenses = expenses.filter((e) => e.groupId === groupId);
  if (goneExpenses.length > 0) writeArr(EXPENSE_KEY, expenses.filter((e) => e.groupId !== groupId));
  const settlements = readArr<Settlement>(SETTLE_KEY);
  const restSettlements = settlements.filter((s) => s.groupId !== groupId);
  if (restSettlements.length !== settlements.length) writeArr(SETTLE_KEY, restSettlements);
  const goneSettlements = settlements.filter((s) => s.groupId === groupId);
  if (goneExpenses.length > 0 || restSettlements.length !== settlements.length) {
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
  for (const roomId of listCostPendingRooms()) {
    const items = loadCostPending(roomId);
    const keep = items.filter((p) => p.item?.groupId !== groupId);
    if (keep.length !== items.length) writeCostPending(roomId, keep);
  }
  return goneExpenses.map((e) => e.receiptId).filter((id): id is string => !!id);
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
  let n = 0;
  const expenses = readArr<Expense>(EXPENSE_KEY);
  const nextExpenses = expenses.map((e) => (e?.groupId === from ? (n++, { ...e, groupId: to }) : e));
  if (n > 0) writeArr(EXPENSE_KEY, nextExpenses);
  const settlements = readArr<Settlement>(SETTLE_KEY);
  let m = 0;
  const nextSettlements = settlements.map((s) => (s?.groupId === from ? (m++, { ...s, groupId: to }) : s));
  if (m > 0) writeArr(SETTLE_KEY, nextSettlements);
  if (n + m > 0) notify();
  if (!applyingSynced) {
    for (const e of nextExpenses) if (e?.groupId === to) mirrorCostItem("expense", e);
    for (const st of nextSettlements) if (st?.groupId === to) mirrorCostItem("settlement", st);
  }
  return n + m;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Einen Posten LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropCostItemLocal(key: LocalKey, id: string): boolean {
  const all = readArr<{ id: string }>(key);
  const rest = all.filter((x) => x.id !== id);
  if (rest.length === all.length) return false;
  writeArr(key, rest);
  notify();
  return true;
}

let costSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initCostSync(): void {
  if (costSyncWired) return;
  costSyncWired = true;
  registerSyncPot<Expense>({
    pot: POT_EXPENSE,
    idOf: (e) => e?.id ?? "",
    updatedAtOf: (e) => e?.updatedAt ?? e?.createdAt ?? "",
    applyUpsert: (e) => applySyncedCostItem("expense", e),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropCostItemLocal(EXPENSE_KEY, id); } finally { applyingSynced = false; }
    },
    readState: () => readArr<Expense>(EXPENSE_KEY),
  });
  registerSyncPot<Settlement>({
    pot: POT_SETTLEMENT,
    idOf: (st) => st?.id ?? "",
    updatedAtOf: (st) => st?.updatedAt ?? st?.createdAt ?? "",
    applyUpsert: (st) => applySyncedCostItem("settlement", st),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropCostItemLocal(SETTLE_KEY, id); } finally { applyingSynced = false; }
    },
    readState: () => readArr<Settlement>(SETTLE_KEY),
  });
  syncBackfillOnce(POT_EXPENSE, () => readArr<Expense>(EXPENSE_KEY));
  syncBackfillOnce(POT_SETTLEMENT, () => readArr<Settlement>(SETTLE_KEY));
}
