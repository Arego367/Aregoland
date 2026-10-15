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
 * WHAT TRAVELS: the text, since 2729bc its attachments (images, PDF — the bytes
 * only, base64; the file name stays on the device), since 3295 the device's
 * diagnostics recording when the person switched „Diagnose mitsenden" on for
 * this message (support-diagnostics.ts), the shell's version plus the bundle's commit and the system (`getEditionInfo`;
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
 * 2729bc — what the window takes as attachments, mirrored from
 * signaling-server/support-attachment.js (the server decides by the bytes; this
 * only spares a person the upload of something that would be refused).
 */
export const SUPPORT_FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const SUPPORT_FILE_MAX = 10 * 1024 * 1024;
export const SUPPORT_FILES_SUM_MAX = 25 * 1024 * 1024;
export const SUPPORT_FILES_MAX = 10;

/**
 * Why a message did not arrive — each with its own sentence in the window
 * (0.1.56: the refusal says who can resolve it).
 *   `too-long`    — the input (the field says it);
 *   `rate-limited`— the person sent several just now;
 *   `daily-limit` — three tickets today already (per AL-ID);
 *   `open-limit`  — ten tickets still waiting for an answer;
 *   `no-session`  — the app is not connected to the server yet;
 *   `offline`     — no network to the server;
 *   `unavailable` — it is on us (support not set up, Forgejo down, 5xx);
 *   `file-type`   — an attachment is no image or PDF (2729bc);
 *   `file-too-large` — one attachment over 10 MB;
 *   `files-too-large` — all attachments together over 25 MB, or more than ten;
 *   `file-broken` — an attachment could not be read.
 */
export type SupportSendFailure =
  | "too-long" | "rate-limited" | "daily-limit" | "open-limit" | "no-session" | "offline" | "unavailable"
  | "file-type" | "file-too-large" | "files-too-large" | "file-broken";
/** `filesMissing`: attachments the server could not store — the message itself arrived. */
export type SupportSendResult = { ok: true; ticket: string | null; filesMissing: number } | { ok: false; reason: SupportSendFailure };

/** Which attachments may not go — checked before anything is read or sent. */
export function checkSupportFiles(files: ReadonlyArray<{ type: string; size: number }>): SupportSendFailure | null {
  if (files.length > SUPPORT_FILES_MAX) return "files-too-large";
  // 2941i: an empty type is no refusal — some pickers (Android, older
  // WebViews) hand over a valid JPEG without one. The server types every file
  // by its bytes anyway; this check only spares a person a sure refusal.
  if (files.some((f) => f.type !== "" && !(SUPPORT_FILE_TYPES as readonly string[]).includes(f.type))) return "file-type";
  if (files.some((f) => f.size > SUPPORT_FILE_MAX)) return "file-too-large";
  if (files.reduce((sum, f) => sum + f.size, 0) > SUPPORT_FILES_SUM_MAX) return "files-too-large";
  return null;
}

async function base64Of(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The server's answer as a result — exported so the mapping can be checked without a network. */
export function supportResultFromResponse(status: number, error: unknown, ticket?: unknown, missing?: unknown): SupportSendResult {
  if (status >= 200 && status < 300) {
    return {
      ok: true,
      ticket: typeof ticket === "string" && /^[0-9a-f]{32}$/.test(ticket) ? ticket : null,
      filesMissing: typeof missing === "number" && Number.isInteger(missing) && missing > 0 ? missing : 0,
    };
  }
  if (error === "attachment_type") return { ok: false, reason: "file-type" };
  if (error === "attachment_too_large") return { ok: false, reason: "file-too-large" };
  if (error === "attachments_too_large" || error === "attachments_too_many") return { ok: false, reason: "files-too-large" };
  if (error === "attachment_broken" || error === "attachment_empty") return { ok: false, reason: "file-broken" };
  // 3295 — the recording is cut to the server's limit before it goes; past it is no case a person can resolve.
  if (error === "diagnostics_too_large") return { ok: false, reason: "unavailable" };
  if (error === "text_too_long" || status === 413) return { ok: false, reason: "too-long" };
  if (error === "ticket_daily_limit") return { ok: false, reason: "daily-limit" };
  if (error === "ticket_open_limit") return { ok: false, reason: "open-limit" };
  if (status === 429) return { ok: false, reason: "rate-limited" };
  // 403 `no_al_id`: the proven session has no AL-ID yet — it comes with the next login.
  if (status === 401 || error === "no_al_id") return { ok: false, reason: "no-session" };
  return { ok: false, reason: "unavailable" };
}

/**
 * 2786d — the id of one message. The window keeps it while the same message
 * is retried, so a retry after a timeout gets the ticket that already stands
 * instead of opening a second issue; a new message gets a new id.
 */
export function newSupportRequestId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sendSupportMessage(
  text: string, locale: string, files: ReadonlyArray<File> = [], requestId: string = newSupportRequestId(),
  diagnostics = "",
): Promise<SupportSendResult> {
  const token = getSessionToken();
  if (!token) return { ok: false, reason: "no-session" };
  if (text.trim().length > SUPPORT_TEXT_MAX) return { ok: false, reason: "too-long" };
  const refused = checkSupportFiles(files);
  if (refused) return { ok: false, reason: refused };
  let attachments: Array<{ data: string }>;
  try {
    // 2941i: one file after the other — in parallel, the bytes and the
    // intermediate strings of up to 25 MB stood in memory all at once.
    attachments = [];
    for (const f of files) attachments.push({ data: await base64Of(f) });
  } catch {
    return { ok: false, reason: "file-broken" };
  }
  const edition = await getEditionInfo().catch(() => null);
  let res: Response;
  try {
    res = await fetch(`${BASE}/support/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token, "x-support-request": requestId },
      body: JSON.stringify({
        text,
        // The shell's version and the bundle's commit: „0.0.48+abc1234", on the
        // web the commit alone — a ticket then names the build it came from.
        version: [edition?.version, typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : ""].filter(Boolean).join("+"),
        platform: edition?.system ?? (edition ? "" : "web"),
        locale,
        ...(attachments.length ? { attachments } : {}),
        ...(diagnostics ? { diagnostics } : {}),
      }),
      // Up to 25 MB on a slow line takes its time.
      signal: AbortSignal.timeout(attachments.length ? 180_000 : 30_000),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  const body = (await res.json().catch(() => null)) as { error?: unknown; ticket?: unknown; attachmentsMissing?: unknown } | null;
  return supportResultFromResponse(res.status, body?.error, body?.ticket, body?.attachmentsMissing);
}
