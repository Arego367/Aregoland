/**
 * 3400 (card 0.1.104 ⑧): whether the founder has opened our statement of
 * reasons for a raised age rating on this device — until then the box stands
 * above the house's overview rows.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import type { FskFloor } from "@/app/lib/spaces-api";

const SEEN = localKey("aregoland_fsk_floor_seen", {
  stays: "marker",
  why: "Welche Begründung einer von Aregoland hochgesetzten Altersstufe auf DIESEM Gerät schon geöffnet wurde — danach steht der Hinweis im Haus-Überblick nicht mehr da.",
});

function seenMap(): Record<string, string> {
  try { return JSON.parse(readLocal(SEEN) ?? "{}") as Record<string, string>; } catch { return {}; }
}
export function fskFloorSeen(spaceId: string, floor: FskFloor): boolean {
  return seenMap()[spaceId] === floor.setAt;
}
export function markFskFloorSeen(spaceId: string, floor: FskFloor): void {
  writeLocal(SEEN, JSON.stringify({ ...seenMap(), [spaceId]: floor.setAt }));
}
