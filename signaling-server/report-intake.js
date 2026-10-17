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
  other: 'Etwas anderes',
});
const TARGET_WORD = Object.freeze({ message: 'Nachricht', person: 'Person', group: 'Gruppe' });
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

/**
 * Reads the body. Nothing is required (0.1.104: a report with no reason, no
 * message and no text is a report) — only what is there must have its form.
 * Returns `{ ok: true, value }` or `{ ok: false, error }`.
 */
export function readReportPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  const t = payload.target;
  if (!t || typeof t !== 'object' || !TARGET_WORD[t.kind]) return { ok: false, error: 'invalid_target' };
  const target = { kind: t.kind, name: oneLine(t.name, NAME_MAX), deviceId: deviceIdOf(t.deviceId) };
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
      target, reasons, note, messages, media,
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
export function reportText({ target, reasons, note, messages }, resolveAlId) {
  const al = (id) => (id ? resolveAlId(id) : null);
  const who = (name, id) => {
    const a = al(id);
    return `${name || 'ohne Namen'}${a ? ` (AL-ID ${a})` : id ? ` (Aregoland-ID ${id}, keine AL-ID)` : ''}`;
  };
  const lines = [
    `Gemeldet: ${TARGET_WORD[target.kind]} — ${who(target.name, target.deviceId)}`,
    `Gründe: ${reasons.length ? reasons.map((r) => REPORT_REASONS[r]).join(', ') : 'keine angegeben'}`,
    `Notiz: ${note ? '' : '—'}`,
  ];
  if (note) lines.push(note);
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
export function reportIssueBody(value, { ticket, alId }, resolveAlId) {
  const text = reportText(value, resolveAlId);
  const f = fenceFor(text);
  const meta = [`App: ${value.version || '?'}`, `Plattform: ${value.platform || '?'}`, `Sprache: ${value.locale || '?'}`].join(' · ');
  const al = typeof alId === 'string' && /^[A-Za-z0-9-]{3,40}$/.test(alId) ? `AL-ID: ${alId}\n` : '';
  const files = value.media ? `Anhänge: 1 (${REPORT_MEDIA_NAME})\n` : '';
  return `${f}text\n${text}\n${f}\n\n${meta}\n${ticket ? `Ticket: ${ticket}\n` : ''}${al}${files}`;
}
