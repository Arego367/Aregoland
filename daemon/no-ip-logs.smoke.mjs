// 3510ai — the node software writes no IP address anywhere (Aras 3510t: „keine
// IP-Adressen aufschreiben"; card 6.73).
//
//  1. No log line of the daemon or the Nest names a request's address
//     (`remoteAddress`, `x-forwarded-for`, `x-real-ip`, an `ip` variable).
//  2. The SFU's output goes nowhere: in daemon/docker-compose.yml the livekit
//     service has `logging: driver: none`.
//  3. livekit.yaml logs at `warn` or above — never `debug`/`info`.
//  4. The operator guide tells to switch the proxy's access log off.
//
// Run: `node daemon/no-ip-logs.smoke.mjs`.

import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const sources = (dir) => readdirSync(dir).filter((f) => f.endsWith('.js') && !f.includes('smoke')).map((f) => join(dir, f));
const files = [...sources(here), ...sources(join(here, 'nest'))];
const ADDRESS = /remoteAddress|x-forwarded-for|x-real-ip|\$\{ip\}|[(,]\s*ip\s*[,)]/i;
const LOGGING = /\b(log|console\.(log|warn|error|info|debug))\s*\(/;
const offenders = [];
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (LOGGING.test(line) && ADDRESS.test(line)) offenders.push(`${f.replace(here + '/', '')}:${i + 1}`);
  });
}
expect(files.length > 20, `the daemon and Nest sources were read (${files.length})`);
expect(offenders.length === 0, `no log line names a request address${offenders.length ? `: ${offenders.join(', ')}` : ''}`);

const compose = readFileSync(join(here, 'docker-compose.yml'), 'utf8');
const livekitBlock = compose.slice(compose.indexOf('\n  livekit:'), compose.indexOf('\nvolumes:'));
expect(/logging:\s*\n\s*driver:\s*none/.test(livekitBlock), 'the SFU container\'s output goes nowhere (logging driver none)');

const lk = readFileSync(join(here, 'livekit.yaml'), 'utf8');
const level = /logging:\s*\n\s*level:\s*(\w+)/.exec(lk)?.[1];
expect(level === 'warn' || level === 'error', `livekit.yaml logs at warn or above (${level})`);

const guide = readFileSync(join(here, '..', 'docs', 'nodes', 'livekit-self-hosting.md'), 'utf8');
expect(/access_log off/.test(guide), 'the operator guide says to switch the proxy\'s access log off');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
