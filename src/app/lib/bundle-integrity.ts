/**
 * Bundle-Integritaet (Aufgabe 1261d).
 *
 * Schickt bei jedem fetch()-Aufruf auf same-origin den lokalen Bundle-Commit
 * als X-Aregoland-Bundle-Commit-Header mit. Der Signaling-Server vergleicht
 * gegen die known-commits-Liste (aktueller + letzte N Releases) und loggt
 * unbekannte Werte. Bewusst kein kryptografischer Schutz — der Bundle ist
 * im Browser sichtbar und manipulierbar. Zweck: Skript-Kiddie-Filter und
 * transparenter Status im UeberScreen ("Diese Version ist nicht von
 * Aregoland signiert"). Voller Banking-Schutz kommt mit Native-Stack.
 *
 * Same-Origin-Check: wir setzen den Header nur fuer Requests, die auf den
 * eigenen Origin gehen — fremde Hosts (LiveKit, Forgejo, Drittanbieter)
 * bekommen ihn nicht und wuerden ihn ggf. als CORS-Problem reflektieren.
 */

import { rewriteForBackend } from "@/app/lib/server-base";
import { fetchViaNative, isNativeHttpAvailable } from "@/app/lib/native/http";

declare const __BUILD_COMMIT__: string;

let installed = false;
let knownCommits: Set<string> = new Set();
let serverCommitKnown: string | null = null;

const HEADER_NAME = "X-Aregoland-Bundle-Commit";

/**
 * Globaler `window.fetch`-Wrapper — zwei Aufgaben an EINER Stelle:
 *
 *   1. **Bundle-Commit-Header** (1261d) auf Backend-Requests, damit der Server
 *      unbekannte Bundles loggen kann.
 *   2. **Backend-Rewrite im eingebetteten Modus** (799, Weg A): läuft die App
 *      als lokales Bundle (Origin `tauri.localhost`), zeigt jeder same-origin-
 *      Pfad (`fetch('/version')`, `/support`, `/identity/…` …) ins leere lokale
 *      Bundle. Hier werden ALLE same-origin-Backend-Aufrufe an EINER Stelle auf
 *      die absolute Backend-Adresse umgebogen (`rewriteForBackend`) — die ~145
 *      HTTP-Aufrufstellen bleiben unangetastet. Im Web/Dev ist der Rewrite ein
 *      No-Op (Ladeort IST das Backend), also null Verhaltensänderung.
 *
 * WebSockets erfasst dieser Wrapper NICHT — die laufen über `signalingWsUrl()`
 * (server-base.ts) direkt auf die Backend-WS-Basis.
 */
export function installBundleIntegrityHeader(): void {
  if (installed) return;
  installed = true;

  const commit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
  const origFetch = window.fetch.bind(window);

  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const url = typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
      // Nur Backend-Requests anfassen (same-origin bzw. der eingebettete Rewrite);
      // fremde Hosts (LiveKit, S3, Open-Meteo) unberührt durchreichen.
      if (!isSameOrigin(url)) return origFetch(input as RequestInfo, init);

      const target = rewriteForBackend(url);
      const rewritten = target !== url;

      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (commit !== "unknown" && commit.length > 0 && !headers.has(HEADER_NAME)) {
        headers.set(HEADER_NAME, commit);
      }
      const nextInit: RequestInit = { ...(init ?? {}), headers };

      if (rewritten) {
        // Cross-origin aufs Backend (tauri.localhost → app.aregoland.eu) → über
        // den nativen HTTP-Weg (reqwest, CORS-frei) statt WebView-fetch.
        // fetchViaNative löst Methode/Body aus init UND einem etwaigen
        // Request-Objekt selbst auf.
        if (isNativeHttpAvailable()) {
          return fetchViaNative(target, input, nextInit, headers);
        }
        // Ohne nativen Weg (dürfte im eingebetteten Modus nicht vorkommen):
        // ehrlicher Fallback auf WebView-fetch mit der Backend-URL.
        const nextInput: RequestInfo =
          input instanceof Request ? new Request(target, input) : target;
        return origFetch(nextInput, nextInit);
      }
      return origFetch(input as RequestInfo, nextInit);
    } catch {
      return origFetch(input as RequestInfo, init);
    }
  }) as typeof fetch;
}

function isSameOrigin(url: string): boolean {
  try {
    if (url.startsWith("/")) return true;
    const u = new URL(url, window.location.href);
    return u.origin === window.location.origin;
  } catch {
    return false;
  }
}

/** Setzt die known-commits-Liste aus dem /version-Manifest. */
export function applyKnownCommits(commits: string[] | null | undefined, currentServer: string | null): void {
  knownCommits = new Set((commits ?? []).filter((c) => typeof c === "string" && c.length > 0));
  serverCommitKnown = currentServer;
}

export type BundleIntegrityStatus = "verified" | "unknown" | "pending";

/**
 * "verified"  → lokaler Commit ist in der known-commits-Liste oder gleich dem Server-Commit
 * "unknown"   → known-commits-Liste enthaelt den lokalen Commit nicht
 * "pending"   → noch kein /version-Refresh geladen (oder Liste leer)
 */
export function getBundleIntegrityStatus(): BundleIntegrityStatus {
  const commit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
  if (commit === "unknown") return "unknown";
  if (knownCommits.size === 0 && !serverCommitKnown) return "pending";
  if (knownCommits.has(commit)) return "verified";
  if (serverCommitKnown && serverCommitKnown === commit) return "verified";
  return "unknown";
}

export function getLocalBundleCommit(): string {
  return typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
}
