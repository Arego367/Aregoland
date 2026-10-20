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
import { costItemWithOwnNameGated, groupAudience } from "@/app/lib/own-name-gate";
import { listLocalKeys, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalKey, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";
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
/**
 * 2950b: no silent cap on the two lists any more. Until 2950 `writeArr` kept
 * only the newest 400 items of ALL groups together and dropped the rest
 * without a word — every device evicted different items, so the debts drifted
 * apart. Instead each group may hold at most this many items per list (live
 * and tombstones): a NEW item beyond it is refused (own: `null`, received: not
 * filed), nothing that already lies here is thrown away.
 */
const MAX_ITEMS_PER_GROUP = 2000;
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
  why: "Warteschlange je Leitung für Kosten-Pakete an Mitglieder.",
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

/**
 * Did this device take the value? (1889x, 2950c) Everything here reads via
 * `readLocalList`, so a state the store refused and the shelf caught IS here —
 * only `nowhere` means "not taken". Until 2950 `writeArr` returned nothing and
 * every mutator announced an expense that was stored nowhere.
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

/** Ablegen — `false` heisst, die Sammlung liegt NIRGENDS (2950b). */
function writeArr<T>(key: LocalKey, items: T[]): boolean {
  return heldOnDevice(placeLocal(key, JSON.stringify(items)));
}

/** Is there room for one more NEW item of this group in this list? */
function groupHasRoom(all: { groupId?: unknown }[], groupId: string): boolean {
  let n = 0;
  for (const x of all) if (x?.groupId === groupId) n++;
  return n < MAX_ITEMS_PER_GROUP;
}

function isCostCents(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= MAX_COST_CENTS;
}

function isCostShares(n: unknown): boolean {
  return n === undefined || (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_COST_SHARES);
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
): Expense | null {
  // 2950b: the same bounds the receiver checks — what this device stores, every
  // member takes. `null` = out of bounds or stored nowhere: nothing to announce.
  const amountCents = Math.round(input.amountCents);
  if (!isCostCents(amountCents) || amountCents <= 0) return null;
  if (input.participants.length > MAX_COST_PARTICIPANTS || !input.participants.every((p) => isCostShares(p.shares))) return null;
  const now = new Date().toISOString();
  const expense: Expense = {
    id: rid("exp"),
    groupId,
    note: input.note.trim() || "—",
    amountCents,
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
  if (!groupHasRoom(all, groupId)) return null;
  all.push(expense);
  if (!writeArr(EXPENSE_KEY, all)) return null;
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
  if (!writeArr(EXPENSE_KEY, all)) return null;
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
): Settlement | null {
  const cents = Math.round(amountCents);
  if (!isCostCents(cents) || cents <= 0) return null;
  const now = new Date().toISOString();
  const settlement: Settlement = {
    id: rid("stl"),
    groupId,
    fromDeviceId: from.deviceId,
    fromName: from.name,
    toDeviceId: to.deviceId,
    toName: to.name,
    amountCents: cents,
    status: "claimed",
    createdBy: me.deviceId,
    createdAt: now,
    updatedAt: now,
  };
  const all = readArr<Settlement>(SETTLE_KEY);
  if (!groupHasRoom(all, groupId)) return null;
  all.push(settlement);
  if (!writeArr(SETTLE_KEY, all)) return null;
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
  if (!writeArr(SETTLE_KEY, all)) return null;
  notify();
  return next;
}

/**
 * Einen (noch nicht bestätigten) Ausgleich zurücknehmen. 2950b: nur solange er
 * `claimed` ist — ein bestätigter Ausgleich ist verrechnet und bleibt stehen
 * (die Empfänger nähmen die Rücknahme ohnehin nicht an).
 */
export function removeSettlement(id: string): Settlement | null {
  const all = readArr<Settlement>(SETTLE_KEY);
  const idx = all.findIndex((s) => s.id === id);
  if (idx < 0 || all[idx].status !== "claimed" || all[idx].deleted) return null;
  const next: Settlement = { ...all[idx], deleted: true, updatedAt: new Date().toISOString() };
  all[idx] = next;
  if (!writeArr(SETTLE_KEY, all)) return null;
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
 *
 * 2950b: läuft im Render-Pfad — darum rechnet sie nur mit Posten in den
 * Grenzen (`isCostCents`, gültige Anteile), nimmt nur sichere Ganzzahlen in die
 * Salden und hat eine feste Höchstzahl an Schritten. Ein Posten von vor 2950
 * mit `1e999` oder einem riesigen Anteil fror vorher die App jedes Mitglieds ein
 * (Infinity − Infinity = NaN, die Schleife kam nie weiter).
 */
export function computeDebts(groupId: string): Debt[] {
  const net = new Map<string, number>(); // >0 = bekommt (Gläubiger), <0 = schuldet
  const add = (d: string, c: number) => net.set(d, (net.get(d) ?? 0) + c);
  for (const e of loadExpenses(groupId)) {
    if (!isCostCents(e.amountCents) || !Array.isArray(e.participants)) continue;
    if (e.participants.length > MAX_COST_PARTICIPANTS || !e.participants.every((p) => isCostShares(p?.shares))) continue;
    // Der Zahler bekommt GENAU die Summe gutgeschrieben, die auf die Teilnehmer
    // verteilt wurde — nicht `amountCents`. So nettet JEDE Ausgabe strukturell auf
    // 0, auch bei fehlerhaften/manipulierten Empfangs-Items (leere Teilnehmer,
    // doppelte Geräte-Id): die Schuld-Übersicht bleibt immer ausgeglichen.
    let distributed = 0;
    for (const [d, c] of splitExpense(e)) { add(d, -c); distributed += c; }
    add(e.payerDeviceId, distributed);
  }
  for (const s of loadSettlements(groupId)) {
    if (s.status !== "confirmed" || !isCostCents(s.amountCents)) continue;
    add(s.fromDeviceId, s.amountCents); // Schuldner hat zurückgezahlt → Saldo hoch
    add(s.toDeviceId, -s.amountCents);  // Gläubiger hat erhalten → Saldo runter
  }
  const creditors: { d: string; amt: number }[] = [];
  const debtors: { d: string; amt: number }[] = [];
  for (const [d, c] of Array.from(net.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (!Number.isSafeInteger(c)) continue;
    if (c > 0) creditors.push({ d, amt: c });
    else if (c < 0) debtors.push({ d, amt: -c });
  }
  const debts: Debt[] = [];
  let ci = 0, di = 0;
  // Each step settles at least one side; the bound only guards against a value
  // that slipped past the checks above.
  let steps = creditors.length + debtors.length;
  while (ci < creditors.length && di < debtors.length && steps-- > 0) {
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

/** `null` = the list breaks a bound (2950b) — the whole item is refused, not trimmed. */
function sanitizeParticipants(p: unknown): CostParticipant[] | null {
  if (!Array.isArray(p)) return [];
  if (p.length > MAX_COST_PARTICIPANTS) return null;
  const out: CostParticipant[] = [];
  const seen = new Set<string>();
  for (const x of p) {
    // Doppelte Geräte-Ids entfernen (erste gewinnt) — sonst überschriebe die
    // Aufteilung Cents und die Summe ginge nicht mehr auf.
    if (x && typeof x.deviceId === "string" && !seen.has(x.deviceId)) {
      if (!isCostShares(x.shares)) return null;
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

/**
 * Union-nach-Id + LWW über `updatedAt` in eine der beiden Sammlungen. 2950b/c:
 * der Stempel wird als Zeit verglichen (`area-stamp.ts`), ein NEUER Posten
 * braucht Platz in seiner Gruppe, und `false` heißt auch „nirgends abgelegt".
 */
function mergeById<T extends { id: string; groupId: string; updatedAt: string }>(key: LocalKey, clean: T): boolean {
  const all = readArr<T>(key);
  const idx = all.findIndex((x) => x.id === clean.id);
  if (idx < 0) {
    if (!groupHasRoom(all, clean.groupId)) return false;
    all.push(clean);
    if (!writeArr(key, all)) return false;
    notify();
    return true;
  }
  if (isAreaStampNewer(clean.updatedAt, all[idx].updatedAt)) {
    all[idx] = clean;
    if (!writeArr(key, all)) return false;
    notify();
    return true;
  }
  return false;
}

/** Is `senderDeviceId` the device `deviceId` itself or proven to be on its account? */
function isSameActor(deviceId: string, senderDeviceId: string): boolean {
  return !!deviceId && (deviceId === senderDeviceId || isSenderAccountProven(deviceId, senderDeviceId));
}

/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
export function isCostItemCovered(kind: CostItemKind, item: { id?: unknown; updatedAt?: unknown }): boolean {
  const stored = readArr<Expense | Settlement>(kind === "expense" ? EXPENSE_KEY : SETTLE_KEY);
  const at = areaStampMs(item?.updatedAt);
  return stored.some((s) => s.id === item?.id && areaStampMs(s.updatedAt) >= at);
}

/** Die Wire-Form in die gespeicherte Form bringen; `null` = Form oder Grenzen verletzt (2950b). */
function cleanCostItem(kind: CostItemKind, item: unknown): Expense | Settlement | null {
  const i = item as Record<string, unknown>;
  if (!i || typeof i !== "object" || typeof i.id !== "string" || !i.id || typeof i.groupId !== "string" || !i.groupId) return null;
  // 2950x: a received amount is at least one cent, like a created one (card 11.48).
  if (!isCostCents(i.amountCents) || i.amountCents <= 0) return null;
  const base = {
    id: i.id,
    groupId: i.groupId,
    createdBy: typeof i.createdBy === "string" ? i.createdBy : "",
    createdAt: typeof i.createdAt === "string" ? i.createdAt : new Date().toISOString(),
    updatedAt: typeof i.updatedAt === "string" ? i.updatedAt : "",
    deleted: i.deleted === true ? true : undefined,
    amountCents: i.amountCents,
  };
  if (kind === "expense") {
    const participants = sanitizeParticipants(i.participants);
    if (!participants) return null;
    return {
      ...base,
      note: typeof i.note === "string" ? i.note : "—",
      payerDeviceId: typeof i.payerDeviceId === "string" ? i.payerDeviceId : "",
      payerName: wireName(i.payerName),
      participants,
      splitMode: i.splitMode === "shares" ? "shares" : "equal",
      receiptId: typeof i.receiptId === "string" ? i.receiptId : undefined,
      receiptMime: typeof i.receiptMime === "string" ? i.receiptMime : undefined,
    };
  }
  return {
    ...base,
    fromDeviceId: typeof i.fromDeviceId === "string" ? i.fromDeviceId : "",
    fromName: wireName(i.fromName),
    toDeviceId: typeof i.toDeviceId === "string" ? i.toDeviceId : "",
    toName: wireName(i.toName),
    status: i.status === "confirmed" ? "confirmed" : "claimed",
  };
}

/**
 * Why a received cost item is not taken (2950b), or `null` when nothing
 * stands in its way:
 *  - `malformed` — form or bounds broken (amount, participants, shares, stamp
 *    not a date). The same packet is refused the same way every time.
 *  - `future` — stamped more than `FUTURE_TOLERANCE_MS` ahead of this device's
 *    clock (`area-stamp.ts`). A later try can pass.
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
  const clean = cleanCostItem(kind, item);
  if (!clean) return "malformed";
  if (!Number.isFinite(Date.parse(clean.updatedAt))) return "malformed";
  if (!isAcceptableAreaStamp(clean.updatedAt)) return "future";
  if (senderDeviceId === null) return null;
  const is = (named: string) => isSameActor(named, senderDeviceId);
  const stored = readArr<Expense | Settlement>(kind === "expense" ? EXPENSE_KEY : SETTLE_KEY).find((x) => x.id === clean.id);
  if (stored && !isAreaStampNewer(clean.updatedAt, stored.updatedAt)) return null;
  if (kind === "expense") {
    if (!stored) return is(clean.createdBy) ? null : "unauthorized";
    if (stored.groupId !== clean.groupId || stored.createdBy !== clean.createdBy) return "unauthorized";
    return is(stored.createdBy) ? null : "unauthorized";
  }
  const s = clean as Settlement;
  if (!stored) {
    if (s.status === "confirmed") return !s.deleted && is(s.toDeviceId) ? null : "unauthorized";
    return is(s.fromDeviceId) ? null : "unauthorized";
  }
  const old = stored as Settlement;
  if (old.deleted || old.status === "confirmed") return "unauthorized";
  if (old.groupId !== s.groupId || old.fromDeviceId !== s.fromDeviceId || old.toDeviceId !== s.toDeviceId
    || old.amountCents !== s.amountCents) return "unauthorized";
  if (s.status === "confirmed") return !s.deleted && is(old.toDeviceId) ? null : "unauthorized";
  return is(old.fromDeviceId) ? null : "unauthorized";
}

/**
 * Eingehendes Kosten-Item übernehmen (Ausgabe ODER Ausgleich). Die Mitglieds-
 * Bindung prüft der Aufrufer (use-p2p-handlers); Form, Grenzen und Rollen prüft
 * {@link costItemRefusal} hier (2950b) — darum braucht es den Absender
 * (`null` nur für meine eigenen Geräte). true, wenn übernommen.
 */
export function applyReceivedCostItem(kind: CostItemKind, item: unknown, senderDeviceId: string | null): boolean {
  if (costItemRefusal(kind, item, senderDeviceId) !== null) return false;
  const clean = cleanCostItem(kind, item);
  if (!clean) return false;
  if (!mergeById(kind === "expense" ? EXPENSE_KEY : SETTLE_KEY, clean)) return false;
  // Auch ein FREMDER Posten geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`): der Absender kennt meine Zweitgeräte nur, soweit
  // meine Geräte-Liste bei ihm angekommen ist.
  if (!applyingSynced) mirrorCostItem(kind, clean);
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
  return readLocalList<PendingCostItem>(PENDING_PREFIX + roomId);
}

/**
 * 2950c: writes the queue as given — no silent cut; the cap is checked where a
 * NEW packet comes in (`addCostPending`). `false` = the queue lies NOWHERE.
 */
export function writeCostPending(roomId: string, items: PendingCostItem[]): boolean {
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), items));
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
  // 2950c: only what really left the store counts as gone — a failed write keeps
  // the expenses (and their receipts), sends no delete note and is retried by
  // the next cleanup.
  const expenses = readArr<Expense>(EXPENSE_KEY);
  let goneExpenses = expenses.filter((e) => e.groupId === groupId);
  if (goneExpenses.length > 0 && !writeArr(EXPENSE_KEY, expenses.filter((e) => e.groupId !== groupId))) goneExpenses = [];
  const settlements = readArr<Settlement>(SETTLE_KEY);
  let goneSettlements = settlements.filter((s) => s.groupId === groupId);
  if (goneSettlements.length > 0 && !writeArr(SETTLE_KEY, settlements.filter((s) => s.groupId !== groupId))) goneSettlements = [];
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
  // 2950c: a list whose write failed did not move — it counts 0 and is not
  // mirrored under the new id.
  let n = 0;
  const expenses = readArr<Expense>(EXPENSE_KEY);
  const nextExpenses = expenses.map((e) => (e?.groupId === from ? (n++, { ...e, groupId: to }) : e));
  if (n > 0 && !writeArr(EXPENSE_KEY, nextExpenses)) n = 0;
  const settlements = readArr<Settlement>(SETTLE_KEY);
  let m = 0;
  const nextSettlements = settlements.map((s) => (s?.groupId === from ? (m++, { ...s, groupId: to }) : s));
  if (m > 0 && !writeArr(SETTLE_KEY, nextSettlements)) m = 0;
  if (n + m > 0) notify();
  if (!applyingSynced) {
    if (n > 0) for (const e of nextExpenses) if (e?.groupId === to) mirrorCostItem("expense", e);
    if (m > 0) for (const st of nextSettlements) if (st?.groupId === to) mirrorCostItem("settlement", st);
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
  if (!writeArr(key, rest)) return false;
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
