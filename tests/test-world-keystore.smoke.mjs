// Check run: the test world uses the hardware Keystore as live does, where
// the shell keeps its keys apart (3461eq, 2952mh/2952mm; Aras 2952ml).
//
// A shell that keeps the test world's keys in their own namespace says
// `keystoreWorldScoped: true` (Kotlin shell: ShellWorld.keyAlias, checked by
// ShellWorldCheck; Tauri app: key_world.rs, its Rust tests) — there dev's page
// takes the Keystore. An older shell says only `hardwareKeystore: true` and
// does not grant dev's page the Keystore commands (a test account made with it
// failed, „Dein Konto konnte nicht angelegt werden" on the Galaxy A17): there
// a dev host takes the software key.
//
// Runs as:  npx tsx tests/test-world-keystore.smoke.mjs

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
// the Android shell as the page sees it: its plugin says it has the Keystore
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (cmd) => {
    if (cmd === 'plugin:aregolandnative|shell_info') return { platform: 'android', hardwareKeystore: true, ...(scoped ? { keystoreWorldScoped: true } : {}) };
    if (cmd === 'plugin:aregolandnative|register_listener') return null;
    throw new Error(`command ${cmd} not found`);
  },
  transformCallback: () => 0,
};
let scoped = false;
let host = 'app.aregoland.eu';
globalThis.location = { get hostname() { return host; }, href: 'https://app.aregoland.eu/', hash: '' };

const { initNativeBridge, hasNativeHardwareKeyApi } = await import('../src/app/lib/native/bridge.ts');
await initNativeBridge();

ok(hasNativeHardwareKeyApi() === true, 'the real world on Android uses the Keystore');
for (const h of ['dev.aregoland.eu', 'dev.aregoland.de', 'dev.aregoland.com']) {
  host = h;
  ok(hasNativeHardwareKeyApi() === false, `the test world (${h}) does not on an older shell without its own namespace`);
}

// a shell with its own namespace for the test world (Kotlin shell, Tauri app since 2952mm)
scoped = true;
host = 'app.aregoland.eu';
// a fresh module instance: the bridge reads shell_info once per start
const kotlin = await import('../src/app/lib/native/bridge.ts?scoped-shell');
await kotlin.initNativeBridge();
ok(kotlin.hasNativeHardwareKeyApi() === true, 'the real world on a scoping shell uses the Keystore');
for (const h of ['dev.aregoland.eu', 'dev.aregoland.de', 'dev.aregoland.com']) {
  host = h;
  ok(kotlin.hasNativeHardwareKeyApi() === true, `the test world (${h}) does in its own namespace`);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall green');
