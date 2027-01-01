/**
 * A made-up house in this device's own house list, for checks that ask what
 * this person may do in a house (7102). Its founder and other members are
 * nobody: no key of theirs is known, so nothing can be sealed for them and
 * nothing leaves the device. No server knows the house. Taken out again at the
 * end of the check, and at its start in case a page ended in the middle.
 */
import { loadSpaces, saveSpaces, type Space } from '@/app/lib/spaces-domain';
import { setMadeUpHouse } from '@/app/lib/testmode/test-text';

export const NOBODY = 'testlauf-niemand';
/** A role of the house's own, without any right. */
export const ORDINARY_ROLE = 'Testlauf Rolle';

export interface MadeUpMember { deviceId: string; devices?: string[]; authorised?: boolean; role?: string }

export interface MadeUpHouse {
  id: string;
  me: string;
  /** The role of this device. `member` = an ordinary role; for a guest say `guest` (the store reads the old label `member` as guest, 7106e). */
  role: string;
  /** With the founder's authorisation that every member's device accepts; `ended` = run out. */
  authorised?: boolean | 'ended';
  founder?: string;
  /** This device is a further device of this member, not the one that joined (7102e). */
  owner?: string;
  /** Further devices of this person, when this device is the one that joined (6575). */
  further?: string[];
  /** The other members, never this person (`me`, `owner`). */
  others?: (string | MadeUpMember)[];
  /** One room and the folder it owns. */
  room?: { id: string; folder: string };
  /** The house's chats (7197). */
  channels?: { id: string; readRoles: string[]; writeRoles: string[] }[];
}

export function layMadeUpHouse(h: MadeUpHouse): void {
  const at = Date.now();
  const joinedAt = new Date(at).toISOString();
  const founder = h.founder ?? NOBODY;
  const mine = h.owner ?? h.me;
  const others = (h.others ?? []).map((o): MadeUpMember => (typeof o === 'string' ? { deviceId: o } : o));
  // 7107: this person's row is laid from `me`, `owner` and `further`; named here too, its devices would be dropped without a word.
  if (others.some((o) => o.deviceId === h.me || o.deviceId === mine)) throw new Error('Prüf-Haus: dieses Gerät steht unter den anderen Mitgliedern, seine Geräte gehören in further oder owner');
  const further = (deviceId: string) => (deviceId === h.owner ? [h.me] : deviceId === h.me ? h.further ?? [] : others.find((o) => o.deviceId === deviceId)?.devices ?? []);
  const member = (deviceId: string, role: string) => ({
    deviceId, displayName: 'Testlauf', role: role === 'member' ? ORDINARY_ROLE : role, joinedAt,
    ...(further(deviceId).length > 0 ? { memberDevices: { devices: further(deviceId).map((d) => ({ deviceId: d })), issuedAt: joinedAt } } : {}),
  });
  const delegation = (deviceId: string, ended: boolean) => ({
    v: 1, space_id: h.id, founder_id: founder, delegate_device_id: deviceId, capabilities: ['assign-room-rights'],
    issued_at: at - 120_000, expires_at: ended ? at - 60_000 : at + 3_600_000,
  });
  const house = {
    id: h.id, name: 'Testlauf Haus', founderId: founder, createdAt: joinedAt,
    members: [
      ...(founder === mine ? [] : [member(founder, 'founder')]),
      member(mine, h.role),
      ...others.filter((o) => o.deviceId !== founder).map((o) => member(o.deviceId, o.role ?? 'member')),
    ],
    rooms: h.room ? [{ id: h.room.id, spaceId: h.id, name: 'Testlauf Raum', memberIds: [h.me], channels: [], createdAt: joinedAt, cloudFolderId: h.room.folder }] : [],
    ...(h.channels ? { channels: h.channels.map((c) => ({ ...c, spaceId: h.id, name: 'Testlauf Chat', isGlobal: false, createdAt: joinedAt, unreadCount: 0 })) } : {}),
    roleDelegations: [
      ...(h.authorised ? [delegation(mine, h.authorised === 'ended')] : []),
      ...others.filter((o) => o.authorised).map((o) => delegation(o.deviceId, false)),
    ],
  } as unknown as Space;
  setMadeUpHouse(h.id, true);
  if (!saveSpaces([...loadSpaces().filter((s) => s.id !== h.id), house])) throw new Error('das Prüf-Haus ließ sich nicht ablegen');
}

export function dropMadeUpHouse(id: string): void {
  const all = loadSpaces();
  const rest = all.filter((s) => s.id !== id);
  if (rest.length !== all.length) saveSpaces(rest);
  setMadeUpHouse(id, false);
}
