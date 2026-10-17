/**
 * A further profile's own AL-ID, fetched when its card shows none (3382ak).
 *
 * Since 3382ak the server answers the creation of a profile with its AL-ID
 * (`/identity/separate` create → `al_id`). A profile made before that, or one
 * whose answer was lost, has none in its record and its card stood on
 * „Wird geladen …" for good: the AL-ID was drawn only when the profile first
 * spoke on its own line. `/whoami` with the profile's own proof draws it
 * (`assignAlIdIfAbsent`) and names it; the record keeps it.
 */
import { askOwnAlId } from "@/app/lib/account-truth";
import { getIdentity, updateIdentity } from "@/app/lib/identities/registry";
import { readIdentityKeys } from "@/app/lib/identities/keys";
import { ownIdentityForDevice } from "@/app/lib/identities/haus-identity";

const asked = new Set<string>();

/** The profile's AL-ID — the record's, else the server's (once per start). `null` = none to be had now. */
export async function healIdentityAlId(identityId: string): Promise<string | null> {
  const record = getIdentity(identityId);
  if (!record) return null;
  if (record.alId) return record.alId;
  if (asked.has(identityId)) return null;
  asked.add(identityId);
  const keys = readIdentityKeys(identityId);
  const me = keys ? ownIdentityForDevice(keys.deviceId) : null;
  if (!me) return null;
  const alId = await askOwnAlId(me);
  if (!alId) {
    asked.delete(identityId); // offline or refused: the next opening asks again
    return null;
  }
  updateIdentity(identityId, { alId });
  return alId;
}
