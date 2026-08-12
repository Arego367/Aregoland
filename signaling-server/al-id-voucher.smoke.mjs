// Korrektheits-Regression Aufgabe 1042a — AL-ID-Gutschein einlösen.
//
// Wir geben jemandem einen Gutschein, er löst ihn in der App ein, und seine AL-ID
// ist danach genau die, die auf dem Gutschein steht. Das ist der EINZIGE Weg, auf
// dem eine ID aus dem Vorrat unter fünf Zeichen (1000) oder aus der reservierten
// Liste (1001a) zu einem Menschen kommt.
//
// Der Gutschein läuft durch dieselbe Funktion wie Wechsel und Wunsch
// (changeAlIdForAccount): Sperrfrist, Anker-Schwenk und das Nachziehen aller
// Konto-Geräte sind dasselbe, nur die Herkunft der Nummer ist verschieden.
//
// Geprüft:
//   1. Ohne/mit fremder Signatur, mit umgebogenem Zeitstempel und mit umgebogenem
//      Code abgelehnt — der Code ist mitsigniert.
//   2. Das Anlege-Skript (al-id-voucher.mjs): legt an, lehnt ein Schimpfwort ab,
//      lehnt eine schon vergebene AL-ID ab, lehnt einen zweiten offenen Gutschein
//      auf dieselbe ID ab; `list` und `remove` tun, was sie sagen.
//   3. Unbekannter Code → 404, und Unfug-Eingaben sehen genauso aus (wer rät,
//      erfährt nicht, ob er wenigstens die Form getroffen hat).
//   4. Erfolg: die Anzeige-Schreibweise bleibt (`AL-Arego`, nicht `AL-AREGO`),
//      alle Geräte des Kontos tragen die neue ID, der Anker ist geschwenkt, die
//      alte ID hängt nirgends mehr. Der Code darf beliebig getippt werden.
//   5. Der Gutschein sticht die reservierte Liste (`AREGO`) und die
//      Fünf-Zeichen-Grenze (Vorrat) — sonst käme beides nie zu jemandem.
//   6. Einmalig: derselbe Code ein zweites Mal → 409 voucher_used.
//   7. Der Gutschein sticht die 24-h-Sperrfrist; nach ihm läuft sie wieder an.
//   8. Der Gutschein sticht die FSK-18-Grenze: ein Kind darf einlösen — und sein
//      Verwalter erfährt davon (child_profile_self_edit mit der neuen AL-ID).
//   9. Die Schimpfwort-Liste sticht er NIE, auch nicht bei einem Gutschein, der
//      vor dem Wachsen der Liste angelegt wurde. Der bleibt dabei unverbraucht.
//  9b. Die eine Ausnahme davon ist ein FREIBRIEF (1099c) an genau dieser Nummer:
//      ein offiziell eingetragener Name lässt sich anlegen und einlösen. Nur die
//      eine Nummer, nicht das Muster — und als Wunsch bleibt sie gesperrt.
//  10. Inzwischen vergeben → 409 taken.
//  11. Speicher-Gerät (Nest) und Gerät ohne AL-ID können nichts einlösen — der
//      Gutschein ist kein zweiter Vergabe-Weg.
//  12. Fehlversuche sind gedeckelt (Bremse gegen Durchprobieren).
//  13. Eine versprochene AL-ID gilt als belegt: kein Wunsch kommt an sie heran und
//      der Zähler geht um sie herum — der eigene Gutschein steht dem Beschenkten
//      dabei aber nicht im Weg.
//
// Lauf: node signaling-server/al-id-voucher.smoke.mjs

import { spawn, spawnSync } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signAlIdVoucher, signAlIdChange, signAlIdWish,
  signChildLink, signWsAuth, signWhoamiQuery,
} from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-al-id-voucher-smoke.db';
// Eigener, mit keinem anderen Smoke geteilter Port (Gate-Wache in
// tests/core-flows-gate.sh). Teilen sich zwei Smokes einen Port, stirbt der
// spätere zufällig an EADDRINUSE.
const TEST_PORT = '30896';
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
let childExit = null;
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
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoamiAlId(identity) {
  const q = await signWhoamiQuery(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}${q}`);
  return (await r.json().catch(() => null))?.al_id ?? null;
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
function setFsk(deviceId, stufe) {
  withDb((s) => s.prepare(
    `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET fsk_stufe = excluded.fsk_stufe`
  ).run(deviceId, stufe, new Date().toISOString()));
}
// Sperrfrist zurückdrehen, damit der nächste Wechsel wieder darf.
function sperrfristAufheben(eudiHash, deviceId) {
  const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  withDb((s) => {
    s.prepare(`UPDATE al_id_account_anchor SET changed_at = ? WHERE eudi_hash = ?`).run(longAgo, eudiHash);
    s.prepare(`UPDATE al_id_registry SET changed_at = ? WHERE device_id = ?`).run(longAgo, deviceId);
  });
}
// Ruft das Anlege-Skript genauso auf, wie Aras es auf dem Server aufruft. Damit
// prüft der Smoke den echten Weg zum Gutschein mit, nicht nur ein INSERT von Hand.
function voucherTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-voucher.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
// 1099c: dasselbe für das Freibrief-Werkzeug — der Weg, auf dem ein offiziell
// eingetragener Name überhaupt einen Gutschein bekommen kann.
function freibriefTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-exemption.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
// Zieht den gedruckten Code aus der Ausgabe von `create`.
function codeAus(ausgabe) {
  return ausgabe.match(/Code:\s+([0-9A-Z-]+)/)?.[1] ?? '';
}
// Ein per WS angemeldetes Gerät, das alle Nachrichten mitschreibt (Muster aus
// guardian-multidevice.smoke.mjs). Nötig, um zu belegen, dass der Verwalter die
// Nachricht wirklich bekommt.
class Device {
  constructor(ident) { this.ident = ident; this.id = ident.id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    const auth = await signWsAuth(this.ident);
    this.ws.send(JSON.stringify({
      type: 'auth', deviceId: this.id, publicKeyJwk: this.ident.jwk, fsk_stufe: fsk, ...auth,
    }));
    await new Promise((r) => setTimeout(r, 250));
    return this;
  }
  disconnect() { try { this.ws?.close(); } catch {} this.ws = null; }
  async waitFor(pred, ms = 1500) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const hit = this.events.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 30));
    }
    return null;
  }
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const EUDI = 'eudi-hash-1042a-gutschein';

  // Zwei Geräte an EINEM Konto — damit prüfbar ist, dass die eingelöste AL-ID auf
  // ALLEN Geräten des Menschen landet.
  const a = await makeIdentity();
  const b = await makeIdentity();
  const startAlId = (await post('/identity/link', await signIdentityLink(a, EUDI, { device_name: 'Handy A' }))).json?.al_id;
  assertEq(typeof startAlId === 'string' && startAlId.startsWith('AL-'), true, `0 Konto hat eine AL-ID (${startAlId})`);
  assertEq((await post('/identity/link', await signIdentityLink(b, EUDI, { device_name: 'Tablet B' }))).json?.al_id,
    startAlId, '0 zweites Gerät trägt dieselbe');
  setFsk(a.id, 18);
  setFsk(b.id, 18);

  // ── 1) Ohne Nachweis geht nichts, und der Code ist mitsigniert. ───────────
  assertEq((await post('/identity/redeem-al-id-voucher', { device_id: a.id, code: 'ABCD-EFGH-JKMN' })).status, 400,
    '1 Einlösen ohne Signatur abgelehnt');
  const fremd = await makeIdentity();
  const gefaelscht = await signAlIdVoucher(fremd, 'ABCD-EFGH-JKMN');
  gefaelscht.device_id = a.id; // fremd signiert, auf A umgebogen
  assertEq((await post('/identity/redeem-al-id-voucher', gefaelscht)).status, 403, '1 fremde Signatur abgelehnt');
  assertEq((await post('/identity/redeem-al-id-voucher',
    await signAlIdVoucher(a, 'ABCD-EFGH-JKMN', { signedTimestamp: new Date(Date.now() - 1000).toISOString() }))).status, 403,
    '1 umgebogener Zeitstempel abgelehnt');
  // Der entscheidende Fall: signiert wurde Code A, gesendet Code B. Ohne
  // mitsignierten Code ließe sich ein abgefangener Aufruf auf einen fremden
  // Gutschein umbiegen.
  assertEq((await post('/identity/redeem-al-id-voucher',
    await signAlIdVoucher(a, 'PQRS-TVWX-YZ01', { signedCode: 'ABCD-EFGH-JKMN' }))).status, 403,
    '1 umgebogener Code abgelehnt (der Code ist mitsigniert)');
  assertEq(await whoamiAlId(a), startAlId, '1 AL-ID nach den abgelehnten Versuchen unverändert');

  // ── 2) Das Anlege-Skript. ────────────────────────────────────────────────
  const angelegt = voucherTool('create', 'AL-Arego');
  assertEq(angelegt.code, 0, '2 Gutschein für AL-Arego angelegt');
  const CODE_AREGO = codeAus(angelegt.out);
  assertEq(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(CODE_AREGO), true, `2 Code in Druckform (${CODE_AREGO})`);
  assertEq(angelegt.out.includes('AL-Arego'), true, '2 Ausgabe nennt die Anzeige-Schreibweise');
  // Kein Wort über Geld — weder Preis noch „geschenkt" noch „kostenlos" (P8).
  assertEq(/preis|kostet|euro|€|geschenkt|kostenlos|gratis/i.test(angelegt.out), false,
    '2 kein Wort über Geld in der Ausgabe');
  // Liste 1 gilt auch für uns.
  assertEq(voucherTool('create', 'ARSCHLOCH').code, 1, '2 Schimpfwort-AL-ID abgelehnt');
  assertEq(voucherTool('create', 'AL-Arego').code, 1, '2 zweiter offener Gutschein auf dieselbe ID abgelehnt');
  assertEq(voucherTool('create', startAlId).code, 1, '2 schon vergebene AL-ID abgelehnt');
  assertEq(voucherTool('create', 'MEIN-ID').code, 1, '2 unmögliche AL-ID abgelehnt');
  assertEq(voucherTool('list').out.includes(CODE_AREGO), true, '2 list zeigt den offenen Gutschein');
  // Und die Datenbank hält es auch dann, wenn jemand am Skript vorbei schreibt:
  // zwei offene Gutscheine auf dieselbe AL-ID wären beide wertlos, weil einlösbar
  // nur einer ist. Auch die andere Schreibweise fällt darunter (0 wie O).
  let doppeltGing = true;
  try {
    withDb((s) => s.prepare(
      `INSERT INTO al_id_vouchers (code, al_id, created_at, redeemed_at) VALUES (?, ?, ?, NULL)`
    ).run('DUPPELTDUPPEL', 'AL-AREG0', new Date().toISOString()));
  } catch { doppeltGing = false; }
  assertEq(doppeltGing, false, '2 ein zweiter offener Gutschein auf dieselbe ID prallt an der Datenbank ab');
  // remove: anlegen, wieder löschen, danach ist der Code nichts mehr wert.
  const wegwerf = voucherTool('create', 'AL-Wegwerf');
  const CODE_WEGWERF = codeAus(wegwerf.out);
  assertEq(voucherTool('remove', CODE_WEGWERF).code, 0, '2 remove löscht einen offenen Gutschein');
  assertEq(voucherTool('remove', CODE_WEGWERF).code, 1, '2 und danach gibt es ihn nicht mehr');

  // ── 3) Unbekannter Code — Unfug sieht genauso aus. ───────────────────────
  for (const [eingabe, was] of [
    ['ABCD-EFGH-JKMN', 'nicht vergebener Code'],
    ['x', 'ein Zeichen'],
    ['!!!', 'nur Zeichensalat'],
    ['A'.repeat(200), 'absurd lang'],
  ]) {
    const r = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(a, eingabe));
    assertEq(r.status, 404, `3 „${was}" abgelehnt`);
    assertEq(r.json?.error, 'unknown_voucher', `3 „${was}" mit demselben Grund`);
  }

  // ── 4/5) Erfolg — reservierte Liste und Vorrat gestochen. ────────────────
  // `AREGO` steht auf der reservierten Liste (1001a): frei aussuchen kann es
  // niemand. Genau dafür ist die Liste da — nicht wählbar, aber von uns vergebbar.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'Arego'))).json?.error, 'blocked',
    '5 aussuchen lässt sich AREGO nicht (reservierte Liste)');
  // Getippt wird, wie es dem Menschen einfällt: klein, ohne Striche, mit Leerzeichen.
  const wieGetippt = CODE_AREGO.toLowerCase().replace(/-/g, ' ');
  const eingeloest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(a, wieGetippt));
  assertEq(eingeloest.status, 200, '4 Gutschein eingelöst (Code klein und ohne Striche getippt)');
  assertEq(eingeloest.json?.al_id, 'AL-Arego', '4 die Anzeige-Schreibweise bleibt stehen');
  assertEq(await whoamiAlId(a), 'AL-Arego', '4 /whoami des einlösenden Geräts liefert sie');
  assertEq(await whoamiAlId(b), 'AL-Arego', '4 Geschwister-Gerät B trägt dieselbe');
  withDb((s) => {
    assertEq(s.prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.al_id, 'AL-Arego',
      '4 Anker auf die Gutschein-AL-ID geschwenkt');
    assertEq(s.prepare(`SELECT COUNT(*) AS n FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.n, 1,
      '4 weiterhin genau EINE Anker-Zeile (keine Historie)');
    assertEq(s.prepare(
      `SELECT COUNT(*) AS n FROM al_id_registry reg
         JOIN eudi_identity_link eil ON eil.device_id = reg.device_id
        WHERE eil.eudi_hash = ? AND reg.al_id = ?`).get(EUDI, startAlId)?.n, 0,
      '4 die alte AL-ID hängt an keinem Konto-Gerät mehr');
    assertEq(s.prepare(`SELECT redeemed_at IS NOT NULL AS weg FROM al_id_vouchers WHERE al_id = 'AL-Arego'`).get()?.weg, 1,
      '4 der Gutschein ist verbraucht');
  });

  // ── 6) Einmalig. ─────────────────────────────────────────────────────────
  const zweitesMal = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(b, CODE_AREGO));
  assertEq(zweitesMal.status, 409, '6 derselbe Code ein zweites Mal abgelehnt');
  assertEq(zweitesMal.json?.error, 'voucher_used', '6 mit klarem Grund');
  assertEq(await whoamiAlId(b), 'AL-Arego', '6 und ändert nichts');

  // ── 7) Die 24-h-Sperrfrist ist gestochen. ────────────────────────────────
  // Die Frist läuft gerade (der Einlöse-Vorgang eben hat sie gesetzt) — ein
  // Wechsel wäre jetzt gesperrt, ein Gutschein nicht.
  assertEq((await post('/identity/change-al-id', await signAlIdChange(a))).status, 429,
    '7 ein Wechsel wäre jetzt gesperrt');
  const CODE_KURZ = codeAus(voucherTool('create', 'AL-X7').out);
  const trotzFrist = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(a, CODE_KURZ));
  assertEq(trotzFrist.status, 200, '7 der Gutschein geht trotzdem — er sticht die Sperrfrist');
  assertEq(trotzFrist.json?.al_id, 'AL-X7', '5 und bringt eine AL-ID aus dem Vorrat unter fünf Zeichen');
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'ZWEITER'))).status, 429,
    '7 danach läuft die Frist wieder — eingelöst IST gewechselt');

  // ── 8) FSK gestochen, und der Verwalter erfährt davon. ───────────────────
  const verwalter = await makeIdentity();
  const kind = await makeIdentity();
  const devV = await new Device(verwalter).connect(18);
  const devK = await new Device(kind).connect(6);
  assertEq((await post('/child-link', await signChildLink(kind, verwalter.id))).status, 200,
    '8 Kind-Konto mit Verwalter verknüpft');
  setFsk(kind.id, 6);
  const CODE_KIND = codeAus(voucherTool('create', 'AL-Sonne').out);
  // Gegenprobe: aussuchen darf ein Kind sich nichts.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(kind, 'SONNENSCHEIN'))).json?.error, 'not_adult',
    '8 aussuchen darf sich ein Kind nichts');
  const kindLoest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(kind, CODE_KIND));
  assertEq(kindLoest.status, 200, '8 einlösen darf es — der Gutschein sticht die FSK-18-Grenze');
  assertEq(kindLoest.json?.al_id, 'AL-Sonne', '8 mit der ID vom Gutschein');
  const meldung = await devV.waitFor((e) => e.type === 'child_profile_self_edit' && e.child_id === kind.id);
  assertEq(meldung !== null, true, '8 der Verwalter bekommt die Meldung');
  assertEq(meldung?.profile?.alId, 'AL-Sonne', '8 und darin die neue AL-ID des Kindes');
  devV.disconnect();
  devK.disconnect();

  // ── 9) Die Schimpfwort-Liste sticht der Gutschein NIE. ───────────────────
  // Ein Gutschein, der vor dem Wachsen der Wortliste angelegt wurde — deshalb hier
  // direkt in die Tabelle geschrieben, am Skript vorbei. Er darf nicht durch.
  withDb((s) => s.prepare(
    `INSERT INTO al_id_vouchers (code, al_id, created_at, redeemed_at) VALUES (?, ?, ?, NULL)`
  ).run('ZZZZYYYYXXXX', 'AL-Arschloch', new Date().toISOString()));
  const boese = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(b, 'ZZZZYYYYXXXX'));
  assertEq(boese.status, 400, '9 Gutschein auf ein Schimpfwort abgelehnt');
  assertEq(boese.json?.error, 'blocked', '9 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT redeemed_at FROM al_id_vouchers WHERE code = 'ZZZZYYYYXXXX'`).get()?.redeemed_at, null,
    '9 und bleibt dabei unverbraucht (kein stiller Verlust)'));

  // ── 9b) Die eine Ausnahme: ein FREIBRIEF an genau dieser Nummer (1099c). ──
  // Aras' Auflage (1099b): einen offiziell eingetragenen Namen dürfen wir nicht
  // rausnehmen, nur weil er in einem anderen Land ein Schimpfwort bedeutet. Der
  // Gutschein ist der Weg „von Hand", auf dem so ein Name zu seinem Träger kommt.
  const FREIBRIEF_ID = 'AL-Pissarro';
  assertEq(voucherTool('create', FREIBRIEF_ID).code, 1, '9b ohne Freibrief lehnt das Skript ab');
  assertEq(freibriefTool('create', FREIBRIEF_ID, 'eingetragene Firma, Registerauszug lag vor').code, 0,
    '9b Freibrief eingetragen');
  // Er gilt genau DIESER Nummer, nicht dem Muster — sonst wäre er eine Lücke in
  // Liste 1 statt einer Ausnahme für einen Träger.
  assertEq(voucherTool('create', 'AL-Pissarro2').code, 1, '9b der Freibrief gilt nur der einen Nummer');
  // Und frei aussuchen kann sie trotzdem niemand: sonst schnappte sich den Namen,
  // wer zuerst tippt, statt dem, der ihn nachgewiesen hat.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(b, 'Pissarro'))).json?.error, 'blocked',
    '9b als Wunsch bleibt sie gesperrt');
  const CODE_FREIBRIEF = codeAus(voucherTool('create', FREIBRIEF_ID).out);
  assertEq(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(CODE_FREIBRIEF), true, '9b mit Freibrief legt das Skript den Gutschein an');
  const p = await makeIdentity();
  await post('/identity/link', await signIdentityLink(p, 'eudi-hash-1099c-freibrief', { device_name: 'Handy P' }));
  setFsk(p.id, 18);
  const freibriefEingeloest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(p, CODE_FREIBRIEF));
  assertEq(freibriefEingeloest.status, 200, '9b der Gutschein lässt sich auch einlösen');
  assertEq(await whoamiAlId(p), FREIBRIEF_ID, '9b und die AL-ID ist genau die eingetragene');

  // ── 10) Inzwischen vergeben. ─────────────────────────────────────────────
  const CODE_BESETZT = codeAus(voucherTool('create', 'AL-Zuspaet').out);
  withDb((s) => s.prepare(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'person', 0, ?)`
  ).run('fremder-besitzer', 'AL-ZUSPAET', new Date().toISOString()));
  const zuSpaet = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(b, CODE_BESETZT));
  assertEq(zuSpaet.status, 409, '10 AL-ID inzwischen vergeben → abgelehnt');
  assertEq(zuSpaet.json?.error, 'taken', '10 mit klarem Grund');

  // ── 11) Kein zweiter Vergabe-Weg. ────────────────────────────────────────
  const CODE_OFFEN = codeAus(voucherTool('create', 'AL-Frei').out);
  const fremdling = await makeIdentity();
  setFsk(fremdling.id, 18);
  const ohneAlId = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(fremdling, CODE_OFFEN));
  assertEq(ohneAlId.status, 404, '11 Gerät ohne AL-ID kann nichts einlösen');
  assertEq(ohneAlId.json?.error, 'no_al_id', '11 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(fremdling.id), undefined,
    '11 und bekommt dabei auch keine angelegt'));
  const nest = await makeIdentity();
  await post('/identity/link', await signIdentityLink(nest, EUDI, { role: 'storage', device_name: 'Nest' }));
  const nestRes = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(nest, CODE_OFFEN));
  assertEq(nestRes.status, 403, '11 Speicher-Gerät kann nichts einlösen');
  assertEq(nestRes.json?.error, 'storage_device', '11 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT redeemed_at FROM al_id_vouchers WHERE al_id = 'AL-Frei'`).get()?.redeemed_at, null,
    '11 der Gutschein bleibt bei alldem unverbraucht'));

  // ── 12) Fehlversuche sind gedeckelt. ─────────────────────────────────────
  // Der eigentliche Schutz gegen Durchprobieren ist die Code-Länge (60 Bit); die
  // Bremse deckelt nur die Rate. Ein frisches Konto darf zehn Mal danebengreifen.
  const rater = await makeIdentity();
  await post('/identity/link', await signIdentityLink(rater, 'eudi-hash-1042a-rater', { device_name: 'Rater' }));
  let letzterStatus = 0;
  for (let i = 0; i < 11; i++) {
    letzterStatus = (await post('/identity/redeem-al-id-voucher',
      await signAlIdVoucher(rater, `RATE${String(i).padStart(2, '0')}VERSUCH`))).status;
  }
  assertEq(letzterStatus, 429, '12 nach zehn Fehlversuchen gebremst');
  // Ein geglücktes Einlösen belastet das Kontingent nicht — sonst zählte ein
  // Mensch, der seinen Gutschein im ersten Anlauf einlöst, dagegen an.
  const brav = await makeIdentity();
  await post('/identity/link', await signIdentityLink(brav, 'eudi-hash-1042a-brav', { device_name: 'Brav' }));
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(brav, CODE_OFFEN))).status, 200,
    '12 wer gleich richtig liegt, wird nicht gebremst');
  sperrfristAufheben('eudi-hash-1042a-brav', brav.id);
  const CODE_NOCHMAL = codeAus(voucherTool('create', 'AL-Nochmal').out);
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(brav, CODE_NOCHMAL))).status, 200,
    '12 und darf direkt danach den nächsten einlösen');

  // ── 13) Eine versprochene AL-ID ist belegt. ─────────────────────────────
  // Solange ein Gutschein offen ist, gehört seine AL-ID schon jemandem — dem, der
  // den Zettel in der Hand hält. Käme jemand anderes ihr zuvor, wäre der Gutschein
  // nur noch Papier, und das erführe der Beschenkte erst beim Einlösen.
  const CODE_VERSPROCHEN = codeAus(voucherTool('create', 'AL-Versprochen').out);
  const dazwischen = await makeIdentity();
  await post('/identity/link', await signIdentityLink(dazwischen, 'eudi-hash-1042a-dazwischen', { device_name: 'Dazwischen' }));
  setFsk(dazwischen.id, 18);
  const geklaut = await post('/identity/wish-al-id', await signAlIdWish(dazwischen, 'Versprochen'));
  assertEq(geklaut.status, 409, '13 versprochene AL-ID lässt sich nicht wegwünschen');
  assertEq(geklaut.json?.error, 'taken', '13 mit klarem Grund');
  // Der eigene Gutschein steht dem Beschenkten dabei NICHT im Weg.
  const spaeter = await makeIdentity();
  await post('/identity/link', await signIdentityLink(spaeter, 'eudi-hash-1042a-spaeter', { device_name: 'Spaeter' }));
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(spaeter, CODE_VERSPROCHEN))).json?.al_id,
    'AL-Versprochen', '13 der Beschenkte bekommt sie trotzdem');
  // Und der Zähler geht um eine versprochene Nummer herum — sonst gäbe er sie an
  // den Nächstbesten aus, während der Zettel schon unterwegs ist.
  const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const crockfordSeq = (s) => [...s].reduce((n, c) => n * 32 + CROCKFORD.indexOf(c), 0);
  const crockford = (n) => { let out = ''; while (n > 0) { out = CROCKFORD[n % 32] + out; n = Math.floor(n / 32); } return out || '0'; };
  voucherTool('create', 'AL-HKPQR');
  withDb((s) => s.prepare(
    `INSERT INTO al_id_counters (kind, next_seq) VALUES ('person', ?)
       ON CONFLICT(kind) DO UPDATE SET next_seq = excluded.next_seq`).run(crockfordSeq('HKPQR')));
  const naechster = await makeIdentity();
  const gezogen = (await post('/identity/link',
    await signIdentityLink(naechster, 'eudi-hash-1042a-zaehler', { device_name: 'Handy Z' }))).json?.al_id;
  assertEq(gezogen, 'AL-' + crockford(crockfordSeq('HKPQR') + 1), '13 der Zähler überspringt die versprochene AL-ID');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
