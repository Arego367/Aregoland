/**
 * What the card of the full storage over Alltag watches (card 5, card 0 0.48):
 * everything Alltag keeps, as the core lists it (`frame` `storageKeys`,
 * `core/src/cards/day/frame.rs`, 4477aeq) — one list for the web's card
 * (`StorageFailureNotice`) and the native one.
 */
import { askDay } from "@/app/lib/day-core";

export function dayStorageKeys(): string[] {
  return askDay<string[]>("frame", "storageKeys", {});
}
