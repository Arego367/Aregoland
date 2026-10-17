// 2943 (C LOW 12a) — the forced revocation / suspension check keeps its 3 s
// floor (a frame flood is no request flood), but a genuine nudge inside the
// window is not lost: exactly ONE trailing run follows, however many nudges
// came in the window.
//
// Driven on the real maybeCheckRevocation / maybeCheckSuspension; the HTTPS
// check is counted through a fake fetch, the 3 s floor is scaled down.
//
// Runs as:  npx tsx tests/forced-check-trailing.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

store.set("aregoland_identity", JSON.stringify({ deviceId: "aa11bb22cc33", displayName: "Aras" }));
// 2941e: the flag checks prove the device with its session token.
(await import("../src/app/auth/session-token.ts")).setSessionToken("token-test");

// Scale the 3 s floor (and only it) down to 60 ms.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, typeof ms === "number" && ms > 0 && ms <= 3_000 ? ms / 50 : ms, ...a);
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

const calls = { revocation: 0, suspension: 0 };
globalThis.fetch = async (url) => {
  if (String(url).includes("revocation-check")) calls.revocation++;
  if (String(url).includes("suspension-check")) calls.suspension++;
  return { ok: false, status: 503, json: async () => ({}) };
};

const { maybeCheckRevocation } = await import("../src/app/auth/device-revocation.ts");
const { maybeCheckSuspension } = await import("../src/app/auth/device-suspension.ts");

let failed = 0;
const ok = (label, cond) => { console.log((cond ? "✓ " : "✗ ") + label); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => realSetTimeout(r, ms));

for (const [name, check] of [["revocation", maybeCheckRevocation], ["suspension", maybeCheckSuspension]]) {
  await check({ force: true });
  ok(`${name}: the first forced check runs at once`, calls[name] === 1);
  await check({ force: true });
  await check({ force: true });
  await check({ force: true });
  ok(`${name}: nudges inside the floor do not run at once`, calls[name] === 1);
  // The trailing run is due after the remaining floor; Date.now is moved on so
  // the trailing call sees the floor as passed.
  skew += 3_500;
  await sleep(150);
  ok(`${name}: exactly one trailing run follows the nudges in the window (${calls[name] - 1})`, calls[name] === 2);
  await sleep(150);
  ok(`${name}: and no further run after it`, calls[name] === 2);
  skew += 20_000;
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
