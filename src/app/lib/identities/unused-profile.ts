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

import { listBindings, listIdentities, type IdentityRecord } from './registry';
import { HAUS_KIND } from './haus-identity';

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

/** When the profile was last used, for the question; null while it is in a Haus. */
export function lastUseOf(record: IdentityRecord, inHaus: boolean): string | null {
  if (inHaus) return null;
  const stamps = [record.leftAt, record.cardAt, record.createdAt].filter((s): s is string => !!s && !Number.isNaN(Date.parse(s)));
  if (!stamps.length) return null;
  return stamps.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
}

/** The first profile the question is due for, or null. */
export function dueUnusedProfile(now = Date.now()): UnusedProfileQuestion | null {
  const inHaus = new Set(listBindings().filter((b) => b.kind === HAUS_KIND).map((b) => b.identityId));
  for (const r of listIdentities()) {
    if (r.hidden || r.keptAt) continue;
    const since = lastUseOf(r, inHaus.has(r.id));
    if (!since || addMonths(since, UNUSED_AFTER_MONTHS) > now) continue;
    return { identityId: r.id, nickname: r.nickname, place: r.leftAt ? r.leftPlace ?? null : null, months: wholeMonthsSince(since, now) };
  }
  return null;
}
