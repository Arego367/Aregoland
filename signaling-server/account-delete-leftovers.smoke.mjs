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
//   1020 — die AL-ID des HAUSES (`al_id_registry` mit `kind='space'`). Sie fällt
//   mit dem Haus: eine Zeile `space_id → AL-H-…` für ein Haus, das es nicht mehr
//   gibt, dient keinem der vier Zwecke, die S2 dem Server zugesteht. Entscheidend
//   ist hier die GRENZE, und dieser Smoke prüft beide Seiten davon:
//     * echter Haus-Abbau → Zeile weg. Das ist `purgeSingleDeviceId` (Zweig
//       manual/auto_cleanup) und `deleteSpaceCompletely` (Pay-/Erben-Tick).
//     * bloßer Verzeichnis-Abgang → Zeile BLEIBT. Das ist der Wartungs-Tick
//       (30 Tage ohne Lebenszeichen) und `DELETE /spaces/<id>`. Dort lebt das Haus
//       P2P weiter, und die AL-H-ID ist first-wins und wird nie neu gezogen (6.15)
//       — sie muss einen Verzeichnis-Abgang samt Wiedereintritt überstehen. Ein
//       Haus, das nach der Rückkehr eine neue Nummer trägt, wäre der schlimmere
//       Fehler. Diese Hälfte ist die, die später still kaputtgehen kann.
//
//   1153 — der dritte Weg: der Gründer SCHLIESST sein Haus in der App
//   (`POST /spaces/<id>/purge`). Den gab es nicht. Wer sein Haus schloss,
//   erreichte den Server nur über den Verzeichnis-Abgang — bei einem privaten
//   Haus über gar nichts —, und alles Haus-Gebundene blieb liegen, bis irgendwann
//   das Konto des Gründers starb (180/365 Tage, bei `transfer` plus 60). Geprüft
//   werden hier beide Seiten: die drei Riegel davor (keine Unterschrift, fremder
//   Absender, Unterschrift des Verzeichnis-Abgangs) und der Abbau selbst.
//
// Aufbau: Server in-process auf einer Test-DB (wie auto-cleanup.smoke.mjs), ein
// Mock-S3-Endpunkt protokolliert die DeleteObject-Aufrufe. Ausgelöst wird die
// Löschung über die echten Pfade: `runAutoCleanup1137c` (365-Tage-Gruppe),
// `runMaintenanceTick` (Verzeichnis-Abgang nach 30 Tagen + Erben-Tick, der nach
// abgelaufener 60-Tage-Frist `deleteSpaceCompletely` ruft) und eine echte,
// signierte `DELETE /spaces/<id>`-Anfrage über HTTP.
//
//   1617 AF5 — die Kennung des gelöschten Gründers. Ein Haus auf Standard
//   („weitergeben") überlebt die Konto-Löschung 60 Tage. Bis hier trug es die
//   Arego-ID des gelöschten Kontos die ganze Zeit weiter, an ZWEI Stellen:
//   `space_subscriptions.gruender_id` und `public_spaces.gruender_id`. Die
//   zweite ist die schlimmere — `GET /spaces` reicht die Verzeichnis-Zeile mit
//   `...row` an jeden Suchenden durch. `public/konto-loeschen.html` sagt dem
//   Nutzer das Gegenteil zu, der Satz war also falsch (**P16**, **R6**).
//   Geprüft wird beides zusammen: die Kennung geht heraus, die ZEILE und die
//   Frist bleiben — und der Abbau am Tag 60 läuft auch ohne die Kennung.
//
// ZAHLEN (gemessen 09.09.2026 gegen 69ca73aa, je 5 Läufe):
//   heil: 5/5 grün (49 Halte). Acht Mutanten:
//     M1 Anker-Leerung ausgebaut ................. 5/5 rot, stirbt an A3
//     M2 Verzeichnis-Leerung ausgebaut ........... 5/5 rot, stirbt an A4
//     M3 Abo-Zeile gelöscht statt geleert ........ 5/5 rot, stirbt an A1
//     M4 Verzeichnis gelöscht statt geleert ...... 5/5 rot, stirbt an A2
//     M5 Frist wird gar nicht gesetzt ............ 5/5 rot, stirbt an A0
//     M6 Leerung trifft ALLE Häuser .............. 5/5 rot, stirbt an A6
//     M7 Abbau am Tag 60 verlangt eine Kennung ... 5/5 rot, stirbt an A7/A8
//     M8 Leerung in eigene Funktion ausgelagert .. 0/5 rot — MUSS grün bleiben
//   M8 ist der wichtige: er baut dieselbe Wirkung anders und darf den Lauf
//   nicht umwerfen. Wäre er rot, zeigte der Lauf auf eine Bauform statt auf eine
//   Zusicherung, und der nächste harmlose Umbau hielte den Deploy für alle an.
//   M1-M5 sterben je an einem eigenen Halt; A5 fällt bei allen mit — es ist die
//   Sammelfrage („steht sie noch irgendwo?") und belegt für sich nichts.
//
// Lauf: `node signaling-server/account-delete-leftovers.smoke.mjs`.
// Im Deploy-Gate: ja — Phase 1b sammelt `signaling-server/*.smoke.mjs` per Glob.

import { unlinkSync, existsSync } from 'fs';
import { createServer } from 'http';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('delete-leftovers-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Mock-S3 VOR dem Server-Import: storage.js baut seinen Default-Adapter beim
// Laden aus den Umgebungs-Variablen.
const MOCK_S3_PORT = await smokePort();
const deletedKeys = [];
const mockS3 = createServer((req, res) => {
  if (req.method === 'DELETE') deletedKeys.push(decodeURIComponent((req.url || '').split('?')[0]));
  res.writeHead(204);
  res.end();
});
await new Promise((r) => mockS3.listen(MOCK_S3_PORT, '127.0.0.1', r));

// 1020: fester Horch-Port statt '0'. `DELETE /spaces/<id>` liegt inline im
// Request-Handler — es gibt keine aufrufbare Funktion dafür, der Weg führt nur
// über eine echte HTTP-Anfrage. Eigener Port, mit keinem anderen Smoke geteilt.
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.S3_ENDPOINT = `http://127.0.0.1:${MOCK_S3_PORT}`;
process.env.S3_REGION = 'eu-central';
process.env.S3_ACCESS_KEY = 'test';
process.env.S3_SECRET_KEY = 'test';
process.env.S3_BUCKET = 'test';

const { runAutoCleanup1137c, runMaintenanceTick } = await import('./server.js');
const { openDb } = await import('./db.js');

// Der Import gibt zurück, sobald das Modul durch ist — `server.listen` läuft noch.
// Vor der ersten HTTP-Anfrage kurz auf den Horch-Port warten.
{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) { ready = true; break; }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) {
    console.error(`Server horcht nicht auf ${BASE} — Smoke abgebrochen.`);
    process.exit(1);
  }
}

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

// 1020: die Häuser für die Grenze zwischen „Haus weg" und „nur aus dem Verzeichnis
// raus". ERBE_HAUS läuft über den Erben-Tick in `deleteSpaceCompletely` (echter
// Abbau), die beiden anderen gehen nur aus dem öffentlichen Verzeichnis.
const ERBE_HAUS = 'haus_erbe';       // 60-Tage-Erbenfrist abgelaufen → echter Abbau
const SCHLAF_HAUS = 'haus_schlaf';   // 30 Tage still → Verzeichnis-Abgang, Haus lebt P2P weiter
const DIREKT_HAUS = 'haus_direkt';   // Gründer nimmt es selbst aus dem Verzeichnis
const ERBE_ALT_GRUENDER = 'AL-ERBE-ALT'; // gelöschter Gründer von ERBE_HAUS
// 1153: der dritte Weg — der Gründer SCHLIESST sein Haus in der App und der
// Server baut es daraufhin ab (`POST /spaces/<id>/purge`). Absichtlich ein rein
// privates Haus: bis 1153 ging von diesem Knopf server-seitig nur der
// Verzeichnis-Abgang raus, und den ruft die App bei einem privaten Haus gar nicht
// erst — hier blieb also ausnahmslos alles liegen.
const SCHLIESS_HAUS = 'haus_schliess';
// Rein privates Haus von A: der Server kennt es NUR über die Abo-Zeile, nicht über
// das öffentliche Verzeichnis. Wer beim Konto-Reset nur über `public_spaces` läuft,
// lässt genau diese AL-H-ID stehen.
const PRIVAT_HAUS = 'haus_privat';
// 1617 Schritt AF Punkt 5: das Haus, das die Konto-Löschung ÜBERSTEHT — Standard
// „weitergeben", also 60 Tage Standzeit statt sofortiger Abbau. Mit Verzeichnis-
// Eintrag UND Anker-Zeile, weil die Kennung des Gründers an BEIDEN Stellen steht
// und `getSpaceFounderId` die Verzeichnis-Zeile sogar zuerst liest. Ein Haus mit
// nur einer der beiden Zeilen hätte die zweite Hälfte nie gemessen.
const STAND_HAUS = 'haus_stand';
// Und die Gegenrichtung: ein Haus, dessen Frist abgelaufen ist und dessen
// Gründer-Kennung schon heraus ist. Es belegt, dass das Leeren den Abbau am Tag 60
// NICHT entwaffnet — sonst stünde das Haus für immer, und niemand würde es
// merken, weil nichts rot wird (**R6**).
const ERBE_HAUS_LEER = 'haus_erbe_leer';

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
// 1020: Haus-AL-IDs (kind='space') — eine je Prüfrichtung.
seedAlId(HAUS, 'AL-H-5', 'space', 5);
seedAlId(DECOY, 'AL-H-6', 'space', 6);
seedAlId(ERBE_HAUS, 'AL-H-7', 'space', 7);
seedAlId(SCHLAF_HAUS, 'AL-H-8', 'space', 8);
seedAlId(DIREKT_HAUS, 'AL-H-9', 'space', 9);
seedAlId(PRIVAT_HAUS, 'AL-H-A', 'space', 10);
seedAlId(SCHLIESS_HAUS, 'AL-H-B', 'space', 11);
seedAlId(STAND_HAUS, 'AL-H-C', 'space', 12);
seedAlId(ERBE_HAUS_LEER, 'AL-H-D', 'space', 13);
seedAnchor(EUDI_TOT, 'AL-10000', 1048576);
seedAnchor(EUDI_LEBT, 'AL-10001', 1048577);
// 2941e: Entfernt-Vermerke hängen am Anker — das entfernte Gerät steht nicht
// mehr darunter, die Schleife über die Konto-Geräte trifft sie also nicht.
for (const [hash, id] of [[EUDI_TOT, 'entfernt-tot'], [EUDI_LEBT, 'entfernt-lebt']]) {
  db.run(`INSERT INTO eudi_link_removed (eudi_hash, device_id, removed_at) VALUES (?, ?, ?)`, [hash, id, NOW_ISO]);
}

const seedSpace = (spaceId, name, founderId, lastActivityIso = NOW_ISO) => db.run(
  `INSERT INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet)
   VALUES (?, ?, ?, ?, ?)`,
  [spaceId, name, founderId, NOW_ISO, lastActivityIso]
);

seedSpace(HAUS, 'Haus Eins', A);
seedSpace(DECOY, 'Haus X', FREMD);

// Nur eine Abo-Zeile, kein Verzeichnis-Eintrag — das rein private Haus von A.
// `founder_gone_action = 'dissolve'`: Dieser Smoke prüft, was NACH dem Abbau
// eines Hauses liegen bleibt — also muss das Haus auch wirklich abgebaut werden.
// Seit der Erbfolge-Einstellung ist der Standard „weitergeben"; ein Haus auf
// Standard geht bei der Konto-Löschung NICHT weg, sondern in die 60-Tage-
// Übergabe (dort fällt es erst am Ende der Frist, über den Erben-Tick).
// Die Entscheidung selbst prüft `founder-gone-action.smoke.mjs`.
db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_action, created_at, updated_at)
   VALUES (?, ?, 'active', 'dissolve', ?, ?)`,
  [PRIVAT_HAUS, A, NOW_ISO, NOW_ISO]
);
// HAUS kennt der Server über das Verzeichnis; die Abo-Zeile trägt nur die
// Einstellung (auch das ist ein realer Fall: sie ist der Gründer-Anker).
db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_action, created_at, updated_at)
   VALUES (?, ?, 'active', 'dissolve', ?, ?)`,
  [HAUS, A, NOW_ISO, NOW_ISO]
);

// 1020: Der Gründer von DIREKT_HAUS muss eine echte, selbst-zertifizierende
// Identität sein — `DELETE /spaces/<id>` verlangt seit 193b einen ECDSA-Nachweis
// über `delete-space|<space_id>|<gruender_id>|<ts>`. Frischer Heartbeat, damit
// der Auto-Cleanup das Konto nicht wegräumt und die Löschung aus dem falschen
// Grund gelingt.
const gruender = await makeIdentity();
seedAuth(gruender.id, 1 * D, null);
seedSpace(DIREKT_HAUS, 'Haus Direkt', gruender.id);

// 1153: Dasselbe für das Haus, das sein Gründer schließt. NUR eine Abo-Zeile —
// der Server kennt dieses Haus allein über den Anker, wie den Regelfall (ein Haus
// ohne Verzeichnis-Eintrag). Genau darum ist es der harte Fall: `DELETE
// /spaces/<id>` fände hier nichts (404 auf `public_spaces`), der Abbau muss also
// über die Anker-Zeile autorisiert werden.
db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_action, created_at, updated_at)
   VALUES (?, ?, 'active', 'transfer', ?, ?)`,
  [SCHLIESS_HAUS, gruender.id, NOW_ISO, NOW_ISO]
);
// Ein Fremder, der versucht, ein Haus abzubauen, das ihm nicht gehört.
const fremderGruender = await makeIdentity();

// 3305: Ein Haus, das sein Gründer vom ZWEITGERÄT schließt (der PC neben dem
// Handy, beide unter demselben Konto). Das Haus ist auf dem Handy entstanden;
// der Abbau kommt vom PC, mit dessen eigener Unterschrift. Ein abgespaltenes
// Geschwister zählt nicht (`idIsSpaceFounderAccount`, eng aufgelöst).
const PC_HAUS = 'haus_schliess_pc';
const pcGruenderHandy = await makeIdentity();
const pcGruenderPc = await makeIdentity();
const pcAbgespalten = await makeIdentity();
for (const id of [pcGruenderHandy.id, pcGruenderPc.id, pcAbgespalten.id]) seedAuth(id, 1 * D, null);
seedLink('konto_3305', pcGruenderHandy.id);
seedLink('konto_3305', pcGruenderPc.id);
db.run(
  `INSERT INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
   VALUES (?, ?, 1, ?, ?)`,
  ['konto_3305', pcAbgespalten.id, NOW_ISO, NOW_ISO]
);
db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_action, created_at, updated_at)
   VALUES (?, ?, 'active', 'transfer', ?, ?)`,
  [PC_HAUS, pcGruenderHandy.id, NOW_ISO, NOW_ISO]
);

// 30 Tage ohne Lebenszeichen: der Wartungs-Tick nimmt NUR den Verzeichnis-Eintrag
// weg (INACTIVITY_DAYS). Das Haus selbst lebt P2P weiter.
seedSpace(SCHLAF_HAUS, 'Haus Schlaf', FREMD, iso(40 * D));

// Gründer weg, 60-Tage-Frist abgelaufen: der Frist-Lauf im Wartungs-Tick ruft
// `finalDeleteSpaceAfterGrace` → `deleteSpaceCompletely`. Das ist der ECHTE
// Abbau — hier muss die AL-H-ID fallen.
//
// 1617 Schritt E: Die Frist steht seither als `founder_gone_at` an der Abo-Zeile
// (die `seedSpace` ohnehin anlegt), nicht mehr in einer eigenen Erben-Tabelle.
// 70 Tage zurück = die 60 sind um.
seedSpace(ERBE_HAUS, 'Haus Erbe', ERBE_ALT_GRUENDER);
// Die Frist hängt an der ABO-Zeile, und `seedSpace` legt nur den
// Verzeichnis-Eintrag an — sie muss hier also mit angelegt werden. Ein blankes
// UPDATE hätte still nichts getroffen, und der Lauf wäre grün geblieben, ohne
// den Abbau je auszulösen.
db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_at, created_at, updated_at)
   VALUES (?, ?, 'active', ?, ?, ?)`,
  [ERBE_HAUS, ERBE_ALT_GRUENDER, iso(70 * D), NOW_ISO, NOW_ISO]
);

// 1617 Schritt AF Punkt 5 — Aufbau. `founder_gone_action` steht bewusst NICHT
// da: `transfer` ist der Standard, und genau der ist der gemessene Fall.
seedSpace(STAND_HAUS, 'Haus Stand', A);
db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, created_at, updated_at)
   VALUES (?, ?, 'active', ?, ?)`,
  [STAND_HAUS, A, NOW_ISO, NOW_ISO]
);
// Frist um, Kennung leer — der Zustand, den ein Haus 60 Tage nach der Löschung hat.
seedSpace(ERBE_HAUS_LEER, 'Haus Erbe leer', '');
db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_at, created_at, updated_at)
   VALUES (?, '', 'active', ?, ?, ?)`,
  [ERBE_HAUS_LEER, iso(70 * D), NOW_ISO, NOW_ISO]
);

const K_SCHLIESS = `room-task-attachments/${SCHLIESS_HAUS}/att6`;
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
// Hochlader ist ein FREMDES, lebendes Konto: der Anhang darf nur fallen, weil das
// HAUS abgebaut wird, nicht weil sein Hochlader verschwindet.
seedAttachment(K_SCHLIESS, FREMD);

const result = await runAutoCleanup1137c();
console.log('--- runAutoCleanup1137c ---', result);

// Der Blob-Purge in purgeSingleDeviceId läuft await-gebunden; deleteSpaceCompletely
// feuert asynchron. Kurz nachlaufen lassen, damit auch der zweite Weg ankommt.
await new Promise((r) => setTimeout(r, 300));

// Als Funktionen, nicht als einmalige Momentaufnahme: der 1020-Teil unten löst
// nach diesen Asserts noch zwei weitere Lösch-Wege aus und muss danach frisch lesen.
const readCol = (sql) => new Set((db.exec(sql)[0]?.values || []).map((r) => r[0]));
const alIdRows = () => readCol(`SELECT device_id FROM al_id_registry`);
const spaceRows = () => readCol(`SELECT space_id FROM public_spaces`);

const owners = new Set(
  (db.exec(`SELECT s3_key FROM room_task_attachment_owners`)[0]?.values || []).map((r) => r[0])
);
const alIds = alIdRows();
const anchors = new Set(
  (db.exec(`SELECT eudi_hash FROM al_id_account_anchor`)[0]?.values || []).map((r) => r[0])
);
const blobGone = (key) => deletedKeys.some((u) => u.endsWith(key));

let failed = 0;
const expect = (cond, label) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
};

// ── 1617 Schritt AF Punkt 5: die Kennung des gelöschten Gründers geht sofort ──
//
// Zugesagt ist es öffentlich (`public/konto-loeschen.html`): „Die Geräte-Kennung
// deines gelöschten Kontos wird dafür nicht aufbewahrt." Bis hier war der Satz
// falsch, und zwar an zwei Stellen — gemessen am 09.09.2026 mit dem echten
// Lösch-Pfad: `space_subscriptions.gruender_id` UND `public_spaces.gruender_id`
// trugen sie 60 Tage weiter. Die zweite ist die schlimmere: `GET /spaces` reicht
// die Verzeichnis-Zeile mit `...row` durch, die Arego-ID eines gelöschten Kontos
// wäre also nicht bloß aufbewahrt, sondern jedem Suchenden ausgeliefert worden.
//
// A0 ist die VORBEDINGUNG und steht deshalb zuerst: ohne gesetzte Frist ist das
// Haus gar nicht in die Standzeit gegangen, und alles darunter prüfte den
// Abbau-Fall statt den Standzeit-Fall — grün aus dem falschen Grund.
console.log('\n--- 1617 AF5: Gründer-Kennung nach der Konto-Löschung ---');
const spaltenWert = (tabelle, spalte, sid) => {
  const r = db.exec(`SELECT ${spalte} FROM ${tabelle} WHERE space_id = ?`, [sid]);
  return r.length && r[0].values.length ? String(r[0].values[0][0] ?? '') : null;
};
expect(spaltenWert('space_subscriptions', 'founder_gone_at', STAND_HAUS),
  'A0 Vorbedingung: das Haus steht in der 60-Tage-Frist (sonst misst nichts darunter)');
expect(spaltenWert('space_subscriptions', 'gruender_id', STAND_HAUS) !== null,
  'A1 die Abo-Zeile BLEIBT stehen — an ihr hängt die Frist');
expect(spaltenWert('public_spaces', 'gruender_id', STAND_HAUS) !== null,
  'A2 der Verzeichnis-Eintrag BLEIBT stehen — das Haus läuft ja normal weiter');
expect(spaltenWert('space_subscriptions', 'gruender_id', STAND_HAUS) !== A,
  'A3 der Anker nennt das gelöschte Konto nicht mehr');
expect(spaltenWert('public_spaces', 'gruender_id', STAND_HAUS) !== A,
  'A4 das Verzeichnis nennt das gelöschte Konto nicht mehr (es liefert die Zeile an jeden aus)');
// A5 fragt nach dem ERGEBNIS statt nach zwei Spalten: „steht die Kennung noch
// irgendwo, wo der Server sie als Gründer liest?" Das ist die Frage, an der der
// öffentliche Satz hängt — eine dritte Fundstelle fiele hier auf, ohne dass
// jemand sie vorher aufzählen musste.
expect(spaltenWert('space_subscriptions', 'gruender_id', STAND_HAUS) === '' &&
       spaltenWert('public_spaces', 'gruender_id', STAND_HAUS) === '',
  'A5 beide Stellen sind leer — für jeden Leser heißt das „kein Gründer" (fail-closed)');
// A6 ist die Gegenprobe zur Reichweite: ein FREMDES Haus in derselben Datenbank
// behält seinen Gründer. Ohne diesen Halt wäre ein Leeren, das alles trifft,
// ebenso grün.
expect(spaltenWert('public_spaces', 'gruender_id', DECOY) === FREMD,
  'A6 Gegenprobe: das Haus eines lebenden Kontos behält seinen Gründer');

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
const removedMarks = readCol(`SELECT eudi_hash FROM eudi_link_removed`);
expect(!removedMarks.has(EUDI_TOT), '2941e Entfernt-Vermerk des gelöschten Kontos: weg');
expect(removedMarks.has(EUDI_LEBT), '2941e Entfernt-Vermerk des lebenden Kontos: bleibt');

console.log('\n--- 1020: Haus-AL-ID fällt beim echten Haus-Abbau ---');
expect(!alIds.has(HAUS), 'Konto-Reset: AL-H-ID des mitgelöschten Hauses weg');
expect(!alIds.has(PRIVAT_HAUS), 'Konto-Reset: AL-H-ID des rein privaten Hauses weg (nur Abo-Zeile)');
expect(alIds.has(DECOY), 'AL-H-ID eines fremden, lebenden Hauses: bleibt');

// Jetzt die andere Seite der Grenze. Drei Wege werden ausgelöst und danach EINMAL
// nachgelesen:
//   (a) DELETE /spaces/<id>        → nur Verzeichnis-Abgang, AL-H-ID bleibt
//   (b) 30 Tage still im Tick      → nur Verzeichnis-Abgang, AL-H-ID bleibt
//   (c) Erben-Frist im selben Tick → echter Abbau (deleteSpaceCompletely),
//       AL-H-ID fällt. Derselbe Aufruf hängt am Pay-Tick.
console.log('\n--- 1020: Verzeichnis-Abgang vs. echter Abbau ---');

// (a) Der Gründer nimmt sein Haus selbst aus dem Verzeichnis — echte, signierte
//     HTTP-Anfrage, weil der Handler inline im Request-Handler liegt.
const deleteTs = Date.now();
const deleteSig = Buffer.from(
  await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    gruender.priv,
    new TextEncoder().encode(`delete-space|${DIREKT_HAUS}|${gruender.id}|${deleteTs}`)
  )
).toString('base64');
const deleteRes = await fetch(`${BASE}/spaces/${encodeURIComponent(DIREKT_HAUS)}`, {
  method: 'DELETE',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    gruender_id: gruender.id,
    signature: deleteSig,
    timestamp: deleteTs,
    gruender_public_key_jwk: gruender.jwk,
  }),
});
expect(deleteRes.status === 200, `DELETE /spaces/<id>: 200 (war ${deleteRes.status})`);

// (b) 30 Tage ohne Lebenszeichen + Erben-Frist abgelaufen — beides im Wartungs-Tick.
runMaintenanceTick();
await new Promise((r) => setTimeout(r, 300));

const alIdsNachher = alIdRows();
const spacesNachher = spaceRows();

expect(!spacesNachher.has(DIREKT_HAUS), 'DELETE /spaces/<id>: Verzeichnis-Eintrag weg');
expect(alIdsNachher.has(DIREKT_HAUS), 'DELETE /spaces/<id>: AL-H-ID BLEIBT (Haus lebt P2P weiter)');
expect(!spacesNachher.has(SCHLAF_HAUS), '30-Tage-Tick: Verzeichnis-Eintrag weg');
expect(alIdsNachher.has(SCHLAF_HAUS), '30-Tage-Tick: AL-H-ID BLEIBT (Haus lebt P2P weiter)');
expect(!spacesNachher.has(ERBE_HAUS), 'Erben-Frist abgelaufen: Verzeichnis-Eintrag weg');
expect(!alIdsNachher.has(ERBE_HAUS), 'Erben-Frist abgelaufen: AL-H-ID weg (deleteSpaceCompletely)');
// 1617 Schritt E: Die Frist selbst geht mit — sie ist ein Feld an der Abo-Zeile,
// und die räumt die gemeinsame Kette (`purgeSpaceBoundRows`). Gemessen wird die
// ZEILE, nicht nur das Feld: bliebe sie stehen, trüge sie weiter die
// Geräte-Kennung eines gelöschten Gründer-Kontos (**R6**).
const ankerZeilen = (sid) =>
  (db.exec(`SELECT COUNT(*) FROM space_subscriptions WHERE space_id = ?`, [sid])[0]?.values?.[0]?.[0] | 0);
expect(ankerZeilen(ERBE_HAUS) === 0, 'Frist abgelaufen: die Abo-Zeile samt Frist ist weg (Kette)');
// 1617 Schritt AF Punkt 5, die Gegenrichtung: der Abbau am Tag 60 läuft auch für
// ein Haus, dessen Gründer-Kennung schon heraus ist. Ohne diesen Halt wäre das
// Leeren oben eine Zeile, die den Endpunkt still abschaltet — das Haus stünde
// für immer, und rot würde dabei nichts (**R6**).
expect(!spacesNachher.has(ERBE_HAUS_LEER),
  'A7 Frist abgelaufen OHNE Gründer-Kennung: Verzeichnis-Eintrag weg');
expect(ankerZeilen(ERBE_HAUS_LEER) === 0,
  'A8 Frist abgelaufen OHNE Gründer-Kennung: die Abo-Zeile ist weg (der Abbau braucht sie nicht)');

// ── 1153: Der Gründer schließt sein Haus — der Server baut es ab ─────────────
//
// Der dritte Weg neben Konto-Reset und Tick. Bis 1153 fehlte er ganz: wer sein
// Haus in der App schloss, erreichte den Server nur über den Verzeichnis-Abgang
// — und bei einem privaten Haus (dem Regelfall) über gar nichts. Anker-Zeile,
// AL-H-ID und Anhänge blieben liegen, bis irgendwann das KONTO des Gründers
// starb. Ein Mensch kann „jetzt" sagen; sein Haus konnte es nicht.
console.log('\n--- 1153: Gründer schließt sein Haus (POST /spaces/<id>/purge) ---');

const subRows = () => readCol(`SELECT space_id FROM space_subscriptions`);
const purgeCall = async (spaceId, ident, { ohneSignatur = false } = {}) => {
  const ts = Date.now();
  const sig = Buffer.from(
    await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      ident.priv,
      new TextEncoder().encode(`space-purge|${spaceId}|${ident.id}|${ts}`)
    )
  ).toString('base64');
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/purge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gruender_id: ident.id,
      timestamp: ts,
      gruender_public_key_jwk: ident.jwk,
      ...(ohneSignatur ? {} : { signature: sig }),
    }),
  });
  return res.status;
};

// Erst die Riegel — sie müssen greifen, BEVOR irgendetwas abgebaut ist.
expect(await purgeCall(SCHLIESS_HAUS, gruender, { ohneSignatur: true }) === 401,
  'ohne Unterschrift: 401');
expect(await purgeCall(SCHLIESS_HAUS, fremderGruender) === 403,
  'ein Fremder mit gültiger eigener Unterschrift: 403');
// Eine Unterschrift für den VERZEICHNIS-Abgang darf hier nicht durchgehen: das
// sind zwei sehr verschiedene Folgen und darum zwei verschiedene Zeichenketten.
const fremdeTs = Date.now();
const fremdeSig = Buffer.from(
  await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    gruender.priv,
    new TextEncoder().encode(`delete-space|${SCHLIESS_HAUS}|${gruender.id}|${fremdeTs}`)
  )
).toString('base64');
const wiederverwendet = await fetch(`${BASE}/spaces/${encodeURIComponent(SCHLIESS_HAUS)}/purge`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    gruender_id: gruender.id, signature: fremdeSig, timestamp: fremdeTs,
    gruender_public_key_jwk: gruender.jwk,
  }),
});
expect(wiederverwendet.status === 401,
  `Unterschrift des Verzeichnis-Abgangs gilt hier nicht (war ${wiederverwendet.status})`);
expect(alIdRows().has(SCHLIESS_HAUS), 'nach den drei Fehlversuchen steht die AL-H-ID unangetastet da');

// Und jetzt der echte Weg.
expect(await purgeCall(SCHLIESS_HAUS, gruender) === 200, 'der Gründer baut sein Haus ab: 200');
await new Promise((r) => setTimeout(r, 300)); // Anhang-Abbau läuft asynchron

expect(!alIdRows().has(SCHLIESS_HAUS), 'Haus geschlossen: AL-H-ID weg');
expect(!subRows().has(SCHLIESS_HAUS), 'Haus geschlossen: Anker-/Abo-Zeile weg');
expect(blobGone(K_SCHLIESS), 'Haus geschlossen: Anhang-Blob weg (auch von fremdem Hochlader)');
expect(
  !new Set((db.exec(`SELECT s3_key FROM room_task_attachment_owners`)[0]?.values || []).map((r) => r[0]))
    .has(K_SCHLIESS),
  'Haus geschlossen: Eigentums-Zeile des Anhangs weg'
);
// Die Grenze bleibt, wo sie war: der bloße Verzeichnis-Abgang räumt weiterhin nichts.
expect(alIdRows().has(DIREKT_HAUS), 'unverändert: Verzeichnis-Abgang lässt die AL-H-ID stehen');
expect(alIdRows().has(SCHLAF_HAUS), 'unverändert: 30-Tage-Tick lässt die AL-H-ID stehen');
expect(alIdRows().has(DECOY), 'unverändert: fremdes, lebendes Haus bleibt');
// Zweiter Aufruf: der Server kennt das Haus nicht mehr, also 404 statt 200 —
// und er reißt vor allem nichts Fremdes mit.
expect(await purgeCall(SCHLIESS_HAUS, gruender) === 404, 'zweiter Abbau desselben Hauses: 404');

// 3305: vom Zweitgerät des Gründers — ein abgespaltenes Geschwister nicht.
expect(await purgeCall(PC_HAUS, pcAbgespalten) === 403, 'abgespaltenes Geschwister des Gründers: 403');
expect(subRows().has(PC_HAUS), 'nach dem abgewiesenen Versuch steht das Haus noch');
expect(await purgeCall(PC_HAUS, pcGruenderPc) === 200, 'Gründer vom Zweitgerät baut sein Haus ab: 200');
await new Promise((r) => setTimeout(r, 300));
expect(!subRows().has(PC_HAUS), 'vom Zweitgerät geschlossen: Anker-/Abo-Zeile weg');

const zweiterLauf = await runAutoCleanup1137c();
expect(zweiterLauf.deleted === 0, 'zweiter Lauf: nichts mehr zu löschen (Idempotenz)');

db.close();
mockS3.close();
console.log(failed === 0 ? '\nAlle Smoke-Asserts grün.' : `\n${failed} Smoke-Assert(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
