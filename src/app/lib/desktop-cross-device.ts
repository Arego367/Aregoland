/**
 * Aregoland — Cross-Device-Bridge zur PC-Wolke (Aufgabe 1227c).
 *
 * Wenn ein Browser-Gerät einen `tauri-bridge:<key>`-Marker sieht, aber nicht
 * selbst in einem Tauri-Webview läuft, muss es die Anfrage über den
 * Signaling-Server zur Tauri-PC-Wolke des Eigentümers durchreichen. Diese
 * Datei kapselt den Anfrager-Pfad: Bridge-Token signieren, an
 * `/aregoland-desktop/bridge-request` schicken, dahinter Bytes via Relay
 * piepen.
 *
 * Aregoland-Linie: Server-Server-Pipe ist live, kein Persistenz-Cache. Bei
 * offline-Tauri gibt es KEINEN Server-Puffer (373): der Server meldet sofort
 * `desktop_offline` und schickt dem PC einen inhaltsfreien Weck-Ruf. Der
 * Anfrager wiederholt seinen Versuch selbst, sobald die PC-Wolke erreichbar
 * ist.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface CrossDeviceBridgeContext {
  signingKey: SigningKey;
  requester: string;
}

export type CrossDeviceUploadResult =
  | { mode: 'live'; ok: true }
  | { mode: 'offline'; ok: false };

export class DesktopOfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopOfflineError';
  }
}

interface BridgeResponse {
  ok: boolean;
  mode: 'live' | 'offline';
  request_id?: string;
  relay_url?: string;
  message?: string;
  error?: string;
}

async function requestBridge(
  bridgeToken: string,
  ctx: CrossDeviceBridgeContext,
): Promise<BridgeResponse> {
  const timestamp = Date.now();
  const canonical = `desktop-bridge|${ctx.requester}|${bridgeToken}|${timestamp}`;
  const signature = await signData(ctx.signingKey, canonical);
  const res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      token: bridgeToken,
      requester: ctx.requester,
      signature,
      timestamp,
    }),
  });
  let body: BridgeResponse;
  try {
    body = await res.json() as BridgeResponse;
  } catch {
    throw new Error(`bridge_request_invalid_response_${res.status}`);
  }
  if (!res.ok && body.mode !== 'offline') {
    throw new Error(body.error || `bridge_request_failed_${res.status}`);
  }
  return body;
}

/**
 * Cross-Device-Upload: Blob über das Server-Relay an die Tauri-PC-Wolke des
 * Eigentümers pipen. Bei offline-Tauri wirft `DesktopOfflineError` — der
 * Aufrufer zeigt eine „PC offline, später nochmal versuchen"-Meldung.
 */
export async function uploadViaDesktopBridge(
  bridgeToken: string,
  blob: Blob,
  contentType: string,
  ctx: CrossDeviceBridgeContext,
): Promise<void> {
  const bridge = await requestBridge(bridgeToken, ctx);
  if (bridge.mode === 'offline' || !bridge.relay_url) {
    throw new DesktopOfflineError(
      bridge.message || 'Die PC-Wolke ist offline — versuche es später nochmal.',
    );
  }
  const putRes = await fetch(`${BASE}${bridge.relay_url}`, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!putRes.ok) {
    let detail = '';
    try { detail = await putRes.text(); } catch {}
    throw new Error(`relay_upload_failed_${putRes.status}_${detail.slice(0, 200)}`);
  }
}

/**
 * Cross-Device-Download: Bytes über das Server-Relay aus der Tauri-PC-Wolke
 * ziehen. Gibt das (verschlüsselte) Blob zurück. Bei offline-Tauri:
 * `DesktopOfflineError`.
 */
export async function downloadViaDesktopBridge(
  bridgeToken: string,
  mimeType: string,
  ctx: CrossDeviceBridgeContext,
): Promise<Blob> {
  const bridge = await requestBridge(bridgeToken, ctx);
  if (bridge.mode === 'offline' || !bridge.relay_url) {
    throw new DesktopOfflineError(
      bridge.message || 'Die PC-Wolke ist offline — versuche es später nochmal.',
    );
  }
  const getRes = await fetch(`${BASE}${bridge.relay_url}`);
  if (!getRes.ok) {
    let detail = '';
    try { detail = await getRes.text(); } catch {}
    throw new Error(`relay_download_failed_${getRes.status}_${detail.slice(0, 200)}`);
  }
  const buf = await getRes.arrayBuffer();
  return new Blob([buf], { type: mimeType });
}
