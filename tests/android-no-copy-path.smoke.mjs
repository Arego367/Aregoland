// Guard: Android copies no app data off the device (1841e).
//
// android:allowBackup="false" closes cloud backup, but for an app targeting
// Android 12+ it does NOT close the device-to-device move. Only
// dataExtractionRules does — and only if every domain is excluded in BOTH
// sections: a section with neither include nor exclude copies everything.
//
// The release script's own check of the MERGED manifest is driven in bash
// against a temp merged manifest (2373c), not read as text.
//
// Runs as:  npx tsx tests/android-no-copy-path.smoke.mjs

import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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
  warnPoint(app !== '', 'manifest has an <application> tag');
  warnPoint(/android:allowBackup="false"/.test(app), 'allowBackup="false" on <application>');
  warnPoint(/android:dataExtractionRules="@xml\/data_extraction_rules"/.test(app),
    'dataExtractionRules points at the rules file');
  const replace = app.match(/tools:replace="([^"]*)"/)?.[1]?.split(',') ?? [];
  warnPoint(replace.includes('android:allowBackup'), 'tools:replace covers allowBackup');
  warnPoint(replace.includes('android:dataExtractionRules'), 'tools:replace covers dataExtractionRules');
}

// ── 2. Both sections exclude every domain, and include nothing ───────────────
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external',
  'device_root', 'device_file', 'device_database', 'device_sharedpref'];
for (const section of ['cloud-backup', 'device-transfer']) {
  const body = rules.match(new RegExp(`<${section}\\b[^>]*>([\\s\\S]*?)</${section}>`))?.[1];
  warnPoint(body !== undefined, `${section}: section present with a body (an empty one copies everything)`);
  if (body === undefined) continue;
  warnPoint(!/<include\b/.test(body), `${section}: no <include>`);
  for (const d of DOMAINS) {
    warnPoint(new RegExp(`<exclude\\s+domain="${d}"\\s+path="\\."\\s*/>`).test(body),
      `${section}: domain ${d} excluded as a whole`);
  }
}

// ── 3. The release script measures the merged manifest (2373c: driven) ─────
// Not the script's wording is asked, but what it does: its own merged-manifest
// block (from `REQUIRED_SDK=` to the `fi` of `if [[ -n "${MERGED_MANIFEST}" ]]`)
// runs in bash under the script's own `set`, `log` and `fail`, with GRADLE_DIR
// pointing at a temp folder that holds a merged manifest. That manifest is the
// plugin manifest above plus a target SDK. A check that is defanged (`: grep`,
// commented out, `|| true`) lets a manifest without the switch pass — red here.
{
  const script = read('desktop/android-release.sh');
  const lines = script.split('\n');
  const line = (re) => lines.find((l) => re.test(l)) ?? '';
  const from = lines.findIndex((l) => /^REQUIRED_SDK=/.test(l));
  const open = lines.findIndex((l, i) => i > from && /^if \[\[ -n "\$\{MERGED_MANIFEST\}" \]\]; then$/.test(l));
  const to = lines.findIndex((l, i) => i > open && /^fi$/.test(l));
  const prelude = [line(/^set -/), line(/^log\(\)/), line(/^fail\(\)/)];
  ok(from >= 0 && open > from && to > open && prelude.every(Boolean),
    'android-release.sh: the merged-manifest block and its set/log/fail are found');
  const block = [...prelude, ...lines.slice(from, to + 1), 'echo BLOCK-END'].join('\n');

  const merged = (text) => {
    const dir = mkdtempSync(join(tmpdir(), 'android-no-copy-'));
    const at = join(dir, 'app/build/intermediates/merged_manifests/universalRelease/x');
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'AndroidManifest.xml'), text);
    const r = spawnSync('bash', ['-c', block], {
      encoding: 'utf8', env: { PATH: process.env.PATH, GRADLE_DIR: dir, AREGOLAND_TARGET_SDK: '36' },
    });
    rmSync(dir, { recursive: true, force: true });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const sdk = (m) => m.replace(/<application\b/, '<uses-sdk android:targetSdkVersion="36" />\n    <application');
  const healthy = sdk(manifest);
  const drop = (attr) => healthy.replace(new RegExp(`\\s${attr}="[^"]*"`), '');
  ok(drop('android:allowBackup') !== healthy && drop('android:dataExtractionRules') !== healthy,
    'the test manifest variants really lack the attribute');

  const good = merged(healthy);
  ok(good.code === 0 && good.out.includes('BLOCK-END'),
    `release block: the plugin manifest as merged passes (exit ${good.code}${good.err ? `, ${good.err.trim()}` : ''})`);
  const lowSdk = merged(healthy.replace('targetSdkVersion="36"', 'targetSdkVersion="10"'));
  ok(lowSdk.code !== 0 && !lowSdk.out.includes('BLOCK-END'),
    'release block: counter-probe — a low target SDK stops it (the block really reads our manifest)');
  for (const attr of ['android:allowBackup', 'android:dataExtractionRules']) {
    const r = merged(drop(attr));
    ok(r.code !== 0 && !r.out.includes('BLOCK-END') && r.err.includes(attr),
      `android-release.sh stops when ${attr} is missing from the merged manifest (exit ${r.code})`);
  }
  const open2 = merged(healthy.replace('android:allowBackup="false"', 'android:allowBackup="true"'));
  ok(open2.code !== 0 && !open2.out.includes('BLOCK-END'),
    'android-release.sh stops when the merged manifest says allowBackup="true"');
}

console.log(`android-no-copy-path: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
