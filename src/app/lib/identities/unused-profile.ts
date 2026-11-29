/**
 * 3301 (U5, CEO 3301t): „Brauchst du dieses Profil noch?"
 *
 * Asked 6 months after the profile left its Haus (or was removed from it),
 * and for a profile that was never in a Haus 6 months after its last use —
 * here the last thing that happened to it: made, card changed, last left.
 * Asked ONCE: „Behalten" (`keptAt`) ends it for good. Never deleted
 * automatically — „Löschen" opens the ordinary two-step delete. A hidden
 * profile is not asked while hidden (the question would show it).
 */

import type { IdentityRecord } from './registry';
import { hereText, identityHere, identityPlacesAsk, num } from '@/app/lib/core/identity-places-core';

export const UNUSED_AFTER_MONTHS = 6;

export interface UnusedProfileQuestion {
  identityId: string;
  nickname: string;
  /** The Haus it left, if known — „aus „<Haus>"". */
  place: string | null;
  /** Whole months since it was last used (≥ 6). */
  months: number;
}

/** The moment `months` calendar months after `iso`. */
function addMonths(iso: string, months: number): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return Number.POSITIVE_INFINITY;
  d.setMonth(d.getMonth() + months);
  return d.getTime();
}

function wholeMonthsSince(iso: string, now: number): number {
  const d = new Date(iso);
  let m = 0;
  while (addMonths(d.toISOString(), m + 1) <= now) m++;
  return m;
}

/** A record's stamps as they cross: left, card changed, made — each with `Date.parse` and its due moment. */
function stampsOf(record: IdentityRecord): [string | null, number | string, number | string][] {
  return [record.leftAt, record.cardAt, record.createdAt].map((s) => {
    const t = typeof s === 'string' ? s : null;
    return [t, num(t ? Date.parse(t) : NaN), num(t ? addMonths(t, UNUSED_AFTER_MONTHS) : NaN)];
  });
}

/**
 * When the profile was last used, for the question; null while it is in a
 * Haus. 5456: the rule is card 2's part `identityPlaces` (`lastUse`: the
 * latest readable stamp); the calendar stays here.
 */
export function lastUseOf(record: IdentityRecord, inHaus: boolean): string | null {
  const stamps = stampsOf(record);
  const at = identityPlacesAsk<number | null>('lastUse', { stamps, inHaus });
  return at === null ? null : stamps[at][0];
}

/** The first profile the question is due for, or null (card 2's part `identityPlaces`, `due`). */
export function dueUnusedProfile(now = Date.now()): UnusedProfileQuestion | null {
  const here = identityHere();
  const stamps = here.identities.map(stampsOf);
  const due = identityPlacesAsk<{ record: number; stamp: number; placed: boolean } | null>('due', { here: hereText(here), now: num(now), stamps });
  if (!due) return null;
  const r = here.identities[due.record];
  const since = stamps[due.record][due.stamp][0] as string;
  return { identityId: r.id, nickname: r.nickname, place: due.placed ? r.leftPlace ?? null : null, months: wholeMonthsSince(since, now) };
}
