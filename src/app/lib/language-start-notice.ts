/**
 * The chosen language was not to be had at the start — and that gets said
 * (cover sheet 2079, **P14**).
 *
 * THE STATE. `ensureChosenLanguage()` fetches what the start did not bind. If
 * the language file stays out anyway (never on this device and no network just
 * now), the app stands on the first-start vocabulary: a handful of sentences in
 * the device language, and everything else as its humanised key name — looking
 * English without being it. Until now that said nothing. Two reports (Support
 * #129, #135) describe exactly this screen as „halb DE halb EN", and both
 * people pieced the explanation together for themselves.
 *
 * WHAT IS SAID already exists and does not need writing: `boot.needsInternet`
 * names the reason, `boot.retry` the way out. Both lie in the bundle in all 27
 * languages (`boot-strings.ts`) and are therefore the ONLY thing reliably
 * readable in this state — a text out of the language file would be precisely
 * the one that is missing.
 *
 * WHY ITS OWN MODULE and not the start itself: the way out needs the toast
 * channel and the restart transition. `i18n.ts` hangs off every text lookup in
 * the app; hanging those two onto it would drag them in everywhere. Same
 * reasoning as `notification-outdated-notice.ts`.
 *
 * WHY THE WAY OUT IS A RESTART and not a second attempt inside the session:
 * the browser remembers a failed dynamic import for the session and answers
 * every further attempt from what it remembers, without asking — measured at
 * 2079, the retry left the request count standing at 1. It only comes clean
 * through a fresh start; the wish travels along via `rememberPendingLanguage`
 * (Card 0.31).
 */

import { showAppToast, isAppToastShowing } from "@/app/lib/app-toast";
import { reloadWithTransition } from "@/app/lib/boot-splash";
import i18n, { rememberPendingLanguage } from "@/i18n/i18n";

/**
 * Say the reason, with the way out attached. Called exactly once at the start;
 * the check for a notice already standing is the guard for the case that a
 * later caller joins in.
 */
export function sayLanguageUnavailable(code: string): void {
  const text = i18n.t("boot.needsInternet");
  if (isAppToastShowing(text)) return;
  showAppToast({
    text,
    type: "warning",
    durationMs: 20_000,
    actionLabel: i18n.t("boot.retry"),
    onAction: () => {
      rememberPendingLanguage(code);
      reloadWithTransition();
    },
  });
}
