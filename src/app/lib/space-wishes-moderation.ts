/**
 * Aregoland — what the moderation of the house's Wünsche reads (2702w;
 * card 6.135): the reports queue, a person's points, and the preview of what
 * a decision results in. Derived from the records, never stored.
 *
 * The preview is the sentence Aras asked to see BEFORE pressing (2702h):
 * „dann 4 Punkte → Sperre 7 Tage bis 13.10.“ — computed from the house's own
 * rules (`readWishRules`), so a house that changed its ladder sees its own.
 */

import {
  activeWishLock, readWishRecords, readWishRules,
  type WishDecision, type WishLock, type WishReport,
} from "@/app/lib/space-wishes";
import { banSuggested, lockDaysFor, pointsFor, type WishOffence } from "@/app/lib/space-wishes-rules";

export interface WishPointEntry {
  targetId: string;
  offence: WishOffence;
  points: number;
  decidedAt: string;
  expiresAt: string;
}

/** A person's points that count at `now`: violations, not taken back, not expired. */
export function personWishPoints(spaceId: string, personId: string, now = Date.now()): { total: number; entries: WishPointEntry[] } {
  const entries = readWishRecords<WishDecision>("decision", spaceId)
    .filter((d) => d.personId === personId && d.outcome === "violation" && !d.revoked
      && !!d.expiresAt && Date.parse(d.expiresAt) > now)
    .map((d) => ({ targetId: d.targetId, offence: d.offence, points: d.points, decidedAt: d.decidedAt, expiresAt: d.expiresAt as string }))
    .sort((a, b) => a.decidedAt.localeCompare(b.decidedAt));
  return { total: entries.reduce((n, e) => n + e.points, 0), entries };
}

export interface WishDecisionPreview {
  /** Points counting now. */
  current: number;
  /** What „Verstoß“ adds under the house rules. */
  add: number;
  total: number;
  /** Lock days the ladder gives at `total` (0 = notice only). */
  lockDays: number;
  /** End of that lock, from `now`; null without a lock. */
  until: string | null;
  /** „Hausverbot erwägen“ at `total`. */
  banSuggest: boolean;
}

/** What „Verstoß“ for this offence would result in for this person, before it is pressed. */
export function previewWishDecision(spaceId: string, personId: string, offence: WishOffence, now = Date.now()): WishDecisionPreview {
  const rules = readWishRules(spaceId);
  const current = personWishPoints(spaceId, personId, now).total;
  const add = pointsFor(offence, rules);
  const total = current + add;
  const lockDays = lockDaysFor(total, rules);
  return {
    current, add, total, lockDays,
    until: lockDays > 0 ? new Date(now + lockDays * 86_400_000).toISOString() : null,
    banSuggest: banSuggested(total, rules),
  };
}

export interface WishReportGroup {
  targetId: string;
  targetKind: WishReport["targetKind"];
  /** How often it was reported (distinct reporters). */
  count: number;
  /** The offences named, most named first. */
  offences: WishOffence[];
  firstAt: string;
  /** The decision on it, if any. */
  decision: WishDecision | null;
  /** Open = reported after the last decision, or never decided. */
  open: boolean;
}

/** The reports queue: one entry per reported item, open ones first, then oldest first. */
export function wishReportQueue(spaceId: string): WishReportGroup[] {
  const decisions = new Map(readWishRecords<WishDecision>("decision", spaceId).map((d) => [d.targetId, d]));
  const byTarget = new Map<string, WishReport[]>();
  for (const r of readWishRecords<WishReport>("report", spaceId)) {
    byTarget.set(r.targetId, [...(byTarget.get(r.targetId) ?? []), r]);
  }
  const out: WishReportGroup[] = [];
  for (const [targetId, reports] of byTarget) {
    const decision = decisions.get(targetId) ?? null;
    const tally = new Map<WishOffence, number>();
    for (const r of reports) tally.set(r.offence, (tally.get(r.offence) ?? 0) + 1);
    const latest = reports.reduce((m, r) => (r.createdAt > m ? r.createdAt : m), "");
    out.push({
      targetId,
      targetKind: reports[0].targetKind,
      count: new Set(reports.map((r) => r.reporterId)).size,
      offences: [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([o]) => o),
      firstAt: reports.reduce((m, r) => (r.createdAt < m ? r.createdAt : m), reports[0].createdAt),
      decision,
      open: !decision || latest > decision.decidedAt,
    });
  }
  return out.sort((a, b) => Number(b.open) - Number(a.open) || a.firstAt.localeCompare(b.firstAt));
}

export interface WishSanctionPerson {
  personId: string;
  points: number;
  entries: WishPointEntry[];
  /** The running lock's end, or null. */
  lockedUntil: string | null;
}

/**
 * The „Sperren" view: everyone with counting points or a running lock, the
 * locked first, then by points.
 */
export function wishSanctionPeople(spaceId: string, now = Date.now()): WishSanctionPerson[] {
  const ids = new Set<string>();
  for (const d of readWishRecords<WishDecision>("decision", spaceId)) ids.add(d.personId);
  for (const l of readWishRecords<WishLock>("lock", spaceId)) ids.add(l.personId);
  const out: WishSanctionPerson[] = [];
  for (const personId of ids) {
    const { total, entries } = personWishPoints(spaceId, personId, now);
    const lock = activeWishLock(spaceId, personId, now);
    if (total === 0 && !lock) continue;
    out.push({ personId, points: total, entries, lockedUntil: lock?.until ?? null });
  }
  return out.sort((a, b) => Number(!!b.lockedUntil) - Number(!!a.lockedUntil) || b.points - a.points);
}

/** The lock days the house's ladder suggests for a person now (at least 1, for a lock given by hand). */
export function suggestedLockDays(spaceId: string, personId: string, now = Date.now()): number {
  return Math.max(1, lockDaysFor(personWishPoints(spaceId, personId, now).total, readWishRules(spaceId)));
}
