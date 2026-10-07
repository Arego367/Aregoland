/**
 * Aregoland — the backup engine's own bookkeeping keys and the one lock every
 * backup/restore run goes through (2912w).
 *
 * Its own small module so that `account-secret.ts` can reach the lock without
 * importing the engine (engine → cloud-crypto → account-secret would be a cycle).
 * It imports nothing but the local-store door.
 */
import { localKey } from "@/app/lib/local-store";

export const UPLOAD_STATE_KEY = localKey("aregoland_cloud_backup_upload_state", {
  stays: "transport",
  why: "Buchhaltung, welche Pakete DIESES Gerät schon hochgeladen hat.",
});

/**
 * What this device ever uploaded as SINGLE large elements:
 * `{ [category]: { [elementId]: BinaryEntry } }` (shape in cloud-backup-engine.ts).
 */
export const BINARY_STATE_KEY = localKey("aregoland_cloud_backup_binary_state", {
  stays: "transport",
  why: "Buchhaltung der einzeln abgelegten großen Elemente dieses Geräts.",
});

export const LOAD_STATE_KEY = localKey("aregoland_cloud_backup_load_state", {
  stays: "transport",
  why: "Buchhaltung, welche Pakete DIESES Gerät schon zurückgeholt hat.",
});

export const ENABLED_KEY = localKey("aregoland_cloud_backup_enabled", {
  stays: "device",
  why: "Jedes Gerät lädt seine eigenen Pakete hoch; ob es das von selbst tut, entscheidet dieses Gerät.",
});

/** The highest stand seen per package path (1629j; doc at its use in cloud-backup-engine.ts). */
export const STAND_STATE_KEY = localKey("aregoland_cloud_backup_stand_state", {
  stays: "transport",
  why: "Buchhaltung, welchen Stand DIESES Gerät je Paket zuletzt gesehen hat.",
});

let activeRuns = 0;
const afterRun = new Set<() => void>();
let runTail: Promise<void> = Promise.resolve();

/**
 * A run in flight holds its own copy of the upload/element state and writes it
 * back whole at its end. Whoever drops that state meanwhile (a new account
 * secret, account-secret.ts) has `again` called once the run is over; with no
 * run in flight nothing is queued.
 */
export function repeatAfterActiveCloudRun(again: () => void): void {
  if (activeRuns > 0) afterRun.add(again);
}

/**
 * Runs `fn` exclusively: backup and restore runs never overlap, whoever starts
 * them (scheduler, "Jetzt sichern", rescue button). A second caller waits for the
 * running one and then runs itself — the incremental check makes that cheap.
 *
 * In-process on purpose (2941cd): a second tab or window of the same browser
 * profile does not run the app at all (`app-instance.ts`, Web Locks, 1902z), so
 * there is no second run to keep out. The one handover — „Hier verwenden"
 * stealing from a window that does not answer — steals from a frozen page that
 * runs no code, and that page reloads the moment it runs again.
 */
export function exclusiveCloudRun<T>(fn: () => Promise<T>): Promise<T> {
  const run = runTail.then(async () => {
    activeRuns++;
    try {
      return await fn();
    } finally {
      activeRuns--;
      if (activeRuns === 0 && afterRun.size > 0) {
        const pending = [...afterRun];
        afterRun.clear();
        for (const again of pending) again();
      }
    }
  });
  runTail = run.then(() => undefined, () => undefined);
  return run;
}
