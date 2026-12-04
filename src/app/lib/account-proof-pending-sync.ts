/**
 * The pending recovery key — device sync side (5356ah, CEO 5356x).
 *
 * Apart from `account-proof-pending.ts` for the same reason as
 * `account-proof-fp-sync.ts`: the sync engine stays out of the boot chain.
 *
 * 1. Value pot `account_proof_pending` (sealed with the account secret like
 *    every pot): a record from another device is taken only when its device
 *    signatures hold against the own roster and the core lets it stand
 *    (`mayTakePending`); a younger stamp alone changes nothing.
 * 2. Every device asks at start and then every hour whether its OWN 7 days
 *    have passed (`promotePendingKey`); then the key becomes the account
 *    record here.
 */

import { registerSyncedValue, defineValuePot } from "@/app/lib/sync-engine";
import {
  ACCOUNT_PROOF_PENDING_AT_KEY,
  ACCOUNT_PROOF_PENDING_EVENT,
  getPendingRecord,
  mayTakePending,
  promotePendingKey,
  takePending,
} from "@/app/auth/account-proof-pending";

const POT_ACCOUNT_PROOF_PENDING = defineValuePot("account_proof_pending");

/** How often a running app asks whether the 7 days have passed. */
export const PENDING_PROMOTE_EVERY_MS = 60 * 60 * 1000;

let wired = false;
let cached: unknown = null;

/** Once in the start chain (BackgroundPiece, before initSyncEngine). */
export function initAccountProofPendingSync(): void {
  if (wired) return;
  wired = true;

  const refresh = () => { void getPendingRecord().then((r) => { cached = r; }).catch(() => {}); };
  refresh();

  registerSyncedValue({
    pot: POT_ACCOUNT_PROOF_PENDING,
    atKey: ACCOUNT_PROOF_PENDING_AT_KEY,
    changeEvents: [ACCOUNT_PROOF_PENDING_EVENT],
    // The record is read from the cards module (async); the engine reads synchronously.
    read: () => cached,
    accept: (value) => mayTakePending(value),
    // `accept` already ran the same checks; the take itself is async (cards module).
    apply: (value) => {
      void takePending(value).finally(refresh);
      return true;
    },
  });

  if (typeof window !== "undefined") {
    window.addEventListener(ACCOUNT_PROOF_PENDING_EVENT, refresh);
    const tick = () => { void promotePendingKey().catch(() => {}); };
    tick();
    setInterval(tick, PENDING_PROMOTE_EVERY_MS);
  }
}
