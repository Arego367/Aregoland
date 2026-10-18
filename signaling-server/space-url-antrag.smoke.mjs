// The hand tool for address requests (3398h, card 6.66) and its list route
// `GET /admin/space-url-requests`.
//
// WHY: a check run on dev needs a house with an ACTIVE public address, and the
// only way to one is `POST /admin/space-url-activate` with a `requestId` —
// which until now came from reading the database by hand. kz-host's dev check
// action calls this tool; if its list or its call breaks, every public-page
// point (card 6 P47/P49/P50/P54) is „not checkable" again, and nobody sees why.
//
// WHAT IS ASSURED:
//   1. The list route needs the admin token (no token → 401).
//   2. `liste` shows the open request with its id, short name and that the
//      founder proof stands — and NOT the imprint (name, address, contact).
//   3. `freigeben <id>` activates it: the address row points at the house, and
//      `liste` has no open request any more.
//   4. A request without the founder proof is refused with its reason, not a
//      bare code (**P14**).
//   5. Without a token nothing is tried; the tool says so.
//
// NOT SYNCHRONOUS: the server runs in this process and the tool talks HTTP to
// it — `execFileSync` would block the very loop that has to answer.
//
// Run: node signaling-server/space-url-antrag.smoke.mjs

import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity } from './test-child-identity.mjs';

const execFileA = promisify(execFile);
const HIER = dirname(fileURLToPath(import.meta.url));

const TEST_DB = smokeDbPath('space-url-antrag.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const ADMIN_TOKEN = 'space-url-antrag-3398h';

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ADMIN_TOKEN = ADMIN_TOKEN;

await import('./server.js');
const { openDb } = await import('./db.js');
const db = openDb(TEST_DB);

let ok = 0;
let bad = 0;
function check(cond, msg) {
  if (cond) { ok++; console.log(`✓ ${msg}`); } else { bad++; console.error(`✗ ${msg}`); }
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

async function werkzeug(args, { token = ADMIN_TOKEN } = {}) {
  try {
    const { stdout, stderr } = await execFileA(process.execPath, [`${HIER}/space-url-antrag.mjs`, ...args], {
      env: { ...process.env, AREGOLAND_ADMIN_TOKEN: token, AREGOLAND_ADMIN_BASE: BASE },
    });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    return { code: e.code ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') };
  }
}

function seedeAnker(spaceId, gruenderId) {
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO space_subscriptions
       (space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at)
     VALUES (?, ?, NULL, 0, 'active', ?, ?)`,
    [spaceId, gruenderId, jetzt, jetzt],
  );
}

async function urlAntrag(identity, spaceId, slug) {
  const timestamp = Date.now();
  const body = {
    space_id: spaceId, gruender_id: identity.id, slug_wish: slug,
    impressum_name: 'Impressum-Name-3398h', impressum_address: 'Musterweg 1\n12345 Musterstadt',
    impressum_contact: 'kontakt@beispiel.example',
  };
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv,
    new TextEncoder().encode(`space-url-request|${spaceId}|${identity.id}|${timestamp}`),
  );
  const r = await fetch(`${BASE}/space-url-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.33' },
    body: JSON.stringify({ ...body, signature: Buffer.from(sig).toString('base64'), timestamp, gruender_public_key_jwk: identity.jwk }),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  const gruender = await makeIdentity();
  const HAUS = 'space-smoke-3398h';
  seedeAnker(HAUS, gruender.id);

  // 1. The list route is admin only.
  const ohne = await fetch(`${BASE}/admin/space-url-requests`);
  check(ohne.status === 401, `1 list route without token → 401 (${ohne.status})`);

  const antrag = await urlAntrag(gruender, HAUS, 'pruef-haus-3398h');
  check(antrag.status === 200, `1b request made in the app way (${antrag.status})`);
  const id = antrag.json?.request_id;

  // 2. `liste` shows id, short name, proof — no imprint.
  const liste = await werkzeug(['liste']);
  check(liste.code === 0, `2 liste runs (${liste.code})`);
  check(liste.out.includes(`Antrag ${id}`) && liste.out.includes('pruef-haus-3398h'), '2b it shows the id and the short name');
  check(liste.out.includes('Nachweis ok'), '2c and that the founder proof stands');
  check(!liste.out.includes('Impressum-Name-3398h') && !liste.out.includes('kontakt@beispiel.example'),
    '2d and not the imprint');

  // 4. A request without proof → refused with its reason.
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT INTO space_url_requests
       (space_id, gruender_id, slug_wish, impressum_name, impressum_address,
        impressum_contact, anmerkung, disclaimer_accepted_at, status, created_at, updated_at, founder_verified_at)
     VALUES (?, ?, 'ohne-nachweis-3398h', 'X', 'Y', 'z@example.org', '', ?, 'pending', ?, ?, NULL)`,
    [HAUS, gruender.id, jetzt, jetzt, jetzt],
  );
  const ohneId = db.exec(`SELECT last_insert_rowid()`)[0].values[0][0];
  const ohneNachweis = await werkzeug(['freigeben', String(ohneId)]);
  check(ohneNachweis.code !== 0 && ohneNachweis.out.includes('founder_unverified')
    && ohneNachweis.out.includes('neu gestellt'), '4 a request without proof is refused with its reason');

  // 3. `freigeben <id>` activates.
  const frei = await werkzeug(['freigeben', String(id)]);
  check(frei.code === 0 && frei.out.includes('Freigeschaltet: pruef-haus-3398h'), `3 freigeben activates (${frei.code}: ${frei.out.trim().slice(0, 120)})`);
  const adresse = db.exec(`SELECT space_id FROM public_space_urls WHERE slug = 'pruef-haus-3398h'`);
  check(adresse.length && adresse[0].values[0]?.[0] === HAUS, '3b the address points at the house');
  const danach = await werkzeug(['liste']);
  check(!danach.out.includes(`Antrag ${id}\t`), '3c the activated request is no longer open');

  // 5. No token → nothing tried.
  const keinToken = await werkzeug(['liste'], { token: '' });
  check(keinToken.code !== 0 && keinToken.out.includes('AREGOLAND_ADMIN_TOKEN ist nicht gesetzt'), '5 without a token the tool says so');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
} finally {
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${ok} ok, ${bad} failed`);
process.exit(failed || bad ? 1 : 0);
