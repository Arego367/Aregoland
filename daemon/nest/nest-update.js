// Nest updates (4225v) — the rules both sides share: the Nest (byte-server.js,
// as its service user) and the root updater (nest-updater.js).
//
// Who does what:
//   * The Nest stores the owner's choice (from the app, PUT /nest/settings) and
//     writes it as `policy.json` into its own folder `<NEST_DATA_DIR>/update/`.
//     „Jetzt aktualisieren" lays the file `now` next to it.
//   * The updater runs as root (systemd timer every 15 minutes, and at once
//     when `now` appears — aregoland-nest-update.path). It reads the policy,
//     compares the published bundle with the installed one, decides with
//     `shouldUpdate`, and writes what it found into `status.json` in ITS OWN
//     folder (`/var/lib/aregoland-nest-update`, root-owned, readable by all).
//     The Nest only reads that file.
//
// Why the status does not lie in the Nest's folder: root writing into a folder
// the service user owns could be bent through a symlink onto any file of the
// system. Root here only READS from the Nest's folder (the policy is parsed and
// reduced to known values, nothing of it is passed on) and deletes `now`
// (unlink removes a link, never its target).
//
// Times are the Nest's local time — the schedule the owner sets is „03:00 at
// home", and the timer runs on that same clock.

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';

export const UPDATE_MODES = ['sofort', 'geplant', 'nie'];
export const UPDATE_EVERY = ['day', 'week'];
/** The root updater's own folder (status.json lives there). */
export const DEFAULT_UPDATE_STATUS_DIR = '/var/lib/aregoland-nest-update';
/** After a failed attempt in mode „sofort", the next try waits this long. */
export const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000;
/**
 * „Geplant": how long after the planned moment the update may still start.
 * The timer runs every 15 minutes; two hours carry a Nest that was briefly off
 * or busy. Outside the window a waiting version waits for the next moment —
 * it never starts at an hour the owner did not choose.
 */
export const PLANNED_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * 5353: the switch „Sicherheitsupdates des Servers" — whether the distro's own
 * security auto-update runs on the machine under the Nest. On by default
 * (Q994); the root updater sets the distro to it (`setHostUpdates`).
 */
export const HOST_UPDATES = ['on', 'off'];

const DEFAULT_POLICY = Object.freeze({ mode: 'sofort', every: 'day', day: 1, time: '03:00', hostUpdates: 'on' });

/** The owner's choice, reduced to known values. Anything else → the default. */
export function normalizePolicy(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const mode = UPDATE_MODES.includes(p.mode) ? p.mode : DEFAULT_POLICY.mode;
  const every = UPDATE_EVERY.includes(p.every) ? p.every : DEFAULT_POLICY.every;
  const day = Number.isInteger(p.day) && p.day >= 1 && p.day <= 7 ? p.day : DEFAULT_POLICY.day;
  const time = typeof p.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.time) ? p.time : DEFAULT_POLICY.time;
  const hostUpdates = HOST_UPDATES.includes(p.hostUpdates) ? p.hostUpdates : DEFAULT_POLICY.hostUpdates;
  return { mode, every, day, time, hostUpdates };
}

/**
 * Checks a patch from the app strictly: an unknown value is refused (the app
 * gets `bad_update`), not silently turned into the default.
 * Returns the merged policy, or null when the patch is not readable.
 */
export function mergePolicyPatch(current, patch) {
  if (!patch || typeof patch !== 'object') return null;
  const next = { ...normalizePolicy(current) };
  if ('mode' in patch) { if (!UPDATE_MODES.includes(patch.mode)) return null; next.mode = patch.mode; }
  if ('every' in patch) { if (!UPDATE_EVERY.includes(patch.every)) return null; next.every = patch.every; }
  if ('day' in patch) { if (!(Number.isInteger(patch.day) && patch.day >= 1 && patch.day <= 7)) return null; next.day = patch.day; }
  if ('time' in patch) {
    if (!(typeof patch.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(patch.time))) return null;
    next.time = patch.time;
  }
  if ('hostUpdates' in patch) { if (!HOST_UPDATES.includes(patch.hostUpdates)) return null; next.hostUpdates = patch.hostUpdates; }
  return next;
}

/** ISO weekday 1 (Monday) … 7 (Sunday) of a local date. */
function isoDay(d) { return ((d.getDay() + 6) % 7) + 1; }

/**
 * The most recent planned moment at or before `now` (local time), as a Date.
 * „Jeden Tag 03:00" at 02:00 → yesterday 03:00; at 04:00 → today 03:00.
 */
export function lastSlot(policy, now) {
  const p = normalizePolicy(policy);
  const [h, m] = p.time.split(':').map(Number);
  const slot = new Date(now.getTime());
  slot.setHours(h, m, 0, 0);
  if (p.every === 'day') {
    if (slot > now) slot.setDate(slot.getDate() - 1);
    return slot;
  }
  let back = (isoDay(slot) - p.day + 7) % 7;
  slot.setDate(slot.getDate() - back);
  if (slot > now) slot.setDate(slot.getDate() - 7);
  return slot;
}

/** The next planned moment after `now` — what the app says („kommt am …"). */
export function nextSlot(policy, now) {
  const last = lastSlot(policy, now);
  const next = new Date(last.getTime());
  next.setDate(next.getDate() + (normalizePolicy(policy).every === 'day' ? 1 : 7));
  return next;
}

/**
 * Does the updater apply a waiting version now?
 *   requested  — „Jetzt aktualisieren" was pressed: yes, whatever the mode.
 *   sofort     — yes; after a failed try only once RETRY_AFTER_FAILURE_MS passed.
 *   geplant    — yes once per planned moment: inside PLANNED_WINDOW_MS after
 *                the last slot, and only when no attempt was made since it.
 *   nie        — no.
 * Nothing waiting → no, always.
 */
export function shouldUpdate({ policy, available, requested, now, lastAttemptAt, lastFailedAt }) {
  if (!available) return false;
  if (requested) return true;
  const p = normalizePolicy(policy);
  if (p.mode === 'nie') return false;
  if (p.mode === 'sofort') {
    if (lastFailedAt && now.getTime() - Date.parse(lastFailedAt) < RETRY_AFTER_FAILURE_MS) return false;
    return true;
  }
  const slot = lastSlot(p, now);
  if (now.getTime() - slot.getTime() >= PLANNED_WINDOW_MS) return false;
  const attempted = lastAttemptAt ? Date.parse(lastAttemptAt) : 0;
  return attempted < slot.getTime();
}

/** When a waiting version comes in mode „geplant": the current slot while its
 *  window is open and untried, else the next one. */
export function plannedAt(policy, now, lastAttemptAt) {
  const slot = lastSlot(policy, now);
  const attempted = lastAttemptAt ? Date.parse(lastAttemptAt) : 0;
  if (now.getTime() - slot.getTime() < PLANNED_WINDOW_MS && attempted < slot.getTime()) return slot;
  return nextSlot(policy, now);
}

// ── The files between the two ───────────────────────────────────────────────

export function updateDirOf(dataDir) { return join(dataDir, 'update'); }

/**
 * 3764ah — the request to set the settings up now (the policy's server-update
 * switch, the call relay). The path unit watched only `PathChanged=` of
 * policy.json / relay.json, and systemd drops a path unit's watches while the
 * service it started runs: a change made during a run (a host look can take
 * minutes) was missed and waited for the 15-minute timer. This file is watched
 * with `PathExists=`, which systemd checks again when the run ends — so a
 * change during a run starts the next one at once. The updater clears it
 * first thing in a run, before it reads the settings.
 */
export const SETTINGS_REQUEST_FILE = 'settings-now';

export function laySettingsRequest(dataDir, now = new Date()) {
  const dir = updateDirOf(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  writeFileSync(join(dir, SETTINGS_REQUEST_FILE), now.toISOString() + '\n', { mode: 0o644 });
}

export function clearSettingsRequest(dataDir) {
  try { unlinkSync(join(updateDirOf(dataDir), SETTINGS_REQUEST_FILE)); } catch { /* not there */ }
}

/**
 * Nest side: lays a settings file for the updater (atomically, own folder) —
 * and, only when its content changed, the request to set it up now.
 * `true` = changed.
 */
export function writeSettingsFile(dataDir, name, text) {
  const dir = updateDirOf(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const dst = join(dir, name);
  let before = null;
  try { before = readFileSync(dst, 'utf8'); } catch { /* first time */ }
  if (before === text) return false;
  const tmp = join(dir, `.${name}.${process.pid}.tmp`);
  writeFileSync(tmp, text, { mode: 0o644 });
  renameSync(tmp, dst);
  laySettingsRequest(dataDir);
  return true;
}

/** Nest side: writes the policy for the updater. */
export function writePolicyFile(dataDir, policy) {
  return writeSettingsFile(dataDir, 'policy.json', JSON.stringify(normalizePolicy(policy)) + '\n');
}

/** Nest side: „Jetzt aktualisieren" — lays the request the path unit watches. */
export function writeUpdateRequest(dataDir, now = new Date()) {
  const dir = updateDirOf(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  writeFileSync(join(dir, 'now'), now.toISOString() + '\n', { mode: 0o644 });
}

// ── 6116h: restart and shutdown from the app ─────────────────────────────────
// The Nest's service user may not reboot the machine; it lays `update/power`
// ({action, at}) and the path unit starts the root updater, which takes the
// request (fresh only: laid within POWER_FRESH_MS) and reboots or powers off.

export const POWER_ACTIONS = ['restart', 'shutdown'];
/** A request older than this is dropped, never acted on (the updater was not there). */
export const POWER_FRESH_MS = 10 * 60 * 1000;

/** Nest side: lays the power request the path unit watches. */
export function writePowerRequest(dataDir, action, now = new Date()) {
  if (!POWER_ACTIONS.includes(action)) throw new Error(`power: unknown action ${action}`);
  const dir = updateDirOf(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  writeFileSync(join(dir, 'power'), JSON.stringify({ action, at: now.toISOString() }) + '\n', { mode: 0o644 });
}

/** Updater side: takes the power request (it is gone after) → its action when fresh, else null. */
export function takePowerRequest(dataDir, now = new Date()) {
  const file = join(updateDirOf(dataDir), 'power');
  let raw = null;
  try { raw = readFileSync(file, 'utf8'); } catch { return null; }
  try { unlinkSync(file); } catch { /* gone already */ }
  try {
    const r = JSON.parse(raw);
    const at = Date.parse(r?.at);
    if (!POWER_ACTIONS.includes(r?.action) || !Number.isFinite(at)) return null;
    const age = now.getTime() - at;
    return age >= -60_000 && age <= POWER_FRESH_MS ? r.action : null;
  } catch {
    return null;
  }
}

/** Updater side: the policy as the Nest left it (reduced to known values). */
export function readPolicyFile(dataDir) {
  try { return normalizePolicy(JSON.parse(readFileSync(join(updateDirOf(dataDir), 'policy.json'), 'utf8'))); }
  catch { return normalizePolicy(null); }
}

export function updateRequested(dataDir) {
  return existsSync(join(updateDirOf(dataDir), 'now'));
}

export function clearUpdateRequest(dataDir) {
  try { unlinkSync(join(updateDirOf(dataDir), 'now')); } catch { /* not there */ }
}

/** Both sides: what the updater found last. null = no updater on this Nest. */
export function readStatusFile(statusDir) {
  try {
    const s = JSON.parse(readFileSync(join(statusDir, 'status.json'), 'utf8'));
    return s && typeof s === 'object' ? s : null;
  } catch {
    return null;
  }
}

/** Updater side: writes status.json atomically into its own folder. */
export function writeStatusFile(statusDir, status) {
  mkdirSync(statusDir, { recursive: true, mode: 0o755 });
  const tmp = join(statusDir, `.status.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(status) + '\n', { mode: 0o644 });
  renameSync(tmp, join(statusDir, 'status.json'));
}

/**
 * The `update` block the app gets on GET /nest/settings.
 * `installed:false` = this Nest has no updater yet (set up before 4225v):
 * the app then says so and names the installer once.
 */
export function updateStateForApp({ policy, status, requested, now = new Date() }) {
  const p = normalizePolicy(policy);
  const s = status || null;
  return {
    installed: !!s,
    mode: p.mode,
    every: p.every,
    day: p.day,
    time: p.time,
    // 5353: the owner's wish; what the server really does is `host.auto`.
    hostUpdates: p.hostUpdates,
    available: s?.available ?? null,
    state: requested && s?.state !== 'updating' ? 'requested' : (s?.state ?? 'idle'),
    lastUpdateAt: s?.lastUpdateAt ?? null,
    lastError: s?.lastError ?? null,
    checkedAt: s?.checkedAt ?? null,
    nextAt: p.mode === 'geplant' && s?.available ? plannedAt(p, now, s?.lastAttemptAt ?? null).toISOString() : null,
  };
}

// ── The host (5352, card 10 10.60) ───────────────────────────────────────────
//
// What the Nest page shows of the machine under the Nest: System, Sicherheits-
// updates, Neustart. Pending security updates and the auto-update state need
// root or the distro's tools, so the ROOT updater gathers them on each run
// (nest-updater.js `gatherHost`) and writes them as `host` into its own
// status.json; the Nest only reads it (5148p §1). The parsers here are pure,
// so the smoke drives them with recorded tool output.
//
// `host` in status.json and on GET /nest/settings:
//   { system, auto, securityPending, securitySince, lastUpdateAt, reboot, listsAt, at }
//   system          „Debian 12" (os-release NAME without „GNU/Linux" + VERSION_ID), or null
//   auto            the distro's own security auto-update is on (true/false), null = unknown
//   securityPending how many security updates wait, null = unknown (no supported tool)
//   securitySince   since when at least one waits (first run that saw one), or null
//   lastUpdateAt    when the package database last changed, or null
//   reboot          the host needs a reboot for an update to take effect, null = unknown
//   listsAt         when the package lists were last refreshed by the updater
//   at              when this was gathered
//   (5353) autoWant the switch the updater last set the distro to („on"/„off"),
//                   null = it never set it (old updater, or a host it cannot set)
//   (5353) autoError why setting it failed last time, or null

/** Security updates waiting longer than this make „Braucht deine Aufmerksamkeit". */
export const SECURITY_ATTENTION_DAYS = 3;
/** The updater refreshes the package lists itself at most this often (an „aus" host would never). */
export const HOST_LISTS_REFRESH_MS = 12 * 60 * 60 * 1000;

/** os-release text → „Debian 12" / „Ubuntu 24.04" / „Fedora Linux 41"; null when unreadable. */
export function systemOfOsRelease(text) {
  if (typeof text !== 'string') return null;
  const field = (k) => {
    const m = text.match(new RegExp(`^${k}=(.*)$`, 'm'));
    return m ? m[1].trim().replace(/^(["'])(.*)\1$/, '$2').trim() : '';
  };
  const name = field('NAME').replace(/\s*GNU\/Linux$/i, '').trim();
  const ver = field('VERSION_ID');
  const out = [name, ver].filter(Boolean).join(' ') || field('PRETTY_NAME');
  return out ? out.slice(0, 64) : null;
}

/** `apt-get -s dist-upgrade` output → how many packages come from a security origin. */
export function countAptSecurity(simText) {
  if (typeof simText !== 'string') return null;
  return simText.split('\n').filter((l) => /^Inst\s/.test(l) && /\(.*security/i.test(l)).length;
}

/** `apt-config dump` → is APT::Periodic::Unattended-Upgrade switched on. */
export function aptAutoOn(dumpText) {
  if (typeof dumpText !== 'string') return null;
  const m = dumpText.match(/^APT::Periodic::Unattended-Upgrade\s+"([^"]*)";/m);
  return !!m && m[1] !== '' && m[1] !== '0';
}

/** `dnf updateinfo list --security` → how many distinct packages a security advisory names. */
export function countDnfSecurity(listText) {
  if (typeof listText !== 'string') return null;
  const pkgs = new Set();
  for (const line of listText.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length >= 3 && /sec/i.test(cols[1]) && /^[A-Za-z0-9]/.test(cols[0])) pkgs.add(cols[cols.length - 1]);
  }
  return pkgs.size;
}

/**
 * Carries the host state from one run to the next: `securitySince` stays the
 * first moment one was seen while some keep waiting, and drops when none wait.
 * `found` fields left undefined keep the previous value (a check not run now).
 */
export function nextHostState(prev, found, nowIso) {
  const p = prev && typeof prev === 'object' ? prev : {};
  const pick = (k) => (found[k] === undefined ? (p[k] ?? null) : found[k]);
  const securityPending = pick('securityPending');
  const securitySince = Number.isInteger(securityPending) && securityPending > 0
    ? (Number.isInteger(p.securityPending) && p.securityPending > 0 && p.securitySince ? p.securitySince : nowIso)
    : null;
  return {
    system: pick('system'),
    auto: pick('auto'),
    securityPending,
    securitySince,
    lastUpdateAt: pick('lastUpdateAt'),
    reboot: pick('reboot'),
    listsAt: pick('listsAt'),
    autoWant: pick('autoWant'),
    autoError: pick('autoError'),
    at: nowIso,
  };
}

/** The `host` block the app gets — known values only, null without an updater or before its first look. */
export function hostStateForApp(status) {
  const h = status?.host;
  if (!h || typeof h !== 'object') return null;
  const str = (v) => (typeof v === 'string' && v ? v.slice(0, 64) : null);
  const bool = (v) => (typeof v === 'boolean' ? v : null);
  return {
    system: str(h.system),
    auto: bool(h.auto),
    securityPending: Number.isInteger(h.securityPending) && h.securityPending >= 0 ? h.securityPending : null,
    securitySince: str(h.securitySince),
    lastUpdateAt: str(h.lastUpdateAt),
    reboot: bool(h.reboot),
    autoWant: HOST_UPDATES.includes(h.autoWant) ? h.autoWant : null,
    autoError: typeof h.autoError === 'string' && h.autoError ? h.autoError.slice(0, 200) : null,
    at: str(h.at),
  };
}

// ── Setting the host's auto updates (5353, card 10 10.60) ────────────────────
//
// The switch „Sicherheitsupdates des Servers": the Nest writes `hostUpdates`
// into policy.json, the ROOT updater sets the distro to it on every run
// (nest-updater.js `setHostUpdatesReal`) and reports what the host then really
// does as `host.auto` — the page shows that, not the wish (5148p §2).
//   Debian/Ubuntu: unattended-upgrades with the distro's own origins (both
//     ship the security origin), switched by our own apt.conf.d file, which
//     also lets it reboot at 04:00 when an update needs it.
//   Fedora/RHEL: dnf-automatic, security only, applying, rebooting when
//     needed, its timer moved to 04:00.
//   Anything else: not possible — `auto` stays null and the page shows no switch.

/** When the host may reboot for an update (the sentence under the switch names it). */
export const HOST_REBOOT_TIME = '04:00';
/** Our own apt config file; sorts after 20auto-upgrades and 50unattended-upgrades. */
export const APT_HOST_CONF = '/etc/apt/apt.conf.d/52aregoland-nest-host-updates';
export const DNF_AUTOMATIC_CONF = '/etc/dnf/automatic.conf';

/** The text of our apt.conf.d file for the switch. */
export function aptHostConf(on) {
  const head = '// Aregoland Nest (5353): the switch „Sicherheitsupdates des Servers" on the Nest page.\n'
    + '// Written by the Nest updater (nest-updater.js) — set it in the app, not here.\n';
  return on
    ? head + 'APT::Periodic::Update-Package-Lists "1";\n'
      + 'APT::Periodic::Unattended-Upgrade "1";\n'
      + 'Unattended-Upgrade::Automatic-Reboot "true";\n'
      + `Unattended-Upgrade::Automatic-Reboot-Time "${HOST_REBOOT_TIME}";\n`
    : head + 'APT::Periodic::Unattended-Upgrade "0";\n';
}

/**
 * dnf-automatic's config with our three keys set in `[commands]` — security
 * only, applied, reboot when needed. Every other line stays as it was; a
 * missing section or key is added.
 */
export function dnfAutomaticConf(text) {
  const want = { upgrade_type: 'security', apply_updates: 'yes', reboot: 'when-needed' };
  const lines = typeof text === 'string' && text ? text.replace(/\n$/, '').split('\n') : [];
  let section = null;
  let commandsEnd = -1;
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const sec = lines[i].match(/^\s*\[([^\]]+)\]\s*$/);
    if (sec) { section = sec[1].trim(); continue; }
    if (section !== 'commands') continue;
    if (lines[i].trim()) commandsEnd = i;
    const kv = lines[i].match(/^\s*([A-Za-z_]+)\s*=/);
    if (kv && kv[1] in want) { lines[i] = `${kv[1]} = ${want[kv[1]]}`; seen.add(kv[1]); }
  }
  const missing = Object.keys(want).filter((k) => !seen.has(k)).map((k) => `${k} = ${want[k]}`);
  if (missing.length) {
    const at = lines.findIndex((l) => /^\s*\[commands\]\s*$/.test(l));
    if (at < 0) lines.push(...(lines.length ? [''] : []), '[commands]', ...missing);
    else lines.splice((commandsEnd >= 0 ? commandsEnd : at) + 1, 0, ...missing);
  }
  return lines.join('\n') + '\n';
}

/** systemd timer drop-in: dnf-automatic runs (and reboots) at HOST_REBOOT_TIME. */
export function dnfTimerDropIn() {
  return '# Aregoland Nest (5353): updates and a needed reboot at night.\n'
    + `[Timer]\nOnCalendar=\nOnCalendar=*-*-* ${HOST_REBOOT_TIME}:00\nRandomizedDelaySec=0\n`;
}
