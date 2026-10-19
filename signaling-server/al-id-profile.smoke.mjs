// Smoke-Test für Aufgabe 376a — die AL-ID ist eine feste PROFIL-ID.
//
// Vor 376a vergab der Server pro Gerät (pro Aregoland-ID) eine eigene AL-ID →
// ein Mensch mit zwei verknüpften Geräten hatte zwei AL-IDs. Ab 376a teilen sich
// alle nicht-abgespaltenen Geräte desselben EUDI-Profils EINE AL-ID; abgespaltene
// Profile (is_separated=1) ziehen je eine eigene.
//
// Geprüft wird:
//   1. Erstes Gerät registriert EUDI-Hash → bekommt eine AL-ID (AL-…).
//   2. Zweites Gerät verknüpft sich unter demselben Hash → /whoami liefert für
//      beide Geräte dieselbe AL-ID.
//   3. Abgespaltenes Gerät (mark separated) → /whoami liefert eine ANDERE AL-ID
//      (Anonymität der Abspaltung).
//   4. Ein eigenständiges zweites Profil (anderer Hash) → andere AL-ID.
//   5. 3382ak: ein neu angelegtes Profil (create) bekommt seine eigene AL-ID
//      gleich mit der Antwort.
//
// Lauf: node signaling-server/al-id-profile.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signEudiRegister, signIdentityLink, signFskSelfSet, signIdentitySeparate, whoamiOwnerRequest } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-profile-smoke.db');
const TEST_PORT = await smokePort();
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
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoamiAlId(identity) {
  const init = await whoamiOwnerRequest(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, init);
  const j = await r.json().catch(() => null);
  return j?.al_id ?? null;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH_A = 'eudi-hash-376a-profile-a';
  const HASH_B = 'eudi-hash-376a-profile-b';

  // ── Profil A, Gerät 1: EUDI registrieren ──────────────────────────────────
  const a1 = await makeIdentity();
  const reg = await post('/eudi/register', await signEudiRegister(a1, HASH_A));
  assert(reg.status === 200, '1 /eudi/register Gerät 1 → 200');
  const a1AlId = await whoamiAlId(a1);
  assert(typeof a1AlId === 'string' && a1AlId.startsWith('AL-'), `1 Gerät 1 hat AL-ID (${a1AlId})`);

  // ── Profil A, Gerät 2: unter demselben Hash verknüpfen ────────────────────
  const a2 = await makeIdentity();
  const link = await post('/identity/link', await signIdentityLink(a2, HASH_A, { device_name: 'Gerät 2' }));
  assert(link.status === 200, '2 /identity/link Gerät 2 → 200');
  const a2AlId = await whoamiAlId(a2);
  assert(a2AlId === a1AlId, `2 Gerät 2 teilt die AL-ID von Gerät 1 (${a2AlId} === ${a1AlId})`);

  // Gerät 1 erneut abfragen — AL-ID bleibt stabil/identisch.
  const a1Again = await whoamiAlId(a1);
  assert(a1Again === a1AlId, `2b Gerät 1 AL-ID unverändert (${a1Again})`);

  // ── Abspaltung: Gerät 2 abspalten → eigene, andere AL-ID ──────────────────
  // Aufgabe 593a: Abspalten verlangt einen Eigentümer-Nachweis des Callers —
  // Signatur über `<device_id>identity_separate<hash><target><ts>`.
  const sep = await post('/identity/separate', await signIdentitySeparate(a1, HASH_A, 'mark', a2.id));
  assert(sep.status === 200, '3 /identity/separate mark → 200');
  const a2SepAlId = await whoamiAlId(a2);
  assert(typeof a2SepAlId === 'string' && a2SepAlId.startsWith('AL-'), `3 abgespaltenes Gerät hat AL-ID (${a2SepAlId})`);
  assert(a2SepAlId !== a1AlId, `3b abgespaltenes Profil trägt NICHT die Hauptprofil-AL-ID (${a2SepAlId} !== ${a1AlId})`);
  // Gerät 1 (Hauptprofil) behält seine AL-ID.
  const a1AfterSep = await whoamiAlId(a1);
  assert(a1AfterSep === a1AlId, `3c Hauptprofil-AL-ID nach Abspaltung unverändert (${a1AfterSep})`);

  // ── Eigenständiges Profil B: andere AL-ID ─────────────────────────────────
  const b1 = await makeIdentity();
  const regB = await post('/eudi/register', await signEudiRegister(b1, HASH_B));
  assert(regB.status === 200, '4 /eudi/register Profil B → 200');
  const b1AlId = await whoamiAlId(b1);
  assert(b1AlId !== a1AlId && b1AlId !== a2SepAlId, `4b Profil B hat eigene AL-ID (${b1AlId})`);

  // ── 3382ak: ein neu ANGELEGTES Profil bekommt seine AL-ID sofort ─────────
  // Vorher zog es sie erst beim ersten eigenen Auftritt (Haus, Kontakt); seine
  // Karte stand bis dahin auf „Wird geladen …".
  assert((await post('/fsk/self-set', await signFskSelfSet(a1, 12))).status === 200, '5 setup: Gerät 1 auf FSK 12 (Anlegen ab 12)');
  const a3 = await makeIdentity();
  const created = await post('/identity/separate', await signIdentitySeparate(a1, HASH_A, 'create', a3));
  assert(created.status === 200, `5 /identity/separate create → 200 (${created.status} ${JSON.stringify(created.json)})`);
  const createdAlId = created.json?.al_id;
  assert(typeof createdAlId === 'string' && createdAlId.startsWith('AL-'), `5b Antwort trägt die AL-ID des neuen Profils (${createdAlId})`);
  assert(createdAlId !== a1AlId && createdAlId !== a2SepAlId, `5c sie ist seine eigene, nicht die des Kontos (${createdAlId})`);
  assert((await whoamiAlId(a3)) === createdAlId, '5d /whoami des neuen Profils liefert dieselbe AL-ID');

  console.log('\nALLE CHECKS BESTANDEN ✓');
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.message || err));
  console.error('--- Server-Ausgabe ---');
  for (const [, line] of childOutput) process.stderr.write(line);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
