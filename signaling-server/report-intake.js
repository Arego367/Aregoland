// ── „Melden" — a report to Aregoland (3375bi, card 0.1.104) ─────────────────
//
// Apple's App Review 1.2 wants every chat to let a person report a user or a
// message TO US, not only block. A report travels the support intake's way
// (support-intake.js): one issue in the private support repo, a ticket row in
// `support_tickets` (kind 'report'), the answer comes back the same way. Its
// own route (`POST /support/report`) because it carries what a support message
// never does: the reported messages with sender and time, and their media as
// originals — photos, voice messages, videos, files.
//
// WHAT THE ISSUE CARRIES: the fixed title „Meldung"; one fenced text block
// written here — what was reported (message, person or group, its name and
// AL-ID), the ticked reasons, the person's note, and every message the person
// chose with sender, sender's AL-ID and time to the second (UTC); after it the
// same footer as a support request (app, platform, language, ticket, the
// reporter's AL-ID, the attachment). AL-IDs are resolved HERE from the device
// ids the app names (`resolveAlId`), never taken from the body.
//
// THE MEDIA travel as ONE zip the device packs (`meldung-medien.zip`, stored,
// not compressed — the device needs no library): Forgejo takes zip, but not
// voice formats, and a report must keep the originals as they were (no
// metadata stripped — they are evidence, and they lie in the private repo).
// Checked here by its magic number and its size only.
//
// The reported person learns nothing from any of this.

import { fenceFor } from './support-intake.js';

export const REPORT_ISSUE_TITLE = 'Meldung';
export const REPORT_MEDIA_NAME = 'meldung-medien.zip';
/** The reasons the window offers (0.1.104), by code → the word in the issue. */
export const REPORT_REASONS = Object.freeze({
  insult: 'Beleidigung oder Belästigung',
  spam: 'Spam oder Betrug',
  inappropriate: 'Nacktbilder, Gewalt oder anderes Unangemessenes',
  threat: 'Drohung oder Gefahr',
  mobbing: 'Mobbing',
  // 3400 — a house's public page: the seventh reason (DSA Art. 16, also from
  // people without an account who hold the rights).
  copyright: 'Urheberrecht oder Kopierschutz verletzt',
  other: 'Etwas anderes',
});
// 3400 — `space`: a house, reported to US for a platform matter (its age
// rating). Its page lies on the house's node, not with us (3400q).
const TARGET_WORD = Object.freeze({ message: 'Nachricht', person: 'Person', group: 'Gruppe', space: 'Haus' });
const KIND_WORD = Object.freeze({ text: '', photo: 'Foto', voice: 'Sprachnachricht', video: 'Video', file: 'Datei' });
export const REPORT_NOTE_MAX = 4000;
export const REPORT_MESSAGE_TEXT_MAX = 4000;
export const REPORT_MESSAGES_MAX = 500;
/** The zip of originals — large enough for a few videos, small enough to hold in memory once. */
export const REPORT_MEDIA_MAX = 80 * 1024 * 1024;
/** The body: the zip as base64 (×4/3) plus the messages. nginx allows a little more (120m). */
export const REPORT_BODY_MAX_BYTES = 112 * 1024 * 1024;
/** Per AL-ID, apart from support requests: a report must not use up the day of support. */
export const REPORT_TICKET_LIMITS = Object.freeze({ perDay: 20, open: 50 });
/** Per device and over all, like the support window's brakes. */
export const REPORT_LIMITS = Object.freeze({
  perDevice: { max: 10, windowMs: 10 * 60_000 },
  perDeviceDay: { max: 40, windowMs: 24 * 60 * 60_000 },
});
/** The zip's upload to Forgejo — up to 80 MB. */
export const REPORT_UPLOAD_TIMEOUT_MS = 300_000;

const NAME_MAX = 80;
/** The shape of an Aregoland-ID; whether one is real the server's `resolveAlId` decides. */
const DEVICE_ID = /^AC-[0-9A-Fa-f-]{6,60}$/;
/** A name inside the zip: `medien/<n>.<ext>` — one folder at most, no `..`. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}(?:\/[A-Za-z0-9][A-Za-z0-9_-]{0,40})?(?:\.[A-Za-z0-9]{1,8})?$/;

function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
}
function oneLine(value, max) {
  return clean(value, max).replace(/\s+/g, ' ');
}
function deviceIdOf(value) {
  return typeof value === 'string' && DEVICE_ID.test(value) ? value : null;
}

// ── 3400: a house's public page, as the reporter saw it ─────────────────────

const PAGE_SLUG = /^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/;
const PAGE_HOST = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;
const BEREICH_ID = /^[a-z][a-z0-9:_-]{0,39}$/;
const EMAIL_FORM = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
export const PUBLIC_REPORT_BODY_MAX_BYTES = 32 * 1024;
/** No account: per page and hour, and over all (3400g: the page's text says „in einer Stunde“). */
export const PUBLIC_REPORT_LIMITS = Object.freeze({
  perPage: { max: 30, windowMs: 60 * 60_000 },
  global: { max: 600, windowMs: 60 * 60_000 },
});

/**
 * The page part of a report (src/app/lib/page-report.ts `platformPagePart`):
 * the address, the house, the node, the second it was seen, the part reported
 * and its words. Rebuilt field by field; null when it has no form.
 */
export function readPagePart(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const host = typeof raw.host === 'string' && PAGE_HOST.test(raw.host) ? raw.host.toLowerCase() : '';
  let url = '';
  try {
    const u = new URL(String(raw.url ?? ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') url = u.toString().slice(0, 2000);
  } catch {}
  if (!host || !url) return null;
  const t = raw.target && typeof raw.target === 'object' ? raw.target : {};
  const block = t.kind === 'block' && typeof t.id === 'string' && BEREICH_ID.test(t.id);
  const seenAt = Number(raw.seen_at);
  return {
    url,
    host,
    slug: typeof raw.slug === 'string' && PAGE_SLUG.test(raw.slug) ? raw.slug : null,
    house: oneLine(raw.house, 120),
    spaceId: typeof raw.space_id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(raw.space_id) ? raw.space_id : null,
    alHId: typeof raw.al_h_id === 'string' && /^AL-H-[0-9A-Z]{1,16}$/.test(raw.al_h_id) ? raw.al_h_id : null,
    nodeId: typeof raw.node_id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(raw.node_id) ? raw.node_id : null,
    seenAt: Number.isFinite(seenAt) && seenAt > 0 && seenAt < 8.64e15 ? seenAt : null,
    target: block ? { kind: 'block', id: t.id, title: oneLine(t.title, 120) || null } : { kind: 'house', id: null, title: null },
    quote: clean(raw.quote, REPORT_NOTE_MAX),
  };
}

/**
 * `POST /public-report` — a report from a house's public page by someone
 * WITHOUT an account (3400x, DSA Art. 16): only the platform matter reaches
 * us (age rating, and copyright as a notice). Nothing is required; what is
 * there must have its form. No IP address is read for it.
 */
export function readPublicReport(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  const page = readPagePart(payload.page);
  if (!page) return { ok: false, error: 'invalid_page' };
  const reasons = [];
  if (payload.reasons !== undefined) {
    if (!Array.isArray(payload.reasons) || payload.reasons.length > Object.keys(REPORT_REASONS).length) return { ok: false, error: 'invalid_reasons' };
    for (const r of payload.reasons) {
      if (!Object.hasOwn(REPORT_REASONS, r)) return { ok: false, error: 'invalid_reasons' };
      if (!reasons.includes(r)) reasons.push(r);
    }
  }
  if (typeof payload.note === 'string' && payload.note.length > REPORT_NOTE_MAX * 2) return { ok: false, error: 'text_too_long' };
  const contact = typeof payload.contact === 'string' ? payload.contact.trim().slice(0, 200) : '';
  if (contact && !EMAIL_FORM.test(contact)) return { ok: false, error: 'invalid_contact' };
  return {
    ok: true,
    value: {
      page,
      reasons,
      note: clean(payload.note, REPORT_NOTE_MAX),
      name: reasons.includes('copyright') ? oneLine(payload.name, 200) || null : null,
      goodFaith: reasons.includes('copyright') && payload.good_faith === true,
      contact: contact || null,
      fingerprint: typeof payload.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(payload.fingerprint) ? payload.fingerprint : null,
    },
  };
}

/** The page's lines in an issue — what was seen, where, from which node. */
function pageLines(page) {
  const lines = [
    `Haus: ${page.house || 'ohne Namen'}${page.alHId ? ` (${page.alHId})` : ''}${page.spaceId ? ` · Haus-Kennung ${page.spaceId}` : ''}`,
    `Seite: ${page.url}`,
    `Ausgeliefert von: Knoten ${page.host}${page.nodeId ? ` (${page.nodeId})` : ''}`,
    `Gesehen: ${page.seenAt ? `${utc(page.seenAt)} UTC` : 'unbekannt'}`,
    `Gemeldet: ${page.target.kind === 'house' ? 'das ganze Haus' : `Bereich „${page.target.title || page.target.id}“`}`,
    'So sah es aus:',
  ];
  lines.push(...(page.quote ? page.quote.split('\n').map((l) => `  ${l}`) : ['  —']));
  return lines;
}

/**
 * 3400at — the house a report names, as lines AFTER the text block, where only
 * this server writes (CC reads them there and nowhere else — a line of the
 * person's note shaped like one is inside the block and never counts). CC
 * turns them into Aras' yes/no question; on yes it raises this house's age
 * rating (signaling-server/page-report-routes.js).
 */
export function houseFooter({ spaceId, name, reasons }) {
  if (!spaceId) return '';
  return `Haus-Kennung: ${spaceId}\nHaus: ${oneLine(name, 120) || 'ohne Namen'}\nGründe-Codes: ${reasons.join(',')}\n`;
}

/** The issue text of a report without account — every word written here, the person's inside it as data. */
export function publicReportText(v) {
  const lines = [
    'Meldung einer öffentlichen Seite, ohne Konto',
    ...pageLines(v.page),
    `Gründe: ${v.reasons.length ? v.reasons.map((r) => REPORT_REASONS[r]).join(', ') : 'keine angegeben'}`,
    `Notiz: ${v.note ? '' : '—'}`,
  ];
  if (v.note) lines.push(v.note);
  if (v.reasons.includes('copyright')) {
    lines.push(`Name: ${v.name || '—'}`, `Nach bestem Wissen richtig und vollständig: ${v.goodFaith ? 'ja' : 'nein'}`);
  }
  lines.push(`Antwort an: ${v.contact || '— (keine Antwort möglich)'}`);
  return lines.join('\n');
}

export function publicReportIssueBody(v, { ticket, proofLine = '' }) {
  const text = publicReportText(v);
  const f = fenceFor(text);
  const haus = houseFooter({ spaceId: v.page.spaceId, name: v.page.house, reasons: v.reasons });
  return `${f}text\n${text}\n${f}\n\nOhne Konto · keine AL-ID\n${ticket ? `Ticket: ${ticket}\n` : ''}${proofLine ? `${proofLine}\n` : ''}${haus}`;
}

/**
 * Reads the body. Nothing is required (0.1.104: a report with no reason, no
 * message and no text is a report) — only what is there must have its form.
 * Returns `{ ok: true, value }` or `{ ok: false, error }`.
 */
export function readReportPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  const t = payload.target;
  if (!t || typeof t !== 'object' || !TARGET_WORD[t.kind]) return { ok: false, error: 'invalid_target' };
  const target = { kind: t.kind, name: oneLine(t.name, NAME_MAX), deviceId: t.kind === 'space' ? null : deviceIdOf(t.deviceId) };
  // 3400 — a house: what was seen of its page (optional; reported from the
  // search a house has no page in hand), and with copyright name and good faith.
  let page = null;
  if (t.kind === 'space' && payload.page !== undefined && payload.page !== null) {
    page = readPagePart(payload.page);
    if (!page) return { ok: false, error: 'invalid_page' };
  }
  // 3400at — the house itself, also when no page was in hand (reported from
  // the search): its id lets Aras' „yes" in CC raise THIS house's age rating.
  let house = null;
  if (t.kind === 'space' && payload.house && typeof payload.house === 'object') {
    const h = payload.house;
    const spaceId = typeof h.space_id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(h.space_id) ? h.space_id : null;
    const alHId = typeof h.al_h_id === 'string' && /^AL-H-[0-9A-Z]{1,16}$/.test(h.al_h_id) ? h.al_h_id : null;
    if (spaceId || alHId) house = { spaceId, alHId };
  }
  const reasons = [];
  if (payload.reasons !== undefined) {
    if (!Array.isArray(payload.reasons) || payload.reasons.length > Object.keys(REPORT_REASONS).length) return { ok: false, error: 'invalid_reasons' };
    for (const r of payload.reasons) {
      if (!Object.hasOwn(REPORT_REASONS, r)) return { ok: false, error: 'invalid_reasons' };
      if (!reasons.includes(r)) reasons.push(r);
    }
  }
  if (typeof payload.note === 'string' && payload.note.length > REPORT_NOTE_MAX * 2) return { ok: false, error: 'text_too_long' };
  const note = clean(payload.note, REPORT_NOTE_MAX);
  const messages = [];
  if (payload.messages !== undefined) {
    if (!Array.isArray(payload.messages) || payload.messages.length > REPORT_MESSAGES_MAX) return { ok: false, error: 'invalid_messages' };
    for (const m of payload.messages) {
      if (!m || typeof m !== 'object') return { ok: false, error: 'invalid_messages' };
      const at = Number(m.at);
      if (!Number.isFinite(at) || at < 0 || at > 8.64e15) return { ok: false, error: 'invalid_messages' };
      const kind = Object.hasOwn(KIND_WORD, m.kind) ? m.kind : 'text';
      const file = typeof m.file === 'string' && FILE_NAME.test(m.file) ? m.file : null;
      messages.push({
        mine: m.mine === true,
        name: oneLine(m.name, NAME_MAX),
        deviceId: deviceIdOf(m.deviceId),
        at,
        kind,
        text: clean(m.text, REPORT_MESSAGE_TEXT_MAX),
        file,
        reported: m.reported === true,
      });
    }
  }
  let media = null;
  if (payload.media !== undefined && payload.media !== null) {
    const data = typeof payload.media === 'string' ? payload.media : '';
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return { ok: false, error: 'attachment_broken' };
    if (data.length > Math.ceil(REPORT_MEDIA_MAX / 3) * 4) return { ok: false, error: 'attachments_too_large' };
    media = Buffer.from(data, 'base64');
    // A zip starts with a local file header (PK\3\4) — or is the empty archive (PK\5\6).
    const zip = media.length >= 22 && media[0] === 0x50 && media[1] === 0x4b
      && ((media[2] === 3 && media[3] === 4) || (media[2] === 5 && media[3] === 6));
    if (!zip) return { ok: false, error: 'attachment_type' };
  }
  return {
    ok: true,
    value: {
      target, reasons, note, messages, media, page, house,
      ...(page ? { name: oneLine(payload.name, NAME_MAX * 2) || null, goodFaith: reasons.includes('copyright') && payload.good_faith === true } : {}),
      proof: typeof payload.proof === 'string' && /^[0-9a-f]{64}$/.test(payload.proof) ? payload.proof : null,
      version: oneLine(payload.version, 40),
      platform: oneLine(payload.platform, 40),
      locale: oneLine(payload.locale, 40),
    },
  };
}

function utc(ms) {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * The report as the issue's text block — written here, every word; what the
 * person wrote or sent stands inside it as data (the whole block is fenced).
 * `resolveAlId(deviceId)` gives the AL-ID the server holds, or null.
 */
export function reportText({ target, reasons, note, messages, page = null, name = null, goodFaith = false }, resolveAlId) {
  const al = (id) => (id ? resolveAlId(id) : null);
  const who = (name, id) => {
    const a = al(id);
    return `${name || 'ohne Namen'}${a ? ` (AL-ID ${a})` : id ? ` (Aregoland-ID ${id}, keine AL-ID)` : ''}`;
  };
  const lines = [
    `Gemeldet: ${TARGET_WORD[target.kind]} — ${target.kind === 'space' ? (target.name || 'ohne Namen') : who(target.name, target.deviceId)}`,
    `Gründe: ${reasons.length ? reasons.map((r) => REPORT_REASONS[r]).join(', ') : 'keine angegeben'}`,
    `Notiz: ${note ? '' : '—'}`,
  ];
  if (note) lines.push(note);
  if (page) {
    lines.push(...pageLines(page));
    if (reasons.includes('copyright')) lines.push(`Name: ${name || '—'}`, `Nach bestem Wissen richtig und vollständig: ${goodFaith ? 'ja' : 'nein'}`);
  }
  if (target.kind === 'space' && !messages.length) return lines.join('\n');
  lines.push('', messages.length ? `Nachrichten (${messages.length}, Zeit UTC):` : 'Keine Nachrichten mitgeschickt.');
  for (const m of messages) {
    const head = `[${utc(m.at)}] ${m.mine ? 'Meldende Person' : who(m.name, m.deviceId)}${m.reported ? ' ← gemeldet' : ''}:`;
    const kind = KIND_WORD[m.kind];
    lines.push(head);
    if (kind) lines.push(`  [${kind}${m.file ? `: ${m.file} im Anhang` : ', nicht mitgeschickt'}]`);
    if (m.text) lines.push(...m.text.split('\n').map((l) => `  ${l}`));
  }
  return lines.join('\n');
}

/** The issue body: the text block, then the footer support requests carry (CC reads both alike). */
export function reportIssueBody(value, { ticket, alId, proofLine = '' }, resolveAlId) {
  const text = reportText(value, resolveAlId);
  const f = fenceFor(text);
  const meta = [`App: ${value.version || '?'}`, `Plattform: ${value.platform || '?'}`, `Sprache: ${value.locale || '?'}`].join(' · ');
  const al = typeof alId === 'string' && /^[A-Za-z0-9-]{3,40}$/.test(alId) ? `AL-ID: ${alId}\n` : '';
  const files = value.media ? `Anhänge: 1 (${REPORT_MEDIA_NAME})\n` : '';
  const haus = value.target.kind === 'space'
    ? houseFooter({ spaceId: value.page?.spaceId ?? value.house?.spaceId ?? null, name: value.target.name, reasons: value.reasons })
    : '';
  return `${f}text\n${text}\n${f}\n\n${meta}\n${ticket ? `Ticket: ${ticket}\n` : ''}${al}${files}${proofLine ? `${proofLine}\n` : ''}${haus}`;
}

// ── „Meldung ergänzen" — a change of a sent report (3384, card 0.1.104) ─────
//
// The person changed a report they had sent: the reasons and note as they are
// now and which messages stay (their media lie with the report already, none
// travels again). It goes to the SAME issue as a comment; nothing about the
// report's first text changes.

/** Reads `POST /support/report-amend`: the report's own form plus its ticket, without media. */
export function readReportAmend(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  const ticket = typeof payload.ticket === 'string' && /^[0-9a-f]{32}$/.test(payload.ticket) ? payload.ticket : null;
  if (!ticket) return { ok: false, error: 'ticket_invalid' };
  if (payload.media !== undefined && payload.media !== null) return { ok: false, error: 'attachment_type' };
  const read = readReportPayload({ ...payload, page: undefined, house: undefined });
  if (!read.ok) return read;
  return { ok: true, value: { ...read.value, ticket } };
}

/** The comment for a change — the report's text block with what stands now, fenced like the issue. */
export function reportAmendBody(value, resolveAlId) {
  const text = ['Ergänzung der meldenden Person — so steht die Meldung jetzt:', reportText(value, resolveAlId)
    .replace(/\[(Foto|Sprachnachricht|Video|Datei), nicht mitgeschickt\]/g, '[$1 — liegt im Anhang der Meldung]')].join('\n');
  const f = fenceFor(text);
  const meta = [`App: ${value.version || '?'}`, `Plattform: ${value.platform || '?'}`, `Sprache: ${value.locale || '?'}`].join(' · ');
  return `${f}text\n${text}\n${f}\n\n${meta}\nTicket: ${value.ticket}\n${value.proof ? `Prüfwert der geänderten Kopie: ${value.proof}\n` : ''}`;
}

// ── Echtheit — the proof of a saved report (3375bk, card 0.1.104) ───────────
//
// When a person keeps a report, the device builds its FINGERPRINT — SHA-256
// over a canonical form of exactly what a report carries (target, reasons,
// note, every message with its words, sender, time and the SHA-256 of its
// media original) — signs it with the device's key and hands us the
// fingerprint alone (`POST /support/report-proof`). We keep fingerprint, AL-ID
// and time, never content, and confirm them. When the report reaches us later,
// we build the fingerprint again from what arrived (the media from the zip) and
// say in the issue whether it is the confirmed one: „unverändert seit <Zeit>".
//
// The canonical form is written twice — here and in the app
// (src/app/lib/report-proof.ts) — and the smoke holds both to the same bytes.

export const REPORT_PROOF_VERSION = 1;
export const REPORT_PROOF_RE = /^[0-9a-f]{64}$/;
/** What the device signs: route, its own id, the fingerprint. */
export function reportProofSignedString(deviceId, fingerprint) {
  return `aregoland/report-proof/v${REPORT_PROOF_VERSION}|${deviceId}|${fingerprint}`;
}

/**
 * The SHA-256 (hex) of every file in a STORED zip as the app packs it
 * (report-zip.ts), by name. A file the zip does not hold has no hash.
 */
export function zipEntryHashes(buf, createHash) {
  const out = new Map();
  let at = 0;
  while (buf && at + 30 <= buf.length && buf.readUInt32LE(at) === 0x04034b50) {
    const method = buf.readUInt16LE(at + 8);
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const extraLen = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const start = at + 30 + nameLen + extraLen;
    if (method !== 0 || start + size > buf.length) break;
    out.set(name, createHash('sha256').update(buf.subarray(start, start + size)).digest('hex'));
    at = start + size;
  }
  return out;
}

/** The canonical form both sides hash — from the read report (readReportPayload's `value`). */
export function reportCanonical(value, mediaHashOf) {
  return JSON.stringify({
    v: REPORT_PROOF_VERSION,
    target: { kind: value.target.kind, name: value.target.name, deviceId: value.target.deviceId ?? null },
    reasons: value.reasons,
    note: value.note,
    messages: value.messages.map((m) => ({
      mine: m.mine,
      name: m.mine ? '' : m.name,
      deviceId: m.mine ? null : (m.deviceId ?? null),
      at: m.at,
      kind: m.kind,
      text: m.text,
      media: m.kind === 'text' ? null : (m.file ? mediaHashOf(m.file) ?? null : null),
      reported: m.reported,
    })),
  });
}

export function reportFingerprint(value, mediaHashes, createHash) {
  // 3400 — a house report's copy holds the page as the node served it; that
  // copy stays with the reporter, so we cannot build its fingerprint again.
  if (value.target.kind === 'space') return null;
  return createHash('sha256').update(reportCanonical(value, (name) => mediaHashes.get(name)), 'utf8').digest('hex');
}

/**
 * The issue's line about the proof — or none when the app named no fingerprint.
 * 3384g: the confirmation is keyed on the fingerprint alone and the first one
 * stands, so two people holding the same messages share it — a confirmation
 * for another AL-ID than the reporter's is said as such, not as theirs.
 */
export function reportProofLine({ claimed, computed, row, reporterAlId = null }) {
  if (!claimed) return '';
  if (computed === null) {
    // 3400 — a page report: the copy is the reporter's; we only say what we confirmed.
    if (!row) return `Echtheit: Prüfwert ${claimed.slice(0, 16)}… ohne Bestätigung bei uns (Seiten-Meldung, die Kopie liegt beim Melder)`;
    const at = new Date(row.confirmedAt).toISOString().replace('T', ' ').slice(0, 19);
    return `Echtheit: Prüfwert ${claimed.slice(0, 16)}… bestätigt seit ${at} UTC${row.alId ? ` für AL-ID ${row.alId}` : ' (ohne Konto)'} (Seiten-Meldung, die Kopie liegt beim Melder)`;
  }
  if (claimed !== computed) return 'Echtheit: weicht vom gespeicherten Stand ab (Prüfwert stimmt nicht)';
  if (!row) return `Echtheit: Prüfwert ${claimed.slice(0, 16)}… ohne Bestätigung bei uns`;
  const since = new Date(row.confirmedAt).toISOString().replace('T', ' ').slice(0, 19);
  if (row.alId !== reporterAlId) return `Echtheit: unverändert seit ${since} UTC — aber bestätigt für eine andere AL-ID (${row.alId}), nicht für die meldende`;
  return `Echtheit: unverändert seit ${since} UTC — bestätigt für AL-ID ${row.alId}`;
}
