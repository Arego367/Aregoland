/**
 * What happens when a tapped notification points somewhere this bundle cannot
 * read (cover sheet 2037s).
 *
 * THE CASE. The shell hands over the target of a tapped notification as a flat
 * JSON string. Its `screen` comes from a table the native side mirrors, so a
 * shell newer than the running web bundle can name a screen this bundle has
 * never heard of — and a store build creates exactly that pairing. The inbox
 * then decodes nothing, takes nothing, and acknowledges nothing: the shell
 * keeps its copy until its own deadline, because a yes for something we threw
 * away would not be one (**P16**, see `notification-target.ts`).
 *
 * WHAT WAS STILL MISSING, and what this module is. Not acknowledging is only
 * half of **P18**. Unknown usually means the two versions differ, so the right
 * move is to look for a newer one rather than to discard — and the person has
 * to learn that there is something here their version cannot show yet, and who
 * resolves it. Without that they tap a notification, the app opens on whatever
 * screen they last had, and nothing anywhere says why (**P14**).
 *
 * SO, TWO THINGS, and neither of them is a new mechanism:
 *  • ask the version store now instead of at its next poll
 *    ({@link checkForNewerVersionNow}) — the update itself already comes by
 *    itself, this only stops us waiting up to five minutes to find out;
 *  • say it, through the one toast channel the app already has. The wording
 *    follows what the same situation says elsewhere (`cloudRestoreHintUnknown`
 *    — something here that this version does not know, look for a newer one).
 *
 * WHY IT IS ITS OWN MODULE AND NOT IN THE INBOX. `notification-target.ts` also
 * runs inside the service worker; an import of the toast or of the version
 * store would pull both into that bundle. It hangs on the probe event instead,
 * which the inbox already dispatches for every delivery.
 */

import { NOTIFICATION_TAP_PROBE_EVENT } from "@/app/lib/notification-target";
import { showAppToast, isAppToastShowing } from "@/app/lib/app-toast";
import { applyVersionUpdate, checkForNewerVersionNow } from "@/app/lib/version-sync";
import i18n from "@/i18n/i18n";

/**
 * Hang the notice on the probe event. Returns the usual unhook.
 *
 * The shell repeats an unacknowledged target on every "frontend is ready"
 * until its deadline, so this listener fires more than once for the same tap.
 * That is wanted — it is what gives a person who was not looking a second
 * chance to see it once the first notice has faded.
 *
 * IT MUST NOT STACK, AND THE CHANNEL DOES NOT DO THAT FOR US (2037ad). The
 * toast channel drops a repeat whose text and type already stand on screen —
 * but it skips that check entirely for a notice carrying buttons, on purpose:
 * a child's request needs each copy answered. Ours only happens to carry a
 * button, so the exemption fits it badly. Measured before this guard: one
 * unreadable tap, four deliveries, **three** notices on screen — `MAX_TOASTS`,
 * not restraint. And because the overflow rule drops a button-LESS notice
 * first, those three copies pushed unrelated notices out of the channel before
 * they pushed out each other. One repeated tap could take the screen over.
 *
 * So this module keeps its own word instead of leaning on another module's
 * rule: while either of its two sentences stands, it says nothing more. Once
 * the notice has faded, a later repeat shows again — the same second chance
 * the button-less branch always had.
 */
/**
 * A notice is being prepared or stands on screen. Module-level and not per
 * listener: there is one screen, however often the inbox is hung up.
 */
let speaking = false;

export function initOutdatedNotificationTargetNotice(): () => void {
  const onProbe = (ev: Event) => {
    const detail = (ev as CustomEvent<{ outcome?: string }>).detail;
    if (detail?.outcome !== "undecodable") return;

    // Already said? Then there is nothing to add and nothing to look up — the
    // version question is skipped with the sentence, because the shell repeats
    // an unacknowledged tap until its deadline and every repeat would otherwise
    // cost a fetch as well as a line.
    //
    // TWO guards, and the second is the one that actually holds under a burst:
    // the sentence goes up only AFTER the version question comes back, so
    // repeats arriving inside that gap would all find an empty screen and all
    // queue a notice. `speaking` closes the gap; the on-screen check takes over
    // once the notice really stands, and both fall away when it fades — which
    // is what keeps the second chance for someone who was not looking.
    const plain = i18n.t("version.tapTargetUnknown");
    const ready = i18n.t("version.tapTargetUnknownReady");
    if (speaking || isAppToastShowing(plain) || isAppToastShowing(ready)) return;
    speaking = true;

    // Look first, then speak: what we say depends on what the looking found.
    // A failed look is not a reason to stay silent — the person still needs to
    // know why their tap led nowhere, so the plain sentence stands either way.
    void checkForNewerVersionNow()
      .then((info) => info.state !== "ok")
      .catch(() => false)
      .then((newerStands) => {
        if (newerStands) {
          showAppToast({
            text: ready,
            type: "warning",
            durationMs: 15_000,
            actionLabel: i18n.t("version.updateRequiredCta"),
            onAction: () => { void applyVersionUpdate(); },
          });
          return;
        }
        showAppToast({
          text: plain,
          type: "warning",
          durationMs: 15_000,
        });
      })
      // Cleared as soon as the notice stands (or failed to): from here the
      // on-screen check is the guard, and it lets go by itself when it fades.
      .finally(() => { speaking = false; });
  };

  window.addEventListener(NOTIFICATION_TAP_PROBE_EVENT, onProbe);
  return () => window.removeEventListener(NOTIFICATION_TAP_PROBE_EVENT, onProbe);
}
