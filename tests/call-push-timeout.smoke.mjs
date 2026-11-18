// 3803 — a ring push the network swallows ends after its limit and says so
// (push-wakeup.ts `sendCallPush`).
//
// The iPhone's call scenarios went red 24.10. with „kein Anruf-Push an den
// Server gegangen (20 s gewartet)" while its HTTP hung: the POST had no limit,
// stayed open, and the Push-Sonde never heard of it.
//
// HOLDS (the real sendCallPush with a real P-256 key; fetch and the timeout faked):
//   T1  the POST carries an abort signal with CALL_PUSH_FETCH_TIMEOUT_MS
//   T2  a POST that never answers ends at that limit → the Sonde notes
//       CALL_PUSH_NO_ANSWER for kind 'call'
//   T3  a plain network failure still notes 'Netzfehler'
//   T4  an answered POST notes its status
//   T5  (5028) a thrown ring is sent once more; a second throw notes
//       'Netzfehler' once, a timeout is never sent again
//   T6  (5028) a thrown ring whose second try is answered notes only „200"
//
// Runs as:  npx tsx tests/call-push-timeout.smoke.mjs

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
  if (mode === "flaky") { mode = "answer"; reject(new TypeError("Load failed")); return; }
  if (mode === "answer") { resolve({ ok: true, status: 200, json: async () => ({}) }); return; }
  init?.signal?.addEventListener("abort", () => reject(init.signal.reason));
});

const notes = [];
const { sendCallPush, CALL_PUSH_FETCH_TIMEOUT_MS, CALL_PUSH_NETWORK_ERROR, CALL_PUSH_NO_ANSWER, WAKEUP_SENT_EVENT } =
  await import("../src/app/lib/signal/push-wakeup.ts");
window.addEventListener(WAKEUP_SENT_EVENT, (e) => notes.push(e.detail));

const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
const ring = () => sendCallPush("dev-a", { privateKeyJwk }, "dev-b", "room-1", publicKeyJwk, "audio");

// ── T1 + T2 ─────────────────────────────────────────────────────────────────
mode = "hang";
const done = await Promise.race([ring().then(() => true), new Promise((r) => setTimeout(() => r(false), 2_000))]);
ok(seen.length === 1 && seen[0].url.endsWith("/push/call") && seen[0].signal instanceof AbortSignal,
  "T1 the ring POST carries an abort signal");
ok(limits.includes(CALL_PUSH_FETCH_TIMEOUT_MS) && CALL_PUSH_FETCH_TIMEOUT_MS < 20_000,
  `T1 its limit is CALL_PUSH_FETCH_TIMEOUT_MS, under the scenario's 20 s (${limits.join(",")})`);
ok(done, "T2 a POST that never answers ends");
ok(notes.at(-1)?.kind === "call" && notes.at(-1)?.result === CALL_PUSH_NO_ANSWER,
  `T2 the Sonde notes „${CALL_PUSH_NO_ANSWER}" (${JSON.stringify(notes.at(-1))})`);

// ── T3 + T5 ─────────────────────────────────────────────────────────────────
ok(seen.length === 1, `T5 a ring that ran into its limit is not sent again (${seen.length} POSTs)`);
mode = "network";
let before = seen.length, notesBefore = notes.length;
await ring();
ok(seen.length - before === 2, `T5 a thrown ring is sent exactly once more (${seen.length - before} POSTs)`);
ok(notes.length - notesBefore === 1, `T5 the Sonde hears one result for the ring (${notes.length - notesBefore})`);
ok(notes.at(-1)?.result === "Netzfehler" && CALL_PUSH_NETWORK_ERROR === "Netzfehler",
  `T3 a network failure stays 'Netzfehler' = CALL_PUSH_NETWORK_ERROR, the scenario's probe trigger (4279) (${notes.at(-1)?.result})`);

// ── T4 ──────────────────────────────────────────────────────────────────────
mode = "answer";
await ring();
ok(notes.at(-1)?.result === "200", `T4 an answered ring notes its status (${notes.at(-1)?.result})`);

// ── T6 ──────────────────────────────────────────────────────────────────────
mode = "flaky";
before = seen.length; notesBefore = notes.length;
await ring();
ok(seen.length - before === 2 && notes.length - notesBefore === 1 && notes.at(-1)?.result === "200",
  `T6 a dropped first try answered on the second notes only „200" (${seen.length - before} POSTs, ${JSON.stringify(notes.slice(notesBefore))})`);

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
