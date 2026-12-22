// The Nest's emergency access (6116i; Aras 5927 point 3, rule draft 831).
//
// The console is shut (6116g, nest-console-lock.js). When the Nest no longer
// runs right, a confirmed account device makes a one-time emergency code on
// the Nest page („Wartung" → „Notfall-Code erstellen", card 10 10.95). The code
// itself never reaches the Nest: the app sends only a salted PBKDF2 hash of it
// (`POST /nest/emergency-code`). The Nest keeps that hash in
// `<data>/update/emergency.json` for one hour; a new code replaces the old one.
//
// On a Nest-only machine the root updater has getty run THIS file instead of
// `login` (nest-console-lock.js `CONSOLE_DROPIN`): it asks for the code, and a
// code that fits opens a small maintenance menu — restart, network check, the
// Nest's log — once: the hash goes with the first fitting entry. No shell, and
// nothing in it opens account data (nothing on the disk does, 6116f).
//
// Built-ins only (Node crypto, fs, readline, child_process).

import { pbkdf2Sync, timingSafeEqual } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** How long a code holds, from the moment the Nest took its hash. */
export const EMERGENCY_VALID_MS = 60 * 60 * 1000;
/** PBKDF2-SHA256 rounds the app uses — the Nest takes no fewer. */
export const EMERGENCY_MIN_ITERATIONS = 100_000;
export const EMERGENCY_MAX_ITERATIONS = 2_000_000;
/** The code's alphabet (no 0/O, 1/I/L): 31 signs, 8 characters ≈ 39.6 bits. */
export const EMERGENCY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const EMERGENCY_LENGTH = 8;
/** Wrong entries before the console waits a minute. */
export const EMERGENCY_TRIES = 5;
/** An open maintenance menu ends after this long without input. */
export const EMERGENCY_IDLE_MS = 15 * 60 * 1000;

const FILE = 'emergency.json';

/** `abcd-efgh`, `ABCD EFGH` → `ABCDEFGH`; anything outside the alphabet stays and so never fits. */
export function normalizeCode(text) {
  return String(text ?? '').toUpperCase().replace(/[\s-]/g, '');
}

/** The hash the app sends: hex PBKDF2-SHA256(code, salt, iterations, 32 bytes). */
export function codeHash(code, saltB64url, iterations) {
  return pbkdf2Sync(normalizeCode(code), Buffer.from(saltB64url, 'base64url'), iterations, 32, 'sha256').toString('hex');
}

/** The door's body checked: `{ salt, hash, iterations }` → the record to keep, or null. */
export function emergencyRecord(body, now = new Date()) {
  const salt = typeof body?.salt === 'string' ? body.salt : '';
  const hash = typeof body?.hash === 'string' ? body.hash : '';
  const iterations = Number(body?.iterations);
  if (!/^[A-Za-z0-9_-]{22,64}$/.test(salt)) return null;
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  if (!Number.isInteger(iterations) || iterations < EMERGENCY_MIN_ITERATIONS || iterations > EMERGENCY_MAX_ITERATIONS) return null;
  return { salt, hash, iterations, until: new Date(now.getTime() + EMERGENCY_VALID_MS).toISOString() };
}

/** Nest side (service user): keeps the record (0600), a new one replaces the old. */
export function writeEmergencyRecord(dataDir, record) {
  const dir = join(dataDir, 'update');
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const file = join(dir, FILE);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(record) + '\n', { mode: 0o600 });
  renameSync(tmp, file);
}

/** The kept record, or null (none, unreadable). */
export function readEmergencyRecord(dataDir) {
  try {
    const r = JSON.parse(readFileSync(join(dataDir, 'update', FILE), 'utf8'));
    return r && typeof r === 'object' ? r : null;
  } catch {
    return null;
  }
}

/** The record goes — after the first fitting entry, or when it has run out. */
export function dropEmergencyRecord(dataDir) {
  try { unlinkSync(join(dataDir, 'update', FILE)); } catch { /* gone already */ }
}

/** Does `code` fit the kept record at `now`? 'fits' | 'none' | 'expired' | 'wrong'. */
export function checkCode(record, code, now = new Date()) {
  if (!record || typeof record.hash !== 'string' || typeof record.salt !== 'string') return 'none';
  const until = Date.parse(record.until);
  if (!Number.isFinite(until) || now.getTime() > until) return 'expired';
  const iterations = Number(record.iterations);
  if (!Number.isInteger(iterations) || iterations < EMERGENCY_MIN_ITERATIONS || iterations > EMERGENCY_MAX_ITERATIONS) return 'none';
  const want = Buffer.from(record.hash, 'hex');
  let got;
  try { got = Buffer.from(codeHash(code, record.salt, iterations), 'hex'); } catch { return 'wrong'; }
  return want.length === got.length && timingSafeEqual(want, got) ? 'fits' : 'wrong';
}

// ── The console (root, run by getty instead of login) ───────────────────────
// Texts German first, English after: the console knows no language.

export const CONSOLE_TEXT = {
  title: 'Aregoland Nest — Notfall-Zugang / emergency access',
  intro: 'Den Notfall-Code erstellst du in der App: Nest → Wartung. / Make the code in the app: Nest → Maintenance.',
  ask: 'Notfall-Code / Emergency code: ',
  none: 'Für dieses Nest gibt es gerade keinen Notfall-Code. / There is no emergency code for this Nest right now.',
  expired: 'Der Notfall-Code ist abgelaufen. Erstelle in der App einen neuen. / The code has run out. Make a new one in the app.',
  wrong: 'Der Code passt nicht. / The code does not fit.',
  wait: 'Zu viele falsche Eingaben — eine Minute warten. / Too many wrong entries — wait a minute.',
  open: 'Notfall-Zugang offen. Der Code gilt jetzt nicht mehr. / Emergency access open. The code no longer holds.',
  menu: '1 Neu starten / restart   2 Netzwerk prüfen / network check   3 Protokoll lesen / read the log   4 Beenden / end',
  pick: 'Auswahl / choice: ',
  restart: 'Das Nest startet neu. / The Nest restarts.',
  idle: 'Keine Eingabe — Notfall-Zugang beendet. / No input — emergency access ended.',
};

/** The network check's lines: addresses, routes, name lookup, the Aregoland server. */
export function networkCheck(run) {
  const out = [];
  out.push(run('ip', ['-brief', 'address']));
  out.push(run('ip', ['route']));
  out.push(run('getent', ['hosts', 'aregoland.eu']) || 'aregoland.eu: kein Name / no name');
  out.push(run('curl', ['-sS', '-o', '/dev/null', '-m', '10', '-w', 'aregoland.eu: HTTP %{http_code}\\n', 'https://aregoland.eu/nest/nest-version.json']) || 'aregoland.eu: nicht erreichbar / not reachable');
  return out.filter(Boolean).join('\n');
}

/**
 * 6116ep: the log as the console shows it — device ids, long hex runs (ids,
 * object hashes) and names someone gave a device are masked. New lines carry
 * none of the first and last; the journal still holds those of older versions.
 */
export function maskLog(text) {
  return String(text ?? '')
    .replace(/\bA[CL]-[0-9A-Za-z]+(?:-[0-9A-Za-z]+)*/g, '…')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '…')
    .replace(/\b[0-9a-f]{16,}\b/gi, '…')
    .replace(/(Direkte Leitung offen) \([^)\n]*\)/g, '$1')
    .replace(/(Geräte-Name aus der App gesetzt|Anfrage von):.*$/gm, '$1: …');
}

/**
 * One console session. `io`: { write(text), ask(prompt) → Promise<string|null> (null = no input / end),
 * sleep(ms) }; `deps`: { read(), drop(), now(), restart(), network() → text, log() → text }.
 * Returns how it ended: 'restart' | 'ended' | 'idle' | 'gone'.
 */
export async function consoleSession(io, deps) {
  io.write(`\n${CONSOLE_TEXT.title}\n${CONSOLE_TEXT.intro}\n\n`);
  let wrong = 0;
  for (;;) {
    const entry = await io.ask(CONSOLE_TEXT.ask);
    if (entry === null) return 'gone';
    if (normalizeCode(entry) === '') continue;
    const record = deps.read();
    const r = checkCode(record, entry, deps.now());
    if (r === 'fits') { deps.drop(); break; }
    if (r === 'expired') deps.drop();
    io.write(`${CONSOLE_TEXT[r]}\n`);
    await io.sleep(3000);
    wrong += 1;
    if (wrong >= EMERGENCY_TRIES) { io.write(`${CONSOLE_TEXT.wait}\n`); await io.sleep(60_000); wrong = 0; }
  }
  io.write(`\n${CONSOLE_TEXT.open}\n`);
  for (;;) {
    io.write(`\n${CONSOLE_TEXT.menu}\n`);
    const pick = await io.ask(CONSOLE_TEXT.pick);
    if (pick === null) return 'idle';
    const p = pick.trim();
    if (p === '1') { io.write(`${CONSOLE_TEXT.restart}\n`); deps.restart(); return 'restart'; }
    if (p === '2') io.write(`${deps.network()}\n`);
    else if (p === '3') io.write(`${maskLog(deps.log())}\n`);
    else if (p === '4') return 'ended';
  }
}

async function main(dataDir) {
  const { createInterface } = await import('node:readline');
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let closed = false;
  rl.on('close', () => { closed = true; });
  const run = (cmd, args) => {
    try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd(); }
    catch (err) { return typeof err?.stdout === 'string' ? err.stdout.trimEnd() : ''; }
  };
  const io = {
    write: (t) => { process.stdout.write(t); },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    ask: (prompt) => new Promise((resolve) => {
      if (closed) { resolve(null); return; }
      // 6116er: every way out takes the close listener back — left behind, the
      // eleventh input printed Node's listener warning onto the console.
      const done = (v) => { clearTimeout(idle); rl.off('close', onClose); resolve(v); };
      const onClose = () => done(null);
      const idle = setTimeout(() => { process.stdout.write(`\n${CONSOLE_TEXT.idle}\n`); done(null); }, EMERGENCY_IDLE_MS);
      rl.once('close', onClose);
      rl.question(prompt, done);
    }),
  };
  await consoleSession(io, {
    read: () => readEmergencyRecord(dataDir),
    drop: () => dropEmergencyRecord(dataDir),
    now: () => new Date(),
    restart: () => { spawnSync('systemctl', ['reboot'], { stdio: 'ignore' }); },
    network: () => networkCheck(run),
    log: () => run('journalctl', ['-u', 'aregoland-nest', '-n', '60', '--no-pager', '-o', 'short-iso']),
  });
  rl.close();
  process.exit(0);
}

// Run by getty: `node nest-emergency.js <dataDir>` (the wrapper nest-console-lock.js lays).
if (process.argv[1] && process.argv[1].endsWith('nest-emergency.js') && process.argv[2]) {
  main(process.argv[2]).catch(() => process.exit(1));
}
