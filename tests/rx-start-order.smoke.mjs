// 2943 (G MED 1, rest) — chunk frames never overtake their start frame, even
// when the receive queue (`enqueueRx`) released a slow start step by its
// timeout (RX_STEP_MAX_MS).
//
// Measured on the real P2PManager methods:
//   1. `registerStartBuffer` registers the moment / attachment buffer
//      synchronously (no await) and refuses insane chunk counts.
//   2. A start step that runs longer than RX_STEP_MAX_MS is released, the
//      chunk step behind it starts — and its `awaitRxOverrun` waits for the
//      still-running start step, so it finds the buffer.
//   3. Without an overrun step, `awaitRxOverrun` returns at once.
//
// The timeout is shortened by scaling setTimeout for exactly 15 000 ms.
//
// Runs as:  npx tsx tests/rx-start-order.smoke.mjs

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

const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms === 15_000 ? 30 : ms, ...a);

const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const sleep = (ms) => new Promise((r) => realSetTimeout(r, ms));

const m = new P2PManager();
const c = { roomId: "a:b" };

// ── 1. synchronous registration ────────────────────────────────────────────
const momentStart = JSON.stringify({ _t: "moment_start", momentId: "m1", moment: { id: "m1" }, totalChunks: 3, mediaKind: "photo" });
const r1 = m.registerStartBuffer(c, "moment_start", momentStart);
ok(!!r1 && m.momentBuffers.has("a:b|m1") && !(r1 instanceof Promise), "1 moment buffer is registered synchronously");
// 2944e: the head is checked (attachment id form, admitted by the container).
const ATT = "att-" + "0123456789abcdef0123";
m.onAttachmentAdmit(() => true);
const attStart = JSON.stringify({ _t: "attachment_start", attachmentId: ATT, senderDeviceId: "b", mime: "image/png", groupId: "g", totalChunks: 2 });
ok(!!m.registerStartBuffer(c, "attachment_start", attStart) && m.attachmentBuffers.has(`a:b|${ATT}`), "1 attachment buffer is registered synchronously");
// 1490l: moment media has no size limit — a huge count is taken, but the buffer
// is sparse, so nothing is allocated from the announced number.
ok(!!m.registerStartBuffer(c, "moment_start", JSON.stringify({ _t: "moment_start", momentId: "m2", moment: {}, totalChunks: 1e9 }))
  && m.momentBuffers.get("a:b|m2")?.chunks.size === 0, "1 a huge moment chunk count registers a buffer without allocating it");
ok(m.registerStartBuffer(c, "moment_start", JSON.stringify({ _t: "moment_start", momentId: "m4", moment: {}, totalChunks: 1.5 })) === null
  && !m.momentBuffers.has("a:b|m4"), "1 a chunk count that is no whole number registers nothing");
ok(m.registerStartBuffer(c, "attachment_start", momentStart) === null, "1 a frame whose inner type differs from the envelope registers nothing");
ok(m.registerStartBuffer(c, "id", momentStart) === null, "1 other frame types register nothing");
m.momentBuffers.clear();
m.attachmentBuffers.clear();

// ── 2. a released slow start step still precedes its chunks ────────────────
{
  const order = [];
  const conn = { roomId: "a:b" };
  // The start step takes far longer than the (scaled) RX_STEP_MAX_MS before it
  // registers — the worst case: even the decrypt was slow.
  m.enqueueRx(conn, async () => {
    await sleep(150);
    m.registerStartBuffer(conn, "moment_start", JSON.stringify({ _t: "moment_start", momentId: "m3", moment: {}, totalChunks: 1 }));
    order.push("start");
  });
  m.enqueueRx(conn, async () => {
    order.push("chunk-begins");
    if (!m.momentBuffers.has("a:b|m3")) await m.awaitRxOverrun(conn);
    order.push(m.momentBuffers.has("a:b|m3") ? "chunk-found" : "chunk-lost");
  });
  await sleep(400);
  ok(order[0] === "chunk-begins", `2 the queue released the slow start step (${order.join(" → ")})`);
  ok(order.includes("chunk-found") && !order.includes("chunk-lost"), "2 …and the chunk still finds the buffer of its start frame");
  ok(!conn.rxOverrun || conn.rxOverrun.size === 0, "2 the finished step leaves the overrun set");
}

// ── 3. no overrun → no wait ────────────────────────────────────────────────
{
  const t0 = Date.now();
  await m.awaitRxOverrun({ roomId: "x:y" });
  ok(Date.now() - t0 < 20, "3 without a released step, awaitRxOverrun returns at once");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
