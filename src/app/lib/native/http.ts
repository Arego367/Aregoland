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
 *     Tauri-Plattformen. `isTauri()` greift vor dem Android-Fallback, der nativen
 *     HTTP-Pfad der Tauri-Android-Brücke (497n) deckt dieser Tauri-Zweig also mit ab.
 *   • Alte Kotlin-APK (Fallback): `HttpURLConnection` über
 *     `window.AregoNative.httpRequest` (asynchron, Antwort als
 *     `aregolandnative:http-response`-Event).
 *
 * Im reinen Browser ist {@link isNativeHttpAvailable} `false` — der Aufrufer fällt
 * dann auf WebView-`fetch` zurück (CORS nötig, der Randfall aus 486v).
 *
 * Dieser Modul transportiert nur Bytes. Die Backup-Pakete sind beim Eintreffen
 * hier bereits verschlüsselt (BKv1); der native Pfad sieht den Klartext nie.
 */

import { isTauri } from '@/app/lib/tauri-bridge';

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

/** True, wenn ein nativer HTTP-Client bereitsteht (Tauri-Desktop oder Android-Hülle). */
export function isNativeHttpAvailable(): boolean {
  if (isTauri()) return true;
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  return !!api?.httpRequest;
}

/**
 * Führt eine HTTP-Anfrage über den nativen Client aus — am Browser-CORS vorbei.
 * Wirft, wenn kein nativer Pfad verfügbar ist (Aufrufer muss vorher
 * {@link isNativeHttpAvailable} prüfen) oder der Transport scheitert.
 */
export async function nativeHttpRequest(req: NativeHttpRequest): Promise<NativeHttpResponse> {
  if (isTauri()) return tauriHttp(req);
  if (typeof window !== 'undefined' && window.AregoNative?.httpRequest) return androidHttp(req);
  throw new Error('native_http_unavailable');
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

// ── Android: HttpURLConnection über die JS-Bridge (asynchron via Event) ───────

interface PendingRequest {
  resolve: (res: NativeHttpResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingRequest>();
let listenerWired = false;
let requestCounter = 0;

/** Native HTTP-Antworten dürfen großzügig dauern (große Backup-Pakete, langsames Netz). */
const NATIVE_HTTP_TIMEOUT_MS = 5 * 60 * 1000;

function ensureResponseListener(): void {
  if (listenerWired) return;
  listenerWired = true;
  window.addEventListener('aregolandnative:http-response', (e: Event) => {
    const d = (e as CustomEvent<{
      requestId?: string;
      ok?: boolean;
      status?: number;
      headersJson?: string;
      bodyB64?: string;
      error?: string;
    }>).detail;
    if (!d?.requestId) return;
    const p = pending.get(d.requestId);
    if (!p) return;
    pending.delete(d.requestId);
    clearTimeout(p.timer);
    if (!d.ok) {
      p.reject(new Error(d.error || 'native_http_failed'));
      return;
    }
    p.resolve({
      status: typeof d.status === 'number' ? d.status : 0,
      headers: parseHeaders(d.headersJson),
      body: d.bodyB64 ? base64ToBytes(d.bodyB64) : new Uint8Array(0),
    });
  });
}

async function androidHttp(req: NativeHttpRequest): Promise<NativeHttpResponse> {
  ensureResponseListener();
  const api = window.AregoNative;
  if (!api?.httpRequest) throw new Error('native_http_unavailable');
  const requestId = `h${Date.now()}_${requestCounter++}`;
  const bodyB64 = req.body ? bytesToBase64(toBytes(req.body)) : null;
  return new Promise<NativeHttpResponse>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('native_http_timeout'));
    }, NATIVE_HTTP_TIMEOUT_MS);
    pending.set(requestId, { resolve, reject, timer });
    try {
      api.httpRequest!(requestId, req.method, req.url, JSON.stringify(req.headers), bodyB64);
    } catch (err) {
      pending.delete(requestId);
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function parseHeaders(json?: string): Record<string, string> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) out[k] = String(v);
    return out;
  } catch {
    return {};
  }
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
