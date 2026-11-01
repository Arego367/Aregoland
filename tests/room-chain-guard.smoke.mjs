// 4222g — one chained flush per room at a time.
//
// #163 (01.11.2026): every trigger (connected, online, wake, recheck) started
// the chain of queued kinds anew while the last run still sent — four copies of
// the same moment's photo transfer at once, each accepted only after minutes,
// until the line stalled. The guard lets ONE run go per room; a trigger during
// it asks for exactly one more run afterwards.
//
// Runs as:  npx tsx tests/room-chain-guard.smoke.mjs

const { createRoomChainGuard } = await import("../src/app/lib/room-chain-guard.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const tick = () => new Promise((r) => setTimeout(r, 0));

{
  let active = 0, peak = 0, runs = 0;
  const gates = [];
  const guard = createRoomChainGuard(async () => {
    runs++; active++; peak = Math.max(peak, active);
    await new Promise((r) => gates.push(r));
    active--;
  });
  ok(guard.trigger("r1") === true, "1 the first trigger starts a run");
  ok(guard.trigger("r1") === false && guard.trigger("r1") === false && guard.trigger("r1") === false, "1 three triggers during it start none");
  await tick();
  ok(runs === 1 && peak === 1, `1 one run at a time (runs ${runs}, peak ${peak})`);
  gates.shift()();
  await tick(); await tick();
  ok(runs === 2, `1 the triggers during the run make exactly ONE more run (${runs})`);
  gates.shift()();
  await tick(); await tick();
  ok(runs === 2 && !guard.running("r1"), `1 then the room is free (${runs})`);
  ok(peak === 1, "1 never two at once");
}

{
  const started = [];
  const gates = [];
  const guard = createRoomChainGuard(async (room) => { started.push(room); await new Promise((r) => gates.push(r)); });
  guard.trigger("a"); guard.trigger("b");
  await tick();
  ok(started.join() === "a,b", "2 two rooms run side by side — the guard is per room");
  gates.forEach((g) => g());
}

{
  let runs = 0;
  let gate;
  let connected = true;
  const guard = createRoomChainGuard(async () => { runs++; await new Promise((r) => { gate = r; }); }, () => connected);
  guard.trigger("r");
  guard.trigger("r");
  connected = false;
  await tick();
  gate();
  await tick(); await tick();
  ok(runs === 1 && !guard.running("r"), "3 the extra run is dropped when the line is gone — the next 'connected' triggers it");
}

{
  let runs = 0;
  const guard = createRoomChainGuard(async () => { runs++; if (runs === 1) throw new Error("boom"); });
  const warn = console.warn; console.warn = () => {};
  guard.trigger("r");
  await tick(); await tick();
  console.warn = warn;
  ok(!guard.running("r"), "4 a run that throws frees the room");
  guard.trigger("r");
  await tick();
  ok(runs === 2, "4 …and the next trigger runs again");
}

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
