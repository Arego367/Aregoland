/**
 * 3329au — A CHILD JOINING ITS OWN GUARDIAN'S HOUSE BY HIS CODE ASKS NOBODY
 * FIRST (Aras 3329ar: „das Kind hat es sofort, wenn Eltern was machen").
 *
 * Every invite code belongs to the house founder. When that founder is the
 * child's own guardian, asking him for consent first (`requestSpaceJoinApproval`)
 * put the same question to the same person twice: his consent, then his
 * approval of the join request as founder. Now the join request goes straight
 * to him; his approval as founder is the one confirmation. The server checks
 * the same on its own tables (`joinViaOwnGuardianInvite` in server.js: the code
 * is this house's and this founder's, he is a confirmed guardian of the child's
 * account) and answers `join_needs_guardian` when anything is missing — then
 * the app asks the guardian as before.
 *
 * Only for the `guardian` gate (a child below the line, or a house above its
 * level, 2945ak): `free` needs nothing, `blocked` has nobody who could say yes.
 * „My guardian" is `isMyGuardianDevice` — anchored, or proven of his account
 * (his second device counts, 3329).
 */
import type { SpaceJoinGate } from "@/app/lib/space-join-guardian";
import { isMyGuardianDevice } from "@/app/lib/share-consent";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

export function joinGoesStraightToGuardian(gate: SpaceJoinGate, founderId: string, inviteCode: string | undefined | null): boolean {
  // 4012b: the rule runs in the core (`core/src/cards/house/join_approve.rs`);
  // „my guardian" is asked of this file only when gate and code say so.
  return houseRoles<boolean>("joinGoesStraightToGuardian", { gate: houseText(gate), founderId: houseText(founderId), inviteCode: houseText(inviteCode) }, {
    myGuardian: (id: string) => isMyGuardianDevice(id),
  });
}
