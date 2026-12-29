/**
 * 7187 (rule 280, cards 4.30/4.36): a contact request the app already called
 * „sent" is refused at a later resend — the receiver switched this way off
 * meanwhile, or turned 12 and the default is off. Nobody is looking at a
 * dialog then, so the same sentence as at the tap comes as a toast.
 *
 * It is said once and where somebody can read it: with the app in the
 * background the job stays (`contact-pairing.ts`), and the request is asked
 * again the moment the app is looked at. Then it is refused and told, or it
 * arrives because the switch is on by now.
 */

import i18n from "@/i18n/i18n";
import { appIsInForeground, appIsVisible, postAppNotification } from "@/app/lib/app-notification";
import { showAppToast } from "@/app/lib/app-toast";
import { requestRefusalText } from "@/app/lib/contact-refusal";
import { decideNotif } from "@/app/lib/notif-gate";

/** Says that the request to `targetDeviceId` was refused. `house` = it was asked out of a house. */
export function tellLateRefusal(targetDeviceId: string, displayName: string | undefined, house: boolean): void {
  const text = requestRefusalText(targetDeviceId, displayName, house);
  showAppToast({ text, type: "info", durationMs: 12_000 });
  // Visible, but behind another window: the toast alone would pass unseen.
  if (appIsInForeground()) return;
  const decision = decideNotif("contact", { senderDeviceId: targetDeviceId });
  if (!decision.show) return;
  postAppNotification(i18n.t("contactRequest.title"), {
    body: text,
    icon: "/favicon.ico",
    tag: `aregoland-request-refused-${targetDeviceId}`,
    silent: !decision.sound,
  }, null);
}

const waitingToBeSeen = new Set<string>();

/** Runs `again` once, the next time the app is visible; one waiting call per `key`. */
export function onceAppIsSeen(key: string, again: () => void): void {
  if (waitingToBeSeen.has(key)) return;
  waitingToBeSeen.add(key);
  const onChange = () => {
    if (!appIsVisible()) return;
    document.removeEventListener("visibilitychange", onChange);
    waitingToBeSeen.delete(key);
    again();
  };
  document.addEventListener("visibilitychange", onChange);
}
