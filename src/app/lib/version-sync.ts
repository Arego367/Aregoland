/**
 * Version-Drift-Sync (Aufgabe 1261b).
 *
 * Pollt `/version` (Sub 1261a) und vergleicht den vom Server gemeldeten
 * `buildCommit` mit dem im Bundle eingebauten `__BUILD_COMMIT__`. Bei Drift:
 *
 *   * Phase 1 (soft, sofort)   → startSilentAutoUpdate() legt die neue
 *                                Version im Hintergrund bereit. Sie wird erst
 *                                beim nächsten ECHTEN Kaltstart aktiv — die
 *                                laufende Sitzung wird nie unterbrochen.
 *   * Phase 2 (hard, > 24 h)   → UpdateRequiredScreen blockiert die App.
 *
 * Die Frist wird in localStorage als „seit-wann-veraltet"-Zeitstempel pro
 * Server-Commit gespeichert. Beim Wechsel des lokalen Bundles wird der
 * Eintrag automatisch verworfen (Schlüssel enthält den lokalen Commit).
 *
 * Wann geprüft wird:
 *   * Cold-Start nach App-Mount
 *   * alle 5 min (setInterval)
 *   * bei `visibilitychange` (Tab wird sichtbar nach Hintergrund)
 *
 * Geprüft heißt hier NUR: nachsehen und die neue Version bereitlegen. Geladen
 * wird die Seite dabei nie — dazu Support #91 unten bei startSilentAutoUpdate().
 *
 * Service-Worker-Update: `registration.update()` zieht den neuen sw.js, der
 * dank `skipWaiting()` + `clients.claim()` (in src/sw.ts) sofort aktiviert.
 * Beim nächsten Kaltstart kommen die neue index.html und Assets aus dem frisch
 * installierten Cache.
 */

import { useEffect, useState, useCallback } from "react";
import { getShellInfo } from "@/app/lib/native/bridge";
import { pcEditionLabel } from "@/app/lib/edition-version";
import { isAppleApp } from "@/app/lib/apple-app";
import { applyKnownCommits } from "./bundle-integrity";
import { reloadWithTransition } from "./boot-splash";
import { isEmbeddedShell } from "./server-base";
import { otaCheckNow, otaRestartShell } from "./native/ota";
import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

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
  /** 2941j: Build, für den `nativeHardRequiredAfter` gesetzt wurde (fehlt = `nativeLatest`). */
  nativeHardRequiredCode?: number | null;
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

const driftKey = localKeyFamily(STORAGE_KEY_PREFIX, {
  stays: "device",
  why: "Seit wann DIESES Bündel vom Server-Stand abweicht.",
});

function driftStorageKey(localCommit: string, serverCommit: string): LocalKey {
  return driftKey(`${localCommit}:${serverCommit}`);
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
  writeLocal(driftStorageKey(localCommit, serverCommit), String(value));
}

// Alt-Bestand: Schlüssel des früheren Stillen-Reload-Budgets. Der stille Reload
// selbst ist weg (Support #91) — die Einträge werden nur noch mit aufgeräumt,
// damit sie nicht ewig im Speicher der bestehenden Installationen liegen.
const RELOAD_ATTEMPT_PREFIX = "version-reload-attempt:";

function clearAllDriftKeys(keepPair?: { localCommit: string; serverCommit: string }): void {
  try {
    const keepDrift = keepPair ? driftStorageKey(keepPair.localCommit, keepPair.serverCommit) : null;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (!key.startsWith(STORAGE_KEY_PREFIX) && !key.startsWith(RELOAD_ATTEMPT_PREFIX)) continue;
      if (key === keepDrift) continue;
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
 *  - `"hard"` : Update verfuegbar UND `nativeHardRequiredAfter` ist abgelaufen
 *               UND die Hülle liegt unter dem Build, für den der Stichtag gesetzt
 *               wurde (`nativeHardRequiredCode`, 2941j). Ein späterer Release erbt
 *               den Stichtag nicht: wer nur hinter dem NEUEN Build liegt, sieht den
 *               weichen Hinweis. Fehlt die Zahl (älterer Server), gilt wie bisher
 *               `nativeLatest`.
 *
 * Im Gegensatz zum Web-Bundle-Sync braucht der Native-Pfad keinen localStorage-
 * Drift-Marker: die Grace-Period haengt allein am Server-Zeitstempel — Aras
 * setzt ihn beim Play-Store-Native-Release auf „Live-Commit-Zeitpunkt + 3 Tage".
 */
function computeNativeState(
  nativeLatest: number | null,
  nativeHardRequiredAfter: string | null,
  nativeHardRequiredCode: number | null,
): { state: VersionDriftState; localCode: number | null } {
  const shell = getShellInfo();
  // Der Server meldet den Play-Store-Code — der gilt nur für die Android-Hülle;
  // die iPhone-App kommt über den App Store (3375ab).
  if (!shell || shell.platform !== "android" || typeof shell.versionCode !== "number") {
    return { state: "ok", localCode: null };
  }
  const localCode = shell.versionCode;
  return {
    state: nativeDriftState(localCode, nativeLatest, nativeHardRequiredAfter, nativeHardRequiredCode, Date.now()),
    localCode,
  };
}

/** Der reine Kern von {@link computeNativeState} — ohne Hülle, für den Prüflauf. */
export function nativeDriftState(
  localCode: number,
  nativeLatest: number | null,
  nativeHardRequiredAfter: string | null,
  nativeHardRequiredCode: number | null,
  now: number,
): VersionDriftState {
  if (typeof nativeLatest !== "number" || nativeLatest <= localCode) return "ok";
  // Drift erkannt — Grace-Period entscheidet zwischen soft und hard.
  if (!nativeHardRequiredAfter) return "soft";
  const hardAt = Date.parse(nativeHardRequiredAfter);
  if (!Number.isFinite(hardAt)) return "soft";
  const hardCode = typeof nativeHardRequiredCode === "number" ? nativeHardRequiredCode : nativeLatest;
  if (localCode >= hardCode) return "soft";
  return now >= hardAt ? "hard" : "soft";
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
  // 2941j: …und zwar wirklich. Bis hierher lief ein gescheiterter Abruf unten in
  // den Zweig „kein Server-Commit" und meldete `ok` — ein harter Update-Zwang
  // (Web wie Native) fiel damit weg, sobald man das Netz abschaltete.
  if (!serverData) return storeInfo;

  const serverCommit = serverData?.buildCommit ?? null;
  const channel = serverData?.channel ?? null;
  const buildTime = serverData?.buildTime ?? null;
  const nativeLatestCode = serverData?.nativeLatest ?? null;
  const nativeHardRequiredAfter = serverData?.nativeHardRequiredAfter ?? null;
  const native = computeNativeState(nativeLatestCode, nativeHardRequiredAfter, serverData?.nativeHardRequiredCode ?? null);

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
  if (isEmbeddedShell()) {
    // Eingebettet (Weg A): keinen Service-Worker — die neue Version besorgt
    // der Rust-Downloader (signiertes Bundle). Ein Reload allein serviert
    // dieselbe Version: ota_assets pinnt den laufenden Prozess auf den Stand
    // beim Start. Liegt eine andere Version bereit, startet die Hülle darum
    // neu (3327 — vorher kam der Zwang nach dem Klick einfach wieder). Geht
    // das nicht (Mobil-Hülle) oder liegt nichts Neues bereit, bleibt der
    // Reload — hier hat der Nutzer selbst auf „Jetzt aktualisieren" getippt.
    const localCommit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
    const staged = await otaCheckNow();
    if (staged && staged !== localCommit && (await otaRestartShell())) return;
    reloadWithTransition();
    return;
  }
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
    // Reload mit sanftem Splash-Übergang (statt weißem Screen). Auf WebView
    // wirkt der Reload wie Cold-Start.
    reloadWithTransition();
  }
}

/**
 * Stilles Auto-Update (Aufgabe 38).
 *
 * Ersetzt den früheren „Neue Version verfügbar“-Soft-Banner. Sobald der Server
 * (`/version`) einen neueren Web-Bundle-Commit meldet, wird die neue Version im
 * Hintergrund BEREITGELEGT: im Web über den Service-Worker
 * (`registration.update()` → `skipWaiting()` + `clients.claim()` aus src/sw.ts),
 * in der eingebetteten Hülle über den signatur-prüfenden Rust-Downloader
 * (`otaCheckNow()`, 2.9.5).
 *
 * **Kein Reload aus der laufenden Sitzung heraus (Support #91).** Die
 * bereitgelegte Version wird erst beim nächsten ECHTEN Kaltstart aktiv — im Web
 * über den Netz-first-Navigation-Handler in src/sw.ts, in der Hülle über den
 * Aktive-Version-Zeiger beim Start. Früher schaltete der Updater beim
 * Vordergrund-Wechsel (`visibilitychange` → `visible`) still um, in der Annahme,
 * das sei „nie mitten in der Nutzung". Die Annahme war falsch: aus dem
 * Hintergrund zurückzukommen IST mitten in der Nutzung — der Nutzer will genau
 * da weitermachen, wo er war. Ein Anruf während des Tippens hat so den halb
 * geschriebenen Text und die Stelle gekostet. Ein Reload verliert grundsätzlich
 * beides; darum passiert er nicht mehr von selbst.
 *
 * Der Hard-Block (`UpdateRequiredScreen`) bleibt als optionaler „Pflicht-Update-
 * sofort“-Kanal für Breaking-Changes erhalten und ist hier bewusst nicht
 * angefasst — dort lädt der Nutzer mit Ansage und auf eigenen Knopfdruck.
 * Native-APK-Updates laufen weiterhin über den Play Store
 * (`NativeUpdateBanner`) — ein Reload kann die nicht aktualisieren.
 *
 * Läuft als globaler Singleton, einmal aus main.tsx gestartet.
 */
let silentAutoUpdateStarted = false;

/**
 * 4193p — „Neue Version bereit" (card 0.1.79, state `update-ready`). Set once
 * the new content lies ready while this session still shows the old one:
 * embedded = the shell staged an OTA version other than `__BUILD_COMMIT__`;
 * web = the service worker took the new version. It never goes back within a
 * session — only a restart ends it, and that starts a fresh module.
 * It only reports; the restart is the person's tap (Support #91).
 */
let updateReadyNow = false;
const updateReadyListeners = new Set<() => void>();

function markUpdateReady(): void {
  if (updateReadyNow) return;
  updateReadyNow = true;
  for (const l of updateReadyListeners) l();
}

/** Whether the new version lies ready for this session (see {@link markUpdateReady}). */
export function isUpdateReady(): boolean {
  return updateReadyNow;
}

/** `useSyncExternalStore`-shaped subscription to {@link isUpdateReady}. */
export function subscribeUpdateReady(listener: () => void): () => void {
  updateReadyListeners.add(listener);
  return () => { updateReadyListeners.delete(listener); };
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

/**
 * Ask the server NOW whether a newer web bundle stands, instead of waiting for
 * the next poll (2037s).
 *
 * This adds no mechanism. The store already polls every five minutes and on
 * every return to the foreground, and {@link startSilentAutoUpdate} already
 * reacts to drift. This only brings that question forward for a caller who has
 * just run into something it cannot read and for whom "unknown" most likely
 * means "the two versions differ" (**P18**) — looking is then the right move,
 * and discarding is not.
 *
 * Parallel calls hang on the running request, so calling it on every one of a
 * shell's repeated deliveries costs one fetch, not one per delivery.
 */
export function checkForNewerVersionNow(): Promise<VersionInfo> {
  return refreshVersionStore();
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

/**
 * Neue Version im Hintergrund bereitlegen (Web/PWA). `false` = hat nicht
 * geklappt, der nächste Poll soll es erneut versuchen.
 */
async function warmServiceWorker(): Promise<boolean> {
  if (!("serviceWorker" in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    // Registrierung steht noch nicht: `startSilentAutoUpdate()` läuft aus dem
    // Bridge-Init heraus, der Service-Worker wird erst im `load`-Listener
    // angemeldet. Meldet /version in diesem Fenster eine Drift, gibt es hier
    // noch nichts vorzuwärmen — kein Erfolg, also erneut versuchen.
    if (!reg) return false;
    await reg.update();
    if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
    return true;
  } catch {
    // offline o.ä. — der nächste Poll versucht es erneut.
    return false;
  }
}

export function startSilentAutoUpdate(): void {
  if (silentAutoUpdateStarted) return;
  silentAutoUpdateStarted = true;
  if (typeof document === "undefined") return;

  // Merker: die neue Version liegt bereit und wird beim nächsten Kaltstart
  // aktiv. Er verhindert nur, dass wir bei jedem 5-Min-Poll erneut vorwärmen
  // bzw. den Downloader anstoßen. Er löst keinen Neustart aus; er meldet nur
  // die Zeile „Neue Version bereit" (markUpdateReady, 4193p).
  let updateReady = false;
  const embedded = isEmbeddedShell();
  let otaCheckInFlight = false;

  // Eingebettet (Weg A): kein Service-Worker — die neue Version besorgt der
  // Rust-Downloader der Hülle (signiertes Bundle, ota_downloader.rs). Der
  // Downloader selbst drosselt (kein Doppel-Lauf; ein signatur-gescheitertes
  // Bundle wird nicht erneut geladen), sodass der 5-Min-Poll hier höchstens
  // einen kleinen Manifest-Abruf kostet. Aktiv wird das gestagte Bundle beim
  // nächsten Start der Hülle — die laufende Sitzung bleibt auf ihrer Version.
  const ensureOtaStaged = async (localCommit: string): Promise<void> => {
    if (otaCheckInFlight) return;
    otaCheckInFlight = true;
    try {
      const staged = await otaCheckNow();
      if (staged && staged !== localCommit) {
        updateReady = true;
        markUpdateReady();
      }
    } finally {
      otaCheckInFlight = false;
    }
  };

  // Am gemeinsamen Versions-Store hängen — kein eigener Poll mehr. Bei Web-
  // Bundle-Drift (info.state): im Web den Service-Worker vorwärmen; eingebettet
  // den Downloader anstoßen. Der Native-State läuft über den Play Store und ist
  // per Web-Update ohnehin nicht lösbar.
  let warmInFlight = false;
  const onInfo = (info: VersionInfo) => {
    if (updateReady || info.state === "ok") return;
    if (embedded) {
      void ensureOtaStaged(info.localCommit);
      return;
    }
    // Merker erst bei ERFOLG setzen — sonst bliebe ein gescheitertes
    // Vorwärmen (Service-Worker noch nicht angemeldet, offline) für den Rest
    // der Sitzung stehen und die neue Version käme nie in den Cache.
    if (warmInFlight) return;
    warmInFlight = true;
    void warmServiceWorker()
      .then((ok) => {
        if (!ok) return;
        updateReady = true;
        markUpdateReady();
      })
      .finally(() => { warmInFlight = false; });
  };
  subscribeVersion(onInfo);
  onInfo(storeInfo);

  // Bewusst KEIN visibilitychange-Reload mehr (Support #91). Der Store pollt
  // beim Vordergrund-Wechsel ohnehin selbst (ensureVersionStorePolling) — das
  // hält die bereitgelegte Version frisch, ohne die Sitzung anzufassen.
}

/**
 * 658b — Klartext-Zeile über die Aktualität der NATIVEN Android-Hülle, für den
 * Kopf jedes Diagnose-Mitschnitts (diagnostics.ts / call-diagnostics.ts).
 *
 * Warum das nötig ist: Die App hat zwei Teile. Der Web-Teil aktualisiert sich per
 * OTA von selbst — aktiv aber erst beim nächsten Start der App (5216: darum sagt
 * die Zeile auch, wenn er hinter live liegt, {@link withWebPartFreshness}). Die native Hülle aktualisiert sich NUR bei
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
  const shellLine = shellFreshnessLine(shell);
  const localCommit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
  return withWebPartFreshness(shellLine, localCommit, storeInfo.serverCommit, isUpdateReady());
}

/** The shell half of {@link nativeFreshnessLine} — what it said before 5216. */
function shellFreshnessLine(shell: ReturnType<typeof getShellInfo>): string {
  if (!shell || typeof shell.versionCode !== "number") {
    // 3832b: the PC shell is no web app — its head said „Web-App" (#141).
    const pc = !shell ? pcEditionLabel() : null;
    if (pc) return `App-Stand: PC-Hülle ${pc} (Web-Teil aktualisiert sich selbst)`;
    // 4343c: the Mac app carries its web part in the app bundle (no shell_info).
    if (!shell && isAppleApp()) return "App-Stand: Mac-App (Web-Teil im App-Bündel)";
    return "App-Stand: Web-App (aktualisiert sich selbst)";
  }
  if (shell.platform !== "android") {
    return `App-Stand: iPhone-App Build ${shell.versionCode} (Updates über den App Store)`;
  }
  const local = shell.versionCode;
  // 3426au: the Kotlin test shell (eu.aregoland.app.kotlin) has its own build
  // numbers and no Play entry — compared with the Play code it always read VERALTET.
  if (shell.applicationId === "eu.aregoland.app.kotlin") {
    return `App-Stand: Kotlin-Testhülle Build ${local} (nicht im Play Store, kein Vergleich)`;
  }
  const latest = storeInfo.nativeLatestCode;
  if (typeof latest !== "number") {
    return `App-Stand: native Hülle Build ${local} (neueste Version gerade nicht prüfbar)`;
  }
  if (local >= latest) return `App-Stand: aktuell (native Hülle Build ${local})`;
  return `⚠ VERALTET: native Hülle Build ${local} installiert, aktuell ist Build ${latest} — bitte App aktualisieren`;
}

/**
 * 5216 — the web part's own freshness in front of the shell line. #286 (AL-Mia)
 * read „App-Stand: aktuell (native Hülle Build 705)" while its web part was
 * four live releases behind: the line only compared the shell with the Play
 * code, and a phone app whose process is only ever thawed, never started anew,
 * keeps the web part it started with. When the running web part is not live's,
 * the line says so, and whether the new one already lies ready (then only a
 * new start of the app is missing) or has not arrived yet. Live unknown (no
 * answer from `/version` yet) or the same → the shell line as before. Pure, for
 * the check run.
 */
export function withWebPartFreshness(
  shellLine: string,
  localCommit: string,
  serverCommit: string | null,
  ready: boolean,
): string {
  if (!serverCommit || localCommit === "unknown" || serverCommit === localCommit) return shellLine;
  const short = (c: string) => c.slice(0, 9);
  const state = ready
    ? "neue Version liegt bereit, wirkt erst nach Neustart der App"
    : "neue Version noch nicht bereitgelegt";
  const web = `⚠ Web-Teil VERALTET: läuft ${short(localCommit)}, live ist ${short(serverCommit)} — ${state}`;
  // „App-Stand: aktuell (…)" beside it would contradict the warning: the shell
  // half keeps only what it says about the shell.
  const shellHalf = shellLine
    .replace(/^App-Stand: aktuell \((.*)\)$/, "$1 aktuell")
    .replace(/^App-Stand: /, "");
  return `${web} · ${shellHalf}`;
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
