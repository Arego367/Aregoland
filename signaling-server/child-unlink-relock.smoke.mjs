// Regression Aufgabe 441l — Rück-Sperre beim Lösen der Kind-Verknüpfung.
//
// Löst der Verwalter das Kind und bleibt KEIN Verwalter übrig, fällt das Konto
// serverseitig auf FSK 0 zurück (stummer, unbestätigter Zustand) — sonst behielte
// ein gelöstes Kind seine vom Verwalter gesetzte Stufe und damit vollen sozialen
// Zugang (Schlupfloch). Das Kriterium ist die STUFE: was der Verwalter nicht mehr
// hält (ab 12), bleibt unberührt — `AND fsk_stufe < 12`. Dieser Smoke deckt den
// Verwalter-Fall ohne EUDI ab, also 0/6.
//
// 1714gs: Hier stand „eine eigenständige EUDI-Bestätigung (eudi_hash gesetzt)
// bliebe unberührt". Das war schon seit 755 das falsche Kriterium (ein
// verwalter-verknüpftes Kind bekommt fürs Gerät-Koppeln selbst einen Anker), und
// seit 1714w/1714v ist auch der Gedanke dahinter überholt: der Verwalter setzt
// die 12 selbst, es gibt selbst gewählte Stufen. Der Client fragt seit 1714gs
// dieselbe Grenze (`relockAfterGuardianLoss` → `isGuardianFskLocked`).
//
// Geprüft:
//   1. Kind an Verwalter verknüpft + per WS-auth auf FSK 6 → /whoami meldet 6.
//   2. Verwalter löst → /child-unlink 200, /whoami meldet wieder 0 (Rück-Sperre).
//   3. Zweiter Verwalter da, nur einer löst → Stufe BLEIBT (noch beaufsichtigt).
//
// Lauf: node signaling-server/child-unlink-relock.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentityWide, signChildLink, signChildUnlink, signEudiRegister, signGuardianSettingUpdate,
  online, whoamiOwnerRequest,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-unlink-relock-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1346: Die Verwalter entstehen VOR dem Server-Start und stehen auf 18 — die
// Stufe seines Kindes setzt nur ein bestätigter Erwachsener, und die
// Hand-Freischalt-Liste liest der Server beim Start ein (ihre IDs müssen also
// schon da sein). Geprüft wird hier die Rück-Sperre beim Lösen, nicht die
// Verwalter-Schwelle; die hat ihren eigenen Smoke (`guardian-confirmed.smoke.mjs`).
const guardian = await makeIdentityWide();
const g1 = await makeIdentityWide();
const g2 = await makeIdentityWide();
const g3 = await makeIdentityWide();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({
      [guardian.id]: 18, [g1.id]: 18, [g2.id]: 18, [g3.id]: 18,
    }),
  },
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
// 1276: /whoami gibt die Stufe nur noch dem Eigentümer — der Helfer fragt signiert.
async function whoamiFsk(identity) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, await whoamiOwnerRequest(identity));
  const j = await r.json().catch(() => null);
  return j?.fsk_stufe;
}
// Kind auf FSK 6 heben — über den Verwalter, den einzigen Weg, der das für ein
// Kind noch kann. 1056b: Die frühere Abkürzung (WS-Login mit `fsk_stufe: 6`)
// wirkt nicht mehr; der Server übernimmt keine vom Gerät gemeldete Stufe.
async function setFskViaGuardian(guardianIdentity, childId, fsk) {
  // Die Verwalter-Signatur wird gegen den live im WS-Login bewiesenen Schlüssel
  // geprüft (374) — also erst online bringen, Verbindung bis zum Ende offen halten.
  sockets.push(await online(TEST_PORT, guardianIdentity));
  const r = await post('/child-settings/update',
    await signGuardianSettingUpdate(guardianIdentity, childId, 'fsk', { fsk_level: fsk }));
  if (r.status !== 200) throw new Error(`setFskViaGuardian(${fsk}) fehlgeschlagen: ${r.status}`);
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // ── 1) Verknüpfen + FSK 6 setzen ────────────────────────────────────────────
  const kid = await makeIdentityWide();
  const link = await post('/child-link', await signChildLink(kid, guardian));
  assertEq(link.status, 200, '1 /child-link akzeptiert');
  await setFskViaGuardian(guardian, kid.id, 6);
  assertEq(await whoamiFsk(kid), 6, '1 Kind auf FSK 6');

  // ── 2) Letzter Verwalter löst → Rück-Sperre auf FSK 0 ───────────────────────
  const r2 = await post('/child-unlink', await signChildUnlink(guardian, kid.id, { withKey: true }));
  assertEq(r2.status, 200, '2 /child-unlink akzeptiert');
  assertEq(await whoamiFsk(kid), 0, '2 Rück-Sperre: Kind zurück auf FSK 0');

  // ── 3) Zwei Verwalter, nur einer löst → Stufe bleibt ────────────────────────
  const kid2 = await makeIdentityWide();
  await post('/child-link', await signChildLink(kid2, g1));
  // 1586: zweiter Platz nur mit Zustimmung des ersten.
  await post('/child-link', await signChildLink(kid2, g2, { consentFrom: g1 }));
  await setFskViaGuardian(g1, kid2.id, 6);
  assertEq(await whoamiFsk(kid2), 6, '3 Kind mit zwei Verwaltern auf FSK 6');
  const r3 = await post('/child-unlink', await signChildUnlink(g1, kid2.id, { withKey: true }));
  assertEq(r3.status, 200, '3 erster Verwalter löst (Status)');
  assertEq(await whoamiFsk(kid2), 6, '3 Stufe bleibt — zweiter Verwalter beaufsichtigt noch');

  // ── 4) 755: Kind MIT Konto-Anker (eudi_hash) — Rück-Sperre greift trotzdem ────
  // Regression: seit ein verwalter-verknüpftes Kind fürs Gerät-Koppeln einen
  // eudi_hash bekommt (ensureChildAccountAnchor), darf die Rück-Sperre NICHT mehr
  // an `eudi_hash IS NULL` hängen. FSK 0/6 fällt beim letzten Verwalter auf 0 —
  // auch mit gesetztem Anker (Kriterium ist jetzt fsk_stufe < 12).
  const kid3 = await makeIdentityWide();
  await post('/child-link', await signChildLink(kid3, g3));
  const reg = await post('/eudi/register', await signEudiRegister(kid3, 'a'.repeat(64)));
  assertEq(reg.status, 200, '4 /eudi/register (Kind-Anker) akzeptiert');
  await setFskViaGuardian(g3, kid3.id, 6);
  assertEq(await whoamiFsk(kid3), 6, '4 Kind mit Anker auf FSK 6');
  const r4 = await post('/child-unlink', await signChildUnlink(g3, kid3.id, { withKey: true }));
  assertEq(r4.status, 200, '4 /child-unlink akzeptiert');
  assertEq(await whoamiFsk(kid3), 0, '4 Rück-Sperre trotz Anker: Kind zurück auf FSK 0');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
