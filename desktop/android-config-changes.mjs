#!/usr/bin/env node
/**
 * 6884: MainActivity handles EVERY configuration change itself.
 *
 * Android rebuilds an activity for a change its manifest does not name. Tauri's
 * template names eight; font size, display size and the switch between a
 * right-to-left and a left-to-right language were missing. wry then makes a
 * second WebView and keeps the first one, whose page still holds the
 * app-instance lock (src/app/lib/app-instance.ts): the person came back to
 * „Aregoland ist in einem anderen Fenster offen". Tauri's plugins stay bound to
 * the dead activity as well, so a rebuild is never wanted here.
 *
 * `cargo tauri android init` writes gen/android anew for every build. This runs
 * as `beforeBuildCommand` of `desktop/src-tauri/tauri.android.conf.json`, so
 * every `cargo tauri android build` (store, test app, a seat's build check)
 * passes through it and no build script has to remember it.
 * It fails loudly when the template no longer has the line it changes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ALL_CHANGES = [
  "mcc", "mnc", "locale", "touchscreen", "keyboard", "keyboardHidden",
  "navigation", "orientation", "screenLayout", "uiMode", "screenSize",
  "smallestScreenSize", "density", "layoutDirection", "colorMode",
  "grammaticalGender", "fontScale", "fontWeightAdjustment", "assetsPaths",
];

function fail(message) {
  console.error(`[android-config-changes] ERROR: ${message}`);
  process.exit(1);
}

const project = process.argv[2];
if (!project) fail("usage: android-config-changes.mjs <gen/android>");
const path = join(project, "app/src/main/AndroidManifest.xml");
const source = readFileSync(path, "utf8");

const tags = source.match(/<activity\b[^>]*>/g) ?? [];
const main = tags.filter((tag) => /android:name="[^"]*\.MainActivity"/.test(tag));
if (main.length !== 1) fail(`expected one MainActivity in ${path}, found ${main.length}`);
const named = main[0].match(/android:configChanges="([^"]*)"/);
if (!named) fail(`MainActivity in ${path} has no android:configChanges`);

// What a newer template names beyond our list stays.
const all = [...new Set([...ALL_CHANGES, ...named[1].split("|")])].join("|");
const patched = main[0].replace(named[0], () => `android:configChanges="${all}"`);
writeFileSync(path, source.replace(main[0], () => patched));
console.log(`[android-config-changes] ${named[1]} -> ${all}`);
