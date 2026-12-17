// 3510dn — THE NODE SENDS MEMBERS THE HOUSE (card 6.73).
//
// With no founder device online, a member's `/space-sync-request` reached
// nobody — the member waited until the founder came back. Now the server hands
// it to the house's node with the house grant (`node_sync_request`), and the
// node answers with that member's view of the house (house-view.js, the app's
// recipient filters) over its Olm line (node-member-line.js, kind
// `house_sync`); the member's app takes it like a sync from the founder's side
// (src/app/lib/space-sync-admission.ts `house-node`, 3510dm).
//
// `sendToAll` hands every device of the house its view — for a change the
// node itself makes to the house (an admission it executes, 3510do).
//
// Only to devices of the house the node holds (memberLine refuses others);
// nothing to a member whose view is empty.
//
// 3510gm: `answerProbe` — a device of the house opening it says its version
// on the house's meta line (`space-version-probe`, then perhaps
// `space-version-sync-request`; the app's SpacesScreen). The founder's device
// answers such a probe when it is there; with nobody else on the line the
// node answers it: when it holds a newer version than the prober, or the
// prober is a founder device while the node holds members it took in itself
// (3510do — their founder has not heard of them, the versions are equal).
// At most once per device in PROBE_ANSWER_GAP_MS. Before, the node only
// answered `node_sync_request`, which a member sends rarely, and a member
// opening the house after a change it missed kept the old state.

import { memberViewOf } from './house-view.js';
import { houseDevicesOf } from './node-member-line.js';
import { founderSideOf } from './node-mls.js';

export const PROBE_ANSWER_GAP_MS = 30_000;
const PROBERS_REMEMBERED = 1000;

export function createHouseSync({ houseState, memberLine, mlsActive = async () => false, afterAnswer = async () => {}, onProbe = async () => {}, now = () => Date.now(), log = () => {} }) {
  const lastProbe = new Map(); // device → when it was last answered
  async function sendView(state, deviceId) {
    const view = memberViewOf(state, deviceId);
    if (!view) return { sent: false, reason: 'no_view' };
    // 6553: a node in the house's MLS group tells a member the house runs on
    // MLS, also when the founder's view it holds predates the switch — the
    // member then offers its KeyPackage (src/app/lib/node-mls.ts). Only a
    // member's view (a guest's carries no `removedMembers`).
    if ('removedMembers' in view && view.encryptionProtocol !== 'mls' && await mlsActive().catch(() => false)) view.encryptionProtocol = 'mls';
    return memberLine.sendTo(deviceId, { kind: 'house_sync', state: view });
  }
  return {
    /** A `node_sync_request` frame of the server: answer the requester. */
    async answer(msg) {
      const requester = typeof msg?.requester_id === 'string' ? msg.requester_id : '';
      if (!requester) return { sent: false, reason: 'no_requester' };
      const state = await houseState.current();
      if (!state) return { sent: false, reason: 'no_house_state' };
      if (msg.space_id !== state.spaceId) return { sent: false, reason: 'wrong_house' };
      const r = await sendView(state, requester);
      if (r.sent) {
        log(`[sync] Haus-Stand an ${requester.slice(0, 8)}… (Anfrage, kein Gründer-Gerät da)`);
        // 3510ef: and what it missed of the house's tasks (node-room-tasks.js).
        try { await afterAnswer(requester); } catch (err) { log(`[sync] Nachreichen: ${err.message}`); }
      }
      return r;
    },
    /** 3510gm: a `space-version-probe` / `space-version-sync-request` on the house's meta line. */
    async answerProbe(msg) {
      const device = typeof msg?.responderId === 'string' ? msg.responderId : typeof msg?.requesterId === 'string' ? msg.requesterId : '';
      const theirs = Number.isSafeInteger(msg?.version) ? msg.version : Number.isSafeInteger(msg?.myVersion) ? msg.myVersion : -1;
      if (!device) return { sent: false, reason: 'no_prober' };
      const state = await houseState.current();
      if (!state || msg.spaceId !== state.spaceId) return { sent: false, reason: 'wrong_house' };
      if (!houseDevicesOf(state).has(device)) return { sent: false, reason: 'not_of_house' };
      // What waits for the prober goes along even when the house is not newer
      // (an admin opening it gets the open join requests, node-admission.js).
      try { await onProbe(device); } catch (err) { log(`[sync] Nachreichen: ${err.message}`); }
      const mine = Number.isSafeInteger(state.version) ? state.version : 0;
      const founderMissesSome = founderSideOf(state).includes(device) && (state.admitted?.length ?? 0) > 0;
      if (!(theirs < mine) && !founderMissesSome) return { sent: false, reason: 'not_newer' };
      const t = now();
      if (t - (lastProbe.get(device) ?? -Infinity) < PROBE_ANSWER_GAP_MS) return { sent: false, reason: 'answered_lately' };
      lastProbe.delete(device); lastProbe.set(device, t);
      if (lastProbe.size > PROBERS_REMEMBERED) lastProbe.delete(lastProbe.keys().next().value);
      const r = await sendView(state, device);
      if (r.sent) {
        log(`[sync] Haus-Stand an ${device.slice(0, 8)}… (beim Öffnen, Stand ${mine})`);
        try { await afterAnswer(device); } catch (err) { log(`[sync] Nachreichen: ${err.message}`); }
      }
      return r;
    },
    /** Every device of the house gets its view (after a change the node made). */
    async sendToAll() {
      const state = await houseState.current();
      if (!state) return 0;
      let n = 0;
      for (const id of houseDevicesOf(state)) if ((await sendView(state, id)).sent) n++;
      log(`[sync] Haus-Stand an ${n} Geräte`);
      return n;
    },
  };
}
