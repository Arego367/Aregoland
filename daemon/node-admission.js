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
// A role above guest (an „Einladen als: Admin" code) needs the founder's
// signed role grant and stays with the founder; so does a code of the
// founder's second device (the newcomer anchors the house's founder on the
// device it asked) and one whose issuer may not invite (any more).

import { memberOlmKeys } from './member-bundle.js';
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

export function createNodeAdmission({ houseState, houseSync, send, now = () => Date.now(), log = () => {} }) {
  const pending = new Map(); // user id → { offer, keys, at }

  return {
    /** The server's `node_join_request`. Returns why it did or did not answer. */
    async receive(frame) {
      const userId = typeof frame?.user_id === 'string' ? frame.user_id : '';
      if (!userId || userId.length > 200) return 'bad_request';
      const state = await houseState.current();
      if (!state || frame.space_id !== state.spaceId) return 'wrong_house';
      if (!founderSideOf(state).includes(frame.gruender_id)) return 'not_to_founder';
      if (!mayInvite(state, typeof frame.issuer_id === 'string' && frame.issuer_id ? frame.issuer_id : frame.gruender_id)) return 'issuer_not_admin';
      if (houseDevicesOf(state).has(userId)) return 'already_member';
      const t = now();
      const held = pending.get(userId);
      if (held && t - held.at < ANSWER_WAIT_MS) return 'answering';
      const offer = frame.user_bundle && typeof frame.user_bundle === 'object' ? frame.user_bundle : null;
      const keys = offer ? await memberOlmKeys(userId, offer.publicKeyJwk, offer.bundle) : null;
      if (!keys) {
        log(`[haus] Beitritt von ${userId.slice(0, 8)}… ohne gültiges Bündel — wartet auf den Gründer`);
        return 'no_bundle';
      }
      if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
      pending.set(userId, { offer: { publicKeyJwk: offer.publicKeyJwk, bundle: offer.bundle }, keys, at: t });
      if (!send({ type: 'node_join_respond', space_id: state.spaceId, user_id: userId })) {
        pending.delete(userId);
        return 'no_line';
      }
      return 'answered';
    },

    /** The server's `node_join_respond_result`: only a taken answer puts the newcomer in. */
    async onResult(frame) {
      const userId = typeof frame?.user_id === 'string' ? frame.user_id : '';
      const held = pending.get(userId);
      if (!held) return false;
      pending.delete(userId);
      if (frame.ok !== true) {
        log(`[haus] Beitritt von ${userId.slice(0, 8)}… nicht ausgeführt: ${String(frame.error ?? 'abgelehnt').slice(0, 40)}`);
        return false;
      }
      if (!(await houseState.admit({ deviceId: userId, signalBundle: held.offer, olmKeys: held.keys }))) return false;
      await houseSync?.sendToAll();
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
  };
}
