/**
 * 7101 — the answer to a contact frame (pairing, request, recommendation):
 * `inbox_taken`, sent once this app has dealt with it.
 *
 * The server hands such a frame to the open inbox line and keeps nothing (S2).
 * A written line is no arrival: a frozen phone keeps it open, and a frame that
 * comes while the app is torn down is gone — the sender's job had ended by then.
 * So the frame carries a `hand`, and only this answer lets the server tell the
 * sender „delivered". It is the same whatever was done with the frame (shown,
 * blocked, declined): the sender learns nothing of that. Work that failed is
 * not answered, and the frame comes again.
 *
 * One frame is handled at a time up to its first await (`use-inbox-listener.ts`),
 * so the running frame's work can be gathered here, also from the handler of a
 * further identity the frame was routed to.
 */

let running: { hand: string | null; work: Promise<unknown>[] } | null = null;

/** The gate let the running frame in: a `hand` of the server's own frame is answered. */
export function inboxFrameAdmitted(msg: { hand?: unknown }): void {
  if (running && typeof msg.hand === "string") running.hand = msg.hand;
}

/** The part of a branch that runs on after the first await; its end is the frame's end. */
export function inboxWork(work: Promise<unknown>): void {
  running?.work.push(work);
}

/** Runs `handle` for one frame and answers it on `ws` when all its work is done. */
export function answerInboxTaken(ws: WebSocket, handle: () => void): void {
  const mine: NonNullable<typeof running> = { hand: null, work: [] };
  running = mine;
  try {
    handle();
  } finally {
    running = null;
  }
  if (mine.hand === null && mine.work.length === 0) return;
  void Promise.all(mine.work).then(() => {
    if (mine.hand !== null && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "inbox_taken", hand: mine.hand }));
  }).catch((err) => console.warn("[7101] a contact frame was not dealt with — it comes again", err));
}
