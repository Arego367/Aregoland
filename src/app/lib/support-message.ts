/**
 * The support window's one way out (2729) — `POST /support/message`.
 *
 * A text goes to our server, the server opens an issue in the private support
 * repo. At once nothing comes back but „angekommen" (the same fixed sentence
 * every time) or the reason it did not arrive — no live answer, no chat. An
 * answer comes later, released by Aras (2729p/2729t), through support-tickets.ts.
 *
 * THE TICKET (2729x): the server answers with a random ticket id; it is kept on
 * the device (support-tickets.ts), and the answer comes back under it. The
 * server binds the ticket to the AL-ID of the proven session — nothing in this
 * request names the person.
 *
 * WHAT TRAVELS: the text, the shell's version plus the bundle's commit and the system (`getEditionInfo`;
 * `web` where there is no shell) and the interface language. The session token
 * goes as a header — the server needs it to know an app with an identity
 * sends, and keys its brake on it; it writes none of it into the issue.
 *
 * NOT A ROW IN `DELIVERY_RULES`: that table is the door for what goes to
 * another PERSON's devices (card 0.57); this goes to our own server, like the
 * URL request of a house, and has no target, no wake call and no queue. What is
 * kept on the device since 2729x — the ticket and its answer — goes through the
 * storage door in support-tickets.ts.
 */
import { getSessionToken } from "@/app/auth/session-token";
import { getEditionInfo } from "@/app/lib/edition-version";

/** The bundle's commit (vite `define`) — the web app has no shell version (2729ax). */
declare const __GIT_HASH__: string;

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

/** The most characters the server takes — `SUPPORT_TEXT_MAX` in signaling-server/support-intake.js. */
export const SUPPORT_TEXT_MAX = 4000;

/**
 * Why a message did not arrive — each with its own sentence in the window
 * (0.1.56: the refusal says who can resolve it).
 *   `too-long`    — the input (the field says it);
 *   `rate-limited`— the person sent several just now;
 *   `daily-limit` — three tickets today already (per AL-ID);
 *   `open-limit`  — ten tickets still waiting for an answer;
 *   `no-session`  — the app is not connected to the server yet;
 *   `offline`     — no network to the server;
 *   `unavailable` — it is on us (support not set up, Forgejo down, 5xx).
 */
export type SupportSendFailure = "too-long" | "rate-limited" | "daily-limit" | "open-limit" | "no-session" | "offline" | "unavailable";
export type SupportSendResult = { ok: true; ticket: string | null } | { ok: false; reason: SupportSendFailure };

/** The server's answer as a result — exported so the mapping can be checked without a network. */
export function supportResultFromResponse(status: number, error: unknown, ticket?: unknown): SupportSendResult {
  if (status >= 200 && status < 300) {
    return { ok: true, ticket: typeof ticket === "string" && /^[0-9a-f]{32}$/.test(ticket) ? ticket : null };
  }
  if (error === "text_too_long" || status === 413) return { ok: false, reason: "too-long" };
  if (error === "ticket_daily_limit") return { ok: false, reason: "daily-limit" };
  if (error === "ticket_open_limit") return { ok: false, reason: "open-limit" };
  if (status === 429) return { ok: false, reason: "rate-limited" };
  // 403 `no_al_id`: the proven session has no AL-ID yet — it comes with the next login.
  if (status === 401 || error === "no_al_id") return { ok: false, reason: "no-session" };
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
        // The shell's version and the bundle's commit: „0.0.48+abc1234", on the
        // web the commit alone — a ticket then names the build it came from.
        version: [edition?.version, typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : ""].filter(Boolean).join("+"),
        platform: edition?.system ?? (edition ? "" : "web"),
        locale,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const body = (await res.json().catch(() => null)) as { error?: unknown; ticket?: unknown } | null;
  return supportResultFromResponse(res.status, body?.error, body?.ticket);
}
