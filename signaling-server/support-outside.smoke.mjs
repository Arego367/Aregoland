// 3480 — „Schreib uns“ without the app (support-outside.js), with the real
// database layer (db.js) behind a real HTTP listener. The browser's half is
// the real one too: the envelope is sealed and the task solved with
// src/app/lib/support-outside.ts, and opened as CC opens it
// (ECDH P-256 + HKDF-SHA256 + AES-256-GCM).
//
// Held here:
//   • Without CC's key the challenge answers 503; dev's stand-in answers and keeps nothing.
//   • CC's pickup sets the key; the page gets it with a signed challenge.
//   • A solved task with a sealed envelope is held (202) — the table carries
//     the envelope, a keyed hash of the sender and the time, never a readable
//     word; CC opens it to exactly the text and address that were sealed.
//   • Refused: an unsolved task, a used one, a forged one, a broken envelope,
//     a body too large.
//   • The trap field: 202, nothing kept.
//   • Per sender at most 3 an hour (429), another sender still goes through.
//   • Pickup and ack only with CC's token; ack deletes.
//   • A block refuses the sender's challenge and send (403) and drops what it
//     still had waiting; the hourly sweep removes envelopes after 7 days and
//     blocks after 30.
//
// Run:  npx tsx signaling-server/support-outside.smoke.mjs

import { createServer } from 'http';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { webcrypto } from 'crypto';
import { openDb } from './db.js';
import { createSupportOutsideRoutes, sweepSupportOutside, LIMITS, HOLD_MS, BLOCK_MS } from './support-outside.js';
import { sealMessage, solveWork } from '../src/app/lib/support-outside.ts';

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const dir = mkdtempSync(join(tmpdir(), 'support-outside-'));
const db = openDb(join(dir, 'test.db'));
const TOKEN = 'cc-reply-token';
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('big'), { code: 'body_too_large' })); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}
function takeRateSlot(map, key, max, windowMs) {
  const now = Date.now();
  const stamps = (map.get(key) ?? []).filter((t) => t > now - windowMs);
  if (stamps.length >= max) return null;
  stamps.push(now); map.set(key, stamps);
  return { release() { const c = map.get(key); const i = c.indexOf(now); if (i >= 0) c.splice(i, 1); } };
}
const deps = {
  db, readBody, takeRateSlot,
  callerIp: (req) => req.headers['x-real-ip'] ?? 'unknown',
  replyToken: () => TOKEN,
  bearerMatches: (h, t) => h === `Bearer ${t}`,
};
const routes = createSupportOutsideRoutes(deps);
const server = createServer(async (req, res) => { if (!(await routes.handle(req, res))) { res.writeHead(404); res.end(); } });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const get = (path, ip = '198.51.100.1') => fetch(base + path, { headers: { 'x-real-ip': ip, Origin: 'https://aregoland.eu' } });
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': '198.51.100.1', ...headers }, body: JSON.stringify(body) });
const cc = { authorization: `Bearer ${TOKEN}` };

// ── Without CC's key ────────────────────────────────────────────────────────
let r = await get('/support-outside/challenge');
ok(r.status === 503, `no key yet → challenge 503 (${r.status})`);
ok(r.headers.get('access-control-allow-origin') === '*', 'the open route answers every origin');

// dev's stand-in: a key to seal for, nothing kept
{
  const devRoutes = createSupportOutsideRoutes({ ...deps, devStub: true });
  const devServer = createServer(async (req, res) => { if (!(await devRoutes.handle(req, res))) { res.writeHead(404); res.end(); } });
  await new Promise((rr) => devServer.listen(0, '127.0.0.1', rr));
  const devBase = `http://127.0.0.1:${devServer.address().port}`;
  const c = await (await fetch(`${devBase}/support-outside/challenge`, { headers: { 'x-real-ip': '203.0.113.9' } })).json();
  ok(c.key?.kty === 'EC' && c.key?.crv === 'P-256', 'dev stand-in: a P-256 key to seal for');
  const sealed = await sealMessage(c.key, { text: 'Test vom Testgerät', reply: '' });
  const nonce = await solveWork(c.challenge, sealed, c.bits);
  const s = await fetch(`${devBase}/support-outside/send`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': '203.0.113.9' }, body: JSON.stringify({ challenge: c.challenge, nonce, sealed, website: '' }) });
  ok(s.status === 202, `dev stand-in takes a solved message (${s.status})`);
  ok(Number(db.exec(`SELECT COUNT(*) FROM support_outside_inbox`)[0].values[0][0]) === 0, 'dev stand-in keeps nothing');
  devRoutes.close();
  devServer.close();
}

// ── CC sets its key at the first pickup ─────────────────────────────────────
const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const pub = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
r = await post('/admin/support-outside/pickup', { key: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y } });
ok(r.status === 403, `pickup without CC's token → 403 (${r.status})`);
r = await post('/admin/support-outside/pickup', { key: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y } }, cc);
ok(r.status === 200 && (await r.json()).messages.length === 0, 'pickup with the token sets the key, nothing waits');

async function opened(sealed) {
  const b = (s) => Buffer.from(s, 'base64url');
  const epk = await webcrypto.subtle.importKey('jwk', { ...sealed.epk, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await webcrypto.subtle.deriveBits({ name: 'ECDH', public: epk }, pair.privateKey, 256);
  const ikm = await webcrypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const aes = await webcrypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: Buffer.from('aregoland-support-outside'), info: Buffer.from('v1') }, ikm, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const klar = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: b(sealed.iv), additionalData: Buffer.from('aregoland-support-outside-v1') }, aes, b(sealed.ct));
  return JSON.parse(Buffer.from(klar).toString('utf8'));
}

async function message(text, reply, ip = '198.51.100.1', extra = {}) {
  const c = await (await get('/support-outside/challenge', ip)).json();
  const sealed = await sealMessage(c.key, { text, reply });
  const nonce = await solveWork(c.challenge, sealed, c.bits);
  return { c, sealed, nonce, body: { challenge: c.challenge, nonce, sealed, website: '', ...extra } };
}

// ── One message, sealed ─────────────────────────────────────────────────────
const m1 = await message('Ich komme nicht in meine App. Was kann ich tun?', 'anna@example.org');
ok(m1.c.bits >= 16 && m1.c.max.text === 4000, `challenge carries bits (${m1.c.bits}) and the maximum`);
r = await post('/support-outside/send', m1.body);
ok(r.status === 202, `a solved, sealed message is held (${r.status})`);
const rows = db.exec(`SELECT * FROM support_outside_inbox`)[0];
ok(rows?.values.length === 1, 'one envelope waits');
ok(rows.columns.join() === 'id,sealed,sender,created_at', `the row is id, sealed, sender, created_at only (${rows.columns.join()})`);
const roh = JSON.stringify(rows.values);
ok(!roh.includes('anna@example.org') && !roh.includes('App') && !roh.includes('198.51.100.1'), 'no readable word, no address, no IP in the table');
r = await post('/support-outside/send', m1.body);
ok(r.status === 400 && (await r.json()).error === 'challenge_used', 'the same challenge twice → challenge_used');

// ── Refusals ────────────────────────────────────────────────────────────────
{
  const m = await message('Zweite Nachricht', '');
  r = await post('/support-outside/send', { ...m.body, nonce: String(Number(m.nonce) + 1) });
  const e = (await r.json()).error;
  ok(r.status === 400 && (e === 'invalid_proof'), `an unsolved task → invalid_proof (${e})`);
  const forged = m.c.challenge.replace(/.$/, (x) => (x === '0' ? '1' : '0'));
  r = await post('/support-outside/send', { ...m.body, challenge: forged });
  ok(r.status === 400 && (await r.json()).error === 'invalid_challenge', 'a forged challenge → invalid_challenge');
  r = await post('/support-outside/send', { ...m.body, sealed: { ...m.sealed, epk: { kty: 'RSA' } } });
  ok(r.status === 400 && (await r.json()).error === 'invalid_sealed', 'a broken envelope → invalid_sealed');
  r = await post('/support-outside/send', { ...m.body, website: 'x'.repeat(50_000) });
  ok(r.status === 413, `a body too large → 413 (${r.status})`);
}

// ── The trap field ──────────────────────────────────────────────────────────
{
  const before = Number(db.exec(`SELECT COUNT(*) FROM support_outside_inbox`)[0].values[0][0]);
  const m = await message('Kaufen Sie jetzt', '', '198.51.100.7', { website: 'https://spam.example' });
  r = await post('/support-outside/send', m.body, { 'x-real-ip': '198.51.100.7' });
  ok(r.status === 202, 'trap field filled → 202 like a person');
  ok(Number(db.exec(`SELECT COUNT(*) FROM support_outside_inbox`)[0].values[0][0]) === before, 'trap field filled → nothing kept');
}

// ── Per sender ──────────────────────────────────────────────────────────────
{
  const ip = '198.51.100.20';
  const codes = [];
  for (let i = 0; i < LIMITS.perSender.max + 1; i++) {
    const m = await message(`Nachricht ${i}`, '', ip);
    codes.push((await post('/support-outside/send', m.body, { 'x-real-ip': ip })).status);
  }
  ok(codes.slice(0, -1).every((c) => c === 202) && codes.at(-1) === 429, `per sender ${LIMITS.perSender.max} an hour, then 429 (${codes.join(',')})`);
  const m = await message('Ein anderer Mensch', '', '198.51.100.21');
  ok((await post('/support-outside/send', m.body, { 'x-real-ip': '198.51.100.21' })).status === 202, 'another sender still goes through');
}

// ── CC fetches, opens, confirms ─────────────────────────────────────────────
r = await post('/admin/support-outside/pickup', { key: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y } }, cc);
const { messages } = await r.json();
ok(messages.length === 5, `pickup hands over the waiting envelopes (${messages.length})`);
const first = messages.find((x) => x.sealed.ct === m1.sealed.ct);
const klar = first ? await opened(first.sealed) : null;
ok(klar?.text === 'Ich komme nicht in meine App. Was kann ich tun?' && klar?.reply === 'anna@example.org', 'CC opens the envelope to exactly what was sealed');
ok(/^[0-9a-f]{32}$/.test(first?.sender ?? ''), 'the sender comes as a keyed hash');
r = await post('/admin/support-outside/ack', { ids: [first.id] });
ok(r.status === 403, 'ack without the token → 403');
r = await post('/admin/support-outside/ack', { ids: [first.id] }, cc);
ok(r.status === 200 && Number(db.exec(`SELECT COUNT(*) FROM support_outside_inbox`)[0].values[0][0]) === 4, 'ack deletes the fetched envelope');

// ── Block ───────────────────────────────────────────────────────────────────
{
  const spam = messages.find((x) => x.sender !== first.sender);
  r = await post('/admin/support-outside/block', { sender: spam.sender }, cc);
  ok(r.status === 200, 'CC blocks a sender');
  ok(Number(db.exec(`SELECT COUNT(*) FROM support_outside_inbox WHERE sender = ?`, [spam.sender])[0].values[0][0]) === 0, 'the block drops what the sender still had waiting');
  r = await get('/support-outside/challenge', '198.51.100.20');
  ok(r.status === 403 && (await r.json()).error === 'blocked', `a blocked sender gets no challenge (${r.status})`);
  r = await post('/support-outside/send', m1.body, { 'x-real-ip': '198.51.100.20' });
  ok(r.status === 403, 'a blocked sender cannot send');
  r = await get('/support-outside/challenge', '198.51.100.21');
  ok(r.status === 200, 'another sender is not blocked');
}

// ── The hourly sweep ────────────────────────────────────────────────────────
{
  const n = () => Number(db.exec(`SELECT COUNT(*) FROM support_outside_inbox`)[0].values[0][0]);
  const vorher = n();
  sweepSupportOutside(db, Date.now() + HOLD_MS - 60_000);
  ok(n() === vorher && vorher > 0, 'the sweep keeps envelopes younger than 7 days');
  sweepSupportOutside(db, Date.now() + HOLD_MS + 60_000);
  ok(n() === 0, 'the sweep removes envelopes after 7 days');
  sweepSupportOutside(db, Date.now() + BLOCK_MS + 60_000);
  ok(Number(db.exec(`SELECT COUNT(*) FROM support_outside_blocks`)[0].values[0][0]) === 0, 'the sweep removes blocks after 30 days');
}

r = await fetch(`${base}/support-outside/anything`);
ok(r.status === 404, 'any other /support-outside/ path → 404');

routes.close();
server.close();
rmSync(dir, { recursive: true, force: true });
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
