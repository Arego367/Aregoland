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
 * offline-Tauri puffert der Server nur die Anfrage-Metadaten (24h) und
 * meldet via Anfrager-Inbox `desktop_back_online`, sobald die PC-Wolke
 * wieder erreichbar ist — das Anfrager-UI löst dann den Retry aus.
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
  | { mode: 'queued'; ok: false; requestId: string };

export class DesktopOfflineQueuedError extends Error {
  readonly requestId: string;
  constructor(requestId: string, message: string) {
    super(message);
    this.name = 'DesktopOfflineQueuedError';
    this.requestId = requestId;
  }
}

interface BridgeResponse {
  ok: boolean;
  mode: 'live' | 'queued';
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
  if (!res.ok && body.mode !== 'queued') {
    throw new Error(body.error || `bridge_request_failed_${res.status}`);
  }
  return body;
}

/**
 * Cross-Device-Upload: Blob über das Server-Relay an die Tauri-PC-Wolke des
 * Eigentümers pipen. Bei offline-Tauri wirft `DesktopOfflineQueuedError` —
 * der Aufrufer entscheidet, ob er es als „später automatisch nochmal" zeigt
 * oder den Anfrager-Retry abwartet.
 */
export async function uploadViaDesktopBridge(
  bridgeToken: string,
  blob: Blob,
  contentType: string,
  ctx: CrossDeviceBridgeContext,
): Promise<void> {
  const bridge = await requestBridge(bridgeToken, ctx);
  if (bridge.mode === 'queued' || !bridge.relay_url) {
    throw new DesktopOfflineQueuedError(
      bridge.request_id || '',
      bridge.message || 'Die PC-Wolke ist offline — der Versuch wird automatisch wiederholt.',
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
 * `DesktopOfflineQueuedError`.
 */
export async function downloadViaDesktopBridge(
  bridgeToken: string,
  mimeType: string,
  ctx: CrossDeviceBridgeContext,
): Promise<Blob> {
  const bridge = await requestBridge(bridgeToken, ctx);
  if (bridge.mode === 'queued' || !bridge.relay_url) {
    throw new DesktopOfflineQueuedError(
      bridge.request_id || '',
      bridge.message || 'Die PC-Wolke ist offline — der Versuch wird automatisch wiederholt.',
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
