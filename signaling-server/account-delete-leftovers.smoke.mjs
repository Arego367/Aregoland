// Smoke-Test für Aufgabe 1017 — was eine Konto-Löschung NICHT überleben darf.
//
// Zwei Reste blieben nach `deleteAccountForUser` auf dem Server liegen:
//
//   1017b — Anhang-Dateien im Plattform-Fallback-Eimer. Gelöscht wurde nur die
//   Eigentums-Zeile (room_task_attachment_owners), nicht der Blob. Die Datei lag
//   danach unbefristet im Eimer, und OHNE Eigentums-Zeile bekam sie auch niemand
//   mehr weg: /room-task-attachments/delete prüft genau auf `uploader_id`.
//
//   1017a — die AL-ID-Zuordnung. `al_id_registry` wurde im Lösch-Pfad nie
//   angefasst, `al_id_account_anchor` hatte im ganzen Server kein DELETE. Nach
//   „Konto zurücksetzen" verknüpfte der Anker den EUDI-Hash des Menschen weiter
//   mit seiner alten Nummer (R6). Der Anker fällt bewusst erst am ENDE von
//   deleteAccountForUser — pro Gerät gelöscht würde er 607s zerstören („nur noch
//   ein Nest übrig").
//
// Aufbau: Server in-process auf einer Test-DB (wie auto-cleanup.smoke.mjs), ein
// Mock-S3-Endpunkt protokolliert die DeleteObject-Aufrufe. Ausgelöst wird die
// Löschung über den echten Pfad `runAutoCleanup1137c` (365-Tage-Gruppe).
//
// Lauf: `node signaling-server/account-delete-leftovers.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { createServer } from 'http';

const TEST_DB = '/tmp/aregoland-delete-leftovers-smoke.db';
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Mock-S3 VOR dem Server-Import: storage.js baut seinen Default-Adapter beim
// Laden aus den Umgebungs-Variablen.
// Eigener, mit keinem anderen Smoke geteilter Port. Vorher stand hier 30812 —
// den horcht schon separated-profile-cluster-control ab, und geteilte Ports
// fallen zufaellig mit EADDRINUSE um, wenn der Vorgaenger seinen noch haelt
// (Wache in tests/core-flows-gate.sh, Phase 1b).
const MOCK_S3_PORT = 30827;
const deletedKeys = [];
const mockS3 = createServer((req, res) => {
  if (req.method === 'DELETE') deletedKeys.push(decodeURIComponent((req.url || '').split('?')[0]));
  res.writeHead(204);
  res.end();
});
await new Promise((r) => mockS3.listen(MOCK_S3_PORT, '127.0.0.1', r));

process.env.DB_PATH = TEST_DB;
process.env.PORT = '0';
process.env.S3_ENDPOINT = `http://127.0.0.1:${MOCK_S3_PORT}`;
process.env.S3_REGION = 'eu-central';
process.env.S3_ACCESS_KEY = 'test';
process.env.S3_SECRET_KEY = 'test';
process.env.S3_BUCKET = 'test';

const { runAutoCleanup1137c } = await import('./server.js');
const { openDb } = await import('./db.js');

const db = openDb(TEST_DB);

const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();
const D = 24 * 60 * 60 * 1000;
const NOW_ISO = new Date(now).toISOString();

// ── Konto, das gelöscht wird: EUDI-Gruppe, 400 Tage ohne Lebenszeichen ───────
const EUDI_TOT = 'a'.repeat(64);
const A = 'AL-DEL-A';       // Personen-Gerät, Hochlader
const B = 'AL-DEL-B';       // zweites Personen-Gerät desselben Kontos
const NEST = 'AL-DEL-NEST'; // Speicher-Gerät ohne user_auth-Zeile

// ── Konto, das weiterlebt ────────────────────────────────────────────────────
const EUDI_LEBT = 'b'.repeat(64);
const FREMD = 'AL-LEBT-1';

// Haus-Namen mit Absicht: `haus_eins` und `hausXeins`. Der Unterstrich ist ein
// LIKE-Platzhalter und in spaceId erlaubt — ein Präfix-Vergleich per LIKE würde
// die Anhänge des FREMDEN Hauses mitreißen. Darum substr().
const HAUS = 'haus_eins';    // gehört A, wird mit dem Konto gelöscht
const DECOY = 'hausXeins';   // gehört FREMD, muss unangetastet bleiben
const FREMDHAUS = 'fremdhaus';

const seedAuth = (id, hbAgo, eudiHash) => db.run(
  `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat, eudi_hash) VALUES (?, 18, ?, ?)`,
  [id, iso(hbAgo), eudiHash]
);
const seedLink = (hash, id) => db.run(
  `INSERT INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
   VALUES (?, ?, 0, ?, ?)`,
  [hash, id, NOW_ISO, NOW_ISO]
);
const seedAlId = (id, alId, kind, seq) => db.run(
  `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, ?, ?, ?)`,
  [id, alId, kind, seq, NOW_ISO]
);
const seedAnchor = (hash, alId, seq) => db.run(
  `INSERT INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at) VALUES (?, ?, ?, ?)`,
  [hash, alId, seq, NOW_ISO]
);
const seedAttachment = (key, uploader) => db.run(
  `INSERT INTO room_task_attachment_owners (s3_key, uploader_id, created_at) VALUES (?, ?, ?)`,
  [key, uploader, NOW_ISO]
);

seedAuth(A, 400 * D, EUDI_TOT);
seedAuth(B, 380 * D, EUDI_TOT);
seedLink(EUDI_TOT, A);
seedLink(EUDI_TOT, B);
seedLink(EUDI_TOT, NEST); // Speicher-Gerät: nur Verknüpfung, keine user_auth-Zeile

seedAuth(FREMD, 3 * D, EUDI_LEBT);
seedLink(EUDI_LEBT, FREMD);

seedAlId(A, 'AL-10000', 'person', 1048576);
seedAlId(B, 'AL-10000', 'person', 1048576);
seedAlId(FREMD, 'AL-10001', 'person', 1048577);
seedAlId(HAUS, 'AL-H-5', 'space', 5); // Haus-AL-ID: eigenes Deckblatt, hier nur beobachtet
seedAnchor(EUDI_TOT, 'AL-10000', 1048576);
seedAnchor(EUDI_LEBT, 'AL-10001', 1048577);

db.run(
  `INSERT INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet)
   VALUES (?, ?, ?, ?, ?)`,
  [HAUS, 'Haus Eins', A, NOW_ISO, NOW_ISO]
);
db.run(
  `INSERT INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet)
   VALUES (?, ?, ?, ?, ?)`,
  [DECOY, 'Haus X', FREMD, NOW_ISO, NOW_ISO]
);

const K_EIGEN_IM_EIGENEN_HAUS = `room-task-attachments/${HAUS}/att1`;
const K_EIGEN_IM_FREMDHAUS = `room-task-attachments/${FREMDHAUS}/att2`;
const K_FREMD_IM_EIGENEN_HAUS = `room-task-attachments/${HAUS}/att3`;
const K_FREMD_IM_FREMDHAUS = `room-task-attachments/${FREMDHAUS}/att4`;
const K_DECOY = `room-task-attachments/${DECOY}/att5`;

seedAttachment(K_EIGEN_IM_EIGENEN_HAUS, A);
seedAttachment(K_EIGEN_IM_FREMDHAUS, A);
seedAttachment(K_FREMD_IM_EIGENEN_HAUS, FREMD);
seedAttachment(K_FREMD_IM_FREMDHAUS, FREMD);
seedAttachment(K_DECOY, FREMD);

const result = await runAutoCleanup1137c();
console.log('--- runAutoCleanup1137c ---', result);

// Der Blob-Purge in purgeSingleDeviceId läuft await-gebunden; deleteSpaceCompletely
// feuert asynchron. Kurz nachlaufen lassen, damit auch der zweite Weg ankommt.
await new Promise((r) => setTimeout(r, 300));

const owners = new Set(
  (db.exec(`SELECT s3_key FROM room_task_attachment_owners`)[0]?.values || []).map((r) => r[0])
);
const alIds = new Set(
  (db.exec(`SELECT device_id FROM al_id_registry`)[0]?.values || []).map((r) => r[0])
);
const anchors = new Set(
  (db.exec(`SELECT eudi_hash FROM al_id_account_anchor`)[0]?.values || []).map((r) => r[0])
);
const blobGone = (key) => deletedKeys.some((u) => u.endsWith(key));

let failed = 0;
const expect = (cond, label) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
};

console.log('\n--- 1017b: Anhang-Dateien ---');
expect(blobGone(K_EIGEN_IM_EIGENEN_HAUS), 'eigener Anhang im eigenen Haus: Blob gelöscht');
expect(!owners.has(K_EIGEN_IM_EIGENEN_HAUS), 'eigener Anhang im eigenen Haus: Eigentums-Zeile weg');
expect(blobGone(K_EIGEN_IM_FREMDHAUS), 'eigener Anhang in fremdem Haus: Blob gelöscht (hängt am Hochlader)');
expect(!owners.has(K_EIGEN_IM_FREMDHAUS), 'eigener Anhang in fremdem Haus: Eigentums-Zeile weg');
expect(blobGone(K_FREMD_IM_EIGENEN_HAUS), 'fremder Anhang im gelöschten Haus: Blob gelöscht (Haus ist weg)');
expect(!owners.has(K_FREMD_IM_EIGENEN_HAUS), 'fremder Anhang im gelöschten Haus: Eigentums-Zeile weg');
expect(owners.has(K_FREMD_IM_FREMDHAUS), 'unbeteiligter Anhang: bleibt');
expect(!blobGone(K_FREMD_IM_FREMDHAUS), 'unbeteiligter Anhang: Blob NICHT gelöscht');
expect(owners.has(K_DECOY), `LIKE-Falle: "${DECOY}" wird von "${HAUS}/" nicht mitgerissen`);
expect(!blobGone(K_DECOY), `LIKE-Falle: Blob in "${DECOY}" bleibt`);

console.log('\n--- 1017a: AL-ID-Zuordnung ---');
expect(!alIds.has(A), 'AL-ID-Zeile Gerät A: mit dem Konto weg');
expect(!alIds.has(B), 'AL-ID-Zeile Gerät B: mit dem Konto weg');
expect(alIds.has(FREMD), 'AL-ID-Zeile des lebenden Kontos: bleibt');
expect(!anchors.has(EUDI_TOT), 'Konto-Anker des gelöschten Kontos: weg');
expect(anchors.has(EUDI_LEBT), 'Konto-Anker des lebenden Kontos: bleibt');
// Haus-AL-IDs (kind='space') hängen nicht am Personen-Konto — eigenes Deckblatt
// (aufgefallen bei 1017a). Hier nur festgehalten, damit die Änderung sichtbar
// wird, falls jemand sie später mitnimmt.
expect(alIds.has(HAUS), 'Haus-AL-ID bleibt (bekannter Rest, eigenes Deckblatt)');

const zweiterLauf = await runAutoCleanup1137c();
expect(zweiterLauf.deleted === 0, 'zweiter Lauf: nichts mehr zu löschen (Idempotenz)');

db.close();
mockS3.close();
console.log(failed === 0 ? '\nAlle Smoke-Asserts grün.' : `\n${failed} Smoke-Assert(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
