// 3510db — THE NODE PUBLISHES THE HOUSE'S READER LISTS (card 6.73).
//
// The server gates the house's lines with lists the founder's device publishes
// (src/app/lib/space-acl.ts `founderAclsOf`, /space-channel-acl): who reads a
// restricted channel, who belongs to the house's call (`__call__`), who
// moderates calls (`__call_mod__`), who may block (`__moderate__`), who helps
// (`__helper__`). With the founder's devices off, a role change or a new
// member never reached those gates. The node holds the checked house state
// (house-state.js) and computes the same lists from it — plain-JS copies of
// the app's functions, held equal by tests/node-house-lists.smoke.mjs — and
// publishes them on its own line (`node_channel_acl`; the server takes them
// only while the node holds the house's grant).
//
// Names are the app's (src/app/lib/spaces-domain.ts, core/src/cards/house/rights.rs):
// computeRestrictedChannelAcls, computeCallAcl, computeCallModeratorAcl,
// computeModerateAcl, computeHelperAcl.

import { roleMatrixAdminFlags } from './house-records.js';

export const CALL_ACL_CHANNEL = '__call__';
export const CALL_MOD_ACL_CHANNEL = '__call_mod__';
export const MODERATE_ACL_CHANNEL = '__moderate__';
export const HELPER_ACL_CHANNEL = '__helper__';

function memberRoleList(m) {
  if (Array.isArray(m?.roles) && m.roles.length > 0) return m.roles;
  return m?.role ? [m.role] : [];
}

function memberDeviceIds(m) {
  const extra = m?.memberDevices?.devices ?? [];
  if (!extra.length) return [m.deviceId];
  return [m.deviceId, ...extra.map((d) => d?.deviceId).filter((id) => !!id && id !== m.deviceId)];
}

function spaceMemberDeviceIds(members) {
  const out = [];
  const seen = new Set();
  for (const m of members ?? []) {
    for (const id of memberDeviceIds(m)) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function canSeeChannel(roles, channel) {
  if (roles.length === 0) return false;
  if (channel.isGlobal === true) return true;
  if (channel.public === true) return true;
  if (!channel.readRoles || channel.readRoles.length === 0) return false;
  return roles.some((r) => channel.readRoles.includes(r));
}

export function computeRestrictedChannelAcls(members, channels) {
  const out = [];
  for (const ch of channels ?? []) {
    if (!ch || typeof ch.id !== 'string') continue;
    if (ch.isGlobal === true || ch.public === true) continue;
    const readers = (members ?? []).filter((m) => !ch.excludedMemberIds?.includes(m.deviceId) && canSeeChannel(memberRoleList(m), ch));
    out.push({ channel_id: ch.id, reader_ids: spaceMemberDeviceIds(readers) });
  }
  return out;
}

export function computeCallAcl(members) {
  return { channel_id: CALL_ACL_CHANNEL, reader_ids: spaceMemberDeviceIds(members) };
}

function memberCanModerateCalls(m, customRoles) {
  const roles = memberRoleList(m);
  if (roles.includes('founder') || roles.includes('admin')) return true;
  return roles.some((r) => Boolean(customRoles.find((cr) => cr.name === r)?.permissions?.moderateCalls));
}

export function computeCallModeratorAcl(members, customRoles) {
  return { channel_id: CALL_MOD_ACL_CHANNEL, reader_ids: spaceMemberDeviceIds((members ?? []).filter((m) => memberCanModerateCalls(m, customRoles))) };
}

function memberCanModerateBlocks(m, customRoles, adminAllowed) {
  const roles = memberRoleList(m);
  if (roles.includes('founder')) return true;
  if (m.roleGrant?.issuer_id) return false;
  if (adminAllowed && roles.includes('admin')) return true;
  return roles.some((r) => r !== 'admin' && r !== 'founder' && r !== 'guest'
    && customRoles.find((cr) => cr.name === r)?.permissions?.moderateBlocks === true);
}

export function computeModerateAcl(members, customRoles, adminAllowed) {
  return { channel_id: MODERATE_ACL_CHANNEL, reader_ids: spaceMemberDeviceIds((members ?? []).filter((m) => memberCanModerateBlocks(m, customRoles, adminAllowed))) };
}

export function computeHelperAcl(members) {
  const helpers = (members ?? []).filter((m) => memberRoleList(m).includes('founder') || memberRoleList(m).includes('admin'));
  return { channel_id: HELPER_ACL_CHANNEL, reader_ids: spaceMemberDeviceIds(helpers) };
}

/** `roleMatrixAdminAllows` (space-role-matrix-signature.ts). */
function roleMatrixAdminAllows(state, flag) {
  const g = state?.roleMatrix;
  if (!g || !state.founderId || g.founder_id !== state.founderId) return false;
  return roleMatrixAdminFlags(g.matrix).includes(flag);
}

/** `founderAclsOf` (space-acl.ts) — from the node's house state. */
export function houseListsOf(state) {
  const members = state?.members ?? [];
  const customRoles = Array.isArray(state?.customRoles) ? state.customRoles : [];
  const channels = Array.isArray(state?.content?.channels) ? state.content.channels : [];
  return [
    ...computeRestrictedChannelAcls(members, channels),
    computeCallAcl(members),
    computeCallModeratorAcl(members, customRoles),
    computeModerateAcl(members, customRoles, roleMatrixAdminAllows(state, 'moderateBlocks')),
    computeHelperAcl(members),
  ];
}

/**
 * Publishes the lists whenever a house state changes them, and again after a
 * login. `send` puts a frame on the node's line; the server's answer comes as
 * `node_channel_acl_result` (`onResult`).
 */
export function createHouseLists({ spaceId, send, now = () => Date.now(), log = () => {} }) {
  let published = null; // signature of the lists the server took
  let pending = null; // { version, sig }
  let last = null;
  let lastVersion = 0;
  function publish(lists) {
    const sig = JSON.stringify(lists);
    // A strictly rising version, even within one millisecond.
    const version = Math.max(now(), lastVersion + 1);
    lastVersion = version;
    pending = { version, sig };
    if (!send({ type: 'node_channel_acl', space_id: spaceId, version, acls: lists })) pending = null;
    return version;
  }
  return {
    /** A house state the node took: publish its lists if they changed. */
    setHouseState(state) {
      const lists = houseListsOf(state);
      last = lists;
      if (JSON.stringify(lists) === published) return null;
      return publish(lists);
    },
    /** The line came up again: publish the lists of the held state once more. */
    republish() {
      published = null;
      return last ? publish(last) : null;
    },
    /** The server's answer. */
    onResult(msg) {
      if (!pending || msg?.version !== pending.version) return false;
      if (msg.ok) { published = pending.sig; log(`[lists] Haus-Listen veröffentlicht (${msg.channels} Einträge)`); }
      else log(`[lists] Haus-Listen nicht angenommen: ${String(msg.error ?? '').slice(0, 40)}`);
      pending = null;
      return true;
    },
    published: () => published,
  };
}
