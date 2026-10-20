// 3471 — a sync wake-up that ran into its timeout while the app was hidden is
// not followed by a next one to that sibling (push-wakeup.ts `sendSyncWakeup`).
//
// The timeout ends the request for the code, not for a frozen Android WebView:
// it still holds the request and sends it at the thaw with its old stamp. #75
// (a build that had 3358b) sent ~33 wake-ups to its 3 siblings in one moment,
// most refused `timestamp_expired`, the rest 429 — one held request per timeout.
//
// HOLDS (the real sendSyncWakeup with a real P-256 key; fetch, clock and
// visibility faked):
//   T1  anchor: hidden, a wake-up sends one POST
//   T2  that POST runs into its timeout while hidden → the next wake-up to the
//       same sibling (throttle passed) sends none, over ten minutes of tries
//   T3  another sibling is not held back by it
//   T4  an answer that comes back (any sibling) frees the stalled one again
//   T5  a timeout while the app is in front stalls nothing
//   T6  stalled while hidden, then the app comes to the front → it goes out
//
// Runs as:  npx tsx tests/sync-wakeup-stall.smoke.mjs

globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { visibilityState: "hidden", documentElement: {} };

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

let clock = Date.parse("2026-10-20T10:00:00Z");
Date.now = () => clock;

// ── fake fetch: every POST stays open until answered or timed out ───────────
const posts = [];
globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
  const body = JSON.parse(init.body);
  posts.push({
    body,
    answer: () => resolve({ ok: true, status: 200, json: async () => ({}) }),
    timeout: () => reject(new DOMException("signal timed out", "TimeoutError")),
  });
});
const flush = () => new Promise((r) => setTimeout(r, 20));

const { sendSyncWakeup, resetSyncWakeupForTests } = await import("../src/app/lib/signal/push-wakeup.ts");

const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
const key = { privateKeyJwk };
const wake = (target) => sendSyncWakeup("dev-a", key, target, publicKeyJwk);
const to = (target) => posts.filter((p) => p.body.target_device_id === target);

// ── T1 ──────────────────────────────────────────────────────────────────────
resetSyncWakeupForTests();
void wake("dev-b");
await flush();
ok(to("dev-b").length === 1, `T1 anchor: hidden, a wake-up sends one POST (${to("dev-b").length})`);

// ── T2 ──────────────────────────────────────────────────────────────────────
to("dev-b")[0].timeout();
await flush();
for (let i = 0; i < 20; i++) {
  clock += 30_000;
  void wake("dev-b");
  await flush();
}
ok(to("dev-b").length === 1, `T2 timed out while hidden → no next POST to it over 10 min (${to("dev-b").length})`);

// ── T3 ──────────────────────────────────────────────────────────────────────
void wake("dev-c");
await flush();
ok(to("dev-c").length === 1, `T3 another sibling is not held back (${to("dev-c").length})`);

// ── T4 ──────────────────────────────────────────────────────────────────────
to("dev-c")[0].answer();
await flush();
clock += 30_000;
void wake("dev-b");
await flush();
ok(to("dev-b").length === 2, `T4 an answer that comes back frees the stalled sibling (${to("dev-b").length})`);

// ── T5 ──────────────────────────────────────────────────────────────────────
resetSyncWakeupForTests();
document.visibilityState = "visible";
void wake("dev-d");
await flush();
to("dev-d")[0].timeout();
await flush();
document.visibilityState = "hidden";
clock += 30_000;
void wake("dev-d");
await flush();
ok(to("dev-d").length === 2, `T5 a timeout in front stalls nothing (${to("dev-d").length})`);

// ── T6 ──────────────────────────────────────────────────────────────────────
resetSyncWakeupForTests();
void wake("dev-e");
await flush();
to("dev-e")[0].timeout();
await flush();
clock += 30_000;
void wake("dev-e");
await flush();
const heldBack = to("dev-e").length;
document.visibilityState = "visible";
void wake("dev-e");
await flush();
ok(heldBack === 1 && to("dev-e").length === 2, `T6 stalled while hidden, in front it goes out (${heldBack} → ${to("dev-e").length})`);

for (const p of posts) p.answer();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
