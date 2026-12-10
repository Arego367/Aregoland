#!/usr/bin/env node
// Nest updater (4225v) — runs as ROOT, never as the Nest's service user.
//
// Started by systemd: `aregoland-nest-update.timer` every 15 minutes and
// `aregoland-nest-update.path` as soon as the Nest lays its request file
// (`<NEST_DATA_DIR>/update/now`, „Jetzt aktualisieren" in the app). Runs once
// and ends. The rules (when, which policy) are in nest-update.js.
//
// One run:
//   1. read the published manifest `nest-version.json` ({version, sha256}) —
//      the same origin and the same check the installer uses,
//   2. compare its sha256 with the installed one (`<APPDIR>/.bundle-sha256`):
//      differs → a version is waiting (`available`),
//   3. `shouldUpdate` with the Nest's policy → if not: write the status, done,
//   4. else: download the bundle, check its SHA-256 BEFORE unpacking, unpack
//      next to the program, `npm ci` there (5127: against the bundle's
//      lockfile, as the Nest's service user — never as root), stop the Nest, swap the
//      folders, start it, and see that it stays up. Any step failing on the
//      way back puts the old program back and starts it again — the Nest is
//      never left without a program.
//   5. copy its own new files (this one, nest-update.js) and the unit files
//      from the new bundle into place — the next run is the new updater.
//
//   (5138) Between 1 and 4: a waiting version counts only when the delivery's
//      SIGNED checksum list (`SHA256SUMS` + `SHA256SUMS.minisig`, the release
//      key's minisign signature) names the manifest's sha256 as
//      `nest/nest-bundle.tar.gz`. No valid signature → nothing is applied,
//      never a fallback to the unsigned manifest. See `checkSignedBundle`.
//
//   6. (5127) keep /etc/aregoland-nest.env root's: root reads it (this unit,
//      aregoland-nest-pair), so the service user may only read it, never write.
//
// Status (`/var/lib/aregoland-nest-update/status.json`) after every run:
//   { installedVersion, installedSha, available, availableSha, state, checkedAt,
//     lastAttemptAt, lastUpdateAt, lastFailedAt, lastError }
// `state`: idle | updating | failed. The Nest shows it in the app.
//   (5352) plus `host`: what the machine under the Nest says of itself —
//   system, security updates, reboot (`gatherHost`, nest-update.js „The host").
//   Gathered first on every run, also when the manifest is out of reach.
//   (5353) Right after, the distro's security auto-update is set to the
//   owner's switch (`hostUpdates` in policy.json, `setHostUpdates`), and
//   `host.auto` is what the host then really does.

import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from 'crypto';
import { createSocket } from 'dgram';
import { chmodSync, chownSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync, renameSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import {
  DEFAULT_UPDATE_STATUS_DIR, clearSettingsRequest, clearUpdateRequest, readPolicyFile, readStatusFile,
  shouldUpdate, takePowerRequest, updateRequested, writeStatusFile,
  HOST_LISTS_REFRESH_MS, aptAutoOn, countAptSecurity, countDnfSecurity, nextHostState, systemOfOsRelease,
  APT_HOST_CONF, DNF_AUTOMATIC_CONF, aptHostConf, dnfAutomaticConf, dnfTimerDropIn,
} from './nest-update.js';

export const DEFAULT_MANIFEST_URL = 'https://aregoland.eu/nest/nest-version.json';
export const DEFAULT_BUNDLE_URL = 'https://aregoland.eu/nest/nest-bundle.tar.gz';
/**
 * 5138: the delivery's signed checksum list. The same release (the same
 * folder on the app server) as aregoland.eu/nest/, but aregoland.eu serves
 * only /nest/ and the house pages — the list stands on app.aregoland.eu.
 */
export const DEFAULT_SUMS_URL = 'https://app.aregoland.eu/SHA256SUMS';
/**
 * The signature files beside the list, tried in this order. The second exists
 * only while a key change is under way (card 10.60, „Key rotation"): the build
 * then signs the list with the new key as `SHA256SUMS.minisig` and once more
 * with the old one as `SHA256SUMS.old.minisig`, so a Nest still trusting only
 * the old key finds a signature it can check. Missing → skipped.
 */
export const SIGNATURE_SUFFIXES = ['.minisig', '.old.minisig'];
/**
 * 5138: the public keys a Nest trusts, as minisign's second key line (base64
 * of "Ed" + key id + Ed25519 key). Today the release key 4F3FA8E7A6208924 —
 * the same key as desktop/src-tauri/tauri.conf.json plugins.updater.pubkey,
 * the one that signs SHA256SUMS on the build server. A new key comes ONLY as
 * an extra line here in a bundle whose list the old key signed (card 10.60).
 * install.sh carries the same lines (`NEST_TRUSTED_KEYS`); the publish script
 * refuses a bundle where they differ.
 */
export const TRUSTED_KEYS = [
  'RWQkiSCm56g/T3V/6E96pDWJKCZeCcoBE08kR/QEQ+r86J51LFpcFZ4p',
];
/** The list entry that must carry the manifest's sha256. */
export const BUNDLE_LIST_PATH = 'nest/nest-bundle.tar.gz';
/** The Nest's service user (install.sh) — npm runs as it, it may read the env file. */
export const NEST_USER = 'aregoland-nest';
export const ENV_FILE = '/etc/aregoland-nest.env';

/**
 * The npm command line for a bundle folder (5127): `npm ci` installs exactly
 * the bundle's package-lock.json (versions and integrity hashes) and fails
 * when the lock is missing or does not fit — never a fresh resolve from npm.
 * Run as the service user: install scripts (better-sqlite3's prebuild) get no
 * root. `home` is a throwaway folder for npm's cache.
 */
export function npmCiCommand(home, user = NEST_USER) {
  return ['runuser', ['-u', user, '--', 'env', `HOME=${home}`, `npm_config_cache=${join(home, 'cache')}`,
    'npm', 'ci', '--omit=dev', '--no-audit', '--no-fund']];
}

/** Files of the new bundle that replace the updater's own copies. */
// 6116i: nest-emergency.js — the console getty runs instead of login, from this folder.
export const SELF_FILES = ['nest-updater.js', 'nest-update.js', 'nest-relay.js', 'nest-console-lock.js', 'nest-emergency.js'];
/** Unit files of the new bundle that replace the installed ones. */
export const UNIT_FILES = ['aregoland-nest-update.service', 'aregoland-nest-update.timer', 'aregoland-nest-update.path'];
/** 5995o: the Nest's own unit — refreshed too (port 80 for the home page needs
 *  its AmbientCapabilities line); a change restarts the service. */
export const MAIN_UNIT = 'aregoland-nest.service';

function sha256OfFile(path) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

function readInstalled(appDir) {
  let sha = null;
  let version = null;
  try { sha = readFileSync(join(appDir, '.bundle-sha256'), 'utf8').trim() || null; } catch { /* old install */ }
  try { version = JSON.parse(readFileSync(join(appDir, 'nest', 'version.json'), 'utf8')).version ?? null; } catch { /* none */ }
  return { sha, version };
}

// ── Signed list (5138) ────────────────────────────────────────────────────────
//
// minisign, our own small reader (Node's Ed25519 and BLAKE2b-512, no package):
//   key       = base64("Ed" | key id 8 | Ed25519 public key 32)
//   signature = 4 lines: untrusted comment, base64("ED"|"Ed" | key id 8 | sig 64),
//               "trusted comment: …", base64(global sig 64)
//   "ED": sig over BLAKE2b-512(file) (what `cargo tauri signer` writes), "Ed":
//   sig over the file itself (legacy). The global sig covers sig | trusted
//   comment, so the signing time `timestamp:<s>` in it is signed too.

/** The key id as minisign prints it (little-endian, upper case: 4F3FA8E7A6208924). */
const keyIdOf = (b8) => Buffer.from(b8).reverse().toString('hex').toUpperCase();

function keyObject(raw32) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(raw32).toString('base64url') }, format: 'jwk' });
}

/** A key line → { id, key } or null. */
export function parseMinisignKey(line) {
  let b;
  try { b = Buffer.from(String(line).trim(), 'base64'); } catch { return null; }
  if (b.length !== 42 || b[0] !== 0x45 || b[1] !== 0x64) return null; // "Ed"
  return { id: keyIdOf(b.subarray(2, 10)), key: keyObject(b.subarray(10, 42)) };
}

/**
 * Check a minisign signature over `message` with any of `keyLines`.
 * → { ok: true, keyId, signedAt (unix seconds or null) } | { ok: false, error }
 */
export function verifyMinisign(message, sigText, keyLines) {
  const lines = String(sigText ?? '').replace(/\r/g, '').split('\n');
  if (lines.length < 4 || !lines[2].startsWith('trusted comment: ')) return { ok: false, error: 'signature unreadable' };
  const sig = Buffer.from(lines[1].trim(), 'base64');
  const globalSig = Buffer.from(lines[3].trim(), 'base64');
  if (sig.length !== 74 || globalSig.length !== 64) return { ok: false, error: 'signature unreadable' };
  const alg = sig.subarray(0, 2).toString('latin1');
  if (alg !== 'ED' && alg !== 'Ed') return { ok: false, error: `signature algorithm ${alg}` };
  const keyId = keyIdOf(sig.subarray(2, 10));
  const key = keyLines.map(parseMinisignKey).find((k) => k && k.id === keyId);
  if (!key) return { ok: false, error: `signed by an untrusted key ${keyId}` };
  const signed = alg === 'ED' ? createHash('blake2b512').update(message).digest() : Buffer.from(message);
  if (!cryptoVerify(null, signed, key.key, sig.subarray(10))) return { ok: false, error: 'signature does not match the list' };
  const trusted = lines[2].slice('trusted comment: '.length);
  if (!cryptoVerify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted, 'utf8')]), key.key, globalSig)) {
    return { ok: false, error: 'trusted comment not signed' };
  }
  const ts = trusted.split('\t').map((p) => p.trim()).find((p) => p.startsWith('timestamp:'));
  const signedAt = ts && /^\d+$/.test(ts.slice(10)) ? Number(ts.slice(10)) : null;
  return { ok: true, keyId, signedAt };
}

/** `sha256sum` lines → Map(path → sha256). */
export function parseSums(text) {
  const out = new Map();
  for (const line of String(text ?? '').split('\n')) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.replace(/\r$/, ''));
    if (m && !out.has(m[2])) out.set(m[2], m[1]);
  }
  return out;
}

/**
 * Is `sha` the signed `nest/nest-bundle.tar.gz` of the delivery? Reads the
 * list and its signature files; `notBefore` (unix seconds) refuses a list
 * signed earlier than the one the installed bundle came with (an old, validly
 * signed bundle served again).
 * → { ok: true, signedAt, keyId } | { ok: false, error }
 */
export async function checkSignedBundle({ sha, sumsUrl, fetchText, keys = TRUSTED_KEYS, notBefore = null }) {
  let list;
  try { list = await fetchText(sumsUrl); } catch (err) { return { ok: false, error: `list: ${err?.message ?? err}` }; }
  let last = 'no signature';
  let good = null;
  for (const suffix of SIGNATURE_SUFFIXES) {
    let sig;
    try { sig = await fetchText(sumsUrl + suffix); } catch { continue; }
    const v = verifyMinisign(Buffer.from(list, 'utf8'), sig, keys);
    if (v.ok) { good = v; break; }
    last = v.error;
  }
  if (!good) return { ok: false, error: `signature: ${last}` };
  if (notBefore != null && good.signedAt != null && good.signedAt < notBefore) {
    return { ok: false, error: `signature: list signed ${good.signedAt}, older than the installed one (${notBefore})` };
  }
  const listed = parseSums(list).get(BUNDLE_LIST_PATH);
  if (listed !== sha) return { ok: false, error: `signature: the bundle ${sha.slice(0, 12)}… is not the signed ${BUNDLE_LIST_PATH}` };
  return { ok: true, signedAt: good.signedAt, keyId: good.keyId };
}

/**
 * One updater run. Every outside effect comes in through `deps`, so the smoke
 * drives the whole run without a network, a root shell or systemd.
 */
export async function runUpdater({
  dataDir, appDir, statusDir = DEFAULT_UPDATE_STATUS_DIR, libDir = null, unitDir = '/etc/systemd/system',
  manifestUrl = DEFAULT_MANIFEST_URL, bundleUrl = DEFAULT_BUNDLE_URL, sumsUrl = DEFAULT_SUMS_URL,
  keys = TRUSTED_KEYS, fetchJson, fetchText, download, unpack, npmInstall, service, secureEnv = () => {}, gatherHost = null,
  setHostUpdates = null, applyRelay = null, lockConsole = null, power = null, now = () => new Date(), log = () => {},
}) {
  // 5127: before anything else, also on a run that brings nothing.
  try { secureEnv(); } catch (err) { log(`[nest-update] env file: ${err?.message ?? err}`); }
  // 6116h: restart or shutdown asked from the app — before any long work, and
  // nothing else in this run (the machine goes). A stale request only goes away.
  const powerAction = takePowerRequest(dataDir, now());
  if (powerAction && power) {
    const prevStatus = readStatusFile(statusDir) || {};
    writeStatusFile(statusDir, { ...prevStatus, power: { action: powerAction, at: now().toISOString() } });
    log(`[nest-update] ${powerAction === 'restart' ? 'Neustart' : 'Ausschalten'} aus der App.`);
    await power(powerAction);
    return { applied: false, reason: 'power', action: powerAction };
  }
  // 6116g: the console stays shut — every run, so an existing Nest shuts it
  // with its next run and a hand-made opening is closed again (nest-console-lock.js).
  let consoleState = null;
  if (lockConsole) {
    try {
      const r = await lockConsole({ appDir, libDir, dataDir });
      consoleState = r?.state ?? null;
      if (r?.changed?.length) log(`[nest-update] Konsole geschlossen: ${r.changed.join(', ')}`);
    } catch (err) { log(`[nest-update] console: ${err?.message ?? err}`); }
  }
  const at = () => now().toISOString();
  const prev = readStatusFile(statusDir) || {};
  const installed = readInstalled(appDir);
  // 3764ah: the set-up request is taken BEFORE the settings are read — a
  // change laid while this run works lays it again, and the path unit
  // (`PathExists=`) starts the next run as soon as this one ends.
  clearSettingsRequest(dataDir);
  // 5584: the call relay to the person's choice on the Nest page — every run,
  // so a hand-made change or a new public address is put right within 15 min.
  // First (3764ah): the host look below can take minutes, the person waits on
  // the Nest page for this one.
  let relay = prev.relay ?? null;
  if (applyRelay) {
    try { relay = await applyRelay({ dataDir, appDir, libDir, at: at() }); }
    catch (err) { log(`[nest-update] relay: ${err?.message ?? err}`); }
  }
  // 5352: the host's own state — a failing look keeps what was known.
  let host = prev.host ?? null;
  if (gatherHost) {
    try {
      const found = await gatherHost({ prev: prev.host ?? null, now: now() });
      // 5353: set the distro to the owner's switch — only where it can be set
      // (`auto` null = no supported tool). The page shows the real state after.
      if (setHostUpdates && typeof found?.auto === 'boolean') {
        const want = readPolicyFile(dataDir).hostUpdates;
        found.autoWant = want;
        try {
          found.auto = await setHostUpdates({ on: want === 'on' });
          found.autoError = null;
        } catch (err) {
          found.autoError = String(err?.message ?? err).slice(0, 200);
          log(`[nest-update] host updates ${want}: ${found.autoError}`);
        }
      }
      host = nextHostState(prev.host, found, at());
    } catch (err) { log(`[nest-update] host: ${err?.message ?? err}`); }
  }
  const base = {
    ...prev,
    host,
    relay,
    console: consoleState ?? prev.console ?? null,
    installedVersion: installed.version,
    installedSha: installed.sha,
    checkedAt: at(),
  };

  let manifest;
  try {
    manifest = await fetchJson(manifestUrl);
  } catch (err) {
    // Not reachable: nothing known about a new version — keep what was known.
    writeStatusFile(statusDir, { ...base, state: prev.state === 'updating' ? 'failed' : (prev.state ?? 'idle'), lastError: `manifest: ${err?.message ?? err}` });
    log(`[nest-update] Kein Stand vom Server: ${err?.message ?? err}`);
    return { applied: false, reason: 'manifest_unreachable' };
  }
  const sha = typeof manifest?.sha256 === 'string' && /^[0-9a-f]{64}$/.test(manifest.sha256) ? manifest.sha256 : null;
  const version = typeof manifest?.version === 'string' ? manifest.version.slice(0, 32) : null;
  if (!sha) {
    writeStatusFile(statusDir, { ...base, state: prev.state ?? 'idle', lastError: 'manifest: unreadable' });
    return { applied: false, reason: 'manifest_unreadable' };
  }
  const waiting = sha !== installed.sha;
  const requested = updateRequested(dataDir);
  // 5138: a waiting version is real only when the signed list names it. A
  // refusal is not a failed update (no 6-h pause, the next run looks again —
  // a release switching between the two reads heals itself), but the owner
  // sees it: state failed with the reason, nothing offered.
  let signed = null;
  if (waiting) {
    signed = await checkSignedBundle({ sha, sumsUrl, fetchText, keys, notBefore: prev.signedAt ?? null });
    if (!signed.ok) {
      if (requested) clearUpdateRequest(dataDir);
      writeStatusFile(statusDir, { ...base, available: null, availableSha: null, state: 'failed', lastError: signed.error.slice(0, 300) });
      log(`[nest-update] Abgelehnt: ${signed.error}`);
      return { applied: false, reason: 'unsigned', error: signed.error };
    }
  }
  const status = { ...base, available: waiting ? (version ?? sha.slice(0, 7)) : null, availableSha: waiting ? sha : null };

  const go = shouldUpdate({
    policy: readPolicyFile(dataDir),
    available: waiting,
    requested,
    now: now(),
    lastAttemptAt: prev.lastAttemptAt ?? null,
    lastFailedAt: prev.lastFailedAt ?? null,
  });
  if (!go) {
    if (requested && !waiting) clearUpdateRequest(dataDir); // nothing to bring
    writeStatusFile(statusDir, { ...status, state: prev.state === 'updating' ? 'failed' : (prev.state === 'failed' ? 'failed' : 'idle') });
    return { applied: false, reason: waiting ? 'not_now' : 'current' };
  }

  // ── Apply ──────────────────────────────────────────────────────────────────
  writeStatusFile(statusDir, { ...status, state: 'updating', lastAttemptAt: at() });
  clearUpdateRequest(dataDir);
  log(`[nest-update] Spiele Version ${status.available} ein …`);
  const work = mkdtempSync(join(tmpdir(), 'aregoland-nest-update-'));
  const fresh = `${appDir}.new`;
  const old = `${appDir}.old`;
  let swapped = false;
  try {
    const tar = join(work, 'nest-bundle.tar.gz');
    await download(bundleUrl, tar);
    const got = await sha256OfFile(tar);
    if (got !== sha) throw new Error(`bundle sha256 ${got.slice(0, 12)}… does not match ${sha.slice(0, 12)}…`);
    rmSync(fresh, { recursive: true, force: true });
    await unpack(tar, fresh);
    await npmInstall(fresh);
    writeFileSync(join(fresh, '.bundle-sha256'), sha + '\n');

    await service('stop');
    rmSync(old, { recursive: true, force: true });
    renameSync(appDir, old);
    renameSync(fresh, appDir);
    swapped = true;
    await service('start');
    if (!(await service('is-active'))) throw new Error('the Nest did not come up with the new version');
  } catch (err) {
    const msg = String(err?.message ?? err).slice(0, 300);
    log(`[nest-update] Fehlgeschlagen: ${msg} — der alte Stand bleibt.`);
    if (swapped) {
      try { await service('stop'); } catch { /* keep going back */ }
      rmSync(appDir, { recursive: true, force: true });
      renameSync(old, appDir);
    }
    rmSync(fresh, { recursive: true, force: true });
    try { await service('start'); } catch { /* reported below */ }
    rmSync(work, { recursive: true, force: true });
    writeStatusFile(statusDir, { ...status, state: 'failed', lastAttemptAt: at(), lastFailedAt: at(), lastError: msg });
    return { applied: false, reason: 'failed', error: msg };
  }
  rmSync(old, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });

  // The updater's own files and units from the new bundle — the next run is it.
  if (libDir) {
    for (const f of SELF_FILES) {
      const src = join(appDir, 'nest', f);
      if (existsSync(src)) copyFileSync(src, join(libDir, f));
    }
  }
  let unitsChanged = false;
  for (const f of UNIT_FILES) {
    const src = join(appDir, 'nest', f);
    if (!existsSync(src)) continue;
    const dst = join(unitDir, f);
    const text = readFileSync(src, 'utf8').replaceAll('__DATADIR__', dataDir).replaceAll('__LIBDIR__', libDir ?? '');
    let before = null;
    try { before = readFileSync(dst, 'utf8'); } catch { /* new */ }
    if (before !== text) { writeFileSync(dst, text); unitsChanged = true; }
  }
  // 5995o: the Nest's own unit, from the new bundle with this machine's folders.
  let mainChanged = false;
  const mainSrc = join(appDir, 'nest', MAIN_UNIT);
  if (existsSync(mainSrc)) {
    const dst = join(unitDir, MAIN_UNIT);
    const text = readFileSync(mainSrc, 'utf8').replaceAll('__APPDIR__', appDir).replaceAll('__DATADIR__', dataDir);
    let before = null;
    try { before = readFileSync(dst, 'utf8'); } catch { /* new */ }
    if (before != null && before !== text) { writeFileSync(dst, text); mainChanged = true; }
  }
  if (unitsChanged || mainChanged) { try { await service('daemon-reload'); } catch { /* next boot */ } }
  if (mainChanged) { try { await service('restart'); } catch { /* Restart=always / next boot */ } }

  const after = readInstalled(appDir);
  writeStatusFile(statusDir, {
    ...status, installedVersion: after.version, installedSha: sha, available: null, availableSha: null,
    signedAt: signed?.signedAt ?? prev.signedAt ?? null,
    state: 'idle', lastAttemptAt: at(), lastUpdateAt: at(), lastError: null,
  });
  log(`[nest-update] Version ${after.version ?? sha.slice(0, 7)} läuft.`);
  return { applied: true, version: after.version };
}

// ── The host (5352) ───────────────────────────────────────────────────────────

/** Runs a tool; `null` when it is missing or fails (its exit code in `code`). */
function tool(cmd, args, timeoutMs = 120_000) {
  try {
    return { out: execFileSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LANG: 'C', LC_ALL: 'C' } }), code: 0 };
  } catch (err) {
    return { out: typeof err?.stdout === 'string' ? err.stdout : null, code: typeof err?.status === 'number' ? err.status : null };
  }
}

function mtimeIso(paths) {
  for (const p of paths) {
    try { return statSync(p).mtime.toISOString(); } catch { /* next */ }
  }
  return null;
}

/**
 * What the machine says of itself, as root. Debian/Ubuntu (apt) and
 * Fedora/RHEL (dnf); elsewhere only the system's name (5148p §1: Arch has no
 * security-only channel). The package lists are refreshed here at most every
 * HOST_LISTS_REFRESH_MS, so a host with auto updates off still learns of new
 * security updates; between two refreshes dnf's count is carried over.
 */
export function gatherHostReal({ prev, now }) {
  let osText = null;
  for (const f of ['/etc/os-release', '/usr/lib/os-release']) {
    try { osText = readFileSync(f, 'utf8'); break; } catch { /* next */ }
  }
  const found = { system: systemOfOsRelease(osText) };
  const listsDue = !prev?.listsAt || now.getTime() - Date.parse(prev.listsAt) >= HOST_LISTS_REFRESH_MS;
  if (existsSync('/usr/bin/apt-get')) {
    if (listsDue) {
      const r = tool('apt-get', ['update', '-qq'], 300_000);
      if (r.code === 0) found.listsAt = now.toISOString();
    }
    found.securityPending = countAptSecurity(tool('apt-get', ['-s', '-o', 'Debug::NoLocking=1', 'dist-upgrade']).out);
    found.auto = aptAutoReal();
    found.reboot = existsSync('/run/reboot-required');
    found.lastUpdateAt = mtimeIso(['/var/lib/dpkg/status']);
  } else if (existsSync('/usr/bin/dnf')) {
    if (listsDue) {
      const r = tool('dnf', ['-q', 'updateinfo', 'list', '--security'], 300_000);
      if (r.code === 0) { found.securityPending = countDnfSecurity(r.out); found.listsAt = now.toISOString(); }
    }
    found.auto = dnfAutoReal();
    let r = tool('needs-restarting', ['-r']);
    if (r.code !== 0 && r.code !== 1) r = tool('dnf', ['needs-restarting', '-r']);
    found.reboot = r.code === 1 ? true : r.code === 0 ? false : null;
    found.lastUpdateAt = mtimeIso(['/usr/lib/sysimage/rpm/rpmdb.sqlite', '/var/lib/rpm/rpmdb.sqlite', '/var/lib/rpm/Packages']);
  } else {
    found.securityPending = null;
    found.auto = null;
    found.reboot = existsSync('/run/reboot-required') ? true : null;
    found.lastUpdateAt = null;
  }
  return found;
}

/** apt: unattended-upgrades is there, switched on, and its daily timer not disabled. */
function aptAutoReal() {
  if (!existsSync('/usr/bin/unattended-upgrade')) return false;
  if (!aptAutoOn(tool('apt-config', ['dump']).out)) return false;
  const timer = tool('systemctl', ['is-enabled', 'apt-daily-upgrade.timer']).out?.trim();
  return !timer || timer === 'enabled' || timer === 'static';
}

const DNF_TIMERS = ['dnf-automatic-install.timer', 'dnf-automatic.timer', 'dnf5-automatic.timer'];

/** dnf: one of dnf-automatic's timers is enabled. */
function dnfAutoReal() {
  return DNF_TIMERS.some((u) => tool('systemctl', ['is-enabled', u]).out?.trim() === 'enabled');
}

/** Writes a root-owned file only when its text differs; true = it changed. */
function writeIfChanged(path, text) {
  let before = null;
  try { before = readFileSync(path, 'utf8'); } catch { /* new */ }
  if (before === text) return false;
  mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
  const tmp = `${path}.aregoland-${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o644 });
  renameSync(tmp, path);
  return true;
}

function run(cmd, args, timeoutMs = 600_000) {
  execFileSync(cmd, args, { stdio: 'ignore', timeout: timeoutMs, env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive', LANG: 'C', LC_ALL: 'C' } });
}

/**
 * 5353: sets the distro's security auto-update to the owner's switch, as
 * root, and answers what the host now really does. Cheap when nothing has to
 * change (files compared, units asked), so it runs on every updater run and
 * puts back what someone changed by hand. Throws when a step fails.
 */
export function setHostUpdatesReal({ on }) {
  if (existsSync('/usr/bin/apt-get')) {
    if (on && !existsSync('/usr/bin/unattended-upgrade')) run('apt-get', ['install', '-y', '-qq', 'unattended-upgrades']);
    writeIfChanged(APT_HOST_CONF, aptHostConf(on));
    if (on) {
      for (const u of ['apt-daily.timer', 'apt-daily-upgrade.timer']) {
        const st = tool('systemctl', ['is-enabled', u]).out?.trim();
        if (st && st !== 'enabled' && st !== 'static') run('systemctl', ['enable', '--now', u], 60_000);
      }
    }
    return aptAutoReal();
  }
  if (existsSync('/usr/bin/dnf')) {
    const dnf5 = existsSync('/usr/bin/dnf5');
    const timer = dnf5 ? 'dnf5-automatic.timer' : 'dnf-automatic.timer';
    if (on) {
      const unitThere = (u) => ['/usr/lib/systemd/system', '/lib/systemd/system', '/etc/systemd/system'].some((d) => existsSync(join(d, u)));
      if (!unitThere(timer)) run('dnf', ['install', '-y', '-q', dnf5 ? 'dnf5-plugin-automatic' : 'dnf-automatic']);
      let conf = '';
      try { conf = readFileSync(DNF_AUTOMATIC_CONF, 'utf8'); } catch { /* none yet */ }
      writeIfChanged(DNF_AUTOMATIC_CONF, dnfAutomaticConf(conf));
      if (writeIfChanged(`/etc/systemd/system/${timer}.d/aregoland-nest.conf`, dnfTimerDropIn())) run('systemctl', ['daemon-reload'], 60_000);
      if (tool('systemctl', ['is-enabled', timer]).out?.trim() !== 'enabled') run('systemctl', ['enable', '--now', timer], 60_000);
    } else {
      for (const u of DNF_TIMERS) {
        if (tool('systemctl', ['is-enabled', u]).out?.trim() === 'enabled') run('systemctl', ['disable', '--now', u], 60_000);
      }
    }
    return dnfAutoReal();
  }
  throw new Error('no supported package tool');
}

// ── The call relay (5584, card 10 „Nest — call relay") ──────────────────────

/**
 * The relay rules, loaded at run time: an updater from before 5584 copies only
 * its two own files into its folder, so on the first run after such an update
 * `nest-relay.js` lies only in the installed program. A static import would
 * stop the updater for good; this way the relay just waits one run.
 */
async function loadRelayRules({ libDir, appDir }) {
  return loadSelfModule('nest-relay.js', { libDir, appDir });
}

/** One of the updater's own modules: its folder first, else the installed program (an updater from before copies fewer). */
async function loadSelfModule(name, { libDir, appDir }) {
  for (const dir of [libDir, appDir && join(appDir, 'nest')].filter(Boolean)) {
    const f = join(dir, name);
    if (existsSync(f)) return import(f);
  }
  return null;
}

/** 6116g: shut the console (nest-console-lock.js), loaded at run time like the relay rules. */
async function lockConsoleReal({ libDir, appDir, dataDir }) {
  const m = await loadSelfModule('nest-console-lock.js', { libDir, appDir });
  if (!m) return null;
  const r = m.lockConsole(m.realLockDeps());
  // 5995r: the lines above the login prompt (where the page is / who it belongs to).
  if (dataDir && m.showConsoleLines) {
    try { r.lines = m.showConsoleLines(m.realLineDeps(dataDir)); } catch { /* next run */ }
  }
  // 6116i: getty runs the emergency console instead of login (needs the lib folder's nest-emergency.js).
  // An updater from before 1.85 did not know the file in SELF_FILES: it comes from the app folder here.
  if (libDir && appDir) {
    const src = join(appDir, 'nest', 'nest-emergency.js');
    const dst = join(libDir, 'nest-emergency.js');
    try {
      if (existsSync(src) && (!existsSync(dst) || readFileSync(src, 'utf8') !== readFileSync(dst, 'utf8'))) copyFileSync(src, dst);
    } catch { /* next run */ }
  }
  if (dataDir && libDir && m.layEmergencyConsole && existsSync(join(libDir, 'nest-emergency.js'))) {
    try { r.emergency = m.layEmergencyConsole(m.realConsoleDeps(libDir, dataDir)); } catch { /* next run */ }
  }
  return r;
}

const TURNSERVER_PATHS = ['/usr/bin/turnserver', '/usr/sbin/turnserver', '/usr/local/bin/turnserver'];

/** Our STUN ask, as root, over UDP — 3 tries of 2 s each. */
function stunAsk(rules, host, port) {
  return new Promise((resolve) => {
    const sock = createSocket('udp4');
    const tx = randomBytes(12);
    let tries = 0;
    let timer = null;
    let over = false;
    const done = (ip) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      try { sock.close(); } catch { /* closed */ }
      resolve(ip);
    };
    const send = () => {
      if (tries++ >= 3) { done(null); return; }
      sock.send(rules.stunBindingRequest(tx), port, host, (err) => { if (err) done(null); });
      timer = setTimeout(send, 2000);
    };
    sock.on('message', (msg) => { const ip = rules.stunMappedAddress(msg, tx); if (ip) done(ip); });
    sock.on('error', () => done(null));
    send();
  });
}

/** The machine's own source address towards the STUN host (connect sends no packet). */
function localIpToward(host, port) {
  return new Promise((resolve) => {
    const sock = createSocket('udp4');
    sock.on('error', () => { try { sock.close(); } catch { /* closed */ } resolve(null); });
    sock.connect(port, host, () => {
      let ip = null;
      try { ip = sock.address().address; } catch { ip = null; }
      try { sock.close(); } catch { /* closed */ }
      resolve(ip);
    });
  });
}

/** Writes a root-only file (0600) when its text differs; true = it changed. */
function writePrivateIfChanged(path, text) {
  let before = null;
  try { before = readFileSync(path, 'utf8'); } catch { /* new */ }
  if (before === text) return false;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.aregoland-${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, path);
  return true;
}

function relayDepsReal(rules) {
  const unitPath = join('/etc/systemd/system', rules.TURN_UNIT);
  const stunHost = process.env.NEST_STUN_HOST || rules.DEFAULT_STUN_HOST;
  return {
    turnserver: () => TURNSERVER_PATHS.find((p) => existsSync(p)) ?? null,
    installPackage: () => {
      if (existsSync('/usr/bin/apt-get')) { run('apt-get', ['update', '-qq']); run('apt-get', ['install', '-y', '-qq', 'coturn', 'openssl']); return; }
      if (existsSync('/usr/bin/dnf')) { run('dnf', ['install', '-y', '-q', 'coturn', 'openssl']); return; }
      if (existsSync('/usr/bin/pacman')) { run('pacman', ['-Sy', '--noconfirm', 'coturn', 'openssl']); return; }
      if (existsSync('/usr/bin/zypper')) { run('zypper', ['--non-interactive', 'install', 'coturn', 'openssl']); return; }
      throw new Error('no supported package tool for coturn');
    },
    // The distro's own unit would run with its default config — nobody chose that.
    distroCoturnOff: () => {
      for (const u of ['coturn.service', 'turnserver.service']) {
        const st = tool('systemctl', ['is-enabled', u]).out?.trim();
        const on = tool('systemctl', ['is-active', u]).out?.trim() === 'active';
        if (st === 'enabled' || on) run('systemctl', ['disable', '--now', u], 60_000);
      }
    },
    ensureSecret: () => {
      let s = null;
      try { s = readFileSync(rules.TURN_SECRET_FILE, 'utf8').trim(); } catch { /* none yet */ }
      if (!rules.isSecret(s)) {
        s = randomBytes(32).toString('hex');
        writeFileSync(rules.TURN_SECRET_FILE, s + '\n', { mode: 0o640 });
      }
      // root's, the Nest may read it (Part 2 mints its devices' credentials from it).
      try {
        const gid = Number(execFileSync('id', ['-g', NEST_USER], { encoding: 'utf8' }).trim());
        if (Number.isInteger(gid)) chownSync(rules.TURN_SECRET_FILE, 0, gid);
        chmodSync(rules.TURN_SECRET_FILE, 0o640);
      } catch { /* no service user — the relay still runs */ }
      return s;
    },
    ensureCert: () => {
      const cert = join(rules.TURN_CONF_DIR, 'cert.pem');
      const key = join(rules.TURN_CONF_DIR, 'key.pem');
      if (existsSync(cert) && existsSync(key)) return;
      mkdirSync(rules.TURN_CONF_DIR, { recursive: true, mode: 0o700 });
      // Self-signed: the Nest has no name of its own. TURN over TLS hides the
      // relay talk from the network; the media is E2E (DTLS-SRTP) either way.
      run('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '3650',
        '-subj', '/CN=aregoland-nest', '-keyout', key, '-out', cert], 60_000);
      chmodSync(cert, 0o600);
      chmodSync(key, 0o600);
    },
    stun: () => stunAsk(rules, stunHost, rules.DEFAULT_STUN_PORT),
    localIp: () => localIpToward(stunHost, rules.DEFAULT_STUN_PORT),
    writeConf: (text) => writePrivateIfChanged(join(rules.TURN_CONF_DIR, 'turnserver.conf'), text),
    writeUnit: (text) => writeIfChanged(unitPath, text),
    unitThere: () => existsSync(unitPath),
    daemonReload: () => run('systemctl', ['daemon-reload'], 60_000),
    restart: () => { run('systemctl', ['enable', rules.TURN_UNIT], 60_000); run('systemctl', ['restart', rules.TURN_UNIT], 60_000); },
    stop: () => {
      const st = tool('systemctl', ['is-enabled', rules.TURN_UNIT]).out?.trim();
      const on = tool('systemctl', ['is-active', rules.TURN_UNIT]).out?.trim() === 'active';
      if (st === 'enabled' || on) run('systemctl', ['disable', '--now', rules.TURN_UNIT], 60_000);
    },
    isActive: async () => {
      // Restart=on-failure would hide a crash loop from one look right after a start.
      await new Promise((r) => setTimeout(r, 3000));
      return tool('systemctl', ['is-active', rules.TURN_UNIT]).out?.trim() === 'active';
    },
  };
}

/** 5584: one relay apply as root — the choice from the Nest's folder, the effects real. */
export async function applyRelayReal({ dataDir, appDir, libDir, at }) {
  const rules = await loadRelayRules({ libDir, appDir });
  if (!rules) return null;
  return rules.runRelay({ choice: rules.readRelayFile(dataDir), deps: relayDepsReal(rules), at });
}

// ── As a program (systemd) ────────────────────────────────────────────────────

const SERVICE = 'aregoland-nest';

function realDeps(log) {
  return {
    fetchJson: async (url) => {
      const r = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    },
    fetchText: async (url) => {
      const r = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    },
    download: (url, to) => { execFileSync('curl', ['-fsSL', '--max-time', '600', url, '-o', to]); },
    unpack: (tar, to) => {
      execFileSync('mkdir', ['-p', to]);
      execFileSync('tar', ['-xzf', tar, '-C', to, '--strip-components=1']);
    },
    npmInstall: (dir) => {
      // 5127: the folder belongs to the service user only while npm runs in
      // it, then it is root's again like the installed program.
      const home = mkdtempSync(join(tmpdir(), 'aregoland-nest-npm-'));
      try {
        execFileSync('chown', ['-R', `${NEST_USER}:${NEST_USER}`, dir, home]);
        const [cmd, args] = npmCiCommand(home);
        execFileSync(cmd, args, { cwd: dir, stdio: 'ignore' });
      } finally {
        rmSync(home, { recursive: true, force: true });
        // No catch: a folder the service user could still write never goes live.
        execFileSync('chown', ['-R', 'root:root', dir]);
      }
    },
    gatherHost: (args) => gatherHostReal(args),
    setHostUpdates: (args) => setHostUpdatesReal(args),
    applyRelay: (args) => applyRelayReal(args),
    lockConsole: (args) => lockConsoleReal(args),
    // 6116h: a few seconds first, so the Nest's answer to the app goes out.
    power: async (action) => {
      await new Promise((r) => setTimeout(r, 3000));
      execFileSync('systemctl', [action === 'restart' ? 'reboot' : 'poweroff']);
    },
    secureEnv: () => {
      if (!existsSync(ENV_FILE)) return;
      const gid = Number(execFileSync('id', ['-g', NEST_USER], { encoding: 'utf8' }).trim());
      if (!Number.isInteger(gid)) return;
      chownSync(ENV_FILE, 0, gid);
      chmodSync(ENV_FILE, 0o640);
    },
    service: async (what) => {
      if (what === 'is-active') {
        // Give it time to fall over: Restart=always would hide a crash loop
        // from a single look.
        await new Promise((r) => setTimeout(r, 8000));
        try { return execFileSync('systemctl', ['is-active', SERVICE], { encoding: 'utf8' }).trim() === 'active'; }
        catch { return false; }
      }
      if (what === 'daemon-reload') { execFileSync('systemctl', ['daemon-reload']); return true; }
      execFileSync('systemctl', [what, SERVICE]);
      return true;
    },
    log,
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  if (process.getuid && process.getuid() !== 0) {
    console.error('[nest-update] Nur als root (systemd: aregoland-nest-update.service).');
    process.exit(1);
  }
  const log = (m) => console.log(m);
  runUpdater({
    dataDir: process.env.NEST_DATA_DIR || '/var/lib/aregoland-nest',
    appDir: process.env.NEST_APP_DIR || '/opt/aregoland-nest',
    statusDir: process.env.NEST_UPDATE_STATUS_DIR || DEFAULT_UPDATE_STATUS_DIR,
    libDir: dirname(fileURLToPath(import.meta.url)),
    // Only for a test Nest that is fed from its own server; never set by the installer.
    manifestUrl: process.env.NEST_UPDATE_MANIFEST_URL || DEFAULT_MANIFEST_URL,
    bundleUrl: process.env.NEST_UPDATE_BUNDLE_URL || DEFAULT_BUNDLE_URL,
    // The list may come from a test server as well; the KEYS never come from
    // outside this file — a test server must serve a list the release key signed.
    sumsUrl: process.env.NEST_UPDATE_SUMS_URL || DEFAULT_SUMS_URL,
    ...realDeps(log),
  }).then((r) => { process.exit(r.reason === 'failed' ? 1 : 0); })
    .catch((err) => { console.error(`[nest-update] ${err?.stack ?? err}`); process.exit(1); });
}
