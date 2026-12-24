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
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

export const KEY = localKey("aregoland_family_rewards", { travels: "pot", pot: "family_reward" });
/** UI-Aktualisierung nach lokaler ODER empfangener Änderung. */
export const FAMILY_REWARD_EVENT = "aregoland-family-rewards-changed";
/** Sende-Event fürs Fanout an Kind + Mit-Verwalter (Outbox-Hook). */
export const FAMILY_REWARD_SEND_EVENT = "aregoland-send-family-reward";
// 4456bs: one confirmed task is one point — the core's (`rewards` q `points`).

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

// ── The core (card 11, `rewards`, 3893b) ────────────────────────────────────
//
// The ledger's rules run in the core (`core/src/cards/circle/family.rs`, start
// module): the loader, the receive hardening, the union insert, the minting
// and the balance with its day streak. Here stay the change event, the pot,
// the delivery and the local day; my device id, whether a child is mine and a
// child's aliases are handed in.

/** A stored shape the code could not read: the core says no, JavaScript threw. */
function rethrown(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "people-type-error") {
    return new TypeError("A stored family award has a shape the code cannot read");
  }
  return err;
}

function rewardsAsk<T>(question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Circle, { rewards: question });
  } catch (err) {
    throw rethrown(err);
  }
}

function rewardsAct<T>(action: Record<string, unknown>): T {
  try {
    return actCard<T>(CoreCard.Circle, { rewards: action });
  } catch (err) {
    throw rethrown(err);
  }
}

/** UI refresh after a write of the ledger (also one the store refused). */
function told(): void {
  try {
    window.dispatchEvent(new Event(FAMILY_REWARD_EVENT));
  } catch {
    /* kein window (Test) */
  }
}

/**
 * Empfangs-Härtung (wie `sanitizeRewardAwards` im Haus, 6.34f): nur wohlgeformte
 * Einträge dürfen in den Merge — defekte werden verworfen, nicht korrigiert. Die
 * Punktzahl kommt nie vom Draht (immer `FAMILY_REWARD_POINTS` (the core's)), und die
 * Kennung muss an das Kind gebunden sein, dem sie gutschreibt (2943 D10).
 */
export function sanitizeFamilyAward(a: unknown): FamilyRewardAward | null {
  const text = rewardsAsk<string | null>({ q: "sanitize", raw: JSON.stringify(a ?? null) ?? "null" });
  return text === null ? null : (JSON.parse(text) as FamilyRewardAward);
}

/**
 * Union-Insert per id (bei gleicher id gewinnt der neuere `updatedAt`). Idempotent.
 * 2943 D10: der erste Präger und das Kind bleiben stehen, ein Stempel aus der
 * Zukunft wird auf jetzt gezogen. 2943 D14: `false`, wenn der Speicher nicht nahm.
 */
export function upsertFamilyAward(raw: unknown): boolean {
  const r = rewardsAct<{ ok: boolean; told: boolean }>({ op: "upsert", raw: JSON.stringify(raw ?? null) ?? "null" });
  if (r.told) told();
  return r.ok;
}

/** Empfang (Autoritäts-Prüfung liegt beim Aufrufer in use-p2p-handlers). */
export function applyReceivedFamilyReward(raw: unknown): boolean {
  return upsertFamilyAward(raw);
}

export function loadFamilyAwards(): FamilyRewardAward[] {
  return JSON.parse(rewardsAsk<string>({ q: "load" })) as FamilyRewardAward[];
}

// ── Prägen (Verwalter, beim Bestätigen) ──────────────────────────────────────

/**
 * Prägt einen Familien-Punkt, wenn der Verwalter die Freigabe eines KINDES
 * bestätigt. Gate: `childDeviceId` ist ein verknüpftes Kind von mir. Idempotent
 * über die Kennung `<Aufgabe>[:<Vorkommen>]:<Kind>` — ein Reopen→Neu-Bestätigen
 * gibt keinen zweiten Punkt; bei einer wiederkehrenden Aufgabe (11.24) gibt JEDES
 * bestätigte Vorkommen einen eigenen Punkt, und der Tag der Serie ist der
 * Vorkommens-Tag. Liefert den Award (neu ODER bestehend) fürs Rundsenden zurück,
 * sonst `null` (auch bei einem Schreibfehler — dann wird nichts rundgesendet).
 */
export function mintFamilyRewardOnConfirm(
  childDeviceId: string,
  task: Task,
  todayDay: string,
  occDate?: string,
): FamilyRewardAward | null {
  const me = loadIdentity()?.deviceId ?? "";
  const mine = rewardMine(me, childDeviceId ?? "", !!childDeviceId && isMyChild(childDeviceId));
  const r = rewardsAct<{ award: string | null; told: boolean }>({
    op: "mint", child: childDeviceId ?? "", task: JSON.stringify(task ?? null) ?? "null", today: todayDay, occ: occDate ?? null, me, mine,
  });
  if (r.told) told();
  return r.award === null ? null : (JSON.parse(r.award) as FamilyRewardAward);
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

/**
 * Tages-Serie: Länge der lückenlosen Kette, die bis heute oder gestern reicht
 * (ein Tag Karenz), Zukunftstage ignoriert — wie `deriveStreak` im Haus (6.34f).
 */
export function deriveRewardStreak(days: Iterable<string>, today: string): number {
  return rewardsAsk<number>({ q: "streak", days: [...days].map(String), today });
}

export function familyRewardBalance(childDeviceId: string, today: string): FamilyRewardBalance {
  // 1347a: ein Kind, mehrere Geräte-Kennungen.
  const aliases = [...childAliasSet(childDeviceId)];
  return JSON.parse(rewardsAsk<string>({ q: "balance", today, aliases })) as FamilyRewardBalance;
}

export function todayLocalDay(): string {
  const d = new Date();
  return localDayText(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** A local day as `YYYY-MM-DD`. */
export function localDayText(year: number, month: number, day: number): string {
  // 4456bv: the form, whose reward it is and where it goes are the core's (card 11, part `rewards`).
  return rewardsAsk<string>({ q: "day", y: year, m: month, d: day });
}

/** Is a confirmed task's reward mine to mint: an own id, a child id, and the child mine. */
export function rewardMine(me: string, child: string, myChild: boolean): boolean {
  return rewardsAsk<boolean>({ q: "mine", me: String(me ?? ""), child: String(child ?? ""), myChild: !!myChild });
}

/** What {@link familySenderRole} is asked with. */
export interface FamilySenderFacts {
  /** The named sender is the account on the line. */
  line: boolean;
  me: string;
  child: string;
  sender: string;
  isChild: boolean;
  /** The child's device ids, and those of them linked to me. */
  aliases: string[];
  linked: string[];
  /** My own guardians, and the guardians in the child's round. */
  guardians: string[];
  round?: string[];
  /** Those of the ids above proven to be the sender's account. */
  proven: string[];
}

/** The role of a pocket money or reward packet's sender, or the check that held it. */
export type FamilySenderRole = { role: 'child' | 'guardian' } | { role: null; why: 'line' | 'child' | 'guardians' | 'round' };

/** 4477xd: the rule is the core's, one for web and native. */
export function familySenderRole(facts: FamilySenderFacts): FamilySenderRole {
  return rewardsAsk<FamilySenderRole>({ q: "sender", ...facts });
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
  const round = getFamilyRound(childDeviceId)?.guardianIds ?? null;
  const list = rewardTargetList(childDeviceId, round, round === null && isChildAccount(), round === null ? getVerwalter() : []);
  return deliveryFanOut(list, { exclude: me });
}

/** Whom a reward goes to: the child, and the family round's guardians — or, without a round, a child account's own guardians. */
export function rewardTargetList(child: string, round: readonly string[] | null, isChild: boolean, guardians: readonly string[]): string[] {
  return rewardsAsk<string[]>({ q: "targets", child: String(child ?? ""), ...(round === null ? {} : { round: [...round] }), isChild: !!isChild, guardians: [...guardians] });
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
