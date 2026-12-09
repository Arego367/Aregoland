// The Nest's console stays shut (6116g; Aras 5927, rule draft 831).
//
// Nobody logs in on a Nest: no password, no automatic login, no shell on its
// console. Restart and shutdown go through the app; maintenance through a
// one-time emergency code a confirmed device makes (6116i). The updater runs
// this as root on every run (every 15 min), so an existing Nest shuts its
// console with its next run by itself and a hand-made opening is closed again.
//
// Where: only on a machine that is the Nest's alone — a container (the
// Proxmox installer makes an LXC container for it) or one that carries the
// marker `/etc/aregoland-nest-locked` (the Proxmox installer lays it). A
// person's own Linux server with the Nest beside other things keeps its logins.
//
// What, both idempotent:
//   1. root's password is locked (`passwd -l root`) — no login with it;
//   2. drop-ins that log a console in by themselves (`--autologin` in a getty
//      unit's .d folder) are removed.
// The Proxmox host's own `--cmode shell` (a shell without login, past the
// container's getty) cannot be changed from inside; install-proxmox.sh and the
// host's `aregoland-nest-pair` set `--cmode tty` (card 10).
//
// Built-ins only (Node fs + child_process).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Laid by install-proxmox.sh: this machine is the Nest's alone. */
export const LOCK_MARKER = '/etc/aregoland-nest-locked';

/** The getty units whose drop-ins could log a console in by themselves. */
export const GETTY_DROPIN_DIRS = [
  '/etc/systemd/system/container-getty@.service.d',
  '/etc/systemd/system/console-getty.service.d',
  '/etc/systemd/system/getty@.service.d',
  '/etc/systemd/system/getty@tty1.service.d',
  '/etc/systemd/system/serial-getty@.service.d',
];

/** Is this machine the Nest's alone? `virt` = output of `systemd-detect-virt -c` ('none' on bare metal). */
export function nestOnly({ virt, marker }) {
  return marker === true || (typeof virt === 'string' && virt.trim() !== '' && virt.trim() !== 'none');
}

/** `passwd -S root` → is the password locked (second field `L`)? */
export function rootLocked(statusLine) {
  return String(statusLine || '').trim().split(/\s+/)[1] === 'L';
}

/** A drop-in text that logs in by itself. */
export function isAutologin(text) {
  return /--autologin\b/.test(String(text || ''));
}

/**
 * One pass. `deps`: { virt(), marker(), rootStatus(), lockRoot(), dropIns() → [{path, text}],
 * remove(path), reload() }. Returns `{ state: 'locked'|'skipped', changed: [what] }`.
 */
export function lockConsole(deps) {
  if (!nestOnly({ virt: deps.virt(), marker: deps.marker() })) return { state: 'skipped', changed: [] };
  const changed = [];
  if (!rootLocked(deps.rootStatus())) { deps.lockRoot(); changed.push('root password'); }
  let removed = 0;
  for (const d of deps.dropIns()) {
    if (isAutologin(d.text)) { deps.remove(d.path); removed += 1; changed.push(`autologin ${d.path}`); }
  }
  if (removed) deps.reload();
  return { state: 'locked', changed };
}

/** The real machine (root). */
export function realLockDeps() {
  const out = (cmd, args) => {
    try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (err) { return typeof err?.stdout === 'string' ? err.stdout : ''; }
  };
  return {
    virt: () => out('systemd-detect-virt', ['-c']),
    marker: () => existsSync(LOCK_MARKER),
    rootStatus: () => out('passwd', ['-S', 'root']),
    lockRoot: () => { execFileSync('passwd', ['-l', 'root'], { stdio: 'ignore' }); },
    dropIns: () => GETTY_DROPIN_DIRS.filter((d) => existsSync(d)).flatMap((d) =>
      readdirSync(d).filter((f) => f.endsWith('.conf')).map((f) => {
        const path = join(d, f);
        let text = '';
        try { text = readFileSync(path, 'utf8'); } catch {}
        return { path, text };
      })),
    remove: (path) => { rmSync(path, { force: true }); },
    reload: () => { execFileSync('systemctl', ['daemon-reload'], { stdio: 'ignore' }); },
  };
}

// ── 5995r: the lines above the login prompt ─────────────────────────────────
// The Nest service (no root) lays `<data>/update/console.json` — before linking
// where its page is in the home network, after linking who it belongs to
// (nest-home.js consoleLines). This root side puts them into getty's issue
// folder, so Proxmox → Container → Konsole shows them above „login:“, and asks
// the running gettys to show them again. Only on a Nest-only machine, like the
// lock above; a person's own server keeps its console as it is.

/** The issue file getty reads (agetty: /etc/issue.d/*.issue). */
export const ISSUE_FILE = '/etc/issue.d/aregoland-nest.issue';

/**
 * The issue text from console.json: at most 4 lines of at most 120 characters,
 * control characters out, and no backslash — agetty reads `\x` as an escape
 * (\n would print the host name, \l the tty). Empty → null.
 */
export function issueText(json) {
  let lines;
  try { lines = JSON.parse(String(json ?? '')).lines; } catch { return null; }
  if (!Array.isArray(lines)) return null;
  const clean = lines
    .filter((l) => typeof l === 'string')
    .map((l) => l.replace(/[\u0000-\u001f\u007f\\]/g, '').trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 4);
  return clean.length ? `\n${clean.join('\n')}\n\n` : null;
}

/**
 * One pass. `deps`: { virt(), marker(), readJson() → text|null, readIssue() → text|null,
 * writeIssue(text), removeIssue(), reload() }. Returns 'skipped'|'same'|'written'|'removed'.
 */
export function showConsoleLines(deps) {
  if (!nestOnly({ virt: deps.virt(), marker: deps.marker() })) return 'skipped';
  const want = issueText(deps.readJson());
  const have = deps.readIssue();
  if (want == null) {
    if (have == null) return 'same';
    deps.removeIssue();
    deps.reload();
    return 'removed';
  }
  if (have === want) return 'same';
  deps.writeIssue(want);
  deps.reload();
  return 'written';
}

/** The real machine (root); `dataDir` = the Nest's folder. */
export function realLineDeps(dataDir) {
  const base = realLockDeps();
  const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
  return {
    virt: base.virt,
    marker: base.marker,
    readJson: () => read(join(dataDir, 'update', 'console.json')),
    readIssue: () => read(ISSUE_FILE),
    writeIssue: (text) => { mkdirSync('/etc/issue.d', { recursive: true }); writeFileSync(ISSUE_FILE, text, { mode: 0o644 }); },
    removeIssue: () => { rmSync(ISSUE_FILE, { force: true }); },
    // A getty already showing its prompt prints the new lines at once; an old
    // agetty without --reload shows them at the next prompt.
    reload: () => { try { execFileSync('agetty', ['--reload'], { stdio: 'ignore' }); } catch { /* next prompt */ } },
  };
}
