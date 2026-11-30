// Smoke: the Nest keeps itself current (4225v).
//
// Three layers, all real code; only network, tar, npm and systemd are stand-ins:
//   1. The rules (daemon/nest/nest-update.js): which update mode applies a
//      waiting version when — „Jetzt aktualisieren" always, „Sofort" at once
//      (after a failure only six hours later), „Geplant" only inside two hours
//      after the planned moment and once per moment, „Nie" never; nothing
//      waiting → never. A patch from the app with an unknown value is refused.
//   2. One updater run (daemon/nest/nest-updater.js) in throwaway folders:
//      current → nothing; new version + „Sofort" → swapped, its own files and
//      units laid, status idle with the new version; the new Nest does not
//      come up → the old program is back and started, status failed; a bundle
//      whose SHA-256 does not match → nothing stopped, nothing swapped;
//      „Nie" waits, the request file brings it and is gone afterwards.
//   3. The byte server: version on /nest/health and /nest/settings, the disk
//      size, the update block (no updater → installed:false and POST
//      /nest/update/now 409), PUT update stored + laid as policy.json, a bad
//      one 400 bad_update, „Jetzt aktualisieren" lays the request.
//
// Mutant (tests/mutants/tests/nest-update.smoke.mjs.patch): „Geplant" ignores
// its window — 1 goes red.
//
// Run:  npx tsx tests/nest-update.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  mergePolicyPatch, normalizePolicy, lastSlot, plannedAt, shouldUpdate, writePolicyFile, writeUpdateRequest,
  writeStatusFile, readStatusFile, updateDirOf,
  systemOfOsRelease, countAptSecurity, aptAutoOn, countDnfSecurity, nextHostState, hostStateForApp,
  aptHostConf, dnfAutomaticConf, dnfTimerDropIn, updateStateForApp,
} from '../daemon/nest/nest-update.js';
import { runUpdater, npmCiCommand, NEST_USER, SELF_FILES, UNIT_FILES } from '../daemon/nest/nest-updater.js';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer, readNestVersion } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';
import { sumsList, testSigner } from './nest-minisign.helpers.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.message ?? err}`); }
}
const roots = [];
const temp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); roots.push(d); return d; };
const at = (s) => new Date(s); // local time, like the Nest's clock

// ── 1. The rules ──────────────────────────────────────────────────────────────
await check('1 policy: unknown values → default, a bad patch is refused', () => {
  assert.deepStrictEqual(normalizePolicy({ mode: 'x', day: 9, time: '25:00' }), { mode: 'sofort', every: 'day', day: 1, time: '03:00', hostUpdates: 'on' });
  assert.strictEqual(mergePolicyPatch(null, { mode: 'bald' }), null);
  assert.strictEqual(mergePolicyPatch(null, { time: '3:00' }), null);
  assert.strictEqual(mergePolicyPatch(null, { day: 0 }), null);
  assert.deepStrictEqual(mergePolicyPatch(null, { mode: 'geplant', every: 'week', day: 3, time: '04:30' }), { mode: 'geplant', every: 'week', day: 3, time: '04:30', hostUpdates: 'on' });
});

await check('1 slots: day and week, local time', () => {
  const day = { mode: 'geplant', every: 'day', time: '03:00' };
  assert.strictEqual(lastSlot(day, at('2026-11-04T02:00:00')).getTime(), at('2026-11-03T03:00:00').getTime());
  assert.strictEqual(lastSlot(day, at('2026-11-04T04:00:00')).getTime(), at('2026-11-04T03:00:00').getTime());
  // 04.11.2026 is a Wednesday (ISO 3).
  const wed = { mode: 'geplant', every: 'week', day: 3, time: '03:00' };
  assert.strictEqual(lastSlot(wed, at('2026-11-04T02:00:00')).getTime(), at('2026-10-28T03:00:00').getTime());
  assert.strictEqual(lastSlot(wed, at('2026-11-05T10:00:00')).getTime(), at('2026-11-04T03:00:00').getTime());
  assert.strictEqual(plannedAt(wed, at('2026-11-05T10:00:00'), null).getTime(), at('2026-11-11T03:00:00').getTime());
  assert.strictEqual(plannedAt(wed, at('2026-11-04T03:30:00'), null).getTime(), at('2026-11-04T03:00:00').getTime());
});

await check('1 shouldUpdate: every mode', () => {
  const now = at('2026-11-04T03:20:00');
  const base = { available: true, requested: false, now, lastAttemptAt: null, lastFailedAt: null };
  assert.strictEqual(shouldUpdate({ ...base, available: false, requested: true, policy: { mode: 'sofort' } }), false, 'nothing waiting');
  assert.strictEqual(shouldUpdate({ ...base, requested: true, policy: { mode: 'nie' } }), true, 'request beats nie');
  assert.strictEqual(shouldUpdate({ ...base, policy: { mode: 'nie' } }), false, 'nie');
  assert.strictEqual(shouldUpdate({ ...base, policy: { mode: 'sofort' } }), true, 'sofort');
  assert.strictEqual(shouldUpdate({ ...base, policy: { mode: 'sofort' }, lastFailedAt: at('2026-11-04T01:00:00').toISOString() }), false, 'sofort waits after a failure');
  assert.strictEqual(shouldUpdate({ ...base, policy: { mode: 'sofort' }, lastFailedAt: at('2026-11-03T20:00:00').toISOString() }), true, 'sofort tries again later');
  const plan = { mode: 'geplant', every: 'day', time: '03:00' };
  assert.strictEqual(shouldUpdate({ ...base, policy: plan }), true, 'geplant inside its window');
  assert.strictEqual(shouldUpdate({ ...base, policy: plan, lastAttemptAt: at('2026-11-04T03:05:00').toISOString() }), false, 'geplant once per moment');
  assert.strictEqual(shouldUpdate({ ...base, policy: plan, now: at('2026-11-04T14:00:00') }), false, 'geplant never outside its window');
});

// 5352: the host — what the tools say, read the same on every distro the updater knows.
await check('1h host: os-release, apt/dnf counts, auto switch, carry-over', () => {
  assert.strictEqual(systemOfOsRelease('PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"\n'), 'Debian 12');
  assert.strictEqual(systemOfOsRelease('NAME="Ubuntu"\nVERSION_ID="24.04"\n'), 'Ubuntu 24.04');
  assert.strictEqual(systemOfOsRelease('NAME="Arch Linux"\nPRETTY_NAME="Arch Linux"\n'), 'Arch Linux');
  assert.strictEqual(systemOfOsRelease(null), null);
  const sim = [
    'Inst libc6 [2.36-9+deb12u3] (2.36-9+deb12u4 Debian-Security:12/stable-security [amd64])',
    'Inst openssl [3.0.11-1~deb12u1] (3.0.13-1~deb12u1 Debian-Security:12/stable-security [amd64])',
    'Inst tzdata [2024a-0+deb12u1] (2024b-0+deb12u1 Debian:12.7/stable [all])',
    'Conf libc6 (2.36-9+deb12u4 Debian-Security:12/stable-security [amd64])',
    'Inst libssl3 [3.0.2-0ubuntu1.15] (3.0.2-0ubuntu1.18 Ubuntu:22.04/jammy-security [amd64])',
  ].join('\n');
  assert.strictEqual(countAptSecurity(sim), 3, 'Inst lines from a security origin only');
  assert.strictEqual(countAptSecurity(''), 0);
  assert.strictEqual(aptAutoOn('APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n'), true);
  assert.strictEqual(aptAutoOn('APT::Periodic::Unattended-Upgrade "0";\n'), false);
  assert.strictEqual(aptAutoOn('APT::Architecture "amd64";\n'), false);
  assert.strictEqual(countDnfSecurity('FEDORA-2024-1a  Important/Sec.  openssl-1:3.2.2-1.fc40.x86_64\nFEDORA-2024-1a  Important/Sec.  openssl-libs-1:3.2.2-1.fc40.x86_64\nFEDORA-2024-2b  bugfix  vim-9.1-1.fc40.x86_64\n'), 2);
  const t1 = '2026-11-01T04:00:00.000Z'; const t2 = '2026-11-02T04:00:00.000Z'; const t3 = '2026-11-03T04:00:00.000Z';
  const a = nextHostState(null, { system: 'Debian 12', auto: true, securityPending: 2, reboot: false, lastUpdateAt: null }, t1);
  assert.strictEqual(a.securitySince, t1, 'first seen → since now');
  const b = nextHostState(a, { securityPending: 3 }, t2);
  assert.strictEqual(b.securitySince, t1, 'still waiting → since stays');
  assert.strictEqual(b.system, 'Debian 12', 'a check not run keeps its value');
  const c = nextHostState(b, { securityPending: 0 }, t3);
  assert.strictEqual(c.securitySince, null, 'none waiting → since drops');
  assert.strictEqual(nextHostState(c, { securityPending: 1 }, t3).securitySince, t3, 'a new wait starts anew');
  assert.strictEqual(hostStateForApp(null), null);
  assert.deepStrictEqual(hostStateForApp({ host: { ...a, listsAt: 'x', securityPending: -1 } }), { system: 'Debian 12', auto: true, securityPending: null, securitySince: t1, lastUpdateAt: null, reboot: false, autoWant: null, autoError: null, at: t1 });
});

await check('1h host updates switch (5353): policy, apt file, dnf config, app blocks', () => {
  assert.strictEqual(normalizePolicy({ hostUpdates: 'aus' }).hostUpdates, 'on', 'unknown → default on (Q994)');
  assert.strictEqual(normalizePolicy({ hostUpdates: 'off' }).hostUpdates, 'off');
  assert.strictEqual(mergePolicyPatch(null, { hostUpdates: true }), null, 'a bad value is refused, not defaulted');
  assert.deepStrictEqual(mergePolicyPatch({ mode: 'nie' }, { hostUpdates: 'off' }), { mode: 'nie', every: 'day', day: 1, time: '03:00', hostUpdates: 'off' });
  assert.strictEqual(updateStateForApp({ policy: { hostUpdates: 'off' }, status: null }).hostUpdates, 'off');
  assert.strictEqual(aptAutoOn(aptHostConf(true)), true);
  assert.strictEqual(aptAutoOn(aptHostConf(false)), false);
  assert.match(aptHostConf(true), /Automatic-Reboot-Time "04:00"/);
  assert.doesNotMatch(aptHostConf(false), /Automatic-Reboot/);
  const kept = dnfAutomaticConf('[commands]\nupgrade_type = default\nrandom_sleep = 0\n\n[emitters]\nemit_via = stdio\n');
  assert.match(kept, /\[commands\]\nupgrade_type = security\nrandom_sleep = 0\napply_updates = yes\nreboot = when-needed\n\n\[emitters\]\nemit_via = stdio\n$/);
  assert.strictEqual(dnfAutomaticConf(kept), kept, 'a second run changes nothing');
  assert.strictEqual(dnfAutomaticConf(''), '[commands]\nupgrade_type = security\napply_updates = yes\nreboot = when-needed\n');
  assert.match(dnfTimerDropIn(), /OnCalendar=\nOnCalendar=\*-\*-\* 04:00:00/);
  const h = hostStateForApp({ host: { auto: false, autoWant: 'on', autoError: 'apt-get failed' } });
  assert.strictEqual(h.autoWant, 'on');
  assert.strictEqual(h.autoError, 'apt-get failed');
  assert.strictEqual(hostStateForApp({ host: { autoWant: 'ja' } }).autoWant, null);
});

// ── 2. One updater run ────────────────────────────────────────────────────────
const BUNDLE = Buffer.from('the new nest bundle');
const BUNDLE_SHA = createHash('sha256').update(BUNDLE).digest('hex');
const OLD_SHA = 'a'.repeat(64);
// 5138: the rig's delivery signs its list with a throwaway key (the signature
// rules themselves: tests/nest-signed-update.smoke.mjs).
const SIGNER = testSigner();
const LIST = sumsList(BUNDLE_SHA);
const SERVED = { L: LIST, 'L.minisig': SIGNER.sign(LIST) };

function rig({ policy = { mode: 'sofort' }, comesUp = true, bundle = BUNDLE, manifestSha = BUNDLE_SHA, request = false } = {}) {
  const root = temp('nest-update-');
  const appDir = join(root, 'opt', 'aregoland-nest');
  const dataDir = join(root, 'data');
  const statusDir = join(root, 'status');
  const libDir = join(root, 'lib');
  const unitDir = join(root, 'units');
  for (const d of [join(appDir, 'nest'), dataDir, statusDir, libDir, unitDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(appDir, 'nest', 'version.json'), JSON.stringify({ version: '1.0' }));
  writeFileSync(join(appDir, 'nest', 'index.js'), 'old');
  writeFileSync(join(appDir, '.bundle-sha256'), OLD_SHA + '\n');
  writePolicyFile(dataDir, policy);
  writeStatusFile(statusDir, { state: 'idle', installedSha: OLD_SHA });
  if (request) writeUpdateRequest(dataDir);
  const calls = [];
  const deps = {
    dataDir, appDir, statusDir, libDir, unitDir, keys: [SIGNER.keyLine], sumsUrl: 'L',
    fetchText: async (url) => { if (!(url in SERVED)) throw new Error('HTTP 404'); return SERVED[url]; },
    now: () => at('2026-11-04T03:20:00'),
    fetchJson: async () => ({ version: '1.1', sha256: manifestSha }),
    download: async (_url, to) => { calls.push('download'); writeFileSync(to, bundle); },
    unpack: async (_tar, to) => {
      calls.push('unpack');
      mkdirSync(join(to, 'nest'), { recursive: true });
      writeFileSync(join(to, 'nest', 'version.json'), JSON.stringify({ version: '1.1' }));
      writeFileSync(join(to, 'nest', 'index.js'), 'new');
      for (const f of SELF_FILES) writeFileSync(join(to, 'nest', f), `new ${f}`);
      for (const f of UNIT_FILES) writeFileSync(join(to, 'nest', f), `ExecStart=node __LIBDIR__/x\nPath=__DATADIR__/update/now\n`);
    },
    npmInstall: async () => { calls.push('npm'); },
    secureEnv: () => { calls.push('env'); },
    service: async (what) => { calls.push(what); return what === 'is-active' ? comesUp : true; },
  };
  return { appDir, dataDir, statusDir, libDir, unitDir, calls, deps };
}

await check('2h host gathered on every run, also with the manifest out of reach; a failing look keeps the old', async () => {
  const r = rig({ manifestSha: OLD_SHA });
  let n = 0;
  await runUpdater({ ...r.deps, gatherHost: async () => { n++; return { system: 'Debian 12', auto: false, securityPending: 3, reboot: true, lastUpdateAt: null }; } });
  let st = readStatusFile(r.statusDir);
  assert.strictEqual(n, 1);
  assert.strictEqual(st.host.securityPending, 3);
  assert.strictEqual(st.host.reboot, true);
  const since = st.host.securitySince;
  assert.ok(since, 'since set');
  await runUpdater({ ...r.deps, fetchJson: async () => { throw new Error('offline'); }, gatherHost: async () => ({ securityPending: 3 }) });
  st = readStatusFile(r.statusDir);
  assert.strictEqual(st.host.securitySince, since, 'carried through an offline run');
  assert.strictEqual(st.host.system, 'Debian 12');
  await runUpdater({ ...r.deps, gatherHost: async () => { throw new Error('apt broke'); } });
  assert.strictEqual(readStatusFile(r.statusDir).host.securityPending, 3, 'kept');
});

await check('2i host updates set to the switch, the real state reported (5353)', async () => {
  const r = rig({ manifestSha: OLD_SHA, policy: { mode: 'sofort', hostUpdates: 'off' } });
  const asked = [];
  let real = true;
  const setHostUpdates = async ({ on }) => { asked.push(on); real = on; return real; };
  const gatherHost = async () => ({ system: 'Debian 12', auto: real, securityPending: 0, reboot: false, lastUpdateAt: null });
  await runUpdater({ ...r.deps, gatherHost, setHostUpdates });
  let st = readStatusFile(r.statusDir);
  assert.deepStrictEqual(asked, [false]);
  assert.strictEqual(st.host.auto, false, 'what the host does after');
  assert.strictEqual(st.host.autoWant, 'off');
  assert.strictEqual(st.host.autoError, null);
  writePolicyFile(r.dataDir, { mode: 'sofort', hostUpdates: 'on' });
  await runUpdater({ ...r.deps, gatherHost, setHostUpdates: async () => { throw new Error('apt-get install failed'); } });
  st = readStatusFile(r.statusDir);
  assert.strictEqual(st.host.auto, false, 'a failed set shows the real state, not the wish');
  assert.strictEqual(st.host.autoWant, 'on');
  assert.match(st.host.autoError, /apt-get install failed/);
  asked.length = 0;
  await runUpdater({ ...r.deps, gatherHost: async () => ({ system: 'Arch Linux', auto: null }), setHostUpdates });
  assert.deepStrictEqual(asked, [], 'a host it cannot set is not touched');
});

await check('2 current → nothing happens', async () => {
  const r = rig({ manifestSha: OLD_SHA });
  const out = await runUpdater(r.deps);
  assert.strictEqual(out.reason, 'current');
  // 5127: the env file is made root's on every run, also one that brings nothing.
  assert.deepStrictEqual(r.calls, ['env']);
  assert.strictEqual(readStatusFile(r.statusDir).available, null);
});

await check('2 npm: npm ci (the lock only) as the service user, never as root', () => {
  const [cmd, args] = npmCiCommand('/tmp/h');
  assert.strictEqual(cmd, 'runuser');
  assert.deepStrictEqual(args.slice(0, 3), ['-u', NEST_USER, '--']);
  assert.strictEqual(NEST_USER, 'aregoland-nest');
  const npm = args.indexOf('npm');
  assert.ok(npm > 0 && args[npm + 1] === 'ci', args.join(' '));
  assert.ok(!args.includes('install'), 'never npm install (resolves fresh from npm)');
  assert.ok(args.includes('HOME=/tmp/h'), 'npm cache in the throwaway folder');
});

await check('2 new version + Sofort → swapped, own files and units laid', async () => {
  const r = rig();
  const out = await runUpdater(r.deps);
  assert.strictEqual(out.applied, true, JSON.stringify(out));
  assert.strictEqual(readFileSync(join(r.appDir, 'nest', 'index.js'), 'utf8'), 'new');
  assert.strictEqual(readFileSync(join(r.appDir, '.bundle-sha256'), 'utf8').trim(), BUNDLE_SHA);
  assert.ok(!existsSync(`${r.appDir}.old`) && !existsSync(`${r.appDir}.new`), 'no leftovers');
  for (const f of SELF_FILES) assert.strictEqual(readFileSync(join(r.libDir, f), 'utf8'), `new ${f}`);
  const unit = readFileSync(join(r.unitDir, UNIT_FILES[0]), 'utf8');
  assert.ok(unit.includes(`${r.libDir}/x`) && unit.includes(`${r.dataDir}/update/now`), unit);
  const s = readStatusFile(r.statusDir);
  assert.strictEqual(s.state, 'idle');
  assert.strictEqual(s.installedVersion, '1.1');
  assert.strictEqual(s.available, null);
  assert.ok(s.lastUpdateAt);
  assert.deepStrictEqual(r.calls.filter((c) => ['stop', 'start', 'is-active'].includes(c)), ['stop', 'start', 'is-active']);
});

await check('2 the new Nest does not come up → old program back and started', async () => {
  const r = rig({ comesUp: false });
  const out = await runUpdater(r.deps);
  assert.strictEqual(out.reason, 'failed');
  assert.strictEqual(readFileSync(join(r.appDir, 'nest', 'index.js'), 'utf8'), 'old');
  assert.strictEqual(readFileSync(join(r.appDir, '.bundle-sha256'), 'utf8').trim(), OLD_SHA);
  assert.strictEqual(r.calls.at(-1), 'start', r.calls.join(','));
  const s = readStatusFile(r.statusDir);
  assert.strictEqual(s.state, 'failed');
  assert.strictEqual(s.available, '1.1');
  assert.ok(s.lastError && s.lastFailedAt);
});

await check('2 a bundle that does not match its SHA-256 → nothing stopped, nothing swapped', async () => {
  const r = rig({ bundle: Buffer.from('tampered') });
  const out = await runUpdater(r.deps);
  assert.strictEqual(out.reason, 'failed');
  assert.ok(!r.calls.includes('stop') && !r.calls.includes('unpack'), r.calls.join(','));
  assert.strictEqual(readFileSync(join(r.appDir, 'nest', 'index.js'), 'utf8'), 'old');
});

await check('2 Nie waits; the request brings it and is gone afterwards', async () => {
  const r = rig({ policy: { mode: 'nie' } });
  const out = await runUpdater(r.deps);
  assert.strictEqual(out.reason, 'not_now');
  assert.strictEqual(readStatusFile(r.statusDir).available, '1.1');
  writeUpdateRequest(r.dataDir);
  const again = await runUpdater(r.deps);
  assert.strictEqual(again.applied, true, JSON.stringify(again));
  assert.ok(!existsSync(join(updateDirOf(r.dataDir), 'now')), 'request consumed');
});

// ── 3. The byte server ────────────────────────────────────────────────────────
await check('3 version, disk size, update block and „Jetzt aktualisieren"', async () => {
  const dir = temp('nest-update-srv-');
  const dataDir = join(dir, 'data');
  const statusDir = join(dir, 'status');
  mkdirSync(dataDir, { recursive: true });
  const store = openNestStore(dir);
  const nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  const SECRET = 'secret-4225v';
  const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1024, allowedOrigins: '', dataDir, updateStatusDir: statusDir };
  const handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: 'AC-4225-V000', deviceName: 'Nest (t)' } });
  try {
    await once(handle.server, 'listening');
    const { authToken, key } = deriveNestByteMaterial(SECRET);
    const base = `http://127.0.0.1:${cfg.bytePort}`;
    const auth = { Authorization: `Bearer ${authToken}` };
    const seal = (obj) => {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(obj))), c.final()]);
      return Buffer.concat([iv, ct, c.getAuthTag()]);
    };
    const settings = async () => (await fetch(`${base}/nest/settings`, { headers: auth })).json();

    const health = await (await fetch(`${base}/nest/health`)).json();
    assert.strictEqual(health.version, readNestVersion());
    assert.ok(health.version, 'daemon/nest/version.json is read');
    let s = await settings();
    assert.strictEqual(s.version, health.version);
    assert.ok(Number(s.diskTotalBytes) > 0, `disk size ${s.diskTotalBytes}`);
    assert.strictEqual(s.update.installed, false, 'no updater yet');
    assert.strictEqual(s.update.mode, 'sofort', 'default Sofort');
    assert.strictEqual((await fetch(`${base}/nest/update/now`, { method: 'POST', headers: auth })).status, 409);
    assert.ok(existsSync(join(dataDir, 'update', 'policy.json')), 'policy laid at start');

    assert.strictEqual(s.host, null, 'no updater → no host');
    writeStatusFile(statusDir, { state: 'idle', available: '1.1', installedVersion: '1.0', host: { system: 'Debian 12', auto: true, securityPending: 0, securitySince: null, lastUpdateAt: null, reboot: false, listsAt: null, at: null } });
    assert.strictEqual((await settings()).host.system, 'Debian 12', '5352: host on /nest/settings');
    const put = await fetch(`${base}/nest/settings`, { method: 'PUT', headers: auth, body: seal({ update: { mode: 'geplant', every: 'week', day: 3, time: '04:30' } }) });
    assert.strictEqual(put.status, 200);
    s = await put.json();
    assert.strictEqual(s.update.installed, true);
    assert.strictEqual(s.update.mode, 'geplant');
    assert.strictEqual(s.update.available, '1.1');
    assert.ok(s.update.nextAt, 'geplant + waiting → when it comes');
    assert.deepStrictEqual(JSON.parse(readFileSync(join(dataDir, 'update', 'policy.json'), 'utf8')), { mode: 'geplant', every: 'week', day: 3, time: '04:30', hostUpdates: 'on' });
    const bad = await fetch(`${base}/nest/settings`, { method: 'PUT', headers: auth, body: seal({ update: { mode: 'bald' } }) });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual((await bad.json()).error, 'bad_update');
    assert.strictEqual((await settings()).update.mode, 'geplant', 'a refused patch changes nothing');
    // 5353: the switch rides the same patch and lands in policy.json for the root updater.
    const off = await fetch(`${base}/nest/settings`, { method: 'PUT', headers: auth, body: seal({ update: { hostUpdates: 'off' } }) });
    assert.strictEqual(off.status, 200);
    assert.strictEqual((await settings()).update.hostUpdates, 'off');
    assert.strictEqual(JSON.parse(readFileSync(join(dataDir, 'update', 'policy.json'), 'utf8')).hostUpdates, 'off');
    assert.strictEqual((await fetch(`${base}/nest/settings`, { method: 'PUT', headers: auth, body: seal({ update: { hostUpdates: 'aus' } }) })).status, 400);

    assert.strictEqual((await fetch(`${base}/nest/update/now`, { method: 'POST' })).status, 401, 'not without the account');
    const now = await fetch(`${base}/nest/update/now`, { method: 'POST', headers: auth });
    assert.strictEqual(now.status, 200);
    assert.ok(existsSync(join(dataDir, 'update', 'now')), 'request laid');
    assert.strictEqual((await settings()).update.state, 'requested');
  } finally {
    handle.close?.();
    handle.server?.close();
    store.close();
  }
});

for (const d of roots) rmSync(d, { recursive: true, force: true });
console.log(failed ? `\nnest-update.smoke: ${failed} RED` : '\nnest-update.smoke: all green');
process.exit(failed ? 1 : 0);
