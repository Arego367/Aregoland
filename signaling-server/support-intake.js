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
//   • NO Aregoland-ID, no device id, no IP. The session token below proves
//     that an app with an identity sends; WHO it is does not travel. There is
//     no reply channel (no agent writes to a human, 2030), so nobody needs it.
//
// WHY THE REPO IS PRIVATE: the code repo is readable without an account, and a
// support message often says who wrote it.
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
export function supportIssueBody({ text, version, platform, locale }) {
  const f = fenceFor(text);
  const meta = [
    `App: ${version || '?'}`,
    `Plattform: ${platform || '?'}`,
    `Sprache: ${locale || '?'}`,
  ].join(' · ');
  return `${f}text\n${text}\n${f}\n\n${meta}\n`;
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
