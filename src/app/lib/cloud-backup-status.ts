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
import { queryCard, CoreCard } from '@/app/lib/core/app-core';

// 3835ai: the status' rules are the core's (`core/src/cards/cloud/backup_rules.rs`);
// the store (injectable for tests) and the change event stay here.
const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { backupRules: q });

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

export function loadCloudBackupStatus(store: CloudBackupStatusStore = defaultStore): CloudBackupStatus {
  return JSON.parse(rules<string>({ q: 'parseStatus', raw: store.read(CLOUD_BACKUP_STATUS_KEY) })) as CloudBackupStatus;
}

function save(store: CloudBackupStatusStore, status: CloudBackupStatus): void {
  // A rejected write is reported by the storage door itself (0.48); the next run
  // records again.
  store.write(CLOUD_BACKUP_STATUS_KEY, JSON.stringify(status));
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try { window.dispatchEvent(new Event(CLOUD_BACKUP_STATUS_EVENT)); } catch { /* no DOM events (tests) */ }
  }
}

/** Which cause the collected errors point to — the one the person can act on first. */
export function classifyBackupErrors(errors: readonly string[]): CloudBackupTroubleCause {
  // Network/CORS first; a skewed clock comes back as 403 too (the body's code tells).
  return rules<CloudBackupTroubleCause>({ q: 'classify', errors: [...errors] });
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
  const before = store.read(CLOUD_BACKUP_STATUS_KEY);
  const q = 'thrown' in run
    ? { thrown: run.thrown instanceof Error ? run.thrown.message : String(run.thrown) }
    : { ran: run.ran, errors: run.failed.map((f) => f.error), saved: run.uploaded.length + run.binary.uploaded, deferred: run.deferred };
  // A run that did not start, or only waits for Wi-Fi, records nothing.
  const out = rules<{ status: string; save: boolean }>({ q: 'record', before, now, ...q });
  const next = JSON.parse(out.status) as CloudBackupStatus;
  if (out.save) save(store, next);
  return next;
}

/** Is the trouble proven and has the person not been pointed at it today? */
export function shouldTellCloudBackupTrouble(status: CloudBackupStatus, now: number): boolean {
  return rules<boolean>({ q: 'shouldTell', status: JSON.stringify(status), now });
}

export function markCloudBackupTroubleTold(now: number, store: CloudBackupStatusStore = defaultStore): void {
  save(store, JSON.parse(rules<string>({ q: 'told', before: store.read(CLOUD_BACKUP_STATUS_KEY), now })) as CloudBackupStatus);
}
