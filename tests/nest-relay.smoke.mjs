// Smoke: the Nest as a call relay, the Nest side (5584, card 10 10.74).
//
// Three layers, all real code; only systemd, the package tool and the network
// are stand-ins:
//   1. The rules (daemon/nest/nest-relay.js): the person's choice reduced to
//      known values, a patch with an unknown choice or ports that do not fit is
//      refused, the needed-ports list, coturn's config (no log, no TCP relay,
//      private peers denied, external-ip only behind a router), the unit, the
//      app block (pending until applied, „through" only when it runs), STUN.
//   2. One apply run (`runRelay`): „off" never installs or starts anything
//      and stop a running relay; „use" installs coturn when missing, keeps the
//      distro's coturn off, writes config + unit and starts it; a second run
//      with nothing changed restarts nothing; a failing step is the error.
//      And the updater carries the block into status.json on every run.
//   3. The byte server: `relay` on GET /nest/settings (default „use", 5584n),
//      PUT relay stored + laid as relay.json, a bad one 400 bad_relay; the
//      outside check's answer (5679) shows as reachable/closedPort and „Nein".
//      3764ah: a changed choice lays update/settings-now (the path unit's
//      PathExists), the updater takes it before it reads and sets the relay
//      up before the host look — a change during a run is not lost.
//   4. The outside check, Nest side (5679, `createRelayReach`): asks
//      POST /relay-reach with the line's token only while the relay runs, once
//      per ports + public address, again after a new apply; a failed ask keeps
//      nothing and waits; no line → no ask.
//
// Mutant (tests/mutants/tests/nest-relay.smoke.mjs.patch): „off" is treated
// like „use" — coturn installed and started against the person's choice; 2 goes red.
//
// Run:  npx tsx tests/nest-relay.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createCipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  normalizeRelay, mergeRelayPatch, neededPorts, coturnConf, turnUnit, relayStateForApp, runRelay, createRelayReach,
  RELAY_REACH_RENEW_MS, RELAY_REACH_RETRY_MS, RELAY_REACH_STORE_KEY,
  writeRelayFile, readRelayFile, stunBindingRequest, stunMappedAddress, STUN_MAGIC, RELAY_DEFAULT_PORTS,
} from '../daemon/nest/nest-relay.js';
import { writeStatusFile, readStatusFile, writePolicyFile, SETTINGS_REQUEST_FILE, clearSettingsRequest } from '../daemon/nest/nest-update.js';
import { runUpdater, SELF_FILES } from '../daemon/nest/nest-updater.js';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.message ?? err}`); }
}
const roots = [];
const temp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); roots.push(d); return d; };
const SECRET = 'ab'.repeat(32);
const D = RELAY_DEFAULT_PORTS;

// ── 1. The rules ──────────────────────────────────────────────────────────────
await check('1 choice: default use (5584n), old ask → use, unknown → use, bad ports → default ports', () => {
  assert.deepStrictEqual(normalizeRelay(null), { choice: 'use', ...D });
  assert.deepStrictEqual(normalizeRelay({ choice: 'ask', ...D }), { choice: 'use', ...D }, 'a Nest still on ask switches on');
  assert.deepStrictEqual(normalizeRelay({ choice: 'ja', port: 3478 }), { choice: 'use', ...D });
  assert.strictEqual(mergeRelayPatch(null, { choice: 'ask' }), null, 'ask is no choice any more');
  assert.deepStrictEqual(normalizeRelay({ choice: 'use', port: 3478, tlsPort: 3478, minPort: 1, maxPort: 2 }), { choice: 'use', ...D });
  assert.deepStrictEqual(normalizeRelay({ choice: 'off', port: 3479, tlsPort: 5350, minPort: 50000, maxPort: 50100 }),
    { choice: 'off', port: 3479, tlsPort: 5350, minPort: 50000, maxPort: 50100 });
});

await check('1 patch: strict — unknown choice, port out of range, overlap, reversed range refused', () => {
  assert.strictEqual(mergeRelayPatch(null, { choice: 'yes' }), null);
  assert.strictEqual(mergeRelayPatch(null, { port: 70000 }), null);
  assert.strictEqual(mergeRelayPatch(null, { port: '3478' }), null);
  assert.strictEqual(mergeRelayPatch(null, { tlsPort: D.port }), null, 'two listening ports the same');
  assert.strictEqual(mergeRelayPatch(null, { port: D.minPort + 1 }), null, 'listening port inside the range');
  assert.strictEqual(mergeRelayPatch(null, { minPort: 50000, maxPort: 40000 }), null);
  assert.strictEqual(mergeRelayPatch(null, { minPort: 30000, maxPort: 60000 }), null, 'range wider than 16383');
  assert.strictEqual(mergeRelayPatch(null, { tlsPort: 347 }), null, '5901: TLS port below 1024 (coturn has no bind capability)');
  assert.strictEqual(mergeRelayPatch(null, { port: 1023 }), null, '5901: listening port below 1024');
  assert.strictEqual(mergeRelayPatch(null, { minPort: 500, maxPort: 600 }), null, '5901: range below 1024');
  assert.deepStrictEqual(mergeRelayPatch(null, { tlsPort: 1024 }).tlsPort, 1024, '5901: 1024 itself is fine');
  assert.deepStrictEqual(normalizeRelay({ choice: 'use', port: 3478, tlsPort: 347, minPort: 50000, maxPort: 50010 }), { choice: 'use', ...D }, '5901: a stored 347 falls back to the default ports');
  assert.strictEqual(mergeRelayPatch(null, null), null);
  const other = mergeRelayPatch(null, { choice: 'use', port: 13478, tlsPort: 15349, minPort: 40000, maxPort: 40099 });
  assert.deepStrictEqual(other, { choice: 'use', port: 13478, tlsPort: 15349, minPort: 40000, maxPort: 40099 });
  assert.deepStrictEqual(mergeRelayPatch(other, { defaults: true }), { choice: 'use', ...D }, 'back to the defaults');
  assert.deepStrictEqual(mergeRelayPatch(other, { choice: 'off' }).port, 13478, 'off keeps the ports');
});

await check('1 needed ports: the list the page shows', () => {
  assert.deepStrictEqual(neededPorts(null), [
    { port: '3478', protocol: 'udp+tcp', what: 'turn' },
    { port: '5349', protocol: 'tcp', what: 'turns' },
    { port: '49152-49251', protocol: 'udp', what: 'media' },
  ]);
});

await check('1 coturn config: no log, no tcp relay, private peers denied, external-ip only behind a router', () => {
  const vps = coturnConf({ choice: { choice: 'use' }, secret: SECRET, publicIp: '203.0.113.7', localIp: '203.0.113.7' });
  assert.match(vps, /^listening-port=3478$/m);
  assert.match(vps, /^tls-listening-port=5349$/m);
  assert.match(vps, /^min-port=49152$/m);
  assert.match(vps, /^max-port=49251$/m);
  assert.match(vps, /^external-ip=203\.0\.113\.7$/m, 'own address: no mapping');
  assert.match(vps, /^use-auth-secret$/m);
  assert.match(vps, new RegExp(`^static-auth-secret=${SECRET}$`, 'm'));
  assert.match(vps, /^log-file=\/dev\/null$/m);
  assert.match(vps, /^no-stdout-log$/m);
  assert.match(vps, /^no-tcp-relay$/m);
  assert.match(vps, /^denied-peer-ip=192\.168\.0\.0-192\.168\.255\.255$/m);
  assert.match(vps, /^denied-peer-ip=10\.0\.0\.0-10\.255\.255\.255$/m);
  assert.doesNotMatch(vps, /quota|bps-capacity|max-bps/, 'no Nest-special limits');
  const home = coturnConf({ choice: { choice: 'use' }, secret: SECRET, publicIp: '198.51.100.4', localIp: '192.168.1.20' });
  assert.match(home, /^external-ip=198\.51\.100\.4\/192\.168\.1\.20$/m);
  assert.doesNotMatch(coturnConf({ choice: null, secret: SECRET }), /external-ip/, 'no public address known → none');
  assert.throws(() => coturnConf({ choice: null, secret: 'short' }), /secret/);
});

await check('1 unit: own unit, dynamic user, credentials, no distro config', () => {
  const u = turnUnit({ turnserver: '/usr/bin/turnserver' });
  assert.match(u, /^DynamicUser=yes$/m);
  assert.match(u, /^LoadCredential=turnserver\.conf:\/etc\/aregoland-nest-turn\/turnserver\.conf$/m);
  assert.match(u, /^ExecStart=\/usr\/bin\/turnserver -c \$\{CREDENTIALS_DIRECTORY\}\/turnserver\.conf .*--userdb \/run\/aregoland-nest-turn\/turndb$/m);
});

await check('1 app block: pending until applied, through only when it runs with the current ports', () => {
  assert.strictEqual(relayStateForApp({ choice: null, status: null }).installed, false);
  const fresh = relayStateForApp({ choice: null, status: { state: 'idle' } });
  assert.strictEqual(fresh.choice, 'use');
  assert.strictEqual(fresh.pending, true, 'updater has not looked yet');
  assert.strictEqual(fresh.through, false);
  assert.strictEqual(fresh.defaults, true);
  assert.strictEqual(fresh.reachable, null);
  const oldAsk = relayStateForApp({ choice: null, status: { relay: { want: 'ask', ...D, active: false } } });
  assert.strictEqual(oldAsk.pending, true, 'an updater block from ask is not the current choice');
  const use = { choice: 'use', ...D };
  const runBlock = { want: 'use', ...D, active: true, publicIp: '198.51.100.4', error: null, at: 't' };
  const on = relayStateForApp({ choice: use, status: { relay: runBlock } });
  assert.strictEqual(on.through, true);
  assert.strictEqual(on.pending, false);
  assert.strictEqual(on.publicIp, '198.51.100.4');
  const moved = relayStateForApp({ choice: { ...use, port: 13478 }, status: { relay: runBlock } });
  assert.strictEqual(moved.pending, true, 'new ports not applied yet');
  assert.strictEqual(moved.through, false);
  assert.strictEqual(on.reachable, null, 'not checked yet');
  const reachKey = `198.51.100.4|${D.port}|${D.tlsPort}`;
  const closed = relayStateForApp({ choice: use, status: { relay: runBlock }, reach: { key: reachKey, reachable: false, closedPort: 5349 } });
  assert.strictEqual(closed.through, false, '5679: a closed port → Nein');
  assert.strictEqual(closed.reachable, false);
  assert.strictEqual(closed.closedPort, 5349);
  const open = relayStateForApp({ choice: use, status: { relay: runBlock }, reach: { key: reachKey, reachable: true, closedPort: 3478 } });
  assert.strictEqual(open.through, true);
  assert.strictEqual(open.reachable, true);
  assert.strictEqual(open.closedPort, null, 'no closed port when reachable');
  const stale = relayStateForApp({ choice: use, status: { relay: { ...runBlock, publicIp: '198.51.100.9' } }, reach: { key: reachKey, reachable: false, closedPort: 5349 } });
  assert.strictEqual(stale.reachable, null, 'an answer for another address does not count');
  assert.strictEqual(stale.through, true);
  const fromStatus = relayStateForApp({ choice: use, status: { relay: { ...runBlock, reachable: false, closedPort: 5349 } } });
  assert.strictEqual(fromStatus.reachable, null, 'status.json carries no outside answer');
  const down = relayStateForApp({ choice: use, status: { relay: { ...runBlock, active: false, error: 'relay did not start' } } });
  assert.strictEqual(down.through, false);
  assert.strictEqual(down.error, 'relay did not start');
  const off = relayStateForApp({ choice: { choice: 'off', ...D }, status: { relay: { ...runBlock, want: 'off', active: false } } });
  assert.strictEqual(off.through, false);
  assert.strictEqual(off.pending, false);
});

await check('1 STUN: request shape, XOR-MAPPED answer, other transaction refused', () => {
  const tx = randomBytes(12);
  const req = stunBindingRequest(tx);
  assert.strictEqual(req.length, 20);
  assert.strictEqual(req.readUInt16BE(0), 0x0001);
  assert.strictEqual(req.readUInt32BE(4), STUN_MAGIC);
  // answer for 198.51.100.4:40000
  const ans = Buffer.alloc(32);
  ans.writeUInt16BE(0x0101, 0); ans.writeUInt16BE(12, 2); ans.writeUInt32BE(STUN_MAGIC, 4); tx.copy(ans, 8);
  ans.writeUInt16BE(0x0020, 20); ans.writeUInt16BE(8, 22); ans[24] = 0; ans[25] = 1;
  ans.writeUInt16BE(40000 ^ 0x2112, 26);
  ans.writeUInt32BE(((198 << 24 | 51 << 16 | 100 << 8 | 4) ^ STUN_MAGIC) >>> 0, 28);
  assert.strictEqual(stunMappedAddress(ans, tx), '198.51.100.4');
  assert.strictEqual(stunMappedAddress(ans, randomBytes(12)), null);
  assert.strictEqual(stunMappedAddress(Buffer.alloc(10), tx), null);
});

await check('1 file: relay.json written by the Nest, read by the updater', () => {
  const dir = temp('nest-relay-file-');
  assert.deepStrictEqual(readRelayFile(dir), { choice: 'use', ...D }, 'none → use');
  writeRelayFile(dir, { choice: 'use', port: 3479, tlsPort: 5350, minPort: 50000, maxPort: 50010 });
  assert.deepStrictEqual(readRelayFile(dir), { choice: 'use', port: 3479, tlsPort: 5350, minPort: 50000, maxPort: 50010 });
});

await check('1 file (3764ah): a changed choice lays the set-up request, the same choice none; the path unit waits on it with PathExists', () => {
  const dir = temp('nest-relay-req-');
  const req = join(dir, 'update', SETTINGS_REQUEST_FILE);
  assert.strictEqual(writeRelayFile(dir, { choice: 'off' }), true);
  assert.ok(existsSync(req), 'changed → request laid');
  clearSettingsRequest(dir);
  assert.strictEqual(writeRelayFile(dir, { choice: 'off' }), false);
  assert.ok(!existsSync(req), 'same content → no request (a Nest start sets nothing up)');
  assert.strictEqual(writeRelayFile(dir, { choice: 'use' }), true);
  assert.ok(existsSync(req), 'changed again → request again');
  const unit = readFileSync(new URL('../daemon/nest/aregoland-nest-update.path', import.meta.url), 'utf8');
  assert.match(unit, /^PathExists=__DATADIR__\/update\/settings-now$/m);
});

// ── 2. One apply run ──────────────────────────────────────────────────────────
function fakeHost({ installed = false, installs = true, starts = true, unit = false, active = false } = {}) {
  const calls = [];
  const st = { installed, unit, active, conf: null, unitText: null };
  const deps = {
    turnserver: async () => (st.installed ? '/usr/bin/turnserver' : null),
    installPackage: async () => { calls.push('install'); if (!installs) throw new Error('apt-get failed'); st.installed = true; },
    distroCoturnOff: async () => { calls.push('distro-off'); },
    ensureSecret: async () => { calls.push('secret'); return SECRET; },
    ensureCert: async () => { calls.push('cert'); },
    stun: async () => '198.51.100.4',
    localIp: async () => '192.168.1.20',
    writeConf: async (t) => { const ch = t !== st.conf; st.conf = t; return ch; },
    writeUnit: async (t) => { const ch = t !== st.unitText; st.unitText = t; st.unit = true; return ch; },
    unitThere: async () => st.unit,
    daemonReload: async () => { calls.push('reload'); },
    restart: async () => { calls.push('restart'); st.active = starts; },
    stop: async () => { calls.push('stop'); st.active = false; },
    isActive: async () => st.active,
  };
  return { calls, st, deps };
}

await check('2 off: nothing installed, nothing started', async () => {
  for (const choice of ['off']) {
    const h = fakeHost();
    const b = await runRelay({ choice: { choice }, deps: h.deps, at: 't' });
    assert.deepStrictEqual(h.calls, [], `${choice}: no step at all`);
    assert.strictEqual(b.want, choice);
    assert.strictEqual(b.active, false);
    assert.strictEqual(b.error, null);
  }
});

await check('2 off after use: the running relay is stopped', async () => {
  const h = fakeHost({ installed: true, unit: true, active: true });
  const b = await runRelay({ choice: { choice: 'off' }, deps: h.deps, at: 't' });
  assert.deepStrictEqual(h.calls, ['stop']);
  assert.strictEqual(b.active, false);
});

await check('2 use: installs coturn, distro unit off, config + unit, started; second run restarts nothing', async () => {
  const h = fakeHost();
  const b = await runRelay({ choice: { choice: 'use' }, deps: h.deps, at: 't' });
  assert.deepStrictEqual(h.calls, ['install', 'distro-off', 'secret', 'cert', 'reload', 'restart']);
  assert.strictEqual(b.active, true);
  assert.strictEqual(b.error, null);
  assert.strictEqual(b.publicIp, '198.51.100.4');
  assert.match(h.st.conf, /^external-ip=198\.51\.100\.4\/192\.168\.1\.20$/m);
  h.calls.length = 0;
  await runRelay({ choice: { choice: 'use' }, deps: h.deps, at: 't2' });
  assert.deepStrictEqual(h.calls, ['distro-off', 'secret', 'cert'], 'nothing changed → no restart');
  h.calls.length = 0;
  await runRelay({ choice: { choice: 'use', port: 13478, tlsPort: 15349, minPort: 40000, maxPort: 40099 }, deps: h.deps, at: 't3' });
  assert.ok(h.calls.includes('restart'), 'other ports → restart');
  assert.match(h.st.conf, /^listening-port=13478$/m);
});

await check('2 use: a failing install or start is the error, never a throw', async () => {
  const noPkg = fakeHost({ installs: false });
  const a = await runRelay({ choice: { choice: 'use' }, deps: noPkg.deps, at: 't' });
  assert.strictEqual(a.active, false);
  assert.match(a.error, /apt-get failed/);
  const noStart = fakeHost({ installed: true, starts: false });
  const b = await runRelay({ choice: { choice: 'use' }, deps: noStart.deps, at: 't' });
  assert.strictEqual(b.error, 'relay did not start');
});

await check('2 updater: the relay block rides status.json on every run, nest-relay.js among its own files', async () => {
  assert.ok(SELF_FILES.includes('nest-relay.js'));
  const root = temp('nest-relay-upd-');
  const appDir = join(root, 'app'); const dataDir = join(root, 'data'); const statusDir = join(root, 'status');
  for (const d of [join(appDir, 'nest'), dataDir, statusDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(appDir, '.bundle-sha256'), 'a'.repeat(64) + '\n');
  writePolicyFile(dataDir, { mode: 'nie' });
  writeStatusFile(statusDir, { state: 'idle', installedSha: 'a'.repeat(64) });
  const block = { want: 'use', ...D, active: true, publicIp: null, error: null, at: 'x' };
  let seen = null;
  await runUpdater({
    dataDir, appDir, statusDir, fetchJson: async () => { throw new Error('offline'); },
    applyRelay: async (args) => { seen = args; return block; },
  });
  assert.strictEqual(seen.dataDir, dataDir);
  assert.deepStrictEqual(readStatusFile(statusDir).relay, block, 'kept also with the manifest out of reach');
  await runUpdater({ dataDir, appDir, statusDir, fetchJson: async () => { throw new Error('offline'); }, applyRelay: async () => { throw new Error('boom'); } });
  assert.deepStrictEqual(readStatusFile(statusDir).relay, block, 'a throwing apply keeps the last block');
});

await check('2 updater (3764ah): the request is taken before the relay is read, the relay is set up before the slow host look', async () => {
  const root = temp('nest-relay-order-');
  const appDir = join(root, 'app'); const dataDir = join(root, 'data'); const statusDir = join(root, 'status');
  for (const d of [join(appDir, 'nest'), dataDir, statusDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(appDir, '.bundle-sha256'), 'a'.repeat(64) + '\n');
  writeRelayFile(dataDir, { choice: 'off' });
  const req = join(dataDir, 'update', SETTINGS_REQUEST_FILE);
  const order = [];
  await runUpdater({
    dataDir, appDir, statusDir, fetchJson: async () => { throw new Error('offline'); },
    gatherHost: async () => { order.push('host'); return { auto: null }; },
    applyRelay: async () => {
      order.push(existsSync(req) ? 'relay-with-request' : 'relay');
      // a new choice while this run works lays the request again
      writeRelayFile(dataDir, { choice: 'use' });
      return null;
    },
  });
  assert.deepStrictEqual(order, ['relay', 'host']);
  assert.ok(existsSync(req), 'a change during the run leaves the request for the next run');
});

// ── 3. The byte server ────────────────────────────────────────────────────────
await check('3 relay on /nest/settings: default use, PUT stored + laid, bad refused', async () => {
  const dir = temp('nest-relay-srv-');
  const dataDir = join(dir, 'data');
  const statusDir = join(dir, 'status');
  mkdirSync(dataDir, { recursive: true });
  const store = openNestStore(dir);
  const nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  const ACC = 'secret-5584';
  const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1024, allowedOrigins: '', dataDir, updateStatusDir: statusDir };
  const handle = startByteServer({ cfg, nestStorage: nest, accountSecret: ACC, store, account: { deviceId: 'AC-5584-R000', deviceName: 'Nest (t)' } });
  try {
    await once(handle.server, 'listening');
    const { authToken, key } = deriveNestByteMaterial(ACC);
    const base = `http://127.0.0.1:${cfg.bytePort}`;
    const auth = { Authorization: `Bearer ${authToken}` };
    const seal = (obj) => {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(obj))), c.final()]);
      return Buffer.concat([iv, ct, c.getAuthTag()]);
    };
    const settings = async () => (await fetch(`${base}/nest/settings`, { headers: auth })).json();
    let s = await settings();
    assert.strictEqual(s.relay.choice, 'use');
    assert.strictEqual(s.relay.installed, false, 'no updater status');
    assert.strictEqual(s.relay.through, false);
    assert.ok(existsSync(join(dataDir, 'update', 'relay.json')), 'relay.json laid at start');

    const put = await fetch(`${base}/nest/settings`, { method: 'PUT', headers: auth, body: seal({ relay: { choice: 'use', port: 13478, tlsPort: 15349, minPort: 40000, maxPort: 40099 } }) });
    assert.strictEqual(put.status, 200);
    s = await put.json();
    assert.strictEqual(s.relay.choice, 'use');
    assert.strictEqual(s.relay.port, 13478);
    assert.strictEqual(s.relay.defaults, false);
    assert.deepStrictEqual(JSON.parse(readFileSync(join(dataDir, 'update', 'relay.json'), 'utf8')),
      { choice: 'use', port: 13478, tlsPort: 15349, minPort: 40000, maxPort: 40099 });

    const bad = await fetch(`${base}/nest/settings`, { method: 'PUT', headers: auth, body: seal({ relay: { choice: 'use', port: 40001 } }) });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual((await bad.json()).error, 'bad_relay');
    assert.strictEqual((await settings()).relay.port, 13478, 'a refused patch changes nothing');

    writeStatusFile(statusDir, { state: 'idle', relay: { want: 'use', port: 13478, tlsPort: 15349, minPort: 40000, maxPort: 40099, active: true, publicIp: '198.51.100.4', error: null, at: 't' } });
    s = await settings();
    assert.strictEqual(s.relay.through, true, 'Anrufe laufen über dein Nest: ja');
    assert.strictEqual(s.relay.publicIp, '198.51.100.4');
    assert.strictEqual(s.relay.reachable, null, 'not checked yet');

    // 5679: the Nest service's outside check lays its answer where the page reads it.
    const reach = createRelayReach({
      serverUrl: 'https://server.test', getToken: () => 'tok', readStatus: () => readStatusFile(statusDir), store,
      fetchImpl: async () => new Response(JSON.stringify({ reachable: false, closedPort: 15349, family: 'ipv4' }), { status: 200 }),
    });
    assert.strictEqual(await reach.tick(), 'closed');
    s = await settings();
    assert.strictEqual(s.relay.reachable, false, 'reachable false on the page');
    assert.strictEqual(s.relay.closedPort, 15349, 'the closed port on the page');
    assert.strictEqual(s.relay.through, false, 'Anrufe laufen über dein Nest: Nein');
  } finally {
    handle.close?.();
    handle.server?.close();
    store.close();
  }
});

await check('4 outside check: asks while running, once per ports + address, waits after a failure', async () => {
  const kv = new Map();
  const store = { get: (k) => kv.get(k) ?? null, set: (k, v) => kv.set(k, v) };
  let status = { relay: { want: 'off', ...D, active: false } };
  let clock = 1_000_000;
  let token = 'tok';
  const calls = [];
  let answer = { status: 200, body: { reachable: true, closedPort: null, family: 'ipv4' } };
  const reach = createRelayReach({
    serverUrl: 'https://server.test', getToken: () => token, readStatus: () => status, store, now: () => clock,
    fetchImpl: async (url, init) => {
      calls.push({ url, token: init.headers['x-session-token'], body: JSON.parse(init.body) });
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    },
  });
  assert.strictEqual(await reach.tick(), 'not-running', '„off" → no ask');
  status = { relay: { want: 'use', ...D, active: false } };
  assert.strictEqual(await reach.tick(), 'not-running', 'not active → no ask');
  assert.strictEqual(calls.length, 0);

  status = { relay: { want: 'use', ...D, active: true, publicIp: '198.51.100.4' } };
  token = null;
  assert.strictEqual(await reach.tick(), 'no-line', 'no proven line → no ask');
  token = 'tok';
  assert.strictEqual(await reach.tick(), 'reachable');
  assert.deepStrictEqual(calls[0], { url: 'https://server.test/relay-reach', token: 'tok', body: { port: D.port, tlsPort: D.tlsPort } },
    'only the two ports go out — no address');
  assert.strictEqual(JSON.parse(kv.get(RELAY_REACH_STORE_KEY)).reachable, true);
  assert.strictEqual(await reach.tick(), 'kept', 'same ports + address → no second ask');
  assert.strictEqual(calls.length, 1);

  // A new apply with new ports → asked again; a new public address too.
  status = { relay: { want: 'use', ...D, port: 13478, active: true, publicIp: '198.51.100.4' } };
  answer = { status: 200, body: { reachable: false, closedPort: 13478, family: 'ipv4' } };
  assert.strictEqual(await reach.tick(), 'closed');
  assert.strictEqual(calls[1].body.port, 13478);
  assert.strictEqual(JSON.parse(kv.get(RELAY_REACH_STORE_KEY)).closedPort, 13478);
  status = { relay: { ...status.relay, publicIp: '198.51.100.9' } };
  answer = { status: 429, body: { error: 'rate_limited' } };
  assert.strictEqual(await reach.tick(), 'failed');
  assert.strictEqual(relayStateForApp({ choice: { choice: 'use', ...D, port: 13478 }, status, reach: reach.kept() }).reachable, null,
    'the old answer does not count for the new address');
  assert.strictEqual(await reach.tick(), 'wait', 'a failed ask waits');
  assert.strictEqual(calls.length, 3);
  clock += RELAY_REACH_RETRY_MS;
  answer = { status: 200, body: { reachable: true, closedPort: null, family: 'ipv4' } };
  assert.strictEqual(await reach.tick(), 'reachable', 'asked again after the wait');
  clock += RELAY_REACH_RENEW_MS;
  assert.strictEqual(await reach.tick(), 'reachable', 'renewed after its time');
  assert.strictEqual(calls.length, 5);
});

for (const d of roots) rmSync(d, { recursive: true, force: true });
console.log(failed ? `\nnest-relay.smoke: ${failed} RED` : '\nnest-relay.smoke: all green');
process.exit(failed ? 1 : 0);
