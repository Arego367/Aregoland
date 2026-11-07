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
 * Here the same rule as at the chat (`notif-content.ts`, the EFFECTIVE preview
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
import type { ChatPreviewLevel } from "@/app/lib/notif-content";

/** The shell's wake kinds this file names. */
export type DayWakeKind = "calendar" | "task" | "list";

/** What came — the words of the in-app toast, which the shell's coarse line also says. */
export type DayWakeWhat = "calendar" | "task" | "listItem" | "list";

const WHAT_KEY: Record<DayWakeWhat, string> = {
  calendar: "settings.notifToastNewCalendar",
  task: "settings.notifToastNewTask",
  listItem: "settings.notifToastNewListItem",
  list: "settings.notifToastNewList",
};

export interface DayWakeNotice {
  title: string;
  body?: string;
}

/** The words, by the preview level. Pure — the smoke drives it. */
export function dayWakeNoticeText(
  what: DayWakeWhat,
  opts: { senderName: string | null; objectTitle: string | null; level: ChatPreviewLevel; named: boolean },
  t: (key: string, vars?: Record<string, string>) => string,
): DayWakeNotice {
  const kindWords = t(WHAT_KEY[what]);
  if (opts.level === "none" || !opts.named || !opts.senderName) return { title: kindWords };
  const title = opts.objectTitle?.trim();
  if (opts.level === "full" && title) {
    return { title: opts.senderName, body: t("settings.notifWakeWithTitle", { what: kindWords, title }) };
  }
  return { title: opts.senderName, body: kindWords };
}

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
    /** The name the packet carries — only when this device knows none. */
    senderName?: string | null;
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
