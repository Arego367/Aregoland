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

declare const __GIT_HASH__: string;

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

/** The reasons of the window, as the server knows them (`REPORT_REASONS`). */
export const REPORT_REASONS = ["insult", "spam", "inappropriate", "threat", "mobbing", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
/** The note's length — `REPORT_NOTE_MAX` in report-intake.js. */
export const REPORT_NOTE_MAX = 4000;
/** The media zip — `REPORT_MEDIA_MAX` in report-intake.js. */
export const REPORT_MEDIA_MAX = 80 * 1024 * 1024;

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

/** What kind of message it is for the report — voice, photo, video, file or text. */
export function reportKindOf(msg: StoredMessage): ReportKindWord {
  if (msg.type === "text" || msg.type === "call" || msg.type === "task_discussion_marker") return "text";
  if (msg.fileMime?.startsWith("video/")) return "video";
  const k = chatMediaKindOf(msg.type, msg.fileMime);
  return k === "voice" ? "voice" : k === "photo" ? "photo" : "file";
}

/** When it was written, in ms — `at`, else the stored timestamp, else 0. */
export function reportTimeOf(msg: StoredMessage): number {
  if (typeof msg.at === "number" && Number.isFinite(msg.at)) return msg.at;
  const t = Date.parse(msg.timestamp);
  return Number.isFinite(t) ? t : 0;
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
  "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/aac": "aac", "audio/mpeg": "mp3", "audio/wav": "wav",
  "application/pdf": "pdf",
};
function extOf(mime: string | undefined, name: string | undefined): string {
  const m = (mime ?? "").split(";")[0].trim().toLowerCase();
  if (EXT[m]) return EXT[m];
  const fromName = /\.([A-Za-z0-9]{1,8})$/.exec(name ?? "")?.[1];
  return fromName ? fromName.toLowerCase() : "bin";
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
  const sorted = [...chosen].sort((a, b) => reportTimeOf(a.msg) - reportTimeOf(b.msg));
  const items: ReportItem[] = [];
  for (const m of sorted) {
    const kind = reportKindOf(m.msg);
    const mine = m.msg.sender === "me";
    items.push({
      mine,
      name: mine ? "" : m.senderName,
      deviceId: mine ? null : (m.senderDeviceId ?? null),
      at: reportTimeOf(m.msg),
      kind,
      // A media message's text is its caption or file name — never the bytes.
      text: kind === "voice" ? "" : (m.msg.text || (kind === "file" ? m.msg.fileName ?? "" : "")),
      reported: !!m.reported,
      ...(kind !== "text"
        ? { mime: m.msg.fileMime, fileName: m.msg.fileName, blob: await reportMediaBytes(m.msg) }
        : {}),
    });
  }
  return items;
}

/** The name an item's media has inside the zip — `medien/<n>.<ext>`, n from 1. */
export function reportMediaName(n: number, item: Pick<ReportItem, "mime" | "fileName" | "blob">): string {
  return `medien/${n}.${extOf(item.mime || item.blob?.type, item.fileName)}`;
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
  const token = getSessionToken();
  if (!token) return { ok: false, reason: "no-session" };
  if (input.note.trim().length > REPORT_NOTE_MAX) return { ok: false, reason: "too-long" };
  const entries: ZipEntry[] = [];
  let mediaMissing = 0;
  let total = 0;
  const messages = [];
  for (const it of input.items) {
    let file: string | null = null;
    if (it.kind !== "text") {
      if (it.blob) {
        const bytes = new Uint8Array(await it.blob.arrayBuffer());
        total += bytes.length;
        if (total > REPORT_MEDIA_MAX) return { ok: false, reason: "too-large" };
        file = reportMediaName(entries.length + 1, it);
        entries.push({ name: file, bytes, date: new Date(it.at || Date.now()) });
      } else {
        mediaMissing++;
      }
    }
    messages.push({
      mine: it.mine, name: it.name, deviceId: it.deviceId, at: it.at, kind: it.kind, text: it.text,
      ...(file ? { file } : {}), reported: it.reported,
    });
  }
  const requestId = input.requestId ?? newSupportRequestId();
  const edition = await getEditionInfo().catch(() => null);
  let res: Response;
  try {
    res = await fetch(`${BASE}/support/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token, "x-support-request": requestId },
      body: JSON.stringify({
        target: { kind: input.target.kind, name: input.target.name, ...(input.target.deviceId ? { deviceId: input.target.deviceId } : {}) },
        reasons: input.page?.extraReasons?.length ? [...input.reasons, ...input.page.extraReasons] : input.reasons,
        note: input.note.trim(),
        messages,
        ...(input.page?.part ? { page: input.page.part } : {}),
        ...(input.page?.house?.space_id || input.page?.house?.al_h_id ? { house: input.page.house } : {}),
        ...(input.page?.extraReasons?.includes("copyright") ? { name: input.page.name ?? "", good_faith: input.page.goodFaith === true } : {}),
        ...(entries.length ? { media: base64(buildZip(entries)) } : {}),
        ...(input.proof ? { proof: input.proof } : {}),
        version: [edition?.version, typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : ""].filter(Boolean).join("+"),
        platform: edition?.system ?? (edition ? "" : "web"),
        locale: input.locale,
      }),
      signal: AbortSignal.timeout(entries.length ? 400_000 : 30_000),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const body = (await res.json().catch(() => null)) as { error?: unknown; ticket?: unknown; attachmentsMissing?: unknown; issue?: unknown } | null;
  if (res.status === 413 || body?.error === "attachments_too_large") return { ok: false, reason: "too-large" };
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
  const token = getSessionToken();
  if (!token) return { ok: false, reason: "no-session" };
  if (input.note.trim().length > REPORT_NOTE_MAX) return { ok: false, reason: "too-long" };
  const edition = await getEditionInfo().catch(() => null);
  let res: Response;
  try {
    res = await fetch(`${BASE}/support/report-amend`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token, "x-support-request": input.requestId },
      body: JSON.stringify({
        ticket: input.ticket,
        target: { kind: input.target.kind, name: input.target.name, ...(input.target.deviceId ? { deviceId: input.target.deviceId } : {}) },
        reasons: input.reasons,
        note: input.note.trim(),
        messages: input.messages.map((m) => ({ mine: m.mine, name: m.name, deviceId: m.deviceId, at: m.at, kind: m.kind, text: m.text, reported: m.reported })),
        ...(input.proof ? { proof: input.proof } : {}),
        version: [edition?.version, typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : ""].filter(Boolean).join("+"),
        platform: edition?.system ?? (edition ? "" : "web"),
        locale: input.locale,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.ok) return { ok: true };
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (res.status === 404) return { ok: false, reason: "unknown" };
  const r = supportResultFromResponse(res.status, body?.error, undefined, undefined, undefined);
  return r.ok ? { ok: true } : r;
}
