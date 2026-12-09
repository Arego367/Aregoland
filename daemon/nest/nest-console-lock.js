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
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
