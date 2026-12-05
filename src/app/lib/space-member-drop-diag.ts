/**
 * 5933: which incoming house sync took a member off this device's roster.
 *
 * A member leaves or is removed only by a device that may remove members
 * (founder, admin, `removeMembers`, 6.138/6.99); everyone else learns it from
 * the roster that device sends — a tombstone that travels on through every
 * member's later syncs. When a member vanished on a plain member's device
 * while no founder or admin device seemed to be up (4011aw, card 6 P61), no
 * line said which sender had brought the removal. Now the `sync` probe says it
 * for every member a received roster drops: the member, the authenticated
 * sender, the sender's place in the house as this device knew it before the
 * merge, and the way (`gossip` = the version-gate bypass that takes every
 * member's roster, `full` = a newer house state). Ids shortened, no names.
 */

import { logDiag, shortId } from '@/app/lib/diagnostics';

interface RosterRow {
  deviceId?: string;
  role?: string;
  roles?: readonly string[];
  memberDevices?: { devices?: readonly ({ deviceId?: string } | null | undefined)[] } | null;
}

function rowHolds(row: RosterRow, deviceId: string): boolean {
  if (row.deviceId === deviceId) return true;
  return (row.memberDevices?.devices ?? []).some((d) => d?.deviceId === deviceId);
}

/** The sender's place by the roster before the merge: founder, a role, or `none`. */
function senderPlace(before: readonly RosterRow[], founderId: string | undefined, sender: string): string {
  if (!sender) return 'unknown';
  const row = before.find((m) => !!m && rowHolds(m, sender));
  if (founderId && (sender === founderId || (row && row.deviceId === founderId))) return 'founder';
  if (!row) return 'none';
  const roles = Array.isArray(row.roles) && row.roles.length ? row.roles : [row.role ?? 'guest'];
  return roles.join('+');
}

/** One `house member dropped` line per member of `before` missing from `after`. */
export function noteMembersDropped(
  spaceId: string,
  before: readonly RosterRow[] | undefined,
  after: readonly RosterRow[] | undefined,
  founderId: string | undefined,
  sender: string | undefined,
  way: 'gossip' | 'full',
): void {
  try {
    const kept = new Set((after ?? []).map((m) => m?.deviceId).filter((id): id is string => typeof id === 'string'));
    const list = before ?? [];
    const by = senderPlace(list, founderId, sender ?? '');
    for (const m of list) {
      if (!m || typeof m.deviceId !== 'string' || kept.has(m.deviceId)) continue;
      logDiag('sync', 'house member dropped', `space=${shortId(spaceId)} member=${shortId(m.deviceId)} from=${shortId(sender || '-')} by=${by} way=${way}`);
    }
  } catch { /* a probe line never breaks the sync */ }
}
