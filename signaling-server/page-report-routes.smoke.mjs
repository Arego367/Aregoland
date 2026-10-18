// 3400 — the server's side of reports about public pages (page-report-routes.js),
// with the real database layer (db.js) behind a real HTTP listener and a fake
// Forgejo.
//
// Held here:
//   • `POST /public-report` takes a report WITHOUT an account: one issue
//     „Meldung" naming page, node, what was seen and the answer address, a
//     ticket row kind 'report' with no AL-ID; nothing about the sender's
//     address; a broken page or a non-e-mail contact is refused; the page's
//     hourly limit holds (429) and does not touch another page.
//   • Every origin may post (the page lies at the house's own address).
//   • `/evidence/stamp` keeps fingerprint and time, first time wins;
//     `/evidence/check` answers the stamp, the app's confirmation (AL-ID and
//     time), or nothing — never content.
//   • The age-rating floor: only with the admin token; it applies to the
//     house's levels (nothing below it, never empty), refuses the founder's own
//     setting below it, wakes the founder, takes the house out of the search
//     when asked, and lifts again.
//
// Run:  node signaling-server/page-report-routes.smoke.mjs

import { createServer } from 'http';
import { randomBytes } from 'crypto';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { openDb } from './db.js';
import { createPageReportRoutes, ensurePageReportTables, applyFskFloor, fskFloorRefusal, aregolandFskFloor, DELISTED_SPACES_SQL } from './page-report-routes.js';
import { PUBLIC_REPORT_LIMITS } from './report-intake.js';

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const dir = mkdtempSync(join(tmpdir(), 'page-report-routes-'));
const db = openDb(join(dir, 'test.db'));
db.run(`CREATE TABLE support_tickets (ticket TEXT PRIMARY KEY, al_id TEXT NOT NULL, created_at INTEGER NOT NULL, reply_text TEXT, reply_video TEXT, answered_at INTEGER, device_id TEXT, issue INTEGER, kind TEXT)`);
db.run(`CREATE TABLE report_proofs (fingerprint TEXT PRIMARY KEY, al_id TEXT NOT NULL, device_id TEXT NOT NULL, confirmed_at INTEGER NOT NULL)`);
ensurePageReportTables(db);

const issues = [];
const fakeFetch = async (_url, init) => {
  issues.push(JSON.parse(init.body));
  return { ok: true, json: async () => ({ number: issues.length }) };
};
const told = [];
const ADMIN = 'secret-admin';
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('big'), { code: 'body_too_large' })); req.destroy(); return; } chunks.push(c); });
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
const routes = createPageReportRoutes({
  db, readBody, randomBytes, takeRateSlot,
  checkAdminAuth: (req) => (req.headers.authorization === `Bearer ${ADMIN}` ? { ok: true } : { ok: false, status: 403, error: 'forbidden' }),
  supportForgejo: () => ({ base: 'http://forgejo.invalid', repo: 'a/b', token: 't', fetchFn: fakeFetch }),
  founderOf: (id) => (id === 'space-1' ? 'AC-founder' : null),
  floorTokenOk: (req) => req.headers.authorization === 'Bearer cc-floor',
  currentLevels: (id) => (id === 'space-3' ? [6, 12, 16, 18] : id === 'space-4' ? [16, 18] : [18]),
  tellFounder: (dev, frame) => told.push({ dev, frame }),
});
const server = createServer(async (req, res) => { if (!(await routes.handle(req, res))) { res.writeHead(404); res.end(); } });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://muster.example.org', ...headers }, body: JSON.stringify(body) });

const page = {
  url: 'https://muster.example.org/', host: 'muster.example.org', slug: 'muster', house: 'Muster e. V.',
  space_id: 'space-1', al_h_id: 'AL-H-7Q4M', node_id: 'node-1', seen_at: Date.parse('2026-10-18T07:58:31Z'),
  target: { kind: 'block', id: 'willkommen', title: 'Willkommen' }, quote: 'Schnuppertraining ist jeden Dienstag.',
};

// ── Without an account ──────────────────────────────────────────────────────
const r1 = await post('/public-report', { page, reasons: ['inappropriate', 'copyright'], note: 'Bilder', contact: 'm@example.com', name: 'M', good_faith: true });
ok(r1.status === 202 && r1.headers.get('access-control-allow-origin') === '*', 'a report without account is taken, from any origin');
const body = issues[0]?.body ?? '';
ok(issues[0]?.title === 'Meldung', 'one issue „Meldung"');
ok(body.includes('ohne Konto') && body.includes('https://muster.example.org/') && body.includes('Knoten muster.example.org (node-1)') && body.includes('Schnuppertraining'), 'it names page, node and what was seen');
ok(body.includes('Antwort an: m@example.com') && body.includes('Name: M') && body.includes('vollständig: ja'), 'answer address, name and good faith with copyright');
ok(!/127\.0\.0\.1|::1|IP/.test(body), 'nothing about the sender\'s address');
const after = body.slice(body.lastIndexOf('```') + 3);
ok(/^Haus-Kennung: space-1$/m.test(after) && /^Haus: Muster e\. V\.$/m.test(after) && /^Gründe-Codes: inappropriate,copyright$/m.test(after),
  '3400at: the house id, name and reason codes stand AFTER the text block, where only the server writes');
const row = db.exec(`SELECT al_id, kind FROM support_tickets`)[0]?.values ?? [];
ok(row.length === 1 && row[0][0] === '' && row[0][1] === 'report', 'a ticket row kind report, no AL-ID');
ok((await post('/public-report', { page: { host: 'x' } })).status === 400, 'a broken page part is refused');
ok((await post('/public-report', { page, contact: 'nope' })).status === 400, 'a contact that is no e-mail is refused');
const pre = await fetch(`${base}/public-report`, { method: 'OPTIONS' });
ok(pre.status === 204 && pre.headers.get('access-control-allow-methods')?.includes('POST'), 'the preflight is answered');

for (let i = 0; i < PUBLIC_REPORT_LIMITS.perPage.max - 1; i++) await post('/public-report', { page });
const over = await post('/public-report', { page });
ok(over.status === 429 && over.headers.get('retry-after') === '3600', 'the page\'s hourly limit holds');
ok((await post('/public-report', { page: { ...page, host: 'andere.example.org', url: 'https://andere.example.org/' } })).status === 202, 'another page is not held by it');

// ── Evidence ────────────────────────────────────────────────────────────────
const fp = 'a'.repeat(64);
const s1 = await (await post('/evidence/stamp', { fingerprint: fp })).json();
await new Promise((r) => setTimeout(r, 5));
const s2 = await (await post('/evidence/stamp', { fingerprint: fp })).json();
ok(typeof s1.stamped_at === 'number' && s1.stamped_at === s2.stamped_at, 'a stamp keeps the first time');
ok((await post('/evidence/stamp', { fingerprint: 'zz' })).status === 400, 'a non-fingerprint is refused');
const c1 = await (await post('/evidence/check', { fingerprint: fp })).json();
ok(c1.stamped_at === s1.stamped_at && c1.proof === null, 'check answers the stamp');
db.run(`INSERT INTO report_proofs (fingerprint, al_id, device_id, confirmed_at) VALUES (?, ?, ?, ?)`, ['b'.repeat(64), 'AL-1004N', 'AC-x', 1760000000000]);
const c2 = await (await post('/evidence/check', { fingerprint: 'b'.repeat(64) })).json();
ok(c2.proof?.al_id === 'AL-1004N' && c2.proof.confirmed_at === 1760000000000 && c2.stamped_at === null, 'check answers the app\'s confirmation');
const c3 = await (await post('/evidence/check', { fingerprint: 'c'.repeat(64) })).json();
ok(c3.proof === null && c3.stamped_at === null && Object.keys(c3).length === 2, 'an unknown fingerprint: nothing, and nothing else');

// ── The floor ───────────────────────────────────────────────────────────────
const floorBody = { space_id: 'space-1', level: 16, from: 6, category: 'inappropriate', reason: 'Bilder nicht für Kinder ab 6.', by_report: true, delist: true };
ok((await post('/admin/space-fsk-floor', floorBody)).status === 403, 'the floor needs the admin token');
const f = await post('/admin/space-fsk-floor', floorBody, { Authorization: `Bearer ${ADMIN}` });
const fj = await f.json();
ok(f.status === 200 && fj.floor?.level === 16 && fj.floor.from === 6 && fj.floor.by_report === true, 'the floor is set with its statement');
ok(told.some((x) => x.dev === 'AC-founder' && x.frame.type === 'space_fsk_floor'), 'the founder is woken');
ok(db.exec(DELISTED_SPACES_SQL)[0]?.values.flat().includes('space-1'), 'the house leaves the search when asked');
ok(JSON.stringify(applyFskFloor(db, 'space-1', [6, 12, 16, 18])) === '[16,18]', 'nothing below the floor');
ok(JSON.stringify(applyFskFloor(db, 'space-1', [6, 12])) === '[18]', 'never empty — the strictest then');
ok(JSON.stringify(applyFskFloor(db, 'space-2', [0, 6])) === '[0,6]', 'another house is untouched');
ok(fskFloorRefusal(db, 'space-1', [12, 16, 18])?.error === 'fsk_floor' && fskFloorRefusal(db, 'space-1', [16, 18]) === null, 'the founder may go higher, not below');
ok((await post('/admin/space-fsk-floor', { ...floorBody, level: 6, from: 16 }, { Authorization: `Bearer ${ADMIN}` })).status === 409, 'a floor that is no raise is refused (409 already_at_level)');
const lift = await fetch(`${base}/admin/space-fsk-floor/space-1`, { method: 'DELETE', headers: { Authorization: `Bearer ${ADMIN}` } });
ok(lift.status === 200 && aregolandFskFloor(db, 'space-1') === null, 'the floor lifts again');

// 3400at — CC's own narrow token, `from` read from the house.
const cc = { Authorization: 'Bearer cc-floor' };
const viaCc = await post('/admin/space-fsk-floor', { space_id: 'space-3', level: 16, category: 'inappropriate', reason: 'Nach einer Meldung.', by_report: true }, cc);
ok(viaCc.status === 200 && (await viaCc.json()).floor?.from === 6, 'CC\'s token sets the floor; `from` is the house\'s lowest level now');
ok((await post('/admin/space-fsk-floor', { space_id: 'space-4', level: 16, category: 'other', reason: 'x' }, cc)).status === 409, 'a house already at that level is not raised (409)');
ok((await post('/admin/space-fsk-floor', { space_id: 'space-3', level: 18, category: 'other', reason: 'x' }, { Authorization: 'Bearer falsch' })).status === 403, 'a wrong token opens nothing');
ok((await fetch(`${base}/admin/space-fsk-floor/space-3`, { method: 'DELETE', headers: cc })).status === 200, 'CC\'s token lifts it too');

server.close();
rmSync(dir, { recursive: true, force: true });
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
