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
import { reloadWithTransition } from "./boot-splash";
import { isEmbeddedShell } from "./server-base";
import { otaCheckNow, otaStagedVersion } from "./native/ota";
import {
  decideOtaSwap,
  nextReloadBudget,
  type ReloadBudgetState,
} from "./ota-swap";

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

function clearAllDriftKeys(keepPair?: { localCommit: string; serverCommit: string }): void {
  try {
    const keepDrift = keepPair ? driftStorageKey(keepPair.localCommit, keepPair.serverCommit) : null;
    const keepAttempt = keepPair ? reloadAttemptKey(keepPair.localCommit, keepPair.serverCommit) : null;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (!key.startsWith(STORAGE_KEY_PREFIX) && !key.startsWith(RELOAD_ATTEMPT_PREFIX)) continue;
      if (key === keepDrift || key === keepAttempt) continue;
      toRemove.push(key);
    }
    for (const key of toRemove) localStorage.removeItem(key);
  } catch {
    // Best-effort; nichts kritisch wenn alte Einträge liegen bleiben.
  }
}

// ── Stilles-Reload-Budget (Frieren beim Öffnen) ──────────────────────────────
// Der stille Reload lädt nur, was der Service Worker liefert. Scheitert das
// Netz genau im Aufwach-Moment (Funk noch nicht oben, Zombie-Socket), liefert
// der SW-Fallback die GECACHTE ALTE index.html — die frisch gebootete Seite
// erkennt dieselbe Drift erneut und würde beim nächsten Sichtbar-Werden wieder
// laden: „die App aktualisiert sich bei jedem Öffnen", jedes Mal hinter dem
// Vollbild-Splash. Das Budget erlaubt pro Commit-Paar nur wenige stille
// Versuche je Zeitfenster; danach bleibt die alte Version ruhig stehen. Der
// Hard-Block (24 h) bietet weiter den manuellen Weg (applyVersionUpdate zählt
// bewusst NICHT gegen das Budget), und ein echter neuer Deploy ändert das
// Commit-Paar → frisches Budget.
const RELOAD_ATTEMPT_PREFIX = "version-reload-attempt:";

function reloadAttemptKey(localCommit: string, serverCommit: string): string {
  return `${RELOAD_ATTEMPT_PREFIX}${localCommit}:${serverCommit}`;
}

/**
 * Einen stillen Reload-Versuch verbuchen; `false` = Budget aufgebraucht.
 * Die Rechnung selbst (Fenster, Höchstzahl) ist rein und unit-getestet
 * (`nextReloadBudget` in ota-swap.ts); hier nur die localStorage-Anbindung.
 */
function tryConsumeReloadBudget(localCommit: string, serverCommit: string): boolean {
  const key = reloadAttemptKey(localCommit, serverCommit);
  let prev: ReloadBudgetState | null = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as { count?: number; last?: number };
      if (typeof parsed.count === "number" && typeof parsed.last === "number") {
        prev = { count: parsed.count, last: parsed.last };
      }
    }
  } catch {
    // Kaputter Eintrag → wie leer behandeln.
  }
  const { allowed, next } = nextReloadBudget(prev, Date.now());
  if (!allowed) return false;
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Speicher voll — lieber laden als klemmen; das Budget greift dann eben nicht.
  }
  return true;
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
    clearAllDriftKeys({ localCommit, serverCommit });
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
 *   3. `reloadWithTransition()` — Cold-Reload mit frischer index.html (no-store)
 *      und neuen, hash-versionierten Assets. Blendet vorher den Boot-Splash ein
 *      (Support #54), damit der alte Inhalt in den Ladezustand überblendet statt
 *      weiß zu blitzen; der neue index.html führt den Splash nahtlos weiter.
 */
export async function applyVersionUpdate(): Promise<void> {
  try {
    if (isEmbeddedShell()) {
      // Eingebettet (Weg A): keinen Service-Worker — die neue Version besorgt
      // der Rust-Downloader (signiertes Bundle). Erst stagen lassen, sonst
      // serviert der Reload denselben Stand. Fehler egal: der Reload folgt
      // trotzdem (manueller Weg, zählt bewusst nicht gegen das Budget).
      await otaCheckNow();
    } else if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        try { await reg.update(); } catch { /* offline o.ä. — Reload macht den Rest */ }
        if (reg.waiting) {
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
        }
      }
    }
  } finally {
    // Reload mit sanftem Splash-Übergang (statt weißem Screen). Auf WebView
    // wirkt der Reload wie Cold-Start.
    reloadWithTransition();
  }
}

/**
 * Stilles Auto-Update (Aufgabe 38).
 *
 * Ersetzt den früheren „Neue Version verfügbar“-Soft-Banner. Sobald der Server
 * (`/version`) einen neueren Web-Bundle-Commit meldet, lädt der Service-Worker
 * die neue Version im Hintergrund (`registration.update()` → `skipWaiting()` +
 * `clients.claim()` aus src/sw.ts aktivieren sie sofort). Der sichtbare Wechsel
 * (`reloadWithTransition()` — Boot-Splash statt weißem Screen, Support #54) wird
 * auf den nächsten Vordergrund-Wechsel verschoben —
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
 * Gemeinsamer Versions-Store (Aufgabe 316d).
 *
 * Früher pollte jeder `useVersionSync()`-Aufruf (4 Stellen) plus der Silent-
 * Auto-Update-Singleton unabhängig `/version` — bei jedem Vordergrund-Wechsel
 * feuerten ~5 parallele Abfragen. Jetzt teilen sich alle Verbraucher EINEN
 * Poll: der Store hält den letzten Stand, pollt einmal (Cold-Start + 5-Min-
 * Intervall + visibilitychange/focus) und benachrichtigt alle Abonnenten.
 * Gleichzeitige `refresh`-Aufrufe werden zu einer laufenden Abfrage gebündelt.
 */
type VersionListener = (info: VersionInfo) => void;

let storeInfo: VersionInfo = INITIAL_STATE;
let storePollingStarted = false;
let inFlight: Promise<VersionInfo> | null = null;
const versionListeners = new Set<VersionListener>();

function refreshVersionStore(): Promise<VersionInfo> {
  // Parallele Aufrufe an die laufende Abfrage hängen, statt neu zu fetchen.
  if (inFlight) return inFlight;
  inFlight = fetchVersionInfo()
    .then((next) => {
      storeInfo = next;
      for (const l of versionListeners) l(next);
      return next;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

function ensureVersionStorePolling(): void {
  if (storePollingStarted) return;
  storePollingStarted = true;
  if (typeof document === "undefined") return;
  void refreshVersionStore();
  setInterval(() => { void refreshVersionStore(); }, POLL_INTERVAL_MS);
  const onVisible = () => {
    if (document.visibilityState === "visible") void refreshVersionStore();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
}

function subscribeVersion(listener: VersionListener): () => void {
  versionListeners.add(listener);
  ensureVersionStorePolling();
  return () => { versionListeners.delete(listener); };
}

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
  const embedded = isEmbeddedShell();
  let otaCheckInFlight = false;

  // Eingebettet (Weg A): kein Service-Worker — die neue Version besorgt der
  // Rust-Downloader der Hülle (signiertes Bundle, ota_downloader.rs).
  // `pendingReload` wird erst gesetzt, wenn wirklich ein ANDERES Bundle
  // bereitliegt: ein Reload vorher servierte denselben Stand und verbrennte
  // nur das Budget (Frieren-Fix). Der Downloader selbst drosselt (kein
  // Doppel-Lauf; ein signatur-gescheitertes Bundle wird nicht erneut geladen),
  // sodass der 5-Min-Poll hier höchstens einen kleinen Manifest-Abruf kostet.
  const ensureOtaStaged = async (localCommit: string): Promise<void> => {
    if (otaCheckInFlight) return;
    otaCheckInFlight = true;
    try {
      const staged = await otaCheckNow();
      if (staged && staged !== localCommit) pendingReload = true;
    } finally {
      otaCheckInFlight = false;
    }
  };

  // Am gemeinsamen Versions-Store hängen — kein eigener Poll mehr. Bei Web-
  // Bundle-Drift (info.state): im Web den Service-Worker vorwärmen und Reload
  // merken; eingebettet den Downloader anstoßen (der Merker kommt erst mit dem
  // gestagten Bundle). Der Native-State läuft über den Play Store und ist per
  // Reload nicht lösbar.
  const onInfo = (info: VersionInfo) => {
    if (pendingReload || info.state === "ok") return;
    if (embedded) {
      void ensureOtaStaged(info.localCommit);
      return;
    }
    pendingReload = true;
    void warmServiceWorker();
  };
  subscribeVersion(onInfo);
  onInfo(storeInfo);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    // Vordergrund-Wechsel ist ein sicherer Moment (der Nutzer hat in dieser
    // Sitzung noch nichts eingegeben). Erst den Store auffrischen (gebündelt mit
    // dem Store-eigenen visibilitychange-Poll), dann bei bereitliegender oder
    // frisch erkannter neuer Version still durchschalten.
    void (async () => {
      const info = await refreshVersionStore();
      if (!pendingReload) return;
      // Frisch gegengeprüft: Drift weg oder Server gerade nicht erreichbar
      // (state "ok" ohne serverCommit) → jetzt nicht laden. Kommt die Drift
      // wieder, re-armiert onInfo den Merker von selbst.
      if (info.state === "ok" || !info.serverCommit) {
        pendingReload = false;
        return;
      }
      if (embedded) {
        // Frisch gegengeprüft (Zeiger der Hülle): liegt doch kein anderes
        // Bundle bereit, nicht laden — der Reload servierte denselben Stand.
        // Downloader ggf. erneut anstoßen; der Merker re-armiert sich, sobald
        // er liefert.
        const staged = await otaStagedVersion();
        const action = decideOtaSwap({
          driftState: info.state,
          serverCommit: info.serverCommit,
          localCommit: info.localCommit,
          stagedVersion: staged,
        });
        if (action !== "reload") {
          pendingReload = false;
          if (action === "check") void ensureOtaStaged(info.localCommit);
          return;
        }
      }
      // Frieren beim Öffnen: höchstens wenige stille Versuche je Commit-Paar —
      // sonst lädt eine Seite, die immer wieder den alten Stand serviert
      // bekommt, bei JEDEM Öffnen erneut (Reload-Schleife hinterm Splash).
      if (!tryConsumeReloadBudget(info.localCommit, info.serverCommit)) {
        pendingReload = false;
        return;
      }
      pendingReload = false;
      reloadWithTransition();
    })();
  });
}

/**
 * 658b — Klartext-Zeile über die Aktualität der NATIVEN Android-Hülle, für den
 * Kopf jedes Diagnose-Mitschnitts (diagnostics.ts / call-diagnostics.ts).
 *
 * Warum das nötig ist: Die App hat zwei Teile. Der Web-Teil aktualisiert sich per
 * OTA von selbst (immer aktuell). Die native Hülle aktualisiert sich NUR bei
 * manueller Neuinstallation der neuen App — native Fixes (z.B. Sperrbildschirm-
 * Anruf) erreichen den Nutzer erst NACH dem Update. Die Diagnose zeigte zwar die
 * Build-Nummer, flaggte aber nicht „veraltet" — darum fiel tagelang nicht auf,
 * dass Mitschnitte von einer alten Hülle kamen (Aufgabe 658).
 *
 * Vergleich: laufender Build der Hülle ({@link getShellInfo}) gegen den zuletzt vom
 * Server (`/version`) gemeldeten Play-Store-Version-Code aus dem gemeinsamen Store
 * — synchron, ohne neuen Poll (der Store ist bei App-Start + alle 5 min frisch).
 * Im Browser/PWA gibt es keine native Hülle → der Web-Teil aktualisiert sich selbst.
 */
export function nativeFreshnessLine(): string {
  const shell = getShellInfo();
  if (!shell || typeof shell.versionCode !== "number") {
    return "App-Stand: Web-App (aktualisiert sich selbst)";
  }
  const local = shell.versionCode;
  const latest = storeInfo.nativeLatestCode;
  if (typeof latest !== "number") {
    return `App-Stand: native Hülle Build ${local} (neueste Version gerade nicht prüfbar)`;
  }
  if (local >= latest) return `App-Stand: aktuell (native Hülle Build ${local})`;
  return `⚠ VERALTET: native Hülle Build ${local} installiert, aktuell ist Build ${latest} — bitte App aktualisieren`;
}

/**
 * React-Hook: liest den Drift-State aus dem gemeinsamen Versions-Store.
 *
 * Alle Hook-Instanzen abonnieren denselben Store — es gibt nur einen `/version`-
 * Poll, egal wie viele Komponenten den Hook nutzen (Aufgabe 316d).
 */
export function useVersionSync(): VersionInfo & {
  refresh: () => Promise<void>;
  apply: () => Promise<void>;
} {
  const [info, setInfo] = useState<VersionInfo>(storeInfo);

  const refresh = useCallback(async () => {
    await refreshVersionStore();
  }, []);

  useEffect(() => {
    // Beim Mount auf den aktuell gepufferten Stand springen, dann abonnieren.
    setInfo(storeInfo);
    return subscribeVersion(setInfo);
  }, []);

  return { ...info, refresh, apply: applyVersionUpdate };
}
