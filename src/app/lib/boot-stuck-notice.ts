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
 * GERMAN ONLY, like every new interface text, and NOT out of a language file:
 * at this point there may be no language file — that is one of the states that
 * leads here. The first-start vocabulary (`boot-strings.ts`) is capped at eight
 * texts in 27 languages and is for the language chooser; this text does not
 * belong in it. Same reasoning and same place as `vault/boot-failure.ts`.
 */

import { showBootReason } from "@/app/lib/boot-splash";

export const BOOT_STUCK_TEXT = {
  title: "Der Start ist nicht fertig geworden.",
  body:
    "Aregoland wartet auf dieses Gerät und bekommt keine Antwort — meistens ist " +
    "es der Speicher des Browsers. Gelöscht wurde nichts. Tipp auf „Erneut " +
    "versuchen“; hilft das nicht, schließ Aregoland ganz und öffne es neu.",
  retry: "Erneut versuchen",
} as const;

/** Put the start screen into „not through" instead of taking it away. */
export function sayBootStuck(): void {
  showBootReason({
    title: BOOT_STUCK_TEXT.title,
    body: BOOT_STUCK_TEXT.body,
    action: { label: BOOT_STUCK_TEXT.retry, onAction: () => window.location.reload() },
  });
}
