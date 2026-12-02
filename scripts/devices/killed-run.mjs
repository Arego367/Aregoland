// 4870: a script run that was killed hard (SIGKILL — a seat's tool timeout, a
// `kill -9`, an OOM) closes no page: its page never goes hidden, so the test
// mode's start record (src/app/lib/testmode/metrics.ts, `countStart`) still
// says „standing in front", and the NEXT run's start counted as a restart —
// three runs of `send` in P137 on 13.11, two cut off, raised „neustart" on
// `skript-sender` (card 0.130). Its profile lock is the witness: a clean end,
// and an end by SIGINT/SIGTERM/SIGHUP, removes it; only a hard kill leaves it
// behind with a dead pid. Then the next run notes, before the app loads, that
// the old page was closed when that run began — as a closed tab is (the page
// takes that time itself, 4890: its storage is sealed).

import { readFileSync, statSync } from 'node:fs';

/**
 * When the run that left `lock` behind began (ms), if its process is gone —
 * null when there is no lock or its holder still runs. Read it BEFORE taking
 * the lock over.
 */
export function killedRunAt(lock) {
  try {
    const [pid] = readFileSync(lock, 'utf8').split('\n');
    const at = statSync(lock).mtimeMs;
    try { process.kill(Number(pid), 0); return null; } catch { /* gone */ }
    return Number(pid) === process.pid ? null : Math.round(at);
  } catch { return null; }
}

/**
 * On `page`'s first load only: hands the page the time the killed run began
 * as `window.__aregolandKilledRunAt`; metrics.ts `countStart` takes it for the
 * `hiddenAt` the dead page never wrote. 4890: the start record itself cannot
 * be edited from here — the device vault (card 0.88) seals localStorage, so
 * before the app opens it the record is an unreadable `av1.` entry (4870
 * edited it by name and never found it). sessionStorage is not sealed; its
 * marker keeps a later reload of the same page from being let off.
 */
export async function closeKilledPage(page, at) {
  if (at === null) return;
  await page.addInitScript(({ at }) => {
    /* global sessionStorage, window -- runs in the page */
    try {
      if (sessionStorage.getItem('__killedRunClosed')) return;
      sessionStorage.setItem('__killedRunClosed', '1');
      window.__aregolandKilledRunAt = at;
    } catch { /* no session storage: the start counts, as before */ }
  }, { at });
}

/**
 * 5733: the gap a script run leaves after it closed its page, before it ends
 * and frees the profile. The test mode lets off a start only when the page
 * before went hidden at least CLOSED_HIDDEN_MS (3 s, metrics.ts) earlier —
 * a reload comes back faster. Runs chained by hand (`status`, then `setup`,
 * then `hold`, seconds apart on 2.12 for P152) started the next page under
 * 3 s after the last close, and skript-kind counted 3 starts (card 0.130).
 * Waiting here keeps every next run of the same profile past that line.
 */
export const CLOSED_GAP_MS = 3_500;
export const afterClose = () => new Promise((r) => setTimeout(r, CLOSED_GAP_MS));
