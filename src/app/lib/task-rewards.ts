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
 */

import type { Task } from "@/app/types";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { ownDeviceIds, ownMemberIndex } from "@/app/lib/tasks";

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
  const ledger = normalizeLedger(c?.ledger);
  return ledger ? { enabled, preset, scheme, ledger } : { enabled, preset, scheme };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function count(n: unknown, hi: number): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(0, Math.floor(n))) : 0;
}

/** Festgeschriebene Wochen säubern (kommen auch per Abgleich von außen). */
export function normalizeLedger(raw: unknown): RewardLedger | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<RewardLedger>;
  const byWeek = new Map<string, RewardWeek>();
  for (const e of Array.isArray(r.weeks) ? r.weeks : []) {
    if (!e || typeof e !== "object" || typeof e.w !== "string" || !DAY_RE.test(e.w)) continue;
    if (mondayOf(e.w) !== e.w) continue;
    const week: RewardWeek = {
      w: e.w,
      tasks: count(e.tasks, 100_000),
      days: count(e.days, 7),
      bonus: count(e.bonus, REWARD_MAX_WEEKLY_BONUS),
      goal: Math.max(1, count(e.goal, 7)),
    };
    const prev = byWeek.get(week.w);
    byWeek.set(week.w, prev ? mergeWeek(prev, week) : week);
  }
  let carry: RewardCarry | undefined;
  const c = r.carry;
  if (c && typeof c === "object" && typeof c.until === "string" && DAY_RE.test(c.until)) {
    carry = {
      until: mondayOf(c.until),
      tasks: count(c.tasks, 10_000_000),
      bonusPoints: count(c.bonusPoints, 10_000_000),
      weeksMet: count(c.weeksMet, 100_000),
    };
  }
  const weeks = Array.from(byWeek.values())
    .filter((e) => !carry || e.w > carry.until)
    .sort((a, b) => (a.w < b.w ? -1 : a.w > b.w ? 1 : 0));
  if (weeks.length === 0 && !carry) return undefined;
  return foldLedger(carry ? { weeks, carry } : { weeks });
}

/**
 * Dieselbe Woche von zwei Geräten: Stand = das Größere (eine Woche wächst nur).
 * Das Schema bleibt das zuerst festgeschriebene — bei Gleichstand das mit dem
 * kleineren Bonus, damit beide Geräte dasselbe Ergebnis haben.
 */
function mergeWeek(a: RewardWeek, b: RewardWeek): RewardWeek {
  const schemeFrom = a.bonus < b.bonus || (a.bonus === b.bonus && a.goal >= b.goal) ? a : b;
  return {
    w: a.w,
    tasks: Math.max(a.tasks, b.tasks),
    days: Math.max(a.days, b.days),
    bonus: schemeFrom.bonus,
    goal: schemeFrom.goal,
  };
}

function weekMetFrozen(e: RewardWeek): boolean {
  return e.bonus > 0 && e.days >= e.goal;
}

/** Älteste Wochen über {@link REWARD_LEDGER_MAX_WEEKS} in die Summe legen. */
function foldLedger(ledger: RewardLedger): RewardLedger {
  const extra = ledger.weeks.length - REWARD_LEDGER_MAX_WEEKS;
  if (extra <= 0) return ledger;
  const folded = ledger.weeks.slice(0, extra);
  const carry: RewardCarry = ledger.carry
    ? { ...ledger.carry }
    : { until: folded[0].w, tasks: 0, bonusPoints: 0, weeksMet: 0 };
  for (const e of folded) {
    carry.tasks += e.tasks;
    if (weekMetFrozen(e)) {
      carry.bonusPoints += e.bonus;
      carry.weeksMet += 1;
    }
    if (e.w > carry.until) carry.until = e.w;
  }
  return { weeks: ledger.weeks.slice(extra), carry };
}

/** Zwei Stände zusammenlegen (Abgleich): jede Woche aus beiden, je das Größere. */
export function mergeRewardLedgers(a: RewardLedger | undefined, b: RewardLedger | undefined): RewardLedger | undefined {
  if (!a) return b;
  if (!b) return a;
  const carry = !a.carry ? b.carry : !b.carry ? a.carry
    : (a.carry.until > b.carry.until || (a.carry.until === b.carry.until && a.carry.tasks >= b.carry.tasks) ? a.carry : b.carry);
  return normalizeLedger({ weeks: [...a.weeks, ...b.weeks], carry });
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

/**
 * Lokale Änderung — schreibt + feuert das Event (das der Verteiler zum Broadcast nutzt).
 * Die festgeschriebenen Wochen bleiben dabei immer erhalten: die Einstellungs-
 * Seite reicht nur `enabled`/`preset`/`scheme` weiter.
 */
export function saveRewardConfig(config: RewardConfig): void {
  const next = normalizeRewardConfig(config);
  const ledger = mergeRewardLedgers(loadRewardConfig().ledger, next.ledger);
  writeConfig(ledger ? { ...next, ledger } : next);
}

/**
 * Fern-Einstellung übernehmen — OHNE Re-Broadcast (der Verteiler schützt vor Echo).
 * Schalter und Schema gelten wie gesendet (LWW); die festgeschriebenen Wochen
 * werden mit den eigenen zusammengelegt, damit kein Gerät eine Woche verliert.
 */
function applyIncomingRewardConfig(value: unknown): void {
  if (!value || typeof value !== "object") return;
  const incoming = normalizeRewardConfig(value as Partial<RewardConfig>);
  const ledger = mergeRewardLedgers(loadRewardConfig().ledger, incoming.ledger);
  writeConfig(ledger ? { ...incoming, ledger } : incoming);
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

const GUARDIAN_REWARD_FIELDS = new Set(["enabled", "preset", "scheme"]);

function isWholeIn(n: unknown, lo: number, hi: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi;
}

/**
 * Reads a guardian's reward value — strictly. `null` = not a value this app
 * understands (the caller answers „not understood", 1979f): not an object, a
 * field it does not know (a `ledger` included — the weeks are never the
 * guardian's), `enabled` not a boolean, an unknown preset, or a custom scheme
 * outside its bounds. Nothing is clamped here: a value the guardian did not
 * mean must not stand as if he had sent it. Named presets take their canonical
 * values whatever scheme came along (like {@link normalizeRewardConfig}).
 */
export function parseGuardianRewardSetting(raw: unknown): GuardianRewardSetting | null {
  let v: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > GUARDIAN_REWARD_PAYLOAD_MAX) return null;
    try { v = JSON.parse(raw); } catch { return null; }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !GUARDIAN_REWARD_FIELDS.has(k))) return null;
  if (typeof o.enabled !== "boolean" || !isPreset(o.preset)) return null;
  if (o.preset !== "custom") {
    if (o.scheme !== undefined && (!o.scheme || typeof o.scheme !== "object")) return null;
    return { enabled: o.enabled, preset: o.preset, scheme: { ...REWARD_PRESETS[o.preset] } };
  }
  const s = o.scheme as Record<string, unknown> | null | undefined;
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  if (!isWholeIn(s.weeklyBonus, 0, REWARD_MAX_WEEKLY_BONUS) || !isWholeIn(s.weeklyGoalDays, 1, 7)) return null;
  return { enabled: o.enabled, preset: "custom", scheme: { weeklyBonus: s.weeklyBonus, weeklyGoalDays: s.weeklyGoalDays } };
}

/** The payload form of a guardian reward value (what `applyGuardianSetting('rewards')` reads). */
export function guardianRewardPayload(s: GuardianRewardSetting): string {
  return JSON.stringify({ enabled: s.enabled, preset: s.preset, scheme: { weeklyBonus: s.scheme.weeklyBonus, weeklyGoalDays: s.scheme.weeklyGoalDays } });
}

/** The guardian-relevant part of this account's current reward config. */
export function currentGuardianRewardSetting(): GuardianRewardSetting {
  const c = loadRewardConfig();
  return { enabled: c.enabled, preset: c.preset, scheme: { ...c.scheme } };
}

/**
 * Takes a guardian's value on the child device. Goes through
 * {@link saveRewardConfig}: the child's frozen weeks stay as they are, and the
 * change travels to the child's other devices like any own change. Returns
 * whether the effective value changed (only then the child is told).
 */
export function applyGuardianRewardSetting(s: GuardianRewardSetting): boolean {
  const prev = currentGuardianRewardSetting();
  const changed = prev.enabled !== s.enabled || prev.preset !== s.preset
    || prev.scheme.weeklyBonus !== s.scheme.weeklyBonus || prev.scheme.weeklyGoalDays !== s.scheme.weeklyGoalDays;
  saveRewardConfig({ enabled: s.enabled, preset: s.preset, scheme: { ...s.scheme } });
  return changed;
}

// ── Reine Ableitung (testbar, ohne Datum/Identität) ──────────────────────────

/** Lokaler Kalendertag `YYYY-MM-DD` eines UTC-Zeitstempels (wie DayView, Bug 174b). */
function localDayFromStamp(stamp: string): string | undefined {
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return undefined;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Eigener Status einer (ggf. geteilten) Aufgabe — wie `effectiveStatus` im DayView.
 * My entry is found account-wide (`ownMemberIndex`, 2944 e5): a task shared to
 * my account carries me under the id it was invited with, which can be my
 * other device — matched by this device's id only, its tick gave no point here.
 */
function myStatus(task: Task, myDeviceId: string, own: Set<string>): string {
  const members = task.invitedMembers;
  if (members && members.length > 0) {
    const i = ownMemberIndex(members, myDeviceId, own);
    return i >= 0 ? members[i].status : "open";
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
 *
 * `own` = my account's device ids (default: this device + my linked ones).
 */
export function rewardActivityByDay(
  tasks: Task[],
  myDeviceId: string,
  own: Set<string> = ownDeviceIds(),
): Record<string, number> {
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
    // Abgesagt (3300c) is out of the day, but nothing was done — no point.
    if (t.cancelledAt) continue;
    if (myStatus(t, myDeviceId, own) === "done") {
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

/** Erledigungen und aktive Tage je Woche (nur Tage bis `today`, nach der Summe). */
function liveWeeks(
  activityByDay: Record<string, number>,
  today: string,
  carryUntil: string | undefined,
): Map<string, { tasks: number; days: number }> {
  // Nur bis heute zählen: eine vorausgestellte Uhr auf einem anderen Gerät kann
  // ein Erledigungsdatum in der Zukunft schreiben — das würde sonst Wochen-Bonus
  // und Serie aufblähen (analog `deriveStreak` im Haus, das Zukunftstage ignoriert).
  const out = new Map<string, { tasks: number; days: number }>();
  for (const [d, n] of Object.entries(activityByDay)) {
    if (!(n > 0) || d > today || !DAY_RE.test(d)) continue;
    const wk = mondayOf(d);
    if (carryUntil && wk <= carryUntil) continue; // steckt schon in der Summe
    const cur = out.get(wk) ?? { tasks: 0, days: 0 };
    cur.tasks += n;
    cur.days += 1; // ein aktiver Tag zählt einmal
    out.set(wk, cur);
  }
  return out;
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
  const thisWeek = mondayOf(today);
  const carry = ledger?.carry && ledger.carry.until < thisWeek ? ledger.carry : undefined;
  const live = liveWeeks(activityByDay, today, carry?.until);
  const frozen = new Map<string, RewardWeek>();
  for (const e of ledger?.weeks ?? []) {
    // Eine „abgeschlossene" laufende oder künftige Woche (Uhr eines anderen
    // Geräts vorgestellt) gilt nicht — die läuft hier noch.
    if (e.w < thisWeek && (!carry || e.w > carry.until)) frozen.set(e.w, e);
  }

  const goal = scheme.weeklyGoalDays;
  const weekOf = (wk: string): { tasks: number; days: number; met: boolean; bonus: number } => {
    const l = live.get(wk) ?? { tasks: 0, days: 0 };
    const f = frozen.get(wk);
    if (f) {
      const days = Math.max(f.days, l.days);
      return { tasks: Math.max(f.tasks, l.tasks), days, met: f.bonus > 0 && days >= f.goal, bonus: f.bonus };
    }
    return { tasks: l.tasks, days: l.days, met: scheme.weeklyBonus > 0 && l.days >= goal, bonus: scheme.weeklyBonus };
  };

  let totalTasks = carry?.tasks ?? 0;
  let bonusPoints = carry?.bonusPoints ?? 0;
  let weeksMet = carry?.weeksMet ?? 0;
  for (const wk of new Set([...live.keys(), ...frozen.keys()])) {
    const w = weekOf(wk);
    totalTasks += w.tasks;
    if (w.met) {
      weeksMet += 1;
      bonusPoints += w.bonus;
    }
  }

  // Serie: aufeinanderfolgende erreichte Wochen bis jetzt. Die laufende Woche
  // bricht die Serie NICHT, wenn ihr Ziel noch nicht erreicht ist (Karenz) —
  // dann zählen wir ab der Vorwoche zurück.
  const current = weekOf(thisWeek);
  let weekStreak = 0;
  let cursor = current.met ? thisWeek : addWeeks(thisWeek, -1);
  // Hart gedeckelt gegen Endlos; an der Summe endet die Serie (Einzelwochen fehlen dort).
  for (let i = 0; i < REWARD_LEDGER_MAX_WEEKS && (!carry || cursor > carry.until) && weekOf(cursor).met; i += 1) {
    weekStreak += 1;
    cursor = addWeeks(cursor, -1);
  }

  return {
    totalPoints: totalTasks * POINTS_PER_TASK + bonusPoints,
    taskPoints: totalTasks * POINTS_PER_TASK,
    bonusPoints,
    totalTasks,
    weeksMet,
    weekStreak,
    thisWeekActiveDays: live.get(thisWeek)?.days ?? 0,
    thisWeekGoalDays: goal,
    thisWeekMet: current.met,
    todayCount: activityByDay[today] ?? 0,
  };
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
  const thisWeek = mondayOf(today);
  const live = liveWeeks(activityByDay, today, ledger?.carry?.until);
  const byWeek = new Map((ledger?.weeks ?? []).map((e) => [e.w, e] as const));
  let changed = false;
  for (const [wk, l] of live) {
    if (wk >= thisWeek) continue;
    const f = byWeek.get(wk);
    if (!f) {
      byWeek.set(wk, { w: wk, tasks: l.tasks, days: l.days, bonus: scheme.weeklyBonus, goal: scheme.weeklyGoalDays });
      changed = true;
    } else if (l.tasks > f.tasks || l.days > f.days) {
      byWeek.set(wk, { ...f, tasks: Math.max(f.tasks, l.tasks), days: Math.max(f.days, l.days) });
      changed = true;
    }
  }
  if (!changed) return null;
  return normalizeLedger({ weeks: Array.from(byWeek.values()), carry: ledger?.carry }) ?? null;
}

/**
 * Den festgeschriebenen Stand dieses Kontos nachziehen (schreibt + synct nur
 * bei Änderung). Aufruf aus der Alltag-Ansicht, wenn sich Aufgaben oder der
 * Tag ändern; bei ausgeschalteter Belohnung passiert nichts.
 */
export function settleRewardWeeks(activityByDay: Record<string, number>, today: string): void {
  const cfg = loadRewardConfig();
  if (!cfg.enabled) return;
  const next = settleRewardLedger(activityByDay, cfg.scheme, today, cfg.ledger);
  if (next) writeConfig({ ...cfg, ledger: next });
}

/** Heutiger lokaler Kalendertag `YYYY-MM-DD`. */
export function todayLocalDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
