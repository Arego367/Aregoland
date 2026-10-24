// The browser extension keeps the app out of its bundle (3724, card 13.9).
//
// Guards (scripts/extension-bundle-guard.ts, run by the extension build):
//   • a graph holding the core's WebAssembly, the app core, a locale, the
//     identity hub, the P2P manager or a module the extension stands in for
//     is refused — a graph of only the extension's own modules is not;
//   • a packed folder holding a .wasm, or past EXTENSION_MAX_BYTES, is refused;
//   • every stand-in file exists, and the extension build carries the plugin
//     that puts them in place.
//
// Runs as:  npx tsx tests/extension-bundle-guard.smoke.mjs

import { existsSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const { EXTENSION_MAX_BYTES, EXTENSION_STAND_INS, folderRefusals, moduleRefusals } = await import("../scripts/extension-bundle-guard.ts");

let fail = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { fail++; console.log(`  ✗ ${msg}`); } };
const at = (rel) => `${ROOT}/${rel}`;

const own = [
  "extension/src/background.ts", "extension/src/engine.ts", "src/app/lib/device-sync-mesh.ts",
  "src/app/lib/signaling-mux.ts", "src/app/auth/crypto.ts", "src/app/auth/device-id.ts",
  "extension/src/stand-ins/native-bridge.ts", "\0vite/preload-helper.js",
].map(at);
ok(moduleRefusals(own, ROOT).length === 0, "the extension's own graph passes");

const one = (rel) => moduleRefusals([...own, at(rel)], ROOT);
ok(one("src/app/lib/core/wasm/aregoland_core_bg.wasm?url").length > 0, "the core's WebAssembly is refused");
ok(one("src/app/lib/core/app-core.ts").length > 0, "the app core is refused");
ok(one("src/app/lib/core/wasm/aregoland_core.js").length > 0, "the core's glue is refused");
ok(one("src/i18n/locales/de.json").length > 0, "an app locale is refused");
ok(one("src/app/auth/identity.ts").length > 0, "the identity hub is refused");
ok(one("src/app/lib/p2p-manager.ts").length > 0, "the P2P manager is refused");
for (const app of Object.keys(EXTENSION_STAND_INS)) ok(one(app).length > 0, `${app} (stood in) is refused`);

const files = [{ path: "background.js", size: 30_000 }, { path: "chunks/engine-x.js", size: 90_000 }];
ok(folderRefusals(files).length === 0, "a small folder without WebAssembly passes");
ok(folderRefusals([...files, { path: "assets/aregoland_core_bg-x.wasm", size: 900 }]).length > 0, "a .wasm in the folder is refused");
ok(folderRefusals([{ path: "a.js", size: EXTENSION_MAX_BYTES }]).length === 0, "exactly the bound passes");
ok(folderRefusals([{ path: "a.js", size: EXTENSION_MAX_BYTES }, { path: "b.js", size: 1 }]).length > 0, "one byte past the bound is refused");
ok(EXTENSION_MAX_BYTES <= 500_000, `the bound stays the measured one (${EXTENSION_MAX_BYTES} bytes)`);

for (const [app, stand] of Object.entries(EXTENSION_STAND_INS)) {
  ok(existsSync(at(app)) && existsSync(at(stand)), `${stand} stands in for an existing ${app}`);
}
const config = (await import("../vite.extension.config.ts")).default;
ok((config.plugins ?? []).flat().some((p) => p && p.name === "aregoland-extension-stand-ins"), "the extension build carries the stand-in plugin");

console.log(fail ? `\n${fail} failed` : "\nall green");
process.exit(fail ? 1 : 0);
