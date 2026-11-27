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
//    Tauri's global events (`listen`/`unlisten`, the regal path) likewise.
// 2. SOURCE (warns, A28): each shell's command list is closed — every name is
//    one of the contract's (plugin COMMANDS in build.rs, host commands in
//    lib.rs); the Android shell answers all plugin commands and every host
//    command a phone uses, each reading exactly the arguments of its Rust
//    signature; the refusal for any other name is Tauri's „command … not
//    found", which the bundle reads as a missing command. A plugin command the
//    Android shell does not answer BLOCKS (P2-2). The Android build
//    reads the CSP, the plugin's Kotlin, resources and manifest and the shim
//    from where they live, and the test shell stays beside the Tauri app.
//    The iOS native_http_request carries NativeHttp.kt's guards (3198).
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

  // 3375ab: events come in through window.__aregolandIpcIncoming — callbacks
  // only; a reply through it settles nothing, and the page cannot replace it.
  const got = [];
  const cb = win.__TAURI_INTERNALS__.transformCallback((m) => got.push(m));
  win.__aregolandIpcIncoming(JSON.stringify({ kind: 'callback', callbackId: cb, payload: { index: 0, message: { token: 'ab' } } }));
  ok(got.length === 1 && got[0].message.token === 'ab', 'iOS: a callback through __aregolandIpcIncoming reaches its listener');
  // A shell that has not answered yet: a reply forged through the inlet must not settle the call.
  const silent = [];
  const mute = windowWith({ webkit: { messageHandlers: { aregolandIpc: {
    postMessage: (raw) => { silent.push(JSON.parse(raw)); return new Promise(() => {}); },
  } } } });
  let settled = false;
  mute.__TAURI_INTERNALS__.invoke('ota_staged_version').then(() => { settled = true; }, () => { settled = true; });
  mute.__aregolandIpcIncoming(JSON.stringify({ kind: 'reply', id: silent[0].id, ok: true, value: 'forged' }));
  await tick(); await tick();
  ok(silent.length === 1 && !settled, 'iOS: a reply through the event inlet settles nothing');
  const inlet = win.__aregolandIpcIncoming;
  try { win.__aregolandIpcIncoming = () => {}; } catch { /* strict */ }
  ok(win.__aregolandIpcIncoming === inlet, 'iOS: the page cannot replace the event inlet');
  const android = windowWith({ __aregolandIpc: { onmessage: null, postMessage: () => {} } });
  ok(android.__aregolandIpcIncoming === undefined, 'Android has no such inlet — its events come through the message port');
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

// ── 1d. Tauri's global events (regal-ask) through the real api/event ───────
{
  const sent = [];
  const port = { onmessage: null, postMessage: (raw) => sent.push(JSON.parse(raw)) };
  const win = windowWith({ __aregolandIpc: port });
  globalThis.window = win;
  const { listen } = await import('@tauri-apps/api/event');
  const reply = (msg) => port.onmessage({ data: JSON.stringify(msg) });
  const got = [];
  const pending = listen('regal-ask', (e) => got.push(e));
  await tick();
  const req = sent[0];
  ok(req && req.cmd === 'plugin:event|listen' && req.args.event === 'regal-ask' && typeof req.args.handler === 'number',
    'listen() sends plugin:event|listen with the event and a callback id');
  reply({ kind: 'reply', id: req.id, ok: true, value: 7 });
  const unlisten = await pending;
  reply({ kind: 'callback', callbackId: req.args.handler, payload: { event: 'regal-ask', id: 7, payload: { id: 3, token: 'ab', range: null } } });
  ok(got.length === 1 && got[0].payload.token === 'ab' && got[0].id === 7, 'an emitted event reaches the listener as {event, id, payload}');
  const p = unlisten();
  await tick();
  const un = sent[1];
  ok(un && un.cmd === 'plugin:event|unlisten' && un.args.eventId === 7, 'unlisten() reaches the shell with the event id (the shim carries __TAURI_EVENT_PLUGIN_INTERNALS__)');
  reply({ kind: 'reply', id: un.id, ok: true, value: null });
  await p;
  delete globalThis.window;
}

// ── 2. The closed lists (source; warn) ──────────────────────────────────────
const buildRs = read('desktop/tauri-plugin-aregolandnative/build.rs');
const pluginNames = [...buildRs.match(/const COMMANDS[\s\S]*?\];/)[0].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
const pluginCommands = pluginNames.map((n) => `plugin:aregolandnative|${n}`);
const libRs = read('desktop/src-tauri/src/lib.rs');
const hostCommands = [...libRs.match(/generate_handler!\[([\s\S]*?)\]/)[1].matchAll(/([a-z_:]+),/g)]
  .map((m) => m[1].split('::').pop());
// Tauri's own event plugin: the bundle's `listen('regal-ask', …)` (0.91 „The seam").
const eventPlugin = ['plugin:event|listen', 'plugin:event|unlisten'];
// 3653d/3653aa: the test app's host commands (every shell's test build answers
// them; lib.rs adds them only under cfg test_app, outside the shared list).
const shellWorld = ['get_world', 'device_metrics'];
const contract = new Set([...pluginCommands, ...hostCommands, ...eventPlugin, ...shellWorld]);
ok(pluginNames.length >= 39 && hostCommands.includes('native_http_request'), 'the contract lists were read from build.rs and lib.rs');

/** Names of a Kotlin `when` between two markers: lines `"a", "b" ->`. */
const whenNames = (src) => [...src.matchAll(/^\s*((?:"[^"]+"\s*,\s*)*"[^"]+")\s*->/gm)]
  .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
const between = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

const SHELL = 'native/android/app/src/main/java/eu/aregoland/shell';
const commandsKt = read(`${SHELL}/Commands.kt`);
const nativeKt = read(`${SHELL}/NativeCommands.kt`);
const hostKotlin = whenNames(between(commandsKt, 'private fun host', 'private fun decode'));
const nativeDispatch = between(nativeKt, 'fun dispatch(', 'private inline fun guarded');
const pluginKotlin = whenNames(nativeDispatch);
// 3653d: the test flavor's own host command (get_world) lives in its AppVariant.
const testVariantKt = read('native/android/app/src/devapp/java/eu/aregoland/shell/AppVariant.kt');
const androidCommands = [...hostKotlin, ...whenNames(testVariantKt), ...pluginKotlin.map((n) => `plugin:aregolandnative|${n}`)];

const swiftPath = 'native/ios/AregolandShell/IpcHandler.swift';
const swift = read(swiftPath);
const swiftCommands = [...swift.matchAll(/^\s*case ((?:"[^"]+"\s*,\s*)*"[^"]+"):/gm)]
  .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));

warnPoint(androidCommands.length > 0 && androidCommands.every((c) => contract.has(c)),
  `every command of the Android shell is one of the contract's (${androidCommands.filter((c) => !contract.has(c)).join(', ') || 'none foreign'})`);
const missingPlugin = pluginNames.filter((n) => !pluginKotlin.includes(n));
// Blocks, not warns (audit P2-2): a missing plugin command is refused in
// silence — bridge.ts swallows it — so the shell just lacks the behaviour.
ok(missingPlugin.length === 0, `stage 2: the Android shell answers all ${pluginNames.length} plugin commands (missing: ${missingPlugin.join(', ') || 'none'})`);
// 4239: the PC's folder_* host commands reach a phone as plugin commands of the
// same names (plugin:aregolandnative|folder_*, checked in stage 2 above).
const phoneHost = hostCommands.filter((c) => !c.startsWith('desktop_') && !(c.startsWith('folder_') && pluginNames.includes(c)));
const missingHost = phoneHost.filter((c) => !hostKotlin.includes(c));
warnPoint(missingHost.length === 0, `the Android shell answers every host command a phone uses (missing: ${missingHost.join(', ') || 'none'})`);
warnPoint(/else -> if \(!AppVariant\.hostCommand\(cmd, call\)\) throw CommandError\("command \$cmd not found"\)/.test(commandsKt)
  && /else -> throw CommandError\("command plugin:aregolandnative\|\$name not found"\)/.test(nativeDispatch),
  'Android refuses every other name with Tauri\'s „command … not found"');
warnPoint(/default:\s*\n\s*throw CommandError\("command \\\(cmd\) not found"\)/.test(swift), 'iOS refuses every other name the same way');
warnPoint(/\bcommand\b.*\bnot found\b/.test(read('src/app/lib/native/bridge.ts')),
  'the bundle still reads „not found" as a missing command — the refusal wording above rests on it');
// 4238: the Mac answers the desktop's folder hands (`folder_*`, host commands of
// lib.rs) in one `#if os(macOS)` block — a desktop shell's commands, not a phone's.
const swiftMacOnly = [...swift.matchAll(/#if os\(macOS\)([\s\S]*?)#endif/g)]
  .flatMap((m) => [...m[1].matchAll(/^\s*case ((?:"[^"]+"\s*,\s*)*"[^"]+"):/gm)])
  .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
warnPoint(swiftCommands.length > 0 && swiftCommands.every((c) => contract.has(c) && (androidCommands.includes(c) || swiftMacOnly.includes(c))),
  'iOS answers nothing Android does not (the Mac-only block aside), and nothing outside the contract');
warnPoint(swiftMacOnly.length > 0 && swiftMacOnly.every((c) => c.startsWith('folder_') && hostCommands.includes(c)),
  `the Mac-only commands are the desktop folder hands of lib.rs (${swiftMacOnly.filter((c) => !c.startsWith('folder_') || !hostCommands.includes(c)).join(', ') || 'none foreign'})`);
warnPoint(!/addJavascriptInterface\s*\(/.test(read(`${SHELL}/IpcBridge.kt`)),
  'no addJavascriptInterface — it would hand the bridge to every page in the WebView');
warnPoint(/isMainFrame/.test(read(`${SHELL}/IpcBridge.kt`)) && /frameInfo\.isMainFrame/.test(swift),
  'both bridges drop messages from frames other than the main frame');

// The arguments each plugin command reads are the Rust signature's, camelCased
// (desktop/tauri-plugin-aregolandnative/src/commands.rs) — the names the page sends.
const commandsRs = read('desktop/tauri-plugin-aregolandnative/src/commands.rs');
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const branches = new Map();
{
  const lines = nativeDispatch.split('\n');
  let current = null;
  for (const line of lines) {
    const m = line.match(/^\s*"([a-z_]+)"\s*->/);
    if (m) { current = m[1]; branches.set(current, ''); }
    if (current) branches.set(current, branches.get(current) + line + '\n');
  }
}
for (const m of commandsRs.matchAll(/pub\(crate\) fn ([a-z_]+)<R: Runtime>\(\s*app: AppHandle<R>,?([\s\S]*?)\)\s*->/g)) {
  const [, name, rest] = m;
  // `webview` is Tauri's own (the asking page, 2952mm/3489ga), never a page argument.
  const want = [...rest.matchAll(/([a-z0-9_]+):/g)].map((x) => x[1]).filter((n) => n !== 'webview').map(camel).sort();
  const body = branches.get(name) ?? '';
  const read_ = [...new Set([...body.matchAll(/call\.(?:str|optStr|bool|optBool|long|int|optDouble)\("([A-Za-z0-9]+)"\)/g)].map((x) => x[1]))].sort();
  warnPoint(JSON.stringify(want) === JSON.stringify(read_),
    `${name}: reads ${JSON.stringify(read_)}, the Rust signature takes ${JSON.stringify(want)}`);
}

// The host arguments the shells read are the ones the page sends (app-storage.ts).
const appStorageTs = read('src/app/lib/native/app-storage.ts');
for (const arg of ['storageKey', 'dataB64', 'append', 'offset', 'maxLen', 'fromKey', 'toKey', 'prefix']) {
  warnPoint(appStorageTs.includes(arg) && commandsKt.includes(`"${arg}"`) && swift.includes(`"${arg}"`),
    `argument ${arg}: sent by app-storage.ts, read by both shells`);
}

// ── 3. The Android build reads, it does not copy (source; warn) ─────────────
const gradle = read('native/android/app/build.gradle.kts');
const coreGradle = read('native/android/plugin-core/build.gradle.kts');
const manifest = read('native/android/app/src/main/AndroidManifest.xml').replace(/<!--[\s\S]*?-->/g, '');
warnPoint(/desktop\/src-tauri\/tauri\.conf\.json/.test(gradle) && /\["csp"\]/.test(gradle) && !/default-src 'self'/.test(gradle),
  'the CSP is read from tauri.conf.json, not written into the build file');
warnPoint(/desktop\/tauri-plugin-aregolandnative\/android\/src\/main/.test(coreGradle)
  && /res\.srcDir\(pluginMain\.resolve\("res"\)\)/.test(coreGradle)
  && /manifest\.srcFile\(pluginMain\.resolve\("AndroidManifest\.xml"\)\)/.test(coreGradle),
  'plugin-core compiles the plugin\'s own sources, resources and manifest — not copies');
const leftOut = [...(coreGradle.match(/val leftOut = listOf\(([\s\S]*?)\)/)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
warnPoint(JSON.stringify(leftOut) === JSON.stringify([
  'eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt',
]), `plugin-core leaves out exactly the Tauri glue (${leftOut.join(', ')})`);
warnPoint(!/AregolandFcmService"\s*\n?\s*tools:node="remove"/.test(manifest) && coreGradle.includes('firebase-messaging-ktx'),
  'the shell compiles and keeps the FCM service, with the plugin\'s Firebase library (2711p)');
warnPoint(gradle.includes('implementation(project(":plugin-core"))'), 'the app compiles against plugin-core');
warnPoint(gradle.includes('native/shared/ipc-shim.js'), 'the Android build embeds the shared shim, not a copy');
warnPoint(/:app:checkNativeHttpGuard :app:checkMediaPickerChoice assembleStoreDebug assembleDevappDebug/.test(read('native/android/build-shell.sh'))
  && /mainClass\.set\("eu\.aregoland\.shell\.core\.NativeHttpGuardCheck"\)/.test(gradle),
  'the shell build runs the NativeHttp guard check before the APK (3041n)');
warnPoint(/mainClass\.set\("eu\.aregoland\.shell\.core\.MediaPickerChoiceCheck"\)/.test(gradle)
  && /MediaPickerChoice\.of\(acceptTypes\)/.test(read('native/android/app/src/main/java/eu/aregoland/shell/MainActivity.kt')),
  'the file chooser picks its picker through MediaPickerChoice, which the shell build checks before the APK (3346)');
{
  // 5364: an input with `capture` opens the camera, its file in the cache behind a FileProvider.
  const activity = read('native/android/app/src/main/java/eu/aregoland/shell/MainActivity.kt');
  const paths = read('desktop/tauri-plugin-aregolandnative/android/src/main/res/xml/aregoland_capture_paths.xml');
  const pluginManifest = read('desktop/tauri-plugin-aregolandnative/android/src/main/AndroidManifest.xml').replace(/<!--[\s\S]*?-->/g, '');
  const chooser = read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/PhotoPickerChromeClient.kt');
  warnPoint(/\.captureFor\(fileChooserParams\.isCaptureEnabled\)/.test(activity)
    && /MediaStore\.ACTION_IMAGE_CAPTURE/.test(activity) && /MediaStore\.ACTION_VIDEO_CAPTURE/.test(activity)
    && /askPermissions\(arrayOf\(android\.Manifest\.permission\.CAMERA\)\)/.test(activity)
    && /CaptureFiles\.uriFor/.test(activity) && !/<provider/.test(manifest)
    && /nativebridge\.CaptureFileProvider"[\s\S]*?android:authorities="\$\{applicationId\}\.capture"[\s\S]*?android:exported="false"/.test(pluginManifest)
    && /PhotoPickerChoice\.captureKind\(/.test(chooser) && /ActivityResultContracts\.RequestPermission\(\)/.test(chooser)
    && /<cache-path name="capture" path="capture\/" \/>/.test(paths) && !/<(files|external)-path/.test(paths),
    'a capture input opens the camera after CAMERA is granted, writing only into the cache through the plugin\'s private provider — Kotlin shell and Tauri app (5364)');
}
// 3653d: the test world is an app of its own — the Kotlin shell's flavor
// `devapp`, the Apple target AregolandTest. Nothing filters commands any more
// (the system keeps the two apps apart), and only the test build answers get_world.
{
  const storeKt = read('native/android/app/src/store/java/eu/aregoland/shell/AppVariant.kt');
  const testKt = read('native/android/app/src/devapp/java/eu/aregoland/shell/AppVariant.kt');
  warnPoint(/native\.dispatch\(cmd\.removePrefix\(PLUGIN_PREFIX\), c\)/.test(commandsKt) && !/allowsPlugin/.test(commandsKt),
    'the Kotlin shell dispatches every plugin command, no world filter in front (3653d)');
  warnPoint(/"get_world" -> \{ call\.resolve\("test"\); true \}/.test(testKt) && !/get_world/.test(storeKt)
    && /else -> if \(!AppVariant\.hostCommand\(cmd, call\)\)/.test(commandsKt),
    'only the test app answers get_world (Kotlin shell, 3653d)');
  warnPoint(/create\("devapp"\) \{[\s\S]*?applicationIdSuffix = "\.test"/.test(gradle) && /create\("store"\)/.test(gradle),
    'the Kotlin shell builds a store and a test flavor, the test one under its own package (3653d)');
  warnPoint(!/dev\.aregoland\.eu\//.test(storeKt) && /const val START_URL = "\$PAGE_ORIGIN\/"/.test(testKt),
    'only the test flavor loads dev\'s page (3653d)');
  const yml = read('native/ios/project.yml');
  warnPoint(/AregolandTest:[\s\S]*?PRODUCT_BUNDLE_IDENTIFIER: eu\.aregoland\.app\.test[\s\S]*?SWIFT_ACTIVE_COMPILATION_CONDITIONS: \$\(inherited\) TEST_APP/.test(yml),
    'the Apple test app is a target of its own, compiled with TEST_APP (3653d)');
  warnPoint(/#if TEST_APP\s*\n\s*\/\/ 3653d[^\n]*\n\s*case "get_world":\s*\n\s*return "test"[\s\S]{0,200}case "device_metrics":[\s\S]{0,80}#endif/.test(swift) && !/set_world/.test(swift),
    'iOS answers get_world only in the test app, and set_world nowhere (3653d)');
}
// 3198: the iOS door carries the same guards as NativeHttp.kt (source only —
// there is no Mac to compile it on yet).
const iosHttp = read('native/ios/AregolandShell/NativeHttp.swift');
warnPoint(/NativeHttp\.request\(/.test(swift) && !/URLSession\.shared/.test(swift),
  'iOS native_http_request goes through the guarded NativeHttp.swift, not URLSession.shared');
warnPoint(/for hop in 0\.\.\.maxRedirects \{\s*\n\s*try checkTarget\(current\)/.test(iosHttp)
  && /willPerformHTTPRedirection[\s\S]*?completionHandler\(nil\)/.test(iosHttp)
  && /static let maxRedirects = 10\b/.test(iosHttp),
  'iOS follows redirects by hand (at most 10), checking every hop');
warnPoint(/bare == "localhost" \|\| bare\.hasSuffix\("\.localhost"\)/.test(iosHttp)
  && /addrs\.contains\(where: \{ ipRefused\(\$0\) \}\)/.test(iosHttp)
  && /addr\[0\] == 127/.test(iosHttp) && /addr\[0\] == 169 && addr\[1\] == 254/.test(iosHttp)
  && /addr\[0\] == 0xFE && \(addr\[1\] & 0xC0\) == 0x80/.test(iosHttp),
  'iOS refuses localhost and any resolved loopback/link-local/unspecified/broadcast/multicast address');
warnPoint(/fromScheme == "https" && toScheme != "https"/.test(iosHttp)
  && /\["authorization", "cookie", "proxy-authorization"\]/.test(iosHttp)
  && /currentHeaders = try headersForHop\(/.test(iosHttp),
  'iOS refuses https→http hops and drops credentials on a hop to another origin');
warnPoint(/static let responseMaxBytes: Int64 = 256 \* 1024 \* 1024/.test(iosHttp)
  && /NativeHttp\.responseTooLarge\(Int64\(body\.count\)/.test(iosHttp),
  'iOS caps the answer at 256 MiB while it streams in');
warnPoint(/android:allowBackup="false"/.test(manifest) && /android:dataExtractionRules="@xml\/data_extraction_rules"/.test(manifest)
  && /android:networkSecurityConfig="@xml\/network_security_config"/.test(manifest),
  'the shell manifest carries allowBackup=false, the extraction rules and the pin set');
warnPoint(/applicationId = "eu\.aregoland\.app\.kotlin"/.test(gradle),
  'the test shell installs beside the Tauri app (eu.aregoland.app.kotlin) — the switch-over id is stage 4, not an accident');
const assetsKt = read(`${SHELL}/BundleAssets.kt`);
warnPoint(/const val SCHEME = "http"/.test(assetsKt) && /const val HOST = "tauri\.localhost"/.test(assetsKt),
  'the Android shell serves under http://tauri.localhost — the Tauri origin, where the person\'s storage lives');
warnPoint(/const val HOST = "regal\.localhost"/.test(read(`${SHELL}/RegalStream.kt`)),
  'the regal scheme is answered at http://regal.localhost, where convertFileSrc points');
warnPoint(/"ota_staged_version", "ota_check_now" -> call\.resolve\(null\)/.test(commandsKt),
  'no over-the-air bundle is taken until its signature can be checked (Q5)');
warnPoint(/plutil -extract app\.security\.csp/.test(read('native/ios/scripts/embed-web-bundle.sh')),
  'the iOS build reads the CSP from tauri.conf.json too');
const pushWakeSwift = read('native/ios/AregolandShell/PushWake.swift');
// 4892d: the fields are read in one place (`wakePayload`), for the front and the background path alike.
const wakePayloadSwift = pushWakeSwift.slice(pushWakeSwift.indexOf('static func wakePayload'));
warnPoint(/static func wakePayload[\s\S]*?NotifShared\.openSeal[\s\S]*?payload\["test"\] = "1"[\s\S]*?"rn", "rt", "cn", "ct"/.test(pushWakeSwift)
  && /willPresent[\s\S]*?PushWake\.wakePayload\(notification\.request\.content\.userInfo\)[\s\S]*?ShellEvents\.shared\.trigger\("pushWakeup", payload\)[\s\S]*?completionHandler\(\[\]\)/.test(wakePayloadSwift),
  'a wake-up that reaches the iPhone app in front goes into the page as pushWakeup, test as \'1\' like FCM (3489), with the blinded pair room rn/rt (4892d)');
// 4892d: away from the front, a message line wakes the app in the background and the page fetches.
warnPoint(/didReceiveRemoteNotification userInfo[\s\S]*?PushWake\.wakePayload\(userInfo\)[\s\S]*?ShellEvents\.shared\.trigger\("pushWakeup", payload\)[\s\S]*?backgroundFetchSeconds[\s\S]*?completionHandler\(\.newData\)/.test(pushWakeSwift)
  && /<string>remote-notification<\/string>/.test(read('native/ios/AregolandShell/Info.plist')),
  'a wake-up that reaches the iPhone app in the background goes into the page too, and the app keeps running for the fetch (4892d)');

const voipSwift = read('native/ios/AregolandShell/VoipCalls.swift');
warnPoint(/func pageTookRing[\s\S]*?claimedRoom = room[\s\S]*?claimedAt = Date\(\)/.test(voipSwift)
  && /reportNewIncomingCall[\s\S]*?Self\.claimed\(room: room[\s\S]*?reason: \.answeredElsewhere/.test(voipSwift)
  && /static let claimWindow: TimeInterval = 8\b/.test(voipSwift),
  'a ring push for a room the visible page already rings ends at once on the iPhone instead of opening CallKit over the app — 8 s, as Android (538q, 3489)');

const testAppSwift = read('native/ios/AregolandShell/TestApp.swift');
const appSwift = read('native/ios/AregolandShell/AregolandShellApp.swift');
const testOnly = (src) => src.slice(src.indexOf('#if TEST_APP'), src.indexOf('#else'));
warnPoint(/static func applyScreenStaysOn\(\)[\s\S]*?isIdleTimerDisabled = true/.test(testOnly(testAppSwift))
  && /#if TEST_APP\s*\n[^\n]*\n\s*TestApp\.applyScreenStaysOn\(\)[\s\S]{0,200}didBecomeActiveNotification[\s\S]{0,120}TestApp\.applyScreenStaysOn\(\)[\s\S]{0,40}#endif/.test(read('native/ios/AregolandShell/PushWake.swift')),
  'only the test app turns the iPhone\'s auto-lock off — a locked test device suspends its page and falls silent (3489fw, 3653d)');
// 3435aj: the window's content carries no lifecycle modifier — with 3489fw's
// `.onAppear` there the Mac app opened no window at all.
warnPoint(!/WindowGroup \{[\s\S]*?\.onAppear/.test(appSwift),
  'the Mac app opens its window: no .onAppear on the WindowGroup content (3435aj)');
const webViewSwift = read('native/ios/AregolandShell/ShellWebView.swift');
warnPoint(/static func applyInspectable\(_ view: WKWebView\)[\s\S]*?view\.isInspectable = true/.test(testOnly(testAppSwift))
  && /ShellEvents\.shared\.webView = view\s*\n\s*#if TEST_APP\s*\n\s*TestApp\.applyInspectable\(view\)\s*\n\s*#endif/.test(webViewSwift),
  'only the test app\'s page is open to the Mac\'s Web Inspector — a silent test device shows where its run stands (3489go, 3653d)');

console.log(`native-shell-contract: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
