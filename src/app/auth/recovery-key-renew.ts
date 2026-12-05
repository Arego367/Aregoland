/**
 * „Neu vergeben" on the Konto-Rettung page (5356cp, sheet
 * Konto-Rettung-Erneuern-5356.html, Aras 5356ck).
 *
 * Two ways to a new recovery key for an account that already has one (v:2):
 *  • with the old key (typed or scanned): the old key signs the new key's
 *    fingerprint (`signRecoverySuccessor`) and the new record holds at once on
 *    every device — each checks that link before it takes the record (5356o).
 *  • without it („Habe ich nicht mehr"): the new key waits 7 days on every
 *    device, and any own device may say „Nein" (`makePendingKey`, 5356x/ag).
 *
 * The rules are the core's (cards module: `recovery_key.rs`, account part
 * `proofFp`/`proofPending`); this file only orders the calls. Nothing here
 * keeps the words: the new key goes back to the page, which shows it once.
 */
import { adoptRecoveryKey, getAccountProofRecord } from "@/app/auth/account-proof-fp";
import { makePendingKey } from "@/app/auth/account-proof-pending";
import { newRecoveryKey, signRecoverySuccessor, type NewRecoveryKey } from "@/app/lib/crypto/recovery-key";

export type RenewOutcome =
  | { ok: true; key: NewRecoveryKey }
  /** `wrong`: not the account's current key (another key, a typo, an unknown word, a foreign code). */
  | { ok: false; reason: "wrong" | "refused" | "failed" };

/** Days a key made without the old one waits on each device (card 2 part `proofPending`). */
export const PENDING_WAIT_DAYS = 7;

/** With the old key, typed (7 words) or scanned (its QR text). */
export async function renewWithOldKey(oldKeyText: string): Promise<RenewOutcome> {
  const rec = getAccountProofRecord();
  if (rec?.v !== 2) return { ok: false, reason: "failed" };
  let key: NewRecoveryKey;
  try {
    key = await newRecoveryKey();
  } catch {
    return { ok: false, reason: "failed" };
  }
  let link: { pub: string; sig: string; fingerprint: string };
  try {
    link = await signRecoverySuccessor(oldKeyText, rec.kdf, key.fingerprint);
  } catch {
    // An unknown word, a wrong count or a misread code: the core cannot read it as a key.
    return { ok: false, reason: "wrong" };
  }
  if (link.fingerprint !== rec.fp) return { ok: false, reason: "wrong" };
  const taken = adoptRecoveryKey(key, { pub: link.pub, sig: link.sig }, null);
  return taken === "stored" ? { ok: true, key } : { ok: false, reason: "failed" };
}

/** „Habe ich nicht mehr": a new key that waits its 7 days. `refused` when one already waits or a stop holds. */
export async function renewWithoutOldKey(): Promise<RenewOutcome> {
  if (getAccountProofRecord()?.v !== 2) return { ok: false, reason: "failed" };
  let key: NewRecoveryKey;
  try {
    key = await newRecoveryKey();
  } catch {
    return { ok: false, reason: "failed" };
  }
  try {
    return (await makePendingKey(key)) ? { ok: true, key } : { ok: false, reason: "refused" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
