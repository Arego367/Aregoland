/**
 * Neuverbinden-Abfrage — „was willst du zurückholen?" (Aufgabe 869).
 *
 * Verbindet sich ein Gerät NEU mit dem Profil (Kopplung per QR, Neu-Koppeln nach
 * Abgleich-Ausfall, Konto-Rückholung), lief der Erst-Abgleich bisher stumm und
 * vollständig durch: das Geschwister-Gerät schickte seinen ganzen Bestand, das
 * frische Gerät nahm alles. Auf einem geliehenen/kleinen Gerät ist das weder
 * gewollt noch nötig.
 *
 * Ablauf jetzt (EINMALIG beim Neuverbinden, nicht bei jedem Abgleich):
 *  1. Der Kopplungs-Weg setzt die Frage auf `pending`
 *     (`markDeviceNeedsInitialSnapshot` in `device-sync.ts` ruft
 *     {@link beginRestoreChoice}).
 *  2. Solange sie offen ist, fragt der Transport KEINEN Zustand an
 *     (`sync-engine.ts` gibt keine `sync_state_request` heraus) und ein trotzdem
 *     eintreffender Voll-Stand wird verworfen — ebenso jede Einzel-Änderung
 *     außerhalb der Grundlagen (die Regel ist die des Kerns). Stattdessen fragt das Gerät die
 *     erreichbaren Geschwister nach ihrem ANGEBOT (`restore_offer_request`):
 *     je Topf Anzahl, ungefähre Größe und Zeitspanne — keine Inhalte.
 *  3. Die Abfrage zeigt daraus, WER was und WIE VIEL anbietet. Der Nutzer wählt
 *     je Gruppe (Chats, Kalender, Aufgaben …) und einen Zeitraum in Tagen.
 *  4. Nach der Wahl (`chosen`) trägt jede Zustands-Anfrage den Filter
 *     ({@link RestoreFilter}) — das Geschwister sendet nur das Gewählte. Der
 *     Empfänger filtert die eingehende Antwort NOCH EINMAL mit demselben Filter
 *     (ein Geschwister auf altem Stand kennt das Filter-Feld nicht und schickt
 *     alles; die Wahl des Nutzers gilt trotzdem).
 *  5. Ist der erste gefilterte Voll-Stand GANZ übernommen, ist die Sache `done` —
 *     ab da fragt der Transport wieder ohne Filter. Die WAHL gilt aber weiter
 *     (im Kern): sie spricht über einen Zeitpunkt, nicht über
 *     die Geschwister, die beim Koppeln erreichbar waren. Ein Geschwister, dem
 *     dieses Gerät noch nie begegnet ist, schickt später seinen Voll-Stand — was
 *     darin abgewählt und älter als die Wahl ist, bleibt draußen; NEUE Änderungen
 *     kommen immer, unabhängig von der Einmal-Wahl. Konnte
 *     dieses Gerät etwas nicht übernehmen (Topf unbekannt, Speicher voll), bleibt
 *     die Phase auf `chosen` und der Merker stehen (`sync-engine.ts`,
 *     `applyState`): der nächste Stand kommt wieder gefiltert, die Wahl gilt
 *     weiter. Die Wahl spricht dabei nur über das, was es BEIM WÄHLEN schon gab
 *     ({@link RestoreFilter.untickedBeforeMs}) — Neues kommt auch in dieser Zeit an.
 *
 * „Neu" beantwortet der Abgleich, nicht der Topf (1708z): jede Prüfung bekommt
 * den Zeitpunkt, zu dem die Änderung ursprünglich gemacht wurde, aus der
 * Änderungs-Historie der Engine (im Kern). Ein Feld,
 * das ein Topf selbst füllt (`addedAt`, `timestamp`, `updatedAt`), wird hier
 * nicht gelesen — es wandert nicht immer mit und fehlt manchmal ganz.
 *
 * Reine Zustands-/Regel-Schicht: dieses Modul kennt weder Transport noch UI und
 * importiert nichts aus `device-sync.ts`/`sync-engine.ts` (die importieren es).
 *
 * 4457b: the rules run in the core (card 2, account part `restore`,
 * `core/src/cards/account/restore.rs`, start module). This file declares the
 * store keys, draws the fetch stamp of a widening and fires the change event;
 * every answer comes from the core.
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";
// ── Speicher-Schlüssel ───────────────────────────────────────────────────────

const PHASE_KEY = localKey("aregoland_restore_phase", {
  stays: "device",
  why: "Stand der einmaligen Rückhol-Frage beim Neuverbinden DIESES Geräts.",
});
const CHOICE_KEY = localKey("aregoland_restore_choice", {
  stays: "device",
  why: "Die Wahl der Rückhol-Frage beim Neuverbinden DIESES Geräts.",
});
/**
 * Die Schluessel, an denen die Wahl haengt — fuer `StorageFailureNotice` im
 * Neuverbinden-Blatt (1409f). Liegt die Wahl nicht, bleibt die Frage stehen; der
 * Mensch muss erfahren, warum sein „Fertig" nichts tut (**P14**).
 */
export const RESTORE_STORAGE_KEYS = [PHASE_KEY, CHOICE_KEY, "aregoland_restore_floor"];
const OFFERS_KEY = localKey("aregoland_restore_offers", {
  stays: "cache",
  why: "Angebote der Geschwister-Geräte für die Rückhol-Frage, jederzeit neu abfragbar.",
});
/**
 * Untergrenze für nachgeladene Verläufe, die NICHT über den Geräte-Abgleich
 * kommen (Haus-Kanäle holen ihren Verlauf per Digest bei den Mitgliedern).
 * Überlebt die Restore-Phase bewusst: „hol mir nur die letzten N Tage" gilt auch
 * für den Kanal, den dieses Gerät erst danach öffnet. Sobald der lokale Verlauf
 * jünger ist, ist die Grenze wirkungslos (der Aufrufer nimmt den späteren der
 * beiden Zeitpunkte).
 */
const FLOOR_KEY = localKey("aregoland_restore_floor", {
  stays: "device",
  why: "Untergrenze, wie weit dieses Gerät Verläufe nachlädt.",
});

/** Feuert bei jeder Änderung an Phase, Wahl oder eingegangenen Angeboten. */
export const RESTORE_CHANGED_EVENT = "aregoland-restore-choice-changed";

// ── Typen ────────────────────────────────────────────────────────────────────

/** Was ein Geschwister-Gerät in EINEM Topf anzubieten hat — Menge, keine Inhalte. */
export interface RestoreOfferPot {
  /** Anzahl Einträge. */
  n: number;
  /** Ungefähre Größe in Bytes (JSON-Länge des Bestands). */
  bytes: number;
  /** Ältester/jüngster Änderungs-Zeitstempel (ISO), falls bekannt. */
  oldest?: string;
  newest?: string;
}

/** Das Angebot EINES Geschwister-Geräts. */
export interface RestoreOffer {
  deviceId: string;
  /** Menschen-lesbarer Geräte-Name des Anbieters. */
  deviceName: string;
  pots: Record<string, RestoreOfferPot>;
  /** Wann das Angebot hier eintraf (Epoch ms) — nur zum Aufräumen. */
  at: number;
}

/**
 * Die Wahl als Filter — auf der Leitung (Feld `restore` der Zustands-Anfrage)
 * und beim Empfänger dieselbe Form. Bewusst als AUSSCHLUSS-Liste von GRUPPEN
 * statt als Positiv-Liste von Töpfen: ein Geschwister auf einem NEUEREN Stand
 * kann Töpfe führen, die dieses Gerät noch gar nicht kennt. Beide Seiten ordnen
 * ihre eigenen Töpfe mit derselben Regel ({@link groupForPot}) einer Gruppe zu —
 * ein unbekannter Topf landet dabei in `other` und fällt damit unter dieselbe
 * Wahl wie alles andere Unbekannte.
 *
 * Die Feld-Namen sind absichtlich andere als bis 1708z (`skipGroups`,
 * `skipBeforeMs`, `minUpdatedAtMs`). Ein Geschwister auf altem Stand las jene
 * und filterte nach den Feldern der Töpfe; diese kennt es nicht, schickt darum
 * alles, und der Empfänger entscheidet allein.
 */
export interface RestoreFilter {
  /** Abgewählte Gruppen ({@link RESTORE_GROUPS}). */
  unticked?: string[];
  /**
   * Wann gewählt wurde (Epoch ms). Eine abgewählte Gruppe hält nur zurück, was
   * VOR diesem Zeitpunkt zuletzt geändert wurde. Ohne das Feld hält sie nichts
   * zurück — ohne Grenze lässt sich alt von neu nicht trennen.
   */
  untickedBeforeMs?: number;
  /**
   * Der Zeitraum: was vor diesem Zeitpunkt zuletzt geändert wurde, bleibt aus
   * einem VOLL-Stand draußen. Nie aus einem Delta oder einer Einzel-Änderung —
   * der Zeitraum begrenzt, was geholt wird, nicht was durchkommt.
   */
  minChangedAtMs?: number;
  /**
   * The period per row where the way back (0.1.72) widened it: group →
   * lower bound, `null` = everything. A row named here asks this instead of
   * {@link minChangedAtMs}. A sender on an older state does not know the field;
   * that is why the request lowers `minChangedAtMs` to the widest bound
   * (the core's rule) and the receiver decides per row.
   */
  minChangedAtByGroup?: Record<string, number | null>;
  /**
   * The fetch of the way back this request belongs to (the choice's `fetchAsk`, in the core).
   * The sender echoes it as `answers` on its state answer; only that answer ends
   * the fetch (the core's rule).
   */
  ask?: string;
}

// ── Gruppen (Töpfe → das, was der Nutzer sieht) ──────────────────────────────

/**
 * Eine wählbare Datenart in der Abfrage. `always` heißt: gehört zu den
 * Grundlagen (Identität, Verwalter-Anker, Kinderschutz, Einstellungen) — klein,
 * ohne sie wäre das Gerät kaputt. Die kommen immer und ohne Zeit-Grenze mit,
 * sind darum auch nicht abwählbar.
 */
export interface RestoreGroupSpec {
  id: string;
  /** Exakte Topf-Namen. */
  pots: string[];
  /** Topf-Präfixe (fangen auch später hinzukommende Töpfe derselben Familie). */
  prefixes?: string[];
  always?: boolean;
}

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { restore: question });
}

/** An answer the core gives as JSON text (members in the web's order), or null. */
function askText<T>(question: Record<string, unknown>): T {
  const text = ask<string | null>(question);
  return (text === null ? null : JSON.parse(text)) as T;
}

/** An action; the core says whether the web announces a change. */
function act<T>(action: Record<string, unknown>): T {
  const out = actCard<{ ret: T; announce: boolean }>(CoreCard.Account, { restore: action });
  if (out.announce) announce();
  return out.ret;
}

/** The rows of the question, in its order — the core's table (`GROUPS` in restore.rs). */
export const RESTORE_GROUPS: RestoreGroupSpec[] = filledOnTouch<RestoreGroupSpec[]>([], (target) => {
  const t = ask<{ groups: Array<{ id: string; always: boolean; pots: string[]; prefixes: string[] }> }>({ q: "table" });
  for (const g of t.groups) {
    target.push({ id: g.id, ...(g.always ? { always: true } : {}), pots: g.pots, ...(g.prefixes.length ? { prefixes: g.prefixes } : {}) });
  }
});

/** Zu welcher Gruppe gehört dieser Topf? Unbekanntes landet in `other`. */
export function groupForPot(pot: string): string {
  return ask<string[]>({ q: "groupFor", pots: [pot] })[0];
}

/** Kennungen der Gruppen, die immer mitkommen (nicht abwählbar). */
export function alwaysGroupIds(): string[] {
  return RESTORE_GROUPS.filter((g) => g.always).map((g) => g.id);
}

/** Kennungen der Gruppen, die der Nutzer wählt. */
export function selectableGroupIds(): string[] {
  return RESTORE_GROUPS.filter((g) => !g.always).map((g) => g.id);
}

// ── Phase + Wahl ─────────────────────────────────────────────────────────────

function announce(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(RESTORE_CHANGED_EVENT)); } catch { /* noop */ }
}

/** Frage offen? Solange das gilt, wird KEIN Bestand geholt. */
export function isRestoreQuestionOpen(): boolean {
  return ask<boolean>({ q: "open" });
}

/**
 * 2943cj: a fetch of the way back is on its way and no answer has ended it yet
 * (`chosen` with the stamp of the fetch). The sync asks again on every heal tick
 * while this holds.
 */
export function isRestoreFetchPending(): boolean {
  return ask<boolean>({ q: "fetchPending" });
}

/**
 * Vom Kopplungs-Weg gerufen: dieses Gerät verbindet sich neu, die Frage steht an.
 * Alte Angebote/Wahl aus einer früheren Kopplung fallen dabei weg.
 */
export function beginRestoreChoice(): void {
  act({ op: "begin" });
}

/**
 * Die Antwort des Nutzers festhalten. `days` = null bedeutet „alles". Die
 * Zeit-Grenze wird beim Wählen fixiert; die Phase geht zuletzt auf `chosen`,
 * und nur wenn Wahl und Untergrenze wirklich liegen (1409f, **P16**). Ohne
 * Chats gilt für Haus-Kanäle „ab jetzt". `false` = die Wahl liegt nicht.
 */
export function saveRestoreChoice(groups: string[], days: number | null, nowMs: number = Date.now()): boolean {
  return act<boolean>({ op: "save", groups, days, now: nowMs });
}

/**
 * Der erste (gefilterte) Voll-Stand ist übernommen — ab jetzt normaler Abgleich.
 * Der Filter greift danach NICHT mehr: neue Änderungen sollen immer ankommen.
 */
export function completeRestore(): void {
  act({ op: "complete" });
}

/** One row of the place where the choice stands (0.1.72). */
export interface HeldBackRow {
  id: string;
  /** `fetching` = chosen on the way back and on its way. */
  state: "whole" | "older" | "fetching";
  /** For `older`: the period in days. */
  days?: number;
}

/**
 * The rows of the place, in the order of the question. Empty = the place does
 * not stand: the choice holds nothing back (any more), or there never was one.
 */
export function heldBackRows(): HeldBackRow[] {
  // A period the web's arithmetic made NaN crosses as null.
  return askText<HeldBackRow[]>({ q: "rows" }).map((r) => (r.state === "older" && r.days === null ? { ...r, days: Number.NaN } : r));
}

/**
 * The way back: the rows that are still held back, for the second entrance
 * into the question — a row that is fully here is not in question.
 */
export function heldBackGroupIds(): string[] {
  return ask<string[]>({ q: "rowIds" });
}

/**
 * The period in force on the way back — no pill narrower than this one is
 * offered. `null` = everything (then no pill but „Alles" is left).
 */
export function restorePeriodInForce(): number | null {
  return ask<number | null>({ q: "period" });
}

/**
 * The second entrance into the question (0.1.72): fetch these rows after all.
 * It replaces the choice in force — there stays one. A row only ever widens;
 * nothing is unticked here. The phase goes back to `chosen` with a fresh
 * fetch stamp; the caller asks every sibling for its full state again.
 * `false` = no choice in force, or it could not be stored.
 */
export function widenRestoreChoice(groups: string[], days: number | null, nowMs: number = Date.now()): boolean {
  if (!ask<boolean>({ q: "inForce" })) return false;
  return act<boolean>({ op: "widen", groups, days, now: nowMs, ask: crypto.randomUUID() });
}


/**
 * Untergrenze für Verläufe, die nicht über den Geräte-Abgleich kommen
 * (Haus-Kanal-Digest). ISO-Zeitstempel oder `null` (keine Grenze).
 */
export function restoreHistoryFloor(): string | null {
  return ask<string | null>({ q: "floor" });
}

// ── Angebote der Geschwister-Geräte ──────────────────────────────────────────

export function listRestoreOffers(): RestoreOffer[] {
  return askText<RestoreOffer[]>({ q: "offers" });
}

/** Ein eingegangenes Angebot merken (je Gerät gilt das jüngste, 12 insgesamt). */
export function noteRestoreOffer(offer: RestoreOffer): void {
  act({ op: "noteOffer", offer: JSON.stringify(offer) });
}

/** Zusammenfassung EINER Gruppe über alle Angebote. */
export interface RestoreGroupSummary {
  id: string;
  items: number;
  bytes: number;
  /** Namen der Geräte, die zu dieser Gruppe etwas anbieten. */
  devices: string[];
  /** Ältester Eintrag über alle Geräte (ISO), falls bekannt. */
  oldest?: string;
}

/**
 * Angebote zu „wer bietet was und wie viel" verdichten — die Zahlen, die die
 * Abfrage anzeigt. Mehrere Geräte, die dieselben Einträge halten, werden dabei
 * NICHT entdoppelt (die IDs reisen bewusst nicht mit): angezeigt wird das
 * Maximum je Topf, die realistische Obergrenze.
 */
export function summarizeOffers(
  offers: RestoreOffer[],
  /**
   * 1187: Beschriftung für ein Gerät ohne gesetzten Namen — nie der Anfang
   * seiner Geräte-Kennung (1101a); die Abfrage reicht den übersetzten Text herein.
   */
  unnamedDeviceLabel = "",
): RestoreGroupSummary[] {
  return askText<RestoreGroupSummary[]>({ q: "summary", offers: JSON.stringify(offers), unnamed: unnamedDeviceLabel });
}
