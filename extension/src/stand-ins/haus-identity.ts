/**
 * Stand-in for `src/app/lib/identities/haus-identity.ts` in the extension
 * (3724, see README.md). The extension holds exactly one identity — its own
 * device key, put in by the engine while unlocked (`holdIdentity`) — and no
 * further identities, so every room is joined as that one.
 */
import type { UserIdentity } from "@/app/auth/identity";
import { heldIdentity } from "../storage-shim";

export function ownIdentityForRoom(_roomId: string | null | undefined): UserIdentity | null {
  return heldIdentity();
}
