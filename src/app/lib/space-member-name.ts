/**
 * 3301 (U1c): the name a member carries in a Haus roster, after it joined.
 *
 * A Haus roster keeps the name from the join (`join_request.user_name`); a
 * PROFILE that changes its nickname („Bild und Spitzname ändern") has to tell
 * its Häuser, or its members go on seeing the old one. The way is the AL-ID's
 * (`space-member-al-id.ts`) and for the same reasons: one small, self-set
 * message to the founder, no version bump, no full sync; the founder spreads
 * it with its heartbeat roster; a stamp of its own (`displayNameAt`) so no
 * device that does not know it sets the name back.
 *
 * ONLY FOR A PROFILE'S HAUS, and only where the Haus has a name to change: a
 * Haus that wants the full name (`joinIdentityRequirement: 'fullName'`) keeps
 * what was typed at the join, and an entry without a name (joined with
 * `'none'`) never gets one. The page's name in its own Häuser is not touched
 * here (it never was updated after a join either).
 *
 * TRUST: like the AL-ID — not signed, a display and no right; the receiver
 * takes only the name of the authenticated sender, the stamp is capped against
 * the future, and the own device reads its name from its identity record.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { ownShareableNameAs } from '@/app/lib/app-helpers';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { SPACES_KEY, type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { writeLocal } from '@/app/lib/local-store';
import { wireName, type ShareableName } from '@/app/lib/shareable-name';
import { isFounderSender } from "@/app/lib/founder-acting";

const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
const MAX_NAME_LENGTH = 200;

export interface SpaceMemberNameMessage {
  kind: 'space-member-name';
  space_id: string;
  /** Whose name — taken only when it is the authenticated sender. */
  device_id: string;
  display_name: string;
  /** ISO stamp — LWW anchor (`SpaceMember.displayNameAt`). */
  name_at: string;
}

export function isSpaceMemberNameMessage(payload: unknown): payload is SpaceMemberNameMessage {
  return !!payload && typeof payload === 'object' && (payload as { kind?: unknown }).kind === 'space-member-name';
}

function readRawSpaces(): Space[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
    return Array.isArray(raw) ? raw as Space[] : [];
  } catch { return []; }
}

function stampMs(iso: string | undefined): number {
  return iso ? (Date.parse(iso) || 0) : 0;
}

function clampFuture(iso: string, nowMs: number): string {
  const t = Date.parse(iso) || 0;
  return t > nowMs + CLOCK_SKEW_TOLERANCE_MS ? new Date(nowMs).toISOString() : iso;
}

/** Set one member's name by its stamp (a younger one wins). `true` = changed. */
function applyName(spaceId: string, deviceId: string, name: ShareableName, atIso: string): boolean {
  const at = clampFuture(atIso, Date.now());
  if (!Date.parse(at)) return false;
  const spaces = readRawSpaces();
  const idx = spaces.findIndex((s) => s?.id === spaceId);
  if (idx < 0) return false;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex((m) => m?.deviceId === deviceId);
  // No entry = no member: a name message never adds one.
  if (mIdx < 0) return false;
  const current = members[mIdx];
  // A Haus that has no name of this member does not get one this way.
  if (!current.displayName) return false;
  if (stampMs(current.displayNameAt) >= stampMs(at)) return false;
  if (current.displayName === name && current.displayNameAt) return false;
  const nextMembers = members.slice();
  nextMembers[mIdx] = { ...current, displayName: name, displayNameAt: at };
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  if (!writeLocal(SPACES_KEY, JSON.stringify(next))) return false;
  notifySpacesChanged();
  return true;
}

export interface PublishNameResult {
  stamped: boolean;
  announcedTo: string | null;
  sent?: Promise<boolean>;
}

/**
 * „This is my name here now." For a Haus that knows the person as a profile:
 * when its roster entry carries another name than the profile's nickname, the
 * entry is stamped and the founder is told. Called when the profile's card
 * changes and when the Haus is opened (a send that failed is tried again).
 */
export function publishSpaceMemberName(spaceId: string): PublishNameResult {
  const nothing: PublishNameResult = { stamped: false, announcedTo: null };
  if (!spaceId) return nothing;
  const myId = hausIdentity(spaceId)?.deviceId;
  if (!myId || !furtherIdentityOfDevice(myId)) return nothing;
  const space = readRawSpaces().find((s) => s?.id === spaceId);
  if (!space || space.joinIdentityRequirement === 'fullName') return nothing;
  const me = (space.members ?? []).find((m) => m?.deviceId === myId);
  if (!me || !me.displayName) return nothing;
  const name = ownShareableNameAs(myId);
  if (!name || me.displayName === name) return nothing;
  const prev = { displayName: me.displayName, displayNameAt: me.displayNameAt };
  const at = new Date().toISOString();
  if (!applyName(spaceId, myId, name, at)) return nothing;
  const founderId = space.founderId;
  // 3510ab: any founder device only stamps (sendSpaceSync fans out to the founder's siblings, 1221).
  if (!founderId || isFounderSender(space, myId)) return { stamped: true, announcedTo: null };
  const message: SpaceMemberNameMessage = { kind: 'space-member-name', space_id: spaceId, device_id: myId, display_name: name, name_at: at };
  const sent = sendSpaceSync(founderId, message)
    .then((res) => res.ok === true)
    .catch(() => false)
    .then((ok) => {
      // Not told: the entry goes back, so the next opening tries again.
      if (!ok) rollBack(spaceId, myId, at, prev);
      return ok;
    });
  return { stamped: true, announcedTo: founderId, sent };
}

function rollBack(spaceId: string, deviceId: string, stamp: string, prev: { displayName: ShareableName; displayNameAt?: string }): void {
  const spaces = readRawSpaces();
  const idx = spaces.findIndex((s) => s?.id === spaceId);
  if (idx < 0) return;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex((m) => m?.deviceId === deviceId);
  if (mIdx < 0 || members[mIdx].displayNameAt !== stamp) return;
  const { displayNameAt: _drop, ...rest } = members[mIdx];
  void _drop;
  const nextMembers = members.slice();
  nextMembers[mIdx] = { ...rest, displayName: prev.displayName, ...(prev.displayNameAt ? { displayNameAt: prev.displayNameAt } : {}) } as SpaceMember;
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  if (writeLocal(SPACES_KEY, JSON.stringify(next))) notifySpacesChanged();
}

/** A name message from a member: only its own name, only by its stamp. */
export function applyIncomingMemberName(payload: SpaceMemberNameMessage, senderDeviceId: string): boolean {
  if (!senderDeviceId || payload.device_id !== senderDeviceId) return false;
  if (typeof payload.space_id !== 'string' || !payload.space_id) return false;
  if (typeof payload.name_at !== 'string' || !Date.parse(payload.name_at)) return false;
  if (typeof payload.display_name !== 'string') return false;
  const name = payload.display_name.trim();
  if (!name || name.length > MAX_NAME_LENGTH) return false;
  const myId = hausIdentity(payload.space_id)?.deviceId;
  if (myId && senderDeviceId === myId) return false;
  const space = readRawSpaces().find((s) => s?.id === payload.space_id);
  if (!space || space.joinIdentityRequirement === 'fullName') return false;
  return applyName(payload.space_id, senderDeviceId, wireName(name), payload.name_at);
}
