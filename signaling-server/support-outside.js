// 3480 — „Schreib uns“ without the app: the support form on Aregoland's own
// public page (aregoland.eu/support, aregoland.eu/hilfe; card 2.3.10).
//
// Anyone without an account writes to us. The visitor's browser SEALS the
// message (text and an optional reply address) for CC's support intake before
// it leaves: ECDH P-256 with a fresh key per message, HKDF-SHA256, AES-256-GCM
// (`src/app/lib/support-outside.ts`; CC opens it in server/supportOutside.ts).
// This server never holds a readable word of it (S1): it keeps the sealed
// envelope until CC fetches it and deletes it on CC's receipt — at most
// `HOLD_MS` when CC never comes.
//
// SPAM, without a captcha and without tracking (Aras Q340):
//   * proof of work — the browser solves a small task before sending
//     (`POW_BITS` leading zero bits of SHA-256 over challenge, envelope and a
//     number it counts up). A challenge is signed by us, lives `CHALLENGE_MS`
//     and counts once.
//   * a hidden field (`website`) only a robot fills: answered 202, dropped.
//   * per sender (the address of the request, only as a keyed hash, only in
//     memory): `LIMITS.perSender`; over all `LIMITS.perDay`; at most
//     `HOLD_MAX` envelopes waiting.
//   * one click in CC blocks a sender (`/admin/support-outside/block`): its
//     keyed hash stays `BLOCK_MS`, and so does nothing else.
//
// ROUTES (server.js hands requests here first, `handle`):
//   GET  /support-outside/challenge     — { challenge, bits, key, max }, 503 without CC's key
//   POST /support-outside/send          — { challenge, nonce, sealed, website? } → 202
//   POST /admin/support-outside/pickup  — CC (SUPPORT_REPLY_TOKEN): its public key in, the waiting envelopes out
//   POST /admin/support-outside/ack     — CC: { ids } — deleted
//   POST /admin/support-outside/block   — CC: { sender } — that sender is refused for 30 days
// The two open routes answer every origin: the page may lie on the house's
// node at another address; nothing rides on a cookie.

import { createHash, createHmac, generateKeyPairSync, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto';

export const SUPPORT_OUTSIDE_TEXT_MAX = 4000;
export const SUPPORT_OUTSIDE_REPLY_MAX = 200;
export const POW_BITS = 18;
export const CHALLENGE_MS = 15 * 60_000;
export const HOLD_MS = 7 * 24 * 60 * 60_000;
export const HOLD_MAX = 500;
export const BLOCK_MS = 30 * 24 * 60 * 60_000;
export const SEND_BODY_MAX_BYTES = 40 * 1024;
const PICKUP_MAX = 50;
/** The envelope's ciphertext: text and address as UTF-8 JSON (≤ 4 bytes a character) plus the tag, base64url. */
const CT_MAX_CHARS = Math.ceil(((SUPPORT_OUTSIDE_TEXT_MAX + SUPPORT_OUTSIDE_REPLY_MAX) * 4 + 64) * 4 / 3);
export const LIMITS = Object.freeze({
  challengePerSender: { max: 20, windowMs: 60 * 60_000 },
  challengeAll: { max: 3000, windowMs: 60 * 60_000 },
  perSender: { max: 3, windowMs: 60 * 60_000 },
  perSenderDay: { max: 10, windowMs: 24 * 60 * 60_000 },
  perDay: { max: 200, windowMs: 24 * 60 * 60_000 },
});

const KEY_NAME = 'support_outside_recipient';
const SENDER_SECRET_NAME = 'support_outside_sender';
const SENDER = /^[0-9a-f]{32}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
const ID = /^[0-9a-f]{32}$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '600',
};

export function ensureSupportOutsideTables(db) {
  db.run(`CREATE TABLE IF NOT EXISTS server_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  // One sealed envelope per message, until CC fetched and confirmed it.
  // `sender` is the keyed hash of the address it came from — the one thing a
  // block in CC can name.
  db.run(`
    CREATE TABLE IF NOT EXISTS support_outside_inbox (
      id         TEXT PRIMARY KEY,
      sealed     TEXT NOT NULL,
      sender     TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS support_outside_blocks (
      sender     TEXT PRIMARY KEY,
      blocked_at INTEGER NOT NULL
    )
  `);
}

/** The hourly tick: what CC never fetched, and blocks past their time. */
export function sweepSupportOutside(db, now = Date.now()) {
  db.run(`DELETE FROM support_outside_inbox WHERE created_at < ?`, [now - HOLD_MS]);
  db.run(`DELETE FROM support_outside_blocks WHERE blocked_at < ?`, [now - BLOCK_MS]);
}

/** Leading zero bits of a hash. */
export function leadingZeroBits(buf) {
  let n = 0;
  for (const byte of buf) {
    if (byte === 0) { n += 8; continue; }
    return n + Math.clz32(byte) - 24;
  }
  return n;
}

/** The bytes the work is done on — the same string the page hashes (support-outside.ts `powInput`). */
export function powInput(challenge, ctHash, nonce) {
  return `${challenge}.${ctHash}.${nonce}`;
}

function sha256Hex(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/** A P-256 public key as JWK, rebuilt field by field — or null. */
export function readPublicJwk(k) {
  if (!k || typeof k !== 'object') return null;
  if (k.kty !== 'EC' || k.crv !== 'P-256') return null;
  if (typeof k.x !== 'string' || typeof k.y !== 'string' || !B64URL.test(k.x) || !B64URL.test(k.y)) return null;
  if (k.x.length !== 43 || k.y.length !== 43) return null;
  return { kty: 'EC', crv: 'P-256', x: k.x, y: k.y };
}

/** The sealed envelope's shape — rebuilt, never the received object. */
export function readSealed(s) {
  if (!s || typeof s !== 'object' || s.v !== 1) return null;
  const epk = readPublicJwk(s.epk);
  if (!epk) return null;
  if (typeof s.iv !== 'string' || s.iv.length !== 16 || !B64URL.test(s.iv)) return null;
  if (typeof s.ct !== 'string' || s.ct.length < 24 || s.ct.length > CT_MAX_CHARS || !B64URL.test(s.ct)) return null;
  return { v: 1, epk, iv: s.iv, ct: s.ct };
}

/**
 * @param {object} deps
 * @param {*} deps.db
 * @param {(req, max) => Promise<string>} deps.readBody
 * @param {(req) => string} deps.callerIp
 * @param {(map, key, max, windowMs) => ({ release(): void } | null)} deps.takeRateSlot
 * @param {() => string} deps.replyToken   CC's token (SUPPORT_REPLY_TOKEN), '' when not set
 * @param {(header: string|undefined, token: string) => boolean} deps.bearerMatches
 * @param {boolean} [deps.devStub]  dev: without CC's key a stand-in key answers and nothing is kept (as support-intake-stub.js)
 * @param {() => number} [deps.now]
 */
export function createSupportOutsideRoutes(deps) {
  const { db, readBody, callerIp, takeRateSlot, replyToken, bearerMatches } = deps;
  const now = deps.now ?? Date.now;
  ensureSupportOutsideTables(db);

  // Signs our challenges — only in memory: a restart makes the open ones void, nothing else.
  const challengeSecret = nodeRandomBytes(32);
  const usedChallenges = new Map(); // challenge → expiry
  const brakes = {
    challengeSender: new Map(), challengeAll: new Map(),
    sender: new Map(), senderDay: new Map(), day: new Map(),
  };
  let devStubKey = null;

  // The sender's key for its hash. Kept in `server_keys` so a block holds over a restart.
  function senderSecret() {
    const r = db.exec(`SELECT value FROM server_keys WHERE name = ?`, [SENDER_SECRET_NAME]);
    if (r.length && r[0].values.length) return Buffer.from(String(r[0].values[0][0]), 'hex');
    const neu = nodeRandomBytes(32);
    db.run(`INSERT OR REPLACE INTO server_keys (name, value) VALUES (?, ?)`, [SENDER_SECRET_NAME, neu.toString('hex')]);
    return neu;
  }
  const secret = senderSecret();
  const senderOf = (req) => createHmac('sha256', secret).update(String(callerIp(req))).digest('hex').slice(0, 32);

  function recipientKey() {
    try {
      const r = db.exec(`SELECT value FROM server_keys WHERE name = ?`, [KEY_NAME]);
      if (r.length && r[0].values.length) return readPublicJwk(JSON.parse(String(r[0].values[0][0])));
    } catch {}
    return null;
  }

  function isBlocked(sender) {
    const r = db.exec(`SELECT blocked_at FROM support_outside_blocks WHERE sender = ?`, [sender]);
    return !!(r.length && r[0].values.length && Number(r[0].values[0][0]) > now() - BLOCK_MS);
  }

  function makeChallenge() {
    const head = `c1.${now()}.${nodeRandomBytes(8).toString('hex')}`;
    return `${head}.${createHmac('sha256', challengeSecret).update(head).digest('hex').slice(0, 32)}`;
  }

  /** null when the challenge is ours, fresh and unused — else the refusal's code. */
  function challengeRefusal(challenge) {
    if (typeof challenge !== 'string' || challenge.length > 120) return 'invalid_challenge';
    const m = /^(c1\.(\d{1,15})\.[0-9a-f]{16})\.([0-9a-f]{32})$/.exec(challenge);
    if (!m) return 'invalid_challenge';
    const want = createHmac('sha256', challengeSecret).update(m[1]).digest('hex').slice(0, 32);
    if (!timingSafeEqual(Buffer.from(want), Buffer.from(m[3]))) return 'invalid_challenge';
    const issued = Number(m[2]);
    if (!(issued <= now() && issued > now() - CHALLENGE_MS)) return 'challenge_expired';
    if (usedChallenges.has(challenge)) return 'challenge_used';
    return null;
  }

  // Memory only, and only as long as a window needs it.
  function sweepMemory() {
    const t = now();
    for (const [c, until] of usedChallenges) if (until < t) usedChallenges.delete(c);
    const longest = { challengeSender: LIMITS.challengePerSender.windowMs, challengeAll: LIMITS.challengeAll.windowMs,
      sender: LIMITS.perSender.windowMs, senderDay: LIMITS.perSenderDay.windowMs, day: LIMITS.perDay.windowMs };
    for (const [name, map] of Object.entries(brakes)) {
      for (const [k, stamps] of map) if (!stamps.some((s) => s > t - longest[name])) map.delete(k);
    }
  }
  const sweepTimer = setInterval(sweepMemory, 10 * 60_000);
  sweepTimer.unref?.();

  function reply(res, status, body, extra = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  }

  async function readJson(req, max) {
    try { return JSON.parse(await readBody(req, max)); } catch (e) {
      return e?.code === 'body_too_large' ? { __tooLarge: true } : null;
    }
  }

  function keyForPage() {
    const key = recipientKey();
    if (key) return { key, stub: false };
    if (!deps.devStub) return null;
    // A stand-in so the page and the test devices go the whole way on dev; its
    // private half is thrown away at once, and nothing sent to it is kept (send).
    devStubKey ??= readPublicJwk(generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' }));
    return { key: devStubKey, stub: true };
  }

  function challenge(req, res) {
    const sender = senderOf(req);
    if (isBlocked(sender)) return reply(res, 403, { error: 'blocked' }, CORS);
    const k = keyForPage();
    if (!k) return reply(res, 503, { error: 'support_not_configured' }, CORS);
    if (!takeRateSlot(brakes.challengeSender, sender, LIMITS.challengePerSender.max, LIMITS.challengePerSender.windowMs)
      || !takeRateSlot(brakes.challengeAll, 'all', LIMITS.challengeAll.max, LIMITS.challengeAll.windowMs)) {
      return reply(res, 429, { error: 'rate_limited' }, { ...CORS, 'Retry-After': '3600' });
    }
    return reply(res, 200, {
      challenge: makeChallenge(), bits: POW_BITS, key: k.key,
      max: { text: SUPPORT_OUTSIDE_TEXT_MAX, reply: SUPPORT_OUTSIDE_REPLY_MAX },
    }, CORS);
  }

  async function send(req, res) {
    const sender = senderOf(req);
    if (isBlocked(sender)) { req.resume(); return reply(res, 403, { error: 'blocked' }, CORS); }
    const body = await readJson(req, SEND_BODY_MAX_BYTES);
    if (body?.__tooLarge) return reply(res, 413, { error: 'body_too_large' }, CORS);
    if (!body || typeof body !== 'object') return reply(res, 400, { error: 'invalid_json' }, CORS);
    const refused = challengeRefusal(body.challenge);
    if (refused) return reply(res, 400, { error: refused }, CORS);
    const sealed = readSealed(body.sealed);
    if (!sealed) return reply(res, 400, { error: 'invalid_sealed' }, CORS);
    const nonce = typeof body.nonce === 'string' && /^\d{1,12}$/.test(body.nonce) ? body.nonce : null;
    if (!nonce) return reply(res, 400, { error: 'invalid_proof' }, CORS);
    const digest = createHash('sha256').update(powInput(body.challenge, sha256Hex(sealed.ct), nonce), 'utf8').digest();
    if (leadingZeroBits(digest) < POW_BITS) return reply(res, 400, { error: 'invalid_proof' }, CORS);
    // From here the challenge counts as spent, whatever follows.
    usedChallenges.set(body.challenge, Number(body.challenge.split('.')[1]) + CHALLENGE_MS);
    // The trap: a field the page hides from people. Whatever filled it gets
    // the same answer as a person and nothing is kept.
    if (typeof body.website === 'string' && body.website.trim()) {
      console.log('[support-outside] trap field filled — dropped');
      return reply(res, 202, { ok: true }, CORS);
    }
    const s1 = takeRateSlot(brakes.sender, sender, LIMITS.perSender.max, LIMITS.perSender.windowMs);
    if (!s1) return reply(res, 429, { error: 'rate_limited' }, { ...CORS, 'Retry-After': '3600' });
    const s2 = takeRateSlot(brakes.senderDay, sender, LIMITS.perSenderDay.max, LIMITS.perSenderDay.windowMs);
    if (!s2) { s1.release(); return reply(res, 429, { error: 'rate_limited' }, { ...CORS, 'Retry-After': '3600' }); }
    const s3 = takeRateSlot(brakes.day, 'all', LIMITS.perDay.max, LIMITS.perDay.windowMs);
    if (!s3) { s1.release(); s2.release(); return reply(res, 429, { error: 'day_full' }, { ...CORS, 'Retry-After': '3600' }); }
    const giveBack = () => { s1.release(); s2.release(); s3.release(); };
    const k = keyForPage();
    if (!k) { giveBack(); return reply(res, 503, { error: 'support_not_configured' }, CORS); }
    if (k.stub) {
      console.log('[support-outside] message taken — dev stub, kept nowhere');
      return reply(res, 202, { ok: true }, CORS);
    }
    const held = Number(db.exec(`SELECT COUNT(*) FROM support_outside_inbox`)[0]?.values[0][0] ?? 0);
    if (held >= HOLD_MAX) { giveBack(); return reply(res, 429, { error: 'day_full' }, { ...CORS, 'Retry-After': '3600' }); }
    const id = nodeRandomBytes(16).toString('hex');
    db.run(`INSERT INTO support_outside_inbox (id, sealed, sender, created_at) VALUES (?, ?, ?, ?)`,
      [id, JSON.stringify(sealed), sender, now()]);
    console.log('[support-outside] sealed message held for CC');
    return reply(res, 202, { ok: true }, CORS);
  }

  function ccAuth(req, res) {
    const token = replyToken();
    if (!token) { reply(res, 503, { error: 'reply_token_missing' }); return false; }
    if (!bearerMatches(req.headers['authorization'], token)) { reply(res, 403, { error: 'forbidden' }); return false; }
    return true;
  }

  async function pickup(req, res) {
    if (!ccAuth(req, res)) return;
    const body = await readJson(req, 4 * 1024);
    const key = readPublicJwk(body?.key);
    if (!key) return reply(res, 400, { error: 'invalid_key' });
    db.run(`INSERT OR REPLACE INTO server_keys (name, value) VALUES (?, ?)`, [KEY_NAME, JSON.stringify(key)]);
    const rows = db.exec(`SELECT id, sealed, sender, created_at FROM support_outside_inbox ORDER BY created_at LIMIT ?`, [PICKUP_MAX]);
    const messages = (rows[0]?.values ?? []).map(([id, sealed, sender, createdAt]) => {
      let s = null;
      try { s = JSON.parse(String(sealed)); } catch {}
      return { id: String(id), sealed: s, sender: String(sender), created_at: Number(createdAt) };
    });
    return reply(res, 200, { messages });
  }

  async function ack(req, res) {
    if (!ccAuth(req, res)) return;
    const body = await readJson(req, 8 * 1024);
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x) => typeof x === 'string' && ID.test(x)).slice(0, PICKUP_MAX) : [];
    for (const id of ids) db.run(`DELETE FROM support_outside_inbox WHERE id = ?`, [id]);
    return reply(res, 200, { ok: true, deleted: ids.length });
  }

  async function block(req, res) {
    if (!ccAuth(req, res)) return;
    const body = await readJson(req, 1024);
    const sender = typeof body?.sender === 'string' && SENDER.test(body.sender) ? body.sender : null;
    if (!sender) return reply(res, 400, { error: 'invalid_sender' });
    db.run(`INSERT OR REPLACE INTO support_outside_blocks (sender, blocked_at) VALUES (?, ?)`, [sender, now()]);
    db.run(`DELETE FROM support_outside_inbox WHERE sender = ?`, [sender]);
    console.log('[support-outside] a sender blocked for 30 days');
    return reply(res, 200, { ok: true, until: now() + BLOCK_MS });
  }

  return {
    /** True when the request was one of these routes (and is answered). */
    async handle(req, res) {
      const path = (req.url ?? '').split('?')[0];
      const open = path === '/support-outside/challenge' || path === '/support-outside/send';
      if (open && req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
      if (req.method === 'GET' && path === '/support-outside/challenge') { challenge(req, res); return true; }
      if (req.method === 'POST' && path === '/support-outside/send') { await send(req, res); return true; }
      if (req.method === 'POST' && path === '/admin/support-outside/pickup') { await pickup(req, res); return true; }
      if (req.method === 'POST' && path === '/admin/support-outside/ack') { await ack(req, res); return true; }
      if (req.method === 'POST' && path === '/admin/support-outside/block') { await block(req, res); return true; }
      if (path.startsWith('/support-outside/')) { req.resume(); reply(res, 404, { error: 'not_found' }, CORS); return true; }
      return false;
    },
    /** Tests: stop the memory sweep. */
    close() { clearInterval(sweepTimer); },
  };
}
