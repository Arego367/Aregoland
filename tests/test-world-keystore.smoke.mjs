// Check run: the test world never uses the hardware Keystore (3461eq).
//
// On Android the shell's `shell_info` says `hardwareKeystore: true` in both
// worlds, but the test world's page is not granted the Keystore commands —
// the Keystore holds the REAL account's key, which a test page must neither
// sign with nor delete (capabilities/test-world-android.json). A test account
// made with the Keystore failed („Dein Konto konnte nicht angelegt werden" on
// the Galaxy A17). On a dev host the page takes the software key.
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
    if (cmd === 'plugin:aregolandnative|shell_info') return { platform: 'android', hardwareKeystore: true };
    if (cmd === 'plugin:aregolandnative|register_listener') return null;
    throw new Error(`command ${cmd} not found`);
  },
  transformCallback: () => 0,
};
let host = 'app.aregoland.eu';
globalThis.location = { get hostname() { return host; }, href: 'https://app.aregoland.eu/', hash: '' };

const { initNativeBridge, hasNativeHardwareKeyApi } = await import('../src/app/lib/native/bridge.ts');
await initNativeBridge();

ok(hasNativeHardwareKeyApi() === true, 'the real world on Android uses the Keystore');
for (const h of ['dev.aregoland.eu', 'dev.aregoland.de', 'dev.aregoland.com']) {
  host = h;
  ok(hasNativeHardwareKeyApi() === false, `the test world (${h}) does not`);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall green');
