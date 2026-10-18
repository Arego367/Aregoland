/**
 * 3329at — WHO MAY SWITCH A GROUP'S AREAS (Aras: „Mia kann die Gruppen
 * verwalten … Das sollte nur der Gründer machen können, nicht egal wer").
 *
 * The areas a group shows (appointments, tasks, lists, moments, …, 11.17) are a
 * SHARED property: one member switches, every member's group card follows
 * (`group-areas.ts`, LWW over `updatedAt`). Until 3329at any member could send
 * a new state and every other device took it. Now only the group's OWNER may:
 * the entry with the role `owner` in this device's own member mirror — the
 * founder, or after a handover the one the checked chain ends at (11.41) —
 * matched to the sender account-wide (`isSenderAccountProven`, his second
 * device counts). The sender is bound to the transport peer before this is
 * asked (`use-p2p-handlers.ts`). The UI asks the same (`groupOwnership` in the
 * „Gruppe verwalten" sheet): a member sees which areas the group has and keeps
 * hiding and sorting for himself.
 *
 * Own module, not in `group-areas.ts`: that one is a leaf the sync pot and the
 * group card read; this question needs the member mirror and the proof index.
 */
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { applyIncomingGroupAreaConfig } from "@/app/lib/group-areas";

export function mayChangeGroupAreas(groupId: string, senderDeviceId: string): boolean {
  if (!groupId || !senderDeviceId) return false;
  return loadGroupMembers(groupId).some(
    (m) => m.role === "owner" && (m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId)),
  );
}

/**
 * 3382ap — the areas state that rides on a group packet's meta
 * (`groupWireMeta().areas`: the invitation to a member added later, every group
 * message and file). Before, the state travelled only when the owner flipped a
 * switch, so a member who joined afterwards saw „nothing switched on" until the
 * next flip. Taken here by the same rule as a `group_areas` packet: only from
 * the owner in MY mirror (so call it after the mirror stands), only newer
 * (LWW, `applyIncomingGroupAreaConfig` checks the stamp), and `setBy` is the
 * bound sender, never what the packet claims. `true` = taken.
 */
export function applyGroupAreasFromWire(groupId: string, wireAreas: unknown, senderDeviceId: string | undefined): boolean {
  if (!wireAreas || typeof wireAreas !== "object" || !senderDeviceId) return false;
  const { enabled, updatedAt } = wireAreas as { enabled?: unknown; updatedAt?: unknown };
  if (!Array.isArray(enabled) || typeof updatedAt !== "string") return false;
  if (!mayChangeGroupAreas(groupId, senderDeviceId)) return false;
  return applyIncomingGroupAreaConfig(
    { groupId, enabled: enabled.filter((k): k is string => typeof k === "string"), updatedAt, setBy: senderDeviceId },
    senderDeviceId,
  );
}
