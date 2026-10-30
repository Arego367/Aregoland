// 4006m — the committed WebAssembly core must be built from THIS Rust.
//
// Before: scripts/check-core-wasm.mjs compared the .wasm files only with
// MANIFEST.json, so a module built from other sources (a change to core/
// without `pnpm core:wasm`, or a build on another state) passed every
// `pnpm build` — on main 33d0bbf71 the cards module was 196 bytes off what its
// Rust builds. Now core-wasm.sh records `sources`, the hash of every build
// input, and the check recomputes it. Measured on a copy of the inputs:
//   A. the copy hashes like the repo, and the check finds nothing;
//   B. one changed Rust line — the check names the sources;
//   C. a changed generated door file (build.rs input) — the same;
//   D. a manifest without `sources` — the same;
//   E. a test file under core/tests changes nothing (not a build input).
//
// Runs as:  node tests/core-wasm-sources.smoke.mjs

import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_SOURCE_FILES, checkCoreWasm, coreSourcesHash } from "../scripts/check-core-wasm.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const wasm = path.join(repo, "src/app/lib/core/wasm");
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? "✓" : "✗"} ${what}`); if (!cond) failed++; };

const root = mkdtempSync(path.join(tmpdir(), "core-sources-"));
try {
  cpSync(path.join(repo, "core/src"), path.join(root, "core/src"), { recursive: true });
  for (const f of [...CORE_SOURCE_FILES, "core/tests/attack_circle_attachments.rs"]) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    cpSync(path.join(repo, f), path.join(root, f));
  }
  const sourcesOf = (findings) => findings.filter((f) => f.includes("other Rust sources"));

  ok(coreSourcesHash(root) === coreSourcesHash(), "A the copy hashes like the repo");
  ok(sourcesOf(checkCoreWasm(wasm, root)).length === 0, "A the check finds nothing on the copy");

  const rs = path.join(root, "core/src/cards/circle/attachments.rs");
  const before = readFileSync(rs, "utf8");
  writeFileSync(rs, before.replace("pub const PENDING_CAP_PER_ROOM: usize = 200;", "pub const PENDING_CAP_PER_ROOM: usize = 201;"));
  ok(sourcesOf(checkCoreWasm(wasm, root)).length === 1, "B one changed Rust line is named");
  writeFileSync(rs, before);

  const keys = path.join(root, "native/shared/generated/doors/local-keys.json");
  const keysBefore = readFileSync(keys, "utf8");
  writeFileSync(keys, `${keysBefore}\n`);
  ok(sourcesOf(checkCoreWasm(wasm, root)).length === 1, "C a changed door file (build.rs input) is named");
  writeFileSync(keys, keysBefore);

  const noSources = mkdtempSync(path.join(tmpdir(), "core-wasm-"));
  cpSync(wasm, noSources, { recursive: true });
  const m = JSON.parse(readFileSync(path.join(noSources, "MANIFEST.json"), "utf8"));
  delete m.sources;
  writeFileSync(path.join(noSources, "MANIFEST.json"), JSON.stringify(m));
  ok(sourcesOf(checkCoreWasm(noSources, root)).length === 1, "D a manifest without sources is named");
  rmSync(noSources, { recursive: true, force: true });

  writeFileSync(path.join(root, "core/tests/attack_circle_attachments.rs"), "// changed\n");
  ok(sourcesOf(checkCoreWasm(wasm, root)).length === 0, "E a changed test file is no build input");
} finally {
  rmSync(root, { recursive: true, force: true });
}

if (failed) { console.error(`core-wasm-sources: ${failed} failed`); process.exit(1); }
console.log("core-wasm-sources: all green");
