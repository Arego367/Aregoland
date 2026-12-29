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
 *
 * FINISHED WITHOUT AN ANSWER (7237). The same reply names under `closed` the
 * requests a person finished on our side without answering; the core marks them
 * done (`doneAt`), quietly, and confirms the ones this device holds. A
 * follow-up that was still under way opens the request again.
 */
import { getSessionToken } from "@/app/auth/session-token";
import i18n from "@/i18n/i18n";
import { showAppToast } from "@/app/lib/app-toast";
import { localKey } from "@/app/lib/local-store";
// 3642bi: the list, its writers and the rules over it run in the core
// (`core/src/cards/app/reports/tickets.rs`); this file keeps the reasons, the
// network calls, the event, the toast and the dates in the app's language.
import { fromJson, jsonArg, reportsAct, reportsAsk, reportsReady } from "@/app/lib/reports-core";

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

export const TICKETS_KEY = localKey("aregoland_support_tickets", {
  stays: "device",
  why: "Was auf diesem Gerät im Support-Fenster gefragt wurde und die Antwort darauf. Die Antwort geht an das Gerät, das sie zuerst abholt; ein Support-Verlauf ist kein Gespräch, das auf jedem Gerät stehen muss.",
});

// Kept on the device: the newest 50, the older ones fall off (the core's
// `TICKETS_MAX`).

/** Fired after the list changed — the window redraws, the caller may announce new answers. */
export const SUPPORT_TICKETS_EVENT = "aregoland-support-tickets-changed";

export interface SupportAnswer {
  text: string;
  video: string | null;
  answeredAt: number;
  /** 2729ap — the manual place the answer came from; the window opens it (help link, 0.1.34). */
  section?: { file: string; heading: string } | null;
  /** 7237 — `person`: a person wrote it („Aregoland"); missing on every answer of the support AI. */
  by?: "person";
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
   * „Meine Meldungen" (card 0.1.104), and an answer to one brings no toast
   * that would open the support window on it.
   */
  report?: { name: string };
}

export interface SupportFollowup {
  text: string;
  sentAt: number;
  answer?: SupportAnswer;
}

/** One writer of the list in the core; the event follows its answer, as before. */
function ticketsAct<T = null>(action: Record<string, unknown>): T {
  const done = reportsAct<T>(action);
  if (done.event) window.dispatchEvent(new CustomEvent(SUPPORT_TICKETS_EVENT));
  return done.ret;
}

/** 3295n — the newest answer of the request (the first one, or a follow-up's). */
export function latestSupportAnswer(t: SupportTicket): SupportAnswer | null {
  return fromJson<SupportAnswer | null>(reportsAsk<string>({ q: "latest", ticket: JSON.stringify(t) }));
}

/**
 * 3295n — since when the request waits: its waiting follow-up's sending, or
 * its own. Only a number is a time; with neither (a broken record) it is
 * `null` and the row says it waits without a time (3642bt, card 0.134.4).
 */
export function supportWaitingSince(t: SupportTicket): number | null {
  const at = reportsAsk<string | null>({ q: "waitingSince", ticket: JSON.stringify(t) });
  return at === null ? null : (JSON.parse(at) as number);
}

export type SupportTicketStatus = "waiting" | "answered" | "done";

/** Done once closed; waiting while a follow-up waits; else answered once an answer came. */
export function supportTicketStatus(t: SupportTicket): SupportTicketStatus {
  return reportsAsk<SupportTicketStatus>({ q: "status", ticket: JSON.stringify(t) });
}

/** The title of a request: its first line, as the person wrote it. `null` when it was asked elsewhere. */
export function supportTicketTitle(t: SupportTicket): string | null {
  // 4457ai: the core's rule (reports `send` `ticketTitle`).
  return JSON.parse(reportsAsk<string>({ q: "send", op: "ticketTitle", input: JSON.stringify({ text: t.text }) })) as string | null;
}

/** The requests the list shows — removed ones left out. */
export function loadSupportTickets(): SupportTicket[] {
  return fromJson<SupportTicket[]>(reportsAsk<string>({ q: "tickets" }));
}

/** 3375bi — the report tickets, newest last (they are shown behind „Meine Meldungen", 0.1.104). */
export function loadReportTickets(): SupportTicket[] {
  return fromJson<SupportTicket[]>(reportsAsk<string>({ q: "reportTickets" }));
}

/** 3375bi — a report went out and has its ticket: its answer comes back to it, out of the support list. */
export function recordReportTicket(ticket: string, name: string, issue: number | null = null): void {
  ticketsAct({ op: "ticketReport", ticket, name: jsonArg(name), issue: jsonArg(issue) });
}

/** A message went out and has its ticket. */
export function recordSupportTicket(
  ticket: string, text: string, opts: { files?: string[]; diag?: boolean; filesMissing?: number; issue?: number | null } = {},
): void {
  ticketsAct({ op: "ticketRecord", ticket, text: jsonArg(text), opts: jsonArg(opts) });
}

/** 3295n — a follow-up went out in this request: it waits again. `at` left out is now. */
export function recordSupportFollowup(ticket: string, text: string, at?: number): void {
  ticketsAct({ op: "ticketFollowup", ticket, text: jsonArg(text), at: jsonArg(at) });
}

/** The thread was opened: its answer counts as read. */
export function markSupportTicketRead(ticket: string): void {
  ticketsAct({ op: "ticketRead", ticket });
}

/** „Ja, erledigt" / „Anliegen schließen" (3303o): the request is closed on this device — after its issue was closed. */
export function markSupportTicketDone(ticket: string, at?: number): void {
  ticketsAct({ op: "ticketDone", ticket, at: jsonArg(at) });
}

/** „Aus der Liste entfernen": out of the list, and a late answer stays out too. */
export function hideSupportTicket(ticket: string): void {
  ticketsAct({ op: "ticketHide", ticket });
}

/** How many requests carry an answer not shown yet — `list` limits it to some of them. */
export function unreadSupportCount(list?: SupportTicket[]): number {
  return reportsAsk<number>({ q: "unread", list: jsonArg(list) });
}

// 3295m — the request a tap on „Neue Antwort vom Support" opens. Kept beside
// the subpage target of help-target.ts (in the core since 3642bi): HelpScreen
// reads it when it builds up, and takes it once it has opened the thread.
export function requestSupportThread(ticket: string | null): void {
  reportsAct({ op: "threadRequest", ticket });
}
export function peekSupportThread(): string | null {
  return reportsAsk<string | null>({ q: "thread" });
}
export function takeSupportThread(): string | null {
  return reportsAct<string | null>({ op: "threadTake" }).ret;
}

/**
 * Merges answers into the list; returns how many were new and which requests
 * they belong to. A new answer is unread; one for a removed request is dropped.
 * Pure, for the check run.
 */
export function mergeAnswers(
  list: SupportTicket[], answers: Array<{ ticket: string } & SupportAnswer>,
): { list: SupportTicket[]; neu: number; neuTickets: string[] } {
  const r = reportsAsk<{ list: string; neu: number; neuTickets: string }>({ q: "merge", list: JSON.stringify(list), answers: JSON.stringify(answers) });
  return { list: JSON.parse(r.list) as SupportTicket[], neu: r.neu, neuTickets: JSON.parse(r.neuTickets) as string[] };
}

/**
 * 7237 — what the server's reply (`GET /support/answers`, as text) makes of a
 * list: the answers sorted in, the requests finished without one done; `held`
 * are those of them this list carries. Pure, for the check run.
 */
export function applySupportReply(list: SupportTicket[], raw: string): { list: SupportTicket[]; held: string[] } {
  const r = reportsAsk<{ list: string; held: string[] }>({ q: "close", list: JSON.stringify(list), raw });
  return { list: JSON.parse(r.list) as SupportTicket[], held: r.held };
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
    // The list lives in the core's cards module (card 0.134.5): stored once it stands.
    await reportsReady();
    try {
      const res = await fetch(`${BASE}/support/answers`, { headers: { "x-session-token": token }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return [];
      // Read, merged and stored in the core; `tickets` empty: nothing was new to store.
      const { tickets, neu } = ticketsAct<{ tickets: string[]; neu: string[] }>({ op: "answers", raw: await res.text() });
      if (!tickets.length) return [];
      // Stored first, confirmed after: a lost receipt costs a second fetch, a
      // receipt before storing could cost the answer.
      await fetch(`${BASE}/support/answers/ack`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-token": token },
        body: JSON.stringify({ tickets }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => undefined);
      return neu;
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
