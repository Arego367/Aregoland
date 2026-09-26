// The resend wake (2076v): a room the wave cannot reach, whose other side is
// measured off the line, is knocked again — on 1924's per-target curve, while an
// item for it is still being tried.
//
// WHAT THIS RUN HOLDS, against the REAL curve (`sendWakeup`, `nextWakeDueAt`)
// on a fake clock, starting in the broken state of Support #129 — the recipient
// is off when the item is sent and stays off for hours:
//   1  the knocks fall exactly where a reference model of the curve (built from
//      the named values, not from the code under test) plus the sender-wide cap
//      puts them — over six hours, all as the silent kind `revoke`;
//   2  a sign of life ends them: the recipient comes on, no knock follows;
//   3  they end with the item: past its deadline nothing more goes out;
//   4  a throttled answer (429) is not swallowed: knocking goes on at the next slot;
//   5  one curve: a regular send wake to the same target shares the window;
//   6  only „absent" knocks — „unknown" and „present" do not;
//   7  the cap holds across targets.
//
// MUTANTS, run by hand at build (each red, healthy green):
//   M1 „unknown" knocks too (only `present` stops)          → 6a
//   M2 the driver ignores the curve's slot before a knock   → 5c  (after a knock
//      it waits for the slot anyway, so only a first look into a series a send
//      already started shows it: that knock falls into the 20-s gap)
//   M7 `nextWakeDueAt` ignores the pause                    → 1a, 1d, 3a
//   M3 no check for a live item                             → 3a
//   M4 a 429 ends the knocking                              → 4a, 4b
//   M5 no sender-wide cap                                   → 1a, 1c, 7a
//   M6 a visible kind (`message`) in the harness            → 1b
//   M8 `start()` does nothing (only waves reach the waker)   → 8a, 8b (2076az)
//
// Runs as:  npx tsx tests/resend-wake.smoke.mjs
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const W = await import("../src/app/lib/signal/push-wakeup.ts");
const R = await import("../src/app/lib/resend-wake.ts");
const { sendWakeup, clearMessageWakeupThrottle, resetWakeSeriesForTests, nextWakeDueAt,
  MESSAGE_WAKEUP_THROTTLE_MS, WAKE_FIRST_WINDOW_MS, WAKE_MAX_PAUSE_MS, wakePause } = W;
const { createResendWaker, RESEND_WAKE_PER_MINUTE, RESEND_SWEEP_MS } = R;

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const realSetTimeout = globalThis.setTimeout;
let NOW = 1_800_000_000_000;
Date.now = () => NOW;
let timers = [];
let timerNo = 0;
globalThis.setTimeout = (fn, ms) => { const id = { no: ++timerNo }; timers.push({ id, at: NOW + (ms ?? 0), fn }); return id; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
const settle = () => new Promise((r) => realSetTimeout(r, 1));
async function advanceTo(to) {
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers[0];
    if (!next || next.at > to) break;
    timers.shift();
    NOW = next.at;
    await next.fn();
    await settle();
  }
  NOW = to;
}

let status = 200;
const sent = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init?.body ?? "{}");
  sent.push({ at: NOW, target: body.target_device_id, kind: body.kind });
  return { ok: status >= 200 && status < 300, status, json: async () => ({}) };
};

const pair = await globalThis.crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
const key = { privateKeyJwk: await globalThis.crypto.subtle.exportKey("jwk", pair.privateKey) };
const ME = "me000000";
const S = 1000, MIN = 60 * S, H = 60 * MIN;
const FIRST_LOOK = 4.5 * S;

/** A waker the way the app builds one, with the room state in the test's hands. */
function harness() {
  const presence = new Map();
  const deadline = new Map();
  const waiting = [];
  const waker = createResendWaker({
    now: () => NOW,
    presence: (room) => presence.get(room) ?? "unknown",
    targetOfRoom: (room) => room.split(":")[1] ?? null,
    hasLiveItem: async (target, room, now) => (deadline.get(target) ?? -1) > now,
    listWaitingRooms: async () => [...waiting],
    nextWakeDueAt,
    knock: async (target) => { const r = await sendWakeup(ME, key, target, jwk, "revoke"); answers.push(r); return r; },
    minGapMs: MESSAGE_WAKEUP_THROTTLE_MS,
    firstLookMs: FIRST_LOOK,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h),
  });
  return { presence, deadline, waiting, waker };
}
const answers = [];
function reset() { resetWakeSeriesForTests(); timers = []; sent.length = 0; answers.length = 0; status = 200; }

/**
 * Reference model: where knocks may fall for ONE target when only resend
 * knocks go to it. Built from the named values of the reshaped curve (1924i):
 * flat for the first WAKE_FIRST_WINDOW_MS; after that every sent call starts
 * the next pause `wakePause(n)`; always at most every 20 s AND at most
 * RESEND_WAKE_PER_MINUTE per minute.
 */
function reference(t0, until) {
  const gap = Math.max(MESSAGE_WAKEUP_THROTTLE_MS, MIN / RESEND_WAKE_PER_MINUTE);
  const out = [t0];
  let last = t0, paused = 0;
  for (;;) {
    let c = last + gap;
    if (c - t0 >= WAKE_FIRST_WINDOW_MS) c = Math.max(c, last + wakePause(paused + 1));
    if (c >= until) break;
    if (c - t0 >= WAKE_FIRST_WINDOW_MS) paused++;
    out.push(c);
    last = c;
  }
  return out;
}

// ── 1. Six hours off: the knocks follow the curve ───────────────────────────
{
  reset();
  const h = harness();
  const T0 = NOW;
  h.presence.set("me:t1", "absent");
  h.deadline.set("t1", T0 + 7 * 24 * H);
  h.waker.consider(["me:t1"]);
  await advanceTo(T0 + 6 * H);
  const got = sent.filter((x) => x.target === "t1").map((x) => x.at);
  const want = reference(T0 + FIRST_LOOK, T0 + 6 * H);
  ok(got.length === want.length && got.every((t, i) => t === want[i]),
    `1a six hours off: ${got.length} knocks, each where the curve allows it (reference ${want.length})`);
  ok(sent.every((x) => x.kind === "revoke"), "1b every knock is the silent kind — nothing new on anybody's screen");
  ok(got.length > 5 && got.length <= 6 * H / WAKE_MAX_PAUSE_MS + 10,
    `1c not too much: ${got.length} knocks in six hours — once the first minutes are over, at most one per ${WAKE_MAX_PAUSE_MS / MIN} min`);
  ok(answers.length === got.length && answers.every((a) => a === "200"),
    `1d every knock the driver makes is one the curve lets through — none into a pause, none throttled (${answers.filter((a) => a !== "200").join(", ") || "none refused"})`);
  h.waker.stop();
}

// ── 2. A sign of life ends it ───────────────────────────────────────────────
{
  reset();
  const h = harness();
  const T0 = NOW;
  h.presence.set("me:t2", "absent");
  h.deadline.set("t2", T0 + 7 * 24 * H);
  h.waker.consider(["me:t2"]);
  await advanceTo(T0 + 2 * H);
  const before = sent.length;
  ok(before > 0, "2 precondition: it was knocking while the recipient was off");
  h.presence.set("me:t2", "present");
  clearMessageWakeupThrottle("t2");
  await advanceTo(T0 + 5 * H);
  ok(sent.length === before, `2a the recipient came on — no knock after that (${sent.length - before} more)`);
  h.waker.stop();
}

// ── 3. It ends with the item ────────────────────────────────────────────────
{
  reset();
  const h = harness();
  const T0 = NOW;
  h.presence.set("me:t3", "absent");
  h.deadline.set("t3", T0 + 90 * MIN);
  h.waker.consider(["me:t3"]);
  await advanceTo(T0 + 6 * H);
  const last = Math.max(...sent.map((x) => x.at));
  ok(sent.length > 0 && last < T0 + 90 * MIN, "3a past the item's deadline nothing more goes out");
  h.waker.stop();
}

// ── 4. A throttled answer is not swallowed ──────────────────────────────────
{
  reset();
  const h = harness();
  const T0 = NOW;
  h.presence.set("me:t4", "absent");
  h.deadline.set("t4", T0 + 7 * 24 * H);
  status = 429;
  h.waker.consider(["me:t4"]);
  await advanceTo(T0 + 30 * MIN);
  const during = sent.length;
  status = 200;
  await advanceTo(T0 + 3 * H);
  ok(during >= 2, `4a under 429 it keeps knocking at the curve's slots (${during} tries in 30 min)`);
  ok(sent.length > during, "4b and goes on once the server takes it again — nothing was given up");
  h.waker.stop();
}

// ── 5. One curve: a send and a resend share the window ──────────────────────
{
  reset();
  const h = harness();
  const T0 = NOW;
  await sendWakeup(ME, key, "t5", jwk, "message");        // the first send's wake
  h.presence.set("me:t5", "absent");
  h.deadline.set("t5", T0 + 7 * 24 * H);
  h.waker.consider(["me:t5"]);
  await advanceTo(T0 + 40 * MIN);
  const early = sent.filter((x) => x.at < T0 + WAKE_FIRST_WINDOW_MS);
  const late = sent.filter((x) => x.at >= T0 + WAKE_FIRST_WINDOW_MS);
  ok(early.every((x, i) => i === 0 || x.at - early[i - 1].at >= MESSAGE_WAKEUP_THROTTLE_MS),
    "5a the resend never knocks within 20 s of the send — one rhythm");
  ok(late.length > 0 && late.every((x, i) => i === 0 || x.at - late[i - 1].at >= wakePause(1)),
    "5b after the send's first five minutes the resend keeps the send's pauses — one series, not two");
  ok(answers.length > 0 && answers.every((a) => a === "200"),
    `5c the resend's first look already reads the series the send started — no knock into its 20-s gap or its pause (${answers.filter((a) => a !== "200").join(", ") || "none refused"})`);
  h.waker.stop();
}

// ── 6. Only „absent" knocks ─────────────────────────────────────────────────
{
  reset();
  const h = harness();
  const T0 = NOW;
  h.deadline.set("t6", T0 + 7 * 24 * H);
  h.deadline.set("t7", T0 + 7 * 24 * H);
  h.presence.set("me:t6", "unknown");
  h.presence.set("me:t7", "present");
  h.waker.consider(["me:t6", "me:t7"]);
  await advanceTo(T0 + 2 * H);
  ok(sent.length === 0, "6a a target that is not measured off the line gets no knock");
  h.waker.stop();
}

// ── 7. The cap holds across targets ─────────────────────────────────────────
{
  reset();
  const h = harness();
  const T0 = NOW;
  for (const t of ["x1", "x2", "x3", "x4"]) {
    h.presence.set(`me:${t}`, "absent");
    h.deadline.set(t, T0 + 7 * 24 * H);
  }
  h.waker.consider(["me:x1", "me:x2", "me:x3", "me:x4"]);
  await advanceTo(T0 + 30 * MIN);
  const at = sent.map((x) => x.at).sort((a, b) => a - b);
  const worst = Math.max(0, ...at.map((t) => at.filter((u) => u >= t && u < t + MIN).length));
  ok(worst <= RESEND_WAKE_PER_MINUTE && sent.length > 0, `7a four waiting targets: at most ${RESEND_WAKE_PER_MINUTE} resend knock per minute (worst minute: ${worst})`);
  ok(new Set(sent.map((x) => x.target)).size === 4, "7b and every one of them gets its turn");
  h.waker.stop();
}

// ── 8. No wave at all: the waker looks by itself (2076az) ──────────────────
// Broken state of 2076ay: the sender's app stays in the foreground on a steady
// network, so no wave ever runs — nothing calls `consider`. The item waits, the
// target is off. The sweep has to find it.
{
  reset();
  const h = harness();
  const T0 = NOW;
  h.presence.set("me:s1", "absent");
  h.deadline.set("s1", T0 + 7 * 24 * H);
  h.waiting.push("me:s1");
  h.waker.start();
  await advanceTo(T0 + RESEND_SWEEP_MS + FIRST_LOOK);
  ok(sent.filter((x) => x.target === "s1").length === 1,
    `8a no wave, no consider: the first knock comes within one sweep plus the first look (${sent.length} after ${(RESEND_SWEEP_MS + FIRST_LOOK) / S} s)`);
  await advanceTo(T0 + 30 * MIN);
  const got = sent.filter((x) => x.target === "s1").map((x) => x.at);
  const want = reference(T0 + RESEND_SWEEP_MS + FIRST_LOOK, T0 + 30 * MIN);
  ok(got.length === want.length && got.every((t, i) => t === want[i]),
    `8b and from then on it follows the curve, as after a wave (${got.length} knocks, reference ${want.length})`);
  h.waker.stop();
  const before = sent.length;
  await advanceTo(T0 + 60 * MIN);
  ok(sent.length === before, "8c stop() ends the sweep too — nothing after unmount");
}

if (failed > 0) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nresend-wake: all green");
