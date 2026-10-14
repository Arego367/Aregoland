/**
 * cloud-storage-adapter.ts — Eigenbau-Speicher-Adapter für den Wolke-Direkt-
 * Transfer (Aufgabe 524, Baustein 0; CEO 524aj Präzisierung 2, CEO 524aw).
 *
 * WARUM DIESES MODUL: Bisher laufen die Datei-Bytes der Ordner-Wolke über einen
 * Proxy auf unserem Server (`signaling-server/storage.js` + `/user-cloud-proxy`).
 * Das verstößt gegen die eiserne Regel (521 Verstoß 1+2, Aras 524p: „nicht mal
 * weiterleiten, dafür haben wir P2P"). Künftig spricht das GERÄT den Speicher
 * DIREKT an — und signiert/authentifiziert die Anfrage selbst mit den lokal
 * gehaltenen Zugangsdaten. Dieses Modul ist die einheitliche Adapter-Schicht
 * dafür: pro Protokoll ein SELBST gebauter Adapter, KEINE neue Fremd-Lib
 * (CEO 524aj: sonst hätten wir die Server-Lib nur auf den Client geschoben).
 *
 * EIGENBAU statt Fremd-Lib (Regel-B): Der Server-`storage.js` nutzte früher
 * `@aws-sdk/client-s3`, `webdav`, `ssh2-sftp-client` — alle drei sind inzwischen
 * raus (992a bzw. 536p). Diese Adapter hier sind reine Protokoll-Anbindung:
 *   • S3   — SigV4-Signer selbst gebaut (HMAC-SHA256-Kette, kanonische Anfrage),
 *            Pfad-Stil, Multipart-Upload + Range-GET. Reine Krypto/HTTP.
 *   • WebDAV — eigener HTTP-Client (PUT/GET mit Range/MKCOL/DELETE). Nur in der
 *            installierten App (Browser-CORS, Aras 524i/524n) über native/http.ts.
 *   • Google Drive — Drive-v3-REST direkt, Token client-seitig aus dem PKCE-Login
 *            (cloud-oauth-pkce.ts, A4). KEIN client_secret, kein Server.
 *   • OneDrive — deferred bis MS-Konto (Aras 524n) — bleibt vorerst Server-Weg.
 *
 * Die hier bewegten Bytes sind beim Eintreffen BEREITS verschlüsselt (cloud-crypto
 * bzw. space-cloud-crypto). Dieser Modul transportiert nur Bytes und kennt den
 * Klartext nie.
 *
 * Geheimnis-Haltung: Die Zugangsdaten kommen als `config` herein — der Aufrufer
 * (Resolver / Wiring-Schritt) zieht sie aus der client-seitigen, P2P-gesyncten
 * Quelle (providerAccountRef-Index bzw. cloud-access-sync), NIE vom Server. Dieser
 * Modul nimmt sie nur entgegen und signiert damit lokal.
 */

import { s3PathPrefixFor } from '@/app/lib/s3-endpoint';
import { isNativeHttpAvailable, nativeHttpRequest } from '@/app/lib/native/http';
import { getValidPkceAccessToken } from '@/app/lib/cloud-oauth-pkce';
import { writeBytes, readBytes, deleteBlob } from '@/app/lib/tauri-bridge';
import { isDesktopShell } from '@/app/lib/desktop-updater';

// ── Fehler ────────────────────────────────────────────────────────────────────

/** Error message a WebDAV/NextCloud adapter throws outside the installed app —
 *  the UI turns it into a sentence instead of showing the raw code. */
export const WEBDAV_NATIVE_REQUIRED = 'storage_adapter_webdav_native_required';

/** Anbieter ist gültig, aber auf dieser Plattform nicht direkt erreichbar
 *  (z.B. WebDAV im reinen Browser — braucht die installierte App). */
export class StorageAdapterUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageAdapterUnavailableError';
  }
}

/** Transport-/Protokoll-Fehler (Netz, HTTP-Status, unvollständige Config). */
export class StorageAdapterError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'StorageAdapterError';
  }
}

// ── Adapter-Schnittstelle (Baustein 0) ─────────────────────────────────────────

export type StorageProviderKind =
  | 's3'
  | 'custom-s3'
  | 'webdav'
  | 'nextcloud'
  | 'google-drive'
  | 'aregoland-desktop';

export interface StorageAdapterCapabilities {
  /**
   * Wiederaufnehmbarer Teil-Upload (S3 Multipart): unterbrochene Uploads setzen
   * am letzten bestätigten Teil fort. Sonst Voll-PUT (Neustart bei Abbruch).
   */
  resumableUpload: boolean;
  /** Range-GET (Teil-Download) — erlaubt stückweisen, wiederaufnehmbaren Download. */
  rangeDownload: boolean;
}

/** Laufende Multipart-Sitzung (nur S3). `parts` wächst pro hochgeladenem Teil. */
export interface MultipartSession {
  uploadId: string;
  parts: Array<{ partNumber: number; etag: string }>;
}

/**
 * Was ein HEAD/Metadaten-Aufruf über ein abgelegtes Objekt verrät — Grundlage der
 * Fingerabdruck-Prüfung vor dem lokalen Löschen (577e), OHNE die Bytes zu ziehen.
 *  - `size`   — Objekt-Größe in Byte (Content-Length).
 *  - `etag`   — S3/WebDAV-ETag (S3: MD5 bzw. MD5-Multipart-Summe). Anführungs-
 *               zeichen können enthalten sein; der Vergleicher entfernt sie.
 *  - `md5`    — expliziter MD5-Hex, wenn der Anbieter ihn separat liefert (Google
 *               Drive `md5Checksum`, Nextcloud `OC-Checksum: MD5:…`).
 */
export interface RemoteObjectHead {
  size?: number;
  etag?: string;
  md5?: string;
}

/** Wirft `412` bei bedingtem Schreiben (If-None-Match), wenn das Objekt schon da
 *  ist — der Motor wertet das als „schon vorhanden, überspringen" (577e). */
export interface ConditionalWrite {
  /** Nur schreiben, wenn das Objekt NICHT existiert (S3 `If-None-Match: *`). */
  ifNoneMatch?: boolean;
}

/**
 * Einheitliche Speicher-Schnittstelle, die der Transfer-Motor (Baustein 1,
 * `cloud-transfer-engine.ts`) treibt. Alle Methoden sprechen den Anbieter DIREKT
 * an — kein Server-Proxy.
 */
export interface StorageAdapter {
  readonly kind: StorageProviderKind;
  readonly capabilities: StorageAdapterCapabilities;

  /** Ganzes Objekt schreiben (kleine Dateien / Provider ohne Multipart). Mit
   *  `cond.ifNoneMatch` nur, wenn es noch nicht existiert (sonst wirft es `412`). */
  putWhole(key: string, body: Uint8Array, contentType: string, signal?: AbortSignal, cond?: ConditionalWrite): Promise<void>;
  /** Voll-Download. */
  getWhole(key: string, signal?: AbortSignal): Promise<Uint8Array>;
  /** Teil-Download der Bytes [start, end] (inklusive, 0-basiert). */
  getRange(key: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
  /** Objekt entfernen (idempotent — fehlendes Objekt ist kein Fehler). */
  delete(key: string, signal?: AbortSignal): Promise<void>;
  /**
   * Liegt das Objekt beim Anbieter? Nur Existenz-Prüfung (kein Byte-Download) —
   * Grundlage des Auslagern-Bereinigens (577d): „wirklich in der Wolke?". Optional:
   * Adapter ohne `exists` gelten als nicht-prüfbar (der Aufrufer bereinigt dann
   * nichts).
   */
  exists?(key: string, signal?: AbortSignal): Promise<boolean>;
  /**
   * Metadaten (Größe + Fingerabdruck) ohne Byte-Download — Grundlage der
   * Fingerabdruck-Prüfung vor dem lokalen Löschen (577e). `null` = nicht vorhanden.
   * Adapter ohne `head` gelten als nicht-prüfbar (der Aufrufer löscht dann nichts).
   */
  head?(key: string, signal?: AbortSignal): Promise<RemoteObjectHead | null>;

  // ── Multipart (nur wenn capabilities.resumableUpload) ───────────────────────
  createMultipart?(key: string, contentType: string, signal?: AbortSignal): Promise<MultipartSession>;
  uploadPart?(key: string, session: MultipartSession, partNumber: number, body: Uint8Array, signal?: AbortSignal): Promise<{ etag: string }>;
  /** Multipart abschließen. Mit `cond.ifNoneMatch` nur, wenn das Ziel-Objekt noch
   *  nicht existiert (sonst `412`). */
  completeMultipart?(key: string, session: MultipartSession, signal?: AbortSignal, cond?: ConditionalWrite): Promise<void>;
  abortMultipart?(key: string, session: MultipartSession, signal?: AbortSignal): Promise<void>;
}

// ── HTTP-Transport (nativ zuerst, sonst WebView-fetch) ──────────────────────────
//
// Wie cloud-backup-transfer.ts: in der nativen Hülle (Tauri) über den nativen
// HTTP-Client — am Browser-CORS vorbei. Sonst WebView-`fetch`. Eine normalisierte
// Antwort, damit alle Adapter dieselben Helfer nutzen.

interface AdapterHttpResponse {
  status: number;
  ok: boolean;
  /** Header mit kleingeschriebenen Schlüsseln. */
  headers: Record<string, string>;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
}

function lowerHeaders(h: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(h)) out[k.toLowerCase()] = h[k];
  return out;
}

async function httpSend(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: Uint8Array | null,
  signal?: AbortSignal,
): Promise<AdapterHttpResponse> {
  if (signal?.aborted) throw abortError();
  if (isNativeHttpAvailable()) {
    // GRENZE: Der native HTTP-Client (native/http.ts) nimmt (noch) kein
    // AbortSignal — eine laufende native Anfrage lässt sich nicht mitten im
    // Transfer abbrechen. Der Motor prüft den Abbruch zwischen den Chunks
    // (Multipart), sodass S3-Uploads/-Downloads zeitnah stoppen; ein Voll-PUT/
    // -GET läuft nativ zu Ende. Echte In-Flight-Abbruchbarkeit folgt, sobald
    // native/http.ts ein AbortSignal ins native_http_request-Command reicht.
    let res;
    try {
      res = await nativeHttpRequest({ method, url, headers, body: body ?? null });
    } catch (e) {
      throw new StorageAdapterError(`storage_adapter_network: ${e instanceof Error ? e.message : String(e)}`);
    }
    const bytes = res.body ?? new Uint8Array(0);
    return {
      status: res.status,
      ok: res.status >= 200 && res.status < 300,
      headers: lowerHeaders(res.headers ?? {}),
      bytes: async () => bytes,
      text: async () => new TextDecoder().decode(bytes),
    };
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: (body ?? undefined) as BodyInit | undefined, signal });
  } catch (e) {
    if (signal?.aborted) throw abortError();
    throw new StorageAdapterError(`storage_adapter_network: ${e instanceof Error ? e.message : String(e)}`);
  }
  const hdr: Record<string, string> = {};
  res.headers.forEach((v, k) => { hdr[k.toLowerCase()] = v; });
  return {
    status: res.status,
    ok: res.ok,
    headers: hdr,
    bytes: async () => new Uint8Array(await res.arrayBuffer()),
    text: async () => await res.text(),
  };
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

// ── Krypto-/Kodier-Helfer (SigV4) ───────────────────────────────────────────────

const ENC = new TextEncoder();
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return toHex(new Uint8Array(digest));
}

async function hmac(key: Uint8Array, msg: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, ENC.encode(msg) as BufferSource);
  return new Uint8Array(sig);
}

/** RFC-3986-Kodierung (strenger als encodeURIComponent — für kanonische Query). */
function encodeRfc3986(s: string): string {
  return encodeURIComponent(s).replace(/[!*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

/** S3-Key segmentweise kodieren (`/` als Trenner erhalten). */
function encodeS3Key(key: string): string {
  // 2941j: RFC 3986 wie der Query — SigV4 kodiert auch `!*'()` im Pfad.
  return key.split('/').map((seg) => encodeRfc3986(seg)).join('/');
}

function amzDateStamp(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString();
  const amzDate = iso.replace(/[:-]|\.\d{3}/g, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function canonicalQuery(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(params[k])}`)
    .join('&');
}

// ── S3-Adapter (SigV4, Pfad-Stil, Multipart + Range) ────────────────────────────

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  /** Kodierter Pfad-Vorsatz vor `/{bucket}` ('' oder `/minio`) — siehe s3-endpoint.ts. */
  pathPrefix?: string;
}

/** Liest + prüft die S3-Config aus einem rohen Provider-Config-Objekt. */
export function readS3Config(config: Record<string, unknown>): S3Config {
  const endpoint = String(config.endpoint ?? '').replace(/\/+$/, '');
  const bucket = String(config.bucket ?? '');
  const accessKey = String(config.accessKey ?? '');
  const secretKey = String(config.secretKey ?? '');
  const region = String(config.region ?? '') || 'us-east-1';
  if (!endpoint || !bucket || !accessKey || !secretKey) {
    throw new StorageAdapterError('storage_adapter_s3_config_incomplete');
  }
  return { endpoint, region, bucket, accessKey, secretKey, pathPrefix: s3PathPrefixFor(config) };
}

interface SignedS3Request {
  url: string;
  headers: Record<string, string>;
}

/**
 * Generischer SigV4-Signer (Pfad-Stil). Deckt Objekt-Anfragen (objectKey gesetzt,
 * optional Query für Multipart) UND Bucket-Level-Anfragen (objectKey leer) ab.
 * Signiert host/x-amz-content-sha256/x-amz-date — identisch zur erprobten
 * Backup-Signatur (cloud-backup-transfer.signS3Request), gegen den offiziellen
 * AWS-Vektor geprüft (tests/cloud-storage-adapter.smoke.mjs).
 */
async function signS3(args: {
  cfg: S3Config;
  method: string;
  objectKey: string;
  query?: Record<string, string>;
  payloadHash: string;
  now: Date;
}): Promise<SignedS3Request> {
  const { cfg, method, objectKey, payloadHash, now } = args;
  const endpointUrl = new URL(cfg.endpoint);
  const host = endpointUrl.host;
  const prefix = cfg.pathPrefix ?? '';
  const canonicalUri = objectKey
    ? `${prefix}/${encodeRfc3986(cfg.bucket)}/${encodeS3Key(objectKey)}`
    : `${prefix}/${encodeRfc3986(cfg.bucket)}`;
  const query = args.query ? canonicalQuery(args.query) : '';
  const { amzDate, dateStamp } = amzDateStamp(now);

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [method, canonicalUri, query, canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    await sha256Hex(ENC.encode(canonicalRequest)),
  ].join('\n');

  const kDate = await hmac(ENC.encode(`AWS4${cfg.secretKey}`), dateStamp);
  const kRegion = await hmac(kDate, cfg.region);
  const kService = await hmac(kRegion, 's3');
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = toHex(await hmac(kSigning, stringToSign));

  return {
    url: `${endpointUrl.origin}${canonicalUri}${query ? `?${query}` : ''}`,
    headers: {
      Authorization:
        `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    },
  };
}

function xmlTag(xml: string, tag: string): string | null {
  return xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? null;
}

/** Exportiert für Tests: erlaubt die Signatur-Gleichheit gegen die Referenz. */
export const __test = { signS3, canonicalQuery, encodeS3Key, EMPTY_SHA256 };

class S3Adapter implements StorageAdapter {
  readonly kind: StorageProviderKind = 's3';
  readonly capabilities: StorageAdapterCapabilities = { resumableUpload: true, rangeDownload: true };

  constructor(private readonly cfg: S3Config) {}

  async putWhole(key: string, body: Uint8Array, contentType: string, signal?: AbortSignal, cond?: ConditionalWrite): Promise<void> {
    const payloadHash = await sha256Hex(body);
    const signed = await signS3({ cfg: this.cfg, method: 'PUT', objectKey: key, payloadHash, now: new Date() });
    // If-None-Match wird (wie Range) NICHT signiert — S3 wertet es trotzdem aus:
    // `*` = nur schreiben, wenn der Schlüssel noch frei ist → sonst 412 (577e).
    const headers: Record<string, string> = { ...signed.headers, 'Content-Type': contentType || 'application/octet-stream' };
    if (cond?.ifNoneMatch) headers['If-None-Match'] = '*';
    const res = await httpSend('PUT', signed.url, headers, body, signal);
    if (!res.ok) throw new StorageAdapterError(`s3_put_${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  }

  async getWhole(key: string, signal?: AbortSignal): Promise<Uint8Array> {
    const signed = await signS3({ cfg: this.cfg, method: 'GET', objectKey: key, payloadHash: EMPTY_SHA256, now: new Date() });
    const res = await httpSend('GET', signed.url, signed.headers, null, signal);
    if (!res.ok) throw new StorageAdapterError(`s3_get_${res.status}`, res.status);
    return await res.bytes();
  }

  async getRange(key: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    const signed = await signS3({ cfg: this.cfg, method: 'GET', objectKey: key, payloadHash: EMPTY_SHA256, now: new Date() });
    // Range wird NICHT signiert (nicht in SignedHeaders) — S3 erlaubt das.
    const res = await httpSend('GET', signed.url, { ...signed.headers, Range: `bytes=${start}-${end}` }, null, signal);
    if (res.status !== 206 && res.status !== 200) throw new StorageAdapterError(`s3_range_${res.status}`, res.status);
    return await res.bytes();
  }

  async delete(key: string, signal?: AbortSignal): Promise<void> {
    const signed = await signS3({ cfg: this.cfg, method: 'DELETE', objectKey: key, payloadHash: EMPTY_SHA256, now: new Date() });
    const res = await httpSend('DELETE', signed.url, signed.headers, null, signal);
    if (!res.ok && res.status !== 404) throw new StorageAdapterError(`s3_delete_${res.status}`, res.status);
  }

  async exists(key: string, signal?: AbortSignal): Promise<boolean> {
    return (await this.head(key, signal)) !== null;
  }

  async head(key: string, signal?: AbortSignal): Promise<RemoteObjectHead | null> {
    const signed = await signS3({ cfg: this.cfg, method: 'HEAD', objectKey: key, payloadHash: EMPTY_SHA256, now: new Date() });
    const res = await httpSend('HEAD', signed.url, signed.headers, null, signal);
    if (res.status === 404) return null;
    if (!res.ok) throw new StorageAdapterError(`s3_head_${res.status}`, res.status);
    const len = res.headers['content-length'];
    return { etag: res.headers['etag'], size: len != null ? Number(len) : undefined };
  }

  async createMultipart(key: string, contentType: string, signal?: AbortSignal): Promise<MultipartSession> {
    const signed = await signS3({ cfg: this.cfg, method: 'POST', objectKey: key, query: { uploads: '' }, payloadHash: EMPTY_SHA256, now: new Date() });
    const res = await httpSend('POST', signed.url, { ...signed.headers, 'Content-Type': contentType || 'application/octet-stream' }, null, signal);
    if (!res.ok) throw new StorageAdapterError(`s3_create_multipart_${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
    const uploadId = xmlTag(await res.text(), 'UploadId');
    if (!uploadId) throw new StorageAdapterError('s3_create_multipart_no_upload_id');
    return { uploadId, parts: [] };
  }

  async uploadPart(key: string, session: MultipartSession, partNumber: number, body: Uint8Array, signal?: AbortSignal): Promise<{ etag: string }> {
    const payloadHash = await sha256Hex(body);
    const signed = await signS3({
      cfg: this.cfg, method: 'PUT', objectKey: key,
      query: { partNumber: String(partNumber), uploadId: session.uploadId },
      payloadHash, now: new Date(),
    });
    const res = await httpSend('PUT', signed.url, signed.headers, body, signal);
    if (!res.ok) throw new StorageAdapterError(`s3_upload_part_${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
    const etag = res.headers['etag'];
    if (!etag) throw new StorageAdapterError('s3_upload_part_no_etag');
    return { etag };
  }

  async completeMultipart(key: string, session: MultipartSession, signal?: AbortSignal, cond?: ConditionalWrite): Promise<void> {
    const sorted = [...session.parts].sort((a, b) => a.partNumber - b.partNumber);
    const xml =
      '<CompleteMultipartUpload>' +
      sorted.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`).join('') +
      '</CompleteMultipartUpload>';
    const bodyBytes = ENC.encode(xml);
    const payloadHash = await sha256Hex(bodyBytes);
    const signed = await signS3({
      cfg: this.cfg, method: 'POST', objectKey: key,
      query: { uploadId: session.uploadId }, payloadHash, now: new Date(),
    });
    // Bedingter Abschluss: nur als Zielobjekt landen, wenn der Schlüssel frei ist
    // (S3 seit Ende 2024; Ceph ignoriert es ggf. → harmlos, gleiche Bytes) (577e).
    const headers: Record<string, string> = { ...signed.headers, 'Content-Type': 'application/xml' };
    if (cond?.ifNoneMatch) headers['If-None-Match'] = '*';
    const res = await httpSend('POST', signed.url, headers, bodyBytes, signal);
    if (!res.ok) throw new StorageAdapterError(`s3_complete_multipart_${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
    // S3 kann einen 200 mit eingebettetem <Error> liefern — defensiv prüfen.
    const text = await res.text();
    if (/<Error>/.test(text)) throw new StorageAdapterError(`s3_complete_multipart_error: ${text.slice(0, 200)}`);
  }

  async abortMultipart(key: string, session: MultipartSession, signal?: AbortSignal): Promise<void> {
    const signed = await signS3({
      cfg: this.cfg, method: 'DELETE', objectKey: key,
      query: { uploadId: session.uploadId }, payloadHash: EMPTY_SHA256, now: new Date(),
    });
    const res = await httpSend('DELETE', signed.url, signed.headers, null, signal);
    if (!res.ok && res.status !== 404) throw new StorageAdapterError(`s3_abort_multipart_${res.status}`, res.status);
  }
}

// ── WebDAV-Adapter (Eigenbau HTTP, nur installierte App) ────────────────────────
//
// PUT (ganzes Objekt) / GET (mit Range) / MKCOL (Eltern-Ordner) / DELETE. Basic-
// Auth mit dem lokal gehaltenen Benutzer/Passwort. Kein Multipart (WebDAV kennt
// keins) → Voll-PUT, Neustart bei Abbruch. Range-GET wird unterstützt.
//
// Nur nativ: ein reiner Browser-Tab darf fremde WebDAV-Server per CORS nicht
// ansprechen (Aras 524i/524n). Ohne native Hülle wirft der Adapter klar.

export interface WebDavConfig {
  url: string;
  username: string;
  password: string;
}

function utf8Base64(s: string): string {
  const bytes = ENC.encode(s);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

class WebDavAdapter implements StorageAdapter {
  readonly kind: StorageProviderKind;
  readonly capabilities: StorageAdapterCapabilities = { resumableUpload: false, rangeDownload: true };
  private readonly baseUrl: string;
  private readonly authHeader: string;

  constructor(cfg: WebDavConfig, kind: StorageProviderKind = 'webdav') {
    if (!cfg.url || !cfg.username) throw new StorageAdapterError('storage_adapter_webdav_config_incomplete');
    this.kind = kind;
    this.baseUrl = cfg.url.replace(/\/+$/, '');
    this.authHeader = `Basic ${utf8Base64(`${cfg.username}:${cfg.password || ''}`)}`;
  }

  private requireNative(): void {
    if (!isNativeHttpAvailable()) {
      throw new StorageAdapterUnavailableError(WEBDAV_NATIVE_REQUIRED);
    }
  }

  private pathUrl(key: string): string {
    const rel = key.split('/').map((s) => encodeURIComponent(s)).join('/');
    return `${this.baseUrl}/${rel}`;
  }

  /** Eltern-Ordner per MKCOL anlegen (`/a/b/c.bin` → `/a`, `/a/b`). 405/409 = existiert schon. */
  private async ensureParents(key: string, signal?: AbortSignal): Promise<void> {
    const segs = key.split('/').filter(Boolean);
    let cur = '';
    for (let i = 0; i < segs.length - 1; i++) {
      cur += (cur ? '/' : '') + encodeURIComponent(segs[i]);
      const res = await httpSend('MKCOL', `${this.baseUrl}/${cur}`, { Authorization: this.authHeader }, null, signal);
      if (!res.ok && res.status !== 405 && res.status !== 409 && res.status !== 301) {
        throw new StorageAdapterError(`webdav_mkcol_${res.status}`, res.status);
      }
    }
  }

  async putWhole(key: string, body: Uint8Array, contentType: string, signal?: AbortSignal, cond?: ConditionalWrite): Promise<void> {
    this.requireNative();
    await this.ensureParents(key, signal);
    const headers: Record<string, string> = {
      Authorization: this.authHeader,
      'Content-Type': contentType || 'application/octet-stream',
    };
    if (cond?.ifNoneMatch) headers['If-None-Match'] = '*'; // RFC 7232 — Server, die es können, antworten 412
    const res = await httpSend('PUT', this.pathUrl(key), headers, body, signal);
    if (!res.ok) throw new StorageAdapterError(`webdav_put_${res.status}`, res.status);
  }

  async getWhole(key: string, signal?: AbortSignal): Promise<Uint8Array> {
    this.requireNative();
    const res = await httpSend('GET', this.pathUrl(key), { Authorization: this.authHeader }, null, signal);
    if (!res.ok) throw new StorageAdapterError(`webdav_get_${res.status}`, res.status);
    return await res.bytes();
  }

  async getRange(key: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    this.requireNative();
    const res = await httpSend('GET', this.pathUrl(key), {
      Authorization: this.authHeader,
      Range: `bytes=${start}-${end}`,
    }, null, signal);
    if (res.status !== 206 && res.status !== 200) throw new StorageAdapterError(`webdav_range_${res.status}`, res.status);
    return await res.bytes();
  }

  async delete(key: string, signal?: AbortSignal): Promise<void> {
    this.requireNative();
    const res = await httpSend('DELETE', this.pathUrl(key), { Authorization: this.authHeader }, null, signal);
    if (!res.ok && res.status !== 404) throw new StorageAdapterError(`webdav_delete_${res.status}`, res.status);
  }

  async exists(key: string, signal?: AbortSignal): Promise<boolean> {
    return (await this.head(key, signal)) !== null;
  }

  async head(key: string, signal?: AbortSignal): Promise<RemoteObjectHead | null> {
    this.requireNative();
    const res = await httpSend('HEAD', this.pathUrl(key), { Authorization: this.authHeader }, null, signal);
    if (res.status === 404) return null;
    if (!res.ok) throw new StorageAdapterError(`webdav_head_${res.status}`, res.status);
    const len = res.headers['content-length'];
    // Nextcloud liefert oft `OC-Checksum: MD5:<hex> SHA1:<hex>` — den MD5-Teil
    // ziehen wir als verlässlichen Fingerabdruck (sonst nur ETag, server-definiert).
    let md5: string | undefined;
    const oc = res.headers['oc-checksum'];
    const m = oc ? oc.match(/MD5:([0-9a-fA-F]{32})/) : null;
    if (m) md5 = m[1];
    return { etag: res.headers['etag'], size: len != null ? Number(len) : undefined, md5 };
  }
}

// ── Google-Drive-Adapter (Drive v3 REST, PKCE-Token client-seitig) ──────────────
//
// Token kommt aus dem client-seitigen PKCE-Login (cloud-oauth-pkce.ts, A4) —
// `getValidPkceAccessToken(accountId)` erneuert bei Bedarf direkt bei Google. KEIN
// Server, kein client_secret. Drive kennt keinen presigned/Multipart-Teil-Upload
// im S3-Sinn → Voll-Upload (multipart/related), Range-GET beim Download. Dateien
// werden per `appProperties.aregolandStorageKey` wiedergefunden (wie der bisherige
// Server-Adapter, damit Bestände kompatibel bleiben).

const DRIVE_BASE = 'https://www.googleapis.com';

class GoogleDriveAdapter implements StorageAdapter {
  readonly kind: StorageProviderKind = 'google-drive';
  readonly capabilities: StorageAdapterCapabilities = { resumableUpload: false, rangeDownload: true };

  constructor(private readonly accountId: string) {
    if (!accountId) throw new StorageAdapterError('storage_adapter_gdrive_no_account');
  }

  private async token(): Promise<string> {
    const t = await getValidPkceAccessToken(this.accountId);
    if (!t) throw new StorageAdapterError('storage_adapter_gdrive_no_token');
    return t;
  }

  private async findId(key: string, signal?: AbortSignal): Promise<string | null> {
    const q = encodeURIComponent(`appProperties has { key='aregolandStorageKey' and value='${key.replace(/'/g, "\\'")}' } and trashed=false`);
    const res = await httpSend('GET', `${DRIVE_BASE}/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`, {
      Authorization: `Bearer ${await this.token()}`,
    }, null, signal);
    if (!res.ok) throw new StorageAdapterError(`gdrive_find_${res.status}`, res.status);
    const json = JSON.parse(await res.text()) as { files?: Array<{ id: string }> };
    return json.files && json.files.length ? json.files[0].id : null;
  }

  async putWhole(key: string, body: Uint8Array, contentType: string, signal?: AbortSignal, cond?: ConditionalWrite): Promise<void> {
    // 2949s (2949h item 3): a failed lookup is not „not there". Swallowed, it
    // created a second Drive file under the same key (the next lookup then
    // picked either one), so the error goes up and the write is tried again.
    const existing = await this.findId(key, signal);
    // Drive kennt kein If-None-Match — wir setzen die Bedingung selbst durch:
    // existiert das Objekt schon, melden wir 412 (= „schon da, überspringen", 577e).
    if (existing && cond?.ifNoneMatch) throw new StorageAdapterError('gdrive_precondition_exists', 412);
    if (existing) {
      const res = await httpSend('PATCH', `${DRIVE_BASE}/upload/drive/v3/files/${existing}?uploadType=media`, {
        Authorization: `Bearer ${await this.token()}`,
        'Content-Type': contentType || 'application/octet-stream',
      }, body, signal);
      if (!res.ok) throw new StorageAdapterError(`gdrive_update_${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
      return;
    }
    const metadata = {
      name: key.split('/').pop() || key,
      appProperties: { aregolandStorageKey: key },
    };
    const boundary = `aregoland-${Date.now().toString(36)}-${toHex(crypto.getRandomValues(new Uint8Array(8)))}`;
    const head = ENC.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify(metadata) +
      `\r\n--${boundary}\r\nContent-Type: ${contentType || 'application/octet-stream'}\r\n\r\n`,
    );
    const tail = ENC.encode(`\r\n--${boundary}--\r\n`);
    const merged = new Uint8Array(head.length + body.length + tail.length);
    merged.set(head, 0);
    merged.set(body, head.length);
    merged.set(tail, head.length + body.length);
    const res = await httpSend('POST', `${DRIVE_BASE}/upload/drive/v3/files?uploadType=multipart`, {
      Authorization: `Bearer ${await this.token()}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    }, merged, signal);
    if (!res.ok) throw new StorageAdapterError(`gdrive_upload_${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  }

  async getWhole(key: string, signal?: AbortSignal): Promise<Uint8Array> {
    const id = await this.findId(key, signal);
    if (!id) throw new StorageAdapterError(`gdrive_not_found:${key}`, 404);
    const res = await httpSend('GET', `${DRIVE_BASE}/drive/v3/files/${id}?alt=media`, {
      Authorization: `Bearer ${await this.token()}`,
    }, null, signal);
    if (!res.ok) throw new StorageAdapterError(`gdrive_download_${res.status}`, res.status);
    return await res.bytes();
  }

  async getRange(key: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    const id = await this.findId(key, signal);
    if (!id) throw new StorageAdapterError(`gdrive_not_found:${key}`, 404);
    const res = await httpSend('GET', `${DRIVE_BASE}/drive/v3/files/${id}?alt=media`, {
      Authorization: `Bearer ${await this.token()}`,
      Range: `bytes=${start}-${end}`,
    }, null, signal);
    if (res.status !== 206 && res.status !== 200) throw new StorageAdapterError(`gdrive_range_${res.status}`, res.status);
    return await res.bytes();
  }

  async delete(key: string, signal?: AbortSignal): Promise<void> {
    // 2949s: same here — a failed lookup reported „deleted" for a file that
    // stayed. Only a lookup that answered „none" is a finished delete.
    const id = await this.findId(key, signal);
    if (!id) return;
    const res = await httpSend('DELETE', `${DRIVE_BASE}/drive/v3/files/${id}`, {
      Authorization: `Bearer ${await this.token()}`,
    }, null, signal);
    if (!res.ok && res.status !== 404) throw new StorageAdapterError(`gdrive_delete_${res.status}`, res.status);
  }

  async exists(key: string, signal?: AbortSignal): Promise<boolean> {
    return (await this.findId(key, signal)) !== null;
  }

  async head(key: string, signal?: AbortSignal): Promise<RemoteObjectHead | null> {
    // Drive liefert den vollen Datei-MD5 als `md5Checksum` (auch bei großen
    // Dateien) — verlässlicher Fingerabdruck ohne Byte-Download (577e).
    const q = encodeURIComponent(`appProperties has { key='aregolandStorageKey' and value='${key.replace(/'/g, "\\'")}' } and trashed=false`);
    const res = await httpSend('GET', `${DRIVE_BASE}/drive/v3/files?q=${q}&fields=files(id,size,md5Checksum)&spaces=drive`, {
      Authorization: `Bearer ${await this.token()}`,
    }, null, signal);
    if (!res.ok) throw new StorageAdapterError(`gdrive_head_${res.status}`, res.status);
    const json = JSON.parse(await res.text()) as { files?: Array<{ id: string; size?: string; md5Checksum?: string }> };
    const f = json.files && json.files.length ? json.files[0] : null;
    if (!f) return null;
    return { md5: f.md5Checksum, size: f.size != null ? Number(f.size) : undefined };
  }
}

// ── Aregoland-Desktop-Adapter (Wolke-Ordner auf dem eigenen PC) ─────────────────
//
// Der Anbieter „eigener PC" hat keinen Server und kein Protokoll: der Speicher ist
// ein Ordner auf der Platte, den der Nutzer beim Erststart der Desktop-Hülle wählt.
// Dieser Adapter setzt die Adapter-Schnittstelle direkt auf die lokale Datei-Schicht
// der Hülle (`tauri-bridge.ts` → Rust-Commands `desktop_write_file`/`_read_file`/
// `_delete_file`). KEIN Server ist beteiligt — weder für Bytes noch für einen
// Marker/eine Adresse (der frühere Weg lief über server-gemintete
// `tauri-bridge:<key>`-URLs; der Aussteller fiel mit A6b weg).
//
// Läuft NUR in der Desktop-Hülle (`isDesktopShell()` = Tauri UND nicht die
// Android-Hülle — die läuft ebenfalls auf Tauri, hat aber keinen Wolke-Ordner):
// sonst gibt es die Datei-Schicht nicht und die Methoden werfen
// `StorageAdapterUnavailableError` (wie WebDAV ohne native Hülle).
//
// Von einem ANDEREN Gerät aus: In der Haus-Wolke erreicht ein Mitglied den Ordner
// über das bestehende Mitglied→Brücke-Relay (der PC ist die Brücke). In der
// Nutzer-Wolke gibt es diesen Weg noch nicht — die Cross-Device-Brücke über den
// Server hat seit A6b keinen Token-Aussteller mehr; bis dahin ist „eigener PC"
// dort ein Ein-Geräte-Speicher und die Oberfläche sagt das ehrlich.
//
// GERÄTE-BINDUNG: Ein Ketten-Eintrag trägt in seiner Config die Geräte-ID des PCs,
// auf dem er eingerichtet wurde (`desktop_device_id`). Ohne diese Bindung würde ein
// ZWEITER eigener PC (oder eine zweite Haus-Brücke) denselben Ketten-Eintrag als
// „mein lokaler Ordner" lesen und die Dateien auf zwei Platten verstreuen — jedes
// Gerät fände dann nur seine Hälfte wieder. Fehlt das Feld (Altbestand), gilt der
// Eintrag als lokal.
//
// KEIN `exists`/`head`: Für den Fingerabdruck bräuchte die Hülle einen eigenen
// Rust-Befehl; ohne ihn gilt der Adapter als nicht-prüfbar und der Bereinigen-Loop
// (10.20) gibt hier konservativ nichts frei — das ist die dokumentierte Linie.

/** Config-Feld, das einen `aregoland-desktop`-Ketten-Eintrag an genau einen PC bindet. */
export const DESKTOP_SLOT_DEVICE_FIELD = 'desktop_device_id';

/** Geräte-ID, an die ein Desktop-Ketten-Eintrag gebunden ist (`null` = Altbestand). */
export function desktopSlotDeviceId(config: Record<string, unknown> | null | undefined): string | null {
  const raw = config && typeof config === 'object' ? config[DESKTOP_SLOT_DEVICE_FIELD] : null;
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

/**
 * Gehört dieser Desktop-Ketten-Eintrag dem Gerät `myDeviceId`? Ungebundene
 * Einträge (Altbestand) zählen als eigene; ein fremd gebundener Eintrag liegt auf
 * einem ANDEREN PC und darf hier weder gelesen noch beschrieben werden.
 */
export function isDesktopSlotForDevice(
  config: Record<string, unknown> | null | undefined,
  myDeviceId: string,
): boolean {
  const bound = desktopSlotDeviceId(config);
  return bound === null || bound === myDeviceId;
}

/**
 * Welche Bindung bekommt ein „eigener PC"-Ketten-Eintrag beim Speichern?
 * Reihenfolge: eine mitgereiste Bindung bleibt, sonst die schon im Ordner
 * hinterlegte, sonst — und NUR in der Desktop-Hülle — dieses Gerät.
 *
 * Der letzte Punkt ist der wichtige: ein Handy oder Browser, das die Kette bloß
 * umsortiert, darf die Bindung NIEMALS auf sich umbiegen. Es hat keinen
 * Wolke-Ordner; der Eintrag zeigte danach auf ein Gerät ohne Speicher und die
 * Dateien wären auf dem echten PC nicht mehr auffindbar. `null` = (noch) keine
 * Bindung schreiben.
 */
export function resolveDesktopSlotBinding(args: {
  /** Bindung, die mit der Eingabe-Config hereinkam. */
  incoming: string | null;
  /** Bindung, die für diesen Ordner schon gespeichert ist. */
  existing: string | null;
  /** Geräte-ID dieses Geräts. */
  myDeviceId: string;
  /** Läuft dieses Gerät als Desktop-Hülle (hat es also einen Wolke-Ordner)? */
  isDesktopShell: boolean;
}): string | null {
  if (args.incoming) return args.incoming;
  if (args.existing) return args.existing;
  return args.isDesktopShell && args.myDeviceId ? args.myDeviceId : null;
}

function desktopError(op: string, err: unknown): StorageAdapterError {
  const msg = err instanceof Error ? err.message : String(err);
  // Rust reicht `std::io::Error` als Text durch. „nicht gefunden" ist auf Linux/
  // macOS wie auf Windows `os error 2` (Windows zusätzlich `os error 3` für einen
  // fehlenden Ordner im Pfad) — das bilden wir auf 404 ab, damit Aufrufer „liegt
  // nicht (mehr) da" von einem echten Fehler unterscheiden können.
  const notFound = /os error (2|3)\b|no such file|cannot find the (file|path)/i.test(msg);
  return new StorageAdapterError(`desktop_${op}: ${msg}`, notFound ? 404 : undefined);
}

class AregolandDesktopAdapter implements StorageAdapter {
  readonly kind: StorageProviderKind = 'aregoland-desktop';
  // Kein Multipart und kein Teil-Lesen: die Datei-Schicht schreibt/liest ganze
  // Dateien. Ein Abbruch kostet nur einen erneuten Plattenzugriff, kein Netz.
  readonly capabilities: StorageAdapterCapabilities = { resumableUpload: false, rangeDownload: false };

  private requireLocalApp(): void {
    // `isDesktopShell()`, NICHT `isTauri()`: die Android-Hülle läuft ebenfalls auf
    // Tauri, hat aber keinen Wolke-Ordner. Sonst hielte sich ein Handy für den PC.
    if (!isDesktopShell()) {
      throw new StorageAdapterUnavailableError('storage_adapter_desktop_app_required');
    }
  }

  async putWhole(key: string, body: Uint8Array, contentType: string, signal?: AbortSignal, cond?: ConditionalWrite): Promise<void> {
    this.requireLocalApp();
    void contentType; // eine Datei auf der Platte hat keinen Content-Type
    // `ifNoneMatch` (577e) lässt sich hier nicht durchsetzen — ohne Existenz-Befehl
    // in der Hülle wüssten wir nicht, ob die Datei schon liegt. Erneutes Schreiben
    // derselben Bytes auf die eigene Platte ist harmlos (kein fremder Speicher,
    // kein Egress), also schreiben wir schlicht.
    void cond;
    if (signal?.aborted) throw abortError();
    try {
      await writeBytes(key, body);
    } catch (err) {
      throw desktopError('put', err);
    }
  }

  async getWhole(key: string, signal?: AbortSignal): Promise<Uint8Array> {
    this.requireLocalApp();
    if (signal?.aborted) throw abortError();
    try {
      return await readBytes(key);
    } catch (err) {
      throw desktopError('get', err);
    }
  }

  async getRange(key: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    // Die Datei-Schicht kennt kein Teil-Lesen. Weil sie auf der eigenen Platte
    // sitzt, ist Voll-Lesen + Ausschneiden korrekt (kein Egress, keine Kosten) —
    // `capabilities.rangeDownload` bleibt trotzdem false, damit der Transfer-Motor
    // gar nicht erst stückelt.
    const all = await this.getWhole(key, signal);
    // Liegt der Anfang hinter dem Datei-Ende, ist die Datei kürzer als erwartet.
    // Ein leeres Stück zurückzugeben wäre still falsch: der Motor rückt dann um 0
    // vor und liefert am Ende einen nullgefüllten Puffer in Soll-Größe aus. Lieber
    // laut abbrechen.
    if (start > 0 && start >= all.length) {
      throw new StorageAdapterError(`desktop_range_beyond_eof:${start}>=${all.length}`, 416);
    }
    // Eigene Kopie statt View: ein View hielte den Puffer der GANZEN Datei am Leben.
    return all.slice(start, Math.min(end + 1, all.length));
  }

  async delete(key: string, signal?: AbortSignal): Promise<void> {
    this.requireLocalApp();
    if (signal?.aborted) throw abortError();
    try {
      await deleteBlob(key); // idempotent: fehlende Datei ist kein Fehler
    } catch (err) {
      throw desktopError('delete', err);
    }
  }
}

// ── Resolver ────────────────────────────────────────────────────────────────────

/**
 * Baut den passenden Direkt-Transfer-Adapter aus Provider-Kennung + (lokal
 * gehaltener) Config. Gibt `null` für Anbieter, die den Direkt-Weg (noch) nicht
 * können — der Aufrufer (Wiring) fällt dann graceful auf den Server-Proxy zurück,
 * solange der noch lebt (bis A6b/524ak).
 *
 * Nicht-direkt (null): 'onedrive' (deferred bis MS-Konto, Aras 524n),
 * unbekannte Provider.
 */
export function resolveStorageAdapter(provider: string, config: Record<string, unknown>): StorageAdapter | null {
  switch (provider) {
    case 's3':
    case 'custom-s3':
      return new S3Adapter(readS3Config(config));
    case 'webdav':
      return new WebDavAdapter({
        url: String(config.url ?? ''),
        username: String(config.username ?? ''),
        password: String(config.password ?? ''),
      }, 'webdav');
    case 'nextcloud': {
      const base = String(config.url ?? '').replace(/\/+$/, '');
      const user = String(config.username ?? '');
      const davUrl = `${base}/remote.php/dav/files/${encodeURIComponent(user)}`;
      return new WebDavAdapter({ url: davUrl, username: user, password: String(config.password ?? '') }, 'nextcloud');
    }
    case 'google-drive':
      return new GoogleDriveAdapter(String(config.accountId ?? config.account_id ?? ''));
    case 'aregoland-desktop':
      // Wolke-Ordner auf dem eigenen PC. Der Aufrufer (Wiring) prüft vorher die
      // Geräte-Bindung (`isDesktopSlotForDevice`) — hier kommt nur an, was zu
      // diesem PC gehört; ohne Desktop-Hülle werfen die Methoden sauber.
      return new AregolandDesktopAdapter();
    default:
      return null;
  }
}

/**
 * Does this provider need the installed app (native HTTP) on THIS platform?
 * True only for WebDAV/NextCloud in the plain browser: their servers cannot be
 * reached there at all, so the UI says so before anyone fills in a form.
 */
export function needsInstalledApp(provider: string): boolean {
  return (provider === 'webdav' || provider === 'nextcloud') && !isNativeHttpAvailable();
}

/**
 * Kann dieser Anbieter auf DIESER Plattform direkt übertragen? WebDAV/NextCloud
 * brauchen die installierte App (native HTTP); S3 + Google Drive gehen auch im
 * Browser (CORS-fähig bzw. konfigurierbar). Der eigene PC geht nur IN der
 * Desktop-Hülle (dort liegt der Ordner) — von einem anderen Gerät aus führt der
 * Weg über die Cross-Device-Brücke, nicht über diesen Adapter. Hilft dem Wiring,
 * vorab zu entscheiden, ob der Motor genutzt wird oder der Server-Proxy.
 */
export function isDirectTransferSupported(provider: string): boolean {
  switch (provider) {
    case 's3':
    case 'custom-s3':
    case 'google-drive':
      return true;
    case 'webdav':
    case 'nextcloud':
      return !needsInstalledApp(provider);
    case 'aregoland-desktop':
      return isDesktopShell();
    default:
      return false; // onedrive/unbekannt → Server-Proxy bis Folge-Welle
  }
}

/**
 * Lebt dieser Anbieter vollständig client-seitig? Also: gibt es für ihn einen
 * Eigenbau-Adapter, sodass seine Metadaten index-only geführt werden und seine
 * Bytes von einem geeigneten Gerät direkt bewegt werden können?
 *
 * ABGRENZUNG zu `isDirectTransferSupported`: Das dort ist die Frage „komme ICH
 * GERADE direkt an den Speicher?" — sie hängt an der Plattform (WebDAV nur in der
 * installierten App, „eigener PC" nur in der Desktop-Hülle). Für die METADATEN
 * ist das die falsche Frage: die Datei-Zeile entsteht auch dann client-seitig,
 * wenn die Bytes über eine Brücke bzw. den PC gelaufen sind. Führe man dort die
 * Plattform-Frage, liefe ein Mitglied am Handy nach einem geglückten Brücken-
 * Upload in den Server-Commit — und der ist mit A6b weg: die Bytes lägen beim
 * Anbieter, die Datei-Zeile entstünde nie.
 */
export function isClientSideProvider(provider: string): boolean {
  switch (provider) {
    case 's3':
    case 'custom-s3':
    case 'google-drive':
    case 'webdav':
    case 'nextcloud':
    case 'aregoland-desktop':
      return true;
    default:
      return false; // onedrive/sftp/unbekannt — kein Eigenbau-Adapter
  }
}
