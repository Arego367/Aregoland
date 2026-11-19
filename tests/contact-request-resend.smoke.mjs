// Timed resend of an unanswered contact request while the sender's app is open
// (`src/app/lib/contact-request-resend.ts`, card 4.36). Pure schedule, fake clock.
//
//   R1  backoff 30 s, 1 min, 2 min, 5 min, then every 15 min — with jitter (±20 %)
//   R2  a request that is answered/removed/ended leaves the schedule
//   R3  at most 4 posts per rolling minute, ALL posts of the device counted
//       (the server answers more than 10/min with 429 — the request stays
//       queued, but the post is wasted)
//   R4  over seven days the timer stays far below the server's rate
//   R5  nothing pending → no wake
//   R6  the connect drain's cap reads the same count (`postBudget`,
//       `postSlotFreesAt`)
//
// Run:  npx tsx tests/contact-request-resend.smoke.mjs

const m = await import("../src/app/lib/contact-request-resend.ts");
const {
  planContactRequestResends: plan,
  contactRequestResendDelay: delay,
  contactRequestResendTables,
  postBudget: budget,
  postSlotFreesAt: freesAt,
} = m;
const MAX = contactRequestResendTables().maxPerMin;

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "✓" : "✗"} ${msg}`); if (!cond) failed++; };
const mid = () => 0.5; // no jitter

// R1 — the steps
ok(delay(0, 0.5) === 30_000 && delay(1, 0.5) === 60_000 && delay(2, 0.5) === 120_000
  && delay(3, 0.5) === 300_000 && delay(4, 0.5) === 900_000 && delay(40, 0.5) === 900_000,
  "R1 steps: 30 s, 1 min, 2 min, 5 min, then 15 min");
ok(delay(0, 0) === 24_000 && delay(0, 0.999999) <= 36_000 && delay(0, 0.999999) > 35_000,
  "R1 jitter stays within ±20 %");

{
  const t0 = 1_000_000_000;
  let track = new Map();
  let p = plan(["B"], track, t0, [], mid);
  ok(p.due.length === 0 && p.wakeAt === t0 + 30_000, "R1 the connect drain is attempt 0: first resend after 30 s");
  track = p.track;
  const sent = [];
  let now = t0;
  for (let i = 0; i < 7; i++) {
    now = p.wakeAt;
    p = plan(["B"], track, now, [], mid);
    track = p.track;
    if (p.due.includes("B")) sent.push(now - t0);
  }
  ok(JSON.stringify(sent) === JSON.stringify([30_000, 90_000, 210_000, 510_000, 1_410_000, 2_310_000, 3_210_000]),
    `R1 resend times since connect: ${sent.map((s) => s / 1000).join(", ")} s`);
  // early tick (e.g. an outbox event) sends nothing
  const early = plan(["B"], track, now + 1000, [], mid);
  ok(early.due.length === 0, "R1 a tick before the step is due sends nothing");

  // R2 — answered / removed / ended
  const gone = plan([], track, now + 10 * 60_000, [], mid);
  ok(gone.due.length === 0 && gone.track.size === 0 && gone.wakeAt === null,
    "R2 a request no longer pending leaves the schedule (R5: and no wake)");
}

// R3 — rate across many requests, other posts counted
{
  const t0 = 2_000_000_000;
  const ids = Array.from({ length: 12 }, (_, i) => `T${i}`);
  let track = new Map(ids.map((id) => [id, { attempt: 0, nextAt: t0 }]));
  const p1 = plan(ids, track, t0, [], mid);
  ok(p1.due.length === MAX && MAX <= 4, `R3 twelve due at once → ${p1.due.length} go out now`);
  ok(p1.wakeAt === t0 + 60_000, "R3 the rest waits until the minute has passed");
  const p2 = plan(ids, track, t0, [t0 - 10_000, t0 - 5_000, t0 - 1_000], mid);
  ok(p2.due.length === 1, "R3 posts of the device in the last minute (drain, own sends) are counted");
  const p3 = plan(ids, track, t0, [t0 - 70_000, t0 - 61_000], mid);
  ok(p3.due.length === MAX, "R3 posts older than a minute no longer count");

  // simulate 7 days, 12 pending, tick at every wake; count posts per minute
  let now = t0;
  const posts = [];
  track = new Map();
  let maxPerMin = 0;
  let guard = 0;
  let rnd = 1;
  const rand = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
  while (now < t0 + 7 * 24 * 3600_000 && guard++ < 100_000) {
    const p = plan(ids, track, now, posts.filter((t) => t > now - 60_000), rand);
    track = p.track;
    for (const _ of p.due) posts.push(now);
    const inMin = posts.filter((t) => t > now - 60_000).length;
    maxPerMin = Math.max(maxPerMin, inMin);
    if (p.wakeAt === null) break;
    if (!(p.wakeAt > now)) { ok(false, "R4 the wake moves forward"); break; }
    now = p.wakeAt;
  }
  ok(maxPerMin <= MAX, `R4 seven days, 12 pending requests: at most ${maxPerMin} posts in any minute (server allows 10)`);
  ok(posts.length > 12 * 600 && posts.length < 12 * 700,
    `R4 about every 15 min per request: ${posts.length} posts in 7 days for 12 requests`);
}

// R6 — the drain's cap
{
  const t0 = 3_000_000_000;
  ok(budget([], t0) === MAX && freesAt([], t0) === t0, "R6 empty minute: full budget, a slot is free now");
  const full = [t0 - 50_000, t0 - 40_000, t0 - 30_000, t0 - 20_000];
  ok(budget(full, t0) === 0, "R6 four posts in the minute: no budget");
  ok(freesAt(full, t0) === t0 + 10_000, "R6 … a slot frees when the oldest leaves the minute");
  ok(budget([t0 - 61_000, ...full.slice(1)], t0) === 1, "R6 a post older than a minute no longer counts");
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
