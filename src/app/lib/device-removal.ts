/**
 * Removing other devices of the own account — the ONE way (685/1029), shared by
 * the device list („Geräte" → remove, `CloudDeviceBackupTab`) and the Nest
 * take-over by code (5357, `AddNestCard`: „Bisherige Geräte abmelden").
 *
 * Per device, in this order:
 *  1. 3510bh: each house the device founded moves its seat to this device,
 *     while the account key it certified still holds (after the rotation the
 *     move could not be signed any more). 3510bz: only a missing network stops
 *     the removal (`retry`); a refused move asks (`ask`) unless `removeAnyway`.
 *  2. 2943: unlink first, the revocation flag after (a flag before a failed
 *     unlink locked a device out that stayed in the account).
 *  3. 1531: out of the shared device list in the same move; 6632: a Nest's
 *     addresses out of the Nest list too.
 * Then ONE account-secret rotation for the devices that stay (10.27, 685) and
 * the note „removed" per device (S6).
 *
 * The Nest hand-over of the new secret (`handOverSecretToNests`) and every
 * prompt stay with the caller: the device list shows their outcome, the
 * take-over sends the new secret in the pairing anchor itself.
 */

import { unlinkDevice, type LinkedDevice } from "@/app/auth/identity";
import { reportDeviceRevoked } from "@/app/auth/device-revocation";
import { beginAccountSecretRotation } from "@/app/auth/account-secret-rotation";
import { forgetAccountDevice } from "@/app/lib/account-devices";
import { noteDeviceRemoved } from "@/app/lib/removed-devices";

export interface RemovalTarget {
  deviceId: string;
  /** The name the note „removed" shows. */
  label: string;
}

export type DeviceRemoval =
  /** No network for a house's seat move — nothing was removed. */
  | { kind: "retry"; houses: string[] }
  /** A house refused the seat move — the person decides (nothing removed). */
  | { kind: "ask"; deviceId: string; houses: string[] }
  | {
      kind: "done";
      /** Unlinked; the secret rotated for the rest. */
      removed: string[];
      /** Unlink failed (the server refused or did not answer) — still in the account. */
      notRemoved: string[];
      /** Every revocation flag got through. */
      flagsOk: boolean;
      /** The rotation reached a key change (the cert prompt follows on touch devices). */
      keyRotated: boolean;
    };

/**
 * Removes `targets` (never this device). Throws `unlink_failed` when not a
 * single device could be unlinked — then nothing rotated.
 */
export async function removeOtherDevices(
  targets: RemovalTarget[],
  opts: { removeAnyway?: boolean } = {},
): Promise<DeviceRemoval> {
  const { moveFounderSeatsFrom, removalAfterSeatMoves } = await import("@/app/lib/space-member-continue");
  for (const target of targets) {
    const moved = await moveFounderSeatsFrom(target.deviceId);
    const next = removalAfterSeatMoves(moved, opts.removeAnyway);
    if (next === "retry") return { kind: "retry", houses: moved.unreachable };
    if (next === "ask") return { kind: "ask", deviceId: target.deviceId, houses: moved.failed };
  }
  let remaining: LinkedDevice[] | null = null;
  const removed: Array<RemovalTarget & { flagOk: boolean }> = [];
  const notRemoved: string[] = [];
  for (const target of targets) {
    try {
      remaining = await unlinkDevice(target.deviceId);
    } catch {
      notRemoved.push(target.deviceId);
      continue;
    }
    const flagOk = await reportDeviceRevoked(target.deviceId).catch(() => false);
    forgetAccountDevice(target.deviceId);
    removed.push({ ...target, flagOk });
  }
  if (!removed.length || !remaining) throw new Error("unlink_failed");
  // 6632: a removed Nest takes its address along, whichever screen removed it —
  // before the rotation, so a rotation that fails leaves no dead Nest behind.
  const { getNestByteTransport } = await import("@/app/lib/nest/nest-byte-transport");
  getNestByteTransport().dropNestsOf(removed.map((r) => r.deviceId));
  const gone = new Set(removed.map((r) => r.deviceId));
  const rotationTargets = remaining
    // 6040: a Nest is no target — it is not on the device mesh and never
    // answers the handshake; its secret goes over `nest-secret-handover.ts`.
    .filter((d) => !d.isSeparated && !d.isStorageDevice && !gone.has(d.deviceId))
    .map((d) => d.deviceId);
  const { keyRotated } = await beginAccountSecretRotation(rotationTargets);
  for (const r of removed) noteDeviceRemoved(r.deviceId, r.label, r.flagOk, keyRotated);
  return {
    kind: "done",
    removed: removed.map((r) => r.deviceId),
    notRemoved,
    flagsOk: removed.every((r) => r.flagOk),
    keyRotated,
  };
}
