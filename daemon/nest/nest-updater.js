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
//   6. (5127) keep /etc/aregoland-nest.env root's: root reads it (this unit,
//      aregoland-nest-pair), so the service user may only read it, never write.
//
// Status (`/var/lib/aregoland-nest-update/status.json`) after every run:
//   { installedVersion, installedSha, available, availableSha, state, checkedAt,
//     lastAttemptAt, lastUpdateAt, lastFailedAt, lastError }
// `state`: idle | updating | failed. The Nest shows it in the app.

import { createHash } from 'crypto';
import { chmodSync, chownSync, createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, renameSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import {
  DEFAULT_UPDATE_STATUS_DIR, clearUpdateRequest, readPolicyFile, readStatusFile,
  shouldUpdate, updateRequested, writeStatusFile,
} from './nest-update.js';

export const DEFAULT_MANIFEST_URL = 'https://aregoland.eu/nest/nest-version.json';
export const DEFAULT_BUNDLE_URL = 'https://aregoland.eu/nest/nest-bundle.tar.gz';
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
export const SELF_FILES = ['nest-updater.js', 'nest-update.js'];
/** Unit files of the new bundle that replace the installed ones. */
export const UNIT_FILES = ['aregoland-nest-update.service', 'aregoland-nest-update.timer', 'aregoland-nest-update.path'];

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

/**
 * One updater run. Every outside effect comes in through `deps`, so the smoke
 * drives the whole run without a network, a root shell or systemd.
 */
export async function runUpdater({
  dataDir, appDir, statusDir = DEFAULT_UPDATE_STATUS_DIR, libDir = null, unitDir = '/etc/systemd/system',
  manifestUrl = DEFAULT_MANIFEST_URL, bundleUrl = DEFAULT_BUNDLE_URL,
  fetchJson, download, unpack, npmInstall, service, secureEnv = () => {}, now = () => new Date(), log = () => {},
}) {
  // 5127: before anything else, also on a run that brings nothing.
  try { secureEnv(); } catch (err) { log(`[nest-update] env file: ${err?.message ?? err}`); }
  const at = () => now().toISOString();
  const prev = readStatusFile(statusDir) || {};
  const installed = readInstalled(appDir);
  const base = {
    ...prev,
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
  if (unitsChanged) { try { await service('daemon-reload'); } catch { /* next boot */ } }

  const after = readInstalled(appDir);
  writeStatusFile(statusDir, {
    ...status, installedVersion: after.version, installedSha: sha, available: null, availableSha: null,
    state: 'idle', lastAttemptAt: at(), lastUpdateAt: at(), lastError: null,
  });
  log(`[nest-update] Version ${after.version ?? sha.slice(0, 7)} läuft.`);
  return { applied: true, version: after.version };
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
    ...realDeps(log),
  }).then((r) => { process.exit(r.reason === 'failed' ? 1 : 0); })
    .catch((err) => { console.error(`[nest-update] ${err?.stack ?? err}`); process.exit(1); });
}
