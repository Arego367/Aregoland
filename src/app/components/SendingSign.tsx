/**
 * The sign behind the time of an own message (0.1.68, mechanics 0.89).
 *
 * BY DEFAULT NOTHING (Aras 4892i). No clock, no „sent", no „delivered": the
 * time stands alone on every own message, in 1:1 and in groups. A tick says
 * little in a group, a clock says „wait for the tick", and both invite the
 * read-receipt reading of other messengers (4892f). Unsure one is anyway.
 *
 * A sign only where sending FAILED, so nobody waits in vain:
 *  - **no network** — the message still waits on this device and this device
 *    is offline (`navigator.onLine === false`): nothing can go out. The sign
 *    goes by itself as soon as the network is back and the queue sends.
 *  - **nicht zugestellt** — the order ended without any receipt (0.89); the
 *    message opens its „Erneut senden".
 * Both take the colour of the time they stand behind (never red: the danger
 * role on the accent bubble computes to 1.0 : 1). Read aloud each carries its
 * word invisibly; the sign itself is `aria-hidden`.
 *
 * The receipts behind the fold stay — they clear the queue and drive the
 * background fetch (4.132) — they are just never shown.
 */

import { useSyncExternalStore } from "react";
import { WifiOff, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { SendingState } from "@/app/lib/sending-state";

/**
 * 4892j (card 0.1.68, 4.132): which sign stands behind the time of an own
 * message — nothing by default; only a failure: the no-network sign while it
 * waits on an offline device, the X when it was not delivered in the end.
 * Pure, so the test-mode scenario `chat.background-fetch` reads the same rule.
 */
export type SendingSignKind = "offline" | "not-delivered";
export function sendingSignOf(state: SendingState | null | undefined, offline: boolean): SendingSignKind | null {
  if (state === "not-delivered") return "not-delivered";
  if (state === "in-delivery" && offline) return "offline";
  return null;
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

export default function SendingSign({ state, size = 13 }: { state: SendingState | null | undefined; size?: number }) {
  const { t } = useTranslation();
  const offline = useDeviceOffline();
  // 4892j: only failure gets a sign — waiting while offline, or not delivered in the end.
  const kind = sendingSignOf(state, offline);
  const sign = kind === "not-delivered"
    ? { Icon: X, word: "chat.delivery.notDelivered", mark: kind }
    : kind === "offline"
      ? { Icon: WifiOff, word: "chat.delivery.offline", mark: kind }
      : null;
  if (!sign) return null;
  const { Icon, word, mark } = sign;
  return (
    <span className="inline-flex items-center shrink-0" data-sending-state={mark}>
      <Icon size={size} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      <span className="sr-only">{t(word)}</span>
    </span>
  );
}
