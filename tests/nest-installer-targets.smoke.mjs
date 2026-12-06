// 2920 — scripts/publish-nest-installer.sh places /nest/ exactly where it is
// told, and the build calls it before the signed list.
//
// THE CHANGE (2650cc, Tages-Review 2919): the script took no arguments and
// filled dist-dev/ and dist-app/ of the checkout. Since 2650bz the build calls
// it with its own output folder (restart-frontend.sh, build_target), so /nest/
// lies inside the bundle the new delivery path checks against SHA256SUMS.
// Two ways this breaks without a sound: the folder argument is ignored (the
// bundle ships without /nest/ — the delivery path drops what the list does not
// name), or the call moves behind write_signed_checksums (the files are there
// but outside the list).
//
// The script runs for real, on a throwaway checkout (its REPO is the folder
// above scripts/, so the copy lies there; daemon/ is linked in):
//   1. with two folders as arguments: both get nest/install,
//      nest/nest-bundle.tar.gz and its nest-bundle.tar.gz.sha256 (2912: the
//      installer checks the bundle against it before unpacking as root), with
//      the same bytes — the tar is reproducible — and the checksum matches
//   2. …and the checkout's own dist-dev/ and dist-app/ stay untouched
//   3. without arguments: the old way, dist-dev/ and dist-app/ of the checkout
//   4. a folder that does not exist: exit 1, and the warning names it
//   5. restart-frontend.sh calls it with the output folder for the app build,
//      BEFORE write_signed_checksums in the same function
//
// MEASURED (2920), healthy 15 ok (2912: 17 with the two checksum checks; 4225v: 20 with the manifest and the modes; 5127: 24 with the lockfile). Mutants, one at a time:
//   M1 ZIELE always the two dist-* folders     → 1, 2, 3, 4
//   M2 the publish call moved after the list    → 5
//
// Runs as:  npx tsx tests/nest-installer-targets.smoke.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, copyFileSync, symlinkSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const fake = mkdtempSync(path.join(tmpdir(), "nest-targets-"));
try {
  mkdirSync(path.join(fake, "scripts"));
  copyFileSync(path.join(root, "scripts/publish-nest-installer.sh"), path.join(fake, "scripts/publish-nest-installer.sh"));
  symlinkSync(path.join(root, "daemon"), path.join(fake, "daemon"));
  const run = (...args) => spawnSync("bash", [path.join(fake, "scripts/publish-nest-installer.sh"), ...args], { encoding: "utf8" });
  const nestFiles = (dir) => (existsSync(path.join(dir, "nest")) ? readdirSync(path.join(dir, "nest")).sort() : []);

  const devOwn = path.join(fake, "dist-dev");
  const appOwn = path.join(fake, "dist-app");
  mkdirSync(devOwn);
  mkdirSync(appOwn);

  // 1.–2.
  const a = path.join(fake, "out-a");
  const b = path.join(fake, "out-b");
  mkdirSync(a);
  mkdirSync(b);
  const r1 = run(a, b);
  ok(r1.status === 0, `two folders: exit 0 (${r1.status}) ${r1.stderr.slice(-300)}`);
  for (const d of [a, b]) {
    ok(JSON.stringify(nestFiles(d)) === JSON.stringify(["install", "install-proxmox", "nest-bundle.tar.gz", "nest-bundle.tar.gz.sha256", "nest-version.json"]),
      `${path.basename(d)}/nest holds install + install-proxmox + bundle + checksum + manifest (${nestFiles(d)})`);
    const tar = path.join(d, "nest/nest-bundle.tar.gz");
    const sum = path.join(d, "nest/nest-bundle.tar.gz.sha256");
    const want = existsSync(tar) ? createHash("sha256").update(readFileSync(tar)).digest("hex") : "";
    ok(existsSync(sum) && readFileSync(sum, "utf8") === `${want}  nest-bundle.tar.gz\n`,
      `${path.basename(d)}/nest checksum is sha256sum format for nest-bundle.tar.gz`);
    // 4225v: the manifest the Nest's updater reads — the version from
    // daemon/nest/version.json and the bundle's real SHA-256.
    let manifest = null;
    try { manifest = JSON.parse(readFileSync(path.join(d, "nest/nest-version.json"), "utf8")); } catch { /* red below */ }
    const version = JSON.parse(readFileSync(path.join(root, "daemon/nest/version.json"), "utf8")).version;
    ok(manifest && manifest.sha256 === want && manifest.version === version,
      `${path.basename(d)}/nest/nest-version.json names version ${version} and the bundle's sha256 (${JSON.stringify(manifest)})`);
  }
  const tarA = existsSync(path.join(a, "nest/nest-bundle.tar.gz")) ? readFileSync(path.join(a, "nest/nest-bundle.tar.gz")) : null;
  const tarB = existsSync(path.join(b, "nest/nest-bundle.tar.gz")) ? readFileSync(path.join(b, "nest/nest-bundle.tar.gz")) : null;
  ok(tarA && tarB && tarA.equals(tarB), "both folders hold the same bundle bytes");
  // 4225v: the bundle's file modes do not depend on the build folder — every
  // entry readable by all, writable only by its owner (the Nest's service user
  // must read its own program; built under umask 077 it could not).
  const list = spawnSync("tar", ["-tvzf", path.join(a, "nest/nest-bundle.tar.gz")], { encoding: "utf8" }).stdout.trim().split("\n");
  const badModes = list.filter((l) => !/^(-rw-r--r--|drwxr-xr-x) /.test(l));
  ok(list.length > 5 && badModes.length === 0, `bundle entries are 644 / 755 (${badModes.slice(0, 2).join(" | ")})`);
  // 5127: the bundle carries its lockfile — npm ci on the Nest installs exactly
  // these versions; every dependency in package.json is an exact version.
  const names = list.map((l) => l.split(/\s+/).at(-1));
  ok(names.includes("aregoland-nest/package-lock.json"), "bundle carries package-lock.json");
  const pj = spawnSync("tar", ["-xzOf", path.join(a, "nest/nest-bundle.tar.gz"), "aregoland-nest/package.json"], { encoding: "utf8" }).stdout;
  const lock = spawnSync("tar", ["-xzOf", path.join(a, "nest/nest-bundle.tar.gz"), "aregoland-nest/package-lock.json"], { encoding: "utf8" }).stdout;
  let deps = {}, lockRoot = {}, lockPkgs = {};
  try { deps = JSON.parse(pj).dependencies ?? {}; const l = JSON.parse(lock); lockRoot = l.packages?.[""]?.dependencies ?? {}; lockPkgs = l.packages ?? {}; } catch { /* red below */ }
  ok(Object.keys(deps).length > 0 && Object.values(deps).every((v) => /^\d+\.\d+\.\d+$/.test(v)), `package.json pins exact versions (${JSON.stringify(deps)})`);
  ok(JSON.stringify(lockRoot) === JSON.stringify(deps), "the lock belongs to this package.json");
  const unhashed = Object.entries(lockPkgs).filter(([k, v]) => k && !v.link && !v.integrity).map(([k]) => k);
  ok(Object.keys(lockPkgs).length > 2 && unhashed.length === 0, `every locked package has an integrity hash (${unhashed.slice(0, 3)})`);
  ok(nestFiles(devOwn).length === 0 && nestFiles(appOwn).length === 0,
    "with arguments the checkout's dist-dev/ and dist-app/ stay untouched");

  // 3.
  const r2 = run();
  ok(r2.status === 0, `no arguments: exit 0 (${r2.status}) ${r2.stderr.slice(-300)}`);
  ok(nestFiles(devOwn).length === 5 && nestFiles(appOwn).length === 5, "no arguments: dist-dev/ and dist-app/ filled");
  const tarOwn = existsSync(path.join(appOwn, "nest/nest-bundle.tar.gz")) ? readFileSync(path.join(appOwn, "nest/nest-bundle.tar.gz")) : null;
  ok(tarA && tarOwn && tarA.equals(tarOwn), "both ways write the same bytes (reproducible tar)");

  // 4.
  const fehlt = path.join(fake, "gibt-es-nicht");
  const r3 = run(fehlt);
  ok(r3.status === 1, `a missing folder: exit 1 (${r3.status})`);
  ok(r3.stderr.includes(fehlt), "the warning names the missing folder");
  ok(!existsSync(fehlt), "the missing folder is not created");
} finally {
  rmSync(fake, { recursive: true, force: true });
}

// 5. The call in the build, before the signed list.
const rf = readFileSync(path.join(root, "restart-frontend.sh"), "utf8").split("\n");
const code = (l) => !/^\s*#/.test(l);
const publish = rf.findIndex((l) => code(l) && /publish-nest-installer\.sh"\s+"\$out_dir"/.test(l));
ok(publish >= 0, "restart-frontend.sh calls publish-nest-installer.sh with \"$out_dir\"");
const guard = publish >= 0 ? rf.slice(Math.max(0, publish - 3), publish).join("\n") : "";
ok(/\$suffix"\s*==\s*"app"/.test(guard), "…only for the app build");
const sums = rf.findIndex((l, i) => i > publish && code(l) && /^\s*write_signed_checksums\s+"\$suffix"/.test(l));
ok(publish >= 0 && sums > publish, `write_signed_checksums follows the publish call (lines ${publish + 1} → ${sums + 1})`);
const between = publish >= 0 && sums > publish ? rf.slice(publish, sums) : [];
ok(!between.some((l) => code(l) && /^\s*\}\s*$/.test(l)), "…in the same function (no closing brace between)");

console.log(`nest-installer-targets: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
