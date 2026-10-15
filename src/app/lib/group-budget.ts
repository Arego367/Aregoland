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
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { todayLocal } from "@/app/lib/calendar-grid";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import {
  closeCreditSchedule, computeDueCreditDates, creditHistoryRoot, isValidCreditHistory, legacyCarriedCredits,
  mergeCarriedCredits, mergeIncomingSchedule, scheduledCredits, startAfterHistory,
  type CarriedCredit, type ClosedCreditPeriod, type PocketMoneyRhythm,
} from "@/app/lib/pocket-money";
import { listLocalKeys, readLocal, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp } from "@/app/lib/area-stamp";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";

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
  why: "Warteschlange je Leitung für Budget-Posten an Mitglieder.",
});
/**
 * 2950c: safety cap of one line's queue. Above it the NEW packet is refused
 * (`false` = not queued, **P16**) — until 2950 the oldest waiting packets were
 * cut off silently and never reached the member.
 */
const PENDING_CAP_PER_ROOM = 500;
/** Höchstbetrag der EINSTELLUNG je Termin. */
const MAX_AMOUNT_CENTS = 1_000_00;
/**
 * 2950f: Höchstbetrag EINER Ausgabe. Bis 2950 kappte der Empfang still auf
 * `MAX_AMOUNT_CENTS`, das eigene Gerät aber nicht — eine Ausgabe über 1000 €
 * stand hier anders als bei allen anderen. Jetzt gilt dieselbe Grenze an beiden
 * Stellen, und darüber wird abgelehnt statt gekappt.
 */
const MAX_EXPENSE_CENTS = 10_000_00;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Zufalls-Band der AUSGABEN — sauber getrennt von den festen `gb-`-Gutschrift-Ids. */
const EXPENSE_ID_PREFIX = "gbe-";
/**
 * Kontingent EMPFANGENER Ausgaben je Mitglied+Gruppe. Ersetzt einen globalen
 * Speicher-Deckel: ein Deckel würfe still Ausgaben hinaus, und die kommen nicht
 * wieder — der Stand drifte auf jedem Gerät anders davon. Das Taschengeld
 * deckelt sein Kassenbuch ebenfalls nicht. Statt zu deckeln begrenzen wir, was
 * ein FREMDES Mitglied einkippen kann.
 *
 * 2950b: es zählen nur LEBENDE Zeilen (Grabsteine nicht), meine eigenen Geräte
 * (Verteiler) sind ausgenommen, und 150 war zu eng — ein Mitglied, das jeden
 * Kaffee einträgt, stand nach einem halben Jahr bei allen anderen still. Die
 * eigene Erfassung prüft dieselbe Grenze, damit nichts entsteht, was die
 * anderen dann ablehnen.
 */
const MAX_INCOMING_ENTRIES_PER_MEMBER = 3000;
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

/** 2950f: ein echtes Kalenderdatum `YYYY-MM-DD` (kein 2026-02-31). */
function isCalendarDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const ms = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v;
}

/**
 * Did this device take the value? (1889x, 2950c) Everything here reads via
 * `readLocal`/`readLocalList`, so a state the store refused and the shelf
 * caught IS here — the device counts with it and the next free space stores it
 * for real. Only `nowhere` means "not taken". Until 2950 this file asked the
 * narrow question (`writeLocal`): a budget held on the shelf showed here, was
 * reported "not saved" and never announced — the group diverged.
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

export function budgetConfigKey(groupId: string, memberDeviceId: string): string {
  return `${groupId}:${memberDeviceId}`;
}

// ── Speicher ────────────────────────────────────────────────────────────────

function readConfigs(): Record<string, BudgetConfig> {
  try {
    // Ueber `readLocal` (1409n) — eine Sicht auf den Bestand, nicht zwei.
    const raw = JSON.parse(readLocal(CONFIG_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** Ablegen — `false` heisst, die Einstellungen liegen NIRGENDS (1409g, 2950c). */
function writeConfigs(map: Record<string, BudgetConfig>): boolean {
  return heldOnDevice(placeLocal(CONFIG_KEY, JSON.stringify(map)));
}

function readLedger(): BudgetEntry[] {
  return readLocalList<BudgetEntry>(LEDGER_KEY);
}

// KEIN Deckel — siehe MAX_INCOMING_ENTRIES_PER_MEMBER. Ein Rauswerfen würde
// nachwachsende Gutschriften wiederbeleben und Ausgaben still verlieren.
/** Ablegen — `false` heisst, das Kassenbuch liegt NIRGENDS (1409g, 2950c). */
function writeLedger(all: BudgetEntry[]): boolean {
  return heldOnDevice(placeLocal(LEDGER_KEY, JSON.stringify(all)));
}

/** Lebende Zeilen eines Mitglieds in einer Gruppe — das Kontingent (2950b). */
function liveEntriesOf(ledger: BudgetEntry[], groupId: string, memberDeviceId: string): number {
  let n = 0;
  for (const x of ledger) if (x.groupId === groupId && x.memberDeviceId === memberDeviceId && !x.deleted) n++;
  return n;
}

// ── Einstellung ─────────────────────────────────────────────────────────────

export function getBudgetConfig(groupId: string, memberDeviceId: string): BudgetConfig | null {
  return readConfigs()[budgetConfigKey(groupId, memberDeviceId)] ?? null;
}

/** Alle Budget-Einstellungen EINER Gruppe (für die Übersicht je Mitglied). */
export function listBudgetConfigs(groupId: string): BudgetConfig[] {
  return Object.values(readConfigs()).filter((c) => c.groupId === groupId);
}

/** ALLE bekannten Einstellungen (jede Gruppe, jedes Mitglied). */
export function listAllBudgetConfigs(): BudgetConfig[] {
  return Object.values(readConfigs());
}

function isValidConfigShape(c: Partial<BudgetConfig>): boolean {
  if (!c || typeof c.groupId !== "string" || !c.groupId) return false;
  if (typeof c.memberDeviceId !== "string" || !c.memberDeviceId) return false;
  // 2950f: ganze Cent, ganze Tage — ein Bruchteil rechnete auf jedem Gerät krumm.
  if (!Number.isInteger(c.amountCents)) return false;
  if ((c.amountCents as number) < 0 || (c.amountCents as number) > MAX_AMOUNT_CENTS) return false;
  if (c.rhythm !== "weekly" && c.rhythm !== "monthly") return false;
  if (c.rhythm === "weekly" && !(Number.isInteger(c.weekday) && (c.weekday as number) >= 0 && (c.weekday as number) <= 6)) return false;
  if (c.rhythm === "monthly" && !(Number.isInteger(c.dayOfMonth) && (c.dayOfMonth as number) >= 1 && (c.dayOfMonth as number) <= 28)) return false;
  if (!isCalendarDate(c.startDate)) return false;
  if (typeof c.active !== "boolean") return false;
  // 2950c: der Stempel ist eine Zeit, kein Text — und nicht weiter voraus als die
  // Toleranz (`area-stamp.ts`). Ein „9999-…" überstimmte sonst jede spätere
  // Änderung des Eigentümers dauerhaft.
  if (!isAcceptableAreaStamp(c.updatedAt)) return false;
  return isValidCreditHistory(c, "gb-");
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
  const prev = getBudgetConfig(input.groupId, input.memberDeviceId);
  const past = prev
    ? closeCreditSchedule(prev, today(), legacyCarriedCredits(storedCreditsOf(input.groupId, input.memberDeviceId), creditHistoryRoot(prev)))
    : { history: [], carried: [] };
  const config: BudgetConfig = {
    groupId: input.groupId,
    memberDeviceId: input.memberDeviceId,
    amountCents: Math.min(MAX_AMOUNT_CENTS, Math.max(0, Math.round(input.amountCents))),
    rhythm: input.rhythm === "weekly" ? "weekly" : "monthly",
    ...(input.rhythm === "weekly" ? { weekday: input.weekday ?? 1 } : { dayOfMonth: input.dayOfMonth ?? 1 }),
    startDate: startAfterHistory(past.history, today()),
    active: input.active !== false,
    updatedAt: new Date().toISOString(),
    history: past.history,
    carried: past.carried,
  };
  if (!isValidConfigShape(config)) return null;
  const map = readConfigs();
  map[budgetConfigKey(config.groupId, config.memberDeviceId)] = config;
  // Erst ablegen, dann melden (1409g): der Aufrufer faechert die Rueckgabe.
  if (!writeConfigs(map)) return null;
  notify();
  return config;
}

/**
 * Altbestand in die Vorgeschichte heben und eine zu arm gehobene Fassung heilen
 * (11.14, 1889d): die gespeicherten Gutschriften bis zum Beginn der
 * Vorgeschichte werden mit `carried` VEREINIGT, nie ersetzt. Der Aufrufer meldet
 * die Rückgabe an die Mitglieder (`announceBudgetItem`). `null` = nichts zu tun
 * oder nicht abgelegt.
 *
 * **Der Stempel der Heilung ist an ihren Vorgänger gebunden, nicht an die Uhr
 * (1889y).** Beim Taschengeld hat eine Heilung, die auf `Date.now()` stempelte,
 * eine JÜNGERE Entscheidung zurückgedreht: ein veraltetes Zweitgerät heilte
 * seinen alten Betrag, der frische Stempel gewann den LWW-Vergleich, und der
 * Betrag stand wieder auf dem alten Wert (1889m). Hier war dasselbe Muster
 * bisher nur deshalb harmlos, weil je Einstellung genau ein Gerät schreibt —
 * eine Zusage über die Einmaligkeit der `deviceId`, also über eine fremde
 * Baustelle. `updatedAt + 1 ms` braucht sie nicht: die Heilung ist damit
 * verlässlich jünger als die Fassung, die sie heilt (sie verbreitet sich also),
 * und verlässlich älter als jede Entscheidung, die danach getroffen wurde (sie
 * kann also keine überholen). Der Altbestand kommt ohnehin unabhängig vom
 * Stempel an: `mergeIncomingSchedule` vereinigt `carried` auch aus einer
 * älteren Fassung.
 */
export function migrateBudgetConfig(groupId: string, memberDeviceId: string): BudgetConfig | null {
  const config = getBudgetConfig(groupId, memberDeviceId);
  if (!config) return null;
  const carried = mergeCarriedCredits(
    config.carried ?? [],
    legacyCarriedCredits(storedCreditsOf(groupId, memberDeviceId), creditHistoryRoot(config)),
  );
  const unchanged = carried.length === (config.carried ?? []).length
    && carried.every((c, i) => { const o = (config.carried ?? [])[i]; return o && o.id === c.id && o.date === c.date && o.amountCents === c.amountCents; });
  if (config.history !== undefined && unchanged) return null;
  const migrated: BudgetConfig = {
    ...config,
    history: config.history ?? [],
    carried,
    updatedAt: new Date((Date.parse(config.updatedAt) || 0) + 1).toISOString(),
  };
  if (!isValidConfigShape(migrated)) return null;
  const map = readConfigs();
  map[budgetConfigKey(groupId, memberDeviceId)] = migrated;
  if (!writeConfigs(map)) return null;
  notify();
  return migrated;
}

/**
 * Empfang einer fremden Einstellung — die Einstellung nach LWW über
 * `updatedAt`, `carried` vereinigt (`mergeIncomingSchedule`, 1889d): eine
 * ärmere Fassung gewinnt nie gegen eine reichere.
 */
export function applyIncomingBudgetConfig(raw: unknown): boolean {
  const c = raw as Partial<BudgetConfig>;
  if (!isValidConfigShape(c)) return false;
  const map = readConfigs();
  const key = budgetConfigKey(c.groupId as string, c.memberDeviceId as string);
  // 2950c: a stamp lying here from before 2950 that is no time or lies far
  // ahead counts as the oldest — the next real change heals the frozen config.
  const local = map[key] && areaStampMs(map[key].updatedAt) === 0 ? { ...map[key], updatedAt: "" } : map[key];
  const next = mergeIncomingSchedule(local, c as BudgetConfig);
  if (!next) return false;
  map[key] = next;
  if (!writeConfigs(map)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

// ── Kassenbuch ──────────────────────────────────────────────────────────────

/** Feste Gutschrift-Id — auf jedem Gerät identisch (Schutz 1 gegen Doppel-Gutschrift). */
export function budgetCreditIdFor(groupId: string, memberDeviceId: string, date: string): string {
  return `gb-${groupId}-${memberDeviceId}-${date}`;
}

/** Die GESPEICHERTEN Gutschrift-Datensätze eines Mitglieds — nur noch Altbestand. */
function storedCreditsOf(groupId: string, memberDeviceId: string): BudgetEntry[] {
  return readLedger().filter((e) =>
    e.kind === "credit" && e.groupId === groupId && e.memberDeviceId === memberDeviceId && !e.deleted);
}

/**
 * Die Gutschriften, die zählen — gerechnet auf jedem Gerät, auch für die
 * ANDEREN Mitglieder (sonst stünde deren Übersicht hier auf 0). Mit
 * Vorgeschichte kommen alle aus der Einstellung; ohne (Altbestand) die
 * gespeicherten je Tag einmal plus die noch offenen Termine des laufenden
 * Zeitraums.
 */
function budgetCredits(groupId: string, memberDeviceId: string, at: string): BudgetEntry[] {
  const config = getBudgetConfig(groupId, memberDeviceId);
  const byDate = new Map<string, BudgetEntry>();
  for (const e of storedCreditsOf(groupId, memberDeviceId).sort((a, b) => a.id.localeCompare(b.id))) {
    if (!byDate.has(e.date)) byDate.set(e.date, e);
  }
  if (!config) return [...byDate.values()];
  const toEntry = (id: string, date: string, amountCents: number): BudgetEntry => ({
    id, groupId, memberDeviceId, kind: "credit", amountCents, date, createdAt: `${date}T00:00:00.000Z`,
  });
  const idFor = (date: string) => budgetCreditIdFor(groupId, memberDeviceId, date);
  if (config.history !== undefined) {
    return scheduledCredits(config, idFor, at).map((c) => toEntry(c.id, c.date, c.amountCents));
  }
  for (const date of computeDueCreditDates(config, at)) {
    if (!byDate.has(date)) byDate.set(date, toEntry(idFor(date), date, config.amountCents));
  }
  return [...byDate.values()];
}

export function loadBudgetLedger(groupId: string, memberDeviceId: string, at = today()): BudgetEntry[] {
  return [
    ...readLedger().filter((e) =>
      e.groupId === groupId && e.memberDeviceId === memberDeviceId && !e.deleted && e.kind !== "credit"),
    ...budgetCredits(groupId, memberDeviceId, at),
  ].sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

/** Noch frei = Gutschriften − Ausgaben (in Cent). */
export function budgetBalanceCents(groupId: string, memberDeviceId: string, at = today()): number {
  let sum = 0;
  for (const e of loadBudgetLedger(groupId, memberDeviceId, at)) {
    if (e.kind === "credit") sum += e.amountCents;
    else if (e.kind === "expense") sum -= e.amountCents;
  }
  return sum;
}

/** Eigene persönliche Ausgabe gegen den eigenen Frei-Betrag. Liefert den Eintrag zum Fanout. */
export function addBudgetExpense(input: {
  groupId: string;
  memberDeviceId: string;
  amountCents: number;
  note?: string;
}): BudgetEntry | null {
  const amountCents = Math.round(input.amountCents);
  // 2950f: dieselben Grenzen wie am Empfang — sonst stünde hier eine Ausgabe,
  // die kein anderes Mitglied annimmt.
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_EXPENSE_CENTS) return null;
  const entry: BudgetEntry = {
    id: rid("gbe"),
    groupId: input.groupId,
    memberDeviceId: input.memberDeviceId,
    kind: "expense",
    amountCents,
    date: today(),
    note: input.note?.trim() || undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const ledger = readLedger();
  if (liveEntriesOf(ledger, entry.groupId, entry.memberDeviceId) >= MAX_INCOMING_ENTRIES_PER_MEMBER) return null;
  ledger.push(entry);
  if (!writeLedger(ledger)) return null;
  notify();
  return entry;
}

/**
 * EIGENE Ausgabe zurücknehmen (Grabstein, LWW). Liefert den Eintrag zum Fanout.
 * `ownerDeviceId` ist Pflicht: die Id allein erteilt keine Autorität — sonst nähme
 * die nächste Verdrahtung versehentlich eine FREMDE Ausgabe zurück.
 */
export function removeBudgetExpense(id: string, ownerDeviceId: string): BudgetEntry | null {
  const ledger = readLedger();
  const idx = ledger.findIndex((e) => e.id === id);
  if (idx < 0 || ledger[idx].kind !== "expense") return null;
  if (ledger[idx].memberDeviceId !== ownerDeviceId) return null;
  const next: BudgetEntry = { ...ledger[idx], deleted: true, updatedAt: new Date().toISOString() };
  ledger[idx] = next;
  if (!writeLedger(ledger)) return null;
  notify();
  return next;
}

/**
 * 2950f: Ist die Zeile so geformt, dass KEIN Versuch sie je annehmen kann?
 * Ganze Cent über 0 bis `MAX_EXPENSE_CENTS`, ein echtes Kalenderdatum, ein
 * Stempel, der eine Zeit ist. Bis 2950 wurden Bruchteile gerundet, Beträge
 * gekappt, 0 angenommen und jede Zeichenkette als Datum abgelegt.
 * Ein Stempel aus der ZUKUNFT ist nicht kaputt — er wird später angenommen.
 */
export function isBudgetEntryMalformed(raw: unknown): boolean {
  const e = raw as Partial<BudgetEntry> | null;
  if (!e || typeof e !== "object" || typeof e.id !== "string" || !e.id) return true;
  if (typeof e.groupId !== "string" || !e.groupId || typeof e.memberDeviceId !== "string" || !e.memberDeviceId) return true;
  if (e.kind !== "expense" || !e.id.startsWith(EXPENSE_ID_PREFIX)) return true;
  if (!Number.isSafeInteger(e.amountCents) || (e.amountCents as number) <= 0 || (e.amountCents as number) > MAX_EXPENSE_CENTS) return true;
  if (!isCalendarDate(e.date)) return true;
  if (e.updatedAt !== undefined && (typeof e.updatedAt !== "string" || !Number.isFinite(Date.parse(e.updatedAt)))) return true;
  return false;
}

/**
 * Empfang eines fremden Eintrags. Insert-only-Union per Id; die EINZIGE erlaubte
 * Änderung an einem bekannten Eintrag ist der Grabstein (LWW über `updatedAt`).
 * GUTSCHRIFTEN werden NIE übernommen (Schutz 3) — jedes Gerät rechnet sie selbst.
 */
export function applyIncomingBudgetEntry(raw: unknown, fromOwnDevice = false): boolean {
  if (isBudgetEntryMalformed(raw)) return false;
  const e = raw as Partial<BudgetEntry>;
  if (e.updatedAt !== undefined && !isAcceptableAreaStamp(e.updatedAt)) return false; // 2950c: zu weit voraus — später

  if (!e || typeof e.id !== "string" || !e.id) return false;
  if (typeof e.groupId !== "string" || !e.groupId) return false;
  if (typeof e.memberDeviceId !== "string" || !e.memberDeviceId) return false;
  if (e.kind === "credit") return false; // Gutschriften reisen nicht.
  if (e.kind !== "expense") return false;
  // ID-BAND: Ausgaben tragen IMMER das Zufalls-Band `gbe-`, Gutschriften das
  // deterministische `gb-<groupId>-<memberDeviceId>-<date>`. Die `kind`-Sperre oben
  // prüft nur das FELD — ohne diese Id-Trennung könnte ein Paket, das sich
  // `kind: "expense"` nennt, eine GUTSCHRIFT-Zeile adressieren: deren Id kann jedes
  // Mitglied vorausberechnen, und eine gespeicherte Ausgabe unter dieser Id
  // stünde neben der gerechneten Gutschrift mit derselben Id.
  if (!e.id.startsWith(EXPENSE_ID_PREFIX)) return false;
  const clean: BudgetEntry = {
    id: e.id,
    groupId: e.groupId,
    memberDeviceId: e.memberDeviceId,
    kind: "expense",
    // 2950f: geprüft in `isBudgetEntryMalformed` — ganze Cent, > 0, echtes Datum.
    amountCents: e.amountCents as number,
    date: e.date as string,
    note: typeof e.note === "string" ? e.note : undefined,
    createdAt: typeof e.createdAt === "string" ? e.createdAt : new Date().toISOString(),
    updatedAt: typeof e.updatedAt === "string" ? e.updatedAt : undefined,
    ...(e.deleted === true ? { deleted: true as const } : {}),
  };
  const ledger = readLedger();
  const idx = ledger.findIndex((x) => x.id === clean.id);
  if (idx < 0) {
    // Kontingent: begrenzt, wie viele LEBENDE Zeilen EIN Mitglied in EINER Gruppe
    // belegen kann (2950b) — nicht für meine eigenen Geräte, die sind kein Fremder.
    if (!fromOwnDevice && !clean.deleted
      && liveEntriesOf(ledger, clean.groupId, clean.memberDeviceId) >= MAX_INCOMING_ENTRIES_PER_MEMBER) return false;
    ledger.push(clean);
    if (!writeLedger(ledger)) return false; // nicht abgelegt ⇒ nicht uebernommen
    notify();
    return true;
  }
  // Eine BEKANNTE Zeile darf nur ihr Eigentümer in derselben Gruppe ändern. Die Id
  // WÄHLT die Zeile — sie ERTEILT keine Autorität: `applyReceivedBudgetItem` prüft
  // nur den SELBST BEHAUPTETEN Eigentümer des eingehenden Pakets. Ohne diesen
  // Abgleich gegen die GESPEICHERTE Zeile trägt ein Mitglied einfach seinen eigenen
  // Namen ein und übernimmt per Id eine fremde Zeile (Ausgabe löschen, Gutschrift
  // überschreiben). Deshalb: Eigentümer + Gruppe + Art müssen übereinstimmen.
  const local = ledger[idx];
  if (local.groupId !== clean.groupId) return false;
  if (local.memberDeviceId !== clean.memberDeviceId) return false;
  if (local.kind !== "expense") return false;
  // 2950c: als Zeit verglichen (`area-stamp.ts`), nicht als Text.
  if (areaStampMs(clean.updatedAt) <= areaStampMs(local.updatedAt ?? local.createdAt)) return false;
  // Nur die veränderlichen Felder übernehmen — NIE die ganze Zeile ersetzen.
  ledger[idx] = {
    ...local,
    amountCents: clean.amountCents,
    note: clean.note,
    date: clean.date,
    updatedAt: clean.updatedAt,
    ...(clean.deleted === true ? { deleted: true as const } : {}),
  };
  if (!writeLedger(ledger)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/**
 * Empfangs-Einstieg. Die Absender-/Mitglieds-Bindung prüft der Aufrufer
 * (use-p2p-handlers); hier gilt zusätzlich die EIGENTÜMER-Regel: ein Paket zählt
 * nur, wenn der Absender konto-gebunden zum `memberDeviceId` ist — niemand setzt
 * oder bebucht ein fremdes Budget.
 */
/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
export function isBudgetItemCovered(kind: BudgetItemKind, item: unknown): boolean {
  const i = item as { id?: unknown; groupId?: unknown; memberDeviceId?: unknown; updatedAt?: unknown } | null;
  const at = typeof i?.updatedAt === "string" ? i.updatedAt : "";
  if (kind === "config") {
    if (typeof i?.groupId !== "string" || typeof i?.memberDeviceId !== "string") return false;
    const stored = readConfigs()[budgetConfigKey(i.groupId, i.memberDeviceId)];
    return !!stored && areaStampMs(stored.updatedAt) >= areaStampMs(at);
  }
  return readLedger().some((e) => e.id === i?.id && areaStampMs(e.updatedAt ?? e.createdAt) >= areaStampMs(at));
}

/**
 * 2950b: kann KEIN späterer Versuch dieses Paket annehmen? (Form, Grenzen,
 * Stempel, der keine Zeit ist.) Dann quittiert der Empfang `never` — bis 2950
 * kam es als `not-yet` immer wieder. Ein Stempel aus der Zukunft, ein fremdes
 * Budget oder ein volles Kontingent sind KEIN Formfehler: das kann sich ändern.
 */
export function isBudgetItemMalformed(kind: BudgetItemKind, item: unknown): boolean {
  if (kind === "entry") return isBudgetEntryMalformed(item);
  const c = item as Partial<BudgetConfig> | null;
  if (!c || typeof c.updatedAt !== "string" || !Number.isFinite(Date.parse(c.updatedAt))) return true;
  return !isValidConfigShape({ ...c, updatedAt: new Date(0).toISOString() });
}

export function applyReceivedBudgetItem(kind: BudgetItemKind, item: unknown, senderDeviceId: string): boolean {
  const owner = (item as { memberDeviceId?: unknown })?.memberDeviceId;
  if (typeof owner !== "string" || !owner) return false;
  if (owner !== senderDeviceId && !isSenderAccountProven(owner, senderDeviceId)) return false;
  if (kind !== "config" && kind !== "entry") return false;
  const applied = kind === "config" ? applyIncomingBudgetConfig(item) : applyIncomingBudgetEntry(item, false);
  if (!applied) return false;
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
  return listBudgetConfigs(groupId).length;
}

// ── Fanout ──────────────────────────────────────────────────────────────────

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 *
 * Die EIGENTÜMER-Regel fällt damit NICHT weg: `applyIncomingBudgetEntry` prüft
 * sie weiter gegen die GESPEICHERTE Zeile (Gruppe + Eigentümer + Art), und
 * Gutschriften nimmt es überhaupt nicht an. Was hier entfällt, ist allein die
 * Frage nach dem ABSENDER — und die ist auf diesem Kanal beantwortet.
 */
export function applySyncedBudgetItem(kind: BudgetItemKind, item: unknown): boolean {
  if (kind === "config") return applyIncomingBudgetConfig(item);
  if (kind === "entry") return applyIncomingBudgetEntry(item, true);
  return false;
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
  return readLocalList<PendingBudgetItem>(PENDING_PREFIX + roomId);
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
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), queue));
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}

/** 1758l: write the whole queue of one line — the writer the receipt operations need (`circle-receipt-queues.ts`). */
export function writeBudgetPending(roomId: string, items: PendingBudgetItem[]): boolean {
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), items));
  announceCirclePending();
  return stored;
}

export function removeBudgetPending(roomId: string, item: PendingBudgetItem): boolean {
  return writeBudgetPending(roomId, loadBudgetPending(roomId).filter((p) => slotOf(p) !== slotOf(item)));
}

/** Alle Leitungen mit wartenden Budget-Ständen (nur fürs Aufräumen gebraucht). */
export function listBudgetPendingRooms(): string[] {
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
}

/**
 * Budget einer Gruppe LOKAL wegräumen — Konfigurationen ALLER Mitglieder plus
 * das ganze Buch. Hart, ohne Fanout und ohne Grabstein: Aufräumen beim eigenen
 * Austritt (11.26), kein „für alle löschen". Wartende Stände dieser Gruppe
 * fliegen aus allen Outboxen.
 */
export function removeGroupBudgetLocal(groupId: string): void {
  const configs = readConfigs();
  let touched = false;
  const goneConfigKeys: string[] = [];
  for (const [key, config] of Object.entries(configs)) {
    if (config?.groupId !== groupId) continue;
    delete configs[key];
    goneConfigKeys.push(key);
    touched = true;
  }
  // 2950c: only what really left the store counts as gone — no delete note for a
  // config or line that still lies here; the next cleanup tries again.
  if (touched && !writeConfigs(configs)) { touched = false; goneConfigKeys.length = 0; }
  const ledger = readLedger();
  // Nur AUSGABEN: Gutschriften haben nie einen Topf gesehen (sie reisen nicht),
  // eine Lösch-Notiz für sie wäre eine Notiz über etwas, das drüben gar nicht
  // aus diesem Topf stammt.
  let goneEntries = ledger.filter((e) => e.groupId === groupId && e.kind === "expense");
  const rest = ledger.filter((e) => e.groupId !== groupId);
  if (rest.length !== ledger.length) {
    if (writeLedger(rest)) touched = true;
    else goneEntries = [];
  }
  if (touched) {
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
    // ohne sie böte ein Schwestergerät seinen Bestand beim nächsten Treffen an,
    // und das Budget der verlassenen Gruppe läge hier wieder als unsichtbare
    // Waise (**R6**).
    if (!applyingSynced) {
      for (const key of goneConfigKeys) syncRemove(POT_BUDGET_CONFIG, key);
      for (const e of goneEntries) syncRemove(POT_BUDGET_ENTRY, e.id);
    }
  }
  for (const roomId of listBudgetPendingRooms()) {
    const queue = loadBudgetPending(roomId);
    const keep = queue.filter((p) => p.item?.groupId !== groupId);
    if (keep.length === queue.length) continue;
    // Aufräumen einer verschwundenen Gruppe: schlägt es fehl, bleibt der
    // Wartestand stehen und der nächste Durchgang nimmt ihn — nichts geht
    // verloren, es liegt nur länger da.
    placeLocalList(pendingKey(roomId), keep);
  }
}

/**
 * Budget-Einstellungen und Kassenbuch einer Gruppe auf eine NEUE Kennung
 * umschreiben (Umzug, 1414). Gegenstück zu {@link removeGroupBudgetLocal}.
 * Liefert die Zahl der umgeschriebenen Einträge (Einstellungen + Buchungen).
 *
 * ZWEI Stellen tragen die Kennung, nicht eine — und die zweite ist die
 * gefährliche: Der Schlüssel der Einstellung ist `<groupId>:<member>`, und die
 * Id einer GUTSCHRIFT ist `gb-<groupId>-<member>-<datum>`. Gerechnete
 * Gutschriften nehmen die Kennung der Einstellung von selbst mit; gespeicherte
 * Alt-Gutschriften und die `carried`-Einträge der Vorgeschichte tragen sie aber
 * fest in der Id. Blieben sie auf der alten Kennung stehen, stünde derselbe Tag
 * unter zwei Ids. Beide werden darum neu abgeleitet.
 *
 * Die Ausgaben behalten ihre Zufalls-Id: sie hängt an nichts.
 */
export function moveGroupBudgetLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  let n = 0;
  const configs = readConfigs();
  const nextConfigs: Record<string, BudgetConfig> = {};
  for (const [key, config] of Object.entries(configs)) {
    if (config?.groupId !== from) { nextConfigs[key] = config; continue; }
    nextConfigs[budgetConfigKey(to, config.memberDeviceId)] = {
      ...config,
      groupId: to,
      ...(config.carried
        ? { carried: config.carried.map((c) => ({ ...c, id: budgetCreditIdFor(to, config.memberDeviceId, c.date) })) }
        : {}),
    };
    n++;
  }
  // 2950c: a store whose write failed did not move — it counts 0 and is not
  // mirrored under the new id (the move is repeatable).
  if (n > 0 && !writeConfigs(nextConfigs)) n = 0;
  const ledger = readLedger();
  let m = 0;
  const nextLedger = ledger.map((e) => {
    if (e?.groupId !== from) return e;
    m++;
    return {
      ...e,
      groupId: to,
      id: e.kind === "credit" ? budgetCreditIdFor(to, e.memberDeviceId, e.date) : e.id,
    };
  });
  if (m > 0 && !writeLedger(nextLedger)) m = 0;
  if (n + m > 0) notify();
  if (!applyingSynced) {
    if (n > 0) for (const c of Object.values(nextConfigs)) if (c?.groupId === to) mirrorBudgetItem("config", c);
    if (m > 0) for (const e of nextLedger) if (e?.groupId === to) mirrorBudgetItem("entry", e);
  }
  return n + m;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Eine Einstellung LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropBudgetConfigLocal(key: string): boolean {
  const map = readConfigs();
  if (!(key in map)) return false;
  delete map[key];
  if (!writeConfigs(map)) return false;
  notify();
  return true;
}

/** Eine Kassenbuch-Zeile LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropBudgetEntryLocal(id: string): boolean {
  const ledger = readLedger();
  const rest = ledger.filter((e) => e.id !== id);
  if (rest.length === ledger.length) return false;
  if (!writeLedger(rest)) return false;
  notify();
  return true;
}

let budgetSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initGroupBudgetSync(): void {
  if (budgetSyncWired) return;
  budgetSyncWired = true;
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
    // Nur AUSGABEN: Gutschriften rechnet jedes Gerät selbst aus der Einstellung
    // samt Vorgeschichte, und die Empfangs-Seite lehnt sie ab. Sie in den
    // Voll-Stand zu legen hieße, bei jedem Treffen Zeilen anzubieten, die der
    // Gegenüber garantiert verwirft.
    readState: () => readLedger().filter((e) => e.kind === "expense"),
  });
  syncBackfillOnce(POT_BUDGET_CONFIG, () => listAllBudgetConfigs());
  syncBackfillOnce(POT_BUDGET_ENTRY, () => readLedger().filter((e) => e.kind === "expense"));
}
