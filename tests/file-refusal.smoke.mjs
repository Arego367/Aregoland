// 2943 (I MED 4, rest) — a file header the receiver refuses for good is told
// to the sender, which stops (no chunks, no resend on the wire) and announces
// it to the app (FILE_REFUSED_EVENT) so the message can be marked failed.
//
// Measured on the real P2PManager methods:
//   1. receiver: `beginStreamingFile` with a size over MAX_INCOMING_FILE_BYTES
//      answers `file_resume` with `refused: 'too_large'` and fromIdx -1, and
//      keeps no streaming entry;
//   2. sender: a waiting `awaitResumePoint` resolves -1 on the refusal, the
//      file is remembered as refused, the armed delivery-ack timer is cleared
//      and FILE_REFUSED_EVENT is dispatched;
//   3. a resend of the refused file (`sendFile`) goes nowhere — it returns
//      false before the line is even looked at.
//
// Runs as:  npx tsx tests/file-refusal.smoke.mjs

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
const events = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { P2PManager, FILE_REFUSED_EVENT } = await import("../src/app/lib/p2p-manager.ts");
const { MAX_INCOMING_FILE_BYTES, RESUME_MIN_BYTES, chunkCountForSize } = await import("../src/app/lib/file-chunk-store.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const m = new P2PManager();
m.encryptForConn = async (_c, text) => text; // the frame text is the measurement
const ROOM = "aaaaaaaaaaaa:bbbbbbbbbbbb";

// ── 1. receiver refuses and says so ────────────────────────────────────────
{
  const sent = [];
  const c = { roomId: ROOM, channel: { readyState: "open", send: (x) => sent.push(x) }, sessionKey: {} };
  const size = MAX_INCOMING_FILE_BYTES + 1;
  await m.beginStreamingFile(c, { _t: "file_start", chunkId: "f1", fileName: "huge.bin", fileMime: "", size, totalChunks: chunkCountForSize(size) });
  const reply = sent.length === 1 ? JSON.parse(sent[0]) : null;
  ok(reply?._t === "file_resume" && reply.chunkId === "f1" && reply.refused === "too_large" && reply.fromIdx === -1,
    `1 the receiver answers with a refusal (${sent[0] ?? "nothing"})`);
  ok(!m.streamingFiles.has(`${ROOM}|f1`), "1 …and keeps no streaming entry for it");
}

// ── 2. sender stops waiting, remembers, tells the app ──────────────────────
{
  const waiting = m.awaitResumePoint(ROOM, "f2", RESUME_MIN_BYTES + 1);
  m.pendingDeliveryAcks.set(`${ROOM}|f2`, setTimeout(() => ok(false, "2 the delivery-ack timer must not fire"), 200));
  events.length = 0;
  m.takeFileRefusal(ROOM, "f2", "no_storage");
  ok((await waiting) === -1, "2 the waiting sender gets -1 (refused) instead of a resume point");
  ok(m.isFileRefused(ROOM, "f2") === "no_storage", "2 the refusal is remembered for this room and file");
  ok(m.isFileRefused("cccccccccccc:dddddddddddd", "f2") === null, "2 …only for this room");
  ok(!m.pendingDeliveryAcks.has(`${ROOM}|f2`), "2 no wake-up for a refused file (ack timer cleared)");
  const ev = events.find((e) => e.type === FILE_REFUSED_EVENT);
  ok(ev?.detail?.roomId === ROOM && ev.detail.msgId === "f2" && ev.detail.reason === "no_storage", "2 the app is told (FILE_REFUSED_EVENT)");
  await new Promise((r) => setTimeout(r, 250));
}

// ── 3. a resend goes nowhere ───────────────────────────────────────────────
{
  let lookedAtLine = false;
  m.ausweis = () => ROOM; // the pass check is not under test here
  const realGet = m.conns.get.bind(m.conns);
  m.conns.get = (k) => { lookedAtLine = true; return realGet(k); };
  const r = await m.sendFile({}, new Blob([new Uint8Array(10)]), "x.bin", "", "f2");
  ok(r === false && !lookedAtLine, "3 a resend of the refused file returns false before touching the line");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
