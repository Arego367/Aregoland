// The easing of wake-up calls to a target that does not wake up (cover 1924).
//
// Before 1924 a sender knocked the same target flat every 20 s, for as long as
// there was something to send — also a phone that has been off for days. Now it
// knocks in WINDOWS (the old 20 s pace inside), with pauses that double up to an
// hour. The shape is held here, because each part of it protects something:
//
//   • The FIRST window is the old state unchanged: every 20 s for 5 minutes.
//     448s pulled the pace DOWN from 60 s because a briefly woken Android screen
//     fell asleep again before the line stood; that case lies wholly inside it.
//   • After the first window: pause, window, longer pause … capped at one hour —
//     a dead device is knocked three times an hour, not 180 times.
//   • Every sign of life (`clearMessageWakeupThrottle`) resets to window 1 at once.
//   • An occasion that falls into a pause is not lost: one catch-up knocks at the
//     start of the next window, and a sign of life takes it back.
//   • The wake-back `deliver` (956) ignores the pause (it has its own cap).
//   • A call the server did not take counts for nothing (876v).
//   • The delivery probe sees where a series stood and when it ended.
//
// Counter-checks (each turns this red):
//   push-wakeup.ts `WAKE_FIRST_WINDOW_MS = 5 * 60_000` → `60_000`
//     -> '1b the first five minutes knock every 20 s, as before 1924'
//   `Math.min(WAKE_MAX_PAUSE_MS, …)` → just the product
//     -> '4b no pause is longer than one hour'
//   the `kind !== 'deliver' &&` in sendWakeup removed
//     -> '6a the wake-back deliver goes out in a pause'
//   `scheduleCatchUp(…)` call in sendWakeup commented out
//     -> '3a an occasion in a pause is caught up at the start of the next window'
//
// Runs as:  npx tsx tests/wake-backoff.smoke.mjs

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
const {
  sendWakeup, clearMessageWakeupThrottle, resetWakeSeriesForTests, wakeSeriesOf, onWakeSeriesEnd,
  MESSAGE_WAKEUP_THROTTLE_MS, WAKE_FIRST_WINDOW_MS, WAKE_WINDOW_MS, WAKE_MAX_PAUSE_MS, wakePauseAfter,
} = W;

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── A clock and timers this test drives ─────────────────────────────────────
const realSetTimeout = globalThis.setTimeout;
let NOW = 1_800_000_000_000;
Date.now = () => NOW;
let timers = [];
let timerNo = 0;
globalThis.setTimeout = (fn, ms) => { const id = { no: ++timerNo }; timers.push({ id, at: NOW + (ms ?? 0), fn }); return id; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
const settle = () => new Promise((r) => realSetTimeout(r, 15));
/** Move the clock to `to`, firing every timer due on the way, in order. */
async function advanceTo(to) {
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers[0];
    if (!next || next.at > to) break;
    timers.shift();
    NOW = next.at;
    next.fn();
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
const wake = (target, kind = "message") => sendWakeup(ME, key, target, jwk, kind);

const S = 1000, MIN = 60 * S, H = 60 * MIN;
function reset() { resetWakeSeriesForTests(); timers = []; sent.length = 0; status = 200; }

// ── 1. The first window is the state before 1924 ────────────────────────────
{
  reset();
  const T0 = NOW;
  const results = [];
  // Held as a literal on purpose: the protection of 448s is „five minutes flat",
  // and a test reading the constant would follow it down without noticing.
  const FIRST = 5 * MIN;
  ok(WAKE_FIRST_WINDOW_MS >= FIRST, "1 the first window is at least five minutes");
  for (let t = 0; t < FIRST; t += 10 * S) {
    await advanceTo(T0 + t);
    results.push(await wake("a"));
  }
  const out = sent.filter((x) => x.target === "a");
  ok(results.filter((r) => r === "gedrosselt").length === results.length / 2, "1a inside the window the 20 s pace holds (every second attempt at 10 s is throttled)");
  ok(out.length === FIRST / MESSAGE_WAKEUP_THROTTLE_MS && out.every((x, i) => i === 0 || x.at - out[i - 1].at === 20 * S),
    "1b the first five minutes knock every 20 s, as before 1924");
  ok(!results.includes("pausiert"), "1c nothing inside the first window is held back");
}

// ── 2. After the first window: pause, then the next window ──────────────────
{
  reset();
  const T0 = NOW;
  await wake("b");
  await advanceTo(T0 + WAKE_FIRST_WINDOW_MS + 5 * S);
  ok(await wake("b") === "pausiert", "2a an occasion right after the first window falls into the pause");
  await advanceTo(T0 + WAKE_FIRST_WINDOW_MS + wakePauseAfter(1) - 1);
  ok(sent.length === 1, "2b nothing goes out during the pause");
}

// ── 3. The catch-up ─────────────────────────────────────────────────────────
{
  reset();
  const T0 = NOW;
  await wake("c");
  await advanceTo(T0 + WAKE_FIRST_WINDOW_MS + 10 * S);
  await wake("c");
  await advanceTo(T0 + WAKE_FIRST_WINDOW_MS + 20 * S);
  await wake("c", "file");
  const due = T0 + WAKE_FIRST_WINDOW_MS + wakePauseAfter(1);
  await advanceTo(due + 1);
  const late = sent.filter((x) => x.at > T0);
  ok(late.length === 1 && late[0].at === due, "3a an occasion in a pause is caught up at the start of the next window");
  ok(late[0]?.kind === "file", "3b two occasions in one pause make one catch-up, carrying the last kind");
  ok(wakeSeriesOf("c")?.windowNo === 2, "3c the catch-up opened window 2");

  reset();
  const T1 = NOW;
  await wake("c2");
  await advanceTo(T1 + WAKE_FIRST_WINDOW_MS + 10 * S);
  await wake("c2");
  clearMessageWakeupThrottle("c2");
  await advanceTo(T1 + 2 * H);
  ok(sent.length === 1, "3d a sign of life takes a pending catch-up back");
}

// ── 4. The curve over a day to a device that never wakes ────────────────────
{
  reset();
  const T0 = NOW;
  for (let t = 0; t <= 24 * H; t += 20 * S) {
    await advanceTo(T0 + t);
    await wake("d");
  }
  const out = sent.filter((x) => x.target === "d").map((x) => x.at - T0);
  const gaps = out.slice(1).map((x, i) => x - out[i]);
  ok(out.length < 150, `4a a day of occasions to a dead device: ${out.length} calls instead of ${24 * 180 + 1}`);
  ok(Math.max(...gaps) <= WAKE_WINDOW_MS + WAKE_MAX_PAUSE_MS, `4b no pause is longer than one hour — silence at most one window plus the pause (longest silence ${Math.max(...gaps) / S} s)`);
  const lastHours = out.filter((x) => x >= 20 * H && x < 24 * H).length;
  ok(lastHours === 4 * (WAKE_WINDOW_MS / MESSAGE_WAKEUP_THROTTLE_MS), `4c at the cap: one window of ${WAKE_WINDOW_MS / MESSAGE_WAKEUP_THROTTLE_MS} calls per hour (${lastHours} in 4 h)`);
  const pauses = [1, 2, 3, 4, 5, 6, 7, 8].map(wakePauseAfter);
  ok(pauses.join() === [1, 2, 4, 8, 16, 32, 60, 60].map((m) => m * MIN).join(), "4d pauses double from 1 min and stop at 60 min");
  console.log(`   (first calls, min: ${out.slice(0, 25).map((x) => (x / MIN).toFixed(2)).join(" ")})`);
}

// ── 5. Every sign of life resets to window 1 at once ────────────────────────
{
  reset();
  const ends = [];
  onWakeSeriesEnd((id, s) => ends.push({ id, ...s }));
  const T0 = NOW;
  for (let t = 0; t <= 3 * H; t += 20 * S) { await advanceTo(T0 + t); await wake("e"); }
  const before = sent.length;
  ok(await wake("e") !== "200" && wakeSeriesOf("e")?.windowNo > 3, "5a precondition: deep in the curve");
  clearMessageWakeupThrottle("e");
  ok(ends.length === 1 && ends[0].id === "e" && ends[0].sent === before && ends[0].held > 0 && ends[0].sinceFirstMs >= 3 * H,
    "5b the end of the series is reported with its counters and times");
  ok(await wake("e") === "200", "5c the first occasion after a sign of life knocks at once");
  await advanceTo(NOW + 20 * S);
  ok(await wake("e") === "200", "5d … and the old 20 s pace holds again (window 1)");
  clearMessageWakeupThrottle("never-woken");
  ok(ends.length === 1, "5e a sign of life without a series reports nothing");
  onWakeSeriesEnd(null);
}

// ── 6. The wake-back ignores the pause ──────────────────────────────────────
{
  reset();
  const T0 = NOW;
  await wake("f");
  await advanceTo(T0 + WAKE_FIRST_WINDOW_MS + 5 * S);
  ok(await wake("f", "deliver") === "200", "6a the wake-back deliver goes out in a pause");
  ok(await wake("f", "deliver") === "gedrosselt", "6b … but still keeps the 20 s pace");
}

// ── 7. A refused call counts for nothing ────────────────────────────────────
{
  reset();
  status = 403;
  await wake("g");
  ok(wakeSeriesOf("g") === null, "7a a first call the server refused starts no series");
  status = 200;
  await wake("g");
  status = 403;
  await advanceTo(NOW + 20 * S);
  await wake("g");
  ok(wakeSeriesOf("g")?.sent === 1, "7b a later refused call is not counted in the series");
  status = 200;
  ok(await wake("g") === "200", "7c … and does not use up the 20 s slot");
}

// ── 8. The probe line ───────────────────────────────────────────────────────
{
  reset();
  const { wakeSeriesText, wakeResultText } = await import("../src/app/lib/delivery-diag.ts");
  const T0 = NOW;
  await wake("h");
  await advanceTo(T0 + WAKE_FIRST_WINDOW_MS + 5 * S);
  await wake("h");
  const text = wakeSeriesText(wakeSeriesOf("h"));
  ok(/1 Weckrufe gesendet · 1 in Pausen zurückgehalten · .* · in der Pause nach Fenster 1/.test(text), `8a the probe says where the series stands: "${text}"`);
  ok(!text.includes("h") || !/device|ziel/i.test(text), "8b only counters and times — no identifier");
  ok(wakeResultText("pausiert").includes("Pause im Nachlassen"), "8c a held call reads as a pause, not as an error");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
process.exit(0);
