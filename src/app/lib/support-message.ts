/**
 * The support window's one way out (2729) — `POST /support/message`.
 *
 * A text goes to our server, the server opens an issue in the private support
 * repo, and that is all. Nothing comes back but „angekommen" or the reason it
 * did not arrive: no ticket number, no reply channel (no agent writes to a
 * human, 2030). The window shows the same fixed sentence every time.
 *
 * WHAT TRAVELS: the text, the shell's version and system (`getEditionInfo`;
 * `web` where there is no shell) and the interface language. The session token
 * goes as a header — the server needs it to know an app with an identity
 * sends, and keys its brake on it; it writes none of it into the issue.
 *
 * NOT A ROW IN `DELIVERY_RULES`: that table is the door for what goes to
 * another PERSON's devices (card 0.57); this goes to our own server, like the
 * URL request of a house, and has no target, no wake call and no queue. Nothing
 * is stored on the device either — no draft, no history — so the storage door
 * is not asked.
 */
import { getSessionToken } from "@/app/auth/session-token";
import { getEditionInfo } from "@/app/lib/edition-version";

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

/** The most characters the server takes — `SUPPORT_TEXT_MAX` in signaling-server/support-intake.js. */
export const SUPPORT_TEXT_MAX = 4000;

/**
 * Why a message did not arrive — each with its own sentence in the window
 * (0.1.56: the refusal says who can resolve it).
 *   `too-long`    — the input (the field says it);
 *   `rate-limited`— the person sent several just now;
 *   `no-session`  — the app is not connected to the server yet;
 *   `offline`     — no network to the server;
 *   `unavailable` — it is on us (support not set up, Forgejo down, 5xx).
 */
export type SupportSendFailure = "too-long" | "rate-limited" | "no-session" | "offline" | "unavailable";
export type SupportSendResult = { ok: true } | { ok: false; reason: SupportSendFailure };

/** The server's answer as a result — exported so the mapping can be checked without a network. */
export function supportResultFromResponse(status: number, error: unknown): SupportSendResult {
  if (status >= 200 && status < 300) return { ok: true };
  if (error === "text_too_long" || status === 413) return { ok: false, reason: "too-long" };
  if (status === 429) return { ok: false, reason: "rate-limited" };
  if (status === 401) return { ok: false, reason: "no-session" };
  return { ok: false, reason: "unavailable" };
}

export async function sendSupportMessage(text: string, locale: string): Promise<SupportSendResult> {
  const token = getSessionToken();
  if (!token) return { ok: false, reason: "no-session" };
  if (text.trim().length > SUPPORT_TEXT_MAX) return { ok: false, reason: "too-long" };
  const edition = await getEditionInfo().catch(() => null);
  let res: Response;
  try {
    res = await fetch(`${BASE}/support/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token },
      body: JSON.stringify({
        text,
        version: edition?.version ?? "",
        platform: edition?.system ?? (edition ? "" : "web"),
        locale,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return supportResultFromResponse(res.status, body?.error);
}
