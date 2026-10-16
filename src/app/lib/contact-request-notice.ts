/**
 * 3328k — the notice of an incoming contact request, and answering it there.
 *
 * Two forms, chosen by the switch „Anfragen in der Meldung beantworten"
 * (`NotifSettings.requestActions`, default off — Aras 3328j):
 *  - off (D): the toast as before; the system notification carries no
 *    buttons, and its tap opens the request itself (target `contacts` with
 *    `requestId`), no longer just the contact list.
 *  - on (A): toast and system notification carry „Annehmen" and „Ablehnen".
 *    The system notification goes through the service worker — only a worker
 *    notification can carry actions. Where there is none (no worker, iOS web
 *    app), it is the form D.
 *
 * An answer from a button is the event {@link CONTACT_REQUEST_ANSWER_EVENT};
 * App.tsx holds the accept/reject handlers and answers it. The worker posts a
 * `contact-request-answer` message for a button of its notification, which
 * {@link installContactRequestAnswerBridge} turns into the same event. With the
 * app closed, the worker opens the request instead (it cannot answer alone).
 *
 * After „Annehmen" no second toast (a toast never answers one's own tap,
 * 0.1.20): the system notification is replaced in place (same tag) by
 * „<Name> ist jetzt dein Kontakt"; after „Ablehnen" it just goes away.
 */

import i18n from "@/i18n/i18n";
import { loadNotifSettings } from "@/app/lib/notif-settings";
import { postAppNotification } from "@/app/lib/app-notification";
import type { NotificationTarget } from "@/app/lib/notification-target";

export const CONTACT_REQUEST_ANSWER_EVENT = "aregoland-contact-request-answer";

export type ContactRequestAnswer = "accept" | "reject";

export interface ContactRequestAnswerDetail {
  requestId: string;
  answer: ContactRequestAnswer;
}

/** The worker's message for a button of its notification (sw.ts). */
export const CONTACT_REQUEST_ANSWER_MESSAGE = "contact-request-answer";

/** Is the switch on? Answered from the stored switches each time. */
export function requestActionsOn(): boolean {
  return loadNotifSettings().requestActions === true;
}

export function contactRequestNoticeTag(requestId: string): string {
  return `aregoland-contact-request-${requestId}`;
}

export function contactRequestTarget(requestId: string): NotificationTarget {
  return { screen: "contacts", requestId };
}

/** Hand an answer to App.tsx. */
export function answerContactRequest(requestId: string, answer: ContactRequestAnswer): void {
  try {
    window.dispatchEvent(new CustomEvent<ContactRequestAnswerDetail>(CONTACT_REQUEST_ANSWER_EVENT, {
      detail: { requestId, answer },
    }));
  } catch { /* no window */ }
}

async function workerRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg && typeof reg.showNotification === "function" ? reg : null;
  } catch {
    return null;
  }
}

function notificationsGranted(): boolean {
  return typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted";
}

/**
 * The system notification of a request. `text` is the toast's text. With the
 * switch on and a worker at hand it carries the two buttons; otherwise it is
 * the plain notification whose tap opens the request.
 */
export async function postContactRequestNotice(requestId: string, text: string): Promise<void> {
  const target = contactRequestTarget(requestId);
  const title = i18n.t("contactRequest.notificationTitle");
  const tag = contactRequestNoticeTag(requestId);
  if (requestActionsOn() && notificationsGranted()) {
    const reg = await workerRegistration();
    if (reg) {
      try {
        await reg.showNotification(title, {
          body: text,
          icon: "/favicon.ico",
          tag,
          data: { target, contactRequest: { requestId } },
          actions: [
            { action: "accept", title: i18n.t("common.accept") },
            { action: "reject", title: i18n.t("common.reject") },
          ],
        } as NotificationOptions);
        return;
      } catch { /* fall back to the plain one below */ }
    }
  }
  postAppNotification(title, { body: text, icon: "/favicon.ico", tag }, target);
}

/** Close the request's system notification, if one stands (worker notifications only). */
export async function closeContactRequestNotice(requestId: string): Promise<void> {
  const reg = await workerRegistration();
  if (!reg) return;
  try {
    const open = await reg.getNotifications({ tag: contactRequestNoticeTag(requestId) });
    for (const n of open) n.close();
  } catch { /* nothing to close */ }
}

/**
 * After „Annehmen": a standing notification of the request is replaced in
 * place by „<Name> ist jetzt dein Kontakt", whose tap opens `chatTarget`.
 * Nothing is posted when none stands — the person answered in the app.
 */
export async function replaceContactRequestNoticeAccepted(
  requestId: string,
  name: string,
  chatTarget: NotificationTarget,
): Promise<void> {
  const reg = await workerRegistration();
  if (!reg) return;
  try {
    const tag = contactRequestNoticeTag(requestId);
    const open = await reg.getNotifications({ tag });
    if (!open.length) return;
    await reg.showNotification(i18n.t("contactRequest.nowContactTitle"), {
      body: i18n.t("contactRequest.nowContactToast", { name }),
      icon: "/favicon.ico",
      tag,
      data: { target: chatTarget },
    });
  } catch { /* the answer stands; the notification is only an extra */ }
}

/**
 * The worker's button message → {@link CONTACT_REQUEST_ANSWER_EVENT}. Returns
 * the remover.
 */
export function installContactRequestAnswerBridge(): () => void {
  const container = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
  if (!container) return () => {};
  const onMessage = (ev: MessageEvent) => {
    const data = ev.data as { type?: unknown; requestId?: unknown; answer?: unknown } | null;
    if (!data || typeof data !== "object" || data.type !== CONTACT_REQUEST_ANSWER_MESSAGE) return;
    if (typeof data.requestId !== "string" || !data.requestId) return;
    if (data.answer !== "accept" && data.answer !== "reject") return;
    answerContactRequest(data.requestId, data.answer);
    // 3347l: say „taken" on the worker's reply port — only then does the
    // worker leave the notification to the app (contact-request-answer-route.ts).
    try { ev.ports?.[0]?.postMessage("taken"); } catch { /* old worker without a port */ }
  };
  container.addEventListener("message", onMessage);
  return () => container.removeEventListener("message", onMessage);
}
