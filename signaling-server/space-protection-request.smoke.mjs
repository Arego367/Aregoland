// Smoke-Test für Aufgabe 1103a — Schutz-Schalter-Antrag (Card 6.49).
//
// Warum es diesen Test gibt: Der Weg „Antrag absenden → Forgejo-Issue →
// KZ-Aufgabe" hat nie getragen und ist monatelang niemandem aufgefallen. Die
// App rief die Forgejo-API direkt aus dem Browser, mit einem Token, das es nie
// gab; der Fehler war unsichtbar, weil sie „Antrag gesendet" meldete,
// unabhängig davon, was zurückkam. Ein stiller Ausfall dieser Kette darf sich
// nicht wiederholen — deshalb prüft dieser Test den Endpunkt beim Bau mit.
//
// Der Server läuft hier BEWUSST ohne Forgejo-Token (leer erzwungen): so wird
// nie ein echtes Issue angelegt, und der Test bleibt netzfrei. Ein gültiger
// Antrag muss dann genau bis zum Token-Check kommen (503) — das beweist, dass
// die Prüfungen davor ihn durchlassen.
//
// Geprüft wird:
//   1. Leerer Body → 400 missing_fields.
//   2. Unbekannter Schalter → 400 invalid_field.
//   3. `__proto__` als Schalter → 400 invalid_field (kein Prototyp-Treffer).
//   4. Nicht erlaubter Zielwert je Schalter → 400 invalid_field.
//   5. Kaputte E-Mail → 400 invalid_email.
//   6. Gültiger Antrag ohne Token → 503 forgejo_token_missing (nichts gesendet).
//   7. Pro-IP-Bremse greift (429), auch für fehlgeschlagene Versuche.
//
// Lauf: node signaling-server/space-protection-request.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-protection-request-smoke.db';
// Eigener Horch-Port im Signaling-Bereich (30717–30974); der erste Versuch lag
// außerhalb des Bereichs UND war schon von space-al-id-backfill.smoke.mjs
// belegt — Phase 1b des Gates hat das zu Recht rot gemeldet.
//
// Zwei Fallen beim Aussuchen eines freien Ports: Erstens setzen nicht alle
// Smokes ihn über `TEST_PORT` — wer nur danach greppt, übersieht die Hälfte;
// die Wache im Gate greppt jede Zuweisung an einen Namen, der auf „port"
// endet. Zweitens greppt sie den reinen Text, also zählt auch eine Zahl im
// Kommentar als Belegung — eine alte Portnummer darf hier nicht mehr als
// Zuweisung dastehen.
const TEST_PORT = '30965';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  // FORGEJO_SUPPORT_BOT_TOKEN hart auf leer: der Test darf NIE ein echtes Issue
  // anlegen, auch nicht wenn die Bau-Umgebung ein Token gesetzt hat.
  env: {
    ...process.env,
    DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    FORGEJO_SUPPORT_BOT_TOKEN: '',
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
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function submit(body) {
  const r = await fetch(`${BASE}/space-protection-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// Vollständiger, gültiger Antrag — einzelne Felder werden je Fall überschrieben.
const valid = {
  space_id: 'space-smoke-1103',
  gruender_id: 'AL-SMOKE1103',
  field: 'fsk',
  target_value: '6',
  institution: 'Beispiel-Träger e.V.',
  email: 'kontakt@beispiel-traeger.de',
  justification: 'Betreute Gruppe, Kinder ab 6.',
};

let failed = false;
let requests = 0; // zählt gegen die Pro-IP-Bremse (20/Minute)
const send = async (body) => { requests++; return submit(body); };

try {
  await waitForReady();
  console.log('server ready');

  // ── 1. Pflichtfelder ──────────────────────────────────────────────────────
  const leer = await send({});
  assert(leer.status === 400 && leer.json?.error === 'missing_fields', '1 leerer Body → 400 missing_fields');

  const ohneBegruendung = await send({ ...valid, justification: '' });
  assert(ohneBegruendung.status === 400 && ohneBegruendung.json?.error === 'missing_fields',
    '1b fehlende Begründung → 400 missing_fields');

  // ── 2./3. Schalter-Allowlist ──────────────────────────────────────────────
  const fremderSchalter = await send({ ...valid, field: 'publicVisibility' });
  assert(fremderSchalter.status === 400 && fremderSchalter.json?.error === 'invalid_field',
    '2 unbekannter Schalter → 400 invalid_field');

  // Prototyp-Falle: `PROTECTION_FIELD_TARGETS['__proto__']` liefert ohne
  // hasOwnProperty-Prüfung ein Objekt statt undefined.
  for (const key of ['__proto__', 'constructor', 'toString']) {
    const proto = await send({ ...valid, field: key });
    assert(proto.status === 400 && proto.json?.error === 'invalid_field',
      `3 Schalter "${key}" → 400 invalid_field (kein Prototyp-Treffer)`);
  }

  // ── 4. Zielwert-Allowlist je Schalter ─────────────────────────────────────
  for (const bad of ['0', '18', 'off', '6; rm -rf /', '']) {
    const r = await send({ ...valid, field: 'fsk', target_value: bad });
    const erwartet = bad === '' ? 'missing_fields' : 'invalid_field';
    assert(r.status === 400 && r.json?.error === erwartet,
      `4 fsk mit Zielwert "${bad}" → 400 ${erwartet}`);
  }
  const featureMitStufe = await send({ ...valid, field: 'featureFsk', target_value: '6' });
  assert(featureMitStufe.status === 400 && featureMitStufe.json?.error === 'invalid_field',
    '4b featureFsk mit FSK-Zielwert → 400 invalid_field');

  // ── 5. E-Mail-Format ──────────────────────────────────────────────────────
  for (const bad of ['keine-mail', 'a@b', 'a@b.d e']) {
    const r = await send({ ...valid, email: bad });
    assert(r.status === 400 && r.json?.error === 'invalid_email', `5 E-Mail "${bad}" → 400 invalid_email`);
  }

  // ── 6. Gültiger Antrag kommt bis zum Token-Check ──────────────────────────
  // Beweist: alle Prüfungen davor lassen einen echten Antrag durch. Mit Token
  // stünde hier das Anlegen des Issues.
  const gueltig = await send(valid);
  assert(gueltig.status === 503 && gueltig.json?.error === 'forgejo_token_missing',
    '6 gültiger Antrag ohne Token → 503 forgejo_token_missing');
  const gueltigFeature = await send({ ...valid, field: 'featureFsk', target_value: 'off' });
  assert(gueltigFeature.status === 503 && gueltigFeature.json?.error === 'forgejo_token_missing',
    '6b featureFsk/off ist ein gültiger Antrag');

  // ── 7. Pro-IP-Bremse ──────────────────────────────────────────────────────
  // Sie zählt JEDEN Versuch, auch die abgelehnten oben — sonst könnte man mit
  // absichtlich kaputten Anträgen beliebig oft anklopfen.
  assert(requests < 20, `7 Vorbedingung: bis hier ${requests} Versuche (< 20)`);
  let limited = null;
  for (let i = requests; i < 40 && limited === null; i++) {
    const r = await send(valid);
    if (r.status === 429) limited = { at: requests, json: r.json };
  }
  assert(limited !== null, '7 Pro-IP-Bremse greift');
  assert(limited.json?.error === 'rate_limited', '7b Bremse meldet rate_limited');
  assert(limited.at <= 21, `7c Bremse greift beim 21. Versuch (hier: ${limited.at})`);

  console.log('\nALLE CHECKS BESTANDEN ✓');
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.message || err));
  console.error('--- Server-Ausgabe ---');
  for (const [, line] of childOutput) process.stderr.write(line);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
