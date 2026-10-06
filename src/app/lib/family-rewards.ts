/**
 * Familien-Belohnung (11.24) — der Verwalter prägt einen Punkt, wenn er eine dem
 * Kind ZUGEWIESENE Freigabe-Aufgabe (5.60, `requiresApproval`) BESTÄTIGT.
 *
 * Aras' Modell (809h): „ich gebe die Aufgaben, das Kind erledigt, ich bestätige,
 * dann sehen wir die Tabelle gemeinsam auf allen Geräten." Die Bestätigung klärt
 * die Zuordnung sauber: kein Kind-Selbst-Punkt, ein Verwalter-Klick zählt nicht
 * als Kind-Punkt. Selbst gebaute Kind-Aufgaben werden nie bestätigt → landen nie
 * im Familien-Ledger → bleiben privat.
 *
 * Der Punkt ist ein append-only Ledger-Eintrag (`{id, childDeviceId, points, day,
 * awardedBy}`) — genau das verlustfreie Muster des reparierten Haus-Ledgers
 * (6.34f) und des Taschengeld-Kassenbuchs: Union-Merge per `id`, reihenfolge-
 * unabhängig, idempotent, „Punkte reisen beim Abgleich mit" (kein 796-Fehler).
 *
 * Transport (kein Server): der Verwalter verteilt jeden Award verschlüsselt an
 * das Kind + die Mit-Verwalter (`family_reward`-Paket, Taschengeld-Weg) und über
 * den Geräte-Verteiler an die eigenen Geräte (`registerJsonArrayPot`). Alle im
 * Kreis sehen dieselbe Tabelle.
 */

import type { Task } from "@/app/types";
import { definePot, registerJsonArrayPot } from "@/app/lib/sync-engine";
import { deliveryFanOut } from "@/app/lib/delivery-targets";
import { getFamilyRound } from "@/app/lib/family-round";
import { getVerwalter, loadIdentity } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { isMyChild } from "@/app/lib/guardian-children";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export const KEY = localKey("aregoland_family_rewards", { travels: "pot", pot: "family_reward" });
/** UI-Aktualisierung nach lokaler ODER empfangener Änderung. */
export const FAMILY_REWARD_EVENT = "aregoland-family-rewards-changed";
/** Sende-Event fürs Fanout an Kind + Mit-Verwalter (Outbox-Hook). */
export const FAMILY_REWARD_SEND_EVENT = "aregoland-send-family-reward";
/** Ein bestätigter Auftrag = 1 Familien-Punkt (fest, wie die Alltag-Mini-Punkte). */
export const FAMILY_REWARD_POINTS = 1;

export interface FamilyRewardAward {
  /** Deterministisch = die Aufgaben-Id (einmalige Aufgabe → eindeutig, dedupliziert). */
  id: string;
  /** Wessen Punkt (das Kind, das die Aufgabe erledigt hat). */
  childDeviceId: string;
  points: number;
  /** Bestätigungstag `YYYY-MM-DD`. */
  day: string;
  /** Verwalter-Gerät, das bestätigt/geprägt hat (Herkunft + Autorität). */
  awardedBy: string;
  /** Anzeige-Titel der Aufgabe (für die Tabelle). */
  taskTitle?: string;
  updatedAt: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function readAll(): FamilyRewardAward[] {
  try {
    const raw = JSON.parse(readLocal(KEY) ?? "[]");
    return Array.isArray(raw) ? (raw as FamilyRewardAward[]) : [];
  } catch {
    return [];
  }
}

/** 2943 D14: says whether the write landed — a failed write is no new award. */
function writeAll(list: FamilyRewardAward[]): boolean {
  let ok = false;
  try {
    // Bewusst UNGEDECKELT (wie der Haus-Ledger 6.34f): Punkte dürfen nie
    // schrumpfen. Familien-Punkte fallen nur bei bestätigten Aufgaben an (paar
    // je Woche) — der Ledger bleibt winzig (~120 B je Award).
    ok = writeLocal(KEY, JSON.stringify(list));
  } catch {
    /* Quota — praktisch nie relevant. */
  }
  try {
    window.dispatchEvent(new Event(FAMILY_REWARD_EVENT));
  } catch {
    /* kein window (Test) */
  }
  return ok;
}

/**
 * Empfangs-Härtung (wie `sanitizeRewardAwards` im Haus, 6.34f): nur wohlgeformte
 * Einträge dürfen in den Merge — defekte werden verworfen, nicht korrigiert.
 */
export function sanitizeFamilyAward(a: unknown): FamilyRewardAward | null {
  if (!a || typeof a !== "object") return null;
  const o = a as Partial<FamilyRewardAward>;
  const id = typeof o.id === "string" ? o.id : "";
  const childDeviceId = typeof o.childDeviceId === "string" ? o.childDeviceId : "";
  const awardedBy = typeof o.awardedBy === "string" ? o.awardedBy : "";
  const day = typeof o.day === "string" && DAY_RE.test(o.day) ? o.day : "";
  // `points` wird NICHT vom Draht übernommen: ein Familien-Punkt ist immer
  // FAMILY_REWARD_POINTS. Der Draht-Wert dient nur als Gültigkeits-Signal
  // (>0), damit ein manipulierter Client keinen Riesen-Wert einschleusen kann
  // (Härtung an der Vertrauensgrenze) — pro bestätigter Aufgabe genau 1 Punkt.
  const pointsValid = typeof o.points === "number" && Number.isFinite(o.points) && o.points > 0;
  if (!id || !childDeviceId || !awardedBy || !day || !pointsValid) return null;
  // 2943 D10: the id is minted as `<task>[:<occurrence>]:<child>` — an award
  // whose id is not bound to the child it credits is somebody else's award.
  if (!id.endsWith(`:${childDeviceId}`)) return null;
  return {
    id,
    childDeviceId,
    points: FAMILY_REWARD_POINTS,
    day,
    awardedBy,
    taskTitle: typeof o.taskTitle === "string" ? o.taskTitle.slice(0, 200) : undefined,
    updatedAt: typeof o.updatedAt === "string" && o.updatedAt ? o.updatedAt : new Date().toISOString(),
  };
}

/** Union-Insert per id (bei gleicher id gewinnt der neuere `updatedAt`). Idempotent. */
export function upsertFamilyAward(raw: unknown): boolean {
  const a = sanitizeFamilyAward(raw);
  if (!a) return false;
  // 2943 D10: a stamp from the future is clamped to now — otherwise it would
  // win every later update of this award for as long as the clock lags behind.
  const now = Date.now();
  if (!(Date.parse(a.updatedAt) <= now + AWARD_FUTURE_SLACK_MS)) a.updatedAt = new Date(now).toISOString();
  const list = readAll();
  const i = list.findIndex((x) => x.id === a.id);
  if (i < 0) {
    list.push(a);
    return writeAll(list);
  }
  // 2943 D10: first write wins the awarder and the child — a co-guardian
  // does not rewrite another guardian's award.
  if (list[i].awardedBy !== a.awardedBy || list[i].childDeviceId !== a.childDeviceId) return false;
  if (Date.parse(list[i].updatedAt || "") >= Date.parse(a.updatedAt || "")) return false;
  list[i] = a;
  return writeAll(list);
}

const AWARD_FUTURE_SLACK_MS = 5 * 60 * 1000;

/** Empfang (Autoritäts-Prüfung liegt beim Aufrufer in use-p2p-handlers). */
export function applyReceivedFamilyReward(raw: unknown): boolean {
  return upsertFamilyAward(raw);
}

export function loadFamilyAwards(): FamilyRewardAward[] {
  return readAll()
    .map(sanitizeFamilyAward)
    .filter((a): a is FamilyRewardAward => a !== null);
}

// ── Prägen (Verwalter, beim Bestätigen) ──────────────────────────────────────

/**
 * Prägt einen Familien-Punkt, wenn der Verwalter die Freigabe eines KINDES
 * bestätigt. Gate: `childDeviceId` ist ein verknüpftes Kind von mir. Idempotent
 * über die Aufgaben-`id` — ein Reopen→Neu-Bestätigen gibt keinen zweiten Punkt.
 * Liefert den Award (neu ODER bestehend) fürs Rundsenden zurück, sonst `null`.
 */
export function mintFamilyRewardOnConfirm(
  childDeviceId: string,
  task: Task,
  todayDay: string,
  occDate?: string,
): FamilyRewardAward | null {
  const me = loadIdentity()?.deviceId ?? "";
  if (!me || !childDeviceId) return null;
  // Nur verknüpfte Kinder sammeln Familien-Punkte (kein Punkt für einen Erwachsenen-Peer).
  if (!isMyChild(childDeviceId)) return null;
  if (!task.id) return null;
  // Id per Aufgabe (+ Vorkommen) UND Kind: derselbe (Vorkommens-)Auftrag zweimal
  // bestätigt = ein Punkt (idempotent). Bei einer wiederkehrenden Aufgabe (11.24)
  // gibt JEDES bestätigte Vorkommen einen EIGENEN Punkt (`occDate` im Schlüssel).
  // Nach Neu-Zuweisung an ein ANDERES Kind bekommt dieses seinen eigenen Punkt.
  const id = occDate ? `${task.id}:${occDate}:${childDeviceId}` : `${task.id}:${childDeviceId}`;
  const existing = readAll().find((x) => x.id === id);
  if (existing) return existing; // schon geprägt → nur erneut senden, nicht doppelt zählen
  const award: FamilyRewardAward = {
    id,
    childDeviceId,
    points: FAMILY_REWARD_POINTS,
    // Der Tag der SERIE ist der Vorkommens-Tag (die Chore „für Montag"), nicht der
    // Bestätigungstag — so zählt die Wochen-Serie die Chore-Tage korrekt.
    day: occDate ?? todayDay,
    awardedBy: me,
    taskTitle: (task.title || "").slice(0, 200) || undefined,
    updatedAt: new Date().toISOString(),
  };
  if (!upsertFamilyAward(award)) return null; // Schreibfehler → nichts rundsenden
  return award;
}

// ── Ableitung (Tabelle) ──────────────────────────────────────────────────────

export interface FamilyRewardBalance {
  points: number;
  count: number;
  /** Aufeinanderfolgende Tage mit mindestens einem bestätigten Punkt (bis heute/gestern). */
  streak: number;
  lastDay?: string;
  /** Awards des Kindes, neueste zuerst. */
  awards: FamilyRewardAward[];
}

function prevDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Tages-Serie: Länge der lückenlosen Kette, die bis heute oder gestern reicht
 * (ein Tag Karenz), Zukunftstage ignoriert — wie `deriveStreak` im Haus (6.34f).
 */
export function deriveRewardStreak(days: Iterable<string>, today: string): number {
  const set = new Set<string>();
  for (const d of days) if (DAY_RE.test(d) && d <= today) set.add(d);
  if (set.size === 0) return 0;
  let cursor = set.has(today) ? today : prevDay(today);
  // Ist gestern der jüngste aktive Tag nicht dabei, ist die Serie gebrochen.
  if (!set.has(cursor)) return 0;
  let streak = 0;
  for (let i = 0; i < 3660 && set.has(cursor); i += 1) {
    streak += 1;
    cursor = prevDay(cursor);
  }
  return streak;
}

export function familyRewardBalance(childDeviceId: string, today: string): FamilyRewardBalance {
  const aliases = childAliasSet(childDeviceId); // 1347a: ein Kind, mehrere Geräte-Kennungen
  const awards = loadFamilyAwards()
    .filter((a) => aliases.has(a.childDeviceId))
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)); // neueste zuerst
  let points = 0;
  const days: string[] = [];
  for (const a of awards) {
    points += a.points;
    days.push(a.day);
  }
  return {
    points,
    count: awards.length,
    streak: deriveRewardStreak(days, today),
    lastDay: awards[0]?.day,
    awards,
  };
}

export function todayLocalDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ── Transport (kein Server) ──────────────────────────────────────────────────

let wired = false;
/** Eigene Geräte: der Ledger reist über den Daten-Verteiler (Union per id). */
export function initFamilyRewardSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<FamilyRewardAward>({
    pot: definePot<FamilyRewardAward>("family_reward"),
    storageKey: KEY,
    idOf: (a) => a.id,
    updatedAtOf: (a) => a.updatedAt,
    changeEvents: [FAMILY_REWARD_EVENT],
    accept: (a) => sanitizeFamilyAward(a) !== null,
  });
}

/**
 * Sende-Ziele: die Geräte des Kindes + die der Mit-Verwalter, ohne mich.
 *
 * 1561: über die Empfänger-Tür ({@link delivery-targets}) statt über den vollen
 * Personen-Index. Das war die Stelle, an der der Tester den Befund GEMESSEN hat
 * (1561, Vorlauf 1501d): ein Kontakt des Kindes, der die echte Verwalter-Liste
 * bloß weiterreicht, stand danach in den Zielen der Taschengeld-Runde — es war
 * kein Können nötig, nur die Bytes weiterschicken, die er ohnehin bekommen
 * hatte. Kind und Verwalter selbst bleiben Anker und fallen nie weg.
 */
export function familyRewardTargets(childDeviceId: string): string[] {
  const me = loadIdentity()?.deviceId ?? "";
  // Auf dem Verwalter-Gerät liefert die vom Kind gesendete Runde die Mit-Verwalter;
  // ist man selbst das Kind, die eigenen Verwalter.
  const guardianIds = getFamilyRound(childDeviceId)?.guardianIds ?? (isChildAccount() ? getVerwalter() : []);
  return deliveryFanOut([childDeviceId, ...guardianIds], { exclude: me });
}

/** Award an Kind + Mit-Verwalter rundsenden (Outbox-Hook fächert auf). */
export function announceFamilyReward(award: FamilyRewardAward): void {
  const targetDeviceIds = familyRewardTargets(award.childDeviceId);
  if (targetDeviceIds.length === 0) return;
  try {
    window.dispatchEvent(new CustomEvent(FAMILY_REWARD_SEND_EVENT, { detail: { award, targetDeviceIds } }));
  } catch {
    /* kein window */
  }
}
