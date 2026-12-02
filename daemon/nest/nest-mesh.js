// The Nest's direct line to the account's own devices (cover 4220, Stage 1
// part 2, `Doku/Nest Entwurf 4220.md`; werift approved by Aras in 4220au/bg).
//
// The phones already count the Nest among the peers of their byte mesh
// (`nest-byte-transport.ts` → `readOwnClusterDevices` keeps storage devices)
// and open a pair room to it. Until now nobody answered there: the Nest spoke
// only HTTP on its own address. This module is the Nest's side of the same
// mesh (`device-sync-mesh.ts`, card 2 `transport::sync::mesh`):
//
//   pair room   `nbrtc:` + b64url(sha256(`<channelId>|<sorted own|peer>`))[0..32]
//               — channelId = b64url(hkdf(eudi_hash, 'aregoland-nest-byte-channel', 'v1'))[0..32],
//               the same value the app derives (`formats::nest::derive_material`)
//   join        `{type:'join', roomId, selfId, mux:true, …proof}` — the line proof
//               (`join`, bound to THIS line's nonce), as `signaling-mux.ts` sends it
//   signaling   `{type:'offer'|'answer', sdp, room}` / `{type:'ice', candidate, room}`;
//               the smaller device id makes the offer, the other answers
//   channel     label `dsync`, ordered; frames are the app's sealed strings,
//               big ones in pieces `{__dsc, i, n, d}` (48 000 units each)
//   relay       `{_dsrelay: <frame>, room}` from a sibling that cannot reach us
//               directly — taken like a channel frame (the server only passes it)
//
// The bytes and the sync over this line are the next piece: `onFrame(raw,
// peerId)` hands every whole frame on, `send(peerId, raw)` returns whether it
// left. WebRTC is werift's (`RTCPeerConnection` is injected for the test).

import { hkdfSync, createHash, randomUUID } from 'node:crypto';
import { importPrivateKey, signWithKey } from '../identity.js';
import { relayOnlyServers } from './nest-ice.js';

export const NEST_ROOM_PREFIX = 'nbrtc:';
export const CHUNK_SIZE = 48_000;
export const MAX_CHUNKS = 4_000;
export const CHUNK_STALE_MS = 60_000;
export const DIRECT_RETRY_MS = 10_000;

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The mesh's meeting point, as the app derives it from the account anchor. */
export function nestChannelId(eudiHash) {
  const bits = hkdfSync('sha256', Buffer.from(String(eudiHash), 'utf8'), Buffer.from('aregoland-nest-byte-channel'), Buffer.from('v1'), 32);
  return b64url(Buffer.from(bits)).slice(0, 32);
}

/** The pair room of (this Nest, peer) — the same opaque hash on both sides. */
export function nestPairRoom(channelId, ownId, peerId, prefix = NEST_ROOM_PREFIX) {
  const pair = [ownId, peerId].sort().join('|');
  const digest = createHash('sha256').update(`${channelId}|${pair}`, 'utf8').digest();
  return `${prefix}${b64url(digest).slice(0, 32)}`;
}

/**
 * The `join` of a pair room, proven for THIS line: identity → fresh session key,
 * session key → `aregoland/ws-bind/v1|<id>|<nonce>|join|` (2955, as the app).
 */
export async function buildRoomJoin({ deviceId, identity, roomId, nonce, now = Date.now() }) {
  if (typeof nonce !== 'string' || !nonce) throw new Error('no line nonce');
  const timestamp = String(now);
  const { subtle } = globalThis.crypto;
  const identityKey = await importPrivateKey(identity.privateKeyJwk);
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await subtle.exportKey('jwk', pair.publicKey);
  const sessionJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const signature = await signWithKey(identityKey,
    `aregoland/ws-session/v1|${deviceId}|${sessionJwk.x}|${sessionJwk.y}|${timestamp}`);
  const bindingRaw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
    new TextEncoder().encode(`aregoland/ws-bind/v1|${deviceId}|${nonce}|join|`));
  return {
    type: 'join', roomId, selfId: deviceId, mux: true,
    deviceId, publicKeyJwk: identity.publicKeyJwk, signature, timestamp,
    auth_v: 3, session_jwk: sessionJwk, binding: Buffer.from(bindingRaw).toString('base64'),
  };
}

/** A frame for the channel: whole, or in pieces `{__dsc, i, n, d}`. */
export function splitFrame(frame, size = CHUNK_SIZE) {
  if (frame.length <= size) return [frame];
  const n = Math.ceil(frame.length / size);
  if (n > MAX_CHUNKS) return [];
  const id = randomUUID();
  const out = [];
  for (let i = 0; i < n; i++) out.push(JSON.stringify({ __dsc: id, i, n, d: frame.slice(i * size, (i + 1) * size) }));
  return out;
}

/**
 * Puts pieces back together, with the core's guards: whole numbers only, 1..4000
 * pieces, the same total for one id, a repeated piece counts once, at most 32
 * frames open, a frame without a new piece for CHUNK_STALE_MS is dropped.
 * 5126: all open frames together hold at most `maxChars` (one largest frame) —
 * the pieces come before anything is opened, so a peer in the room (or the
 * server over `_dsrelay`) could otherwise fill the memory with 32 such frames.
 * A piece that would go past the cap drops the frame it belongs to.
 * `take(data)` → `{ whole }` (a finished or plain frame), `{ wait: true }`, or `{ drop: true }`.
 */
export function createPieceJoiner({ now = () => Date.now(), maxOpen = 32, maxChars = MAX_CHUNKS * CHUNK_SIZE } = {}) {
  const open = new Map();
  let held = 0;
  const forget = (id) => { const e = open.get(id); if (e) { held -= e.chars; open.delete(id); } };
  return {
    take(data) {
      let p = null;
      if (data.length <= CHUNK_SIZE + 256 && data.includes('"__dsc"')) {
        try { p = JSON.parse(data); } catch { p = null; }
      }
      if (!p || typeof p.__dsc !== 'string' || typeof p.d !== 'string') return { whole: data };
      const { i, n } = p;
      if (!Number.isInteger(i) || !Number.isInteger(n) || n < 1 || n > MAX_CHUNKS || i < 0 || i >= n) return { drop: true };
      const t = now();
      for (const [id, e] of open) if (t - e.at > CHUNK_STALE_MS) forget(id);
      let e = open.get(p.__dsc);
      if (!e) {
        if (open.size >= maxOpen) return { drop: true };
        e = { n, parts: new Map(), at: t, chars: 0 };
        open.set(p.__dsc, e);
      }
      if (e.n !== n) { forget(p.__dsc); return { drop: true }; }
      e.at = t;
      if (!e.parts.has(i)) {
        if (held + p.d.length > maxChars) { forget(p.__dsc); return { drop: true }; }
        e.parts.set(i, p.d);
        e.chars += p.d.length;
        held += p.d.length;
      }
      if (e.parts.size < n) return { wait: true };
      forget(p.__dsc);
      let whole = '';
      for (let k = 0; k < n; k++) whole += e.parts.get(k);
      return { whole };
    },
    openCount: () => open.size,
    heldChars: () => held,
  };
}

/**
 * The mesh on the Nest. `line` is `startNestLine(...)`'s handle (send, nonce,
 * isOnline); feed every line frame to `handle(msg)` and call `lineUp()` when the
 * line came online. `setPeers(ids)` names the own devices to keep a pair room
 * with. `iceServers()` may be async (TURN later).
 */
export function createNestMesh({
  line, deviceId, identity, channelId, RTCPeerConnection, iceServers = async () => [],
  onFrame = () => {}, onPeerReachable = () => {}, log = () => {}, retryMs = DIRECT_RETRY_MS,
  // 4353c: the contact line runs the same mesh in its own rooms (`ncl:`), and
  // takes nothing over the server's relay path — its pieces go direct or over TURN.
  prefix = NEST_ROOM_PREFIX, relay = true,
  // 5126: what one link may hold of frames still in pieces (see createPieceJoiner).
  joinerMaxChars = MAX_CHUNKS * CHUNK_SIZE,
  // 5723: a child's place — ICE only over our TURN (`iceTransportPolicy: 'relay'`);
  // without a TURN entry no connection is built (nest-ice.js `relayOnlyServers`).
  relayOnly = false,
}) {
  const links = new Map(); // peerId → link
  const byRoom = new Map(); // room → link
  let stopped = false;

  const linkFor = (peerId) => {
    let l = links.get(peerId);
    if (!l) {
      const room = nestPairRoom(channelId, deviceId, peerId, prefix);
      l = { peerId, room, pc: null, channel: null, present: false, joined: false, joiner: createPieceJoiner({ maxChars: joinerMaxChars }), gen: 0, retry: null, pendingIce: [] };
      links.set(peerId, l);
      byRoom.set(room, l);
    }
    return l;
  };

  const teardown = (l) => {
    l.gen++;
    try { l.channel?.close?.(); } catch { /* gone */ }
    try { l.pc?.close?.(); } catch { /* gone */ }
    l.channel = null;
    l.pc = null;
    l.pendingIce = [];
  };

  const join = async (l) => {
    const nonce = line.nonce?.();
    if (!nonce || stopped) return;
    try {
      const frame = await buildRoomJoin({ deviceId, identity, roomId: l.room, nonce });
      if (line.nonce?.() === nonce) line.send(frame);
    } catch (err) {
      log(`[nest-mesh] Beitritt nicht möglich: ${err.message}`);
    }
  };

  const deliver = (l, raw) => {
    const r = l.joiner.take(raw);
    if (r.whole !== undefined) {
      try { onFrame(r.whole, l.peerId); } catch (err) { log(`[nest-mesh] Fehler beim Verarbeiten: ${err.message}`); }
    }
  };

  const bind = (l, channel) => {
    l.channel = channel;
    channel.onopen = () => {
      if (l.channel !== channel) return;
      clearTimeout(l.retry);
      log(`[nest-mesh] Direkte Leitung offen (${l.peerId.slice(0, 8)}…).`);
      try { onPeerReachable(l.peerId); } catch { /* the caller's */ }
    };
    channel.onmessage = (ev) => {
      if (l.channel !== channel) return;
      const raw = typeof ev.data === 'string' ? ev.data : Buffer.isBuffer(ev.data) ? ev.data.toString('utf8') : '';
      if (raw) deliver(l, raw);
    };
    channel.onclose = () => { if (l.channel === channel) l.channel = null; };
  };

  const armRetry = (l) => {
    clearTimeout(l.retry);
    if (stopped || !l.present) return;
    l.retry = setTimeout(() => { if (l.present && !isOpen(l)) void start(l, deviceId < l.peerId); }, retryMs);
    l.retry.unref?.();
  };

  const isOpen = (l) => l.channel && l.channel.readyState === 'open';

  const start = async (l, initiator, offer) => {
    teardown(l);
    const gen = l.gen;
    let pc;
    try {
      const servers = await iceServers();
      if (relayOnly) {
        const turn = relayOnlyServers(servers);
        if (!turn.length) {
          if (gen === l.gen && !stopped) { log('[nest-mesh] Kein Relay erreichbar, neuer Versuch später.'); armRetry(l); }
          return;
        }
        pc = new RTCPeerConnection({ iceServers: turn, iceTransportPolicy: 'relay' });
      } else {
        pc = new RTCPeerConnection({ iceServers: servers });
      }
    } catch (err) {
      log(`[nest-mesh] Verbindung nicht aufbaubar: ${err.message}`);
      armRetry(l);
      return;
    }
    if (gen !== l.gen || stopped) { try { pc.close(); } catch { /* */ } return; }
    l.pc = pc;
    pc.onicecandidate = ({ candidate }) => {
      if (l.pc !== pc || !candidate) return;
      line.send({ type: 'ice', candidate: candidate.toJSON ? candidate.toJSON() : candidate, room: l.room });
    };
    pc.onconnectionstatechange = () => {
      if (l.pc !== pc) return;
      if (pc.connectionState === 'failed') { teardown(l); armRetry(l); }
    };
    pc.ondatachannel = ({ channel }) => { if (l.pc === pc) bind(l, channel); };
    try {
      if (initiator) {
        bind(l, pc.createDataChannel('dsync', { ordered: true }));
        const o = await pc.createOffer();
        await pc.setLocalDescription(o);
        if (gen !== l.gen) return;
        line.send({ type: 'offer', sdp: pc.localDescription.sdp, room: l.room });
      } else if (offer) {
        await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
        for (const c of l.pendingIce.splice(0)) { try { await pc.addIceCandidate(c); } catch { /* */ } }
        const a = await pc.createAnswer();
        await pc.setLocalDescription(a);
        if (gen !== l.gen) return;
        line.send({ type: 'answer', sdp: pc.localDescription.sdp, room: l.room });
      }
      armRetry(l);
    } catch (err) {
      if (gen !== l.gen) return;
      log(`[nest-mesh] Aufbau gescheitert: ${err.message}`);
      teardown(l);
      armRetry(l);
    }
  };

  const present = (l) => {
    l.present = true;
    if (!isOpen(l) && deviceId < l.peerId) void start(l, true);
  };

  return {
    /** The own devices (without this Nest) to keep a pair room with. */
    setPeers(ids) {
      const want = new Set(ids.filter((id) => typeof id === 'string' && id && id !== deviceId));
      for (const [peerId, l] of links) {
        if (want.has(peerId)) continue;
        teardown(l);
        clearTimeout(l.retry);
        line.send({ type: 'leave', roomId: l.room });
        links.delete(peerId);
        byRoom.delete(l.room);
      }
      for (const id of want) {
        if (links.has(id)) continue;
        void join(linkFor(id));
      }
    },
    /** The line came (back) online: every pair room is joined anew on it. */
    lineUp() {
      for (const l of links.values()) { l.joined = false; l.present = false; teardown(l); void join(l); }
    },
    /** A frame of the line. `true` when it was this mesh's. */
    handle(msg) {
      const room = typeof msg?.room === 'string' ? msg.room : typeof msg?.roomId === 'string' ? msg.roomId : null;
      const l = room ? byRoom.get(room) : null;
      if (!l) return false;
      if (msg.type === 'joined') { l.joined = true; if (Number(msg.peers) >= 2) present(l); return true; }
      if (msg.type === 'peer_joined') { present(l); return true; }
      if (msg.type === 'peer_left') { l.present = false; teardown(l); clearTimeout(l.retry); return true; }
      if (msg.type === 'join_rejected') { log(`[nest-mesh] Paar-Raum verweigert: ${msg.reason ?? '?'}`); return true; }
      if (typeof msg._dsrelay === 'string') { if (relay) { l.present = true; deliver(l, msg._dsrelay); } return true; }
      if (msg.type === 'offer' && typeof msg.sdp === 'string') { l.present = true; void start(l, false, msg); return true; }
      if (msg.type === 'answer' && typeof msg.sdp === 'string' && l.pc) {
        void (async () => {
          try {
            await l.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
            for (const c of l.pendingIce.splice(0)) { try { await l.pc.addIceCandidate(c); } catch { /* */ } }
          } catch { /* a stale answer */ }
        })();
        return true;
      }
      if (msg.type === 'ice' && msg.candidate) {
        if (l.pc?.remoteDescription) { void l.pc.addIceCandidate(msg.candidate).catch(() => {}); }
        else l.pendingIce.push(msg.candidate);
        return true;
      }
      return true;
    },
    /** Sends one sealed frame to `peerId` over the direct channel; `false` when none is open. */
    send(peerId, raw) {
      const l = links.get(peerId);
      if (!l || !isOpen(l)) return false;
      const parts = splitFrame(raw);
      if (!parts.length) return false;
      try { for (const p of parts) l.channel.send(p); return true; } catch { return false; }
    },
    reachable: () => [...links.values()].filter(isOpen).map((l) => l.peerId),
    close() {
      stopped = true;
      for (const l of links.values()) { teardown(l); clearTimeout(l.retry); }
    },
  };
}
