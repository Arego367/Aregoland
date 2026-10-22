// 3536i — the two 60-s reseed ticks share one `/identity/list` answer.
//
// THE FINDING (diagnose #112, 21.10.2026): with the app in front, the device
// sync and the Nest transport each learnt the account's devices on their own
// 60-s tick — two `/identity/list` a minute per device, half a minute apart,
// so the in-flight sharing (3390) never met them.
//
// HOLDS (`readOwnClusterDevices`, a stand-in server):
//   T1  a tick takes an answer younger than OWN_CLUSTER_TICK_REUSE_MS — no request;
//   T2  an explicit ask (no `tick`) always goes to the server;
//   T3  an answer older than the reuse window is asked again;
//   T4  „not linked" is never reused — the next tick asks again.
//
// Runs as:  npx tsx tests/identity-list-tick-share.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = {
  localStorage: globalThis.localStorage,
  location: { reload: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });

let status = 200;
let calls = 0;
globalThis.fetch = async (url) => {
  if (String(url) === "/identity/list") calls++;
  const json = status === 200
    ? { linked_identities: [{ device_id: "me-device" }, { device_id: "sister-device" }] }
    : { error: "caller_not_linked_under_eudi" };
  return { ok: status === 200, status, json: async () => json };
};
window.fetch = globalThis.fetch;

const { IDENTITY_STORAGE_KEY, EUDI_HASH_KEY, readOwnClusterDevices, OWN_CLUSTER_TICK_REUSE_MS } =
  await import("../src/app/auth/identity.ts");
store.set(IDENTITY_STORAGE_KEY, JSON.stringify({ deviceId: "me-device", displayName: "Ich", publicKeyJwk: {}, createdAt: new Date().toISOString() }));
store.set(EUDI_HASH_KEY, "anchor-3536i");
(await import("../src/app/auth/session-token.ts")).setSessionToken("tok");

const realNow = Date.now;
let now = realNow();
Date.now = () => now;

const first = await readOwnClusterDevices(undefined, { tick: true });
ok("the first tick asks the server", calls === 1 && first.self === "listed" && first.devices.length === 2);
now += 30_000;
const second = await readOwnClusterDevices(undefined, { tick: true });
ok(`T1 the other tick 30 s later takes that answer (${calls} requests)`, calls === 1 && second.devices.length === 2);
await readOwnClusterDevices();
ok(`T2 an explicit ask goes to the server (${calls} requests)`, calls === 2);
now += OWN_CLUSTER_TICK_REUSE_MS + 1;
await readOwnClusterDevices(undefined, { tick: true });
ok(`T3 past the window the tick asks again (${calls} requests)`, calls === 3);
status = 403;
now += OWN_CLUSTER_TICK_REUSE_MS + 1;
const missing = await readOwnClusterDevices(undefined, { tick: true });
ok("„not linked“ comes through", missing.self === "missing");
await readOwnClusterDevices(undefined, { tick: true });
ok(`T4 and is not reused (${calls} requests)`, calls === 5);

Date.now = realNow;
console.log(failed ? `\n✗ ${failed} failed` : "\n✓ identity-list-tick-share: all passed");
process.exit(failed ? 1 : 0);
