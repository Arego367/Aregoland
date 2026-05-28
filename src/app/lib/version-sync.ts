/**
 * Version-Drift-Sync (Aufgabe 1261b).
 *
 * Pollt `/version` (Sub 1261a) und vergleicht den vom Server gemeldeten
 * `buildCommit` mit dem im Bundle eingebauten `__BUILD_COMMIT__`. Bei Drift:
 *
 *   * Phase 1 (soft, sofort)   → startSilentAutoUpdate() lädt die neue
 *                                Version im Hintergrund und schaltet beim
 *                                nächsten Vordergrund-Wechsel still um
 *                                (kein Banner, kein Klick).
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
import { getShellInfo } from "@/app/lib/native/bridge";
import { applyKnownCommits } from "./bundle-integrity";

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
  /**
   * Native-Hülle (Android-APK aus dem Play Store) — Drift gegen den vom Server
   * gemeldeten Play-Store-Version-Code (Aufgabe 1261c). Im Browser/PWA immer
   * `"ok"` — die Felder sind dann `null`.
   *
   * Übergang von `"soft"` zu `"hard"` steuert der Server via
   * `nativeHardRequiredAfter` (Tag-Zeitpunkt + 3 Tage, lässt Google-Review Zeit).
   */
  nativeState: VersionDriftState;
  /** Aktueller Version-Code der laufenden APK (aus `getShellInfo()`), oder null. */
  nativeLocalCode: number | null;
  /** Höchster im Play Store freigegebener Version-Code laut Server, oder null. */
  nativeLatestCode: number | null;
  /** ISO-Zeitstempel ab dem die alte Native-Version hart geblockt wird. */
  nativeHardRequiredAfter: string | null;
}

interface VersionEndpointResponse {
  channel?: string;
  bundleHash?: string | null;
  buildTime?: string | null;
  buildCommit?: string | null;
  nativeLatest?: number | null;
  nativeHardRequiredAfter?: string | null;
  /** 1261d: known-commits-Window (aktueller + letzte N Releases). */
  knownCommits?: string[] | null;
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
 * Native-Version-State (Aufgabe 1261c) — nur auf der Android-Hülle relevant.
 *
 * Vergleicht den vom Server gemeldeten `nativeLatest` (Play-Store-Version-Code)
 * gegen den von der Native-Bruecke gelieferten `versionCode`. Drei Zustaende:
 *
 *  - `"ok"`   : Native-Code ≥ Soll-Code, oder kein Native-Shell, oder Server
 *               liefert keinen `nativeLatest`.
 *  - `"soft"` : Update verfuegbar, aber innerhalb der Grace-Period
 *               (`nativeHardRequiredAfter` in der Zukunft oder null).
 *  - `"hard"` : Update verfuegbar UND `nativeHardRequiredAfter` ist abgelaufen.
 *
 * Im Gegensatz zum Web-Bundle-Sync braucht der Native-Pfad keinen localStorage-
 * Drift-Marker: die Grace-Period haengt allein am Server-Zeitstempel — Aras
 * setzt ihn beim Play-Store-Native-Release auf „Live-Commit-Zeitpunkt + 3 Tage".
 */
function computeNativeState(
  nativeLatest: number | null,
  nativeHardRequiredAfter: string | null,
): { state: VersionDriftState; localCode: number | null } {
  const shell = getShellInfo();
  if (!shell || typeof shell.versionCode !== "number") {
    return { state: "ok", localCode: null };
  }
  const localCode = shell.versionCode;
  if (typeof nativeLatest !== "number" || nativeLatest <= localCode) {
    return { state: "ok", localCode };
  }
  // Drift erkannt — Grace-Period entscheidet zwischen soft und hard.
  if (!nativeHardRequiredAfter) return { state: "soft", localCode };
  const hardAt = Date.parse(nativeHardRequiredAfter);
  if (!Number.isFinite(hardAt)) return { state: "soft", localCode };
  return { state: Date.now() >= hardAt ? "hard" : "soft", localCode };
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
  const nativeLatestCode = serverData?.nativeLatest ?? null;
  const nativeHardRequiredAfter = serverData?.nativeHardRequiredAfter ?? null;
  const native = computeNativeState(nativeLatestCode, nativeHardRequiredAfter);

  // 1261d: knownCommits-Liste an das Bundle-Integrity-Modul durchreichen,
  // sobald der Server geantwortet hat. Auch bei "unknown"-Server reichen
  // wir einen serverCommit-Wert weiter, damit der UeberScreen das Banner
  // korrekt anzeigt (Drift-State entscheidet daneben).
  applyKnownCommits(serverData?.knownCommits ?? null, serverCommit);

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
      nativeState: native.state,
      nativeLocalCode: native.localCode,
      nativeLatestCode,
      nativeHardRequiredAfter,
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
      nativeState: native.state,
      nativeLocalCode: native.localCode,
      nativeLatestCode,
      nativeHardRequiredAfter,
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
    nativeState: native.state,
    nativeLocalCode: native.localCode,
    nativeLatestCode,
    nativeHardRequiredAfter,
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

/**
 * Stilles Auto-Update (Aufgabe 38).
 *
 * Ersetzt den früheren „Neue Version verfügbar“-Soft-Banner. Sobald der Server
 * (`/version`) einen neueren Web-Bundle-Commit meldet, lädt der Service-Worker
 * die neue Version im Hintergrund (`registration.update()` → `skipWaiting()` +
 * `clients.claim()` aus src/sw.ts aktivieren sie sofort). Der sichtbare Wechsel
 * (`location.reload()`) wird auf den nächsten Vordergrund-Wechsel verschoben —
 * nie mitten in der Nutzung, damit keine laufenden Eingaben verloren gehen. Ein
 * echter Cold-Start zieht den neuen Bundle ohnehin über den Netz-first-
 * Navigation-Handler in src/sw.ts.
 *
 * Der Hard-Block (`UpdateRequiredScreen`) bleibt als optionaler „Pflicht-Update-
 * sofort“-Kanal für Breaking-Changes erhalten und ist hier bewusst nicht
 * angefasst. Native-APK-Updates laufen weiterhin über den Play Store
 * (`NativeUpdateBanner`) — ein Reload kann die nicht aktualisieren.
 *
 * Läuft als globaler Singleton, einmal aus main.tsx gestartet.
 */
let silentAutoUpdateStarted = false;

async function warmServiceWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    await reg.update();
    if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
  } catch {
    // offline o.ä. — der nächste Poll versucht es erneut.
  }
}

export function startSilentAutoUpdate(): void {
  if (silentAutoUpdateStarted) return;
  silentAutoUpdateStarted = true;
  if (typeof document === "undefined") return;

  let pendingReload = false;

  // Pollt /version und vergleicht gegen den lokalen Bundle-Commit. Bei Web-
  // Bundle-Drift wird der Service-Worker im Hintergrund vorgewärmt und ein
  // anstehender Reload gemerkt. Gibt zurück, ob eine neue Version bereitliegt.
  const warmIfDrift = async (): Promise<boolean> => {
    if (pendingReload) return true;
    const info = await fetchVersionInfo();
    // Nur Web-Bundle-Drift (info.state) treibt den stillen Reload — der Native-
    // State läuft über den Play Store und ist per Reload nicht lösbar.
    if (info.state === "ok") return false;
    pendingReload = true;
    await warmServiceWorker();
    return true;
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    // Vordergrund-Wechsel ist ein sicherer Moment (der Nutzer hat in dieser
    // Sitzung noch nichts eingegeben) — bei bereitliegender oder frisch
    // erkannter neuer Version still durchschalten.
    void (async () => {
      if (await warmIfDrift()) window.location.reload();
    })();
  });

  // Cold-Start + 5-Min-Intervall: nur im Hintergrund vorwärmen, nicht mitten in
  // der Nutzung neu laden. Der Reload kommt beim nächsten Vordergrund-Wechsel.
  void warmIfDrift();
  setInterval(() => { void warmIfDrift(); }, POLL_INTERVAL_MS);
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
  nativeState: "ok",
  nativeLocalCode: null,
  nativeLatestCode: null,
  nativeHardRequiredAfter: null,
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
