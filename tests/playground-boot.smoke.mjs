// The playground notice on the language picker (0 App Module 0.1.79, band 0).
//
// HOLDS:
//   B1  the boot table says word for word what de.json / en.json say under
//       `playground.*` — the notice reads the same before and after the choice
//   B2  German for German, English for every other language
//   B3  the language picker renders the notice inside the banner row
//
// Runs as:  npx tsx tests/playground-boot.smoke.mjs

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const locale = (code) => JSON.parse(readFileSync(path.join(root, "src/i18n/locales", `${code}.json`), "utf8"));
const { BOOT_PLAYGROUND, bootPlayground } = await import("../src/i18n/boot-strings.ts");

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log("✓ " + label); }
  else { failed++; console.log("✗ " + label); }
}

for (const code of ["de", "en"]) {
  const keys = locale(code).playground ?? {};
  const table = BOOT_PLAYGROUND[code];
  for (const k of ["title", "body", "toRealApp", "dismissAria"]) {
    ok(table[k] === keys[k], `B1 ${code} playground.${k} same in boot table and ${code}.json`);
  }
}
ok(bootPlayground("de") === BOOT_PLAYGROUND.de, "B2 de → German");
ok(bootPlayground("fr") === BOOT_PLAYGROUND.en && bootPlayground(null) === BOOT_PLAYGROUND.en, "B2 any other → English");

const screen = readFileSync(path.join(root, "src/app/components/LanguageSetupScreen.tsx"), "utf8");
ok(/<BannerRow>\s*<PlaygroundBanner texts=\{bootPlayground\(selected\)\} \/>\s*<\/BannerRow>/.test(screen),
  "B3 language picker carries the notice in the banner row");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
