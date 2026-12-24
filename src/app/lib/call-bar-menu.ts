/**
 * 6864: which buttons of the house and group call's bar go behind its menu when
 * one row cannot hold them all. Only as many as needed; microphone, camera,
 * sound output and hang up always stay.
 */
export type CallBarKey = 'switch' | 'share' | 'questions' | 'add';

/** First to go stands first. While the own screen is shared, its stop button goes last. */
const LEAVE: readonly CallBarKey[] = ['add', 'questions', 'share', 'switch'];
const LEAVE_SHARING: readonly CallBarKey[] = ['add', 'questions', 'switch', 'share'];

/**
 * `present` = the movable buttons this call has, `fixed` = how many others
 * stand in the row, `slots` = how many buttons one row holds.
 */
export function callBarMenuKeys(present: ReadonlySet<CallBarKey>, fixed: number, slots: number, sharing: boolean): Set<CallBarKey> {
  const away = new Set<CallBarKey>();
  if (fixed + present.size <= slots) return away;
  for (const key of sharing ? LEAVE_SHARING : LEAVE) {
    // The menu's own button takes one place.
    if (fixed + present.size - away.size + 1 <= slots) break;
    if (present.has(key)) away.add(key);
  }
  return away;
}
