// ── Reports that reach Aregoland — only about a PUBLIC page (3400, 6137) ────
//
// Reporting stays with you (Vision 1B.2B.3G, Aras 6137e): what a person
// reports from a chat, a contact or a group stays on their own device and
// never comes to us. Only a report about a HOUSE still reaches us — its
// public page, its age rating (DSA Art. 16; Aras 6137e Q1518): its content is
// public anyway, and the age rating is our lever. Without an account through
// `POST /public-report` (page-report-routes.js, ticket kind 'report', no
// AL-ID), from the app through `POST /support/report` with the target `space`
// (readHouseReport below, ticket kind 'house'); every other target there is
// refused (410) before anything is stored. Each becomes one issue „Meldung" in
// the private support repo.
//
// What stays besides: the proof of a saved copy — its fingerprint alone
// (`POST /support/report-proof`, below).

import { fenceFor } from './support-intake.js';

export const REPORT_ISSUE_TITLE = 'Meldung';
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
export const REPORT_NOTE_MAX = 4000;


function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
}
function oneLine(value, max) {
  return clean(value, max).replace(/\s+/g, ' ');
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

// ── A house reported from the app (3400, kept by 6137) ──────────────────────
//
// `POST /support/report` takes only this since 6137: a house, reported to us
// for its age rating, with what was seen of its PUBLIC page (optional: from
// the search a house has no page in hand). No messages, no media — a report
// from a chat, a contact or a group stays on the person's device and is
// refused (410) before anything is stored. Nothing is required; what is there
// must have its form.

/** The body may hold a page's words and a note — never media. */
export const HOUSE_REPORT_BODY_MAX_BYTES = 64 * 1024;
/** Per device in a row, like the support window's flood brakes — no cap per person (3504h). */
export const HOUSE_REPORT_LIMITS = Object.freeze({
  perDevice: { max: 10, windowMs: 10 * 60_000 },
});

/** Reads `POST /support/report`: `{ ok: true, value }`, `{ ok: false, error }`, or `{ ok: false, gone: true }` for anything but a house. */
export function readHouseReport(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'invalid_json' };
  const t = payload.target;
  if (!t || typeof t !== 'object' || t.kind !== 'space') return { ok: false, gone: true };
  if ((Array.isArray(payload.messages) && payload.messages.length) || (payload.media !== undefined && payload.media !== null)) return { ok: false, gone: true };
  let page = null;
  if (payload.page !== undefined && payload.page !== null) {
    page = readPagePart(payload.page);
    if (!page) return { ok: false, error: 'invalid_page' };
  }
  // 3400at — the house itself, also when no page was in hand: its id lets
  // Aras' „yes" in CC raise THIS house's age rating.
  let house = null;
  if (payload.house && typeof payload.house === 'object') {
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
  return {
    ok: true,
    value: {
      name: oneLine(t.name, 80),
      reasons,
      note: clean(payload.note, REPORT_NOTE_MAX),
      page,
      house,
      ...(page ? { reporterName: oneLine(payload.name, 160) || null, goodFaith: reasons.includes('copyright') && payload.good_faith === true } : {}),
      proof: typeof payload.proof === 'string' && /^[0-9a-f]{64}$/.test(payload.proof) ? payload.proof : null,
      version: oneLine(payload.version, 40),
      platform: oneLine(payload.platform, 40),
      locale: oneLine(payload.locale, 40),
    },
  };
}

/** The issue body of a house reported from the app: the text block, then the footer support requests carry. */
export function houseReportIssueBody(v, { ticket, alId, proofLine = '' }) {
  const lines = [
    `Gemeldet: Haus — ${v.name || 'ohne Namen'}`,
    `Gründe: ${v.reasons.length ? v.reasons.map((r) => REPORT_REASONS[r]).join(', ') : 'keine angegeben'}`,
    `Notiz: ${v.note ? '' : '—'}`,
  ];
  if (v.note) lines.push(v.note);
  if (v.page) {
    lines.push(...pageLines(v.page));
    if (v.reasons.includes('copyright')) lines.push(`Name: ${v.reporterName || '—'}`, `Nach bestem Wissen richtig und vollständig: ${v.goodFaith ? 'ja' : 'nein'}`);
  }
  const text = lines.join('\n');
  const f = fenceFor(text);
  const meta = [`App: ${v.version || '?'}`, `Plattform: ${v.platform || '?'}`, `Sprache: ${v.locale || '?'}`].join(' · ');
  const al = typeof alId === 'string' && /^[A-Za-z0-9-]{3,40}$/.test(alId) ? `AL-ID: ${alId}\n` : '';
  const haus = houseFooter({ spaceId: v.page?.spaceId ?? v.house?.spaceId ?? null, name: v.name, reasons: v.reasons });
  return `${f}text\n${text}\n${f}\n\n${meta}\n${ticket ? `Ticket: ${ticket}\n` : ''}${al}${proofLine ? `${proofLine}\n` : ''}${haus}`;
}

/** The issue's line about a page report's proof — the copy stays with the reporter; we only say what we confirmed. */
export function pageProofLine(claimed, row) {
  if (!claimed) return '';
  if (!row) return `Echtheit: Prüfwert ${claimed.slice(0, 16)}… ohne Bestätigung bei uns (Seiten-Meldung, die Kopie liegt beim Melder)`;
  return `Echtheit: Prüfwert ${claimed.slice(0, 16)}… bestätigt seit ${utc(row.confirmedAt)} UTC${row.alId ? ` für AL-ID ${row.alId}` : ' (ohne Konto)'} (Seiten-Meldung, die Kopie liegt beim Melder)`;
}

function utc(ms) {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

// ── Echtheit — the proof of a saved report (3375bk, card 0.1.104) ───────────
//
// When a person keeps a report, the device builds its FINGERPRINT — SHA-256
// over a canonical form of exactly what a report carries (target, reasons,
// note, every message with its words, sender, time and the SHA-256 of its
// media original) — signs it with the device's key and hands us the
// fingerprint alone (`POST /support/report-proof`). We keep fingerprint, AL-ID
// and time, never content, and confirm them, so police or a court can check
// later that the copy the person brings is unchanged (/evidence/check).
//
// The canonical form lives in the app alone (src/app/lib/report-canonical.ts).

export const REPORT_PROOF_VERSION = 1;
export const REPORT_PROOF_RE = /^[0-9a-f]{64}$/;
/** What the device signs: route, its own id, the fingerprint. */
export function reportProofSignedString(deviceId, fingerprint) {
  return `aregoland/report-proof/v${REPORT_PROOF_VERSION}|${deviceId}|${fingerprint}`;
}
