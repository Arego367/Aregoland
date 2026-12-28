// The Nest as a call relay (5584, Part 1 of 3 of 5349) — the rules both sides
// share: the Nest (byte-server.js, as its service user) and the root updater
// (nest-updater.js `applyRelayReal`). Card 10 „10.74 Nest — call relay".
//
// Aras decided (5349): a Nest may carry the start of its person's calls as a
// TURN relay (coturn, third-party allowed like E2E — a TURN server is beyond
// building ourselves). The media stays end-to-end encrypted (DTLS-SRTP);
// coturn only passes packets, writes no log and keeps nothing.
//
// The ports are the PERSON's decision, never ours (5349h/5349i):
//   * the installer opens no port, touches no firewall and no router;
//   * the Nest page shows which ports calls need and the person chooses:
//     „use", „off" (do not use), or other ports;
//   * ON by default (Aras 5584h/5584m, designer order 5584n): a fresh Nest
//     chooses „use" with the default ports, and a Nest whose stored choice is
//     still the old „ask" (5584a) reads as „use" — it switches on at its next
//     updater run. On a server without a firewall the relay is then reachable
//     from outside; only who holds the Nest's secret can use it. „off" is one
//     tap away on the Nest page.
//   * A Nest at home may relay too (Aras: yes, the partner may see the home IP).
//
// Who does what — the same split as the update policy (nest-update.js):
//   * The Nest stores the choice (PUT /nest/settings `relay`) and writes it as
//     `relay.json` into its own folder `<NEST_DATA_DIR>/update/`, with the
//     request `settings-now` beside it when it changed; the path unit starts
//     the root updater at once on that request (3764ah).
//   * The root updater reads it (reduced to known values, nothing passed on),
//     installs coturn when first needed, writes coturn's config and its own
//     unit `aregoland-nest-turn.service`, starts or stops it, and reports what
//     really runs as `relay` in ITS status.json. The Nest only reads that.
//   * The static-auth-secret is made at install (install.sh), or by the
//     updater on a Nest installed before 5584: `/etc/aregoland-nest-turn.secret`,
//     root:aregoland-nest 0640 — the Nest mints short-lived credentials for
//     its own devices from it (5585, `nestTurnCredentials`), it never leaves
//     the machine.
//
// No Nest-special limits: no quota, no bandwidth cap — the Nest is a device of
// its person like any other (5349a).

import { createHmac, randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { updateDirOf, writeSettingsFile } from './nest-update.js';

/** `ask` (5584a) is gone: read as the default „use", refused in a patch. */
export const RELAY_CHOICES = ['use', 'off'];

/** The ports calls need by default — the same as our own relay (Vision 1B.2D.3A The servers). */
export const RELAY_DEFAULT_PORTS = Object.freeze({ port: 3478, tlsPort: 5349, minPort: 49152, maxPort: 49251 });
/** The relay range may not be wider than this (coturn's own default range is 16383). */
export const RELAY_RANGE_MAX = 16383;

export const TURN_SECRET_FILE = '/etc/aregoland-nest-turn.secret';
export const TURN_CONF_DIR = '/etc/aregoland-nest-turn';
export const TURN_UNIT = 'aregoland-nest-turn.service';
/** Where the Nest asks „under which address do I look from outside" (our relay, STUN needs no credentials). */
export const DEFAULT_STUN_HOST = 'relay.aregoland.eu';
export const DEFAULT_STUN_PORT = 3478;
export const TURN_REALM = 'nest.aregoland';

/**
 * Peers the relay never sends to: loopback, private, link-local, CGNAT,
 * multicast — so nobody can use a home Nest to reach the home network.
 * The same list as our own relay (Vision 1B.2D.3A The servers).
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

const DEFAULT_CHOICE = Object.freeze({ choice: 'use', ...RELAY_DEFAULT_PORTS });

/**
 * Lowest port the relay may use (5901): coturn runs as a DynamicUser without
 * CAP_NET_BIND_SERVICE, so a port below 1024 is stored but coturn never starts.
 * Refused here instead of granting the capability — the relay keeps no privilege.
 */
export const RELAY_PORT_MIN = 1024;

const isPort = (n) => Number.isInteger(n) && n >= RELAY_PORT_MIN && n <= 65535;

/** Are these four ports a usable set? (all from RELAY_PORT_MIN up, two listening ports apart, range in order, not over them) */
export function portsValid({ port, tlsPort, minPort, maxPort }) {
  if (![port, tlsPort, minPort, maxPort].every(isPort)) return false;
  if (port === tlsPort) return false;
  if (minPort > maxPort || maxPort - minPort > RELAY_RANGE_MAX) return false;
  if ((port >= minPort && port <= maxPort) || (tlsPort >= minPort && tlsPort <= maxPort)) return false;
  return true;
}

/** The person's choice, reduced to known values. Anything unreadable (and the old „ask") → „use" with the default ports. */
export function normalizeRelay(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const choice = RELAY_CHOICES.includes(r.choice) ? r.choice : DEFAULT_CHOICE.choice;
  const ports = { port: r.port, tlsPort: r.tlsPort, minPort: r.minPort, maxPort: r.maxPort };
  return portsValid(ports) ? { choice, ...ports } : { choice, ...RELAY_DEFAULT_PORTS };
}

/**
 * A patch from the app, checked strictly: an unknown choice or a port set
 * that does not fit is refused (`bad_relay`), never turned into the default.
 * `{ defaults: true }` puts the four ports back to RELAY_DEFAULT_PORTS.
 * Returns the merged choice, or null.
 */
export function mergeRelayPatch(current, patch) {
  if (!patch || typeof patch !== 'object') return null;
  const next = { ...normalizeRelay(current) };
  if ('choice' in patch) { if (!RELAY_CHOICES.includes(patch.choice)) return null; next.choice = patch.choice; }
  if (patch.defaults === true) Object.assign(next, RELAY_DEFAULT_PORTS);
  for (const k of ['port', 'tlsPort', 'minPort', 'maxPort']) {
    if (k in patch) { if (!isPort(patch[k])) return null; next[k] = patch[k]; }
  }
  return portsValid(next) ? next : null;
}

/** What has to be released for calls — the list the Nest page shows. */
export function neededPorts(choice) {
  const c = normalizeRelay(choice);
  return [
    { port: String(c.port), protocol: 'udp+tcp', what: 'turn' },
    { port: String(c.tlsPort), protocol: 'tcp', what: 'turns' },
    { port: `${c.minPort}-${c.maxPort}`, protocol: 'udp', what: 'media' },
  ];
}

// ── The file between the two ────────────────────────────────────────────────

/** Nest side: writes the choice for the updater (atomically, own folder; a
 *  changed choice lays the set-up request too, 3764ah). `true` = changed. */
export function writeRelayFile(dataDir, choice) {
  return writeSettingsFile(dataDir, 'relay.json', JSON.stringify(normalizeRelay(choice)) + '\n');
}

/** Updater side: the choice as the Nest left it (reduced to known values). */
export function readRelayFile(dataDir) {
  try { return normalizeRelay(JSON.parse(readFileSync(join(updateDirOf(dataDir), 'relay.json'), 'utf8'))); }
  catch { return normalizeRelay(null); }
}

// ── What the updater writes as root ─────────────────────────────────────────

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
export const isIpv4 = (s) => typeof s === 'string' && IPV4.test(s);
export const isSecret = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

/**
 * coturn's config. `publicIp`/`localIp`: behind a home router the relay
 * addresses must be announced with the public address (`external-ip`); on a
 * machine that owns its public address the line is left out.
 * No log at all (`log-file=/dev/null`) — coturn sees every caller's address
 * and writes it nowhere. `simple-log` keeps the name as it stands: without it
 * coturn appends the date, cannot open `/dev/null_<date>.log` and puts an
 * ERROR into the journal at every start (5679f). No user database on disk: `--userdb` points into the
 * runtime folder (memory) in the unit.
 */
export function coturnConf({ choice, secret, publicIp = null, localIp = null }) {
  const c = normalizeRelay(choice);
  if (!isSecret(secret)) throw new Error('turn secret missing or unreadable');
  const lines = [
    '# Aregoland Nest (5584): the call relay. Written by the Nest updater',
    '# (nest-updater.js) from the choice on the Nest page — set it in the app, not here.',
    `listening-port=${c.port}`,
    `tls-listening-port=${c.tlsPort}`,
    `min-port=${c.minPort}`,
    `max-port=${c.maxPort}`,
  ];
  if (isIpv4(publicIp)) lines.push(isIpv4(localIp) && localIp !== publicIp ? `external-ip=${publicIp}/${localIp}` : `external-ip=${publicIp}`);
  lines.push(
    'use-auth-secret',
    `static-auth-secret=${secret}`,
    `realm=${TURN_REALM}`,
    'fingerprint',
    'no-cli',
    'no-tcp-relay',
    'no-multicast-peers',
    'no-tlsv1',
    'no-tlsv1_1',
    'no-stdout-log',
    'simple-log',
    'log-file=/dev/null',
    ...DENIED_PEER_RANGES.map((r) => `denied-peer-ip=${r}`),
  );
  return lines.join('\n') + '\n';
}

/**
 * What the unit runs before coturn (6776). coturn reads the machine's addresses
 * once, at its start. `network-online.target` can be reached before DHCP has
 * answered (seen in a Proxmox container): with no address coturn ends at once
 * (exit 255, prints its help); with only an IPv6 address it would run on
 * without IPv4. So the unit waits for the IPv4 default route, up to
 * NETWORK_WAIT_S — below the 60 s the updater gives `systemctl restart`.
 * After that: a config with `external-ip` belongs to a machine with IPv4, so
 * the start fails and systemd tries again; without one (IPv6 only) coturn starts.
 * `$$` is systemd's escape for a `$` the shell shall see.
 */
export const NETWORK_WAIT_S = 45;
const WAIT_FOR_NETWORK = `/bin/sh -c 'n=0; until grep -q "^[^*[:space:]]*[[:space:]]00000000[[:space:]]" /proc/net/route; do `
  + `n=$$((n+1)); if [ $$n -gt ${NETWORK_WAIT_S} ]; then ! grep -q "^external-ip=" "$$CREDENTIALS_DIRECTORY/turnserver.conf"; exit; fi; sleep 1; done'`;

/**
 * Our own systemd unit for coturn — never the distro's coturn.service, which
 * the updater keeps off (its default config would listen without anybody's
 * choice). DynamicUser + LoadCredential: the config with the secret and the
 * key stay root's 0600, coturn reads them from its credentials folder.
 */
export function turnUnit({ turnserver = '/usr/bin/turnserver' } = {}) {
  return [
    '[Unit]',
    '# Aregoland Nest (5584): the call relay, started and stopped by the Nest updater',
    '# from the choice on the Nest page. Card 10 „Nest — call relay".',
    'Description=Aregoland Nest — call relay (coturn)',
    'After=network-online.target',
    'Wants=network-online.target',
    '',
    '[Service]',
    'Type=simple',
    'DynamicUser=yes',
    'RuntimeDirectory=aregoland-nest-turn',
    `LoadCredential=turnserver.conf:${TURN_CONF_DIR}/turnserver.conf`,
    `LoadCredential=cert.pem:${TURN_CONF_DIR}/cert.pem`,
    `LoadCredential=key.pem:${TURN_CONF_DIR}/key.pem`,
    `ExecStartPre=${WAIT_FOR_NETWORK}`,
    `ExecStart=${turnserver} -c \${CREDENTIALS_DIRECTORY}/turnserver.conf --cert \${CREDENTIALS_DIRECTORY}/cert.pem --pkey \${CREDENTIALS_DIRECTORY}/key.pem --pidfile /run/aregoland-nest-turn/turnserver.pid --userdb /run/aregoland-nest-turn/turndb`,
    'Restart=on-failure',
    'RestartSec=10',
    'AmbientCapabilities=CAP_NET_BIND_SERVICE',
    'NoNewPrivileges=true',
    'ProtectSystem=strict',
    'ProtectHome=true',
    'PrivateTmp=true',
    'LimitNOFILE=65536',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n');
}

// ── The relay block of the updater's status.json ─────────────────────────────
//
// `relay` in status.json:
//   { want, port, tlsPort, minPort, maxPort, active, publicIp, error, at }
//   want     the choice the updater last applied („use"/„off")
//   active   coturn runs (systemctl is-active) — true/false
//   publicIp the address STUN saw from outside, or null (not asked / no answer)
//   error    why the last apply failed, or null
//
// The outside check (5679) is NOT in status.json: the root updater has no
// session on our server. The Nest service asks (createRelayReach below) and
// keeps the answer in its own store (`relay_reach`); relayStateForApp joins it.

/**
 * The `relay` block the app gets on GET /nest/settings.
 *   installed  false = this Nest has no updater (before 4225v): nothing can apply the choice
 *   pending    the updater has not applied the current choice yet (it runs within seconds)
 *   running    coturn runs with the current choice
 *   through    „Anrufe laufen über dein Nest: ja/nein" — „use", it runs, and the
 *              outside check (5679) did not find a port closed.
 *   reachable  true/false/null — the outside check; closedPort the port that did not answer.
 */
export function relayStateForApp({ choice, status, reach = null }) {
  const c = normalizeRelay(choice);
  const r = status?.relay && typeof status.relay === 'object' ? status.relay : null;
  const applied = !!r && r.want === c.choice
    && (c.choice !== 'use' || (r.port === c.port && r.tlsPort === c.tlsPort && r.minPort === c.minPort && r.maxPort === c.maxPort));
  const running = applied && c.choice === 'use' && r.active === true;
  // 5679: the outside check — only an answer for the ports and the address that run now.
  const fits = running && reachFits(reach, r);
  const reachable = fits && typeof reach.reachable === 'boolean' ? reach.reachable : null;
  const closedPort = reachable === false && isPort(reach.closedPort) ? reach.closedPort : null;
  return {
    installed: !!status,
    choice: c.choice,
    port: c.port,
    tlsPort: c.tlsPort,
    minPort: c.minPort,
    maxPort: c.maxPort,
    defaults: c.port === RELAY_DEFAULT_PORTS.port && c.tlsPort === RELAY_DEFAULT_PORTS.tlsPort
      && c.minPort === RELAY_DEFAULT_PORTS.minPort && c.maxPort === RELAY_DEFAULT_PORTS.maxPort,
    needs: neededPorts(c),
    pending: !!status && !applied,
    running,
    // „Ja" only while it runs and the outside check did not find a port closed.
    through: running && reachable !== false,
    reachable,
    closedPort,
    publicIp: applied && isIpv4(r.publicIp) ? r.publicIp : null,
    error: applied && typeof r.error === 'string' && r.error ? r.error.slice(0, 200) : null,
    at: typeof r?.at === 'string' ? r.at.slice(0, 64) : null,
  };
}

// ── Credentials for the person's own devices (5585, Part 2 of 3 of 5349) ────
//
// The owner's devices ask GET /nest/turn-credentials (byte-server.js) — over
// the Nest's line or its own address, the one door every Nest request takes
// (nestFetch). The Nest mints coturn's TURN REST form from its secret, as our
// server's GET /turn-credentials does: username `<expiry>:<nonce>` (a random
// nonce, never the device — the relay cannot tell who it carries), credential
// base64(HMAC-SHA1(secret, username)), valid NEST_TURN_TTL_S. The secret never
// leaves the machine. The address is the one STUN against our relay saw
// (`publicIp` in the updater's status.json) — the relay's own outside address.
//
// Only when the relay may carry calls: the person chose „use", coturn runs
// with that choice, and the outside check (5679) did not find a port closed
// — the same „Ja" the Nest page shows (`through`). Otherwise the answer names
// why, and the device keeps our relay (Part 3 decides with its own probe).

/** How long one credential holds — the same as ours (TURN_TTL) and the node's. */
export const NEST_TURN_TTL_S = 60 * 60;

/**
 * The answer of GET /nest/turn-credentials.
 *   state   relayStateForApp(...) for this Nest
 *   secret  the static-auth-secret (TURN_SECRET_FILE) or null when unreadable
 * → { ok: true, username, credential, ttl, urls, stunUrls, publicIp }
 *   the same shape as our server's /turn-credentials, plus `publicIp`;
 * → { ok: false, error } with error one of
 *   relay_off       the person chose „off"
 *   not_running     the choice is not applied yet, coturn does not run, or no updater
 *   closed          the outside check found a port closed
 *   no_address      STUN found no outside address
 *   no_secret       the secret cannot be read
 */
export function nestTurnCredentials({ state, secret, now = Date.now(), nonce = randomBytes(8).toString('hex'), ttl = NEST_TURN_TTL_S }) {
  if (!state || state.choice !== 'use') return { ok: false, error: 'relay_off' };
  if (!state.running) return { ok: false, error: 'not_running' };
  if (!state.through) return { ok: false, error: 'closed' };
  if (!isIpv4(state.publicIp)) return { ok: false, error: 'no_address' };
  if (!isSecret(secret)) return { ok: false, error: 'no_secret' };
  const h = state.publicIp;
  const username = `${Math.floor(now / 1000) + ttl}:${nonce}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return {
    ok: true,
    username,
    credential,
    ttl,
    urls: [`turn:${h}:${state.port}`, `turn:${h}:${state.port}?transport=tcp`, `turns:${h}:${state.tlsPort}?transport=tcp`],
    stunUrls: [`stun:${h}:${state.port}`],
    publicIp: h,
  };
}

/** The secret as the Nest service may read it (root:aregoland-nest 0640), or null. */
export function readTurnSecret(file = TURN_SECRET_FILE) {
  try {
    const s = readFileSync(file, 'utf8').trim();
    return isSecret(s) ? s : null;
  } catch {
    return null;
  }
}

// ── The outside check (5679) ─────────────────────────────────────────────────
//
// Our server (POST /relay-reach, signaling-server/relay-reach.js) knocks back
// on the Nest's own address: STUN over UDP on `port`, a TCP connect on
// `tlsPort`. Only a device with a proven line may ask (x-session-token), the
// server knocks only on the address the request comes from and keeps nothing.
// The media range cannot be knocked on (coturn opens it per call only).

/** How often the same answer is asked again, and how soon after a failed ask. */
export const RELAY_REACH_RENEW_MS = 6 * 60 * 60 * 1000;
export const RELAY_REACH_RETRY_MS = 10 * 60 * 1000;
export const RELAY_REACH_STORE_KEY = 'relay_reach';

/** What an answer was asked for: the running ports and the address STUN saw. */
function reachKeyOf(r) {
  return `${isIpv4(r.publicIp) ? r.publicIp : '-'}|${r.port}|${r.tlsPort}`;
}

/** Is the kept answer one for what runs now (same ports, same public address)? */
export function reachFits(reach, r) {
  return !!reach && typeof reach === 'object' && !!r && typeof reach.key === 'string' && reach.key === reachKeyOf(r);
}

/**
 * The Nest service's side of the check. `tick()` reads the updater's
 * status.json; when the relay runs and no fitting answer is kept (new ports,
 * a new public address — i.e. after a relay apply — or older than
 * RELAY_REACH_RENEW_MS), it asks the server once and keeps the answer in the
 * store. A failed ask keeps nothing and is tried again after
 * RELAY_REACH_RETRY_MS. Never throws.
 *   serverUrl, getToken() → the line's session token or null
 *   onRefused(token) → the server answered 401; true when a fresh token is on
 *     its way — then the next tick asks again instead of waiting (5584aa)
 *   readStatus() → status.json or null;  store { get, set }
 */
export function createRelayReach({ serverUrl, getToken, onRefused, readStatus, store, fetchImpl = fetch, now = () => Date.now(), log = () => {} }) {
  let lastFail = 0;
  let busy = false;
  const kept = () => { try { return JSON.parse(store.get(RELAY_REACH_STORE_KEY) || 'null'); } catch { return null; } };
  async function tick() {
    if (busy) return 'busy';
    const r = readStatus()?.relay;
    if (!r || r.want !== 'use' || r.active !== true || !isPort(r.port) || !isPort(r.tlsPort)) return 'not-running';
    const k = kept();
    if (reachFits(k, r) && Number.isFinite(k.checkedAt) && now() - k.checkedAt < RELAY_REACH_RENEW_MS) return 'kept';
    if (lastFail && now() - lastFail < RELAY_REACH_RETRY_MS) return 'wait';
    const token = getToken();
    if (!token) return 'no-line';
    busy = true;
    try {
      const res = await fetchImpl(`${serverUrl}/relay-reach`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-session-token': token },
        body: JSON.stringify({ port: r.port, tlsPort: r.tlsPort }),
        signal: AbortSignal.timeout(15_000),
      });
      const a = await res.json().catch(() => null);
      if (res.status === 401 && onRefused(token)) return 'renewing';
      if (!res.ok || typeof a?.reachable !== 'boolean') {
        lastFail = now();
        log(`[nest-relay] outside check not answered (${res.status}${a?.error ? ` ${a.error}` : ''}).`);
        return 'failed';
      }
      const closedPort = a.reachable === false && isPort(a.closedPort) ? a.closedPort : null;
      store.set(RELAY_REACH_STORE_KEY, JSON.stringify({
        key: reachKeyOf(r), reachable: a.reachable, closedPort, family: a.family === 'ipv6' ? 'ipv6' : 'ipv4', checkedAt: now(),
      }));
      lastFail = 0;
      if (!a.reachable) log(`[nest-relay] not reachable from outside: port ${closedPort ?? '?'} closed.`);
      return a.reachable ? 'reachable' : 'closed';
    } catch (err) {
      lastFail = now();
      log(`[nest-relay] outside check failed: ${err?.message ?? err}`);
      return 'failed';
    } finally {
      busy = false;
    }
  }
  return { tick, kept };
}

// ── STUN: under which address the Nest looks from outside ────────────────────
//
// Our own tiny client (RFC 5389 Binding, IPv4) — a home Nest behind a router
// needs its public address for coturn's `external-ip`. Pure here; the socket
// is in nest-updater.js.

export const STUN_MAGIC = 0x2112a442;

/** A Binding request with the given 12-byte transaction id. */
export function stunBindingRequest(txId) {
  if (!Buffer.isBuffer(txId) || txId.length !== 12) throw new Error('stun: transaction id must be 12 bytes');
  const b = Buffer.alloc(20);
  b.writeUInt16BE(0x0001, 0);
  b.writeUInt16BE(0, 2);
  b.writeUInt32BE(STUN_MAGIC, 4);
  txId.copy(b, 8);
  return b;
}

/** A Binding success answer → the mapped IPv4 address, or null when it is not that answer. */
export function stunMappedAddress(msg, txId) {
  if (!Buffer.isBuffer(msg) || msg.length < 20) return null;
  if (msg.readUInt16BE(0) !== 0x0101 || msg.readUInt32BE(4) !== STUN_MAGIC) return null;
  if (txId && !msg.subarray(8, 20).equals(txId)) return null;
  const end = Math.min(msg.length, 20 + msg.readUInt16BE(2));
  let plain = null;
  for (let at = 20; at + 4 <= end;) {
    const type = msg.readUInt16BE(at);
    const len = msg.readUInt16BE(at + 2);
    const v = at + 4;
    if (v + len > end) break;
    if ((type === 0x0020 || type === 0x0001) && len >= 8 && msg[v + 1] === 0x01) {
      let a = msg.readUInt32BE(v + 4);
      if (type === 0x0020) a = (a ^ STUN_MAGIC) >>> 0;
      const ip = [a >>> 24, (a >>> 16) & 255, (a >>> 8) & 255, a & 255].join('.');
      if (type === 0x0020) return ip;
      plain = ip;
    }
    at = v + len + ((4 - (len % 4)) % 4);
  }
  return plain;
}

// ── One apply run (the root updater, every run and at once on a new choice) ──

/**
 * Brings the machine to the person's choice and answers the `relay` block for
 * status.json. Every outside effect comes in through `deps`, so the smoke
 * drives it without root, a package tool or systemd:
 *   turnserver()          path of coturn's program, or null when not installed
 *   installPackage()      installs coturn (+ openssl); throws when it cannot
 *   distroCoturnOff()     keeps the distro's own coturn.service disabled and stopped
 *   ensureSecret()        → the 64-hex static-auth-secret (made when missing)
 *   ensureCert()          the self-signed TLS pair for 5349 (made when missing)
 *   stun()                → public IPv4 or null;   localIp() → source IPv4 or null
 *   writeConf(text)       → true when it changed;  writeUnit(text) → true when it changed
 *   daemonReload(), restart(), stop(), isActive() → boolean, unitThere() → boolean
 * Never throws: a failing step is the block's `error`, coturn stays as it was
 * (stopped for „off").
 */
export async function runRelay({ choice, deps, at }) {
  const c = normalizeRelay(choice);
  const block = { want: c.choice, port: c.port, tlsPort: c.tlsPort, minPort: c.minPort, maxPort: c.maxPort, active: false, publicIp: null, error: null, at };
  try {
    if (c.choice !== 'use') {
      if (!(await deps.unitThere())) return block;
      await deps.stop();
      block.active = await deps.isActive();
      if (block.active) block.error = 'relay still running after stop';
      return block;
    }
    let bin = await deps.turnserver();
    if (!bin) {
      await deps.installPackage();
      bin = await deps.turnserver();
      if (!bin) throw new Error('coturn could not be installed');
    }
    await deps.distroCoturnOff();
    const secret = await deps.ensureSecret();
    await deps.ensureCert();
    let publicIp = null;
    let localIp = null;
    try { publicIp = await deps.stun(); } catch { publicIp = null; }
    try { localIp = await deps.localIp(); } catch { localIp = null; }
    block.publicIp = isIpv4(publicIp) ? publicIp : null;
    const confChanged = await deps.writeConf(coturnConf({ choice: c, secret, publicIp: block.publicIp, localIp }));
    const unitChanged = await deps.writeUnit(turnUnit({ turnserver: bin }));
    if (unitChanged) await deps.daemonReload();
    if (confChanged || unitChanged || !(await deps.isActive())) await deps.restart();
    block.active = await deps.isActive();
    if (!block.active) block.error = 'relay did not start';
  } catch (err) {
    block.error = String(err?.message ?? err).slice(0, 200);
    try { block.active = await deps.isActive(); } catch { block.active = false; }
  }
  return block;
}
