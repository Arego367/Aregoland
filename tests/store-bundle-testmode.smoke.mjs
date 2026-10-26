// 3642bl — the core's test module never reaches a store bundle unnoticed.
//
// The test mode's rules run in a third WebAssembly module, `aregoland_testmode`
// (card 0.130; Aras 3653a: „Damit haben nur wir diesen Testteil und kein Nutzer
// auf seinem Handy.“). Its .wasm is a binary no text marker of
// `scripts/check-store-bundle.mjs` reads, so the store check must know it by
// its name. Driven here on a scratch folder shaped like a built bundle.
//
// HOLDS:
//   S1  the test module's .wasm (`aregoland_testmode_bg-<hash>.wasm`) counts as a test chunk
//   S2  its loader's chunk (`testmode-core-<hash>.js`) does too
//   S3  the start and the cards module do not
//   S4  the store check run on such a folder fails and names the .wasm
//   S5  a module's text is read for the markers: a .wasm carrying the test
//       texts' form `[Testlauf]` is found by it, whatever its name
//
// Runs as:  npx tsx tests/store-bundle-testmode.smoke.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { scan } from "../scripts/check-store-bundle.mjs";

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  XX  ${m}`); } };

const dir = mkdtempSync(path.join(process.env.KZ_SCRATCH ?? os.tmpdir(), "store-bundle-"));
try {
  mkdirSync(path.join(dir, "assets"));
  const put = (name, data) => writeFileSync(path.join(dir, "assets", name), data);
  put("aregoland_testmode_bg-C0ffee12.wasm", Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  put("testmode-core-Ab12Cd34.js", "export const x = 1;\n");
  put("aregoland_core_bg-Dd34Ee56.wasm", Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  put("aregoland_cards_bg-Ff78Aa90.wasm", Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  put("index-Zz99Yy88.js", "console.log('app');\n");
  const { chunks } = scan(dir);
  ok(chunks.includes(path.join("assets", "aregoland_testmode_bg-C0ffee12.wasm")), "S1 the test module's .wasm counts as a test chunk");
  ok(chunks.includes(path.join("assets", "testmode-core-Ab12Cd34.js")), "S2 its loader's chunk counts as one");
  ok(!chunks.some((c) => /aregoland_(core|cards)_bg/.test(c)) && !chunks.some((c) => c.includes("index-")), "S3 the start and the cards module and the app's chunks do not");
  let out = "";
  let code = 0;
  try {
    execFileSync(process.execPath, [path.join("scripts", "check-store-bundle.mjs"), dir], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    code = e.status;
    out = String(e.stderr);
  }
  ok(code === 1 && out.includes("aregoland_testmode_bg-C0ffee12.wasm"), "S4 the store check fails on it and names it");
  // A module under another name with the test texts' form in its data.
  rmSync(path.join(dir, "assets"), { recursive: true, force: true });
  mkdirSync(path.join(dir, "assets"));
  put("renamed-Aa11Bb22.wasm", Buffer.concat([Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]), Buffer.from("\u0000[Testlauf]\u0000", "latin1")]));
  const { found } = scan(dir);
  ok((found.get("the test texts' form ([Testlauf])") ?? []).includes(path.join("assets", "renamed-Aa11Bb22.wasm")), "S5 a .wasm carrying the test texts' form is found by its text");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nstore-bundle-testmode: all checks passed");
