/**
 * The round rules of a group window (card 11 11.2) — which shared entries a
 * group shows and how many rows they get. Pure; `KreisScreen` feeds them its
 * snapshot, the test-device scenario `circle.group-round` made-up ids.
 */

/**
 * 3382aq: an entry belongs to a round when ALL its people are in it — the
 * entries hang on people, not on a group id, and „any of them" showed a task
 * for A, B and C also in a group of only A and B. My own devices are not in
 * the round (11.2) and do not count either way; an entry of only mine belongs
 * to no group.
 */
export function inRound(ids: readonly string[], round: ReadonlySet<string>, mine: ReadonlySet<string>): boolean {
  const others = ids.filter((id) => !mine.has(id));
  return others.length > 0 && others.every((id) => round.has(id));
}

/**
 * Two rows per area, the rest behind „+N weitere". 3336: „Weitere" opens the
 * calendar, where an appointment set only for the others (5.66) does not
 * stand — it keeps its own row here and is not counted in „more"; `moreDate`
 * is the day of the first hidden entry that IS counted.
 */
export function splitRoundRows<T extends { date: string; onlyHere?: boolean }>(
  sorted: readonly T[],
): { items: T[]; more: number; moreDate?: string } {
  const rest = sorted.slice(2);
  const more = rest.filter((e) => !e.onlyHere);
  return { items: [...sorted.slice(0, 2), ...rest.filter((e) => e.onlyHere)], more: more.length, moreDate: more[0]?.date };
}

/**
 * 4220r: a group task is done when its people are done — each invited one
 * has a status of their own (5.41). `task.status` is only MY view: the owner
 * who gave the task to Mia alone kept seeing it open after Mia ticked it.
 * Viewers do not count; without invited people my own status stands.
 */
export function circleTaskDone(task: { status?: string; invitedMembers?: ReadonlyArray<{ status?: string }> }): boolean {
  const members = task.invitedMembers ?? [];
  if (!members.length) return task.status === "done";
  return members.every((m) => m.status === "done");
}
