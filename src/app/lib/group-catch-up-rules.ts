// 5987d: the catch-up rules (5192) — which items a member owes a newcomer
// who asks for what the group already holds. `pickCatchUp` hands the items as
// they stand to the core (their author, audience and deleted mark);
// `catchUpReach` judges my moments, appointments and lists of the group: the
// asker among the members, whom else an item must reach to count as the whole
// group's, which ones are gone (removed, shielded or past, withdrawn, only
// seen), and how the newcomer joins one. Whose account a device is stays the
// web's to answer (card 4: `mine`, `proven`); the rules are the core's (card
// 11 part `round`, `core/src/cards/circle/round.rs`).
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/** What the catch-up needs of an item: its author, its audience, whether it is gone. */
export interface CatchUpItem {
  audience?: readonly string[] | null;
  deleted?: boolean;
}

/**
 * The items one member owes a newcomer: made for the whole group (no audience,
 * card 11.13), not deleted, and made by this member (`mine(author)`). The web
 * answers which authors are this member's account.
 */
export function pickCatchUp<T extends CatchUpItem>(items: readonly T[], authorOf: (item: T) => string | undefined, mine: (author: string) => boolean): T[] {
  const authors = items.map((it) => authorOf(it));
  const own = [...new Set(authors.filter((a): a is string => typeof a === "string" && mine(a)))];
  const picked = queryCard<number[]>(CoreCard.Circle, {
    round: { q: "catchUpOwed", items: items.map((it, i) => ({ author: authors[i], audience: it.audience, deleted: it.deleted })), mine: own },
  });
  return picked.map((i) => items[i]);
}

export type CatchUpKind = "moment" | "event" | "list";
/** How the newcomer joins a picked item: added to a moment's recipients, nothing (reached already), as a viewer, an invitee or a list member. */
export type CatchUpJoin = "add" | "none" | "viewer" | "invitee" | "member";
/** One of my moments, appointments or lists as the reach reads it. */
export interface ReachItem {
  author?: string;
  /** The device ids it reaches: recipients; invitees and viewers; list members and viewers. */
  reached: readonly string[];
  viewers: number;
  removed?: unknown;
  shielded?: unknown;
  rrule?: unknown;
  date?: unknown;
  endDate?: unknown;
  revoked?: unknown;
  viewer?: unknown;
}
/** The asker's position among the members (or none) and the items to send with how it joins each. */
export interface CatchUpReach { asker: number | null; picks: Array<{ i: number; join: CatchUpJoin }> }

export function catchUpReach(kind: CatchUpKind, a: { members: readonly string[]; askerId: string; today: string; items: readonly ReachItem[]; mine: (id: string) => boolean; proven: (x: string, y: string) => boolean }): CatchUpReach {
  // The account facts (card 4) for every device the question names.
  const ids = [...new Set([...a.members, a.askerId, ...a.items.flatMap((it) => [...it.reached, ...(typeof it.author === "string" ? [it.author] : [])])])];
  const proven: Array<[string, string]> = [];
  for (const x of ids) for (const y of ids) if (x !== y && a.proven(x, y)) proven.push([x, y]);
  const r = queryCard<CatchUpReach>(CoreCard.Circle, {
    round: {
      q: "catchUpReach", kind, members: a.members, askerId: a.askerId, today: a.today,
      mine: ids.filter((id) => a.mine(id)), proven,
      items: a.items.map((it) => ({ author: it.author, reached: it.reached, viewers: it.viewers, removed: it.removed, shielded: it.shielded, rrule: it.rrule, date: it.date, endDate: it.endDate, revoked: it.revoked, viewer: it.viewer })),
    },
  });
  return { asker: r.asker, picks: r.picks.map((p) => ({ i: p.i, join: p.join })) };
}
