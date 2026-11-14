/**
 * 4887c: how often the „olm frame unreadable" line may stand in the
 * connection trail. 4703s sampled it by count (first three, then every
 * twentieth) — a peer that streams chunks on a session we lack sends some
 * twenty frames a second, and on 13.11.2026 that alone wrote ~360 lines in
 * two minutes (×7260 on Emma's phone) and pushed every other connection line
 * out of the 240-entry trail. Now by time: the first three in full, then at
 * most one line per UNREADABLE_LOG_EVERY_MS, carrying the running count.
 */
export const UNREADABLE_LOG_EVERY_MS = 30_000;

export interface UnreadableLogState {
  /** frames that did not open on this line */
  count?: number;
  /** when the last line about them went to the trail */
  loggedAt?: number;
}

/** Counts one unreadable frame; true if this one is to be written. */
export function unreadableLogDue(st: UnreadableLogState, now: number): boolean {
  const n = (st.count = (st.count ?? 0) + 1);
  if (n <= 3 || st.loggedAt === undefined || now - st.loggedAt >= UNREADABLE_LOG_EVERY_MS) {
    st.loggedAt = now;
    return true;
  }
  return false;
}
