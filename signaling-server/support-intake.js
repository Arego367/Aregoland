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
// THE TITLE IS FIXED. A title is what the board shows in every overview; a
// user-chosen one would put user text in front of every seat that lists tasks.

export const SUPPORT_TEXT_MAX = 4000;
export const SUPPORT_ISSUE_TITLE = 'Support-Anliegen';
/** The body a POST may carry — the text plus three short fields, generously. */
export const SUPPORT_BODY_MAX_BYTES = 24 * 1024;

// Brakes. Per proven device: a few in a row, a ceiling per day. Per address: a
// ceiling per hour (several devices behind one address). Over all: a ceiling
// per hour, so that a flood never becomes a flood of issues.
export const SUPPORT_LIMITS = Object.freeze({
  perDevice: { max: 3, windowMs: 10 * 60_000 },
  perDeviceDay: { max: 20, windowMs: 24 * 60 * 60_000 },
  perIp: { max: 10, windowMs: 60 * 60_000 },
  global: { max: 120, windowMs: 60 * 60_000 },
});

// Per AL-ID (2729u): a few tickets a day, and only so many waiting for an answer.
export const SUPPORT_TICKET_LIMITS = Object.freeze({ perDay: 3, open: 10 });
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
  return {
    ok: true,
    value: {
      text,
      version: shortField(payload.version),
      platform: shortField(payload.platform),
      locale: shortField(payload.locale),
    },
  };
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
export function supportIssueBody({ text, version, platform, locale, ticket, alId }) {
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
  return `${f}text\n${text}\n${f}\n\n${meta}\n${ticket ? `Ticket: ${ticket}\n` : ''}${al}`;
}

/** A fresh ticket id: 128 random bits, hex — unguessable, names nobody. */
export function newTicketId(randomBytes) {
  return randomBytes(16).toString('hex');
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
  return { ok: true, value: { ticket: payload.ticket, text, video, section } };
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
 * Returns `{ ok: true, number }` or `{ ok: false, error }`.
 */
export async function createSupportIssue({ base, repo, token, fields, fetchFn = fetch, timeoutMs = 15_000 }) {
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
      body: JSON.stringify({ title: SUPPORT_ISSUE_TITLE, body: supportIssueBody(fields) }),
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
