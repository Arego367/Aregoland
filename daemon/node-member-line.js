// 3510cy — THE NODE WRITES TO MEMBER DEVICES (card 6.73).
//
// Until here the node's Olm line ran one way: members wrote to it
// (POST /space-node/olm, node-olm.js). The node's own duties — the first house
// sync to a new member (3510dc), Welcomes as MLS committer (3510dd), folder
// keys (3510de), the Wünsche (3510cz) — need the other way. This is it:
//
//  * only to a device the house state the node holds names (a member entry,
//    or a device its verified device list names), with the Olm keys checked
//    from that device's own signed bundle (house-state.js `olmKeys`) — or on
//    a session the device opened itself;
//  * the sealed message goes on the node's line as
//    `{ type:'node_olm_send', space_id, target_device_id, olm_message }`; the
//    server passes it only from a main house-wide node with an active grant to
//    a device of the house, stamped with the node id (`node_olm_from`). The
//    member opens it only through the house's current grant for that node
//    (src/app/lib/node-member-line.ts).
//  * nothing waits: an offline device gets a wake-up from the server, the
//    caller sends again when it has reason to (a whole state each time).
//
// Removal: the outbound sessions are Olm sessions — they go with the node's
// Olm keys (3510cn).

const b64 = (bytes) => Buffer.from(bytes).toString('base64');

/** The house's devices the node may write to, from its house state. */
export function houseDevicesOf(state) {
  const out = new Set();
  for (const m of state?.members ?? []) {
    if (typeof m?.deviceId === 'string' && m.deviceId) out.add(m.deviceId);
    for (const d of m?.memberDevices?.devices ?? []) if (typeof d?.deviceId === 'string' && d.deviceId) out.add(d.deviceId);
  }
  return out;
}

export function createMemberLine({ nodeOlm, houseState, spaceId, send, log = () => {} }) {
  return {
    /**
     * Seals `message` ({ kind, … }) for one member device and puts it on the
     * node's line. Returns { sent, reason }.
     */
    async sendTo(target, message) {
      if (!message || typeof message.kind !== 'string' || !message.kind) return { sent: false, reason: 'no_kind' };
      const state = await houseState.current();
      if (!state) return { sent: false, reason: 'no_house_state' };
      if (!houseDevicesOf(state).has(target)) return { sent: false, reason: 'not_in_house' };
      const keys = state.olmKeys?.[target] ?? null;
      let sealed;
      try {
        sealed = await nodeOlm.encrypt(target, new TextEncoder().encode(JSON.stringify({ ...message, spaceId })), keys);
      } catch (err) {
        return { sent: false, reason: err?.name === 'OlmNoSessionError' ? 'no_keys' : 'seal_failed' };
      }
      const ok = send({ type: 'node_olm_send', space_id: spaceId, target_device_id: target, olm_message: { type: sealed.type, body: b64(sealed.body) } });
      if (!ok) log(`[olm] an ${String(target).slice(0, 8)}… nicht abgeschickt (keine Leitung)`);
      return { sent: !!ok, reason: ok ? 'sent' : 'no_line' };
    },
  };
}
