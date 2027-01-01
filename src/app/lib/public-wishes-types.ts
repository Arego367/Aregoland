/** The wishes for Aregoland as our server answers them (signaling-server/public-wishes.js, 7240) — shared by the app and aregoland.de/wishes. */
import type { WishStatus, WishVote } from "@/app/lib/space-wishes";

export interface VoteCounts { ja: number; egal: number; nein: number }

/** One of Aras' designs to pick from; `id` is its picture. */
export interface WishDesign { id: string; name: string; votes: number }

export interface PublicWish {
  id: string;
  /** Its public address, aregoland.de/wishes/<nr>; null until it is released. */
  nr: number | null;
  title: string;
  text: string;
  state: WishStatus;
  answer: string;
  released: boolean;
  points: number;
  comments: number;
  votes?: VoteCounts;
  pictures?: string[];
  /** Only once Aras has shown them (6985u). */
  designs?: WishDesign[];
  /** The design that is being built, or was: from then on nobody picks. */
  built?: string | null;
  /** Only for somebody with an account: the own vote, the picked design, own text, something new. */
  mine?: WishVote | null;
  picked?: string | null;
  own?: boolean;
  fresh?: boolean;
}

export interface PublicWishPoint { id: string; text: string; votes: VoteCounts; mine?: WishVote | null; own?: boolean }

/** `to`: the comment it stands under. */
export interface PublicWishComment { id: string; to: string | null; text: string; own?: boolean; fresh?: boolean }

export interface PublicWishDetail extends PublicWish {
  point_list: PublicWishPoint[];
  comment_list: PublicWishComment[];
  bell?: boolean;
}

/** Its designs wait to be picked from. */
export const picking = (w: PublicWish): boolean => !!w.designs?.length && !w.built;

export type PublicWishSort = "neu" | "stimmen" | "umstritten";
export const PUBLIC_WISH_SORTS: readonly PublicWishSort[] = ["neu", "stimmen", "umstritten"];
