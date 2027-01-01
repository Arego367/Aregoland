// 3400t — the house's public page, served by the house's own node (card 6.73,
// 6.67; Aras 3400q: „Es sollte bei uns NICHT liegen“). Whoever wants to be on
// the internet runs a node; the page's content lies here and nowhere else.
//
// WHAT COMES IN: one sealed packet from the founder, `node_site`, relayed by
// the signaling server like `node_wishes` (server-stamped `from` and
// `from_founder`, sealed to this node's key with the one sealing door
// `encryptForRecipient`; the server sees house and node, never the content).
// Opened, it is
//
//   { kind: 'public-site', op: 'publish', space_id, ts,
//     page: { slug, space: { name, description, language, tags, created_at,
//             al_h_id, member_count }, blocks: { <blockId>: {…} },
//             events: [ … ], downloads: [ … ] },
//     report_to: [ { device_id, key_jwk } ] }
//   { kind: 'public-site', op: 'withdraw', space_id, ts }      — page off
//   { kind: 'public-site', op: 'reports', space_id, ts }       — send me the reports again
//
// Only from the founder (`from_founder`, account level, stamped by the
// server); newest `ts` wins. Every field is rebuilt here (public-site.js),
// nothing goes out as it came. Without the Impressum's name, address and
// contact there is no page (§ 5 DDG) — the packet is refused, the old page
// stays.
//
// WHAT GOES OUT: over HTTP, behind the operator's own TLS proxy (as for the
// SFU): the page files (`PUBLIC_PAGE_ASSETS`, the public page build), the
// page's data in the shape `GET /public-space/<slug>` always had — so the page
// renders unchanged —, `/public-root` (which house stands here), the public
// calendar as `/calendar.ics`, and `POST /report`.
//
// THE NODE SIGNS ITS PAGE (3400z point 3): `node_proof` on the page data is
// the node key's ECDSA signature over the page as served, so a saved copy can
// later show which node served it.
//
// REPORTS (3400r 2a): anyone, no account. A report goes to the FOUNDER — sealed
// to each device in `report_to`, as `node_report_send` over the node line. It
// is kept here, readable, 90 days so the founder's devices can ask again
// (`op: 'reports'`); no IP address is read or kept, the limit is per page and
// hour, not per person. Whoever runs the node can read what lies here — for
// most houses a member, for our own house „Aregoland" that is us (KZ, 3400br),
// and the privacy statement says both (§4 S4P3, §7 S7Li3; 3400dt/3400du).

import { createServer } from 'http';
import { createServer as createTlsServer } from 'https';
import { createHash, randomUUID } from 'crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'fs';
import { extname, resolve, sep } from 'path';
import { openSealed, sealFor, canonicalValue } from './wishes-crypto.js';
import {
  SITE_BLOCKS, POST_ID_FORM, DOWNLOAD_ENTRY_ID_FORM,
  sanitizeSiteBlockPayload, siteBlockHatInhalt, isValidFeedDate, isValidFeedTime, normalizeFeedRrule, buildIcs,
} from './public-site.js';

/** The seven reasons of the report window (0.1.104 + `copyright`, 3400g). */
export const REPORT_REASONS = Object.freeze(['insult', 'spam', 'inappropriate', 'threat', 'mobbing', 'copyright', 'other']);
export const REPORT_TARGET_KINDS = Object.freeze(['house', 'block', 'file', 'event']);
export const REPORT_NOTE_MAX = 4000;
export const REPORT_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
/** Per page and hour (3400g: the refusal text says „in einer Stunde“). */
export const REPORT_LIMIT = Object.freeze({ max: 30, windowMs: 60 * 60 * 1000 });
export const REPORT_BODY_MAX_BYTES = 16 * 1024;
const REPORTS_MAX_ROWS = 5000;
const REPORT_TO_MAX = 20;
const SLUG_FORM = /^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/;
const EMAIL_FORM = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const isPublicP256 = (k) => !!k && typeof k === 'object' && k.kty === 'EC' && k.crv === 'P-256'
  && typeof k.x === 'string' && typeof k.y === 'string' && k.x.length <= 64 && k.y.length <= 64 && !('d' in k);

function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
}

/** The events as the calendar broadcast took them — public ones only, well-formed only. */
function cleanEvents(list) {
  const out = [];
  for (const ev of Array.isArray(list) ? list.slice(0, 500) : []) {
    if (!ev || typeof ev !== 'object') continue;
    const postId = typeof ev.post_id === 'string' && POST_ID_FORM.test(ev.post_id) ? ev.post_id : '';
    const title = str(ev.title, 200);
    const eventDate = isValidFeedDate(ev.event_date) ? ev.event_date : '';
    if (ev.event_time && !isValidFeedTime(ev.event_time)) continue;
    if (!(ev.public === true || ev.is_public === 1)) continue;
    if (!postId || !title || !eventDate) continue;
    out.push({
      post_id: postId,
      title,
      event_date: eventDate,
      event_time: ev.event_time ? String(ev.event_time) : null,
      event_location: ev.event_location ? str(ev.event_location, 200) : null,
      event_end_time: ev.event_end_time && isValidFeedTime(ev.event_end_time) ? String(ev.event_end_time) : null,
      description: ev.description ? str(ev.description, 2000) : null,
      rrule: ev.rrule ? normalizeFeedRrule(str(ev.rrule, 500)) : null,
      updated_at: typeof ev.updated_at === 'string' && Number.isFinite(Date.parse(ev.updated_at)) ? ev.updated_at : null,
    });
  }
  out.sort((a, b) => (a.event_date + (a.event_time ?? '')).localeCompare(b.event_date + (b.event_time ?? '')));
  return out;
}

/** The download entries as the downloads broadcast took them — the bytes stay in the house's storage. */
function cleanDownloads(list) {
  const out = [];
  for (const d of Array.isArray(list) ? list.slice(0, 200) : []) {
    if (!d || typeof d !== 'object') continue;
    const entryId = typeof d.entry_id === 'string' && DOWNLOAD_ENTRY_ID_FORM.test(d.entry_id) ? d.entry_id : '';
    const title = str(d.title, 200);
    const fileName = str(d.file_name, 200);
    const contentHash = String(d.content_hash ?? '').toLowerCase();
    if (!entryId || !title || !fileName || !/^[0-9a-f]{64}$/.test(contentHash)) continue;
    out.push({
      entry_id: entryId,
      title,
      description: d.description ? str(d.description, 2000) : null,
      version: d.version ? str(d.version, 60) : null,
      file_name: fileName,
      size_bytes: Number.isFinite(d.size_bytes) && d.size_bytes >= 0 ? Math.floor(d.size_bytes) : 0,
      content_hash: contentHash,
      public_url: typeof d.public_url === 'string' && /^https:\/\//i.test(d.public_url) ? d.public_url.slice(0, 2000) : null,
      seal_json: typeof d.seal_json === 'string' ? d.seal_json.slice(0, 8000) : null,
      updated_at: typeof d.updated_at === 'string' && Number.isFinite(Date.parse(d.updated_at)) ? d.updated_at : null,
    });
  }
  out.sort((a, b) => a.title.localeCompare(b.title));
  return out;
}

/**
 * The founder's page, rebuilt. Null when it cannot be a page: no slug, no
 * name, or an Impressum without name, address and contact (§ 5 DDG).
 */
export function cleanPage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const slug = typeof raw.slug === 'string' ? raw.slug.toLowerCase() : '';
  if (!SLUG_FORM.test(slug)) return null;
  const s = raw.space && typeof raw.space === 'object' ? raw.space : {};
  const name = str(s.name, 120).trim();
  if (!name) return null;
  const blocks = {};
  const rawBlocks = raw.blocks && typeof raw.blocks === 'object' ? raw.blocks : {};
  for (const blockId of SITE_BLOCKS.keys()) {
    if (!Object.prototype.hasOwnProperty.call(rawBlocks, blockId)) continue;
    const sauber = sanitizeSiteBlockPayload(blockId, rawBlocks[blockId]);
    if (!sauber) continue;
    // A switched-on block without content publishes nothing empty (P16) —
    // the switch-only blocks have no content of their own.
    if (Object.keys(SITE_BLOCKS.get(blockId).felder).length > 0 && blockId !== 'impressum' && !siteBlockHatInhalt(blockId, sauber)) continue;
    blocks[blockId] = sauber;
  }
  const imp = blocks.impressum;
  if (!imp || !imp.name.trim() || !imp.address.trim() || !imp.contact.trim()) return null;
  const tags = Array.isArray(s.tags) ? s.tags.filter((t) => typeof t === 'string').slice(0, 20).map((t) => t.slice(0, 40)) : [];
  const space = {
    name,
    description: str(s.description, 2000),
    language: typeof s.language === 'string' && /^[a-z]{2}$/.test(s.language) ? s.language : 'de',
    tags,
    created_at: typeof s.created_at === 'string' && Number.isFinite(Date.parse(s.created_at)) ? s.created_at : null,
    al_h_id: typeof s.al_h_id === 'string' && /^AL-H-[0-9A-Z]{1,16}$/.test(s.al_h_id) ? s.al_h_id : null,
  };
  // The member count goes out only with the head block (1421).
  if (blocks.kopf) space.member_count = Number.isInteger(s.member_count) && s.member_count >= 0 ? s.member_count : 0;
  return {
    slug,
    space,
    blocks,
    events: blocks.termine ? cleanEvents(raw.events) : [],
    downloads: blocks.dateien ? cleanDownloads(raw.downloads) : [],
  };
}

function cleanReportTo(list) {
  return (Array.isArray(list) ? list.slice(0, REPORT_TO_MAX) : [])
    .filter((d) => d && typeof d.device_id === 'string' && d.device_id.length <= 128 && isPublicP256(d.key_jwk))
    .map((d) => ({ device_id: d.device_id, key_jwk: { kty: 'EC', crv: 'P-256', x: d.key_jwk.x, y: d.key_jwk.y } }));
}

/**
 * The words of the reported part as the page shows them now — so the founder
 * reads in his report what the visitor saw (the app's `pageQuote`,
 * src/app/lib/page-report.ts, on the node's own copy of the page).
 */
export function pageQuote(page, target) {
  const s = (v) => (typeof v === 'string' ? v : '');
  const lines = (...xs) => xs.map(s).filter((x) => x.trim()).join('\n');
  const items = (b, ...fields) => (Array.isArray(b?.items) ? b.items : [])
    .map((it) => fields.map((f) => s(it?.[f])).filter(Boolean).join(' · ')).filter(Boolean).join('\n');
  const b = page.blocks;
  if (target.kind === 'house') return lines(page.space.name, page.space.description);
  if (target.kind === 'file') return lines(target.title);
  if (target.kind === 'event') return lines(target.title);
  switch (target.id) {
    case 'willkommen': case 'beitreten': return lines(b[target.id]?.heading, b[target.id]?.text);
    case 'links': return items(b.links, 'title', 'url');
    case 'angebot': return lines(b.angebot?.heading, items(b.angebot, 'title', 'text'));
    case 'news': return items(b.news, 'date', 'title', 'text');
    case 'kontakt': return lines(b.kontakt?.address, b.kontakt?.phone, b.kontakt?.email, b.kontakt?.hours);
    case 'termine': return page.events.map((e) => [e.event_date, e.event_time, e.title, e.event_location].map(s).filter(Boolean).join(' · ')).join('\n');
    case 'dateien': return page.downloads.map((d) => [d.title, d.file_name].map(s).filter(Boolean).join(' · ')).join('\n');
    case 'recht': return lines(b.impressum?.name, b.impressum?.address, b.impressum?.contact,
      b['recht:datenschutz']?.text, b['recht:agb']?.text, b['recht:widerruf']?.text);
    default: return '';
  }
}

/**
 * A report from the page's form. Nothing is required (3375au); what is there
 * must have its form. `{ ok, value }` or `{ ok: false, error }`.
 */
export function readPageReport(body, page) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'bad_body' };
  const t = body.target && typeof body.target === 'object' ? body.target : {};
  const kind = REPORT_TARGET_KINDS.includes(t.kind) ? t.kind : 'house';
  let targetId = null;
  let targetTitle = null;
  if (kind === 'block') {
    // A Bereich of the page: one of its blocks, or „Rechtliches“ (`recht`),
    // which is the Impressum with the legal texts and always stands.
    if (typeof t.id !== 'string' || (t.id !== 'recht' && !Object.prototype.hasOwnProperty.call(page.blocks, t.id))) return { ok: false, error: 'unknown_target' };
    targetId = t.id;
    targetTitle = clean(t.title, 120) || null;
  } else if (kind === 'file') {
    const d = page.downloads.find((x) => x.entry_id === t.id);
    if (!d) return { ok: false, error: 'unknown_target' };
    targetId = d.entry_id; targetTitle = d.title;
  } else if (kind === 'event') {
    const e = page.events.find((x) => x.post_id === t.id);
    if (!e) return { ok: false, error: 'unknown_target' };
    targetId = e.post_id; targetTitle = e.title;
  }
  const reasons = Array.isArray(body.reasons)
    ? [...new Set(body.reasons.filter((r) => REPORT_REASONS.includes(r)))]
    : [];
  const contact = clean(body.contact, 200);
  if (contact && !EMAIL_FORM.test(contact)) return { ok: false, error: 'bad_contact' };
  return {
    ok: true,
    value: {
      target: { kind, id: targetId, title: targetTitle },
      reasons,
      note: clean(body.note, REPORT_NOTE_MAX),
      contact: contact || null,
      // DSA Art. 16(2): a notice may name the one who sends it and say it is
      // given in good faith — both optional.
      name: clean(body.name, 200) || null,
      good_faith: body.good_faith === true,
    },
  };
}

/**
 * 6476: the reports of the page leave after REPORT_KEEP_MS (90 days, the
 * privacy statement's word) — also when no new report comes and also when the
 * page is off: the daemon calls this at start and every hour, page on or not.
 * No table (the page never ran here): nothing to do. `keep: false` removes every row.
 * @param {import('better-sqlite3').Database} db
 * @returns {number} the rows removed
 */
export function prunePageReports(db, now = Date.now(), { keep = true } = {}) {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'public_page_reports'").get();
  if (!has) return 0;
  // 6476: a node that keeps no reports (PUBLIC_PAGE_KEEP_REPORTS=0) drops what an earlier run kept.
  if (!keep) return db.prepare('DELETE FROM public_page_reports').run().changes;
  const old = db.prepare('DELETE FROM public_page_reports WHERE received_at < ?').run(now - REPORT_KEEP_MS).changes;
  const over = db.prepare(`DELETE FROM public_page_reports WHERE id IN
    (SELECT id FROM public_page_reports ORDER BY received_at DESC LIMIT -1 OFFSET ?)`).run(REPORTS_MAX_ROWS).changes;
  return old + over;
}
export const REPORT_PRUNE_EVERY_MS = 60 * 60 * 1000;

/**
 * @param {object} o
 * @param {import('better-sqlite3').Database} o.db
 * @param {string} o.nodeId
 * @param {string} o.spaceId
 * @param {JsonWebKey} o.privateKeyJwk  the node key (to open what is sealed to it)
 * @param {JsonWebKey} o.publicKeyJwk   the node key's public half (named in `node_proof`)
 * @param {CryptoKey} o.signKey          the node key as ECDSA signing key
 * @param {(frame: object) => boolean} o.send  a frame over the node line
 */
export function createPublicPage({ db, nodeId, spaceId, privateKeyJwk, publicKeyJwk, signKey, send, log = () => {}, now = () => Date.now(), keepReports = true }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS public_page (
      space_id   TEXT PRIMARY KEY,
      ts         INTEGER NOT NULL,
      json       TEXT,
      report_to  TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS public_page_reports (
      id          TEXT PRIMARY KEY,
      received_at INTEGER NOT NULL,
      json        TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_public_page_reports_at ON public_page_reports(received_at);
  `);
  const getRow = db.prepare('SELECT ts, json, report_to, updated_at FROM public_page WHERE space_id = ?');
  const putRow = db.prepare(`INSERT INTO public_page (space_id, ts, json, report_to, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(space_id) DO UPDATE SET ts = excluded.ts, json = excluded.json, report_to = excluded.report_to, updated_at = excluded.updated_at`);
  const putReport = db.prepare('INSERT INTO public_page_reports (id, received_at, json) VALUES (?, ?, ?)');
  const countReportsSince = db.prepare('SELECT COUNT(*) AS n FROM public_page_reports WHERE received_at > ?');
  const allReports = db.prepare('SELECT json FROM public_page_reports ORDER BY received_at');

  let served = null; // { body, etag } — the page as it goes out, signed once per change
  // 3510da: the house's own fields from the house state the node holds (house-state.js):
  // a renamed house or a new member shows without a founder device. The page's
  // blocks, events and downloads stay the founder's (`node_site` publish).
  let houseFields = null;

  function row() { return getRow.get(spaceId) ?? null; }
  function page() { const r = row(); return r?.json ? JSON.parse(r.json) : null; }
  function reportTo() { const r = row(); return r ? JSON.parse(r.report_to) : []; }
  function prune() { prunePageReports(db, now(), { keep: keepReports }); }
  // 6476: without keeping, the rate limit counts in memory only (times, no content).
  const takenAt = [];
  function countSince(since) {
    if (keepReports) return countReportsSince.get(since).n;
    while (takenAt.length && takenAt[0] <= since) takenAt.shift();
    return takenAt.length;
  }
  prune();

  function sealAndSend(device, payload) {
    return sealFor(device.device_id, device.key_jwk, payload)
      .then((enc) => send({ type: 'node_report_send', target_user_id: device.device_id, space_id: spaceId, enc }))
      .catch((err) => { log(`[page] seal to ${device.device_id.slice(0, 12)} failed: ${err.message}`); return false; });
  }

  async function sendReport(report) {
    let n = 0;
    for (const d of reportTo()) if (await sealAndSend(d, { kind: 'public-report', op: 'report', space_id: spaceId, report })) n += 1;
    return n;
  }

  /** The page data as `GET /public-space/<slug>` served it, plus the node's proof. */
  async function servedPage() {
    const p = page();
    if (!p) return null;
    const fieldsKey = JSON.stringify(houseFields);
    if (served && served.ts === row().ts && served.fieldsKey === fieldsKey) return served;
    const imp = p.blocks.impressum;
    const space = { id: spaceId, ...p.space };
    if (houseFields) {
      if (houseFields.name) space.name = houseFields.name;
      space.description = houseFields.description;
      if (p.blocks.kopf) space.member_count = houseFields.member_count;
    }
    const data = {
      slug: p.slug,
      space,
      impressum: {
        name: imp.name, address: imp.address, contact: imp.contact,
        vertretung: imp.vertretung || '', register: imp.register || '', ustid: imp.ustid || '',
      },
      granted_at: row().updated_at,
      events: p.events,
      downloads: p.downloads,
      site: { blocks: Object.fromEntries(Object.entries(p.blocks).map(([k, v]) => [k, { ...v, updated_at: row().updated_at }])) },
      show_member_count: !!p.blocks.kopf,
    };
    const sig = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' }, signKey, new TextEncoder().encode(pageProofCanonical(nodeId, data)),
    );
    data.node_proof = {
      v: 1, node_id: nodeId, key_jwk: { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y },
      signature: Buffer.from(sig).toString('base64'),
    };
    const body = JSON.stringify(data);
    served = { ts: row().ts, fieldsKey, body, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`, page: p };
    return served;
  }

  async function onMessage(payload, fromFounder) {
    if (!fromFounder || !payload || payload.kind !== 'public-site' || payload.space_id !== spaceId) return;
    const ts = Date.parse(payload.ts ?? '');
    if (!Number.isFinite(ts)) return;
    if (payload.op === 'reports') {
      prune();
      let n = 0;
      for (const r of allReports.all()) n += await sendReport(JSON.parse(r.json));
      log(`[page] reports sent again to the founder (${n} frames)`);
      return;
    }
    const prev = row();
    if (prev && prev.ts >= ts) return;
    if (payload.op === 'withdraw') {
      putRow.run(spaceId, ts, null, prev?.report_to ?? '[]', new Date(now()).toISOString());
      served = null;
      log('[page] the founder took the page off');
      return;
    }
    if (payload.op !== 'publish') return;
    const p = cleanPage(payload.page);
    if (!p) { log('[page] packet refused — no slug, no name or no complete Impressum; the old page stays'); return; }
    putRow.run(spaceId, ts, JSON.stringify(p), JSON.stringify(cleanReportTo(payload.report_to)), new Date(now()).toISOString());
    served = null;
    log(`[page] page „${p.slug}“ from the founder: ${Object.keys(p.blocks).length} blocks, ${p.events.length} events, ${p.downloads.length} files`);
  }

  return {
    /** A `node_site` frame from the house line. */
    async handleFrame(msg) {
      if (msg?.type !== 'node_site' || msg.space_id !== spaceId) return false;
      const payload = await openSealed(privateKeyJwk, nodeId, msg.enc);
      if (!payload) { log('[page] packet not openable — dropped'); return true; }
      await onMessage(payload, msg.from_founder === true);
      return true;
    },

    page,
    servedPage,

    /**
     * 3510da: a house state the node took — its name, description and member
     * count go onto the page it serves (re-signed on the next request).
     * Returns true when they changed.
     */
    setHouseState(state) {
      if (!state?.founderId || !Array.isArray(state.members)) return false;
      const c = state.content ?? {};
      const next = {
        name: str(c.name, 120).trim(),
        description: str(c.description, 2000),
        member_count: state.members.length,
      };
      if (JSON.stringify(next) === JSON.stringify(houseFields)) return false;
      houseFields = next;
      served = null;
      log(`[page] house fields from the house state: „${next.name.slice(0, 40)}“, ${next.member_count} members`);
      return true;
    },

    /** A report from the page's form: kept (unless keepReports is off, 6476), sealed to the founder. `{ ok, id }` or `{ ok: false, error }`. */
    async report(body) {
      const p = page();
      if (!p) return { ok: false, error: 'not_found' };
      const t = now();
      if (countSince(t - REPORT_LIMIT.windowMs) >= REPORT_LIMIT.max) return { ok: false, error: 'rate_limit' };
      const r = readPageReport(body, p);
      if (!r.ok) return r;
      const quote = pageQuote(p, r.value.target).slice(0, 500);
      const report = { id: randomUUID(), received_at: new Date(t).toISOString(), slug: p.slug, ...r.value, quote };
      if (keepReports) putReport.run(report.id, t, JSON.stringify(report));
      else takenAt.push(t);
      prune();
      const sent = await sendReport(report);
      log(`[page] report ${report.id.slice(0, 8)} taken, ${sent} frames to the founder`);
      return { ok: true, id: report.id };
    },

    /**
     * The line came up: ask the founder's devices for the page again — they
     * answer with the whole page (the app's space-site-node.ts). Only once a
     * page was ever published: before that the node knows no device to ask.
     */
    async requestFromFounder() {
      const devices = reportTo();
      let n = 0;
      for (const d of devices) {
        if (await sealAndSend(d, { kind: 'public-site', op: 'request', space_id: spaceId, ts: new Date(now()).toISOString() })) n += 1;
      }
      return n;
    },

    status() {
      const r = row();
      const p = page();
      return { slug: p?.slug ?? null, published: !!p, updatedAt: r?.updated_at ?? null, reports: allReports.all().length, reportTo: reportTo().length };
    },
  };
}

/** What the node signs for its page: the page data as canonical JSON, `node_proof` left out. */
export function pageProofCanonical(nodeId, data) {
  const { node_proof: _drop, ...rest } = data;
  return `aregoland/public-page/v1|${nodeId}|${canonicalValue(rest)}`;
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN',
};
/**
 * The page data and the report form answer every origin: the app reads a
 * page and sends a report from its own address. Nothing here rides on a
 * cookie, so a wildcard gives nothing away.
 */
const CORS_REPORT = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '600',
};
// 5680: a browser asks the node before every showing of the house's data. With
// an age on it a returning visitor still saw the page of a closed house. The
// ETag keeps the question small while nothing changed.
const HOUSE_DATA_CACHE = 'no-cache';
/** The calendar to subscribe to and `/public-root` are read-only: GET and HEAD from every origin. */
const CORS_CALENDAR = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD' };
/** The page build's own files (public.html, assets/, the icons) — nothing else under the folder answers. */
const ASSET_PATH = /^\/(?:assets\/[A-Za-z0-9._-]+|favicon\.ico|apple-touch-icon\.png|public-theme\.js|og-image\.jpg|twitter-card\.jpg|404\.html)$/;

function readBodyLimited(req, max) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(Object.assign(new Error('too_large'), { code: 'body_too_large' })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * The page's HTTP door. `assetsDir` holds the public page build (public.html,
 * assets/); without it the data routes still answer and `/` says so. With
 * `tls` ({ certFile, keyFile }, 3400w) the same door speaks HTTPS.
 */
export function startPublicPageServer({ publicPage, port, host = '0.0.0.0', assetsDir = null, tls = null, log = () => {} }) {
  const root = assetsDir && existsSync(assetsDir) ? realpathSync(assetsDir) : null;
  if (!root) log(`[page] no page files at ${assetsDir ?? '(unset)'} — only data, iCal and reports answer`);

  function json(res, status, obj, extra = {}) {
    if (res.req?.url?.startsWith('/report') || res.req?.url?.startsWith('/public-space/')) extra = { ...CORS_REPORT, ...extra };
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extra });
    res.end(JSON.stringify(obj));
  }
  function file(res, rel, cache) {
    if (!root) return false;
    const full = resolve(root, '.' + rel);
    if (!full.startsWith(root + sep)) return false;
    let st;
    try { st = statSync(full); } catch { return false; }
    if (!st.isFile()) return false;
    res.writeHead(200, { 'Content-Type': MIME[extname(full).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache, ...SECURITY_HEADERS });
    res.end(readFileSync(full));
    return true;
  }
  function notFound(res) {
    if (root && existsSync(resolve(root, '404.html'))) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
      res.end(readFileSync(resolve(root, '404.html')));
      return;
    }
    json(res, 404, { error: 'not_found' });
  }

  const handle = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://node.invalid');
      const path = url.pathname;

      // A report may come from the page itself or from the app (another
      // origin): it is anonymous and carries no cookie, so any origin may send
      // one — the limit is the page's, not the sender's.
      if (path === '/report' && req.method === 'OPTIONS') {
        res.writeHead(204, { ...CORS_REPORT, ...SECURITY_HEADERS });
        res.end();
        return;
      }
      if (req.method === 'POST' && path === '/report') {
        let body;
        try { body = JSON.parse(await readBodyLimited(req, REPORT_BODY_MAX_BYTES)); } catch (err) {
          json(res, err?.code === 'body_too_large' ? 413 : 400, { error: err?.code === 'body_too_large' ? 'body_too_large' : 'bad_body' });
          return;
        }
        const r = await publicPage.report(body);
        if (r.ok) { json(res, 202, { ok: true }); return; }
        if (r.error === 'rate_limit') { json(res, 429, { error: 'rate_limit', retry_after_s: REPORT_LIMIT.windowMs / 1000 }, { 'Retry-After': String(REPORT_LIMIT.windowMs / 1000) }); return; }
        json(res, r.error === 'not_found' ? 404 : 400, { error: r.error });
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { json(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, HEAD, POST' }); return; }

      // 6585: every origin reads which house stands here — the app's „Melden"
      // in „Häuser entdecken" (fetchNodePage) and the test devices ask it
      // from the app's own address before the page data. Without the header
      // the browser hid the answer and the page read as „nicht lesbar".
      if (path === '/public-root') {
        json(res, 200, { slug: publicPage.page()?.slug ?? '' }, CORS_CALENDAR);
        return;
      }
      const dataMatch = path.match(/^\/public-space\/([A-Za-z0-9_-]+)$/);
      if (dataMatch) {
        const s = await publicPage.servedPage();
        if (!s || dataMatch[1].toLowerCase() !== s.page.slug) { json(res, 404, { error: 'not_found' }); return; }
        const headers = { 'Cache-Control': HOUSE_DATA_CACHE, ETag: s.etag, ...CORS_REPORT, ...SECURITY_HEADERS };
        if (req.headers['if-none-match'] === s.etag) { res.writeHead(304, headers); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json', ...headers });
        res.end(s.body);
        return;
      }
      // The house's calendar to subscribe to (card 6.54, 3791): public events
      // only, and every origin may read it — a calendar web app fetches it
      // from its own address, and nothing here rides on a cookie.
      if (path === '/calendar.ics') {
        const p = publicPage.page();
        if (!p || !p.blocks.termine) { json(res, 404, { error: 'not_found' }, CORS_CALENDAR); return; }
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': HOUSE_DATA_CACHE, ...CORS_CALENDAR, ...SECURITY_HEADERS });
        res.end(buildIcs({ spaceId: p.slug, spaceName: p.space.name, events: p.events }));
        return;
      }
      if (ASSET_PATH.test(path) && file(res, path, path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600')) return;
      // The page itself: the root, or the house's own name as a path.
      if (path === '/' || /^\/[A-Za-z0-9][A-Za-z0-9_-]{1,38}[A-Za-z0-9]\/?$/.test(path)) {
        if (file(res, '/public.html', 'no-cache, must-revalidate')) return;
        json(res, 503, { error: 'page_files_missing' });
        return;
      }
      notFound(res);
    } catch (err) {
      log(`[page] request failed: ${err.message}`);
      if (!res.headersSent) json(res, 500, { error: 'internal' });
      else res.end();
    }
  };
  const server = tls
    ? createTlsServer({ cert: readFileSync(tls.certFile), key: readFileSync(tls.keyFile) }, handle)
    : createServer(handle);
  return new Promise((resolveStart) => {
    server.listen(port, host, () => {
      log(`[page] public page on ${tls ? 'https' : 'http'}://${host}:${server.address().port}`);
      resolveStart(server);
    });
  });
}
