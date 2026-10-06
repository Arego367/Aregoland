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
let configsMemo: { raw: string | null; map: Record<string, PocketMoneyConfig> } | null = null;
let ledgerMemo: { raw: string | null; list: PocketMoneyEntry[] } | null = null;

function readConfigs(): Record<string, PocketMoneyConfig> {
  const text = readLocal(CONFIG_KEY);
  if (!configsMemo || configsMemo.raw !== text) {
    let map: Record<string, PocketMoneyConfig> = {};
    try {
      const raw = JSON.parse(text ?? "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) map = raw;
    } catch { /* kaputter Stand = leer */ }
    configsMemo = { raw: text, map };
  }
  return { ...configsMemo.map };
}

/** Ablegen — `false` heisst, die Einstellungen liegen NIRGENDS (1409e, 1889x). */
function writeConfigs(map: Record<string, PocketMoneyConfig>): boolean {
  return heldOnDevice(placeLocal(CONFIG_KEY, JSON.stringify(map)));
}

function readLedger(): PocketMoneyEntry[] {
  // Ueber `readLocalList` (1409n) — dieselbe Sicht, die der Geraete-Abgleich in
  // `readState` benutzt. Sonst rechnet der Stand auf dem Schirm mit einem anderen
  // Kassenbuch als das, was den Geschwistergeraeten angeboten wird.
  // 2950f: `readLocal` liefert denselben Text wie `readLocalList` — nur bei
  // geändertem Text wird neu geparst (siehe `configsMemo`).
  const text = readLocal(LEDGER_KEY);
  if (!ledgerMemo || ledgerMemo.raw !== text) ledgerMemo = { raw: text, list: readLocalList<PocketMoneyEntry>(LEDGER_KEY) };
  return [...ledgerMemo.list];
}

/**
 * Ablegen — `false` heisst, das Kassenbuch liegt NIRGENDS (1409e, 1889x).
 *
 * Hier haengt Geld dran: eine bestaetigte Taschengeld-Buchung, die nirgends
 * liegt, ist fuer das Kind verschwunden. Jeder Aufrufer liest das Ergebnis,
 * bevor er die Buchung zurueckgibt oder spiegelt.
 */
function writeLedger(entries: PocketMoneyEntry[]): boolean {
  return heldOnDevice(placeLocal(LEDGER_KEY, JSON.stringify(entries)));
}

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

/**
 * 2950f (2912x): der LOKALE Kalendertag. Mit `toISOString()` (UTC) buchte ein
 * Gerät in Berlin zwischen Mitternacht und 1/2 Uhr auf GESTERN, und eine
 * Gutschrift des Tages erschien erst Stunden später.
 */
function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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
  // 2950f (2912x): der direkte Schlüssel tritt an wie jeder Alias — vorher
  // gewann er auch dann, wenn ein Alias-Eintrag jünger war.
  let best: PocketMoneyConfig | null = map[childId] ?? null;
  for (const alias of childAliasSet(childId)) {
    const config = map[alias];
    if (!config) continue;
    if (!best || areaStampMs(config.updatedAt) > areaStampMs(best.updatedAt)) best = config;
  }
  return best;
}

/**
 * 1403: Liegt auf diesem Gerät Taschengeld, das KEINEM der genannten Menschen
 * zugeordnet werden kann (`childIds`: die Kinder auf der Karte, dazu das
 * eigene Gerät)?
 *
 * Das ist der Zustand, in dem die Daten da sind und der Weg dorthin fehlt —
 * etwa auf einem neu eingerichteten Verwalter-Gerät, bevor das Kind-Geräte-
 * Gedächtnis von einem eigenen Gerät angekommen ist. Ohne diese Frage sähe die
 * Karte gesund aus und böte „einrichten" an: eine zweite Einstellung neben
 * dem Kassenbuch, das nur niemand findet (**P14**). Die Antwort sagt nicht,
 * WESSEN Taschengeld es ist — das weiß dieses Gerät gerade nicht.
 */
export function hasUnassignedPocketMoney(childIds: readonly string[]): boolean {
  const known = new Set<string>();
  for (const id of childIds) for (const alias of childAliasSet(id)) known.add(alias);
  const stray = (id: unknown): boolean => typeof id === "string" && id !== "" && !known.has(id);
  return Object.keys(readConfigs()).some(stray)
    || readLedger().some((e) => stray(e?.childId))
    || readRequests().some((r) => stray(r?.childId));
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
 * Altbestand heben und heilen: die gespeicherten Gutschriften bis zum Beginn
 * der Vorgeschichte (und was eine empfangene Fassung in `carried` mitbrachte)
 * werden `carried`-Datensätze im Kassenbuch. Nur so erreicht das Kind, was vor
 * der letzten Änderung schon gutgeschrieben war.
 *
 * Die EINSTELLUNG fasst das nicht an und stempelt nichts. Das ist die Bauform
 * (1889p): die Entscheidung des Verwalters (Betrag, Rhythmus, Vorgeschichte,
 * läuft/pausiert) geht nach LWW über `updatedAt`, der Altbestand wächst nur und
 * wird vereinigt. Reisten beide in EINER Fassung mit EINEM Stempel, müsste eine
 * Heilung neu stempeln, um sich zu verbreiten — und ein veraltetes Zweitgerät
 * drehte damit die jüngere Entscheidung zurück (1889m). Darum hat der
 * Altbestand eigene Datensätze mit eigener Id: der Geräte-Abgleich verteilt sie
 * Insert-only, ganz ohne Stempel-Frage.
 *
 * Rückgabe: die Einstellung mit vollem `carried` ZUM VERSCHICKEN an Kind und
 * Mit-Verwalter — unverändert gestempelt —, wenn Datensätze dazukamen; sonst
 * `null` (auch: nicht abgelegt).
 */
export function liftPocketMoneyCarried(childId: string): PocketMoneyConfig | null {
  const config = getPocketMoneyConfig(childId);
  if (!config) return null;
  const candidates = mergeCarriedCredits(
    config.carried ?? [],
    legacyCarriedCredits(storedCreditsOf(childId), creditHistoryRoot(config)),
  );
  const added = storeCarriedRecords(config, candidates);
  if (!added) return null;
  return { ...config, carried: carriedFor(childId) };
}

/** Id eines Altbestands-Datensatzes — auf jedem Gerät gleich. */
function carriedRecordId(c: CarriedCredit): string {
  return `pmk-${c.id}-${c.amountCents}`;
}

/**
 * `carried`-Datensätze ablegen, die noch fehlen. `true` = mindestens einer kam
 * dazu und liegt da; `false` = nichts Neues oder nicht abgelegt.
 */
function storeCarriedRecords(config: PocketMoneyConfig, credits: CarriedCredit[]): boolean {
  const ledger = readLedger();
  const known = new Set(ledger.map((e) => e.id));
  const fresh: PocketMoneyEntry[] = [];
  for (const c of credits) {
    const id = carriedRecordId(c);
    if (known.has(id)) continue;
    known.add(id);
    fresh.push({
      id,
      childId: config.childId,
      kind: "carried",
      refId: c.id,
      amountCents: c.amountCents,
      date: c.date,
      createdBy: config.configuredBy,
      // Fest, nicht „jetzt": zwei Geräte legen denselben Datensatz gleich an.
      createdAt: `${c.date}T00:00:00.000Z`,
    });
  }
  if (fresh.length === 0) return false;
  if (!writeLedger([...ledger, ...fresh])) return false;
  for (const e of fresh) syncUpsert(POT_ENTRY, e);
  notify();
  return true;
}

/** Der Altbestand eines Kindes: die Datensätze im Buch, vereinigt mit der Transport-Kopie. */
function carriedFor(childId: string): CarriedCredit[] {
  const aliases = childAliasSet(childId);
  const records = readLedger()
    .filter((e) => e.kind === "carried" && aliases.has(e.childId) && typeof e.refId === "string")
    .map((e) => ({ id: e.refId as string, date: e.date, amountCents: e.amountCents }));
  return mergeCarriedCredits(getPocketMoneyConfig(childId)?.carried ?? [], records);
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
  const today = todayLocal();
  const prev = getPocketMoneyConfig(args.childId);
  // Erst den Altbestand heben (eigene Datensätze), dann die Entscheidung
  // schreiben — die Transport-Kopie trägt dann alles, was dieses Gerät kennt.
  if (prev) storeCarriedRecords(prev, mergeCarriedCredits(
    prev.carried ?? [],
    legacyCarriedCredits(storedCreditsOf(args.childId), creditHistoryRoot(prev)),
  ));
  const past = prev
    ? closeCreditSchedule(prev, today, carriedFor(args.childId))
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
  // Nirgends abgelegt ⇒ nicht eingestellt (1409e, 1889n): sonst meldet die
  // Oberfläche ein Ja, verschickt die Fassung an Kind und Mit-Verwalter, und
  // auf diesem Gerät gilt weiter die alte — die Divergenz aus 1889 auf anderem Weg.
  // Fing das Nachhol-Brett sie auf, gilt sie als eingestellt und wird verschickt
  // (1889x): dieses Gerät führt sie, und ein „nicht gespeichert" wäre gelogen.
  if (!writeConfigs(map)) return null;
  syncUpsert(POT_CONFIG, config);
  notify();
  return config;
}

/**
 * Fern-Einstellung übernehmen (eigene Geräte UND Kind/Mit-Verwalter). Zwei
 * Sorten, zwei Regeln (1889p): die Entscheidung geht nach LWW; der mitgereiste
 * Altbestand (`carried`) wird zu Datensätzen im Buch — IMMER, auch aus einer
 * älteren Fassung, weil er nur wächst und kein „jünger" kennt. Eine ärmere
 * Fassung kann darum nichts wegnehmen (1889d), und eine veraltete Fassung, die
 * nur Altbestand bringt, dreht keine Entscheidung zurück (1889m).
 */
export function applyIncomingPocketMoneyConfig(raw: unknown): boolean {
  const c = raw as Partial<PocketMoneyConfig>;
  // 2950c: der Stempel ist eine Zeit und nicht weiter voraus als die Toleranz
  // (`area-stamp.ts`) — ein „9999-…" fror sonst jede spätere Einstellung ein.
  if (!isValidConfigShape(c) || !isAcceptableAreaStamp(c.updatedAt)) return false;
  const incoming = c as PocketMoneyConfig;
  const liftedCarried = storeCarriedRecords(incoming, incoming.carried ?? []);
  const map = readConfigs();
  const local = map[incoming.childId];
  const next = mergeIncomingSchedule(local, incoming);
  if (!next) return liftedCarried;
  map[incoming.childId] = next;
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
 * Die Gutschriften, die zählen: aus der Einstellung gerechnet, dazu ihr
 * Altbestand. Gespeicherte Gutschrift-Datensätze zählen nur ohne Einstellung
 * (sie bleiben liegen, Insert-only).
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
  // Eine Einstellung ohne `history` (von vor der Vorgeschichte) rechnet wie
  // eine mit leerer: was sie vor ihrem Beginn nicht selbst kann, muss als
  // Altbestand da sein. Gespeicherte Gutschrift-Datensätze zählen nie direkt —
  // sonst zählte ein Kind-Gerät, was es unter einer veralteten Einstellung
  // selbst gebucht hat. Die Hebung (`liftPocketMoneyCarried`) holt sie beim
  // Verwalter ins Buch; gestempelt wird dafür nichts, also braucht es auch kein
  // Zeichen in der Einstellung, dass gehoben wurde.
  return scheduledCredits({ ...config, history: config.history ?? [], carried: carriedFor(childId) }, idFor, today).map(toEntry);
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
export function loadPocketMoneyLedger(childId: string, today = todayLocal()): PocketMoneyEntry[] {
  const aliases = childAliasSet(childId); // 1347a: ein Kind, mehrere Geräte-Kennungen
  return [
    // `carried` ist kein eigener Posten, sondern trägt eine Gutschrift — er
    // geht über `creditEntriesFor` ein, nicht als Zeile.
    ...readLedger().filter((e) => e.kind !== "credit" && e.kind !== "carried" && aliases.has(e.childId)),
    ...creditEntriesFor(childId, today),
  ].sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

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

function pickEntryFields(e: PocketMoneyEntry): PocketMoneyEntry {
  const out: PocketMoneyEntry = {
    id: e.id, childId: e.childId, kind: e.kind, amountCents: e.amountCents,
    date: e.date, createdBy: e.createdBy, createdAt: e.createdAt,
  };
  if (e.note !== undefined) out.note = e.note;
  if (e.payoutStatus !== undefined) out.payoutStatus = e.payoutStatus;
  if (e.updatedAt !== undefined) out.updatedAt = e.updatedAt;
  if (e.refId !== undefined) out.refId = e.refId;
  return out;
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
  if (!e || typeof e !== "object" || !isWireId(e.id) || !isWireId(e.childId)) return false;
  if (!isOptWireId(e.createdBy) || !isOptWireText(e.note) || !isOptWireId(e.refId) || !isOptWireId(e.updatedAt)) return false;
  if (e.payoutStatus !== undefined && e.payoutStatus !== "pending_child" && e.payoutStatus !== "confirmed") return false;
  if (e.kind !== "credit" && e.kind !== "expense" && e.kind !== "payout" && e.kind !== "correction" && e.kind !== "carried") return false;
  if (!isBoundedEntry(e)) return false;
  if (e.kind === "carried") {
    // Ein Altbestands-Datensatz trägt genau eine Gutschrift aus dem
    // Gutschrift-Band, und seine Id ist aus ihr abgeleitet — sonst stünden zwei
    // Fassungen desselben Datensatzes unter einer Id, und welche bliebe, hinge
    // an der Ankunft.
    if (typeof e.refId !== "string" || !e.refId.startsWith("pm-")) return false;
    if (!Number.isInteger(e.amountCents) || (e.amountCents as number) < 0 || (e.amountCents as number) > MAX_CREDIT_CENTS) return false;
    if (typeof e.date !== "string" || !DATE_RE.test(e.date)) return false;
    if (e.id !== carriedRecordId({ id: e.refId, date: e.date, amountCents: e.amountCents as number })) return false;
  } else if (e.kind === "correction") {
    // Eine Korrektur trägt den richtigen Betrag — 0 heißt „gestrichen" — und
    // muss sagen, WELCHE Buchung sie richtigstellt. Ohne Bezug wäre sie eine
    // Buchung ohne Richtung und würde still im Stand mitrechnen.
    if (typeof e.refId !== "string" || !e.refId || e.refId === e.id) return false;
    if (!Number.isInteger(e.amountCents) || (e.amountCents as number) < 0) return false;
  } else if (!Number.isInteger(e.amountCents) || (e.amountCents as number) <= 0) return false;
  if (typeof e.date !== "string" || e.date.length > 32 || typeof e.createdAt !== "string" || e.createdAt.length > 64) return false;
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
  // Only the known fields go into the book — no foreign extras ride along.
  ledger.push(pickEntryFields(e as PocketMoneyEntry));
  if (!writeLedger(ledger)) return false;
  notify();
  return true;
}

/**
 * Rollen-Matrix für Buchungen von der GEGENSEITE (Kind ↔ Verwalter) — die
 * Transportschicht hat Konto-Bindung + Safe-Space-Mitgliedschaft schon
 * geprüft und sagt uns nur noch, ob der Absender das Kind ist:
 * - `credit` NIE über P2P (jede Seite errechnet Gutschriften nur selbst).
 * - `carried` nie als Buchung — nur in der Einstellung eines Verwalters.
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
  // Altbestand kommt nur mit der Einstellung, und die sendet nur ein Verwalter.
  if (e.kind === "carried") return false;
  if (e.kind === "expense" && senderIsChild) return false;
  if (e.kind === "correction" && senderIsChild) return false;
  if (e.kind === "payout") {
    const isConfirm = e.payoutStatus === "confirmed";
    if (isConfirm && !senderIsChild) return false;
    if (!isConfirm && senderIsChild) return false;
    // 2950f: das Kind QUITTIERT nur — es legt keine Auszahlung an. Eine
    // bestätigte Auszahlung, zu der hier keine offene (`pending_child`) liegt,
    // käme aus dem Nichts.
    if (isConfirm && !readLedger().some((x) => x.id === e.id && x.kind === "payout")) return false;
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
  if (!Number.isInteger(args.amountCents) || args.amountCents <= 0 || args.amountCents > MAX_ENTRY_CENTS) return null;
  const entry: PocketMoneyEntry = {
    id: randomId("pme"),
    childId: args.childId,
    kind: "expense",
    amountCents: args.amountCents,
    date: todayLocal(),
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
export function loadPocketMoneyRows(childId: string, today = todayLocal()): PocketMoneyLedgerRow[] {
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
    date: todayLocal(),
    note: request.text?.trim() || undefined,
    createdBy: paidBy,
    createdAt: new Date().toISOString(),
    payoutStatus: "pending_child",
    updatedAt: new Date().toISOString(),
  };
  // 2950f (2912x): eine Auszahlung, die ein früherer Tipp schon abgelegt hat,
  // dessen Erledigen der Anfrage aber scheiterte (Speicher voll) — dieser Tipp
  // holt nur das Erledigen nach. Vorher traf der zweite Tipp die vorhandene Id,
  // gab `null` zurück, und die Anfrage blieb für immer offen.
  const earlier = readLedger().find((x) => x.id === entry.id);
  if (earlier) return resolvePocketMoneyRequest(request.id, "done", paidBy) ? earlier : null;
  if (!applyIncomingPocketMoneyEntry(entry)) return null;
  syncUpsert(POT_ENTRY, entry);
  // Ein gescheitertes Erledigen lässt die Anfrage offen; der nächste Tipp holt es nach (oben).
  resolvePocketMoneyRequest(request.id, "done", paidBy);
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
/**
 * 2950f: frühester Tag, an dem ein Zeitraum (`startDate`, `history[].from`)
 * oder ein Altbestand beginnen darf. Taschengeld und Frei-Betrag gibt es seit
 * Juli 2026 — ein Beginn davor entsteht auf keinem normalen Weg. Ohne Boden am
 * EMPFANG schrieb eine Einstellung ab 1930 dem Kind bis zu 5000 Gutschriften
 * gut. (Kein Boden in der RECHNUNG — siehe `MAX_CREDIT_DATES`.)
 */
const MIN_CREDIT_DATE = "2026-01-01";
/**
 * 2950f: Obergrenze JEDER Buchung und Bargeld-Anfrage (Ausgabe, Auszahlung,
 * Richtigstellung) — dieselbe wie im Eingabefeld (1000 €). Bis 2950 hatte der
 * Empfang keine, ein Paket mit 10^15 Cent stand im Buch.
 */
const MAX_ENTRY_CENTS = MAX_CREDIT_CENTS;

/** 2950f: ein echtes Kalenderdatum `YYYY-MM-DD` (kein 2026-02-31, keine beliebige Zeichenkette). */
function isCalendarDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const ms = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(ms) && dayString(ms) === v;
}

/** 2950f: Betrag und Datum einer Buchung in den Grenzen (Form und Art prüft der Aufrufer). */
function isBoundedEntry(e: Partial<PocketMoneyEntry>): boolean {
  if (typeof e.amountCents !== "number" || e.amountCents > MAX_ENTRY_CENTS) return false;
  return isCalendarDate(e.date);
}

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
  // 2950c: `areaStampMs` — ein liegender Stempel weit in der Zukunft (vor 2950
  // angenommen) zählt als der älteste, die nächste echte Änderung löst ihn.
  const remoteNewer = areaStampMs(local.updatedAt) < areaStampMs(remote.updatedAt);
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
  // 2950f: der laufende Zeitraum ist ein echtes Datum und beginnt nicht vor dem Boden.
  if (!isCalendarDate(c.startDate) || c.startDate < MIN_CREDIT_DATE) return false;
  if (c.history !== undefined) {
    if (!Array.isArray(c.history) || c.history.length > MAX_CREDIT_HISTORY) return false;
    let lastUntil = "";
    let dates = 0;
    for (const raw of c.history) {
      const p = raw as Partial<ClosedCreditPeriod>;
      if (!p || typeof p.from !== "string" || typeof p.until !== "string") return false;
      if (!DATE_RE.test(p.from) || !DATE_RE.test(p.until) || p.from > p.until) return false;
      if (p.from < MIN_CREDIT_DATE) return false; // 2950f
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
      if (k.date < MIN_CREDIT_DATE) return false; // 2950f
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
export function pocketMoneyBalanceCents(childId: string, today = todayLocal()): number {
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
