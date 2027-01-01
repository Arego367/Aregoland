// 7240 — wishes for Aregoland: what people wish for from us, in the app
// (Hilfe → „Wünsche an Aregoland“) and to read on aregoland.de/wishes.
// Aras decided everything here in plan 7238. The wishes of the HOUSES are
// something else (card 6.135/6.136, on the members' devices) and know nothing
// of this store.
//
// WHO: reading, voting, picking and reporting need an account; writing (wish,
// sub-point, comment, reply) needs a device confirmed with EUDI, asked at every
// write (`mayWrite`). Nobody changes anything after sending; only Aras does,
// through the doors under /admin/public-wishes (CC's token).
//
// NO NAMES. A person is a random AL-ID of their own in this store
// (`public_wish_people`), tied to their devices and to nothing else. It never
// leaves the server, and no answer to the app or the web page carries an
// author, a time or anything else that leads to one: a caller only learns
// `own: true` at their own texts. When the last device of a person goes, the
// tie goes; what was public stays, without anybody behind it.
//
// PUBLIC when Aras releases it (a wish, with its pictures), at once (sub-point,
// comment, reply) — if no word of the list is in it (word-list.js).
//
// CLOSED until Aras opens it (`open`): people see neither the row in Hilfe nor
// the web page while nobody can release a wish yet. dev is open.

import { createHash, randomBytes } from 'node:crypto';
import { anhangPruefen } from './support-attachment.js';
import { REPORT_ISSUE_TITLE } from './report-intake.js';
import { createSupportIssue, fenceFor, newTicketId } from './support-intake.js';
import { WORD_LIST_AGE, createWordList, ensureWordListTables } from './word-list.js';
import { readShell, sitemapXml, wishPageHtml } from './public-wishes-page.js';

/** The app says the same limits at its fields (they come with the list). */
export const WISH_LIMITS = Object.freeze({ title: 120, text: 2000, point: 500, comment: 2000, pictures: 6, designs: 6 });
const PICTURE_MAX = 1024 * 1024;
const WRITE_BODY_MAX = 9 * 1024 * 1024;
const ADMIN_BODY_MAX = 24 * 1024 * 1024;
const DESIGN_MAX = 3 * 1024 * 1024;
const DESIGN_NAME_MAX = 60;
const ANSWER_MAX = 1000;
/** A person's news waits this long for them. */
const NEWS_KEEP_MS = 90 * 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

/** Against flooding. Per person in this store, and over all. */
const BRAKES = Object.freeze({
  wish: { max: 5, windowMs: 24 * HOUR }, wishAll: { max: 300, windowMs: 24 * HOUR },
  note: { max: 20, windowMs: 10 * 60_000 }, noteDay: { max: 150, windowMs: 24 * HOUR }, noteAll: { max: 3000, windowMs: HOUR },
  vote: { max: 120, windowMs: 60_000 },
  report: { max: 20, windowMs: HOUR }, reportAll: { max: 120, windowMs: HOUR },
  suggest: { max: 20, windowMs: 24 * HOUR },
});
/** Unreleased wishes: of one person, and all together (they hold pictures). */
const WAITING_PER_PERSON = 10;
const WAITING_ALL = 1000;

export const WISH_STATES = Object.freeze(['neu', 'angenommen', 'geplant', 'gebaut', 'abgelehnt']);
const VOTES = ['ja', 'egal', 'nein'];
const OFFENCES = { insult: 'Beleidigung', spam: 'Spam' };
const ID = /^[0-9a-f]{24}$/;

export function ensurePublicWishesTables(db) {
  ensureWordListTables(db);
  db.run(`CREATE TABLE IF NOT EXISTS public_wish_people (device_id TEXT PRIMARY KEY, person TEXT NOT NULL)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_public_wish_people ON public_wish_people(person)`);
  // `nr` is the public address (aregoland.de/wishes/<nr>), given at the release.
  // `shown`: its designs are public; `built`: the design that is being built.
  db.run(`
    CREATE TABLE IF NOT EXISTS public_wishes (
      id          TEXT PRIMARY KEY,
      nr          INTEGER UNIQUE,
      kind        TEXT NOT NULL,
      person      TEXT NOT NULL,
      title       TEXT NOT NULL,
      text        TEXT NOT NULL,
      state       TEXT NOT NULL,
      answer      TEXT NOT NULL DEFAULT '',
      created_at  INTEGER NOT NULL,
      released_at INTEGER,
      shown       INTEGER NOT NULL DEFAULT 0,
      built       TEXT NOT NULL DEFAULT ''
    )
  `);
  // kind 'point' or 'comment'; `parent` is the comment a reply stands under.
  db.run(`
    CREATE TABLE IF NOT EXISTS public_wish_notes (
      id         TEXT PRIMARY KEY,
      wish       TEXT NOT NULL,
      kind       TEXT NOT NULL,
      parent     TEXT,
      person     TEXT NOT NULL,
      text       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_public_wish_notes ON public_wish_notes(wish, created_at)`);
  // `item` is a wish or a sub-point (vote ja/egal/nein), or a wish's designs (`designsItem`, vote = the design's id).
  db.run(`CREATE TABLE IF NOT EXISTS public_wish_votes (item TEXT NOT NULL, person TEXT NOT NULL, vote TEXT NOT NULL, PRIMARY KEY (item, person))`);
  db.run(`
    CREATE TABLE IF NOT EXISTS public_wish_pictures (
      id TEXT PRIMARY KEY, wish TEXT NOT NULL, pos INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL, bytes BLOB NOT NULL,
      design INTEGER NOT NULL DEFAULT 0
    )
  `);
  designsToWishes(db);
  db.run(`CREATE INDEX IF NOT EXISTS idx_public_wish_pictures ON public_wish_pictures(wish, pos)`);
  db.run(`CREATE TABLE IF NOT EXISTS public_wish_bells (wish TEXT NOT NULL, person TEXT NOT NULL, bell INTEGER NOT NULL, PRIMARY KEY (wish, person))`);
  // What a person has not seen yet; gone once they opened the wish.
  db.run(`
    CREATE TABLE IF NOT EXISTS public_wish_news (
      id INTEGER PRIMARY KEY AUTOINCREMENT, wish TEXT NOT NULL, person TEXT NOT NULL, kind TEXT NOT NULL, note TEXT, at INTEGER NOT NULL, told INTEGER NOT NULL DEFAULT 0
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_public_wish_news ON public_wish_news(person, wish)`);
  db.run(`CREATE TABLE IF NOT EXISTS public_wish_reports (item TEXT NOT NULL, person TEXT NOT NULL, offence TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (item, person))`);
  db.run(`CREATE TABLE IF NOT EXISTS public_wish_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
}

/** The designs of a wish have a vote of their own, beside the wish's. */
const designsItem = (wish) => `design:${wish}`;

/** 6985u: designs belong to a wish. What stood on its own (kind 'pick') becomes a wish with designs; pictures, names and votes stay. */
function designsToWishes(db) {
  for (const add of [
    `public_wishes ADD COLUMN shown INTEGER NOT NULL DEFAULT 0`, `public_wishes ADD COLUMN built TEXT NOT NULL DEFAULT ''`,
    `public_wish_pictures ADD COLUMN design INTEGER NOT NULL DEFAULT 0`,
  ]) try { db.run(`ALTER TABLE ${add}`); } catch { /* it is there */ }
  for (const [id] of db.exec(`SELECT id FROM public_wishes WHERE kind = 'pick'`)[0]?.values ?? []) {
    db.run(`UPDATE public_wish_votes SET item = ? WHERE item = ?`, [designsItem(id), id]);
    db.run(`UPDATE public_wish_pictures SET design = 1 WHERE wish = ?`, [id]);
    db.run(`UPDATE public_wishes SET kind = 'wish', shown = 1 WHERE id = ?`, [id]);
  }
}

/** The hourly tick: news nobody came for. */
export function sweepPublicWishes(db, now = Date.now()) {
  db.run(`DELETE FROM public_wish_news WHERE at < ?`, [now - NEWS_KEEP_MS]);
}

function dropWish(db, id) {
  for (const [note] of db.exec(`SELECT id FROM public_wish_notes WHERE wish = ?`, [id])[0]?.values ?? []) dropNoteRows(db, note);
  for (const table of ['public_wish_notes', 'public_wish_pictures', 'public_wish_bells', 'public_wish_news']) db.run(`DELETE FROM ${table} WHERE wish = ?`, [id]);
  for (const table of ['public_wish_votes', 'public_wish_reports']) db.run(`DELETE FROM ${table} WHERE item IN (?, ?)`, [id, designsItem(id)]);
  db.run(`DELETE FROM public_wishes WHERE id = ?`, [id]);
}

function dropNoteRows(db, id) {
  for (const table of ['public_wish_votes', 'public_wish_reports']) db.run(`DELETE FROM ${table} WHERE item = ?`, [id]);
  db.run(`DELETE FROM public_wish_news WHERE note = ?`, [id]);
  db.run(`DELETE FROM public_wish_notes WHERE id = ?`, [id]);
}

/**
 * A device goes (account deletion, device removed). With the person's last
 * device everything goes that only they could see or need: unreleased wishes
 * with their pictures, bells, news, reports. What is public stays, and so do
 * the counted votes — no row leads from them to anybody any more.
 */
export function forgetPublicWishDevice(db, deviceId) {
  const person = db.exec(`SELECT person FROM public_wish_people WHERE device_id = ?`, [deviceId])[0]?.values[0]?.[0];
  if (!person) return;
  db.run(`DELETE FROM public_wish_people WHERE device_id = ?`, [deviceId]);
  if (db.exec(`SELECT 1 FROM public_wish_people WHERE person = ? LIMIT 1`, [person])[0]?.values.length) return;
  for (const [id] of db.exec(`SELECT id FROM public_wishes WHERE person = ? AND released_at IS NULL`, [person])[0]?.values ?? []) dropWish(db, id);
  for (const table of ['public_wish_bells', 'public_wish_news', 'public_wish_reports']) db.run(`DELETE FROM ${table} WHERE person = ?`, [person]);
}

const cleanText = (v, max) => {
  if (typeof v !== 'string') return null;
  // Line ends stay, other control characters go.
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();
  return s.length <= max ? s : null;
};
const oneLine = (v, max) => { const s = cleanText(v, max * 2); return s === null ? null : (s.replace(/\s+/gu, ' ').length <= max ? s.replace(/\s+/gu, ' ') : null); };

/** Pictures from a request: checked by their bytes, place and capture data taken out again here. */
function readPictures(list, max, byteMax) {
  if (list === undefined) return { ok: true, pictures: [] };
  if (!Array.isArray(list) || list.length > max) return { ok: false, error: 'pictures_too_many' };
  const pictures = [];
  for (const raw of list) {
    if (typeof raw !== 'string' || raw.length > byteMax * 1.4 || !/^[A-Za-z0-9+/]+=*$/.test(raw)) return { ok: false, error: 'picture_invalid' };
    const read = anhangPruefen(Buffer.from(raw, 'base64'));
    if (!read.ok || !read.mime.startsWith('image/') || read.buf.length > byteMax) return { ok: false, error: 'picture_invalid' };
    pictures.push({ mime: read.mime, buf: read.buf });
  }
  return { ok: true, pictures };
}

/**
 * @param {object} deps
 * @param {*} deps.db
 * @param {(req, max) => Promise<string>} deps.readBody
 * @param {(map, key, max, windowMs) => ({ release(): void } | null)} deps.takeRateSlot
 * @param {(req) => string | null} deps.callerDevice   the proven device of the session
 * @param {(deviceId: string) => boolean} deps.isPerson  a person's device (no Nest)
 * @param {(deviceId: string) => boolean} deps.mayWrite  confirmed with EUDI
 * @param {(deviceId: string) => number} deps.ageLevel
 * @param {(deviceId: string) => Iterable<string>} deps.devicesOf  all devices of its person
 * @param {(deviceIds: string[], frame: object) => void} deps.tell  a knock without content
 * @param {(req, res) => boolean} deps.isAras   CC's token: { ok, status, error }
 * @param {(deviceId: string) => boolean} deps.isTestRole  dev only: a test device may use Aras' doors
 * @param {() => object} deps.supportForgejo
 * @param {boolean} deps.openByDefault
 * @param {string} deps.shellFile   the public page's HTML of the running release
 */
export function createPublicWishesRoutes(deps) {
  const { db, readBody, takeRateSlot } = deps;
  const now = deps.now ?? Date.now;
  const words = createWordList(db, 'aregoland', now);
  const brakes = Object.fromEntries(Object.keys(BRAKES).map((k) => [k, new Map()]));
  const rows = (sql, params = []) => db.exec(sql, params)[0]?.values ?? [];
  const one = (sql, params = []) => rows(sql, params)[0] ?? null;

  const setting = (name) => one(`SELECT value FROM public_wish_settings WHERE name = ?`, [name])?.[0] ?? null;
  const setSetting = (name, value) => db.run(`INSERT OR REPLACE INTO public_wish_settings (name, value) VALUES (?, ?)`, [name, String(value)]);
  const isOpen = () => { const v = setting('open'); return v === null ? deps.openByDefault : v === '1'; };

  function reply(res, status, body, extra = {}) {
    if (!res.req?.complete) res.req?.resume?.();
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  }
  const fail = (status, error, more = {}) => ({ status, body: { error, ...more } });
  const done = (body = { ok: true }) => ({ status: 200, body });

  async function readJson(req, max) {
    try {
      const v = JSON.parse(await readBody(req, max));
      return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch (e) { return e?.code === 'body_too_large' ? 'large' : null; }
  }

  /** All brakes at once or none; null when one is full. */
  function brake(person, ...names) {
    const taken = [];
    for (const name of names) {
      const slot = takeRateSlot(brakes[name], name.endsWith('All') ? 'all' : person, BRAKES[name].max, BRAKES[name].windowMs);
      if (!slot) { for (const s of taken) s.release(); return null; }
      taken.push(slot);
    }
    return { release: () => { for (const s of taken) s.release(); } };
  }

  // ── The person behind a device ─────────────────────────────────────────

  /**
   * The AL-ID this device's person has here, or null (`make`: given one). Two of
   * a person's devices that came separately become one person.
   */
  function personOf(deviceId, make = false) {
    const devices = [...new Set([deviceId, ...deps.devicesOf(deviceId)])];
    const found = rows(`SELECT device_id, person FROM public_wish_people WHERE device_id IN (${devices.map(() => '?').join(', ')}) ORDER BY rowid`, devices);
    const people = [...new Set(found.map(([, p]) => p))];
    if (!people.length && !make) return null;
    const person = people[0] ?? `AL-W-${randomBytes(12).toString('hex')}`;
    for (const other of people.slice(1)) {
      for (const table of ['public_wish_votes', 'public_wish_bells', 'public_wish_reports']) {
        db.run(`UPDATE OR IGNORE ${table} SET person = ? WHERE person = ?`, [person, other]);
        db.run(`DELETE FROM ${table} WHERE person = ?`, [other]);
      }
      for (const table of ['public_wishes', 'public_wish_notes', 'public_wish_news', 'public_wish_people']) db.run(`UPDATE ${table} SET person = ? WHERE person = ?`, [person, other]);
    }
    if (!found.some(([d]) => d === deviceId)) db.run(`INSERT OR REPLACE INTO public_wish_people (device_id, person) VALUES (?, ?)`, [deviceId, person]);
    return person;
  }

  // ── What is shown ──────────────────────────────────────────────────────

  /** The votes, counted: item → { ja, egal, nein } / design → count, and the caller's own. `only`: of one wish and what stands under it. */
  function votesOf(person, only = null) {
    const counts = new Map();
    const where = only ? `WHERE item IN (?, ?) OR item IN (SELECT id FROM public_wish_notes WHERE wish = ?)` : '';
    for (const [item, vote, n] of rows(`SELECT item, vote, COUNT(*) FROM public_wish_votes ${where} GROUP BY item, vote`, only ? [only, designsItem(only), only] : [])) {
      if (!counts.has(item)) counts.set(item, {});
      counts.get(item)[vote] = Number(n);
    }
    const own = new Map(person ? rows(`SELECT item, vote FROM public_wish_votes WHERE person = ?`, [person]) : []);
    return {
      votes: (item) => Object.fromEntries(VOTES.map((v) => [v, counts.get(item)?.[v] ?? 0])),
      picks: (wish, design) => counts.get(designsItem(wish))?.[design] ?? 0,
      mine: (item) => own.get(item) ?? null,
      picked: (wish) => own.get(designsItem(wish)) ?? null,
    };
  }

  const WISH_COLS = 'id, nr, kind, person, title, text, state, answer, released_at, shown, built';
  const shapeWish = ([id, nr, kind, person, title, text, state, answer, releasedAt, shown, built]) => ({ id, nr: nr === null ? null : Number(nr), kind, person, title, text, state, answer, released: releasedAt !== null, shown: shown === 1, built });
  const wishById = (id) => { const r = ID.test(String(id ?? '')) ? one(`SELECT ${WISH_COLS} FROM public_wishes WHERE id = ?`, [id]) : null; return r && shapeWish(r); };

  /**
   * The list, newest first (`only`: that one wish). `person` null: somebody with
   * an account who has done nothing here yet; undefined: everybody, without
   * anything personal. Designs stand in it once Aras has shown them; before
   * that nothing here says that there are any.
   */
  function list(person, only = null) {
    const v = votesOf(person, only);
    const of = (column) => (only ? `WHERE ${column} = ?` : '');
    const which = only ? [only] : [];
    const wishes = rows(`SELECT ${WISH_COLS} FROM public_wishes WHERE (released_at IS NOT NULL OR (person = ? AND person <> '')) ${only ? 'AND id = ?' : ''} ORDER BY COALESCE(released_at, created_at) DESC, rowid DESC`, [person ?? '', ...which]).map(shapeWish);
    const counts = new Map(rows(`SELECT wish, SUM(kind = 'point'), SUM(kind = 'comment') FROM public_wish_notes ${of('wish')} GROUP BY wish`, which).map(([w, p, c]) => [w, { points: Number(p), comments: Number(c) }]));
    const pictures = new Map();
    for (const [id, wish, name, design] of rows(`SELECT id, wish, name, design FROM public_wish_pictures ${of('wish')} ORDER BY wish, pos`, which)) {
      if (!pictures.has(wish)) pictures.set(wish, { own: [], designs: [] });
      if (design) pictures.get(wish).designs.push({ id, name }); else pictures.get(wish).own.push(id);
    }
    const fresh = new Set(person ? rows(`SELECT DISTINCT wish FROM public_wish_news WHERE person = ?`, [person]).map(([w]) => w) : []);
    return wishes.map((w) => {
      const has = pictures.get(w.id);
      const pick = w.shown && has?.designs.length;
      return {
        id: w.id, nr: w.nr, kind: w.kind, title: w.title, text: w.text, state: w.state, answer: w.answer, released: w.released,
        points: counts.get(w.id)?.points ?? 0, comments: counts.get(w.id)?.comments ?? 0,
        votes: v.votes(w.id), pictures: has?.own ?? [],
        ...(pick ? { designs: has.designs.map((d) => ({ ...d, votes: v.picks(w.id, d.id) })), built: w.built || null, ...(person !== undefined ? { picked: v.picked(w.id) } : {}) } : {}),
        ...(person !== undefined ? { mine: v.mine(w.id), own: person !== null && w.person === person, fresh: fresh.has(w.id) } : {}),
      };
    });
  }

  /** One wish with its sub-points and comments; undefined when the caller may not see it. */
  function detail(id, person) {
    const [wish] = list(person, id);
    if (!wish) return undefined;
    const v = votesOf(person, id);
    const fresh = new Set(person ? rows(`SELECT note FROM public_wish_news WHERE person = ? AND wish = ? AND note IS NOT NULL`, [person, id]).map(([n]) => n) : []);
    const about = (noteId, by) => (person !== undefined ? { own: person !== null && by === person, fresh: fresh.has(noteId) } : {});
    const notes = rows(`SELECT id, kind, parent, person, text FROM public_wish_notes WHERE wish = ? ORDER BY created_at, rowid`, [id]);
    const bell = person ? one(`SELECT bell FROM public_wish_bells WHERE wish = ? AND person = ?`, [id, person])?.[0] === 1 : false;
    return {
      ...wish,
      point_list: notes.filter((n) => n[1] === 'point').map(([nid, , , by, text]) => ({ id: nid, text, votes: v.votes(nid), ...(person !== undefined ? { mine: v.mine(nid) } : {}), ...about(nid, by) })),
      comment_list: notes.filter((n) => n[1] === 'comment').map(([nid, , parent, by, text]) => ({ id: nid, to: parent, text, ...about(nid, by) })),
      ...(person !== undefined ? { bell } : {}),
    };
  }

  // ── News ───────────────────────────────────────────────────────────────

  const devicesOfPerson = (person) => rows(`SELECT device_id FROM public_wish_people WHERE person = ?`, [person]).flatMap(([d]) => [...deps.devicesOf(d), d]);

  /** One line of news for a person whose bell rings for this wish. */
  function news(person, wish, kind, note = null) {
    if (one(`SELECT bell FROM public_wish_bells WHERE wish = ? AND person = ?`, [wish, person])?.[0] !== 1) return;
    db.run(`INSERT INTO public_wish_news (wish, person, kind, note, at) VALUES (?, ?, ?, ?, ?)`, [wish, person, kind, note, now()]);
    if (isOpen()) deps.tell([...new Set(devicesOfPerson(person))], { type: 'public_wish_news' });
  }

  /** The first own text switches the bell on; whoever switched it off keeps it off. */
  const ringFor = (person, wish) => db.run(`INSERT OR IGNORE INTO public_wish_bells (wish, person, bell) VALUES (?, ?, 1)`, [wish, person]);

  function newsOfComment(wish, person, note, spokenTo) {
    for (const [other] of rows(`SELECT person FROM public_wish_bells WHERE wish = ? AND bell = 1 AND person <> ?`, [wish.id, person])) {
      news(other, wish.id, spokenTo.has(other) ? 'reply' : other === wish.person ? 'comment' : 'comment_other', note);
    }
  }

  /** What a device is told: `unread` for the dot, `told` once for the notice. */
  function state(person) {
    if (!isOpen()) return { open: false };
    if (!person) return { open: true, unread: 0, told: [] };
    const unread = Number(one(`SELECT COUNT(DISTINCT wish) FROM public_wish_news WHERE person = ?`, [person])[0]);
    const told = rows(`SELECT n.id, n.wish, n.kind, w.title, w.person FROM public_wish_news n JOIN public_wishes w ON w.id = n.wish WHERE n.person = ? AND n.told = 0 ORDER BY n.id`, [person]);
    if (told.length) db.run(`UPDATE public_wish_news SET told = 1 WHERE person = ? AND told = 0`, [person]);
    return { open: true, unread, told: told.map(([, wish, kind, title, by]) => ({ wish, kind: kind === 'answer' && by !== person ? 'answer_other' : kind, title })) };
  }

  // ── Writing ────────────────────────────────────────────────────────────

  /** An app that sends the same text again (no answer came) gets what already stands. */
  const idOf = (person, request) => createHash('sha256').update(`${person}|${request}`).digest('hex').slice(0, 24);

  function write(deviceId, body) {
    if (!deps.mayWrite(deviceId)) return fail(403, 'eudi_required');
    if (typeof body.request !== 'string' || !/^[0-9a-f]{32}$/.test(body.request)) return fail(400, 'invalid_request');
    const person = personOf(deviceId, true);
    const id = idOf(person, body.request);
    if (one(`SELECT 1 FROM public_wishes WHERE id = ? UNION SELECT 1 FROM public_wish_notes WHERE id = ?`, [id, id])) return done({ ok: true, id });
    if (body.kind === 'wish') return writeWish(person, id, body);
    if (body.kind === 'point' || body.kind === 'comment') return writeNote(person, id, body);
    return fail(400, 'invalid_kind');
  }

  function writeWish(person, id, body) {
    const title = oneLine(body.title, WISH_LIMITS.title);
    const text = cleanText(body.text ?? '', WISH_LIMITS.text);
    if (title === null || text === null) return fail(400, 'text_too_long');
    if (!title) return fail(400, 'text_missing');
    const word = words.refusal(title, text);
    if (word) return fail(422, 'word', word);
    const pics = readPictures(body.pictures, WISH_LIMITS.pictures, PICTURE_MAX);
    if (!pics.ok) return fail(400, pics.error);
    if (Number(one(`SELECT COUNT(*) FROM public_wishes WHERE person = ? AND released_at IS NULL`, [person])[0]) >= WAITING_PER_PERSON) return fail(429, 'rate_limited');
    if (Number(one(`SELECT COUNT(*) FROM public_wishes WHERE released_at IS NULL`)[0]) >= WAITING_ALL) return fail(429, 'rate_limited');
    if (!brake(person, 'wish', 'wishAll')) return fail(429, 'rate_limited');
    layWish({ id, person, title, text }, pics.pictures);
    ringFor(person, id);
    return done({ ok: true, id });
  }

  const layPicture = (wish, pos, { name = '', mime, buf }, design = 0) => db.run(`INSERT INTO public_wish_pictures (id, wish, pos, name, mime, bytes, design) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [randomBytes(12).toString('hex'), wish, pos, name, mime, buf, design]);

  function layWish({ id, person, title, text }, pictures) {
    pictures.forEach((p, pos) => layPicture(id, pos, p));
    db.run(`INSERT INTO public_wishes (id, kind, person, title, text, state, created_at) VALUES (?, 'wish', ?, ?, ?, 'neu', ?)`, [id, person, title, text, now()]);
  }

  function writeNote(person, id, body) {
    const wish = wishById(body.wish);
    if (!wish?.released) return fail(404, 'wish_unknown');
    const text = body.kind === 'point' ? oneLine(body.text, WISH_LIMITS.point) : cleanText(body.text, WISH_LIMITS.comment);
    if (text === null) return fail(400, 'text_too_long');
    if (!text) return fail(400, 'text_missing');
    const word = words.refusal(text);
    if (word) return fail(422, 'word', word);
    // A reply to a reply stays in the same conversation; both it answers hear of it.
    let parent = null;
    const spokenTo = new Set();
    if (body.kind === 'comment' && body.to !== undefined && body.to !== null) {
      const to = one(`SELECT id, parent, person FROM public_wish_notes WHERE id = ? AND wish = ? AND kind = 'comment'`, [String(body.to), wish.id]);
      if (!to) return fail(404, 'comment_unknown');
      parent = to[1] ?? to[0];
      spokenTo.add(to[2]);
      spokenTo.add(one(`SELECT person FROM public_wish_notes WHERE id = ?`, [parent])?.[0]);
    }
    if (!brake(person, 'note', 'noteDay', 'noteAll')) return fail(429, 'rate_limited');
    db.run(`INSERT INTO public_wish_notes (id, wish, kind, parent, person, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [id, wish.id, body.kind, parent, person, text, now()]);
    ringFor(person, wish.id);
    if (body.kind === 'comment') newsOfComment(wish, person, id, spokenTo);
    return done({ ok: true, id });
  }

  // ── Voting, picking, bell, report ──────────────────────────────────────

  /** What a vote or a report is about: a released wish, or something under one. */
  function itemOf(id) {
    const wish = wishById(id);
    if (wish) return wish.released ? { id: wish.id, wish, kind: 'wish', person: wish.person, text: `${wish.title}\n${wish.text}`.trim() } : null;
    const n = ID.test(String(id ?? '')) ? one(`SELECT id, wish, kind, person, text FROM public_wish_notes WHERE id = ?`, [id]) : null;
    return n ? { id: n[0], wish: wishById(n[1]), kind: n[2], person: n[3], text: n[4] } : null;
  }

  /** `item` is what is voted on, `wish` the wish it belongs to. */
  function castVote(deviceId, item, wish, vote) {
    const person = personOf(deviceId, true);
    if (!brake(person, 'vote')) return fail(429, 'rate_limited');
    if (vote === null) db.run(`DELETE FROM public_wish_votes WHERE item = ? AND person = ?`, [item, person]);
    else db.run(`INSERT OR REPLACE INTO public_wish_votes (item, person, vote) VALUES (?, ?, ?)`, [item, person, vote]);
    return done({ ok: true, wish: detail(wish, person) });
  }

  const designOf = (wish, id) => !!one(`SELECT 1 FROM public_wish_pictures WHERE id = ? AND wish = ? AND design = 1`, [String(id ?? ''), wish]);
  const designIds = (wish) => rows(`SELECT id FROM public_wish_pictures WHERE wish = ? AND design = 1 ORDER BY pos`, [wish]).map(([id]) => id);

  const actions = {
    vote(deviceId, body) {
      const item = itemOf(body.id);
      if (!item || (item.kind !== 'wish' && item.kind !== 'point')) return fail(404, 'wish_unknown');
      if (body.vote !== null && !VOTES.includes(body.vote)) return fail(400, 'invalid_vote');
      return castVote(deviceId, item.id, item.wish.id, body.vote);
    },
    pick(deviceId, body) {
      const wish = wishById(body.id);
      if (!wish?.released || !wish.shown) return fail(404, 'wish_unknown');
      if (body.design !== null && !designOf(wish.id, body.design)) return fail(400, 'invalid_design');
      // One is being built: the picking is over, what was picked stays.
      if (wish.built) return fail(409, 'design_built');
      return castVote(deviceId, designsItem(wish.id), wish.id, body.design);
    },
    bell(deviceId, body) {
      const wish = wishById(body.id);
      if (!wish?.released || typeof body.on !== 'boolean') return fail(404, 'wish_unknown');
      db.run(`INSERT OR REPLACE INTO public_wish_bells (wish, person, bell) VALUES (?, ?, ?)`, [wish.id, personOf(deviceId, true), body.on ? 1 : 0]);
      return done();
    },
    seen(deviceId, body) {
      const person = personOf(deviceId);
      if (person) db.run(`DELETE FROM public_wish_news WHERE person = ? AND wish = ?`, [person, String(body.id ?? '')]);
      return done();
    },
    write,
    async report(deviceId, body) {
      const item = itemOf(body.id);
      if (!item) return fail(404, 'wish_unknown');
      if (!Object.hasOwn(OFFENCES, body.offence)) return fail(400, 'invalid_offence');
      const person = personOf(deviceId, true);
      // The same person's second report says nothing new.
      if (one(`SELECT 1 FROM public_wish_reports WHERE item = ? AND person = ?`, [item.id, person])) return done();
      const forgejo = deps.supportForgejo();
      if (!forgejo?.token) return fail(503, 'support_not_configured');
      const slot = brake(person, 'report', 'reportAll');
      if (!slot) return fail(429, 'rate_limited');
      const ticket = newTicketId(randomBytes);
      const made = await createSupportIssue({ ...forgejo, title: REPORT_ISSUE_TITLE, body: reportBody(item, body.offence, ticket), timeoutMs: 30_000 });
      if (!made.ok) { slot.release(); return fail(502, made.error); }
      db.run(`INSERT OR IGNORE INTO public_wish_reports (item, person, offence, at) VALUES (?, ?, ?, ?)`, [item.id, person, body.offence, now()]);
      db.run(`INSERT INTO support_tickets (ticket, al_id, created_at, issue, kind) VALUES (?, '', ?, ?, 'report')`, [ticket, now(), made.number]);
      return done();
    },
  };

  /** The report as the support reads it: what was said and where — never who reported or who wrote it. */
  function reportBody(item, offence, ticket) {
    const what = { wish: 'Wunsch', point: 'Unterpunkt', comment: 'Kommentar' }[item.kind];
    const text = `Gemeldet: ${what} bei den Wünschen an Aregoland\nGrund: ${OFFENCES[offence]}\nWunsch: ${item.wish.title}\nAdresse: https://aregoland.de/wishes/${item.wish.nr}\nSo steht es dort:\n${item.text.split('\n').map((l) => `  ${l}`).join('\n')}`;
    const f = fenceFor(text);
    return `${f}text\n${text}\n${f}\n\nOhne Namen · keine AL-ID\nTicket: ${ticket}\n`;
  }

  // ── Aras' doors ────────────────────────────────────────────────────────

  const nextNr = () => {
    const nr = Math.max(Number(setting('last_nr') ?? 0), Number(one(`SELECT COALESCE(MAX(nr), 0) FROM public_wishes`)[0])) + 1;
    setSetting('last_nr', nr); // a deleted wish's address goes to no other
    return nr;
  };
  const release = (id) => db.run(`UPDATE public_wishes SET nr = ?, released_at = ? WHERE id = ?`, [nextNr(), now(), id]);

  /** Designs from a request; `wish`: those with an id must lie at it already, each once. */
  function readDesigns(list, wish = null) {
    if (!Array.isArray(list) || list.length > WISH_LIMITS.designs) return { ok: false, error: 'designs_too_many' };
    const names = list.map((d) => oneLine(d?.name, DESIGN_NAME_MAX));
    if (names.some((n) => !n)) return { ok: false, error: 'design_name_missing' };
    const ids = list.map((d) => d.id).filter((id) => id !== undefined);
    if (new Set(ids).size !== ids.length || !ids.every((id) => wish && designOf(wish, id))) return { ok: false, error: 'design_unknown' };
    const pics = readPictures(list.filter((d) => d.id === undefined).map((d) => d.picture), WISH_LIMITS.designs, DESIGN_MAX);
    if (!pics.ok) return { ok: false, error: pics.error };
    const fresh = pics.pictures.values();
    return { ok: true, designs: list.map((d, i) => ({ name: names[i], ...(d.id === undefined ? fresh.next().value : { id: d.id }) })) };
  }

  const aras = {
    list() {
      const v = votesOf(null);
      const reported = new Map(rows(`SELECT item, COUNT(*) FROM public_wish_reports GROUP BY item`).map(([i, n]) => [i, Number(n)]));
      const more = new Map(rows(`SELECT id, created_at, released_at FROM public_wishes`).map(([i, c, r]) => [i, { created_at: Number(c), released_at: r === null ? null : Number(r) }]));
      const wishes = rows(`SELECT ${WISH_COLS} FROM public_wishes ORDER BY released_at IS NOT NULL, created_at DESC`).map(shapeWish).map((w) => ({
        id: w.id, nr: w.nr, kind: w.kind, title: w.title, text: w.text, state: w.state, answer: w.answer, ...more.get(w.id),
        votes: v.votes(w.id), reports: reported.get(w.id) ?? 0,
        pictures: rows(`SELECT id, name FROM public_wish_pictures WHERE wish = ? AND design = 0 ORDER BY pos`, [w.id]).map(([id, name]) => ({ id, name })),
        designs: rows(`SELECT id, name FROM public_wish_pictures WHERE wish = ? AND design = 1 ORDER BY pos`, [w.id]).map(([id, name]) => ({ id, name, votes: v.picks(w.id, id) })),
        shown: w.shown, built: w.built || null,
        notes: rows(`SELECT id, kind, parent, text, created_at FROM public_wish_notes WHERE wish = ? ORDER BY created_at, rowid`, [w.id]).map(([id, kind, parent, text, at]) => ({
          id, kind, to: parent, text, created_at: Number(at), reports: reported.get(id) ?? 0, ...(kind === 'point' ? { votes: v.votes(id) } : {}),
        })),
      }));
      // `designs_at_wish`: people can see designs at a wish here; the KZ offers them only then.
      return done({ open: isOpen(), limits: WISH_LIMITS, designs_at_wish: true, wishes });
    },
    release(body) {
      const wish = wishById(body.id);
      if (!wish) return fail(404, 'wish_unknown');
      if (!wish.released) { release(wish.id); news(wish.person, wish.id, 'public'); }
      return done({ ok: true, nr: wishById(wish.id).nr });
    },
    change(body) {
      const wish = wishById(body.id);
      if (wish) {
        const title = body.title === undefined ? wish.title : oneLine(body.title, WISH_LIMITS.title);
        const text = body.text === undefined ? wish.text : cleanText(body.text, WISH_LIMITS.text);
        if (!title || text === null) return fail(400, 'text_invalid');
        db.run(`UPDATE public_wishes SET title = ?, text = ? WHERE id = ?`, [title, text, wish.id]);
        return done();
      }
      const note = one(`SELECT id, kind FROM public_wish_notes WHERE id = ?`, [String(body.id ?? '')]);
      if (!note) return fail(404, 'wish_unknown');
      const text = note[1] === 'point' ? oneLine(body.text, WISH_LIMITS.point) : cleanText(body.text, WISH_LIMITS.comment);
      if (!text) return fail(400, 'text_invalid');
      db.run(`UPDATE public_wish_notes SET text = ? WHERE id = ?`, [text, note[0]]);
      return done();
    },
    'picture-remove'(body) {
      const p = one(`SELECT id FROM public_wish_pictures WHERE id = ? AND design = 0`, [String(body.id ?? '')]);
      if (!p) return fail(404, 'picture_unknown');
      db.run(`DELETE FROM public_wish_pictures WHERE id = ?`, [p[0]]);
      return done();
    },
    delete(body) {
      const wish = wishById(body.id);
      if (wish) { dropWish(db, wish.id); return done(); }
      const note = one(`SELECT id FROM public_wish_notes WHERE id = ?`, [String(body.id ?? '')]);
      if (!note) return fail(404, 'wish_unknown');
      // A comment takes its replies along; a reply goes alone.
      for (const [r] of rows(`SELECT id FROM public_wish_notes WHERE parent = ?`, [note[0]])) dropNoteRows(db, r);
      dropNoteRows(db, note[0]);
      return done();
    },
    answer(body) {
      const wish = wishById(body.id);
      if (!wish?.released) return fail(404, 'wish_unknown');
      const text = cleanText(body.text ?? '', ANSWER_MAX);
      if (!WISH_STATES.includes(body.state) || text === null) return fail(400, 'answer_invalid');
      if (!text && body.state !== 'neu') return fail(400, 'text_missing');
      if (body.state === wish.state && text === wish.answer) return done();
      db.run(`UPDATE public_wishes SET state = ?, answer = ? WHERE id = ?`, [body.state, text, wish.id]);
      if (text) for (const [p] of rows(`SELECT person FROM public_wish_bells WHERE wish = ? AND bell = 1`, [wish.id])) news(p, wish.id, 'answer');
      return done();
    },
    /** Aras' own wish, public at once; designs laid with it (none, or 2 to 6, each picture with its name) are shown at once too. */
    own(body) {
      const title = oneLine(body.title, WISH_LIMITS.title);
      const text = cleanText(body.text ?? '', WISH_LIMITS.text);
      if (!title || text === null) return fail(400, 'text_invalid');
      const given = readDesigns(body.designs ?? []);
      if (!given.ok) return fail(400, given.error);
      if (given.designs.length === 1) return fail(400, 'two_designs_needed');
      const id = randomBytes(12).toString('hex');
      layWish({ id, person: '', title, text }, []);
      given.designs.forEach((d, pos) => layPicture(id, pos, d, 1));
      if (given.designs.length) db.run(`UPDATE public_wishes SET shown = 1 WHERE id = ?`, [id]);
      release(id);
      return done({ ok: true, id, nr: wishById(id).nr });
    },
    /**
     * The designs of a released wish as they shall lie there, in this order: a
     * new one {name, picture}, one that lies there already {id, name}; what is
     * not named goes. Nobody but Aras sees them, and they can change until they
     * are shown (`designs-show`) or one is built.
     */
    designs(body) {
      const wish = wishById(body.id);
      if (!wish?.released) return fail(404, 'wish_unknown');
      if (wish.shown || wish.built) return fail(409, 'designs_fixed');
      const given = readDesigns(body.designs, wish.id);
      if (!given.ok) return fail(400, given.error);
      const kept = new Set(given.designs.map((d) => d.id).filter(Boolean));
      for (const id of designIds(wish.id)) if (!kept.has(id)) db.run(`DELETE FROM public_wish_pictures WHERE id = ?`, [id]);
      given.designs.forEach((d, pos) => {
        if (d.id) db.run(`UPDATE public_wish_pictures SET name = ?, pos = ? WHERE id = ?`, [d.name, pos, d.id]);
        else layPicture(wish.id, pos, d, 1);
      });
      return done();
    },
    /** From here on people see the designs and pick. */
    'designs-show'(body) {
      const wish = wishById(body.id);
      if (!wish?.released) return fail(404, 'wish_unknown');
      if (wish.shown) return done();
      if (wish.built) return fail(409, 'designs_fixed');
      if (designIds(wish.id).length < 2) return fail(409, 'two_designs_needed');
      db.run(`UPDATE public_wishes SET shown = 1 WHERE id = ?`, [wish.id]);
      return done();
    },
    /** This design is built: nobody picks any more. Shown or not stays as it is. */
    build(body) {
      const wish = wishById(body.id);
      if (!wish?.released) return fail(404, 'wish_unknown');
      if (!designOf(wish.id, body.design)) return fail(404, 'design_unknown');
      if (wish.built && wish.built !== body.design) return fail(409, 'design_built');
      db.run(`UPDATE public_wishes SET built = ? WHERE id = ?`, [body.design, wish.id]);
      return done();
    },
    open(body) {
      if (typeof body.open !== 'boolean') return fail(400, 'invalid_open');
      setSetting('open', body.open ? 1 : 0);
      return done({ ok: true, open: isOpen() });
    },
    words: () => done({ words: words.active(), suggestions: words.suggested() }),
    'words/add': (body) => wordAnswer(words.add(body)),
    'words/change': (body) => wordAnswer(words.change(body.id, body)),
    'words/delete': (body) => wordAnswer(words.remove(body.id)),
    'words/accept': (body) => wordAnswer(words.change(body.id, body, { accept: true })),
    'words/decline': (body) => wordAnswer(words.decline(body.id)),
  };
  const wordAnswer = (r) => (r.ok ? done(r) : fail(r.error === 'word_unknown' ? 404 : r.error === 'word_exists' ? 409 : 400, r.error));

  async function handleAras(req, res, path) {
    const name = path.slice('/admin/public-wishes'.length).replace(/^\//, '') || 'list';
    const picture = /^picture\/([0-9a-f]{24})$/.exec(name);
    const reading = name === 'list' || name === 'words' || picture;
    if ((!Object.hasOwn(aras, name) && !picture) || req.method !== (reading ? 'GET' : 'POST')) return reply(res, 404, { error: 'not_found' });
    const auth = deps.isAras(req);
    if (!auth.ok) {
      // dev: a test device plays Aras in a scenario; never on live (deps.isTestRole answers false there).
      const device = deps.callerDevice(req);
      if (!device || !deps.isTestRole(device)) return reply(res, auth.status, { error: auth.error });
    }
    if (picture) return sendPicture(res, picture[1], () => true, 'no-store');
    const body = reading ? {} : await readJson(req, name === 'designs' || name === 'own' ? ADMIN_BODY_MAX : 64 * 1024);
    if (body === 'large') return reply(res, 413, { error: 'body_too_large' });
    if (!body) return reply(res, 400, { error: 'invalid_json' });
    const r = aras[name](body);
    return reply(res, r.status, r.body);
  }

  // ── Pictures, web page ─────────────────────────────────────────────────

  /** `asJson`: the native app's way to our server (the core's route table) carries text only. */
  function sendPicture(res, id, maySee, cache, asJson = false) {
    const p = one(`SELECT p.mime, p.bytes, p.design, w.released_at, w.shown, w.person FROM public_wish_pictures p JOIN public_wishes w ON w.id = p.wish WHERE p.id = ?`, [id]);
    // A design Aras has not shown is his alone, whoever wrote the wish.
    const released = !!p && p[3] !== null && (!p[2] || p[4] === 1);
    if (!p || !maySee({ released, person: p[2] ? '' : p[5] })) return reply(res, 404, { error: 'not_found' });
    if (asJson) return reply(res, 200, { mime: p[0], data: Buffer.from(p[1]).toString('base64') });
    // Short: a picture Aras deletes is gone from every browser within minutes.
    res.writeHead(200, { 'Content-Type': p[0], 'Content-Length': p[1].length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': released ? cache : 'no-store', 'Content-Security-Policy': "default-src 'none'" });
    res.end(p[1]);
  }

  function handlePage(req, res, path) {
    const nr = /^\/wishes(?:\/([1-9]\d{0,8}))?\/?$/i.exec(path);
    const shell = readShell(deps.shellFile);
    const send = (status, type, text) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache, must-revalidate' }); res.end(text); };
    if (path === '/wishes/sitemap.xml') return isOpen() ? send(200, 'application/xml; charset=utf-8', sitemapXml(list(undefined))) : reply(res, 404, { error: 'not_found' });
    const all = isOpen() ? list(undefined) : null;
    const wish = nr?.[1] ? all?.find((w) => w.nr === Number(nr[1])) : null;
    if (!nr || !all || (nr[1] && !wish)) return reply(res, 404, { error: 'not_found' }); // nginx shows the 404 page
    if (!shell) return reply(res, 503, { error: 'page_missing' });
    return send(200, 'text/html; charset=utf-8', wishPageHtml(shell, wish ? { wish: detail(wish.id, undefined) } : { list: all }));
  }

  return {
    words,
    /** True when the request was one of these routes (and is answered). */
    async handle(req, res) {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/admin/public-wishes' || path.startsWith('/admin/public-wishes/')) { await handleAras(req, res, path); return true; }
      if (path === '/wishes' || path.startsWith('/wishes/')) {
        if (req.method === 'GET' || req.method === 'HEAD') handlePage(req, res, path); else reply(res, 405, { error: 'method_not_allowed' });
        return true;
      }
      const mine = path.startsWith('/public-wishes/') || path === '/word-list' || path === '/word-list/suggest';
      if (!mine) return false;

      // Everybody, without an account: what is public.
      if (req.method === 'GET' && path === '/public-wishes/public') { isOpen() ? reply(res, 200, { wishes: list(undefined) }, { 'Cache-Control': 'no-cache' }) : reply(res, 404, { error: 'not_found' }); return true; }
      const shown = req.method === 'GET' && /^\/public-wishes\/public\/([1-9]\d{0,8})$/.exec(path);
      if (shown) {
        const wish = isOpen() ? one(`SELECT id FROM public_wishes WHERE nr = ? AND released_at IS NOT NULL`, [Number(shown[1])]) : null;
        wish ? reply(res, 200, { wish: detail(wish[0], undefined) }, { 'Cache-Control': 'no-cache' }) : reply(res, 404, { error: 'not_found' });
        return true;
      }
      const picture = req.method === 'GET' && /^\/public-wishes\/picture\/([0-9a-f]{24})$/.exec(path);
      if (picture) {
        // An unreleased wish's picture: only for the person who wrote it.
        const device = deps.callerDevice(req);
        sendPicture(res, picture[1], (p) => (p.released ? isOpen() || !!device : !!device && p.person !== '' && p.person === personOf(device)), 'public, max-age=300', /[?&]form=json(?:&|$)/.test(req.url));
        return true;
      }

      const device = deps.callerDevice(req);
      if (!device) { reply(res, 401, { error: 'session_required' }); return true; }
      if (!deps.isPerson(device)) { reply(res, 403, { error: 'no_al_id' }); return true; }

      if (path === '/word-list' || path === '/word-list/suggest') {
        if (deps.ageLevel(device) < WORD_LIST_AGE) { reply(res, 403, { error: 'age_required' }); return true; }
        if (req.method === 'GET' && path === '/word-list') { reply(res, 200, { words: words.active().map(({ word, reason, language, meaning }) => ({ word, reason, language, meaning })) }); return true; }
        if (req.method !== 'POST' || path === '/word-list') { reply(res, 405, { error: 'method_not_allowed' }); return true; }
        const body = await readJson(req, 8 * 1024);
        if (!body || body === 'large') { reply(res, 400, { error: 'invalid_json' }); return true; }
        const slot = brake(personOf(device, true), 'suggest');
        const r = slot ? wordAnswer(words.suggest(body)) : fail(429, 'rate_limited');
        if (slot && r.status !== 200) slot.release();
        reply(res, r.status, r.status === 200 ? { ok: true } : r.body);
        return true;
      }

      if (req.method === 'GET' && path === '/public-wishes/state') { reply(res, 200, state(personOf(device))); return true; }
      if (!isOpen()) { reply(res, 404, { error: 'closed' }); return true; }
      if (req.method === 'GET' && path === '/public-wishes/list') {
        reply(res, 200, {
          may_write: deps.mayWrite(device), limits: WISH_LIMITS,
          // What the check needs, for every age; the readable list with meanings is /word-list.
          words: words.active().map(({ word, reason }) => ({ word, reason })),
          wishes: list(personOf(device)),
        });
        return true;
      }
      const opened = req.method === 'GET' && /^\/public-wishes\/wish\/([0-9a-f]{24})$/.exec(path);
      if (opened) {
        const wish = detail(opened[1], personOf(device));
        wish ? reply(res, 200, { wish }) : reply(res, 404, { error: 'wish_unknown' });
        return true;
      }
      const name = path.slice('/public-wishes/'.length);
      if (req.method === 'POST' && Object.hasOwn(actions, name)) {
        // Asked before up to nine megabytes are read, and again at the write.
        if (name === 'write' && !deps.mayWrite(device)) { reply(res, 403, { error: 'eudi_required' }); return true; }
        const body = await readJson(req, name === 'write' ? WRITE_BODY_MAX : 4 * 1024);
        const r = body === 'large' ? fail(413, 'body_too_large') : body ? await actions[name](device, body) : fail(400, 'invalid_json');
        reply(res, r.status, r.body);
        return true;
      }
      reply(res, 404, { error: 'not_found' });
      return true;
    },
  };
}
