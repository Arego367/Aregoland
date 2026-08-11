// Korrektheits-Regression Aufgabe 992a — unser eigener S3-Client (s3-client.js).
//
// Worum es geht: Seit 992a signieren wir S3-Anfragen selbst statt mit dem
// AWS-SDK. Eine Signatur ist entweder auf jedes Byte richtig oder komplett
// wertlos — es gibt kein „fast". Ein Rechenfehler fällt beim Programmieren nicht
// auf, sondern erst, wenn ein Nutzer einen Anhang nicht mehr laden kann.
//
// Deshalb rechnet dieser Test gegen die AMTLICHEN AWS-Testvektoren: veröffentlichte
// Beispiel-Anfragen mit veröffentlichtem Beispiel-Schlüssel und der Signatur, die
// dabei herauskommen MUSS. Trifft unsere Rechnung sie auf alle 64 Hex-Zeichen,
// stimmt die ganze Kette (kanonische Form, HMAC-Ableitung, Kodierung).
// Die Zugangsdaten unten sind AWS' offizielle Beispieldaten aus der
// Dokumentation, keine echten (Grundsatz S7: Beweis statt Behauptung).
//
// Geprüft:
//   1. Header-Weg, GET mit Range — der Lese-Fall.
//   2. Header-Weg, PUT mit Rumpf + Sonderzeichen im Schlüssel ($ → %24).
//   3. Header-Weg, Anfrage mit Query ohne Wert (?lifecycle).
//   4. Header-Weg, Anfrage mit mehreren Query-Werten (Sortierung).
//   5. Vorsignierte Adresse — der Weg, über den Client direkt hoch-/herunterladen.
//   6. Vorsignierte Adresse signiert NUR `host` (sonst bricht jeder Upload, dessen
//      Content-Type nicht aufs Byte passt — genau das Verhalten des alten SDK).
//   7. AWS-Kodierung: `!'()*` werden kodiert, `-_.~` nicht, `/` bleibt Trenner.
//   8. Pfad-Stil-Adressen (unser einziger Stil) inkl. Leerzeichen im Schlüssel.
//   9. Zeitstempel-Form (20260811T101500Z / 20260811).
//  10. Ein falsches Geheimnis ergibt eine andere Signatur (der Test misst wirklich).
//  11. Die Spiegel-Datei daemon/s3-client.js ist zeichengleich (zwei Docker-
//      Kontexte, eine Rechnung — läuft sie auseinander, signiert ein Server anders).
//
// Lauf: node signaling-server/s3-sigv4.smoke.mjs

import {
  signRequestHeaders, presignUrl, uriEncode, encodePath, amzDates,
  createS3Client, EMPTY_BODY_SHA256,
} from './s3-client.js';
import { createHash } from 'node:crypto';

// AWS-Beispieldaten aus der öffentlichen Dokumentation („Signature Version 4
// signing examples") — genau diese Werte gehören zu den erwarteten Signaturen.
const ACCESS_KEY = 'AKIAIOSFODNN7EXAMPLE';
const SECRET_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const REGION = 'us-east-1';
const HOST = 'examplebucket.s3.amazonaws.com';
const AMZ_DATE = '20130524T000000Z';
const DATE_STAMP = '20130524';

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`FAIL ${label}:\n  erwartet: ${JSON.stringify(expected)}\n  bekommen: ${JSON.stringify(actual)}`);
  }
}

function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
}

/** Signatur aus dem Authorization-Kopf herausziehen. */
function signatureOf(authorization) {
  const m = /Signature=([0-9a-f]{64})$/.exec(authorization);
  if (!m) throw new Error(`Authorization-Kopf ohne Signatur: ${authorization}`);
  return m[1];
}

const common = {
  region: REGION, accessKey: ACCESS_KEY, secretKey: SECRET_KEY,
  amzDate: AMZ_DATE, dateStamp: DATE_STAMP,
};

let failed = false;
try {
  // ── 1) GET Object mit Range ───────────────────────────────────────────────
  {
    const r = signRequestHeaders({
      method: 'GET',
      encodedPath: '/test.txt',
      headers: {
        host: HOST,
        range: 'bytes=0-9',
        'x-amz-content-sha256': EMPTY_BODY_SHA256,
        'x-amz-date': AMZ_DATE,
      },
      payloadHash: EMPTY_BODY_SHA256,
      ...common,
    });
    assertEq(signatureOf(r.authorization),
      'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
      '1 GET-Object-Signatur');
    assertEq(r.signedHeaders, 'host;range;x-amz-content-sha256;x-amz-date',
      '1 signierte Kopfzeilen sortiert');
    assert(r.authorization.startsWith(
      `AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/${DATE_STAMP}/${REGION}/s3/aws4_request, SignedHeaders=`),
      '1 Kopf-Aufbau (Algorithmus, Credential, Geltungsraum)');
    console.log('  ok: 1 GET Object (Range) trifft den AWS-Vektor');
  }

  // ── 2) PUT Object mit Rumpf und `$` im Schlüssel ──────────────────────────
  {
    const body = 'Welcome to Amazon S3.';
    const bodyHash = createHash('sha256').update(body).digest('hex');
    assertEq(bodyHash, '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
      '2 Rumpf-Hash (Vorbedingung des Vektors)');
    const r = signRequestHeaders({
      method: 'PUT',
      encodedPath: encodePath('/test$file.text'),
      headers: {
        date: 'Fri, 24 May 2013 00:00:00 GMT',
        host: HOST,
        'x-amz-content-sha256': bodyHash,
        'x-amz-date': AMZ_DATE,
        'x-amz-storage-class': 'REDUCED_REDUNDANCY',
      },
      payloadHash: bodyHash,
      ...common,
    });
    assertEq(signatureOf(r.authorization),
      '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
      '2 PUT-Object-Signatur');
    // Der Vektor deckt nebenbei die Pfad-Kodierung ab: `$` MUSS `%24` werden.
    assertEq(encodePath('/test$file.text'), '/test%24file.text', '2 `$` wird kodiert');
    console.log('  ok: 2 PUT Object (Rumpf + $ im Schlüssel) trifft den AWS-Vektor');
  }

  // ── 3) Query ohne Wert ────────────────────────────────────────────────────
  {
    const r = signRequestHeaders({
      method: 'GET',
      encodedPath: '/',
      query: 'lifecycle=',
      headers: { host: HOST, 'x-amz-content-sha256': EMPTY_BODY_SHA256, 'x-amz-date': AMZ_DATE },
      payloadHash: EMPTY_BODY_SHA256,
      ...common,
    });
    assertEq(signatureOf(r.authorization),
      'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543',
      '3 Lifecycle-Signatur (leerer Query-Wert)');
    console.log('  ok: 3 Query ohne Wert (?lifecycle) trifft den AWS-Vektor');
  }

  // ── 4) Mehrere Query-Werte (Sortier-Regel) ────────────────────────────────
  {
    const r = signRequestHeaders({
      method: 'GET',
      encodedPath: '/',
      query: 'max-keys=2&prefix=J',
      headers: { host: HOST, 'x-amz-content-sha256': EMPTY_BODY_SHA256, 'x-amz-date': AMZ_DATE },
      payloadHash: EMPTY_BODY_SHA256,
      ...common,
    });
    assertEq(signatureOf(r.authorization),
      '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
      '4 List-Objects-Signatur');
    console.log('  ok: 4 Query mit mehreren Werten trifft den AWS-Vektor');
  }

  // ── 5) Vorsignierte Adresse ───────────────────────────────────────────────
  {
    const url = presignUrl({
      method: 'GET',
      origin: `https://${HOST}`,
      encodedPath: '/test.txt',
      host: HOST,
      expiresIn: 86400,
      ...common,
    });
    const sig = /X-Amz-Signature=([0-9a-f]{64})$/.exec(url);
    assert(sig, '5 Adresse endet auf X-Amz-Signature');
    assertEq(sig[1], 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
      '5 Signatur der vorsignierten Adresse');
    // Der Geltungsraum muss kodiert in der Adresse stehen (`/` → `%2F`).
    assert(url.includes(`X-Amz-Credential=${ACCESS_KEY}%2F${DATE_STAMP}%2F${REGION}%2Fs3%2Faws4_request`),
      '5 Credential ist query-kodiert');
    assert(url.includes('X-Amz-Expires=86400'), '5 Gültigkeitsdauer steht drin');
    console.log('  ok: 5 Vorsignierte Adresse trifft den AWS-Vektor');
  }

  // ── 6) Vorsignieren deckt NUR `host` ──────────────────────────────────────
  // Würde `content-type` mitsigniert, müsste der Hochladende ihn aufs Byte genau
  // treffen — jeder abweichende Typ bekäme 403. Das alte SDK hat ihn ausdrücklich
  // ausgeklammert; dieses Verhalten halten wir fest.
  {
    const url = presignUrl({
      method: 'PUT', origin: `https://${HOST}`, encodedPath: '/a.bin', host: HOST,
      expiresIn: 900, ...common,
    });
    assert(url.includes('X-Amz-SignedHeaders=host&') || url.includes('X-Amz-SignedHeaders=host'),
      '6 signierte Kopfzeilen = nur host');
    assert(!/content-type/i.test(url), '6 kein content-type in der Adresse');
    console.log('  ok: 6 Vorsignierte Adresse signiert nur `host`');
  }

  // ── 7) AWS-Kodier-Regeln ──────────────────────────────────────────────────
  {
    assertEq(uriEncode("a!b'c(d)e*f"), 'a%21b%27c%28d%29e%2Af', '7 !\'()* werden kodiert');
    assertEq(uriEncode('A-Z_a.z~0'), 'A-Z_a.z~0', '7 -_.~ bleiben stehen');
    assertEq(uriEncode('a/b'), 'a%2Fb', '7 / im Wert wird kodiert');
    assertEq(encodePath('/a/b c/d'), '/a/b%20c/d', '7 / im Pfad bleibt Trenner');
    assertEq(uriEncode('äöü'), '%C3%A4%C3%B6%C3%BC', '7 UTF-8 wird byteweise kodiert');
    console.log('  ok: 7 AWS-Kodierung stimmt in allen Sonderfällen');
  }

  // ── 8) Pfad-Stil (unser einziger Stil) ────────────────────────────────────
  {
    const client = createS3Client({
      endpoint: 'https://fsn1.your-objectstorage.com',
      region: 'eu-central', accessKey: ACCESS_KEY, secretKey: SECRET_KEY, bucket: 'aregoland',
    });
    const url = client.presignGet('raum/anhang mit leer.bin', 900);
    assert(url.startsWith('https://fsn1.your-objectstorage.com/aregoland/raum/anhang%20mit%20leer.bin?'),
      `8 Pfad-Stil-Adresse: ${url.split('?')[0]}`);
    const bucketOnly = client.presignGet('', 900);
    assert(bucketOnly.startsWith('https://fsn1.your-objectstorage.com/aregoland?'),
      '8 ohne Schlüssel zeigt die Adresse auf den Bucket');
    console.log('  ok: 8 Pfad-Stil-Adressen werden richtig gebaut');
  }

  // ── 9) Zeitstempel-Form ───────────────────────────────────────────────────
  {
    const d = amzDates(new Date(Date.UTC(2026, 7, 11, 10, 15, 0, 123)));
    assertEq(d.amzDate, '20260811T101500Z', '9 amzDate-Form');
    assertEq(d.dateStamp, '20260811', '9 dateStamp-Form');
    console.log('  ok: 9 Zeitstempel haben die SigV4-Form');
  }

  // ── 10) Gegenprobe: falsches Geheimnis → andere Signatur ──────────────────
  // Ohne diesen Punkt könnte der Test grün sein, ohne wirklich zu messen.
  {
    const r = signRequestHeaders({
      method: 'GET', encodedPath: '/test.txt',
      headers: { host: HOST, range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY_BODY_SHA256, 'x-amz-date': AMZ_DATE },
      payloadHash: EMPTY_BODY_SHA256,
      ...common, secretKey: `${SECRET_KEY}x`,
    });
    assert(signatureOf(r.authorization) !== 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
      '10 anderes Geheimnis muss eine andere Signatur ergeben');
    console.log('  ok: 10 Gegenprobe — der Test misst wirklich');
  }

  // ── 11) Spiegel-Datei des Daemons ist zeichengleich ───────────────────────
  // Der Daemon kann nicht aus dem Docker-Kontext des Signaling-Servers lesen,
  // darum liegt der Client zweimal im Baum. Laufen die Kopien auseinander,
  // signiert einer der beiden anders — und das fällt erst beim Nutzer auf.
  {
    const here = new URL('./s3-client.js', import.meta.url);
    const mirror = new URL('../daemon/s3-client.js', import.meta.url);
    const { readFile } = await import('node:fs/promises');
    let mirrorText = null;
    try { mirrorText = await readFile(mirror, 'utf8'); } catch { /* außerhalb des Repos */ }
    if (mirrorText === null) {
      console.log('  --: 11 Spiegel-Prüfung übersprungen (daemon/ nicht im Kontext)');
    } else {
      assertEq(mirrorText, await readFile(here, 'utf8'), '11 daemon/s3-client.js weicht ab');
      console.log('  ok: 11 Spiegel-Datei daemon/s3-client.js ist zeichengleich');
    }
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  process.exit(failed ? 1 : 0);
}
