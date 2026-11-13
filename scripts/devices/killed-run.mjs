// 4870: a script run that was killed hard (SIGKILL — a seat's tool timeout, a
// `kill -9`, an OOM) closes no page: its page never goes hidden, so the test
// mode's start record (src/app/lib/testmode/metrics.ts, `countStart`) still
// says „standing in front", and the NEXT run's start counted as a restart —
// three runs of `send` in P137 on 13.11, two cut off, raised „neustart" on
// `skript-sender` (card 0.130). Its profile lock is the witness: a clean end,
// and an end by SIGINT/SIGTERM/SIGHUP, removes it; only a hard kill leaves it
// behind with a dead pid. Then the next run notes, before the app loads, that
// the old page was closed when that run began — as a closed tab is.

import { readFileSync, statSync } from 'node:fs';

/** The key metrics.ts keeps its start record under (STARTS_KEY). */
const STARTS_KEY = 'aregoland_testmesswerte_starts';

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
 * On `page`'s first load only: the start record of a page that died in front
 * gets `hiddenAt` = when the killed run began. A record that already carries
 * one (its page went hidden) stays as it is.
 */
export async function closeKilledPage(page, at) {
  if (at === null) return;
  await page.addInitScript(({ key, at }) => {
    /* global localStorage, sessionStorage -- runs in the page */
    try {
      if (sessionStorage.getItem('__killedRunClosed')) return;
      sessionStorage.setItem('__killedRunClosed', '1');
      const rec = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (!rec || typeof rec !== 'object' || typeof rec.hiddenAt === 'number') return;
      localStorage.setItem(key, JSON.stringify({ ...rec, hiddenAt: at }));
    } catch { /* no record: nothing to close */ }
  }, { key: STARTS_KEY, at });
}
