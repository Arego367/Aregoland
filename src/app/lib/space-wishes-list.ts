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

/*
 * 4016e: the views run on the core (`core/src/cards/house/wishes_views.rs`,
 * card 6 6.141 part 9e, start module). A sort, a filter, a page and the
 * similar wishes answer positions, so the screen keeps its own objects. The
 * search's folding stays here and is asked by the core (`foldText`,
 * `searchWords`): it needs Unicode normalisation, which the core does not hold.
 */

import { houseRoles, houseText as HT, type HouseSyncRules } from "@/app/lib/core/house-core";
import type { WishStatus, WishVerdict, WishHide, WishVote } from "@/app/lib/space-wishes";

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

/** The search's folding: German lower case, decomposed, accents dropped, „ß" as „ss". */
function fold(s: string): string {
  return s.toLocaleLowerCase("de").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss");
}

/** The words of a text the search compares: letters and digits, at least {@link WISH_SEARCH_MIN_LETTERS}. */
function words(s: string): string[] {
  return fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= WISH_SEARCH_MIN_LETTERS);
}

const searchRules: HouseSyncRules = { foldText: (s: string) => fold(s), searchWords: (s: string) => words(s) };

const pick = <T>(list: readonly T[], positions: number[]): T[] => positions.map((i) => list[i]);

/** Every wish of the house with its sub-points, comments, counts, my vote, status and hide. */
export function buildWishViews(spaceId: string, meId: string | null): WishView[] {
  return houseRoles<WishView[]>('buildWishViews', { spaceId: HT(spaceId), meId: HT(meId) });
}

export function wishVoteTotal(c: WishCounts): number {
  return houseRoles<number>('wishVoteTotal', { c: HT(c) });
}

/** „Umstritten“: the smaller of Ja and Nein. */
export function disputedScore(c: WishCounts): number {
  return houseRoles<number>('disputedScore', { c: HT(c) });
}

export function sortWishes<T extends WishView>(list: readonly T[], sort: WishSort): T[] {
  return pick(list, houseRoles<number[]>('sortWishes', { list: HT(list), sort: HT(sort) }));
}

export function isActiveWish(v: WishItemView): boolean {
  return houseRoles<boolean>('isActiveWish', { v: HT(v) });
}

export function filterWishes<T extends WishView>(list: readonly T[], showRejected: boolean): T[] {
  return pick(list, houseRoles<number[]>('filterWishes', { list: HT(list), showRejected: HT(showRejected) }));
}

export function wishPage<T>(list: readonly T[], pages: number): T[] {
  return list.slice(0, houseRoles<number>('wishPage', { length: HT(list.length), pages: HT(pages) }));
}

/** „Gibt es das schon?“: the wishes whose text holds most of the typed words. */
export function similarWishes<T extends WishView>(list: readonly T[], typed: string, limit = 5): T[] {
  return pick(list, houseRoles<number[]>('similarWishes', { list: HT(list), typed: HT(typed), limit: HT(limit) }, searchRules));
}
