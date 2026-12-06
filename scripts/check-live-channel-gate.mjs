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
// 6013: the open chat's footer and title read the same stale copy — guests
// made writers still saw „Nur Lesen", a renamed chat kept its old name until
// it was left. Checked too: in SpacesScreen.tsx the opened channel and room
// live in state as `openedChannel` / `openedRoom`, and what the screen reads
// (`openChannel` / `openRoom`) is derived from the house as it stands now via
// liveOpenedChannel / liveOpenedRoom. CROSS-CHECKED: the state renamed back
// to `openChannel` turns this red.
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
{
  const screen = join(repo, "src/app/components/SpacesScreen.tsx");
  const text = readFileSync(screen, "utf8");
  const want = [
    [/const \[openedChannel, setOpenChannel\] = useState<SpaceChannel \| null>/, "the opened channel is state `openedChannel`"],
    [/const openChannel = useMemo\(\(\) => liveOpenedChannel\(openedChannel, selectedSpace\)/, "`openChannel` is derived by liveOpenedChannel"],
    [/const \[openedRoom, setOpenRoom\] = useState<Room \| null>/, "the opened room is state `openedRoom`"],
    [/const openRoom = useMemo\(\(\) => liveOpenedRoom\(openedRoom, selectedSpace\)/, "`openRoom` is derived by liveOpenedRoom"],
  ];
  for (const [re, what] of want) if (!re.test(text)) bad.push(`src/app/components/SpacesScreen.tsx: ${what} — the open chat must read the live house (6013)`);
  // Nothing on screen may read the opened copy itself.
  for (const m of text.matchAll(/\bopened(Channel|Room)\b/g)) {
    const lineText = text.slice(text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index));
    if (/useState|useMemo|^\s*\/\//.test(lineText)) continue;
    const line = text.slice(0, m.index).split("\n").length;
    bad.push(`src/app/components/SpacesScreen.tsx:${line}: reads the opened copy ${m[0]} — read openChannel/openRoom (6013)`);
  }
}
if (bad.length) {
  console.error("✗ the chat receive gate reads a captured channel — hand in liveChannel() so role edits count at once (6009):");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log("check-live-channel-gate: ok");
