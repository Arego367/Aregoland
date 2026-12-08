// 3522ay — a chunked send no longer waits for ever on a send buffer that
// does not drain.
//
// On the test devices (24.10, P98) a 6 MB picture stood at „Angehalten bei
// 3,7 MB von 6 MB" ten minutes after it was sent: the sender waited for its
// data channel's buffer to fall below 16 kB, with no end to the wait, on a
// channel that stayed „open" but no longer took bytes. Nothing failed, so
// nothing was ever sent again.
//
// Measured on the real P2PManager (`awaitSendDrain`, used by every chunked
// send — file, moment, Kreis attachment, profile picture):
//   1. a buffer that does not go down for SEND_DRAIN_STALL_MS: the channel is
//      closed (its own close path builds the line anew) and the send fails
//      with `channel_stalled`;
//   2. a buffer that goes down slowly keeps the send waiting past that time,
//      and it goes on once the buffer is low;
//   3. a channel that closes or is replaced ends the wait without an error;
//   4. all four chunked sends use it — no wait of their own is left.
//
// Counter-check (tests/mutants/tests/send-drain-stall.smoke.mjs.patch): the
// stall limit taken out of `awaitSendDrain` → 1 waits for ever (red by its
// own time limit).
//
// Runs as:  npx tsx tests/send-drain-stall.smoke.mjs

import { readFileSync } from "node:fs";

globalThis.window = globalThis;
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { P2PManager, SEND_DRAIN_STALL_MS } = await import("../src/app/lib/p2p-manager.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// A clock that runs 200 ms per look, so 30 s pass in a few hundred checks.
const realNow = Date.now;
let clock = 1_800_000_000_000;
Date.now = () => (clock += 200);

/** The wait's outcome, or "hangs" after 5 real seconds. */
async function outcome(p) {
  const hang = new Promise((r) => setTimeout(() => r("hangs"), 5_000));
  return Promise.race([p.then(() => "drained", (e) => `failed:${e?.message}`), hang]);
}

const m = new P2PManager();
const ROOM = "aaaaaaaaaaaa:bbbbbbbbbbbb";

// ── 1. stuck: closed and failed ─────────────────────────────────────────────
{
  let closed = false;
  const ch = { readyState: "open", bufferedAmount: 900_000, close() { closed = true; } };
  const c = { roomId: ROOM, channel: ch };
  const start = clock;
  const r = await outcome(m.awaitSendDrain(c));
  ok(r === "failed:channel_stalled", `1 a buffer that never goes down fails the send (${r})`);
  ok(closed, "1 …and the channel is closed, so its close path builds the line anew");
  ok(clock - start >= SEND_DRAIN_STALL_MS, "1 …only after SEND_DRAIN_STALL_MS without movement");
}

// ── 2. slow but moving: waits, then goes on ─────────────────────────────────
{
  let closed = false;
  const ch = { readyState: "open", close() { closed = true; } };
  const begin = clock;
  // goes down by 1 kB per 0.5 s of clock: from 120 kB to below 16 kB takes ~52 s
  Object.defineProperty(ch, "bufferedAmount", { get: () => Math.max(0, 120_000 - Math.floor((clock - begin) / 500) * 1_000) });
  const c = { roomId: ROOM, channel: ch };
  const r = await outcome(m.awaitSendDrain(c));
  ok(r === "drained" && !closed, `2 a buffer that keeps going down is waited for, past the stall time (${r}, ${Math.round((clock - begin) / 1000)} s)`);
}

// ── 3. closed or replaced: the wait ends ────────────────────────────────────
{
  const ch = { readyState: "open", bufferedAmount: 900_000, close() {} };
  const c = { roomId: ROOM, channel: ch };
  const p = outcome(m.awaitSendDrain(c));
  setTimeout(() => { ch.readyState = "closed"; }, 20);
  ok((await p) === "drained", "3 a channel that closes ends the wait (the next send finds it closed)");
  const ch2 = { readyState: "open", bufferedAmount: 900_000, close() {} };
  const c2 = { roomId: ROOM, channel: ch2 };
  const p2 = outcome(m.awaitSendDrain(c2));
  setTimeout(() => { c2.channel = { readyState: "open", bufferedAmount: 0 }; }, 20);
  ok((await p2) === "drained", "3 …and so does one that was replaced (2912w)");
}

// ── 4. every chunked send waits the same way ────────────────────────────────
{
  // 4222g: a connected room is set waiting and renegotiated AT ONCE — the stuck
  // channel's own close event came 50 s later on #163.
  const ch = { readyState: "open", bufferedAmount: 900_000, close() {} };
  const c = { roomId: ROOM, channel: ch, status: "connected", destroyed: false };
  const seen = [];
  const m2 = new P2PManager();
  m2.setStatus = (conn, st) => { seen.push(`status:${st}`); conn.status = st; };
  m2.scheduleRenegotiate = () => seen.push("renegotiate");
  const r = await outcome(m2.awaitSendDrain(c));
  ok(r === "failed:channel_stalled" && seen.join() === "status:waiting,renegotiate", `5 the stalled room goes waiting and renegotiates at once (${seen.join()})`);
  const c2 = { roomId: ROOM, channel: { ...ch, close() {} }, status: "handshake", destroyed: false };
  seen.length = 0;
  await outcome(m2.awaitSendDrain(c2));
  ok(seen.length === 0, "5 …a room not 'connected' is left to its own path (nothing twice)");
}

{
  const src = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
  // 5984s: the streamed ways hand their line in as `line`, the file engine as `c`.
  const uses = (src.match(/await this\.awaitSendDrain\((c|line)\);/g) ?? []).length;
  ok(uses === 4, `4 the four chunked sends wait through awaitSendDrain (${uses})`);
  ok(!/bufferedAmount < 16_000\) resolve\(\)/.test(src), "4 no wait without an end is left");
}

Date.now = realNow;
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
process.exit(0);
