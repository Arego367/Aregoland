// 4012ci — the house node's program is laid whole, and a missing import refuses it.
//
// THE FINDING (tester 4012ch, ceo 4012ci): the button `devknoten-neu` laid the
// Prüf node from a hand-kept list (daemon/*.js and two named files of nest/).
// nest/account-crypto.js had come to import nest/nest-byte-crypto.js, the list
// did not name it, and the node died at start with ERR_MODULE_NOT_FOUND. The
// node bundle (`publish-node-installer.sh`) copied the same list.
//
// `scripts/lay-node-program.sh` is now the one place: all of daemon/ but
// node_modules/, the test runs and forwarder/, the Olm core into olm/, and a
// check over every relative import. Checked:
//   1. The real daemon/ of this checkout lays, with nest/nest-byte-crypto.js,
//      every nest/ file, the Olm core, and no test run, node_modules or Go source.
//   2. A new file in a sub-folder is laid without anyone naming it.
//   3. A program whose file imports a file that is not there is refused
//      (static import, `import("…")`, double quotes), the culprit named.
//   4. The node bundle script lays through it.
//
// Runs as:  node tests/lay-node-program.smoke.mjs

import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO, "scripts/lay-node-program.sh");
let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const lay = (src, dest) => {
  try { return { code: 0, out: execFileSync("bash", [SCRIPT, src, dest], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
};
const walk = (d, pre = "") => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name), `${pre}${e.name}/`) : [`${pre}${e.name}`]);
const work = mkdtempSync(join(tmpdir(), "lay-node-"));

// 1.
{
  const dest = join(work, "real");
  const r = lay(REPO, dest);
  ok(r.code === 0, `1: the real daemon/ lays (${r.out.trim().split("\n").pop()})`);
  const files = walk(dest);
  ok(files.includes("nest/nest-byte-crypto.js"), "1: nest/nest-byte-crypto.js is there");
  const nest = readdirSync(join(REPO, "daemon/nest")).filter((f) => !/\.smoke\./.test(f));
  ok(nest.every((f) => files.includes(`nest/${f}`)), "1: every file of daemon/nest is there");
  const top = readdirSync(join(REPO, "daemon")).filter((f) => f.endsWith(".js"));
  ok(top.every((f) => files.includes(f)), "1: every daemon/*.js is there");
  ok(["olm/aregoland_core.js", "olm/aregoland_core_bg.wasm", "olm/THIRD-PARTY.md"].every((f) => files.includes(f)), "1: the Olm core lies in olm/");
  ok(!files.some((f) => /\.smoke\.|(^|\/)smoke\.mjs$|^node_modules\/|^forwarder\//.test(f)), "1: no test run, no node_modules, no Go source");
}

// A small daemon of its own.
const fake = (extra) => {
  const root = mkdtempSync(join(work, "repo-"));
  const put = (p, s) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s); };
  put("daemon/index.js", "import './a.js';\nimport { x } from './sub/b.js';\n");
  put("daemon/a.js", "export const a = 1;\n");
  put("daemon/sub/b.js", "export const x = 1;\n");
  put("daemon/sub/b.smoke.mjs", "import './nowhere.js';\n");
  for (const f of ["aregoland_core.js", "aregoland_core_bg.wasm", "THIRD-PARTY.md"]) put(`src/app/lib/core/wasm/${f}`, "x");
  for (const [p, s] of Object.entries(extra)) put(p, s);
  return root;
};

// 2.
{
  const dest = join(work, "new-file");
  const r = lay(fake({ "daemon/sub/brand-new.js": "export const n = 1;\n", "daemon/sub/b.js": "export { n as x } from './brand-new.js';\n" }), dest);
  ok(r.code === 0 && existsSync(join(dest, "sub/brand-new.js")), "2: a new file in a sub-folder is laid without being named");
  ok(!existsSync(join(dest, "sub/b.smoke.mjs")), "2: its test run is not (its dead import does not count)");
}

// 3.
for (const [name, line] of [["static import", "import { y } from './gone.js';"], ["loaded later", "const m = await import('./gone.js');"], ["double quotes", 'export * from "./gone.js";']]) {
  const dest = join(work, `missing-${name.replace(/ /g, "-")}`);
  const r = lay(fake({ "daemon/sub/b.js": `${line}\nexport const x = 1;\n` }), dest);
  ok(r.code !== 0 && /FEHLER/.test(r.out) && r.out.includes("sub/b.js → ./gone.js"), `3: a missing file (${name}) is refused and named`);
}

// 4.
{
  const src = readFileSync(join(REPO, "scripts/publish-node-installer.sh"), "utf8");
  ok(/scripts\/lay-node-program\.sh" "\$REPO" "\$ROOT"/.test(src) && !/account-pairing\.js/.test(src.replace(/^#.*$/gm, "")), "4: the bundle lays through it, with no list of its own");
}

rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
