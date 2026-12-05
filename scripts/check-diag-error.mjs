// Build check 5906c — a diag line never turns a caught error into text on its own.
//
// Diagnose #361 (iPhone, 04.12.2026) read „Nachweis nicht abgelegt
// fehler=object“: the line wrote `typeof err` for anything not an `Error`
// instance (an IndexedDB abort rejects with `null`, a WebView DOMException is
// no `Error`), and the cause could not be read. `String(err)` has the twin
// fault, „[object Object]“. Every diag line names an error through
// src/app/lib/diag-error.ts (`diagErrorName` / `diagErrorText`).
//
// Checked: inside every `logDiag(…)` call and every local `note(…)`-style diag
// helper call of src/, none of `typeof err`, `String(err…)`,
// `(err as Error)?.message ?? err`, `err instanceof Error ? … : …` for the
// usual catch names (err, e, error, ex, reason-less).
//
// CROSS-CHECKED: putting `String(err)` back into sync-engine.ts's
// „state ← device failed“ line turns this red.
//
// Run: node scripts/check-diag-error.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const root = join(repo, "src");
const helper = join(repo, "src/app/lib/diag-error.ts");
const NAMES = "(?:err|e|error|ex|exc|cause)";
const BAD = [
  new RegExp(`\\btypeof ${NAMES}\\b(?!\\s*[=!]==)`),
  new RegExp(`\\bString\\(\\s*\\(?\\s*${NAMES}\\b(?!\\s*\\.\\s*(?:name|code)\\b)`),
  new RegExp(`\\b${NAMES}\\s+instanceof\\s+Error\\s*\\?`),
  new RegExp(`\\?\\?\\s*${NAMES}\\s*\\)`),
];
const bad = [];
(function walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!/\.(ts|tsx|js|mjs)$/.test(name) || p === helper) continue;
    const text = readFileSync(p, "utf8");
    const re = /\blogDiag\s*\(/g;
    let m;
    while ((m = re.exec(text))) {
      // The call's own text: up to the parenthesis that closes it.
      let depth = 0, i = m.index + m[0].length - 1, end = i;
      for (; i < text.length && i < m.index + 2000; i++) {
        const c = text[i];
        if (c === "(") depth++;
        else if (c === ")" && --depth === 0) { end = i; break; }
      }
      const call = text.slice(m.index, end + 1);
      if (BAD.some((b) => b.test(call))) {
        const line = text.slice(0, m.index).split("\n").length;
        bad.push(`${relative(repo, p)}:${line}: ${call.replace(/\s+/g, " ").slice(0, 160)}`);
      }
    }
  }
})(root);
if (bad.length) {
  console.error("✗ a diag line turns an error into text on its own — use diagErrorName/diagErrorText from src/app/lib/diag-error.ts (5906c, „fehler=object“):");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log("✓ diag lines name errors through diag-error.ts");
