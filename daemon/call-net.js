// 3510fl — THE HOUSE'S SERVERS IN ONE CALL (card 6.73; 3510fa piece 2).
//
// A call bigger than one server is spread over two (or more) of the house's
// servers: our server assigns each participant a server and LINKS the servers
// of one call (`node_call_link`, signaling-server/server.js
// `assignCallSfuNode`). Each server's forwarder (3510fm, daemon/forwarder/,
// started per link by forward-process.js) subscribes in the linked server's
// room and passes the sealed tracks over without opening them. This module
// keeps the links and the tokens for that:
//
//  * `node_call_link` / `node_call_unlink` — which servers this one is
//    linked with for the house's call (only frames our server writes: the
//    relay never passes them, NODE_LINE_SERVER_TYPES);
//  * on a link it asks our server for a token of the OTHER server's room for
//    its forwarder (`node_call_forward_token_request`); with the answer it
//    starts the forwarder for that link (3510fm), stops it on the unlink, and
//    asks anew when it ended while the link stands (the other server
//    restarted, the line dropped) — after FORWARD_RETRY_MS;
//  * it answers the other server's ask with a token of ITS OWN room: hidden,
//    subscribe-only, under the identity `fwd-<asking node>` — the forwarder
//    can neither publish nor be seen as a participant there.
//
// 5530dv: the same frames come from the house's main node over this node's line
// to it (house-peer-line.js), and on the main node itself from its own word
// (house-servers.js) — our server's part until the cut. Each link remembers who
// asked for it (`origin`) and stands while one of them does; a link's token is
// asked of the one who linked last.
//
// Nothing of a call's content passes here; tokens live in memory only.

import { randomUUID } from 'node:crypto';
import { issueLiveKitToken } from './livekit-token.js';

export const FORWARD_TOKEN_TTL_SECONDS = 6 * 60 * 60;
export const FORWARD_RETRY_MS = 10_000;

/**
 * `forwarder` (forward-process.js): `start({ url, token, room, peerId, onExit })`
 * → `{ stop() }`; null = this node runs no forwarder (no binary).
 */
export function createCallNet({ livekit = null, spaceId, send, forwarder = null, now = () => Date.now(), log = () => {}, retryMs = FORWARD_RETRY_MS }) {
  const links = new Map(); // peer node id → { url, room, origins, reply, token?, tokenUrl?, running?, retry? }
  const asked = new Map(); // request id → peer node id

  const askToken = (peerId) => {
    const requestId = randomUUID();
    asked.set(requestId, peerId);
    const reply = links.get(peerId)?.reply ?? send;
    reply({ type: 'node_call_forward_token_request', space_id: spaceId, peer_node_id: peerId, request_id: requestId });
  };
  const stopLink = (link) => {
    if (link.retry) { clearTimeout(link.retry); link.retry = null; }
    const running = link.running;
    link.running = null;
    running?.stop();
  };
  const startForwarder = (peerId, link) => {
    if (!forwarder || link.running) return;
    const handle = forwarder.start({
      url: link.tokenUrl, token: link.token, room: link.room, peerId,
      onExit: () => {
        if (link.running !== handle || links.get(peerId) !== link) return; // stopped on purpose
        link.running = null;
        log(`[anruf] Weiterleiter zu ${peerId.slice(0, 12)}… beendet — neuer Versuch`);
        link.retry = setTimeout(() => { link.retry = null; if (links.get(peerId) === link) askToken(peerId); }, retryMs);
        link.retry.unref?.();
      },
    });
    link.running = handle;
  };

  /** `origin` (all of its links, or one) no longer asks for the link; without anybody it stops. */
  const letGo = (peerId, origin) => {
    const link = links.get(peerId);
    if (!link?.origins.delete(origin)) return false;
    if (link.origins.size === 0) { links.delete(peerId); stopLink(link); return true; }
    link.reply = [...link.origins.values()].at(-1).reply;
    return true;
  };

  return {
    /** `node_call_link`: a linked server; asks for the token of its room. `reply` answers the one who linked. */
    onLink(frame, reply = send, origin = 'server') {
      const peer = frame?.peer;
      if (frame?.space_id !== spaceId || !peer || typeof peer.node_id !== 'string' || typeof peer.url !== 'string') return false;
      const old = links.get(peer.node_id);
      const by = { reply, at: now() };
      // Said again, or by the other one too, while it runs: it goes on as it is.
      if (old?.running && old.url === peer.url) { old.origins.set(origin, by); old.reply = reply; return true; }
      if (old) stopLink(old);
      links.set(peer.node_id, { url: peer.url, room: String(frame.room ?? `space-call:${spaceId}`), origins: new Map([...(old?.origins ?? []), [origin, by]]), reply });
      askToken(peer.node_id);
      log(`[anruf] mit Server ${peer.node_id.slice(0, 12)}… verbunden (großer Anruf)`);
      return true;
    },
    /** `node_call_unlink`: the other server left the call — its forwarder stops. */
    onUnlink(frame, origin = 'server') {
      if (frame?.space_id !== spaceId) return false;
      return letGo(String(frame.peer_node_id ?? ''), origin);
    },
    /** 5530dv: what `origin` has not said again since `since` is over. */
    dropOlder(origin, since) {
      for (const [peerId, link] of [...links]) if ((link.origins.get(origin)?.at ?? Infinity) < since) letGo(peerId, origin);
    },
    /** 5530dv: the links `origin` asked for, to tell it after it started anew. */
    heldFor: (origin) => [...links].filter(([, l]) => l.origins.has(origin)).map(([nodeId, l]) => ({ node_id: nodeId, url: l.url })),
    /** `node_call_forward_token`: the answer to our ask — kept for the forwarder. */
    onToken(frame) {
      const peerId = asked.get(String(frame?.request_id ?? ''));
      if (!peerId) return false;
      asked.delete(String(frame.request_id));
      const link = links.get(peerId);
      if (!link || frame.error || typeof frame.token !== 'string' || !frame.token) return false;
      link.token = frame.token;
      link.tokenUrl = typeof frame.url === 'string' && frame.url ? frame.url : link.url;
      startForwarder(peerId, link);
      return true;
    },
    /** `node_call_forward_token_request` from our server for a linked server's forwarder. */
    answerTokenRequest(frame, reply = send) {
      const requestId = String(frame?.request_id ?? '');
      const forNode = typeof frame?.for_node_id === 'string' ? frame.for_node_id : '';
      const answer = (o) => reply({ type: 'node_call_forward_token', request_id: requestId, ...o });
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
    /** The links, whether their token is in and their forwarder runs (for the smoke test). */
    links: () => [...links.entries()].map(([nodeId, l]) => ({ nodeId, url: l.url, room: l.room, hasToken: !!l.token, tokenUrl: l.tokenUrl ?? null, token: l.token ?? null, forwarding: !!l.running })),
    /** The node stops: every forwarder with it. */
    stop() { for (const l of links.values()) stopLink(l); links.clear(); },
  };
}
