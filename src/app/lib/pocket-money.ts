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
import { appLocale } from "@/app/lib/clock-format";
import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { readLocal, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp } from "@/app/lib/area-stamp";
// 4456h: the credit half is the core's — asked in `pocket-money-credit.ts`.
import {
  creditDatesBetween, computeDueCreditDates, scheduledCredits, closeCreditSchedule,
  creditHistoryRoot, startAfterHistory, legacyCarriedCredits, mergeCarriedCredits, mergeIncomingSchedule,
  isValidCreditHistory, creditIdFor,
  type CreditRule, type ClosedCreditPeriod, type CarriedCredit, type CreditSchedule, type ScheduledCredit,
} from "@/app/lib/pocket-money-credit";
export {
  creditDatesBetween, computeDueCreditDates, scheduledCredits, closeCreditSchedule,
  creditHistoryRoot, startAfterHistory, legacyCarriedCredits, mergeCarriedCredits, mergeIncomingSchedule,
  isValidCreditHistory, creditIdFor,
};
export type { CreditRule, ClosedCreditPeriod, CarriedCredit, CreditSchedule, ScheduledCredit };
// 4456r: the configs are the core's — asked in `pocket-money-config.ts`.
import { loadPocketMoneyConfigs, getPocketMoneyConfig, hasUnassignedPocketMoney, liftPocketMoneyCarried, setPocketMoneyConfig, applyIncomingPocketMoneyConfig } from "@/app/lib/pocket-money-config";
export { loadPocketMoneyConfigs, getPocketMoneyConfig, hasUnassignedPocketMoney, liftPocketMoneyCarried, setPocketMoneyConfig, applyIncomingPocketMoneyConfig };
// 4456s: the ledger is the core's — asked in `pocket-money-ledger.ts`.
import {
  loadPocketMoneyEntries, loadPocketMoneyLedger, loadPocketMoneyRows, pocketMoneyBalanceCents, applyIncomingPocketMoneyEntry,
  applyPocketMoneyEntryFromPeer, addPocketMoneyExpense, addPocketMoneyCorrection, markPocketMoneyPaid, confirmPocketMoneyReceived,
} from "@/app/lib/pocket-money-ledger";
export {
  loadPocketMoneyLedger, loadPocketMoneyRows, pocketMoneyBalanceCents, applyIncomingPocketMoneyEntry,
  applyPocketMoneyEntryFromPeer, addPocketMoneyExpense, addPocketMoneyCorrection, markPocketMoneyPaid, confirmPocketMoneyReceived,
};

export const CONFIG_KEY = localKey("aregoland_pocket_money_config", { travels: "pot", pot: "pocket_money_config" });
export const LEDGER_KEY = localKey("aregoland_pocket_money_ledger", { travels: "pot", pot: "pocket_money_entry" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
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
  /**
   * Altbestand — nur noch die TRANSPORT-Kopie. Die Wahrheit sind die
   * `carried`-Datensätze im Kassenbuch (`carriedFor`); hier reisen sie mit der
   * Einstellung zum Kind und zum Mit-Verwalter. Kein Stempel hängt daran.
   */
  carried?: CarriedCredit[];
}

/**
 * `carried`: ein Altbestands-Datensatz — eine Gutschrift, die gebucht wurde,
 * bevor die Einstellung sie rechnen konnte. Nur wachsend: Id
 * `pmk-<Gutschrift-Id>-<Betrag>`, auf jedem Gerät gleich, Insert-only.
 */
export type PocketMoneyEntryKind = "credit" | "expense" | "payout" | "correction" | "carried";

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
   * Nur carried: die Id der Gutschrift, die dieser Datensatz trägt.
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

/**
 * Hat dieses Gerät den Wert übernommen? (1889x)
 *
 * Alles in dieser Datei wird über `readLocal`/`readLocalList` gelesen — das
 * Nachhol-Brett gehört zu dieser Sicht, und der Geräte-Abgleich liest über
 * `readState` dasselbe. Ein Stand, den der Speicher abgelehnt und das Brett
 * aufgefangen hat, ist darum DA: das Gerät rechnet mit ihm, er übersteht den
 * Neustart, und der nächste freie Platz legt ihn wirklich ab. Nur `nowhere`
 * heißt „nicht übernommen".
 *
 * Der Unterschied ist Geld: bis 1889x galt schon „nicht im Schlüssel-Speicher"
 * als nicht eingestellt — der Verwalter bekam „nicht gespeichert" zu sehen,
 * während sein Gerät den neuen Betrag längst zeigte, und verschickt wurde
 * nichts, also bekam das Kind ihn nie (**P16**). Dass der Speicher eng ist,
 * sagt der Mensch-sichtbare Zustand (`0 App Module.md` 0.1.13), nicht diese
 * Auskunft.
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

/**
 * 2950f: das zuletzt gelesene Ergebnis je Schlüssel, solange der gespeicherte
 * Text derselbe ist. Ein einziger Stand (`pocketMoneyBalanceCents`) las Buch
 * und Einstellungen vorher rund fünfmal und parste jedes Mal neu — bei jedem
 * Zeichnen der Karte. Der Vergleich läuft über den TEXT (inklusive Nachhol-
 * Brett, `readLocal`): jeder Schreibweg, auch ein fremder, ändert ihn. Heraus
 * geht immer eine flache Kopie, damit ein Aufrufer, der die Liste/Tabelle
 * erweitert, den Vorrat nicht mitverändert.
 */

// (4456r: the configs are read and written by the core, `pocket-money-config.ts`.)



function readRequests(): PocketMoneyRequest[] {
  return readLocalList<PocketMoneyRequest>(REQUESTS_KEY);
}

/** Ablegen — `false` heisst, die Wuensche liegen NIRGENDS (1409e, 1889x). */
function writeRequests(items: PocketMoneyRequest[]): boolean {
  return heldOnDevice(placeLocal(REQUESTS_KEY, JSON.stringify(items)));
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











// ── Kassenbuch ───────────────────────────────────────────────────────────────





// ── Wire hygiene (entries and requests from peers / own devices) ─────────────

/** Ids, stamps and names off the wire: non-empty strings with a sane length. */
const MAX_WIRE_ID_LEN = 200;
/** Free text (note, wish) off the wire. */
const MAX_WIRE_TEXT_LEN = 4000;

function isWireId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= MAX_WIRE_ID_LEN;
}
function isOptWireId(v: unknown): boolean {
  return v === undefined || isWireId(v);
}
function isOptWireText(v: unknown): boolean {
  return v === undefined || (typeof v === "string" && v.length <= MAX_WIRE_TEXT_LEN);
}


function pickRequestFields(r: PocketMoneyRequest): PocketMoneyRequest {
  const out: PocketMoneyRequest = {
    id: r.id, childId: r.childId, kind: r.kind, status: r.status,
    createdBy: r.createdBy, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
  if (r.text !== undefined) out.text = r.text;
  if (r.amountCents !== undefined) out.amountCents = r.amountCents;
  if (r.resolvedBy !== undefined) out.resolvedBy = r.resolvedBy;
  return out;
}



// ── Ausgaben + Bargeld-Quittung ──────────────────────────────────────────────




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
  if (args.kind === "cash" && (!Number.isInteger(args.amountCents) || (args.amountCents ?? 0) <= 0 || (args.amountCents ?? 0) > MAX_ENTRY_CENTS)) return null;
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
  if (!r || typeof r !== "object" || !isWireId(r.id) || !isWireId(r.childId)) return false;
  if (!isOptWireId(r.createdBy) || !isOptWireText(r.text) || !isOptWireId(r.resolvedBy)) return false;
  if (r.amountCents !== undefined && !Number.isInteger(r.amountCents)) return false;
  if (r.kind !== "wish" && r.kind !== "cash") return false;
  if (r.status !== "open" && r.status !== "done" && r.status !== "declined") return false;
  if (typeof r.createdAt !== "string" || r.createdAt.length > 64 || typeof r.updatedAt !== "string" || r.updatedAt.length > 64) return false;
  if (r.kind === "cash" && (!Number.isInteger(r.amountCents) || (r.amountCents as number) <= 0)) return false;
  const items = readRequests();
  // 2950f: eine Bargeld-Anfrage hat dieselbe Obergrenze wie jede Buchung.
  if (r.kind === "cash" && (r.amountCents as number) > MAX_ENTRY_CENTS) return false;
  const idx = items.findIndex((x) => x.id === r.id);
  if (idx >= 0) {
    const local = items[idx];
    // 2950c: als Zeit gelesen (`area-stamp.ts`) — ein Stempel weit voraus gewinnt nicht.
    if (!isAcceptableAreaStamp(r.updatedAt)) return false;
    const localAt = areaStampMs(local.updatedAt);
    const remoteAt = areaStampMs(r.updatedAt);
    if (remoteAt <= localAt) return false;
    if (local.status !== "open" && r.status === "open") return false;
    items[idx] = { ...local, status: r.status as PocketMoneyRequestStatus, resolvedBy: r.resolvedBy, updatedAt: r.updatedAt as string };
    if (!writeRequests(items)) return false; // nicht abgelegt ⇒ nicht übernommen (1889n)
    notify();
    return true;
  }
  items.push(pickRequestFields(r as PocketMoneyRequest));
  if (!writeRequests(items)) return false;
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
const MAX_CREDIT_CENTS = 1_000_00;
// (4456h: the caps of a schedule — 5000 dates, 5000 per list, no period
// before 2026-01-01 (2950f) — are the core's, `credit.rs`.)
/**
 * 2950f: Obergrenze JEDER Buchung und Bargeld-Anfrage (Ausgabe, Auszahlung,
 * Richtigstellung) — dieselbe wie im Eingabefeld (1000 €). Bis 2950 hatte der
 * Empfang keine, ein Paket mit 10^15 Cent stand im Buch.
 */
const MAX_ENTRY_CENTS = MAX_CREDIT_CENTS;



/** Anzeige-Format „12,50 €" — Standard-Formatierung statt Eigenbau. */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat(appLocale(), { style: "currency", currency: "EUR" }).format(cents / 100);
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
 * NEUESTE Fassung; Sicherheits-Deckel {@link PENDING_CAP_PER_ROOM} je Leitung.
 */
const PENDING_CAP_PER_ROOM = 500;
/**
 * 1445/1889x: `false` = die Sendung liegt NIRGENDS, ist also nicht eingereiht.
 * Fing das Nachhol-Brett sie auf, ist sie eingereiht — `loadPocketMoneyPending`
 * liest von dort, und der Neustart übersteht sie (`local-store.ts`). Was nicht
 * eingereiht werden konnte, gilt als nicht abgeschickt (**P16**).
 */
export function addPocketMoneyPending(roomId: string, item: PocketMoneyPending): boolean {
  const key = pendingSlotKey(item);
  const queue = loadPocketMoneyPending(roomId).filter((p) => pendingSlotKey(p) !== key);
  // 2950f (2912x): kein stilles Abschneiden mehr. Der alte Deckel 30 je Leitung
  // warf die ältesten ungesendeten Pakete weg (eine Einstellung, eine Ausgabe,
  // die das Kind nie sah). Über dem Sicherheits-Deckel wird das NEUE Paket
  // abgelehnt (`false` = nicht eingereiht, P16), nichts Wartendes geht verloren.
  if (queue.length >= PENDING_CAP_PER_ROOM) return false;
  queue.push(item);
  return heldOnDevice(placeLocalList(pendingKey(roomId), queue));
}

/**
 * Der Vergleich, an dem das Ausräumen hängt: nur die Fassung, die WIRKLICH
 * verschickt wurde, verlässt die Warteschlange.
 *
 * Eine Einstellung trägt denselben Stempel, auch wenn nur ihr Altbestand
 * gewachsen ist (1889p) — `updatedAt` allein räumte darum beim Senden der
 * ärmeren Fassung die reichere mit aus. Die LÄNGE von `carried` reicht dafür
 * nicht (1889z): `carried` hält je Tag einen Eintrag, und ein Datensatz mit
 * anderem Betrag für einen schon belegten Tag ändert den Inhalt, nicht die
 * Länge. Also der Inhalt selbst — dann braucht die Warteschlange keine
 * Zusicherung darüber, wie `carried` sich zwischen zwei Sendungen ändert.
 *
 * Kosten: die Zeichenkette entsteht nur für den EINEN Eintrag mit demselben
 * Slot (je Slot liegt höchstens eine Fassung in der Schlange), nicht für die
 * ganze Warteschlange — `&&` rechnet die rechte Seite gar nicht erst
 * (**P10**).
 */
function pendingStampOf(p: PocketMoneyPending): string {
  if (p.kind === "entry") return p.entry.updatedAt ?? p.entry.createdAt;
  if (p.kind === "request") return p.request.updatedAt;
  const carried = (p.config.carried ?? []).map((c) => `${c.date}|${c.id}|${c.amountCents}`).join(",");
  return `${p.config.updatedAt}#${carried}`;
}

export function removePocketMoneyPending(roomId: string, item: PocketMoneyPending): boolean {
  const key = pendingSlotKey(item);
  const stamp = pendingStampOf(item);
  const queue = loadPocketMoneyPending(roomId)
    .filter((p) => !(pendingSlotKey(p) === key && pendingStampOf(p) === stamp));
  return heldOnDevice(placeLocalList(pendingKey(roomId), queue));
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
    readState: () => Object.values(loadPocketMoneyConfigs()),
  });
  registerSyncPot<PocketMoneyEntry>({
    pot: POT_ENTRY,
    idOf: (e) => e.id,
    // payout-Quittungen ändern den Eintrag — der LWW-Stempel trägt das.
    updatedAtOf: (e) => e.updatedAt ?? e.createdAt ?? "",
    applyUpsert: (e) => applyIncomingPocketMoneyEntry(e),
    applyRemove: () => false,
    readState: () => loadPocketMoneyEntries(),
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
