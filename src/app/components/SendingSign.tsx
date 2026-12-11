/**
 * The sign behind the time of an own message (0.1.68, mechanics 0.89).
 *
 * TICKS FOR SENT AND DELIVERED (Aras 6259am, 6290b — this reverses 4892i's
 * „by default nothing"). Every own message shows its own state:
 *  - **only on this device** — accepted nowhere yet: the time alone; while
 *    this device is offline the no-network sign (`navigator.onLine === false`),
 *    which goes by itself once the queue sends.
 *  - **Sent** — accepted on the way (a Nest of the recipient holds it): one
 *    tick.
 *  - **Delivered** — a device of the recipient has it: two ticks. In a group
 *    while some but not all members (persons, not devices) have it: two ticks
 *    and the short count „2 of 3"; no member yet: one tick; all: two ticks
 *    without count. Never names.
 *  - **Currently not deliverable** (Regel 146) — a day after sending still
 *    accepted nowhere (in a group: for any member): a clock and the word. It
 *    goes by itself once accepted or delivered. No name, no reason.
 *  - **not delivered** — the order ended without any receipt (0.89); the
 *    message opens its „Erneut senden".
 * There is NO read receipt, not even as a setting. Every sign takes the colour
 * of the time it stands behind (never red: the danger role on the accent
 * bubble computes to 1.0 : 1). The icons are `aria-hidden`; read aloud each
 * carries its word.
 */

import { useSyncExternalStore } from "react";
import { Check, CheckCheck, Clock, WifiOff, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { SendingState } from "@/app/lib/sending-state";
import type { ChatSign } from "@/app/lib/sending-read";

/**
 * 4892j, 6290 (card 0.1.68, 4.132): which sign stands behind the time of an
 * own message. `sign` is the core's answer for chat messages (sent, delivered
 * with the persons' count, undeliverable); without one only a failure shows:
 * the no-network sign while it waits on an offline device, the X when it was
 * not delivered in the end. Pure, so the test-mode scenarios read the same rule.
 */
export type SendingSignKind = "offline" | "not-delivered" | "sent" | "delivered" | "undeliverable";
export function sendingSignOf(state: SendingState | null | undefined, offline: boolean, sign?: ChatSign | null): SendingSignKind | null {
  if (state === "not-delivered") return "not-delivered";
  if (sign) return sign.kind;
  if (state === "in-delivery" && offline) return "offline";
  return null;
}

/** 6290: the visible count of a group's delivered message — only while some but not all members have it. */
export function deliveredCountOf(sign: ChatSign | null | undefined): { n: number; total: number } | null {
  if (!sign || sign.kind !== "delivered") return null;
  return sign.total > 1 && sign.n > 0 && sign.n < sign.total ? { n: sign.n, total: sign.total } : null;
}

/** 4892j: is this device offline right now? One subscription per bubble to the browser's online/offline events. */
function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}
const readOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
function useDeviceOffline(): boolean {
  return useSyncExternalStore(subscribeOnline, readOffline, () => false);
}

const ICONS = { "not-delivered": X, offline: WifiOff, sent: Check, delivered: CheckCheck, undeliverable: Clock } as const;
const WORDS = {
  "not-delivered": "chat.delivery.notDelivered",
  offline: "chat.delivery.offline",
  sent: "chat.delivery.sent",
  delivered: "chat.delivery.delivered",
  undeliverable: "chat.delivery.undeliverable",
} as const;

export default function SendingSign({ state, sign, size = 13 }: { state: SendingState | null | undefined; sign?: ChatSign | null; size?: number }) {
  const { t } = useTranslation();
  const offline = useDeviceOffline();
  const kind = sendingSignOf(state, offline, sign);
  if (!kind) return null;
  const Icon = ICONS[kind];
  const count = kind === "delivered" ? deliveredCountOf(sign) : null;
  return (
    <span className="inline-flex items-center gap-0.5 shrink-0" data-sending-state={kind}>
      <Icon size={size} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      {count ? (
        <>
          <span className="text-[10px] whitespace-nowrap" aria-hidden="true">{t("chat.delivery.countShort", { n: count.n, total: count.total })}</span>
          <span className="sr-only">{t("chat.delivery.deliveredCount", { n: count.n, total: count.total })}</span>
        </>
      ) : kind === "undeliverable" ? (
        // Regel 146: the word stands visibly — it is the note itself, not only for the screen reader.
        <span className="text-[10px]">{t(WORDS[kind])}</span>
      ) : (
        <span className="sr-only">{t(WORDS[kind])}</span>
      )}
    </span>
  );
}
