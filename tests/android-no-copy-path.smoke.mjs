// Guard: Android copies no app data off the device (1841e).
//
// android:allowBackup="false" closes cloud backup, but for an app targeting
// Android 12+ it does NOT close the device-to-device move. Only
// dataExtractionRules does — and only if every domain is excluded in BOTH
// sections: a section with neither include nor exclude copies everything.
//
// Runs as:  npx tsx tests/android-no-copy-path.smoke.mjs

import { readFileSync } from 'fs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.error('FAIL:', m); } };
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');

const PLUGIN = 'desktop/tauri-plugin-aregolandnative/android/src/main';
const manifest = stripComments(read(`${PLUGIN}/AndroidManifest.xml`));
const rules = stripComments(read(`${PLUGIN}/res/xml/data_extraction_rules.xml`));

// ── 1. The manifest wires both switches, and the merge cannot drop them ──────
{
  const app = manifest.match(/<application\b[^>]*>/)?.[0] ?? '';
  ok(app !== '', 'manifest has an <application> tag');
  ok(/android:allowBackup="false"/.test(app), 'allowBackup="false" on <application>');
  ok(/android:dataExtractionRules="@xml\/data_extraction_rules"/.test(app),
    'dataExtractionRules points at the rules file');
  const replace = app.match(/tools:replace="([^"]*)"/)?.[1]?.split(',') ?? [];
  ok(replace.includes('android:allowBackup'), 'tools:replace covers allowBackup');
  ok(replace.includes('android:dataExtractionRules'), 'tools:replace covers dataExtractionRules');
}

// ── 2. Both sections exclude every domain, and include nothing ───────────────
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external',
  'device_root', 'device_file', 'device_database', 'device_sharedpref'];
for (const section of ['cloud-backup', 'device-transfer']) {
  const body = rules.match(new RegExp(`<${section}\\b[^>]*>([\\s\\S]*?)</${section}>`))?.[1];
  ok(body !== undefined, `${section}: section present with a body (an empty one copies everything)`);
  if (body === undefined) continue;
  ok(!/<include\b/.test(body), `${section}: no <include>`);
  for (const d of DOMAINS) {
    ok(new RegExp(`<exclude\\s+domain="${d}"\\s+path="\\."\\s*/>`).test(body),
      `${section}: domain ${d} excluded as a whole`);
  }
}

// ── 3. The release script measures the merged manifest ───────────────────────
{
  const script = read('desktop/android-release.sh');
  ok(/grep -q 'android:dataExtractionRules="@xml\/data_extraction_rules"' "\$\{MERGED_MANIFEST\}"/.test(script),
    'android-release.sh checks dataExtractionRules in the merged manifest');
  ok(/grep -q 'android:allowBackup="false"' "\$\{MERGED_MANIFEST\}"/.test(script),
    'android-release.sh checks allowBackup in the merged manifest');
}

console.log(`android-no-copy-path: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
