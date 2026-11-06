/**
 * Aregoland — what the moderation of the house's Wünsche reads (2702w;
 * card 6.135): the reports queue, a person's points, and the preview of what
 * a decision results in. Derived from the records, never stored.
 *
 * The preview is the sentence Aras asked to see BEFORE pressing (2702h):
 * „dann 4 Punkte → Sperre 7 Tage bis 13.10.“ — computed from the house's own
 * rules (`readWishRules`), so a house that changed its ladder sees its own.
 */

/*
 * 4016e: the moderation lists run on the core (`core/src/cards/house/wishes_views.rs`,
 * card 6 6.141 part 9e, start module).
 */

import { houseRoles, houseText as HT } from "@/app/lib/core/house-core";
import type { WishDecision, WishReport } from "@/app/lib/space-wishes";
import type { WishOffence } from "@/app/lib/space-wishes-rules";

export interface WishPointEntry {
  targetId: string;
  offence: WishOffence;
  points: number;
  decidedAt: string;
  expiresAt: string;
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

export interface WishSanctionPerson {
  personId: string;
  points: number;
  entries: WishPointEntry[];
  /** The running lock's end, or null. */
  lockedUntil: string | null;
}

/** A person's points counting now: violations not taken back, before their expiry; oldest first. */
export function personWishPoints(spaceId: string, personId: string, now = Date.now()): { total: number; entries: WishPointEntry[] } {
  return houseRoles('personWishPoints', { spaceId: HT(spaceId), personId: HT(personId), now: HT(now) });
}

/** What „Verstoß“ would do under the house rules: points, the ladder's lock and its end, the ban suggestion. */
export function previewWishDecision(spaceId: string, personId: string, offence: WishOffence, now = Date.now()): WishDecisionPreview {
  return houseRoles('previewWishDecision', { spaceId: HT(spaceId), personId: HT(personId), offence: HT(offence), now: HT(now) });
}

/** The reported items: open ones first, oldest first. */
export function wishReportQueue(spaceId: string): WishReportGroup[] {
  return houseRoles('wishReportQueue', { spaceId: HT(spaceId) });
}

/** The people with points or a running lock: locked first, most points first. */
export function wishSanctionPeople(spaceId: string, now = Date.now()): WishSanctionPerson[] {
  return houseRoles('wishSanctionPeople', { spaceId: HT(spaceId), now: HT(now) });
}

/** The lock the ladder gives at the person's points now — at least one day. */
export function suggestedLockDays(spaceId: string, personId: string, now = Date.now()): number {
  return houseRoles('suggestedLockDays', { spaceId: HT(spaceId), personId: HT(personId), now: HT(now) });
}
