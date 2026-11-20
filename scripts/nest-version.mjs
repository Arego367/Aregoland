#!/usr/bin/env node
// The Nest's version (4225v) — `daemon/nest/version.json`.
//
// The app shows „Version 1.4" and the Nest updates itself when the published
// bundle differs from the installed one. The version is a number a person
// reads, so it is kept by hand — and so it can be forgotten. To make that
// loud, the file also carries `contentHash`: SHA-256 over every file that goes
// into the bundle (the same set publish-nest-installer.sh packs). Change a Nest
// file without raising the version and `check` is red
// (tests/nest-version.smoke.mjs, in the gate).
//
//   node scripts/nest-version.mjs check            exit 1 when the hash is stale
//   node scripts/nest-version.mjs bump [<version>] new hash; without a version
//                                                  the last number goes up by one
//   node scripts/nest-version.mjs print            the version
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const NEST = join(REPO, 'daemon/nest');
const VERSION_FILE = join(NEST, 'version.json');

/** Every file the bundle carries (besides version.json); 5127: also its package.json and lockfile. */
export function bundleInputs(repo = REPO) {
  const nest = join(repo, 'daemon/nest');
  const own = readdirSync(nest)
    .filter((f) => /\.(js|service|timer|path)$/.test(f) || f === 'install.sh' || /^bundle-package(-lock)?\.json$/.test(f))
    .map((f) => join(nest, f));
  const shared = ['identity.js', 'websocket-client.js', 's3-client.js'].map((f) => join(repo, 'daemon', f));
  return [...own, ...shared].sort();
}

export function contentHash(repo = REPO) {
  const h = createHash('sha256');
  for (const f of bundleInputs(repo)) {
    h.update(relative(repo, f));
    h.update('\0');
    h.update(readFileSync(f));
    h.update('\0');
  }
  return h.digest('hex');
}

function readVersion() {
  return JSON.parse(readFileSync(VERSION_FILE, 'utf8'));
}

function nextVersion(v) {
  const parts = String(v || '1.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
  parts[parts.length - 1] += 1;
  return parts.join('.');
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const [cmd, arg] = process.argv.slice(2);
  const cur = readVersion();
  const hash = contentHash();
  if (cmd === 'check') {
    if (cur.contentHash === hash) { console.log(`Nest ${cur.version}: hash current.`); process.exit(0); }
    console.error(`Nest files changed, but daemon/nest/version.json still says ${cur.version}.`);
    console.error('Raise the version:  node scripts/nest-version.mjs bump');
    process.exit(1);
  } else if (cmd === 'bump') {
    const version = arg || (cur.contentHash === hash ? cur.version : nextVersion(cur.version));
    writeFileSync(VERSION_FILE, JSON.stringify({ version, contentHash: hash }) + '\n');
    console.log(`Nest ${version} (${hash.slice(0, 12)}…).`);
  } else if (cmd === 'print') {
    console.log(cur.version);
  } else {
    console.error('usage: nest-version.mjs check | bump [<version>] | print');
    process.exit(2);
  }
}
