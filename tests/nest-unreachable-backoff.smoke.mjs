// Smoke: an unreachable Nest is held back with a growing wait (3361).
//
// Diagnose #17 (Windows) showed bursts of „Failed to fetch" against a LAN Nest
// that was off: every `nestFetch` (`src/app/lib/nest/nest-auth.ts`) ran the
// health call, the request and one more try, and the sync bridge fired such
// calls on its heal tick, on focus/visibility/online and after every change.
// Now a call that reaches nothing puts the Nest into an „unreachable" state;
// until its wait is over a call fails at once with `NestUnreachableError` and
// sends nothing. Checked, with only `fetch` and the clock as stand-ins:
//
//   1. Nest gone: the first call goes out as health + ONE request (no
//      keep-alive retry once health reached nothing), then is refused locally.
//   2. Calls during the wait send nothing; after the wait one try goes, fails,
//      and the wait doubles (30 s → 60 s); it never grows past 15 min.
//   3. `force` (the Nest card opening) asks even during the wait.
//   4. Any answer (here a 500) ends the state; the next call goes normally.
//   5. `online` ends every wait at once.
//   6. One diag line when the Nest goes down, one when it comes back — not one
//      per refused call.
//   7. Anchor: a caller who aborts its own call does not mark the Nest down.
//
// Run:  npx tsx tests/nest-unreachable-backoff.smoke.mjs

let failed = 0;
const ok = (cond, label, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

// ── Browser globals ──────────────────────────────────────────────────────────
const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
  key: (i) => Object.keys(store)[i] ?? null,
  get length() { return Object.keys(store).length; },
};
const listeners = {};
globalThis.window = {
  crypto: globalThis.crypto, // 5130: the core draws the envelope nonce through window.crypto
  addEventListener(t, f) { (listeners[t] ??= []).push(f); },
  removeEventListener() {},
  dispatchEvent: () => true,
};
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "en", onLine: true }, configurable: true });

// ── The clock ────────────────────────────────────────────────────────────────
let now = Date.UTC(2026, 9, 17, 12, 0, 0);
Date.now = () => now;
const advance = (ms) => { now += ms; };

// ── The Nest(s), behind `fetch` ─────────────────────────────────────────────
/** origin → "down" | "up" | "500" */
const state = new Map();
const calls = [];
// 5130: every request goes sealed — the stand-in sits behind the Nest's door.
const { sealedDoor } = await import("../scripts/native-shared/vectors/nest-sealed-door.ts");
globalThis.fetch = sealedDoor(() => TOKEN, async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  calls.push(`${url.origin}${url.pathname}`);
  if (init.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
  const s = state.get(url.origin) ?? "down";
  if (s === "down") throw new TypeError("Failed to fetch");
  if (url.pathname === "/nest/health") return new Response('{"ok":true,"sig":1}', { status: 200 });
  if (s === "500") return new Response("oops", { status: 500 });
  return new Response("{}", { status: 200 });
});

const { nestFetch, nestUnreachable, NestUnreachableError } = await import("../src/app/lib/nest/nest-auth.ts");
const { setProbeEnabled, getProbeText } = await import("../src/app/lib/diagnostics.ts");
setProbeEnabled("sync", true);
const diagLines = (what) => getProbeText("sync", "sync").split("\n").filter((l) => l.includes(what)).length;

const TOKEN = "t".repeat(64);
const A = "http://192.168.1.20:9555";
const B = "http://192.168.1.21:9555";
const call = async (origin, opts) => {
  const before = calls.length;
  try {
    const res = await nestFetch(`${origin}/nest/sync/pull?since=0`, {}, TOKEN, opts);
    return { kind: "res", status: res.status, sent: calls.length - before };
  } catch (err) {
    return { kind: err instanceof NestUnreachableError ? "held" : "neterr", sent: calls.length - before };
  }
};

// ── 1. Gone: health + one request, then held back ───────────────────────────
{
  const r1 = await call(A);
  ok(r1.kind === "neterr", "1 first call to a gone Nest fails with the network error", r1.kind);
  ok(r1.sent === 2, "1 it sent health + ONE request (no keep-alive retry after a dead health)", `${r1.sent}`);
  ok(nestUnreachable(`${A}/x`), "1 the Nest is now marked unreachable");
  const r2 = await call(A);
  ok(r2.kind === "held" && r2.sent === 0, "1 the next call is refused locally, nothing sent", JSON.stringify(r2));
  ok(!nestUnreachable(`${B}/x`), "1 another Nest is not affected");
}

// ── 2. The wait grows ───────────────────────────────────────────────────────
{
  for (let i = 0; i < 5; i++) await call(A);
  advance(29_000);
  ok((await call(A)).sent === 0, "2 at 29 s still held back");
  advance(2_000);
  const r = await call(A);
  ok(r.kind === "neterr" && r.sent > 0, "2 after 30 s one try goes out again", JSON.stringify(r));
  advance(59_000);
  ok((await call(A)).sent === 0, "2 the wait doubled: at 59 s after the second failure still held");
  advance(2_000);
  ok((await call(A)).sent > 0, "2 after 60 s the next try goes");
  // Many more failures: the wait stops at 15 min.
  for (let i = 0; i < 12; i++) { advance(16 * 60_000); await call(A); }
  advance(15 * 60_000 - 1_000);
  ok((await call(A)).sent === 0, "2 capped: still held 1 s before 15 min");
  advance(2_000);
  ok((await call(A)).sent > 0, "2 capped: tries again after 15 min, not later");
}

// ── 3. force asks anyway ────────────────────────────────────────────────────
{
  ok(nestUnreachable(`${A}/x`), "3 precondition: A is held");
  const r = await call(A, { force: true });
  ok(r.sent > 0, "3 force (the person opened the card) asks even while held", JSON.stringify(r));
}

// ── 4. Any answer ends the state ────────────────────────────────────────────
{
  const downBefore = diagLines("nest unreachable");
  ok(downBefore === 1, '6 exactly one "unreachable" diag line for the whole outage', `${downBefore}`);
  state.set(A, "500");
  const r = await call(A, { force: true });
  ok(r.kind === "res" && r.status === 500, "4 the Nest answers 500 — that is an answer", JSON.stringify(r));
  ok(!nestUnreachable(`${A}/x`), "4 the state ended");
  state.set(A, "up");
  const r2 = await call(A);
  ok(r2.kind === "res" && r2.status === 200, "4 the next call goes normally");
  ok(diagLines("nest reachable") === 1, '6 one "reachable" line when it came back', `${diagLines("nest reachable")}`);
  // 3396: the recording names the Nest by number, never its home address.
  const sync = getProbeText("sync", "sync");
  ok(!sync.includes("192.168.1.") && /nest (un)?reachable.*host=nest#1\b/.test(sync), "8 the diag line says nest#1, not the host", sync.slice(-400));
}

// ── 5. online ends every wait ───────────────────────────────────────────────
{
  await call(B);
  ok(nestUnreachable(`${B}/x`), "5 precondition: B is held");
  for (const f of listeners.online ?? []) f();
  ok(!nestUnreachable(`${B}/x`), "5 going online ends the wait");
  ok((await call(B)).sent > 0, "5 the next call asks the Nest again");
}

// ── 7. A cancelled call is not „unreachable" ─────────────────────────────────
{
  const C = "http://192.168.1.22:9555";
  state.set(C, "up");
  const ac = new AbortController();
  ac.abort();
  try { await nestFetch(`${C}/nest/settings`, { signal: ac.signal }, TOKEN); } catch { /* expected */ }
  ok(!nestUnreachable(`${C}/x`), "7 a call its caller aborted does not mark the Nest down");
}

console.log(failed ? `\n${failed} FAILED` : "\nall green");
process.exit(failed ? 1 : 0);
