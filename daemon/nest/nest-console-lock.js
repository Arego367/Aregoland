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
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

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

// ── 6116i: the emergency console in place of login ──────────────────────────
// On a Nest-only machine getty runs the emergency console (nest-emergency.js)
// instead of `login`: it asks for the one-time code a confirmed device made,
// and a fitting code opens restart / network check / log — once, no shell.
// The drop-in carries no --autologin, so lockConsole leaves it alone. The
// wrapper is a small shell file (agetty's -l takes a path, no arguments).

/** The program getty runs in place of login. */
export const CONSOLE_WRAPPER = '/usr/local/sbin/aregoland-nest-console';
/** The getty units that get the emergency console (each reads its tty from stdin, `-`). */
export const CONSOLE_UNITS = ['container-getty@.service', 'console-getty.service', 'getty@.service'];
export const CONSOLE_DROPIN_NAME = 'aregoland-nest-console.conf';

/** The wrapper's text: node runs nest-emergency.js from the updater's lib folder with the Nest's data folder. */
export function consoleWrapperText(libDir, dataDir) {
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  return `#!/bin/sh\n# Aregoland Nest — emergency console (6116i), run by getty instead of login.\nexec /usr/bin/env node ${q(join(libDir, 'nest-emergency.js'))} ${q(dataDir)}\n`;
}

/** The getty drop-in: agetty without its login prompt (-n) runs the wrapper (-l). */
export function consoleDropInText() {
  return [
    '# Aregoland Nest (6116i): the console asks for the emergency code, never for a login.',
    '[Service]',
    'ExecStart=',
    `ExecStart=-/sbin/agetty --noclear -n -l ${CONSOLE_WRAPPER} --keep-baud - 115200,38400,9600 $TERM`,
    '',
  ].join('\n');
}

/**
 * One pass, after lockConsole. `deps`: { virt(), marker(), read(path) → text|null,
 * write(path, text, mode), reload(), libDir, dataDir }. Lays the wrapper and the
 * drop-ins when they differ. Returns 'skipped' | 'same' | 'laid'.
 */
export function layEmergencyConsole(deps) {
  if (!nestOnly({ virt: deps.virt(), marker: deps.marker() })) return 'skipped';
  if (!deps.libDir || !deps.dataDir) return 'skipped';
  const want = [[CONSOLE_WRAPPER, consoleWrapperText(deps.libDir, deps.dataDir), 0o755]];
  for (const unit of CONSOLE_UNITS) want.push([`/etc/systemd/system/${unit}.d/${CONSOLE_DROPIN_NAME}`, consoleDropInText(), 0o644]);
  let changed = false;
  for (const [path, text, mode] of want) {
    if (deps.read(path) === text) continue;
    deps.write(path, text, mode);
    changed = true;
  }
  if (!changed) return 'same';
  deps.reload();
  return 'laid';
}

/** The real machine (root). The running gettys restart, so the console asks at once. */
export function realConsoleDeps(libDir, dataDir) {
  const base = realLockDeps();
  return {
    virt: base.virt,
    marker: base.marker,
    libDir,
    dataDir,
    read: (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } },
    write: (p, text, mode) => {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text, { mode });
      chmodSync(p, mode);
    },
    reload: () => {
      try { execFileSync('systemctl', ['daemon-reload'], { stdio: 'ignore' }); } catch { /* next run */ }
      try { execFileSync('systemctl', ['try-restart', 'container-getty@*.service', 'console-getty.service', 'getty@*.service'], { stdio: 'ignore' }); } catch { /* next boot */ }
    },
  };
}
