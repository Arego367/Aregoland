// 5927m: the way from „Gerät verbinden“ to „Nest hinzufügen“. Its own small
// file, so App.tsx and the device card do not pull the pairing code in.
import { CoreCard, queryCardOr } from "@/app/lib/core/app-core";

/**
 * 5927m: is this text a Nest's code (the 12 characters its terminal prints,
 * 6 – 6)? Spaces and dashes (also „–“) are allowed between, case does not
 * matter. Returns the 12 characters or null. A device code (QR text) is far
 * longer and never matches. The rule is the core's (card 10 part `nestCard`,
 * `pasteCode`); while the cards module loads, nothing counts as a Nest code.
 */
export function nestCodeFromText(raw: string): string | null {
  return queryCardOr<string | null, null>(CoreCard.Cloud, { nestCard: { q: "pasteCode", raw: String(raw ?? "") } }, null);
}

/** 5927m: open the page „Nest hinzufügen“ with this code and connect there
 *  (from „Gerät verbinden“, wherever that stands). App.tsx listens. */
export const NEST_PAIR_OPEN_EVENT = "aregoland-open-nest-pair";
export function openNestPairWithCode(code: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(NEST_PAIR_OPEN_EVENT, { detail: { code } }));
}
