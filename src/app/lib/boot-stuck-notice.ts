/**
 * The start did not finish — and that gets said instead of shown as nothing
 * (cover sheet 2079, step P; **P14**, **P16**).
 *
 * THE CASE, measured at 2079o. The dead-man in `main-app.tsx` takes the boot
 * splash away after its deadline so that a hanging start does not leave the
 * person on an eternal loading state (Support #54). But if React has not
 * rendered by then, what is underneath the splash is the empty `#root`: in one
 * of three runs with a key store that never answered, the splash went at 9,1 s
 * and the person was looking at nothing at all. A blank screen says less than
 * the spinner it replaced.
 *
 * SO THE DEAD-MAN NOW SAYS THE REASON instead of uncovering an empty page. It
 * keeps everything Support #54 asked for — the loading state stops promising
 * that something is coming — and adds what was missing: what is wrong, and who
 * can resolve it.
 *
 * WHAT IT MAY HONESTLY CLAIM. At this point the start knows that it is not
 * through, not why. The usual cause is the device's own storage (the key store
 * or IndexedDB not answering), and that is what the text names — as the usual
 * case, not as a finding. Everything past that would be a guess put in front of
 * a person (**A17**).
 *
 * NOT out of a language file: at this point there may be none — that is one of
 * the states that leads here. The words come from `boot-notice.ts`, as in
 * `vault/boot-failure.ts`.
 */

import { bootNotice } from "@/app/lib/boot-notice";
import { showBootReason } from "@/app/lib/boot-splash";

/** Put the start screen into „not through" instead of taking it away. */
export function sayBootStuck(): void {
  const { language, texts } = bootNotice();
  showBootReason({
    language,
    title: texts.stuckTitle,
    body: texts.stuckBody,
    action: { label: texts.retry, onAction: () => window.location.reload() },
  });
}

/**
 * 2942: the restore from the shell's mirror failed and main.tsx stops there.
 * `startFresh` is the second way out (2942aj): the mirror is set aside, not
 * deleted, and the start goes on without it.
 */
export function sayRestoreFailed(startFresh: () => void): void {
  const { language, texts } = bootNotice();
  showBootReason({
    language,
    title: texts.restoreTitle,
    body: texts.restoreBody,
    action: { label: texts.retry, onAction: () => window.location.reload() },
    secondAction: { label: texts.restoreFresh, onAction: startFresh },
  });
}
