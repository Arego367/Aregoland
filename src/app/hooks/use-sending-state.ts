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
import { NEST_MAIL_HELD_CHANGED } from "@/app/lib/nest/nest-mail-held";

// 2076: a new Nachklang snapshot changes what a surface shows as much as a
// ledger write does. 2754: and so does a circle queue — areas, moments, the
// timeline (0.1.68, the row above the group list and the object lines).
const EVENTS = [
  DELIVERY_QUEUE_CHANGED, SENDING_LEDGER_CHANGED, PENDING_FILES_CHANGED, WITHDRAWAL_ECHO_CHANGED,
  CIRCLE_PENDING_CHANGED, GROUP_EVENT_PENDING_EVENT,
  // 6290: a Nest holding a message makes it „Sent" (0.1.68).
  NEST_MAIL_HELD_CHANGED,
] as const;

/** Longest single timeout a browser keeps (2^31 − 1 ms); beyond it, wake and re-read. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * 3948: changes that come while a read runs are read ONCE after it, this long
 * after. Before, every change event started its own full read — the page-load
 * measuring named it on kind (Android) after a start with a full queue: 388
 * queue writes in the minute, each re-read by every surface, the ledger read
 * 24 119 times (5.4 G characters), blocks of up to 19.6 s.
 */
export const SENDING_REREAD_GAP_MS = 250;

/**
 * Run `read` now, after changes and at the moment it names; hand every result
 * to `show`. At most one read runs at a time; a burst of changes costs one more
 * read. Returns what stops it. Apart from the hook so a run can drive it (3948).
 */
export function startSendingReads<T extends { nextChangeAt: number | null }>(
  read: (now: number) => T | Promise<T>,
  show: (value: T) => void,
): () => void {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let gap: ReturnType<typeof setTimeout> | null = null;
  let reading = false;
  let changedMeanwhile = false;
  const refresh = () => {
    if (reading || gap) { changedMeanwhile = true; return; }
    reading = true;
    void Promise.resolve()
      .then(() => read(Date.now()))
      .then((next) => {
        if (!alive) return;
        show(next);
        if (timer) clearTimeout(timer);
        timer = null;
        if (next.nextChangeAt !== null) {
          // One millisecond past the deadline: `tryingEnded` is `now >= until`.
          const wait = Math.min(Math.max(next.nextChangeAt - Date.now() + 1, 0), MAX_TIMEOUT_MS);
          timer = setTimeout(refresh, wait);
        }
      })
      .catch(() => { /* a read that fails leaves the last state standing */ })
      .finally(() => {
        reading = false;
        if (!alive || !changedMeanwhile) return;
        gap = setTimeout(() => { gap = null; changedMeanwhile = false; refresh(); }, SENDING_REREAD_GAP_MS);
      });
  };
  refresh();
  for (const e of EVENTS) window.addEventListener(e, refresh);
  return () => {
    alive = false;
    if (timer) clearTimeout(timer);
    if (gap) clearTimeout(gap);
    for (const e of EVENTS) window.removeEventListener(e, refresh);
  };
}

/**
 * Run `read` now, after changes and at the moment it names; hand back its
 * latest result. `key` restarts it (a different chat, a different event).
 */
export function useSendingRead<T extends { nextChangeAt: number | null }>(
  key: string,
  read: (now: number) => T | Promise<T>,
  empty: T,
): T {
  const [value, setValue] = useState<T>(empty);

  // `read` is a new function on every render; `key` is what names its inputs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => startSendingReads(read, setValue), [key]);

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
