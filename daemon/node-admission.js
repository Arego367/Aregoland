// 3510do — THE NODE CARRIES OUT A FOUNDER'S INVITE (card 6.73; Aras F6/F7,
// CEO 3510ei B: the code is the decision).
//
// Someone who joins with a live guest code the house's founder device laid
// asked the founder — with no founder device online the request waited. Now
// the server hands such a request to the house's node holding the house grant
// (`node_join_request`, signaling-server/server.js `inviteJoinForNode`: a
// founder device's guest code, not the guardian path, no founder device on —
// every other request waits for the founder as before). The node never
// decides; it checks and carries out:
//
//  * the request is addressed to the founder's side of the house state it
//    holds; the code's issuer is that side, an admin or a holder of a role
//    with `inviteMembers` (such a code names the founder as addressee since
//    3510en — roles from founder-signed grants, `mayInvite`); the asker is not in the house yet; the asker's bundle self-certifies
//    for its id and both signatures hold (`memberOlmKeys`) — without it the node
//    could not write to the newcomer, and the request waits for the founder;
//  * it answers the request for the founder on its line (`node_join_respond`);
//    the server runs the answer as the founder's (ban, level, guardian of now)
//    and says whether it took it (`node_join_respond_result`) — only then:
//  * the newcomer goes on the node's roster as a guest without a name
//    (house-state.js `admit`) and every device of the house gets its view
//    (house-sync.js `sendToAll`): members see the newcomer, the founder's
//    devices take it in, the newcomer's app gets the house (its first sync,
//    admitted through the node's grant the answer carried, src/app/lib/node-join.ts).
//  * the newcomer then sends, over the node's Olm line, the name and AL-ID it
//    sealed into its request for the founder (kind `join_name`) — taken once,
//    only from that device, none where the house asks for no name.
//
// 3510eo (CEO 3510ei A): a request WITHOUT a live code reaches the node too
// (`invite: false`), with the copy the asker sealed for this node (name, AL-ID,
// `node_sealed`). The node does not decide it: it shows the open requests to
// the house's admins and holders of `inviteMembers` over its Olm line (kind
// `join_requests`, the whole list each time; a plain member never gets one,
// nor the name in it). Such a device's „Annehmen"/„Ablehnen" comes back over
// the line (kind `join_decision`), the node checks the sender's role in its
// house state and answers for the founder naming the admin (`decided_by`); on
// the server's yes the newcomer goes in with the name it sealed.
//
// A role above guest (an „Einladen als: Admin" code) needs the founder's
// signed role grant and stays with the founder; so does a code of the
// founder's second device (the newcomer anchors the house's founder on the
// device it asked) and one whose issuer may not invite (any more).

import { memberOlmKeys } from './member-bundle.js';
import { openSealed } from './wishes-crypto.js';
import { founderSideOf } from './node-mls.js';
import { houseDevicesOf } from './node-member-line.js';
import { findSpaceMember, memberRoleList } from './house-view.js';

/**
 * May `issuerId` invite into the house — the founder's side, an admin, or a
 * holder of a role with `inviteMembers` (the app's `memberGrantsPerm`), its
 * roles from founder-signed grants and the custom roles from the signed matrix?
 */
export function mayInvite(state, issuerId) {
  if (!issuerId) return false;
  if (founderSideOf(state).includes(issuerId)) return true;
  const m = findSpaceMember(state.members ?? [], issuerId);
  if (!m) return false;
  const roles = memberRoleList(m);
  if (roles.includes('admin')) return true;
  const custom = Array.isArray(state.customRoles) ? state.customRoles : [];
  return roles.some((r) => custom.find((cr) => cr?.name === r)?.permissions?.inviteMembers === true);
}

export const ANSWER_WAIT_MS = 60_000;
const MAX_PENDING = 64;
const MAX_OPEN = 50;

export function createNodeAdmission({ houseState, houseSync, send, identity = null, nodeId = '', memberLine = null, now = () => Date.now(), log = () => {} }) {
  const pending = new Map(); // user id → { offer, keys, at, name?, alId?, action }
  const open = new Map(); // 3510eo: user id → { offer, keys, displayName, nameKind, alId, at } — waits for an admin

  /** 3510eo: the devices that decide — admins and holders of `inviteMembers`, not the founder's side (its devices are away, or the request would not be here). */
  function decidersOf(state) {
    const side = new Set(founderSideOf(state));
    return [...houseDevicesOf(state)].filter((id) => !side.has(id) && mayInvite(state, id));
  }
  const openList = () => [...open.entries()].map(([userId, o]) => ({
    user_id: userId, ...(o.displayName ? { user_name: o.displayName, name_kind: o.nameKind } : {}), ...(o.alId ? { al_id: o.alId } : {}), at: o.at,
  }));
  /** 3510eo: every decider gets the whole open list (also an empty one — it clears theirs). */
  async function pushOpen() {
    const state = await houseState.current();
    if (!state || !memberLine) return 0;
    const requests = openList();
    let n = 0;
    for (const d of decidersOf(state)) if ((await memberLine.sendTo(d, { kind: 'join_requests', requests })).sent) n++;
    return n;
  }
  async function checkedBundle(userId, frame) {
    const offer = frame.user_bundle && typeof frame.user_bundle === 'object' ? frame.user_bundle : null;
    const keys = offer ? await memberOlmKeys(userId, offer.publicKeyJwk, offer.bundle) : null;
    return keys ? { offer: { publicKeyJwk: offer.publicKeyJwk, bundle: offer.bundle }, keys } : null;
  }
  function respond(state, userId, held, extra = {}) {
    if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
    pending.set(userId, held);
    if (send({ type: 'node_join_respond', space_id: state.spaceId, user_id: userId, ...extra })) return true;
    pending.delete(userId);
    return false;
  }

  return {
    /** The server's `node_join_request`. Returns why it did or did not answer. */
    async receive(frame) {
      const userId = typeof frame?.user_id === 'string' ? frame.user_id : '';
      if (!userId || userId.length > 200) return 'bad_request';
      const state = await houseState.current();
      if (!state || frame.space_id !== state.spaceId) return 'wrong_house';
      if (!founderSideOf(state).includes(frame.gruender_id)) return 'not_to_founder';
      const invite = frame.invite !== false;
      if (invite && !mayInvite(state, typeof frame.issuer_id === 'string' && frame.issuer_id ? frame.issuer_id : frame.gruender_id)) return 'issuer_not_admin';
      if (houseDevicesOf(state).has(userId)) return 'already_member';
      const t = now();
      const held = pending.get(userId);
      if (held && t - held.at < ANSWER_WAIT_MS) return 'answering';
      const bundle = await checkedBundle(userId, frame);
      if (!bundle) {
        log(`[haus] Beitritt von ${userId.slice(0, 8)}… ohne gültiges Bündel — wartet auf den Gründer`);
        return 'no_bundle';
      }
      if (!invite) {
        // 3510eo: the name and AL-ID the asker sealed for this node — nobody else reads them.
        const sealed = identity && typeof frame.node_sealed === 'string' ? await openSealed(identity.privateKeyJwk, nodeId, frame.node_sealed) : null;
        const nameKind = sealed?.name_kind === 'fullName' ? 'fullName' : 'displayName';
        const displayName = state.view?.joinIdentityRequirement === 'none' || typeof sealed?.displayName !== 'string' ? ''
          : sealed.displayName.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
        const alId = typeof sealed?.al_id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(sealed.al_id) ? sealed.al_id : '';
        if (!open.has(userId) && open.size >= MAX_OPEN) open.delete(open.keys().next().value);
        open.set(userId, { ...bundle, displayName, nameKind, alId, at: new Date(t).toISOString() });
        const shown = await pushOpen();
        // 3510gy: whether a name came along says where a missing one was lost.
        const nameNote = displayName ? 'mit Namen' : !frame.node_sealed ? 'ohne Namen: keine Kopie für den Knoten' : !sealed ? 'ohne Namen: Kopie nicht zu öffnen' : 'ohne Namen';
        log(`[haus] Beitrittsanfrage von ${userId.slice(0, 8)}… wartet auf die Admins (${shown} gerade da, ${nameNote})`);
        return 'shown_to_admins';
      }
      return respond(state, userId, { ...bundle, at: t, action: 'approve' }) ? 'answered' : 'no_line';
    },

    /**
     * 3510gg: a device asked the node for the house (`node_sync_request`) —
     * one that may decide gets the open requests along. The push at the
     * moment of the request reached only deciders online then; the relay
     * keeps nothing, so one who opened the house later saw none.
     */
    async showOpenTo(deviceId) {
      if (!open.size || !memberLine) return false;
      const state = await houseState.current();
      if (!state || !decidersOf(state).includes(String(deviceId ?? ''))) return false;
      return (await memberLine.sendTo(String(deviceId), { kind: 'join_requests', requests: openList() })).sent === true;
    },

    /** 3510eo: Olm kind `join_decision` from a device of the house — only one that may admit. */
    async receiveDecision({ sender, message }) {
      const decider = String(sender ?? '');
      const userId = typeof message?.user_id === 'string' ? message.user_id : '';
      const action = message?.action === 'reject' ? 'reject' : message?.action === 'approve' ? 'approve' : '';
      const state = await houseState.current();
      if (!state || !action || !open.has(userId)) return 'not_open';
      if (!decidersOf(state).includes(decider)) {
        log(`[haus] Entscheidung über einen Beitritt von ${decider.slice(0, 8)}… ohne das Recht — verworfen`);
        return 'not_allowed';
      }
      const o = open.get(userId);
      return respond(state, userId, { ...o, at: now(), action }, { action, decided_by: decider }) ? 'answered' : 'no_line';
    },

    /** The server's `node_join_respond_result`: only a taken answer puts the newcomer in. */
    async onResult(frame) {
      const userId = typeof frame?.user_id === 'string' ? frame.user_id : '';
      const held = pending.get(userId);
      if (!held) return false;
      pending.delete(userId);
      if (frame.ok !== true) {
        log(`[haus] Beitritt von ${userId.slice(0, 8)}… nicht ausgeführt: ${String(frame.error ?? 'abgelehnt').slice(0, 40)}`);
        // An answer the server no longer takes (already answered, gone) leaves the list.
        if (frame.error === 'not_for_node' && open.delete(userId)) await pushOpen();
        return false;
      }
      const wasOpen = open.delete(userId);
      if (held.action === 'reject') {
        if (wasOpen) await pushOpen();
        return true;
      }
      if (!(await houseState.admit({ deviceId: userId, signalBundle: held.offer, olmKeys: held.keys, displayName: held.displayName, alId: held.alId, by: wasOpen ? 'admin' : 'invite' }))) return false;
      await houseSync?.sendToAll();
      if (wasOpen) await pushOpen();
      return true;
    },

    /** Olm kind `join_name` from a member the node took in. */
    async receiveName({ sender, message }) {
      const changed = await houseState.nameAdmitted(String(sender ?? ''), {
        displayName: typeof message?.displayName === 'string' ? message.displayName : '',
        alId: typeof message?.alId === 'string' ? message.alId : '',
      });
      if (changed) await houseSync?.sendToAll();
      return changed;
    },

    /** 3510eo: the requests waiting for an admin (for the status and the smoke test). */
    openRequests: () => [...open.keys()],
  };
}
