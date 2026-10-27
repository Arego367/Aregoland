// The arguments of scripts/devices/server-child.mjs (3964h) — apart, so the
// smoke (tests/server-child.smoke.mjs) checks them without a browser.

import { homedir } from 'node:os';
import { join } from 'node:path';

export const CHILD_ROLE = 'skript-kind';
export const COMMANDS = Object.freeze(['setup', 'status', 'link', 'hold', 'shot', 'ask']);
export const USAGE = 'usage: server-child.mjs setup | status | link <AG1k:…> | hold [--stay 900] | shot <name> [--fragen] | ask <text>'
  + '   (options: --profile <dir> --base <url> --shots <dir>)';
/** The longest `hold` — two hours; P152 needs well under one. */
export const STAY_MAX = 7200;
/** A stamped child code as the guardian's „Kind hinzufügen" shows it; the app reads it in full. */
const CODE_RE = /^AG1k:[A-Za-z0-9._-]{8,300}$/;
const SHOT_RE = /^[A-Za-z0-9._-]{1,60}$/;
/** A question's longest text — the call's own limit (`CALL_QUESTION_MAX_CHARS`). */
export const ASK_MAX = 500;

/** The command line → `{ cmd, code?, name?, stay, profile, base, shots }` or `{ error }`. */
export function parseChildArgs(argv, home = homedir()) {
  const [cmd, arg] = argv;
  const opt = (name, def) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
  };
  if (!COMMANDS.includes(cmd)) return { error: USAGE };
  const out = {
    cmd,
    stay: 900,
    profile: opt('profile', join(home, 'skript-kind-profile')),
    base: opt('base', 'https://dev.aregoland.eu').replace(/\/$/, ''),
    shots: opt('shots', 'server-child-shots'),
  };
  if (cmd === 'link') {
    const code = (arg ?? '').trim();
    if (!CODE_RE.test(code)) return { error: 'link needs the child code from elternteil, „AG1k:…" (the run\'s trail of family.child-setup shows it)' };
    out.code = code;
  }
  if (cmd === 'shot') {
    if (!SHOT_RE.test(arg ?? '')) return { error: 'shot needs a name of letters, digits, . _ - (at most 60)' };
    out.name = arg;
    // 3964j: the call's „Fragen" sheet opened first — the child's view P152 pictures.
    out.fragen = argv.includes('--fragen');
  }
  if (cmd === 'ask') {
    const text = (arg ?? '').trim();
    if (!text || text.startsWith('--') || text.length > ASK_MAX) return { error: `ask needs the question's text (1 to ${ASK_MAX} characters, in quotes)` };
    out.text = text;
  }
  if (cmd === 'hold') {
    const raw = opt('stay', '900');
    const stay = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!(stay >= 1 && stay <= STAY_MAX)) return { error: `--stay is seconds, 1 to ${STAY_MAX}` };
    out.stay = stay;
  }
  return out;
}
