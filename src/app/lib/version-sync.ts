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
 *   * Phase 2 (hard, > 24 h)   → der Hinweis „Neue Version bereit" darf
 *                                erscheinen (5548; der Vollbild-Zwang ist weg).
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
import { shellRestartFailureLine } from "./native/shell-restart";
import { localKeyFamily } from "@/app/lib/local-store";
import { CoreCard, actCard, queryCard } from "@/app/lib/core/app-core";

declare const __BUILD_COMMIT__: string;
/** 5317: the own commit's time (ms), null when the build only had the clock. */
declare const __BUILD_COMMIT_MS__: number | null;
/** 6578: built by a seat's build check (`AREGOLAND_CHECK_BUILD`) — its shell never takes a web part from live. */
declare const __CHECK_BUILD__: boolean;

const POLL_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_HARD_AFTER_MS = 24 * 60 * 60 * 1000;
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
  /** 5317: time (ms) of live's commit, for „behind" vs „ahead"; null if the server does not say. */
  serverCommitMs?: number | null;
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
  /** 5317: live commit's own time (ms). */
  buildCommitMs?: number | null;
  buildCommit?: string | null;
  nativeLatest?: number | null;
  nativeHardRequiredAfter?: string | null;
  /** 2941j: Build, für den `nativeHardRequiredAfter` gesetzt wurde (fehlt = `nativeLatest`). */
  nativeHardRequiredCode?: number | null;
  /** 1261d: known-commits-Window (aktueller + letzte N Releases). */
  knownCommits?: string[] | null;
}

// 4928i: the rules are the core's (card App part `version`): the drift's
// state, its first sight per own bundle (5216), the hard-after time and its override, the
// native shell's state, the freshness line. What stays here: the reads of the
// raw keys the core cannot name (the override, the marks by prefix), the
// fetch, `Date.parse`, the service worker, the shell's update, the polling.

function versionAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { version: question });
}

/** The stored override of the hard-after time, as it lies (the core reads it as `parseInt`). */
function readHardOverride(): string | null {
  try {
    return localStorage.getItem(HARD_OVERRIDE_KEY);
  } catch {
    return null;
  }
}

// The drift marks' family, declared here for the store's reach list; the core reads and writes it.
void localKeyFamily("version-drift-since:", {
  stays: "device",
  why: "Seit wann DIESES Bündel vom Server-Stand abweicht.",
});

/** Remove the marks the core names by their prefixes, all but `keep`. */
function clearDriftMarks(clear: { prefixes: string[]; keep: string | null }): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (!clear.prefixes.some((p) => key.startsWith(p))) continue;
      if (key === clear.keep) continue;
      toRemove.push(key);
    }
    for (const key of toRemove) localStorage.removeItem(key);
  } catch {
    // localStorage nicht verfügbar — ignorieren
  }
}

/** `Date.parse` of the deadline for the core (`null`: none, or no date). */
function deadlineMs(after: string | null): number | null {
  if (!after) return null;
  const ms = Date.parse(after);
  return Number.isFinite(ms) ? ms : null;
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
  return versionAsk({
    q: "shellNative",
    shell: shell ? { platform: shell.platform, versionCode: shell.versionCode ?? null } : null,
    latest: typeof nativeLatest === "number" ? nativeLatest : null,
    hardAt: deadlineMs(nativeHardRequiredAfter),
    hardCode: typeof nativeHardRequiredCode === "number" ? nativeHardRequiredCode : null,
  });
}

/** Der reine Kern von {@link computeNativeState} — ohne Hülle, für den Prüflauf. */
export function nativeDriftState(
  localCode: number,
  nativeLatest: number | null,
  nativeHardRequiredAfter: string | null,
  nativeHardRequiredCode: number | null,
  now: number,
): VersionDriftState {
  return versionAsk({
    q: "native", local: localCode, now,
    latest: typeof nativeLatest === "number" ? nativeLatest : null,
    hardAt: deadlineMs(nativeHardRequiredAfter),
    hardCode: typeof nativeHardRequiredCode === "number" ? nativeHardRequiredCode : null,
  });
}

/**
 * Einmal `/version` abrufen und gegen `__BUILD_COMMIT__` vergleichen.
 * Reine Funktion ohne React-State — nutzbar in main.tsx, Tests, Diagnose.
 */
export async function fetchVersionInfo(): Promise<VersionInfo> {
  const localCommit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
  const hardOverride = readHardOverride();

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

  // Kein Server-Commit ⇒ kein verlässlicher Vergleich; gleiche Identität → in
  // Sync (die alten Drift-Marker gehen); sonst Drift seit der ersten Sicht.
  // Which, and the marks to remove, the core says (4928i).
  const drift = actCard<{
    state: VersionDriftState;
    driftSince: number | null;
    hardAfterMs: number;
    hardRemainingMs: number | null;
    clear?: { prefixes: string[]; keep: string | null };
  }>(CoreCard.App, { version: { op: "drift", local: localCommit, server: serverCommit ? String(serverCommit) : null, override: hardOverride } });
  if (drift.clear) clearDriftMarks(drift.clear);

  return {
    state: drift.state,
    localCommit,
    serverCommit,
    channel,
    buildTime,
    serverCommitMs: typeof serverData?.buildCommitMs === "number" ? serverData.buildCommitMs : null,
    driftSince: drift.driftSince,
    hardAfterMs: drift.hardAfterMs,
    hardRemainingMs: drift.hardRemainingMs,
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
  await applyVersionUpdateIf(() => true);
}

/** How long a tap waits for the shell's download (5548); a parameter for the check run. */
export interface StageWait { pollMs: number; maxMs: number }

/**
 * 5548 — the tap waits for the download that already runs. A shell starts its
 * own OTA check at launch (a ~40 MB bundle on a phone); while it runs,
 * `ota_check_now` answers at once with the version staged so far — the
 * running one. Read as „nothing new", the tap reloaded the page, the reload
 * served the pinned old bundle again and the update screen stood straight
 * back: Emma's phone (#333, 30.11) tapped „Jetzt aktualisieren" ten times in
 * two minutes, each a reload onto 950b1f504, while the download ran
 * underneath. So: ask again every {@link StageWait.pollMs} until another
 * version lies staged, the caller withdraws, or {@link StageWait.maxMs} has
 * run. `null` from the shell = no OTA way at all — nothing to wait for.
 */
export const OTA_STAGE_WAIT: StageWait = { pollMs: 3000, maxMs: 4 * 60 * 1000 };

async function waitForStagedVersion(localCommit: string, stillGo: () => boolean, wait: StageWait): Promise<string | null> {
  const until = Date.now() + wait.maxMs;
  for (;;) {
    const staged = await otaCheckNow();
    if (!staged || staged !== localCommit) return staged;
    if (!stillGo() || Date.now() + wait.pollMs > until) return staged;
    await new Promise((resolve) => setTimeout(resolve, wait.pollMs));
    if (!stillGo()) return staged;
  }
}

/**
 * {@link applyVersionUpdate} with a last word: `stillGo` is asked after the
 * slow part (the shell's bundle download, the service worker's update) and
 * right before the page ends. `false` there = nothing is reloaded, the page
 * stays as it is (5372: a test device took a partner's call during the
 * download and the restart hung it up). `true` = the reload is on its way.
 */
export async function applyVersionUpdateIf(stillGo: () => boolean, wait: StageWait = OTA_STAGE_WAIT): Promise<boolean> {
  if (isEmbeddedShell()) {
    // Eingebettet (Weg A): keinen Service-Worker — die neue Version besorgt
    // der Rust-Downloader (signiertes Bundle). Ein Reload allein serviert
    // dieselbe Version: ota_assets pinnt den laufenden Prozess auf den Stand
    // beim Start. Liegt eine andere Version bereit, startet die Hülle darum
    // neu (3327 — vorher kam der Zwang nach dem Klick einfach wieder). Geht
    // das nicht (Mobil-Hülle) oder liegt nichts Neues bereit, bleibt der
    // Reload — hier hat der Nutzer selbst auf „Jetzt aktualisieren" getippt.
    // 5548: „nichts Neues" erst, wenn auch der laufende Download fertig ist
    // ({@link waitForStagedVersion}).
    const localCommit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
    const staged = await waitForStagedVersion(localCommit, stillGo, wait);
    if (!stillGo()) return false;
    if (staged && staged !== localCommit && (await otaRestartShell())) return true;
    reloadWithTransition();
    return true;
  }
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        try { await reg.update(); } catch { /* offline o.ä. — Reload macht den Rest */ }
        if (!stillGo()) return false;
        if (reg.waiting) {
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
        }
      }
    }
  } catch {
    // Kein Service-Worker greifbar — der Reload macht den Rest.
  }
  if (!stillGo()) return false;
  // Reload mit sanftem Splash-Übergang (statt weißem Screen). Auf WebView
  // wirkt der Reload wie Cold-Start.
  reloadWithTransition();
  return true;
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
 * **Kein Reload mitten in der Nutzung (Support #91).** Die
 * bereitgelegte Version wird erst beim nächsten ECHTEN Kaltstart aktiv — im Web
 * über den Netz-first-Navigation-Handler in src/sw.ts, in der Hülle über den
 * Aktive-Version-Zeiger beim Start. Früher schaltete der Updater beim
 * Vordergrund-Wechsel (`visibilitychange` → `visible`) still um, in der Annahme,
 * das sei „nie mitten in der Nutzung". Die Annahme war falsch: aus dem
 * Hintergrund zurückzukommen IST mitten in der Nutzung — der Nutzer will genau
 * da weitermachen, wo er war. Ein Anruf während des Tippens hat so den halb
 * geschriebenen Text und die Stelle gekostet. Ein Reload verliert grundsätzlich
 * beides; darum passiert er nicht mehr von selbst — mit einer Ausnahme seit
 * 5216f (Aras 5216d): eingebettet, nach mindestens einer Stunde im Hintergrund,
 * mit bereitliegender neuer Version, ohne Anruf und ohne getippten Text
 * ({@link silentRestartDue}). Seit 5548 (Aras 5548n/5548t): nach 10 Minuten
 * im Hintergrund, und im Browser genauso.
 *
 * Den Vollbild-Zwang „Aktualisieren erforderlich" gibt es seit 5548 (Aras
 * 5548r) nicht mehr: still neu gestartet wird nach 10 Minuten im Hintergrund,
 * und wer nie im Hintergrund war, sieht nach 24 Stunden den Hinweis oben
 * ({@link isUpdateNoticeDue}). Native-APK-Updates laufen weiterhin über den Play Store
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

/**
 * 5548 (Aras 5548p) — the notice „Neue Version bereit" is due only once the
 * new version lies ready AND the running one has been behind live for the
 * hard-after time (24 h, the core's drift `hard`, counted per own bundle).
 * Before that the silent restart (10 min in the background) is meant to do it
 * unseen; a release several times a day no longer shows a row each time.
 */
export function isUpdateNoticeDue(): boolean {
  return updateReadyNow && storeInfo.state === "hard";
}

/** `useSyncExternalStore`-shaped subscription to {@link isUpdateNoticeDue}. */
export function subscribeUpdateNotice(listener: () => void): () => void {
  const onInfo: VersionListener = () => listener();
  updateReadyListeners.add(listener);
  const off = subscribeVersion(onInfo);
  return () => { updateReadyListeners.delete(listener); off(); };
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

/**
 * 5216f — the silent restart (Aras 5216d: „Beides"). A phone app whose
 * process is only ever thawed by wake pushes, never started anew, kept its web
 * part for days although the new one lay ready (#286, AL-Mia). When such an
 * app comes back to the foreground after at least {@link SILENT_RESTART_HIDDEN_MS}
 * in the background, the new version already lies ready, no call runs or
 * rings and nothing typed stands unsent on the page, it restarts onto the new
 * version; the person sees the loading screen briefly. Otherwise nothing
 * happens, and after 24 h the notice with its button stays the way of last
 * resort (the full-screen block is gone, 5548r).
 *
 * 5548 (Aras 5548n): 10 minutes instead of an hour — releases come several
 * times a day, and nobody should notice them. Since 5548t also in the browser:
 * there the tab reloads onto the warmed service worker.
 */
export const SILENT_RESTART_HIDDEN_MS = 10 * 60 * 1000;
/** Calls that arrive with the wake (a tapped ring) are given this long to show. */
export const SILENT_RESTART_SETTLE_MS = 3000;

let silentRestartBusy: (() => boolean) | null = null;

/** App.tsx says whether a call runs or rings (`true` = no restart now). */
export function setSilentRestartBusy(check: (() => boolean) | null): void {
  silentRestartBusy = check;
}

/**
 * Does the page hold typed text that would be lost — a text field, text area
 * or editable element with content? Conservative on purpose: any text counts,
 * also one that would survive, because a restart then waits for the next return.
 */
export function pageHoldsTypedText(doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
  if (!doc) return false;
  const textTypes = new Set(["", "text", "search", "email", "url", "tel", "number", "password"]);
  for (const el of Array.from(doc.querySelectorAll("input, textarea"))) {
    const field = el as HTMLInputElement | HTMLTextAreaElement;
    if (field.tagName === "INPUT" && !textTypes.has((field as HTMLInputElement).type ?? "")) continue;
    if (field.disabled || (field as HTMLInputElement).readOnly) continue;
    if (typeof field.value === "string" && field.value.trim() !== "") return true;
  }
  for (const el of Array.from(doc.querySelectorAll("[contenteditable]"))) {
    if ((el.getAttribute("contenteditable") ?? "").toLowerCase() === "false") continue;
    if ((el.textContent ?? "").trim() !== "") return true;
  }
  return false;
}

/** The pure rule of the silent restart (for the check run). */
export function silentRestartDue(o: { hiddenMs: number | null; ready: boolean; busy: boolean; typed: boolean }): boolean {
  return o.ready && !o.busy && !o.typed && o.hiddenMs !== null && o.hiddenMs >= SILENT_RESTART_HIDDEN_MS;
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

  // 5216f: back after the hidden time with the new version ready — restart
  // onto it, unless a call runs or rings or typed text stands on the page.
  // 5548t: the browser too (reload onto the warmed service worker).
  {
    let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
    let restarting = false;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const hiddenMs = hiddenAt === null ? null : Date.now() - hiddenAt;
      hiddenAt = null;
      if (restarting || !updateReady || hiddenMs === null || hiddenMs < SILENT_RESTART_HIDDEN_MS) return;
      setTimeout(() => {
        if (restarting || document.visibilityState !== "visible") return;
        const busy = silentRestartBusy?.() ?? true;
        if (!silentRestartDue({ hiddenMs, ready: updateReady, busy, typed: pageHoldsTypedText() })) return;
        restarting = true;
        const still = () => document.visibilityState === "visible"
          && !(silentRestartBusy?.() ?? true) && !pageHoldsTypedText();
        // 6578: the stage is asked again first. `updateReady` stops the
        // per-poll downloader run after the first stage, so a session left
        // open for days restarted onto that first staged version (the Linux
        // VM's real app: staged 65178962 on 14.12, live at 300063303 on
        // 17.12) and needed another restart for the newest. `otaCheckNow`
        // runs the downloader through (manifest, newer bundle) before it answers.
        const went = embedded
          ? otaCheckNow().then((staged) => (staged && staged !== storeInfo.localCommit && still() ? otaRestartShell() : false))
          : applyVersionUpdateIf(still);
        void went.then((ok) => { if (!ok) restarting = false; }, () => { restarting = false; });
      }, SILENT_RESTART_SETTLE_MS);
    });
  }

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
  const localCommit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
  const line = versionAsk<string>({
    q: "line",
    shell: shell ? { platform: shell.platform, versionCode: shell.versionCode ?? null, applicationId: shell.applicationId ?? null } : null,
    pc: shell ? null : pcEditionLabel(),
    apple: !shell && isAppleApp(),
    latest: typeof storeInfo.nativeLatestCode === "number" ? storeInfo.nativeLatestCode : null,
    local: localCommit,
    server: storeInfo.serverCommit ? String(storeInfo.serverCommit) : null,
    ready: isUpdateReady(),
    localAt: ownCommitMs(),
    serverAt: typeof storeInfo.serverCommitMs === "number" ? storeInfo.serverCommitMs : null,
    checkBuild: typeof __CHECK_BUILD__ === "boolean" && __CHECK_BUILD__ && isEmbeddedShell(),
  });
  // 6141: a restart onto the ready version that this process could not do —
  // why the app still runs the old web part although the new one lies ready.
  const restartFailed = shellRestartFailureLine();
  return restartFailed ? `${line} · ${restartFailed}` : line;
}

/** 5317: the running build's commit time (ms), or null. */
function ownCommitMs(): number | null {
  return typeof __BUILD_COMMIT_MS__ === "number" ? __BUILD_COMMIT_MS__ : null;
}

/** The shell half of {@link nativeFreshnessLine} — what it said before 5216. */

/**
 * 5216 — the web part's own freshness in front of the shell line. #286 (AL-Mia)
 * read „App-Stand: aktuell (native Hülle Build 705)" while its web part was
 * four live releases behind: the line only compared the shell with the Play
 * code, and a phone app whose process is only ever thawed, never started anew,
 * keeps the web part it started with. When the running web part is not live's,
 * the line says so, and whether the new one already lies ready (then only a
 * new start of the app is missing) or has not arrived yet. Live unknown (no
 * answer from `/version` yet) or the same → the shell line as before. 5317: with
 * both commits' own times known, only a running commit OLDER than live's warns —
 * a Mac on a build landed after live read „VERALTET" although it ran newer.
 * Pure, for the check run.
 */
export function withWebPartFreshness(
  shellLine: string,
  localCommit: string,
  serverCommit: string | null,
  ready: boolean,
  localAt: number | null = null,
  serverAt: number | null = null,
): string {
  return versionAsk<string>({ q: "webPart", shellLine, local: localCommit, server: serverCommit || null, ready, localAt, serverAt });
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
