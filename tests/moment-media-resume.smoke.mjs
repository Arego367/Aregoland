// 4220i — a moment's original that did not come through comes after all.
//
// Two causes, measured on Aras' devices (4220g/h):
//   * a device asked ONLY the device that delivered the moment — the own PC,
//     which held the original, was never asked (and the own-device mirror
//     never carries a medium above its live budget);
//   * a transfer the line broke off started again at chunk 0 on every ask,
//     so a big video over a shaky line never got through.
//
// Held here:
//   [core] a new head of the SAME original keeps the chunks already here;
//          the resume point is the first missing chunk
//   [core] another medium under the same moment (other size, small form)
//          starts empty
//   [core] sendMoment with a start chunk sends only from there, the head
//          still announces the whole medium
//   [core] the own-device ask: a moment's original is served by the
//          MOMENT's id (`mom:`), never its small version
//   [core] the original from an own device files the moment through the same
//          door: the waiting entry gets its video, nothing waits any more;
//          a small version is replaced by the original
//
// Runs as:  npx tsx tests/moment-media-resume.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = undefined;
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB().indexedDB;

store.set("aregoland_identity", JSON.stringify({ deviceId: "ICH", displayName: "Ich" }));
store.set("aregoland_contacts", JSON.stringify([{ deviceId: "MIA", name: "Mia" }]));

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const M = await import("../src/app/lib/moments.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const { readHeldMomentOriginal } = await import("../src/app/lib/nest/nest-byte-transport.ts");
const { getMomentMedia } = await import("../src/app/lib/moment-media.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// ── resume on the receiving line ────────────────────────────────────────────
{
  const m = new P2PManager();
  const c = { roomId: "ICH:MIA" };
  m.onMomentMediaAdmit(() => "take");
  const posted = [];
  m.onMomentPost((roomId, moment) => { posted.push(moment); return true; });
  const head = (id, total, extra = {}) => JSON.stringify({ _t: "moment_start", momentId: id, moment: { id }, totalChunks: total, mediaKind: "video", mediaBytes: 30_000, sendId: "s", ...extra });
  const chunk = (id, idx, data) => JSON.stringify({ _t: "moment_chunk", momentId: id, idx, data });
  m.registerStartBuffer(c, "moment_start", head("v", 4));
  await m.absorbMomentChunk(c, chunk("v", 0, "AAAA"));
  await m.absorbMomentChunk(c, chunk("v", 1, "BBBB"));
  ok(m.momentResumeFrom("ICH:MIA", "v") === 2, "[core] the resume point is the first chunk not here");
  m.registerStartBuffer(c, "moment_start", head("v", 4));
  ok(m.momentBuffers.get("ICH:MIA|v")?.received === 2, "[core] a new head of the same original keeps the chunks already here");
  await m.absorbMomentChunk(c, chunk("v", 2, "CCCC"));
  await m.absorbMomentChunk(c, chunk("v", 3, "DD"));
  ok(posted.length === 1 && posted[0].video === "AAAABBBBCCCCDD", "[core] …and the resumed transfer completes the whole medium");
  ok(m.momentResumeFrom("ICH:MIA", "v") === 0, "[core] nothing half here → resume from 0");

  m.registerStartBuffer(c, "moment_start", head("w", 4));
  await m.absorbMomentChunk(c, chunk("w", 0, "AAAA"));
  m.registerStartBuffer(c, "moment_start", head("w", 4, { mediaBytes: 29_999 }));
  ok(m.momentBuffers.get("ICH:MIA|w")?.received === 0, "[core] another size under the same moment starts empty");
  await m.absorbMomentChunk(c, chunk("w", 0, "AAAA"));
  m.registerStartBuffer(c, "moment_start", head("w", 4, { mediaForm: "small" }));
  ok(m.momentBuffers.get("ICH:MIA|w")?.received === 0 && m.momentResumeFrom("ICH:MIA", "w") === 0, "[core] a small version never resumes an original");
}

// ── sendMoment from a chunk ─────────────────────────────────────────────────
{
  const m = new P2PManager();
  const sent = [];
  const channel = { readyState: "open", bufferedAmount: 0, send: (t) => sent.push(JSON.parse(t)) };
  m.conns.set("ICH:MIA", { roomId: "ICH:MIA", channel });
  m.ausweis = (room) => room;
  m.isEncryptionReady = () => true;
  m.chatFailClosed = async () => false;
  m.encryptForConn = async (_c, text) => text;
  const video = "data:video/mp4;base64," + "Q".repeat(14_000 * 3 - 22);
  const at = new Date().toISOString();
  ok(await m.sendMoment("ICH:MIA", { id: "x", authorDeviceId: "ICH", text: "", createdAt: at, updatedAt: at, recipients: [], video }, null, null, 2), "[core] sendMoment with a start chunk goes out");
  const head = sent.find((f) => f._t === "moment_start");
  const idx = sent.filter((f) => f._t === "moment_chunk").map((f) => f.idx);
  ok(head?.totalChunks === 3 && JSON.stringify(idx) === "[2]", "[core] …only the chunks from there, the head announces the whole medium");
  sent.length = 0;
  await m.sendMoment("ICH:MIA", { id: "y", authorDeviceId: "ICH", text: "", createdAt: at, updatedAt: at, recipients: [], video }, null, null, 99);
  ok(sent.filter((f) => f._t === "moment_chunk").length === 3, "[core] a start beyond the medium sends it whole");
}

// ── the original from an own device ─────────────────────────────────────────
const at = new Date(Date.now() - 60_000).toISOString();
const moment = (id, extra = {}) => ({
  id, authorDeviceId: "MIA", authorName: "Mia", text: "Urlaub", createdAt: at, updatedAt: at,
  recipients: [{ deviceId: "ICH", name: "Ich" }], ...extra,
});
const find = (id) => M.loadMoments().find((x) => x.id === id);
const VIDEO = "data:video/mp4;base64,dmlkZW8tYnl0ZXM=";
const SMALL = "data:image/jpeg;base64,c21hbGw=";
const bytesOf = (dataUrl) => Uint8Array.from(Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));

// held for its size on this device: no medium, waits on MIA
await M.applyReceivedMoment(moment("moment-held"), "MIA", { kind: "video", bytes: 300_000_000, cause: "size" });
ok(!!find("moment-held")?.mediaWaiting && !M.momentHasMedia(find("moment-held")), "setup: the video waits on the device that delivered it");
ok(await readHeldMomentOriginal("moment-held") === null, "[core] a device without the original answers nothing");
ok(await M.fillMomentOriginal("moment-held", bytesOf(VIDEO), "video/mp4"), "[core] the original from an own device is taken");
const filled = find("moment-held");
ok(!!filled && M.momentHasMedia(filled) && !filled.mediaWaiting && !filled.mediaSmall, "[core] …the moment holds its video and waits for nothing");
ok((await getMomentMedia(filled.mediaId))?.dataUrl === VIDEO, "[core] …with exactly the bytes that came");
const served = await readHeldMomentOriginal("moment-held");
ok(!!served && served.mime === "video/mp4" && Buffer.from(served.bytes).equals(Buffer.from(bytesOf(VIDEO))), "[core] this device now serves the original by the moment's id");
ok(!(await M.fillMomentOriginal("moment-held", bytesOf(VIDEO), "video/mp4")), "[core] a second copy changes nothing");

// small version here, the original waits
await M.applyReceivedMoment({ ...moment("moment-small"), photo: SMALL }, "MIA", undefined, { kind: "video", originalBytes: 300_000_000 });
ok(find("moment-small")?.mediaSmall && find("moment-small")?.mediaWaiting?.cause === "small", "setup: the small version lies here, the original waits");
ok(await readHeldMomentOriginal("moment-small") === null, "[core] a small version is never served as the original");
ok(!(await M.fillMomentOriginal("moment-small", bytesOf(SMALL), "image/jpeg")), "[core] bytes of the wrong kind are refused");
ok(await M.fillMomentOriginal("moment-small", bytesOf(VIDEO), "video/mp4"), "[core] the original from an own device replaces the small version");
const big = find("moment-small");
ok(!!big && !big.mediaSmall && !big.mediaWaiting && (await getMomentMedia(big.mediaId))?.dataUrl === VIDEO, "[core] …and nothing waits any more");

ok(!(await M.fillMomentOriginal("moment-none", bytesOf(VIDEO), "video/mp4")), "[core] no moment here → nothing filed");

console.log(failed ? `\n${failed} checks failed.` : "\nall checks passed.");
process.exit(failed ? 1 : 0);
