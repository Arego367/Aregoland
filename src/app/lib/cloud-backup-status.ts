/**
 * Aregoland — How the backup runs of THIS device went (task 1772).
 *
 * The backup engine (`cloud-backup-engine.ts`) already collects every failure
 * in `failed` — but the automatic run (`cloud-backup-scheduler.ts`) threw the
 * result away. A dead cloud access therefore backed up into nothing for months,
 * and the run still reported "done" (P16). Nothing was missing in the
 * measurement, only a reader.
 *
 * This file is that reader. It keeps exactly what a person needs to learn,
 * without looking on their own, that their backup no longer arrives:
 *
 *  - `lastCompleteAt` — the last run that got EVERYTHING into the cloud. Shown on
 *    the backup page as "last fully backed up". A run that is only waiting for
 *    Wi-Fi (939) does not advance it: waiting is not broken, but it is not
 *    complete either.
 *  - `trouble` — since when runs have stopped arriving completely, how many in a
 *    row, how the last one ended and why (P14). Stays until a complete run
 *    clears it; the status card on the backup page hangs on it.
 *  - `toldAt` — when the person was last pointed there by a toast, so the hint
 *    comes rarely and never urges (P13).
 *
 * No import from the engine: it records into this file, not the other way round.
 */

import { localKey, readLocal, writeLocal, type LocalKey } from '@/app/lib/local-store';
import { isBackupTransferNetworkError } from '@/app/lib/cloud-backup-transfer';

export const CLOUD_BACKUP_STATUS_KEY = localKey('aregoland_cloud_backup_status', {
  stays: 'device',
  why: 'Wie die Sicherungs-Läufe DIESES Geräts ausgegangen sind — jedes Gerät sichert für sich.',
});

/** Fired on every change of the recorded status. */
export const CLOUD_BACKUP_STATUS_EVENT = 'aregoland-cloud-backup-status-changed';

/**
 * Why the last run did not arrive completely — each one names who can resolve it.
 *
 * * `unreachable` — the request never reached the storage (web build: nearly
 *   always missing CORS; otherwise address or network). The person fixes it at
 *   their storage provider or in the access.
 * * `denied` — the storage answered 401/403: the access lacks a right it needs
 *   (read, write or delete). The person fixes it at their storage provider.
 * * `clock` — the storage refused because this device's clock is off (S3
 *   `RequestTimeTooSkewed`, also a 403). Not a missing right: the person fixes
 *   the device's date and time, not the access (2941j).
 * * `other` — single items failed for other reasons; the app keeps trying.
 */
export type CloudBackupTroubleCause = 'unreachable' | 'denied' | 'clock' | 'other';

export interface CloudBackupTrouble {
  /** First run since the last complete one that did not arrive completely. */
  since: number;
  /** Consecutive runs that did not arrive completely. */
  runs: number;
  /** When the most recent of them ended. */
  lastAt: number;
  /** `failed` — nothing arrived; `partial` — some did, some did not. */
  outcome: 'partial' | 'failed';
  failedCount: number;
  cause: CloudBackupTroubleCause;
}

export interface CloudBackupStatus {
  lastCompleteAt: number | null;
  trouble: CloudBackupTrouble | null;
  toldAt: number | null;
}

/** The part of `CloudBackupResult` this file reads — structural, to keep the engine import out. */
export interface CloudBackupRunResult {
  ran: boolean;
  uploaded: string[];
  failed: { category: string; error: string }[];
  deferred: number;
  binary: { uploaded: number };
}

/** Where the status lives — the storage door by default, injectable for tests. */
export interface CloudBackupStatusStore {
  read(key: string): string | null;
  write(key: LocalKey, value: string): boolean;
}

const defaultStore: CloudBackupStatusStore = {
  read: (k) => readLocal(k),
  write: (k, v) => writeLocal(k, v),
};

const EMPTY: CloudBackupStatus = { lastCompleteAt: null, trouble: null, toldAt: null };

/**
 * Runs in a row before the trouble counts as proven for a toast — one failed run
 * is a blip (app closed mid-upload, a dropped connection). Same spirit as the
 * device-sync failure threshold.
 */
export const TROUBLE_RUNS_BEFORE_TELLING = 3;
/** …and it has to have lasted at least this long. */
export const TROUBLE_AGE_BEFORE_TELLING_MS = 60 * 60 * 1000;
/** At most one toast per day while the same trouble lasts (P13). */
export const TELL_AGAIN_AFTER_MS = 24 * 60 * 60 * 1000;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function parseTrouble(v: unknown): CloudBackupTrouble | null {
  if (!v || typeof v !== 'object') return null;
  const t = v as Record<string, unknown>;
  const since = num(t.since);
  const lastAt = num(t.lastAt);
  const runs = num(t.runs);
  const failedCount = num(t.failedCount);
  if (since === null || lastAt === null || runs === null || failedCount === null) return null;
  const outcome = t.outcome === 'failed' ? 'failed' : 'partial';
  const cause: CloudBackupTroubleCause =
    t.cause === 'unreachable' || t.cause === 'denied' || t.cause === 'clock' ? t.cause : 'other';
  return { since, lastAt, runs, failedCount, outcome, cause };
}

export function loadCloudBackupStatus(store: CloudBackupStatusStore = defaultStore): CloudBackupStatus {
  const raw = store.read(CLOUD_BACKUP_STATUS_KEY);
  if (!raw) return { ...EMPTY };
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    return { lastCompleteAt: num(d.lastCompleteAt), trouble: parseTrouble(d.trouble), toldAt: num(d.toldAt) };
  } catch {
    return { ...EMPTY };
  }
}

function save(store: CloudBackupStatusStore, status: CloudBackupStatus): void {
  // A rejected write is reported by the storage door itself (0.48); the next run
  // records again.
  store.write(CLOUD_BACKUP_STATUS_KEY, JSON.stringify(status));
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try { window.dispatchEvent(new Event(CLOUD_BACKUP_STATUS_EVENT)); } catch { /* no DOM events (tests) */ }
  }
}

/** HTTP 401/403 as the transfer writes it into the message (`backup_transfer_s3_<op>_<status>:`). */
const DENIED_RE = /backup_transfer_s3_[a-z]+_(401|403)\b/;

/** Which cause the collected errors point to — the one the person can act on first. */
export function classifyBackupErrors(errors: readonly string[]): CloudBackupTroubleCause {
  if (errors.some((e) => isBackupTransferNetworkError(e))) return 'unreachable';
  // A skewed clock comes back as 403 as well — the error code in the body tells.
  if (errors.some((e) => DENIED_RE.test(e) && e.includes('RequestTimeTooSkewed'))) return 'clock';
  if (errors.some((e) => DENIED_RE.test(e))) return 'denied';
  return 'other';
}

/**
 * Records one run. `run` is the engine's result, or `{ thrown }` if the run
 * itself threw. A run that did not start (`ran: false` — not ready, no identity,
 * waiting for Wi-Fi) changes nothing: it says nothing about whether a backup
 * arrives.
 */
export function recordCloudBackupRun(
  run: CloudBackupRunResult | { thrown: unknown },
  now: number,
  store: CloudBackupStatusStore = defaultStore,
): CloudBackupStatus {
  const before = loadCloudBackupStatus(store);
  let errors: string[];
  let saved = 0;
  if ('thrown' in run) {
    const e = run.thrown;
    errors = [e instanceof Error ? e.message : String(e)];
  } else {
    if (!run.ran) return before;
    errors = run.failed.map((f) => f.error);
    saved = run.uploaded.length + run.binary.uploaded;
    if (!errors.length) {
      // Something still waits for Wi-Fi: not broken, not complete — nothing to record.
      if (run.deferred > 0) return before;
      const next: CloudBackupStatus = { lastCompleteAt: now, trouble: null, toldAt: null };
      save(store, next);
      return next;
    }
  }
  const prev = before.trouble;
  const next: CloudBackupStatus = {
    ...before,
    trouble: {
      since: prev?.since ?? now,
      runs: (prev?.runs ?? 0) + 1,
      lastAt: now,
      outcome: saved > 0 ? 'partial' : 'failed',
      failedCount: errors.length,
      cause: classifyBackupErrors(errors),
    },
  };
  save(store, next);
  return next;
}

/** Is the trouble proven and has the person not been pointed at it today? */
export function shouldTellCloudBackupTrouble(status: CloudBackupStatus, now: number): boolean {
  const t = status.trouble;
  if (!t) return false;
  if (t.runs < TROUBLE_RUNS_BEFORE_TELLING) return false;
  if (now - t.since < TROUBLE_AGE_BEFORE_TELLING_MS) return false;
  return status.toldAt === null || now - status.toldAt >= TELL_AGAIN_AFTER_MS;
}

export function markCloudBackupTroubleTold(now: number, store: CloudBackupStatusStore = defaultStore): void {
  save(store, { ...loadCloudBackupStatus(store), toldAt: now });
}
