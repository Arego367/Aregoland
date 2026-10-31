/**
 * The cancel mark of a SHARED task (3300n). Its effect on the task's own
 * fields — a call-off sets `cancelledAt` (one-off) or `cancelledDates[date]`,
 * a lift removes it — is the core's one rule (`tasks.rs`
 * `cancel_mark_applied`): the apply side since 3897b, the merge between own
 * devices since 4100 (`sync.rs`). The key stays here for both callers.
 */

/** The key of a cancel mark: the occurrence date, or `"*"` for a one-off task (3300n). */
export const CANCEL_MARK_ONE_OFF = "*";
