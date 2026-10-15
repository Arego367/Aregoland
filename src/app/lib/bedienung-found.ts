/**
 * „Hast du gefunden, was du suchst?" (3295o, design Hilfe-Fenster-3295, Aras
 * 3295k: the search word goes along) — `POST /support/found`.
 *
 * Sent only on a tap of Ja or Nein. WHAT TRAVELS: the chapter (a Bedienung
 * file name) when there is one, the search word when the chapter was reached
 * from a search (or the answer is about the search hits themselves), and the
 * answer. No AL-ID, no device data; the session token goes as a header only so
 * the server's brakes have something to hold — it keeps none of it, only a
 * count per day, chapter, word and answer (signaling `bedienung_feedback`).
 *
 * NOT A ROW IN `DELIVERY_RULES`: like the support message, this goes to our
 * own server, with no person as its target (support-message.ts says why).
 */
import { getSessionToken } from "@/app/auth/session-token";

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

/** The most characters of a search word the server keeps — `FOUND_QUERY_MAX` in support-intake.js. */
export const FOUND_QUERY_MAX = 80;

export async function sendFoundFeedback(args: { chapter: string | null; query: string | null; found: boolean }): Promise<boolean> {
  const token = getSessionToken();
  if (!token) return false;
  const query = args.query?.trim().slice(0, FOUND_QUERY_MAX) || null;
  if (!args.chapter && !query) return false;
  try {
    const res = await fetch(`${BASE}/support/found`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token },
      body: JSON.stringify({ chapter: args.chapter, query, found: args.found }),
      signal: AbortSignal.timeout(15_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
