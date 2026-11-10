// 4454b — the live line's beat on the core (card 0 part `line`, start module), as the web uses it.
//
// The reconnect wait, the connect stagger, the renegotiate ladder with its
// notes and the inbox line's watch list run in `core/src/cards/app/line.rs`;
// `reconnect-plan.ts`, `connect-stagger.ts`, `renegotiate-ladder.ts` and
// `presence-watch-list.ts` are adapters through `src/app/lib/core/line-core.ts`.
// The core's own tests prove the rules against the web's vectors
// (vectors_line_beat.rs) and under attack (attack_line_beat.rs). This smoke
// holds what the web still NAMES equal to the core's numbers, and that the
// adapters really ask the core:
//
// HOLDS:
//   L1  the reconnect names (base, cap, stable) are the core's
//   L2  the stagger names (step, window) are the core's
//   L3  the renegotiate names (ladder, slow loop, ceiling, cleanup, late,
//       build fresh/hang) are the core's
//   L4  a plan walked through the adapter: 3 s, 6 s, 12 s … up to the cap,
//       a 10 s line starts over — the numbers come from the core
//   L5  the stagger plan through the adapter: doubles once, first at once,
//       the rest on the timer with the core's delays
//   L6  the ladder through the adapter never stops; its notes are the core's
//   L7  none of the four files computes a rule any more (no `2 **`, no
//       `Math.round`, no `new Set` in them)
//   M1  4454c: the shared signaling line's timer names (heartbeat, pong,
//       connect timeout, idle release) are the core's (`muxNames`)
//   M2  4454c: `signaling-mux.ts` keeps no backoff table, no jitter and no
//       refusal set of its own
//   D1  4454d: the resend spacing's names (throttle, ceiling) are the core's
//       (card 0 part `delivery`), and `resend-spacing.ts` / `sending-state.ts`
//       keep no record map and no fold of their own
//
// Runs as:  npx tsx tests/line-beat-core.smoke.mjs
// Mutant:   tests/mutants/tests/line-beat-core.smoke.mjs.patch — the web's
//           cap names 600 000 while the core keeps 300 000: L1 goes red.

import { readFileSync } from "node:fs";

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const plan = await import("../src/app/lib/reconnect-plan.ts");
const mux = await import("../src/app/lib/signaling-mux.ts");
const stagger = await import("../src/app/lib/connect-stagger.ts");
const ladder = await import("../src/app/lib/renegotiate-ladder.ts");
const { lineAsk } = await import("../src/app/lib/core/line-core.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const names = lineAsk({ q: "names" });

ok(same(names.reconnect, { baseMs: plan.WIEDERVERBINDEN_BASIS_MS, capMs: plan.WIEDERVERBINDEN_DECKEL_MS, stableMs: plan.WIEDERVERBINDEN_STABIL_MS }),
  `L1 the reconnect names are the core's (${JSON.stringify(names.reconnect)})`);
ok(same(names.stagger, { stepMs: stagger.CONNECT_STAGGER_STEP_MS, windowMs: stagger.CONNECT_STAGGER_WINDOW_MS }),
  `L2 the stagger names are the core's (${JSON.stringify(names.stagger)})`);
ok(same(names.renegotiate, {
  delaysMs: [...ladder.RENEGOTIATE_DELAYS_MS], idleRetryMs: ladder.RENEGOTIATE_IDLE_RETRY_MS, idleRetryMaxMs: ladder.RENEGOTIATE_IDLE_RETRY_MAX_MS,
  cleanupMs: ladder.RENEGOTIATE_CLEANUP_MS, lateMs: ladder.RENEGOTIATE_LATE_MS, buildFreshMs: ladder.RENEGOTIATE_BUILD_FRESH_MS, buildHangMs: ladder.RENEGOTIATE_BUILD_HANG_MS,
}), `L3 the renegotiate names are the core's (${JSON.stringify(names.renegotiate)})`);

{
  const p = plan.erzeugeWiederverbindePlan({ zufall: () => 1 });
  const waits = Array.from({ length: 9 }, () => p.nachAbbruch(5));
  ok(same(waits, [3000, 6000, 12000, 24000, 48000, 96000, 192000, 300000, 300000]), `L4 the warm-up to the cap (${waits.join(", ")})`);
  ok(p.nachAbbruch(plan.WIEDERVERBINDEN_STABIL_MS) === 3000 && p.stand().erfolgloseVersuche === 1, "L4 a line that stood starts over");
  const low = plan.erzeugeWiederverbindePlan({ zufall: () => 0 });
  ok(low.nachAbbruch(0) === 2250, "L4 the spread goes downwards only (3 s × 0.75)");
}

{
  const now = [];
  const set = [];
  stagger.staggerConnects(["a", "b", "a", "c"], (r) => now.push(r), { set: (fn, ms) => { set.push([fn, ms]); return set.length; }, clear() {} });
  ok(same(now, ["a"]), "L5 the first room at once");
  ok(same(set.map(([, ms]) => ms), [150, 300]), "L5 the rest on the timer, each room once");
  for (const [fn] of set) fn();
  ok(same(now, ["a", "b", "c"]), "L5 every room called");
  ok(same(stagger.preferRooms(["a", "b", "c", "b"], new Set(["c"])), ["c", "a", "b"]), "L5 the preferred room goes first");
}

{
  let l = ladder.renegotiateReset();
  const seen = [];
  for (let t = 0; t < 12; t++) {
    seen.push(ladder.renegotiateDelayMs(l));
    l = { attempts: l.attempts + 1, slow: l.slow };
    if (ladder.renegotiateNextStep(l) === "cleanup") l = ladder.renegotiateAfterCleanup(l);
  }
  ok(same(seen, [1000, 3000, 8000, 20000, 30000, 60000, 120000, 240000, 480000, 900000, 900000, 900000]), `L6 the ladder walks on to its ceiling (${seen.join(", ")})`);
  ok(ladder.renegotiateLateNote(124_000) === " late=124s (app asleep)" && ladder.renegotiateLateNote(NaN) === "", "L6 the late note");
  ok(ladder.renegotiatePauseNote({ lineOpen: true, peersInRoom: 0 }) === "other side left the room — its next join takes over", "L6 the pause note");
  ok(ladder.renegotiateRoomPauseNote({ roomJoined: false, rejection: "proof_required" }) === "room join refused (proof_required) — its next join takes over", "L6 the room pause note");
  ok(ladder.buildHangNote({ channelState: "connecting", pcState: "new", step: "Offer" }) === "pc new, channel connecting, at „Offer“", "L6 the hang note");
}

for (const f of ["reconnect-plan", "connect-stagger", "renegotiate-ladder", "presence-watch-list"]) {
  const src = readFileSync(new URL(`../src/app/lib/${f}.ts`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  ok(!/2 \*\*|Math\.(round|min|max)\(|new Set\(/.test(src), `L7 ${f}.ts computes no rule of its own`);
}

{
  const m = lineAsk({ q: "muxNames" });
  const t = mux.MUX_TIMER_NAMES;
  ok(m.heartbeatMs === t.HEARTBEAT_INTERVAL_MS && m.pongMs === t.PONG_TIMEOUT_MS && m.connectTimeoutMs === t.CONNECT_TIMEOUT_MS && m.idleReleaseMs === t.LINE_IDLE_RELEASE_MS,
    `M1 the mux's timer names are the core's (${JSON.stringify(m)})`);
  const src = readFileSync(new URL("../src/app/lib/signaling-mux.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  ok(!/_DELAYS_MS\s*=|jitteredDelay|TRANSIENT_REJECTIONS|SIGNING_STUCK_MS|Math\.random\(\)\s*\*/.test(src), "M2 signaling-mux.ts keeps no backoff table, jitter or refusal set");
}

{
  const spacing = await import("../src/app/lib/resend-spacing.ts");
  const { deliveryAsk } = await import("../src/app/lib/core/delivery-core.ts");
  const d = deliveryAsk({ q: "names" });
  ok(d.throttleMs === spacing.RESEND_THROTTLE_MS && d.spacingMaxMs === spacing.RESEND_SPACING_MAX_MS, `D1 the spacing names are the core's (${JSON.stringify(d)})`);
  const strip = (f) => readFileSync(new URL(`../src/app/lib/${f}.ts`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  ok(!/new (Map|Set)\(|2 \*\*/.test(strip("resend-spacing").replace("new Set<DoorSendListener>()", "")), "D1 resend-spacing.ts keeps no record map and no spacing rule");
  ok(!/tryingEnded|persons\.push|Math\.min/.test(strip("sending-state")), "D1 sending-state.ts folds nothing itself");
}

if (failed) {
  console.error(`\n${failed} hold(s) red`);
  process.exit(1);
}
console.log("\nall holds green");
