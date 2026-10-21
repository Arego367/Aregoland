/**
 * 3510cd — IS A FOUNDER RECORD STILL SIGNED WITH A LIVING KEY?
 *
 * Aras (3510bf): after the founder's device is removed „the keys rotate, so
 * that no old one still works". The account key does rotate at a removal
 * (2.7.11) — but every house record the founder signed (FSK and AL-ID grant,
 * role matrix, role grants and delegations, room rights, folder policies,
 * download seals, node grants) still carried the OLD key, and the removed
 * device holds that key: until those records are signed anew, members cannot
 * refuse the old key without dropping the honest records along with it.
 *
 * So the device acting for the founder re-signs every current record whose
 * account key has been retired (a successor in the account-key lineage,
 * `isAccountKeyRetired`), the same content with the new key. Each founder
 * duty asks {@link signedWithRetiredKey} next to its „is current" check, and
 * a change of the account-key lineage (`ACCOUNT_KEY_LINEAGE_CHANGED_EVENT`)
 * makes the duties run at once instead of waiting for the next change of the
 * house (the house screen; founder-record-resign.ts for the records outside
 * the house state).
 *
 * Historical records (a founder hand-over, a removal, the house's death) are
 * not re-signed: they were true when made and stay so.
 */
import { isAccountKeyRetired } from "@/app/lib/account-key-lineage";

/** Was this record signed with an account key that has a known successor? */
export async function signedWithRetiredKey(
  record: { founder_account_key_jwk?: JsonWebKey | null } | null | undefined,
): Promise<boolean> {
  const jwk = record?.founder_account_key_jwk;
  if (!jwk) return false;
  try {
    return await isAccountKeyRetired(jwk);
  } catch {
    return false;
  }
}

/** The records of a list that were signed with a retired key (order kept). */
export async function retiredKeyRecords<T extends { founder_account_key_jwk?: JsonWebKey | null }>(
  records: readonly T[] | null | undefined,
): Promise<T[]> {
  const out: T[] = [];
  for (const r of records ?? []) if (await signedWithRetiredKey(r)) out.push(r);
  return out;
}
