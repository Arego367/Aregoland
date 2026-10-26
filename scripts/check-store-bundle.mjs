#!/usr/bin/env node
// The store bundle carries no test part (3653c, card 0.130; Aras 3653a:
// „Damit haben nur wir diesen Testteil und kein Nutzer auf seinem Handy.“).
//
// A bundle built without AREGOLAND_TEST_APP=1 — live's, the one every store
// shell embeds and the OTA bundle — must hold no piece of the test mode: no
// module of src/app/lib/testmode or components/testmode, none of its texts,
// none of its addresses. This reads every file of the built folder and fails
// on the first marker it finds. With --test it reads the test app's bundle
// (dev's) and fails when a marker is MISSING there — the counter-check that
// the markers still name what the test mode really carries, so a renamed
// module cannot make the store check pass by no longer looking.
//
// Plain Node, no import from node_modules.
//
// Runs as:  node scripts/check-store-bundle.mjs <built folder> [--test | --as-built]
// --as-built: --test exactly when AREGOLAND_TEST_APP=1 (the flag the build had).
// Called by: restart-frontend.sh after each build (store for `app`, --test for
// `dev`) and by `pnpm build` (--as-built).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** What only the test mode carries — each with where it comes from. */
const MARKERS = [
  { name: "the test mode's events", test: (s) => s.includes("aregoland-testmode") },
  { name: "the test server's paths (/testgeraete/)", test: (s) => s.includes("/testgeraete/") },
  { name: "the test world's storage keys (testwelt)", test: (s) => s.includes("testwelt") },
  { name: "the test role's key", test: (s) => s.includes("aregoland_testrolle") },
  { name: "the test texts' form ([Testlauf])", test: (s) => s.includes("[Testlauf]") },
  { name: "the role pick's text (Testrolle)", test: (s) => s.includes("Testrolle") },
  { name: "the test texts in a language piece (testmode)", test: (s) => /[,{]testmode:|\bas testmode\b|"testmode":/.test(s) },
  { name: "the shell's world question (get_world)", test: (s) => s.includes("get_world") },
];

/**
 * Chunk names rollup gives the test mode's modules — and the core's test
 * module (3642bl, card 0.130): its .wasm is an asset `aregoland_testmode_bg-<hash>.wasm`,
 * a binary no marker reads, so its name alone must count.
 */
export const TEST_CHUNK = /(^|\/)(TestMode|TestRun|TestRole|TestProfiles|test-start|test-mode-state|testmode|aregoland_testmode)[^/]*$/i;

/**
 * Files whose text the markers read. 3642bl: the .wasm modules too — the test
 * texts' form (`[Testlauf]`) lives in the core's test module since the test
 * mode's rules run there, and a module's strings are plain bytes in it; no
 * start or cards module carries any marker.
 */
const TEXT = /\.(js|mjs|css|html|json|webmanifest|txt|map|wasm)$/i;

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out;
}

export function scan(dir) {
  const found = new Map(MARKERS.map((m) => [m.name, []]));
  const chunks = [];
  for (const p of files(dir)) {
    const rel = relative(dir, p);
    if (TEST_CHUNK.test(rel)) chunks.push(rel);
    if (!TEXT.test(p)) continue;
    const s = readFileSync(p, "utf8");
    for (const m of MARKERS) if (m.test(s)) found.get(m.name).push(rel);
  }
  return { found, chunks };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const dir = process.argv[2];
  const testApp = process.argv.includes("--test") || (process.argv.includes("--as-built") && process.env.AREGOLAND_TEST_APP === "1");
  if (!dir || dir.startsWith("--")) {
    console.error("usage: node scripts/check-store-bundle.mjs <built folder> [--test | --as-built]");
    process.exit(2);
  }
  const { found, chunks } = scan(dir);
  let bad = 0;
  if (testApp) {
    for (const [name, where] of found) {
      if (where.length) console.log(`✓ test app carries ${name} (${where.length} files)`);
      else { bad++; console.error(`✗ test app lacks ${name} — the marker no longer names the test mode; fix the marker`); }
    }
    if (chunks.length) console.log(`✓ test app has its test chunks (${chunks.length})`);
    else { bad++; console.error("✗ test app has no test chunk — the chunk pattern no longer names the test mode"); }
  } else {
    for (const [name, where] of found) {
      if (!where.length) continue;
      bad++;
      console.error(`✗ store bundle carries ${name}: ${where.slice(0, 5).join(", ")}${where.length > 5 ? " …" : ""}`);
    }
    for (const c of chunks) { bad++; console.error(`✗ store bundle carries a test chunk: ${c}`); }
    if (!bad) console.log(`✓ store bundle ${dir}: no test part (${MARKERS.length} markers, test chunks)`);
  }
  if (bad) {
    console.error(testApp
      ? "\nThe counter-check failed (card 0.130, 3653c)."
      : "\nThe store bundle carries test code (card 0.130, 3653c): reach testmode/ only through lib/test-app.ts behind TEST_APP and a dynamic import.");
    process.exit(1);
  }
}
