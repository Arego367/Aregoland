// 3510fl — THE HOUSE'S SERVERS IN ONE CALL (card 6.73; 3510fa piece 2).
//
// A call bigger than one server is spread over two (or more) of the house's
// servers: our server assigns each participant a server and LINKS the servers
// of one call (`node_call_link`, signaling-server/server.js
// `assignCallSfuNode`). Each server's forwarder (3510fa piece 1, not yet in
// this node) will subscribe in the linked server's room and pass the sealed
// tracks over without opening them. This module keeps the links and the
// tokens for that:
//
//  * `node_call_link` / `node_call_unlink` — which servers this one is
//    linked with for the house's call (only frames our server writes: the
//    relay never passes them, NODE_LINE_SERVER_TYPES);
//  * on a link it asks our server for a token of the OTHER server's room for
//    its forwarder (`node_call_forward_token_request`), and keeps the answer;
//  * it answers the other server's ask with a token of ITS OWN room: hidden,
//    subscribe-only, under the identity `fwd-<asking node>` — the forwarder
//    can neither publish nor be seen as a participant there.
//
// Nothing of a call's content passes here; tokens live in memory only.

import { randomUUID } from 'node:crypto';
import { issueLiveKitToken } from './livekit-token.js';

export const FORWARD_TOKEN_TTL_SECONDS = 6 * 60 * 60;

export function createCallNet({ livekit = null, spaceId, send, now = () => Date.now(), log = () => {} }) {
  const links = new Map(); // peer node id → { url, room, token?, tokenUrl? }
  const asked = new Map(); // request id → peer node id

  return {
    /** `node_call_link`: a linked server; asks for the token of its room. */
    onLink(frame) {
      const peer = frame?.peer;
      if (frame?.space_id !== spaceId || !peer || typeof peer.node_id !== 'string' || typeof peer.url !== 'string') return false;
      links.set(peer.node_id, { url: peer.url, room: String(frame.room ?? `space-call:${spaceId}`) });
      const requestId = randomUUID();
      asked.set(requestId, peer.node_id);
      send({ type: 'node_call_forward_token_request', space_id: spaceId, peer_node_id: peer.node_id, request_id: requestId });
      log(`[anruf] mit Server ${peer.node_id.slice(0, 12)}… verbunden (großer Anruf)`);
      return true;
    },
    /** `node_call_unlink`: the other server left the call. */
    onUnlink(frame) {
      if (frame?.space_id !== spaceId) return false;
      return links.delete(String(frame.peer_node_id ?? ''));
    },
    /** `node_call_forward_token`: the answer to our ask — kept for the forwarder. */
    onToken(frame) {
      const peerId = asked.get(String(frame?.request_id ?? ''));
      if (!peerId) return false;
      asked.delete(String(frame.request_id));
      const link = links.get(peerId);
      if (!link || frame.error || typeof frame.token !== 'string' || !frame.token) return false;
      link.token = frame.token;
      link.tokenUrl = typeof frame.url === 'string' && frame.url ? frame.url : link.url;
      return true;
    },
    /** `node_call_forward_token_request` from our server for a linked server's forwarder. */
    answerTokenRequest(frame) {
      const requestId = String(frame?.request_id ?? '');
      const forNode = typeof frame?.for_node_id === 'string' ? frame.for_node_id : '';
      const answer = (o) => send({ type: 'node_call_forward_token', request_id: requestId, ...o });
      if (!requestId || frame.space_id !== spaceId || !/^node-[A-Za-z0-9_-]{8,64}$/.test(forNode)) return answer({ error: 'bad_request' });
      if (!livekit) return answer({ error: 'sfu_unavailable' });
      const token = issueLiveKitToken({
        apiKey: livekit.apiKey, apiSecret: livekit.apiSecret,
        identity: `fwd-${forNode}`, room: `space-call:${spaceId}`,
        ttlSeconds: FORWARD_TOKEN_TTL_SECONDS, now: Math.floor(now() / 1000),
        grants: { canPublish: false, canPublishData: false, canSubscribe: true, hidden: true },
      });
      return answer({ url: livekit.url, token });
    },
    /** The links and whether their token is in (for the forwarder and the smoke test). */
    links: () => [...links.entries()].map(([nodeId, l]) => ({ nodeId, url: l.url, room: l.room, hasToken: !!l.token, tokenUrl: l.tokenUrl ?? null, token: l.token ?? null })),
  };
}
