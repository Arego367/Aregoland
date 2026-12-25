/**
 * 3483: a test device runs the code that is on dev. The page of a person never
 * reloads by itself for a new version (version-sync.ts, Support #91) — it takes
 * it at the next real start. A test device starts once and then runs for days,
 * so it went on testing an old build: fixes landed on dev and the devices kept
 * reporting the red they fixed. Between two rounds (nothing of the device's own
 * runs then) the test run now loads dev's newer build — once per build, so a
 * reload that serves the old page again is no loop.
 */

import { askShell } from '@/app/lib/testmode/metrics';
import { applyVersionUpdateIf, fetchVersionInfo, type VersionInfo } from '@/app/lib/version-sync';

/** The build last reloaded for, in this tab's session — the brake. */
const RELOAD_MARKER = 'aregoland_testrun_reload';

/**
 * 3797: how long the round waits for dev's `/version`. The fetch there has no
 * end of its own; on the elternteil iPhone a request that never came back held
 * the whole run — „läuft jetzt" with no scenario, no result for minutes.
 */
export const VERSION_WAIT_MS = 15_000;

/** 5372: how long the round waits for the update itself (the shell's bundle download). */
export const UPDATE_WAIT_MS = 120_000;

function versionWithin(ms: number): Promise<VersionInfo> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    fetchVersionInfo(),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('version timeout')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** Which build to reload for, or null: dev has another one and no reload for it was tried yet. */
export function buildToLoad(v: Pick<VersionInfo, 'state' | 'localCommit' | 'serverCommit'>, triedFor: string | null): string | null {
  if (v.state === 'ok' || !v.serverCommit || v.localCommit === 'unknown') return null;
  if (v.serverCommit === v.localCommit || v.serverCommit === triedFor) return null;
  return v.serverCommit;
}

/**
 * Reloads the page when dev has a newer build; `true` = the reload is on its way.
 * 3489: never while `busy` — the device's own rounds rest between two, but its
 * partner half may be in a partner's call right then; a reload there hung that
 * call up (the caller read „Hangup von Gegenseite“). The next round asks again.
 */
export async function reloadForNewCode(busy: () => boolean = () => false, waitMs = VERSION_WAIT_MS, updateMs = UPDATE_WAIT_MS): Promise<boolean> {
  if (busy()) return false;
  let v: VersionInfo;
  try { v = await versionWithin(waitMs); } catch { return false; }
  // 5372: a partner's call announced while dev was asked is served here first.
  if (busy()) return false;
  try {
    const build = buildToLoad(v, sessionStorage.getItem(RELOAD_MARKER));
    if (!build) return false;
    sessionStorage.setItem(RELOAD_MARKER, build);
  } catch {
    // No session storage: rather no reload than one without a brake.
    return false;
  }
  // 5372: the PC shell downloads the new bundle for seconds before it restarts;
  // kind2 took grosseltern's group call in that time and the restart hung it
  // up — the caller never heard its end. Asked again right before the page ends.
  // The round waits for that, but never without end (3797): past the limit the
  // update may not reload any more, the round goes on.
  let gaveUp = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const went = await Promise.race([
    applyVersionUpdateIf(() => !gaveUp && !busy()).catch(() => false),
    new Promise<boolean>((resolve) => { timer = setTimeout(() => { gaveUp = true; resolve(false); }, updateMs); }),
  ]).finally(() => clearTimeout(timer));
  if (went) return true;
  try { sessionStorage.removeItem(RELOAD_MARKER); } catch { /* next round tries again */ }
  return false;
}

/**
 * 6694: how far past the shell's own bound the Apple test page reloads itself,
 * so its web process has always passed that age.
 */
const AGED_MARGIN_MIN = 5;

/** 6694: how often the round asks the shell for its process's age — and the least age of a page that reloads for it. */
export const AGED_ASK_MS = 10 * 60_000;
let agedAskedAt = 0;

/**
 * 6694: a reload used to come only with a new build on dev. From 19 to
 * 21.12.2026 none landed: the elternteil iPhone's page ran 31 h and 36 h, its
 * web process grew and iOS killed it at 1.7 GB. So the page reloads between two
 * rounds without a new build too, once its web process has aged; `true` = the
 * reload is on its way. The Apple shell makes that reload in a fresh process
 * past its bound (`PageReturn.renewAfterSeconds`), and it alone names the bound
 * (`webRenewAfterMin`) — elsewhere a reload brings no fresh process.
 *
 * The age is the PROCESS's (`webProcessMin`), not the page's: the process
 * outlives a build's reload that comes just before the bound, and by the page's
 * age the next one would come only after nearly twice the bound. The page's own
 * age is the brake: should the shell not renew (camera or microphone running),
 * the next try waits {@link AGED_ASK_MS}.
 */
export async function reloadAgedPage(busy: () => boolean = () => false, now = Date.now(), pageStart = performance.timeOrigin): Promise<boolean> {
  if (now - Math.max(pageStart, agedAskedAt) < AGED_ASK_MS || busy()) return false;
  agedAskedAt = now;
  const shell = await askShell();
  const after = shell?.webRenewAfterMin;
  const age = shell?.webProcessMin;
  if (typeof after !== 'number' || typeof age !== 'number' || age < after + AGED_MARGIN_MIN || busy()) return false;
  window.location.reload();
  return true;
}

/**
 * 3755: a code piece this page's build names could not be fetched — WebKit
 * „Importing a module script failed.“, Chromium „Failed to fetch dynamically
 * imported module“, Firefox „error loading dynamically imported module“, and
 * Vite's own preload error.
 */
export function isMissingChunkError(error: string | null): boolean {
  return !!error && /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Unable to preload CSS/i.test(error);
}

/**
 * 3755: a red that only says the page's build is gone from dev is no finding.
 * After a deploy dev serves only the new build's file names (chunk-reload-guard.ts);
 * kind2's page on c9cf41c1a reached for the old `de` piece after de.json
 * changed and went red. Held back only when the round's reload for new code
 * (`reloadForNewCode`) is still due for dev's build — it runs the scenario again
 * there. Once that reload was tried, the red counts as any other.
 */
export async function heldForNewCode(r: { ok: boolean; error: string | null }, waitMs = VERSION_WAIT_MS): Promise<boolean> {
  if (r.ok || !isMissingChunkError(r.error)) return false;
  try {
    return buildToLoad(await versionWithin(waitMs), sessionStorage.getItem(RELOAD_MARKER)) !== null;
  } catch {
    return false;
  }
}
