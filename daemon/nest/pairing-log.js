// 6055: the pairing's detail lines (5927k) on the Nest's own disk — with a
// deletion time (GDPR Art. 5(1)(c)(e), card 10, 10.88).
//
// <NEST_DATA_DIR>/pairing.log holds the lines of the LAST pairing run only:
// every run starts the file anew. The running Nest deletes it 7 days after its
// last line (checked at the service start and once a day). What goes in: the
// code laid and kept, the line's waiting and failure texts, the Nest's own
// device id. Never the requesting device's name or the account's AL-ID —
// those stand only on the terminal (`linkedLine`, through `say`).

import { appendFileSync, writeFileSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const PAIRING_LOG_NAME = 'pairing.log';
/** How long the last pairing's lines stay on the Nest. */
export const PAIRING_LOG_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** How often the running Nest looks whether the file is due. */
export const PAIRING_LOG_SWEEP_MS = 24 * 60 * 60 * 1000;

/** A writer for one pairing run: the file starts empty, then lines are appended.
 *  A disk that refuses is no reason to stop the pairing. */
export function openPairingLog(dataDir, now = () => new Date()) {
  const file = join(dataDir, PAIRING_LOG_NAME);
  try { writeFileSync(file, ''); } catch { /* no log is no reason to stop */ }
  return (...args) => {
    try { appendFileSync(file, `${now().toISOString()} ${args.join(' ')}\n`); } catch { /* no log is no reason to stop */ }
  };
}

/** Deletes pairing.log once its last line is older than PAIRING_LOG_KEEP_MS.
 *  Returns true when it deleted the file. */
export function prunePairingLog(dataDir, nowMs = Date.now()) {
  const file = join(dataDir, PAIRING_LOG_NAME);
  let mtimeMs;
  try { ({ mtimeMs } = statSync(file)); } catch { return false; }
  if (nowMs - mtimeMs < PAIRING_LOG_KEEP_MS) return false;
  try { unlinkSync(file); return true; } catch { return false; }
}

/** The running Nest's sweep: once now, then once a day (does not hold the process). */
export function startPairingLogSweep(dataDir, everyMs = PAIRING_LOG_SWEEP_MS) {
  prunePairingLog(dataDir);
  const timer = setInterval(() => { prunePairingLog(dataDir); }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
