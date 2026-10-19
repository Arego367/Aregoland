/**
 * The „Neu" of the Kreis (3454, card 11.51) — one badge for every place it
 * stands: the group row and the title line of an area card in the group
 * window. The window tells each card whether its area has news
 * (`kreis-area-news-context.ts`); the card puts {@link AreaNewsMark} after
 * its title.
 */

import { useContext } from "react";
import { useTranslation } from "@/i18n/react";
import { KreisAreaNewsContext } from "@/app/lib/kreis-area-news-context";
import Badge from "./Badge";

/** One word, the accent tint (0.1.39 feature form). */
export function NewsBadge({ className }: { className?: string }) {
  const { t } = useTranslation();
  return <Badge tone="accent" className={className}>{t("kreis.newsBadge")}</Badge>;
}

/** „Neu" in an area card's title line — nothing when the area has no news. */
export function AreaNewsMark() {
  return useContext(KreisAreaNewsContext) ? <NewsBadge className="shrink-0" /> : null;
}
