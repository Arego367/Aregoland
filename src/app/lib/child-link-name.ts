/**
 * Who asks at a child link (7105, card 2 2.5.3a).
 *
 * The request a child sends to its guardian carries an id and a key, so the
 * guardian read „AL-ID unbekannt" and could not tell whom he confirms. The name
 * and the AL-ID travel in a sealed part of their own, never in clear: the relay
 * is the server's. Sealing needs the guardian's key, and the code the child
 * scanned holds only his id — so the guardian's device, once a request passed
 * its gate without a name, asks back (`child_link_name_ask`) and hands its key
 * along. The child takes the key only when it certifies exactly the id from
 * the code. The question carries the guardian's own name, sealed to the child:
 * where the account already has a guardian, that one reads who the second is.
 *
 * Like the name of a contact request it is the person's own word, and it
 * follows the same rule (`createSharePayload`): who keeps „Persönliche Daten"
 * back from new contacts sends an empty one.
 */

import { loadIdentity, normalizeAlId, type UserIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { createSharePayload, sentPayloadTtl } from "@/app/auth/share";
import { decryptStringFromSender, encryptStringForRecipient, isEncryptedRecipientName } from "@/app/lib/cross-owner-crypto";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { getLearnedIdentityKey } from "@/app/lib/learned-identity-keys";

export interface LinkWho {
  /** Empty when the person keeps the name back or has none. */
  displayName: string;
  alId?: string;
}

/** The longest sealed part taken, as at a contact request. */
const SEALED_MAX = 4096;

/**
 * How often one request is asked about, and answered, by this device. A copy
 * without a readable name makes the guardian ask, and an ask makes the child
 * send a copy: where the guardian cannot open it (a passkey with no certified
 * seal key), the two would go round for as long as both are online. A few
 * tries cover a lost frame; after the span it may heal by itself, for example
 * once a seal key was certified.
 */
export const NAME_ASKS = { times: 5, withinMs: 10 * 60_000 };
const rounds = new Map<string, number[]>();

/** May one more frame go out for this request? Counts it when it may. */
export function nameRoundLeft(side: "ask" | "answer", childId: string, parentId: string, timestamp: string, now = Date.now()): boolean {
  for (const [k, at] of rounds) if (at.every((t) => now - t >= NAME_ASKS.withinMs)) rounds.delete(k);
  const key = `${side}|${childId}|${parentId}|${timestamp}`;
  const recent = (rounds.get(key) ?? []).filter((t) => now - t < NAME_ASKS.withinMs);
  if (recent.length >= NAME_ASKS.times) return false;
  rounds.set(key, [...recent, now]);
  return true;
}

/** What this account says of itself to somebody it is not connected with yet. */
export function ownLinkWho(identity: UserIdentity): LinkWho {
  const own = createSharePayload(identity, sentPayloadTtl());
  return { displayName: own.displayName, ...(own.al_id ? { alId: own.al_id } : {}) };
}

/** `who`, sealed for `targetId` — `null` when no key of it is known here. */
export async function sealLinkWho(targetId: string, who: LinkWho, key?: JsonWebKey): Promise<string | null> {
  const jwk = key ?? loadContacts().find((c) => c.deviceId === targetId)?.publicKeyJwk ?? getLearnedIdentityKey(targetId);
  if (!jwk) return null;
  try {
    return await encryptStringForRecipient(targetId, jwk, JSON.stringify({ displayName: who.displayName, al_id: who.alId }));
  } catch {
    return null;
  }
}

/** The sealed part of a frame for `myDeviceId` — `null` when there is none or it does not open here. */
export async function openLinkWho(myDeviceId: string, sealed: unknown): Promise<LinkWho | null> {
  if (typeof sealed !== "string" || sealed.length > SEALED_MAX || !isEncryptedRecipientName(sealed)) return null;
  const key = getOpeningKey(loadIdentity());
  if (!key) return null;
  try {
    const said = JSON.parse(await decryptStringFromSender(key, myDeviceId, sealed)) as { displayName?: unknown; al_id?: unknown } | null;
    const alId = normalizeAlId(said?.al_id);
    return { displayName: typeof said?.displayName === "string" ? said.displayName : "", ...(alId ? { alId } : {}) };
  } catch {
    return null;
  }
}
