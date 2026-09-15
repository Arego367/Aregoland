// Every pot this app knows sits in a NAMED row of the restore question (1708).
//
// The finding: `RESTORE_GROUPS` (`src/app/lib/restore-choice.ts`) did not name
// `group` and `moment`, and `groupForPot` puts whatever it does not know into
// the catch-all „Sonstiges". Whoever unticked that word unticked their circles
// and moments — and with them the unlock secret, the notes about removed and
// suspended devices and the delivery queue. Nothing on screen said so.
//
// Measured at the time: 16 declared pots fell into the catch-all.
//
// This run makes that impossible to repeat quietly: it reads every pot
// declaration in `src/` (`definePot` / `defineValuePot` — the only way to a pot
// name the engine accepts) and turns red for each one that lands in `other`.
// The catch-all stays for pots a NEWER app version brings along; this version
// has to place every pot it declares itself.
//
// It also turns red for a pot named in `RESTORE_GROUPS` that nobody declares —
// a typo there puts the real pot back into the catch-all without a sound.
//
// Run:  npx tsx tests/restore-group-coverage.smoke.mjs

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const SRC = path.join(ROOT, "src");
const ENGINE = path.join(SRC, "app/lib/sync-engine.ts");

let failed = 0;
const ok = (label, cond) => { console.log((cond ? "✓ " : "✗ ") + label); if (!cond) failed++; };

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name) && p !== ENGINE) files.push(p);
  }
})(SRC);
// Read through `fs`, not `rg`: some sources carry NUL bytes and a tree-wide
// search silently skips or truncates them.
const sources = new Map(files.map((f) => [f, fs.readFileSync(f, "utf8")]));

/** `export const NAME = "literal"` anywhere in `src/`. */
function resolveConst(name) {
  const re = new RegExp(`(?:export\\s+)?const\\s+${name}\\s*(?::[^=]+)?=\\s*(['"])([a-z0-9_]+)\\1`);
  for (const text of sources.values()) {
    const m = text.match(re);
    if (m) return m[2];
  }
  return null;
}

const declared = new Map(); // pot → file
const unreadable = [];
for (const [file, text] of sources) {
  const re = /\b(definePot|defineValuePot)\b/g;
  let m;
  while ((m = re.exec(text))) {
    let i = m.index + m[0].length;
    // Skip a generic argument, nested brackets included.
    if (text[i] === "<") {
      let depth = 0;
      for (; i < text.length; i++) {
        if (text[i] === "<") depth++;
        else if (text[i] === ">" && --depth === 0) { i++; break; }
      }
    }
    if (text[i] !== "(") continue; // an import or a type
    const lineStart = text.lastIndexOf("\n", m.index) + 1;
    if (/^\s*(\*|\/\/)/.test(text.slice(lineStart, m.index))) continue; // a mention in a comment
    const close = text.indexOf(")", i);
    const arg = text.slice(i + 1, close).trim();
    const literal = arg.match(/^(['"])([a-z0-9_]+)\1$/);
    const name = literal ? literal[2] : /^[A-Z_][A-Z0-9_]*$/.test(arg) ? resolveConst(arg) : null;
    if (name) declared.set(name, path.relative(ROOT, file));
    else unreadable.push(`${path.relative(ROOT, file)}: ${m[1]}(${arg})`);
  }
}

// ── The scanner has to be able to fail ─────────────────────────────────────
ok(`every declaration was readable (${unreadable.length ? unreadable.join("; ") : "none left over"})`, unreadable.length === 0);
ok(`found the pot declarations (${declared.size}, expected more than 60)`, declared.size > 60);
for (const known of ["group", "moment", "unlock_secret", "cloudidx_file", "chat_message"]) {
  ok(`scanner sees „${known}“ (literal, constant, value pot and table style)`, declared.has(known));
}

const { RESTORE_GROUPS, groupForPot } = await import("../src/app/lib/restore-choice.ts");
ok("a name nobody declares still lands in the catch-all (the check separates)", groupForPot("no_such_pot_1708") === "other");

// ── The rule ───────────────────────────────────────────────────────────────
const inCatchAll = [...declared].filter(([pot]) => groupForPot(pot) === "other");
for (const [pot, file] of inCatchAll) console.log(`    ${pot}  (${file})`);
ok(`no declared pot falls into „other“ (${inCatchAll.length})`, inCatchAll.length === 0);

// Deletion-note pots outside the engine (`space_folder_secret`, …) are named by a
// plain string, not through `definePot` — they count as long as some other file
// names them.
const RESTORE_FILE = path.join(SRC, "app/lib/restore-choice.ts");
const named = RESTORE_GROUPS.flatMap((g) => g.pots);
const stale = named.filter((pot) => !declared.has(pot) &&
  ![...sources].some(([file, text]) => file !== RESTORE_FILE && (text.includes(`'${pot}'`) || text.includes(`"${pot}"`))));
ok(`every pot named in RESTORE_GROUPS exists somewhere else in src (${stale.join(", ") || "all"})`, stale.length === 0);

console.log(failed === 0 ? "\nAll green." : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
