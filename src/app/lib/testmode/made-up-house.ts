/**
 * A made-up house in this device's own house list, for checks that ask what
 * this person may do in a house (7102). Its founder and other members are
 * nobody: no key of theirs is known, so nothing can be sealed for them and
 * nothing leaves the device. No server knows the house. Taken out again at the
 * end of the check, and at its start in case a page ended in the middle.
 */
import { loadSpaces, saveSpaces, type Space } from '@/app/lib/spaces-domain';

export const NOBODY = 'testlauf-niemand';

export interface MadeUpHouse {
  id: string;
  me: string;
  /** The role of this device. */
  role: string;
  /** With the founder's authorisation that every member's device accepts; `ended` = run out. */
  authorised?: boolean | 'ended';
  founder?: string;
  /** This device is a further device of this member, not the one that joined (7102e). */
  owner?: string;
  others?: string[];
  /** One room and the folder it owns. */
  room?: { id: string; folder: string };
}

export function layMadeUpHouse(h: MadeUpHouse): void {
  const at = Date.now();
  const joinedAt = new Date(at).toISOString();
  const founder = h.founder ?? NOBODY;
  const mine = h.owner ?? h.me;
  const member = (deviceId: string, role: string) => ({
    deviceId, displayName: 'Testlauf', role, joinedAt,
    ...(deviceId === h.owner ? { memberDevices: { devices: [{ deviceId: h.me }], issuedAt: joinedAt } } : {}),
  });
  const house = {
    id: h.id, name: 'Testlauf Haus', founderId: founder, createdAt: joinedAt,
    members: [
      ...(founder === mine ? [] : [member(founder, 'founder')]),
      member(mine, h.role),
      ...(h.others ?? []).map((d) => member(d, 'member')),
    ],
    rooms: h.room ? [{ id: h.room.id, spaceId: h.id, name: 'Testlauf Raum', memberIds: [h.me], channels: [], createdAt: joinedAt, cloudFolderId: h.room.folder }] : [],
    roleDelegations: h.authorised ? [{
      v: 1, space_id: h.id, founder_id: founder, delegate_device_id: mine, capabilities: ['assign-room-rights'],
      issued_at: at - 120_000, expires_at: h.authorised === 'ended' ? at - 60_000 : at + 3_600_000,
    }] : [],
  } as unknown as Space;
  if (!saveSpaces([...loadSpaces().filter((s) => s.id !== h.id), house])) throw new Error('das Prüf-Haus ließ sich nicht ablegen');
}

export function dropMadeUpHouse(id: string): void {
  const all = loadSpaces();
  const rest = all.filter((s) => s.id !== id);
  if (rest.length !== all.length) saveSpaces(rest);
}
