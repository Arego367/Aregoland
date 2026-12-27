/**
 * The room-cloud gate of a house (524bx, 944b, 1051b, 2949r) — since 4015a an
 * adapter over the core (`core/src/cards/house/room_cloud.rs`, card 6 6.141
 * part 8a, start module), where every rule and its reasons stand:
 *
 *  1) Room ↔ folder: each room may have its own cloud folder (`cloudFolderId`
 *     on the `Room`, it travels with the house sync — no server, rule 521/2).
 *     A file in a nested folder belongs to the first folder on its parent chain
 *     that a room names; a chain that does not resolve (unknown folder, cycle)
 *     says so instead of passing as room-less.
 *  2) The bridge's gate: the key-holding bridge device (founder + CAP_MANAGE
 *     managers) checks the requester's room rights BEFORE it sees, uploads or
 *     deletes a file for him (`space-cloud-relay.ts` carries the authenticated
 *     sender to it).
 *  3)–4) Every receiver's gates on an incoming index record: may its signer
 *     delete it, may its signer write it.
 *
 * The house, its members, the room rights and the delegations are card 6's and
 * read by the core itself. The cloud index and the bridges are card 10's: the
 * core asks for them (`record`, `folders`, `bridges`), and this file answers.
 *  5) What this device may offer: the same gates asked for itself, so that no
 *     button stands there whose result the others refuse (7102).
 * Saving the house, raising its version and sending it stay here.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces, saveSpaces } from "@/app/lib/spaces-domain";
import { SpaceVersionStore } from "@/app/lib/gossip";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import {
  readSpaceRecord,
  readSpaceRecords,
  spaceFolderSubtree,
  type IndexContentWriter,
  type SpaceIndexFileRecord,
  type SpaceIndexFolderRecord,
  type SpaceIndexKind,
  type SpaceIndexRecord,
} from "@/app/lib/space-cloud-index-sync";
import { listBridgeDeviceIds } from "@/app/lib/space-cloud-folder-secret-sync";
import { type RoomCloudOp } from "@/app/lib/space-room-rights-sync";
import { houseRoles, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";
import type { Space } from "@/app/lib/spaces-domain";

const T = houseText;

/** What only card 10 knows, answered for the core. */
const CLOUD: HouseSyncRules = {
  record: (kind: SpaceIndexKind, id: string) => T(readSpaceRecord(kind, id)) ?? null,
  folders: (spaceId: string) => T(readSpaceRecords('folder', spaceId)) ?? '[]',
  bridges: (spaceId: string) => listBridgeDeviceIds(spaceId),
};

const ask = <R>(op: string, args: Record<string, string | undefined>): R => houseRoles<R>(op, args, CLOUD);

/** This device's id in the house (`hausIdentity`), `''` without one. */
const meIn = (spaceId: string): string => hausIdentity(spaceId)?.deviceId ?? '';

// ── 1) room ↔ folder ──────────────────────────────────────────────────────────

/**
 * Give a room a (top-level) folder of the house cloud, or unset it
 * (`folderId === null`). The core plans the stamped change (2949r); this saves
 * the houses, raises the house version and sends the house to every member
 * (3248b: a plain local save reached nobody). `true` when something changed.
 */
export function setRoomCloudFolder(
  spaceId: string,
  roomId: string,
  folderId: string | null,
): boolean {
  const me = hausIdentity(spaceId)?.deviceId;
  const plan = ask<{ index: number; space: Space; role?: string; to?: string[] } | null>('roomCloudFolderPlan', {
    spaceId: T(spaceId), roomId: T(roomId), folderId: T(folderId), me: T(me),
  });
  if (!plan) return false;
  const spaces = loadSpaces();
  spaces[plan.index] = plan.space;
  if (!saveSpaces(spaces)) return false;
  if (me) {
    SpaceVersionStore.increment(spaceId, me, plan.role ?? 'guest');
    for (const to of plan.to ?? []) void sendSpaceSyncTo(to, plan.space);
  }
  return true;
}

/** The room a folder belongs to, or `null` (no room — or a chain that does not resolve). */
export function resolveRoomForFolder(spaceId: string, folderId: string | null): string | null {
  return ask<string | null>('resolveRoomForFolder', { spaceId: T(spaceId), folderId: T(folderId) }) ?? null;
}

/**
 * The same, saying whether the chain resolved at all (1051b): `known: false` =
 * the chain ends at a folder this device does not have (or loops);
 * `known: true, roomId: null` = it reached the root without a room.
 */
export function resolveRoomForFolderStrict(
  spaceId: string,
  folderId: string | null,
): IndexRecordArea {
  return ask<IndexRecordArea>('resolveRoomForFolderStrict', { spaceId: T(spaceId), folderId: T(folderId) });
}

// ── 2) the bridge's gate ──────────────────────────────────────────────────────

export interface RoomCloudAccessResult {
  /** May the operation run? */
  allowed: boolean;
  /** Machine reason (logs, relay answer — no interface text). */
  reason:
    | 'bridge'          // the requester is a bridge device (founder/manager)
    | 'self'            // no requester id: the bridge's own operation
    | 'no-room'         // the folder belongs to no room: every current member
    | 'granted'         // the member holds the right for this operation
    | 'not-member'      // the requester is no current member of the house
    | 'unknown-folder'  // the folder chain does not resolve here: fail closed
    | 'denied';         // the member lacks the right (or has no record)
  /** The resolved room, when the folder is assigned to one. */
  roomId: string | null;
}

/**
 * May `requesterDeviceId` run `op` on `folderId` (in `spaceId`)? The bridge
 * calls this BEFORE `uploadFile`/`downloadFile`/delete, with the relay's
 * authenticated sender as the requester.
 */
export function evaluateRoomCloudAccess(
  spaceId: string,
  folderId: string | null,
  op: RoomCloudOp,
  requesterDeviceId?: string | null,
): RoomCloudAccessResult {
  return ask<RoomCloudAccessResult>('evaluateRoomCloudAccess', {
    spaceId: T(spaceId), folderId: T(folderId), op: T(op), requesterDeviceId: T(requesterDeviceId), me: T(meIn(spaceId)),
  });
}

/**
 * The same for a ROOM instead of a folder (2949r): a download entry hangs on a
 * room. The bridge checks with it whether a member may overwrite the bytes of
 * an existing download entry.
 */
export function evaluateRoomAccess(
  spaceId: string,
  roomId: string,
  op: RoomCloudOp,
  requesterDeviceId?: string | null,
): boolean {
  return ask<boolean>('evaluateRoomAccess', {
    spaceId: T(spaceId), roomId: T(roomId), op: T(op), requesterDeviceId: T(requesterDeviceId), me: T(meIn(spaceId)),
  });
}

// ── 3) the room of an index record ────────────────────────────────────────────

/** Where an index record lies. `known:false` = this device does not know it (any more). */
export interface IndexRecordArea {
  known: boolean;
  roomId: string | null;
}

/** Which room an index record belongs to, through the LOCAL index. */
export function resolveRoomForIndexRecord(
  spaceId: string,
  kind: SpaceIndexKind,
  recordId: string,
): IndexRecordArea {
  return ask<IndexRecordArea>('resolveRoomForIndexRecord', { spaceId: T(spaceId), kind: T(kind), recordId: T(recordId) });
}

// ── 4) who may delete / write an index record (944b, 1051b) ───────────────────

/**
 * May `signerDeviceId` delete this index record? `at` is the deletion moment
 * from the proof; a delegation must hold at `at` AND now (S17).
 */
export function mayDeviceDeleteIndexRecord(args: {
  spaceId: string;
  kind: SpaceIndexKind;
  recordId: string;
  /** The room the proof claims (counts only for a record this device does not know). */
  claimedRoomId: string | null;
  signerDeviceId: string;
  /** Deletion moment (epoch ms) from the proof. */
  at: number;
  /** "Now" for the delegation's second check; default `Date.now()`. */
  now?: number;
}): boolean {
  return ask<boolean>('mayDeviceDeleteIndexRecord', { args: T(args) });
}

/** The write gate's verdict. `unresolved` = the area cannot be told (yet). */
export type IndexWriteVerdict = 'allow' | 'deny' | 'unresolved';

/**
 * May `signerDeviceId` write this record? With only the tick „löschen" of its
 * room: a file's deletion mark and nothing else in the record (7106). `unresolved` (not `deny`) while the
 * parent chain does not resolve here yet — the caller puts the record back and
 * asks again later. `at` is the record's time anchor (`updatedAt`).
 */
export function mayDeviceWriteIndexRecord(args: {
  spaceId: string;
  kind: SpaceIndexKind;
  record: SpaceIndexRecord;
  signerDeviceId: string;
  at: number;
  /** "Now" for the delegation's second check; default `Date.now()`. */
  now?: number;
  /** Of a marked file record: who signed the state it was marked on (7106). */
  content?: IndexContentWriter;
}): IndexWriteVerdict {
  return ask<IndexWriteVerdict>('mayDeviceWriteIndexRecord', { args: T(args) });
}

/**
 * The file record with its deletion mark set (`deletedAt`) or taken back
 * (`null`), as this device may sign it: with only the tick „löschen" the state
 * it marks and that state's proof go along (7106, `markFileDeleted`).
 */
export function markFileDeleted(record: SpaceIndexFileRecord, deletedAt: string | null): SpaceIndexFileRecord {
  return ask<SpaceIndexFileRecord>('markFileDeleted', {
    spaceId: T(record.spaceId), record: T(record), deletedAt: T(deletedAt), deviceId: T(meIn(record.spaceId)),
  });
}

// ── 5) what this device may offer (7102) ──────────────────────────────────────

/**
 * Does a decision of this device on a delete request count on every device of
 * the house? Only then is it offered: another admin's answer stayed on the own
 * device and the member kept reading „noch keine Antwort".
 */
export function mayDecideDeleteRequests(spaceId: string): boolean {
  return ask<boolean>('mayDecideDeleteRequests', { spaceId: T(spaceId), deviceId: T(meIn(spaceId)) }) === true;
}

/** Which changes and deletes of the house cloud the other members' devices would take from this one. */
export interface SpaceCloudOffers {
  /** Edit the file: a new version, tags, the delete date, the retention. */
  change(file: SpaceIndexFileRecord): boolean;
  /** Rename or move this folder. */
  changeFolder(folderId: string): boolean;
  /** Put something into this folder (`null` = the top): a file, a new folder, a moved one. */
  into(folderId: string | null): boolean;
  /** Take a tag off this file. */
  untag(file: SpaceIndexFileRecord): boolean;
  /** Delete this archived version. */
  dropVersion(versionId: string): boolean;
  /** The tick „löschen" of the room this file lies in (or a right above it); `false` outside rooms. */
  roomDelete(file: SpaceIndexFileRecord): boolean;
  /** Into the trash, and back out of it. */
  trash(file: SpaceIndexFileRecord): boolean;
  /** For good. */
  purge(file: SpaceIndexFileRecord): boolean;
  /** The folder with every folder below it. */
  folder(folderId: string): boolean;
}

/**
 * The receivers' own gates (3–4), asked for this device BEFORE a change (7106)
 * or a delete is offered: in a room's folder an admin without the tick there is refused like
 * anyone else, and the file was gone on their device alone. One answer per
 * folder and creator — nothing else in a file record changes it. Made anew
 * whenever the house, the room rights or the index changed.
 */
export function spaceCloudOffers(spaceId: string): SpaceCloudOffers {
  const signerDeviceId = meIn(spaceId);
  const now = Date.now();
  const known = new Map<string, boolean>();
  const once = (key: string, look: () => boolean): boolean => {
    let hit = known.get(key);
    if (hit === undefined) known.set(key, hit = look());
    return hit;
  };
  const gone = (kind: SpaceIndexKind, recordId: string) =>
    mayDeviceDeleteIndexRecord({ spaceId, kind, recordId, claimedRoomId: null, signerDeviceId, at: now, now }) === true;
  const place = (f: SpaceIndexFileRecord) => `${f.folderId}|${f.createdByDeviceId}`;
  const writes = (kind: SpaceIndexKind, record: SpaceIndexRecord) =>
    mayDeviceWriteIndexRecord({ spaceId, kind, record, signerDeviceId, at: now, now }) === 'allow';
  const purge = (f: SpaceIndexFileRecord) => once(`purge|${place(f)}`, () => gone('file', f.id));
  const room = (folderId: string) => once(`room|${folderId}`, () => resolveRoomForFolder(spaceId, folderId) !== null);
  return {
    // A changed name stands for any change of the content: the mark alone would pass with „löschen".
    change: (f) => once(`change|${place(f)}`, () => writes('file', { ...f, name: `${f.name}.` })),
    changeFolder: (id) => once(`rename|${id}`, () => {
      const f = readSpaceRecord<SpaceIndexFolderRecord>('folder', id);
      return !!f && writes('folder', f);
    }),
    into: (id) => once(`into|${id}`, () => writes('folder', {
      id: '', spaceId, updatedAt: '', parentFolderId: id, name: '', createdByDeviceId: signerDeviceId, createdAt: '',
    })),
    untag: (f) => once(`untag|${place(f)}`, () => gone('fileTag', `${f.id}:`)),
    dropVersion: (id) => gone('fileVersion', id),
    roomDelete: (f) => room(f.folderId) && purge(f),
    trash: (f) => once(`trash|${!f.deletedAt}|${place(f)}`, () => mayDeviceWriteIndexRecord({
      spaceId, kind: 'file', signerDeviceId, at: now, now,
      record: { ...f, deletedAt: f.deletedAt ? null : new Date(now).toISOString() },
    }) === 'allow'),
    purge,
    folder: (id) => spaceFolderSubtree(spaceId, id).every((f) => once(`folder|${f}`, () => gone('folder', f))),
  };
}

/** What the bridge throws when the room rights forbid an operation. */
export class RoomCloudAccessDeniedError extends Error {
  constructor(public readonly op: RoomCloudOp, public readonly roomId: string | null) {
    super(`room_cloud_access_denied:${op}:${roomId ?? ''}`);
    this.name = 'RoomCloudAccessDeniedError';
  }
}
