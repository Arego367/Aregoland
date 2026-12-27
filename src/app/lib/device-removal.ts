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
 *     unlink locked a device out that stayed in the account). 6931: a Nest gets
 *     none — it has no screen to close and never asks for a flag, and the
 *     server refuses one for it. What keeps it out is the rotation: it is
 *     never handed the new secret, and it takes one only from a device the
 *     server lists beside it.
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
import { reportDeviceRevoked, type LockFiling } from "@/app/auth/device-revocation";
import { beginAccountSecretRotation } from "@/app/auth/account-secret-rotation";
import { forgetAccountDevice } from "@/app/lib/account-devices";
import { noteDeviceRemoved } from "@/app/lib/removed-devices";

export interface RemovalTarget {
  deviceId: string;
  /** The name the note „removed" shows. */
  label: string;
  /** 6931: a storage device (Nest) — no lock is filed for it. */
  storage: boolean;
}

/** 6931: what became of the removed device's lock; `none` — it knows no lock (Nest). */
export type RemovalLock = LockFiling | "none";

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
      /** The first lock that is not stored though the device knows one, else `null`. */
      lockOpen: Exclude<RemovalLock, "stored" | "none"> | null;
      /** The rotation reached a key change (the cert prompt follows on touch devices). */
      keyRotated: boolean;
    };

/**
 * 6931: one device out of the account, then its lock — a Nest without one.
 * Throws when the unlink failed (then nothing was filed).
 */
export async function signOffDevice(target: Pick<RemovalTarget, "deviceId" | "storage">): Promise<{ remaining: LinkedDevice[]; lock: RemovalLock }> {
  const remaining = await unlinkDevice(target.deviceId);
  const lock: RemovalLock = target.storage
    ? "none"
    : await reportDeviceRevoked(target.deviceId).catch(() => "refused" as const);
  return { remaining, lock };
}

/** What `noteDeviceRemoved` keeps of a lock: `undefined` for a device that knows none. */
export const lockForNote = (lock: RemovalLock): boolean | undefined => lock === "none" ? undefined : lock === "stored";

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
  const removed: Array<RemovalTarget & { lock: RemovalLock }> = [];
  const notRemoved: string[] = [];
  for (const target of targets) {
    let lock: RemovalLock;
    try {
      ({ remaining, lock } = await signOffDevice(target));
    } catch {
      notRemoved.push(target.deviceId);
      continue;
    }
    forgetAccountDevice(target.deviceId);
    removed.push({ ...target, lock });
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
  for (const r of removed) noteDeviceRemoved(r.deviceId, r.label, lockForNote(r.lock), keyRotated);
  return {
    kind: "done",
    removed: removed.map((r) => r.deviceId),
    notRemoved,
    lockOpen: removed.map((r) => r.lock).find((l): l is Exclude<RemovalLock, "stored" | "none"> => l !== "stored" && l !== "none") ?? null,
    keyRotated,
  };
}
