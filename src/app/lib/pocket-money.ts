/**
 * Taschengeld (11.14) — reines KASSENBUCH Kind + Verwalter, KEINE echte
 * Zahlung. Der Verwalter richtet Betrag + Rhythmus ein; die Gutschriften
 * entstehen DETERMINISTISCH aus der Einstellung: jede Seite errechnet selbst,
 * welche Termine seit der Einstellung fällig sind, mit FESTEN Ids
 * (`pm-<childId>-<datum>`) — gleiche Rechnung überall, Insert-only-Union per
 * Id, also keine Doppel-Buchung und kein Hintergrund-Job (der Lauf passiert
 * beim Öffnen des Bereichs).
 *
 * Divergenz-Schutz: JEDE Einstellungs-Änderung (Betrag/Rhythmus/aktiv) setzt
 * `startDate` auf heute (Zäsur). Vor der Zäsur bleiben die materialisierten
 * Buchungen wie sie sind (und syncen als Bestand), ab der Zäsur rechnen alle
 * Geräte mit derselben neuen Einstellung — es kann nie passieren, dass zwei
 * Geräte denselben Termin mit verschiedenen Beträgen errechnen.
 *
 * Transport: eigene Geräte über die Sync-Töpfe `pocket_money_config` (LWW je
 * Kind) + `pocket_money_entry` (Insert-only je Buchung); Kind ↔ Verwalter
 * P2P über die versiegelten 1:1-Leitungen mit Pending-Outbox (Einstellungs-
 * Paket `pocket_money_config`). Kein Server-Speicher (eiserne Regel).
 *
 * Teil 2: `expense` (Verwalter trägt Ausgabe ein, sofort stand-wirksam) und
 * `payout` (Bargeld mit beidseitiger Quittung: Kind fordert an → Verwalter
 * „ausgezahlt" → Kind „erhalten" — erst DANN sinkt der Stand) plus Wünsche/
 * Bargeld-Anfragen (`PocketMoneyRequest`, kein Kassenbuch-Eintrag). Buchungen
 * und Anfragen reisen als versiegelte P2P-Pakete zwischen Kind und Verwaltern
 * (Rollen-Matrix in `applyPocketMoneyEntryFromPeer`: Gutschriften NIE über
 * P2P — die errechnet jede Seite nur selbst).
 */
import { registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";
import { childAliasSet } from "@/app/lib/child-device-aliases";

const CONFIG_KEY = "aregoland_pocket_money_config";
const LEDGER_KEY = "aregoland_pocket_money_ledger";
const PENDING_PREFIX = "aregoland_pocket_money_pending_";
const POT_CONFIG = "pocket_money_config";
const POT_ENTRY = "pocket_money_entry";
const REQUESTS_KEY = "aregoland_pocket_money_requests";
const POT_REQUEST = "pocket_money_request";

export const POCKET_MONEY_EVENT = "aregoland-pocket-money-changed";

export type PocketMoneyRhythm = "weekly" | "monthly";

export interface PocketMoneyConfig {
  /** Kind-Kennung (Erstgerät, wie in der Kinder-Verknüpfung). */
  childId: string;
  /** Betrag je Gutschrift in Cent (ganzzahlig — keine Gleitkomma-Buchhaltung). */
  amountCents: number;
  rhythm: PocketMoneyRhythm;
  /** 0 (So) – 6 (Sa); nur bei weekly. */
  weekday?: number;
  /** 1 – 28; nur bei monthly (29+ gibt es nicht in jedem Monat). */
  dayOfMonth?: number;
  /** Zäsur: Gutschriften entstehen erst ab diesem Tag (YYYY-MM-DD). */
  startDate: string;
  active: boolean;
  configuredBy: string;
  updatedAt: string;
}

export type PocketMoneyEntryKind = "credit" | "expense" | "payout";

export interface PocketMoneyEntry {
  /** Gutschrift: deterministisch `pm-<childId>-<datum>`; sonst zufällig. */
  id: string;
  childId: string;
  kind: PocketMoneyEntryKind;
  /** Immer positiv; die Richtung bestimmt `kind` (credit +, expense/payout −). */
  amountCents: number;
  date: string;
  note?: string;
  createdBy: string;
  createdAt: string;
  /**
   * Nur payout: beidseitige Quittung — der Stand sinkt erst mit
   * `confirmed` (Verwalter „ausgezahlt" → Kind „erhalten").
   */
  payoutStatus?: "pending_child" | "confirmed";
  /** Nur payout: LWW-Stempel für den Quittungs-Übergang. */
  updatedAt?: string;
}

export type PocketMoneyRequestKind = "wish" | "cash";
export type PocketMoneyRequestStatus = "open" | "done" | "declined";

/**
 * Wunsch oder Bargeld-Anfrage des Kindes — KEIN Kassenbuch-Eintrag. Ein
 * erledigter Bargeld-Wunsch mündet in einen `payout`-Eintrag (Quittungs-
 * Kette); ein Wunsch wird nur erledigt/abgelehnt.
 */
export interface PocketMoneyRequest {
  id: string;
  childId: string;
  kind: PocketMoneyRequestKind;
  /** Wunsch-Text (wish) bzw. optionale Notiz (cash). */
  text?: string;
  /** Nur cash: gewünschter Betrag in Cent. */
  amountCents?: number;
  status: PocketMoneyRequestStatus;
  createdBy: string;
  createdAt: string;
  /** LWW-Stempel für Status-Übergänge. */
  updatedAt: string;
  resolvedBy?: string;
}

// ── Speicher ─────────────────────────────────────────────────────────────────

function readConfigs(): Record<string, PocketMoneyConfig> {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

function writeConfigs(map: Record<string, PocketMoneyConfig>): void {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(map)); } catch { /* Quota */ }
}

function readLedger(): PocketMoneyEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LEDGER_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeLedger(entries: PocketMoneyEntry[]): void {
  try { localStorage.setItem(LEDGER_KEY, JSON.stringify(entries)); } catch { /* Quota */ }
}

function readRequests(): PocketMoneyRequest[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REQUESTS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeRequests(items: PocketMoneyRequest[]): void {
  try { localStorage.setItem(REQUESTS_KEY, JSON.stringify(items)); } catch { /* Quota */ }
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(POCKET_MONEY_EVENT)); } catch { /* noop */ }
}

function randomId(prefix: string): string {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

// ── Einstellung ──────────────────────────────────────────────────────────────

export function loadPocketMoneyConfigs(): Record<string, PocketMoneyConfig> {
  return readConfigs();
}

/**
 * Die Einstellung dieses Kindes.
 *
 * 1347a: Gelesen wird über ALLE Geräte-Kennungen des Kindes
 * ({@link childAliasSet}) — Verwalter und Kind meinen nicht dieselbe: der
 * Verwalter rechnet mit dem Vertreter der Geräte-Gruppe, das Kind auf seinem
 * Gerät mit seiner eigenen Kennung, und ein neu gekoppeltes Kind-Gerät bringt
 * eine weitere mit. Vorher war das Taschengeld auf jeder Seite weg, die gerade
 * eine andere Kennung führte. Bei mehreren Ständen gewinnt der jüngste
 * (`updatedAt`) — dieselbe LWW-Regel wie beim Empfang.
 */
export function getPocketMoneyConfig(childId: string): PocketMoneyConfig | null {
  const map = readConfigs();
  const direct = map[childId];
  if (direct) return direct;
  let best: PocketMoneyConfig | null = null;
  for (const alias of childAliasSet(childId)) {
    const config = map[alias];
    if (!config) continue;
    if (!best || (config.updatedAt ?? "") > (best.updatedAt ?? "")) best = config;
  }
  return best;
}

function isValidConfigShape(c: Partial<PocketMoneyConfig>): boolean {
  if (!c || typeof c.childId !== "string" || !c.childId) return false;
  if (!Number.isInteger(c.amountCents) || (c.amountCents as number) <= 0 || (c.amountCents as number) > 1_000_00) return false;
  if (c.rhythm !== "weekly" && c.rhythm !== "monthly") return false;
  if (c.rhythm === "weekly" && !(Number.isInteger(c.weekday) && (c.weekday as number) >= 0 && (c.weekday as number) <= 6)) return false;
  if (c.rhythm === "monthly" && !(Number.isInteger(c.dayOfMonth) && (c.dayOfMonth as number) >= 1 && (c.dayOfMonth as number) <= 28)) return false;
  if (typeof c.startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(c.startDate)) return false;
  return typeof c.active === "boolean";
}

/**
 * Verwalter richtet ein bzw. ändert. Erzwingt die Zäsur (`startDate` = heute)
 * und verteilt an die eigenen Geräte; den P2P-Versand an Kind + Mit-Verwalter
 * stößt die UI über das Send-Event an (App-Schicht hat die Leitungen).
 */
export function setPocketMoneyConfig(args: {
  childId: string;
  amountCents: number;
  rhythm: PocketMoneyRhythm;
  weekday?: number;
  dayOfMonth?: number;
  active: boolean;
  configuredBy: string;
}): PocketMoneyConfig | null {
  const config: PocketMoneyConfig = {
    childId: args.childId,
    amountCents: Math.round(args.amountCents),
    rhythm: args.rhythm,
    weekday: args.rhythm === "weekly" ? args.weekday : undefined,
    dayOfMonth: args.rhythm === "monthly" ? args.dayOfMonth : undefined,
    startDate: new Date().toISOString().slice(0, 10),
    active: args.active,
    configuredBy: args.configuredBy,
    updatedAt: new Date().toISOString(),
  };
  if (!isValidConfigShape(config)) return null;
  const map = readConfigs();
  map[config.childId] = config;
  writeConfigs(map);
  syncUpsert(POT_CONFIG, config);
  notify();
  return config;
}

/** Fern-Einstellung übernehmen (eigene Geräte UND Kind/Mit-Verwalter) — LWW. */
export function applyIncomingPocketMoneyConfig(raw: unknown): boolean {
  const c = raw as Partial<PocketMoneyConfig>;
  if (!isValidConfigShape(c) || typeof c.updatedAt !== "string") return false;
  const map = readConfigs();
  const local = map[c.childId as string];
  if (local && Date.parse(local.updatedAt) >= (Date.parse(c.updatedAt) || 0)) return false;
  map[c.childId as string] = c as PocketMoneyConfig;
  writeConfigs(map);
  notify();
  return true;
}

// ── Kassenbuch ───────────────────────────────────────────────────────────────

export function loadPocketMoneyLedger(childId: string): PocketMoneyEntry[] {
  const aliases = childAliasSet(childId); // 1347a: ein Kind, mehrere Geräte-Kennungen
  return readLedger()
    .filter((e) => aliases.has(e.childId))
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

/**
 * Buchung übernehmen — Insert-only-Union per Id (keine Doppel-Buchung). Einzige
 * erlaubte Änderung an Bestand: der payout-Quittungs-Übergang
 * `pending_child → confirmed` mit neuerem LWW-Stempel (nie rückwärts).
 */
export function applyIncomingPocketMoneyEntry(raw: unknown): boolean {
  const e = raw as Partial<PocketMoneyEntry>;
  if (!e || typeof e.id !== "string" || !e.id || typeof e.childId !== "string" || !e.childId) return false;
  if (e.kind !== "credit" && e.kind !== "expense" && e.kind !== "payout") return false;
  if (!Number.isInteger(e.amountCents) || (e.amountCents as number) <= 0) return false;
  if (typeof e.date !== "string" || typeof e.createdAt !== "string") return false;
  const ledger = readLedger();
  const idx = ledger.findIndex((x) => x.id === e.id);
  if (idx >= 0) {
    const local = ledger[idx];
    if (local.kind !== "payout" || e.kind !== "payout") return false;
    if (local.payoutStatus === "confirmed" || e.payoutStatus !== "confirmed") return false;
    const localAt = Date.parse(local.updatedAt ?? local.createdAt) || 0;
    const remoteAt = Date.parse((e.updatedAt as string) ?? "") || 0;
    if (remoteAt <= localAt) return false;
    ledger[idx] = { ...local, payoutStatus: "confirmed", updatedAt: e.updatedAt as string };
    writeLedger(ledger);
    notify();
    return true;
  }
  ledger.push(e as PocketMoneyEntry);
  writeLedger(ledger);
  notify();
  return true;
}

/**
 * Rollen-Matrix für Buchungen von der GEGENSEITE (Kind ↔ Verwalter) — die
 * Transportschicht hat Konto-Bindung + Safe-Space-Mitgliedschaft schon
 * geprüft und sagt uns nur noch, ob der Absender das Kind ist:
 * - `credit` NIE über P2P (jede Seite errechnet Gutschriften nur selbst).
 * - `expense` nur vom Verwalter.
 * - `payout` neu (pending_child) nur vom Verwalter; `confirmed` nur vom Kind.
 */
export function applyPocketMoneyEntryFromPeer(raw: unknown, senderIsChild: boolean): boolean {
  const e = raw as Partial<PocketMoneyEntry>;
  if (!e || typeof e.kind !== "string") return false;
  if (e.kind === "credit") return false;
  if (e.kind === "expense" && senderIsChild) return false;
  if (e.kind === "payout") {
    const isConfirm = e.payoutStatus === "confirmed";
    if (isConfirm && !senderIsChild) return false;
    if (!isConfirm && senderIsChild) return false;
  }
  return applyIncomingPocketMoneyEntry(e);
}

// ── Ausgaben + Bargeld-Quittung ──────────────────────────────────────────────

/** Verwalter trägt eine Ausgabe ein (sofort stand-wirksam). Gibt den Eintrag zurück. */
export function addPocketMoneyExpense(args: {
  childId: string;
  amountCents: number;
  note: string;
  createdBy: string;
}): PocketMoneyEntry | null {
  if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) return null;
  const entry: PocketMoneyEntry = {
    id: randomId("pme"),
    childId: args.childId,
    kind: "expense",
    amountCents: args.amountCents,
    date: new Date().toISOString().slice(0, 10),
    note: args.note.trim() || undefined,
    createdBy: args.createdBy,
    createdAt: new Date().toISOString(),
  };
  const ledger = readLedger();
  ledger.push(entry);
  writeLedger(ledger);
  syncUpsert(POT_ENTRY, entry);
  notify();
  return entry;
}

/**
 * Verwalter quittiert „ausgezahlt" zu einer Bargeld-Anfrage: die Anfrage wird
 * erledigt und ein payout-Eintrag (pending_child) entsteht — der Stand sinkt
 * erst, wenn das Kind „erhalten" bestätigt.
 */
export function markPocketMoneyPaid(request: PocketMoneyRequest, paidBy: string): PocketMoneyEntry | null {
  if (request.kind !== "cash" || request.status !== "open") return null;
  if (!Number.isInteger(request.amountCents) || (request.amountCents ?? 0) <= 0) return null;
  const entry: PocketMoneyEntry = {
    id: `pmp-${request.id}`,
    childId: request.childId,
    kind: "payout",
    amountCents: request.amountCents as number,
    date: new Date().toISOString().slice(0, 10),
    note: request.text?.trim() || undefined,
    createdBy: paidBy,
    createdAt: new Date().toISOString(),
    payoutStatus: "pending_child",
    updatedAt: new Date().toISOString(),
  };
  if (!applyIncomingPocketMoneyEntry(entry)) return null;
  resolvePocketMoneyRequest(request.id, "done", paidBy);
  syncUpsert(POT_ENTRY, entry);
  return entry;
}

/** Kind bestätigt „erhalten" — erst jetzt wird die Auszahlung stand-wirksam. */
export function confirmPocketMoneyReceived(entryId: string): PocketMoneyEntry | null {
  const ledger = readLedger();
  const idx = ledger.findIndex((x) => x.id === entryId);
  if (idx < 0) return null;
  const local = ledger[idx];
  if (local.kind !== "payout" || local.payoutStatus !== "pending_child") return null;
  const updated: PocketMoneyEntry = { ...local, payoutStatus: "confirmed", updatedAt: new Date().toISOString() };
  ledger[idx] = updated;
  writeLedger(ledger);
  syncUpsert(POT_ENTRY, updated);
  notify();
  return updated;
}

// ── Wünsche + Bargeld-Anfragen ───────────────────────────────────────────────

export function loadPocketMoneyRequests(childId: string): PocketMoneyRequest[] {
  const aliases = childAliasSet(childId); // 1347a
  return readRequests()
    .filter((r) => aliases.has(r.childId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Kind legt einen Wunsch oder eine Bargeld-Anfrage an. */
export function addPocketMoneyRequest(args: {
  childId: string;
  kind: PocketMoneyRequestKind;
  text?: string;
  amountCents?: number;
  createdBy: string;
}): PocketMoneyRequest | null {
  if (args.kind === "cash" && (!Number.isInteger(args.amountCents) || (args.amountCents ?? 0) <= 0)) return null;
  if (args.kind === "wish" && !args.text?.trim()) return null;
  const request: PocketMoneyRequest = {
    id: randomId("pmr"),
    childId: args.childId,
    kind: args.kind,
    text: args.text?.trim() || undefined,
    amountCents: args.kind === "cash" ? args.amountCents : undefined,
    status: "open",
    createdBy: args.createdBy,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const items = readRequests();
  items.push(request);
  writeRequests(items);
  syncUpsert(POT_REQUEST, request);
  notify();
  return request;
}

/** Status-Übergang (Verwalter erledigt/lehnt ab) — LWW-gestempelt. */
export function resolvePocketMoneyRequest(id: string, status: "done" | "declined", resolvedBy: string): PocketMoneyRequest | null {
  const items = readRequests();
  const idx = items.findIndex((r) => r.id === id);
  if (idx < 0 || items[idx].status !== "open") return null;
  const updated: PocketMoneyRequest = { ...items[idx], status, resolvedBy, updatedAt: new Date().toISOString() };
  items[idx] = updated;
  writeRequests(items);
  syncUpsert(POT_REQUEST, updated);
  notify();
  return updated;
}

/**
 * Anfrage von der Gegenseite/eigenen Geräten übernehmen — Insert per Id,
 * Status-Übergänge LWW (open → done/declined, nie zurück auf open).
 */
export function applyIncomingPocketMoneyRequest(raw: unknown): boolean {
  const r = raw as Partial<PocketMoneyRequest>;
  if (!r || typeof r.id !== "string" || !r.id || typeof r.childId !== "string" || !r.childId) return false;
  if (r.kind !== "wish" && r.kind !== "cash") return false;
  if (r.status !== "open" && r.status !== "done" && r.status !== "declined") return false;
  if (typeof r.createdAt !== "string" || typeof r.updatedAt !== "string") return false;
  if (r.kind === "cash" && (!Number.isInteger(r.amountCents) || (r.amountCents as number) <= 0)) return false;
  const items = readRequests();
  const idx = items.findIndex((x) => x.id === r.id);
  if (idx >= 0) {
    const local = items[idx];
    const localAt = Date.parse(local.updatedAt) || 0;
    const remoteAt = Date.parse(r.updatedAt) || 0;
    if (remoteAt <= localAt) return false;
    if (local.status !== "open" && r.status === "open") return false;
    items[idx] = { ...local, status: r.status as PocketMoneyRequestStatus, resolvedBy: r.resolvedBy, updatedAt: r.updatedAt as string };
    writeRequests(items);
    notify();
    return true;
  }
  items.push(r as PocketMoneyRequest);
  writeRequests(items);
  notify();
  return true;
}

/** Rollen-Matrix für Anfragen von der Gegenseite: anlegen nur das Kind, auflösen nur der Verwalter. */
export function applyPocketMoneyRequestFromPeer(raw: unknown, senderIsChild: boolean): boolean {
  const r = raw as Partial<PocketMoneyRequest>;
  if (!r) return false;
  if (r.status === "open" && !senderIsChild) return false;
  if (r.status !== "open" && senderIsChild) return false;
  return applyIncomingPocketMoneyRequest(r);
}

/**
 * Gutschrift-Plan — der strukturelle Kern, den `computeDueCreditDates` braucht.
 * Bewusst OHNE Kind-Bezug: dieselbe Termin-Logik trägt das Taschengeld (je KIND)
 * und den Budget-Modus (je MITGLIED, `group-budget.ts`). Die Termine hängen nur am
 * Rhythmus + der Zäsur, nicht daran, WESSEN Kassenbuch es ist. `PocketMoneyConfig`
 * und `BudgetConfig` erfüllen den Typ strukturell.
 */
export interface CreditSchedule {
  active: boolean;
  /** YYYY-MM-DD — die Zäsur; jede Einstellungs-Änderung setzt sie auf heute. */
  startDate: string;
  rhythm: PocketMoneyRhythm;
  /** 0-6, nur bei `weekly`. */
  weekday?: number;
  /** 1-28, nur bei `monthly`. */
  dayOfMonth?: number;
}

/**
 * Deterministische fällige Gutschrift-Termine einer Einstellung: alle
 * passenden Tage von `startDate` bis `today` (einschließlich), begrenzt auf
 * 370 Tage rückwärts (Uhr-Schutz) und 120 Termine je Lauf.
 */
export function computeDueCreditDates(config: CreditSchedule, today: string): string[] {
  if (!config.active) return [];
  const out: string[] = [];
  const todayMs = Date.parse(today + "T00:00:00Z");
  const startMs = Date.parse(config.startDate + "T00:00:00Z");
  if (!Number.isFinite(todayMs) || !Number.isFinite(startMs)) return out;
  const floorMs = todayMs - 370 * 86400000;
  let cursor = Math.max(startMs, floorMs);
  while (cursor <= todayMs && out.length < 120) {
    const d = new Date(cursor);
    const matches = config.rhythm === "weekly"
      ? d.getUTCDay() === config.weekday
      : d.getUTCDate() === config.dayOfMonth;
    if (matches) out.push(d.toISOString().slice(0, 10));
    cursor += 86400000;
  }
  return out;
}

/** Feste Gutschrift-Id — auf jedem Gerät identisch. */
export function creditIdFor(childId: string, date: string): string {
  return `pm-${childId}-${date}`;
}

/**
 * Materialisiert fällige Gutschriften ins Kassenbuch (Insert-only). Läuft beim
 * Öffnen des Bereichs auf JEDER Seite — kein Hintergrund-Job nötig. True =
 * mindestens eine neue Buchung entstanden.
 */
export function ensurePocketMoneyCredits(childId: string, today = new Date().toISOString().slice(0, 10)): boolean {
  const config = getPocketMoneyConfig(childId);
  if (!config) return false;
  const ledger = readLedger();
  const known = new Set(ledger.map((e) => e.id));
  // 1347a: Die feste Gutschrift-Id trägt die Geräte-Kennung. Wechselt die
  // Kennung, unter der dieses Kind geführt wird (Vertreter der Geräte-Gruppe,
  // neu gekoppeltes Gerät), errechnet dieselbe Einstellung für DENSELBEN Tag
  // eine andere Id — und der Tag würde ein zweites Mal gutgeschrieben. Darum
  // zählt nicht nur die Id, sondern auch „für diesen Tag liegt unter irgendeiner
  // Kennung dieses Kindes schon eine Gutschrift".
  const aliases = childAliasSet(childId);
  const gutgeschrieben = new Set(
    ledger.filter((e) => e.kind === "credit" && aliases.has(e.childId)).map((e) => e.date),
  );
  let added = false;
  for (const date of computeDueCreditDates(config, today)) {
    const id = creditIdFor(childId, date);
    if (known.has(id) || gutgeschrieben.has(date)) continue;
    const entry: PocketMoneyEntry = {
      id,
      childId,
      kind: "credit",
      amountCents: config.amountCents,
      date,
      createdBy: config.configuredBy,
      createdAt: new Date().toISOString(),
    };
    ledger.push(entry);
    known.add(id);
    gutgeschrieben.add(date);
    syncUpsert(POT_ENTRY, entry);
    added = true;
  }
  if (added) {
    writeLedger(ledger);
    notify();
  }
  return added;
}

/** Stand in Cent: Gutschriften − Ausgaben − BESTÄTIGTE Auszahlungen. */
export function pocketMoneyBalanceCents(childId: string): number {
  const aliases = childAliasSet(childId); // 1347a
  let sum = 0;
  for (const e of readLedger()) {
    if (!aliases.has(e.childId)) continue;
    if (e.kind === "credit") sum += e.amountCents;
    else if (e.kind === "expense") sum -= e.amountCents;
    else if (e.kind === "payout" && e.payoutStatus === "confirmed") sum -= e.amountCents;
  }
  return sum;
}

/** Anzeige-Format „12,50 €" — Standard-Formatierung statt Eigenbau. */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

// ── Pending-Outbox (Kind/Mit-Verwalter offline) ──────────────────────────────

export type PocketMoneyPending =
  | { kind: "config"; config: PocketMoneyConfig }
  | { kind: "entry"; entry: PocketMoneyEntry }
  | { kind: "request"; request: PocketMoneyRequest };

function pendingSlotKey(item: PocketMoneyPending): string {
  if (item.kind === "config") return `c:${item.config.childId}`;
  if (item.kind === "entry") return `e:${item.entry.id}`;
  return `r:${item.request.id}`;
}

export function loadPocketMoneyPending(roomId: string): PocketMoneyPending[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

/**
 * Einreihen — je Slot (Einstellung pro Kind, Buchung/Anfrage pro Id) nur die
 * NEUESTE Fassung; Deckel 30 je Leitung.
 */
export function addPocketMoneyPending(roomId: string, item: PocketMoneyPending): void {
  const key = pendingSlotKey(item);
  const queue = loadPocketMoneyPending(roomId).filter((p) => pendingSlotKey(p) !== key);
  queue.push(item);
  try { localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue.slice(-30))); } catch { /* Quota */ }
}

export function removePocketMoneyPending(roomId: string, item: PocketMoneyPending): void {
  const key = pendingSlotKey(item);
  const stampOf = (p: PocketMoneyPending) =>
    p.kind === "config" ? p.config.updatedAt : p.kind === "entry" ? (p.entry.updatedAt ?? p.entry.createdAt) : p.request.updatedAt;
  const queue = loadPocketMoneyPending(roomId)
    .filter((p) => !(pendingSlotKey(p) === key && stampOf(p) === stampOf(item)));
  try {
    if (queue.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
    else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue));
  } catch { /* Quota */ }
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

let wired = false;

export function initPocketMoneySync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<PocketMoneyConfig>({
    pot: POT_CONFIG,
    idOf: (c) => c.childId,
    updatedAtOf: (c) => c.updatedAt ?? "",
    applyUpsert: (c) => applyIncomingPocketMoneyConfig(c),
    applyRemove: () => false,
    readState: () => Object.values(readConfigs()),
  });
  registerSyncPot<PocketMoneyEntry>({
    pot: POT_ENTRY,
    idOf: (e) => e.id,
    // payout-Quittungen ändern den Eintrag — der LWW-Stempel trägt das.
    updatedAtOf: (e) => e.updatedAt ?? e.createdAt ?? "",
    applyUpsert: (e) => applyIncomingPocketMoneyEntry(e),
    applyRemove: () => false,
    readState: () => readLedger(),
  });
  registerSyncPot<PocketMoneyRequest>({
    pot: POT_REQUEST,
    idOf: (r) => r.id,
    updatedAtOf: (r) => r.updatedAt ?? "",
    applyUpsert: (r) => applyIncomingPocketMoneyRequest(r),
    applyRemove: () => false,
    readState: () => readRequests(),
  });
}
