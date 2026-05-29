// Sicherheits-Regression Aufgabe 283 — voll-starker Schlüssel-Anker.
//
// Die Aregoland-ID ist nur ein 48-Bit-Fingerabdruck des Public-Keys. Ohne
// stärkeren Anker kostet eine gezielte Fälschung „nur" ~2^48 Schlüssel-
// erzeugungen: ein Angreifer findet einen ANDEREN Schlüssel mit demselben
// 48-Bit-Fingerabdruck und gibt sich damit als das Kind aus. Der Anker
// (identity_key_anchors) pinnt beim ersten authentifizierten Kontakt den VOLLEN
// Schlüssel und prüft danach exakt gegen ihn — die 48-Bit-Kollision wird trotz
// passendem ID-Hash abgewiesen.
//
// Geprüft:
//   1. /child-link ohne Anker → 200 + Anker wird gesetzt (Vertrauen-beim-Erstkontakt).
//   2. Anker ist erster-gewinnt/unveränderlich (zweiter Link mit echtem Schlüssel
//      bleibt zulässig, Anker unverändert) — echte Identität wird nie ausgesperrt.
//   3. 48-Bit-Kollision: Anker hält Schlüssel A, vorgelegt wird Schlüssel B, der
//      zur SELBEN ID hasht (simuliert durch direktes Seeden eines abweichenden
//      Ankers) → /child-link 403 key_anchor_mismatch trotz passendem ID-Hash.
//   4. Gleiches für /whoami: abweichender Schlüssel bleibt unautorisiert (sensible
//      Felder fehlen), obwohl der Fingerabdruck die ID ergibt.
//   5. Kein Nebeneffekt: das Kollisions-Opfer bekommt durch den Fehlversuch keinen
//      Verwalter-Eintrag.
//
// Lauf: node signaling-server/identity-anchor.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeChildIdentity, signChildLink, signWhoamiQuery } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-identity-anchor-smoke.db';
const TEST_PORT = '33890';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(id, signer) {
  const q = signer ? await signWhoamiQuery(signer) : '';
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}${q}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}

// Liest/seedet die identity_key_anchors-Tabelle direkt — WAL erlaubt einen
// zweiten Prozess auf derselben Datei (1 Writer mit OS-Locking).
function openSeedDb() {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  return sdb;
}
function readAnchor(sdb, id) {
  const row = sdb.prepare(`SELECT public_key_jwk FROM identity_key_anchors WHERE aregoland_id = ?`).get(id);
  return row ? JSON.parse(row.public_key_jwk) : null;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');
  const sdb = openSeedDb();

  // ── 1) /child-link ohne Anker → 200, Anker wird gesetzt (TOFU). ─────────────
  const victim = await makeChildIdentity();
  const PARENT1 = 'are-parent-283-a';
  const r1 = await post('/child-link', await signChildLink(victim, PARENT1));
  assertEq(r1.status, 200, '1 erster Link ohne Anker akzeptiert');
  assertEq(r1.json?.ok, true, '1 erster Link ok');
  const anchor1 = readAnchor(sdb, victim.id);
  assertEq(anchor1?.x, victim.jwk.x, '1 Anker auf echten Kind-Schlüssel gesetzt (x)');
  assertEq(anchor1?.y, victim.jwk.y, '1 Anker auf echten Kind-Schlüssel gesetzt (y)');

  // ── 2) Erster-gewinnt: zweiter Link mit echtem Schlüssel bleibt zulässig,
  //       Anker unverändert (echte Identität wird nie ausgesperrt). ───────────
  const PARENT2 = 'are-parent-283-b';
  const r2 = await post('/child-link', await signChildLink(victim, PARENT2));
  assertEq(r2.status, 200, '2 zweiter Link mit echtem Schlüssel zulässig (Anker passt)');
  const anchor2 = readAnchor(sdb, victim.id);
  assertEq(anchor2?.x, victim.jwk.x, '2 Anker unverändert (erster-gewinnt)');
  const owned = await whoami(victim.id, victim);
  assertEq(owned.json?.guardian_1, PARENT1, '2 Verwalter 1 gesetzt');
  assertEq(owned.json?.guardian_2, PARENT2, '2 Verwalter 2 gesetzt');

  // ── 3) 48-Bit-Kollision bei /child-link. Wir besetzen den Anker direkt mit
  //       einem ANDEREN Schlüssel (foreign) — aus Server-Sicht ununterscheidbar
  //       von zwei verschiedenen Schlüsseln mit gleichem 48-Bit-Fingerabdruck.
  //       Der vorgelegte echte Schlüssel hasht korrekt zur ID (48-Bit-Prüfung
  //       bestünde), wird aber abgewiesen, weil er nicht exakt dem Anker gleicht.
  const victim2 = await makeChildIdentity();
  const foreign = await makeChildIdentity();
  sdb.prepare(
    `INSERT INTO identity_key_anchors (aregoland_id, public_key_jwk, created_at) VALUES (?, ?, ?)`
  ).run(victim2.id, JSON.stringify(foreign.jwk), new Date().toISOString());

  const r3 = await post('/child-link', await signChildLink(victim2, 'are-attacker-283'));
  assertEq(r3.status, 403, '3 Kollisions-Schlüssel trotz passendem ID-Hash abgewiesen (Status)');
  assertEq(r3.json?.error, 'key_anchor_mismatch', '3 Fehlercode key_anchor_mismatch');

  // ── 4) Gleiches für /whoami: abweichender Schlüssel bleibt unautorisiert. ───
  const victim3 = await makeChildIdentity();
  const foreign3 = await makeChildIdentity();
  sdb.prepare(
    `INSERT INTO identity_key_anchors (aregoland_id, public_key_jwk, created_at) VALUES (?, ?, ?)`
  ).run(victim3.id, JSON.stringify(foreign3.jwk), new Date().toISOString());
  // Damit /whoami überhaupt eine Zeile findet, einen user_auth-Eintrag anlegen.
  sdb.prepare(
    `INSERT OR IGNORE INTO user_auth (aregoland_id, fsk_stufe, letzter_heartbeat) VALUES (?, 0, ?)`
  ).run(victim3.id, new Date().toISOString());
  // victim3 signiert mit seinem ECHTEN Schlüssel (hasht zur ID) — Anker hält aber
  // foreign3 → kein Eigentümer-Nachweis, sensible Felder fehlen.
  const w4 = await whoami(victim3.id, victim3);
  assertEq(w4.status, 200, '4 /whoami liefert weiter Basis-Antwort');
  assertEq(w4.json?.guardian_1, undefined, '4 abweichender Schlüssel → kein Eigentümer (guardian_1 fehlt)');
  assertEq(w4.json?.linked_children, undefined, '4 abweichender Schlüssel → keine linked_children');

  // ── 5) Kein Nebeneffekt: das Kollisions-Opfer aus (3) hat KEINEN Verwalter. ─
  // Anker auf den echten Schlüssel umstellen, damit /whoami als Eigentümer
  // antwortet und wir die Verwalter-Felder lesen können.
  sdb.prepare(`DELETE FROM identity_key_anchors WHERE aregoland_id = ?`).run(victim2.id);
  sdb.prepare(
    `INSERT INTO identity_key_anchors (aregoland_id, public_key_jwk, created_at) VALUES (?, ?, ?)`
  ).run(victim2.id, JSON.stringify(victim2.jwk), new Date().toISOString());
  const w5 = await whoami(victim2.id, victim2);
  assertEq(w5.json?.guardian_1 ?? null, null, '5 abgewiesener Kollisions-Link hat keinen Verwalter gesetzt');

  sdb.close();
  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
