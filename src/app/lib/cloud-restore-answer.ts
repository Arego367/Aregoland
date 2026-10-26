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

import type { CloudRestoreResult } from '@/app/lib/cloud-backup-engine';
import type { CloudBackupTileId } from '@/app/lib/cloud-backup-scope';
import { queryCard, CoreCard } from '@/app/lib/core/app-core';

// 3835ap: the rule is the core's (`core/src/cards/cloud/restore_answer.rs`,
// card 10 10.44) — the areas, the hints and their order stand there. Asked
// after a run, which waited for the core.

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

export function cloudRestoreAnswer(res: CloudRestoreResult): CloudRestoreAnswer {
  return JSON.parse(queryCard<string>(CoreCard.Cloud, { restoreAnswer: { q: 'answer', run: JSON.stringify(res) } })) as CloudRestoreAnswer;
}
