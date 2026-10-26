/**
 * Aregoland — Cloud-Geräteabgleich: Byte-Transfer (Aufgabe 486l, Variante C)
 *
 * Lädt die verschlüsselten Backup-Pakete (BKv1, `cloud-crypto.ts`) DIREKT vom
 * Gerät in die EIGENE Cloud des Nutzers hoch/runter — am Aregoland-Server VORBEI.
 *
 * WARUM CLIENT-DIREKT (und nicht über den Server-Proxy wie die normale Wolke):
 * Der normale Wolke-Transfer (`cloud-api.ts`, `/user-cloud-file/upload-url`) lässt
 * den SERVER die signierte Upload-Adresse ausstellen — das geht nur, weil der
 * Server die Cloud-Zugangsdaten kennt. Genau das verbietet Aras' Entscheidung 486k
 * (Variante C): Der Cloud-Zugang wird NUR P2P E2E zwischen den eigenen Geräten
 * verteilt (`cloud-access-sync.ts`) und darf den Server NIE erreichen. Also signiert
 * hier das GERÄT die Anfrage selbst mit dem lokal gehaltenen Zugang und spricht den
 * Anbieter (z.B. Hetzner Object Storage) direkt an. Der Server sieht WEDER Bytes
 * NOCH Zugangsdaten NOCH eine Liste der Pakete (486t: der frühere Server-Index ist
 * komplett entfernt — keine Metadaten über die Existenz von Backup-Paketen). Das
 * wahrt die verschärfte eiserne Regel.
 *
 * 486t — DISCOVERY OHNE SERVER: `listBackupObjects` listet das eigene Cloud-
 * Schließfach DIREKT am Anbieter (S3 ListObjectsV2), damit ein Gerät auch ohne
 * jeden P2P-Partner sieht, welche Pakete vorliegen („gar kein anderes Gerät da" aus
 * 486t). Das ist die eigene Cloud des Nutzers, KEIN Server.
 *
 * PLATTFORM-REICHWEITE (ehrlich): Unterstützt ist ein S3-kompatibler Anbieter
 * (`custom-s3`, z.B. Hetzner Object Storage). Der HTTP-Transport läuft über
 * {@link s3Fetch}:
 *   • NATIVE Hülle (Tauri-Desktop/Windows, Android — Aufgabe 486v): über den
 *     nativen HTTP-Client (`native/http.ts`), NICHT über WebView-`fetch`. Damit
 *     greift KEINE Browser-CORS-Policy — es braucht GAR KEIN CORS am Bucket. Das ist
 *     der Pfad, den Aras (beide Geräte nativ) nutzt.
 *   • Reiner BROWSER: nur `fetch`, das der CORS-Policy unterliegt — der Bucket
 *     braucht dann eine CORS-Freigabe für die App-Herkunft. Das ist der Randfall.
 * WebDAV ist weiter nicht angebunden (eigenes Protokoll, kein SigV4) und
 * wirft einen klaren {@link BackupTransferUnavailableError}. So baut der
 * Sicherungs-Motor (486c) auf einer ehrlichen Grundlage auf und die UI kann
 * unpassende Anbieter aussperren.
 *
 * Die Pakete sind beim Eintreffen hier BEREITS verschlüsselt (BKv1) — dieser Modul
 * transportiert nur Bytes und kennt den Klartext nie.
 */

import type { BackupCloudAccessSync } from '@/app/lib/cloud-access-sync';
import { getBackupCloudAccess } from '@/app/lib/cloud-access-sync';
import { s3EndpointParts } from '@/app/lib/s3-endpoint';
import { providerUrlParts } from '@/app/lib/cloud-provider-url';
import { queryCard, queryCardOr, CoreCard } from '@/app/lib/core/app-core';
import { isNativeHttpAvailable, nativeHttpRequest } from '@/app/lib/native/http';
import { throughTransferGate } from '@/app/lib/transfer-gate';

// 3835az: the transfer's rules — which provider it reaches, the access read
// into an S3 config, the SigV4 signature, the listing read from its XML, what
// counts as a network error — are the core's
// (`core/src/cards/cloud/backup_transfer.rs`, card 10 10.42). Here stay the
// request itself, its time limit, the transfer gate and the body's hash.
function rules<T>(q: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Cloud, { backupTransfer: q });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const uri = msg.indexOf('URIError: ');
    if (uri >= 0) throw new URIError(msg.slice(uri + 'URIError: '.length));
    throw err;
  }
}

/** Anbieter ist gültig, aber auf dieser Plattform nicht direkt erreichbar (z.B. WebDAV im Browser). */
export class BackupTransferUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupTransferUnavailableError';
  }
}

/** Transport-Fehler (Netz, HTTP-Status, fehlende Zugangsdaten). */
export class BackupTransferError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'BackupTransferError';
  }
}

/** Kein Cloud-Zugang lokal hinterlegt (weder manuell eingetragen noch P2P empfangen). */
export class BackupTransferNoAccessError extends BackupTransferError {
  constructor() {
    super('backup_transfer_no_cloud_access');
    this.name = 'BackupTransferNoAccessError';
  }
}

/**
 * Marker im Fehlertext: die Anfrage hat den Anbieter NIE erreicht. Bei
 * client-direktem S3 ist das fast immer eine fehlende CORS-Freigabe am Bucket
 * (seltener ein echtes Netz-Aus). Steckt im `message`, damit der String diesen
 * Fehler auch dann noch trägt, wenn die Engine ihn (per `err.message`) zu Text
 * reduziert — so kann die UI eine verständliche CORS-Meldung zeigen statt „failed".
 */
export const BACKUP_TRANSFER_NETWORK_CODE = 'backup_transfer_network';

/** Erkennt einen Netz-/CORS-Fehler in einem (ggf. zu String reduzierten) Fehler. */
export function isBackupTransferNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  // Asked after a run, which waited for the core; before it, nothing ran.
  return queryCardOr<boolean, boolean>(CoreCard.Cloud, { backupTransfer: { q: 'isNetwork', message } }, false);
}

function resolveAccess(access?: BackupCloudAccessSync): BackupCloudAccessSync {
  const a = access ?? getBackupCloudAccess();
  if (!a) throw new BackupTransferNoAccessError();
  return a;
}

// ── S3-kompatibler Direkt-Transfer (AWS Signature V4) ─────────────────────────
//
// Der einzige Anbieter-Typ, den ein reiner Browser ohne Server-Proxy direkt
// ansprechen kann. Wir signieren jede Anfrage selbst (SigV4) mit dem lokal
// gehaltenen Access-/Secret-Key und PUT/GET/DELETE-en das Objekt direkt am
// Bucket. Pfad-Stil (`{endpoint}/{bucket}/{key}`) — am breitesten kompatibel
// (Hetzner, MinIO, generische S3), CORS-freundlich konfigurierbar.

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  /** Kodierter Pfad-Vorsatz vor `/{bucket}` — siehe s3-endpoint.ts. */
  pathPrefix?: string;
}

function readS3Config(access: BackupCloudAccessSync): S3Config {
  const c = rules<S3Config & { throws?: string }>({ q: 'config', config: JSON.stringify(access.config), parts: s3EndpointParts(access.config) });
  if (c.throws !== undefined) throw new BackupTransferError(c.throws);
  return { endpoint: c.endpoint, region: c.region, bucket: c.bucket, accessKey: c.accessKey, secretKey: c.secretKey, pathPrefix: c.pathPrefix };
}

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

/** Hex SHA-256 of a request body (WebCrypto, like the bulk crypto: CEO 3835w). */
async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(new Uint8Array(digest));
}

/** The endpoint's parts; an endpoint that is no URL throws as `new URL` does. */
function endpointOf(cfg: S3Config): ReturnType<typeof providerUrlParts> {
  return providerUrlParts(cfg.endpoint) ?? (new URL(cfg.endpoint), null);
}

interface SignedRequest {
  url: string;
  headers: Record<string, string>;
}

/** The signed request in the members' order the web always gave it. */
function ordered(r: SignedRequest): SignedRequest {
  return {
    url: r.url,
    headers: {
      Authorization: r.headers.Authorization,
      'x-amz-content-sha256': r.headers['x-amz-content-sha256'],
      'x-amz-date': r.headers['x-amz-date'],
    },
  };
}

/**
 * Baut eine SigV4-signierte S3-Anfrage (Pfad-Stil). `payloadHash` ist der
 * Hex-SHA-256 des Bodys (für GET/DELETE der Leer-Hash). Die `host`-, `x-amz-date`-
 * und `x-amz-content-sha256`-Header werden signiert.
 */
export async function signS3Request(
  cfg: S3Config,
  method: 'PUT' | 'GET' | 'DELETE',
  key: string,
  payloadHash: string,
  now: Date,
): Promise<SignedRequest> {
  return ordered(rules<SignedRequest>({ q: 'sign', config: JSON.stringify(cfg), endpoint: endpointOf(cfg), method, key, payloadHash, now: now.getTime() }));
}

// ── S3 ListObjectsV2 (Discovery ohne Server-Index, 486t) ──────────────────────

/** Signiert eine Listing-Seite (Bucket-Level-GET, Pfad-Stil, kanonische Query) — im Kern. */
function signS3List(cfg: S3Config, prefix: string, token: string | null, now: Date): SignedRequest {
  return ordered(rules<SignedRequest>({ q: 'signList', config: JSON.stringify(cfg), endpoint: endpointOf(cfg), prefix, token, now: now.getTime() }));
}

export interface BackupObjectListing {
  storageKey: string;
  /** Letzte Änderung am Anbieter (ISO) — Näherung für „neueste Änderung gewinnt". */
  lastModified: string;
  sizeBytes: number;
}

/**
 * Liest den `<Key>`/`<LastModified>`/`<Size>` aus den `<Contents>`-Blöcken einer
 * ListObjectsV2-Antwort — im Kern, so wie das Web es las (siehe dort).
 */
export function parseListObjectsXml(xml: string): {
  objects: BackupObjectListing[];
  nextToken: string | null;
} {
  return JSON.parse(rules<string>({ q: 'listing', xml }));
}

/**
 * Listet alle Backup-Objekte unter `prefix` direkt im eigenen Cloud-Bucket
 * (S3 ListObjectsV2, mit Paginierung). Die Discovery ohne jeden Server (486t):
 * sieht ein Gerät keinen P2P-Partner, erfährt es so, welche Pakete vorliegen.
 */
export async function listBackupObjects(
  prefix: string,
  access?: BackupCloudAccessSync,
): Promise<BackupObjectListing[]> {
  const a = resolveAccess(access);
  ensureSupported(a.provider);
  const cfg = readS3Config(a);
  const out: BackupObjectListing[] = [];
  let token: string | null = null;
  // Harte Obergrenze gegen Endlosschleife bei kaputtem Anbieter (1000 Objekte/Seite).
  // 2949s (F9): bis hierher 100 Seiten, und danach kam die Liste STILL gekürzt
  // zurück — wer viele Fotos sichert, dem fehlten beim Zurückholen die hinteren.
  // Jetzt deutlich höher, und wer trotzdem anstößt, bekommt einen Fehler statt
  // einer halben Liste.
  for (let page = 0; page < LIST_MAX_PAGES; page++) {
    const signed = signS3List(cfg, prefix, token, new Date());
    const res = await s3Fetch(signed.url, { method: 'GET', headers: signed.headers });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new BackupTransferError(`backup_transfer_s3_list_${res.status}: ${detail.slice(0, 200)}`, res.status);
    }
    const { objects, nextToken } = parseListObjectsXml(await res.text());
    out.push(...objects);
    if (!nextToken) return out;
    token = nextToken;
  }
  throw new BackupTransferError('backup_transfer_s3_list_truncated');
}

/**
 * Transport einer signierten S3-Anfrage — nativer HTTP-Client wenn vorhanden,
 * sonst WebView-`fetch`.
 *
 * NATIV (Aufgabe 486v): In der Tauri-/Android-Hülle läuft die Anfrage über den
 * nativen HTTP-Client (`native/http.ts`) — NICHT über WebView-`fetch`. Damit greift
 * KEINE Browser-CORS-Policy und es braucht GAR KEIN CORS am Bucket. Das ist der
 * Pfad, den Aras (Windows + Android, beide nativ) nutzt.
 *
 * BROWSER-FALLBACK: Ohne native Hülle bleibt nur `fetch`, das der Browser-CORS-
 * Policy unterliegt. Ein abgelehnter `fetch` (TypeError „Failed to fetch") heißt:
 * die Anfrage kam beim Anbieter nie an — fast immer eine fehlende CORS-Freigabe am
 * Bucket. Statt still zu scheitern, werfen wir einen Fehler mit
 * {@link BACKUP_TRANSFER_NETWORK_CODE}, den die UI als CORS-Hinweis erkennt.
 * HTTP-Fehler (4xx/5xx) gehen am Aufrufer normal weiter — die kommen ja MIT
 * Antwort zurück (auch über den nativen Pfad).
 */
async function s3Fetch(url: string, init: RequestInit): Promise<Response> {
  if (isNativeHttpAvailable()) {
    return await nativeS3Fetch(url, init);
  }
  try {
    // 2949s (F9): the web path had no time limit — a provider that took the
    // connection and then said nothing held the backup run (and with it the one
    // lock every backup and restore goes through) for good.
    return await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(WEB_REQUEST_TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') {
      throw new BackupTransferError('backup_transfer_timeout');
    }
    const detail = e instanceof Error ? e.message : String(e);
    throw new BackupTransferError(`${BACKUP_TRANSFER_NETWORK_CODE}: ${detail}`);
  }
}

/** 2949s: one request of the web path (a package or one chunk) — generous for a slow line. */
const WEB_REQUEST_TIMEOUT_MS = 5 * 60_000;
/** 2949s: listing stops here — 1000 objects a page, a million objects. */
const LIST_MAX_PAGES = 1000;

/**
 * Führt die Anfrage über den nativen HTTP-Client aus und verpackt das Ergebnis in
 * ein Standard-`Response`-Objekt — so bleibt der restliche Code (`res.ok`,
 * `res.text()`, `res.blob()`) unverändert. Ein Transport-Fehler (Anbieter nie
 * erreicht) wird wie im Browser-Pfad als {@link BACKUP_TRANSFER_NETWORK_CODE}
 * gemeldet; HTTP-Status-Fehler kommen MIT Antwort normal zurück.
 */
async function nativeS3Fetch(url: string, init: RequestInit): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = (init.headers as Record<string, string> | undefined) ?? {};
  const body = init.body == null ? null : toRequestBytes(init.body);
  let res;
  try {
    res = await nativeHttpRequest({ method, url, headers, body });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new BackupTransferError(`${BACKUP_TRANSFER_NETWORK_CODE}: ${detail}`);
  }
  // 204/205/304 (und HEAD) dürfen laut Fetch-Spec keinen Body tragen — sonst wirft
  // der Response-Konstruktor. S3 liefert bei erfolgreichem DELETE ein 204.
  const nullBody =
    res.body.length === 0 || method === 'HEAD' ||
    res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(nullBody ? null : (res.body as BlobPart), {
    status: res.status,
    headers: res.headers,
  });
}

/** Anfrage-Body (immer ein vom Modul erzeugter ArrayBuffer) in Bytes wandeln. */
function toRequestBytes(body: BodyInit): Uint8Array {
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) {
    const view = body as ArrayBufferView;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  if (typeof body === 'string') return new TextEncoder().encode(body);
  throw new BackupTransferError('backup_transfer_unsupported_body');
}

async function s3Put(cfg: S3Config, key: string, blob: Blob, now: Date): Promise<void> {
  const body = await blob.arrayBuffer();
  const payloadHash = await sha256Hex(body);
  const signed = await signS3Request(cfg, 'PUT', key, payloadHash, now);
  const res = await s3Fetch(signed.url, {
    method: 'PUT',
    headers: { ...signed.headers, 'Content-Type': 'application/octet-stream' },
    body,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new BackupTransferError(`backup_transfer_s3_put_${res.status}: ${detail.slice(0, 200)}`, res.status);
  }
}

async function s3Get(cfg: S3Config, key: string, now: Date): Promise<Blob> {
  const signed = await signS3Request(cfg, 'GET', key, EMPTY_SHA256, now);
  const res = await s3Fetch(signed.url, { method: 'GET', headers: signed.headers });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new BackupTransferError(`backup_transfer_s3_get_${res.status}: ${detail.slice(0, 200)}`, res.status);
  }
  return await res.blob();
}

async function s3Delete(cfg: S3Config, key: string, now: Date): Promise<void> {
  const signed = await signS3Request(cfg, 'DELETE', key, EMPTY_SHA256, now);
  const res = await s3Fetch(signed.url, { method: 'DELETE', headers: signed.headers });
  // S3 gibt für DELETE 204 (vorhanden) ODER 204/404-ähnlich (nicht vorhanden) zurück.
  if (!res.ok && res.status !== 404) {
    const detail = await res.text().catch(() => '');
    throw new BackupTransferError(`backup_transfer_s3_delete_${res.status}: ${detail.slice(0, 200)}`, res.status);
  }
}

// ── Anbieter-Dispatch ─────────────────────────────────────────────────────────

function ensureSupported(provider: string): void {
  const reach = rules<'s3' | 'nativeRequired' | 'unsupported'>({ q: 'reach', provider });
  if (reach === 's3') return;
  if (reach === 'nativeRequired') {
    // WebDAV: kein Browser-Direktweg (CORS). Der native Pfad (Tauri) ist noch
    // nicht verdrahtet — bis dahin ehrlich sperren, statt einen stillen
    // Fehlschlag vorzutäuschen.
    throw new BackupTransferUnavailableError(`backup_transfer_provider_native_required:${provider}`);
  }
  throw new BackupTransferUnavailableError(`backup_transfer_provider_unsupported:${provider}`);
}

/** Ist der aktuell hinterlegte Cloud-Zugang über den Byte-Transfer erreichbar? */
export function isBackupTransferAvailable(access?: BackupCloudAccessSync): boolean {
  const a = access ?? getBackupCloudAccess();
  // A held access comes from the core, so the core is there when one is.
  return !!a && rules<string>({ q: 'reach', provider: a.provider }) === 's3';
}

/**
 * Lädt ein (bereits verschlüsseltes) Backup-Paket direkt in die eigene Cloud.
 *
 * Durch die gemeinsame Schleuse (894) als Art `sicherung` — die steht hinten an:
 * ein Sicherungs-Paket weicht jedem Chat-Foto zurück und darf gern die ganze
 * Nacht brauchen. Weil das Paket am Stück geschrieben wird (kein Teil-Upload),
 * wirkt die Drossel hier als Vor-Verzug: gewartet wird VOR dem Schreiben, nicht
 * mitten drin.
 */
export async function uploadBackupObject(
  storageKey: string,
  blob: Blob,
  access?: BackupCloudAccessSync,
): Promise<void> {
  const a = resolveAccess(access);
  ensureSupported(a.provider);
  const cfg = readS3Config(a);
  await throughTransferGate('sicherung', 'send', async (pass) => {
    await pass.bytes(blob.size);
    await s3Put(cfg, storageKey, blob, new Date());
  });
}

/** Holt ein Backup-Paket direkt aus der eigenen Cloud (noch verschlüsselt). */
export async function downloadBackupObject(
  storageKey: string,
  access?: BackupCloudAccessSync,
): Promise<Blob> {
  const a = resolveAccess(access);
  ensureSupported(a.provider);
  const cfg = readS3Config(a);
  return await throughTransferGate('sicherung', 'receive', async (pass) => {
    const blob = await s3Get(cfg, storageKey, new Date());
    // Größe steht erst nach dem Holen fest — die Drossel wirkt darum als
    // Nach-Verzug: das nächste Paket wartet, bis dieses „bezahlt" ist.
    await pass.bytes(blob.size);
    return blob;
  });
}

/** Entfernt ein Backup-Objekt direkt in der eigenen Cloud (zum Grabstein passend). */
export async function deleteBackupObject(
  storageKey: string,
  access?: BackupCloudAccessSync,
): Promise<void> {
  const a = resolveAccess(access);
  ensureSupported(a.provider);
  const cfg = readS3Config(a);
  await s3Delete(cfg, storageKey, new Date());
}
