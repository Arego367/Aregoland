/**
 * 5207h — a wake-up over the proven line, for a phone that cannot sign.
 *
 * WHY. The device key signs only on an unlocked phone
 * (`setUnlockedDeviceRequired`, 3712). A phone woken in the background while
 * locked could therefore send no wake-up at all: its peers were not woken and
 * the sender it should wake back was not either. In report #286 (20.11.) a
 * family round waited 5 h 31 min until the person opened the phone. Its line
 * to the server stood the whole time — the kept proof opens it while locked
 * (`ownership-proof.ts`).
 *
 * WHAT. Only when the signature failed with `device_locked`, the wake-up goes
 * as a `push_wakeup` frame on that line. The server takes the line's proven
 * identity as the sender — nothing in the frame proves anything — and runs the
 * same kinds and the same pots as `POST /push/wakeup` (`pushWakeupAfterProof`
 * in server.js). No new key is used and nothing new leaves the device: the
 * frame carries what the request carries, minus signature, stamp and key.
 * An unlocked phone keeps the signed request.
 *
 * The answer is the status the request would have got (`push_wakeup_result`),
 * matched by `req`. No line, a line without proof, or no answer in time:
 * `null` — the caller keeps its job as before.
 */

/** How long the line has to answer — the same bound as the HTTP request. */
export const LINE_WAKE_TIMEOUT_MS = 15_000;

let provenLine: WebSocket | null = null;

/** The inbox line says whether the server took its login as proven (`auth_ok`). */
export function noteProvenLine(ws: WebSocket, proven: boolean): void {
  if (proven) provenLine = ws;
  else if (provenLine === ws) provenLine = null;
}

export interface LineWakeBody {
  device_id: string;
  target_device_id: string;
  kind: string;
  chat_nonce?: string;
  chat_tags?: string[];
}

/** Sends the wake-up on the proven line; the server's status, or `null` when it could not go. */
export function wakeOverLine(body: LineWakeBody, timeoutMs = LINE_WAKE_TIMEOUT_MS): Promise<number | null> {
  const ws = provenLine;
  if (!ws || typeof WebSocket === 'undefined' || ws.readyState !== WebSocket.OPEN) return Promise.resolve(null);
  const raw = new Uint8Array(9);
  crypto.getRandomValues(raw);
  const req = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('');
  return new Promise<number | null>((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string' || !e.data.includes('push_wakeup_result')) return;
      try {
        const msg = JSON.parse(e.data) as { type?: unknown; req?: unknown; status?: unknown };
        if (msg?.type === 'push_wakeup_result' && msg.req === req && typeof msg.status === 'number') finish(msg.status);
      } catch { /* not ours */ }
    };
    const onClose = () => finish(null);
    function finish(status: number | null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws!.removeEventListener('message', onMessage);
        ws!.removeEventListener('close', onClose);
      } catch { /* a line without listeners */ }
      resolve(status);
    }
    try {
      timer = setTimeout(() => finish(null), timeoutMs);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.send(JSON.stringify({ type: 'push_wakeup', req, ...body }));
    } catch { finish(null); }
  });
}

/** Tests only: forget the line. */
export function resetProvenLineForTests(): void {
  provenLine = null;
}
