import { readLocal, writeLocal } from '@/app/lib/local-store';
import { getDeathPending, pendingSpacePurges, SPACE_DEATHS_KEY } from '@/app/lib/space-death';
import { DELETED_SPACES_KEY } from '@/app/lib/space-purge';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { isTestHouseName } from '@/app/lib/testmode/test-text';

/**
 * 4860: the death book has no cap (card 6.87), and the loop closes a test
 * house every round, about 1.5 KB of proof each: a long-running device filled
 * its 5 MiB store and refused every write. So a scenario forgets the death of
 * a TEST house it closed itself — only once nothing more hangs on it: no
 * member still owed the death, no server teardown still owed, the house gone
 * from the list and on the re-creation guard (`aregoland_deleted_spaces`),
 * which then is what refuses a late sync. The chain of the house does not
 * (a first sync of an unknown house is checked against nothing but the two
 * guards), so the guard must stand before the death goes. Real houses are
 * never touched: test mode only, and only a test house name closed here.
 * Returns how many records went.
 */
export function tidyTestDeaths(): number {
  const raw = readLocal(SPACE_DEATHS_KEY);
  if (!raw) return 0;
  let book: Record<string, unknown>;
  try { book = JSON.parse(raw) as Record<string, unknown>; } catch { return 0; }
  if (!book || typeof book !== 'object' || Array.isArray(book)) return 0;
  let guard: unknown;
  try { guard = JSON.parse(readLocal(DELETED_SPACES_KEY) ?? '[]'); } catch { return 0; }
  const cleared = new Set(Array.isArray(guard) ? guard.filter((x): x is string => typeof x === 'string') : []);
  const listed = new Set(loadSpaces().map((s) => s.id));
  const purges = new Set(pendingSpacePurges());
  let gone = 0;
  for (const [id, rec] of Object.entries(book)) {
    const r = rec as { closedName?: unknown; closedHere?: unknown } | null;
    if (!r || typeof r !== 'object' || r.closedHere !== true) continue;
    if (typeof r.closedName !== 'string' || !isTestHouseName(r.closedName)) continue;
    if (!cleared.has(id) || listed.has(id) || purges.has(id)) continue;
    if (getDeathPending(id).length) continue;
    delete book[id];
    gone++;
  }
  if (!gone) return 0;
  return writeLocal(SPACE_DEATHS_KEY, JSON.stringify(book)) ? gone : 0;
}
