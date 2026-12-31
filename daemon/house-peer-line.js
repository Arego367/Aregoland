// 5530dv — A SERVER'S LINE TO THE HOUSE'S MAIN NODE (card 6.73).
//
// A server with video of its own (a traffic node, or a further main node)
// opens a line to the house line of the house's main node and proves itself
// with its node key: `{type:'auth_node', node_id, signature}` over the line's
// nonce, made for that node at that address (`nodeBindText`). The main node
// knows the key from the house's node list. Over the line go only the call's
// servers: this one's video address and room (`node_call_server`), and from
// the main node the token asks, links, mutes and kicks our server sent before.
// Lost, it is dialled again; what is linked stays linked meanwhile.

import { WebSocket } from './websocket-client.js';
import { importPrivateKey, signWithKey } from './identity.js';
import { nodeBindText } from './house-servers.js';

const RETRY_MS = 2_000;
const RETRY_MAX_MS = 60_000;
const PING_MS = 25_000;
const PONG_WAIT_MS = 15_000;
const LOGIN_WAIT_MS = 20_000;
/** After a new login the main node says its links again; what it does not say by then is over. */
const LINKS_AGAIN_MS = 5_000;
/** The main node is away this long: a call it linked is not going on there. */
const LINKS_KEEP_MS = 10 * 60_000;

/** The only frames taken from the main node. */
const FROM_MAIN = new Set([
  'space_call_sfu_token_request', 'space_call_sfu_mute', 'space_call_sfu_kick',
  'node_call_link', 'node_call_unlink', 'node_call_forward_token_request', 'node_call_forward_token',
]);

/**
 * Keeps one line to every other node of the house that has a house line.
 * `advert`: this server's `{ url, threshold, capacity, forward }`;
 * `dispatch(msg, send, opts)`: the node's handlers; `callNet`: its links.
 */
export function startPeerLines({ peers, identity, nodeId, spaceId, advert, dispatch, callNet = null, log = () => {}, retryMs = RETRY_MS, linksAgainMs = LINKS_AGAIN_MS }) {
  const lines = new Map(); // main node id → { url, end }
  let signKey = null;

  function open(peer) {
    let ws = null;
    let ended = false;
    let wait = retryMs;
    let timer = null;
    let ping = null;
    let pong = null;
    let keepLinks = null;
    const origin = `node:${peer.nodeId}`;
    const quiet = () => { clearTimeout(timer); clearInterval(ping); clearTimeout(pong); timer = ping = pong = null; };
    const send = (frame) => { if (!ws || ws.readyState !== 1) return false; try { ws.send(JSON.stringify(frame)); return true; } catch { return false; } };

    const gone = (sock, why) => {
      if (ws !== sock || ended) return;
      ws = null;
      quiet();
      const lost = Date.now();
      if (!keepLinks) { keepLinks = setTimeout(() => callNet?.dropOlder(origin, lost), LINKS_KEEP_MS); keepLinks.unref?.(); }
      log(`[server] Leitung zu ${peer.nodeId.slice(0, 12)}… weg (${why})`);
      timer = setTimeout(dial, wait);
      wait = Math.min(RETRY_MAX_MS, wait * 2);
      try { sock.terminate(); } catch { /* gone */ }
    };

    function dial() {
      if (ended) return;
      let sock;
      try { sock = new WebSocket(peer.url); } catch (err) { log(`[server] ${err.message}`); timer = setTimeout(dial, wait); wait = Math.min(RETRY_MAX_MS, wait * 2); return; }
      ws = sock;
      timer = setTimeout(() => gone(sock, 'nicht angemeldet'), LOGIN_WAIT_MS);
      sock.on('open', () => { if (ws === sock) send({ type: 'auth_challenge_request' }); });
      sock.on('error', () => gone(sock, 'nicht erreichbar'));
      sock.on('close', (code) => gone(sock, `Code ${code ?? '?'}`));
      sock.on('message', async (raw) => {
        if (ws !== sock) return;
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch { return; }
        clearTimeout(pong); pong = null;
        if (msg?.type === 'auth_challenge') {
          signKey ??= await importPrivateKey(identity.privateKeyJwk);
          const signature = await signWithKey(signKey, nodeBindText(nodeId, peer.nodeId, peer.url, String(msg.nonce ?? '')));
          if (ws === sock) send({ type: 'auth_node', node_id: nodeId, signature });
          return;
        }
        if (msg?.type === 'auth_error') { gone(sock, `abgelehnt: ${msg.error}`); return; }
        if (msg?.type === 'auth_ok') {
          if (msg.space_id !== spaceId || msg.node_id !== peer.nodeId) { gone(sock, 'ein anderes Haus'); return; }
          clearTimeout(timer); timer = null;
          clearTimeout(keepLinks); keepLinks = null;
          wait = retryMs;
          log(`[server] Leitung zu ${peer.nodeId.slice(0, 12)}… offen`);
          const since = Date.now();
          send({ type: 'node_call_server', sfu: advert, links: callNet?.heldFor(origin) ?? [] });
          const again = setTimeout(() => { if (ws === sock) callNet?.dropOlder(origin, since); }, linksAgainMs);
          again.unref?.();
          ping = setInterval(() => {
            send({ type: 'ping' });
            pong ??= setTimeout(() => gone(sock, 'kein Lebenszeichen'), PONG_WAIT_MS);
          }, PING_MS);
          ping.unref?.();
          return;
        }
        if (!FROM_MAIN.has(msg?.type) || String(msg.spaceId ?? msg.space_id ?? spaceId) !== spaceId) return;
        const { call_guest: callGuest, ...frame } = msg;
        // The main node seated the guest and checked them; its word counts on this line only.
        try { await dispatch(frame, send, { callGuest: callGuest === true, origin }); } catch (err) { log(`[server] ${msg.type}: ${err.message}`); }
      });
    }
    dial();
    return {
      url: peer.url,
      end() {
        ended = true; quiet(); clearTimeout(keepLinks);
        callNet?.dropOlder(origin, Infinity);
        const sock = ws; ws = null;
        try { sock?.close(); } catch { /* gone */ }
      },
    };
  }

  function reconcile() {
    const wanted = new Map(peers.all().filter((p) => p.url).map((p) => [p.nodeId, p]));
    for (const [id, line] of [...lines]) if (wanted.get(id)?.url !== line.url) { lines.delete(id); line.end(); }
    for (const [id, p] of wanted) if (!lines.has(id)) lines.set(id, open(p));
  }
  peers.onChange(reconcile);
  reconcile();
  return { stop() { for (const l of lines.values()) l.end(); lines.clear(); } };
}
