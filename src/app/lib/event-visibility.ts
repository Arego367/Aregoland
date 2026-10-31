// 3399: the three answers to „Wer sieht den Termin?" (EventVisibilityChoice)
// and how they map onto the post flags `public` (guests) and `webPublic`.
// 4009c: the mapping is the core's (`core/src/cards/house/server/traffic.rs`).

import { houseServerSync, houseText } from "@/app/lib/core/house-core";

export type EventVisibility = "members" | "guests" | "web";

export function eventVisibilityOf(p: { public?: boolean; webPublic?: boolean }): EventVisibility {
  // Only the two flags go to the core, never the whole post.
  return houseServerSync<EventVisibility>("eventVisibilityOf", { post: houseText({ public: p.public, webPublic: p.webPublic }) });
}

export function eventVisibilityFlags(v: EventVisibility): { public: boolean; webPublic: boolean } {
  return houseServerSync<{ public: boolean; webPublic: boolean }>("eventVisibilityFlags", { visibility: houseText(v) });
}
