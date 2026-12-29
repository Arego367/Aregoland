/** The wishes for Aregoland as our server answers them (signaling-server/public-wishes.js, 7240) — shared by the app and aregoland.de/wishes. */
import type { WishStatus, WishVote } from "@/app/lib/space-wishes";

export interface VoteCounts { ja: number; egal: number; nein: number }

/** One of Aras' designs to pick from; `id` is its picture. */
export interface WishDesign { id: string; name: string; votes: number }

export interface PublicWish {
  id: string;
  /** Its public address, aregoland.de/wishes/<nr>; null until it is released. */
  nr: number | null;
  /** „pick“: designs to pick from. */
  kind: "wish" | "pick";
  title: string;
  text: string;
  state: WishStatus;
  answer: string;
  released: boolean;
  points: number;
  comments: number;
  votes?: VoteCounts;
  pictures?: string[];
  designs?: WishDesign[];
  /** Only for somebody with an account: the own vote (or the picked design), own text, something new. */
  mine?: string | null;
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

export type PublicWishSort = "neu" | "stimmen" | "umstritten";
export const PUBLIC_WISH_SORTS: readonly PublicWishSort[] = ["neu", "stimmen", "umstritten"];
