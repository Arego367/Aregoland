/**
 * The e-mail link of a house's public page and of a page report (3347r; card
 * 6 „Kontakt"; cover 4458 piece k) — an adapter over the core's page module
 * (`core/src/page_mailto.rs`, question `mailtoHref`, card 0.134.5): a field
 * links as `mailto:` only when it is ONE plain address, else it stays text.
 *
 * The page module is small and loaded on demand: a screen that links an
 * address calls `usePageCore(…)` so it renders again once the module stands.
 * Until then — and only then — every address stays text (`null`).
 */
import { PageCoreNotReady, pageAsk } from "@/app/lib/core/page-core";

export function mailtoHref(raw: string | null | undefined): string | null {
  try {
    return pageAsk<string | null>("mailtoHref", { raw });
  } catch (e) {
    if (e instanceof PageCoreNotReady) return null;
    throw e;
  }
}
