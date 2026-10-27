/**
 * 3480 — every request of „Schreib uns“ without the app (card 2.3.10): the
 * one door these sends go through (`send/no-own-fetch`, eslint.config.js).
 *
 *   * `GET  /support-outside/challenge` — the task to solve and the key to seal for.
 *   * `POST /support-outside/send`      — the sealed envelope with its solved task.
 *
 * NOT A ROW IN `DELIVERY_RULES`: like the support message (support-message.ts)
 * and the page report (page-report-net.ts) it goes to our server, not to a
 * person, sent by hand once, and the visitor sees the answer.
 */
import type { PublicJwk, SealedMessage } from "@/app/lib/support-outside";

const TIMEOUT_MS = 20_000;

export interface OutsideChallenge { challenge: string; bits: number; key: PublicJwk; max: { text: number; reply: number } }

/** The task, or the HTTP status that refused it (0 = no answer within `timeoutMs`). */
export async function fetchOutsideChallenge(apiBase: string, timeoutMs = TIMEOUT_MS): Promise<OutsideChallenge | number> {
  try {
    const res = await fetch(`${apiBase}/support-outside/challenge`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return res.status;
    const j = (await res.json()) as Partial<OutsideChallenge> | null;
    if (!j || typeof j.challenge !== "string" || typeof j.bits !== "number" || !j.key || !j.max) return 0;
    return j as OutsideChallenge;
  } catch {
    return 0;
  }
}

/**
 * Sends the envelope — the HTTP status and the refusal's code, 0 when nothing
 * came back. On 0 `cause` carries what the browser threw (3706: a lone
 * „HTTP 0" on Safari told nothing about why).
 */
export async function sendOutsideMessage(
  apiBase: string,
  body: { challenge: string; nonce: string; sealed: SealedMessage; website: string },
): Promise<{ status: number; error: string | null; cause?: string }> {
  try {
    const res = await fetch(`${apiBase}/support-outside/send`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return { status: res.status, error: typeof j?.error === "string" ? j.error : null };
  } catch (e) {
    return { status: 0, error: null, cause: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}
