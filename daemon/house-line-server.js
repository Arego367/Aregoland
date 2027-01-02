// 5523a — THE HOUSE LINE ON THE NODE (card 6.73, plan 4724p/x piece 1).
//
// A house's traffic is to leave our server (Aras 4724w: nothing of a house
// passes us). The first piece: the house's main node gets a line of its own —
// HTTPS + WSS on a port of its own — where the house's members log in and stay
// connected, as they do at our signaling server today. What travels over the
// line comes with the next piece (5524); here stand the door, the login and
// the lines the node holds.
//
// THE LOGIN is our server's line-bound session proof (`auth_v: 3`, 2955bq,
// `verifyLineSessionProof` in signaling-server/server.js), word for word:
//   1. `{type:'auth_challenge_request'}` → `{type:'auth_challenge', nonce}` —
//      a nonce for THIS line;
//   2. `{type:'auth', deviceId, publicKeyJwk, auth_v:3, signature, timestamp,
//      session_jwk, binding, frame_key?}` — the identity (self-certifying key,
//      raw ECDSA or a passkey assertion) signs
//      `aregoland/ws-session/v1|<id>|<x>|<y>|<ts>` naming a session key; the
//      session key (plain ECDSA) signs
//      `aregoland/ws-bind/v1|<id>|<nonce>|auth|<frame_key>`.
// A captured frame carries its own line's nonce and proves nothing here.
//
// 7347: that proof names nobody it is for. A node that hands on a nonce of OUR
// server gets a login of the member there. So a member's line has a form of its
// own, `{type:'auth_house', …}`: the same fields, but the session key signs
// `aregoland/house-bind/v1|<id>|<node_id>|<HOUSE_LINE_URL>|<nonce>`, worth
// nothing at our server or at any other node. `auth` is still taken from apps
// that do not know the new form yet.
//
// WHO GETS IN: a device of a member of THIS house as the node's checked house
// state names it (house-state.js; a member's further devices count through
// their signed device list), and before the node has its first state, the
// founder the server named at the node's login. Anyone else is turned away
// with `auth_error` (`not_member`) and the line closes. When a member leaves
// the house, the node's next state closes their lines (`setHouseState`).
//
// 5530du: A GUEST OF THE HOUSE'S CALL is no member and gets a line all the
// same when a participant let that device into the running call (`guestSeat`,
// house-call-line.js). 5530ey: with a proof of its own, `{type:'auth_guest', …}`
// — the same fields, but the session key signs
// `aregoland/house-guest-bind/v1|<id>|<node_id>|<HOUSE_LINE_URL>|<nonce>`: the
// guest got this address from a ring, so what he signs must be worth nothing at
// our server or at any other node. A guest never gets in with `auth`, and
// `auth_guest` never opens a member's line. His line is kept apart from
// the members' (`guestLinesOf`; none of the house's kinds reaches it), its
// frames go to `onGuestFrame` alone, and it closes with his seat.
//
// 5530dv: ANOTHER SERVER OF THIS HOUSE (house-peer-line.js) proves itself with
// its node key: `{type:'auth_node', node_id, signature}` over the line's nonce
// (`nodeBindText`), checked against the key in the house's node list
// (`peerNode`). Its line is no member's: its frames go to `onPeerFrame` alone.
//
// 5530v: a notice that waited for its person (`waiting`, house-held.js) goes
// out at the next proven login — behind `auth_ok` to a member, before
// `not_member` to somebody the house let go. It counts as read when the ping
// behind it comes back.
//
// What the node keeps: the open lines in memory, nothing on disk, and it
// writes no address of anyone anywhere (3510ai).

import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createSecureContext } from 'node:tls';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ReceiveBudget, WebSocketServer, OPEN } from './websocket-server.js';
import { isKeySelfCertifying, verifyAnyIdentitySignature } from './member-bundle.js';
import { verifyData } from './house-keys.js';
import { findSpaceMember } from './house-view.js';
import { nodeBindText } from './house-servers.js';

/**
 * 5530ld: which house refuses, for whoever knows its id already — a stranger
 * reads nothing out of it. A server that serves another house now answers a
 * member of the old one with `not_member` too; without this the app took it for
 * the old house's word and told the member that they are out.
 */
export const refusingHouse = (nonce, spaceId) => createHash('sha256').update(`aregoland/house-refusal/v1|${nonce}|${spaceId}`).digest('hex');

/** The session certificate's age window — the server's (4117, `wsSessionCertInWindow`). */
export const SESSION_CERT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_CERT_MAX_AHEAD_MS = 5 * 60 * 1000;
/** A line that has not proven itself by then is closed. */
export const LOGIN_WINDOW_MS = 30_000;
/**
 * One message on the line; the house kinds of 5524 set their own caps below it.
 * 5530ac: as large as at our server (`WS_FRAME_MAX`): a file below 8 MiB
 * (`CHUNKED_MIN_BYTES`, the app's space-chat-files.ts) travels sealed inside
 * its post, base64 twice. At 4 MiB such a post ended the sender's line.
 * Whoever raises `CHUNKED_MIN_BYTES` raises this line with it. A member hears
 * the number in `auth_ok` (`max_frame`) and sends nothing larger.
 */
export const MAX_PAYLOAD = Math.ceil(8 * 1024 * 1024 * 16 / 9) + 256 * 1024;
/** 5530ac: what all lines together may hold of frames still arriving — four of the largest, the last one's room kept for small frames (2320). */
export const RECEIVING_MAX = 4 * MAX_PAYLOAD;
/** Lines of one device at once (tabs, a reconnect still closing). */
export const LINES_PER_DEVICE = 8;
/** All lines of the node; MAX_MEMBERS (5000) × a few devices, and a bound. */
export const LINES_MAX = 20_000;
/** Ping every so often; a line that did not answer the last one is gone. */
export const PING_EVERY_MS = 30_000;

/** 5530v: this long a refused person's line waits until they have read their notices. */
export const NOTICE_READ_WAIT_MS = 5_000;

/** Close codes the app reads apart (as at our server: 4001 no proof, 4003 not let in). */
export const CLOSE_NO_PROOF = 4001;
export const CLOSE_NOT_MEMBER = 4003;
export const CLOSE_FULL = 4008;

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

function inWindow(tsNum, now) {
  const age = now - tsNum;
  return Number.isFinite(tsNum) && age <= SESSION_CERT_MAX_AGE_MS && age >= -SESSION_CERT_MAX_AHEAD_MS;
}

/**
 * The line-bound session proof of an `auth` frame — the server's
 * `verifyLineSessionProof` with the purpose `auth`. True only when the frame
 * proves `msg.deviceId` on the line that was given `nonce`.
 */
export async function verifyLineProof(msg, nonce, { now = Date.now() } = {}) {
  return verifyBoundProof(msg, nonce, now, (id, frameKey) => `aregoland/ws-bind/v1|${id}|${nonce}|auth|${frameKey}`);
}

/** 7347: the proof of an `auth_house` frame, a member's, made for this node at this address (see the head). */
export async function verifyHouseLineProof(msg, nonce, { nodeId, url, now = Date.now() }) {
  if (!nodeId || !url) return false;
  return verifyBoundProof(msg, nonce, now, (id) => `aregoland/house-bind/v1|${id}|${nodeId}|${url}|${nonce}`);
}

/** 5530ey: the proof of an `auth_guest` frame, made for this node at this address (see the head). */
export async function verifyGuestLineProof(msg, nonce, { nodeId, url, now = Date.now() }) {
  if (!nodeId || !url) return false;
  return verifyBoundProof(msg, nonce, now, (id) => `aregoland/house-guest-bind/v1|${id}|${nodeId}|${url}|${nonce}`);
}

async function verifyBoundProof(msg, nonce, now, text) {
  if (!nonce || !msg || msg.auth_v !== 3) return false;
  const deviceId = typeof msg.deviceId === 'string' ? msg.deviceId.slice(0, 64) : '';
  const sig = typeof msg.signature === 'string' ? msg.signature : null;
  const binding = typeof msg.binding === 'string' ? msg.binding : null;
  const ts = msg.timestamp != null ? String(msg.timestamp) : null;
  const sj = msg.session_jwk;
  const frameKey = typeof msg.frame_key === 'string' ? msg.frame_key : '';
  if (!deviceId || !sig || !binding || binding.length > 200 || !ts) return false;
  if (!inWindow(Number(ts), now)) return false;
  if (!sj || typeof sj !== 'object' || sj.kty !== 'EC' || sj.crv !== 'P-256'
    || typeof sj.x !== 'string' || typeof sj.y !== 'string' || sj.x.length > 64 || sj.y.length > 64) return false;
  if (!msg.publicKeyJwk || typeof msg.publicKeyJwk !== 'object') return false;
  if (!await isKeySelfCertifying(deviceId, msg.publicKeyJwk)) return false;
  if (!await verifyAnyIdentitySignature(msg.publicKeyJwk, sig,
    `aregoland/ws-session/v1|${deviceId}|${sj.x}|${sj.y}|${ts}`)) return false;
  // The session key is a plain software key: never a passkey form (verifyData refuses it).
  return verifyData({ kty: 'EC', crv: 'P-256', x: sj.x, y: sj.y }, binding,
    text(deviceId, frameKey));
}

/** 5530x: the answer to a member the house has banned (house-bans.js). */
/** 5530ip: `until` = the ban's end; without it the ban has none. */
const banned = (until) => ({ type: 'auth_error', error: 'banned', ...(until ? { until } : {}) });

/**
 * Is `deviceId` let onto this house's line? A device of a member in the
 * node's checked house state; before the first state, the founder the server
 * named at the node's login (`anchor`).
 */
export function isHouseDevice(state, anchor, deviceId) {
  if (!deviceId) return false;
  if (state && Array.isArray(state.members)) {
    if (findSpaceMember(state.members, deviceId)) return true;
    // A member entry may spell the id as `AC-…` or plain hex.
    const hex = idHex(deviceId);
    return state.members.some((m) => idHex(m?.deviceId) === hex
      || m?.memberDevices?.devices?.some((d) => idHex(d?.deviceId) === hex));
  }
  // No state yet: the founder's side as our server named it at login.
  return (Array.isArray(anchor) ? anchor : [anchor]).some((id) => !!id && idHex(id) === idHex(deviceId));
}

/**
 * Starts the house line. `tls` = { certFile, keyFile } makes it HTTPS/WSS (the
 * installer's certificate from the EU CA Actalis, 5566/5760); without it the door speaks
 * plain HTTP — for a TLS front on the same machine and for tests only.
 * `houseState()` gives the node's checked state (or null), `anchor()` the
 * founder named at login. `url` is the address members and guests dial
 * (`HOUSE_LINE_URL`); without it neither `auth_house` (7347) nor a guest (5530ey) is let in. `onFrame(deviceId, msg, line, text)` gets every
 * frame of a proven line with its text as it came (5642a hangs the house's
 * rooms there, house-rooms.js); `onClose(line)` hears a proven line go, `onOpen(deviceId)` a member's come.
 */
export function startHouseLineServer({
  port, host = '0.0.0.0', tls = null, spaceId, nodeId, url = null,
  houseState = () => null, anchor = () => null,
  isBanned = () => false, banEnd = () => null, waiting = () => null, onFrame = () => {},
  guestSeat = () => null, onGuestFrame = () => {}, onClose = () => {}, onOpen = () => {}, onLines = () => {},
  peerNode = () => null, onPeer = () => {}, onPeerFrame = () => {}, onPeerClose = () => {},
  now = () => Date.now(), log = () => {},
  pingEveryMs = PING_EVERY_MS, loginWindowMs = LOGIN_WINDOW_MS,
}) {
  /** deviceId → Set of proven lines */
  const lines = new Map();
  let lineCount = 0;
  /** 5530du: deviceId → Set of proven lines of call guests, never among `lines` */
  const guestLines = new Map();

  const context = () => createSecureContext({ cert: readFileSync(tls.certFile), key: readFileSync(tls.keyFile) });
  let current = tls ? context() : null;

  // The one plain HTTP answer: what this door is, for the installer's and the
  // founder's reachability check (5566, 5528). It names the house — its
  // address stands in the house record anyway (5567).
  const handle = (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
    if ((req.method === 'GET' || req.method === 'HEAD') && path === '/house-line') {
      res.writeHead(200, headers);
      res.end(JSON.stringify({ service: 'aregoland-house-line', v: 1, space_id: spaceId, node_id: nodeId }));
      return;
    }
    res.writeHead(404, headers);
    res.end(JSON.stringify({ error: 'not_found' }));
  };
  const server = tls
    ? createHttpsServer({ SNICallback: (_name, cb) => cb(null, current) }, handle)
    : createHttpServer(handle);
  server.on('tlsClientError', () => {}); // a scanner's broken handshake — nothing to say
  const wss = new WebSocketServer({
    server, maxPayload: MAX_PAYLOAD,
    receiveBudget: new ReceiveBudget({ max: RECEIVING_MAX, reserve: MAX_PAYLOAD }),
  });

  const report = () => { try { onLines({ devices: lines.size, lines: lineCount }); } catch { /* a counter only */ } };

  function keep(deviceId, ws) {
    const kept = ws._callGuest ? guestLines : lines;
    let set = kept.get(deviceId);
    if (!set) { set = new Set(); kept.set(deviceId, set); }
    if (set.size >= LINES_PER_DEVICE) {
      // The oldest goes — a reconnect must not be locked out by its own dead lines.
      const oldest = set.values().next().value;
      set.delete(oldest);
      lineCount--;
      try { oldest.close(CLOSE_FULL, 'replaced'); } catch { /* gone */ }
    }
    set.add(ws);
    lineCount++;
    report();
  }

  function forget(ws) {
    const id = ws._houseDevice;
    if (!id) return;
    try { onClose(ws); } catch { /* a listener only */ }
    ws._houseDevice = null;
    const kept = ws._callGuest ? guestLines : lines;
    const set = kept.get(id);
    if (set?.delete(ws)) {
      lineCount--;
      if (set.size === 0) kept.delete(id);
      report();
    }
  }

  /** 5530dv: the proof of another server of this house; its node or null. */
  async function provenPeer(msg, nonce) {
    const id = typeof msg.node_id === 'string' ? msg.node_id.slice(0, 80) : '';
    const peer = id && url && nonce ? peerNode(id) : null;
    if (!peer || typeof msg.signature !== 'string' || msg.signature.length > 200) return null;
    return await verifyData(peer.key, msg.signature, nodeBindText(id, nodeId, url, nonce)) ? peer : null;
  }

  wss.on('connection', (ws) => {
    if (lineCount + wss.clients.size > LINES_MAX * 2) { ws.close(CLOSE_FULL, 'full'); return; }
    ws._nonce = null;
    ws._houseDevice = null;
    ws._alive = true;
    ws._checking = false;
    const loginTimer = setTimeout(() => { if (!ws._houseDevice && !ws._peerNode) ws.close(CLOSE_NO_PROOF, 'no proof'); }, loginWindowMs);
    loginTimer.unref?.();
    const send = (obj) => { if (ws.readyState === OPEN) ws.send(JSON.stringify(obj)); };

    /** 5530v: sends what waited for this person; resolves when it was read (or the wait is over). */
    const handOver = (deviceId, member) => new Promise((resolve) => {
      let held = null;
      try { held = waiting(deviceId, { member }); } catch (err) { log(`[line] Wartendes nicht gelesen: ${err.message}`); }
      if (!held?.frames.length) { resolve(); return; }
      const mark = randomBytes(12);
      const done = () => { clearTimeout(timer); ws.off('pong', onPong); ws.off('close', done); resolve(); };
      const onPong = (payload) => {
        if (!payload || !mark.equals(payload)) return;
        try { held.read(); } catch { /* it goes out again next time */ }
        done();
      };
      const timer = setTimeout(done, NOTICE_READ_WAIT_MS);
      timer.unref?.();
      ws.on('pong', onPong);
      ws.on('close', done);
      for (const f of held.frames) ws.send(f);
      ws.ping(mark);
    });

    ws.on('pong', () => { ws._alive = true; });
    ws.on('error', () => {}); // the close below tidies up
    ws.on('close', () => { clearTimeout(loginTimer); if (ws._peerNode) onPeerClose(ws._peerNode, ws); else forget(ws); });
    ws.on('message', async (data) => {
      let msg;
      const text = typeof data === 'string' ? data : data.toString('utf8');
      try { msg = JSON.parse(text); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'auth_challenge_request') {
        ws._nonce = randomBytes(18).toString('base64url');
        send({ type: 'auth_challenge', nonce: ws._nonce });
        return;
      }
      if (ws._peerNode) {
        if (msg.type === 'ping') { send({ type: 'pong' }); return; }
        try { onPeerFrame(ws._peerNode, msg, ws); } catch (err) { log(`[server] Rahmen nicht verarbeitet: ${err.message}`); }
        return;
      }
      if (msg.type === 'auth_node') {
        if (ws._houseDevice || ws._checking) return;
        ws._checking = true;
        const peer = await provenPeer(msg, ws._nonce).catch(() => null);
        if (ws.readyState !== OPEN) return;
        if (!peer) { send({ type: 'auth_error', error: 'unknown_node' }); ws.close(CLOSE_NO_PROOF, 'unknown node'); return; }
        clearTimeout(loginTimer);
        ws._peerNode = peer.nodeId;
        send({ type: 'auth_ok', proven: true, space_id: spaceId, node_id: nodeId });
        onPeer(peer, ws);
        return;
      }
      if (msg.type === 'auth' || msg.type === 'auth_house' || msg.type === 'auth_guest') {
        const asGuest = msg.type === 'auth_guest';
        if (ws._houseDevice || ws._checking) return; // one identity per line
        ws._checking = true;
        const deviceId = typeof msg.deviceId === 'string' ? msg.deviceId.slice(0, 64) : '';
        let proven = false;
        try {
          proven = asGuest ? await verifyGuestLineProof(msg, ws._nonce, { nodeId, url, now: now() })
            : msg.type === 'auth_house' ? await verifyHouseLineProof(msg, ws._nonce, { nodeId, url, now: now() })
              : await verifyLineProof(msg, ws._nonce, { now: now() });
        } catch { proven = false; }
        if (ws.readyState !== OPEN) return;
        if (!proven) {
          send({ type: 'auth_error', error: 'invalid_proof' });
          ws.close(CLOSE_NO_PROOF, 'invalid proof');
          return;
        }
        if (asGuest) {
          // 5530du: let into the running call — his seat alone counts here, not the roster.
          const guest = !isBanned(deviceId) ? guestSeat(deviceId) : null;
          if (!guest) {
            send({ type: 'auth_error', error: 'not_member' });
            ws.close(CLOSE_NOT_MEMBER, 'no call seat');
            return;
          }
          clearTimeout(loginTimer);
          ws._checking = false;
          ws._callGuest = true;
          ws._houseDevice = deviceId;
          keep(deviceId, ws);
          send({ type: 'auth_ok', proven: true, space_id: spaceId, node_id: nodeId, call_guest: true, levels: guest.levels });
          return;
        }
        let state = null;
        try { state = await houseState(); } catch { state = null; }
        if (ws.readyState !== OPEN) return;
        const inRoster = isHouseDevice(state, anchor(), deviceId);
        if (!inRoster || isBanned(deviceId)) {
          await handOver(deviceId, false); // 5530v: `_checking` stays, so nothing else starts here
          if (ws.readyState !== OPEN) return;
          // 5530w: `house_known` — said by a node that holds the house; without it
          // (no state yet, the house closed) the refusal proves nothing.
          // 5530x: somebody banned still stands in the roster — a word of its own,
          // since `not_member` would end a leave of theirs as if it had been applied.
          send({
            ...(inRoster ? banned(banEnd(deviceId)) : { type: 'auth_error', error: 'not_member', ...(state ? { house_known: true } : {}) }),
            house: refusingHouse(ws._nonce, spaceId),
          });
          ws.close(CLOSE_NOT_MEMBER, 'not a member');
          return;
        }
        clearTimeout(loginTimer);
        ws._checking = false;
        ws._houseDevice = deviceId;
        keep(deviceId, ws);
        send({ type: 'auth_ok', proven: true, space_id: spaceId, node_id: nodeId, max_frame: MAX_PAYLOAD, house_known: !!state }); // 5530ac: false → the founder's app brings the house
        void handOver(deviceId, true);
        try { onOpen(deviceId); } catch (err) { log(`[line] ${err.message}`); }
        return;
      }
      if (!ws._houseDevice) {
        send({ type: 'auth_error', error: 'auth_required' });
        return;
      }
      if (msg.type === 'ping') { send({ type: 'pong' }); return; }
      try { await (ws._callGuest ? onGuestFrame : onFrame)(ws._houseDevice, msg, ws, text); } catch (err) { log(`[line] Rahmen nicht verarbeitet: ${err.message}`); }
    });
  });

  // A line whose peer went away without a word (a phone in a tunnel) answers
  // no ping; it is closed at the next round.
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws._alive) { try { ws.terminate(); } catch { /* gone */ } continue; }
      ws._alive = false;
      try { ws.ping(); } catch { /* gone */ }
    }
  }, pingEveryMs);
  pinger.unref?.();

  server.listen(port, host);

  const sameDevice = (map, deviceId) => {
    const direct = map.get(deviceId);
    if (direct) return [...direct];
    const want = idHex(deviceId);
    if (!want) return [];
    for (const [id, set] of map) if (idHex(id) === want) return [...set];
    return [];
  };

  return {
    server,
    /** Every proven line of `deviceId` gets `frame`; how many did. */
    sendTo(deviceId, frame) {
      const set = lines.get(deviceId);
      if (!set) return 0;
      const text = typeof frame === 'string' ? frame : JSON.stringify(frame);
      let n = 0;
      for (const ws of set) if (ws.readyState === OPEN) { ws.send(text); n++; }
      return n;
    },
    /**
     * 5643a: the lines of `deviceId` (as the house state or an envelope names
     * it, `AC-…` or bare hex alike), for the house sync's hand-over.
     */
    linesOf: (deviceId) => sameDevice(lines, deviceId),
    /** 5530du: the lines of `deviceId` as a guest of the call — for the call's frames only. */
    guestLinesOf: (deviceId) => sameDevice(guestLines, deviceId),
    /** 5530du: closes every guest line whose seat is gone. */
    dropGuests() {
      for (const [id, set] of [...guestLines]) {
        if (!isBanned(id) && guestSeat(id)) continue;
        for (const ws of [...set]) {
          forget(ws);
          try { ws.close(CLOSE_NOT_MEMBER, 'no call seat'); } catch { /* gone */ }
        }
      }
    },
    /** 5530dv: closes the lines of servers the house no longer names. */
    dropPeers() {
      for (const ws of wss.clients) if (ws._peerNode && !peerNode(ws._peerNode)) { try { ws.close(CLOSE_NOT_MEMBER, 'unknown node'); } catch { /* gone */ } }
    },
    /** The devices with at least one open line. */
    devices: () => [...lines.keys()],
    count: () => ({ devices: lines.size, lines: lineCount }),
    /**
     * The node took a new house state: whoever is no longer a member of the
     * house loses their line now, not at their next login.
     */
    setHouseState(state) {
      for (const [id, set] of [...lines]) {
        if (isHouseDevice(state, anchor(), id)) continue;
        for (const ws of [...set]) {
          try { ws.send(JSON.stringify({ type: 'auth_error', error: 'not_member', ...(state ? { house_known: true } : {}) })); } catch { /* gone */ }
          forget(ws);
          try { ws.close(CLOSE_NOT_MEMBER, 'not a member'); } catch { /* gone */ }
        }
      }
    },
    /** 5530x: a new ban list — whoever it names loses their line now. */
    dropBanned() {
      for (const [id, set] of [...lines]) {
        if (!isBanned(id)) continue;
        for (const ws of [...set]) {
          try { ws.send(JSON.stringify(banned(banEnd(id)))); } catch { /* gone */ }
          forget(ws);
          try { ws.close(CLOSE_NOT_MEMBER, 'not a member'); } catch { /* gone */ }
        }
      }
    },
    /** The renewed certificate, for new connections (the renewal hook sends SIGHUP). */
    reload() {
      if (!tls) return;
      try { current = context(); log('[line] Zertifikat neu gelesen'); } catch (err) { log(`[line] Zertifikat nicht lesbar: ${err.code ?? err.message}`); }
    },
    close: () => new Promise((resolve) => {
      clearInterval(pinger);
      wss.close();
      server.close(() => resolve());
    }),
  };
}
