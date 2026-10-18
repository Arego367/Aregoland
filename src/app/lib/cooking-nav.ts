/**
 * Ways into Kochen from elsewhere (Alltag's Essen card, „Woche planen", the
 * shopping list's Vorräte signpost). One window event the app shell answers by
 * opening the tile — the callers need not know how screens are switched.
 */

export const OPEN_COOKING_EVENT = "aregoland-open-cooking";

export type CookingView = "recipes" | "week" | "stock";

export interface OpenCookingDetail {
  view?: CookingView;
  /** Open this recipe's page right away. */
  recipeId?: string;
}

export function openCooking(detail: OpenCookingDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenCookingDetail>(OPEN_COOKING_EVENT, { detail }));
}
