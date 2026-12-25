/**
 * The round rules of a group window (card 11 11.2) — which shared entries a
 * group shows and how many rows they get. `KreisScreen` feeds them its
 * snapshot, the test-device scenario `family.group-round` made-up ids.
 *
 * 4456b: the rules run in the core (card 11, part `round`,
 * `core/src/cards/circle/round.rs`, start module); this file hands in and
 * keeps the web's own items (the core answers positions).
 */
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

function roundAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Circle, { round: question });
}

/**
 * 3382aq: an entry belongs to a round when ALL its people are in it — the
 * entries hang on people, not on a group id. My own devices are not in the
 * round (11.2) and do not count either way; an entry of only mine belongs
 * to no group.
 */
export function inRound(ids: readonly string[], round: ReadonlySet<string>, mine: ReadonlySet<string>): boolean {
  return roundAsk<boolean>({ q: "inRound", ids: [...ids], round: [...round], mine: [...mine] });
}

/**
 * Two rows per area, the rest behind „+N weitere". 3336: an appointment set
 * only for the others (5.66) keeps its own row here and is not counted in
 * „more"; `moreDate` is the day of the first hidden entry that IS counted.
 */
export function splitRoundRows<T extends { date: string; onlyHere?: boolean }>(
  sorted: readonly T[],
): { items: T[]; more: number; moreDate?: string } {
  const r = roundAsk<{ items: number[]; more: number; moreAt: number | null }>({ q: "split", onlyHere: sorted.map((e) => !!e.onlyHere) });
  return { items: r.items.map((i) => sorted[i]), more: r.more, moreDate: r.moreAt === null ? undefined : sorted[r.moreAt].date };
}

/**
 * 4220r: a group task is done when its people are done — each invited one
 * has a status of their own (5.41). Viewers do not count; without invited
 * people my own status stands, and where one of them is enough the task's
 * (6659l).
 */
export function circleTaskDone(task: { status?: string; oneEnough?: boolean; invitedMembers?: ReadonlyArray<{ status?: string }> }): boolean {
  const text = (s: unknown): string | null => (typeof s === "string" ? s : null);
  return roundAsk<boolean>({ q: "taskDone", status: text(task.status), members: (task.oneEnough ? [] : task.invitedMembers ?? []).map((m) => text(m.status)) });
}
