/**
 * Aregoland — eigener S3-Client (Aufgabe 992a)
 *
 * Ersetzt `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (Grundsatz P2:
 * wir bauen selbst). Nachgebaut ist NUR, was wir wirklich benutzen — fünf
 * Objekt-Operationen im Pfad-Stil und die zwei vorsignierten Adressen. Kein
 * SDK-Umfang darüber hinaus: keine Regions-Erkennung, keine Wiederhol-Logik.
 * Auflisten unter einem Präfix kam mit 3402 dazu (Aufräumen). Mehrteilige
 * Uploads und Bereichs-Lesen kamen mit 2916b dazu:
 * das Nest legt Dateien beliebiger Größe ab, ohne sie ganz in den RAM zu holen.
 *
 * Nichts Neues kommt herein: die Krypto ist `node:crypto` (HMAC-SHA256 +
 * SHA256), der Transport das eingebaute `fetch`.
 *
 * Der Kern ist AWS Signature Version 4:
 *   1. Kanonische Anfrage bauen (Methode, Pfad, Query, Kopfzeilen, Rumpf-Hash).
 *   2. Daraus die Signier-Zeichenkette (Algorithmus, Zeitstempel, Geltungsraum).
 *   3. Signier-Schlüssel als HMAC-Kette ableiten: Geheimnis → Datum → Region →
 *      Dienst → "aws4_request".
 *   4. Signatur = HMAC(Signier-Schlüssel, Signier-Zeichenkette).
 * Beim Header-Weg steht das Ergebnis in `Authorization`, beim Vorsignieren als
 * `X-Amz-Signature` in der Adresse.
 *
 * SPIEGEL-DATEI: Diese Datei liegt zeichengleich zweimal im Baum —
 * `signaling-server/s3-client.js` und `daemon/s3-client.js`. Beide Server sind
 * eigene Pakete mit eigenem Docker-Kontext und können nicht aus dem des anderen
 * lesen; `storage.js` spiegelt sich aus demselben Grund schon immer. Änderungen
 * IMMER in beide Dateien — der Smoke prüft die Gleichheit.
 *
 * Beweis: `signaling-server/s3-sigv4.smoke.mjs` rechnet die amtlichen
 * AWS-Testvektoren nach (Grundsatz S7).
 */

import { createHash, createHmac } from 'node:crypto';

const ALGORITHM = 'AWS4-HMAC-SHA256';
const SERVICE = 's3';
/** SHA256 des leeren Rumpfes — für HEAD/GET/DELETE ohne Body. */
export const EMPTY_BODY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
/** Vorsignierte Adressen decken den Rumpf nicht ab (der Client bringt ihn erst mit). */
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
/** Zeitfenster für die kleinen Metadaten-Anfragen (HEAD/DELETE) — nie unbegrenzt hängen. */
const META_TIMEOUT_MS = 30_000;

// ── Bausteine ───────────────────────────────────────────────────────────────

/**
 * RFC-3986-Kodierung nach AWS-Regeln: unangetastet bleiben nur A–Z a–z 0–9
 * und `- _ . ~`. `encodeURIComponent` lässt zusätzlich `!'()*` stehen — die
 * müssen nachträglich weg, sonst weicht unsere kanonische Form von der des
 * Servers ab und jede Signatur mit solchen Zeichen im Schlüssel wird abgelehnt.
 */
export function uriEncode(value) {
  return encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Pfad kodieren, aber die `/`-Trenner stehen lassen (S3 kodiert den Pfad genau einmal). */
export function encodePath(path) {
  return path.split('/').map(uriEncode).join('/');
}

/** Query-Parameter kanonisch: je Paar kodiert, nach kodiertem Namen sortiert. */
export function canonicalQuery(params) {
  return Object.keys(params)
    .map((k) => [uriEncode(k), uriEncode(params[k])])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

/** Zeitstempel in den beiden Formen, die SigV4 braucht: `20260811T101500Z` + `20260811`. */
export function amzDates(now) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function hmac(key, data) {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** HMAC-Kette Geheimnis → Datum → Region → Dienst → "aws4_request". */
function deriveSigningKey(secretKey, dateStamp, region) {
  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, SERVICE);
  return hmac(kService, 'aws4_request');
}

/**
 * Kanonische Anfrage (SigV4 Schritt 1). `headers` kommt bereits kleingeschrieben;
 * Werte werden getrimmt und Mehrfach-Leerzeichen zusammengezogen — so verlangt es
 * der Standard, sonst rechnet die Gegenseite über einen anderen Text.
 */
function buildCanonicalRequest({ method, encodedPath, query, headers, payloadHash }) {
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names
    .map((n) => `${n}:${String(headers[n]).trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const signedHeaders = names.join(';');
  const canonical = [
    method,
    encodedPath,
    query,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  return { canonical, signedHeaders };
}

/** Schritte 2–4: Signier-Zeichenkette bilden, Schlüssel ableiten, signieren. */
function signCanonical(canonical, { amzDate, dateStamp, region, secretKey }) {
  const scope = `${dateStamp}/${region}/${SERVICE}/aws4_request`;
  const stringToSign = [ALGORITHM, amzDate, scope, sha256Hex(canonical)].join('\n');
  const signature = createHmac('sha256', deriveSigningKey(secretKey, dateStamp, region))
    .update(stringToSign, 'utf8')
    .digest('hex');
  return { scope, signature };
}

// ── Die zwei Signier-Wege ───────────────────────────────────────────────────

/**
 * Weg 1 — Signatur als `Authorization`-Kopfzeile (für Anfragen, die wir selbst
 * stellen). `headers` MUSS `host` enthalten; alle übergebenen Kopfzeilen werden
 * mitsigniert und müssen darum unverändert mitgeschickt werden.
 *
 * @returns {{authorization: string, signedHeaders: string}}
 */
export function signRequestHeaders({
  method, encodedPath, query = '', headers, payloadHash,
  region, accessKey, secretKey, amzDate, dateStamp,
}) {
  const { canonical, signedHeaders } = buildCanonicalRequest({
    method, encodedPath, query, headers, payloadHash,
  });
  const { scope, signature } = signCanonical(canonical, { amzDate, dateStamp, region, secretKey });
  return {
    signedHeaders,
    authorization:
      `${ALGORITHM} Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/**
 * Weg 2 — vorsignierte Adresse (der Client lädt damit direkt hoch/herunter, ohne
 * unsere Zugangsdaten zu sehen und ohne dass ein Byte über den Server läuft).
 *
 * Signiert wird ausschließlich `host`. Das ist Absicht und deckt sich mit dem
 * bisherigen Verhalten: das SDK setzte `content-type` beim Vorsignieren
 * ausdrücklich auf „nicht signieren", damit der Hochladende seinen eigenen Typ
 * mitschicken darf, ohne die Signatur zu brechen. Würden wir ihn signieren,
 * scheiterte jeder Upload, dessen Typ nicht aufs Byte passt.
 *
 * @returns {string} vollständige Adresse inkl. `X-Amz-Signature`
 */
export function presignUrl({
  method, origin, encodedPath, host, expiresIn,
  region, accessKey, secretKey, amzDate, dateStamp,
}) {
  const scope = `${dateStamp}/${region}/${SERVICE}/aws4_request`;
  const params = {
    'X-Amz-Algorithm': ALGORITHM,
    'X-Amz-Credential': `${accessKey}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': 'host',
  };
  const query = canonicalQuery(params);
  const { canonical } = buildCanonicalRequest({
    method,
    encodedPath,
    query,
    headers: { host },
    payloadHash: UNSIGNED_PAYLOAD,
  });
  const { signature } = signCanonical(canonical, { amzDate, dateStamp, region, secretKey });
  return `${origin}${encodedPath}?${query}&X-Amz-Signature=${signature}`;
}

// ── Client ──────────────────────────────────────────────────────────────────

/** Fehler mit HTTP-Status, damit Aufrufer „nicht da" (404) von echten Fehlern trennen können. */
/** Die fünf vordefinierten XML-Entitäten zurück in Zeichen (Listen-Antwort). */
function xmlText(v) {
  return v.replace(/&(lt|gt|quot|apos|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e]);
}

export class S3Error extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'S3Error';
    this.status = status;
  }
}

/**
 * Minimaler S3-Client im Pfad-Stil (`{endpoint}/{bucket}/{key}`) — der einzige
 * Stil, den wir benutzen; Hetzner und MinIO können beide damit.
 *
 * @param {object} cfg endpoint, region, accessKey, secretKey, bucket
 */
export function createS3Client({ endpoint, region, accessKey, secretKey, bucket }) {
  const base = new URL(endpoint);
  const origin = base.origin;
  const host = base.host;
  const rgn = region || 'eu-central';
  // Ein Endpoint darf einen Pfad-Vorsatz tragen (selten, z.B. hinter einem Proxy).
  const prefix = base.pathname.replace(/\/+$/, '');

  /** Roher Objekt-Pfad; ohne Schlüssel ist es der Bucket selbst (HeadBucket). */
  function encodedPathFor(key) {
    return encodePath(`${prefix}/${bucket}${key ? `/${key}` : ''}`);
  }

  /**
   * Signiert und stellt eine Anfrage. Wirft `S3Error` bei jedem Nicht-2xx.
   * `query` (Objekt) geht kanonisch in Adresse UND Signatur; `range` wird
   * mitsigniert, damit ein Zwischenstück ihn nicht umschreiben kann.
   */
  async function send(method, key, { body, contentType, timeoutMs, query, range } = {}) {
    const encodedPath = encodedPathFor(key);
    const qs = query ? canonicalQuery(query) : '';
    const { amzDate, dateStamp } = amzDates(new Date());
    const payloadHash = body ? sha256Hex(body) : EMPTY_BODY_SHA256;

    // `host` wird signiert, aber nicht selbst gesetzt: `fetch` verbietet die
    // Kopfzeile und setzt sie aus der Adresse — identisch zu dem, was wir signieren.
    const signed = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    if (contentType) signed['content-type'] = contentType;
    if (range) signed.range = range;

    const { authorization } = signRequestHeaders({
      method, encodedPath, query: qs, headers: signed, payloadHash,
      region: rgn, accessKey, secretKey, amzDate, dateStamp,
    });

    const wire = { ...signed, authorization };
    delete wire.host;

    const res = await fetch(`${origin}${encodedPath}${qs ? `?${qs}` : ''}`, {
      method,
      headers: wire,
      body,
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
    if (!res.ok) {
      // S3 antwortet mit einem XML-Fehler — die ersten Zeilen reichen fürs Log.
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* Rumpf egal */ }
      throw new S3Error(`S3 ${method} ${key || bucket} → ${res.status} ${res.statusText}${detail ? `: ${detail}` : ''}`, res.status);
    }
    return res;
  }

  /** Vorsignierte Adresse bauen (rein rechnerisch, keine Anfrage nach draußen). */
  function presign(method, key, expiresIn) {
    const { amzDate, dateStamp } = amzDates(new Date());
    return presignUrl({
      method, origin, encodedPath: encodedPathFor(key), host, expiresIn,
      region: rgn, accessKey, secretKey, amzDate, dateStamp,
    });
  }

  return {
    endpoint, bucket, region: rgn,

    async putObject(key, body, contentType) {
      await send('PUT', key, { body, contentType });
    },

    /** @returns {Promise<Buffer>} die Objekt-Bytes */
    async getObject(key) {
      const res = await send('GET', key);
      return Buffer.from(await res.arrayBuffer());
    },

    /** Nur die Bytes `[offset, offset+length)` — für das stückweise Ausliefern (2916b). */
    async getObjectRange(key, offset, length) {
      const res = await send('GET', key, { range: `bytes=${offset}-${offset + length - 1}` });
      return Buffer.from(await res.arrayBuffer());
    },

    /** Mehrteiliger Upload, Schritt 1: Kennung holen. */
    async createMultipartUpload(key, contentType) {
      const res = await send('POST', key, { query: { uploads: '' }, contentType });
      const m = /<UploadId>([^<]+)<\/UploadId>/.exec(await res.text());
      if (!m) throw new S3Error(`S3 POST ${key}?uploads → keine UploadId`, 0);
      return m[1];
    },

    /** Schritt 2: ein Teil (1-basiert). @returns {Promise<string>} der ETag */
    async uploadPart(key, uploadId, partNumber, body) {
      const res = await send('PUT', key, { query: { partNumber: String(partNumber), uploadId }, body });
      return res.headers.get('etag') || '';
    },

    /** Schritt 3: die Teile in Reihenfolge zusammensetzen. */
    async completeMultipartUpload(key, uploadId, etags) {
      const xml = '<CompleteMultipartUpload>'
        + etags.map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${etag}</ETag></Part>`).join('')
        + '</CompleteMultipartUpload>';
      const res = await send('POST', key, { query: { uploadId }, body: Buffer.from(xml, 'utf8'), contentType: 'application/xml' });
      // S3 kann hier trotz 200 einen Fehler im Rumpf melden.
      const text = await res.text();
      if (/<Error>/.test(text)) throw new S3Error(`S3 POST ${key}?uploadId → ${text.slice(0, 300)}`, 500);
    },

    /** Abbruch: die schon hochgeladenen Teile freigeben. */
    async abortMultipartUpload(key, uploadId) {
      await send('DELETE', key, { query: { uploadId }, timeoutMs: META_TIMEOUT_MS });
    },

    async deleteObject(key) {
      await send('DELETE', key, { timeoutMs: META_TIMEOUT_MS });
    },

    /** @returns {Promise<{contentLength: number}>} wirft `S3Error(404)`, wenn es das Objekt nicht gibt */
    async headObject(key) {
      const res = await send('HEAD', key, { timeoutMs: META_TIMEOUT_MS });
      return { contentLength: Number(res.headers.get('content-length')) || 0 };
    },

    /**
     * 3402: die Schlüssel unter `prefix` samt `LastModified` (ListObjectsV2,
     * Seite für Seite). Für das Aufräumen von Dateien ohne Eigentums-Zeile.
     * @returns {Promise<Array<{key: string, lastModified: string}>>}
     */
    async listObjects(prefix) {
      const out = [];
      let token = null;
      do {
        const query = { 'list-type': '2', prefix };
        if (token) query['continuation-token'] = token;
        const xml = await (await send('GET', '', { query, timeoutMs: META_TIMEOUT_MS })).text();
        for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = /<Key>([^<]*)<\/Key>/.exec(m[1])?.[1];
          const lastModified = /<LastModified>([^<]*)<\/LastModified>/.exec(m[1])?.[1] ?? '';
          if (key) out.push({ key: xmlText(key), lastModified });
        }
        const next = /<IsTruncated>true<\/IsTruncated>/.test(xml)
          ? /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] : null;
        token = next ? xmlText(next) : null;
      } while (token);
      return out;
    },

    /** Existiert der Bucket und stimmen die Zugangsdaten? Wirft bei Nein. */
    async headBucket() {
      await send('HEAD', '', { timeoutMs: META_TIMEOUT_MS });
    },

    presignGet(key, expiresIn) {
      return presign('GET', key, expiresIn);
    },

    presignPut(key, expiresIn) {
      return presign('PUT', key, expiresIn);
    },
  };
}
