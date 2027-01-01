#!/usr/bin/env node
// A store shell carries nothing of the test app (3653d, card 0.130; Aras
// 3653a: „Damit haben nur wir diesen Testteil und kein Nutzer auf seinem
// Handy.“) — the shell's twin of scripts/check-store-bundle.mjs.
//
// The test app is the same source built with the test switch (Tauri:
// AREGOLAND_TEST_APP=1 → cfg test_app; Kotlin shell: flavor `devapp`; Apple:
// target AregolandTest, TEST_APP). Its code names dev's start page and answers
// `get_world`; the store build's code does neither, and nothing anywhere still
// answers the switch's `set_world`. This reads the built thing as bytes —
// an APK or AAB (its dex and native libraries; `assets/` is the web bundle, which
// check-store-bundle.mjs holds), an exe or ELF, or an .app folder (without its
// embedded web bundle `web/`) — and fails on a marker the store build must not
// have. With --test it reads a test app and fails when a marker is MISSING:
// the counter-check that the markers still name what the test app carries.
//
// Plain Node, no import from node_modules (it runs on the build server and the
// Mac).
//
// Runs as:  node scripts/check-store-shell.mjs <apk | exe | binary | .app> [--test]
// Called by: scripts/seat-build.sh (every shell kind), native/android/build-shell.sh,
// the Apple jobs, until the WebView app was retired (7415).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { inflateRawSync } from "node:zlib";

/**
 * Only a test app has these. `required`: the counter-check asks for it in every
 * test build. The command names are not: an optimised build compares a short
 * literal as a number and keeps no bytes of it (the Windows and Linux test
 * builds of run 12830 had dev's start page but no `get_world`), so they only
 * forbid — a store build that has them still fails.
 */
const TEST_MARKERS = [
  { name: "dev's start page (https://dev.aregoland.eu/)", bytes: "https://dev.aregoland.eu/", required: true },
  { name: "the test app's command (get_world)", bytes: "get_world", required: false },
  { name: "the test app's figures (device_metrics, 3653aa)", bytes: "device_metrics", required: false },
  { name: "the test app's build commit (shell_commit, 6480)", bytes: "shell_commit", required: false },
  { name: "the test app's hand at the screen picker (screen_picker, 6842)", bytes: "screen_picker", required: false },
];
/**
 * Only a Windows or Linux STORE shell has this (3771): the removal of dev's web
 * storage the switch left (desktop/src-tauri/src/test_world_storage.rs, its log
 * head `LOG`). A store exe or ELF without it fails; a test app with it fails
 * too — there it would wipe the test app's own page, which is dev's.
 */
const DESKTOP_STORE_MARKERS = [
  { name: "the removal of dev's web storage (test_world_storage.rs, 3771)", bytes: "[aregoland] test world web storage" },
];
/** Nobody has this any more — the switch's command (3461w/x/y, gone). */
const GONE_MARKERS = [{ name: "the switch's command (set_world)", bytes: "set_world" }];

/** The entries of a zip (APK, AAB), inflated; `assets/` left out (the web bundle). */
function zipEntries(buf) {
  const out = [];
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip (no end of central directory)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("broken central directory");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || /(^|\/)assets\//.test(name)) continue;
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + size);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw);
    else continue;
    out.push({ name, data });
  }
  return out;
}

function folderEntries(dir) {
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const rel = relative(dir, p);
      if (statSync(p).isDirectory()) {
        // the embedded web bundle of the Apple shell (scripts/embed-web-bundle.sh)
        if (/(^|\/)web$/.test(rel)) continue;
        walk(p);
      } else out.push({ name: rel, data: readFileSync(p) });
    }
  };
  walk(dir);
  return out;
}

export function entriesOf(path) {
  if (statSync(path).isDirectory()) return folderEntries(path);
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) === 0x04034b50) return zipEntries(buf);
  return [{ name: path, data: buf }];
}

export function scan(path) {
  const entries = entriesOf(path);
  const hits = (marker) => entries.filter((e) => e.data.includes(Buffer.from(marker.bytes, "utf8"))).map((e) => e.name);
  // a Windows exe or a Linux binary read as itself, not an APK's library
  const desktop = entries.length === 1 && entries[0].name === path
    && (entries[0].data.subarray(0, 2).toString("latin1") === "MZ" || entries[0].data.subarray(0, 4).toString("latin1") === "\x7fELF");
  return {
    files: entries.length,
    desktop,
    desktopStore: desktop ? DESKTOP_STORE_MARKERS.map((m) => ({ ...m, where: hits(m) })) : [],
    test: TEST_MARKERS.map((m) => ({ ...m, where: hits(m) })),
    gone: GONE_MARKERS.map((m) => ({ ...m, where: hits(m) })),
  };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const path = process.argv[2];
  const testApp = process.argv.includes("--test");
  if (!path || path.startsWith("--")) {
    console.error("usage: node scripts/check-store-shell.mjs <apk | exe | binary | .app> [--test]");
    process.exit(2);
  }
  const r = scan(path);
  if (!r.files) { console.error(`✗ ${path}: nothing to read`); process.exit(2); }
  let bad = 0;
  for (const m of r.gone) {
    if (m.where.length) { bad++; console.error(`✗ ${path} still carries ${m.name}: ${m.where.slice(0, 3).join(", ")}`); }
  }
  for (const m of r.test) {
    if (testApp && m.required && !m.where.length) { bad++; console.error(`✗ test app ${path} lacks ${m.name} — the marker no longer names the test app; fix the marker`); }
    if (!testApp && m.where.length) { bad++; console.error(`✗ store shell ${path} carries ${m.name}: ${m.where.slice(0, 3).join(", ")}`); }
  }
  for (const m of r.desktopStore) {
    if (testApp && m.where.length) { bad++; console.error(`✗ test app ${path} carries ${m.name} — it would remove its own page's storage`); }
    if (!testApp && !m.where.length) { bad++; console.error(`✗ store shell ${path} lacks ${m.name} — dev's web storage would stay on the device`); }
  }
  if (bad) {
    console.error(testApp
      ? "\nThe counter-check failed (card 0.130, 3653d)."
      : "\nThe store shell does not match its markers (card 0.130, 3653d): test-app code stays behind the test switch (cfg test_app, flavor devapp, TEST_APP); the removal of dev's web storage belongs in the Windows and Linux store build (3771).");
    process.exit(1);
  }
  console.log(`✓ ${testApp ? "test app" : "store shell"} ${path}: ${r.files} files read, markers as they must be`);
}
