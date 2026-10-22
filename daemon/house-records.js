// 3510ct — THE NODE CHECKS THE HOUSE'S FOUNDER RECORDS (card 6.73).
//
// What a member device asks of every founder-signed record in a house sync,
// asked by the node the same way — copied from the app (it runs without the
// app's build), held equal by tests/house-verify-parity.smoke.mjs. Each block
// names the app function it copies; the names are the app's, so a reader
// can lay both side by side:
//
//  * founder hand-over (+ the server's approval, pinned key) and the walk along
//    a hand-over chain — src/app/lib/space-role-signature.ts,
//    founder-transfer-approval.ts (`resolveIncomingFounderId`);
//  * role delegations, role grants (founder and delegate path, founder-only
//    roles) — space-role-signature.ts;
//  * the role matrix — space-role-matrix-signature.ts;
//  * the house's AL-ID grant — space-al-id-grant.ts; its FSK grant —
//    space-fsk-grant.ts;
//  * folder share policies — space-cloud-folder-share-policy.ts; node grants —
//    node-grant.ts.
// Every gate for a NEW record also refuses one signed with a retired account
// key (3510ce); a record the node already keeps stays.
//
// `lineage` is the node's lineage store (house-keys.js `createLineage`).

import { verifyStoredAccountKeyChain, signedWithRetiredKey } from './house-keys.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

// ── founder hand-over (space-role-signature.ts, founder-transfer-approval.ts) ─

/** Mirror of FOUNDER_TRANSFER_APPROVAL_KEYS (the parity smoke holds it equal). */
export const FOUNDER_TRANSFER_APPROVAL_KEYS = [
  { kty: 'EC', crv: 'P-256', x: '92AchYQqLyIXaSFIpgqPc6p3SJf5V8mjD3b5w9MQh6w', y: 'r5VZi1G3135ZDKKdfTApaRGHuL1woBnkz-ATfHyY-dw' },
];
export const MAX_FOUNDER_TRANSFER_CHAIN = 32;

export function approvalCanonical(a) {
  return ['space-founder-transfer-approval', a.request_id, a.space_id, a.old_founder_id, a.new_founder_id, a.approved_at].join('|');
}

export async function verifyFounderTransferApproval(approval, urkunde, keys = FOUNDER_TRANSFER_APPROVAL_KEYS) {
  if (!approval || typeof approval !== 'object') return false;
  if (typeof approval.signature !== 'string' || !approval.signature) return false;
  if (typeof approval.approved_at !== 'string' || !approval.approved_at) return false;
  if (typeof approval.request_id !== 'number' && typeof approval.request_id !== 'string') return false;
  if (approval.space_id !== urkunde.space_id) return false;
  if (approval.old_founder_id !== urkunde.old_founder_id) return false;
  if (approval.new_founder_id !== urkunde.new_founder_id) return false;
  const data = new TextEncoder().encode(approvalCanonical(approval));
  let sig;
  try { sig = Uint8Array.from(atob(approval.signature), (c) => c.charCodeAt(0)); } catch { return false; }
  for (const jwk of keys) {
    try {
      const key = await globalThis.crypto.subtle.importKey('jwk', { ...jwk, ext: true, key_ops: ['verify'] },
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      if (await globalThis.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, data)) return true;
    } catch { /* next key */ }
  }
  return false;
}

export function founderTransferCanonical(t) {
  return `space-founder-transfer|${t.space_id}|${t.old_founder_id}|${t.new_founder_id}|${t.transferred_at}`;
}

export async function verifyFounderTransfer(transfer, expected, approvalKeys) {
  if (!transfer || transfer.v !== 1) return false;
  if (transfer.space_id !== expected.spaceId) return false;
  if (transfer.old_founder_id !== expected.currentFounderId) return false;
  if (transfer.new_founder_id !== expected.newFounderId) return false;
  if (typeof transfer.transferred_at !== 'number' || !Number.isFinite(transfer.transferred_at)) return false;
  if (!(await verifyFounderTransferApproval(transfer.approval, transfer, approvalKeys))) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: transfer.old_founder_id,
    identityPublicKeyJwk: transfer.old_founder_identity_public_key_jwk,
    accountKeyJwk: transfer.old_founder_account_key_jwk,
    accountKeyCert: transfer.old_founder_account_key_cert,
    payload: founderTransferCanonical(transfer),
    accountSignature: transfer.account_signature,
  });
}

export function transferIsNewer(incoming, localTransfer, spaceId) {
  if (!incoming) return true;
  if (!localTransfer || localTransfer.space_id !== spaceId) return true;
  const floor = localTransfer.transferred_at;
  if (typeof floor !== 'number' || !Number.isFinite(floor)) return true;
  return typeof incoming.transferred_at === 'number' && incoming.transferred_at > floor;
}

function isWellFormedTransfer(x, spaceId) {
  return !!x && typeof x === 'object' && x.v === 1
    && x.space_id === spaceId
    && typeof x.old_founder_id === 'string' && !!x.old_founder_id
    && typeof x.new_founder_id === 'string' && !!x.new_founder_id
    && typeof x.transferred_at === 'number' && Number.isFinite(x.transferred_at)
    && typeof x.account_signature === 'string' && !!x.account_signature;
}

export function appendFounderTransferChain(chain, links, spaceId) {
  const seen = new Set();
  const out = [];
  const add = (t) => {
    if (!isWellFormedTransfer(t, spaceId)) return;
    const k = `${founderTransferCanonical(t)}|${t.account_signature}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  if (Array.isArray(chain)) for (const t of chain) add(t);
  for (const t of links) add(t);
  out.sort((a, b) => a.transferred_at - b.transferred_at);
  return out.slice(-MAX_FOUNDER_TRANSFER_CHAIN);
}

async function walkFounderTransferChain({ spaceId, startFounderId, links, floor, approvalKeys }) {
  let cur = startFounderId;
  let last = floor;
  const taken = [];
  for (const link of links) {
    if (!transferIsNewer(link, last, spaceId)) continue;
    if (link.old_founder_id !== cur) {
      if (taken.length) break;
      continue;
    }
    const ok = await verifyFounderTransfer(link, { spaceId, currentFounderId: cur, newFounderId: link.new_founder_id }, approvalKeys);
    if (!ok) break;
    taken.push(link);
    cur = link.new_founder_id;
    last = link;
  }
  return { founderId: cur, taken };
}

function newestLocalTransfer(spaceId, localTransfer, localChain) {
  let best = isWellFormedTransfer(localTransfer, spaceId) ? localTransfer : null;
  if (Array.isArray(localChain)) {
    for (const t of localChain) {
      if (!isWellFormedTransfer(t, spaceId)) continue;
      if (!best || t.transferred_at > best.transferred_at) best = t;
    }
  }
  return best;
}

export async function resolveIncomingFounderId(args) {
  const local = args.localFounderId;
  const incoming = args.incomingFounderId;
  const rawChain = Array.isArray(args.incomingChain) ? args.incomingChain.slice(-MAX_FOUNDER_TRANSFER_CHAIN) : [];
  const chain = appendFounderTransferChain(rawChain, [args.incomingTransfer], args.spaceId);
  if (!local) {
    if (incoming && chain.length) {
      const walked = await walkFounderTransferChain({ spaceId: args.spaceId, startFounderId: chain[0].old_founder_id, links: chain, approvalKeys: args.approvalKeys });
      if (walked.taken.length && walked.founderId === incoming) {
        return { founderId: incoming, changed: true, via: 'first-sync', transfers: walked.taken };
      }
    }
    return { founderId: incoming ?? '', changed: !!incoming, via: 'first-sync' };
  }
  if (!incoming || incoming === local) return { founderId: local, changed: false, via: 'unchanged' };
  const floor = newestLocalTransfer(args.spaceId, args.localTransfer, args.localChain);
  if (chain.length) {
    const walked = await walkFounderTransferChain({ spaceId: args.spaceId, startFounderId: local, links: chain, floor, approvalKeys: args.approvalKeys });
    if (walked.taken.length && walked.founderId !== local) {
      const former = [local, ...walked.taken.slice(1).map((t) => t.old_founder_id)].filter((id) => id !== walked.founderId);
      return { founderId: walked.founderId, changed: true, oldFounderId: local, via: 'transfer', transfers: walked.taken, formerFounderIds: [...new Set(former)] };
    }
  }
  if (!transferIsNewer(args.incomingTransfer, floor, args.spaceId)) return { founderId: local, changed: false, via: 'rejected' };
  if (args.incomingTransfer && (await verifyFounderTransfer(args.incomingTransfer,
    { spaceId: args.spaceId, currentFounderId: local, newFounderId: incoming }, args.approvalKeys))) {
    return { founderId: incoming, changed: true, oldFounderId: local, via: 'transfer', transfers: [args.incomingTransfer], formerFounderIds: [local] };
  }
  return { founderId: local, changed: false, via: 'rejected' };
}

// ── role delegations and grants (space-role-signature.ts) ───────────────────

export const CAP_ASSIGN_ROLES = 'assign-roles';
export const MAX_ROLE_DELEGATIONS = 200;

export function roleDelegationCanonical(d) {
  const capsCsv = [...d.capabilities].sort().join(',');
  return `space-role-delegation|${d.space_id}|${d.delegate_device_id}|${d.founder_id}|${capsCsv}|${d.issued_at}|${d.expires_at}`;
}

export async function verifyRoleDelegation(d, expected) {
  if (!d || d.v !== 1) return false;
  if (d.space_id !== expected.spaceId) return false;
  if (d.founder_id !== expected.founderId) return false;
  if (typeof d.delegate_device_id !== 'string' || !d.delegate_device_id) return false;
  if (expected.delegateDeviceId && d.delegate_device_id !== expected.delegateDeviceId) return false;
  if (d.delegate_device_id === d.founder_id) return false;
  if (!Array.isArray(d.capabilities)) return false;
  if (typeof d.issued_at !== 'number' || !Number.isFinite(d.issued_at)) return false;
  if (typeof d.expires_at !== 'number' || !Number.isFinite(d.expires_at)) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: d.founder_id,
    identityPublicKeyJwk: d.founder_identity_public_key_jwk,
    accountKeyJwk: d.founder_account_key_jwk,
    accountKeyCert: d.founder_account_key_cert,
    payload: roleDelegationCanonical(d),
    accountSignature: d.account_signature,
  });
}

export function delegationCapsAt(delegations, delegateDeviceId, at) {
  let best = null;
  for (const d of delegations) {
    if (d.delegate_device_id !== delegateDeviceId) continue;
    if (d.issued_at > at) continue;
    if (!best || d.issued_at > best.issued_at) best = d;
  }
  if (!best) return [];
  if (at >= best.expires_at) return [];
  if (!Array.isArray(best.capabilities)) return [];
  return [...best.capabilities];
}

export function delegationAllowsAt(delegations, delegateDeviceId, at, capability = CAP_ASSIGN_ROLES) {
  return delegationCapsAt(delegations, delegateDeviceId, at).includes(capability);
}

export async function mergeRoleDelegations(lineage, spaceId, founderId, local, incoming) {
  const candidates = new Map();
  const collect = (raw) => {
    if (!Array.isArray(raw)) return;
    for (const d of raw) {
      if (!d || typeof d !== 'object') continue;
      if (typeof d.delegate_device_id !== 'string' || !d.delegate_device_id) continue;
      if (typeof d.issued_at !== 'number' || !Number.isFinite(d.issued_at)) continue;
      const prev = candidates.get(d.delegate_device_id);
      if (!prev || d.issued_at > prev.issued_at) candidates.set(d.delegate_device_id, d);
    }
  };
  collect(local);
  const kept = new Set(Array.isArray(local)
    ? local.filter((d) => d && typeof d === 'object').map((d) => `${d.delegate_device_id}|${d.issued_at}`)
    : []);
  collect(incoming);
  const capped = [...candidates.values()]
    .sort((a, b) => {
      const aRev = Array.isArray(a.capabilities) && a.capabilities.length === 0 ? 0 : 1;
      const bRev = Array.isArray(b.capabilities) && b.capabilities.length === 0 ? 0 : 1;
      if (aRev !== bRev) return aRev - bRev;
      return b.issued_at - a.issued_at;
    })
    .slice(0, MAX_ROLE_DELEGATIONS);
  const verified = [];
  for (const d of capped) {
    const isNew = !kept.has(`${d.delegate_device_id}|${d.issued_at}`);
    const withdrawal = Array.isArray(d.capabilities) && d.capabilities.length === 0;
    if (isNew && !withdrawal && await signedWithRetiredKey(lineage, d)) continue;
    if (await verifyRoleDelegation(d, { spaceId, founderId })) verified.push(d);
  }
  return verified.sort((a, b) => b.issued_at - a.issued_at);
}

export function roleGrantCanonical(g) {
  const rolesCsv = [...g.roles].sort().join(',');
  if (g.issuer_id) return `space-role-grant-d|${g.space_id}|${g.target_device_id}|${g.founder_id}|${g.issuer_id}|${rolesCsv}|${g.granted_at}`;
  return `space-role-grant|${g.space_id}|${g.target_device_id}|${g.founder_id}|${rolesCsv}|${g.granted_at}`;
}

export function roleGrantCarriesFounderOnly(roles, founderOnlyRoles) {
  if (!Array.isArray(roles) || !founderOnlyRoles?.length) return false;
  return roles.some((r) => typeof r === 'string' && founderOnlyRoles.includes(r));
}

export async function verifyRoleGrant(grant, expected) {
  if (!grant || grant.v !== 1) return false;
  if (grant.space_id !== expected.spaceId) return false;
  if (grant.founder_id !== expected.founderId) return false;
  if (expected.targetDeviceId && grant.target_device_id !== expected.targetDeviceId) return false;
  if (typeof grant.target_device_id !== 'string' || !grant.target_device_id) return false;
  if (!Array.isArray(grant.roles)) return false;
  if (typeof grant.granted_at !== 'number' || !Number.isFinite(grant.granted_at)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (grant.granted_at > now + FUTURE_TOLERANCE_MS) return false;
  const issuerId = typeof grant.issuer_id === 'string' && grant.issuer_id ? grant.issuer_id : null;
  if (issuerId) {
    if (issuerId === grant.founder_id) return false;
    const inline = grant.delegation;
    if (!(await verifyRoleDelegation(inline, { spaceId: expected.spaceId, founderId: expected.founderId, delegateDeviceId: issuerId }))) return false;
    const pool = [inline, ...(expected.knownDelegations ?? [])];
    if (!delegationAllowsAt(pool, issuerId, grant.granted_at)) return false;
    if (!expected.grandfathered && !delegationAllowsAt(pool, issuerId, now)) return false;
    if (!expected.grandfathered && roleGrantCarriesFounderOnly(grant.roles, expected.founderOnlyRoles)) return false;
  }
  return verifyStoredAccountKeyChain({
    senderDeviceId: issuerId ?? grant.founder_id,
    identityPublicKeyJwk: grant.founder_identity_public_key_jwk,
    accountKeyJwk: grant.founder_account_key_jwk,
    accountKeyCert: grant.founder_account_key_cert,
    payload: roleGrantCanonical(grant),
    accountSignature: grant.account_signature,
  });
}

export async function computeBestGrants(lineage, spaceId, founderId, localMembers, incomingMembers, knownDelegations, now, founderOnlyRoles) {
  const best = new Map();
  const at = typeof now === 'number' ? now : Date.now();
  const consider = async (deviceId, grant, grandfathered) => {
    if (!grant) return;
    const cur = best.get(deviceId);
    if (cur && !(typeof grant.granted_at === 'number' && grant.granted_at > cur.granted_at)) return;
    if (!grandfathered && await signedWithRetiredKey(lineage, grant)) return;
    if (!(await verifyRoleGrant(grant, { spaceId, founderId, targetDeviceId: deviceId, knownDelegations, now: at, grandfathered, founderOnlyRoles }))) return;
    best.set(deviceId, grant);
  };
  for (const m of localMembers ?? []) await consider(m.deviceId, m.roleGrant, true);
  for (const m of incomingMembers ?? []) await consider(m.deviceId, m.roleGrant, false);
  return best;
}

// ── the role matrix (space-role-matrix-signature.ts) ────────────────────────

export const MAX_ROLE_MATRIX_ENTRIES = 200;
export const ROLE_MATRIX_PERMISSION_FLAGS = [
  'inviteMembers', 'removeMembers', 'manageChats', 'postNews', 'createEvents', 'reactNews', 'viewSettings',
  'manageSchedule', 'reportAbsence', 'viewAbsenceDetails', 'manageBookingSlots', 'moderateCalls', 'manageRoles',
  'moderateBlocks', 'moderateWishes',
];
const ROLE_MATRIX_FIXED_FLAG_COUNT = 13;
export const ROLE_MATRIX_ADMIN_FLAGS = ['moderateBlocks'];
export const ROLE_MATRIX_FOUNDER_ONLY_FLAGS = ['moderateBlocks', 'moderateWishes'];

function normalizeAdminFlags(admin) {
  if (!Array.isArray(admin)) return [];
  return ROLE_MATRIX_ADMIN_FLAGS.filter((f) => admin.includes(f));
}

export function roleMatrixAdminFlags(matrix) {
  if (typeof matrix !== 'string' || !matrix.startsWith('{') || matrix.length > 2_000_000) return [];
  try { return normalizeAdminFlags(JSON.parse(matrix)?.admin); } catch { return []; }
}

function roleMatrixAdminAllows(space, flag) {
  const g = space?.roleMatrix;
  if (!g || !space.founderId || g.founder_id !== space.founderId) return false;
  return roleMatrixAdminFlags(g.matrix).includes(flag);
}

function founderOnlyRights(customRoles, matrix) {
  const out = new Set();
  if (Array.isArray(customRoles)) {
    for (const cr of customRoles.slice(0, MAX_ROLE_MATRIX_ENTRIES)) {
      if (!cr || typeof cr !== 'object' || typeof cr.name !== 'string') continue;
      const perms = cr.permissions ?? {};
      for (const f of ROLE_MATRIX_FOUNDER_ONLY_FLAGS) if (perms[f] === true) out.add(`role:${cr.name}:${f}`);
    }
  }
  for (const f of roleMatrixAdminFlags(matrix)) out.add(`admin:${f}`);
  return out;
}

export function roleMatrixAddsFounderOnly(incoming, base) {
  const have = base ? founderOnlyRights(base.customRoles, base.matrix) : new Set();
  for (const r of founderOnlyRights(incoming.customRoles, incoming.matrix)) if (!have.has(r)) return true;
  return false;
}

export function founderOnlyRoleNames(space) {
  const out = new Set();
  const roles = space?.customRoles;
  if (Array.isArray(roles)) {
    for (const cr of roles.slice(0, MAX_ROLE_MATRIX_ENTRIES)) {
      if (!cr || typeof cr !== 'object' || typeof cr.name !== 'string' || !cr.name) continue;
      if (cr.name === 'founder' || cr.name === 'admin' || cr.name === 'guest') continue;
      const perms = cr.permissions ?? {};
      if (ROLE_MATRIX_FOUNDER_ONLY_FLAGS.some((f) => perms[f] === true)) out.add(cr.name);
    }
  }
  if (space && ROLE_MATRIX_ADMIN_FLAGS.some((f) => roleMatrixAdminAllows(space, f))) out.add('admin');
  return [...out].sort();
}

export function canonicalRoleMatrix(customRoles, opts) {
  const admin = normalizeAdminFlags(opts?.admin);
  const frame = (rows) => (admin.length ? JSON.stringify({ roles: rows, admin }) : JSON.stringify(rows));
  if (customRoles === undefined || customRoles === null) return frame([]);
  if (!Array.isArray(customRoles)) return null;
  if (customRoles.length > MAX_ROLE_MATRIX_ENTRIES) return null;
  const rows = [];
  for (const cr of customRoles) {
    if (!cr || typeof cr !== 'object') return null;
    const perms = cr.permissions ?? {};
    const bits = ROLE_MATRIX_PERMISSION_FLAGS.map((k) => (perms[k] === true ? '1' : '0')).join('');
    const flags = bits.slice(0, ROLE_MATRIX_FIXED_FLAG_COUNT) + bits.slice(ROLE_MATRIX_FIXED_FLAG_COUNT).replace(/0+$/, '');
    const rawSections = Array.isArray(perms.visibleSettingsSections) ? perms.visibleSettingsSections : [];
    const sections = [...new Set(rawSections.filter((s) => typeof s === 'string'))].sort();
    rows.push([typeof cr.id === 'string' ? cr.id : '', typeof cr.name === 'string' ? cr.name : '', typeof cr.color === 'string' ? cr.color : '', flags, sections]);
  }
  rows.sort((a, b) => {
    const ka = `${a[0]}\u0000${a[1]}`;
    const kb = `${b[0]}\u0000${b[1]}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return frame(rows);
}

function canonicalLike(customRoles, matrix) {
  return canonicalRoleMatrix(customRoles, { admin: roleMatrixAdminFlags(matrix) });
}

export function roleMatrixCanonical(g) {
  if (g.issuer_id) return `space-role-matrix-d|${g.space_id}|${g.founder_id}|${g.issuer_id}|${g.updated_at}|${g.matrix}`;
  return `space-role-matrix|${g.space_id}|${g.founder_id}|${g.updated_at}|${g.matrix}`;
}

export async function verifyRoleMatrixGrant(g, expected) {
  if (!g || g.v !== 1) return false;
  if (g.space_id !== expected.spaceId) return false;
  if (!expected.founderId || g.founder_id !== expected.founderId) return false;
  if (typeof g.matrix !== 'string' || !g.matrix) return false;
  if (typeof g.updated_at !== 'number' || !Number.isFinite(g.updated_at)) return false;
  const canon = canonicalLike(expected.customRoles, g.matrix);
  if (canon === null || canon !== g.matrix) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (g.updated_at > now + FUTURE_TOLERANCE_MS) return false;
  const issuerId = typeof g.issuer_id === 'string' && g.issuer_id ? g.issuer_id : null;
  if (issuerId) {
    if (issuerId === g.founder_id) return false;
    if (roleMatrixAddsFounderOnly({ customRoles: expected.customRoles, matrix: g.matrix }, expected.founderOnlyBase)) return false;
    const inline = g.delegation;
    if (!(await verifyRoleDelegation(inline, { spaceId: expected.spaceId, founderId: expected.founderId, delegateDeviceId: issuerId }))) return false;
    const pool = [inline, ...(expected.knownDelegations ?? [])];
    if (!delegationAllowsAt(pool, issuerId, g.updated_at, CAP_ASSIGN_ROLES)) return false;
    if (!expected.grandfathered && !delegationAllowsAt(pool, issuerId, now, CAP_ASSIGN_ROLES)) return false;
  }
  return verifyStoredAccountKeyChain({
    senderDeviceId: issuerId ?? g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: roleMatrixCanonical(g),
    accountSignature: g.account_signature,
  });
}

export async function resolveIncomingRoleMatrix(lineage, args) {
  const now = typeof args.now === 'number' ? args.now : Date.now();
  const localList = Array.isArray(args.localCustomRoles) ? args.localCustomRoles : [];
  const keepLocal = async () => {
    const ok = await verifyRoleMatrixGrant(args.localGrant, {
      spaceId: args.spaceId, founderId: args.founderId, customRoles: localList, knownDelegations: args.knownDelegations,
      now, grandfathered: true, founderOnlyBase: { customRoles: localList, matrix: args.localGrant?.matrix },
    });
    const floor = args.localGrant;
    const keepFloor = !ok && !!floor && floor.v === 1 && floor.space_id === args.spaceId
      && typeof floor.updated_at === 'number' && Number.isFinite(floor.updated_at);
    return { customRoles: localList, ...(ok || keepFloor ? { roleMatrix: args.localGrant } : {}), via: 'local' };
  };
  const incoming = args.incomingGrant;
  if (!incoming || typeof incoming.updated_at !== 'number') return keepLocal();
  const localFits = !!args.localGrant
    && args.localGrant.founder_id === args.founderId
    && typeof args.localGrant.updated_at === 'number'
    && canonicalLike(localList, args.localGrant.matrix) === args.localGrant.matrix;
  if (localFits && incoming.updated_at <= args.localGrant.updated_at) return keepLocal();
  const floorGrant = args.localGrant;
  if (floorGrant && floorGrant.space_id === args.spaceId
    && typeof floorGrant.updated_at === 'number' && Number.isFinite(floorGrant.updated_at)
    && incoming.updated_at <= floorGrant.updated_at) return keepLocal();
  const incomingList = Array.isArray(args.incomingCustomRoles) ? args.incomingCustomRoles : [];
  const localAdminMatrix = args.localGrant && args.localGrant.founder_id === args.founderId ? args.localGrant.matrix : undefined;
  const ok = await verifyRoleMatrixGrant(incoming, {
    spaceId: args.spaceId, founderId: args.founderId, customRoles: incomingList, knownDelegations: args.knownDelegations,
    now, grandfathered: false, founderOnlyBase: { customRoles: localList, matrix: localAdminMatrix },
  });
  if (!ok) return keepLocal();
  if (await signedWithRetiredKey(lineage, incoming)) return keepLocal();
  return { customRoles: incomingList, roleMatrix: incoming, via: 'incoming' };
}

// ── the house's AL-ID grant (space-al-id-grant.ts) ─────────────────────────

export const SPACE_AL_ID_GRANT_MAX_AGE_MS = 180 * DAY_MS;
const AL_ID_SHAPE = /^(?=[0-9\p{Script=Latin}-]{1,37}$)[0-9\p{Script=Latin}]+(-[0-9\p{Script=Latin}]+)*$/u;

export function normalizeAlId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.normalize('NFC').trim();
  return AL_ID_SHAPE.test(trimmed) ? trimmed : null;
}

export function spaceAlIdCanonical(g) {
  return `space-al-id|${g.space_id}|${g.founder_id}|${g.issued_at}|${g.al_id}`;
}

export async function verifySpaceAlIdGrant(g, expected) {
  if (!g || g.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId) return false;
  if (g.space_id !== expected.spaceId) return false;
  if (g.founder_id !== expected.founderId) return false;
  if (normalizeAlId(g.al_id) !== g.al_id) return false;
  if (typeof g.issued_at !== 'number' || !Number.isFinite(g.issued_at)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (g.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  if (now - g.issued_at > SPACE_AL_ID_GRANT_MAX_AGE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: spaceAlIdCanonical(g),
    accountSignature: g.account_signature,
  });
}

export async function resolveIncomingSpaceAlIdGrant(lineage, args) {
  const now = typeof args.now === 'number' ? args.now : Date.now();
  const local = args.localGrant;
  const localFits = !!local && local.v === 1 && local.space_id === args.spaceId && !!args.founderId
    && local.founder_id === args.founderId && typeof local.issued_at === 'number' && Number.isFinite(local.issued_at)
    && normalizeAlId(local.al_id) === local.al_id;
  const keepLocal = () => (localFits ? { alIdGrant: local, via: 'local' } : { via: 'local' });
  const incoming = args.incomingGrant;
  if (!incoming || typeof incoming.issued_at !== 'number') return keepLocal();
  if (localFits && incoming.issued_at <= local.issued_at) return keepLocal();
  const ok = await verifySpaceAlIdGrant(incoming, { spaceId: args.spaceId, founderId: args.founderId, now });
  if (!ok) return keepLocal();
  if (await signedWithRetiredKey(lineage, incoming)) return keepLocal();
  return { alIdGrant: incoming, via: 'incoming' };
}

// ── the house's FSK grant (space-fsk-grant.ts) ──────────────────────────────

export const FSK_LEVELS = [0, 6, 12, 16, 18];

export function normalizeFskLevels(value) {
  if (typeof value === 'number') return FSK_LEVELS.includes(value) ? FSK_LEVELS.filter((l) => l >= value) : null;
  if (!Array.isArray(value)) return null;
  const set = FSK_LEVELS.filter((l) => value.some((v) => Number(v) === l));
  return set.length ? set : null;
}

export function canonicalFskLevels(value) {
  if (Array.isArray(value) && value.length > FSK_LEVELS.length) return null;
  return normalizeFskLevels(value);
}

export function spaceFskCanonical(g) {
  return `space-fsk|${g.space_id}|${g.founder_id}|${g.issued_at}|${g.levels.join(',')}`;
}

export async function verifySpaceFskGrant(g, expected) {
  if (!g || g.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId) return false;
  if (g.space_id !== expected.spaceId) return false;
  if (g.founder_id !== expected.founderId) return false;
  const levels = canonicalFskLevels(g.levels);
  if (!levels || !Array.isArray(g.levels) || levels.join(',') !== g.levels.join(',')) return false;
  if (typeof g.issued_at !== 'number' || !Number.isFinite(g.issued_at)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (g.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: spaceFskCanonical(g),
    accountSignature: g.account_signature,
  });
}

export async function resolveIncomingSpaceFskGrant(lineage, args) {
  const now = typeof args.now === 'number' ? args.now : Date.now();
  const local = args.localGrant;
  const localFits = !!local && local.v === 1 && local.space_id === args.spaceId && !!args.founderId
    && local.founder_id === args.founderId && typeof local.issued_at === 'number' && Number.isFinite(local.issued_at)
    && !!canonicalFskLevels(local.levels);
  const keepLocal = () => (localFits ? { fskGrant: local, via: 'local' } : { via: 'local' });
  const incoming = args.incomingGrant;
  if (!incoming || typeof incoming.issued_at !== 'number') return keepLocal();
  if (localFits && incoming.issued_at <= local.issued_at) return keepLocal();
  const floor = local && local.space_id === args.spaceId && typeof local.issued_at === 'number' && Number.isFinite(local.issued_at)
    ? local.issued_at : null;
  if (floor !== null && incoming.issued_at <= floor) return keepLocal();
  const ok = await verifySpaceFskGrant(incoming, { spaceId: args.spaceId, founderId: args.founderId, now });
  if (!ok) return keepLocal();
  if (await signedWithRetiredKey(lineage, incoming)) return keepLocal();
  return { fskGrant: incoming, via: 'incoming' };
}

// ── folder share policies (space-cloud-folder-share-policy.ts) ─────────────

export const MAX_SIGNED_FOLDER_POLICIES = 500;
const MAX_POLICY_ROLES = 64;
const MAX_POLICY_MEMBERS = 1000;
const MAX_POLICY_ID_CHARS = 200;

function canonicalIdList(value, max) {
  if (!Array.isArray(value) || value.length > max) return null;
  const out = new Set();
  for (const v of value) {
    if (typeof v !== 'string' || !v || v.length > MAX_POLICY_ID_CHARS) return null;
    out.add(v);
  }
  return [...out].sort();
}

export function folderSharePolicyCanonical(p) {
  return `space-folder-share|${JSON.stringify([p.space_id, p.folder_id, p.founder_id, p.issued_at, p.mode, p.roles, p.member_device_ids])}`;
}

export async function verifySignedFolderSharePolicy(p, expected) {
  if (!p || typeof p !== 'object' || p.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId) return false;
  if (p.space_id !== expected.spaceId || p.founder_id !== expected.founderId) return false;
  if (typeof p.folder_id !== 'string' || !p.folder_id || p.folder_id.length > MAX_POLICY_ID_CHARS) return false;
  if (p.mode !== 'all' && p.mode !== 'restricted') return false;
  const roles = canonicalIdList(p.roles, MAX_POLICY_ROLES);
  const members = canonicalIdList(p.member_device_ids, MAX_POLICY_MEMBERS);
  if (!roles || !members) return false;
  if (roles.join('\u0000') !== p.roles.join('\u0000')) return false;
  if (members.join('\u0000') !== p.member_device_ids.join('\u0000')) return false;
  if (p.mode === 'all' && (roles.length || members.length)) return false;
  if (typeof p.issued_at !== 'number' || !Number.isFinite(p.issued_at)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (p.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: p.founder_id,
    identityPublicKeyJwk: p.founder_identity_public_key_jwk,
    accountKeyJwk: p.founder_account_key_jwk,
    accountKeyCert: p.founder_account_key_cert,
    payload: folderSharePolicyCanonical(p),
    accountSignature: p.account_signature,
  });
}

function policyShapeOk(x, spaceId) {
  return !!x && typeof x === 'object' && x.v === 1 && x.space_id === spaceId
    && typeof x.folder_id === 'string' && !!x.folder_id
    && typeof x.issued_at === 'number' && Number.isFinite(x.issued_at)
    && (x.mode === 'all' || x.mode === 'restricted')
    && Array.isArray(x.roles) && Array.isArray(x.member_device_ids);
}

function capPolicies(list) {
  return list
    .sort((a, b) => {
      const ar = a.mode === 'restricted' ? 0 : 1;
      const br = b.mode === 'restricted' ? 0 : 1;
      if (ar !== br) return ar - br;
      return b.issued_at - a.issued_at;
    })
    .slice(0, MAX_SIGNED_FOLDER_POLICIES);
}

export async function verifyIncomingFolderSharePolicies(lineage, args) {
  if (!args.founderId || !Array.isArray(args.incoming)) return [];
  const floor = new Map();
  if (Array.isArray(args.local)) {
    for (const p of args.local) {
      if (!policyShapeOk(p, args.spaceId)) continue;
      floor.set(p.folder_id, Math.max(floor.get(p.folder_id) ?? -Infinity, p.issued_at));
    }
  }
  const candidates = new Map();
  for (const p of args.incoming.slice(0, MAX_SIGNED_FOLDER_POLICIES * 2)) {
    if (!policyShapeOk(p, args.spaceId)) continue;
    const f = floor.get(p.folder_id);
    if (f !== undefined && p.issued_at <= f) continue;
    const prev = candidates.get(p.folder_id);
    if (!prev || p.issued_at > prev.issued_at) candidates.set(p.folder_id, p);
  }
  const out = [];
  for (const p of capPolicies([...candidates.values()])) {
    if (await signedWithRetiredKey(lineage, p)) continue;
    if (await verifySignedFolderSharePolicy(p, { spaceId: args.spaceId, founderId: args.founderId, now: args.now })) out.push(p);
  }
  return out;
}

// ── node grants (node-grant.ts) ─────────────────────────────────────────────

export const MAX_NODE_GRANTS = 32;

export function isNodeId(v) {
  return typeof v === 'string' && /^node-[A-Za-z0-9_-]{8,64}$/.test(v);
}

export function publicNodeKey(v) {
  if (!v || typeof v !== 'object') return null;
  if (v.kty !== 'EC' || v.crv !== 'P-256' || 'd' in v) return null;
  if (typeof v.x !== 'string' || typeof v.y !== 'string' || !v.x || !v.y || v.x.length > 64 || v.y.length > 64) return null;
  return { kty: 'EC', crv: 'P-256', x: v.x, y: v.y };
}

export function nodeGrantCanonical(g) {
  return `space-node-grant|${JSON.stringify([g.space_id, g.node_id, g.founder_id, g.issued_at, g.active, g.node_key_jwk.x, g.node_key_jwk.y])}`;
}

function grantShapeOk(x, spaceId) {
  return !!x && typeof x === 'object' && x.v === 1 && x.space_id === spaceId && isNodeId(x.node_id)
    && typeof x.active === 'boolean' && typeof x.issued_at === 'number' && Number.isFinite(x.issued_at)
    && !!publicNodeKey(x.node_key_jwk);
}

export async function verifyNodeGrant(g, expected) {
  if (!expected.spaceId || !expected.founderId || !grantShapeOk(g, expected.spaceId)) return false;
  if (g.founder_id !== expected.founderId) return false;
  const key = publicNodeKey(g.node_key_jwk);
  if (JSON.stringify(key) !== JSON.stringify(g.node_key_jwk)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (g.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: nodeGrantCanonical(g),
    accountSignature: g.account_signature,
  });
}

export async function verifyIncomingNodeGrants(lineage, args) {
  if (!args.founderId || !Array.isArray(args.incoming)) return [];
  const floor = new Map();
  if (Array.isArray(args.local)) {
    for (const g of args.local) {
      if (grantShapeOk(g, args.spaceId)) floor.set(g.node_id, Math.max(floor.get(g.node_id) ?? -Infinity, g.issued_at));
    }
  }
  const candidates = new Map();
  for (const g of args.incoming.slice(0, MAX_NODE_GRANTS * 2)) {
    if (!grantShapeOk(g, args.spaceId)) continue;
    const f = floor.get(g.node_id);
    if (f !== undefined && g.issued_at <= f) continue;
    const prev = candidates.get(g.node_id);
    if (!prev || g.issued_at > prev.issued_at) candidates.set(g.node_id, g);
  }
  const out = [];
  for (const g of [...candidates.values()].sort((a, b) => b.issued_at - a.issued_at).slice(0, MAX_NODE_GRANTS)) {
    if (await signedWithRetiredKey(lineage, g)) continue;
    if (await verifyNodeGrant(g, { spaceId: args.spaceId, founderId: args.founderId, now: args.now })) out.push(g);
  }
  return out;
}
