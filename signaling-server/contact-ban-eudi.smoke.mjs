// Smoke-Test für Aufgabe 418b — Persönlicher Kontakt-Block auf EUDI-Hash.
//
// Der persönliche Block wirkt wie der Haus-Bann auf EUDI-Hash-Ebene: blockt ein
// Nutzer eine Person, kommt diese auch mit einem NEUEN Profil (andere device_id,
// gleicher EUDI-Hash) nicht mehr per Kontakt-Anfrage durch. Der Server löst den
// Hash beim Setzen auf und spiegelt den Block über alle Profile der Person. Die
// Abweisung ist bewusst identisch zum 343c-Schutzschalter — seit 3404o beide 202 wie zugestellt —,
// damit die geblockte Person den Block-Status nicht ableiten kann.
//
// Geprüft wird:
//   1. /contact-ban unsigniert            → 401 signature_required.
//   2. /contact-ban fremde Signatur       → 401 invalid_signature.
//   3. Direkter Block (device_id)         → Anfrage des Geblockten → 403.
//   4. Neues Profil derselben Person      → ebenfalls 403 (EUDI-Spiegel). [Kern]
//   5. Unbeteiligter Dritter              → 202 (nicht geblockt).
//   6. /contact-ban/revoke                → Block weg, Anfrage wieder 202.
//   7. 2000 aktive Blocks je Blockierendem → der 2001. 429 too_many_bans;
//      ein aufgehobener zählt nicht mit (2943 MED 9).
//
// Lauf: `node signaling-server/contact-ban-eudi.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { subtle } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

// 3404o: a refused request answers 202 like a delivered one — what tells them
// apart is only whether the target got it. The target's line counts the frames.
function countRequests(ws) {
  const seen = { n: 0 };
  ws.on('message', (m) => { try { if (JSON.parse(m.toString()).type === 'contact_request') seen.n++; } catch { /* other frame */ } });
  return seen;
}
const settle = () => new Promise((r) => setTimeout(r, 300));

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('contact-ban-eudi-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
function encodeSharePayload(id) {
  const share = {
    v: 1, deviceId: id.id, displayName: 'Smoke',
    publicKeyJwk: id.jwk, exp: Date.now() + 86_400_000, n: `smoke-${id.id}`,
  };
  return Buffer.from(JSON.stringify(share)).toString('base64');
}

// POST /contact-ban — blocker blockt target. signer überschreibt den Signierer
// (für den Fremd-Signatur-Fall); signed=false lässt die Signatur ganz weg.
async function setContactBan(blocker, targetId, { signer = blocker, signed = true, ts = Date.now() } = {}) {
  const body = { target_id: targetId, timestamp: ts, blocker_public_key_jwk: blocker.jwk };
  if (signed) body.signature = await signCanonical(signer.priv, `contact-ban-set|${blocker.id}|${targetId}|${ts}`);
  const res = await fetch(`${BASE}/contact-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function revokeContactBan(blocker, targetId) {
  const ts = Date.now();
  const signature = await signCanonical(blocker.priv, `contact-ban-revoke|${blocker.id}|${targetId}|${ts}`);
  const res = await fetch(`${BASE}/contact-ban/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({ target_id: targetId, timestamp: ts, signature, blocker_public_key_jwk: blocker.jwk }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function sendContactRequest(sender, targetId) {
  const ts = Date.now();
  const sig = await signCanonical(sender.priv, `contact-request|${sender.id}|${targetId}|${ts}`);
  const res = await fetch(`${BASE}/contact-request/${encodeURIComponent(targetId)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: encodeSharePayload(sender), signature: sig, timestamp: ts }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
      // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
      // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
      // wird weder die Gesamtfrist noch childExit je wieder geprueft.
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const victim = await makeIdentity();   // blockiert; bleibt offline (Ziel der Anfrage)
    const alice = await makeIdentity();    // Profil 1 der zu blockenden Person
    const alice2 = await makeIdentity();   // Profil 2 derselben Person (gleicher EUDI)
    const mallory = await makeIdentity();  // unbeteiligter Dritter

    // alice + alice2 als zwei Profile EINER Person unter denselben EUDI-Hash
    // hängen — so muss der Block gegen alice auch alice2 treffen.
    const EUDI = 'eudi-hash-418b-alice';
    await fetch(`${BASE}/identity/link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await signIdentityLink(alice, EUDI, { device_name: 'Alice 1' })),
    });
    await fetch(`${BASE}/identity/link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await signIdentityLink(alice2, EUDI, { device_name: 'Alice 2' })),
    });

    // Absender müssen live online sein (signierte HTTP-Anfragen werden gegen den
    // im WS-Login bewiesenen Schlüssel geprüft). Ziel bleibt offline.
    sockets.push(await online(TEST_PORT, alice, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, alice2, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, mallory, { fsk: 18 }));

    await check('/contact-ban unsigniert → 401 signature_required', async () => {
      const { status, data } = await setContactBan(victim, alice.id, { signed: false });
      assertEq(status, 401, 'status');
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('/contact-ban fremde Signatur → 401 invalid_signature', async () => {
      const { status, data } = await setContactBan(victim, alice.id, { signer: mallory });
      assertEq(status, 401, 'status');
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('Vor dem Block: alice → victim → 202 (durch)', async () => {
      const { status } = await sendContactRequest(alice, victim.id);
      assertEq(status, 202, 'status');
    });

    await check('Block setzen (victim blockt alice) → 200', async () => {
      const { status, data } = await setContactBan(victim, alice.id);
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
    });

    // 3404o: from here the victim is live (at 6, so strangers' requests are
    // taken at all) and counts what reaches it.
    const victimSocket = await online(TEST_PORT, victim, { fsk: 6 });
    sockets.push(victimSocket);
    const reached = countRequests(victimSocket);

    await check('Direkter Block: alice → victim → 202 wie zugestellt, kommt aber nicht an (3404o)', async () => {
      const { status, data } = await sendContactRequest(alice, victim.id);
      assertEq(status, 202, 'status');
      assertEq(data.buffered, false, 'buffered');
      assertEq(data.error, undefined, 'no error word');
      await settle();
      assertEq(reached.n, 0, 'frames at the victim');
    });

    await check('Neues Profil derselben Person: alice2 → victim → 202, kommt nicht an (EUDI-Spiegel)', async () => {
      const { status } = await sendContactRequest(alice2, victim.id);
      assertEq(status, 202, 'status');
      await settle();
      assertEq(reached.n, 0, 'frames at the victim');
    });

    await check('Unbeteiligter Dritter: mallory → victim → 202 und kommt an (nicht geblockt)', async () => {
      const { status } = await sendContactRequest(mallory, victim.id);
      assertEq(status, 202, 'status');
      await settle();
      assertEq(reached.n, 1, 'frames at the victim');
    });

    await check('Aufheben (victim entblockt alice) → 200', async () => {
      const { status, data } = await revokeContactBan(victim, alice.id);
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
    });

    await check('Nach Aufheben: alice → victim → 202, alice2 → victim → 202', async () => {
      const a = await sendContactRequest(alice, victim.id);
      assertEq(a.status, 202, 'alice status');
      const a2 = await sendContactRequest(alice2, victim.id);
      assertEq(a2.status, 202, 'alice2 status');
    });

    // 2943 (MED 9, 3041l): at most 2000 active blocks per blocker — each row is
    // read on every delivery check, and one free key pair could write any
    // number. The 2000 are written straight in; only the door is under test.
    await check('2000 aktive Blocks: der 2000. geht, der 2001. → 429 too_many_bans; ein aufgehobener zählt nicht', async () => {
      const hoarder = await makeIdentity();
      const lastId = (await makeIdentity()).id;
      const overId = (await makeIdentity()).id;
      const sdb = new Database(TEST_DB);
      try {
        const put = sdb.prepare(`INSERT INTO aregoland_contact_bans (id, blocker_id, target_id, set_at, status) VALUES (?, ?, ?, ?, 'active')`);
        const now = new Date().toISOString();
        sdb.transaction(() => { for (let i = 0; i < 1999; i++) put.run(`cban-smoke-${i}`, hoarder.id, `AC-SMOKE-T${i}`, now); })();
      } finally { sdb.close(); }
      const last = await setContactBan(hoarder, lastId);
      assertEq(last.status, 200, 'der 2000. Block');
      const over = await setContactBan(hoarder, overId);
      assertEq(over.status, 429, 'der 2001. Block');
      assertEq(over.data.error, 'too_many_bans', 'error');
      assertEq(over.data.max, 2000, 'max');
      assertEq((await revokeContactBan(hoarder, lastId)).status, 200, 'einen aufheben');
      assertEq((await setContactBan(hoarder, overId)).status, 200, 'danach ist wieder Platz (nur aktive zählen)');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
