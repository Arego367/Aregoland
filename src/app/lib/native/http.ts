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
  if (isTauri()) return tauriHttp(req);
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
