// 5530dv — THE HOUSE'S SERVERS AMONG THEMSELVES (card 6.73).
//
// A house can have more than one server: a main node, and traffic nodes that
// carry the video of a big call. Which server a participant gets, that two
// servers of one call forward to each other, a mute or kick at the video, and
// the move when a server goes was all decided and carried by our server
// (`assignCallSfuNode`, `linkCallServers`, `dropCallServer`). Here the house's
// main node does it, over a line its other servers open to it
// (house-peer-line.js) — nothing of a call passes us.
//
// WHO THE OTHER SERVERS ARE (`createHousePeers`): our server keeps the pairing
// (who connected which server to the house) and names a house's nodes to each
// other (`node_house_peers`: id, kind, public key, house line address). A node
// keeps the last list on its disk, so its house works on without us. What a
// server named wrongly could get is what a traffic node gets anyway: sealed
// video, never a key.
//
// THE MAIN NODE DECIDES (`createHouseServers`), with the rules of our server
// word for word: one server is the call's first (a traffic node before the main
// node), it takes participants up to its capacity, then another one that can
// forward, and those two are linked; a server that goes leaves its links and
// its participants are told to move. While our server still holds the call and
// names its server (`roster.sfu`), that one is the call's first here too, so
// both speak of the same.

import { randomUUID } from 'node:crypto';
import { HOUSE_LINE_URL_RE } from './config.js';

const NODE_ID = /^node-[A-Za-z0-9_-]{8,64}$/;
const PEERS_KEY = 'house_peers';
const SEATS_KEY = 'house_call_seats';
const PEERS_MAX = 32;
/** As our server caps it (MAX_SPACE_CALL_PARTICIPANTS_SFU). */
const CAPACITY_MAX = 50;
/** A server's line is back within this, or its participants move. */
export const PEER_GRACE_MS = 10_000;
export const PEER_TOKEN_WAIT_MS = 5_000;
const SWEEP_MS = 30_000;
/** After a start in the middle of a call: this long for its participants to be back. */
const RETURN_MS = 60_000;

/** What a server signs with its node key on its line to the house's main node. */
export function nodeBindText(nodeId, mainId, url, nonce) {
  return `aregoland/house-node-bind/v1|${nodeId}|${mainId}|${url}|${nonce}`;
}

/** The house's other servers, as our server named them last. `store`: `getPairing`/`setPairing`. */
export function createHousePeers({ store, spaceId, nodeId, log = () => {} }) {
  const listeners = new Set();
  const read = (raw) => {
    const out = new Map();
    for (const p of Array.isArray(raw) ? raw.slice(0, PEERS_MAX) : []) {
      const key = p?.public_key;
      if (!p || !NODE_ID.test(String(p.node_id ?? '')) || p.node_id === nodeId) continue;
      if (!key || key.kty !== 'EC' || key.crv !== 'P-256' || typeof key.x !== 'string' || typeof key.y !== 'string') continue;
      const url = typeof p.house_line === 'string' && p.house_line.length <= 256 && HOUSE_LINE_URL_RE.test(p.house_line) ? p.house_line : null;
      out.set(p.node_id, { nodeId: p.node_id, kind: p.kind === 'traffic' ? 'traffic' : 'main', key: { kty: 'EC', crv: 'P-256', x: key.x, y: key.y }, url });
    }
    return out;
  };
  const keep = () => [...peers.values()].map((p) => ({ node_id: p.nodeId, kind: p.kind, public_key: p.key, house_line: p.url }));
  let peers = new Map();
  try { peers = read(JSON.parse(store.getPairing(PEERS_KEY) ?? '[]')); } catch { /* none yet */ }
  return {
    /** `node_house_peers` from our server; true when it was one for this house. */
    take(frame) {
      if (String(frame?.space_id ?? '') !== spaceId || !Array.isArray(frame.peers)) return false;
      const before = JSON.stringify(keep());
      peers = read(frame.peers);
      const after = JSON.stringify(keep());
      if (after === before) return true;
      try { store.setPairing(PEERS_KEY, after); } catch (err) { log(`[server] Liste der Haus-Server nicht gespeichert: ${err.message}`); }
      log(`[server] weitere Server dieses Hauses: ${peers.size}`);
      for (const fn of listeners) { try { fn(); } catch (err) { log(`[server] ${err.message}`); } }
      return true;
    },
    get: (id) => peers.get(String(id)) ?? null,
    all: () => [...peers.values()],
    onChange(fn) { listeners.add(fn); },
  };
}

/** A server's word on its video server, as our server reads it (`parseNodeSfuInserat`). */
export function readServerAdvert(raw) {
  const url = typeof raw?.url === 'string' ? raw.url.trim().slice(0, 256) : '';
  if (!url) return null;
  const num = (v, min, or) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= min ? Math.min(n, CAPACITY_MAX) : or; };
  return { url, threshold: num(raw.threshold, 1, 6), capacity: num(raw.capacity, 2, CAPACITY_MAX), forward: raw.forward === true };
}

/**
 * The house's servers for its one call, on the main node.
 *  - `own`: this node's advert or null; `ownToken(q)`: its token answer (handlers.js); `callNet`: its links (call-net.js);
 *  - `callRunning()`: does the house's call go on;
 *  - `onMoved(deviceIds, url)`: these participants' server went — another one is ready at `url`.
 */
export function createHouseServers({
  store = null, spaceId, nodeId, own = null, ownToken = async () => null, callNet = null,
  callRunning = () => false, onMoved = () => {}, log = () => {},
  graceMs = PEER_GRACE_MS, tokenWaitMs = PEER_TOKEN_WAIT_MS, sweepMs = SWEEP_MS,
}) {
  /** node id → { advert, kind, line, gone? } — the servers on a line here */
  const others = new Map();
  /** the call: its first server, participant → server, linked pairs `a|b` */
  let first = null;
  /** links taken over from a server after this node started anew: their call's people come back in a moment */
  let restoredAt = 0;
  const seatOf = new Map();
  const links = new Set();
  /** request id → { done, from } (tokens asked of another server) */
  const waiting = new Map();

  const list = () => {
    const out = [...others.entries()].filter(([, o]) => o.advert).map(([id, o]) => ({ id, kind: o.kind, ...o.advert }));
    if (own) out.push({ id: nodeId, kind: 'main', ...own });
    return out.sort((a, b) => (a.kind === 'traffic' ? 0 : 1) - (b.kind === 'traffic' ? 0 : 1));
  };
  const say = (id, frame) => {
    const line = others.get(id)?.line;
    if (!line || line.readyState !== 1) return false;
    try { line.send(JSON.stringify(frame)); return true; } catch { return false; }
  };
  const room = `space-call:${spaceId}`;

  /** The call's first server: the one our server named while it holds the call, else the one taken, else the best. */
  function primary(serverSfu) {
    const all = list();
    if (serverSfu?.available && serverSfu.url) {
      const named = all.find((s) => s.url === serverSfu.url);
      if (named) first = named.id;
      return named ?? null; // one not on a line here: only our server reaches it
    }
    const kept = all.find((s) => s.id === first);
    if (kept) return kept;
    first = all[0]?.id ?? null;
    return all[0] ?? null;
  }

  // Who sits on which server, on disk: a main node that starts anew in the middle
  // of a call still tells the right people to move when a server goes.
  let written = '';
  function keepSeats() {
    const now = first || seatOf.size ? JSON.stringify({ space: spaceId, first, seats: [...seatOf] }) : '';
    if (now === written || !store) return;
    written = now;
    try { store.setPairing(SEATS_KEY, now); } catch (err) { log(`[server] Plätze des Anrufs nicht gespeichert: ${err.message}`); }
  }
  try {
    const kept = JSON.parse(store?.getPairing(SEATS_KEY) || 'null');
    if (kept?.space === spaceId && Array.isArray(kept.seats)) {
      for (const [d, id] of kept.seats) seatOf.set(String(d), String(id));
      first = typeof kept.first === 'string' ? kept.first : null;
      if (first || seatOf.size) restoredAt = Date.now();
    }
  } catch { /* none kept */ }

  function linkFrame(me, other) {
    return { type: 'node_call_link', space_id: spaceId, room, peer: { node_id: other.id, url: other.url } };
  }
  function tellLink(me, other) {
    if (me.id === nodeId) callNet?.onLink(linkFrame(me, other), toHouse, 'house');
    else say(me.id, linkFrame(me, other));
  }
  function link(a, b) {
    const key = [a.id, b.id].sort().join('|');
    if (links.has(key)) return;
    links.add(key);
    log(`[server] großer Anruf über zwei Server: ${a.id.slice(0, 12)}… und ${b.id.slice(0, 12)}…`);
    tellLink(a, b);
    tellLink(b, a);
  }
  function unlink(key, goneId = null) {
    if (!links.delete(key)) return;
    const [a, b] = key.split('|');
    for (const [me, other] of [[a, b], [b, a]]) {
      if (me === goneId) continue;
      const frame = { type: 'node_call_unlink', space_id: spaceId, peer_node_id: other };
      if (me === nodeId) callNet?.onUnlink(frame, 'house'); else say(me, frame);
    }
  }

  function assign(deviceId, participants, serverSfu) {
    // Right after a start the others are only coming back to the call: their seats stay.
    if (Date.now() - restoredAt > RETURN_MS) for (const id of [...seatOf.keys()]) if (!participants.includes(id)) seatOf.delete(id);
    const head = primary(serverSfu);
    if (!head) return null;
    const all = list();
    const kept = all.find((s) => s.id === seatOf.get(deviceId));
    if (kept) return kept;
    const load = (id) => [...seatOf.values()].filter((v) => v === id).length;
    let chosen = head;
    if (load(head.id) >= head.capacity && head.forward) {
      const other = all.find((s) => s.id !== head.id && s.forward && load(s.id) < s.capacity);
      if (other) { chosen = other; link(head, other); }
    }
    seatOf.set(deviceId, chosen.id);
    keepSeats();
    return chosen;
  }

  /** Asks another server; its answer, or null in time. */
  function askOther(id, frame) {
    return new Promise((resolve) => {
      const requestId = randomUUID();
      const done = (answer) => { clearTimeout(timer); waiting.delete(requestId); resolve(answer); };
      const timer = setTimeout(() => done(null), tokenWaitMs);
      timer.unref?.();
      waiting.set(requestId, { done, from: id });
      if (!say(id, { ...frame, requestId, request_id: requestId })) done(null);
    });
  }

  /** A linked server asks for a token of the other's room for its forwarder (our server's rule: no link, no token). */
  async function forwardToken(askerId, frame, reply) {
    const answer = (o) => reply({ type: 'node_call_forward_token', request_id: frame.request_id, ...o });
    const peerId = String(frame.peer_node_id ?? '');
    if (!links.has([askerId, peerId].sort().join('|'))) { answer({ error: 'not_linked' }); return; }
    const ask = { type: 'node_call_forward_token_request', space_id: spaceId, room, for_node_id: askerId };
    if (peerId === nodeId) {
      callNet?.answerTokenRequest({ ...ask, request_id: randomUUID() }, (got) => answer(got.error ? { error: got.error } : { url: got.url, token: got.token }));
      return;
    }
    const got = await askOther(peerId, ask);
    if (!got) answer({ error: 'peer_gone' });
    else answer(got.error ? { error: String(got.error).slice(0, 64) } : { url: String(got.url ?? '').slice(0, 256), token: String(got.token ?? '').slice(0, 4096) });
  }
  /** What this node's own links ask (call-net.js), answered here instead of at our server. */
  function toHouse(frame) {
    if (frame?.type !== 'node_call_forward_token_request') return false;
    void forwardToken(nodeId, frame, (f) => callNet?.onToken(f));
    return true;
  }

  function over() {
    for (const key of [...links]) unlink(key);
    seatOf.clear();
    first = null;
    keepSeats();
  }

  /** A server's line did not come back: its links go, its participants move. */
  function drop(id) {
    const o = others.get(id);
    if (!o) return;
    clearTimeout(o.gone);
    others.delete(id);
    log(`[server] ${id.slice(0, 12)}… ist weg`);
    for (const key of [...links]) if (key.split('|').includes(id)) unlink(key, id);
    if (first === id) first = null;
    const moving = [...seatOf.entries()].filter(([, s]) => s === id).map(([d]) => d);
    for (const d of moving) seatOf.delete(d);
    const next = moving.length && callRunning() ? primary(null) : null;
    keepSeats();
    if (next) onMoved(moving, next.url);
  }

  // A call that ended at our server alone tells nobody here: the links go at the next round.
  const sweep = setInterval(() => { if ((links.size || seatOf.size || first) && !callRunning() && Date.now() - restoredAt > RETURN_MS) over(); }, sweepMs);
  sweep.unref?.();

  return {
    /** The call's video server as a joining app hears it: `{ available, threshold, url }`. */
    info(serverSfu = null) {
      if (serverSfu?.available) return serverSfu;
      const s = primary(null);
      return s ? { available: true, threshold: s.threshold, url: s.url } : null;
    },
    /** A token for one seated participant, from the server that carries them. */
    async token({ identity, requestId, admission, callGuest, participants, serverSfu }) {
      const s = assign(identity, participants, serverSfu);
      if (!s) return null;
      if (s.id === nodeId) return ownToken({ identity, requestId, admission, callGuest });
      return askOther(s.id, { type: 'space_call_sfu_token_request', spaceId, identity, ...(admission ? { admission } : {}), ...(callGuest ? { call_guest: true } : {}) });
    },
    /** A mute or kick at the video of the other servers that carry this call (this node's own: the caller). */
    moderate(frame) {
      const at = new Set([first, ...seatOf.values(), ...[...links].flatMap((k) => k.split('|'))]);
      for (const id of at) if (id && id !== nodeId) say(id, frame);
    },
    /** The call is over. */
    over,
    /** A server's proven line. */
    onLine(id, kind, line) {
      const o = others.get(id);
      if (o) { clearTimeout(o.gone); if (o.line !== line) { try { o.line.close(4000, 'replaced'); } catch { /* gone */ } } }
      others.set(id, { advert: o?.advert ?? null, kind, line, gone: null });
      log(`[server] ${id.slice(0, 12)}… verbunden`);
    },
    /** … and one that closed. */
    offLine(id, line) {
      const o = others.get(id);
      if (!o || o.line !== line) return;
      clearTimeout(o.gone);
      o.gone = setTimeout(() => drop(id), graceMs);
      o.gone.unref?.();
    },
    /** The house took this server off: at once. */
    remove: drop,
    /** One frame from another server's line. */
    onFrame(id, msg) {
      const o = others.get(id);
      if (!o) return;
      switch (msg?.type) {
        case 'node_call_server': {
          o.advert = readServerAdvert(msg.sfu);
          // This node started anew in the middle of a call: the other server still holds the links.
          for (const l of Array.isArray(msg.links) ? msg.links.slice(0, 8) : []) {
            const key = [id, String(l?.node_id ?? '')].sort().join('|');
            const other = links.has(key) || l.node_id === id ? null : list().find((s) => s.id === l?.node_id);
            const self = list().find((s) => s.id === id);
            if (other && self) { restoredAt = Date.now(); first ??= other.id; link(self, other); }
          }
          // It forgot its links when it started anew: said again, and what it does not hear again it drops.
          for (const key of links) {
            const pair = key.split('|');
            if (!pair.includes(id)) continue;
            const other = list().find((s) => s.id === pair.find((x) => x !== id));
            if (other) say(id, linkFrame({ id }, other));
          }
          return;
        }
        case 'space_call_sfu_token':
        case 'node_call_forward_token': {
          const w = waiting.get(String(msg.requestId ?? msg.request_id ?? ''));
          if (w?.from === id) w.done(msg);
          return;
        }
        case 'node_call_forward_token_request':
          void forwardToken(id, msg, (f) => say(id, f));
          return;
        default:
      }
    },
    /** For the status and the rig. */
    state: () => ({ servers: list().map((s) => s.id), first, seats: Object.fromEntries(seatOf), links: [...links] }),
    stop() { clearInterval(sweep); for (const o of others.values()) clearTimeout(o.gone); },
  };
}
