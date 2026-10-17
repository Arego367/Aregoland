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
 *
 * ONE REQUEST, ONE THREAD (3295m, Aras 3295d, design Hilfe-Fenster-3295). The
 * list is no longer one long chat: each ticket is a request („Anliegen") with
 * its title (the first line), a state — waiting, answered, done — an unread
 * mark for a new answer, and „Ja, erledigt" closes it for good on this device.
 * „Aus der Liste entfernen" does not delete the row: it hides it, so an answer
 * that still comes is dropped instead of coming back as a request „asked on
 * another device".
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
  /** 3295b — the diagnostics recording went with it. */
  diag?: boolean;
  /** 2729bc — attachments the server could not store; the thread says so. */
  filesMissing?: number;
  /** 3295m — an answer this device has not shown yet. */
  unread?: boolean;
  /** 3295m — when the person said „Ja, erledigt" (since 3303o also „Anliegen schließen"); read-only from then on. */
  doneAt?: number;
  /** 3295m — taken out of the list; kept so a late answer is not shown either. */
  hidden?: boolean;
  /** 3295n — the Forgejo issue the request stands on; a follow-up goes there. */
  issue?: number;
  /** 3295n — „Nein, nachfragen": the follow-ups in the same request, each with its answer once it came. */
  followups?: SupportFollowup[];
  /**
   * 3375bi — a „Melden" ticket (POST /support/report), named by whom it
   * reported. It never stands in the support list: reports live behind
   * „Weitere Anliegen" (card 0.1.104), and an answer to one brings no toast
   * that would open the support window on it.
   */
  report?: { name: string };
}

export interface SupportFollowup {
  text: string;
  sentAt: number;
  answer?: SupportAnswer;
}

/** The follow-up still waiting for its answer, if any. */
function pendingFollowup(t: SupportTicket): SupportFollowup | null {
  const last = t.followups?.at(-1);
  return last && !last.answer ? last : null;
}

/** 3295n — the newest answer of the request (the first one, or a follow-up's). */
export function latestSupportAnswer(t: SupportTicket): SupportAnswer | null {
  return [...(t.followups ?? [])].reverse().find((f) => f.answer)?.answer ?? t.answer ?? null;
}

/** 3295n — since when the request waits: its own sending, or its waiting follow-up's. */
export function supportWaitingSince(t: SupportTicket): number {
  return pendingFollowup(t)?.sentAt ?? t.sentAt;
}

export type SupportTicketStatus = "waiting" | "answered" | "done";

export function supportTicketStatus(t: SupportTicket): SupportTicketStatus {
  if (t.doneAt) return "done";
  if (pendingFollowup(t)) return "waiting";
  return t.answer ? "answered" : "waiting";
}

/** The title of a request: its first line, as the person wrote it. `null` when it was asked elsewhere. */
export function supportTicketTitle(t: SupportTicket): string | null {
  if (t.text === null) return null;
  const first = t.text.split("\n").find((l) => l.trim()) ?? t.text;
  return first.trim().slice(0, 120);
}

function isTicket(v: unknown): v is SupportTicket {
  const t = v as SupportTicket;
  return !!t && typeof t.ticket === "string" && (t.text === null || typeof t.text === "string") && typeof t.sentAt === "number";
}

/** The requests the list shows — removed ones left out. */
export function loadSupportTickets(): SupportTicket[] {
  return loadAllSupportTickets().filter((t) => !t.hidden && !t.report);
}

/** 3375bi — the report tickets, newest last (they are shown behind „Weitere Anliegen", 0.1.104). */
export function loadReportTickets(): SupportTicket[] {
  return loadAllSupportTickets().filter((t) => !t.hidden && t.report);
}

/** 3375bi — a report went out and has its ticket: its answer comes back to it, out of the support list. */
export function recordReportTicket(ticket: string, name: string, issue: number | null = null): void {
  const rest = loadAllSupportTickets().filter((t) => t.ticket !== ticket);
  save([...rest, { ticket, text: null, sentAt: Date.now(), report: { name }, ...(issue ? { issue } : {}) }]);
}

function loadAllSupportTickets(): SupportTicket[] {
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
export function recordSupportTicket(
  ticket: string, text: string, opts: { files?: string[]; diag?: boolean; filesMissing?: number; issue?: number | null } = {},
): void {
  const { files = [], diag = false, filesMissing = 0, issue = null } = opts;
  const rest = loadAllSupportTickets().filter((t) => t.ticket !== ticket);
  save([...rest, {
    ticket, text, sentAt: Date.now(),
    ...(files.length ? { files } : {}), ...(diag ? { diag } : {}), ...(filesMissing ? { filesMissing } : {}),
    ...(issue ? { issue } : {}),
  }]);
}

/** 3295n — a follow-up went out in this request: it waits again. */
export function recordSupportFollowup(ticket: string, text: string, at = Date.now()): void {
  change(ticket, (t) => ({ ...t, followups: [...(t.followups ?? []), { text, sentAt: at }], unread: false }));
}

function change(ticket: string, edit: (t: SupportTicket) => SupportTicket): void {
  const list = loadAllSupportTickets();
  if (!list.some((t) => t.ticket === ticket)) return;
  save(list.map((t) => (t.ticket === ticket ? edit(t) : t)));
}

/** The thread was opened: its answer counts as read. */
export function markSupportTicketRead(ticket: string): void {
  const hit = loadAllSupportTickets().find((t) => t.ticket === ticket);
  if (hit?.unread) change(ticket, ({ unread: _u, ...t }) => t);
}

/** „Ja, erledigt" / „Anliegen schließen" (3303o): the request is closed on this device — after its issue was closed. */
export function markSupportTicketDone(ticket: string, at = Date.now()): void {
  change(ticket, (t) => ({ ...t, doneAt: at, unread: false }));
}

/** „Aus der Liste entfernen": out of the list, and a late answer stays out too. */
export function hideSupportTicket(ticket: string): void {
  change(ticket, (t) => ({ ticket: t.ticket, text: null, sentAt: t.sentAt, hidden: true }));
}

/** How many requests carry an answer not shown yet — `among` limits it to some of them. */
export function unreadSupportCount(list: SupportTicket[] = loadSupportTickets()): number {
  return list.filter((t) => t.unread).length;
}

// 3295m — the request a tap on „Neue Antwort vom Support" opens. Kept here,
// beside the subpage target of help-target.ts: HelpScreen reads it when it
// builds up, and takes it once it has opened the thread.
let pendingThread: string | null = null;
export function requestSupportThread(ticket: string | null): void {
  pendingThread = ticket;
}
export function peekSupportThread(): string | null {
  return pendingThread;
}
export function takeSupportThread(): string | null {
  const t = pendingThread;
  pendingThread = null;
  return t;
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

/**
 * Merges answers into the list; returns how many were new and which requests
 * they belong to. A new answer is unread; one for a removed request is dropped.
 * Pure, for the check run.
 */
export function mergeAnswers(
  list: SupportTicket[], answers: Array<{ ticket: string } & SupportAnswer>,
): { list: SupportTicket[]; neu: number; neuTickets: string[] } {
  const next = list.map((t) => ({ ...t }));
  const neuTickets: string[] = [];
  for (const a of answers) {
    const answer: SupportAnswer = { text: a.text, video: a.video, section: a.section ?? null, answeredAt: a.answeredAt };
    const hit = next.find((t) => t.ticket === a.ticket);
    if (hit?.hidden) continue;
    if (hit) {
      // 3295n — an answer already stored (fetched twice before its receipt) changes nothing.
      const known = [hit.answer, ...(hit.followups ?? []).map((f) => f.answer)]
        .some((x) => x && x.answeredAt === answer.answeredAt && x.text === answer.text);
      if (known) continue;
      const pending = pendingFollowup(hit);
      if (!hit.answer || pending) {
        neuTickets.push(a.ticket);
        hit.unread = true;
      }
      if (pending) {
        hit.followups = hit.followups!.map((f) => (f === pending ? { ...f, answer } : f));
      } else {
        hit.answer = answer;
      }
      // 3375bi: a report's answer stays unread for „Weitere Anliegen", but it
      // opens no support thread — it is no request of the support list.
      if (hit.report) {
        const i = neuTickets.indexOf(a.ticket);
        if (i >= 0) neuTickets.splice(i, 1);
      }
    } else {
      next.push({ ticket: a.ticket, text: null, sentAt: a.answeredAt, answer, unread: true });
      neuTickets.push(a.ticket);
    }
  }
  return { list: next, neu: neuTickets.length, neuTickets };
}

let fetching: Promise<string[]> | null = null;

/**
 * Fetches the waiting answers, stores them, confirms them. Returns the
 * requests whose answer is new. One fetch at a time; a failed one changes nothing and is tried
 * again at the next knock or opening.
 */
export function fetchSupportAnswers(): Promise<string[]> {
  if (fetching) return fetching;
  const run: Promise<string[]> = (async () => {
    const token = getSessionToken();
    if (!token) return [];
    try {
      const res = await fetch(`${BASE}/support/answers`, { headers: { "x-session-token": token }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return [];
      const answers = readAnswers(await res.json());
      if (!answers.length) return [];
      const { list, neuTickets } = mergeAnswers(loadAllSupportTickets(), answers);
      save(list);
      // Stored first, confirmed after: a lost receipt costs a second fetch, a
      // receipt before storing could cost the answer.
      await fetch(`${BASE}/support/answers/ack`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-token": token },
        body: JSON.stringify({ tickets: answers.map((a) => a.ticket) }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => undefined);
      return neuTickets;
    } catch {
      return [];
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
  if (neu.length < 1) return;
  showAppToast({
    text: i18n.t("help.supportWindowAnswerToast"),
    type: "info",
    // 3295m — one new answer opens its request, several open the list.
    onClick: () => {
      requestSupportThread(neu.length === 1 ? neu[0] : null);
      window.dispatchEvent(new CustomEvent(OPEN_SUPPORT_EVENT));
    },
  });
}

/**
 * 3295m — when something happened, as the thread and the list say it: „heute
 * 09:12" today, otherwise day, month and time — in the app language (0.1.84).
 */
export function supportWhen(ms: number, now = Date.now()): string {
  const lang = i18n.language || "de";
  const d = new Date(ms);
  const time = d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date(now).toDateString()) return i18n.t("help.supportToday", { time });
  return `${d.toLocaleDateString(lang, { day: "2-digit", month: "2-digit" })} ${time}`;
}
