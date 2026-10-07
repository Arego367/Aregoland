// 2955bw / 3006a — the reverse leg of a pairing (`sym-pairing`) is carried by
// the timed resend, and the ~22 s retry burst stays inside the minute's budget.
//
// Before 2955bw a pairing leg that got `delivered: null` (the normal answer
// right after a short code is redeemed) was parked under the daily gate and
// only the contact request rode the timed resend. A leg that missed the code
// owner's line in its burst never arrived — one short-code pairing in four or
// five ended one-sided. And the burst posted past the minute's budget: the
// server answered the 11th with 429 and the loop stopped.
//
// HOLDS (real `contact-pairing.ts`, fetch stubbed, fake clock):
//   T1  a queued `sym-pairing` goes out again from the timed resend while the
//       app stays open (software key) — no reconnect needed
//   T2  … and again on the next backoff step, still re-signed and sealed
//   T3  the contact request beside it keeps its own resend (anchor)
//   T4  once the owner answers (`onPairingAnswered`) the resend stops
//   T5  a touch account gets no timed resend at all (456, anchor)
//   T6  the retry burst posts while the minute has room (anchor)
//   T7  the retry burst posts nothing once this device's minute budget is
//       spent, and the job stays queued for the timed resend
//
// Runs as:  npx tsx tests/contact-pairing-timed-resend.smoke.mjs

// ── browser globals (set before the import) ─────────────────────────────────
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
globalThis.dispatchEvent = () => true;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── stubbed fetch: answer settable, every call recorded ─────────────────────
const calls = [];
let answer = { delivered: null };
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url: String(url), body });
  if (String(url).includes("/push/")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
  return { ok: true, status: 202, json: async () => ({ ...answer, buffered: false }) };
};

const pairing = await import("../src/app/lib/contact-pairing.ts");
const outbox = await import("../src/app/lib/contact-outbox.ts");
const { storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };
async function makeDevice(name) {
  const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { deviceId, publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const me = await makeDevice("Me");
const bob = await makeDevice("Bob");
const carla = await makeDevice("Carla");
const fill = [];
for (let i = 0; i < 4; i++) fill.push(await makeDevice(`Fill${i}`));
const dora = await makeDevice("Dora");
const eva = await makeDevice("Eva");
localStorage.setItem("aregoland_identity", JSON.stringify(me));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 18, verified: true }));

// ── fake clock: Date.now and setTimeout run on virtual time ─────────────────
const realSetTimeout = globalThis.setTimeout;
const settle = () => new Promise((r) => realSetTimeout(r, 30));
let clock = Date.now();
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [clock])); }
  static now() { return clock; }
};
let timerSeq = 0;
const timers = new Map();
globalThis.setTimeout = (fn, ms = 0, ...args) => {
  const id = ++timerSeq;
  timers.set(id, { at: clock + Math.max(0, Number(ms) || 0), fn: () => fn(...args) });
  return id;
};
globalThis.clearTimeout = (id) => { timers.delete(id); };
async function advance(ms) {
  const target = clock + ms;
  await settle();
  for (;;) {
    let next = null;
    for (const [id, t] of timers) if (t.at <= target && (!next || t.at < next[1].at)) next = [id, t];
    if (!next) break;
    timers.delete(next[0]);
    clock = Math.max(clock, next[1].at);
    next[1].fn();
    await settle();
  }
  clock = target;
  await settle();
}

const posts = (kind, target) => calls.filter((c) => c.url.includes(`/${kind}/${target}`)).length;
const jobs = (kind, target) => outbox.loadContactOutbox().filter((i) => i.kind === kind && i.targetDeviceId === target);
const reset = () => {
  pairing.stopContactRequestResends();
  outbox.loadContactOutbox().forEach((i) => outbox.removeContactOutbox(i.kind, i.targetDeviceId));
  calls.length = 0;
  pairing.resetPairingPostsForTests();
  timers.clear();
};

// ── T1–T4: timed resend carries the pairing leg ─────────────────────────────
reset();
answer = { delivered: null };
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
storeLearnedIdentityKey(carla.deviceId, carla.publicKeyJwk);
await pairing.sendContactRequest(me, carla.deviceId);
ok(jobs("sym-pairing", bob.deviceId).length === 1 && jobs("contact-request", carla.deviceId).length === 1,
  "T0 anchor: pairing leg and request are queued after delivered:null");
calls.length = 0;
pairing.startContactRequestResends(me);
await advance(10_000);
ok(posts("sym-pairing", bob.deviceId) === 0, "T0 anchor: nothing goes out before the first step (~30 s)");
await advance(30_000);
ok(posts("sym-pairing", bob.deviceId) === 1,
  `T1 the queued pairing leg goes out from the timed resend within 40 s (${posts("sym-pairing", bob.deviceId)})`);
const resent = calls.find((c) => c.url.includes(`/sym-pairing/${bob.deviceId}`));
ok(!!resent?.body?.sealed && !!resent?.body?.signature,
  "T1 … sealed and signed like the first send");
ok(posts("contact-request", carla.deviceId) === 1,
  `T3 anchor: the contact request beside it resends on its own schedule (${posts("contact-request", carla.deviceId)})`);
await advance(75_000);
ok(posts("sym-pairing", bob.deviceId) === 2,
  `T2 the next backoff step (~1 min) sends the leg again (${posts("sym-pairing", bob.deviceId)})`);
ok(jobs("sym-pairing", bob.deviceId).length === 1, "T2 … and the job stays queued while no answer comes");
pairing.onPairingAnswered(bob.deviceId);
pairing.onPairingAnswered(carla.deviceId);
const before = posts("sym-pairing", bob.deviceId);
await advance(20 * 60_000);
ok(posts("sym-pairing", bob.deviceId) === before,
  `T4 after the owner answered no further resend goes out (${posts("sym-pairing", bob.deviceId) - before})`);

// ── T5: touch account, no timer ─────────────────────────────────────────────
reset();
answer = { delivered: null };
const touchMe = { ...me, keyType: "android-keystore", keystoreAlias: "t5" };
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
calls.length = 0;
pairing.startContactRequestResends(touchMe);
await advance(5 * 60_000);
ok(posts("sym-pairing", bob.deviceId) === 0, "T5 anchor: a touch account gets no timed resend");

// ── T6/T7: the retry burst respects the minute's budget ─────────────────────
reset();
answer = { delivered: false };
await pairing.sendSymPairing(me, dora.deviceId, dora.publicKeyJwk, true);
await advance(2_000);
ok(posts("sym-pairing", dora.deviceId) === 2,
  `T6 anchor: with room in the minute the burst posts again at 1.5 s (${posts("sym-pairing", dora.deviceId)})`);
await advance(30_000);

reset();
answer = { delivered: false };
for (const d of fill) await pairing.sendSymPairing(me, d.deviceId, d.publicKeyJwk, false);
await pairing.sendSymPairing(me, eva.deviceId, eva.publicKeyJwk, true);
ok(posts("sym-pairing", eva.deviceId) === 1, "T7 anchor: the first send of the fifth pairing goes out");
await advance(30_000);
ok(posts("sym-pairing", eva.deviceId) === 1,
  `T7 with the minute's budget spent the burst posts nothing more (${posts("sym-pairing", eva.deviceId) - 1} extra)`);
ok(jobs("sym-pairing", eva.deviceId).length === 1, "T7 … and the job stays queued for the timed resend");

reset();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
