// 3510dl — THE NODE COMPOSES ONE MEMBER'S VIEW OF THE HOUSE (card 6.73).
//
// The founder's device sends each member the house as THAT member may see it
// (src/app/lib/spaces-domain.ts `buildSyncPayload(space, recipientId)` with its
// recipient filters). The node, sending a house sync itself (3510dn), must do
// the same. It holds the founder's view of the house (house-state.js `view`:
// the founder's own copy, with every channel and room) and applies the app's
// recipient filters to it — plain-JS copies, held equal to the app by
// tests/node-house-view.smoke.mjs on the same house and recipients. Names are
// the app's: filterMembersForRecipient, filterChannelsForRecipient,
// filterPostsForRecipient, filterRoomsForRecipient (with buildOrgTree and
// canAccessRoom), filterReportsForRecipient, filterChildConfigsForRecipient,
// mayReceiveChildData, guestSyncPayload, syncPayloadForRecipient.
//
// A member's view is never wider than the founder's: what the founder's own
// copy lacks, the node cannot hand on. And a child's data — its reward ledger,
// its day configuration — goes to the child's own devices and the founder's
// (the view is the founder's copy): the founder's device also hands it to the
// child's guardians as far as IT knows them (`localGuardiansOfChild`); the node
// knows no guardian link, so it gives less, never more (Aras 3404f).
//
// The founder records in the view are the ones the node checked (house-state.js),
// not the copy as it came.

// ── who is who (spaces-domain.ts) ───────────────────────────────────────────

export function memberRoleList(m) {
  if (Array.isArray(m?.roles) && m.roles.length > 0) return m.roles;
  return m?.role ? [m.role] : [];
}
export function memberHasDevice(m, deviceId) {
  if (!deviceId || !m) return false;
  if (m.deviceId === deviceId) return true;
  return m.memberDevices?.devices?.some((d) => d?.deviceId === deviceId) === true;
}
export function findSpaceMember(members, deviceId) {
  if (!deviceId) return undefined;
  const list = members ?? [];
  return list.find((m) => m.deviceId === deviceId) ?? list.find((m) => memberHasDevice(m, deviceId));
}
export const isSpaceMemberDevice = (members, deviceId) => findSpaceMember(members, deviceId) !== undefined;

// ── visibility (spaces-domain.ts) ───────────────────────────────────────────

export function canSeeContent(roles, content) {
  if (roles.length === 0) return false;
  if (roles.includes('founder') || roles.includes('admin')) return true;
  if (content.public === true) return true;
  const nonGuest = roles.filter((r) => r !== 'guest');
  if (nonGuest.length === 0) return false;
  if (content.readRoles && content.readRoles.length > 0) return nonGuest.some((r) => content.readRoles.includes(r));
  return true;
}
export function canSeeChannel(roles, channel) {
  if (roles.length === 0) return false;
  if (channel.isGlobal === true) return true;
  if (channel.public === true) return true;
  if (!channel.readRoles || channel.readRoles.length === 0) return false;
  return roles.some((r) => channel.readRoles.includes(r));
}

// ── rooms (room-tree.ts, room-membership.ts, org-tree.ts) ───────────────────

const getRoomChildren = (rooms, parentId) => rooms.filter((r) => (r.parentRoomId ?? null) === parentId);
function getRoomAncestors(rooms, roomId) {
  const out = [];
  const visited = new Set([roomId]);
  let cursor = rooms.find((r) => r.id === roomId) ?? null;
  while (cursor && cursor.parentRoomId) {
    if (visited.has(cursor.parentRoomId)) break;
    visited.add(cursor.parentRoomId);
    const parent = rooms.find((r) => r.id === cursor.parentRoomId) ?? null;
    if (!parent) break;
    out.push(parent);
    cursor = parent;
  }
  return out;
}
function levelAllowedSet(room, members) {
  const set = new Set(room.memberIds ?? []);
  if (members && room.visibleRoles && room.visibleRoles.length > 0) {
    for (const m of members) if (memberRoleList(m).some((r) => room.visibleRoles.includes(r))) set.add(m.deviceId);
  }
  return set;
}
function getRoomPrivacyMaskIntersection(rooms, roomId, members) {
  const room = rooms.find((r) => r.id === roomId);
  if (!room) return new Set();
  let intersection = levelAllowedSet(room, members);
  for (const ancestor of getRoomAncestors(rooms, roomId)) {
    const next = new Set();
    const mask = levelAllowedSet(ancestor, members);
    for (const id of intersection) if (mask.has(id)) next.add(id);
    intersection = next;
    if (intersection.size === 0) break;
  }
  return intersection;
}
export function canAccessRoom(rooms, room, deviceId, members) {
  if (!deviceId) return false;
  if (room.creatorId === deviceId) return true;
  if (room.moderatorId === deviceId) return true;
  return getRoomPrivacyMaskIntersection(rooms, room.id, members).has(deviceId);
}
const effectiveOrgVisibility = (v) => (v === 'all' ? 'house_members' : (v ?? 'house_members'));
function resolveViewerMemberId(viewerDeviceId, spaceMembers) {
  if (!viewerDeviceId) return viewerDeviceId;
  if (spaceMembers.some((m) => m.deviceId === viewerDeviceId)) return viewerDeviceId;
  return spaceMembers.find((m) => m.memberDevices?.devices?.some((d) => d?.deviceId === viewerDeviceId))?.deviceId ?? viewerDeviceId;
}
/** The ids of the rooms `buildOrgTree` shows the viewer (the subtree cascade). */
function visibleRoomIds(rooms, { viewerDeviceId: rawViewer, spaceMembers, founderId }) {
  const viewerDeviceId = resolveViewerMemberId(rawViewer, spaceMembers);
  const viewerRole = viewerDeviceId ? spaceMembers.find((m) => m.deviceId === viewerDeviceId)?.role : undefined;
  const isFounderOrAdmin = viewerDeviceId === founderId || viewerRole === 'admin';
  const isHouseMember = Boolean(viewerDeviceId && spaceMembers.some((m) => m.deviceId === viewerDeviceId));
  const out = new Set();
  const visited = new Set();
  const recurse = (parentId) => {
    for (const room of getRoomChildren(rooms, parentId)) {
      if (visited.has(room.id)) continue;
      visited.add(room.id);
      const visibility = effectiveOrgVisibility(room.orgVisibility);
      const visible = isFounderOrAdmin ? true
        : visibility === 'none' ? false
          : visibility === 'house_members' ? isHouseMember
            : canAccessRoom(rooms, room, viewerDeviceId, spaceMembers);
      if (!visible) continue;
      out.add(room.id);
      recurse(room.id);
    }
  };
  recurse(null);
  return out;
}

// ── the recipient filters (spaces-domain.ts) ────────────────────────────────

export function filterMembersForRecipient(members, recipientId) {
  const list = members ?? [];
  if (!recipientId) return [];
  return isSpaceMemberDevice(list, recipientId) ? list : [];
}
export function filterChannelsForRecipient(channels, recipientId, members) {
  if (!channels || channels.length === 0) return [];
  if (!recipientId) return channels;
  const recipient = findSpaceMember(members, recipientId);
  const roles = recipient ? memberRoleList(recipient) : ['guest'];
  return channels.filter((ch) => canSeeChannel(roles, ch));
}
// 4699x: a house appointment with `visibleToAll: false` goes whole only to its
// author and its `people`; every other recipient gets its stub (`hide`), whose
// one use is that its device drops the copy. A stub is never passed on.
function hiddenEvent(p) {
  return p?.badge === 'event' && p?.visibleToAll === false;
}
function holdsWhole(p, recipientId, members) {
  const is = (id) => !!id && (id === recipientId || memberHasDevice(findSpaceMember(members, id), recipientId));
  return is(p.authorId) || (Array.isArray(p.people) && p.people.some(is));
}
export function filterPostsForRecipient(posts, recipientId, members) {
  if (!posts || posts.length === 0) return [];
  if (!recipientId) return posts;
  const recipient = findSpaceMember(members, recipientId);
  const roles = recipient ? memberRoleList(recipient) : ['guest'];
  const out = [];
  for (const p of posts) {
    if (p?.hide === true) continue;
    if (hiddenEvent(p)) {
      out.push(holdsWhole(p, recipientId, members) ? p : { id: p.id ?? null, badge: 'event', hide: true });
      continue;
    }
    if (canSeeContent(roles, p)) out.push(p);
  }
  return out;
}
export function filterRoomsForRecipient(rooms, recipientId, members, founderId) {
  if (!rooms || rooms.length === 0) return [];
  if (!recipientId) return rooms;
  const viewerId = findSpaceMember(members, recipientId)?.deviceId ?? recipientId;
  const visible = visibleRoomIds(rooms, {
    viewerDeviceId: viewerId,
    spaceMembers: (members ?? []).map((m) => ({ deviceId: m.deviceId, role: m.role, roles: memberRoleList(m), memberDevices: m.memberDevices })),
    founderId: founderId ?? '',
  });
  const recipient = findSpaceMember(members, viewerId);
  const roles = recipient ? memberRoleList(recipient) : ['guest'];
  return rooms.filter((r) => visible.has(r.id)).map((r) => ({ ...r, channels: (r.channels ?? []).filter((ch) => canSeeChannel(roles, ch)) }));
}
export function filterReportsForRecipient(reports, recipientId, members) {
  if (!reports || reports.length === 0) return [];
  if (!recipientId) return [];
  const recipient = findSpaceMember(members, recipientId);
  if (!recipient) return [];
  return reports.filter((r) => r.targetRoleId !== undefined && memberRoleList(recipient).includes(r.targetRoleId));
}
/**
 * `mayReceiveChildData` as the FOUNDER's device decides it — the view is its
 * copy: its own devices hold what it holds (`self`), the child itself gets its
 * own data; a guardian the founder's device would know is unknown here, so it
 * gets nothing from the node (less, never more).
 * 6178: `founderId` here is the founder whose copy the view is
 * (`state.viewFounderId`), not the house's founder now — after a transfer or
 * a succession the new founder (an admin, mostly no guardian) would otherwise
 * be handed the former founder's children's care times and reward ledgers.
 */
export function mayReceiveChildData(childId, recipientId, members, founderId) {
  if (!childId || !recipientId) return false;
  const recipient = findSpaceMember(members, recipientId);
  if (!recipient) return false;
  const founder = founderId ? findSpaceMember(members, founderId) : undefined;
  if (founder && memberHasDevice(founder, recipientId)) return true;
  return memberHasDevice(recipient, childId);
}
export function filterChildConfigsForRecipient(configs, recipientId, members, founderId) {
  if (!configs || configs.length === 0) return [];
  return configs.filter((c) => !!c && typeof c.childId === 'string' && mayReceiveChildData(c.childId, recipientId, members, founderId));
}

/** `GUEST_SYNC_FIELDS` + `guestSyncPayload` (1274). */
const GUEST_SYNC_FIELDS = ['space_id', 'name', 'description', 'template', 'color', 'founderId', 'tags', 'appearance', 'spaceImages',
  'members', 'removedMembers', 'channels', 'posts', 'rooms', 'reports', 'features', 'restrictReactions', 'fsk', 'fskLevels', 'fskGrant',
  'alIdGrant', 'joinIdentityRequirement'];
export function guestSyncPayload(full) {
  const out = {};
  for (const key of GUEST_SYNC_FIELDS) if (full[key] !== undefined) out[key] = full[key];
  out.customRoles = [];
  if (full.versionMeta) out.versionMeta = { ...full.versionMeta, lastChangedBy: '' };
  return out;
}
const spaceIsListed = (v) => (v ?? 'private') === 'public';

/**
 * One member's view of the house (`buildSyncPayload(space, recipientId)`),
 * from the node's house state — or null when nothing may go to it (not a
 * member, house not listed).
 */
export function memberViewOf(state, recipientId) {
  const v = state?.view;
  if (!v || typeof v !== 'object' || !recipientId) return null;
  const members = Array.isArray(v.members) ? v.members : [];
  const founderId = state.founderId;
  // 6178: a child's data goes to the devices of the founder whose copy the view is, not to a later one.
  const viewFounderId = state.viewFounderId;
  const full = {
    ...v,
    // The founder records as the node checked them (house-state.js).
    founderId,
    customRoles: state.customRoles ?? v.customRoles,
    roleMatrix: state.roleMatrix,
    alIdGrant: state.alIdGrant,
    fskGrant: state.fskGrant,
    founderTransfer: state.founderTransfer,
    ...(state.founderTransferChain?.length ? { founderTransferChain: state.founderTransferChain } : {}),
    ...(state.folderSharePolicies?.length ? { folderSharePolicies: state.folderSharePolicies } : {}),
    ...(state.nodeGrants?.length ? { nodeGrants: state.nodeGrants } : {}),
    members: filterMembersForRecipient(members, recipientId).map((m) => {
      const { rewardAwards, ...rest } = m;
      return rewardAwards?.length && mayReceiveChildData(m.deviceId, recipientId, members, viewFounderId) ? { ...rest, rewardAwards } : rest;
    }),
    removedMembers: isSpaceMemberDevice(members, recipientId) ? (v.removedMembers ?? []) : [],
    channels: filterChannelsForRecipient(v.channels ?? [], recipientId, members),
    posts: filterPostsForRecipient(v.posts ?? [], recipientId, members),
    rooms: filterRoomsForRecipient(v.rooms ?? [], recipientId, members, founderId),
    reports: filterReportsForRecipient(v.reports ?? [], recipientId, members),
    childScheduleConfigs: filterChildConfigsForRecipient(v.childScheduleConfigs ?? [], recipientId, members, viewFounderId),
    roleDelegations: members.some((m) => m.deviceId === recipientId) ? (state.roleDelegations ?? []) : [],
  };
  if (!full.nodeGrants?.length) delete full.nodeGrants;
  if (isSpaceMemberDevice(members, recipientId)) return full;
  if (!spaceIsListed(v.visibility)) return null;
  return guestSyncPayload(full);
}
