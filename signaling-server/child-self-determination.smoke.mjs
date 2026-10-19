// Smoke-Test Deckblatt 987 — ab Altersfreigabe 12 kein Verwalter-Eingriff mehr.
//
// Aras' Grundsatz (Idee 921): „Ab Altersfreigabe 12 hat das Kind sein EUDI und ist
// eigenständig — der Verwalter kann an den Einstellungen nichts mehr tun." Der Code
// hielt das nicht ein: von 13 Verwalter-Hebeln griffen bei einem 12- bis 15-jährigen
// Kind noch zehn. Hart abgewiesen wurde nur die Altersfreigabe; Kontakt-Freigabe,
// Kalender-Freigabe, Profil und Datenexport prüften das Alter überhaupt nicht — die
// Regel lebte allein als ausgeblendete Karte in der Verwalter-Oberfläche. Eine
// versteckte Regel ist keine Regel (Lehre aus 863).
//
// Dieser Test klagt ein, dass der Server die Regel wirklich durchsetzt, und wird
// wieder rot, wenn jemand einen der Riegel herausnimmt:
//   1. Ausgangslage FSK 6: Verwalter darf alles (Gegenprobe — der Test sperrt
//      nicht einfach immer).
//   2. Kind stuft sich per EUDI auf 12.
//   3. /child-settings/update (jede Kategorie)      → 403 child_self_verified.
//      3b. Ausnahme `rewards` (Aras 2944z)         → 200; ohne/übergroßer Wert → 400.
//   4. /child-settings (die drei Schalter)          → 403 child_self_verified.
//   5. /child-settings/approve-contact              → 403 child_self_verified.
//   6. /child-settings/approve-calendar-subscription→ 403 child_self_verified.
//   7. /child-profile                               → 403 child_self_verified.
//   8. /child-settings/export (Verwalter)           → 403 child_self_verified,
//      derselbe Export für das KIND selbst          → 200.
//   9. Keine stehengebliebene Sperre: das mit FSK 6 abgeschaltete Anrufen ist ab
//      12 wieder an (/whoami meldet den effektiven Wert), sonst säße das Kind
//      dauerhaft fest.
//  10. /child-unlink bleibt OHNE Alters-Riegel — der Verwalter darf sich jederzeit
//      selbst herausnehmen (Aras 987k). Hier darf NIE ein 403 stehen.
//  11. /child-settings/remove-guardian: das Kind entfernt einen Verwalter selbst.
//      Unsigniert / fremd signiert / auf einen anderen Verwalter ummünzen → ab.
//      Unter FSK 12 → fsk_zu_niedrig. Echt signiert ab 12 → 200, Verwalter weg.
//  12. 1353c: Eine NEUE Verknüpfung senkt eine Stufe ab 12 nicht mehr — sonst
//      nähme das Verknüpfen dem Kind genau das Recht aus 11 wieder weg, und die
//      Verknüpfung wäre eine Einbahnstraße.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): `isChildSelfDetermined` in
// server.js auf `return false` setzen → 3–9 werden rot.
//
// Lauf: node signaling-server/child-self-determination.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, makeIdentity, signChildLink, signChildSettings, signChildUnlink,
  signGuardianSettingUpdate, signApproveContact, signApproveCalendarSub,
  signChildExportRequest, signRemoveGuardian, whoamiOwnerRequest, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-self-determination-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Identitäten VOR dem Server-Start — ihre IDs müssen in die
// Hand-Freischalt-Liste passen, die der Server beim Start einliest.
const guardian = await makeIdentity();     // echter Verwalter
const guardian2 = await makeIdentity();    // zweiter Verwalter (Slot 2)
const someone = await makeIdentity();      // Kontakt, den der Verwalter freigeben will
const childIdent = await makeChildIdentity();
const childId = childIdent.id;

const childOutput = [];
let child = null;
let childExit = null;

// Der Server wird zweimal gestartet: erst ohne Freischaltung (das Kind steht auf
// 0/6), später mit `childId: 12`. Genau so läuft es in Produktion — die geprüfte
// Freischaltung ist eine Code-/Env-Liste, sie greift mit dem nächsten Start.
// 1346: Beide Verwalter stehen IMMER auf 18 — Verwalter sein darf nur ein
// bestätigter Erwachsener, sonst weist der Server jede ihrer Freigaben ab
// (`guardian_not_confirmed`). Geprüft wird hier die Zwölfer-Grenze des KINDES,
// nicht die Verwalter-Schwelle; die hat ihren eigenen Smoke
// (`guardian-confirmed.smoke.mjs`).
const GUARDIAN_FSK = { [guardian.id]: 18, [guardian2.id]: 18 };
function startServer(accountFsk = null) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ ...GUARDIAN_FSK, ...(accountFsk ?? {}) }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
startServer();

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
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
async function get(path, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { headers });
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** 2944 #22: the export with the proof in headers, as the app sends it (2955cq). */
async function exportAs(requester) {
  const { query, headers } = await signChildExportRequest(requester, childId);
  return get(`/child-settings/export/${encodeURIComponent(childId)}${query}`, headers);
}
/** /whoami des Kindes mit Eigentümer-Nachweis — die Schalter kommen seit 1276 nur so. */
async function whoami(identity) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, await whoamiOwnerRequest(identity));
  return r.json().catch(() => null);
}

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // Signaturen werden gegen den live im WS-Login bewiesenen Schlüssel geprüft
  // (374) — wer unterschreibt, muss online sein und bleiben.
  sockets = [
    await online(TEST_PORT, guardian),
    await online(TEST_PORT, guardian2),
    await online(TEST_PORT, someone),
    await online(TEST_PORT, childIdent),
  ];
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian))).status, 200, 'child-link (Verwalter 1)');
  // 1586: Der ZWEITE Platz entsteht nur mit Zustimmung des ersten — sonst
  // weist `/child-link` mit `existing_guardian_consent_required` ab.
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian2, { consentFrom: guardian }))).status, 200, 'child-link (Verwalter 2)');

  // 1056b: FSK 6 kommt jetzt vom Verwalter — die im WS-Login gemeldete Stufe
  // zählt nicht mehr. Das ist ohnehin der einzige Weg, auf dem ein Kind je zu
  // FSK 6 kam; vorher nahm der Test die Abkürzung.
  assertEq((await post('/child-settings/update',
    await signGuardianSettingUpdate(guardian, childId, 'fsk', { fsk_level: 6 }))).status, 200, '0 Verwalter setzt FSK 6');
  assertEq((await whoami(childIdent))?.fsk_stufe, 6, '0 Kind steht auf FSK 6');

  // ── 1) Gegenprobe: mit FSK 6 darf der Verwalter alles ────────────────────
  assertEq((await post('/child-settings/update', await signGuardianSettingUpdate(guardian, childId, 'world'))).status,
    200, '1a FSK 6: Welt-Hebel geht');
  assertEq((await post('/child-settings', await signChildSettings(guardian, childId, { calls_enabled: false }))).status,
    200, '1b FSK 6: Anrufen abschalten geht');
  assertEq((await whoami(childIdent))?.calls_enabled, false, '1c FSK 6: Anrufen ist aus');
  assertEq((await post('/child-settings/approve-contact', await signApproveContact(guardian, childId, someone.id))).status,
    200, '1d FSK 6: Kontakt-Freigabe geht');
  assertEq((await post('/child-settings/approve-calendar-subscription', await signApproveCalendarSub(guardian, childId, 'raum-1'))).status,
    200, '1e FSK 6: Kalender-Freigabe geht');
  // 1f entfallen (1859): `POST /child-profile` gibt es nicht mehr — das Profil
  // reist Ende-zu-Ende (`child_profile_sync`), die 12er-Grenze hält das Kind-Gerät.
  assertEq((await exportAs(guardian)).status,
    200, '1g FSK 6: Verwalter-Export geht');

  // ── 11a) Unter FSK 12 kann das Kind KEINEN Verwalter entfernen ───────────
  const tooYoung = await post('/child-settings/remove-guardian', await signRemoveGuardian(childIdent, guardian2.id));
  assertEq(tooYoung.status, 403, '11a FSK 6: Kind entfernt Verwalter → 403');
  assertEq(tooYoung.json?.error, 'fsk_zu_niedrig', '11a FSK 6 → fsk_zu_niedrig');

  // ── 2) Wir schalten das Kind nach geprüftem Nachweis auf 12 frei ─────────
  // 1056b: Früher wies sich das Kind hier selbst als 12 aus (`/fsk/eudi-upgrade`).
  // Das gibt es nicht mehr. Der echte Weg: Eintrag in die geprüfte Liste, Neustart,
  // nächster Login des Kindes — genau das steht hier.
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  startServer({ [childId]: 12 });
  await waitForReady();
  sockets = [
    await online(TEST_PORT, guardian),
    await online(TEST_PORT, guardian2),
    await online(TEST_PORT, someone),
    await online(TEST_PORT, childIdent),
  ];
  assertEq((await whoami(childIdent))?.fsk_stufe, 12, '2 FSK steht auf 12');

  // ── 3) Einstellungen: JEDE Kategorie, nicht nur die Altersfreigabe ───────
  // Vorher wurden Welt und Links hier angenommen und gespeichert, wirkten beim
  // Kind aber nicht — ein Auftrag, der ins Leere läuft, sieht für den Verwalter
  // aus wie einer, der greift.
  for (const kategorie of ['language', 'start_screen', 'notifications', 'quiet_hours',
    'visible_spaces', 'fsk', 'room_likes', 'world', 'calls', 'allow_links', 'space_search',
    'call_votes']) {
    const r = await post('/child-settings/update',
      await signGuardianSettingUpdate(guardian, childId, kategorie, kategorie === 'fsk' ? { fsk_level: 0 } : {}));
    assertEq(r.status, 403, `3 Kategorie ${kategorie} → 403`);
    assertEq(r.json?.error, 'child_self_verified', `3 Kategorie ${kategorie} → child_self_verified`);
  }
  assertEq((await whoami(childIdent))?.fsk_stufe, 12, '3 FSK ist NICHT heruntergestuft worden');
  // 3b) Aras 2944z: die EINE Ausnahme — die Wochen-Belohnung setzt der
  // Verwalter auch ab 12. Der Wert ist verschlossen; der Server prüft nur, dass
  // einer da ist und nicht übergroß.
  {
    const ok = await post('/child-settings/update',
      await signGuardianSettingUpdate(guardian, childId, 'rewards', { payload_encrypted: 'PWCv1:' + 'x'.repeat(600) }));
    assertEq(ok.status, 200, '3b FSK 12: Belohnung (rewards) geht weiter durch');
    const leer = await post('/child-settings/update', await signGuardianSettingUpdate(guardian, childId, 'rewards'));
    assertEq(leer.status, 400, '3b rewards ohne Wert → 400');
    assertEq(leer.json?.error, 'payload_invalid', '3b rewards ohne Wert → payload_invalid');
    const gross = await post('/child-settings/update',
      await signGuardianSettingUpdate(guardian, childId, 'rewards', { payload_encrypted: 'x'.repeat(5000) }));
    assertEq(gross.status, 400, '3b rewards übergroß → 400');
    assertEq(gross.json?.error, 'payload_invalid', '3b rewards übergroß → payload_invalid');
  }

  // ── 4) Die drei Schalter aus POST /child-settings ────────────────────────
  const switches = await post('/child-settings', await signChildSettings(guardian, childId, { calls_enabled: false, nickname_self_edit: false }));
  assertEq(switches.status, 403, '4 Kind-Schalter → 403');
  assertEq(switches.json?.error, 'child_self_verified', '4 Kind-Schalter → child_self_verified');

  // ── 5) Kontakt-Freigabe (987a) ───────────────────────────────────────────
  const contact = await post('/child-settings/approve-contact', await signApproveContact(guardian, childId, someone.id));
  assertEq(contact.status, 403, '5 Kontakt-Freigabe → 403');
  assertEq(contact.json?.error, 'child_self_verified', '5 Kontakt-Freigabe → child_self_verified');

  // ── 6) Kalender-Freigabe (987g) ──────────────────────────────────────────
  const cal = await post('/child-settings/approve-calendar-subscription', await signApproveCalendarSub(guardian, childId, 'raum-2'));
  assertEq(cal.status, 403, '6 Kalender-Freigabe → 403');
  assertEq(cal.json?.error, 'child_self_verified', '6 Kalender-Freigabe → child_self_verified');

  // ── 7) Profil (987e) — entfallen mit dem Endpunkt (1859) ─────────────────
  // Der Endpunkt nahm `parent_id` ohne Nachweis und ist ausgebaut. Die Grenze
  // „ab 12 nur das Kind selbst" steht auf dem Kind-Gerät (handleChildProfileSync).

  // ── 8) Datenexport (987f) — Recht wechselt den Inhaber, es geht nicht weg ─
  const exportByGuardian = await exportAs(guardian);
  assertEq(exportByGuardian.status, 403, '8a Verwalter-Export → 403');
  assertEq(exportByGuardian.json?.error, 'child_self_verified', '8a Verwalter-Export → child_self_verified');
  const exportBySelf = await exportAs(childIdent);
  assertEq(exportBySelf.status, 200, '8b Kind exportiert selbst → 200');
  // 1375j: `audit_log` kommt hier NICHT mehr — der Verwalter-Verlauf liegt auf
  // den Geräten (Aras 1375g: keine Listen auf dem Server) und geht über den
  // lokalen Eigen-Export mit hinaus (`gdpr-export.ts`, Kategorie
  // `verwalter_verlauf`, gemessen in `tests/gdpr-export-hardware-key.spec.ts`).
  // Geprüft wird darum, dass das Feld wirklich WEG ist: bliebe es als leere
  // Liste stehen, sähe die Auskunft vollständig aus und wäre es nicht.
  assertEq(exportBySelf.json?.export?.audit_log, undefined, '8b kein Server-Verlauf mehr im Export');
  assertEq(Array.isArray(exportBySelf.json?.export?.guardian_relations), true,
    '8c die Verwalter-Verknüpfungen stehen weiterhin drin');

  // ── 9) Keine stehengebliebene Sperre ─────────────────────────────────────
  // Das Anrufen wurde in Schritt 1b mit FSK 6 abgeschaltet. Nähme man dem
  // Verwalter ab 12 den Hebel, ohne die Voreinstellung zu drehen, käme das Kind
  // nie wieder heran — niemand dürfte den Schalter mehr umlegen.
  const me = await whoami(childIdent);
  assertEq(me?.calls_enabled, true, '9a Anrufen ist ab 12 wieder an (keine eingefrorene Sperre)');
  assertEq(me?.nickname_self_edit, true, '9b Spitzname ab 12 immer selbst änderbar');
  assertEq(me?.guardian_settings_allowed, undefined, '9c Schalter „Verwalter-Einstellungen erlauben" ist weg');

  // ── 10) Verknüpfung lösen bleibt beidseitig frei (Aras 987k) ─────────────
  // Hier steht bewusst KEIN Alters-Riegel: der Verwalter darf sich jederzeit
  // selbst herausnehmen, egal welche Stufe. Ein 403 wäre hier ein Fehler.
  assertEq((await post('/child-unlink', await signChildUnlink(guardian2, childId))).status,
    200, '10 Verwalter 2 nimmt sich selbst heraus → 200 (kein Alters-Riegel)');

  // ── 11) Das Kind entfernt seinen Verwalter selbst (987h) ─────────────────
  const naked = await post('/child-settings/remove-guardian', { child_id: childId, guardian_id: guardian.id });
  assertEq(naked.status, 400, '11b unsigniert → 400');

  const foreign = await signRemoveGuardian(childIdent, guardian.id);
  foreign.signature = (await signRemoveGuardian(someone, guardian.id)).signature;
  const foreignResp = await post('/child-settings/remove-guardian', foreign);
  assertEq(foreignResp.status, 403, '11c fremde Unterschrift → 403');
  assertEq(foreignResp.json?.error, 'invalid_signature', '11c fremde Unterschrift → invalid_signature');

  // Ummünzen: signiert wird Verwalter 2, gesendet Verwalter 1. Ohne den
  // mitsignierten guardian_id ließe sich ein abgefangener Aufruf im
  // 5-Minuten-Fenster auf den ANDEREN Verwalter umbiegen.
  const swapped = await signRemoveGuardian(childIdent, guardian.id, { signedGuardianId: guardian2.id });
  const swappedResp = await post('/child-settings/remove-guardian', swapped);
  assertEq(swappedResp.status, 403, '11d Ummünzen auf anderen Verwalter → 403');
  assertEq(swappedResp.json?.error, 'invalid_signature', '11d Ummünzen → invalid_signature');

  const stale = await signRemoveGuardian(childIdent, guardian.id);
  stale.timestamp = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  assertEq((await post('/child-settings/remove-guardian', stale)).status, 400, '11e alter Zeitstempel → 400');

  // Auch der LETZTE Verwalter darf gehen (Aras 987l) — Verwalter 2 ist oben
  // schon raus, das hier ist der letzte. Das Konto bleibt bestehen.
  assertEq((await post('/child-settings/remove-guardian', await signRemoveGuardian(childIdent, guardian.id))).status,
    200, '11f echt signiert ab FSK 12 → 200');
  const after = await whoami(childIdent);
  assertEq(after?.fsk_stufe, 12, '11g Konto bleibt bestehen und behält seine eigene Stufe');
  const nowNoGuardian = await post('/child-settings/remove-guardian', await signRemoveGuardian(childIdent, guardian.id));
  assertEq(nowNoGuardian.status, 404, '11h derselbe Verwalter noch einmal → 404 (ist keiner mehr)');

  // ── 12) 1353c: Eine neue Verknüpfung nimmt dem Kind sein Recht nicht ──────
  // Der Riss, den das schließt: `/child-link` schrieb `fsk_stufe: 0` kontoweit,
  // ohne auf den Stand zu sehen. Wer mit 12+ scannte, stand danach auf 0 — und
  // damit griff Schritt 11 nie mehr: das Recht, den Verwalter selbst zu
  // entfernen, hängt genau an dieser Stufe. Die Einbahnstraße war komplett.
  // Jetzt gilt derselbe Riegel wie im Gegenstück /child-unlink (`fsk_stufe < 12`).
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian))).status,
    200, '12a Kind ab 12 verknüpft sich neu → 200');
  const nachNeuemLink = await whoami(childIdent);
  assertEq(nachNeuemLink?.fsk_stufe, 12, '12b seine Stufe fällt NICHT auf 0');
  assertEq((await post('/child-settings/remove-guardian', await signRemoveGuardian(childIdent, guardian.id))).status,
    200, '12c und es kommt allein wieder heraus');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
