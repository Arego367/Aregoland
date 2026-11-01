// 4126: a waiting entry the flush skipped as sent too recently is looked at
// again when its spacing ends.
//
// THE FINDING: 30.10 kind sent three test pictures right after its page start;
// the file door marks a file sent the moment it parks it, so the flush on the
// line that came up seconds later skipped all three (15 s throttle). The line
// then stood for six minutes and nothing ran the flush again — „3 von 3 Bildern
// … liegen hier noch (Leitung: connected, 0× nachgesendet)".
//
// WHAT THIS RUN ASSERTS:
//   1  the recheck: one timer per room, the earliest wins, never sooner than
//      RECHECK_MIN_MS, past the due time by RECHECK_MARGIN_MS; it runs the room
//      once and forgets it; stop() clears everything.
//   2  the due times: packetDueInMs / resendDueInMs say how long until the
//      throttle and the door's spacing let the entry go — 0 once they do.
//   3  the flush: every skip for spacing in `flushPending` names its room to
//      the recheck — a skip without it is the stranded entry of 4126.
//   4  4249: every send the door records is heard (`onDoorSendNoted`, with the
//      time until it is due), and the handlers turn it into a recheck for the
//      kinds `flushPending` resends — 01.11 kind2's picture went out once over
//      a line that stood 300 s, was not acknowledged, and lay with 0 resends.
//
// Runs as:  npx tsx tests/resend-recheck.smoke.mjs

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

const { createResendRecheck, RECHECK_MIN_MS, RECHECK_MARGIN_MS } = await import("../src/app/lib/resend-recheck.ts");
const { packetDueInMs, markPacketSent, packetKey } = await import("../src/app/lib/contact-delivery.ts");
const { resendDueInMs, noteDoorSend, onDoorSendNoted, RESEND_THROTTLE_MS, resendSpacingMs } = await import("../src/app/lib/resend-spacing.ts");

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
}

// ── 1 the recheck ──
{
  let clock = 0;
  const timers = new Map();
  let nextId = 1;
  const ran = [];
  const r = createResendRecheck({
    run: (room) => ran.push(room),
    now: () => clock,
    setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { fn, at: clock + ms }); return id; },
    clearTimer: (id) => timers.delete(id),
  });
  const advance = (ms) => {
    clock += ms;
    for (const [id, t] of [...timers]) if (t.at <= clock) { timers.delete(id); t.fn(); }
  };

  r.later("a:b", 10_000);
  check("1a one timer for the room", timers.size === 1 && r.pending().join() === "a:b");
  r.later("a:b", 12_000);
  check("1b a later due time keeps the earlier timer", timers.size === 1 && [...timers.values()][0].at === 10_000 + RECHECK_MARGIN_MS);
  r.later("a:b", 4_000);
  check("1c an earlier due time replaces it", timers.size === 1 && [...timers.values()][0].at === 4_000 + RECHECK_MARGIN_MS);
  advance(4_000);
  check("1d not before the margin", ran.length === 0);
  advance(RECHECK_MARGIN_MS);
  check("1e runs the room once when due", ran.join() === "a:b" && r.pending().length === 0);
  advance(20_000);
  check("1f and only once", ran.length === 1);

  r.later("c:d", 0);
  check("1g never sooner than the minimum", [...timers.values()][0].at === clock + RECHECK_MIN_MS);
  r.later("e:f", 5_000);
  check("1h rooms keep their own timers", timers.size === 2);
  r.stop();
  check("1i stop clears every timer", timers.size === 0 && r.pending().length === 0);
}

// ── 2 the due times ──
{
  const key = packetKey("r1:r2", "file", "m1");
  check("2a an unmarked packet is due now", packetDueInMs(key, 0, Date.now()) === 0);
  const t0 = Date.now();
  markPacketSent(key, 0);
  const left = packetDueInMs(key, 0, t0 + 5_000);
  check("2b a fresh mark is due after the plain throttle", left > RESEND_THROTTLE_MS - 5_000 - 50 && left <= RESEND_THROTTLE_MS - 5_000 + 50, String(left));
  check("2c a let-up counter waits longer", packetDueInMs(key, 2, t0) > RESEND_THROTTLE_MS);
  check("2d past the throttle it is due", packetDueInMs(key, 0, t0 + RESEND_THROTTLE_MS + 100) === 0);

  noteDoorSend("file", "r1:r2", "m2", 1_000, 0);
  check("2e the door's record is due after its spacing", resendDueInMs("file", "r1:r2", "m2", 1, 1_000) === resendSpacingMs(1));
  check("2f past it, due now", resendDueInMs("file", "r1:r2", "m2", 0, 1_000 + RESEND_THROTTLE_MS) === 0);
  check("2g no receipt id, never held", resendDueInMs("file", "r1:r2", null, 0, 1_000) === 0);
}

// ── 3 the flush names every skip ──
{
  const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const start = src.indexOf("async function flushPending(roomId: string)");
  const end = src.indexOf("\n    }\n", start);
  const body = src.slice(start, end);
  check("3a flushPending found", start > 0 && end > start);
  const throttleLines = body.split("\n").filter((l) => l.includes("if (wasRecentlySent("));
  const notDueLines = body.split("\n").filter((l) => l.includes("=== 'not-due'"));
  check("3b the four throttle skips are there", throttleLines.length === 4, String(throttleLines.length));
  check("3c the four door skips are there", notDueLines.length === 4, String(notDueLines.length));
  const bare = [...throttleLines, ...notDueLines].filter((l) => !l.includes("skipped("));
  check("3d every skip names its room to the recheck", bare.length === 0, bare.map((l) => l.trim()).join(" | "));
}

// ── 4 a recorded send is heard (4249) ──
{
  const heard = [];
  const off = onDoorSendNoted((kind, room, due) => heard.push({ kind, room, due }));
  const t0 = Date.now();
  noteDoorSend("file", "k2:k1", "p1", t0, 0);
  check("4a the record is heard with its room and kind", heard.length === 1 && heard[0].kind === "file" && heard[0].room === "k2:k1");
  check("4b due after the plain throttle", heard[0].due > RESEND_THROTTLE_MS - 200 && heard[0].due <= RESEND_THROTTLE_MS, String(heard[0].due));
  noteDoorSend("file", "k2:k1", "p1", t0, 2);
  check("4c a let-up resend is due after its own spacing", heard[1].due > resendSpacingMs(2) - 200 && heard[1].due <= resendSpacingMs(2), String(heard[1].due));
  noteDoorSend("file", "k2:k1", null, t0, 0);
  check("4d no receipt id, nothing heard", heard.length === 2);
  off();
  noteDoorSend("file", "k2:k1", "p2", t0, 0);
  check("4e unsubscribed, nothing heard", heard.length === 2);

  const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const at = src.indexOf("onDoorSendNoted((kind, roomId, dueInMs)");
  const hook = at > 0 ? src.slice(at, src.indexOf("\n    });\n", at)) : "";
  check("4f the handlers listen", at > 0);
  check("4g and recheck the room when due", hook.includes("resendRecheck.later(roomId, dueInMs)"));
  check("4h for the four kinds flushPending resends", ["'message'", "'group-message'", "'file'", "'group-file'"].every((k) => hook.includes(k)));
  check("4i and stop listening on unmount", /offDoorSend\(\);\s*\n\s*resendRecheck\.stop\(\);/.test(src));
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
