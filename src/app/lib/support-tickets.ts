/**
 * The support window's tickets and their answers on this device (2729x).
 *
 * Since Aras' 2729p the support agent answers. Sending returns a ticket id
 * (support-message.ts); the answer — written by the agent from the manual and
 * released by Aras — comes back to the person through the server, keyed by
 * their AL-ID there and never here (signaling `support_tickets`).
 *
 * THE FRAME IS ONLY A KNOCK. The server pushes `support_reply` to the person's
 * proven sessions, but a frame on the socket is no proof of who wrote it (the
 * same reasoning as `al_id_changed`, 1301e). So its content is never taken: it
 * only makes this device ask `GET /support/answers` with its own session, and
 * what that answer says is what stands in the window.
 *
 * THE RECEIPT DELETES. Once this device has stored an answer it confirms it
 * (`POST /support/answers/ack`), and the server deletes the row — the server is
 * a go-between, not a store. The answer therefore lands on the device that
 * fetches it first; a second device of the same person does not see it.
 */
import { getSessionToken } from "@/app/auth/session-token";
import i18n from "@/i18n/i18n";
import { showAppToast } from "@/app/lib/app-toast";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

const TICKETS_KEY = localKey("aregoland_support_tickets", {
  stays: "device",
  why: "Was auf diesem Gerät im Support-Fenster gefragt wurde und die Antwort darauf. Die Antwort geht an das Gerät, das sie zuerst abholt; ein Support-Verlauf ist kein Gespräch, das auf jedem Gerät stehen muss.",
});

/** Kept on the device: the newest this many, the older ones fall off. */
const TICKETS_MAX = 50;

/** Fired after the list changed — the window redraws, the caller may announce new answers. */
export const SUPPORT_TICKETS_EVENT = "aregoland-support-tickets-changed";

export interface SupportAnswer {
  text: string;
  video: string | null;
  answeredAt: number;
  /** 2729ap — the manual place the answer came from; the window opens it (help link, 0.1.34). */
  section?: { file: string; heading: string } | null;
}

export interface SupportTicket {
  ticket: string;
  /** `null` when the question was asked on another device of the same person. */
  text: string | null;
  sentAt: number;
  /** 2729bc — the file names this device sent with it (the server never sees them; they stay here). */
  files?: string[];
  answer?: SupportAnswer;
}

function isTicket(v: unknown): v is SupportTicket {
  const t = v as SupportTicket;
  return !!t && typeof t.ticket === "string" && (t.text === null || typeof t.text === "string") && typeof t.sentAt === "number";
}

export function loadSupportTickets(): SupportTicket[] {
  try {
    const raw = JSON.parse(readLocal(TICKETS_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter(isTicket) : [];
  } catch {
    return [];
  }
}

function save(list: SupportTicket[]): void {
  writeLocal(TICKETS_KEY, JSON.stringify(list.slice(-TICKETS_MAX)));
  window.dispatchEvent(new CustomEvent(SUPPORT_TICKETS_EVENT));
}

/** A message went out and has its ticket. */
export function recordSupportTicket(ticket: string, text: string, files: string[] = []): void {
  save([...loadSupportTickets(), { ticket, text, sentAt: Date.now(), ...(files.length ? { files } : {}) }]);
}

/** The server's answer entries as answers — exported so the reading can be checked without a network. */
export function readAnswers(raw: unknown): Array<{ ticket: string } & SupportAnswer> {
  const list = (raw as { answers?: unknown })?.answers;
  if (!Array.isArray(list)) return [];
  const out: Array<{ ticket: string } & SupportAnswer> = [];
  for (const a of list) {
    const x = a as Record<string, unknown>;
    if (typeof x.ticket !== "string" || !/^[0-9a-f]{32}$/.test(x.ticket)) continue;
    if (typeof x.text !== "string" || !x.text.trim()) continue;
    const video = typeof x.video === "string" && x.video.startsWith("https://") ? x.video : null;
    const s = x.section as { file?: unknown; heading?: unknown } | null | undefined;
    const section = s && typeof s.file === "string" && /^[\p{L}\p{N} _-]{1,80}\.md$/u.test(s.file) && typeof s.heading === "string" && s.heading.trim() && s.heading.length <= 160
      ? { file: s.file, heading: s.heading.trim() }
      : null;
    out.push({ ticket: x.ticket, text: x.text, video, section, answeredAt: typeof x.answered_at === "number" ? x.answered_at : Date.now() });
  }
  return out;
}

/** Merges answers into the list; returns how many were new. Pure, for the check run. */
export function mergeAnswers(list: SupportTicket[], answers: Array<{ ticket: string } & SupportAnswer>): { list: SupportTicket[]; neu: number } {
  const next = list.map((t) => ({ ...t }));
  let neu = 0;
  for (const a of answers) {
    const answer: SupportAnswer = { text: a.text, video: a.video, section: a.section ?? null, answeredAt: a.answeredAt };
    const hit = next.find((t) => t.ticket === a.ticket);
    if (hit) {
      if (!hit.answer) neu++;
      hit.answer = answer;
    } else {
      next.push({ ticket: a.ticket, text: null, sentAt: a.answeredAt, answer });
      neu++;
    }
  }
  return { list: next, neu };
}

let fetching: Promise<number> | null = null;

/**
 * Fetches the waiting answers, stores them, confirms them. Returns how many
 * were new. One fetch at a time; a failed one changes nothing and is tried
 * again at the next knock or opening.
 */
export function fetchSupportAnswers(): Promise<number> {
  if (fetching) return fetching;
  const run: Promise<number> = (async () => {
    const token = getSessionToken();
    if (!token) return 0;
    try {
      const res = await fetch(`${BASE}/support/answers`, { headers: { "x-session-token": token }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return 0;
      const answers = readAnswers(await res.json());
      if (!answers.length) return 0;
      const { list, neu } = mergeAnswers(loadSupportTickets(), answers);
      save(list);
      // Stored first, confirmed after: a lost receipt costs a second fetch, a
      // receipt before storing could cost the answer.
      await fetch(`${BASE}/support/answers/ack`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-token": token },
        body: JSON.stringify({ tickets: answers.map((a) => a.ticket) }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => undefined);
      return neu;
    } catch {
      return 0;
    }
  })();
  fetching = run;
  // 2912: reset on EVERY path, the synchronous early return without a session
  // token included. A reset inside the async body ran before the assignment
  // above and left the settled promise stuck for the whole session.
  void run.finally(() => {
    if (fetching === run) fetching = null;
  });
  return run;
}

/** Opens the support window from anywhere — App.tsx switches to Hilfe, HelpScreen to the window. */
export const OPEN_SUPPORT_EVENT = "aregoland-open-support-window";
/** The second half of the switch: HelpScreen, already open, shows the window. */
export const SUPPORT_WINDOW_SUBPAGE_EVENT = "aregoland-open-support-subpage";

/**
 * After a login and at every `support_reply` knock: fetch, and if an answer is
 * new, say so with a tappable toast — an event from elsewhere, which is what a
 * toast is for (0.1.56); a tap opens the window where the answer stands.
 */
export async function checkSupportAnswers(): Promise<void> {
  const neu = await fetchSupportAnswers();
  if (neu < 1) return;
  showAppToast({
    text: i18n.t("help.supportWindowAnswerToast"),
    type: "info",
    onClick: () => window.dispatchEvent(new CustomEvent(OPEN_SUPPORT_EVENT)),
  });
}
