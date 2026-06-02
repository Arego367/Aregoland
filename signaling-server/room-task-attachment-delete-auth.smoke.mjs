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
// Aufbau: Server im Sub-Prozess (HTTP) + zweite Verbindung auf dieselbe WAL-DB,
// um user_auth und ein Haus-Storage-Binding (desktop-bridge, throw-frei) zu seeden.
//
// Lauf: `node signaling-server/room-task-attachment-delete-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-rta-delete-auth-smoke.db';
const TEST_PORT = '33796';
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
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
      for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
    }
  });

  try {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    // Zweite Verbindung auf dieselbe WAL-DB, um die Voraussetzungen zu seeden:
    // zwei eingeloggte Nutzer + ein throw-freies Haus-Storage-Binding.
    const { openDb } = await import('./db.js');
    const seedDb = openDb(TEST_DB);
    const now = new Date().toISOString();
    const ALICE = 'AC-A1-AAAA'; // Hochlader
    const BOB = 'AC-B2-BBBB';   // anderes Raum-Mitglied (kennt den s3Key)
    const SPACE = 'space208c';
    seedDb.run(`INSERT INTO user_auth (aregoland_id, fsk_stufe, letzter_heartbeat) VALUES (?, 18, ?)`, [ALICE, now]);
    seedDb.run(`INSERT INTO user_auth (aregoland_id, fsk_stufe, letzter_heartbeat) VALUES (?, 18, ?)`, [BOB, now]);
    // desktop-bridge: getUploadUrl mintet einen Marker, deleteFile ist ein No-Op —
    // beides ohne Netz/echtes S3, ideal für den Auth-Pfad-Test.
    seedDb.run(
      `INSERT INTO space_storage_providers (space_id, room_id, provider, config, updated_at, updated_by) VALUES (?, '', 'aregoland-desktop', '{}', ?, ?)`,
      [SPACE, now, ALICE],
    );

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
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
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
