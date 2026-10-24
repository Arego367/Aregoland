/**
 * The person is told when the core's cards module does not load (card
 * 0.134.5, CEO 3642bz condition 3): one toast while the app keeps trying, gone
 * once it stands. Loaded only on that path (`app-core.ts` imports it
 * dynamically), so it costs the start nothing.
 */
import i18n from "@/i18n/i18n";
import { hideAppToast, showAppToast, subscribeAppToast } from "@/app/lib/app-toast";

let shownId: number | null = null;

export function cardsLoadNotice(failing: boolean): void {
  if (!failing) {
    if (shownId !== null) hideAppToast(shownId);
    shownId = null;
    return;
  }
  if (shownId !== null) return;
  const before = new Set<number>();
  const off = subscribeAppToast((all) => {
    for (const t of all) if (!before.has(t.id) && t.text === i18n.t("common.partLoading")) shownId = t.id;
  });
  showAppToast({ type: "warning", text: i18n.t("common.partLoading"), durationMs: 24 * 60 * 60 * 1000 });
  off();
}
