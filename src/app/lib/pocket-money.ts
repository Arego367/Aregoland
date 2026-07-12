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
 * `expense` (Verwalter trägt Ausgabe ein) und `payout` (beidseitig quittierte
 * Bargeld-Auszahlung) sind im Modell angelegt und kommen im zweiten Teil.
 */
import { registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";

const CONFIG_KEY = "aregoland_pocket_money_config";
const LEDGER_KEY = "aregoland_pocket_money_ledger";
const PENDING_PREFIX = "aregoland_pocket_money_pending_";
const POT_CONFIG = "pocket_money_config";
const POT_ENTRY = "pocket_money_entry";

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
   * Nur payout (Teil 2): beidseitige Quittung — der Stand sinkt erst mit
   * `confirmed` (Verwalter „ausgezahlt" → Kind „erhalten").
   */
  payoutStatus?: "pending_child" | "confirmed";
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

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(POCKET_MONEY_EVENT)); } catch { /* noop */ }
}

// ── Einstellung ──────────────────────────────────────────────────────────────

export function loadPocketMoneyConfigs(): Record<string, PocketMoneyConfig> {
  return readConfigs();
}

export function getPocketMoneyConfig(childId: string): PocketMoneyConfig | null {
  return readConfigs()[childId] ?? null;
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
  return readLedger()
    .filter((e) => e.childId === childId)
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

/** Buchung übernehmen — Insert-only-Union per Id (keine Doppel-Buchung). */
export function applyIncomingPocketMoneyEntry(raw: unknown): boolean {
  const e = raw as Partial<PocketMoneyEntry>;
  if (!e || typeof e.id !== "string" || !e.id || typeof e.childId !== "string" || !e.childId) return false;
  if (e.kind !== "credit" && e.kind !== "expense" && e.kind !== "payout") return false;
  if (!Number.isInteger(e.amountCents) || (e.amountCents as number) <= 0) return false;
  if (typeof e.date !== "string" || typeof e.createdAt !== "string") return false;
  const ledger = readLedger();
  if (ledger.some((x) => x.id === e.id)) return false;
  ledger.push(e as PocketMoneyEntry);
  writeLedger(ledger);
  notify();
  return true;
}

/**
 * Deterministische fällige Gutschrift-Termine einer Einstellung: alle
 * passenden Tage von `startDate` bis `today` (einschließlich), begrenzt auf
 * 370 Tage rückwärts (Uhr-Schutz) und 120 Termine je Lauf.
 */
export function computeDueCreditDates(config: PocketMoneyConfig, today: string): string[] {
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
  let added = false;
  for (const date of computeDueCreditDates(config, today)) {
    const id = creditIdFor(childId, date);
    if (known.has(id)) continue;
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
  let sum = 0;
  for (const e of readLedger()) {
    if (e.childId !== childId) continue;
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

export interface PocketMoneyPending {
  kind: "config";
  config: PocketMoneyConfig;
}

export function loadPocketMoneyPending(roomId: string): PocketMoneyPending[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

/** Einstellung einreihen — je Kind nur die NEUESTE (ersetzt Wartendes). */
export function addPocketMoneyPending(roomId: string, item: PocketMoneyPending): void {
  const queue = loadPocketMoneyPending(roomId)
    .filter((p) => !(p.kind === "config" && p.config.childId === item.config.childId));
  queue.push(item);
  try { localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue.slice(-10))); } catch { /* Quota */ }
}

export function removePocketMoneyPending(roomId: string, item: PocketMoneyPending): void {
  const queue = loadPocketMoneyPending(roomId)
    .filter((p) => !(p.kind === item.kind && p.config.childId === item.config.childId && p.config.updatedAt === item.config.updatedAt));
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
    // Buchungen sind Insert-only — der Anlege-Stempel ist der einzige Stand.
    updatedAtOf: (e) => e.createdAt ?? "",
    applyUpsert: (e) => applyIncomingPocketMoneyEntry(e),
    applyRemove: () => false,
    readState: () => readLedger(),
  });
}
