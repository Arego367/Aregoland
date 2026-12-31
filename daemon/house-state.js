// 3510cu — THE NODE HOLDS THE HOUSE STATE (card 6.73).
//
// The device acting for the founder sends the node the full house sync over
// its Olm line (src/app/lib/node-house-state.ts, kind `house_state`). The node
// takes it as a member device takes a house sync — the receive order of
// src/app/hooks/use-inbox-listener.ts, on the verification core of 3510ct
// (house-keys.js, house-records.js):
//
//   1. admission: the founder is the one the node knows — before its first
//      state, the founder the server names for the house (`node_auth_ok`
//      `founder_id`), and that state must carry this node's own active grant,
//      for this node's key, signed by that founder; later, the founder of the
//      kept state;
//   2. founder resolution along a verified hand-over (+ the server's approval)
//      and its chain (`resolveIncomingFounderId`); a state naming a founder the
//      node cannot follow is refused;
//   3. only from the founder's side: the sender (proven by the server and the
//      Olm session) is the founder device or a device its verified device list
//      names — a member's own state is no state of the house;
//   4. delegations, device proofs (+ the successions they carry, absorbed into
//      the node's lineage), the role matrix, role grants (founder-only roles),
//      AL-ID, FSK, folder policies, node grants — each verified, each refusing
//      a NEW record on a retired key;
//   5. the roster merge (`mergeSpaceRoster`: union, newest entry by
//      `updatedAt`, tombstones against `joinedAt`, the founder guarded) and the
//      roles set from verified grants only (`applyRosterRoles`); the founder's
//      own further devices are no member entries (`dropFounderSiblingEntries`);
//   6. the house's own content (name, description, channels, rooms …) from a
//      state whose house version is not older than the kept one.
//
// KEPT SEALED: one row, AES-GCM under a key derived from the node's private key
// (HKDF-SHA-256, an info of its own). Removal (Aras 3510bf): the lineage goes
// with the node's other keys (revocation.js), and with the node key the seal
// key — the row stays (content is never deleted unasked), unreadable.
//
// This is the readable house that 3510ap (the node keeps the membership) and
// 3510ca (the node keeps the house lists) build on: `current()`.

import {
  computeBestMemberDevices,
} from './house-keys.js';
import { memberOlmKeys } from './member-bundle.js';
import {
  appendFounderTransferChain,
  computeBestGrants,
  founderOnlyRoleNames,
  isNodeId,
  mergeRoleDelegations,
  resolveIncomingFounderId,
  resolveIncomingRoleMatrix,
  resolveIncomingSpaceAlIdGrant,
  resolveIncomingSpaceFskGrant,
  verifyIncomingFolderSharePolicies,
  verifyIncomingNodeGrants,
  FOUNDER_TRANSFER_APPROVAL_KEYS,
  MAX_NODE_GRANTS,
  MAX_SIGNED_FOLDER_POLICIES,
} from './house-records.js';

const { subtle } = globalThis.crypto;
const INFO = 'aregoland/node/house-state/v1';
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
/** A house state larger than this is not taken (the server's own cap is 1 MiB). */
export const MAX_MEMBERS = 5000;
const MAX_ID = 200;
const MAX_NAME = 200;
const MAX_ROLES = 32;
/** Bundles of a member's other devices (the app's MAX_DEVICE_BUNDLES). */
const MAX_DEVICE_BUNDLES = 16;

async function sealKeyFor(privateKeyJwk, nodeId) {
  const d = Buffer.from(String(privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${INFO}|${nodeId}`) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID;
const stamp = (v) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : 0;
};
const maxIso = (a, b) => (stamp(a) >= stamp(b) ? (a || b) : b);

/** A member entry as the node keeps it — only the fields it reads, shapes checked. */
function cleanMember(m, now) {
  if (!m || typeof m !== 'object' || !isId(m.deviceId)) return null;
  const clampIso = (v) => {
    const t = stamp(v);
    if (!t) return undefined;
    return t > now + FUTURE_TOLERANCE_MS ? new Date(now).toISOString() : v;
  };
  const out = { deviceId: m.deviceId };
  if (typeof m.displayName === 'string') out.displayName = m.displayName.slice(0, MAX_NAME);
  const roles = Array.isArray(m.roles) ? m.roles.filter((r) => typeof r === 'string' && r && r.length <= MAX_NAME).slice(0, MAX_ROLES) : [];
  out.roles = roles.length ? roles : (typeof m.role === 'string' && m.role ? [m.role.slice(0, MAX_NAME)] : []);
  for (const k of ['joinedAt', 'updatedAt', 'alIdAt', 'displayNameAt']) {
    const v = clampIso(m[k]);
    if (v) out[k] = v;
  }
  if (typeof m.alId === 'string' && m.alId.length <= 64) out.alId = m.alId;
  if (m.roleGrant && typeof m.roleGrant === 'object') out.roleGrant = m.roleGrant;
  if (m.memberDevices && typeof m.memberDevices === 'object') out.memberDevices = m.memberDevices;
  return out;
}

function cleanTombstones(list, now) {
  const by = new Map();
  for (const t of Array.isArray(list) ? list.slice(0, MAX_MEMBERS) : []) {
    if (!t || !isId(t.deviceId)) continue;
    const at = stamp(t.removedAt);
    if (!at || at > now + FUTURE_TOLERANCE_MS) continue;
    const prev = by.get(t.deviceId);
    if (!prev || at > stamp(prev.removedAt)) by.set(t.deviceId, { deviceId: t.deviceId, removedAt: t.removedAt });
  }
  return [...by.values()];
}

const deviceIdsOf = (m) => [m.deviceId, ...(m.memberDevices?.devices ?? []).map((d) => d?.deviceId).filter(isId)];
const houseIds = (state) => new Set((state.members ?? []).flatMap(deviceIdsOf));

/** `mergeSpaceRoster` for a state that speaks tombstones (every current app sends them). */
export function mergeRoster(local, incoming, founderId, now) {
  const guarded = new Set([founderId].filter(Boolean));
  for (const m of local.members ?? []) if (deviceIdsOf(m).some((id) => guarded.has(id))) for (const id of deviceIdsOf(m)) guarded.add(id);
  const localRemoved = cleanTombstones(local.removedMembers, now).filter((t) => !guarded.has(t.deviceId));
  const inc = (incoming.members ?? []).slice(0, MAX_MEMBERS).map((m) => cleanMember(m, now)).filter(Boolean);
  // An empty roster says nothing — nor do its tombstones.
  if (!inc.length) return { members: local.members ?? [], removedMembers: localRemoved };
  const removed = cleanTombstones([...localRemoved, ...cleanTombstones(incoming.removedMembers, now)], now)
    .filter((t) => !guarded.has(t.deviceId));
  const byId = new Map((local.members ?? []).map((m) => [m.deviceId, m]));
  for (const m of inc) {
    const l = byId.get(m.deviceId);
    if (!l) { byId.set(m.deviceId, m); continue; }
    const joinedAt = maxIso(l.joinedAt, m.joinedAt);
    const alId = stamp(m.alIdAt) > stamp(l.alIdAt) ? { alId: m.alId, alIdAt: m.alIdAt } : (l.alId ? { alId: l.alId, alIdAt: l.alIdAt } : {});
    if (stamp(m.updatedAt) >= stamp(l.updatedAt)) {
      // The kept device proof stays: only a verified one replaces it (below).
      byId.set(m.deviceId, { ...m, ...(joinedAt ? { joinedAt } : {}), ...alId, ...(l.memberDevices ? { memberDevices: l.memberDevices } : { memberDevices: undefined }) });
    } else {
      byId.set(m.deviceId, { ...l, ...(joinedAt ? { joinedAt } : {}), ...alId });
    }
  }
  const tomb = new Map(removed.map((t) => [t.deviceId, t]));
  const members = [];
  for (const m of byId.values()) {
    const t = tomb.get(m.deviceId);
    if (t && stamp(t.removedAt) >= stamp(m.joinedAt)) continue;
    if (t) tomb.delete(m.deviceId);
    members.push(m);
  }
  return { members, removedMembers: [...tomb.values()] };
}

/** `applyRosterRoles` + verified device lists + `dropFounderSiblingEntries`. */
export function applyRoles(members, { founderId, oldFounderId, formerFounderIds, bestGrants, bestDevices, localById, removedIds }) {
  const between = new Set(formerFounderIds ?? []);
  const founderDevices = new Set((bestDevices.get(founderId)?.devices ?? []).map((d) => d?.deviceId).filter(isId));
  const out = [];
  for (const m0 of members) {
    if (m0.deviceId !== founderId && founderDevices.has(m0.deviceId)) continue;
    const proof = bestDevices.get(m0.deviceId);
    const m = { ...m0 };
    if (proof) {
      m.memberDevices = { ...proof, devices: (proof.devices ?? []).filter((d) => !removedIds.has(d?.deviceId)) };
    } else delete m.memberDevices;
    delete m.roleGrant;
    if (m.deviceId === founderId) m.roles = ['founder'];
    else if ((oldFounderId && m.deviceId === oldFounderId) || (between.has(m.deviceId) && !bestGrants.has(m.deviceId))) m.roles = ['admin'];
    else {
      const grant = bestGrants.get(m.deviceId);
      if (grant) {
        const roles = grant.roles.filter((r) => typeof r === 'string' && r && r !== 'founder').slice(0, MAX_ROLES);
        m.roles = roles.length ? roles : ['guest'];
        m.roleGrant = grant;
      } else {
        const kept = (localById.get(m.deviceId)?.roles ?? []).filter((r) => r !== 'founder');
        m.roles = kept.length ? kept : ['guest'];
      }
    }
    out.push(m);
  }
  return out;
}

function combineByIssued(local, incoming, keyOf, cap) {
  const by = new Map();
  for (const r of [...(local ?? []), ...(incoming ?? [])]) {
    const k = keyOf(r);
    const prev = by.get(k);
    if (!prev || r.issued_at > prev.issued_at) by.set(k, r);
  }
  return [...by.values()].sort((a, b) => b.issued_at - a.issued_at).slice(0, cap);
}

const CONTENT_FIELDS = ['name', 'description', 'template', 'color', 'channels', 'rooms', 'visibility'];

export async function createHouseState({ db, identity, nodeId, spaceId, lineage, anchor = () => null, now = () => Date.now(), approvalKeys = FOUNDER_TRANSFER_APPROVAL_KEYS, onTaken = async () => {}, log = () => {} }) {
  const sealKey = await sealKeyFor(identity.privateKeyJwk, nodeId);
  db.exec(`CREATE TABLE IF NOT EXISTS node_house_state (
    space_id   TEXT PRIMARY KEY,
    sealed     TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  const getRow = db.prepare('SELECT sealed FROM node_house_state WHERE space_id = ?');
  const putRow = db.prepare(`INSERT INTO node_house_state (space_id, sealed, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(space_id) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`);

  async function seal(obj) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, sealKey, new TextEncoder().encode(JSON.stringify(obj)));
    return JSON.stringify({ v: 1, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') });
  }
  async function current() {
    const row = getRow.get(spaceId);
    if (!row) return null;
    try {
      const { v, iv, ct } = JSON.parse(row.sealed);
      if (v !== 1) return null;
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(iv, 'base64') }, sealKey, Buffer.from(ct, 'base64'));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return null;
    }
  }

  // One state at a time: each receive reads, checks and writes the whole house.
  let chain = Promise.resolve();
  const serial = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };

  async function take(sender, message) {
    const refuse = (reason) => {
      log(`[haus] Haus-Stand von ${String(sender).slice(0, 8)}… nicht übernommen: ${reason}`);
      return { ok: false, reason };
    };
    const p = message?.state;
    if (message?.spaceId !== spaceId || !p || typeof p !== 'object' || p.space_id !== spaceId) return refuse('wrong_house');
    if (!Array.isArray(p.members) || p.members.length > MAX_MEMBERS) return refuse('roster');
    if (!Array.isArray(p.removedMembers)) return refuse('roster');
    const t = now();
    const local = await current();

    // 1. + 2. admission and the founder.
    const base = local?.founderId || anchor();
    if (!isId(base)) return refuse('no_founder_anchor');
    const fr = await resolveIncomingFounderId({
      spaceId, localFounderId: base, incomingFounderId: p.founderId,
      incomingTransfer: p.founderTransfer, incomingChain: p.founderTransferChain,
      localTransfer: local?.founderTransfer, localChain: local?.founderTransferChain,
      now: t, approvalKeys,
    });
    const founderId = fr.founderId;
    if (p.founderId !== founderId) return refuse('founder_unknown');

    // 3. only from the founder's side.
    const bestDevices = await computeBestMemberDevices(lineage, spaceId, local?.members, p.members, t, null);
    const founderDevices = (bestDevices.get(founderId)?.devices ?? []).map((d) => d?.deviceId);
    if (sender !== founderId && !founderDevices.includes(sender)) return refuse('not_from_founder');
    // The successions the sender carried now count here (`origin` = the sender).
    for (const m of p.members) {
      const succ = m?.memberDevices?.accountKeyLineage;
      if (Array.isArray(succ) && succ.length) await lineage.absorb(succ, sender);
    }

    // 4. the signed records.
    const roleDelegations = await mergeRoleDelegations(lineage, spaceId, founderId, local?.roleDelegations, p.roleDelegations);
    const matrix = await resolveIncomingRoleMatrix(lineage, {
      spaceId, founderId, localCustomRoles: local?.customRoles, localGrant: local?.roleMatrix,
      incomingCustomRoles: p.customRoles, incomingGrant: p.roleMatrix, knownDelegations: roleDelegations, now: t,
    });
    const founderOnly = [...new Set([
      ...founderOnlyRoleNames({ founderId, customRoles: local?.customRoles, roleMatrix: local?.roleMatrix }),
      ...founderOnlyRoleNames({ founderId, customRoles: matrix.customRoles, roleMatrix: matrix.roleMatrix }),
    ])];
    const bestGrants = await computeBestGrants(lineage, spaceId, founderId, local?.members, p.members, roleDelegations, t, founderOnly);
    const alId = await resolveIncomingSpaceAlIdGrant(lineage, { spaceId, founderId, localGrant: local?.alIdGrant, incomingGrant: p.alIdGrant, now: t });
    const fsk = await resolveIncomingSpaceFskGrant(lineage, { spaceId, founderId, localGrant: local?.fskGrant, incomingGrant: p.fskGrant, now: t });
    const sameFounder = local?.founderId === founderId;
    const policies = combineByIssued(
      sameFounder ? local?.folderSharePolicies : [],
      await verifyIncomingFolderSharePolicies(lineage, { spaceId, founderId, local: sameFounder ? local?.folderSharePolicies : [], incoming: p.folderSharePolicies, now: t }),
      (x) => x.folder_id, MAX_SIGNED_FOLDER_POLICIES,
    );
    const nodeGrants = combineByIssued(
      sameFounder ? local?.nodeGrants : [],
      await verifyIncomingNodeGrants(lineage, { spaceId, founderId, local: sameFounder ? local?.nodeGrants : [], incoming: p.nodeGrants, now: t }),
      (x) => x.node_id, MAX_NODE_GRANTS,
    );
    if (!local) {
      // The first state must name this very node, for its key, as granted.
      const own = nodeGrants.find((g) => g.node_id === nodeId);
      if (!isNodeId(nodeId) || !own?.active || own.node_key_jwk.x !== identity.publicKeyJwk.x || own.node_key_jwk.y !== identity.publicKeyJwk.y) {
        return refuse('no_own_grant');
      }
    }

    // 5. roster and roles.
    const roster = mergeRoster(local ?? {}, p, founderId, t);
    const members = applyRoles(roster.members, {
      founderId,
      oldFounderId: fr.changed && local ? fr.oldFounderId : undefined,
      formerFounderIds: fr.changed ? fr.formerFounderIds : undefined,
      bestGrants, bestDevices,
      localById: new Map((local?.members ?? []).map((m) => [m.deviceId, m])),
      removedIds: new Set(roster.removedMembers.map((x) => x.deviceId)),
    });

    // 3510cy: the Olm keys of every device the roster and its verified device
    // lists name, from the bundles in the state, each checked as the app checks
    // it (`computeBestMemberBundles` / `computeBestDeviceBundles`: the device id
    // self-certifies, both signatures hold) — the node writes to them.
    const olmKeys = {};
    const incomingById = new Map(p.members.map((m) => [m?.deviceId, m]));
    for (const m of members) {
      const ids = [m.deviceId, ...((m.memberDevices?.devices ?? []).map((d) => d?.deviceId).filter(isId))].slice(0, 1 + MAX_DEVICE_BUNDLES);
      const inc = incomingById.get(m.deviceId);
      for (const id of ids) {
        const offer = id === m.deviceId ? inc?.signalBundle : inc?.deviceBundles?.[id];
        const keys = offer && typeof offer === 'object' ? await memberOlmKeys(id, offer.publicKeyJwk, offer.bundle) : null;
        const kept = keys ?? local?.olmKeys?.[id] ?? null;
        if (kept) olmKeys[id] = kept;
      }
    }

    // 6. the house's own content, from a state not older than the kept one.
    const version = Number.isFinite(p.versionMeta?.version) ? p.versionMeta.version : 0;
    const takeContent = !local || version >= (local.version ?? 0);
    const content = {};
    for (const k of CONTENT_FIELDS) {
      const v = takeContent ? p[k] : local?.content?.[k];
      if (v !== undefined) content[k] = v;
    }

    // 3510do: who the node took in itself (a founder's invite, node-admission.js)
    // stays in the view it composes from until a founder state carries them —
    // a founder device that has not heard of them yet would drop them there.
    const keptIds = new Set(members.map((m) => m.deviceId));
    const admitted = (local?.admitted ?? []).filter((a) => keptIds.has(a.deviceId) && !p.members.some((m) => m?.deviceId === a.deviceId));
    const view = takeContent ? p : (local?.view ?? p);
    // 6178: whose copy the view is — the founder it was taken from. A child's
    // data in it (care times, reward ledger) is what THAT founder may hold; a
    // founder who changed since (transfer, succession) is not given it from
    // here until his own side sends the house. An old row without it: nobody.
    const viewFounderId = takeContent || !local?.view ? founderId : local?.viewFounderId;
    const transfers = fr.changed && Array.isArray(fr.transfers) ? fr.transfers : [];
    const next = {
      v: 1,
      spaceId,
      founderId,
      founderTransfer: transfers.length ? transfers[transfers.length - 1] : local?.founderTransfer,
      founderTransferChain: transfers.length ? appendFounderTransferChain(local?.founderTransferChain ?? [], transfers, spaceId) : local?.founderTransferChain,
      members,
      removedMembers: roster.removedMembers,
      roleDelegations,
      customRoles: matrix.customRoles,
      ...(matrix.roleMatrix ? { roleMatrix: matrix.roleMatrix } : {}),
      ...(alId.alIdGrant ? { alIdGrant: alId.alIdGrant } : {}),
      ...(fsk.fskGrant ? { fskGrant: fsk.fskGrant } : {}),
      folderSharePolicies: policies,
      nodeGrants,
      olmKeys,
      content,
      // 3510dl: the founder's view of the house as it came (every field of the
      // house sync) — what the node composes a member's view from
      // (house-view.js). Its founder records are the checked ones above.
      view: admitted.length ? { ...view, members: [...(view.members ?? []).filter((m) => !admitted.some((a) => a.deviceId === m?.deviceId)), ...admitted] } : view,
      ...(viewFounderId ? { viewFounderId } : {}),
      ...(admitted.length ? { admitted } : {}),
      version: takeContent ? version : (local?.version ?? 0),
      takenAt: t,
      from: sender,
    };
    putRow.run(spaceId, await seal(next), t);
    log(`[haus] Haus-Stand übernommen: ${members.length} Mitglieder${fr.changed && local ? ', Gründer gewechselt' : ''}`);
    // 3510cq: what hangs on the house state (a held MLS Welcome, the grant's end).
    try { await onTaken(next); } catch (err) { log(`[haus] Folge des Haus-Stands: ${err.message}`); }
    return { ok: true, founderId, members: members.length };
  }

  // 3510do: the node's own changes to the house — a member it took in on a
  // founder's invite, and that member's own name (node-admission.js).
  async function put(next) {
    putRow.run(spaceId, await seal(next), now());
    try { await onTaken(next); } catch (err) { log(`[haus] Folge des Haus-Stands: ${err.message}`); }
  }
  function withEntry(state, entry) {
    const others = (list) => (list ?? []).filter((m) => m?.deviceId !== entry.deviceId);
    const kept = (state.members ?? []).find((m) => m.deviceId === entry.deviceId);
    return {
      ...state,
      members: [...others(state.members), { ...(kept ?? {}), ...entry, roles: kept?.roles ?? ['guest'] }],
      admitted: [...others(state.admitted), entry],
      view: { ...state.view, members: [...others(state.view?.members), entry] },
    };
  }

  return {
    /** Olm kind `house_state` from `sender` (the server-proven device). */
    receive({ sender, message }) {
      return serial(() => take(String(sender ?? ''), message).catch((err) => {
        log(`[haus] Haus-Stand nicht geprüft: ${err.message}`);
        return { ok: false, reason: 'error' };
      }));
    },
    /** The house as the node holds it — null before the first state, or when the seal key is gone. */
    current,
    /**
     * 3510do: put a member the node took in on the roster — a guest, no name
     * yet (3510eo: or the one it sealed for the node), with the Olm keys of its checked bundle. False when the node holds
     * no house or the device is in it already.
     */
    admit({ deviceId, signalBundle, olmKeys, displayName = '', alId = '', by = 'invite' }) {
      return serial(async () => {
        const local = await current();
        if (!local || !isId(deviceId) || houseIds(local).has(deviceId)) return false;
        const at = new Date(now()).toISOString();
        // 3510eo: an admin's decision carries the name the asker sealed for the node.
        const name = typeof displayName === 'string' ? displayName.slice(0, MAX_NAME) : '';
        // 3510gy: a name carries its stamp — every app takes a stamped name over an older one (pickMemberName).
        const entry = { deviceId, displayName: name, ...(name ? { displayNameAt: at } : {}), role: 'guest', roles: ['guest'], joinedAt: at, updatedAt: at,
          ...(typeof alId === 'string' && alId ? { alId, alIdAt: at } : {}), ...(signalBundle ? { signalBundle } : {}) };
        const next = withEntry(local, entry);
        next.removedMembers = (local.removedMembers ?? []).filter((t) => t.deviceId !== deviceId);
        next.view = { ...next.view, removedMembers: (local.view?.removedMembers ?? []).filter((t) => t?.deviceId !== deviceId) };
        next.olmKeys = { ...(local.olmKeys ?? {}), ...(olmKeys ? { [deviceId]: olmKeys } : {}) };
        await put(next);
        // 3510hb: who let it in — an admin's „Annehmen" (the node's open list) or the founder's invite code.
        log(`[haus] ${deviceId.slice(0, 8)}… aufgenommen (${by === 'admin' ? 'von einem Admin angenommen' : 'Einladung des Gründers'}, ${name ? 'mit Namen' : 'ohne Namen'})`);
        return true;
      });
    },
    /**
     * 5530jo: a member's signed device list from the member's own line. Until
     * here it came only with the founder's state, so a device linked while no
     * founder device was on stood outside the house. It is checked as one in
     * that state is (`computeBestMemberDevices`: the member's id is the anchor,
     * the newest valid one counts); a device the house let go stays out. Only
     * for the member's own entry. True when it changed.
     */
    takeDevices(sender, proof) {
      return serial(async () => {
        const hex = (id) => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
        const local = await current();
        const m = (local?.members ?? []).find((x) => deviceIdsOf(x).some((id) => hex(id) === hex(sender)));
        if (!m || !proof || typeof proof !== 'object' || !(stamp(proof.issuedAt) > stamp(m.memberDevices?.issuedAt))) return false;
        const best = (await computeBestMemberDevices(lineage, spaceId, [m], [{ deviceId: m.deviceId, memberDevices: proof }], now(), m.deviceId)).get(m.deviceId);
        if (best !== proof) {
          log(`[haus] Geräte-Liste von ${m.deviceId.slice(0, 8)}… nicht übernommen: nicht gültig`);
          return false;
        }
        const gone = new Set((local.removedMembers ?? []).map((t) => hex(t.deviceId)));
        const memberDevices = { ...proof, devices: proof.devices.filter((d) => !gone.has(hex(d.deviceId))) };
        const withList = (list, value) => (list ?? []).map((x) => (x?.deviceId === m.deviceId ? { ...x, memberDevices: value } : x));
        await put({ ...local, members: withList(local.members, memberDevices), view: { ...local.view, members: withList(local.view?.members, proof) } });
        log(`[haus] Geräte-Liste von ${m.deviceId.slice(0, 8)}… übernommen: ${memberDevices.devices.length} weitere`);
        return true;
      });
    },
    /**
     * 3510do: the name (and AL-ID) a member the node took in sends for itself —
     * what it sealed into its request for the founder. Only for such a member,
     * once, and no name where the house asks for none. True when it changed.
     */
    nameAdmitted(deviceId, { displayName, alId }) {
      return serial(async () => {
        const local = await current();
        const a = (local?.admitted ?? []).find((x) => x.deviceId === deviceId);
        if (!a) return false;
        const name = local.view?.joinIdentityRequirement === 'none' || a.displayName ? '' : String(displayName ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME);
        const id = !a.alId && typeof alId === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(alId) ? alId : '';
        if (!name && !id) {
          log(`[haus] Name von ${String(deviceId).slice(0, 8)}… nicht übernommen (${a.displayName ? 'hat schon einen' : local.view?.joinIdentityRequirement === 'none' ? 'Haus fragt nach keinem' : 'leer'})`);
          return false;
        }
        const at = new Date(now()).toISOString();
        await put(withEntry(local, { ...a, ...(name ? { displayName: name, displayNameAt: at } : {}), ...(id ? { alId: id, alIdAt: at } : {}), updatedAt: at }));
        log(`[haus] Name von ${String(deviceId).slice(0, 8)}… übernommen (${[name ? 'Name' : '', id ? 'AL-ID' : ''].filter(Boolean).join(' + ')})`);
        return true;
      });
    },
  };
}
