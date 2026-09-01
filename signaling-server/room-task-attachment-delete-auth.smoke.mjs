// Smoke-Test für Aufgabe 208c (Audit 6.34c) — das Lösch-Recht für Nachweis-Blobs
// ist an den Hochlader gebunden.
//
// Befund: POST /room-task-attachments/delete prüfte nur, ob der Aufrufer
// überhaupt eingeloggt ist (x-aregoland-id in user_auth) — NICHT, ob er den
// Nachweis hochgeladen hat. Bei whole_space-Sichtbarkeit kennt jedes Raum-
// Mitglied den s3Key (reist über den Sync) und konnte so fremde Nachweise löschen.
//
// Fix: beim Mint der Upload-URL wird der Hochlader pro s3Key festgehalten
// (Tabelle room_task_attachment_owners); der delete-Zweig erzwingt
// caller === uploader und antwortet sonst 403 not_attachment_uploader.
// Altbestände ohne Eintrag (vor 208c) bleiben löschbar — der Server hat kein
// Mitglieder-Roster (Card 6.73/6.74), um den Hochlader nachträglich zu ermitteln.
//
// Aufbau (536p): Server im Sub-Prozess (HTTP) + zweite Verbindung auf dieselbe
// WAL-DB, um zwei eingeloggte Nutzer in user_auth zu seeden. Seit 536p gibt es
// keinen Haus-Storage-Binding mehr (Tabelle space_storage_providers entfernt) —
// Raum-Anhänge nutzen serverseitig nur noch den presigned Hetzner-Default. Ein
// winziger Mock-S3-Endpunkt nimmt die DeleteObject-Aufrufe entgegen (204),
// damit der Lösch-Pfad ohne echtes S3 durchläuft; das presigned getUploadUrl
// signiert rein lokal (kein Netz).
//
// Lauf: `node signaling-server/room-task-attachment-delete-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('rta-delete-auth-smoke.db');
const TEST_PORT = await smokePort();
const MOCK_S3_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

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

async function run() {
  // Mock-S3: nimmt jede Anfrage (DeleteObject) mit 204 an — kein echtes Netz.
  const mockS3 = createServer((_req, res) => { res.writeHead(204); res.end(); });
  await new Promise((r) => mockS3.listen(MOCK_S3_PORT, '127.0.0.1', r));

  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      // Presigned Hetzner-Default gegen den Mock-S3-Endpunkt.
      S3_ENDPOINT: `http://127.0.0.1:${MOCK_S3_PORT}`,
      S3_REGION: 'eu-central',
      S3_ACCESS_KEY: 'test',
      S3_SECRET_KEY: 'test',
      S3_BUCKET: 'test',
    },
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

    // Zweite Verbindung auf dieselbe WAL-DB, um die Voraussetzungen zu seeden:
    // zwei eingeloggte Nutzer. Kein Haus-Storage-Binding mehr (536p).
    const { openDb } = await import('./db.js');
    const seedDb = openDb(TEST_DB);
    const now = new Date().toISOString();
    const ALICE = 'AC-A1-AAAA'; // Hochlader
    const BOB = 'AC-B2-BBBB';   // anderes Raum-Mitglied (kennt den s3Key)
    const SPACE = 'space208c';
    seedDb.run(`INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, 18, ?)`, [ALICE, now]);
    seedDb.run(`INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, 18, ?)`, [BOB, now]);

    let s3Key = null;

    await check('upload-url: Alice holt URL → 200, Hochlader wird festgehalten', async () => {
      const res = await fetch(`${BASE}/room-task-attachments/upload-url`, {
        method: 'POST',
        headers: { ...JSON_H, 'X-Aregoland-Id': ALICE },
        body: JSON.stringify({ spaceId: SPACE, attachmentId: 'att208c1', mimeType: 'image/png' }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.ok, true, 'ok');
      s3Key = data.s3Key;
      assertEq(s3Key, `room-task-attachments/${SPACE}/att208c1`, 's3Key');
    });

    await check('upload-url: Bob mintet denselben s3Key → bindet sich NICHT als Hochlader um', async () => {
      // Re-Bind-Bypass: Bob kennt den s3Key (über den whole_space-Sync) und holt
      // eine zweite Upload-URL für denselben Key. Erster Mint gewinnt — Alice
      // bleibt Hochlader, Bobs anschließender Lösch-Versuch muss 403 bleiben.
      const res = await fetch(`${BASE}/room-task-attachments/upload-url`, {
        method: 'POST',
        headers: { ...JSON_H, 'X-Aregoland-Id': BOB },
        body: JSON.stringify({ spaceId: SPACE, attachmentId: 'att208c1', mimeType: 'image/png' }),
      });
      assertEq(res.status, 200, 'status'); // Mint selbst ist erlaubt, nur das Eigentum bleibt bei Alice
    });

    await check('delete: Bob (Fremder, kennt s3Key) → 403 not_attachment_uploader', async () => {
      const res = await fetch(`${BASE}/room-task-attachments/delete`, {
        method: 'POST',
        headers: { ...JSON_H, 'X-Aregoland-Id': BOB },
        body: JSON.stringify({ s3Key }),
      });
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_attachment_uploader', 'error');
    });

    await check('delete: Alice (Hochlader) → 200 ok', async () => {
      const res = await fetch(`${BASE}/room-task-attachments/delete`, {
        method: 'POST',
        headers: { ...JSON_H, 'X-Aregoland-Id': ALICE },
        body: JSON.stringify({ s3Key }),
      });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('owner-Eintrag nach Löschung entfernt → Folge-Löschung gilt als Altbestand (fail-open 200)', async () => {
      // Der Eigentums-Eintrag ist mit der Löschung weg. Ein zweiter Versuch hat
      // keinen Eintrag mehr (= Altbestand) und bleibt erlaubt — auch für Bob.
      const res = await fetch(`${BASE}/room-task-attachments/delete`, {
        method: 'POST',
        headers: { ...JSON_H, 'X-Aregoland-Id': BOB },
        body: JSON.stringify({ s3Key }),
      });
      assertEq(res.status, 200, 'status');
    });

    seedDb.close();
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
    try { mockS3.close(); } catch {}
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
