#!/usr/bin/env node
/**
 * Does the signaling server start from EXACTLY the files the image carries?
 * (cover sheet 2457f, row 8 of the catalogue `Doku/Work/App-Checks.md`)
 *
 * THE CASE (1796): `signaling-server/Dockerfile` lists the runtime modules one
 * by one in its COPY line. On 09.09.2026 `transfer-approval.js` was missing
 * there; the PROD container lay in a crash loop for 7 h 32 min
 * (ERR_MODULE_NOT_FOUND) while every smoke was green — the smokes start
 * `server.js` in the full folder, where every file lies.
 *
 * `tests/signaling-image-vollstaendig.mjs` (Phase 0) has held this since, but
 * as a source-text check: it reads the imports with patterns and compares them
 * with the COPY line. Since 2457b it therefore only warns (A28) — an import the
 * patterns do not see, and it would be green while the container dies.
 *
 * THIS RUN RUNS THE THING: it builds a stage folder holding ONLY what the
 * Dockerfile's final stage copies in (the COPY lines from the build context,
 * plus `node_modules` like the `--from=builder` line), and starts the CMD
 * line's entry point there with Node — the way the container does. Green is
 * only the line with which the server announces its port; if the process ends
 * before that, the run is red and names what Node said. Node resolves every
 * import itself — no pattern can miss one.
 *
 * LIMIT, said rather than hidden: `node_modules` here is the working copy's
 * folder, with the development packages; the image lacks them
 * (`npm ci --omit=dev`). A runtime import of a development-only package would
 * not be found by this run. And it starts with an empty database and no S3 —
 * what is loaded only under real configuration, it does not see.
 *
 * New in 2457: it warns until CC has seen it green on the build server and
 * red on its mutant `tests/mutants/signaling-server/image-start.smoke.mjs.patch`
 * (2457e).
 *
 * MUTANTS (25.09.2026, each against signaling-server/Dockerfile, restored and
 * checked with `diff`):
 *   M1 `transfer-approval.js` taken out of the COPY line → red, Node reports
 *      ERR_MODULE_NOT_FOUND for transfer-approval.js
 *   M2 the CMD line set to a file that does not exist → red
 *
 * THE MUTANT FILE (2987): M1 edited the COPY line itself, so it stopped
 * applying the first time the line changed — the run could never be promoted,
 * and on 06.10.2026 `user-stats.js` (2968c) was missing from the COPY line and
 * PROD crash-looped again. The patch now adds a new module and imports it from
 * the top of server.js, leaving the COPY line alone: it applies whatever the
 * line holds. Measured 06.10.2026: red, Node reports ERR_MODULE_NOT_FOUND.
 *
 * Runs as:  node signaling-server/image-start.smoke.mjs   (Phase 1b, by glob)
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { smokePort } from './test-port.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const DEADLINE_MS = 30_000;

let failures = 0;
const fail = (sentence) => { failures += 1; console.error(`  FAIL: ${sentence}`); };

const instructions = readFileSync(join(DIR, 'Dockerfile'), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l.length > 0 && !l.startsWith('#'));

const cmd = instructions.filter((l) => l.startsWith('CMD')).pop();
const entry = cmd ? (cmd.match(/["']([^"']+\.(?:js|mjs|cjs))["']/) || [])[1] : undefined;
// The image runs the LAST stage; its COPY lines from the build context are the
// ones after the last FROM line.
const lastStage = instructions.slice(instructions.map((l) => l.startsWith('FROM')).lastIndexOf(true));
const copied = [];
for (const l of lastStage) {
  if (!l.startsWith('COPY') || l.includes('--from=')) continue;
  const parts = l.split(/\s+/).slice(1).filter((t) => !t.startsWith('--'));
  copied.push(...parts.slice(0, -1));
}

if (!entry) fail(`No entry point can be read from the Dockerfile (${cmd ?? 'no CMD line'}) — nothing to start.`);
if (copied.length < 3) fail(`Only ${copied.length} copied files can be read from the Dockerfile's last stage — the stage would be no image.`);
if (!existsSync(join(DIR, 'node_modules'))) fail('signaling-server/node_modules is missing — `npm ci` in signaling-server/ (gate Phase 0 sees to it).');

if (failures === 0) {
  const stage = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'image-start-'));
  let child = null;
  try {
    for (const file of copied) {
      const source = join(DIR, file);
      if (!existsSync(source)) {
        fail(`The COPY line names ${file}, which is not in the build context — the image build itself fails.`);
        continue;
      }
      mkdirSync(dirname(join(stage, file)), { recursive: true });
      copyFileSync(source, join(stage, file));
    }
    symlinkSync(join(DIR, 'node_modules'), join(stage, 'node_modules'), 'dir');
    mkdirSync(join(stage, 'data'));

    const port = await smokePort();
    const result = await new Promise((done) => {
      // Collected as bytes and decoded whole: a chunk cut inside a multi-byte
      // character would otherwise turn into two replacement characters.
      const chunks = [];
      let output = '';
      child = spawn(process.execPath, [entry], {
        cwd: stage,
        env: { PATH: process.env.PATH, HOME: stage, PORT: String(port), DB_PATH: join(stage, 'data', 'spaces.db'), NODE_ENV: 'production' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const deadline = setTimeout(() => done({ kind: 'deadline', output }), DEADLINE_MS);
      const read = (b) => {
        chunks.push(b);
        output = Buffer.concat(chunks).toString('utf8');
        if (/\[Arego Signaling v5\] Port \d+/.test(output)) {
          clearTimeout(deadline);
          done({ kind: 'running', output });
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('exit', (code, signal) => {
        clearTimeout(deadline);
        done({ kind: 'ended', code, signal, output });
      });
    });

    if (result.kind === 'running') {
      console.log(`  ✓ ${entry} starts from the image's ${copied.length} files and announces its port (${port}).`);
    } else if (result.kind === 'deadline') {
      fail(`${entry} did not announce its port within ${DEADLINE_MS / 1000} s. Last output:\n${result.output.slice(-1500)}`);
    } else {
      const missing = [...result.output.matchAll(/Cannot find module '([^']+)'/g)].map((m) => m[1].replace(`${stage}/`, ''));
      fail(
        `${entry} ended at start (code ${result.code}${result.signal ? `, ${result.signal}` : ''}) before announcing its port` +
          (missing.length ? ` — missing from the image: ${[...new Set(missing)].join(', ')}. Add it to the COPY line of signaling-server/Dockerfile.` : '.') +
          `\n  Last output:\n${result.output.slice(-1500)}`,
      );
    }
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL');
    rmSync(stage, { recursive: true, force: true });
  }
}

console.log(failures === 0 ? '\nOK: the server starts from the image content.' : `\nRED: ${failures} finding(s).`);
process.exit(failures === 0 ? 0 : 1);
