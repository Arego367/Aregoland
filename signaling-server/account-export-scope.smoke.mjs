// Deckblatt 1142n — Umfang und Grenzen des DSGVO-Eigen-Exports.
//
// `GET /account/export/:device_id` gab vorher vier Tabellen mit `SELECT *` für
// EIN Gerät heraus. Beides war falsch: Art. 15 DSGVO knüpft an die Person an,
// nicht an ein Gerät, und `SELECT *` war der Weg, auf dem der EUDI-Anker
// hinausging — jede neue Spalte fuhr ungeprüft mit.
//
// Der wichtigste Test hier ist Punkt 1: er hält fest, dass JEDE Tabelle und JEDE
// Spalte der Datenbank eingeordnet ist. Wer morgen eine Spalte hinzufügt, muss
// sagen, ob sie in die Auskunft gehört — er kann es nicht vergessen, weil sonst
// dieser Test rot wird. Das ist der Ersatz für `SELECT *` (S12: unmöglich
// machen statt verbieten).
//
// Geprüft:
//   1. Vollständigkeit: jede Tabelle aus `sqlite_master` steht in
//      EXPORT_TABELLEN, und je exportierender Tabelle ergeben `spalten` +
//      `weggelassen` GENAU die echten Spalten — keine erfundene, keine
//      vergessene.
//   2. Konto-weit: ein zweites Gerät desselben Ankers steht im Export des
//      ersten. Vorher bekam jedes Gerät nur seine eigene Teil-Auskunft.
//   3. Ein ABGESPALTENES Gerät (`is_separated = 1`) steht NICHT drin — das ist
//      ein eigenes Profil, seine Daten sind die dieses Profils.
//   4. Der EUDI-Anker steht nirgends im Rohtext, seine Kategorie schon.
//   5. Die Sperren: die Zeile ist bei einem Gesperrten WORTGLEICH mit der eines
//      Nicht-Gesperrten, und weder Kennung noch Grund noch Zeitpunkt noch eine
//      Anzahl taucht irgendwo auf. Auch das Fehlen eines Feldes wäre eine
//      Auskunft — darum wird die ganze Antwort verglichen, nicht ein Feld.
//   6. Die Klarnamen aus dem Verzeichnis sind drin (der Hauptmangel aus 1142c).
//   7. 1142o: Die acht Angaben aus Art. 15 Abs. 1 DSGVO sind da und tragen
//      Inhalt, und die Kategorien-Liste kommt aus EXPORT_TABELLEN statt aus
//      einer zweiten, handgepflegten Liste.
//   8. Die Fristen werden VERWIESEN, nicht wiederholt: in den Fristen-Texten des
//      Exports steht keine Zeitspanne als Zahl, dafür die eine öffentliche
//      Quelle. Zwei Fassungen derselben Zusage laufen auseinander (R6).
//   9. Der frühere Freitext `hinweis` ist wirklich abgelöst.
//  10. Eine Fern-Stilllegung steht als eigene Zeile drin (sie ist DEINE
//      Entscheidung über DEIN Gerät, keine Sperre), aber ohne
//      `proof_fingerprint` — der ist aus dem EUDI-Nachweis gerechnet.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): in `account-export.js` eine
// Spalte aus `spalten` streichen → 1 rot. `sammleKontoKontext` auf `[deviceId]`
// festnageln → 2 rot. `is_separated = 0` aus der Geräte-Abfrage nehmen → 3 rot.
// `SPERREN_KATEGORIE` um einen Zähler ergänzen → 5 rot. Eine `beschreibung` aus
// einem Tabellen-Eintrag entfernen → 7 rot. In `speicherdauer` eine Frist als
// Zahl schreiben → 8 rot. `proof_fingerprint` bei `device_suspension` aus
// `weggelassen` nach `spalten` schieben → 10 rot (1 bliebe grün — es ist ja
// eingeordnet; genau dafür gibt es 10).
//
// Lauf: node signaling-server/account-export-scope.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, signEudiRegister, signIdentityLink } from './test-child-identity.mjs';
import { EXPORT_TABELLEN, exportierendeTabellen } from './account-export.js';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-account-export-scope-smoke.db';
// Eigener, mit keinem anderen Smoke geteilter Port (Wache in
// tests/core-flows-gate.sh) und unter 32768, damit er nicht mit einem
// Absender-Port kollidiert.
const TEST_PORT = '30967';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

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
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function exportAccount(ident) {
  const ts = new Date().toISOString();
  const sigRaw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv,
    new TextEncoder().encode(ident.id + 'account_export' + ts));
  const params = new URLSearchParams({
    requester_id: ident.id,
    signature: Buffer.from(sigRaw).toString('base64'),
    timestamp: ts,
    pubkey: JSON.stringify(ident.jwk),
  });
  const r = await fetch(`${BASE}/account/export/${encodeURIComponent(ident.id)}?${params}`);
  return { status: r.status, json: await r.json().catch(() => null), text: null };
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const ich = await makeIdentity();
  const zweitgeraet = await makeIdentity();
  const abgespalten = await makeIdentity();
  const fremder = await makeIdentity();
  const ANKER = 'a0b1' + '1142c0de'.repeat(7) + 'beef';
  const FREMD_ANKER = 'f0f1' + '99887766'.repeat(7) + 'cafe';

  assertEq((await post('/eudi/register', await signEudiRegister(ich, ANKER))).status, 200, '0a Konto angelegt');
  // Weitere Geräte kommen über /identity/link an denselben Anker — /eudi/register
  // ist die Gründung und lehnt einen zweiten Aufruf mit 409 ab.
  assertEq((await post('/identity/link', await signIdentityLink(zweitgeraet, ANKER, { device_name: 'Tablet' }))).status,
    200, '0b Zweitgerät am selben Anker');
  assertEq((await post('/identity/link', await signIdentityLink(abgespalten, ANKER, { device_name: 'Alt-Handy' }))).status,
    200, '0c drittes Gerät am selben Anker');
  assertEq((await post('/eudi/register', await signEudiRegister(fremder, FREMD_ANKER))).status, 200, '0d fremdes Konto');
  // Das dritte Gerät spaltet sich ab → eigenes Profil.
  withDb((s) => s.prepare(`UPDATE eudi_identity_link SET is_separated = 1 WHERE device_id = ?`).run(abgespalten.id));

  // ── 1) Vollständigkeit — der eigentliche Ersatz für SELECT * ─────────────
  const echteTabellen = withDb((s) => s
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map((r) => r.name));
  const fehlend = echteTabellen.filter((t) => !(t in EXPORT_TABELLEN));
  assertEq(fehlend.join(', '), '', '1a jede Tabelle der Datenbank ist eingeordnet');
  const zuviel = Object.keys(EXPORT_TABELLEN).filter((t) => !echteTabellen.includes(t));
  assertEq(zuviel.join(', '), '', '1b keine erfundene Tabelle in der Liste');

  const spaltenFehler = [];
  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    const echt = withDb((s) => s.prepare(`PRAGMA table_info(${tabelle})`).all().map((r) => r.name)).sort();
    const eingeordnet = [...eintrag.spalten, ...Object.keys(eintrag.weggelassen ?? {})].sort();
    const nichtEingeordnet = echt.filter((c) => !eingeordnet.includes(c));
    const erfunden = eingeordnet.filter((c) => !echt.includes(c));
    if (nichtEingeordnet.length) spaltenFehler.push(`${tabelle}: nicht eingeordnet → ${nichtEingeordnet.join(', ')}`);
    if (erfunden.length) spaltenFehler.push(`${tabelle}: gibt es gar nicht → ${erfunden.join(', ')}`);
  }
  assertEq(spaltenFehler.join(' | '), '', '1c jede Spalte jeder exportierenden Tabelle ist eingeordnet');
  // Jede weggelassene Spalte trägt ihren Grund — ein leeres Feld wäre eine
  // Entscheidung, die niemand mehr nachlesen kann.
  const ohneGrund = [];
  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    for (const [sp, grund] of Object.entries(eintrag.weggelassen ?? {})) {
      if (typeof grund !== 'string' || grund.trim().length < 10) ohneGrund.push(`${tabelle}.${sp}`);
    }
  }
  assertEq(ohneGrund.join(', '), '', '1d jede weggelassene Spalte nennt ihren Grund');

  // ── 2) Konto-weit ────────────────────────────────────────────────────────
  const meiner = await exportAccount(ich);
  assertEq(meiner.status, 200, '2a Export → 200');
  const geraete = meiner.json?.export?.konto_geraete ?? [];
  assertTrue(geraete.includes(ich.id), '2b eigenes Gerät im Konto');
  assertTrue(geraete.includes(zweitgeraet.id), '2c Zweitgerät desselben Ankers im Konto (vorher fehlte es)');
  const geraeteZeilen = meiner.json?.export?.daten?.geraete ?? [];
  assertTrue(geraeteZeilen.some((z) => z.device_id === zweitgeraet.id), '2d Zweitgerät auch in den Geräte-Zeilen');
  const kontoZeilen = meiner.json?.export?.daten?.konto ?? [];
  assertTrue(kontoZeilen.some((z) => z.device_id === zweitgeraet.id), '2e Konto-Zeile des Zweitgeräts ist dabei');

  // ── 3) Abgespaltenes Gerät bleibt draußen ───────────────────────────────
  assertEq(geraete.includes(abgespalten.id), false, '3a abgespaltenes Gerät NICHT im Konto');
  assertEq(JSON.stringify(meiner.json).includes(abgespalten.id), false, '3b und nirgends in der Antwort');
  assertEq(JSON.stringify(meiner.json).includes(fremder.id), false, '3c fremdes Konto erst recht nicht');

  // ── 4) EUDI-Anker: Kategorie ja, Wert nein ──────────────────────────────
  const roh = JSON.stringify(meiner.json);
  assertEq(roh.includes(ANKER), false, '4a Anker-Wert nirgends in der Antwort');
  assertTrue(String(meiner.json?.export?.eudi_anker ?? '').startsWith('EUDI-Anker vorhanden'), '4b Kategorie steht da');

  // ── 5) Sperren: bei jedem wortgleich ────────────────────────────────────
  const vorher = meiner.json.export.sperren;
  const vorherOhneZeit = JSON.stringify(meiner.json).replace(/"export_zeitstempel":"[^"]*"/, '');
  withDb((s) => {
    s.prepare(`INSERT INTO aregoland_soft_blocks (device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
               VALUES (?, 'global', '', 'Testgrund-XYZ', ?, ?, ?, 'active')`)
      .run(ich.id, fremder.id, new Date().toISOString(), new Date(Date.now() + 864e5).toISOString());
    s.prepare(`INSERT INTO aregoland_contact_bans (blocker_id, blocker_eudi_hash, target_id, target_eudi_hash, set_at, status)
               VALUES (?, ?, ?, ?, ?, 'active')`)
      .run(fremder.id, FREMD_ANKER, ich.id, ANKER, new Date().toISOString());
    s.prepare(`INSERT INTO aregoland_space_bans (space_id, device_id, eudi_hash, reason, set_by, set_at, status)
               VALUES ('haus-1', ?, ?, 'Bann-Grund-XYZ', ?, ?, 'active')`)
      .run(ich.id, ANKER, fremder.id, new Date().toISOString());
  });
  const gesperrt = await exportAccount(ich);
  assertEq(gesperrt.status, 200, '5a Export als Gesperrter → 200');
  assertTrue(gesperrt.json.export.sperren === vorher, '5b Sperren-Zeile wortgleich wie vorher');
  const nachherOhneZeit = JSON.stringify(gesperrt.json).replace(/"export_zeitstempel":"[^"]*"/, '');
  // Nur das Urteil ins Log, nicht die ganze Antwort — sonst ersäuft der Lauf.
  assertTrue(nachherOhneZeit === vorherOhneZeit,
    '5c die GANZE Antwort ist unverändert — auch kein neues Feld, kein Zähler');
  const rohGesperrt = JSON.stringify(gesperrt.json);
  assertEq(rohGesperrt.includes('Testgrund-XYZ'), false, '5d kein Sperr-Grund in der Antwort');
  assertEq(rohGesperrt.includes('Bann-Grund-XYZ'), false, '5e kein Bann-Grund in der Antwort');
  assertEq(rohGesperrt.includes(fremder.id), false, '5f nicht, wer gesperrt hat');

  // ── 6) Der Hauptmangel aus 1142c: die Klarnamen ─────────────────────────
  withDb((s) => s.prepare(`INSERT OR REPLACE INTO user_directory (device_id, display_name, first_name, last_name, nickname, updated_at)
                           VALUES (?, 'Anzeigename-XYZ', 'Vorname-XYZ', 'Nachname-XYZ', 'Spitzname-XYZ', ?)`)
    .run(ich.id, new Date().toISOString()));
  const mitNamen = await exportAccount(ich);
  const verzeichnis = mitNamen.json?.export?.daten?.verzeichnis ?? [];
  assertEq(verzeichnis.length, 1, '6a Verzeichnis-Zeile im Export (vorher fehlte sie ganz)');
  assertEq(verzeichnis[0]?.first_name, 'Vorname-XYZ', '6b Klarname steht drin');
  assertEq(verzeichnis[0]?.nickname, 'Spitzname-XYZ', '6c Spitzname steht drin');

  // ── 7) 1142o: die acht Angaben aus Art. 15 Abs. 1 ───────────────────────
  const a = mitNamen.json?.export?.auskunft;
  assertTrue(!!a, '7a Auskunfts-Block vorhanden');
  // Art. 15 Abs. 1 lit. a–h. Eine fehlende Angabe ist ein Rechtsmangel, kein
  // Schönheitsfehler — darum jede einzeln und auf INHALT geprüft, nicht nur auf
  // Vorhandensein.
  for (const feld of ['was_das_ist', 'verantwortlicher', 'zwecke',
    'empfaenger', 'speicherdauer', 'deine_rechte', 'beschwerderecht', 'herkunft',
    'automatisierte_entscheidungen']) {
    const w = a?.[feld];
    const gefuellt = Array.isArray(w) ? w.length > 0 && w.every((x) => typeof x === 'string' && x.length > 20)
      : typeof w === 'string' && w.length > 20;
    assertTrue(gefuellt, `7b ${feld} ist da und trägt Inhalt`);
  }
  // lit. b: die Kategorien kommen aus EXPORT_TABELLEN, nicht aus einer zweiten,
  // handgepflegten Liste — sonst wäre sie beim nächsten neuen Feld falsch.
  assertEq(a.kategorien.length, exportierendeTabellen().length, '7c jede exportierende Tabelle ist als Kategorie genannt');
  assertEq(a.kategorien.filter((k) => typeof k.beschreibung !== 'string' || k.beschreibung.length < 20).length, 0,
    '7d jede Kategorie ist in einem Satz erklärt');
  assertEq(a.kategorien.find((k) => k.gruppe === 'verzeichnis')?.zeilen, 1, '7e die Zeilen-Zahl stimmt (Stichprobe Verzeichnis)');
  // Und die beiden, die als Kategorie ohne Werte dastehen, fehlen nicht.
  assertEq((a.kategorien_ohne_werte ?? []).map((k) => k.gruppe).sort().join(','), 'eudi_anker,sperren',
    '7f EUDI-Anker und Sperren stehen als Kategorie ohne Werte');

  // ── 8) Fristen werden verwiesen, nicht wiederholt ───────────────────────
  // Die Aufbewahrungs-Tabelle steht in Doku/Aregoland.md und öffentlich auf
  // aregoland.eu/konto-loeschen. Eine zweite Fassung im Export-Text liefe
  // irgendwann auseinander — dann sagt der Export eine Frist zu, die der Server
  // nicht einhält (R6). Der Test klagt das mechanisch ein: in den Fristen-Texten
  // des Exports darf keine Zeitspanne als Zahl stehen.
  const zeitspanne = /\d+\s*(Tag|Tage|Monat|Monate|Jahr|Jahre|Woche|Wochen|Stunden?)/;
  for (const [name, text] of [['speicherdauer', a.speicherdauer],
    ['eudi_anker', mitNamen.json.export.eudi_anker], ['sperren', mitNamen.json.export.sperren]]) {
    assertEq(zeitspanne.test(String(text)), false, `8a ${name} wiederholt keine Frist als Zahl`);
  }
  assertTrue(String(a.speicherdauer).includes('aregoland.eu/konto-loeschen'), '8b stattdessen steht dort die eine Quelle');

  // ── 9) Der frühere Freitext ist wirklich abgelöst ───────────────────────
  // `hinweis` trug zwei der acht Angaben und war als Freitext nicht auffindbar.
  assertEq('hinweis' in mitNamen.json.export, false, '9 der alte Freitext `hinweis` ist weg');

  // ── 10) Stilllegung: die Zeile ja, der Fingerabdruck nie ────────────────
  // Punkt 1 sagt nur, dass jede Spalte EINGEORDNET ist — nicht, ob sie in
  // `spalten` oder in `weggelassen` steht. Wer `proof_fingerprint` von der einen
  // Liste in die andere schiebt, käme dort also grün durch. Der Fingerabdruck
  // ist aus dem EUDI-NACHWEIS gerechnet (dem Geheimnis, das Konto und
  // Nest-Tresor aufsperrt), und zwar als reines SHA-256 ohne Streckung — in
  // einer Datei, die durch fremde Hände geht, wäre er eine Probier-Auskunft
  // darauf. Darum wird die Entscheidung hier eigens festgenagelt.
  withDb((s) => s.prepare(`INSERT INTO device_suspension (target_device_id, issuer_device_id, action, issued_at, proof_fingerprint, signature, created_at)
                           VALUES (?, ?, 'suspend', ?, ?, 'sig-XYZ', ?)`)
    .run(zweitgeraet.id, ich.id, new Date().toISOString(), 'dd'.repeat(32), new Date().toISOString()));
  const mitStilllegung = await exportAccount(ich);
  const stillgelegt = mitStilllegung.json?.export?.daten?.geraete_stilllegungen ?? [];
  assertEq(stillgelegt.length, 1, '10a die eigene Stilllegung steht im Export');
  assertEq(stillgelegt[0]?.target_device_id, zweitgeraet.id, '10b und nennt das stillgelegte Gerät');
  assertEq('proof_fingerprint' in (stillgelegt[0] ?? {}), false, '10c ohne den Fingerabdruck des EUDI-Nachweises');
  assertEq(JSON.stringify(mitStilllegung.json).includes('dd'.repeat(32)), false, '10d und er steht auch sonst nirgends in der Antwort');

  // ── 11) Rücknahme-Auftrag: erreicht den, den er trifft — und nur den ─────
  // Punkt 1 sagt nur, dass `al_id_swap_orders` EINGEORDNET ist. Ob die Auswahl
  // dahinter den Richtigen trifft, sagt er nicht: ohne eine einzige Zeile in der
  // Tabelle bricht `holeZeilen` vorher ab (`if (!params.length) return []`), und
  // die Abfrage liefe nie. Genau deshalb steht hier ein eigener Fall — sonst
  // wäre eine kaputte Bedingung grün.
  //
  // Die Nummer wechselt in diesem Ablauf den Besitzer, und daran hängt alles:
  //   (a) OFFEN + heute seine  → er sieht den Auftrag, der ihm bevorsteht.
  //   (b) ERLEDIGT + ihn getroffen → er sieht ihn WEITER, obwohl die Nummer
  //       längst eine andere ist. Getragen wird das allein von `forced_word`
  //       auf seiner eigenen Zeile.
  //   (c) ERLEDIGT + er ist bloß der NÄCHSTE Träger → er sieht ihn NICHT. Eine
  //       zurückgenommene Nummer wird wieder frei; ohne den `done_at`-Riegel
  //       läse ein Fremder den Grund, aus dem sie jemand anderem genommen wurde.
  const meineAlId = withDb((s) => s
    .prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(ANKER)?.al_id);
  assertTrue(!!meineAlId, '11a (Aufbau) das Konto trägt wirklich eine AL-ID');

  withDb((s) => s.prepare(`INSERT INTO al_id_swap_orders (al_id, note, created_at, done_at) VALUES (?, ?, ?, NULL)`)
    .run(meineAlId, 'Ruecknahme-Grund-XYZ', new Date().toISOString()));
  const offen = (await exportAccount(ich)).json?.export?.daten?.al_id_ruecknahme ?? [];
  assertEq(offen.length, 1, '11b der offene Auftrag auf die eigene Nummer steht im Export');
  assertEq(offen[0]?.note, 'Ruecknahme-Grund-XYZ', '11c und nennt den Grund');

  // Jetzt der Tausch: Auftrag abgehakt, die Nummer am Anker ist eine neue, die
  // alte steht als `forced_word` da. Die GERÄTE-Zeilen bleiben mit Absicht auf
  // der alten Nummer stehen — so kann der Treffer nur noch über `forced_word`
  // kommen, und der Fall prüft wirklich diesen Weg statt zufällig den anderen.
  const NEUE_AL_ID = 'AL-99990001';
  withDb((s) => {
    s.prepare(`UPDATE al_id_swap_orders SET done_at = ? WHERE al_id = ?`).run(new Date().toISOString(), meineAlId);
    s.prepare(`UPDATE al_id_account_anchor SET al_id = ?, forced_word = ?, forced_kind = 'reserved', forced_at = ? WHERE eudi_hash = ?`)
      .run(NEUE_AL_ID, meineAlId, new Date().toISOString(), ANKER);
  });
  const nachTausch = (await exportAccount(ich)).json?.export?.daten?.al_id_ruecknahme ?? [];
  assertEq(nachTausch.length, 1, '11d nach dem Tausch steht er WEITER drin — ihn hat er getroffen');
  assertEq(nachTausch[0]?.note, 'Ruecknahme-Grund-XYZ', '11e mit demselben Grund');
  assertTrue(!!nachTausch[0]?.done_at, '11f und als erledigt gekennzeichnet');

  // (c) Der NÄCHSTE Träger. Er trägt die Nummer nur heute; getroffen hat der
  //     Auftrag jemand anderen. Gespielt wird das an genau dem Konto, das
  //     gerade eine frische Nummer bekommen hat: auf `NEUE_AL_ID` liegt jetzt
  //     ein ERLEDIGTER Auftrag, und `forced_word` nennt sie nicht — also
  //     dieselbe Lage wie beim Zweit-Träger einer wieder frei gewordenen
  //     Nummer. Ohne den `done_at`-Riegel läse er hier den Grund eines Fremden.
  withDb((s) => s.prepare(`INSERT INTO al_id_swap_orders (al_id, note, created_at, done_at) VALUES (?, ?, ?, ?)`)
    .run(NEUE_AL_ID, 'Fremder-Grund-XYZ', new Date().toISOString(), new Date().toISOString()));
  const beimNaechsten = await exportAccount(ich);
  const zeilenDanach = beimNaechsten.json?.export?.daten?.al_id_ruecknahme ?? [];
  assertEq(zeilenDanach.length, 1, '11g der erledigte Auftrag auf die HEUTIGE Nummer kommt NICHT dazu');
  assertEq(zeilenDanach[0]?.al_id, meineAlId, '11h drin steht weiter nur der, der ihn getroffen hat');
  assertEq(JSON.stringify(beimNaechsten.json).includes('Fremder-Grund-XYZ'), false,
    '11i und der fremde Grund steht auch sonst nirgends in seiner Auskunft');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
