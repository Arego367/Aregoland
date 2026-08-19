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
//   0. 1206: Der Gründer-Nachweis, und dass er VOR allem steht, was über das
//      HAUS entscheidet. Ohne Signatur, mit fremdem Schlüssel, mit fremder
//      Kennung oder mit altem Zeitstempel kommt nichts durch — und ein
//      Fremder bekommt für JEDEN Zielwert dieselbe Antwort, auch für einen
//      erfundenen. Die Absage darf nichts über das Haus verraten (**R4**).
//   1. Leerer Body → 400 missing_fields.
//   2. Unbekannter Schalter → 400 invalid_field.
//   3. `__proto__` als Schalter → 400 invalid_field (kein Prototyp-Treffer).
//   4. Nicht erlaubter Zielwert je Schalter → 400 invalid_field.
//   4c. 1156: Der FSK-Zielwert ist eine MENGE („0,6,12"), kanonisch geschrieben.
//       FSK 0 ist beantragbar (der Auslöser des Modells), eine nicht-kanonische
//       Schreibweise nicht. Die Obergrenze je Haus steht in
//       `fsk-space-floor.smoke.mjs` — dort gibt es Gründungs-Stufen.
//   5. Kaputte E-Mail → 400 invalid_email.
//   6. Gültiger Antrag ohne Token → 503 forgejo_token_missing (nichts gesendet).
//   7. Pro-IP-Bremse greift (429), auch für fehlgeschlagene Versuche.
//
// Lauf: node signaling-server/space-protection-request.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';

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

// 1206: Der Antrag ist gründer-signiert — es braucht also echte Identitäten.
// Sie entstehen VOR dem Server-Start: ihre IDs sind Fingerabdrücke frisch
// erzeugter Schlüssel und müssen in die Hand-Freischalt-Liste, die der Server
// beim Start einliest (Muster aus `fsk-space-floor.smoke.mjs`).
//   `gruender` — gründet das Haus dieses Tests.
//   `fremd`    — besitzt einen gültigen Schlüssel, aber nicht dieses Haus. Er
//                ist der Angreifer aus 1206: wer eine Haus-ID kennt, soll aus
//                der Antwort nichts über den Gründer lernen.
const gruender = await makeIdentity();
const fremd = await makeIdentity();
const SPACE = 'space-smoke-1103';

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  // FORGEJO_SUPPORT_BOT_TOKEN hart auf leer: der Test darf NIE ein echtes Issue
  // anlegen, auch nicht wenn die Bau-Umgebung ein Token gesetzt hat.
  env: {
    ...process.env,
    DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    FORGEJO_SUPPORT_BOT_TOKEN: '',
    // Beide brauchen mindestens FSK 12, um überhaupt ankern zu dürfen
    // (`space:create`) — sonst gäbe es kein Haus, dessen Gründer man ist.
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [gruender.id]: 18, [fremd.id]: 18 }),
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
// 1206: Der kanonische Signier-String des Antrags — Spiegel von
// `submitSpaceProtectionRequest` (`spaces-api.ts`) und des Endpunkts.
async function unterschreibe(body, identity, { alter = 0 } = {}) {
  const timestamp = Date.now() - alter;
  const canonical = `space-protection-request|${body.space_id}|${body.gruender_id}|${timestamp}`;
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(canonical),
  );
  return {
    ...body,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    gruender_public_key_jwk: identity.jwk,
  };
}
// `als` sagt, WER unterschreibt; `signieren: false` schickt roh (Alt-Client).
async function submit(body, ip, { signieren = true, als = gruender, alter = 0 } = {}) {
  const payload = signieren ? await unterschreibe(body, als, { alter }) : body;
  const r = await fetch(`${BASE}/space-protection-request`, {
    method: 'POST',
    // 1156: Wer die Pro-IP-Bremse NICHT messen will, schickt eine eigene
    // Absender-IP mit — sonst verbraucht jede zusätzliche Prüfung ein Stück des
    // 20er-Kontingents, und der Bremsen-Test unten misst am Ende sich selbst.
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: JSON.stringify(payload),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// Der Gründer-Anker (`POST /spaces/:id/subscription`) ist die Stelle, an der der
// Server überhaupt erst erfährt, wem ein Haus gehört — ohne ihn ist niemand
// Gründer, und der Antrag fällt fail-closed durch (1206).
async function ankern(identity, spaceId) {
  const timestamp = Date.now();
  const canonical = `space-sub-init|${spaceId}|${identity.id}|${timestamp}`;
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(canonical),
  );
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gruender_id: identity.id, signature: Buffer.from(sig).toString('base64'),
      timestamp, gruender_public_key_jwk: identity.jwk,
    }),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// Vollständiger, gültiger Antrag — einzelne Felder werden je Fall überschrieben.
const valid = {
  space_id: SPACE,
  gruender_id: gruender.id,
  field: 'fsk',
  target_value: '6',
  institution: 'Beispiel-Träger e.V.',
  email: 'kontakt@beispiel-traeger.de',
  justification: 'Betreute Gruppe, Kinder ab 6.',
};

let failed = false;
let requests = 0; // zählt gegen die Pro-IP-Bremse (20/Minute)
const send = async (body, opts) => { requests++; return submit(body, undefined, opts); };
const sockets = [];

try {
  await waitForReady();
  console.log('server ready');

  // 374: signierte Schreib-Anfragen prüft der Server gegen den live im WS-Login
  // bewiesenen Schlüssel → beide Identitäten online bringen und die Sockets bis
  // zum Ende offen halten. Der WS-Login ist zugleich die Stelle, an der die
  // Hand-Freischaltung (`AREGOLAND_ACCOUNT_FSK`) in der Datenbank landet — ohne
  // sie stünde der Anker gleich unten auf FSK 0 und wiese ab.
  sockets.push(await online(TEST_PORT, gruender));
  sockets.push(await online(TEST_PORT, fremd));

  // Erst mit dem Anker weiß der Server, wem dieses Haus gehört.
  const anker = await ankern(gruender, SPACE);
  assert(anker.status === 200, `0 Gründer-Anker steht (${anker.status})`);

  // ── 0. Gründer-Nachweis (1206) ────────────────────────────────────────────
  //
  // Bis 1206 war `gruender_id` eine blanke Behauptung. Zusammen mit der
  // Obergrenze aus 1156 („angenommen/abgewiesen" je Zielwert) wurde daraus
  // eine Alters-Auskunft über den Gründer eines fremden Hauses (**R4**).
  const ohneSignatur = await submit(valid, '203.0.113.40', { signieren: false });
  assert(ohneSignatur.status === 401 && ohneSignatur.json?.error === 'signature_required',
    '0a sonst gültiger Antrag ohne Signatur → 401 signature_required');

  // Ein Fremder mit eigenem, echtem Schlüssel: der Nachweis trägt, die
  // Zugehörigkeit zum Haus nicht.
  const fremderAmHaus = await submit(
    { ...valid, gruender_id: fremd.id }, '203.0.113.41', { als: fremd });
  assert(fremderAmHaus.status === 403 && fremderAmHaus.json?.error === 'not_space_founder',
    '0b fremde, bewiesene Kennung am fremden Haus → 403 not_space_founder');

  // Fremder Schlüssel unter der Kennung des Gründers — der Fall, den die
  // Signatur eigentlich abfängt.
  const untergeschoben = await submit(valid, '203.0.113.42', { als: fremd });
  assert(untergeschoben.status === 401 && untergeschoben.json?.error === 'invalid_signature',
    '0c fremder Schlüssel unter der Kennung des Gründers → 401 invalid_signature');

  // Alter Zeitstempel: eine einmal abgefangene Unterschrift soll nicht ewig
  // gelten (±5 min, wie am Anker).
  const alt = await submit(valid, '203.0.113.43', { alter: 10 * 60 * 1000 });
  assert(alt.status === 401 && alt.json?.error === 'timestamp_skew',
    '0d Zeitstempel 10 Minuten alt → 401 timestamp_skew');

  // ── 0e. Das Orakel: der Fremde erfährt für JEDEN Zielwert dasselbe ─────────
  //
  // Das ist der Kern von 1206 und der Grund, warum der Nachweis VOR der
  // Zielwert-Allowlist und vor der Obergrenze steht. Stünde er dahinter, träfen
  // hier drei verschiedene Antworten ein (`invalid_target` / `invalid_field` /
  // durch) — und genau diese Unterschiede waren die Auskunft. Die Obergrenze
  // selbst wird in `fsk-space-floor.smoke.mjs` angeklopft; dort gibt es einen
  // minderjährigen Gründer, hier nur die Reihenfolge.
  const antworten = new Set();
  for (const [i, ziel] of ['0', '0,6,12', '18', '9', '12,6'].entries()) {
    const r = await submit({ ...valid, target_value: ziel }, `203.0.113.${44 + i}`,
      { signieren: false });
    antworten.add(`${r.status}/${r.json?.error}`);
  }
  assert(antworten.size === 1 && antworten.has('401/signature_required'),
    `0e ohne Nachweis ist jede Antwort dieselbe (${[...antworten].join(' | ')})`);

  // Gegenprobe: für den echten Gründer trennen sich die Zielwerte wieder —
  // der Riegel schließt nur Fremde aus, nicht die Absage selbst.
  const echterUnsinn = await submit({ ...valid, target_value: '9' }, '203.0.113.49');
  assert(echterUnsinn.status === 400 && echterUnsinn.json?.error === 'invalid_target',
    '0f für den Gründer bleibt ein unsinniger Zielwert eine Zielwert-Absage');

  // ── 1. Pflichtfelder — die Absage muss das FELD nennen (1103p) ────────────
  // Ohne Feldnamen wird in der App ein blankes „Fehler" daraus, und der
  // Gründer muss raten, was er ändern soll. Genau daran ist Aras hängen
  // geblieben; deshalb ist der Feldname hier fest zugesichert.
  //
  // Diese Absage steht bewusst VOR dem Gründer-Nachweis: sie sagt nur etwas
  // über die eigene Eingabe des Aufrufers und nichts über das Haus.
  const leer = await send({}, { signieren: false });
  assert(leer.status === 400 && leer.json?.error === 'missing_fields', '1 leerer Body → 400 missing_fields');
  assert(Array.isArray(leer.json?.fields) && leer.json.fields.includes('email') && leer.json.fields.includes('justification'),
    `1b leerer Body nennt die fehlenden Felder (${JSON.stringify(leer.json?.fields)})`);

  // Nur Leerzeichen zählt als leer — sonst ginge ein Antrag mit leerer
  // Begründung raus, und zwar an der Knopf-Sperre der App vorbei.
  const nurLeerzeichen = await send({ ...valid, justification: '   ' });
  assert(nurLeerzeichen.status === 400 && nurLeerzeichen.json?.error === 'missing_fields'
    && nurLeerzeichen.json?.fields?.length === 1 && nurLeerzeichen.json.fields[0] === 'justification',
    '1c Begründung aus Leerzeichen → missing_fields, genau dieses Feld');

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
  // Eigener Code `invalid_target`: die App soll sagen können, ob der SCHALTER
  // oder der WERT nicht passt — beides in einen Topf zu werfen ergibt wieder
  // eine Absage, aus der niemand schlau wird.
  for (const [i, bad] of ['6; rm -rf /', '9', '6,9'].entries()) {
    const r = i === 0
      ? await send({ ...valid, field: 'fsk', target_value: bad })
      : await submit({ ...valid, field: 'fsk', target_value: bad }, `203.0.113.${i}`);
    assert(r.status === 400 && r.json?.error === 'invalid_target' && r.json?.field === 'target_value',
      `4 fsk mit Zielwert "${bad}" → 400 invalid_target`);
  }
  const featureMitStufe = await send({ ...valid, field: 'featureFsk', target_value: '6' });
  assert(featureMitStufe.status === 400 && featureMitStufe.json?.error === 'invalid_target',
    '4b featureFsk mit FSK-Zielwert → 400 invalid_target');

  // 1156: Die Menge kommt KANONISCH — aufsteigend, doppelfrei, ohne Leerzeichen.
  // Die Allowlist zählt alle 31 Teilmengen auf; alles andere ist kein Zielwert,
  // auch wenn es dieselben Stufen meint. Sonst stünde in der Betreffzeile des
  // Issues eine Schreibweise, die niemand vorhergesehen hat.
  for (const [i, bad] of ['12,6', '6,6', '0, 6', '6,', ',6', '6,,12'].entries()) {
    const r = await submit({ ...valid, field: 'fsk', target_value: bad }, `203.0.113.${10 + i}`);
    assert(r.status === 400 && r.json?.error === 'invalid_target' && r.json?.field === 'target_value',
      `4c nicht-kanonische Menge "${bad}" → 400 invalid_target`);
  }

  // ── 5. E-Mail-Form ────────────────────────────────────────────────────────
  for (const bad of ['keine-mail', 'a@b']) {
    const r = await send({ ...valid, email: bad });
    assert(r.status === 400 && r.json?.error === 'invalid_email' && r.json?.field === 'email',
      `5 E-Mail "${bad}" → 400 invalid_email (mit Feldnamen)`);
  }
  // 1103p: Gültige Adressen dürfen NICHT hängenbleiben. Die frühere Prüfung
  // ließ nur ASCII zu — Umlaut-Adressen sind im deutschen Raum aber normal,
  // und ein Apostroph im Namen ist erlaubt. Beide müssen bis zum Token-Check
  // durchkommen (503), sonst sperrt der Server echte Anträge aus.
  for (const gut of ['info@münchen.de', "o'neill@example.com"]) {
    const r = await send({ ...valid, email: gut });
    assert(r.status === 503, `5b gültige Adresse "${gut}" kommt durch (${r.json?.error})`);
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

  // 1156: FSK 0 ist beantragbar — es war der Auslöser dieses Modells (die alte
  // Pillen-Reihe kannte nur 6/12/16, ein Haus für die Jüngsten war damit gar
  // nicht beantragbar). Dazu die Menge in beiden Formen: einzeln und alle fünf
  // („alle auf einmal"). Dieses Haus hat keine Gründungs-Stufe, also deckelt
  // hier nichts — die Obergrenze steht in `fsk-space-floor.smoke.mjs`.
  for (const [i, ziel] of ['0', '0,6,12', '0,6,12,16,18', '18'].entries()) {
    const r = await submit({ ...valid, field: 'fsk', target_value: ziel }, `203.0.113.${20 + i}`);
    assert(r.status === 503 && r.json?.error === 'forgejo_token_missing',
      `6c fsk-Zielmenge "${ziel}" ist ein gültiger Antrag`);
  }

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
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
