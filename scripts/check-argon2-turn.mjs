// Build check 6060 — every Argon2id run starts in a task of its own.
//
// One run of the core's Argon2id (64 MiB, t = 3) holds the page 0.1–0.8 s.
// Runs chained by `await` on an already-loaded wasm module stay in one task:
// connection.recovery-key chains 11 of them, which held Firefox 3.8 s and
// turned connection.page-load red three nights in a row (5963, 6060). The
// adapters in src/app/lib/crypto/argon2.ts and recovery-key.ts wait for
// `argon2Turn()` before each call. Checked: the wasm faces that run Argon2id
// are called nowhere else in src/app (bar the RFC tag in connection.argon2,
// 32 KiB), and each adapter function calling one awaits argon2Turn() first.
//
// CROSS-CHECKED: removing one `await argon2Turn();` from recovery-key.ts, or
// calling core.recovery_key_open( from another file, turns this red.
//
// Run: node scripts/check-argon2-turn.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const FACES = /\.(argon2id_derive|recovery_key_new|recovery_key_open|recovery_key_sign_successor|recovery_copy_open)\(/;
const adapters = ["src/app/lib/crypto/argon2.ts", "src/app/lib/crypto/recovery-key.ts"].map((p) => join(repo, p));
const skip = join(repo, "src/app/lib/core/wasm");
const bad = [];

(function walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (p === skip) continue;
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name) && !adapters.includes(p)) {
      readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        if (FACES.test(line)) bad.push(`${relative(repo, p)}:${i + 1}: calls an Argon2id face outside the adapters — ${line.trim()}`);
      });
    }
  }
})(join(repo, "src/app"));

for (const p of adapters) {
  const lines = readFileSync(p, "utf8").split("\n");
  let turned = false;
  lines.forEach((line, i) => {
    if (/^export (async )?function /.test(line)) turned = false;
    if (/await argon2Turn\(\);/.test(line)) turned = true;
    if (FACES.test(line) && !turned) bad.push(`${relative(repo, p)}:${i + 1}: Argon2id run without \`await argon2Turn()\` before it — ${line.trim()}`);
  });
}

if (bad.length) {
  console.error("✗ an Argon2id run can chain into one long block of the page (6060):");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log("✓ every Argon2id run starts in a task of its own (argon2Turn)");
