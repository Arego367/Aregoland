// 3510fp — the forwarder in the node's Docker image (daemon/Dockerfile),
// checked without Docker (the build server has none; the image is built by
// whoever runs a node). Measured:
//   1. the image builds the program from exactly the forwarder's own files —
//      every non-test .go file of daemon/forwarder/ plus go.mod/go.sum, each
//      let into the build context (Dockerfile.dockerignore) — statically
//      (CGO off), and puts it next to index.js, where forward-process.js
//      looks; the list of its third-party modules goes along;
//   2. the list names every module go.mod requires, with a licence, and no
//      copyleft licence;
//   3. nothing of the forwarder writes an address: the library's log is off
//      in main.go, the program's own log lines carry no URL or address, the
//      node passes nothing of its output on;
//   4. no new port: the compose file publishes the same ports as before (the
//      forwarder only connects outward), and its help names the two
//      libraries and LIVEKIT_CAPACITY;
//   5. 5659a: every file index.js reaches by a relative import (all the way
//      down) is copied into the image — the image names its files one by
//      one, and a new module left out would only show on a node, at start.
//
// Run: `node daemon/node-image.smoke.mjs`.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

let ok = 0, fail = 0;
const check = (cond, label) => { if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const dockerfile = read('./Dockerfile');
const ignore = read('./Dockerfile.dockerignore').split('\n').map((l) => l.trim());
const goFiles = readdirSync(new URL('./forwarder/', import.meta.url)).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));

console.log('1. the image builds and carries the program');
const stage = dockerfile.slice(dockerfile.indexOf('AS forwarder'), dockerfile.indexOf('FROM', dockerfile.indexOf('AS forwarder')));
check(goFiles.length >= 2 && goFiles.every((f) => stage.includes(`daemon/forwarder/${f}`) && ignore.includes(`!daemon/forwarder/${f}`)), `every program file copied and let in (${goFiles.join(', ')})`);
check(['go.mod', 'go.sum'].every((f) => stage.includes(`daemon/forwarder/${f}`) && ignore.includes(`!daemon/forwarder/${f}`)), 'go.mod and go.sum copied and let in');
check(/CGO_ENABLED=0 go build[^\n]*-o \/lk-forward/.test(stage), 'built static, as /lk-forward');
check(/^COPY --from=forwarder [^\n]*\/lk-forward \.\/lk-forward$/m.test(dockerfile) && dockerfile.includes('daemon/forward-process.js'), 'next to index.js, with forward-process.js');
check(dockerfile.includes('daemon/forwarder/THIRD-PARTY.md') && ignore.includes('!daemon/forwarder/THIRD-PARTY.md'), 'the list of its modules goes along');

console.log('2. the list of modules');
const third = read('./forwarder/THIRD-PARTY.md');
const gomod = read('./forwarder/go.mod');
const required = [...gomod.matchAll(/^\s+([a-z0-9.\-/]+\.[a-z]+\/[^\s]+) (v[^\s]+)/gm)].map((m) => [m[1], m[2]]);
const rows = new Map([...third.matchAll(/^\| ([^ |]+\/[^ |]+) \| ([^ |]+) \| ([^ |]+) \|$/gm)].map((m) => [m[1], { v: m[2], lic: m[3] }]));
const linked = required.filter(([p]) => rows.has(p));
check(rows.has('github.com/livekit/server-sdk-go/v2') && rows.has('github.com/pion/webrtc/v4') && linked.every(([p, v]) => rows.get(p).v === v), 'both libraries listed, each linked module at its go.mod version');
check([...rows.values()].every((r) => /^(Apache-2\.0|MIT|BSD-2-Clause|BSD-3-Clause|ISC)$/.test(r.lic)), 'every module with a permissive licence, none copyleft or unknown');

console.log('3. nothing writes an address');
const main = read('./forwarder/main.go');
const forward = read('./forwarder/forward.go');
const proc = read('./forward-process.js');
check(/lksdk\.SetLogger\(protoLogger\.GetDiscardLogger\(\)\)/.test(main), 'the library\'s log is off');
const logLines = [...(main + forward).matchAll(/log\.(?:Printf|Fatalf|Fatal|Println)\(([^\n]*)\)/g)].map((m) => m[1]);
check(logLines.length > 0 && logLines.every((l) => !/URL|url|Addr|addr|RemoteToken|APISecret|IP/.test(l)), 'the program\'s own log lines name no address');
check(/stdio: 'ignore'/.test(proc), 'the node passes nothing of its output on');

console.log('4. no new port');
const compose = read('./docker-compose.yml');
const ports = [...compose.matchAll(/^\s+- "([^"]+)"/gm)].map((m) => m[1]).filter((p) => /^\d|^127/.test(p)).sort();
check(JSON.stringify(ports) === JSON.stringify(['127.0.0.1:7880:7880', '127.0.0.1:8780:8780', '7881:7881/tcp', '7881:7881/udp']), `the ports as before (${ports.join(', ')})`);
check(/server-sdk-go[^\n]*Apache 2\.0/.test(compose) && /Pion \(MIT\)/.test(compose) && /KEIN neuer Port/.test(compose) && /LIVEKIT_CAPACITY=25/.test(compose), 'its help names both libraries, no new port, the capacity');

// 5. 5659a: the whole import tree of index.js ships.
{
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const copies = dockerfile.split('\n').filter((l) => /^\s*COPY\b/.test(l) && !/--from=/.test(l)).join(' ');
  const seen = new Set();
  const missing = [];
  const todo = ['daemon/index.js'];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = readFileSync(join(repo, f), 'utf8');
    for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const r = normalize(join(dirname(f), m[1]));
      if (existsSync(join(repo, r))) todo.push(r);
    }
  }
  for (const f of seen) if (!copies.includes(f)) missing.push(f);
  check(seen.size > 40 && missing.length === 0, `the image carries every module index.js imports (${seen.size})${missing.length ? ` — missing: ${missing.join(', ')}` : ''}`);
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
