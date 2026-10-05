/**
 * Aregoland — Nativer HTTP-Pfad (Aufgabe 486v). CORS umgehen.
 *
 * WARUM: Der client-direkte Cloud-Backup-Transfer (`cloud-backup-transfer.ts`,
 * 486l) signiert jede S3-Anfrage selbst und spricht den Anbieter (z.B. Hetzner
 * Object Storage) direkt an — am Aregoland-Server VORBEI (Variante C, 486k). In
 * einer reinen Browser-WebView unterliegt `fetch()` aber der Browser-CORS-Policy:
 * Ohne CORS-Regel am Bucket blockt der Browser die Anfrage, BEVOR sie den Anbieter
 * erreicht. Hetzner bietet keine Klick-UI für CORS — für die Zielgruppe (Familien,
 * Kinder) nicht praktikabel.
 *
 * LÖSUNG: In der nativen Hülle laufen die HTTP-Anfragen über den NATIVEN
 * HTTP-Client statt über WebView-`fetch` — damit greift KEINE Browser-CORS-Policy
 * und es braucht GAR KEIN CORS am Bucket.
 *   • Tauri (PC + Android, Deckblatt 497): Rust-`reqwest` über das
 *     `native_http_request`-Command — dieselbe Hülle, dasselbe Command auf allen
 *     Tauri-Plattformen (die alte Kotlin-Hülle ist mit 508p entfernt).
 *
 * Im reinen Browser ist {@link isNativeHttpAvailable} `false` — der Aufrufer fällt
 * dann auf WebView-`fetch` zurück (CORS nötig, der Randfall aus 486v).
 *
 * Dieser Modul transportiert nur Bytes. Die Backup-Pakete sind beim Eintreffen
 * hier bereits verschlüsselt (BKv1); der native Pfad sieht den Klartext nie.
 */

import { isTauri } from '@/app/lib/tauri-bridge';
import { isLocalNetworkHost, URL_INSECURE_HTTP } from '@/app/lib/cloud-provider-url';

export interface NativeHttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** Roher Anfrage-Body (z.B. das verschlüsselte Backup-Paket). Leer für GET/DELETE. */
  body?: Uint8Array | ArrayBuffer | null;
}

export interface NativeHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

/** True, wenn ein nativer HTTP-Client bereitsteht (Tauri-Desktop oder -Android). */
export function isNativeHttpAvailable(): boolean {
  return isTauri();
}

/**
 * Führt eine HTTP-Anfrage über den nativen Client aus — am Browser-CORS vorbei.
 * Wirft, wenn kein nativer Pfad verfügbar ist (Aufrufer muss vorher
 * {@link isNativeHttpAvailable} prüfen) oder der Transport scheitert.
 */
export async function nativeHttpRequest(req: NativeHttpRequest): Promise<NativeHttpResponse> {
  assertNoCleartextBasicAuth(req);
  if (isTauri()) return tauriHttp(req);
  throw new Error('native_http_unavailable');
}

/**
 * `window.fetch`-Ersatz über den nativen HTTP-Weg (Weg A, eingebettetes Bundle).
 *
 * Im eingebetteten Modus zeigt der Rewrite (server-base.ts) die Backend-Aufrufe
 * auf die absolute Backend-URL — von `tauri.localhost` aus aber cross-origin, die
 * WebView blockt sie per CORS. Statt CORS am Server nachzurüsten laufen sie hier
 * über den nativen Client (reqwest), der KEINER CORS-/Mixed-Content-Policy
 * unterliegt (derselbe Weg, den der S3-Transfer schon nutzt) — Backend-Eingriff
 * unnötig, eiserne Regel unberührt (reiner Transport, Inhalt bleibt E2E).
 *
 * Body-Typen der Backend-Aufrufe: JSON-Strings, roher Datei-Body (`body: File`),
 * ArrayBuffer/TypedArray, URLSearchParams. `FormData`/`ReadableStream`
 * kommen auf den umgebogenen Pfaden nicht vor → klarer Fehler statt stiller
 * Fehlzustellung (die Backend-Calls tragen rohe Bodies, kein multipart).
 * Cookies spielen keine Rolle (Auth ist signatur-, nicht cookie-basiert).
 */
export async function fetchViaNative(
  url: string,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  headers: Headers,
): Promise<Response> {
  const inputReq = typeof input === 'object' && input instanceof Request ? input : null;
  const method = (init?.method ?? inputReq?.method ?? 'GET').toUpperCase();
  const headerMap: Record<string, string> = {};
  headers.forEach((v, k) => { headerMap[k] = v; });

  let body: Uint8Array | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    if (init?.body != null) {
      body = await serializeBody(init.body);
    } else if (inputReq && inputReq.body) {
      // Body steckt am Request-Objekt (statt am init) — auslesen (Kopie, damit
      // der Original-Request unversehrt bleibt).
      body = new Uint8Array(await inputReq.clone().arrayBuffer());
    }
  }
  const res = await nativeHttpRequest({ method, url, headers: headerMap, body });

  // 204/205/304 dürfen keinen Body am Response tragen (Konstruktor wirft sonst).
  const noBody = res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(noBody ? null : (res.body as BodyInit), {
    status: res.status,
    headers: res.headers,
  });
}

async function serializeBody(body: BodyInit | null | undefined): Promise<Uint8Array | undefined> {
  if (body == null) return undefined;
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (typeof Blob !== 'undefined' && body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return new TextEncoder().encode(body.toString());
  }
  // FormData / ReadableStream: auf den umgebogenen Backend-Pfaden nicht genutzt.
  throw new Error('native_fetch_unsupported_body');
}

/**
 * HTTP Basic auth carries the password itself. Over plain http to a host
 * outside the home network anyone on the way reads it — refused here, before
 * the request leaves (2949h). This is the one door every WebDAV/NextCloud
 * request takes (in the browser WebDAV does not work at all), so accounts that
 * were saved before the form check are covered too. Home-network hosts stay
 * allowed (`isLocalNetworkHost`): a NAS often has no certificate.
 */
function assertNoCleartextBasicAuth(req: NativeHttpRequest): void {
  if (!/^http:\/\//i.test(req.url)) return;
  const auth = Object.entries(req.headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
  if (!auth || !/^basic\s/i.test(auth)) return;
  let host = '';
  try { host = new URL(req.url).hostname; } catch { /* unparsable → refused below */ }
  if (!isLocalNetworkHost(host)) throw new Error(URL_INSECURE_HTTP);
}

// ── Tauri (Desktop/Windows): Rust-HTTP über das native_http_request-Command ───

interface TauriHttpResult {
  status: number;
  headers: Record<string, string>;
  bodyB64: string;
}

async function tauriHttp(req: NativeHttpRequest): Promise<NativeHttpResponse> {
  // Dynamischer Import — Vite bündelt das Tauri-Core-Modul in einen eigenen Chunk,
  // der im Browser nie geladen wird (isTauri()-Schranke greift vorher).
  const { invoke } = await import('@tauri-apps/api/core');
  const bodyB64 = req.body ? bytesToBase64(toBytes(req.body)) : null;
  const res = await invoke<TauriHttpResult>('native_http_request', {
    request: { method: req.method, url: req.url, headers: req.headers, bodyB64 },
  });
  return {
    status: res.status,
    headers: res.headers ?? {},
    body: res.bodyB64 ? base64ToBytes(res.bodyB64) : new Uint8Array(0),
  };
}

// ── Byte ↔ Base64 (über die JS↔Native-Grenze) ────────────────────────────────

function toBytes(body: Uint8Array | ArrayBuffer): Uint8Array {
  return body instanceof Uint8Array ? body : new Uint8Array(body);
}

function bytesToBase64(bytes: Uint8Array): string {
  // In Stücken kodieren — String.fromCharCode(...sehr-langes-Array) sprengt sonst
  // den Argument-Stack bei großen Backup-Paketen.
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
