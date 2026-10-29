/**
 * 3510aw — A FOUNDER RECORD SIGNED ON THE FOUNDER'S OTHER DEVICE.
 *
 * The founder signs a dozen records members check: the FSK grant, the AL-ID
 * grant, the role matrix, role grants and delegations, room rights, download
 * seals and entries, removals, folder share policies, the house's death. Every
 * check reads the account-key chain — the founder device's id, its device key,
 * the certificate in which that key stands for the account key, and the record
 * signed with the account key — against the founder device the member knows
 * (`founder_id === founderId`). Signed on the founder's second device, the
 * record carried that device's id, and every member dropped it: a setting the
 * founder changed there never arrived.
 *
 * Every device of the account holds the same account key. So the second
 * device signs AS the founder device: `founder_id` stays the founder, the
 * record carries the founder device's own key and certificate — out of the
 * founder's account-signed device proof in the roster (`memberDevices`,
 * 1221k) — and the account key signs. The record is then the same as if the
 * founder device had signed it; no verifier and no older app changes. 3305 did
 * this first for closing the house (`createSpaceDeath`), which now reads this
 * helper too.
 *
 * Only a device the proof lists may do this, and only while the proof names
 * the account key this device holds now; otherwise `null`, and the creator
 * refuses as before.
 */
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { getAccountPublicKeyJwk } from "@/app/lib/account-key";
import { loadSpaces, type SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3995b: the proof's rule lives in the core's account card (part `founder`,
// start module); here stay the house identity, the account key and the
// house store it is read from.

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { founder: question });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/** What a sibling signs with in the founder device's name. */
export interface FounderSiblingPersona {
  identityPublicKeyJwk: JsonWebKey;
  accountKeyCert: string;
}

/**
 * The founder device's key and certificate, when THIS device is a verified
 * sibling of it for this house; `null` on the founder device itself (it signs
 * as itself) and when this device may not.
 */
export function founderSiblingPersona(
  spaceId: string,
  founderId: string,
  founderDevices?: SpaceMemberDevices,
): FounderSiblingPersona | null {
  const identity = hausIdentity(spaceId);
  if (!identity?.deviceId || !founderId || identity.deviceId === founderId) return null;
  const accountKeyJwk = getAccountPublicKeyJwk(identity.deviceId);
  if (!accountKeyJwk) return null;
  const proof = founderDevices
    ?? loadSpaces().find((s) => s.id === spaceId)?.members?.find((m) => m.deviceId === founderId)?.memberDevices;
  return JSON.parse(ask<string>({ q: "persona", me: wire(identity.deviceId), account: wire(accountKeyJwk), proof: wire(proof) })) as FounderSiblingPersona | null;
}

/** The founder this device knows for a house (its own store), or `''`. */
export function localFounderId(spaceId: string): string {
  return loadSpaces().find((s) => s.id === spaceId)?.founderId ?? "";
}
