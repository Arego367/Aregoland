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
 */

import type { Task } from "@/app/types";
import { loadTasks } from "@/app/lib/tasks";
import { loadIdentity } from "@/app/auth/identity";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const CONFIG_KEY = localKey("aregoland_reward_config", { travels: "pot", pot: "reward_config" });
/** UI-Aktualisierung UND (lokale) Änderung fürs Sync-Broadcast. */
export const REWARD_EVENT = "aregoland-reward-config-changed";

/** Eine erledigte Aufgabe = 1 Mini-Punkt. Fest, damit die Basis stabil bleibt. */
export const POINTS_PER_TASK = 1;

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
}

/** Die fertigen Beispiele („oben zum Antippen"). Werte kanonisch, nicht gespeichert. */
export const REWARD_PRESETS: Record<Exclude<RewardPreset, "custom">, RewardScheme> = {
  gentle: { weeklyBonus: 5, weeklyGoalDays: 6 },
  push: { weeklyBonus: 20, weeklyGoalDays: 6 },
  pointsOnly: { weeklyBonus: 0, weeklyGoalDays: 6 },
};

export const REWARD_MAX_WEEKLY_BONUS = 500;

export const DEFAULT_REWARD_CONFIG: RewardConfig = {
  enabled: true,
  preset: "gentle",
  scheme: REWARD_PRESETS.gentle,
};

function isPreset(v: unknown): v is RewardPreset {
  return v === "gentle" || v === "push" || v === "pointsOnly" || v === "custom";
}

function clampInt(n: unknown, lo: number, hi: number, fallback: number): number {
  const x = typeof n === "number" && Number.isFinite(n) ? Math.round(n) : fallback;
  return Math.min(hi, Math.max(lo, x));
}

function clampScheme(s: Partial<RewardScheme> | null | undefined): RewardScheme {
  return {
    weeklyBonus: clampInt(s?.weeklyBonus, 0, REWARD_MAX_WEEKLY_BONUS, DEFAULT_REWARD_CONFIG.scheme.weeklyBonus),
    weeklyGoalDays: clampInt(s?.weeklyGoalDays, 1, 7, DEFAULT_REWARD_CONFIG.scheme.weeklyGoalDays),
  };
}

/**
 * Roh-Wert säubern. Benannte Beispiele bekommen IMMER die kanonischen Werte
 * (ändert man ein Beispiel später, greift es überall); nur „custom" trägt eigene.
 */
export function normalizeRewardConfig(c: Partial<RewardConfig> | null | undefined): RewardConfig {
  const preset = isPreset(c?.preset) ? c!.preset : DEFAULT_REWARD_CONFIG.preset;
  const scheme = preset === "custom" ? clampScheme(c?.scheme) : REWARD_PRESETS[preset];
  const enabled = typeof c?.enabled === "boolean" ? c!.enabled : DEFAULT_REWARD_CONFIG.enabled;
  return { enabled, preset, scheme };
}

export function loadRewardConfig(): RewardConfig {
  try {
    const raw = readLocal(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_REWARD_CONFIG, scheme: { ...DEFAULT_REWARD_CONFIG.scheme } };
    return normalizeRewardConfig(JSON.parse(raw) as Partial<RewardConfig>);
  } catch {
    return { ...DEFAULT_REWARD_CONFIG, scheme: { ...DEFAULT_REWARD_CONFIG.scheme } };
  }
}

function writeConfig(cfg: RewardConfig): void {
  writeLocal(CONFIG_KEY, JSON.stringify(cfg));
  try {
    window.dispatchEvent(new Event(REWARD_EVENT));
  } catch {
    /* kein window (Test/SSR) */
  }
}

/** Lokale Änderung — schreibt + feuert das Event (das der Verteiler zum Broadcast nutzt). */
export function saveRewardConfig(config: RewardConfig): void {
  writeConfig(normalizeRewardConfig(config));
}

/** Fern-Einstellung übernehmen — OHNE Re-Broadcast (der Verteiler schützt vor Echo). */
function applyIncomingRewardConfig(value: unknown): void {
  if (!value || typeof value !== "object") return;
  writeConfig(normalizeRewardConfig(value as Partial<RewardConfig>));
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

// ── Reine Ableitung (testbar, ohne Datum/Identität) ──────────────────────────

/** Lokaler Kalendertag `YYYY-MM-DD` eines UTC-Zeitstempels (wie DayView, Bug 174b). */
function localDayFromStamp(stamp: string): string | undefined {
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return undefined;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Eigener Status einer (ggf. geteilten) Aufgabe — wie `effectiveStatus` im DayView. */
function myStatus(task: Task, myDeviceId: string): string {
  const members = task.invitedMembers;
  if (members && members.length > 0) {
    return members.find((m) => m.deviceId === myDeviceId)?.status ?? "open";
  }
  return task.status;
}

/**
 * Erledigungen pro Kalendertag ableiten — ausschließlich die EIGENEN.
 *
 * - Wiederkehrende Aufgaben: `completedDates` (Schlüssel sind reine lokale
 *   `YYYY-MM-DD`-Tage, geschrieben aus dem lokalen `day`) zählen ihre Counter.
 * - Einmalige Aufgaben: erledigt (eigener Status `done`) = 1 am Erledigungstag
 *   (`completedAt`, Rückfall `updatedAt`, Alt-Bestand `dueDate`).
 * - Unter-Aufgaben (`parentTaskId`) zählen NICHT eigenständig — ihre Erledigung
 *   läuft über die Eltern-Aufgabe (Cascade), sonst gäbe ein Antippen mehrere Punkte.
 */
export function rewardActivityByDay(tasks: Task[], myDeviceId: string): Record<string, number> {
  const byDay: Record<string, number> = {};
  const add = (day: string | undefined, n: number) => {
    if (!day || n <= 0) return;
    byDay[day] = (byDay[day] ?? 0) + n;
  };
  for (const t of tasks) {
    if (t.parentTaskId) continue;
    if (t.recurrence) {
      // Geteilte wiederkehrende Aufgaben zählen NICHT: ihr `completedDates` ist
      // ein GETEILTER Tages-Counter (alle Mitglieder erhöhen denselben, und der
      // Inhalts-Merge überschreibt den lokalen mit dem des Urhebers) — er lässt
      // sich pro Person nicht auftrennen, sonst zählten fremde Erledigungen als
      // eigene Punkte. Persönliche wiederkehrende Aufgaben zählen normal;
      // geteilte EINMALIGE zählen korrekt über den eigenen Mitglieds-Status unten.
      if (t.invitedMembers && t.invitedMembers.length > 0) continue;
      const cd = t.completedDates;
      if (cd) for (const [day, count] of Object.entries(cd)) add(day, count);
      continue;
    }
    if (myStatus(t, myDeviceId) === "done") {
      const stamp = t.completedAt ?? t.updatedAt;
      const day = stamp ? localDayFromStamp(stamp) : undefined;
      add(day ?? t.dueDate, 1);
    }
  }
  return byDay;
}

// Wochen-Rechnung über reine Datums-Strings (UTC-parse = zeitzonen-unabhängig,
// weil der Tag bereits ein Kalenderdatum ist — kein Uhrzeit-Anteil verrutscht).
function isoFromUTC(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Montag (Wochenanfang, ISO) der Woche, in der `day` liegt. */
export function mondayOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  const dow = dt.getUTCDay(); // 0 = So .. 6 = Sa
  const backToMonday = dow === 0 ? 6 : dow - 1;
  dt.setUTCDate(dt.getUTCDate() - backToMonday);
  return isoFromUTC(dt);
}

function addWeeks(monday: string, weeks: number): string {
  const [y, m, d] = monday.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + weeks * 7);
  return isoFromUTC(dt);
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
 * Punkte, Wochen-Bonus und Serie rein aus der Tages-Aktivität ableiten.
 * Vollständig deterministisch — `today` als lokaler `YYYY-MM-DD` reingereicht.
 */
export function computeReward(
  activityByDay: Record<string, number>,
  scheme: RewardScheme,
  today: string,
): RewardStats {
  // Nur bis heute zählen: eine vorausgestellte Uhr auf einem anderen Gerät kann
  // ein Erledigungsdatum in der Zukunft schreiben — das würde sonst Wochen-Bonus
  // und Serie aufblähen (analog `deriveStreak` im Haus, das Zukunftstage ignoriert).
  const days = Object.keys(activityByDay).filter((d) => (activityByDay[d] ?? 0) > 0 && d <= today);

  let totalTasks = 0;
  for (const d of days) totalTasks += activityByDay[d];

  // Aktive Tage je Woche sammeln.
  const activeDaysByWeek: Record<string, number> = {};
  for (const d of days) {
    const wk = mondayOf(d);
    activeDaysByWeek[wk] = (activeDaysByWeek[wk] ?? 0) + 1; // ein aktiver Tag zählt einmal
  }

  const goal = scheme.weeklyGoalDays;
  const bonusEnabled = scheme.weeklyBonus > 0;
  const weekMet = (wk: string) => bonusEnabled && (activeDaysByWeek[wk] ?? 0) >= goal;

  let weeksMet = 0;
  for (const wk of Object.keys(activeDaysByWeek)) if (weekMet(wk)) weeksMet += 1;

  // Serie: aufeinanderfolgende erreichte Wochen bis jetzt. Die laufende Woche
  // bricht die Serie NICHT, wenn ihr Ziel noch nicht erreicht ist (Karenz) —
  // dann zählen wir ab der Vorwoche zurück.
  const thisWeek = mondayOf(today);
  let weekStreak = 0;
  if (bonusEnabled) {
    let cursor = weekMet(thisWeek) ? thisWeek : addWeeks(thisWeek, -1);
    // Untergrenze: bis zur frühesten aktiven Woche, hart gedeckelt gegen Endlos.
    for (let i = 0; i < 520 && weekMet(cursor); i += 1) {
      weekStreak += 1;
      cursor = addWeeks(cursor, -1);
    }
  }

  const thisWeekActiveDays = activeDaysByWeek[thisWeek] ?? 0;
  const taskPoints = totalTasks * POINTS_PER_TASK;
  const bonusPoints = weeksMet * scheme.weeklyBonus;

  return {
    totalPoints: taskPoints + bonusPoints,
    taskPoints,
    bonusPoints,
    totalTasks,
    weeksMet,
    weekStreak,
    thisWeekActiveDays,
    thisWeekGoalDays: goal,
    thisWeekMet: weekMet(thisWeek),
    todayCount: activityByDay[today] ?? 0,
  };
}

/** Heutiger lokaler Kalendertag `YYYY-MM-DD`. */
export function todayLocalDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Bequemer Voll-Weg für die UI: lädt Aufgaben + Identität + rechnet. */
export function getRewardStats(config?: RewardConfig): RewardStats {
  const cfg = config ?? loadRewardConfig();
  const myId = loadIdentity()?.deviceId ?? "";
  const activity = rewardActivityByDay(loadTasks(), myId);
  return computeReward(activity, cfg.scheme, todayLocalDay());
}
