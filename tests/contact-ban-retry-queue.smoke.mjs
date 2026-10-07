// 2943bm / 3006a — the server mirror of a contact block is retried, not lost.
//
// Before 2943bm the server ban (`/contact-ban`, EUDI level — it keeps a NEW
// profile of the same person out) was fire-and-forget: one failed POST
// (offline, 5xx, 429) and the hole stayed open until the next block/unblock of
// that very person, which never comes. Now a failed mirror is remembered
// (latest wish per target wins) and retried on start, on `online` and after
// every later successful block/unblock; a definite answer ends it.
//
// HOLDS (real `contact-bans.ts`, fetch stubbed):
//   B1  a 5xx leaves the wish queued; the retry sends it and then forgets it
//   B2  a network error leaves it queued too
//   B3  408 and 429 are „later", not „no" — queued
//   B4  a final 4xx (403) is not retried (no loop on a refused request)
//   B5  latest wish per target wins: block then unblock, both failed → the
//       retry sends only the revoke
//   B6  a later successful block retries the other open wishes
//   B7  offline during the retry stops the round after the first failure
//   B8  the `online` event triggers the retry
//   B9  the start retry (15 s after boot) sends the open wishes
//   B10 a wish older than 30 days is dropped, not sent
//   B11 own device and empty target are never mirrored (anchor)
//
// Runs as:  npx tsx tests/contact-ban-retry-queue.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const listeners = new Map();
globalThis.window = globalThis;
globalThis.addEventListener = (type, fn) => { listeners.set(type, [...(listeners.get(type) ?? []), fn]); };
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

// stubbed fetch: status settable per call; "throw" = network error
const calls = [];
let status = 200;
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url: String(url), body });
  if (status === "throw") throw new TypeError("network down");
  return { ok: status >= 200 && status < 300, status, json: async () => ({}) };
};

// capture the boot retry timer (15 s after import)
const realSetTimeout = globalThis.setTimeout;
let bootRetry = null;
globalThis.setTimeout = (fn, ms, ...a) => {
  if (ms === 15_000 && !bootRetry) { bootRetry = fn; return { unref() {} }; }
  return realSetTimeout(fn, ms, ...a);
};

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };
const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
const me = {
  deviceId: "me0000000000000000000000",
  publicKeyJwk: await crypto.subtle.exportKey("jwk", kp.publicKey),
  privateKeyJwk: await crypto.subtle.exportKey("jwk", kp.privateKey),
  displayName: "Me",
  keyType: "jwk",
};
localStorage.setItem("aregoland_identity", JSON.stringify(me));

const bans = await import("../src/app/lib/contact-bans.ts");
globalThis.setTimeout = realSetTimeout;

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const settle = () => new Promise((r) => realSetTimeout(r, 50));
const sent = (target) => calls.filter((c) => c.body?.target_id === target);
const PENDING_KEY = "aregoland_contact_ban_pending";
const clearQueue = async () => { status = 200; await bans.retryPendingContactBans(); store.delete(PENDING_KEY); calls.length = 0; };

// B1
await clearQueue();
status = 503;
ok((await bans.registerContactBan("t1")) === false, "B1 anchor: a 503 mirror reports false");
status = 200;
calls.length = 0;
await bans.retryPendingContactBans();
ok(sent("t1").length === 1 && sent("t1")[0].url.endsWith("/contact-ban"),
  `B1 the retry sends the queued block (${sent("t1").length})`);
ok(typeof sent("t1")[0]?.body?.signature === "string", "B1 … signed");
calls.length = 0;
await bans.retryPendingContactBans();
ok(sent("t1").length === 0, "B1 after a 2xx the wish is forgotten (no second send)");

// B2
await clearQueue();
status = "throw";
await bans.registerContactBan("t2");
status = 200;
calls.length = 0;
await bans.retryPendingContactBans();
ok(sent("t2").length === 1, "B2 a network error leaves the wish queued for the retry");

// B3
await clearQueue();
status = 408;
await bans.registerContactBan("t3a");
status = 429;
await bans.registerContactBan("t3b");
status = 200;
calls.length = 0;
await bans.retryPendingContactBans();
ok(sent("t3a").length === 1 && sent("t3b").length === 1, "B3 408 and 429 are queued and retried");

// B4
await clearQueue();
status = 403;
await bans.registerContactBan("t4");
status = 200;
calls.length = 0;
await bans.retryPendingContactBans();
ok(sent("t4").length === 0, "B4 a final 403 is not retried");

// B5
await clearQueue();
status = 500;
await bans.registerContactBan("t5");
await bans.revokeContactBan("t5");
status = 200;
calls.length = 0;
await bans.retryPendingContactBans();
ok(sent("t5").length === 1 && sent("t5")[0].url.endsWith("/contact-ban/revoke"),
  `B5 block then unblock, both failed → only the revoke is retried (${sent("t5").map((c) => c.url.split("/").slice(-2).join("/")).join(", ")})`);

// B6
await clearQueue();
status = 500;
await bans.registerContactBan("t6a");
status = 200;
calls.length = 0;
ok((await bans.registerContactBan("t6b")) === true, "B6 anchor: the later block succeeds");
await settle();
ok(sent("t6a").length === 1, `B6 … and retries the other open wish right away (${sent("t6a").length})`);

// B7
await clearQueue();
status = 500;
await bans.registerContactBan("t7a");
await bans.registerContactBan("t7b");
status = "throw";
calls.length = 0;
await bans.retryPendingContactBans();
ok(calls.length === 1, `B7 offline during the retry stops the round after one try (${calls.length})`);
status = 200;
calls.length = 0;
await bans.retryPendingContactBans();
ok(sent("t7a").length === 1 && sent("t7b").length === 1, "B7 … and both stay queued for the next round");

// B8
await clearQueue();
status = 500;
await bans.registerContactBan("t8");
status = 200;
calls.length = 0;
for (const fn of listeners.get("online") ?? []) fn(new Event("online"));
await settle();
ok(sent("t8").length === 1, `B8 the online event retries the open wish (${sent("t8").length})`);

// B9
await clearQueue();
status = 500;
await bans.registerContactBan("t9");
status = 200;
calls.length = 0;
ok(typeof bootRetry === "function", "B9 anchor: a start retry is scheduled 15 s after boot");
bootRetry?.();
await settle();
ok(sent("t9").length === 1, `B9 the start retry sends the open wish (${sent("t9").length})`);

// B10
await clearQueue();
status = 500;
await bans.registerContactBan("t10");
const realNow = Date.now;
Date.now = () => realNow() + 31 * 24 * 60 * 60 * 1000;
status = 200;
calls.length = 0;
try { await bans.retryPendingContactBans(); } finally { Date.now = realNow; }
ok(sent("t10").length === 0, "B10 a wish older than 30 days is dropped, not sent");

// B11
await clearQueue();
ok((await bans.registerContactBan(me.deviceId)) === false && (await bans.registerContactBan("")) === false,
  "B11 own device / empty target → false");
ok(calls.length === 0 && !store.has(PENDING_KEY), "B11 … nothing sent, nothing queued");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
