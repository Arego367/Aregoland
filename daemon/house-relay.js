// 5660a — THE HOUSE'S OWN CALL RELAY (card 6.73, plan 4724p/x piece 3d).
//
// A house call's media runs between the members' devices (mesh) or through
// the node's own video server (SFU). Until now every house call started over
// OUR relay (coturn on relay.aregoland.eu, GET /turn-credentials): the media
// was sealed, but its way passed us. Aras 5660c: nothing of a house passes us
// — the node replaces our server for the house, the relay too. LiveKit's own
// TURN does not do it: it relays only to its own SFU (newTURNRelayPolicy),
// never from device to device. So every main node with a house line runs a
// coturn of its own (installed by install.sh step 2f, like the Nest's relay
// 5584), and hands its members short-lived credentials over the house line:
//
//   in:  {type:'house_relay_ask', spaceId}
//   out: {type:'house_relay', spaceId, iceServers:[{urls:[stun…]},
//         {urls:[turn…, turn…?transport=tcp, turns…], username, credential}], ttl}
//        {type:'house_relay', spaceId, error:'relay_unavailable'}  — no relay on this node
//
// Only a member's proven line is on the house line at all (house-line-server.js);
// at most ASKS_PER_MIN asks a minute per device, over it dropped. The
// credentials are coturn's TURN REST form (use-auth-secret), as our server's
// /turn-credentials makes them: username `<expiry>:<nonce>` (a random nonce,
// never the device — the relay cannot tell who it carries), credential
// base64(HMAC-SHA1(secret, username)), valid RELAY_TTL_S. The secret stays in
// the node's environment (HOUSE_RELAY_SECRET) and coturn's config.
//
// The relay forwards to public addresses only (DENIED_PEER_RANGES, the same
// list as ours and the Nest's), so nobody reaches the node's own network over
// it. No log: coturn writes to /dev/null. The node keeps nothing but the
// minute's ask counts per device, in memory.

import { createHmac, randomBytes } from 'node:crypto';

/** How long a credential holds — our server's TURN_TTL (1 h). */
export const RELAY_TTL_S = 60 * 60;
/** Asks a device may put on the line a minute (one per call start is the use). */
export const ASKS_PER_MIN = 30;
/** The default ports (install.sh step 2f; the Nest's 5584 defaults). */
export const RELAY_DEFAULT_PORTS = Object.freeze({ port: 3478, tlsPort: 5349, minPort: 49152, maxPort: 49251 });

/**
 * Peers the relay never sends to — install.sh writes exactly these as
 * `denied-peer-ip` (house-relay.smoke.mjs holds both alike). The same list as
 * our relay and the Nest's (nest/nest-relay.js DENIED_PEER_RANGES).
 */
export const DENIED_PEER_RANGES = Object.freeze([
  '0.0.0.0-0.255.255.255',
  '10.0.0.0-10.255.255.255',
  '100.64.0.0-100.127.255.255',
  '127.0.0.0-127.255.255.255',
  '169.254.0.0-169.254.255.255',
  '172.16.0.0-172.31.255.255',
  '192.0.0.0-192.0.0.255',
  '192.168.0.0-192.168.255.255',
  '198.18.0.0-198.19.255.255',
  '224.0.0.0-255.255.255.255',
  '::1',
  '::ffff:0.0.0.0-::ffff:255.255.255.255',
  'fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
  'fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
]);

const ASK = 'house_relay_ask';
const ANSWER = 'house_relay';
const NAME = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
// 6598c (Aras Q1799): a relay with no name of its own is named by its public
// IPv4 address — then without TURN over TLS (no certificate for an address).
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function port(raw, fallback) {
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : NaN;
}

/**
 * The relay's settings from the environment, or null (this node runs none).
 * HOUSE_RELAY_SECRET (64 hex) and HOUSE_RELAY_HOST (the house line's name,
 * its certificate serves TURNS) turn it on; HOUSE_RELAY_PORT /
 * HOUSE_RELAY_TLS_PORT name other ports. Half of it set is an error.
 * 6598c: HOUSE_RELAY_HOST may be a public IPv4 address and
 * HOUSE_RELAY_TLS_PORT=0 means no TURN over TLS (`tlsPort` null) — an address
 * must go with 0, it has no certificate.
 */
export function houseRelayConfig(env) {
  const secret = env.HOUSE_RELAY_SECRET ? String(env.HOUSE_RELAY_SECRET) : '';
  const host = env.HOUSE_RELAY_HOST ? String(env.HOUSE_RELAY_HOST).toLowerCase() : '';
  if (!secret && !host) return null;
  if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error('HOUSE_RELAY_SECRET muss 64 Hex-Zeichen sein');
  const byAddress = IPV4.test(host);
  if (!byAddress && !NAME.test(host)) throw new Error(`HOUSE_RELAY_HOST muss ein Name im Internet oder eine IPv4-Adresse sein, hat ${host}`);
  const p = port(env.HOUSE_RELAY_PORT, RELAY_DEFAULT_PORTS.port);
  const tlsOff = String(env.HOUSE_RELAY_TLS_PORT ?? '').trim() === '0';
  if (byAddress && !tlsOff) throw new Error('HOUSE_RELAY_HOST als Adresse braucht HOUSE_RELAY_TLS_PORT=0 (kein Zertifikat für eine Adresse)');
  const tlsPort = tlsOff ? null : port(env.HOUSE_RELAY_TLS_PORT, RELAY_DEFAULT_PORTS.tlsPort);
  if (!Number.isInteger(p) || (tlsPort !== null && (!Number.isInteger(tlsPort) || p === tlsPort))) {
    throw new Error('HOUSE_RELAY_PORT / HOUSE_RELAY_TLS_PORT müssen zwei verschiedene Portnummern sein');
  }
  return { secret, host, port: p, tlsPort };
}

/**
 * The ICE servers a member's device gets: the relay's STUN, and its TURN with
 * a fresh credential (TURN REST form, as our /turn-credentials).
 */
export function relayIceServers(relay, { now = Date.now(), nonce = randomBytes(8).toString('hex'), ttl = RELAY_TTL_S } = {}) {
  const username = `${Math.floor(now / 1000) + ttl}:${nonce}`;
  const credential = createHmac('sha1', relay.secret).update(username).digest('base64');
  const h = relay.host;
  return {
    ttl,
    iceServers: [
      { urls: [`stun:${h}:${relay.port}`] },
      { urls: [`turn:${h}:${relay.port}`, `turn:${h}:${relay.port}?transport=tcp`, ...(relay.tlsPort ? [`turns:${h}:${relay.tlsPort}?transport=tcp`] : [])], username, credential },
    ],
  };
}

/**
 * The house line's relay asks. `relay` = houseRelayConfig(...) or null.
 * Returns { onFrame(deviceId, msg, line) → true when it was an ask, resetRate() }.
 */
export function createHouseRelay({ spaceId, relay, now = () => Date.now(), log = () => {} }) {
  const rate = new Map(); // deviceId → times of the last minute's asks
  function allowed(deviceId) {
    const t = now();
    const list = (rate.get(deviceId) ?? []).filter((x) => t - x < 60_000);
    if (list.length >= ASKS_PER_MIN) { rate.set(deviceId, list); return false; }
    list.push(t);
    rate.set(deviceId, list);
    return true;
  }
  return {
    onFrame(deviceId, msg, line) {
      if (msg?.type !== ASK) return false;
      if (String(msg.spaceId ?? '') !== spaceId) return true;
      if (!allowed(deviceId)) { log('[line] Relay-Frage über der Minutengrenze verworfen'); return true; }
      const body = relay ? relayIceServers(relay, { now: now() }) : { error: 'relay_unavailable' };
      try { line.send(JSON.stringify({ type: ANSWER, spaceId, ...body })); } catch { /* gone */ }
      return true;
    },
    /** For the tests: forget the minute's counts. */
    resetRate: () => rate.clear(),
  };
}
