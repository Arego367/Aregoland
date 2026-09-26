// 2096 — does the death of a space REACH the member? Measured on the wire.
//
// WHAT WAS WRONG WITH THE TEST BEFORE THIS ONE. `space-death.smoke.mjs` holds
// the outbox (who goes in, what an acknowledgement strikes, that nothing is
// struck without one) — in a process with NO libsignal session at all, where
// every send ends in `no_session`. It stood green at the deploy gate while not
// a single `POST /space-sync` of a death ever left a founder's device: it
// assumed the session instead of establishing it (1197n, one floor up).
//
// WHAT THIS RUN DOES INSTEAD. Every device is a process of its own
// (`harness/space-death-device.mjs`) with its own account key, its own
// libsignal store and its own peer bundle store, built by the app's own key
// manager. The only thing that crosses between them is what this file routes:
// the `enc` envelope of each `POST /space-sync`, handed to the addressee's
// decrypting inbox path. Nobody builds a session by hand — if the app code does
// not build one, nothing arrives, and the run says so. What a device does with
// an arriving envelope is decided by the REAL inbox listener: its
// `space_sync_enc` callback is cut out of `use-inbox-listener.ts` and driven
// (2373c), so a branch dropped there — the answer-with-death in the dead-house
// lock, the acknowledgement — is dropped on the wire as well.
//
// THE CASES:
//   1. THE WALL. Founder and member never learned each other's bundle. The
//      founder closes: zero posts, the member stays in the outbox, and five
//      more rounds of the backoff change neither. The member never learns it.
//   2. THE STATE EVERY MEMBER IS IN SINCE 1291f. Both learned the other's bundle
//      while the space was alive (join request / join answer). The founder
//      closes: the death is POSTED, the member opens it and counts the space
//      dead, the acknowledgement is POSTED back, and it empties the outbox.
//   3. ONE SIDE ONLY. The member holds the founder's bundle, the founder not the
//      member's. The close sends nothing — but the member's next ordinary
//      packet builds the founder's session, and the answer is the death.
//   4. MEMBER TO MEMBER. The founder reaches only one member; that member
//      carries it to a second one the founder never reached.
//
// Runs as:  npx tsx tests/space-death-delivery.smoke.mjs

import { spawn } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const DEVICE = path.join(root, "tests/harness/space-death-device.mjs");
const TSX = path.join(root, "node_modules/.bin/tsx");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const children = [];
const hardStop = setTimeout(() => {
  console.error("✗ the rig did not finish within 240 s");
  for (const c of children) c.kill("SIGKILL");
  process.exit(1);
}, 240_000);

/** Starts one device process and gives back a handle to drive it. */
function device(name) {
  const proc = spawn(TSX, [DEVICE], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
  children.push(proc);
  const waiting = new Map();
  const posts = [];
  let nextId = 1;
  let ready, notReady;
  const readyP = new Promise((r, j) => { ready = r; notReady = j; });
  let buf = "";
  let stderr = "";
  // What the app code says besides the protocol (its warnings, its logs), with
  // the time since start — printed for a red case, so a red names its cause.
  const born = Date.now();
  const log = [];
  const note = (line) => { if (line.trim()) log.push(`+${Date.now() - born}ms ${line}`); };
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (d) => { stderr += d; for (const l of String(d).split("\n")) note(`[err] ${l}`); });
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.startsWith("@@RIG ")) { note(line); continue; }
      const msg = JSON.parse(line.slice(6));
      if (msg.type === "ready") ready();
      else if (msg.type === "post") { posts.push(msg); note(`post -> ${msg.target}`); }
      else if (msg.type === "reply") {
        const w = waiting.get(msg.id);
        waiting.delete(msg.id);
        if (msg.error) w?.reject(new Error(`${name}: ${msg.error}`));
        else w?.resolve(msg.result);
      }
    }
  });
  proc.on("exit", (code) => {
    notReady(new Error(`${name} exited (${code}) before it was ready: ${stderr.slice(-2000)}`));
    for (const w of waiting.values()) w.reject(new Error(`${name} exited (${code}): ${stderr.slice(-2000)}`));
  });
  const call = async (cmd, args) => {
    await readyP;
    const id = nextId++;
    const p = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
    proc.stdin.write(`${JSON.stringify({ id, cmd, args })}\n`);
    return p;
  };
  return {
    name, posts, call, log,
    /** Takes every post made so far (the ones still in flight arrive with `settle`). */
    take() { return posts.splice(0, posts.length); },
    end() { proc.stdin.end(); },
  };
}

/**
 * The bound of one wait for posts a case counts on; a case waits three times
 * at most, inside the rig's 240 s. The gate measured a red (2577) where
 * member-4a's two posts had not come within 30 s — whether they came later or
 * never, the device log of the red case says.
 */
const SETTLE_MS = 50_000;

/**
 * Waits until the device has made the `expect` posts a case counts on, then
 * until it has had nothing new to say for a while. The app code fires its
 * acknowledgements and forwards with `void`, so a reply to the command does not
 * mean the device is done. Silence alone is no condition: a first send to a
 * peer builds a libsignal session, and under a loaded gate that takes longer
 * than any quiet window (1988n) — so the expected posts are awaited by count,
 * bounded, and the quiet window only catches posts BEYOND them.
 */
async function settle(dev, expect = 0) {
  const start = Date.now();
  const deadline = start + SETTLE_MS;
  while (dev.posts.length < expect && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  if (dev.posts.length < expect) dev.log.push(`settle: ${dev.posts.length} of ${expect} post(s) after ${Date.now() - start} ms — gave up`);
  let last = -1;
  for (;;) {
    const n = dev.posts.length;
    if (n === last) return;
    last = n;
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** Hands every post from `from` to its addressee; gives back what the addressees made of them. */
async function route(from, byId) {
  const out = [];
  for (const post of from.take()) {
    const to = byId.get(post.target);
    if (!to) { out.push({ target: post.target, result: "no-such-device" }); continue; }
    out.push({ target: post.target, result: await to.call("deliver", { enc: post.enc, space_id: post.space_id }) });
  }
  return out;
}

/** A red case prints what its devices said, so the red names its cause (P14). */
function explain(before, devs, extra = {}) {
  if (failed === before) return;
  for (const [k, v] of Object.entries(extra)) console.error(`    ${k}: ${JSON.stringify(v)}`);
  for (const d of devs) {
    console.error(`    ── ${d.name} (${d.log.length} line(s), the last 30):`);
    for (const l of d.log.slice(-30)) console.error(`      ${l.slice(0, 300)}`);
  }
}

async function pair(a, b) {
  ok(await a.dev.call("learn", { peerId: b.id, offer: b.offer }), `${a.dev.name} learns ${b.dev.name}'s bundle`);
}

async function make(name) {
  const dev = device(name);
  const { deviceId, offer } = await dev.call("init");
  return { dev, id: deviceId, offer };
}

// ── 1. The wall ─────────────────────────────────────────────────────────────
console.log("\n── 1. No bundle learned: the wall ──");
{
  const f = await make("founder-1");
  const m = await make("member-1");
  ok(!!f.offer && !!m.offer, "both devices have a signed bundle of their own (the rig can reach a session at all)");
  const SPACE = "space-2096-wall";
  const members = [{ deviceId: f.id }, { deviceId: m.id }];
  await f.dev.call("putSpace", { spaceId: SPACE, founderId: f.id, members });
  await m.dev.call("putSpace", { spaceId: SPACE, founderId: f.id, members });

  ok(await f.dev.call("close", { spaceId: SPACE }), "the founder closes the space");
  await settle(f.dev);
  ok(f.dev.take().length === 0, "not one POST /space-sync leaves the founder — the encrypting fails before any fetch");
  ok((await f.dev.call("state", { spaceId: SPACE })).pending.join() === m.id, "the member stays in the outbox");

  for (let i = 0; i < 5; i++) await f.dev.call("flush");
  await settle(f.dev);
  const after = await f.dev.call("state", { spaceId: SPACE });
  ok(after.posts === 0, `five more backoff rounds: still ${after.posts} posts — the retry cannot send what it cannot seal`);
  ok(after.pending.join() === m.id, "and nothing gave up: the member is still in the outbox");
  ok(!(await m.dev.call("state", { spaceId: SPACE })).dead, "the member never learns the space is dead");
  f.dev.end(); m.dev.end();
}

// ── 2. Bundles learned while alive (every member since 1291f) ───────────────
console.log("\n── 2. Bundles learned while the space was alive ──");
{
  const f = await make("founder-2");
  const m = await make("member-2");
  const byId = new Map([[f.id, f.dev], [m.id, m.dev]]);
  const SPACE = "space-2096-joined";
  const members = [{ deviceId: f.id }, { deviceId: m.id }];
  await f.dev.call("putSpace", { spaceId: SPACE, founderId: f.id, members });
  await m.dev.call("putSpace", { spaceId: SPACE, founderId: f.id, members });
  // The join path of 1291f: the member's bundle rides in the request, the
  // founder's in the answer.
  await pair(f, m);
  await pair(m, f);

  ok(await f.dev.call("close", { spaceId: SPACE }), "the founder closes the space");
  await settle(f.dev, 1);
  ok(f.dev.posts.length === 1 && f.dev.posts[0].target === m.id, "exactly one POST /space-sync leaves the founder, addressed to the member");
  const got = await route(f.dev, byId);
  ok(got[0]?.result === "death-learned", `the member opens it and learns the death (got: ${got[0]?.result})`);
  ok((await m.dev.call("state", { spaceId: SPACE })).dead, "the space is dead at the member");

  await settle(m.dev, 1);
  ok(m.dev.posts.length === 1 && m.dev.posts[0].target === f.id, "the member posts its acknowledgement back to the founder");
  const ack = await route(m.dev, byId);
  ok(ack[0]?.result === "ack", `the founder opens the acknowledgement (got: ${ack[0]?.result})`);
  ok((await f.dev.call("state", { spaceId: SPACE })).pending.length === 0, "and the founder's outbox is empty");

  await f.dev.call("flush");
  await settle(f.dev);
  ok(f.dev.take().length === 0, "an empty outbox sends nothing more");
  f.dev.end(); m.dev.end();
}

// ── 3. Only the member holds a bundle ───────────────────────────────────────
console.log("\n── 3. Only the member learned the founder ──");
{
  const f = await make("founder-3");
  const m = await make("member-3");
  const byId = new Map([[f.id, f.dev], [m.id, m.dev]]);
  const SPACE = "space-2096-oneway";
  const members = [{ deviceId: f.id }, { deviceId: m.id }];
  await f.dev.call("putSpace", { spaceId: SPACE, founderId: f.id, members });
  await m.dev.call("putSpace", { spaceId: SPACE, founderId: f.id, members });
  await pair(m, f);

  ok(await f.dev.call("close", { spaceId: SPACE }), "the founder closes the space");
  await settle(f.dev);
  ok(f.dev.take().length === 0, "the close itself sends nothing (the founder has no bundle of the member)");

  const res = await m.dev.call("sendOrdinary", { target: f.id, spaceId: SPACE });
  ok(res?.ok === true, "the member, not knowing, sends an ordinary house packet to the founder");
  await settle(m.dev, 1);
  const answered = await route(m.dev, byId);
  ok(answered[0]?.result === "answered-with-death", `the founder answers it with the death (got: ${answered[0]?.result})`);
  await settle(f.dev, 1);
  ok(f.dev.posts.length === 1 && f.dev.posts[0].target === m.id, "and that answer is really POSTED — the member's packet built the founder's session");
  const got = await route(f.dev, byId);
  ok(got[0]?.result === "death-learned", `the member learns the death (got: ${got[0]?.result})`);
  await settle(m.dev, 1);
  await route(m.dev, byId);
  ok((await f.dev.call("state", { spaceId: SPACE })).pending.length === 0, "the acknowledgement empties the founder's outbox");
  f.dev.end(); m.dev.end();
}

// ── 4. Member to member ─────────────────────────────────────────────────────
console.log("\n── 4. A member carries it to a member the founder never reached ──");
{
  const before = failed;
  const f = await make("founder-4");
  const a = await make("member-4a");
  const b = await make("member-4b");
  const byId = new Map([[f.id, f.dev], [a.id, a.dev], [b.id, b.dev]]);
  const SPACE = "space-2096-relay";
  const members = [{ deviceId: f.id }, { deviceId: a.id }, { deviceId: b.id }];
  for (const d of [f, a, b]) await d.dev.call("putSpace", { spaceId: SPACE, founderId: f.id, members });
  await pair(f, a); await pair(a, f);
  await pair(a, b); await pair(b, a);

  await f.dev.call("close", { spaceId: SPACE });
  await settle(f.dev, 1);
  ok(f.dev.posts.length === 1 && f.dev.posts[0].target === a.id, "the founder reaches only the member it holds a bundle of");
  const toA = await route(f.dev, byId);
  ok(toA[0]?.result === "death-learned", `the member opens it and learns the death (got: ${toA[0]?.result})`);
  await settle(a.dev, 2);
  const fromA = await route(a.dev, byId);
  ok(fromA.some((r) => r.target === b.id && r.result === "death-learned"), "that member carries the death on — the second member learns it");
  ok(fromA.some((r) => r.target === f.id && r.result === "ack"), "and acknowledges it to the founder");
  await settle(b.dev, 1);
  const fromB = await route(b.dev, byId);
  ok(fromB.length === 1 && fromB[0].target === a.id && fromB[0].result === "ack", "the second member acknowledges to the one who told it");
  ok((await a.dev.call("state", { spaceId: SPACE })).pending.length === 0, "the carrying member's outbox is empty");
  const fp = (await f.dev.call("state", { spaceId: SPACE })).pending;
  ok(fp.join() === b.id, "the founder still holds the second member — nobody acknowledged it to HIM (measured, not a failure: it only costs a seal that cannot happen)");
  explain(before, [f.dev, a.dev, b.dev], { toA, fromA, fromB, founderPending: fp });
  f.dev.end(); a.dev.end(); b.dev.end();
}

clearTimeout(hardStop);
console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
