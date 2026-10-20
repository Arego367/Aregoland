// Korrektheits-Regression Aufgabe 992a — der eigene S3-Client auf der Leitung.
//
// Worum es geht: `s3-sigv4.smoke.mjs` beweist, dass wir RICHTIG RECHNEN (amtliche
// AWS-Vektoren). Das reicht nicht. Eine Signatur deckt die Anfrage ab, die
// tatsächlich rausgeht — und zwischen „was wir signiert haben" und „was `fetch`
// verschickt" liegt eine ganze Schicht: Node darf Kopfzeilen ergänzen, den Pfad
// umschreiben, den Host anders setzen als gedacht. Passiert das, ist die Rechnung
// perfekt und der Server sagt trotzdem 403 — und zwar erst im Betrieb.
//
// Dieser Test stellt darum einen echten HTTP-Server hin, lässt den Client wirklich
// hochladen/herunterladen und prüft die Signatur AUS DEN EMPFANGENEN BYTES nach.
// Die Nachrechnung unten ist bewusst EIGENSTÄNDIG geschrieben (nicht aus
// daemon/s3-client.js importiert): sonst prüfte sich derselbe Code selbst und ein
// gemeinsamer Denkfehler bliebe unsichtbar.
//
// Geprüft:
//   1. PUT — Signatur deckt die empfangenen Bytes; der Rumpf-Hash stimmt.
//   2. GET — die Objekt-Bytes kommen unverändert zurück.
//   3. HEAD — Größe kommt an; ein fehlendes Objekt wirft mit Status 404.
//   4. DELETE — kommt als DELETE an und ist signiert.
//   5. HeadBucket — trifft den Bucket-Pfad, nicht ein Objekt.
//   6. Sonderzeichen im Schlüssel (Leerzeichen, Umlaut, Klammern) überleben
//      die Leitung: der Pfad auf dem Draht ist der signierte.
//   7. Vorsignierter GET — ohne jede Kopfzeile allein aus der Adresse gültig.
//   8. Vorsignierter PUT — bleibt gültig, auch wenn der Hochladende einen
//      ANDEREN Content-Type schickt als beim Signieren angegeben (genau das
//      Verhalten, auf das die App baut).
//   9. Ein Fehler vom Speicher (403) wird zum Fehler mit Status, nicht zu „ok".
//
// Lauf: node signaling-server/s3-wire.smoke.mjs

import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { createS3Client } from '../daemon/s3-client.js';

const ACCESS_KEY = 'AKIATESTTESTTESTTEST';
const SECRET_KEY = 'testSecretKeyForTheWireSmokeOnly12345678';
const REGION = 'eu-central';
const BUCKET = 'aregoland';

// ── Eigenständige Nachrechnung (zweite Meinung, nicht aus s3-client.js) ──────

const sha256 = (d) => createHash('sha256').update(d).digest('hex');
const mac = (k, d) => createHmac('sha256', k).update(d, 'utf8').digest();

function signingKey(dateStamp) {
  let k = mac(`AWS4${SECRET_KEY}`, dateStamp);
  for (const part of [REGION, 's3', 'aws4_request']) k = mac(k, part);
  return k;
}

function signature(canonical, amzDate, dateStamp) {
  const scope = `${dateStamp}/${REGION}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  return createHmac('sha256', signingKey(dateStamp)).update(toSign, 'utf8').digest('hex');
}

/** Query kanonisch sortieren — hier aus dem ROHEN Query-String der Leitung. */
function sortRawQuery(raw, drop) {
  return raw.split('&').filter((p) => p && !p.startsWith(`${drop}=`)).sort().join('&');
}

/** Signatur einer per Authorization-Kopf signierten Anfrage nachrechnen. */
function checkHeaderAuth(req, body) {
  const auth = req.headers.authorization || '';
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(auth);
  if (!m) return { ok: false, why: `Authorization-Kopf unlesbar: ${auth || '(fehlt)'}` };
  const [, key, dateStamp, region, signedHeaders, sig] = m;
  if (key !== ACCESS_KEY) return { ok: false, why: 'falscher Zugangs-Schlüssel' };
  if (region !== REGION) return { ok: false, why: `falsche Region: ${region}` };

  const [rawPath, rawQuery = ''] = req.url.split('?');
  const payloadHash = req.headers['x-amz-content-sha256'];
  if (payloadHash !== sha256(body)) {
    return { ok: false, why: 'x-amz-content-sha256 passt nicht zu den empfangenen Bytes' };
  }
  const canonicalHeaders = signedHeaders
    .split(';')
    .map((h) => `${h}:${String(req.headers[h] ?? '').trim()}\n`)
    .join('');
  const canonical = [
    req.method, rawPath, sortRawQuery(rawQuery, 'X-Amz-Signature'),
    canonicalHeaders, signedHeaders, payloadHash,
  ].join('\n');
  const expected = signature(canonical, req.headers['x-amz-date'], dateStamp);
  if (expected !== sig) return { ok: false, why: `Signatur passt nicht zur empfangenen Anfrage (${req.method} ${req.url})` };
  return { ok: true, signedHeaders };
}

/** Signatur einer vorsignierten Adresse nachrechnen. */
function checkPresigned(req) {
  const [rawPath, rawQuery = ''] = req.url.split('?');
  const q = new URLSearchParams(rawQuery);
  const sig = q.get('X-Amz-Signature');
  if (!sig) return { ok: false, why: 'keine X-Amz-Signature in der Adresse' };
  const signedHeaders = q.get('X-Amz-SignedHeaders') || '';
  const cred = q.get('X-Amz-Credential') || '';
  const dateStamp = cred.split('/')[1];
  const canonicalHeaders = signedHeaders
    .split(';')
    .map((h) => `${h}:${String(req.headers[h] ?? '').trim()}\n`)
    .join('');
  const canonical = [
    req.method, rawPath, sortRawQuery(rawQuery, 'X-Amz-Signature'),
    canonicalHeaders, signedHeaders, 'UNSIGNED-PAYLOAD',
  ].join('\n');
  const expected = signature(canonical, q.get('X-Amz-Date'), dateStamp);
  if (expected !== sig) return { ok: false, why: `vorsignierte Adresse: Signatur passt nicht (${req.method} ${rawPath})` };
  return { ok: true, signedHeaders };
}

// ── Mini-Speicher, der jede Anfrage nachprüft ───────────────────────────────

const objects = new Map();
const seen = [];   // Protokoll für die Behauptungen unten
let forbidNext = false;

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

const server = createServer(async (req, res) => {
  const body = await readBody(req);
  const [rawPath, rawQuery = ''] = req.url.split('?');
  const presigned = rawQuery.includes('X-Amz-Signature=');
  const check = presigned ? checkPresigned(req) : checkHeaderAuth(req, body);
  seen.push({ method: req.method, rawPath, presigned, check, contentType: req.headers['content-type'] });

  if (!check.ok) { res.writeHead(403).end(`SignatureDoesNotMatch: ${check.why}`); return; }
  if (forbidNext) { forbidNext = false; res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>'); return; }

  // Pfad-Stil: /{bucket}[/{key}] — Schlüssel ist die dekodierte Rest-Strecke.
  const parts = rawPath.split('/').slice(1);
  if (parts[0] !== BUCKET) { res.writeHead(404).end('NoSuchBucket'); return; }
  const key = parts.slice(1).map(decodeURIComponent).join('/');

  if (!key) { res.writeHead(200).end(); return; }                       // HeadBucket
  if (req.method === 'PUT') { objects.set(key, body); res.writeHead(200).end(); return; }
  if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204).end(); return; }
  const stored = objects.get(key);
  if (!stored) { res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>'); return; }
  if (req.method === 'HEAD') { res.writeHead(200, { 'content-length': String(stored.length) }).end(); return; }
  res.writeHead(200, { 'content-length': String(stored.length) }).end(stored);
});

function assert(cond, label) { if (!cond) throw new Error(`FAIL ${label}`); }
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}:\n  erwartet: ${JSON.stringify(e)}\n  bekommen: ${JSON.stringify(a)}`);
}
/** Die letzte Anfrage — mit ihrem Prüf-Ergebnis. */
function last() { return seen[seen.length - 1]; }
function assertSigned(label) {
  const l = last();
  assert(l.check.ok, `${label} — Signatur auf der Leitung: ${l.check.why || ''}`);
}

let failed = false;
try {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const client = createS3Client({
    endpoint: `http://127.0.0.1:${port}`,
    region: REGION, accessKey: ACCESS_KEY, secretKey: SECRET_KEY, bucket: BUCKET,
  });

  // ── 1) PUT ────────────────────────────────────────────────────────────────
  const payload = Buffer.from('Aregoland-Anhang — äöü, 1234, \u0000ÿ', 'utf8');
  await client.putObject('raum/anhang.bin', payload, 'application/octet-stream');
  assertSigned('1 PUT');
  assertEq(last().method, 'PUT', '1 kommt als PUT an');
  assert(objects.get('raum/anhang.bin')?.equals(payload), '1 Bytes kommen unverändert an');
  console.log('  ok: 1 PUT — Signatur deckt die empfangenen Bytes');

  // ── 2) GET ────────────────────────────────────────────────────────────────
  const back = await client.getObject('raum/anhang.bin');
  assertSigned('2 GET');
  assert(back.equals(payload), '2 GET liefert dieselben Bytes zurück');
  console.log('  ok: 2 GET — Bytes kommen unverändert zurück');

  // ── 3) HEAD ───────────────────────────────────────────────────────────────
  const head = await client.headObject('raum/anhang.bin');
  assertSigned('3 HEAD');
  assertEq(head.contentLength, payload.length, '3 Größe stimmt');
  let notFound = null;
  try { await client.headObject('gibts/nicht.bin'); } catch (e) { notFound = e; }
  assert(notFound, '3 fehlendes Objekt muss werfen');
  assertEq(notFound.status, 404, '3 Fehler trägt den Status 404');
  console.log('  ok: 3 HEAD — Größe stimmt, fehlendes Objekt wirft mit 404');

  // ── 4) DELETE ─────────────────────────────────────────────────────────────
  await client.deleteObject('raum/anhang.bin');
  assertSigned('4 DELETE');
  assertEq(last().method, 'DELETE', '4 kommt als DELETE an');
  assert(!objects.has('raum/anhang.bin'), '4 Objekt ist weg');
  console.log('  ok: 4 DELETE — signiert und wirksam');

  // ── 5) HeadBucket ─────────────────────────────────────────────────────────
  await client.headBucket();
  assertSigned('5 HeadBucket');
  assertEq(last().rawPath, `/${BUCKET}`, '5 trifft den Bucket-Pfad, nicht ein Objekt');
  console.log('  ok: 5 HeadBucket — trifft den Bucket selbst');

  // ── 6) Sonderzeichen im Schlüssel ─────────────────────────────────────────
  // Der gefährlichste Fall: signiert wird der KODIERTE Pfad. Schreibt die
  // HTTP-Schicht ihn anders auf die Leitung, bricht die Signatur.
  {
    const key = 'haus/Ordner mit Leerzeichen/Müller (2026)+x~y.bin';
    const bytes = Buffer.from('sonderzeichen');
    await client.putObject(key, bytes, 'application/octet-stream');
    assertSigned('6 PUT mit Sonderzeichen');
    assert(objects.get(key)?.equals(bytes), '6 Schlüssel kommt zeichengleich an');
    assert(!last().rawPath.includes(' '), '6 Leerzeichen steht kodiert auf der Leitung');
    const again = await client.getObject(key);
    assertSigned('6 GET mit Sonderzeichen');
    assert(again.equals(bytes), '6 Rückweg findet dasselbe Objekt');
    console.log('  ok: 6 Sonderzeichen im Schlüssel überleben die Leitung');
  }

  // ── 7) Vorsignierter GET ──────────────────────────────────────────────────
  {
    await client.putObject('backup/2026.tar', Buffer.from('backup-bytes'), 'application/octet-stream');
    const url = client.presignGet('backup/2026.tar', 3600);
    const res = await fetch(url); // KEINE Kopfzeilen — allein die Adresse zählt
    assertSigned('7 vorsignierter GET');
    assert(last().presigned, '7 wird als vorsigniert erkannt');
    assertEq(res.status, 200, '7 Speicher akzeptiert die Adresse');
    assertEq(await res.text(), 'backup-bytes', '7 liefert die richtigen Bytes');
    assertEq(last().check.signedHeaders, 'host', '7 signiert ist nur host');
    console.log('  ok: 7 Vorsignierter GET ist allein aus der Adresse gültig');
  }

  // ── 8) Vorsignierter PUT mit abweichendem Content-Type ────────────────────
  // Die App lädt über diese Adresse hoch und setzt ihren eigenen Typ. Würde der
  // Typ mitsigniert, gäbe es hier 403 — genau deshalb bleibt er draußen.
  {
    const url = client.presignPut('raum/neu.bin', 900);
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' }, // absichtlich ein anderer Typ
      body: Buffer.from('hochgeladen'),
    });
    assertSigned('8 vorsignierter PUT');
    assertEq(res.status, 200, '8 Upload mit abweichendem Content-Type wird angenommen');
    assertEq(last().contentType, 'image/jpeg', '8 der Typ ging wirklich mit raus');
    assertEq(objects.get('raum/neu.bin')?.toString(), 'hochgeladen', '8 Bytes sind angekommen');
    console.log('  ok: 8 Vorsignierter PUT bleibt bei abweichendem Content-Type gültig');
  }

  // ── 9) Fehler vom Speicher wird zum Fehler ────────────────────────────────
  {
    forbidNext = true;
    let err = null;
    try { await client.getObject('backup/2026.tar'); } catch (e) { err = e; }
    assert(err, '9 ein 403 darf nicht still durchgehen');
    assertEq(err.status, 403, '9 Status wandert in den Fehler');
    assert(/AccessDenied/.test(err.message), '9 Fehlertext des Speichers steht im Log');
    console.log('  ok: 9 Fehler vom Speicher wird zum Fehler mit Status');
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  await new Promise((r) => server.close(r));
  process.exit(failed ? 1 : 0);
}
