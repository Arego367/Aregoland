// 3510fm — the node starts the forwarder (daemon/forward-process.js; the
// program itself: daemon/forwarder/). Measured:
//   1. the program gets the other server's address, its token, this server's
//      LiveKit (the api address), key, secret and the room — in its
//      environment only: nothing on its command line, nothing else of the
//      node's environment;
//   2. stop ends it, and its end is reported once;
//   3. no program → no forwarder (and the node's advert says forward: false);
//   4. the forwarder between two real LiveKit servers (daemon/forwarder/
//      forward_test.go: sealed payload byte for byte, opened with the
//      author's key on the other server, no copy carried back; 3510fn
//      forwarder/across_test.go: mute mirrored, a leave carried over, a
//      kicked copy not made again, the forwarder ends when its own LiveKit
//      goes; 3510fo forwarder/outage_test.go: the real program on SIGTERM —
//      what the node sends when a linked server left — ends at once and the
//      other server's authors leave this room at once) — only where
//      Go and a LiveKit server binary are at hand (GO_BIN / LK_SERVER_BIN);
//      the build server has neither, there it says so and the rest stands.
//
// Run: `node daemon/forwarder.smoke.mjs`.

import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createForwardProcess, forwarderBinary } from './forward-process.js';

let ok = 0, fail = 0;
const check = (cond, label) => { if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), 'fwd-smoke-'));
const out = join(dir, 'seen.json');
const bin = join(dir, 'lk-forward');
// A stand-in program: writes what it was given, then waits for its end.
writeFileSync(bin, `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify({ argv: process.argv.slice(2), env: process.env }));\nsetInterval(() => {}, 1000);\n`);
chmodSync(bin, 0o755);

const livekit = { url: 'wss://me.example/sfu', apiUrl: 'http://livekit:7880', apiKey: 'aregoland', apiSecret: 'S'.repeat(48) };
process.env.DAEMON_SMOKE_LEAK = 'must-not-pass';

console.log('1. what the program gets');
const fp = createForwardProcess({ livekit, bin });
let exits = 0;
const h = fp.start({ url: 'wss://peer.example/sfu', token: 'PEER-TOKEN', room: 'space-call:space-3510fm', peerId: 'node-PEERPEERPEER', onExit: () => { exits++; } });
for (let i = 0; i < 50 && !existsSync(out); i++) await wait(50);
const seen = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { argv: ['missing'], env: {} };
const e = seen.env;
check(e.LKF_REMOTE_URL === 'wss://peer.example/sfu' && e.LKF_REMOTE_TOKEN === 'PEER-TOKEN' && e.LKF_ROOM === 'space-call:space-3510fm', 'the other server\'s address, its token, the room');
check(e.LKF_LOCAL_URL === livekit.apiUrl && e.LKF_API_KEY === livekit.apiKey && e.LKF_API_SECRET === livekit.apiSecret, 'this server\'s LiveKit api address, key and secret');
check(seen.argv.length === 0 && !seen.argv.join(' ').includes('PEER-TOKEN') && !seen.argv.join(' ').includes(livekit.apiSecret), 'nothing on its command line');
check(!('DAEMON_SMOKE_LEAK' in e) && Object.keys(e).filter((k) => !k.startsWith('LKF_')).length <= 1, 'nothing else of the node\'s environment');

console.log('2. stop');
h.stop();
for (let i = 0; i < 40 && !exits; i++) await wait(50);
h.stop();
await wait(100);
check(exits === 1, 'stop ends it, its end reported once');

console.log('3. no program');
check(createForwardProcess({ livekit, bin: null }) === null, 'no program → no forwarder');
check(forwarderBinary({ LKF_BIN: join(dir, 'nothing-here') }) === null && forwarderBinary({ LKF_BIN: bin }) === bin, 'the advert follows the program being there');

console.log('4. between two real LiveKit servers');
const go = process.env.GO_BIN || 'go';
const lk = process.env.LK_SERVER_BIN;
const haveGo = spawnSync(go, ['version'], { stdio: 'ignore' }).status === 0;
if (!haveGo || !lk || !existsSync(lk)) {
  console.log('  – not run here: no Go or no LiveKit server binary (GO_BIN / LK_SERVER_BIN)');
} else {
  const r = spawnSync(go, ['test', '-count=1', '-run', 'TestForwardSealedTrack|TestAcrossServers|TestEndsOnSignal', '-v', '.'], {
    cwd: join(dirname(fileURLToPath(import.meta.url)), 'forwarder'), env: { ...process.env, LK_SERVER_BIN: lk }, encoding: 'utf8', timeout: 300_000,
  });
  const said = (r.stdout ?? '') + (r.stderr ?? '');
  check(r.status === 0 && /--- PASS: TestForwardSealedTrack/.test(said), 'sealed payload byte for byte, opened with the author\'s key, no copy carried back');
  check(r.status === 0 && /--- PASS: TestAcrossServers/.test(said), 'mute mirrored, leave carried over, a kicked copy not made again, ends when its LiveKit goes');
  check(r.status === 0 && /--- PASS: TestEndsOnSignal/.test(said), 'the program on SIGTERM: ends at once, the other server\'s authors leave at once');
  if (r.status !== 0) console.error(said.split('\n').filter((l) => /forward_test|FAIL|---/.test(l)).join('\n'));
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
