/**
 * What and where for the Alltag kinds (4393, Aras 4393c): „bei mir sind
 * eingeschaltet, damit es in der Benachrichtigung zeigt was und wo — wird aber
 * nie gezeigt".
 *
 * A chat message and a Kreis moment replace the shell's coarse wake notice
 * with a named one once their content is filed (`nativeEnrichWakeup`, 746 /
 * 3454). An appointment, a task and a shared list never did: the shell's
 * „Neuer Termin" stood alone, and in an app that was only in the background
 * (line up, nobody woken) nothing was posted at all — the page showed an
 * in-app toast nobody saw.
 *
 * The words are the push-trigger rule's (`dayWakeNoticeText`, push-triggers.ts —
 * on the lib-core ledger with the rest of that rule, card 0.134.7); this file
 * only posts them. Here the same rule as at the chat (`notif-content.ts`, the EFFECTIVE preview
 * level — FSK-18-gated, so a child or an unverified account stays generic):
 *  - `none`   → only THAT something came („Neuer Termin");
 *  - `sender` → who, and what kind („Anna" · „Neuer Termin");
 *  - `full`   → who, what kind and its title („Anna" · „Neuer Termin: Grillen").
 * Resolved locally, never from the push. A further identity (3301) says no
 * name and leads nowhere, as at the chat.
 *
 * The wake kind is the one the sender woke with (DELIVERY_RULES `wake`):
 * `calendar` for an invitation, `task` for a task AND a list entry (both
 * travel in the `task` row), `list` for a shared list and a list entry's state.
 */
import i18n from "@/i18n/i18n";
import { effectiveChatPreviewLevel } from "@/app/lib/notif-content";
import { nativeEnrichWakeup } from "@/app/lib/native/bridge";
import { appIsVisible } from "@/app/lib/app-notification";
import { resolveKnownSenderName } from "@/app/lib/app-helpers";
import { encodeNotificationTarget, type NotificationTarget } from "@/app/lib/notification-target";
import type { ShareableName } from "@/app/lib/shareable-name";
import { dayWakeNoticeText, type DayWakeKind, type DayWakeWhat } from "@/app/lib/push-triggers";

export type { DayWakeKind, DayWakeWhat };

/**
 * Tell the person, with the app not visible, that this came — and from whom
 * and what, as far as the preview level allows. Call it only where the
 * in-app toast for the same thing is shown (really new, its switch on).
 */
export function announceDayWake(
  kind: DayWakeKind,
  what: DayWakeWhat,
  opts: {
    senderDeviceId: string | null;
    /** The name the packet carries (the sender's shareable name) — only when this device knows none. */
    senderName?: ShareableName | null;
    objectTitle?: string | null;
    /** `false` for a further identity's line (3301): no name, no target. */
    named: boolean;
    target: NotificationTarget;
  },
): void {
  if (appIsVisible()) return;
  const known = opts.senderDeviceId ? resolveKnownSenderName(opts.senderDeviceId) : null;
  const notice = dayWakeNoticeText(what, {
    senderName: known ?? (opts.senderName?.trim() || null),
    objectTitle: opts.objectTitle ?? null,
    level: effectiveChatPreviewLevel(),
    named: opts.named,
  }, (key, vars) => i18n.t(key, vars));
  nativeEnrichWakeup(kind, notice.title, notice.body, opts.named ? encodeNotificationTarget(opts.target) : undefined);
}
