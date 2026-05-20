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

declare const __BUILD_COMMIT__: string;

let installed = false;
let knownCommits: Set<string> = new Set();
let serverCommitKnown: string | null = null;

const HEADER_NAME = "X-Aregoland-Bundle-Commit";

export function installBundleIntegrityHeader(): void {
  if (installed) return;
  installed = true;

  const commit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
  if (commit === "unknown" || commit.length === 0) return;

  const origFetch = window.fetch.bind(window);

  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const url = typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
      if (!isSameOrigin(url)) return origFetch(input as RequestInfo, init);

      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (!headers.has(HEADER_NAME)) {
        headers.set(HEADER_NAME, commit);
      }
      const nextInit: RequestInit = { ...(init ?? {}), headers };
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
