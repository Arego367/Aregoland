// Konfiguration aus Umgebungs-Variablen. Pflichtwert ist AREGOLAND_SERVER_URL
// (HTTP-Basis-URL des Signaling-Servers); WS-URL wird daraus abgeleitet, kann
// aber via AREGOLAND_WS_URL überschrieben werden (z.B. wenn HTTP über CDN
// läuft und WS direkt zur Origin geht). DAEMON_DATA_DIR ist lokal — der
// Daemon hält dort sein Sqlite-State-File und (optional) kleine Caches.

import { houseRelayConfig } from './house-relay.js';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { forwarderBinary } from './forward-process.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function requireEnv(name) {
  const v = process.env[name];
  if (!v) {
    throw new Error(`Umgebungs-Variable ${name} ist Pflicht`);
  }
  return v;
}

// Zahl aus einer Umgebungs-Variable. Ein Tippfehler wie "5s" ergäbe mit
// Number() NaN — und setTimeout(NaN) feuert sofort (enge Poll-/Reconnect-
// Schleife), Math.max(2, NaN) bleibt NaN. Nicht gesetzt, leer oder keine
// endliche Zahl → Default.
function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

// 2912y: the example livekit.yaml ships this placeholder under `keys:`, the
// compose header shows `<openssl rand -base64 32>` as the .env value. A node
// started with either would let anyone who reads the repository mint SFU tokens
// and call the RoomService API — so the daemon refuses to start with them.
export const LIVEKIT_SECRET_PLACEHOLDER = 'DEIN_GEHEIMER_API_SECRET_HIER';
/** LiveKit's own advice: at least 32 characters (`openssl rand -base64 32` gives 44). */
export const LIVEKIT_SECRET_MIN_LENGTH = 32;

/** Throws for a placeholder secret; returns the secret otherwise. */
export function assertRealLivekitSecret(secret) {
  const s = String(secret ?? '').trim();
  if (s === LIVEKIT_SECRET_PLACEHOLDER || /^<.*>$/.test(s)) {
    throw new Error(
      'LIVEKIT_API_SECRET is still the example placeholder — create one with ' +
        '`openssl rand -base64 32` and put the same value in .env and under `keys:` in livekit.yaml',
    );
  }
  return secret;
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
  const pairingPollMs = envNumber('DAEMON_PAIRING_POLL_MS', 3000);
  const reconnectDelayMs = envNumber('DAEMON_RECONNECT_DELAY_MS', 5000);
  // Storage (Hetzner-S3 als Default, Sub e wird das später austauschbar machen).
  const storage = {
    endpoint: process.env.S3_ENDPOINT ?? null,
    region: process.env.S3_REGION ?? 'eu-central',
    bucket: process.env.S3_BUCKET ?? null,
    accessKey: process.env.S3_ACCESS_KEY ?? null,
    secretKey: process.env.S3_SECRET_KEY ?? null,
  };
  // LiveKit-SFU auf dem EIGENEN Knoten (Aufgabe 528i/529). Der Operator hostet
  // den `livekit/livekit-server`-Container mit auf demselben Haus-Knoten
  // (docker-compose.yml). Ist `LIVEKIT_URL` gesetzt, kann dieser Knoten
  // Gruppen-Video per SFU bedienen: der Daemon stellt die Zugangs-Token aus
  // (Eigenbau, livekit-token.js), der Media-Pfad läuft E2E-verschlüsselt über
  // den lokalen Container. Fehlt die URL, bleibt der Knoten reiner Mesh-Replay-
  // Puffer (kein SFU-Angebot). `url` ist die ÖFFENTLICHE wss-Adresse, die die
  // Clients erreichen; `apiKey`/`apiSecret` teilt der Daemon mit der
  // livekit.yaml des Containers.
  const lkUrl = process.env.LIVEKIT_URL ?? null;
  const livekit = lkUrl
    ? {
        url: lkUrl.replace(/\/+$/, ''),
        // Lokale RoomService-API des SFU-Containers (HTTP/Twirp, Aufgabe 529g).
        // `url` ist die ÖFFENTLICHE wss-Adresse für die Clients (über TLS-Proxy);
        // die Moderations-Aufrufe (Kick/Mute, livekit-room.js) gehen dagegen
        // direkt an den Container im Compose-Netz. Default = Service-Name `livekit`
        // auf Port 7880; per LIVEKIT_API_URL überschreibbar.
        apiUrl: (process.env.LIVEKIT_API_URL ?? 'http://livekit:7880').replace(/\/+$/, ''),
        apiKey: requireEnv('LIVEKIT_API_KEY'),
        apiSecret: assertRealLivekitSecret(requireEnv('LIVEKIT_API_SECRET')),
        // Ab dieser Teilnehmerzahl wechselt ein Call vom 8er-Mesh auf die SFU
        // dieses Knotens (Übergang Mesh→SFU). Default 6: Mesh bleibt für kleine
        // Calls (2–6) verlustfrei P2P, ab dem 7. Teilnehmer übernimmt die SFU,
        // bevor das Mesh bei 8–10 in der Qualität abrauscht.
        sfuThreshold: Math.max(2, envNumber('LIVEKIT_SFU_THRESHOLD', 6)),
        // Token-Gültigkeit (Default 6 h — deckt lange Konferenzen ab).
        tokenTtlSeconds: Math.max(60, envNumber('LIVEKIT_TOKEN_TTL_SECONDS', 21600)),
        // 3510fl: how many call participants this server carries before the
        // house's next server takes the rest (0 = no limit named: the call cap).
        capacity: Math.max(0, envNumber('LIVEKIT_CAPACITY', 0)),
        // 3510fl/3510fm: true when this node has the forwarder program
        // (forward-process.js) — only then may a call be split over it and
        // another server.
        forward: forwarderBinary() !== null,
      }
    : null;
  // 3400t: the house's public page, served by THIS node (card 6.73). Off
  // unless `PUBLIC_PAGE_PORT` is set. The node listens in plain HTTP; the
  // operator's TLS proxy in front of it carries `PUBLIC_PAGE_URL`, the https
  // address visitors use (as for the SFU's `LIVEKIT_URL`). `PUBLIC_PAGE_ASSETS`
  // holds the public page build (public.html, assets/).
  // 3400w: `PUBLIC_PAGE_TLS_CERT` + `PUBLIC_PAGE_TLS_KEY` (PEM files) make the
  // listener speak TLS itself — for a proxy on ANOTHER machine that pins this
  // certificate (the Aregoland house: the app server's nginx → KZ). Both or
  // neither; one alone is a mistake and stops the start.
  const pagePort = envNumber('PUBLIC_PAGE_PORT', 0) | 0;
  const tlsCert = process.env.PUBLIC_PAGE_TLS_CERT ? String(process.env.PUBLIC_PAGE_TLS_CERT) : null;
  const tlsKey = process.env.PUBLIC_PAGE_TLS_KEY ? String(process.env.PUBLIC_PAGE_TLS_KEY) : null;
  if (!!tlsCert !== !!tlsKey) {
    throw new Error('PUBLIC_PAGE_TLS_CERT und PUBLIC_PAGE_TLS_KEY gehören zusammen — beide setzen oder keins');
  }
  const pageUrl = process.env.PUBLIC_PAGE_URL ? String(process.env.PUBLIC_PAGE_URL).replace(/\/+$/, '') : null;
  // 6598u: the address may carry a path of plain segments, as the house line
  // does (`HOUSE_LINE_URL_RE`) — the test node's page stands under
  // https://aregoland.de/testknoten123, the app server's nginx strips the path.
  if (pageUrl && (pageUrl.length > 256 || !PUBLIC_PAGE_URL_RE.test(pageUrl))) {
    throw new Error(`PUBLIC_PAGE_URL muss eine https-Adresse sein, höchstens mit einfachem Pfad, hat ${pageUrl}`);
  }
  const publicPage = pagePort > 0
    ? {
        port: pagePort,
        host: String(process.env.PUBLIC_PAGE_HOST ?? '0.0.0.0'),
        url: pageUrl,
        assetsDir: resolve(process.env.PUBLIC_PAGE_ASSETS ?? resolve(__dirname, 'public-page')),
        tls: tlsCert ? { certFile: resolve(tlsCert), keyFile: resolve(tlsKey) } : null,
        // 6476 (Aras, question 1736): `PUBLIC_PAGE_KEEP_REPORTS=0` — the node keeps
        // no report; it only seals each one to the founder's devices (the test house).
        keepReports: String(process.env.PUBLIC_PAGE_KEEP_REPORTS ?? '1') !== '0',
      }
    : null;
  // 3510aj (Aras 3510t): `NODE_KIND=traffic` — this node only passes sealed
  // traffic on (video to many, a small machine); it holds nothing of the house.
  // Anything else is a main node.
  const kind = process.env.NODE_KIND === 'traffic' ? 'traffic' : 'main';
  // 3510al: where Code A is read from when the pairing has no terminal (a
  // container). Unset: the terminal, or `<dataDir>/pair-code-a` without one.
  const pairCodeAFile = process.env.DAEMON_PAIR_CODE_A_FILE || null;
  // 5523a: the house line — the node's own door where the house's members
  // log in (house-line-server.js). Off unless `HOUSE_LINE_PORT` is set.
  // `HOUSE_LINE_TLS_CERT` + `HOUSE_LINE_TLS_KEY` (PEM files, the installer's
  // certificate from the EU CA Actalis, 5566/5760) make it speak HTTPS/WSS itself — both or
  // neither. `HOUSE_LINE_URL` is the wss address members use; it goes into
  // the house record (5567). 6598b: it may carry a path (a node behind
  // another server's proxy, e.g. wss://aregoland.de/testknoten123) — the
  // proxy strips it, the door itself answers at /house-line as before.
  const houseLine = houseLineConfig(process.env);
  // 5660a: the house's own call relay (coturn, install.sh step 2f) — its
  // members get credentials over the house line (house-relay.js). Null = none.
  const houseRelay = houseRelayConfig(process.env);
  return { serverUrl, wsUrl, dataDir, proposedLabel, pairingPollMs, reconnectDelayMs, storage, livekit, publicPage, kind, pairCodeAFile, houseLine, houseRelay };
}

/**
 * 5567/6598b: a house line address — wss://host[:port] and maybe a path of
 * plain segments (letters, digits, `.`, `_`, `~`, `-`; no `.`/`..` segment, no
 * trailing `/`), no query, fragment or credentials. Mirrors:
 * signaling-server/server.js, signaling-server/house-line-reach.js, core
 * node_grants.rs is_house_line_url.
 */
export const HOUSE_LINE_URL_RE = /^wss:\/\/[A-Za-z0-9.\-[\]][A-Za-z0-9.\-:[\]]*(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._~-]+)*$/;
/** 6598u: a public page address — https://host[:port] with an optional path of plain segments (no `.`/`..`, no query). */
export const PUBLIC_PAGE_URL_RE = /^https:\/\/[A-Za-z0-9.\-[\]][A-Za-z0-9.\-:[\]]*(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._~-]+)*$/;

/** 5523a: the house line's settings from the environment, or null (off). */
export function houseLineConfig(env) {
  const raw = env.HOUSE_LINE_PORT;
  const port = raw === undefined || String(raw).trim() === '' ? 0 : Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`HOUSE_LINE_PORT muss eine Portnummer sein, hat ${raw}`);
  }
  if (port === 0) return null;
  const cert = env.HOUSE_LINE_TLS_CERT ? String(env.HOUSE_LINE_TLS_CERT) : null;
  const key = env.HOUSE_LINE_TLS_KEY ? String(env.HOUSE_LINE_TLS_KEY) : null;
  if (!!cert !== !!key) {
    throw new Error('HOUSE_LINE_TLS_CERT und HOUSE_LINE_TLS_KEY gehören zusammen — beide setzen oder keins');
  }
  const url = env.HOUSE_LINE_URL ? String(env.HOUSE_LINE_URL).replace(/\/+$/, '') : null;
  if (url && (url.length > 256 || !HOUSE_LINE_URL_RE.test(url))) {
    throw new Error(`HOUSE_LINE_URL muss eine wss-Adresse sein (wss://host[:port][/pfad], ohne Abfrage, höchstens 256 Zeichen), hat ${url}`);
  }
  return {
    port,
    host: String(env.HOUSE_LINE_HOST ?? '0.0.0.0'),
    tls: cert ? { certFile: resolve(cert), keyFile: resolve(key) } : null,
    url,
  };
}
