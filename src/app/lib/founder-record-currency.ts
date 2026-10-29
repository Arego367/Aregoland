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
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3995b: the filter lives in the core's account card (part `founder`, start
// module), which asks the lineage part whether the key is retired.

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { founder: question });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/** Was this record signed with an account key that has a known successor? */
export async function signedWithRetiredKey(
  record: { founder_account_key_jwk?: JsonWebKey | null } | null | undefined,
): Promise<boolean> {
  try {
    return ask<boolean>({ q: "retiredRecord", record: wire(record) });
  } catch {
    return false;
  }
}

/** The records of a list that were signed with a retired key (order kept). */
export async function retiredKeyRecords<T extends { founder_account_key_jwk?: JsonWebKey | null }>(
  records: readonly T[] | null | undefined,
): Promise<T[]> {
  const list = [...(records ?? [])];
  let at: number[];
  try {
    at = ask<number[]>({ q: "retiredRecords", records: wire(list) });
  } catch {
    return [];
  }
  return at.map((i) => list[i]);
}
