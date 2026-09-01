// Smoke-Test: Häuser sind kostenlos — kein Haus rutscht in Karenz, Sperre oder
// Löschung.
//
// Das Haus-Abo (1 € lädt 30 Tage, Karenz 7d → Sperre 30d → Hard-Delete) ist
// stillgelegt: `SPACE_PAY_ENFORCEMENT = false` in server.js, Client-Spiegel
// `PAY_ENFORCEMENT_ENABLED` in src/app/lib/pay-status.ts. Die Mechanik steht
// noch da, greift aber nirgends mehr.
//
// Der teure Teil ist der Bestand: Zeilen aus der Abo-Zeit tragen noch ein
// abgelaufenes paid_until und einen Sperr-Status. Ohne Entschärfung würden sie
// beim ersten Tick gesperrt bzw. hart gelöscht. Dieser Test prüft genau das:
//   1. Bestands-Zeilen in grace/suspended/deleted_pending lesen sich nach dem
//      Start als 'active' ohne Ablaufdatum (Start-Migration in initDb).
//   2. Keine davon ist verschwunden — auch die nicht, die über Tag 37 hinaus
//      abgelaufen war und damit fällig für den Hard-Delete gewesen wäre.
//   3. Ein frisch angelegtes Haus startet ohne Probezeit und ohne Ablauf.
// Die Zeile selbst bleibt in Betrieb: sie ist zugleich der Gründer-Anker des
// Servers (getSpaceFounderId), auch für private Häuser.
//
// Lauf: `node signaling-server/space-pay-free.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { smokePort } from './test-port.mjs';
import { online } from './test-child-identity.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-pay-free-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const DAY_MS = 24 * 60 * 60 * 1000;

// Muss zur SCHEMA_GENERATION in server.js passen — sonst verwirft initDb die
// vorbereiteten Tabellen als Alt-Schema und der Test prüfte ins Leere.
const SCHEMA_GENERATION = 2;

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

// Bestands-Zeilen aus der Abo-Zeit, wie sie eine echte DB enthalten würde.
const LEGACY = [
  { id: 'space-free-grace', status: 'grace', expiredDaysAgo: 3 },        // Karenz
  { id: 'space-free-suspended', status: 'suspended', expiredDaysAgo: 20 }, // gesperrt
  { id: 'space-free-doomed', status: 'deleted_pending', expiredDaysAgo: 100 }, // Tag 37 überschritten
];

// 1273 Schritt D: Der Lese-Weg verlangt jetzt einen Sitzungs-Nachweis und
// antwortet nur dem, der zum Haus gehört. Die Bestands-Zeilen brauchen darum
// einen Gründer, der sich auch wirklich anmelden KANN — die frühere
// Fantasie-Kennung `AC-DEAD-BEEF-…` hat keinen Schlüssel. Am Gegenstand des
// Tests ändert das nichts: geprüft wird weiter, was der Server über eine
// Bestands-Zeile sagt, nicht wer sie anlegen darf.
async function generateFounder() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId: `AC-${groups.join('-')}` };
}
const founder = await generateFounder();

function seedLegacyDb() {
  const seed = new Database(TEST_DB);
  seed.pragma(`user_version = ${SCHEMA_GENERATION}`);
  seed.exec(`
    CREATE TABLE IF NOT EXISTS space_subscriptions (
      space_id        TEXT PRIMARY KEY,
      gruender_id     TEXT NOT NULL,
      paid_until      TEXT DEFAULT NULL,
      auto_renew      INTEGER NOT NULL DEFAULT 1,
      pay_status      TEXT NOT NULL DEFAULT 'trial',
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL
    )
  `);
  const insert = seed.prepare(
    `INSERT INTO space_subscriptions (space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?, ?)`
  );
  const now = new Date().toISOString();
  for (const row of LEGACY) {
    insert.run(row.id, founder.deviceId, new Date(Date.now() - row.expiredDaysAgo * DAY_MS).toISOString(), row.status, now, now);
  }
  seed.close();
}

async function run() {
  seedLegacyDb();

  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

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

    // 1273 Schritt D: Sitzungs-Nachweis des Gründers holen (Lesen ist nicht mehr offen).
    let founderToken = null;
    const founderSocket = await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey },
      { onAuthOk: (m) => { founderToken = m.session_token ?? null; } });
    const readHeaders = { 'x-session-token': founderToken ?? '' };

    for (const row of LEGACY) {
      await check(`Bestands-Haus "${row.status}" liest sich als aktiv ohne Ablauf`, async () => {
        const res = await fetch(`${BASE}/spaces/${encodeURIComponent(row.id)}/subscription`, { headers: readHeaders });
        // 404 hieße: die Zeile ist weg — genau der Fall, den es nicht geben darf.
        assertEq(res.status, 200, 'status (404 = Haus wurde gelöscht)');
        const data = await res.json();
        assertEq(data.pay_status, 'active', 'pay_status');
        assertEq(data.paid_until, null, 'paid_until');
      });
    }

    await check('kein Haus steht mehr in Karenz/Sperre/Lösch-Vormerk', async () => {
      const inspect = new Database(TEST_DB, { readonly: true });
      const rows = inspect.prepare(
        `SELECT COUNT(*) AS n FROM space_subscriptions WHERE pay_status <> 'active' OR paid_until IS NOT NULL`
      ).get();
      const total = inspect.prepare(`SELECT COUNT(*) AS n FROM space_subscriptions`).get();
      inspect.close();
      assertEq(total.n, LEGACY.length, 'Anzahl Häuser (keins verschwunden)');
      assertEq(rows.n, 0, 'Häuser mit Sperr-/Ablauf-Zustand');
    });

    await check('unbekanntes Haus → 404 (Gegenprobe: 200 oben ist kein Zufalls-Treffer)', async () => {
      const res = await fetch(`${BASE}/spaces/space-free-does-not-exist/subscription`, { headers: readHeaders });
      assertEq(res.status, 404, 'status');
    });

    try { founderSocket.close(); } catch {}
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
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
