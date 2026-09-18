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
import { showAppToast } from "@/app/lib/app-toast";
import { applyVersionUpdate, checkForNewerVersionNow } from "@/app/lib/version-sync";
import i18n from "@/i18n/i18n";

/**
 * Hang the notice on the probe event. Returns the usual unhook.
 *
 * The shell repeats an unacknowledged target on every "frontend is ready"
 * until its deadline, so this listener fires more than once for the same tap.
 * That is wanted — it is what gives a person who was not looking a second
 * chance to see it — and it does not stack: the toast channel drops a notice
 * whose text and type already stand on screen.
 */
export function initOutdatedNotificationTargetNotice(): () => void {
  const onProbe = (ev: Event) => {
    const detail = (ev as CustomEvent<{ outcome?: string }>).detail;
    if (detail?.outcome !== "undecodable") return;

    // Look first, then speak: what we say depends on what the looking found.
    // A failed look is not a reason to stay silent — the person still needs to
    // know why their tap led nowhere, so the plain sentence stands either way.
    void checkForNewerVersionNow()
      .then((info) => info.state !== "ok")
      .catch(() => false)
      .then((newerStands) => {
        if (newerStands) {
          showAppToast({
            text: i18n.t("version.tapTargetUnknownReady"),
            type: "warning",
            durationMs: 15_000,
            actionLabel: i18n.t("version.updateRequiredCta"),
            onAction: () => { void applyVersionUpdate(); },
          });
          return;
        }
        showAppToast({
          text: i18n.t("version.tapTargetUnknown"),
          type: "warning",
          durationMs: 15_000,
        });
      });
  };

  window.addEventListener(NOTIFICATION_TAP_PROBE_EVENT, onProbe);
  return () => window.removeEventListener(NOTIFICATION_TAP_PROBE_EVENT, onProbe);
}
