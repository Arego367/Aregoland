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
 *
 * Since cover 4456 (pieces h, r, s, t) every rule of it is the core's
 * (card 11's parts `credit` and `pocketMoney`), asked in the adapters
 * `pocket-money-credit.ts`, `-config.ts`, `-ledger.ts` and `-requests.ts`.
 * This file is glue: the types, the keys declared at the door, the display
 * format of an amount, the own devices' pots, and the re-exports.
 */
import { appLocale } from "@/app/lib/clock-format";
import { registerSyncPot, definePot } from "@/app/lib/sync-engine";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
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
// 4456t: the requests and the queue per line are the core's — asked in `pocket-money-requests.ts`.
import {
  loadAllPocketMoneyRequests, loadPocketMoneyRequests, addPocketMoneyRequest, resolvePocketMoneyRequest, applyIncomingPocketMoneyRequest,
  applyPocketMoneyRequestFromPeer, loadPocketMoneyPending, addPocketMoneyPending, removePocketMoneyPending,
} from "@/app/lib/pocket-money-requests";
export {
  loadPocketMoneyRequests, addPocketMoneyRequest, resolvePocketMoneyRequest, applyIncomingPocketMoneyRequest,
  applyPocketMoneyRequestFromPeer, loadPocketMoneyPending, addPocketMoneyPending, removePocketMoneyPending,
};

export const CONFIG_KEY = localKey("aregoland_pocket_money_config", { travels: "pot", pot: "pocket_money_config" });
export const LEDGER_KEY = localKey("aregoland_pocket_money_ledger", { travels: "pot", pot: "pocket_money_entry" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const POCKET_MONEY_PENDING_PREFIX = "aregoland_pocket_money_pending_";
/** The keys the core reads and writes (4456r–t), declared here at the door. */
export const POCKET_MONEY_PENDING_KEY = localKeyFamily(POCKET_MONEY_PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Taschengeld-Pakete.",
});
const POT_CONFIG = definePot<PocketMoneyConfig>("pocket_money_config");
const POT_ENTRY = definePot<PocketMoneyEntry>("pocket_money_entry");
export const POCKET_MONEY_REQUESTS_KEY = localKey("aregoland_pocket_money_requests", { travels: "pot", pot: "pocket_money_request" });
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

/** Anzeige-Format „12,50 €" — Standard-Formatierung statt Eigenbau. */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat(appLocale(), { style: "currency", currency: "EUR" }).format(cents / 100);
}

// ── Pending-Outbox (Kind/Mit-Verwalter offline) ──────────────────────────────

export type PocketMoneyPending =
  | { kind: "config"; config: PocketMoneyConfig }
  | { kind: "entry"; entry: PocketMoneyEntry }
  | { kind: "request"; request: PocketMoneyRequest };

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
    readState: () => loadAllPocketMoneyRequests(),
  });
}
