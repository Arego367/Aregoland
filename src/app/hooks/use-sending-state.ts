/**
 * Re-read a sending state whenever it can have changed (Card 0.89).
 *
 * Three things change it: a write to the waiting orders (`delivery_order`, also
 * when it arrives from a sister device), a write to the ledger, a write to the
 * file queue — and the clock, because an order ends at its deadline without
 * anybody writing anything. The reader tells when that moment is; this hook
 * sets one timer for it.
 */

import { useEffect, useState } from "react";
import { DELIVERY_QUEUE_CHANGED } from "@/app/lib/delivery-queue";
import { SENDING_LEDGER_CHANGED } from "@/app/lib/sending-ledger";
import { PENDING_FILES_CHANGED } from "@/app/lib/pending-file-store";
import { WITHDRAWAL_ECHO_CHANGED, readShownEchoes, type ShownEcho } from "@/app/lib/withdrawal-echo";
import { CIRCLE_PENDING_CHANGED } from "@/app/lib/circle-receipts";
import { GROUP_EVENT_PENDING_EVENT } from "@/app/lib/group-event-pending";

// 2076: a new Nachklang snapshot changes what a surface shows as much as a
// ledger write does. 2754: and so does a circle queue — areas, moments, the
// timeline (0.1.68, the row above the group list and the object lines).
const EVENTS = [
  DELIVERY_QUEUE_CHANGED, SENDING_LEDGER_CHANGED, PENDING_FILES_CHANGED, WITHDRAWAL_ECHO_CHANGED,
  CIRCLE_PENDING_CHANGED, GROUP_EVENT_PENDING_EVENT,
] as const;

/** Longest single timeout a browser keeps (2^31 − 1 ms); beyond it, wake and re-read. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Run `read` now, after every change and at the moment it names; hand back its
 * latest result. `key` restarts it (a different chat, a different event).
 */
export function useSendingRead<T extends { nextChangeAt: number | null }>(
  key: string,
  read: (now: number) => T | Promise<T>,
  empty: T,
): T {
  const [value, setValue] = useState<T>(empty);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let run = 0;
    const refresh = () => {
      const mine = ++run;
      void Promise.resolve()
        .then(() => read(Date.now()))
        .then((next) => {
          if (!alive || mine !== run) return;
          setValue(next);
          if (timer) clearTimeout(timer);
          timer = null;
          if (next.nextChangeAt !== null) {
            // One millisecond past the deadline: `tryingEnded` is `now >= until`.
            const wait = Math.min(Math.max(next.nextChangeAt - Date.now() + 1, 0), MAX_TIMEOUT_MS);
            timer = setTimeout(refresh, wait);
          }
        })
        .catch(() => { /* a read that fails leaves the last state standing */ });
    };
    refresh();
    for (const e of EVENTS) window.addEventListener(e, refresh);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      for (const e of EVENTS) window.removeEventListener(e, refresh);
    };
    // `read` is a new function on every render; `key` is what names its inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return value;
}

const NO_ECHOES = { echoes: [] as ShownEcho[], nextChangeAt: null };

/**
 * 2076 (0.1.68): the Nachklänge to show now — cancelled appointments, withdrawn
 * tasks and task lists whose withdrawal is not over there yet.
 */
export function useWithdrawalEchoes(): ShownEcho[] {
  return useSendingRead("withdrawal-echoes", (now) => readShownEchoes(now), NO_ECHOES).echoes;
}
