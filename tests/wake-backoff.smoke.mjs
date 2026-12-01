// The easing of wake-up calls to a target that does not wake up (cover 1924,
// reshaped in 1924i after the measurement 1924h).
//
// Before 1924 a sender knocked the same target flat every 20 s, for as long as
// there was something to send — also a phone that has been off for days. Now,
// after five flat minutes, every sent call starts a pause (1, 2, 4, then 5 min),
// counted from the LAST SENT call. The shape is held here, because each part of
// it protects something:
//
//   • The first five minutes are the old state unchanged: every 20 s. 448s pulled
//     the pace DOWN from 60 s because a briefly woken Android screen fell asleep
//     again before the line stood.
//   • No pause is longer than 5 min — at most 5 min more wait than before 1924.
//   • A pause counts from the last sent call: sparse traffic never waits.
//   • An occasion in a pause is caught up when it ends; a held message beats a
//     later house occasion, so it never loses its wake to the house quota (1924h a).
//   • Every sign of life resets at once; a sign of life without a line to us
//     (a house envelope) sends what a pause held back, right away (1924h b).
//   • The wake-back `deliver` (956) ignores pauses and takes no catch-up back.
//   • A call the server did not take counts for nothing (876v).
//   • The delivery probe sees where a series stood and when it ended.
//
// Counter-checks (each turns this red):
//   push-wakeup.ts `WAKE_FIRST_WINDOW_MS = 5 * 60_000` → `60_000`
//     -> '1b the first five minutes knock every 20 s, as before 1924'
//   `WAKE_MAX_PAUSE_MS = 5 * 60_000` → `60 * 60_000`
//     -> '4b no occasion waits longer than 5 min for its wake'
//   in holdKind `if (kind !== 'space' || !series.heldKind)` → `if (true)`
//     -> '3b a held message beats a later house occasion …'
//   the `if (kind !== 'deliver') {` around the pause check → `if (true) {`
//     -> '6a the wake-back deliver goes out in a pause'
//   `if (opts?.wakeHeld) s.catchUpFire?.();` removed
//     -> '3e a sign of life without a line sends what was held, at once'
//   delivery-diag.ts wakeSeriesText `s.sinceFirstMs < WAKE_FIRST_WINDOW_MS ?` → `true ?`
//     -> '8d a series a day old is not "in the first five minutes"'
//   the 3630d `else if` branch after `if (resp.status !== 429) unsend();` removed
//     -> '7e … and comes back as the catch-up once the minute is free'
//
//   5523ad: the `else if (kind !== 'deliver' && !CHAT_WAKE_KINDS.has(kind))` catch-up removed
//     -> '9c … and knocks once as the catch-up when the rhythm opens'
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
// Every wake call ends in `noteWakeupSend`, which dispatches this event — the
// end of the async send (signing, fetch) the fake clock must not run past.
let wakeNotes = 0;
globalThis.dispatchEvent = (e) => { if (e?.type === "aregoland-wakeup-sent") wakeNotes++; return true; };
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const W = await import("../src/app/lib/signal/push-wakeup.ts");
const {
  sendWakeup, clearMessageWakeupThrottle, resetWakeSeriesForTests, wakeSeriesOf, onWakeSeriesEnd,
  MESSAGE_WAKEUP_THROTTLE_MS, WAKE_FIRST_WINDOW_MS, WAKE_MAX_PAUSE_MS, wakePause,
  resetSpaceWakeBudgetForTests,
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
// Waits on the send's end, not a fixed 15 ms: under gate load the clock lost (2585).
async function wakeDone(before) {
  const bis = performance.now() + 10_000;
  while (wakeNotes === before && performance.now() < bis) await new Promise((r) => realSetTimeout(r, 10));
}
/** Move the clock to `to`, firing every timer due on the way, in order. */
async function advanceTo(to) {
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers[0];
    if (!next || next.at > to) break;
    timers.shift();
    NOW = next.at;
    const before = wakeNotes;
    next.fn();
    await wakeDone(before);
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
function reset() { resetWakeSeriesForTests(); resetSpaceWakeBudgetForTests(); timers = []; sent.length = 0; status = 200; }
/** Knock `target` every 20 s through the first five minutes (last call at 4:40). */
async function dense(target, T0) {
  for (let t = 0; t < 5 * MIN; t += 20 * S) { await advanceTo(T0 + t); await wake(target); }
}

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

// ── 2. After five minutes: a pause, counted from the last sent call ────────
{
  reset();
  const T0 = NOW;
  await dense("b", T0);
  await advanceTo(T0 + 5 * MIN);
  ok(await wake("b") === "pausiert", "2a right after five dense minutes an occasion falls into the first pause");
  await advanceTo(T0 + 4 * MIN + 40 * S + wakePause(1) - 1);
  ok(sent.length === 15, "2b nothing goes out during the pause");

  reset();
  const T1 = NOW;
  await wake("b2");
  await advanceTo(T1 + 1 * H);
  ok(await wake("b2") === "200", "2c sparse traffic never waits: an occasion after the pause has passed goes out at once");
  await advanceTo(T1 + 2 * H);
  ok(await wake("b2") === "200", "2d … hour after hour");
}

// ── 3. The catch-up ─────────────────────────────────────────────────────────
{
  reset();
  const T0 = NOW;
  await dense("c", T0);
  await advanceTo(T0 + 5 * MIN);
  await wake("c");
  await advanceTo(T0 + 5 * MIN + 10 * S);
  await wake("c", "file");
  const due = T0 + 4 * MIN + 40 * S + wakePause(1);
  await advanceTo(due + 1);
  const late = sent.filter((x) => x.at >= T0 + 5 * MIN);
  ok(late.length === 1 && late[0].at === due && late[0].kind === "file",
    "3a two occasions in one pause make ONE catch-up when it ends, carrying the last kind");

  // 1924h (a): message 5:10, house 5:20, house quota full when the pause ends.
  reset();
  const T1 = NOW;
  await dense("c2", T1);
  await advanceTo(T1 + 5 * MIN + 10 * S);
  await wake("c2", "message");
  await advanceTo(T1 + 5 * MIN + 20 * S);
  await wake("c2", "space");
  await advanceTo(T1 + 5 * MIN + 30 * S);
  await wake("x1", "space");
  await wake("x2", "space");
  await advanceTo(T1 + 4 * MIN + 40 * S + wakePause(1) + 1);
  const c2 = sent.filter((x) => x.target === "c2" && x.at > T1 + 5 * MIN);
  ok(c2.length === 1 && c2[0].kind === "message",
    `3b a held message beats a later house occasion: its wake goes out although the house quota is full (${c2.map((x) => x.kind).join() || "nothing"})`);

  reset();
  const T2 = NOW;
  await dense("c3", T2);
  await advanceTo(T2 + 5 * MIN);
  await wake("c3", "space");
  await wake("c3", "message");
  ok(wakeSeriesOf("c3") && (await wake("c3", "space")) === "pausiert", "3c precondition: held");
  await advanceTo(T2 + 4 * MIN + 40 * S + wakePause(1));
  ok(sent.at(-1)?.target === "c3" && sent.at(-1)?.kind === "message", "3c … a later house occasion does not overwrite the held message");

  reset();
  const T3 = NOW;
  await dense("c4", T3);
  await advanceTo(T3 + 5 * MIN);
  await wake("c4");
  clearMessageWakeupThrottle("c4");
  await advanceTo(T3 + 2 * H);
  ok(sent.length === 15, "3d a sign of life with a line takes a pending catch-up back (the flush delivers)");

  reset();
  const T4 = NOW;
  await dense("c5", T4);
  await advanceTo(T4 + 5 * MIN);
  await wake("c5");
  const before = wakeNotes;
  clearMessageWakeupThrottle("c5", { wakeHeld: true });
  await wakeDone(before);
  ok(sent.length === 16 && sent.at(-1).at === T4 + 5 * MIN, "3e a sign of life without a line sends what was held, at once");
}

// ── 4. The curve over a day to a device that never wakes ────────────────────
{
  reset();
  const T0 = NOW;
  const occasions = [];
  for (let t = 0; t <= 24 * H; t += 20 * S) {
    await advanceTo(T0 + t);
    occasions.push(NOW);
    await wake("d");
  }
  await advanceTo(NOW + WAKE_MAX_PAUSE_MS + 1);
  const out = sent.filter((x) => x.target === "d").map((x) => x.at);
  ok(out.length > 250 && out.length < 320, `4a a day of occasions every 20 s to a dead device: ${out.length} calls instead of ${24 * 180 + 1}`);
  let worst = 0;
  for (const o of occasions) { const next = out.find((x) => x >= o); worst = Math.max(worst, next - o); }
  ok(worst <= 5 * MIN, `4b no occasion waits longer than 5 min for its wake (worst ${worst / S} s)`);
  const pauses = [1, 2, 3, 4, 5, 6].map(wakePause);
  ok(pauses.join() === [1, 2, 4, 5, 5, 5].map((m) => m * MIN).join(), "4c pauses double from 1 min and stop at 5 min");
  console.log(`   (first calls, min: ${out.slice(0, 22).map((x) => ((x - T0) / MIN).toFixed(2)).join(" ")})`);
}

// ── 5. Every sign of life resets at once ────────────────────────────────────
{
  reset();
  const ends = [];
  onWakeSeriesEnd((id, s) => ends.push({ id, ...s }));
  const T0 = NOW;
  for (let t = 0; t <= 3 * H; t += 20 * S) { await advanceTo(T0 + t); await wake("e"); }
  const before = sent.length;
  ok(wakeSeriesOf("e")?.pauseNo > 3, "5a precondition: deep in the curve");
  clearMessageWakeupThrottle("e");
  ok(ends.length === 1 && ends[0].id === "e" && ends[0].sent === before && ends[0].held > 0 && ends[0].sinceFirstMs >= 3 * H,
    "5b the end of the series is reported with its counters and times");
  ok(await wake("e") === "200", "5c the first occasion after a sign of life knocks at once");
  await advanceTo(NOW + 20 * S);
  ok(await wake("e") === "200", "5d … and the old 20 s pace holds again");
  clearMessageWakeupThrottle("never-woken");
  ok(ends.length === 1, "5e a sign of life without a series reports nothing");
  onWakeSeriesEnd(null);
}

// ── 6. The wake-back ignores the pause ──────────────────────────────────────
{
  reset();
  const T0 = NOW;
  await dense("f", T0);
  await advanceTo(T0 + 5 * MIN);
  ok(await wake("f", "deliver") === "200", "6a the wake-back deliver goes out in a pause");
  ok(await wake("f", "deliver") === "gedrosselt", "6b … but still keeps the 20 s pace");
  await advanceTo(T0 + 5 * MIN + 10 * S);
  await wake("f", "message");
  await advanceTo(T0 + 4 * MIN + 40 * S + wakePause(1) + 1);
  ok(sent.at(-1)?.kind === "message" && sent.at(-1).at === T0 + 4 * MIN + 40 * S + wakePause(1),
    "6c a deliver takes no held message's catch-up back");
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

// ── 7d. A 429 holds the occasion until the sender minute is free (3630d) ─────
{
  reset();
  // #124 (22.10.): the second group file 20 s after the first ran into the
  // server's 5/min per sender; that target got no wake for it at all.
  await wake("r");
  await advanceTo(NOW + 20 * S);
  status = 429;
  await wake("r", "file");
  ok(wakeSeriesOf("r")?.sent === 1, "7d a call refused with 429 is not counted as sent");
  status = 200;
  const before = sent.length;
  await advanceTo(NOW + W.WAKE_RATE_LIMIT_RETRY_MS);
  const back = sent.slice(before).filter((x) => x.target === "r");
  ok(back.length === 1 && back[0].kind === "file", "7e … and comes back as the catch-up once the minute is free");
}

// ── 8. The probe line ───────────────────────────────────────────────────────
{
  reset();
  const { wakeSeriesText, wakeResultText } = await import("../src/app/lib/delivery-diag.ts");
  const T0 = NOW;
  await dense("h", T0);
  await advanceTo(T0 + 5 * MIN);
  await wake("h");
  const text = wakeSeriesText(wakeSeriesOf("h"));
  ok(/15 Weckrufe gesendet · 1 in Pausen zurückgehalten · .* · in Pause 1/.test(text), `8a the probe says where the series stands: "${text}"`);
  ok(!/device|ziel|\bh\b/i.test(text), "8b only counters and times — no identifier");
  ok(wakeResultText("pausiert").includes("Pause im Nachlassen"), "8c a held call reads as a pause, not as an error");
  // 4965c: one call, then no occasion for a day — the series is past its first five minutes.
  const late = wakeSeriesText({ sent: 1, held: 0, sinceFirstMs: 31 * 60 * MIN, pauseNo: 0, inPause: false });
  ok(/nach den ersten fünf Minuten/.test(late) && !/in den ersten fünf Minuten/.test(late), `8d a series a day old is not "in the first five minutes": "${late}"`);
  const early = wakeSeriesText({ sent: 1, held: 0, sinceFirstMs: 2 * MIN, pauseNo: 0, inPause: false });
  ok(/in den ersten fünf Minuten/.test(early), `8e two minutes in still reads as the first five minutes: "${early}"`);
}

// ── 9. 5523ad: a house occasion in the 20-s rhythm is caught up, not swallowed
{
  // P203 on dev: a member's „Krank" was parked („keine Leitung"), its wake-up
  // fell into the rhythm of an earlier one that had not brought the line up,
  // and nothing knocked again — the founder never got it while both were online.
  reset();
  const T0 = NOW;
  ok(await wake("h", "space") === "200", "9a the first house occasion knocks");
  await advanceTo(T0 + 5 * S);
  ok(await wake("h", "space") === "gedrosselt", "9b a second one 5 s later falls into the rhythm");
  await advanceTo(T0 + 20 * S);
  const out = sent.filter((x) => x.target === "h");
  ok(out.length === 2 && out[1].at === T0 + 20 * S && out[1].kind === "space",
    "9c … and knocks once as the catch-up when the rhythm opens (no line came meanwhile)");

  reset();
  const T1 = NOW;
  await wake("h2", "space");
  await advanceTo(T1 + 5 * S);
  await wake("h2", "space");
  clearMessageWakeupThrottle("h2"); // the line to it came up
  await advanceTo(T1 + 30 * S);
  ok(sent.filter((x) => x.target === "h2").length === 1, "9d a line that came up in between takes the catch-up away");

  reset();
  const T2 = NOW;
  await wake("h3", "deliver");
  await advanceTo(T2 + 5 * S);
  await wake("h3", "deliver");
  await advanceTo(T2 + 30 * S);
  ok(sent.filter((x) => x.target === "h3").length === 1, "9e the wake-back deliver still takes no catch-up (956)");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
process.exit(0);
