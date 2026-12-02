// 3835dg — the house cloud relay's rules are the core's (cards module). Before
// the module stands, the one synchronous reader gives the closed answer (no
// key is taken), and a member's upload or download asked at start waits for
// the module instead of failing on it.
//
//   1 the cards module is not loaded
//   2 isRelayUploadKeyForSpace takes no key while it loads (an own one)
//   3 a member's upload, asked before the module, waits and then finds no bridge online
//   4 a member's download, asked before the module, the same
//   5 once the module stands, the own key is taken and another house's is not
//   6 5728: the founder alone, without a provider for the folder, is told „no
//     provider" — not „no bridge online" (he is the bridge, and online)
//
// MUTANT (tests/mutants/tests/house-relay-wait.smoke.mjs.patch):
// relayUploadViaBridge asks the core without waiting → ✗ 3.
//
// Lauf: npx tsx tests/house-relay-wait.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const SPACE = 'sp-haus-1';
const ME = 'a'.repeat(24);
store.set('aregoland_identity', JSON.stringify({ deviceId: ME }));
// A house in which this device is the founder: no other bridge to ask.
store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: ME, members: [{ deviceId: ME, role: 'founder' }] }]));

const core = await import('../src/app/lib/core/app-core.ts');
const relay = await import('../src/app/lib/space-cloud-relay.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const outcome = async (p) => { try { await p; return 'resolved'; } catch (e) { return e?.name === 'NoBridgeOnlineError' ? 'no bridge' : e?.name === 'NoStorageProviderError' ? 'no provider' : `threw ${e?.message ?? e}`; } };

const own = `space-cloud/${SPACE}/file-1`;
ok('1 the cards module is not loaded', !core.cardsReady());
ok('2 isRelayUploadKeyForSpace takes no key while it loads', relay.isRelayUploadKeyForSpace(SPACE, own) === false);
const up = await outcome(relay.relayUploadViaBridge({ spaceId: SPACE, folderId: 'fo-1', storageKey: own, blob: new Blob([new Uint8Array(3)]), contentType: 'application/octet-stream' }));
ok(`3 a member's upload waits, then no bridge is online (${up})`, up === 'no bridge');
const down = await outcome(relay.relayDownloadViaBridge({ spaceId: SPACE, folderId: 'fo-1', provider: 'custom-s3', storageKey: own, mimeType: 'text/plain' }));
ok(`4 a member's download waits, then no bridge is online (${down})`, down === 'no bridge');
ok('5 the module stands afterwards', core.cardsReady());
ok('5 the own key is taken', relay.isRelayUploadKeyForSpace(SPACE, own) === true);
ok('5 another house\'s key is not', relay.isRelayUploadKeyForSpace(SPACE, 'space-cloud/sp-haus-2/file-1') === false);
const alone = await outcome(relay.relayUploadViaBridge({ spaceId: SPACE, folderId: 'fo-1', storageKey: own, blob: new Blob([new Uint8Array(3)]), contentType: 'application/octet-stream', selfBridgeWithoutProvider: true }));
ok(`6 the founder alone without a provider is told so, not "no bridge" (${alone})`, alone === 'no provider');

console.log(failed ? `\n${failed} failed` : '\nhouse-relay-wait: all green');
process.exit(failed ? 1 : 0);
