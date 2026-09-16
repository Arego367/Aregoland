/**
 * What the restore button says after a run (1754).
 *
 * The button used to know two answers: everything broke, or done. Every run in
 * between — the user got an older stand, or nothing of one area — showed green
 * done (P16). This turns a {@link CloudRestoreResult} into the answer the screen
 * shows, without React, so the decision can be measured on its own.
 *
 * TWO LIMITS THIS FILE KEEPS:
 *   • The criterion is the run, not a list of reasons: the package side comes
 *     from `shortfall`, which the engine fills where it happens. Neither the
 *     reason texts in `unusedCandidates` nor the error texts in `failed` decide
 *     anything here.
 *   • No name from the cloud reaches the screen. A category name is whatever
 *     precedes the first dot of an object's file name, chosen by whoever put the
 *     object there. It is mapped to one of our own areas; anything else becomes
 *     `unknown`. Error texts carry whole storage keys and are never shown.
 */

import type { CloudRestoreResult, CloudRestoreShortfallCause } from '@/app/lib/cloud-backup-engine';
import { CLOUD_BACKUP_TILES, tileOfCategory, type CloudBackupTileId } from '@/app/lib/cloud-backup-scope';

/** One of our own areas, or `unknown` for a category this app does not know. */
export type CloudRestoreArea = CloudBackupTileId | 'unknown';

/** What the user can do about it — one sentence each on the screen. */
export type CloudRestoreHint = 'unknown' | 'olderApp' | 'storageFull' | 'notUsable' | 'olderThanBefore';

export interface CloudRestoreAnswer {
  /** `failed`: nothing came back and something broke. `partial`: see `lines`. */
  kind: 'failed' | 'complete' | 'partial';
  /** One line per area that did not come back complete, in tile order, `unknown` last. */
  lines: { area: CloudRestoreArea; got: 'nothing' | 'earlier' }[];
  hints: CloudRestoreHint[];
  /** Something was written — the app only shows it after a reload. */
  reload: boolean;
}

/** The account anchor package is not part of any tile's categories; it belongs to "Mein Konto". */
const ACCOUNT_PACKAGE = 'account';

const HINT_OF_CAUSE: Record<CloudRestoreShortfallCause, CloudRestoreHint> = {
  unknown_category: 'unknown',
  unsealed: 'olderApp',
  storage_full: 'storageFull',
  not_usable: 'notUsable',
  older_than_before: 'olderThanBefore',
};

const HINT_ORDER: CloudRestoreHint[] = ['unknown', 'olderApp', 'storageFull', 'notUsable', 'olderThanBefore'];

function areaOf(category: string): CloudRestoreArea {
  if (category === ACCOUNT_PACKAGE) return 'account';
  return tileOfCategory(category)?.id ?? 'unknown';
}

export function cloudRestoreAnswer(res: CloudRestoreResult): CloudRestoreAnswer {
  const cameBack = res.restored.length + res.binary.restored;
  const reload = cameBack > 0;
  // Nothing came back and something broke: the general failure (identity,
  // cloud access, pairing, CORS) — unless the run knows a more specific cause
  // the user can act on. A wrong cause is worse than a general one, so only a
  // cause set at its place in the engine lifts it out of here.
  const specific = res.shortfall.some((s) => s.causes.some((c) => c !== 'not_usable'));
  if (!res.ran || (cameBack === 0 && res.failed.length > 0 && !specific)) {
    return { kind: 'failed', lines: [], hints: [], reload: false };
  }

  const got = new Map<CloudRestoreArea, 'nothing' | 'earlier'>();
  const hints = new Set<CloudRestoreHint>();
  const note = (area: CloudRestoreArea, what: 'nothing' | 'earlier') => {
    if (got.get(area) !== 'nothing') got.set(area, what);
  };

  for (const s of res.shortfall) {
    // Packages carry the bare category, elements `<category>/<item>`.
    const slash = s.category.indexOf('/');
    note(areaOf(slash < 0 ? s.category : s.category.slice(0, slash)), s.got);
    for (const cause of s.causes) hints.add(HINT_OF_CAUSE[cause]);
  }

  // Every failure of packages and elements already stands in `shortfall` under
  // its exact name. What is left over in `failed` (an unreadable local version
  // stamp) is still something that did not come back — counted, never guessed.
  const packageCategories = new Set(res.shortfall.map((s) => s.category));
  for (const f of res.failed) {
    if (packageCategories.has(f.category)) continue;
    const slash = f.category.indexOf('/');
    note(areaOf(slash < 0 ? f.category : f.category.slice(0, slash)), 'nothing');
    hints.add('notUsable');
  }

  if (got.size === 0) return { kind: 'complete', lines: [], hints: [], reload };

  const order: CloudRestoreArea[] = [...CLOUD_BACKUP_TILES.map((tile) => tile.id), 'unknown'];
  return {
    kind: 'partial',
    lines: order.filter((area) => got.has(area)).map((area) => ({ area, got: got.get(area)! })),
    hints: HINT_ORDER.filter((hint) => hints.has(hint)),
    reload,
  };
}
