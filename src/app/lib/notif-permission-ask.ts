/**
 * 3412: the system notification dialog comes when a notification feature is
 * used for the first time — a reminder is set, a chat message is sent, the push
 * switch is turned on (NotificationsTab) — never unprompted at start (card 5
 * §5.7). Until 3412 it came right after the privacy consent, before the person
 * had used anything that notifies.
 *
 * Called from a tap (save, send), so Firefox and Safari show it (2943 I LOW 7).
 * Asks only while nothing was answered yet (`default`): a yes or no stands. The
 * Android shell's WebView reports `denied` for good (it posts natively,
 * `notif-capability.ts`), so this stays silent there by itself.
 *
 * Not for child accounts (586at): their push default is off (DSA Art. 28); the
 * permission comes through the switch in the notification settings only.
 */

import { isChildAccount } from "@/app/lib/child-lock";

export function askNotificationPermissionOnUse(): void {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "default" || isChildAccount()) return;
  // `usePushRouting` listens to this and sets up the web push subscription
  // once the permission is granted.
  void Notification.requestPermission()
    .then(() => window.dispatchEvent(new CustomEvent("aregoland:notifications-changed")))
    .catch(() => {});
}
