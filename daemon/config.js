// Konfiguration aus Umgebungs-Variablen. Pflichtwert ist AREGOLAND_SERVER_URL
// (HTTP-Basis-URL des Signaling-Servers); WS-URL wird daraus abgeleitet, kann
// aber via AREGOLAND_WS_URL überschrieben werden (z.B. wenn HTTP über CDN
// läuft und WS direkt zur Origin geht). DAEMON_DATA_DIR ist lokal — der
// Daemon hält dort sein Sqlite-State-File und (optional) kleine Caches.

import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

function requireEnv(name) {
  const v = process.env[name];
  if (!v) {
    throw new Error(`Umgebungs-Variable ${name} ist Pflicht`);
  }
  return v;
}

function deriveWsUrl(httpUrl) {
  if (httpUrl.startsWith('https://')) return 'wss://' + httpUrl.slice('https://'.length);
  if (httpUrl.startsWith('http://')) return 'ws://' + httpUrl.slice('http://'.length);
  throw new Error(`AREGOLAND_SERVER_URL muss mit http:// oder https:// anfangen, hat ${httpUrl}`);
}

export function loadConfig() {
  const serverUrl = requireEnv('AREGOLAND_SERVER_URL').replace(/\/+$/, '');
  const wsUrl = (process.env.AREGOLAND_WS_URL ?? deriveWsUrl(serverUrl)).replace(/\/+$/, '');
  const dataDir = resolve(process.env.DAEMON_DATA_DIR ?? resolve(__dirname, 'data'));
  const proposedLabel = String(process.env.DAEMON_LABEL ?? '').slice(0, 120);
  const pairingPollMs = Number(process.env.DAEMON_PAIRING_POLL_MS ?? 3000);
  const reconnectDelayMs = Number(process.env.DAEMON_RECONNECT_DELAY_MS ?? 5000);
  // Storage (Hetzner-S3 als Default, Sub e wird das später austauschbar machen).
  const storage = {
    endpoint: process.env.S3_ENDPOINT ?? null,
    region: process.env.S3_REGION ?? 'eu-central',
    bucket: process.env.S3_BUCKET ?? null,
    accessKey: process.env.S3_ACCESS_KEY ?? null,
    secretKey: process.env.S3_SECRET_KEY ?? null,
  };
  return { serverUrl, wsUrl, dataDir, proposedLabel, pairingPollMs, reconnectDelayMs, storage };
}
