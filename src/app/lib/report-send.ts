/**
 * „Melden" — a report to Aregoland (3375bi, card 0.1.104) — `POST /support/report`.
 *
 * What the window chose goes to our server, the server opens one issue
 * „Meldung" in the private support repo (signaling-server/report-intake.js)
 * and keeps a ticket; our answer comes back like a support answer
 * (support-tickets.ts) and stands with the report, never in the support list.
 *
 * WHAT TRAVELS — readable to us, the window says so: the reported target (its
 * kind, the name this device shows for it, its Aregoland-ID — the server turns
 * it into the AL-ID), the ticked reasons, the note, and every message the
 * person chose with its sender's name and Aregoland-ID, its time and its text;
 * the media of those messages as their ORIGINALS in one zip (report-zip.ts).
 * The reporter is named by the session, never by a field. The reported person
 * learns nothing.
 *
 * NOT A ROW IN `DELIVERY_RULES` — for the reason support-message.ts gives: it
 * goes to our server, not to a person. The ticket kept on the device goes
 * through the storage door in support-tickets.ts.
 */
import { getSessionToken } from "@/app/auth/session-token";
import { getEditionInfo } from "@/app/lib/edition-version";
import type { StoredMessage } from "@/app/lib/chats";
import { chatMediaKindOf, getChatMediaBlob, fetchChatMediaOriginal } from "@/app/lib/chat-media";
import { buildZip, type ZipEntry } from "@/app/lib/report-zip";
import { recordReportTicket } from "@/app/lib/support-tickets";
import { newSupportRequestId, supportResultFromResponse, type SupportSendFailure } from "@/app/lib/support-message";
import { reportsAsk, reportsReady } from "@/app/lib/reports-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";

declare const __GIT_HASH__: string;

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

/** The reasons of the window, as the server knows them (`REPORT_REASONS`). */
export type ReportReason = "insult" | "spam" | "inappropriate" | "threat" | "mobbing" | "other";

interface ReportLimitsTable { reportReasons: ReportReason[]; reportNoteMax: number; reportMediaMax: number }
const limitsTable = (): ReportLimitsTable => reportsAsk<ReportLimitsTable>({ q: "limits" });

/** The reasons of the report window, as the server knows them (the core's `REPORT_REASONS`, 4457ae). */
export const REPORT_REASONS: readonly ReportReason[] = filledOnTouch<ReportReason[]>([], (t) => {
  t.push(...limitsTable().reportReasons);
});

/** The note's length and the media zip's size the server takes (`report-intake.js`), from the core. */
export const REPORT_LIMITS: { note: number; media: number } = filledOnTouch({ note: 0, media: 0 }, (t) => {
  const l = limitsTable();
  Object.assign(t, { note: l.reportNoteMax, media: l.reportMediaMax });
});

/** 3400: `space` — a house, reported to us for its age rating (page-report.ts). */
export type ReportTargetKind = "message" | "person" | "group" | "space";

export interface ReportTarget {
  kind: ReportTargetKind;
  /** The name this device shows for the person or group. */
  name: string;
  /** The person's Aregoland-ID (not for a group). */
  deviceId?: string | null;
}

/** One message the person chose, with whose it is. */
export interface ReportMessage {
  msg: StoredMessage;
  /** The name of its sender as this device shows it; empty for the person's own. */
  senderName: string;
  senderDeviceId?: string | null;
  /** The message that was reported (a message report marks exactly one). */
  reported?: boolean;
}

export type ReportKindWord = "text" | "photo" | "voice" | "video" | "file";

const sendAsk = <T,>(op: string, input: unknown): T => reportsAsk<T>({ q: "send", op, input: JSON.stringify(input) });
const sendText = <T,>(op: string, input: unknown): T => JSON.parse(sendAsk<string>(op, input)) as T;

/** What the core reads of a message: its own fields and the media kind the chat names (card 4). */
function msgFacts(msg: StoredMessage): Record<string, unknown> {
  return { ...msg, mediaKind: chatMediaKindOf(msg.type, msg.fileMime) };
}

/** What kind of message it is for the report — voice, photo, video, file or text. */
export function reportKindOf(msg: StoredMessage): ReportKindWord {
  return sendAsk<ReportKindWord>("kind", msgFacts(msg));
}

/** When it was written, in ms — `at`, else the stored timestamp, else 0. */
export function reportTimeOf(msg: StoredMessage): number {
  return sendAsk<number>("time", msg);
}

/**
 * The ORIGINAL bytes of a message's media: from this device's store, else
 * (a preview-only device) from the person's own cloud, else the old inline
 * form. `null` when no original is to be had — the report then says so.
 */
export async function reportMediaBytes(msg: StoredMessage): Promise<Blob | null> {
  if (msg.mediaId) {
    const held = await getChatMediaBlob(msg.mediaId).catch(() => null);
    if (held) return held;
    const url = await fetchChatMediaOriginal(msg.mediaId, "direct").catch(() => null);
    if (url) {
      try { return await (await fetch(url)).blob(); } catch { /* falls through */ }
      finally { if (url.startsWith("blob:")) URL.revokeObjectURL(url); }
    }
  }
  if (msg.fileData?.startsWith("data:")) {
    try { return await (await fetch(msg.fileData)).blob(); } catch { return null; }
  }
  return null;
}

function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export type ReportSendResult =
  | { ok: true; ticket: string | null; mediaMissing: number }
  | { ok: false; reason: SupportSendFailure | "too-large" };

/**
 * One chosen message as the report carries it — its words, whose it is and
 * when, and the ORIGINAL bytes of its media (`blob`, `null` when no original
 * was to be had). Built once (`reportItems`) and then sent (`postReport`)
 * and/or kept on the device (saved-reports.ts, 3375bj) — the same items both ways.
 */
export interface ReportItem {
  mine: boolean;
  name: string;
  deviceId: string | null;
  at: number;
  kind: ReportKindWord;
  text: string;
  reported: boolean;
  mime?: string;
  fileName?: string;
  blob?: Blob | null;
}

/** The chosen messages as items, oldest first, their media originals fetched. */
export async function reportItems(chosen: ReadonlyArray<ReportMessage>): Promise<ReportItem[]> {
  const planned = sendText<Array<ReportItem & { from: number }>>("items", { chosen: chosen.map((c) => ({ ...c, msg: msgFacts(c.msg) })) });
  const items: ReportItem[] = [];
  for (const { from, ...item } of planned) {
    items.push(item.kind !== "text" ? { ...item, mime: item.mime, fileName: item.fileName, blob: await reportMediaBytes(chosen[from].msg) } : item);
  }
  return items;
}

/** The name an item's media has inside the zip — `medien/<n>.<ext>`, n from 1. */
export function reportMediaName(n: number, item: Pick<ReportItem, "mime" | "fileName" | "blob">): string {
  // 3642bi: the ending (the type the item says, else its blob's, else the
  // file name's, else `bin`) is the core's table.
  return reportsAsk<string>({ q: "mediaName", args: JSON.stringify({ n, mime: item.mime, fileName: item.fileName, blobType: item.blob?.type }) });
}

/**
 * Sends one report. `requestId` stays the same while the same report is
 * retried, so a retry after a timeout gets the ticket that already stands.
 */
export async function postReport(input: {
  target: ReportTarget;
  reasons: ReadonlyArray<ReportReason>;
  note: string;
  items: ReadonlyArray<ReportItem>;
  locale: string;
  requestId?: string;
  /** 3375bk — the fingerprint of the kept copy; signaling checks what arrives against it. */
  proof?: string | null;
  /**
   * 3400 — a house (`target.kind === "space"`): what was seen of its page
   * (`platformPagePart`), and with copyright the name and the good faith.
   * `reasons` may then carry `copyright` too.
   */
  page?: {
    part: Record<string, unknown> | null; extraReasons?: ReadonlyArray<"copyright">; name?: string; goodFaith?: boolean;
    /** 3400at — the house itself (also without a page in hand), so Aras' „yes" in CC raises THIS house. */
    house?: { space_id: string | null; al_h_id: string | null } | null;
  } | null;
}): Promise<ReportSendResult> {
  await reportsReady();
  const token = getSessionToken();
  if (!token) return { ok: false, reason: "no-session" };
  const edition = await getEditionInfo().catch(() => null);
  const git = typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : "";
  // 4457ae: the checks, the media's names and dates, the body — the core's (reports `send`).
  const plan = sendAsk<{ refuse?: "too-long" | "too-large"; entries: Array<{ index: number; name: string; date: number }>; mediaMissing: number; head?: string; tail?: string; whole?: string; timeoutMs: number }>("post", {
    target: input.target, reasons: input.reasons, note: input.note, locale: input.locale, proof: input.proof ?? null, page: input.page ?? null,
    items: input.items.map(({ blob, ...it }) => ({ ...it, blobType: blob?.type, size: blob ? blob.size : null })),
    edition, git, now: Date.now(),
  });
  if (plan.refuse) return { ok: false, reason: plan.refuse };
  const entries: ZipEntry[] = [];
  for (const e of plan.entries) {
    entries.push({ name: e.name, bytes: new Uint8Array(await input.items[e.index].blob!.arrayBuffer()), date: new Date(e.date) });
  }
  const mediaMissing = plan.mediaMissing;
  const requestId = input.requestId ?? newSupportRequestId();
  let res: Response;
  try {
    res = await fetch(`${BASE}/support/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token, "x-support-request": requestId },
      body: plan.whole ?? `${plan.head}${JSON.stringify(base64(buildZip(entries)))}${plan.tail}`,
      signal: AbortSignal.timeout(plan.timeoutMs),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const body = (await res.json().catch(() => null)) as { error?: unknown; ticket?: unknown; attachmentsMissing?: unknown; issue?: unknown } | null;
  if (sendAsk<string | null>("answer", { status: res.status, error: body?.error ?? null }) === "too-large") return { ok: false, reason: "too-large" };
  const r = supportResultFromResponse(res.status, body?.error, body?.ticket, body?.attachmentsMissing, body?.issue);
  if (!r.ok) return r;
  if (r.ticket) recordReportTicket(r.ticket, input.target.name, r.issue ?? null);
  return { ok: true, ticket: r.ticket, mediaMissing: mediaMissing + (r.filesMissing ?? 0) };
}

/** Collects and sends in one move — the window's way when nothing is kept. */
export async function sendReport(input: {
  target: ReportTarget;
  reasons: ReadonlyArray<ReportReason>;
  note: string;
  messages: ReadonlyArray<ReportMessage>;
  locale: string;
  requestId?: string;
}): Promise<ReportSendResult> {
  const items = await reportItems(input.messages);
  return postReport({ ...input, items });
}

/**
 * 3384 — „Änderung an uns senden": the change of a sent report goes to us on
 * the SAME ticket (signaling writes it as a comment on the report's issue).
 * It carries the reasons and note as they are now and which messages stay —
 * their media already lie with the report, so none travels again.
 * `requestId` stays the same while the same change is retried.
 */
export async function postReportAmend(input: {
  ticket: string;
  target: ReportTarget;
  reasons: ReadonlyArray<ReportReason>;
  note: string;
  messages: ReadonlyArray<{ mine: boolean; name: string; deviceId: string | null; at: number; kind: ReportKindWord; text: string; reported: boolean }>;
  locale: string;
  requestId: string;
  proof?: string | null;
}): Promise<{ ok: true } | { ok: false; reason: SupportSendFailure | "too-long" | "unknown" }> {
  await reportsReady();
  const token = getSessionToken();
  if (!token) return { ok: false, reason: "no-session" };
  const edition = await getEditionInfo().catch(() => null);
  const git = typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : "";
  // 4457ae: the check and the body — the core's (reports `send`).
  const plan = sendAsk<{ refuse?: "too-long"; whole?: string }>("amend", {
    ticket: input.ticket, target: input.target, reasons: input.reasons, note: input.note, messages: input.messages,
    proof: input.proof ?? null, locale: input.locale, edition, git,
  });
  if (plan.refuse) return { ok: false, reason: plan.refuse };
  let res: Response;
  try {
    res = await fetch(`${BASE}/support/report-amend`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token, "x-support-request": input.requestId },
      body: plan.whole!,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const meaning = sendAsk<string | null>("answer", { amend: true, ok: res.ok, status: res.status });
  if (meaning === "ok") return { ok: true };
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (meaning === "unknown") return { ok: false, reason: "unknown" };
  const r = supportResultFromResponse(res.status, body?.error, undefined, undefined, undefined);
  return r.ok ? { ok: true } : r;
}
