// 3510cn — THE OLM CORE ON THE NODE (card 6.73, 0.133).
//
// The node speaks the same Olm (vodozemac) as the web app since 3534: the one
// core crate `core/`, built to WebAssembly and committed under
// src/app/lib/core/wasm/. The node loads exactly those files — no second build.
// Where they lie:
//   * in the installer's bundle and the Docker image: `./olm/` next to this
//     file (scripts/publish-node-installer.sh and the Dockerfile copy them);
//   * in a checkout of the repository: ../src/app/lib/core/wasm/;
//   * or wherever AREGOLAND_CORE_DIR points.
// Loaded synchronously (`initSync`), once per process.

import { readFileSync, existsSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GLUE = 'aregoland_core.js';
const WASM = 'aregoland_core_bg.wasm';

/** Message type of a pre-key message (the first of a session) and of every later one. */
export const OLM_PRE_KEY = 0;
export const OLM_NORMAL = 1;

function coreDir() {
  const candidates = [
    process.env.AREGOLAND_CORE_DIR,
    resolve(HERE, 'olm'),
    resolve(HERE, '../src/app/lib/core/wasm'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(resolve(dir, GLUE)) && existsSync(resolve(dir, WASM))) return dir;
  }
  throw new Error(`Olm-Kern nicht gefunden (gesucht: ${candidates.join(', ')})`);
}

let loaded = null;

/** The core's classes, loaded once: { OlmAccount, OlmSession, preKeyIdentityKey }. */
export async function loadOlmCore() {
  if (loaded) return loaded;
  const dir = coreDir();
  const glue = await import(pathToFileURL(resolve(dir, GLUE)).href);
  glue.initSync({ module: readFileSync(resolve(dir, WASM)) });
  loaded = { OlmAccount: glue.OlmAccount, OlmSession: glue.OlmSession, preKeyIdentityKey: glue.preKeyIdentityKey };
  return loaded;
}
