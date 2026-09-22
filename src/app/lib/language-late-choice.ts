/**
 * The choice that arrives AFTER the first screen (cover sheet 2079, step P).
 *
 * THE TRADE, and it is a real one. The repair at 2079a held the start until
 * the catch-up shelf had been read back, because the choice can be lying there
 * (`local-store.ts`, 1445t). That bought the right language with a wait:
 * measured at 2079o, a key store that never answers cost **8000,2 ms** in front
 * of the first screen, which came at 10,0 s and 13,1 s instead of ~1,8 s. Wait,
 * and the start is slow; render early, and the language can be wrong. Both are
 * bad for the same person — and the person whose store is refusing is exactly
 * the person this cover sheet exists for.
 *
 * THE WAY OUT IS NOT A SHORTER NUMBER. A shorter deadline moves the failure, it
 * does not remove it. So the start does not wait at all any more: it renders
 * with what it knows, and the shelf's answer is applied WHENEVER it comes. The
 * app already switches language at runtime — that is what the two reporters'
 * tap did (Support #129, #135), and `setLanguage` re-renders every text through
 * i18next's `languageChanged`. Doing it late is doing it, not half-doing it
 * (**P5**).
 *
 * AND THE WAIT COULD NEVER HAVE PAID ANYWAY, which is what makes this cheap:
 * the shelf is persisted into the same IndexedDB it is read from
 * (`persistShelf`). A store that does not answer holds nothing to wait for. The
 * only case the old wait really served was a store that is merely SLOW — and
 * that case is served better here, because it is served without a deadline at
 * all.
 *
 * THE ONE DECISION THAT CANNOT BE TAKEN BACK CHEAPLY is the language chooser:
 * shown to somebody who chose long ago, it asks them to choose again. So when
 * the late answer says a choice does stand, the chooser gives way to the app —
 * but only while nobody has touched it. Once a finger or a key has landed on
 * it, the screen stays and the person's own tap decides; swapping a screen out
 * from under a hand is worse than the question it saves.
 */

import { ensureChosenLanguage } from "@/i18n/i18n";
import { sayLanguageUnavailable } from "@/app/lib/language-start-notice";

/**
 * Follow the shelf and apply whatever it turns out to hold.
 *
 * @param shelfRestored the promise of {@link restoreShelf} — never awaited by
 *   the start itself; if it never resolves, nothing here ever runs, and that is
 *   the whole point.
 * @param chooserShowing whether the first screen was the language chooser.
 * @param showApp swap the chooser for the app. Called at most once, and only
 *   while the chooser has not been touched.
 */
export function followLateLanguageChoice(
  shelfRestored: Promise<void>,
  chooserShowing: boolean,
  showApp: () => void,
): void {
  let touched = false;
  if (chooserShowing && typeof window !== "undefined") {
    const mark = () => { touched = true; };
    // Capture, so a handler inside the chooser cannot swallow the signal.
    window.addEventListener("pointerdown", mark, { once: true, capture: true });
    window.addEventListener("keydown", mark, { once: true, capture: true });
  }
  void shelfRestored
    .catch(() => {})
    .then(() => ensureChosenLanguage())
    .then((stand) => {
      if (stand.state === "unavailable") {
        // Chosen but not to be had. Says the reason where it happened
        // (**P14**); the notice keeps itself from doubling if the start
        // already said it.
        sayLanguageUnavailable(stand.code);
        return;
      }
      if (stand.state === "ok" && chooserShowing && !touched) showApp();
    })
    .catch(() => {});
}
