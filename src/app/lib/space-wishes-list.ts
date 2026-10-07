/**
 * Aregoland — what the Wünsche area shows, derived from the records in
 * `space-wishes.ts` (2702, protocol 2702ac; card 6.135).
 *
 * NOTHING HERE IS STORED OR SENT. Counts, status, „hidden“, the sorts, the
 * paging and the „Gibt es das schon?“ search are read from the records every
 * time — a second, stored copy of a count would be a second truth that drifts
 * from the ballots.
 *
 * No AI anywhere (Aras 2702b): the search is plain text matching.
 */

import {
  ballotVote, readWishRecords,
  type WishBallot, type WishComment, type WishEntry, type WishHide, type WishPoint,
  type WishStatus, type WishVerdict, type WishVote,
} from "@/app/lib/space-wishes";

export interface WishCounts {
  ja: number;
  egal: number;
  nein: number;
}

export interface WishItemView {
  id: string;
  text: string;
  authorId: string;
  createdAt: string;
  counts: WishCounts;
  /** The own vote, if any. */
  mine: WishVote | null;
  status: WishStatus;
  /** The house's answer, if there is one. */
  verdict: WishVerdict | null;
  /** Hidden by a moderator: the reason stands in place of the text. */
  hidden: WishHide | null;
}

export interface WishCommentView {
  id: string;
  text: string;
  authorId: string;
  createdAt: string;
  hidden: WishHide | null;
}

export interface WishView extends WishItemView {
  category: string;
  points: WishItemView[];
  comments: WishCommentView[];
}

export type WishSort = "neu" | "stimmen" | "kategorie" | "umstritten";

/** How many wishes a page shows — 10 first, the next 10 on scroll (2702e). */
export const WISH_PAGE_SIZE = 10;

/** From how many letters the „Gibt es das schon?“ search starts (2702h). */
export const WISH_SEARCH_MIN_LETTERS = 3;

function countsFor(itemId: string, ballots: readonly WishBallot[]): WishCounts {
  let ja = 0;
  let egal = 0;
  let nein = 0;
  for (const b of ballots) {
    const v = ballotVote(b, itemId);
    if (v === "ja") ja++;
    else if (v === "egal") egal++;
    else if (v === "nein") nein++;
  }
  return { ja, egal, nein };
}

/**
 * Every wish of a house with its sub-points, comments, counts, answer and
 * hidden state. `meId` is the own member id (for `mine`); unsorted.
 */
export function buildWishViews(spaceId: string, meId: string | null): WishView[] {
  const wishes = readWishRecords<WishEntry>("wish", spaceId);
  const points = readWishRecords<WishPoint>("point", spaceId);
  const comments = readWishRecords<WishComment>("comment", spaceId);
  const ballots = readWishRecords<WishBallot>("ballot", spaceId);
  const verdicts = new Map(readWishRecords<WishVerdict>("verdict", spaceId).map((v) => [v.itemId, v]));
  const hides = new Map(readWishRecords<WishHide>("hide", spaceId).filter((h) => h.hidden).map((h) => [h.targetId, h]));
  const own = meId ? ballots.find((b) => b.voterId === meId) ?? null : null;

  const item = (id: string, text: string, authorId: string, createdAt: string): WishItemView => {
    const verdict = verdicts.get(id) ?? null;
    return {
      id, text, authorId, createdAt,
      counts: countsFor(id, ballots),
      mine: ballotVote(own, id),
      status: verdict?.status ?? "neu",
      verdict,
      hidden: hides.get(id) ?? null,
    };
  };

  const byTime = (a: { createdAt: string }, b: { createdAt: string }) => a.createdAt.localeCompare(b.createdAt);
  return wishes.map((w) => ({
    ...item(w.id, w.text, w.authorId, w.createdAt),
    category: w.category,
    points: points.filter((p) => p.wishId === w.id).sort(byTime).map((p) => item(p.id, p.text, p.authorId, p.createdAt)),
    comments: comments.filter((c) => c.wishId === w.id).sort(byTime)
      .map((c) => ({ id: c.id, text: c.text, authorId: c.authorId, createdAt: c.createdAt, hidden: hides.get(c.id) ?? null })),
  }));
}

/** „Umstritten“: the smaller of the two counts — 31/29 beats 84/6 (2702h). „Egal“ does not count here (2702di). */
/** Every vote on an item: Ja + Egal + Nein („nach Stimmen“, 2702di). */
export function wishVoteTotal(c: WishCounts): number {
  return c.ja + c.egal + c.nein;
}

export function disputedScore(c: WishCounts): number {
  return Math.min(c.ja, c.nein);
}

/**
 * Sort a list (a new array). Ties fall back to the newest first, so the order
 * never depends on the order of the store.
 *  - neu:        newest first
 *  - stimmen:    most votes (Ja + Egal + Nein) first
 *  - kategorie:  by category name, inside it newest first
 *  - umstritten: the larger of the smaller counts first, then most Ja + Nein (Egal stays out)
 */
export function sortWishes<T extends WishView>(list: readonly T[], sort: WishSort): T[] {
  const newest = (a: T, b: T) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  const total = (v: T) => wishVoteTotal(v.counts);
  const yesNo = (v: T) => v.counts.ja + v.counts.nein;
  const cmp: Record<WishSort, (a: T, b: T) => number> = {
    neu: newest,
    stimmen: (a, b) => total(b) - total(a) || newest(a, b),
    kategorie: (a, b) => a.category.localeCompare(b.category, "de") || newest(a, b),
    umstritten: (a, b) => disputedScore(b.counts) - disputedScore(a.counts) || yesNo(b) - yesNo(a) || newest(a, b),
  };
  return [...list].sort(cmp[sort]);
}

/** „Active“ = everything except Abgelehnt (Gebaut stays in the list, 2702h). */
export function isActiveWish(v: WishItemView): boolean {
  return v.status !== "abgelehnt";
}

/** The list as shown: active only unless „Abgelehnte zeigen“ is on. */
export function filterWishes<T extends WishView>(list: readonly T[], showRejected: boolean): T[] {
  return showRejected ? [...list] : list.filter(isActiveWish);
}

/** The first `pages` pages of a list (page 1 = the first 10). */
export function wishPage<T>(list: readonly T[], pages: number): T[] {
  return list.slice(0, Math.max(1, Math.floor(pages)) * WISH_PAGE_SIZE);
}

function fold(s: string): string {
  return s.toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");
}

function words(s: string): string[] {
  return fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= WISH_SEARCH_MIN_LETTERS);
}

/**
 * „Gibt es das schon?“ — wishes whose text contains the words typed so far.
 * Starts at {@link WISH_SEARCH_MIN_LETTERS} letters; a wish matches with every
 * word that appears in it, more matching words rank higher, then more votes.
 * Hidden wishes are not offered (nobody can vote on what they cannot read).
 */
export function similarWishes<T extends WishView>(list: readonly T[], typed: string, limit = 5): T[] {
  const q = words(typed);
  if (q.length === 0) return [];
  const scored: { v: T; score: number }[] = [];
  for (const v of list) {
    if (v.hidden) continue;
    const text = fold(v.text);
    const score = q.filter((w) => text.includes(w)).length;
    if (score > 0) scored.push({ v, score });
  }
  scored.sort((a, b) => b.score - a.score
    || wishVoteTotal(b.v.counts) - wishVoteTotal(a.v.counts)
    || b.v.createdAt.localeCompare(a.v.createdAt));
  return scored.slice(0, limit).map((s) => s.v);
}
