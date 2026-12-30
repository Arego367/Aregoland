/**
 * The house list's two rules, asked of the core (4478a, card 6 6.18 and 6.125,
 * `core/src/cards/house/house_list.rs`): what the list shows in which order,
 * and which state a tile names. The native app asks the same two.
 */
import { houseRoles, houseText } from "@/app/lib/core/house-core";
import { spaceRefText } from "@/app/lib/spaces-domain";
import type { PendingHouse } from "@/app/lib/pending-houses";
import type { ClosingSpace } from "@/app/lib/space-death";

export type HouseSort = "activity" | "name" | "tags" | "joined";

/** A row by its kind and its place in the list handed in. */
export type HouseListRow = ["house" | "waiting" | "closing", number];

/** `since` = when I joined (else when the house was made), for the sorting „joined". */
export function houseListRows(args: {
  houses: readonly { name: string; tags?: readonly string[]; since?: string }[];
  waiting: readonly PendingHouse[];
  closing: readonly ClosingSpace[];
  search: string;
  tag: string | null;
  sort: HouseSort;
}): HouseListRow[] {
  return houseRoles<HouseListRow[]>("houseListRows", {
    houses: houseText(args.houses.map(({ name, tags, since }) => ({ name, tags, since }))),
    waiting: houseText(args.waiting.map((p) => ({ name: p.space.name, startedAt: p.startedAt }))),
    closing: houseText(args.closing.map((c) => ({ name: c.name, listIndex: c.listIndex }))),
    search: houseText(args.search),
    tag: houseText(args.tag),
    sort: houseText(args.sort),
  });
}

export type HouseTileState = "dead" | "founderGone" | "awaitingFounder" | "anchorForeign" | "anchorPending";

/** `founder` = this device is one of the founder's (`isFounderDevice`). */
export function houseTileState(space: { id: string }, myDeviceId: string | undefined, founder: boolean): HouseTileState | null {
  return houseRoles<HouseTileState | null>("houseTileState", {
    spaceId: houseText(space.id),
    space: spaceRefText(space),
    myDeviceId: houseText(myDeviceId),
    founder: houseText(founder),
  });
}
