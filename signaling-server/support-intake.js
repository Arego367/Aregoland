// ── The support window's intake (2729) ────────────────────────────────────
//
// What the support window in the app sends lands here and leaves as ONE issue
// in a PRIVATE Forgejo repo; CC reads it from there, sorts it with the local
// model and hands it on (server/supportIntake.ts in CC). Nothing comes back:
// the app shows one fixed sentence, whatever happens to the message later.
//
// WHAT THE ISSUE CARRIES — and what it deliberately does not:
//   • the text, fenced, so Forgejo renders no mention (`@name`), no reference
//     (`#12`) and no markup out of it — the text is data, never a command,
//     and here that starts with the issue page itself;
//   • the app version, the platform and the interface language — none of them
//     names a person, all of them help read a bug report.
//   • the AL-ID of the proven sender (2729bb, Aras) — no device id, no IP.
//
// WHY THE REPO IS PRIVATE: the code repo is readable without an account, and a
// support message often says who wrote it.
//
// THE TICKET (2729x). Since Aras' 2729p the agent answers. The issue carries a
// random ticket id; signaling keeps `ticket → AL-ID` in its own table
// (`support_tickets`) for the delivery. Since 2729bb the issue also names the
// AL-ID (Aras: he must see who wrote) — it still never reaches a model prompt.
//
// ATTACHMENTS (2729bc): images and PDFs, checked by their bytes and with the
// image metadata taken out (support-attachment.js), uploaded as attachments of
// the same issue. The body names how many and which types; a file name from
// the device never travels (it can name a person or carry text) — each file is
// called `anhang-<n>.<type>`.
//
// DIAGNOSTICS (3295): when the person switched „Diagnose mitsenden" on, the
// device's recording comes as the field `diagnostics` (plain text, the same the
// diagnostics page shares) and is stored as one more attachment of the issue,
// `diagnose.txt` — named in the same line as the files, read by Aras, never by
// the model (CC hands the model only the fenced text).
//
// THE TITLE IS FIXED. A title is what the board shows in every overview; a
// user-chosen one would put user text in front of every seat that lists tasks.
//
// THE DIAGNOSTICS REPORTS (2166, rebuilt in 3329af): `POST
// /support/diagnostics` lays the device's recording as plain TEXT in the body
// of an issue of its own (`diagnosticsReportBody`, the recording fenced first
// so CC takes it out by its fence like a request's text) — no file any more.
// Aras (3329ae): „nicht als Datei, sondern als reiner Text", so a seat can read
// it without a human opening a file. Three kinds, each its own fixed title
// (`SUPPORT_DIAG_TITLES`): `auto` (the daily send of the development phase),
// `manual` (the person tapped „Jetzt senden"), `request` (the recording a
// support message carried with „Diagnose mitsenden" — that one still travels
// as the request's `diagnose.txt` for the support agent, and comes here a
// second time as text). The body names the AL-ID of the proven caller and the
// device's pseudonym. CC's intake gives none of them a support sheet; it shows
// them as „Diagnosen" in the KZ (3329ag). Card 2.3.6.

import { ANHANG_ANZAHL_MAX, ANHANG_DATEI_MAX, ANHANG_SUMME_MAX, anhangPruefen } from './support-attachment.js';

export const SUPPORT_TEXT_MAX = 4000;
/** 3295 — the most characters of a diagnostics recording; the app cuts to it (`SUPPORT_DIAG_MAX` in support-diagnostics.ts). */
export const SUPPORT_DIAG_MAX = 500_000;
export const SUPPORT_DIAG_NAME = 'diagnose.txt';
export const SUPPORT_ISSUE_TITLE = 'Support-Anliegen';
/** 2166 — the automatic diagnostics' issue title; CC's intake knows it (server/supportIntake.ts). */
export const SUPPORT_DIAG_AUTO_TITLE = 'Diagnose (automatisch)';
/**
 * 3329af — one fixed title per kind of report. Every one starts with
 * „Diagnose (" — CC's intake keeps them all away from the support agent by
 * that prefix (server/supportIntake.ts `istDiagnoseTitel`).
 */
export const SUPPORT_DIAG_TITLES = Object.freeze({
  auto: SUPPORT_DIAG_AUTO_TITLE,
  manual: 'Diagnose (gesendet)',
  request: 'Diagnose (zum Anliegen)',
});
/** 3329af — the word the body names the kind by. */
const SUPPORT_DIAG_KIND_WORD = Object.freeze({ auto: 'automatisch', manual: 'von Hand gesendet', request: 'zum Anliegen' });
/** 2166 — a recording (≤ 500 000 characters, ≤ 2 MB as JSON) and three short fields. */
export const SUPPORT_DIAG_AUTO_BODY_MAX_BYTES = 3 * 1024 * 1024;
/**
 * 2166 — the automatic send's brakes: one per device in 20 hours (the app asks
 * after 24 — Aras 3329aj kept the daily send), per address and over all a
 * ceiling per hour against a flood.
 */
export const SUPPORT_DIAG_AUTO_LIMITS = Object.freeze({
  perDevice: { max: 1, windowMs: 20 * 60 * 60_000 },
  perIp: { max: 30, windowMs: 60 * 60_000 },
  global: { max: 600, windowMs: 60 * 60_000 },
});
/** 3329af — „Jetzt senden": a person may tap it a few times in an hour, not more. */
export const SUPPORT_DIAG_MANUAL_LIMITS = Object.freeze({
  perDevice: { max: 6, windowMs: 60 * 60_000 },
});
/**
 * The body a POST may carry — the text, three short fields and since 2729bc
 * the attachments as base64 (25 MB → ≈ 33.4 MiB), since 3295 a diagnostics
 * text (≤ 500 000 characters, ≤ 2 MB as JSON), generously. nginx's wall for
 * this path stands above it (40m, deploy/nginx/snippets/aregoland-api-locations.conf).
 */
export const SUPPORT_BODY_MAX_BYTES = 36 * 1024 * 1024;

// Flood brakes, not a cap on a person's requests (3504h, Aras: none of those).
// Per proven device: a few in a row. Per address: a ceiling per hour (several
// devices behind one address). Over all: a ceiling per hour, so that a flood
// never becomes a flood of issues.
export const SUPPORT_LIMITS = Object.freeze({
  perDevice: { max: 3, windowMs: 10 * 60_000 },
  perIp: { max: 10, windowMs: 60 * 60_000 },
  global: { max: 120, windowMs: 60 * 60_000 },
});

/**
 * 2786d — all attachments of one message share this deadline. With the 30 s
 * for the issue the request stays at ≤ 120 s, inside the 180 s of nginx's
 * proxy_read_timeout and of the app's abort; what does not make it counts as
 * missing, and the app says so. A smoke may shorten it (NODE_ENV=test only).
 */
export const SUPPORT_UPLOAD_BUDGET_MS =
  (process.env.NODE_ENV === 'test' && Number(process.env.SUPPORT_UPLOAD_BUDGET_MS)) || 90_000;

/**
 * 2786d — the app's id for one message, from the `x-support-request` header:
 * 32 hex characters, or absent (an older app). `null` when absent, `false`
 * when present but malformed.
 */
export function readSupportRequestId(value) {
  if (value === undefined) return null;
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : false;
}

/** A reply is held for its person at most this long, answered or not. */
export const SUPPORT_TICKET_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const SUPPORT_REPLY_MAX = 2000;
const VIDEO_URL_MAX = 300;

const SHORT_FIELD_MAX = 40;

/** A short descriptive field (version, platform, language): printable, one line, short — or empty. */
function shortField(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[^\w.\-+ ]/g, '').trim().slice(0, SHORT_FIELD_MAX);
}

/**
 * Reads the request body into what may become an issue. Returns
 * `{ ok: true, value }` or `{ ok: false, error }` with the code the app shows a
 * sentence for.
 */
export function readSupportPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  const raw = typeof payload.text === 'string' ? payload.text : '';
  // Line ends unified, control characters out (tab and newline stay).
  const text = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (!text) return { ok: false, error: 'text_empty' };
  if (text.length > SUPPORT_TEXT_MAX) return { ok: false, error: 'text_too_long' };
  const files = readAttachments(payload.attachments);
  if (!files.ok) return files;
  const diag = readDiagnostics(payload.diagnostics);
  if (!diag.ok) return diag;
  if (diag.value) files.value.push({ buf: Buffer.from(diag.value, 'utf8'), mime: 'text/plain', name: SUPPORT_DIAG_NAME });
  return {
    ok: true,
    value: {
      text,
      version: shortField(payload.version),
      platform: shortField(payload.platform),
      locale: shortField(payload.locale),
      attachments: files.value,
    },
  };
}

/**
 * `attachments: [{ data: <base64> }, …]` into checked files — all of them or a
 * refusal: one bad file refuses the message before any issue exists, so a
 * person never gets „angekommen" for half of what they sent.
 */
function readAttachments(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: 'invalid_json' };
  if (raw.length > ANHANG_ANZAHL_MAX) return { ok: false, error: 'attachments_too_many' };
  const value = [];
  let sum = 0;
  for (const item of raw) {
    const data = typeof item?.data === 'string' ? item.data : '';
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return { ok: false, error: 'attachment_broken' };
    // Size before decoding: a 10-MB file is ≤ 13 981 016 base64 characters.
    if (data.length > Math.ceil(ANHANG_DATEI_MAX / 3) * 4) return { ok: false, error: 'attachment_too_large' };
    const checked = anhangPruefen(Buffer.from(data, 'base64'));
    if (!checked.ok) return checked;
    sum += checked.buf.length;
    if (sum > ANHANG_SUMME_MAX) return { ok: false, error: 'attachments_too_large' };
    value.push({ buf: checked.buf, mime: checked.mime, name: `anhang-${value.length + 1}.${checked.endung}` });
  }
  return { ok: true, value };
}

/**
 * 3295 — the diagnostics text: control characters out (tab and newline stay),
 * empty is none. Plain text, stored as a file and never rendered by Forgejo
 * into the issue page.
 */
function readDiagnostics(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: '' };
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_json' };
  if (raw.length > SUPPORT_DIAG_MAX) return { ok: false, error: 'diagnostics_too_large' };
  const value = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  return { ok: true, value };
}

/**
 * 2166 — the daily send's body: the recording (required) and the three short
 * fields. Returns `{ ok: true, value }` or `{ ok: false, error }`.
 */
export function readDiagnosticsReport(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  const diag = readDiagnostics(payload.diagnostics);
  if (!diag.ok) return diag;
  if (!diag.value) return { ok: false, error: 'diagnostics_empty' };
  return {
    ok: true,
    value: {
      diagnostics: diag.value,
      // 3329af — „manual" only when the app says so; an older app sends no
      // kind and is the automatic send it always was.
      kind: payload.kind === 'manual' ? 'manual' : 'auto',
      version: shortField(payload.version),
      platform: shortField(payload.platform),
      locale: shortField(payload.locale),
    },
  };
}

/**
 * 2166 — the device's pseudonym on a daily report: the same device gives the
 * same eight characters, nobody gets the device id back from them.
 */
export function diagnosticsDeviceTag(createHash, deviceId) {
  return createHash('sha256').update(`diagnose-auto\0${deviceId}`).digest('hex').slice(0, 8);
}

/**
 * 3329af — a report's issue body: the recording FENCED FIRST (CC takes it out
 * by its fence, `text` as the info string, like a request's text), then the
 * lines CC reads: meta, kind, AL-ID (from the proven session, never from the
 * body), the device's pseudonym and — for a request's recording — the issue
 * of that request. No file: Aras wants it as plain text (3329ae).
 */
export function diagnosticsReportBody({ diagnostics, version, platform, locale, device, kind = 'auto', alId = null, requestIssue = null }) {
  const meta = [
    `App: ${version || '?'}`,
    `Plattform: ${platform || '?'}`,
    `Sprache: ${locale || '?'}`,
  ].join(' · ');
  const text = typeof diagnostics === 'string' ? diagnostics : '';
  const f = fenceFor(text);
  const al = typeof alId === 'string' && /^[A-Za-z0-9-]{3,40}$/.test(alId) ? `AL-ID: ${alId}\n` : '';
  const anliegen = Number.isInteger(requestIssue) && requestIssue > 0 ? `Anliegen: #${requestIssue}\n` : '';
  return `${f}text\n${text}\n${f}\n\n${meta}\n`
    + `Art: ${SUPPORT_DIAG_KIND_WORD[kind] ?? SUPPORT_DIAG_KIND_WORD.auto}\n`
    + al
    + `Gerät: ${/^[0-9a-f]{8}$/.test(device ?? '') ? device : '?'}\n`
    + anliegen;
}

/** A fence no line of the text can close early. */
export function fenceFor(text) {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(m => m.length));
  return '`'.repeat(longest + 1);
}

/**
 * The issue body. The first block is the text and nothing else — CC takes it
 * out by its fence (`text` as the info string), so the footer never reaches
 * the classifier.
 */
export function supportIssueBody({ text, version, platform, locale, ticket, alId, attachments }) {
  const f = fenceFor(text);
  const meta = [
    `App: ${version || '?'}`,
    `Plattform: ${platform || '?'}`,
    `Sprache: ${locale || '?'}`,
  ].join(' · ');
  // 2729bb — Aras: the AL-ID stands with the ticket, so he sees who wrote. It
  // comes from the proven session (the caller of `supportIssueBody` passes
  // it), never from the body, and stands after the text like meta and ticket.
  const al = typeof alId === 'string' && /^[A-Za-z0-9-]{3,40}$/.test(alId) ? `AL-ID: ${alId}\n` : '';
  // 2729bc — how many files belong to it, so a missing upload is visible.
  const files = Array.isArray(attachments) && attachments.length
    ? `Anhänge: ${attachments.length} (${attachments.map(a => a.name).join(', ')})\n`
    : '';
  return `${f}text\n${text}\n${f}\n\n${meta}\n${ticket ? `Ticket: ${ticket}\n` : ''}${al}${files}`;
}

/** A fresh ticket id: 128 random bits, hex — unguessable, names nobody. */
export function newTicketId(randomBytes) {
  return randomBytes(16).toString('hex');
}

/**
 * 2786d — the ticket of a message the app named with a request id: the same
 * AL-ID and the same id give the same ticket, so a retry finds the row that
 * already stands without the server keeping a second identifier for it. The
 * request id is 128 random bits from the device; nobody can aim at another
 * person's ticket, because the AL-ID of the proven caller goes into the hash.
 */
export function ticketIdForRequest(createHash, alId, requestId) {
  return createHash('sha256').update(`support-ticket\0${alId}\0${requestId}`).digest('hex').slice(0, 32);
}

export function isTicketId(value) {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
}

/**
 * A reply as CC hands it over: the ticket, the text (written by the agent from
 * the manual and released by Aras), at most one https video link. Returns
 * `{ ok: true, value }` or `{ ok: false, error }`.
 */
export function readSupportReply(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  if (!isTicketId(payload.ticket)) return { ok: false, error: 'ticket_invalid' };
  const text = typeof payload.text === 'string' ? payload.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) return { ok: false, error: 'text_empty' };
  if (text.length > SUPPORT_REPLY_MAX) return { ok: false, error: 'text_too_long' };
  let video = null;
  if (payload.video !== undefined && payload.video !== null && payload.video !== '') {
    let u = null;
    try { u = new URL(String(payload.video)); } catch { /* checked below */ }
    if (!u || u.protocol !== 'https:' || String(payload.video).length > VIDEO_URL_MAX) return { ok: false, error: 'video_invalid' };
    video = u.toString();
  }
  // 2729ap — the manual place the answer links to in the app: a file name of
  // the Bedienung and a heading, plain text. Anything else is refused, never
  // passed on — the app turns it into its own help link, not into an address.
  let section = null;
  if (payload.section !== undefined && payload.section !== null) {
    const s = payload.section;
    const file = typeof s?.file === 'string' ? s.file : '';
    const heading = typeof s?.heading === 'string' ? s.heading : '';
    if (!/^[\p{L}\p{N} _-]{1,80}\.md$/u.test(file) || !heading.trim() || heading.length > 160 || /[\n\r<>]/.test(heading)) {
      return { ok: false, error: 'section_invalid' };
    }
    section = { file, heading: heading.trim() };
  }
  // 6984f — who wrote it: `person` for an answer a human wrote himself; every
  // other one (and all before) came from the support AI, released by a human.
  const by = payload.by === 'person' ? 'person' : null;
  return { ok: true, value: { ticket: payload.ticket, text, video, section, by } };
}

/** `Authorization: Bearer <token>` against the configured token, in constant time. */
export function bearerMatches(header, token, timingSafeEqual) {
  if (!token) return false;
  const m = /^Bearer\s+(.+)$/.exec(String(header || '').trim());
  if (!m) return false;
  const a = Buffer.from(m[1]);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Creates the issue. `fetchFn` is injected so a check run needs no Forgejo.
 * A support message passes its `fields`; the daily diagnostics (2166) pass
 * their own `title` and `body`. Returns `{ ok: true, number }` or `{ ok: false, error }`.
 */
export async function createSupportIssue({
  base, repo, token, fields, title = SUPPORT_ISSUE_TITLE, body = undefined, fetchFn = fetch, timeoutMs = 15_000,
}) {
  if (!token || !repo) return { ok: false, error: 'support_not_configured' };
  let res;
  try {
    res = await fetchFn(`${base}/api/v1/repos/${repo}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `token ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title, body: body ?? supportIssueBody(fields) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, error: 'support_unreachable' };
  }
  if (!res.ok) return { ok: false, error: 'support_unreachable' };
  let issue = null;
  try { issue = await res.json(); } catch { /* the issue stands; its number is only for the log */ }
  return { ok: true, number: Number.isInteger(issue?.number) ? issue.number : null };
}

// ── The follow-up (3295n) ──────────────────────────────────────────────────
//
// Aras chose (3295k): „Nein, nachfragen" under an answer writes into the SAME
// request. On Forgejo that is a comment on the request's issue; the ticket
// stays the same, so the next released answer reaches the same thread in the
// app. The comment is built like the issue: the text fenced first (CC reads it
// by its fence, `textAusIssue`), then one marker line CC finds it by.

/** The marker line of a follow-up comment — `Nachfrage zu Ticket: <ticket>` (CC reads it). */
export const SUPPORT_FOLLOWUP_MARK = 'Nachfrage zu Ticket:';

export function supportFollowupBody({ text, ticket }) {
  const f = fenceFor(text);
  return `${f}text\n${text}\n${f}\n\n${SUPPORT_FOLLOWUP_MARK} ${ticket}\n`;
}

/**
 * `{ ticket, issue, text }` into what may become a follow-up, or the code the
 * app shows a sentence for. The text is cleaned like a message's.
 */
export function readSupportFollowup(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  if (!isTicketId(payload.ticket)) return { ok: false, error: 'ticket_invalid' };
  if (!Number.isInteger(payload.issue) || payload.issue < 1) return { ok: false, error: 'issue_invalid' };
  const read = readSupportPayload({ text: payload.text });
  if (!read.ok) return read;
  return { ok: true, value: { ticket: payload.ticket, issue: payload.issue, text: read.value.text } };
}

/**
 * Does this issue carry this ticket? Asked when the ticket's row at signaling
 * is gone (24 h after its answer was fetched): the ticket — 128 random bits
 * only the sending device ever held — together with its issue is the proof
 * that the caller wrote it. `true`, `false`, or `null` when Forgejo did not answer.
 */
export async function issueCarriesTicket({ base, repo, token, issue, ticket, requireOpen = false, missing = false, fetchFn = fetch, timeoutMs = 15_000 }) {
  if (!token || !repo) return null;
  let res;
  try {
    res = await fetchFn(`${base}/api/v1/repos/${repo}/issues/${issue}`, {
      headers: { Authorization: `token ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return null;
  }
  // 3384i: `missing` is what a deleted issue answers — `false` unless the caller tells it apart.
  if (res.status === 404) return missing;
  if (!res.ok) return null;
  let it = null;
  try { it = await res.json(); } catch { return null; }
  // 3303o — a request its writer closed takes no follow-up any more.
  if (requireOpen && it?.state === 'closed') return false;
  return String(it?.body ?? '').split('\n').includes(`Ticket: ${ticket}`);
}

/** Writes the follow-up as a comment on the issue. `{ ok: true, id }` or `{ ok: false, error }`. */
export async function createSupportComment({ base, repo, token, issue, body, fetchFn = fetch, timeoutMs = 15_000 }) {
  if (!token || !repo) return { ok: false, error: 'support_not_configured' };
  let res;
  try {
    res = await fetchFn(`${base}/api/v1/repos/${repo}/issues/${issue}/comments`, {
      method: 'POST',
      headers: { Authorization: `token ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, error: 'support_unreachable' };
  }
  if (!res.ok) return { ok: false, error: 'support_unreachable' };
  let c = null;
  try { c = await res.json(); } catch { /* the comment stands */ }
  return { ok: true, id: Number.isInteger(c?.id) ? c.id : null };
}

// ── The writer closes the request (3303o) ──────────────────────────────────
//
// Aras (3303n): a person closes their own request in the app — waiting or
// answered. On Forgejo that closes the request's issue; CC reads the closed
// state and stops the agent and the draft for it (server/supportIntake.ts).

/** `{ ticket, issue }` into a request to close, or the error code. Pure. */
export function readSupportDone(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  if (!isTicketId(payload.ticket)) return { ok: false, error: 'ticket_invalid' };
  if (!Number.isInteger(payload.issue) || payload.issue < 1) return { ok: false, error: 'issue_invalid' };
  return { ok: true, value: { ticket: payload.ticket, issue: payload.issue } };
}

/** Closes the issue. `{ ok: true }` or `{ ok: false, error }`; an issue already closed is closed. */
export async function closeSupportIssue({ base, repo, token, issue, fetchFn = fetch, timeoutMs = 15_000 }) {
  if (!token || !repo) return { ok: false, error: 'support_not_configured' };
  let res;
  try {
    res = await fetchFn(`${base}/api/v1/repos/${repo}/issues/${issue}`, {
      method: 'PATCH',
      headers: { Authorization: `token ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'closed' }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, error: 'support_unreachable' };
  }
  return res.ok ? { ok: true } : { ok: false, error: 'support_unreachable' };
}

// ── „Hast du gefunden, was du suchst?" (3295o) ─────────────────────────────
//
// Under the search hits on the Help card and at the end of every chapter of
// the Bedienung: Ja or Nein, sent only on a tap. What comes: the chapter (a
// Bedienung file name), the search word when the chapter was reached from a
// search, and the answer — no AL-ID, no device, nothing stored about who. The
// server keeps counts per UTC day (`bedienung_feedback`, 90 days), CC reads
// them with the reply token for Aras' support tab.

export const FOUND_QUERY_MAX = 80;
export const FOUND_LIMITS = Object.freeze({
  perDevice: { max: 30, windowMs: 60 * 60_000 },
  perIp: { max: 60, windowMs: 60 * 60_000 },
});
export const FOUND_RETENTION_DAYS = 90;

/** `{ chapter, query, found }` into what may be counted, or the error code. Pure. */
export function readFoundFeedback(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  if (typeof payload.found !== 'boolean') return { ok: false, error: 'found_invalid' };
  let chapter = '';
  if (payload.chapter !== undefined && payload.chapter !== null) {
    if (typeof payload.chapter !== 'string' || !/^[\p{L}\p{N} _-]{1,80}\.md$/u.test(payload.chapter)) return { ok: false, error: 'chapter_invalid' };
    chapter = payload.chapter;
  }
  let query = '';
  if (payload.query !== undefined && payload.query !== null) {
    if (typeof payload.query !== 'string') return { ok: false, error: 'query_invalid' };
    query = payload.query.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, FOUND_QUERY_MAX);
  }
  if (!chapter && !query) return { ok: false, error: 'nothing_to_count' };
  return { ok: true, value: { chapter, query, found: payload.found } };
}
