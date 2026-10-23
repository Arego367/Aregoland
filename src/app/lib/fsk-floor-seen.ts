/**
 * 3400 (card 0.1.104 ⑧): whether the founder has opened our statement of
 * reasons for a raised age rating on this device — until then the box stands
 * above the house's overview rows.
 */
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import type { FskFloor } from "@/app/lib/spaces-api";

// Declared here (the door list reads it); written by the core.
export const FSK_FLOOR_SEEN_KEY = localKey("aregoland_fsk_floor_seen", {
  stays: "marker",
  why: "Welche Begründung einer von Aregoland hochgesetzten Altersstufe auf DIESEM Gerät schon geöffnet wurde — danach steht der Hinweis im Haus-Überblick nicht mehr da.",
});

// 3642bf: the marker's rule runs in the core (card 0, `fsk.rs`).
export function fskFloorSeen(spaceId: string, floor: FskFloor): boolean {
  return queryCard<boolean>(CoreCard.App, { fsk: { q: "floorSeen", space: spaceId, setAt: floor.setAt } });
}
export function markFskFloorSeen(spaceId: string, floor: FskFloor): void {
  actCard(CoreCard.App, { fsk: { op: "floorMark", space: spaceId, setAt: floor.setAt } });
}
