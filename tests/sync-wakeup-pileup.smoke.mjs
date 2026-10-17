// 3358b — sync wake-ups do not pile up behind a frozen WebView, and each one is
// signed right before it goes out (push-wakeup.ts `sendSyncWakeup`).
//
// A frozen Android WebView still runs JS on plugin events but holds its
// network requests. Each wake-up started meanwhile waited in that queue with
// its stamp and all went out at the thaw: ~33 POSTs to the same 3 siblings in
// one millisecond, the first ~30 refused as `timestamp_expired` (server ±5 min),
// the rest into the 5/min pair pot (diagnose reports #14/#22, 17.10.).
//
// HOLDS (the real sendSyncWakeup with a real P-256 key; fetch and clock faked):
//   S1  anchor: a wake-up to a sibling sends one POST
//   S2  while that POST is still open, a later wake-up to the same sibling
//       sends none — also over ten minutes of tries
//   S3  another sibling is not held back by it
//   S4  once the open one ends, the next wake-up goes out with a fresh stamp
//   S5  the POST carries a deadline (AbortSignal)
//   S6  a signature that came back stale (freeze while signing) is redone:
//       the stamp sent is the one after the freeze
//   S7  stale twice → nothing is sent
//
// Runs as:  npx tsx tests/sync-wakeup-pileup.smoke.mjs

globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// ── fake clock (Date.now only; `new Date(ms)` stays real) ───────────────────
let clock = Date.parse("2026-10-17T10:00:00Z");
Date.now = () => clock;

// ── fake fetch: every POST stays open until released ────────────────────────
const posts = [];
globalThis.fetch = (url, init) => new Promise((resolve) => {
  const body = JSON.parse(init.body);
  posts.push({ url, body, signal: init.signal, release: () => resolve({ ok: true, status: 200, json: async () => ({}) }) });
});
const flush = () => new Promise((r) => setTimeout(r, 20));

// ── slow signing on demand: bump the clock inside crypto.subtle.sign ────────
const realSign = crypto.subtle.sign.bind(crypto.subtle);
let freezesLeft = 0;
crypto.subtle.sign = async (...a) => {
  const out = await realSign(...a);
  if (freezesLeft > 0) { freezesLeft--; clock += 40_000; }
  return out;
};

const { sendSyncWakeup, resetSyncWakeupForTests } = await import("../src/app/lib/signal/push-wakeup.ts");

const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
const key = { privateKeyJwk };
const wake = (target) => sendSyncWakeup("dev-a", key, target, publicKeyJwk);
const to = (target) => posts.filter((p) => p.body.target_device_id === target);

// ── S1 ──────────────────────────────────────────────────────────────────────
resetSyncWakeupForTests();
void wake("dev-b");
await flush();
ok(to("dev-b").length === 1, `S1 anchor: a wake-up sends one POST (${to("dev-b").length})`);

// ── S2 ──────────────────────────────────────────────────────────────────────
for (let i = 0; i < 20; i++) {
  clock += 30_000;
  void wake("dev-b");
  await flush();
}
ok(to("dev-b").length === 1, `S2 while it is open no second POST to the same sibling, over 10 min of tries (${to("dev-b").length})`);

// ── S3 ──────────────────────────────────────────────────────────────────────
void wake("dev-c");
await flush();
ok(to("dev-c").length === 1, `S3 another sibling is not held back (${to("dev-c").length})`);

// ── S4/S5 ───────────────────────────────────────────────────────────────────
to("dev-b")[0].release();
await flush();
clock += 30_000;
void wake("dev-b");
await flush();
const fresh = to("dev-b")[1];
ok(!!fresh, `S4 after the open one ends the next wake-up goes out (${to("dev-b").length})`);
ok(fresh && Date.parse(fresh.body.timestamp) === clock, `S4 … with a fresh stamp (${fresh?.body.timestamp})`);
ok(fresh && fresh.signal instanceof AbortSignal, "S5 the POST carries a deadline");

// ── S6 ──────────────────────────────────────────────────────────────────────
for (const p of posts) p.release();
await flush();
resetSyncWakeupForTests();
freezesLeft = 1;
const before = clock;
void wake("dev-d");
await flush();
const resigned = to("dev-d")[0];
ok(!!resigned && Date.parse(resigned.body.timestamp) === before + 40_000,
  `S6 a stale signature is redone with the stamp after the freeze (${resigned?.body.timestamp})`);

// ── S7 ──────────────────────────────────────────────────────────────────────
resetSyncWakeupForTests();
freezesLeft = 2;
void wake("dev-e");
await flush();
ok(to("dev-e").length === 0, `S7 stale twice → nothing is sent (${to("dev-e").length})`);

for (const p of posts) p.release();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
