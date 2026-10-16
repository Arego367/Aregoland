// 3005x — moment buffers stay bounded WITHOUT a size limit on moment media
// (1490l: a video of any size travels; no byte or chunk ceiling per moment).
//
// Measured on the real P2PManager methods (`registerStartBuffer`,
// `absorbMomentChunk`, `sweepMomentBuffers`):
//   [core] a chunk longer than the sender's chunk size drops its buffer
//   [core] a half moment that got no chunk for the idle time is swept
//   [core] a new start beyond the per-line cap is refused (other lines free)
//   [core] a large legitimate moment (many chunks, short last one) completes
//
// Runs as:  npx tsx tests/moment-buffer-guard.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const CHUNK = 14_000; // sendMoment's chunk size (MOMENT_CHUNK_CHARS)
const start = (id, totalChunks, mediaKind = "photo") =>
  JSON.stringify({ _t: "moment_start", momentId: id, moment: { id }, totalChunks, mediaKind });
const chunk = (id, idx, data) => JSON.stringify({ _t: "moment_chunk", momentId: id, idx, data });

function fresh() {
  const m = new P2PManager();
  const posted = [];
  m.onMomentPost((roomId, moment) => { posted.push({ roomId, moment }); return true; });
  return { m, posted };
}

// ── [core] oversized chunk ─────────────────────────────────────────────────
{
  const { m, posted } = fresh();
  const c = { roomId: "a:b" };
  m.registerStartBuffer(c, "moment_start", start("big", 3));
  await m.absorbMomentChunk(c, chunk("big", 0, "x".repeat(CHUNK)));
  ok(m.momentBuffers.get("a:b|big")?.received === 1, "[core] a chunk of exactly the sender's size is taken");
  await m.absorbMomentChunk(c, chunk("big", 1, "x".repeat(CHUNK + 1)));
  ok(!m.momentBuffers.has("a:b|big"), "[core] a chunk longer than the sender's chunk size drops the moment buffer");
  await m.absorbMomentChunk(c, chunk("big", 2, "x"));
  ok(posted.length === 0, "[core] …and the moment is never posted");
  m.sweepMomentBuffers();
}

// ── [core] idle sweep ──────────────────────────────────────────────────────
{
  const { m } = fresh();
  const c = { roomId: "a:b" };
  m.registerStartBuffer(c, "moment_start", start("idle", 5));
  m.registerStartBuffer(c, "moment_start", start("busy", 5));
  await m.absorbMomentChunk(c, chunk("idle", 0, "aa"));
  const t0 = Date.now();
  m.momentBuffers.get("a:b|busy").lastAt = t0 + 4 * 60_000; // got a chunk 4 min later
  m.sweepMomentBuffers(t0 + 6 * 60_000);
  ok(!m.momentBuffers.has("a:b|idle"), "[core] a half moment without a chunk for 6 min is swept");
  ok(m.momentBuffers.has("a:b|busy"), "[core] a half moment that got a chunk 2 min ago stays");
  ok(!!m.momentSweepTimer, "a sweep timer runs while half moments are open");
  m.momentBuffers.clear();
  m.sweepMomentBuffers();
  ok(!m.momentSweepTimer, "the sweep timer stops when no half moment is open");
}

// ── [core] per-line cap ────────────────────────────────────────────────────
{
  const { m } = fresh();
  const c = { roomId: "a:b" };
  let taken = 0;
  for (let i = 0; i < 8; i++) if (m.registerStartBuffer(c, "moment_start", start(`m${i}`, 2))) taken++;
  ok(taken === 8, "8 half moments on one line are taken");
  ok(m.registerStartBuffer(c, "moment_start", start("m8", 2)) === null && !m.momentBuffers.has("a:b|m8"),
    "[core] a 9th concurrent moment start on the same line is refused");
  ok(!!m.registerStartBuffer(c, "moment_start", start("m3", 2)), "a repeated start of an open moment is still taken");
  ok(!!m.registerStartBuffer({ roomId: "a:c" }, "moment_start", start("m8", 2)), "another line has its own cap");
  // A finished moment frees its place.
  await m.absorbMomentChunk(c, chunk("m0", 0, "a"));
  await m.absorbMomentChunk(c, chunk("m0", 1, "b"));
  ok(!!m.registerStartBuffer(c, "moment_start", start("m9", 2)), "[core] a completed moment frees its place for a new start");
  m.momentBuffers.clear();
  m.sweepMomentBuffers();
}

// ── [core] large legitimate moment ─────────────────────────────────────────
{
  const { m, posted } = fresh();
  const c = { roomId: "a:b" };
  const N = 3_000; // ≈ 42 MB of base64 — far beyond the old 3 MB cap
  const media = "v".repeat(CHUNK * (N - 1)) + "end";
  ok(!!m.registerStartBuffer(c, "moment_start", start("vid", N, "video")), "a 3 000-chunk video moment opens a buffer");
  for (let i = 0; i < N; i++) await m.absorbMomentChunk(c, chunk("vid", i, media.slice(i * CHUNK, (i + 1) * CHUNK)));
  ok(posted.length === 1 && posted[0].moment.video === media, "[core] a large legitimate moment (many chunks, short last one) completes intact");
  ok(!m.momentBuffers.has("a:b|vid"), "its buffer is gone after completion");
  m.sweepMomentBuffers();
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
