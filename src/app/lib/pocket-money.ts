/**
 * Taschengeld (11.14) — reines KASSENBUCH Kind + Verwalter, KEINE echte
 * Zahlung. Der Verwalter richtet Betrag + Rhythmus ein; die Gutschriften
 * werden aus der Einstellung GERECHNET, nie gebucht (`scheduledCredits`): jede
 * Seite rechnet aus derselben Einstellung dieselben Termine mit FESTEN Ids
 * (`pm-<childId>-<datum>`) — kein Hintergrund-Job, nichts, was doppelt
 * gebucht werden könnte.
 *
 * Zäsur + Vorgeschichte: JEDE Einstellungs-Änderung (Betrag/Rhythmus/aktiv)
 * setzt `startDate` auf heute und schließt die bisherige Einstellung als
 * Zeitraum in `history` ab. Über die Leitung reist nur die Einstellung — sie
 * muss darum ALLES tragen, woraus der Stand entsteht. Solange sie nur ihren
 * jüngsten Zeitraum kannte, rechnete ein Gerät, das nur die neueste Fassung
 * hatte (das Kind), erst ab der letzten Änderung, während der Verwalter die
 * Gutschriften davor noch im Buch hatte: zwei Stände, die nie zusammenkamen
 * (1889: Kind 10,00 €, Verwalter 26,81 €).
 *
 * Die Zäsur heilt darum KEINEN Vertipper: wer 25,00 € statt 2,50 € eintrug,
 * hat die falsche Gutschrift schon im Buch, und die neue Einstellung gilt erst
 * ab heute. Dafür gibt es die Richtigstellung (`addPocketMoneyCorrection`) —
 * ein eigener `correction`-Datensatz neben der falschen Buchung, sichtbar für
 * beide Seiten. Nichts wird überschrieben, nichts verschwindet.
 *
 * Transport: eigene Geräte über die Sync-Töpfe `pocket_money_config` (LWW je
 * Kind, samt Vorgeschichte) + `pocket_money_entry` (Insert-only je Buchung);
 * Kind ↔ Verwalter P2P über die versiegelten 1:1-Leitungen mit Pending-Outbox
 * (Einstellungs-Paket `pocket_money_config`). Kein Server-Speicher (eiserne Regel).
 *
 * Teil 2: `expense` (Verwalter trägt Ausgabe ein, sofort stand-wirksam) und
 * `payout` (Bargeld mit beidseitiger Quittung: Kind fordert an → Verwalter
 * „ausgezahlt" → Kind „erhalten" — erst DANN sinkt der Stand) plus Wünsche/
 * Bargeld-Anfragen (`PocketMoneyRequest`, kein Kassenbuch-Eintrag). Buchungen
 * und Anfragen reisen als versiegelte P2P-Pakete zwischen Kind und Verwaltern
 * (Rollen-Matrix in `applyPocketMoneyEntryFromPeer`: Gutschriften NIE als
 * Buchung über P2P — die rechnet jede Seite aus der Einstellung).
 */
import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { readLocal, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";

export const CONFIG_KEY = localKey("aregoland_pocket_money_config", { travels: "pot", pot: "pocket_money_config" });
export const LEDGER_KEY = localKey("aregoland_pocket_money_ledger", { travels: "pot", pot: "pocket_money_entry" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const POCKET_MONEY_PENDING_PREFIX = "aregoland_pocket_money_pending_";
const PENDING_PREFIX = POCKET_MONEY_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Taschengeld-Pakete.",
});
const POT_CONFIG = definePot<PocketMoneyConfig>("pocket_money_config");
const POT_ENTRY = definePot<PocketMoneyEntry>("pocket_money_entry");
const REQUESTS_KEY = localKey("aregoland_pocket_money_requests", { travels: "pot", pot: "pocket_money_request" });
const POT_REQUEST = definePot<PocketMoneyRequest>("pocket_money_request");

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
  /** Zäsur: der laufende Zeitraum beginnt an diesem Tag (YYYY-MM-DD). */
  startDate: string;
  active: boolean;
  configuredBy: string;
  updatedAt: string;
  /**
   * Die abgelösten Einstellungen — ihre Termine liegen fest. Fehlt das Feld,
   * stammt die Einstellung von vor der Vorgeschichte (Altbestand, siehe
   * `legacyCarriedCredits`).
   */
  history?: ClosedCreditPeriod[];
  /** Altbestand: Gutschriften, die gebucht wurden, bevor es `history` gab. */
  carried?: CarriedCredit[];
}

export type PocketMoneyEntryKind = "credit" | "expense" | "payout" | "correction";

export interface PocketMoneyEntry {
  /** Gutschrift: deterministisch `pm-<childId>-<datum>`; sonst zufällig. */
  id: string;
  childId: string;
  kind: PocketMoneyEntryKind;
  /**
   * Immer positiv; die Richtung bestimmt `kind` (credit +, expense/payout −).
   * Bei `correction` ist es der RICHTIGE Betrag der korrigierten Buchung —
   * dort ist 0 erlaubt und bedeutet „gestrichen".
   */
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
  /**
   * Nur correction: die Buchung, die richtiggestellt wird. Die Korrektur ist
   * ein EIGENER Datensatz — die falsche Buchung bleibt im Buch stehen, sie
   * zählt nur nicht mehr mit ihrem alten Betrag.
   */
  refId?: string;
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
    const raw = JSON.parse(readLocal(CONFIG_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** Ablegen — `false` heisst, die Einstellungen liegen NICHT so da (1409e). */
function writeConfigs(map: Record<string, PocketMoneyConfig>): boolean {
  return writeLocal(CONFIG_KEY, JSON.stringify(map));
}

function readLedger(): PocketMoneyEntry[] {
  // Ueber `readLocalList` (1409n) — dieselbe Sicht, die der Geraete-Abgleich in
  // `readState` benutzt. Sonst rechnet der Stand auf dem Schirm mit einem anderen
  // Kassenbuch als das, was den Geschwistergeraeten angeboten wird.
  return readLocalList<PocketMoneyEntry>(LEDGER_KEY);
}

/**
 * Ablegen — `false` heisst, das Kassenbuch liegt NICHT so da (1409e).
 *
 * Hier haengt Geld dran: eine bestaetigte Taschengeld-Buchung, die nirgends
 * liegt, ist fuer das Kind verschwunden. Jeder Aufrufer liest das Ergebnis,
 * bevor er die Buchung zurueckgibt oder spiegelt.
 */
function writeLedger(entries: PocketMoneyEntry[]): boolean {
  return writeLocal(LEDGER_KEY, JSON.stringify(entries));
}

function readRequests(): PocketMoneyRequest[] {
  return readLocalList<PocketMoneyRequest>(REQUESTS_KEY);
}

/** Ablegen — `false` heisst, die Wuensche liegen NICHT so da (1409e). */
function writeRequests(items: PocketMoneyRequest[]): boolean {
  return writeLocal(REQUESTS_KEY, JSON.stringify(items));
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
  if (typeof c.active !== "boolean") return false;
  return isValidCreditHistory(c, "pm-");
}

/**
 * Altbestand in die Vorgeschichte heben — und HEILEN, was eine frühere Hebung
 * zu arm mitgab. Die gespeicherten Gutschriften bis zum Beginn der
 * Vorgeschichte kommen nach `carried`, VEREINIGT mit dem, was schon dort liegt;
 * weggenommen wird nie etwas. Nur so erreicht das Kind, was vor der letzten
 * Änderung schon gutgeschrieben war.
 *
 * Warum jederzeit und nicht einmalig: jedes Gerät hebt mit dem Buch, das es
 * GERADE hat. Ein Zweitgerät, dessen Buch noch nicht nachgezogen war, hob mit
 * leerem `carried` — und seine spätere Fassung gewann (1889d). Die Gutschriften
 * lagen weiter im Buch (Insert-only); sie wurden nur nicht mehr angesehen. Also
 * wird bei jedem Öffnen nachgesehen, und eine ärmere Fassung wird wieder reich.
 * `null` = nichts zu tun (oder nicht abgelegt).
 */
export function migratePocketMoneyConfig(childId: string): PocketMoneyConfig | null {
  const config = getPocketMoneyConfig(childId);
  if (!config) return null;
  const carried = mergeCarriedCredits(
    config.carried ?? [],
    legacyCarriedCredits(storedCreditsOf(childId), creditHistoryRoot(config)),
  );
  if (config.history !== undefined && sameCarried(carried, config.carried ?? [])) return null;
  const migrated: PocketMoneyConfig = {
    ...config,
    history: config.history ?? [],
    carried,
    updatedAt: laterStamp(config.updatedAt),
  };
  if (!isValidConfigShape(migrated)) return null;
  const map = readConfigs();
  map[config.childId] = migrated;
  if (!writeConfigs(map)) return null;
  syncUpsert(POT_CONFIG, migrated);
  notify();
  return migrated;
}

/** Ein Stempel, der sicher NACH `previous` liegt — auch bei nachgehender Uhr (LWW). */
function laterStamp(previous: string): string {
  return new Date(Math.max(Date.now(), (Date.parse(previous) || 0) + 1)).toISOString();
}

/**
 * Verwalter richtet ein bzw. ändert. Erzwingt die Zäsur (`startDate` = heute),
 * schließt die bisherige Einstellung als Zeitraum in `history` ab und verteilt
 * an die eigenen Geräte; den P2P-Versand an Kind + Mit-Verwalter stößt die UI
 * über das Send-Event an (App-Schicht hat die Leitungen).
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
  const today = new Date().toISOString().slice(0, 10);
  const prev = getPocketMoneyConfig(args.childId);
  const past = prev
    ? closeCreditSchedule(prev, today, legacyCarriedCredits(storedCreditsOf(args.childId), creditHistoryRoot(prev)))
    : { history: [], carried: [] };
  const config: PocketMoneyConfig = {
    childId: args.childId,
    amountCents: Math.round(args.amountCents),
    rhythm: args.rhythm,
    weekday: args.rhythm === "weekly" ? args.weekday : undefined,
    dayOfMonth: args.rhythm === "monthly" ? args.dayOfMonth : undefined,
    startDate: startAfterHistory(past.history, today),
    active: args.active,
    configuredBy: args.configuredBy,
    updatedAt: new Date().toISOString(),
    history: past.history,
    carried: past.carried,
  };
  if (!isValidConfigShape(config)) return null;
  const map = readConfigs();
  map[config.childId] = config;
  writeConfigs(map);
  syncUpsert(POT_CONFIG, config);
  notify();
  return config;
}

/**
 * Fern-Einstellung übernehmen (eigene Geräte UND Kind/Mit-Verwalter). Die
 * Einstellung selbst ist LWW; `carried` wird VEREINIGT (`mergeCarriedCredits`)
 * — auch mit einer ÄLTEREN Fassung. Sonst dürfte die gewinnende Fassung ärmer
 * sein als die verlierende, und eine Gutschrift fiele still aus dem Stand
 * (1889d). Die Vereinigung hängt nicht an der Ankunfts-Reihenfolge: jedes
 * Gerät, das beide Fassungen gesehen hat, hält dasselbe.
 */
export function applyIncomingPocketMoneyConfig(raw: unknown): boolean {
  const c = raw as Partial<PocketMoneyConfig>;
  if (!isValidConfigShape(c) || typeof c.updatedAt !== "string") return false;
  const map = readConfigs();
  const local = map[c.childId as string];
  const next = mergeIncomingSchedule(local, c as PocketMoneyConfig);
  if (!next) return false;
  map[c.childId as string] = next;
  if (!writeConfigs(map)) return false;
  notify();
  return true;
}

// ── Kassenbuch ───────────────────────────────────────────────────────────────

/** Die GESPEICHERTEN Gutschrift-Datensätze eines Kindes — nur noch Altbestand. */
function storedCreditsOf(childId: string): PocketMoneyEntry[] {
  const aliases = childAliasSet(childId);
  return readLedger().filter((e) => e.kind === "credit" && aliases.has(e.childId));
}

/**
 * Die Gutschriften, die zählen. Trägt die Einstellung ihre Vorgeschichte,
 * kommen ALLE aus ihr — gespeicherte Gutschrift-Datensätze zählen dann nicht
 * mehr (sie bleiben liegen, Insert-only). Ohne Vorgeschichte (Altbestand) wie
 * bisher: die gespeicherten je Tag einmal, dazu die noch nicht gespeicherten
 * Termine des laufenden Zeitraums.
 */
function creditEntriesFor(childId: string, today: string): PocketMoneyEntry[] {
  const config = getPocketMoneyConfig(childId);
  const stored = onePerDate(storedCreditsOf(childId));
  if (!config) return stored;
  const toEntry = (c: ScheduledCredit): PocketMoneyEntry => ({
    id: c.id,
    childId: config.childId,
    kind: "credit",
    amountCents: c.amountCents,
    date: c.date,
    createdBy: config.configuredBy,
    createdAt: `${c.date}T00:00:00.000Z`,
  });
  // Die Id trägt die Kennung der EINSTELLUNG, nicht die gefragte (1347a) —
  // so hat jeder Tag genau eine Id, egal unter welcher Kennung gelesen wird.
  const idFor = (date: string) => creditIdFor(config.childId, date);
  if (config.history !== undefined) return scheduledCredits(config, idFor, today).map(toEntry);
  const booked = new Set(stored.map((e) => e.date));
  const open = computeDueCreditDates(config, today)
    .filter((date) => !booked.has(date))
    .map((date) => toEntry({ id: idFor(date), date, amountCents: config.amountCents }));
  return [...stored, ...open];
}

/** Je Tag eine Gutschrift — bei zwei Kennungen entscheidet die Id, auf jedem Gerät gleich. */
function onePerDate(credits: PocketMoneyEntry[]): PocketMoneyEntry[] {
  const byDate = new Map<string, PocketMoneyEntry>();
  for (const e of [...credits].sort((a, b) => a.id.localeCompare(b.id))) {
    if (!byDate.has(e.date)) byDate.set(e.date, e);
  }
  return [...byDate.values()];
}

/**
 * Der Buchbestand eines Kindes, neueste zuerst: die gespeicherten Buchungen
 * (inklusive der `correction`-Datensätze) und die Gutschriften aus der
 * Einstellung. Zum ANZEIGEN nimm `loadPocketMoneyRows`: dort ist jede Korrektur
 * schon in ihre Buchung gefaltet, sonst stünde sie als eigene Zeile daneben und
 * der Leser zählte sie doppelt.
 */
export function loadPocketMoneyLedger(childId: string, today = new Date().toISOString().slice(0, 10)): PocketMoneyEntry[] {
  const aliases = childAliasSet(childId); // 1347a: ein Kind, mehrere Geräte-Kennungen
  return [
    ...readLedger().filter((e) => e.kind !== "credit" && aliases.has(e.childId)),
    ...creditEntriesFor(childId, today),
  ].sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

/**
 * Buchung übernehmen — Insert-only-Union per Id (keine Doppel-Buchung). Einzige
 * erlaubte Änderung an Bestand: der payout-Quittungs-Übergang
 * `pending_child → confirmed` mit neuerem LWW-Stempel (nie rückwärts).
 *
 * Eine Richtigstellung ändert darum NIE die falsche Buchung, sondern kommt als
 * eigener `correction`-Datensatz dazu (`refId` zeigt auf sie). Insert-only
 * bleibt heil, und im Kassenbuch bleibt sichtbar, dass korrigiert wurde.
 */
export function applyIncomingPocketMoneyEntry(raw: unknown): boolean {
  const e = raw as Partial<PocketMoneyEntry>;
  if (!e || typeof e.id !== "string" || !e.id || typeof e.childId !== "string" || !e.childId) return false;
  if (e.kind !== "credit" && e.kind !== "expense" && e.kind !== "payout" && e.kind !== "correction") return false;
  // Eine Korrektur trägt den richtigen Betrag — 0 heißt „gestrichen" — und
  // muss sagen, WELCHE Buchung sie richtigstellt. Ohne Bezug wäre sie eine
  // Buchung ohne Richtung und würde still im Stand mitrechnen.
  if (e.kind === "correction") {
    if (typeof e.refId !== "string" || !e.refId || e.refId === e.id) return false;
    if (!Number.isInteger(e.amountCents) || (e.amountCents as number) < 0) return false;
  } else if (!Number.isInteger(e.amountCents) || (e.amountCents as number) <= 0) return false;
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
    // Nicht abgelegt ⇒ nicht uebernommen (1409e).
    if (!writeLedger(ledger)) return false;
    notify();
    return true;
  }
  ledger.push(e as PocketMoneyEntry);
  if (!writeLedger(ledger)) return false;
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
 * - `correction` nur vom Verwalter — Buchungen trägt nur er ein, also kann
 *   auch nur er sich vertippt haben. Ein Kind, das seinen eigenen Stand
 *   „richtigstellt", schriebe sich sonst Taschengeld dazu.
 */
export function applyPocketMoneyEntryFromPeer(raw: unknown, senderIsChild: boolean): boolean {
  const e = raw as Partial<PocketMoneyEntry>;
  if (!e || typeof e.kind !== "string") return false;
  if (e.kind === "credit") return false;
  if (e.kind === "expense" && senderIsChild) return false;
  if (e.kind === "correction" && senderIsChild) return false;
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
  // Erst ablegen, dann spiegeln und melden (1409e) — eine Buchung, die nirgends
  // liegt, darf der Aufrufer nicht als getaetigt zurueckbekommen.
  if (!writeLedger(ledger)) return null;
  syncUpsert(POT_ENTRY, entry);
  notify();
  return entry;
}

/**
 * Verwalter stellt eine falsch eingetragene Buchung richtig (Aras 1336g: „Ich
 * kann das Taschengeld nicht bearbeiten, wenn es falsch eingetragen war.").
 *
 * Die falsche Buchung wird NICHT überschrieben — sie bleibt im Buch stehen und
 * bekommt einen eigenen `correction`-Datensatz zur Seite, der den richtigen
 * Betrag (und die richtige Notiz) trägt. `amountCents: 0` streicht die Buchung.
 * So bleibt Insert-only heil, beide Seiten sehen DASS korrigiert wurde, und der
 * Stand stimmt trotzdem.
 *
 * Nicht korrigierbar ist eine Korrektur selbst: wer sich beim Richtigstellen
 * vertut, korrigiert wieder die ursprüngliche Buchung — die jüngste Korrektur
 * gilt. Sonst entstünde eine Kette, deren Ende von der Ankunfts-Reihenfolge
 * abhinge, und zwei Geräte rechneten verschiedene Stände.
 */
export function addPocketMoneyCorrection(args: {
  childId: string;
  refId: string;
  /** Der richtige Betrag in Cent; 0 = Buchung gestrichen. */
  amountCents: number;
  note?: string;
  createdBy: string;
}): PocketMoneyEntry | null {
  if (!Number.isInteger(args.amountCents) || args.amountCents < 0) return null;
  // Im BUCH gesucht, nicht im Speicher: eine Gutschrift wird gerechnet und
  // liegt nirgends als Datensatz — richtigstellbar muss sie trotzdem sein.
  const target = loadPocketMoneyLedger(args.childId).find((e) => e.id === args.refId);
  // Alias-Vergleich statt Gleichheit (1347a): die falsche Buchung kann unter
  // einer FRÜHEREN Kennung desselben Kindes liegen — mit `!==` ließe sich
  // ausgerechnet die alte Buchung nicht mehr richtigstellen, obwohl sie im
  // Kassenbuch steht und der Knopf daran hängt.
  if (!target || !childAliasSet(args.childId).has(target.childId) || target.kind === "correction") return null;
  const entry: PocketMoneyEntry = {
    id: randomId("pmc"),
    childId: args.childId,
    kind: "correction",
    amountCents: args.amountCents,
    // Das DATUM der ursprünglichen Buchung, nicht das von heute: die Zeile
    // bleibt dort im Buch stehen, wo der Vorgang war.
    date: target.date,
    note: args.note?.trim() || undefined,
    createdBy: args.createdBy,
    createdAt: new Date().toISOString(),
    refId: args.refId,
  };
  if (!applyIncomingPocketMoneyEntry(entry)) return null;
  syncUpsert(POT_ENTRY, entry);
  return entry;
}

/**
 * Je Buchung die GÜLTIGE Korrektur (die jüngste). Bei gleichem Zeitstempel
 * entscheidet die Id — zwei Verwalter dürfen dieselbe Buchung im selben
 * Augenblick anfassen, und danach muss auf jedem Gerät dasselbe herauskommen.
 */
function latestCorrections(entries: PocketMoneyEntry[]): Map<string, PocketMoneyEntry> {
  const best = new Map<string, PocketMoneyEntry>();
  for (const e of entries) {
    if (e.kind !== "correction" || !e.refId) continue;
    const prev = best.get(e.refId);
    const wins = !prev || (e.createdAt !== prev.createdAt ? e.createdAt > prev.createdAt : e.id > prev.id);
    if (wins) best.set(e.refId, e);
  }
  return best;
}

/** Eine Zeile des Kassenbuchs, wie sie angezeigt wird — Korrektur schon gefaltet. */
export interface PocketMoneyLedgerRow {
  /** Die ursprüngliche Buchung, unverändert. */
  entry: PocketMoneyEntry;
  /** Betrag, der zählt: nach Korrektur, sonst der ursprüngliche. 0 = gestrichen. */
  amountCents: number;
  /** Notiz, die zählt (Korrektur schlägt Original). */
  note?: string;
  /** Gesetzt, wenn richtiggestellt wurde — daran hängt der sichtbare Hinweis. */
  correction?: PocketMoneyEntry;
}

/**
 * Das Kassenbuch zum ANZEIGEN, neueste zuerst: echte Buchungen als Zeilen,
 * jede Korrektur in ihre Buchung gefaltet. Eine Korrektur ohne Buchung (das
 * Paket kam vor der Einstellung an, aus der die Gutschrift gerechnet wird)
 * fällt still weg — sie greift, sobald ihre Buchung da ist.
 */
export function loadPocketMoneyRows(childId: string, today = new Date().toISOString().slice(0, 10)): PocketMoneyLedgerRow[] {
  const entries = loadPocketMoneyLedger(childId, today);
  const corrections = latestCorrections(entries);
  return entries
    .filter((e) => e.kind !== "correction")
    .map((entry) => {
      const correction = corrections.get(entry.id);
      return {
        entry,
        amountCents: correction ? correction.amountCents : entry.amountCents,
        note: correction ? (correction.note ?? entry.note) : entry.note,
        correction,
      };
    });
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
  if (!writeLedger(ledger)) return null;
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
  if (!writeRequests(items)) return null;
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
  if (!writeRequests(items)) return null;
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

// ── Gutschrift-Rechnung (geteilt mit dem Budget, 11.23) ─────────────────────

/** Wann eine Gutschrift fällig ist — Rhythmus ohne Zeitraum. */
export interface CreditRule {
  rhythm: PocketMoneyRhythm;
  /** 0-6, nur bei `weekly`. */
  weekday?: number;
  /** 1-28, nur bei `monthly`. */
  dayOfMonth?: number;
}

/** Eine abgelöste Einstellung: ihre Termine von `from` bis `until` (beide einschließlich). */
export interface ClosedCreditPeriod extends CreditRule {
  from: string;
  /** Der Tag, an dem sie abgelöst wurde. */
  until: string;
  amountCents: number;
}

/** Eine Gutschrift aus der Zeit, bevor die Einstellung ihre Vorgeschichte trug. */
export interface CarriedCredit {
  id: string;
  date: string;
  amountCents: number;
}

/**
 * Gutschrift-Plan — der strukturelle Kern, den die Rechnung braucht. Bewusst
 * OHNE Kind-Bezug: dieselbe Termin-Logik trägt das Taschengeld (je KIND) und den
 * Budget-Modus (je MITGLIED, `group-budget.ts`). Die Termine hängen nur am
 * Rhythmus, der Zäsur und der Vorgeschichte, nicht daran, WESSEN Kassenbuch es
 * ist. `PocketMoneyConfig` und `BudgetConfig` erfüllen den Typ strukturell.
 */
export interface CreditSchedule extends CreditRule {
  active: boolean;
  /** YYYY-MM-DD — die Zäsur; jede Einstellungs-Änderung setzt sie auf heute. */
  startDate: string;
  amountCents: number;
  history?: ClosedCreditPeriod[];
  carried?: CarriedCredit[];
}

export interface ScheduledCredit {
  id: string;
  date: string;
  amountCents: number;
}

const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Sicherheits-Deckel je Rechnung — kein Boden: ein Boden ließe alte Gutschriften verschwinden. */
const MAX_CREDIT_DATES = 5000;
/** Höchstzahl je Liste (`history`, `carried`) am Empfang. */
export const MAX_CREDIT_HISTORY = 5000;
const MAX_CREDIT_CENTS = 1_000_00;

function dayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Alle Termine einer Regel von `from` bis `until`, beide einschließlich. */
export function creditDatesBetween(rule: CreditRule, from: string, until: string): string[] {
  const out: string[] = [];
  const fromMs = Date.parse(from + "T00:00:00Z");
  const untilMs = Date.parse(until + "T00:00:00Z");
  if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs) || fromMs > untilMs) return out;
  if (rule.rhythm === "weekly") {
    if (!Number.isInteger(rule.weekday)) return out;
    const shift = ((rule.weekday as number) - new Date(fromMs).getUTCDay() + 7) % 7;
    for (let t = fromMs + shift * DAY_MS; t <= untilMs && out.length < MAX_CREDIT_DATES; t += 7 * DAY_MS) {
      out.push(dayString(t));
    }
    return out;
  }
  if (!Number.isInteger(rule.dayOfMonth)) return out;
  const first = new Date(fromMs);
  let year = first.getUTCFullYear();
  let month = first.getUTCMonth();
  while (out.length < MAX_CREDIT_DATES) {
    const t = Date.UTC(year, month, rule.dayOfMonth as number);
    if (t > untilMs) break;
    if (t >= fromMs) out.push(dayString(t));
    month += 1;
    if (month === 12) { month = 0; year += 1; }
  }
  return out;
}

/** Die fälligen Termine des LAUFENDEN Zeitraums: von `startDate` bis `today`. */
export function computeDueCreditDates(config: CreditSchedule, today: string): string[] {
  if (!config.active) return [];
  return creditDatesBetween(config, config.startDate, today);
}

/**
 * Jede Gutschrift, die eine Einstellung trägt — Altbestand, abgelöste
 * Zeiträume, laufender Zeitraum, in dieser Reihenfolge. Ein Tag zählt EINMAL:
 * der erste Treffer gilt. So bleibt am Tag einer Änderung die Gutschrift der
 * alten Einstellung stehen, wenn sie da schon fällig war.
 */
export function scheduledCredits(
  schedule: CreditSchedule,
  idFor: (date: string) => string,
  today: string,
): ScheduledCredit[] {
  const byDate = new Map<string, ScheduledCredit>();
  const take = (credit: ScheduledCredit) => { if (!byDate.has(credit.date)) byDate.set(credit.date, credit); };
  for (const c of schedule.carried ?? []) take({ id: c.id, date: c.date, amountCents: c.amountCents });
  for (const p of schedule.history ?? []) {
    const until = p.until < today ? p.until : today;
    for (const date of creditDatesBetween(p, p.from, until)) take({ id: idFor(date), date, amountCents: p.amountCents });
  }
  for (const date of computeDueCreditDates(schedule, today)) {
    take({ id: idFor(date), date, amountCents: schedule.amountCents });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Die Vorgeschichte der NÄCHSTEN Einstellung: die bisherige wird bis heute
 * abgeschlossen. `legacy` (gespeicherte Gutschriften vor ihrem Beginn) wird mit
 * ihrem `carried` VEREINIGT — nie ersetzt, auch dann nicht, wenn sie schon eine
 * Vorgeschichte trug. Eine zu arm gehobene Fassung heilt so auch bei der
 * nächsten Änderung.
 */
export function closeCreditSchedule(
  prev: CreditSchedule,
  today: string,
  legacy: CarriedCredit[],
): { history: ClosedCreditPeriod[]; carried: CarriedCredit[] } {
  const history = [...(prev.history ?? [])];
  if (prev.active && prev.startDate <= today) {
    history.push({
      from: prev.startDate,
      until: today,
      amountCents: prev.amountCents,
      rhythm: prev.rhythm,
      ...(prev.rhythm === "weekly" ? { weekday: prev.weekday } : { dayOfMonth: prev.dayOfMonth }),
    });
  }
  return { history, carried: mergeCarriedCredits(prev.carried ?? [], legacy) };
}

/**
 * Wo die Vorgeschichte beginnt: der früheste Tag, den die Einstellung selbst
 * rechnen kann. Was davor gebucht wurde, kann nur `carried` tragen.
 */
export function creditHistoryRoot(schedule: CreditSchedule): string {
  let root = schedule.startDate;
  for (const p of schedule.history ?? []) if (p.from < root) root = p.from;
  return root;
}

/**
 * Der Beginn des neuen Zeitraums: heute — aber nie vor dem Ende der
 * Vorgeschichte (eine zurückgestellte Uhr ergäbe sonst eine Einstellung, die
 * die eigene Formprüfung verwirft).
 */
export function startAfterHistory(history: ClosedCreditPeriod[], today: string): string {
  const last = history[history.length - 1];
  return last && last.until > today ? last.until : today;
}

/**
 * Gespeicherte Gutschriften als `carried`: die bis einschließlich `root` (dem
 * Beginn der Vorgeschichte) datierten — was danach liegt, rechnet die
 * Einstellung selbst. Am Tag `root` gewinnt ohnehin `carried`, dieselbe Regel
 * wie am Tag einer Änderung. Je Tag eine (`mergeCarriedCredits`).
 */
export function legacyCarriedCredits(
  stored: { id: string; kind: string; date: string; amountCents: number }[],
  root: string,
): CarriedCredit[] {
  return mergeCarriedCredits(
    [],
    stored
      .filter((e) => e.kind === "credit" && e.date <= root)
      .map((e) => ({ id: e.id, date: e.date, amountCents: e.amountCents })),
  );
}

/**
 * Zwei `carried`-Listen vereinigen — je Tag eine Gutschrift. Bei zwei
 * Einträgen für denselben Tag (zwei Kennungen desselben Kindes) entscheidet die
 * kleinere Id, dann der höhere Betrag: vertauschbar und reihenfolge-frei, also
 * auf jedem Gerät dasselbe Ergebnis, egal welche Fassung zuerst kam.
 */
export function mergeCarriedCredits(a: CarriedCredit[], b: CarriedCredit[]): CarriedCredit[] {
  const byDate = new Map<string, CarriedCredit>();
  for (const c of [...a, ...b]) {
    const prev = byDate.get(c.date);
    const wins = !prev || c.id < prev.id || (c.id === prev.id && c.amountCents > prev.amountCents);
    if (wins) byDate.set(c.date, { id: c.id, date: c.date, amountCents: c.amountCents });
  }
  return [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date));
}

function sameCarried(a: CarriedCredit[], b: CarriedCredit[]): boolean {
  if (a.length !== b.length) return false;
  const key = (c: CarriedCredit) => `${c.date}|${c.id}|${c.amountCents}`;
  const bs = new Set(b.map(key));
  return a.every((c) => bs.has(key(c)));
}

/**
 * Empfangene Fassung mit der eigenen zusammenführen: die Einstellung nach LWW,
 * `carried` vereinigt. `null` = am eigenen Stand ändert sich nichts.
 */
export function mergeIncomingSchedule<T extends CreditSchedule & { updatedAt: string }>(local: T | undefined, remote: T): T | null {
  if (!local) return remote;
  const remoteNewer = (Date.parse(local.updatedAt) || 0) < (Date.parse(remote.updatedAt) || 0);
  const winner = remoteNewer ? remote : local;
  // Ohne Vorgeschichte (Altbestand) liest die Rechnung das Buch, nicht
  // `carried` — dort gibt es nichts zu vereinigen.
  if (winner.history === undefined) return remoteNewer ? remote : null;
  const carried = mergeCarriedCredits(local.carried ?? [], remote.carried ?? []);
  if (carried.length > MAX_CREDIT_HISTORY) return remoteNewer ? remote : null;
  if (!remoteNewer && sameCarried(carried, local.carried ?? [])) return null;
  return { ...winner, carried };
}

function isValidRule(r: Partial<CreditRule>): boolean {
  if (r.rhythm === "weekly") return Number.isInteger(r.weekday) && (r.weekday as number) >= 0 && (r.weekday as number) <= 6;
  if (r.rhythm === "monthly") return Number.isInteger(r.dayOfMonth) && (r.dayOfMonth as number) >= 1 && (r.dayOfMonth as number) <= 28;
  return false;
}

/** Obergrenze der Termine eines Zeitraums — gerechnet, ohne sie aufzuzählen. */
function upperDateCount(p: ClosedCreditPeriod | Partial<ClosedCreditPeriod>): number {
  const fromMs = Date.parse(p.from + "T00:00:00Z");
  const untilMs = Date.parse(p.until + "T00:00:00Z");
  if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs)) return Infinity;
  if (p.rhythm === "weekly") return Math.floor((untilMs - fromMs) / (7 * DAY_MS)) + 1;
  const a = new Date(fromMs);
  const b = new Date(untilMs);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) + 1;
}

function isValidCents(n: unknown): boolean {
  return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= MAX_CREDIT_CENTS;
}

/**
 * Form der Vorgeschichte am Empfang. `carriedPrefix` hält die Ids im Band der
 * Gutschriften — sonst adressierte ein `carried`-Eintrag eine Ausgabe.
 *
 * Die Zeiträume müssen AUFEINANDER folgen (jeder beginnt frühestens, wo der
 * vorige endet; der laufende frühestens am Ende des letzten) — so, wie
 * `closeCreditSchedule` sie erzeugt. Gerechnet wird bei JEDEM Lesen; die Arbeit
 * hängt an der Summe der Termine. Aufeinanderfolgende Zeiträume sind zusammen
 * nie länger als die Laufzeit; überlappende multiplizieren sich — 5000
 * gleiche Zeiträume kosteten 24 s je Lesen, synchron im Render-Pfad (1889e).
 * Sie entstehen auf keinem normalen Weg, also werden sie nicht angenommen.
 * Dazu ein Deckel auf die Termine, die die Vorgeschichte höchstens ergibt
 * (`MAX_CREDIT_DATES`, ~96 Jahre wöchentlich): ohne ihn trüge ein Zeitraum ab
 * dem Jahr 1 noch eine knappe Sekunde je Lesen.
 */
export function isValidCreditHistory(
  c: { history?: unknown; carried?: unknown; startDate?: unknown },
  carriedPrefix: string,
): boolean {
  if (c.history !== undefined) {
    if (!Array.isArray(c.history) || c.history.length > MAX_CREDIT_HISTORY) return false;
    let lastUntil = "";
    let dates = 0;
    for (const raw of c.history) {
      const p = raw as Partial<ClosedCreditPeriod>;
      if (!p || typeof p.from !== "string" || typeof p.until !== "string") return false;
      if (!DATE_RE.test(p.from) || !DATE_RE.test(p.until) || p.from > p.until) return false;
      if (p.from < lastUntil) return false;
      if (!isValidCents(p.amountCents) || !isValidRule(p)) return false;
      dates += upperDateCount(p);
      if (dates > MAX_CREDIT_DATES) return false;
      lastUntil = p.until;
    }
    if (lastUntil && (typeof c.startDate !== "string" || c.startDate < lastUntil)) return false;
  }
  if (c.carried !== undefined) {
    if (!Array.isArray(c.carried) || c.carried.length > MAX_CREDIT_HISTORY) return false;
    for (const raw of c.carried) {
      const k = raw as Partial<CarriedCredit>;
      if (!k || typeof k.id !== "string" || !k.id.startsWith(carriedPrefix)) return false;
      if (typeof k.date !== "string" || !DATE_RE.test(k.date) || !isValidCents(k.amountCents)) return false;
    }
  }
  return true;
}

/** Feste Gutschrift-Id — auf jedem Gerät identisch. */
export function creditIdFor(childId: string, date: string): string {
  return `pm-${childId}-${date}`;
}

/**
 * Stand in Cent: Gutschriften − Ausgaben − BESTÄTIGTE Auszahlungen, jede
 * Buchung mit dem Betrag ihrer jüngsten Korrektur. Eine Korrektur zählt nie
 * für sich — sie hat keine eigene Richtung, sondern ersetzt einen Betrag.
 */
export function pocketMoneyBalanceCents(childId: string, today = new Date().toISOString().slice(0, 10)): number {
  // Beides zusammen: die Buchungen ALLER Kennungen dieses Kindes (1347a) und je
  // Buchung der Betrag ihrer jüngsten Korrektur (1350). Der Alias-Topf muss vor
  // dem Falten stehen — eine Korrektur unter der NEUEN Kennung zeigt sonst auf
  // eine Buchung unter der alten und fände sie nicht.
  const mine = loadPocketMoneyLedger(childId, today);
  const corrections = latestCorrections(mine);
  const amountOf = (e: PocketMoneyEntry) => corrections.get(e.id)?.amountCents ?? e.amountCents;
  let sum = 0;
  for (const e of mine) {
    if (e.kind === "credit") sum += amountOf(e);
    else if (e.kind === "expense") sum -= amountOf(e);
    else if (e.kind === "payout" && e.payoutStatus === "confirmed") sum -= amountOf(e);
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
  return readLocalList<PocketMoneyPending>(PENDING_PREFIX + roomId);
}

/**
 * Einreihen — je Slot (Einstellung pro Kind, Buchung/Anfrage pro Id) nur die
 * NEUESTE Fassung; Deckel 30 je Leitung.
 */
/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`) — was nicht eingereiht werden konnte, gilt als nicht
 * abgeschickt und wird weiter versucht (**P16**).
 */
export function addPocketMoneyPending(roomId: string, item: PocketMoneyPending): boolean {
  const key = pendingSlotKey(item);
  const queue = loadPocketMoneyPending(roomId).filter((p) => pendingSlotKey(p) !== key);
  queue.push(item);
  return writeLocalList(pendingKey(roomId), queue.slice(-30));
}

export function removePocketMoneyPending(roomId: string, item: PocketMoneyPending): boolean {
  const key = pendingSlotKey(item);
  const stampOf = (p: PocketMoneyPending) =>
    p.kind === "config" ? p.config.updatedAt : p.kind === "entry" ? (p.entry.updatedAt ?? p.entry.createdAt) : p.request.updatedAt;
  const queue = loadPocketMoneyPending(roomId)
    .filter((p) => !(pendingSlotKey(p) === key && stampOf(p) === stampOf(item)));
  return writeLocalList(pendingKey(roomId), queue);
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
