// Guard for the signaling image file list parser (task 2986p, review 3006a).
//
// scripts/signaling-image-files.mjs reads signaling-server/Dockerfile and
// prints the entry file from CMD plus every file the final stage's COPY lines
// take from the build context. scripts/build-start-check.sh starts the
// signaling server from exactly those files, so a module that the COPY line
// forgot fails there instead of crash-looping the PROD container (acae6d58,
// user-stats.js, 06.10.2026; transfer-approval.js, 09.09.2026). If the parser
// reads too much, too little, or guesses when it cannot mirror the Dockerfile,
// that check is green while the image is broken.
//
// Checks (each runs the real script against a throwaway Dockerfile):
//   1. The real signaling-server/Dockerfile parses: entry server.js first,
//      every listed file exists, the entry is among the files.
//   2. Only the FINAL stage counts: a builder stage's COPY is not listed.
//   3. Comment lines are skipped and continuation lines are joined, also with
//      a comment line inside the continuation (Docker's own reading).
//   4. Flags (--chown) are not taken as file names; COPY --from=… is skipped.
//   5. A file named twice is listed once; the last CMD wins.
//   6. Refusals (exit 1, reason on stderr, nothing on stdout): no CMD, shell
//      form CMD, CMD not ["node", "<file>.js"], COPY target other than the
//      work folder, wildcard source, a path with "/", a directory, a missing
//      file, no COPY from the context, the entry file not copied, Dockerfile
//      not readable.
//
// Runs as:  node tests/signaling-image-files.smoke.mjs

import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'signaling-image-files.mjs');

let passed = 0;
let failed = 0;
function ok(cond, msg, extra = '') {
  if (cond) { passed++; console.log(`  ok   ${msg}`); }
  else { failed++; console.error(`  FAIL ${msg}${extra ? `\n       ${extra}` : ''}`); }
}

function run(dockerfile) {
  const r = spawnSync(process.execPath, [SCRIPT, ...(dockerfile ? [dockerfile] : [])], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n').filter(Boolean) };
}

const work = mkdtempSync(join(tmpdir(), 'sig-image-files-'));
let n = 0;
/** A build context with the given files and Dockerfile text; returns the Dockerfile path. */
function context(text, files = ['server.js', 'db.js', 'a.js', 'b.js', 'package.json']) {
  const dir = join(work, `ctx${++n}`);
  mkdirSync(dir);
  for (const f of files) writeFileSync(join(dir, f), '// x\n');
  const p = join(dir, 'Dockerfile');
  writeFileSync(p, text);
  return p;
}
const describe = (r) => `exit ${r.code}, stdout ${JSON.stringify(r.out)}, stderr ${JSON.stringify(r.err)}`;

try {
  // ── 1. The real Dockerfile ─────────────────────────────────────────────────
  console.log('1. real signaling-server/Dockerfile');
  {
    const r = run(null);
    ok(r.code === 0, '1a the shipped Dockerfile parses', describe(r));
    ok(r.lines[0] === 'server.js', '1b first line is the CMD entry server.js', r.lines[0]);
    const files = r.lines.slice(1);
    ok(files.length >= 5, `1c lists the copied files (${files.length})`);
    ok(files.includes('server.js'), '1d the entry is among the copied files');
    const missing = files.filter((f) => !existsSync(join(ROOT, 'signaling-server', f)));
    ok(missing.length === 0, '1e every listed file exists in signaling-server/', missing.join(', '));
    ok(!files.includes('node_modules') && !files.some((f) => f.includes('/')), '1f the COPY --from=builder line is not listed');
  }

  // ── 2. Only the final stage ───────────────────────────────────────────────
  console.log('2. final stage only');
  {
    const r = run(context([
      'FROM node:22 AS builder',
      'COPY a.js ./',
      'CMD ["node", "a.js"]',
      'FROM node:22-alpine',
      'COPY server.js db.js ./',
      'CMD ["node", "server.js"]',
      '',
    ].join('\n')));
    ok(r.code === 0, '2a two-stage Dockerfile parses', describe(r));
    ok(JSON.stringify(r.lines) === JSON.stringify(['server.js', 'server.js', 'db.js']), '2b builder COPY and CMD ignored', JSON.stringify(r.lines));
  }

  // ── 3. Comments and continuation lines ───────────────────────────────────
  console.log('3. comments and continuations');
  {
    const r = run(context([
      'FROM node:22-alpine',
      '# COPY b.js ./',
      '   # CMD ["node", "b.js"]',
      'COPY server.js \\',
      '  db.js \\',
      '# a comment inside the continuation',
      '  a.js ./',
      'CMD ["node", "server.js"]',
    ].join('\n')));
    ok(r.code === 0, '3a parses', describe(r));
    ok(JSON.stringify(r.lines) === JSON.stringify(['server.js', 'server.js', 'db.js', 'a.js']),
      '3b joined continuation, comments skipped', JSON.stringify(r.lines));
  }

  // ── 4. Flags and --from ───────────────────────────────────────────────────
  console.log('4. flags');
  {
    const r = run(context([
      'FROM node:22-alpine',
      'COPY --from=builder --chown=node:node /build/node_modules ./node_modules',
      'COPY --chown=node:node server.js b.js .',
      'CMD ["node", "server.js"]',
    ].join('\n')));
    ok(r.code === 0, '4a parses with --chown and --from', describe(r));
    ok(JSON.stringify(r.lines) === JSON.stringify(['server.js', 'server.js', 'b.js']), '4b flags are not file names; --from skipped', JSON.stringify(r.lines));
  }

  // ── 5. Dedupe, last CMD ───────────────────────────────────────────────────
  console.log('5. dedupe and last CMD');
  {
    const r = run(context([
      'FROM node:22-alpine',
      'COPY server.js db.js ./',
      'COPY db.js a.js ./',
      'CMD ["node", "server.js"]',
      'CMD ["node", "a.js"]',
    ].join('\n')));
    ok(r.code === 0, '5a parses', describe(r));
    ok(r.lines[0] === 'a.js', '5b the last CMD names the entry', r.lines[0]);
    ok(JSON.stringify(r.lines.slice(1)) === JSON.stringify(['server.js', 'db.js', 'a.js']), '5c db.js listed once', JSON.stringify(r.lines));
  }

  // ── 6. Refusals ───────────────────────────────────────────────────────────
  console.log('6. refusals');
  const refusals = [
    ['6a no CMD', 'FROM node\nCOPY server.js ./\n', /no CMD/],
    ['6b shell-form CMD', 'FROM node\nCOPY server.js ./\nCMD node server.js\n', /exec form/],
    ['6c CMD not node', 'FROM node\nCOPY server.js ./\nCMD ["bun", "server.js"]\n', /does not name a start file/],
    ['6d CMD entry in a subfolder', 'FROM node\nCOPY server.js ./\nCMD ["node", "lib/server.js"]\n', /does not name a start file/],
    ['6e COPY into another folder', 'FROM node\nCOPY server.js /app/\nCMD ["node", "server.js"]\n', /not the work folder/],
    ['6f wildcard source', 'FROM node\nCOPY server.js *.js ./\nCMD ["node", "server.js"]\n', /not a plain file name/],
    ['6g source with a path', 'FROM node\nCOPY server.js lib/x.js ./\nCMD ["node", "server.js"]\n', /not a plain file name/],
    ['6h COPY . .', 'FROM node\nCOPY . .\nCMD ["node", "server.js"]\n', /not a plain file name/],
    ['6i missing file', 'FROM node\nCOPY server.js gone.js ./\nCMD ["node", "server.js"]\n', /gone\.js, which is not in/],
    ['6j no COPY from the context', 'FROM node\nCOPY --from=b /x ./\nCMD ["node", "server.js"]\n', /no COPY from the build context/],
    ['6k entry not copied', 'FROM node\nCOPY db.js ./\nCMD ["node", "server.js"]\n', /entry file server\.js is not in any COPY/],
    ['6l builder copies the entry, final stage does not', 'FROM node AS b\nCOPY server.js ./\nFROM node\nCOPY db.js ./\nCMD ["node", "server.js"]\n', /entry file server\.js is not in any COPY/],
  ];
  for (const [label, text, reason] of refusals) {
    const r = run(context(text));
    ok(r.code === 1 && r.out === '' && reason.test(r.err), label, describe(r));
  }
  {
    const dir = join(work, 'dirctx');
    mkdirSync(join(dir, 'lib'), { recursive: true });
    writeFileSync(join(dir, 'server.js'), '');
    writeFileSync(join(dir, 'Dockerfile'), 'FROM node\nCOPY server.js lib ./\nCMD ["node", "server.js"]\n');
    const r = run(join(dir, 'Dockerfile'));
    ok(r.code === 1 && r.out === '' && /is not a file/.test(r.err), '6m a directory as COPY source', describe(r));
  }
  {
    const r = run(join(work, 'no-such', 'Dockerfile'));
    ok(r.code === 1 && r.out === '' && /not readable/.test(r.err), '6n unreadable Dockerfile', describe(r));
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(`\nsignaling-image-files: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
