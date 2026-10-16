/**
 * 3347l — the worker hands a button answer of a contact request to the APP,
 * and only to the app.
 *
 * Before, it posted to the visible window, else to the first window
 * `matchAll({ includeUncontrolled: true })` named — which may be the public
 * Haus page or another page of the origin that has no listener. The message
 * went nowhere, the notification stayed, nothing happened.
 *
 * Now every window is asked in turn (the visible ones first) over a reply
 * port; the app's bridge (`installContactRequestAnswerBridge`) answers on it
 * once it took the answer. The first window that answers has it; no other
 * window gets it (two app windows must not accept twice). No answer from any
 * window → `false`, and the worker opens the request itself.
 *
 * No imports: the worker bundles it.
 */

export interface AnswerClient {
  visibilityState?: string;
  postMessage(message: unknown, transfer: Transferable[]): void;
}

/** How long one window has to say „taken". */
export const ANSWER_ACK_MS = 1_500;

function askOne(client: AnswerClient, message: unknown, waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let channel: MessageChannel;
    try { channel = new MessageChannel(); } catch { resolve(false); return; }
    const timer = setTimeout(() => { channel.port1.close(); resolve(false); }, waitMs);
    channel.port1.onmessage = () => { clearTimeout(timer); channel.port1.close(); resolve(true); };
    try {
      client.postMessage(message, [channel.port2]);
    } catch {
      clearTimeout(timer);
      channel.port1.close();
      resolve(false);
    }
  });
}

/** Hand `message` to the first window that takes it. `true` = one did. */
export async function handAnswerToApp(
  clients: readonly AnswerClient[],
  message: unknown,
  waitMs = ANSWER_ACK_MS,
): Promise<boolean> {
  const ordered = [
    ...clients.filter((c) => c.visibilityState === "visible"),
    ...clients.filter((c) => c.visibilityState !== "visible"),
  ];
  for (const client of ordered) {
    if (await askOne(client, message, waitMs)) return true;
  }
  return false;
}
