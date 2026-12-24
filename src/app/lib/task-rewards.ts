/**
 * Belohnung für erledigte Alltag-Aufgaben (5.60).
 *
 * Grundidee: Die Punkte werden aus den bereits erledigten Aufgaben ABGELEITET,
 * nirgends als Zähler gespeichert. Das ist derselbe verlustfreie Ansatz wie beim
 * Haus-Ledger (6.34f), nur noch einen Schritt einfacher: die Aufgaben selbst
 * reisen schon zwischen den eigenen Geräten (Tasks-Sync 5.38, LWW). Also reisen
 * die Punkte automatisch mit — kein neuer synchronisierter Zähler, keine
 * Read-modify-write-Falle, keine „Punkte gehen beim Abgleich verloren"-Klasse
 * (der Fehler aus dem Haus, 796).
 *
 * Nur die EINSTELLUNG (welches Beispiel / welche Werte) ist ein kleiner, je Konto
 * synchronisierter Wert (`registerSyncedValue`, LWW über den Verteiler-Stempel).
 *
 * Derselbe Mechanismus für ein Kind wie für einen selbst: jedes Konto sammelt
 * Punkte für SEINE EIGENEN erledigten Aufgaben, sichtbar im eigenen Alltag.
 *
 * Zwei Bausteine:
 *  - Mini-Punkte: jede erledigte Aufgabe gibt `POINTS_PER_TASK` (fest = 1), damit
 *    die Basis beim Umstellen eines Beispiels nie schrumpft.
 *  - Wochen-Bonus (Durchhalten): war man in einer Woche an mindestens
 *    `weeklyGoalDays` von 7 Tagen aktiv (≥ 1 Aufgabe), gibt es `weeklyBonus`
 *    Punkte obendrauf. Bewusst NICHT alles-oder-nichts — 6 von 7 reicht.
 *
 * Abgeschlossene Wochen werden FESTGESCHRIEBEN (`ledger` in der Einstellung,
 * 2944d #22): rein abgeleitet schrumpften oder wuchsen alte Punkte rückwirkend —
 * eine gelöschte Aufgabe nahm ihren Punkt (und ggf. den Wochen-Bonus) mit, ein
 * Wechsel des Beispiels rechnete alle vergangenen Wochen mit dem neuen Bonus
 * neu. Jetzt trägt jede vergangene Woche ihren Stand und ihr Schema von dem
 * Moment, in dem sie abgeschlossen wurde; eine später nachgetragene Erledigung
 * darf sie nur noch WACHSEN lassen (Maximum), nie schrumpfen. Nur die laufende
 * Woche rechnet live mit dem aktuellen Schema.
 *
 * 3897ad: the settings store, the frozen weeks, the activity per day and the
 * week maths run in the core (card 5, `core/src/cards/day/rewards.rs`); the
 * functions here are adapters. The own devices and today come in; the local
 * day of a stamp is answered when the core asks. The strict guardian reader
 * and its payload stay here as a twin — the guardian mirror, the resend and
 * the legacy migration read them synchronously, before the cards module may
 * stand: change both together.
 */

import type { Task } from "@/app/types";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { ownDeviceIds } from "@/app/lib/tasks";
import { actDay, askDay } from "@/app/lib/day-core";
import { toDateStr } from "@/app/lib/calendar-grid";

export const REWARD_CONFIG_KEY = localKey("aregoland_reward_config", { travels: "pot", pot: "reward_config" });
/** UI-Aktualisierung UND (lokale) Änderung fürs Sync-Broadcast. */
export const REWARD_EVENT = "aregoland-reward-config-changed";

/** Eine erledigte Aufgabe = 1 Mini-Punkt. Fest, damit die Basis stabil bleibt. */
export const POINTS_PER_TASK = 1;

type RewardNeed = { k: "day"; t: string };
type RewardAnswer<T> = { need: RewardNeed[] } | { ret?: T; error?: string; fx?: Array<{ e: string }> };

/** One call of the core's reward piece (part `tasks`), the local days given until it stops asking. */
function rewardsCall<T>(act: boolean, q: string, args: Record<string, unknown>): T {
  const clock = { walls: {}, days: {} as Record<string, string | null>, parses: {}, provens: {} };
  for (;;) {
    const done = (act ? actDay : askDay)<RewardAnswer<T>>("tasks", q, { ...args, clock });
    if ("need" in done) {
      for (const n of done.need) {
        const d = new Date(n.t);
        clock.days[n.t] = Number.isNaN(d.getTime()) ? null : toDateStr(d);
      }
      continue;
    }
    for (const e of done.fx ?? []) if (e.e === "rewardChanged") announceChange();
    if (done.error !== undefined) throw new Error(done.error);
    return done.ret as T;
  }
}

function announceChange(): void {
  try {
    window.dispatchEvent(new Event(REWARD_EVENT));
  } catch {
    /* kein window (Test/SSR) */
  }
}

// ── Konfiguration ────────────────────────────────────────────────────────────

export type RewardPreset = "gentle" | "push" | "pointsOnly" | "custom";

export interface RewardScheme {
  /** Bonus-Punkte, wenn das Wochenziel erreicht ist (0 = kein Wochen-Bonus). */
  weeklyBonus: number;
  /** Aktive Tage pro Woche fürs Ziel (1..7), z. B. 6 von 7. */
  weeklyGoalDays: number;
}

export interface RewardConfig {
  enabled: boolean;
  preset: RewardPreset;
  /** Die WIRKSAMEN Werte — bei benannten Beispielen kanonisch, bei „custom" eigen. */
  scheme: RewardScheme;
  /** Festgeschriebene vergangene Wochen (siehe Kopf). Fehlt = noch keine. */
  ledger?: RewardLedger;
}

/** Eine abgeschlossene Woche, so wie sie beim Abschluss stand. */
export interface RewardWeek {
  /** Montag der Woche, `YYYY-MM-DD`. */
  w: string;
  /** Erledigte Aufgaben in der Woche. */
  tasks: number;
  /** Aktive Tage in der Woche (0..7). */
  days: number;
  /** Wochen-Bonus des Schemas beim Abschluss (0 = keiner). */
  bonus: number;
  /** Wochenziel (aktive Tage) des Schemas beim Abschluss. */
  goal: number;
}

/**
 * Was über die Höchstzahl gehaltener Wochen hinaus liegt, wird zu einer Summe
 * zusammengelegt — die Punkte bleiben, die Einzelwochen nicht.
 */
export interface RewardCarry {
  /** Montag der jüngsten zusammengelegten Woche; Tage bis zu deren Sonntag zählen nur hier. */
  until: string;
  tasks: number;
  bonusPoints: number;
  weeksMet: number;
}

export interface RewardLedger {
  weeks: RewardWeek[];
  carry?: RewardCarry;
}

/** So viele Einzelwochen bleiben gespeichert (~10 Jahre); ältere → `carry`. */
export const REWARD_LEDGER_MAX_WEEKS = 520;

/** Die fertigen Beispiele („oben zum Antippen"). Werte kanonisch, nicht gespeichert. */
// 4456g: the named examples are the core's (card 5, part `tasks`, `rwPresets`);
// read when asked — a screen reads them after the cards module stands, and
// nothing reads them while this module loads.
export const REWARD_PRESETS: Readonly<Record<Exclude<RewardPreset, "custom">, RewardScheme>> = Object.defineProperties({} as Record<Exclude<RewardPreset, "custom">, RewardScheme>, {
  gentle: { enumerable: true, get: () => rewardsCall<Record<string, RewardScheme>>(false, "rwPresets", {}).gentle },
  push: { enumerable: true, get: () => rewardsCall<Record<string, RewardScheme>>(false, "rwPresets", {}).push },
  pointsOnly: { enumerable: true, get: () => rewardsCall<Record<string, RewardScheme>>(false, "rwPresets", {}).pointsOnly },
});

export const REWARD_MAX_WEEKLY_BONUS = 500;

export const DEFAULT_REWARD_CONFIG: RewardConfig = {
  enabled: true,
  preset: "gentle",
  get scheme() { return REWARD_PRESETS.gentle; },
};

// (4456g: which preset names count is the core's.)

/**
 * Roh-Wert säubern. Benannte Beispiele bekommen IMMER die kanonischen Werte
 * (ändert man ein Beispiel später, greift es überall); nur „custom" trägt eigene.
 */
export function normalizeRewardConfig(c: Partial<RewardConfig> | null | undefined): RewardConfig {
  return rewardsCall(false, "rwNormalize", { c });
}

/** Festgeschriebene Wochen säubern (kommen auch per Abgleich von außen). */
export function normalizeLedger(raw: unknown): RewardLedger | undefined {
  return rewardsCall(false, "rwNormalizeLedger", { raw });
}

/** Zwei Stände zusammenlegen (Abgleich): jede Woche aus beiden, je das Größere. */
export function mergeRewardLedgers(a: RewardLedger | undefined, b: RewardLedger | undefined): RewardLedger | undefined {
  return rewardsCall(false, "rwMerge", { a, b });
}

export function loadRewardConfig(): RewardConfig {
  return rewardsCall(false, "rwLoad", {});
}

/**
 * Lokale Änderung — schreibt + feuert das Event (das der Verteiler zum Broadcast nutzt).
 * Die festgeschriebenen Wochen bleiben dabei immer erhalten: die Einstellungs-
 * Seite reicht nur `enabled`/`preset`/`scheme` weiter.
 */
export function saveRewardConfig(config: RewardConfig): void {
  rewardsCall(true, "rwSave", { config });
}

/**
 * Fern-Einstellung übernehmen — OHNE Re-Broadcast (der Verteiler schützt vor Echo).
 * Schalter und Schema gelten wie gesendet (LWW); die festgeschriebenen Wochen
 * werden mit den eigenen zusammengelegt, damit kein Gerät eine Woche verliert.
 */
export function applyIncomingRewardConfig(value: unknown): void {
  rewardsCall(true, "rwApplyIncoming", { value });
}

let rewardSyncWired = false;
/** Registrierung am gemeinsamen Daten-Verteiler (eigene Geräte, kein Server). */
export function initRewardSync(): void {
  if (rewardSyncWired) return;
  rewardSyncWired = true;
  registerSyncedValue({
    pot: defineValuePot("reward_config"),
    read: () => loadRewardConfig(),
    apply: (value) => applyIncomingRewardConfig(value),
    changeEvents: [REWARD_EVENT],
  });
}

// ── Verwalter-Vorgabe fürs Kind-Konto (Aras 2944q/2944z) ─────────────────────

/**
 * What a guardian sets for a child account: the switch and the scheme — never
 * the frozen weeks. The `ledger` is the child's own history (its own devices
 * settle it); a guardian value replaces only `enabled`/`preset`/`scheme`.
 */
export type GuardianRewardSetting = Pick<RewardConfig, "enabled" | "preset" | "scheme">;

/**
 * Upper bound of the plain JSON a guardian sends (`{enabled,preset,scheme}` is
 * well under 100 characters). The server bounds the sealed envelope
 * (`GUARDIAN_REWARDS_PAYLOAD_MAX` in server.js) — it cannot read this one.
 */
export const GUARDIAN_REWARD_PAYLOAD_MAX = 512;

export function parseGuardianRewardSetting(raw: unknown): GuardianRewardSetting | null {
  // 4456g: strict, the core's (fields, presets, whole numbers in range, 512 characters).
  return rewardsCall<GuardianRewardSetting | null>(false, "rwParseGuardian", { raw });
}

/** The payload form of a guardian reward value (what `applyGuardianSetting('rewards')` reads). */
export function guardianRewardPayload(s: GuardianRewardSetting): string {
  return rewardsCall<string>(false, "rwGuardianPayload", { s });
}

/** The guardian-relevant part of this account's current reward config. */
export function currentGuardianRewardSetting(): GuardianRewardSetting {
  return rewardsCall(false, "rwCurrentGuardian", {});
}

/**
 * Takes a guardian's value on the child device. Goes through
 * {@link saveRewardConfig}: the child's frozen weeks stay as they are, and the
 * change travels to the child's other devices like any own change. Returns
 * whether the effective value changed (only then the child is told).
 */
export function applyGuardianRewardSetting(s: GuardianRewardSetting): boolean {
  return rewardsCall(true, "rwApplyGuardian", { s });
}

// ── Reine Ableitung (testbar, ohne Datum/Identität) ──────────────────────────

/**
 * Erledigungen pro Kalendertag ableiten — ausschließlich die EIGENEN.
 *
 * - Wiederkehrende Aufgaben: `completedDates` (Schlüssel sind reine lokale
 *   `YYYY-MM-DD`-Tage, geschrieben aus dem lokalen `day`) zählen ihre Counter.
 * - Einmalige Aufgaben: erledigt (eigener Status `done`) = 1 am Erledigungstag
 *   (`completedAt`, Rückfall `updatedAt`, Alt-Bestand `dueDate`).
 * - Unter-Aufgaben (`parentTaskId`) zählen NICHT eigenständig — ihre Erledigung
 *   läuft über die Eltern-Aufgabe (Cascade), sonst gäbe ein Antippen mehrere Punkte.
 *
 * `own` = my account's device ids (default: this device + my linked ones).
 */
export function rewardActivityByDay(
  tasks: Task[],
  myDeviceId: string,
  own: Set<string> = ownDeviceIds(),
): Record<string, number> {
  return rewardsCall(false, "rwActivity", { tasks, myDeviceId, own: [...own] });
}

// Wochen-Rechnung über reine Datums-Strings (UTC-parse = zeitzonen-unabhängig,
// weil der Tag bereits ein Kalenderdatum ist — kein Uhrzeit-Anteil verrutscht).

/** Montag (Wochenanfang, ISO) der Woche, in der `day` liegt. */
export function mondayOf(day: string): string {
  return rewardsCall(false, "rwMonday", { day });
}

export interface RewardStats {
  /** Punkte gesamt = Aufgaben-Punkte + Wochen-Bonus. */
  totalPoints: number;
  /** Punkte aus erledigten Aufgaben (Anzahl × POINTS_PER_TASK). */
  taskPoints: number;
  /** Punkte aus erreichten Wochenzielen. */
  bonusPoints: number;
  /** Erledigte Aufgaben insgesamt. */
  totalTasks: number;
  /** Wie viele Wochen das Ziel erreicht haben (inkl. dieser Woche, falls schon geschafft). */
  weeksMet: number;
  /** Aktuelle Wochen-Serie: aufeinanderfolgende erreichte Wochen bis jetzt. */
  weekStreak: number;
  thisWeekActiveDays: number;
  thisWeekGoalDays: number;
  thisWeekMet: boolean;
  /** Erledigungen am heutigen Tag. */
  todayCount: number;
}

/**
 * Punkte, Wochen-Bonus und Serie aus der Tages-Aktivität ableiten.
 * Vollständig deterministisch — `today` als lokaler `YYYY-MM-DD` reingereicht.
 *
 * Mit `ledger` gelten vergangene Wochen wie festgeschrieben (Stand = Maximum
 * aus festgeschrieben und live, Bonus/Ziel aus dem Abschluss); ohne (bzw. für
 * Wochen, die noch nicht festgeschrieben sind) wird live mit `scheme` gerechnet.
 */
export function computeReward(
  activityByDay: Record<string, number>,
  scheme: RewardScheme,
  today: string,
  ledger?: RewardLedger,
): RewardStats {
  return rewardsCall(false, "rwCompute", { activity: activityByDay, scheme, today, ledger });
}

/** One part of what the reward card says under the points: a text of `reward.*` with its numbers. */
export type RewardSaid =
  | { say: "emptyHint" }
  | { say: "weekProgress"; active: number; goal: number }
  | { say: "streak" | "todayCount"; count: number };

/** 4477wy: which of them stand there is the core's, one rule for web and native. */
export function rewardSaid(stats: RewardStats, scheme: RewardScheme): RewardSaid[] {
  return rewardsCall(false, "rwSaid", { stats, scheme });
}

/**
 * Vergangene Wochen festschreiben (rein): jede Woche vor der laufenden, die
 * Aktivität hat, kommt mit dem AKTUELLEN Schema in den Stand, falls sie dort
 * noch fehlt; eine schon festgeschriebene wächst auf den Live-Stand, wenn der
 * größer ist (nachgetragene Erledigung, später eingetroffener Abgleich).
 * Liefert den neuen Stand, oder `null`, wenn sich nichts ändert.
 */
export function settleRewardLedger(
  activityByDay: Record<string, number>,
  scheme: RewardScheme,
  today: string,
  ledger: RewardLedger | undefined,
): RewardLedger | null {
  return rewardsCall(false, "rwSettleLedger", { activity: activityByDay, scheme, today, ledger });
}

/**
 * Den festgeschriebenen Stand dieses Kontos nachziehen (schreibt + synct nur
 * bei Änderung). Aufruf aus der Tagesansicht, wenn sich Aufgaben oder der
 * Tag ändern; bei ausgeschalteter Belohnung passiert nichts.
 */
export function settleRewardWeeks(activityByDay: Record<string, number>, today: string): void {
  rewardsCall(true, "rwSettleWeeks", { activity: activityByDay, today });
}

/** Heutiger lokaler Kalendertag `YYYY-MM-DD`. */
export function todayLocalDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
