import { clearTombstone, exportTombstones } from '@/app/lib/device-sync-tombstones';

/**
 * 5341b: the deletion notes live 180 days (`transport/sync/tombstones.rs`),
 * and only the delivery pots have a count cap. The test loop makes and
 * deletes a vault card, a password entry, a calendar label and a recipe every
 * round, and each delete leaves a note: on kind2 (Linux, WebKit's 5 MiB store
 * counts two bytes a character) about 1,100 notes per pot filled the store
 * until cooking, booking, absence, vault and diary refused their writes
 * (5339, 5347, 5348).
 *
 * So in the test loop a note of these pots lives one day, not 180. A day is
 * long enough for every own device of a test role to take the deletion; what
 * a scenario deleted cannot come back to it afterwards. Only these pots (the
 * scenarios' own), only while the test loop runs — the store bundle never
 * runs it, and a real person's notes are never touched.
 */
export const SCENARIO_NOTE_POTS: readonly string[] = ['vault_card', 'password_entry', 'cal_label', 'recipe'];

/** How long a scenario pot's note stays in the test loop. */
export const SCENARIO_NOTE_KEEP_MS = 24 * 60 * 60 * 1000;

/** At most once in this time — the test loop calls it after every scenario. */
const TIDY_EVERY_MS = 10 * 60 * 1000;
let lastTidyAt = 0;

/**
 * Drops the scenario pots' notes older than {@link SCENARIO_NOTE_KEEP_MS}.
 * Returns how many went (0 when it ran within the last ten minutes).
 */
export function tidyTestNotes(now: number = Date.now()): number {
  if (now - lastTidyAt < TIDY_EVERY_MS) return 0;
  lastTidyAt = now;
  const cutoff = now - SCENARIO_NOTE_KEEP_MS;
  let gone = 0;
  try {
    const bundle = exportTombstones([...SCENARIO_NOTE_POTS]);
    for (const [pot, set] of Object.entries(bundle)) {
      for (const [id, at] of Object.entries(set)) {
        if (!(at < cutoff)) continue;
        clearTombstone(pot, id);
        gone++;
      }
    }
  } catch {
    // The core not ready yet: the next scenario tries again.
    lastTidyAt = 0;
  }
  return gone;
}

/** Only for checks: forget when it last ran. */
export function resetTestNoteTidy(): void {
  lastTidyAt = 0;
}
