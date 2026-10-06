/**
 * The account's proof fingerprint — device sync side (2941cq).
 *
 * Apart from `account-proof-fp.ts` for the same reason as `unlock-secret-sync.ts`
 * beside `unlock-secret.ts`: the sync engine pulls `window` at module level, and
 * the suspension check must not drag it along.
 *
 * Two jobs:
 * 1. Carry the record to the account's other devices — also to those paired
 *    before 2941cq, wherever the sync channel exists. The channel is sealed with
 *    the account secret; the server cannot open it. It reaches the own Nest too,
 *    which holds the account secret anyway.
 * 2. Follow this device's own proof: on a new or renewed proof
 *    (`EUDI_PROOF_CHANGED_EVENT`), and once at start for a change made before
 *    the wiring (onboarding restore).
 *
 * Not plain LWW: a remote record only takes the place of the stored one where
 * `mayReplaceAccountProof` allows it (see there). A younger stamp alone changes
 * nothing.
 */

import { registerSyncedValue, defineValuePot } from "@/app/lib/sync-engine";
import {
  ACCOUNT_PROOF_FP_AT_KEY,
  ACCOUNT_PROOF_FP_EVENT,
  adoptOwnProof,
  getAccountProofRecord,
  mayReplaceAccountProof,
  parseAccountProofRecord,
  storeAccountProofRecord,
} from "@/app/auth/account-proof-fp";
import { EUDI_PROOF_CHANGED_EVENT, getLocalEudiProof, type EudiProof } from "@/app/auth/eudi-recovery";

const POT_ACCOUNT_PROOF_FP = defineValuePot("account_proof_fp");

let wired = false;

/** Once in the start chain (BackgroundPiece, before initSyncEngine). */
export function initAccountProofFpSync(): void {
  if (wired) return;
  wired = true;

  registerSyncedValue({
    pot: POT_ACCOUNT_PROOF_FP,
    atKey: ACCOUNT_PROOF_FP_AT_KEY,
    changeEvents: [ACCOUNT_PROOF_FP_EVENT],
    read: () => getAccountProofRecord(),
    accept: (value) => mayReplaceAccountProof(getAccountProofRecord(), parseAccountProofRecord(value)),
    apply: (value) => {
      const rec = parseAccountProofRecord(value);
      if (!rec) return false;
      // Announcing is safe: the engine set its last value before `apply`, so
      // the event does not send it back. The settings screen listens to it.
      return storeAccountProofRecord(rec);
    },
  });

  if (typeof window !== "undefined") {
    window.addEventListener(EUDI_PROOF_CHANGED_EVENT, (ev) => {
      const prev = (ev as CustomEvent<{ prev: EudiProof | null }>).detail?.prev ?? null;
      const proof = getLocalEudiProof();
      if (proof) void adoptOwnProof(proof, prev).catch(() => {});
    });
  }
  const proof = getLocalEudiProof();
  if (proof) void adoptOwnProof(proof, null).catch(() => {});
}
