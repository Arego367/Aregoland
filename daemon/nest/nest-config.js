// Konfiguration des persönlichen Nest-Geräts (Aufgabe 577c).
//
// Pflicht ist nur AREGOLAND_SERVER_URL (Server-Adresse für Kopplung + Signaling).
// Alles andere hat sinnvolle Vorgaben. Das Limit + das Backend tippt der Besitzer
// beim Setup ein (Installer schreibt sie in die .env / systemd-Umgebung).

import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { hostname } from 'os';
import { parseStorageLimit } from './storage-quota.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Umgebungs-Variable ${name} ist Pflicht`);
  return v;
}

// Zahl aus einer Umgebungs-Variable; leer, nicht gesetzt oder keine endliche
// Zahl ("256MB", Tippfehler) → Default. Ohne das wäre z.B. NEST_BYTE_MAX_BYTES
// NaN, und `size > NaN` ist nie wahr — das Limit wäre still aus.
function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function deriveWsUrl(httpUrl) {
  if (httpUrl.startsWith('https://')) return 'wss://' + httpUrl.slice('https://'.length);
  if (httpUrl.startsWith('http://')) return 'ws://' + httpUrl.slice('http://'.length);
  throw new Error(`AREGOLAND_SERVER_URL muss mit http:// oder https:// anfangen, hat ${httpUrl}`);
}

export function loadNestConfig() {
  const serverUrl = requireEnv('AREGOLAND_SERVER_URL').replace(/\/+$/, '');
  const wsUrl = (process.env.AREGOLAND_WS_URL ?? deriveWsUrl(serverUrl)).replace(/\/+$/, '');
  const dataDir = resolve(process.env.NEST_DATA_DIR ?? resolve(__dirname, 'data'));
  const deviceName = String(process.env.NEST_DEVICE_NAME ?? `Nest (${hostname()})`).slice(0, 80);
  const pairingPollMs = Math.max(1000, envNumber('NEST_PAIRING_POLL_MS', 2000));
  // Pair-Only: nur koppeln (falls nötig) und beenden — für den Installer, der
  // im Vordergrund koppelt und danach den always-on-Dienst (systemd) übernimmt.
  const pairOnly = ['1', 'true', 'yes'].includes(String(process.env.NEST_PAIR_ONLY ?? '').toLowerCase());
  // Print-Code-Only: Identität laden/erzeugen, NUR den Koppel-Code (eine Zeile)
  // drucken und beenden — der Ein-Befehl-Installer holt sich so den Code, bevor
  // er den always-on-Dienst (systemd) startet, der die eigentliche Kopplung
  // durchführt. Kein Store-Zugriff, kein Netz.
  const printCodeOnly = ['1', 'true', 'yes'].includes(String(process.env.NEST_PRINT_CODE ?? '').toLowerCase());
  // Pair-Interactive (598b; one code since 5927k): pair in the foreground
  // (print the code, wait for the app's anchor, link) and
  // dann beenden — der Installer ruft das interaktiv auf, der always-on-Dienst
  // (systemd) startet danach den schon gekoppelten Knoten.
  const pairInteractive = ['1', 'true', 'yes'].includes(String(process.env.NEST_PAIR_INTERACTIVE ?? '').toLowerCase());
  // 5357: set by the installer's own pairing only — there a paired Nest stays as it is.
  const pairInstall = ['1', 'true', 'yes'].includes(String(process.env.NEST_PAIR_INSTALL ?? '').toLowerCase());
  // 5927k: the answer to „Neu mit deinem Konto verbinden?“ given ahead
  // (install-proxmox.sh asks on the host): 'yes' | 'no' | null (ask the terminal).
  const pairAgainRaw = String(process.env.NEST_PAIR_AGAIN ?? '').trim().toLowerCase();
  const pairAgain = ['j', 'ja', 'y', 'yes', '1'].includes(pairAgainRaw) ? 'yes'
    : ['n', 'nein', 'no', '0'].includes(pairAgainRaw) ? 'no' : null;
  // 5927k: the pairing's detail lines on the screen too (else only pairing.log).
  const pairVerbose = ['1', 'true', 'yes'].includes(String(process.env.NEST_PAIR_VERBOSE ?? '').toLowerCase());

  // Byte-Backend: eigene Platte (fs, Default) oder S3 als knoten-internes Ziel.
  const backend = (process.env.NEST_STORAGE_BACKEND ?? 'fs').toLowerCase() === 's3' ? 's3' : 'fs';
  const s3 = {
    endpoint: process.env.S3_ENDPOINT ?? null,
    region: process.env.S3_REGION ?? 'eu-central',
    bucket: process.env.S3_BUCKET ?? null,
    accessKey: process.env.S3_ACCESS_KEY ?? null,
    secretKey: process.env.S3_SECRET_KEY ?? null,
  };

  // Speicher-Limit (vom Besitzer eingetippt, z.B. „500GB", „2 TB"). Leer = kein
  // Limit. Roh-String für die Anzeige, geparst für die Rechnung.
  const storageLimitRaw = process.env.NEST_STORAGE_LIMIT ?? '';
  const storageLimitBytes = parseStorageLimit(storageLimitRaw);

  // Byte-Transport (577h, Weg B): der HTTP-Endpunkt, zu dem die eigenen Geräte ihre
  // verschlüsselten Nest-Bytes DIREKT hochladen. Port vom Besitzer wählbar; 0 = aus
  // (z.B. solange das Gerät hinter NAT nicht erreichbar ist → dann greift später der
  // Live-Notweg). Bind-Adresse standardmäßig alle Schnittstellen.
  const bytePort = Math.max(0, envNumber('NEST_BYTE_PORT', 8765) | 0);
  const byteHost = String(process.env.NEST_BYTE_HOST ?? '0.0.0.0');
  // Höchstgröße für den Ein-Stück-Weg (`PUT /nest/object`, ganzes
  // `GET /nest/object/<hash>`): dort liegt das Objekt komplett im RAM (Body,
  // Klartext — grob das Doppelte bis Dreifache), darum 256 MiB als Vorgabe; das
  // trägt auch eine kleine VM/einen LXC. KEINE Grenze für die Dateigröße: alles
  // Größere geht in Stücken (`/nest/upload`, `?offset=&length=`, 2916b), dort
  // zählt nur der Platz.
  const byteMaxBytes = Math.max(1, envNumber('NEST_BYTE_MAX_BYTES', 256 * 1024 * 1024));
  // Zusätzlich erlaubte Browser-Ursprünge (2098br, kommagetrennt). Die Adressen
  // der Aregoland-App kennt der Byte-Server selbst; das hier ist für den, der die
  // Oberfläche unter einem EIGENEN Namen ausliefert. Leer = nur die festen.
  const allowedOrigins = String(process.env.NEST_ALLOWED_ORIGINS ?? '');
  // 5927k: NEST_PAIR_CODE_A_FILE (2098bq) is gone with Code A — one code, no input.
  // 4225v: where the root updater leaves its status (read only here). The
  // installer writes it into the env file; a Nest without updater has none.
  const updateStatusDir = String(process.env.NEST_UPDATE_STATUS_DIR ?? '').trim() || null;

  return {
    serverUrl, wsUrl, dataDir, deviceName, pairingPollMs, pairOnly, printCodeOnly, pairInteractive, pairInstall, pairAgain, pairVerbose,
    backend, s3, storageLimitRaw, storageLimitBytes,
    bytePort, byteHost, byteMaxBytes, allowedOrigins, updateStatusDir,
  };
}
