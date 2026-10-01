// The native shells answer the seam the bundle already calls (2711, card 0.91).
//
// The Kotlin and the iOS shell give the page `window.__TAURI_INTERNALS__`
// through ONE file, native/shared/ipc-shim.js, so the bundle runs unchanged.
// If that object stops behaving like Tauri's, every native call of the page
// fails in the new shells — and nothing in the Tauri builds would notice.
//
// 1. BEHAVIOUR (blocks): the shim is run in a fake window and driven through
//    the REAL `@tauri-apps/api/core` the bundle ships (invoke, Channel,
//    addPluginListener), over both transports (Android WebMessageListener
//    object, iOS WKScriptMessageHandlerWithReply). Also: a frame that is not
//    the top window gets no shell, a missing transport rejects instead of
//    hanging, the object cannot be replaced by the page.
// 2. SOURCE (warns, A28): each shell's command list is closed — every name is
//    one of the contract's (plugin COMMANDS in build.rs, host commands in
//    lib.rs), the refusal for any other name stands, and Android and iOS
//    answer the same list. The Android build reads the CSP, the pin set, the
//    backup exclusion and the shim from where Tauri keeps them, and stage 1
//    stays beside the Tauri app (its own application id).
//
// Proof: tests/mutants/tests/native-shell-contract.smoke.mjs.patch removes the
// top-window bar of the shim → red on 'a frame that is not the top window gets
// no __TAURI_INTERNALS__'.
//
// Runs as:  npx tsx tests/native-shell-contract.smoke.mjs

import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { warnPoint } from './gate-warn-point.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.error('FAIL:', m); } };
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const SHIM = read('native/shared/ipc-shim.js');

/** A fresh window with the shim run in it. */
function windowWith(extra = {}) {
  const win = { ...extra };
  win.window = win;
  if (!('top' in extra)) win.top = win;
  win.JSON = JSON;
  win.Promise = Promise;
  win.Object = Object;
  win.String = String;
  vm.createContext(win);
  vm.runInContext(SHIM, win);
  return win;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// ── 1a. The real @tauri-apps/api/core over the Android transport ───────────
{
  const sent = [];
  const port = { onmessage: null, postMessage: (raw) => sent.push(JSON.parse(raw)) };
  const win = windowWith({ __aregolandIpc: port });
  ok(typeof win.__TAURI_INTERNALS__ === 'object', 'the shim installs __TAURI_INTERNALS__');

  // core.js reads `window.__TAURI_INTERNALS__` at call time.
  globalThis.window = win;
  const core = await import('@tauri-apps/api/core');
  const reply = (msg) => port.onmessage({ data: JSON.stringify(msg) });

  const p1 = core.invoke('app_storage_stat', { storageKey: 'mirror/a' });
  await tick();
  ok(sent.length === 1 && sent[0].cmd === 'app_storage_stat' && sent[0].args.storageKey === 'mirror/a',
    'invoke sends {id, cmd, args} with the camelCase arguments unchanged');
  reply({ kind: 'reply', id: sent[0].id, ok: true, value: 42 });
  ok(await p1 === 42, 'a reply with ok:true resolves with its value');

  const p2 = core.invoke('plugin:aregolandnative|has_hardware_key', { alias: 'k' });
  await tick();
  reply({ kind: 'reply', id: sent[1].id, ok: false, error: 'not_supported: plugin:aregolandnative|has_hardware_key' });
  let rejected = null;
  try { await p2; } catch (e) { rejected = e; }
  ok(rejected === 'not_supported: plugin:aregolandnative|has_hardware_key',
    'a refusal rejects with the shell\'s message string, as Tauri does');

  const p3 = core.invoke('ota_staged_version');
  await tick();
  reply({ kind: 'reply', id: 999999, ok: true, value: 'stray' });
  reply({ kind: 'reply', id: sent[2].id, ok: true, value: null });
  ok(await p3 === null, 'a reply for an unknown id is ignored; null resolves as null');

  // addPluginListener: register_listener with a Channel, the camelCase fallback,
  // then events through the channel's callback.
  const seen = [];
  const pl = core.addPluginListener('aregolandnative', 'pushWakeup', (m) => seen.push(m));
  await tick();
  const reg = sent[3];
  ok(reg.cmd === 'plugin:aregolandnative|register_listener' && /^__CHANNEL__:\d+$/.test(reg.args.handler),
    'addPluginListener sends register_listener with the channel as "__CHANNEL__:<id>"');
  reply({ kind: 'reply', id: reg.id, ok: false, error: 'not_supported' });
  await tick(); await tick();
  const reg2 = sent[4];
  ok(reg2 && reg2.cmd === 'plugin:aregolandnative|registerListener', 'the camelCase fallback is sent after a refusal');
  reply({ kind: 'reply', id: reg2.id, ok: true, value: null });
  await pl;
  const channelId = Number(reg.args.handler.split(':')[1]);
  reply({ kind: 'callback', callbackId: channelId, payload: { index: 0, message: { room: 'r1' } } });
  reply({ kind: 'callback', callbackId: channelId, payload: { index: 1, message: { room: 'r2' } } });
  ok(seen.length === 2 && seen[0].room === 'r1' && seen[1].room === 'r2', 'events reach the listener through the channel, in order');

  const before = win.__TAURI_INTERNALS__;
  try { win.__TAURI_INTERNALS__ = { invoke: () => 'hijacked' }; } catch { /* strict mode would throw */ }
  ok(win.__TAURI_INTERNALS__ === before && Object.isFrozen(before), 'the page cannot replace or change the shell object');
  delete globalThis.window;
}

// ── 1b. The iOS transport: postMessage returns the reply ───────────────────
{
  const sent = [];
  const handler = {
    postMessage: (raw) => {
      const req = JSON.parse(raw);
      sent.push(req);
      return Promise.resolve(JSON.stringify({ kind: 'reply', id: req.id, ok: true, value: { status: 200 } }));
    },
  };
  const win = windowWith({ webkit: { messageHandlers: { aregolandIpc: handler } } });
  const value = await win.__TAURI_INTERNALS__.invoke('native_http_request', { request: { method: 'GET', url: 'https://x', headers: {} } });
  ok(sent.length === 1 && value && value.status === 200, 'the iOS transport carries a request and its reply');
}

// ── 1c. No shell in a frame, no hang without a transport ───────────────────
{
  const frame = windowWith({ top: {} });
  ok(frame.__TAURI_INTERNALS__ === undefined, 'a frame that is not the top window gets no __TAURI_INTERNALS__');

  const bare = windowWith();
  let err = null;
  try { await bare.__TAURI_INTERNALS__.invoke('app_storage_list', { prefix: '' }); } catch (e) { err = e; }
  ok(err === 'ipc_unavailable', 'without a transport invoke rejects with ipc_unavailable instead of hanging');

  const tauri = { invoke: () => 'tauri' };
  const already = windowWith({ __TAURI_INTERNALS__: tauri });
  ok(already.__TAURI_INTERNALS__ === tauri, 'inside Tauri itself the shim leaves Tauri\'s object alone');
}

// ── 2. The closed lists (source; warn) ──────────────────────────────────────
const buildRs = read('desktop/tauri-plugin-aregolandnative/build.rs');
const pluginCommands = [...buildRs.match(/const COMMANDS[\s\S]*?\];/)[0].matchAll(/"([a-z_]+)"/g)].map((m) => `plugin:aregolandnative|${m[1]}`);
const libRs = read('desktop/src-tauri/src/lib.rs');
const hostCommands = [...libRs.match(/generate_handler!\[([\s\S]*?)\]/)[1].matchAll(/([a-z_:]+),/g)]
  .map((m) => m[1].split('::').pop());
const contract = new Set([...pluginCommands, ...hostCommands]);
ok(pluginCommands.length >= 39 && hostCommands.includes('native_http_request'), 'the contract lists were read from build.rs and lib.rs');

const kotlinPath = 'native/android/app/src/main/java/eu/aregoland/shell/Commands.kt';
const kotlin = read(kotlinPath);
const kotlinDispatch = kotlin.slice(kotlin.indexOf('private fun dispatch'), kotlin.indexOf('private fun decode'));
const kotlinCommands = [...kotlinDispatch.matchAll(/^\s*((?:"[^"]+"\s*,\s*)*"[^"]+")\s*->/gm)]
  .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
const swiftPath = 'native/ios/AregolandShell/IpcHandler.swift';
const swift = read(swiftPath);
const swiftCommands = [...swift.matchAll(/^\s*case ((?:"[^"]+"\s*,\s*)*"[^"]+"):/gm)]
  .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));

warnPoint(kotlinCommands.length > 0 && kotlinCommands.every((c) => contract.has(c)),
  `every command of ${kotlinPath} is one of the contract's (${kotlinCommands.filter((c) => !contract.has(c)).join(', ') || 'none foreign'})`);
warnPoint(/else\s*->\s*throw CommandError\("not_supported: \$cmd"\)/.test(kotlinDispatch), 'Kotlin refuses every other name with not_supported');
warnPoint(swiftCommands.length > 0 && swiftCommands.every((c) => contract.has(c)),
  `every command of ${swiftPath} is one of the contract's (${swiftCommands.filter((c) => !contract.has(c)).join(', ') || 'none foreign'})`);
warnPoint(/default:\s*\n\s*throw CommandError\("not_supported: \\\(cmd\)"\)/.test(swift), 'iOS refuses every other name with not_supported');
warnPoint(JSON.stringify([...kotlinCommands].sort()) === JSON.stringify([...swiftCommands].sort()),
  'Android and iOS answer the same list');
warnPoint(!/addJavascriptInterface\s*\(/.test(read('native/android/app/src/main/java/eu/aregoland/shell/IpcBridge.kt')),
  'no addJavascriptInterface — it would hand the bridge to every page in the WebView');
warnPoint(/isMainFrame/.test(read('native/android/app/src/main/java/eu/aregoland/shell/IpcBridge.kt'))
  && /frameInfo\.isMainFrame/.test(swift), 'both bridges drop messages from frames other than the main frame');

// The arguments the shells read are the ones the page sends (app-storage.ts).
const appStorageTs = read('src/app/lib/native/app-storage.ts');
for (const arg of ['storageKey', 'dataB64', 'append', 'offset', 'maxLen', 'fromKey', 'toKey', 'prefix']) {
  warnPoint(appStorageTs.includes(arg) && kotlin.includes(`"${arg}"`) && swift.includes(`"${arg}"`),
    `argument ${arg}: sent by app-storage.ts, read by both shells`);
}

// ── 3. The Android build reads, it does not copy (source; warn) ─────────────
const gradle = read('native/android/app/build.gradle.kts');
const manifest = read('native/android/app/src/main/AndroidManifest.xml').replace(/<!--[\s\S]*?-->/g, '');
warnPoint(/desktop\/src-tauri\/tauri\.conf\.json/.test(gradle) && /\["csp"\]/.test(gradle) && !/default-src 'self'/.test(gradle),
  'the CSP is read from tauri.conf.json, not written into the build file');
const pluginXml = 'desktop/tauri-plugin-aregolandnative/android/src/main/res/xml';
for (const f of ['network_security_config.xml', 'data_extraction_rules.xml']) {
  warnPoint(gradle.includes(f) && existsSync(new URL(`../${pluginXml}/${f}`, import.meta.url)),
    `${f} is taken from the plugin, and it is there (a Copy of a missing file copies nothing, silently)`);
}
warnPoint(gradle.includes('native/shared/ipc-shim.js'), 'the Android build embeds the shared shim, not a copy');
warnPoint(/android:allowBackup="false"/.test(manifest) && /android:dataExtractionRules="@xml\/data_extraction_rules"/.test(manifest)
  && /android:networkSecurityConfig="@xml\/network_security_config"/.test(manifest),
  'the shell manifest carries allowBackup=false, the extraction rules and the pin set');
warnPoint(/applicationId = "eu\.aregoland\.app\.kotlin"/.test(gradle),
  'stage 1 installs beside the Tauri app (eu.aregoland.app.kotlin) — the switch-over id is stage 4, not an accident');
const assetsKt = read('native/android/app/src/main/java/eu/aregoland/shell/BundleAssets.kt');
warnPoint(/const val SCHEME = "http"/.test(assetsKt) && /const val HOST = "tauri\.localhost"/.test(assetsKt),
  'the Android shell serves under http://tauri.localhost — the Tauri origin, where the person\'s storage lives');
warnPoint(/plutil -extract app\.security\.csp/.test(read('native/ios/scripts/embed-web-bundle.sh')),
  'the iOS build reads the CSP from tauri.conf.json too');

console.log(`native-shell-contract: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
