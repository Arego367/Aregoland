/**
 * 3483: a test device runs the code that is on dev. The page of a person never
 * reloads by itself for a new version (version-sync.ts, Support #91) — it takes
 * it at the next real start. A test device starts once and then runs for days,
 * so it went on testing an old build: fixes landed on dev and the devices kept
 * reporting the red they fixed. Between two rounds (nothing of the device's own
 * runs then) the test run now loads dev's newer build — once per build, so a
 * reload that serves the old page again is no loop.
 */

import { applyVersionUpdate, fetchVersionInfo, type VersionInfo } from '@/app/lib/version-sync';

/** The build last reloaded for, in this tab's session — the brake. */
const RELOAD_MARKER = 'aregoland_testrun_reload';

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
export async function reloadForNewCode(busy: () => boolean = () => false): Promise<boolean> {
  if (busy()) return false;
  let v: VersionInfo;
  try { v = await fetchVersionInfo(); } catch { return false; }
  try {
    const build = buildToLoad(v, sessionStorage.getItem(RELOAD_MARKER));
    if (!build) return false;
    sessionStorage.setItem(RELOAD_MARKER, build);
  } catch {
    // No session storage: rather no reload than one without a brake.
    return false;
  }
  void applyVersionUpdate();
  return true;
}
