// 3810 — a self-test wake-up the network swallows ends after its limit and
// says so (push-wakeup.ts `sendTestWakeup`).
//
// The iPhone's connection.wake-self went red 24.10. with „send timed out after
// 90000 ms" while its HTTP hung: the POST had no limit, the scenario's `send`
// ran into the scenario timeout and the settings button stayed on „sending".
//
// HOLDS (the real sendTestWakeup with a real P-256 key; fetch and the timeout faked):
//   T1  the POST carries an abort signal with TEST_WAKEUP_FETCH_TIMEOUT_MS
//   T2  a POST that never answers ends at that limit with reason 'timeout'
//   T3  a plain network failure still ends with reason 'network'
//   T4  an answered POST is ok
//
// Runs as:  npx tsx tests/test-wakeup-timeout.smoke.mjs

globalThis.window = globalThis;
const events = new EventTarget();
globalThis.addEventListener = events.addEventListener.bind(events);
globalThis.removeEventListener = events.removeEventListener.bind(events);
globalThis.dispatchEvent = events.dispatchEvent.bind(events);
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { visibilityState: "visible", documentElement: {} };

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// ── fake timeout: records the asked limit, fires after 30 ms ────────────────
const realTimeout = AbortSignal.timeout.bind(AbortSignal);
const limits = [];
AbortSignal.timeout = (ms) => { limits.push(ms); return realTimeout(30); };

// ── fake fetch, one behaviour per test ──────────────────────────────────────
let mode = "hang";
const seen = [];
globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
  seen.push({ url: String(url), signal: init?.signal });
  if (mode === "network") { reject(new TypeError("Load failed")); return; }
  if (mode === "answer") { resolve({ ok: true, status: 200, json: async () => ({ ok: true, pushed: 1 }) }); return; }
  init?.signal?.addEventListener("abort", () => reject(init.signal.reason));
});

const { sendTestWakeup, TEST_WAKEUP_FETCH_TIMEOUT_MS } = await import("../src/app/lib/signal/push-wakeup.ts");

const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
const test = () => sendTestWakeup("dev-a", { privateKeyJwk }, publicKeyJwk, "message", 0);

// ── T1 + T2 ─────────────────────────────────────────────────────────────────
mode = "hang";
const r = await Promise.race([test(), new Promise((res) => setTimeout(() => res(null), 2_000))]);
ok(seen.length === 1 && seen[0].url.endsWith("/push/wakeup") && seen[0].signal instanceof AbortSignal,
  "T1 the self-test POST carries an abort signal");
ok(limits.includes(TEST_WAKEUP_FETCH_TIMEOUT_MS) && TEST_WAKEUP_FETCH_TIMEOUT_MS < 90_000,
  `T1 its limit is TEST_WAKEUP_FETCH_TIMEOUT_MS, under the scenario's 90 s (${limits.join(",")})`);
ok(r !== null, "T2 a POST that never answers ends");
ok(r?.ok === false && r?.reason === "timeout", `T2 it ends with reason 'timeout' (${JSON.stringify(r)})`);

// ── T3 ──────────────────────────────────────────────────────────────────────
mode = "network";
const n = await test();
ok(n.ok === false && n.reason === "network", `T3 a network failure stays 'network' (${JSON.stringify(n)})`);

// ── T4 ──────────────────────────────────────────────────────────────────────
mode = "answer";
const a = await test();
ok(a.ok === true, `T4 an answered test is ok (${JSON.stringify(a)})`);

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
