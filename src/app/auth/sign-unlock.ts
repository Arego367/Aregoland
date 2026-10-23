/**
 * 3712 — signing on a locked phone.
 *
 * The Android Keystore key signs without a prompt, but only on an unlocked
 * phone (`setUnlockedDeviceRequired(true)`, HardwareKeyStore.kt). A push wake
 * on a locked phone runs the app in the background, and a signature there
 * fails; the shell says so with the one word `device_locked`.
 *
 * Most background signers need nothing from here: they keep their job when a
 * signature fails, and the unlock reconnects the lines
 * (`aregolandnative:user-unlocked` in `use-inbox-listener.ts`), which drains
 * the contact outbox, re-proves the login and re-sends the rosters. A signer
 * whose job nobody would look at again hands it to {@link retryAfterUnlock}.
 */

const USER_UNLOCKED_EVENT = "aregolandnative:user-unlocked";

/** True when a signature failed only because the phone is locked. */
export function isDeviceLockedSignError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return msg.includes("device_locked");
}

const waiting = new Map<string, () => unknown>();
let listening = false;

function runWaiting(): void {
  if (waiting.size === 0) return;
  const jobs = [...waiting.values()];
  waiting.clear();
  for (const job of jobs) {
    try {
      void Promise.resolve(job()).catch(() => { /* the job keeps its own fallback */ });
    } catch {
      /* the job keeps its own fallback */
    }
  }
}

function onVisibility(): void {
  if (typeof document !== "undefined" && document.visibilityState === "visible") runWaiting();
}

/**
 * Runs `job` once the person has the phone unlocked again — at the unlock
 * itself, or when the app comes to the front (that needs an unlocked phone
 * too). A second job under the same `key` replaces the first. Only in memory:
 * a job whose app ends before the unlock is retried by its own next start.
 */
export function retryAfterUnlock(key: string, job: () => unknown): void {
  waiting.set(key, job);
  if (listening) return;
  try {
    window.addEventListener(USER_UNLOCKED_EVENT, runWaiting);
    document.addEventListener("visibilitychange", onVisibility);
    listening = true;
  } catch {
    /* no window (test) */
  }
}

/** Tests only: what waits, and run it as the unlock would. */
export function waitingForUnlockForTests(): string[] {
  return [...waiting.keys()];
}
export function runUnlockForTests(): void {
  runWaiting();
}
