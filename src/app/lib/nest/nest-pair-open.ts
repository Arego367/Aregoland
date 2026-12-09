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

/**
 * 5995p: the 12 characters of a Nest's app link — what its page in the home
 * network puts behind the QR code and „In Aregoland öffnen“
 * (`https://app.aregoland.eu/?nest=<code>`, daemon/nest/nest-home-page.js).
 * Only the app's own address (or the one this page runs on) counts; anything
 * else stays a plain link. Null when it is none.
 */
export function nestCodeFromAppLink(raw: string): string | null {
  let url: URL;
  try { url = new URL(String(raw ?? "").trim()); } catch { return null; }
  const own = typeof window !== "undefined" ? window.location.origin : "";
  if (url.origin !== "https://app.aregoland.eu" && url.origin !== own) return null;
  return nestCodeParam(url.searchParams.get("nest"));
}

/** 5995p: a `nest` parameter as the Nest writes it — exactly 12 code characters (dashes and spaces between allowed). */
export function nestCodeParam(value: string | null): string | null {
  const code = String(value ?? "").replace(/[\s\-–]/g, "").toUpperCase();
  return /^[A-Z2-9]{12}$/.test(code) ? code : null;
}
