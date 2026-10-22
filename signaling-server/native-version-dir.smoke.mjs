// 2920 — `/version` reads the native versions from NATIVE_VERSION_DIR, not
// from the manifest's folder.
//
// THE CHANGE (2650cc, Tages-Review 2919): on the new delivery path the manifest
// folder (VERSION_DATA_DIR) is the receiver's read-only meta folder. The
// native versions were written by publish-native-version.sh into the data
// volume (since 2980c the receiver writes them, NATIVE_VERSION_DIR = its meta), so they got their own folder, NATIVE_VERSION_DIR. Read from the
// wrong one, `nativeLatest` comes back `null` — and an installed app that is
// too old is never told so.
//
// The server runs with the two folders apart, each holding its own file:
//   1. bundle fields come from VERSION_DATA_DIR
//   2. native fields come from NATIVE_VERSION_DIR
//   3. a native file lying in the MANIFEST folder is not read — the bait
//      carries other numbers, so reading it shows
//
// MEASURED (2920), healthy 6 ok. Mutant: NATIVE_VERSION_PATH back on
// VERSION_DATA_DIR → red at 2 and 3.
//
// Runs as:  node signaling-server/native-version-dir.smoke.mjs

import { spawn } from 'child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync, unlinkSync } from 'fs';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { dirname, resolve, join } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('native-version-dir-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const manifestDir = mkdtempSync(join(tmpdir(), 'nv-manifest-'));
const nativeDir = mkdtempSync(join(tmpdir(), 'nv-native-'));
writeFileSync(join(manifestDir, 'version-prod.json'), JSON.stringify({ hash: 'manifest-hash', buildCommit: 'abc123' }));
writeFileSync(join(nativeDir, 'native-version-prod.json'), JSON.stringify({ nativeLatest: '9.9.9', nativeHardRequiredAfter: '2027-01-01' }));
// The bait: a native file in the manifest folder with other numbers.
writeFileSync(join(manifestDir, 'native-version-prod.json'), JSON.stringify({ nativeLatest: '0.0.1-bait', nativeHardRequiredAfter: 'bait' }));

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    INSTANCE_ID: 'prod', VERSION_DATA_DIR: manifestDir, NATIVE_VERSION_DIR: nativeDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(b.toString()));
child.stderr.on('data', (b) => childOutput.push(b.toString()));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

try {
  await waitForReady();
  const r = await fetch(`${BASE}/version`);
  const v = await r.json();
  ok(r.status === 200, `/version answers 200 (${r.status})`);
  // 1.
  ok(v.bundleHash === 'manifest-hash', `bundleHash from VERSION_DATA_DIR (${v.bundleHash})`);
  ok(v.buildCommit === 'abc123', `buildCommit from VERSION_DATA_DIR (${v.buildCommit})`);
  // 2.
  ok(v.nativeLatest === '9.9.9', `nativeLatest from NATIVE_VERSION_DIR (${v.nativeLatest})`);
  ok(v.nativeHardRequiredAfter === '2027-01-01', `nativeHardRequiredAfter from NATIVE_VERSION_DIR (${v.nativeHardRequiredAfter})`);
  // 3.
  ok(!JSON.stringify(v).includes('bait'), 'the native file in the manifest folder is not read');
} catch (e) {
  fail++;
  console.error(`  FAIL: ${e.message}`);
  console.error(childOutput.join('').slice(-2000));
} finally {
  child.kill('SIGTERM');
  rmSync(manifestDir, { recursive: true, force: true });
  rmSync(nativeDir, { recursive: true, force: true });
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`native-version-dir: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
