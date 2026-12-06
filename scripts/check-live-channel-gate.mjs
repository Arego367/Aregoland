// Build check 6009 — the chat receive gate reads the channel as the house
// holds it NOW.
//
// A channel line keeps the channel object it was opened with. 6009: after two
// role edits that copy still carried the old write roles, the receive gate
// (`admitToPendingDecrypt`) refused a writer's posts as `not-writer`, and the
// blocked member saw „Noch keine Nachrichten" until it left and re-opened the
// chat. Checked: every call of `admitToPendingDecrypt` outside its own file
// hands in `liveChannel()` as the channel, never a captured object.
//
// CROSS-CHECKED: `liveChannel()` put back to `channel` in SpacesScreen.tsx
// turns this red.
//
// Run: node scripts/check-live-channel-gate.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const home = join(repo, "src/app/lib/space-chats.ts");
const bad = [];
let calls = 0;
(function walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) { if (name !== "node_modules") walk(p); continue; }
    if (!/\.(ts|tsx)$/.test(name) || /\.(test|spec)\.tsx?$/.test(name) || p === home) continue;
    const text = readFileSync(p, "utf8");
    for (const m of text.matchAll(/admitToPendingDecrypt\(([^;]*?)\)\s*;/gs)) {
      calls++;
      const args = m[1].split(",").map((a) => a.trim());
      if (args[args.length - 1] !== "liveChannel()") {
        const line = text.slice(0, m.index).split("\n").length;
        bad.push(`${relative(repo, p)}:${line}: ${m[0].replace(/\s+/g, " ")}`);
      }
    }
  }
})(join(repo, "src"));
if (calls === 0) {
  console.error("✗ check-live-channel-gate: no call of admitToPendingDecrypt found — the check reads nothing (6009)");
  process.exit(1);
}
if (bad.length) {
  console.error("✗ the chat receive gate reads a captured channel — hand in liveChannel() so role edits count at once (6009):");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log("check-live-channel-gate: ok");
