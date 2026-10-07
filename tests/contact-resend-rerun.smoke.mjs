// 2952jb / 3006a — a timed-resend tick asked for while another one is posting
// is not lost (`resendRerun` in contact-pairing.ts).
//
// Before 2952jb a tick that found `resendBusy` set simply returned. A restart
// of the timed resend (`startContactRequestResends` with a new identity object
// — every own reconnect does this) during a slow post therefore did nothing:
// the running tick then saw the identity changed, bailed out and armed no
// timer either. The contact request stayed queued, but no resend ever went out
// again for the rest of the session.
//
// HOLDS (real `contact-pairing.ts`, fetch stubbed and holdable, fake clock):
//   R1  anchor: the timed resend posts the queued request at its first step
//   R2  anchor: a restart during that (held) post does not post a second time
//       while the first is still under way
//   R3  after the held post ends, the resend schedule is armed again: the
//       request goes out again on the next step (it did never before)
//   R4  … and the step after that too (the schedule keeps running)
//   R5  counter-probe: stop during a held post — nothing further goes out
//
// Runs as:  npx tsx tests/contact-resend-rerun.smoke.mjs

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

// ── stubbed fetch: answer settable, every call recorded, one post holdable ──
const calls = [];
let answer = { delivered: null };
let hold = null; // { match, release } — the matching post waits until released
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url: String(url), body });
  if (hold && String(url).includes(hold.match)) {
    const h = hold;
    hold = null;
    await h.wait;
  }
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

const posts = (target) => calls.filter((c) => c.url.includes(`/contact-request/${target}`)).length;
const jobs = (target) => outbox.loadContactOutbox().filter((i) => i.kind === "contact-request" && i.targetDeviceId === target);
const reset = () => {
  pairing.stopContactRequestResends();
  outbox.loadContactOutbox().forEach((i) => outbox.removeContactOutbox(i.kind, i.targetDeviceId));
  calls.length = 0;
  pairing.resetPairingPostsForTests();
  timers.clear();
  hold = null;
};
const holdNext = (target) => {
  let release;
  const wait = new Promise((r) => { release = r; });
  hold = { match: `/contact-request/${target}`, wait };
  return () => release();
};

// ── R1–R4: restart during a slow post ───────────────────────────────────────
reset();
answer = { delivered: null };
storeLearnedIdentityKey(carla.deviceId, carla.publicKeyJwk);
await pairing.sendContactRequest(me, carla.deviceId);
ok(jobs(carla.deviceId).length === 1, "R0 anchor: the request is queued after delivered:null");
calls.length = 0;
pairing.startContactRequestResends(me);
const release = holdNext(carla.deviceId);
await advance(40_000);
ok(posts(carla.deviceId) === 1, `R1 anchor: the first timed resend posts (${posts(carla.deviceId)})`);
// The post hangs. Now the app reconnects: a fresh identity object restarts the resend.
pairing.startContactRequestResends({ ...me });
await settle();
ok(posts(carla.deviceId) === 1, `R2 a restart while the post hangs does not post twice (${posts(carla.deviceId)})`);
release();
await settle();
await advance(45_000);
ok(posts(carla.deviceId) >= 2,
  `R3 after the slow post ends the schedule runs on — the request goes out again (${posts(carla.deviceId)})`);
const afterR3 = posts(carla.deviceId);
await advance(3 * 60_000);
ok(posts(carla.deviceId) > afterR3,
  `R4 … and keeps going on later steps (${posts(carla.deviceId) - afterR3} more)`);

// ── R5: stop during a slow post ─────────────────────────────────────────────
reset();
answer = { delivered: null };
await pairing.sendContactRequest(me, carla.deviceId);
calls.length = 0;
pairing.startContactRequestResends(me);
const release5 = holdNext(carla.deviceId);
await advance(40_000);
ok(posts(carla.deviceId) === 1, "R5 anchor: the timed resend posts and the post hangs");
pairing.startContactRequestResends({ ...me }); // asks for a rerun …
pairing.stopContactRequestResends();          // … which the stop takes back
release5();
await advance(10 * 60_000);
ok(posts(carla.deviceId) === 1, `R5 counter-probe: after a stop nothing further goes out (${posts(carla.deviceId) - 1} extra)`);

reset();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
