/**
 * Aregoland — Server-Basis-Adresse (Aufgabe 799, Weg A: eingebettetes Bundle).
 *
 * Bis heute lädt die App IMMER von `https://app.aregoland.eu` (bzw. dev/localhost) —
 * der Backend-Server IST der eigene Origin, darum genügten same-origin-Pfade
 * (`fetch('/version')`, `wss://<location.host>/ws-signal`). Mit dem eingebetteten
 * Bundle (Weg A) läuft die Oberfläche unter einem LOKALEN Origin
 * (`https://tauri.localhost`); dann zeigt jeder same-origin-Pfad ins leere
 * lokale Bundle statt auf den Server. Dieses Modul liefert die Backend-Adresse
 * an EINER Stelle:
 *
 *   * Web/PWA/Dev (von app.aregoland.eu, dev.aregoland.eu, localhost geladen):
 *     unverändert `window.location` — der Ladeort IST das Backend. Null
 *     Verhaltensänderung gegenüber heute.
 *   * Eingebettete Hülle (Tauri, Origin ist NICHT eine Backend-Domain): fest
 *     `app.aregoland.eu`. Die Oberfläche liegt lokal, das Backend bleibt remote.
 *
 * Alle Server-Aufrufe (HTTP + WebSocket) gehen über `apiUrl()` / `wsUrl()` /
 * `serverHost()`; kein Modul baut die Server-URL mehr selbst aus `location`.
 * Lade-Assets (Worker via `import.meta.url`, gebündeltes JS/CSS/WASM) bleiben
 * LOKAL — die gehören zum Bundle, nicht zum Backend, und laufen weiter über den
 * eigenen Origin.
 */

import { isTauri } from '@/app/lib/tauri-bridge';

/** Produktions-Backend — Ziel im eingebetteten Modus. */
const BACKEND_HOST = 'app.aregoland.eu';

/**
 * Hosts, die SELBST das Backend sind (dann ist `location` schon richtig).
 *
 * Seit 1420v liefern alle drei `app.`-Adressen die App aus, nicht nur die .eu —
 * sie sind damit ebenfalls Backend-Ursprünge. Im reinen Browser ändert das
 * nichts (dort greift `isEmbeddedShell()` ohnehin nie); es zählt für eine
 * Hülle, die von einer dieser Adressen lädt: ohne den Eintrag hielte sie sich
 * für eingebettet und spräche quer zu `app.aregoland.eu`, statt bei ihrem
 * eigenen Ursprung zu bleiben. `BACKEND_HOST` bleibt die .eu — das ist das
 * Ziel für die WIRKLICH eingebettete Hülle, die von keinem dieser Namen lädt.
 */
const BACKEND_ORIGIN_HOSTS = new Set([
  BACKEND_HOST, 'app.aregoland.de', 'app.aregoland.com', 'dev.aregoland.eu',
]);

/**
 * Läuft die App als eingebettetes lokales Bundle (Oberfläche NICHT vom Backend
 * geladen)? Nur dann muss die Server-Adresse absolut auf das Backend zeigen.
 *
 * - Reiner Browser/PWA: `isTauri()` falsch → immer `false` (location = Backend).
 * - Alte Remote-Hülle (lädt app.aregoland.eu): Host IST Backend → `false`.
 * - Eingebettete Hülle (Origin tauri.localhost o.ä.): `true`.
 * - WebKit-Hülle (Linux, macOS): Origin `tauri://localhost` — der Hostname ist
 *   dort schlicht `localhost`. Das eigene Schema entscheidet, nicht der Name:
 *   immer `true` (3406o — vorher hielt sich die Linux-App für einen
 *   Entwickler-Rechner, sprach ihr lokales Bündel statt den Server an und kam
 *   nie online).
 * - Lokale IP / `localhost` beim Entwickeln: als Backend behandelt (`false`),
 *   damit `tauri dev` / Dev-Server unverändert same-origin sprechen.
 */
export function isEmbeddedShell(): boolean {
  if (typeof window === 'undefined') return false;
  if (!isTauri()) return false;
  if (window.location.protocol === 'tauri:') return true;
  const host = window.location.hostname;
  if (BACKEND_ORIGIN_HOSTS.has(window.location.host)) return false;
  if (host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  return true;
}

/** Backend-Host ohne Schema (`app.aregoland.eu` oder aktueller `location.host`). */
export function serverHost(): string {
  return isEmbeddedShell() ? BACKEND_HOST : window.location.host;
}

/** Backend-HTTP-Basis ohne End-Schrägstrich (`https://app.aregoland.eu`). */
export function serverHttpBase(): string {
  return isEmbeddedShell() ? `https://${BACKEND_HOST}` : window.location.origin;
}

/** Backend-WebSocket-Basis ohne End-Schrägstrich (`wss://app.aregoland.eu`). */
export function serverWsBase(): string {
  if (isEmbeddedShell()) return `wss://${BACKEND_HOST}`;
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}`;
}

/** Absolute Backend-URL zu einem Pfad (`apiUrl('/version')`). */
export function apiUrl(path: string): string {
  return serverHttpBase() + (path.startsWith('/') ? path : `/${path}`);
}

/** Absolute Backend-WebSocket-URL zu einem Pfad (`wsUrl('/ws-signal')`). */
export function wsUrl(path: string): string {
  return serverWsBase() + (path.startsWith('/') ? path : `/${path}`);
}

/**
 * Die Signaling-WebSocket-URL (`/ws-signal`) — die eine Leitung, über die
 * ALLE Sockets laufen (Mux, Inbox, Kalender, Haus-Ruf, MLS-Broadcast). Ehrt
 * die Dev-Override `VITE_SIGNALING_URL` (ganze URL) wie bisher; sonst
 * Backend-WS-Basis. Ersetzt die ~8 lokalen Kopien desselben
 * `VITE_SIGNALING_URL ?? wss://location.host/ws-signal`-Ausdrucks. Lazy
 * aufrufen (bei jedem Verbindungsaufbau), NICHT als Modul-Konstante einfrieren.
 */
export function signalingWsUrl(): string {
  const override = (import.meta as unknown as { env?: { VITE_SIGNALING_URL?: string } }).env
    ?.VITE_SIGNALING_URL;
  return override ?? wsUrl('/ws-signal');
}

/**
 * Rewrite für den globalen `window.fetch`-Wrapper (bundle-integrity.ts): Im
 * eingebetteten Modus zeigt ein same-origin-Pfad ins lokale Bundle statt aufs
 * Backend — hier auf die absolute Backend-URL umbiegen. Im Web/Dev unverändert
 * (kein Rewrite). Die eigenen Bundle-Assets (`/assets/…`, Icons, Manifest)
 * bleiben AUSGENOMMEN — die liegen lokal und werden ohnehin nicht per `fetch`
 * geholt (Gürtel-und-Hosenträger gegen künftige versehentliche Asset-Fetches).
 */
export function rewriteForBackend(url: string): string {
  if (!isEmbeddedShell()) return url;
  let path: string;
  if (url.startsWith('/')) {
    path = url;
  } else {
    try {
      const u = new URL(url, window.location.href);
      if (u.origin !== window.location.origin) return url; // schon fremd/absolut
      path = u.pathname + u.search + u.hash;
    } catch {
      return url;
    }
  }
  if (LOCAL_ASSET_PATHS.some((p) => path.startsWith(p))) return url;
  return `https://${BACKEND_HOST}${path}`;
}

// `/licences.json` (3640m): the third-party list of exactly this bundle.
const LOCAL_ASSET_PATHS = ['/assets/', '/icons/', '/manifest', '/sw.js', '/fonts/', '/licences.json'];
