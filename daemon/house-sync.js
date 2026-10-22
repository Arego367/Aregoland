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

import { memberViewOf } from './house-view.js';
import { houseDevicesOf } from './node-member-line.js';

export function createHouseSync({ houseState, memberLine, afterAnswer = async () => {}, log = () => {} }) {
  async function sendView(state, deviceId) {
    const view = memberViewOf(state, deviceId);
    if (!view) return { sent: false, reason: 'no_view' };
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
