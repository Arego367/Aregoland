// 3533 — the form of the deploy's health check, so the same kind of red cannot
// come back: every file a scripts/publish-*-installer.sh lays into the web
// bundle is reachable on aregoland.eu and probed the right way, and no remote
// script sent over ssh is cut by a stray apostrophe.
//
// The case (run 11942, 21.10.2026): 3510bp built aregoland.eu/knoten/ and in the
// same commit added a probe „knoten/install must answer" to deploy.yml's health
// check. Two faults stood in that one line: the files come with the live bundle
// hours after the deploy (so the probe was red against a bundle that could not
// carry them yet), and the aregoland.eu server block had no `location /knoten/`
// (so it would have stayed 404 after the live as well). The report said „the
// output does not say which assertion broke", and it was closed as a blip.
//
// Checked here, from the files themselves:
//   1. each published folder has its own prefix location in the aregoland.eu
//      server block of deploy/nginx/aregoland.conf (else `location /` → 404);
//   2. each published file stands in the health check's bundle-file loop
//      (.forgejo/scripts/deploy-health.sh since 2981; before, inline in
//      deploy.yml);
//   3. that loop is the „in live/current ⇒ served byte for byte" form, and no
//      other probe asserts a published file must exist;
//   4. no workflow sends a single-quoted remote script (`… @HOST '` up to the
//      closing `'`) any more. The same 3510bp line had a comment „the house
//      node's installer": the quote closed there, the rest of the health check
//      ran ON THE RUNNER, not on the app server, and `bash -n` stayed green as
//      soon as two such apostrophes paired up. Since 2981 the app server takes
//      only the door's verbs, and the health check is a committed file — so
//      none may come back, and the file itself must parse.
//
// Runs as:  node tests/deploy-health-form.smoke.mjs

import { readFileSync, readdirSync } from 'fs';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(path.join(root, p), 'utf8');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// What the publish scripts lay down: D="$ziel/<dir>" and cp … "$D/<name>".
const published = [];
for (const f of readdirSync(path.join(root, 'scripts')).filter((n) => /^publish-.*-installer\.sh$/.test(n))) {
  const src = read(`scripts/${f}`);
  const dir = /\bD="\$ziel\/([a-z0-9_-]+)"/.exec(src)?.[1];
  ok(!!dir, `${f}: names its folder in the bundle`);
  if (!dir) continue;
  const names = [...new Set([...src.matchAll(/\bcp\s+[^\n]*"\$D\/([^"]+)"/g)].map((m) => m[1]))];
  ok(names.length > 0, `${f}: lays at least one file into ${dir}/`);
  for (const n of names) published.push({ script: f, dir, file: `${dir}/${n}` });
}
ok(published.some((p) => p.dir === 'nest') && published.some((p) => p.dir === 'knoten'),
  'both installers (nest, knoten) are read — the parser still sees the scripts');

// 1. nginx: the aregoland.eu server block, up to the next `server {`.
const conf = read('deploy/nginx/aregoland.conf');
const start = conf.indexOf('server_name aregoland.eu aregoland.de aregoland.com;');
ok(start > 0, 'deploy/nginx/aregoland.conf has the aregoland.eu server block');
const end = conf.indexOf('\nserver {', start);
const block = conf.slice(start, end > 0 ? end : undefined);
for (const dir of new Set(published.map((p) => p.dir))) {
  ok(new RegExp(`\\n\\s*location (\\^~ )?/${dir}/ \\{[^}]*try_files \\$uri =404;`).test(block),
    `aregoland.eu serves /${dir}/ from the bundle (its own location, not the 404 of location /)`);
}

// 2 + 3. the health check: the loop, its form, and no must-exist probe beside
// it — in the health script, and nowhere in deploy.yml either.
const deploy = read('.forgejo/scripts/deploy-health.sh') + '\n' + read('.forgejo/workflows/deploy.yml');
const loop = /\n\s*for F in ([^;\n]+); do\n\s*if \[ ! -f "\/srv\/aregoland\/live\/current\/\$F" \]; then\n[\s\S]*?continue\n[\s\S]*?WANT=\$\(sha256sum < "\/srv\/aregoland\/live\/current\/\$F"[\s\S]*?GOT=\$\(curl -sf "https:\/\/aregoland\.eu\/\$F" \| sha256sum/.exec(deploy);
ok(!!loop, 'the health check probes bundle files as „in live/current ⇒ served byte for byte"');
const listed = new Set((loop?.[1] ?? '').trim().split(/\s+/));
for (const p of published) {
  ok(listed.has(p.file), `the health check's bundle-file loop lists ${p.file} (from ${p.script})`);
}
const outside = deploy.replace(loop?.[0] ?? '', '');
for (const p of published) {
  ok(!outside.includes(`aregoland.eu/${p.file}`),
    `no other probe in the health check asserts aregoland.eu/${p.file} must exist`);
}

// 4. No quoted remote script in any workflow (2981), and the health script parses.
const wf = '.forgejo/workflows';
for (const f of readdirSync(path.join(root, wf)).filter((n) => n.endsWith('.yml'))) {
  const lines = read(`${wf}/${f}`).split('\n');
  const remote = lines.map((l, i) => [i + 1, l]).filter(([, l]) => /\}\} '\s*$/.test(l));
  ok(remote.length === 0, `${f}: sends no quoted remote script` + (remote.length ? ` (line ${remote[0][0]})` : ''));
}
const syntax = spawnSync('bash', ['-n', path.join(root, '.forgejo/scripts/deploy-health.sh')], { encoding: 'utf8' });
ok(syntax.status === 0, `.forgejo/scripts/deploy-health.sh parses (bash -n)${syntax.stderr ? ': ' + syntax.stderr.trim() : ''}`);

if (failed) {
  console.error(`\n${failed} check(s) red`);
  process.exit(1);
}
console.log('\nAll checks passed');
