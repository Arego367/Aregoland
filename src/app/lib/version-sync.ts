/**
 * Version-Drift-Sync (Aufgabe 1261b).
 *
 * Pollt `/version` (Sub 1261a) und vergleicht den vom Server gemeldeten
 * `buildCommit` mit dem im Bundle eingebauten `__BUILD_COMMIT__`. Bei Drift:
 *
 *   * Phase 1 (soft, sofort)   → UpdateBanner zeigt freundlichen Hinweis.
 *   * Phase 2 (hard, > 24 h)   → UpdateRequiredScreen blockiert die App.
 *
 * Die Frist wird in localStorage als „seit-wann-veraltet"-Zeitstempel pro
 * Server-Commit gespeichert. Beim Wechsel des lokalen Bundles wird der
 * Eintrag automatisch verworfen (Schlüssel enthält den lokalen Commit).
 *
 * Trigger:
 *   * Cold-Start nach App-Mount
 *   * alle 5 min (setInterval)
 *   * bei `visibilitychange` (Tab wird sichtbar nach Hintergrund)
 *
 * Service-Worker-Update: `registration.update()` zieht den neuen sw.js, der
 * dank `skipWaiting()` + `clients.claim()` (in src/sw.ts) sofort aktiviert.
 * Danach reicht `location.reload()` — die neue index.html und Assets kommen
 * über den frisch installierten Cache.
 */

import { useEffect, useState, useCallback } from "react";

declare const __BUILD_COMMIT__: string;

const POLL_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_HARD_AFTER_MS = 24 * 60 * 60 * 1000;
const STORAGE_KEY_PREFIX = "version-drift-since:";
const HARD_OVERRIDE_KEY = "version-hard-after-ms";

export type VersionDriftState = "ok" | "soft" | "hard";

export interface VersionInfo {
  state: VersionDriftState;
  /** Lokaler Bundle-Commit (volle 40-Zeichen-SHA). */
  localCommit: string;
  /** Server-Commit vom letzten erfolgreichen /version-Aufruf, falls vorhanden. */
  serverCommit: string | null;
  /** Channel-Tag vom Server (`live` | `test`). */
  channel: string | null;
  /** ISO-Zeitstempel des Server-Builds. */
  buildTime: string | null;
  /** Zeitstempel der ersten erkannten Drift in dieser Sitzung — Basis für die Frist. */
  driftSince: number | null;
  /** Konfigurierte Frist bis Hard-Block (ms). */
  hardAfterMs: number;
  /** Verbleibende Zeit bis Hard-Block (ms), null wenn nicht in Drift. */
  hardRemainingMs: number | null;
}

interface VersionEndpointResponse {
  channel?: string;
  bundleHash?: string | null;
  buildTime?: string | null;
  buildCommit?: string | null;
  nativeLatest?: number | null;
  nativeHardRequiredAfter?: string | null;
}

function readHardAfterMs(): number {
  try {
    const raw = localStorage.getItem(HARD_OVERRIDE_KEY);
    if (!raw) return DEFAULT_HARD_AFTER_MS;
    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 60_000) return DEFAULT_HARD_AFTER_MS;
    return parsed;
  } catch {
    return DEFAULT_HARD_AFTER_MS;
  }
}

function driftStorageKey(localCommit: string, serverCommit: string): string {
  return `${STORAGE_KEY_PREFIX}${localCommit}:${serverCommit}`;
}

function readDriftSince(localCommit: string, serverCommit: string): number | null {
  try {
    const raw = localStorage.getItem(driftStorageKey(localCommit, serverCommit));
    if (!raw) return null;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeDriftSince(localCommit: string, serverCommit: string, value: number): void {
  try {
    localStorage.setItem(driftStorageKey(localCommit, serverCommit), String(value));
  } catch {
    // Speicher voll oder gesperrt — Soft-Block bleibt, Hard-Block fällt aus.
  }
}

function clearAllDriftKeys(keep?: string): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (!key.startsWith(STORAGE_KEY_PREFIX)) continue;
      if (keep && key === keep) continue;
      toRemove.push(key);
    }
    for (const key of toRemove) localStorage.removeItem(key);
  } catch {
    // Best-effort; nichts kritisch wenn alte Einträge liegen bleiben.
  }
}

/**
 * Einmal `/version` abrufen und gegen `__BUILD_COMMIT__` vergleichen.
 * Reine Funktion ohne React-State — nutzbar in main.tsx, Tests, Diagnose.
 */
export async function fetchVersionInfo(): Promise<VersionInfo> {
  const localCommit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
  const hardAfterMs = readHardAfterMs();

  let serverData: VersionEndpointResponse | null = null;
  try {
    const res = await fetch("/version", { cache: "no-store" });
    if (res.ok) {
      serverData = (await res.json()) as VersionEndpointResponse;
    }
  } catch {
    // Netz weg → kein Drift-Signal; alte State-Felder bleiben unverändert.
  }

  const serverCommit = serverData?.buildCommit ?? null;
  const channel = serverData?.channel ?? null;
  const buildTime = serverData?.buildTime ?? null;

  // Kein Server-Commit ⇒ kein verlässlicher Vergleich.
  if (!serverCommit || localCommit === "unknown") {
    return {
      state: "ok",
      localCommit,
      serverCommit,
      channel,
      buildTime,
      driftSince: null,
      hardAfterMs,
      hardRemainingMs: null,
    };
  }

  // Gleiche Identität → in Sync.
  if (serverCommit === localCommit) {
    // Aufräumen: alte Drift-Marker für andere Server-Commits entfernen,
    // damit der Speicher nicht zumüllt nachdem das Bundle aktualisiert wurde.
    clearAllDriftKeys();
    return {
      state: "ok",
      localCommit,
      serverCommit,
      channel,
      buildTime,
      driftSince: null,
      hardAfterMs,
      hardRemainingMs: null,
    };
  }

  // Drift erkannt.
  const now = Date.now();
  let driftSince = readDriftSince(localCommit, serverCommit);
  if (driftSince === null || driftSince > now) {
    driftSince = now;
    writeDriftSince(localCommit, serverCommit, driftSince);
    clearAllDriftKeys(driftStorageKey(localCommit, serverCommit));
  }

  const elapsed = now - driftSince;
  const hardRemainingMs = Math.max(0, hardAfterMs - elapsed);
  const state: VersionDriftState = elapsed >= hardAfterMs ? "hard" : "soft";

  return {
    state,
    localCommit,
    serverCommit,
    channel,
    buildTime,
    driftSince,
    hardAfterMs,
    hardRemainingMs,
  };
}

/**
 * Service-Worker durchschalten und Seite neu laden.
 *
 * Doppelte Belt-and-Suspenders:
 *   1. `registration.update()` — zwingt SW-Loader, nach neuer sw.js zu prüfen.
 *   2. `postMessage({type:"SKIP_WAITING"})` — falls eine `waiting`-Instanz
 *      bereit liegt, aktivieren wir sie explizit (sw.ts hat dafür einen
 *      Handler). Sonst aktiviert der Install-Handler in sw.ts automatisch.
 *   3. `location.reload()` — Cold-Reload mit frischer index.html (no-store)
 *      und neuen, hash-versionierten Assets.
 */
export async function applyVersionUpdate(): Promise<void> {
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        try { await reg.update(); } catch { /* offline o.ä. — Reload macht den Rest */ }
        if (reg.waiting) {
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
        }
      }
    }
  } finally {
    // Hard reload (Cache umgehen) — auf WebView wirkt das wie Cold-Start.
    window.location.reload();
  }
}

const INITIAL_STATE: VersionInfo = {
  state: "ok",
  localCommit: typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown",
  serverCommit: null,
  channel: null,
  buildTime: null,
  driftSince: null,
  hardAfterMs: DEFAULT_HARD_AFTER_MS,
  hardRemainingMs: null,
};

/**
 * React-Hook: pollt /version, gibt aktuellen Drift-State zurück.
 */
export function useVersionSync(): VersionInfo & {
  refresh: () => Promise<void>;
  apply: () => Promise<void>;
} {
  const [info, setInfo] = useState<VersionInfo>(INITIAL_STATE);

  const refresh = useCallback(async () => {
    const next = await fetchVersionInfo();
    setInfo(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const run = async () => {
      const next = await fetchVersionInfo();
      if (!cancelled) setInfo(next);
    };

    run();
    timer = setInterval(run, POLL_INTERVAL_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  return { ...info, refresh, apply: applyVersionUpdate };
}
