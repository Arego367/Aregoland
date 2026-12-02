// 5660a — the house's own call relay (house-relay.js, card 6.73).
//
//   * the settings: off without both, a bad secret / name / port refused,
//     default ports, own ports;
//   * the credentials: TURN REST form (`<expiry>:<nonce>`, HMAC-SHA1 of the
//     node's secret, base64), STUN + TURN UDP/TCP + TURNS under the house
//     line's name, ttl 1 h, no device id in the username;
//   * the line: an ask in this house gets the answer on the asking line only,
//     another house's ask nothing, a node without relay `relay_unavailable`,
//     over ASKS_PER_MIN a minute nothing, other frames are not taken;
//   * install.sh writes exactly DENIED_PEER_RANGES as denied-peer-ip, the
//     same list as the Nest's relay (nest/nest-relay.js).
//
// Run: `node daemon/house-relay.smoke.mjs`.

import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { houseRelayConfig, relayIceServers, createHouseRelay, ASKS_PER_MIN, RELAY_TTL_S, DENIED_PEER_RANGES } from './house-relay.js';
import { DENIED_PEER_RANGES as NEST_DENIED } from './nest/nest-relay.js';

let ok = 0, fail = 0;
function check(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); }
}
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

const SECRET = 'ab'.repeat(32);
const SPACE = 'space-1';

// ── settings ──
check(houseRelayConfig({}) === null, 'no HOUSE_RELAY_ settings → no relay');
check(throws(() => houseRelayConfig({ HOUSE_RELAY_SECRET: SECRET })), 'secret without name → refused');
check(throws(() => houseRelayConfig({ HOUSE_RELAY_HOST: 'haus.example.de' })), 'name without secret → refused');
check(throws(() => houseRelayConfig({ HOUSE_RELAY_SECRET: 'short', HOUSE_RELAY_HOST: 'haus.example.de' })), 'a short secret → refused');
check(throws(() => houseRelayConfig({ HOUSE_RELAY_SECRET: SECRET, HOUSE_RELAY_HOST: '10.0.0.1' })), 'an address instead of a name → refused');
check(throws(() => houseRelayConfig({ HOUSE_RELAY_SECRET: SECRET, HOUSE_RELAY_HOST: 'haus.example.de', HOUSE_RELAY_PORT: '70000' })), 'a port out of range → refused');
check(throws(() => houseRelayConfig({ HOUSE_RELAY_SECRET: SECRET, HOUSE_RELAY_HOST: 'haus.example.de', HOUSE_RELAY_PORT: '5349' })), 'TURN and TURNS on one port → refused');
const cfg = houseRelayConfig({ HOUSE_RELAY_SECRET: SECRET, HOUSE_RELAY_HOST: 'Haus.Example.de' });
check(cfg && cfg.port === 3478 && cfg.tlsPort === 5349 && cfg.host === 'haus.example.de', 'default ports 3478/5349, the name lower-case');
const own = houseRelayConfig({ HOUSE_RELAY_SECRET: SECRET, HOUSE_RELAY_HOST: 'haus.example.de', HOUSE_RELAY_PORT: '3479', HOUSE_RELAY_TLS_PORT: '5350' });
check(own.port === 3479 && own.tlsPort === 5350, 'own ports taken');

// ── credentials ──
const now = 1_800_000_000_000;
const ans = relayIceServers(cfg, { now, nonce: '0011223344556677' });
const turn = ans.iceServers.find((s) => s.username);
check(ans.ttl === RELAY_TTL_S && RELAY_TTL_S === 3600, 'ttl 1 h');
check(ans.iceServers[0].urls.length === 1 && ans.iceServers[0].urls[0] === 'stun:haus.example.de:3478', 'STUN under the house line name');
check(turn.urls.join(' ') === 'turn:haus.example.de:3478 turn:haus.example.de:3478?transport=tcp turns:haus.example.de:5349?transport=tcp', 'TURN UDP, TCP and TURNS');
check(turn.username === `${now / 1000 + 3600}:0011223344556677`, 'username = expiry:nonce, no device');
check(turn.credential === createHmac('sha1', SECRET).update(turn.username).digest('base64'), 'credential = coturn use-auth-secret HMAC-SHA1');
const a2 = relayIceServers(cfg, { now });
check(a2.iceServers[1].username !== relayIceServers(cfg, { now }).iceServers[1].username, 'a fresh nonce each time');

// ── the line ──
function fakeLine() { const sent = []; return { sent, send: (t) => sent.push(JSON.parse(t)) }; }
let t = now;
const relay = createHouseRelay({ spaceId: SPACE, relay: cfg, now: () => t });
const la = fakeLine(); const lb = fakeLine();
check(relay.onFrame('AC-A', { type: 'house_relay_ask', spaceId: SPACE }, la) === true, 'an ask is taken');
check(la.sent.length === 1 && la.sent[0].type === 'house_relay' && la.sent[0].spaceId === SPACE && la.sent[0].iceServers.length === 2, 'the answer on the asking line');
check(lb.sent.length === 0, 'no other line hears it');
const lc = fakeLine();
check(relay.onFrame('AC-A', { type: 'house_relay_ask', spaceId: 'other' }, lc) === true && lc.sent.length === 0, "another house's ask: taken, no answer");
check(relay.onFrame('AC-A', { type: 'space_call_sdp', spaceId: SPACE }, lc) === false, 'other frames are not taken');
relay.resetRate();
const lr = fakeLine();
for (let i = 0; i < ASKS_PER_MIN + 5; i++) relay.onFrame('AC-R', { type: 'house_relay_ask', spaceId: SPACE }, lr);
check(lr.sent.length === ASKS_PER_MIN, `at most ${ASKS_PER_MIN} answers a minute per device`);
t += 61_000;
relay.onFrame('AC-R', { type: 'house_relay_ask', spaceId: SPACE }, lr);
check(lr.sent.length === ASKS_PER_MIN + 1, 'the next minute it answers again');
const none = createHouseRelay({ spaceId: SPACE, relay: null });
const ln = fakeLine();
none.onFrame('AC-A', { type: 'house_relay_ask', spaceId: SPACE }, ln);
check(ln.sent.length === 1 && ln.sent[0].error === 'relay_unavailable' && !ln.sent[0].iceServers, 'a node without relay says relay_unavailable');

// ── the installer's list ──
const install = readFileSync(new URL('./install.sh', import.meta.url), 'utf8');
const written = [...install.matchAll(/^denied-peer-ip=(.+)$/gm)].map((m) => m[1]);
check(JSON.stringify(written) === JSON.stringify([...DENIED_PEER_RANGES]), 'install.sh writes exactly DENIED_PEER_RANGES');
check(JSON.stringify([...NEST_DENIED]) === JSON.stringify([...DENIED_PEER_RANGES]), "the same list as the Nest's relay");
check(/^log-file=\/dev\/null$/m.test(install) && /^no-tcp-relay$/m.test(install), 'install.sh: no log, no TCP relay');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
