// Smoke for the receiver's moment video setting (1490af, card 11.9).
//
// Held here:
//   [core] the decision: above this device's value → waits (`size`); a video on
//          mobile data → waits (`cellular`), also below the value, except under
//          „Nie fragen"; asked → taken; a photo under „Immer fragen" counts
//          against the default, so the feed keeps its pictures; with
//          „Videos auch über mobile Daten laden" (3613) a video within the
//          value is taken on mobile data
//   [core] the head size: the sender's figure only where the chunk count agrees
//   [core] the receive bound at the real P2PManager: a held head gets NO buffer
//          (its chunks land nowhere); a taken one does
//   [core] the moment is filed without its medium and says what waits, with the
//          device to ask; the asked bytes with the SAME stamp fill it, and the
//          mark is gone; without an ask nothing is marked asked
//   [core] the same stamp without a waiting medium stays a duplicate (counter-probe)
//
// Runs as:  npx tsx tests/moment-media-receive.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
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

// Card 11: the moments' records of this device run in the core's cards module (4000a).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const R = await import("../src/app/lib/moment-media-receive.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const F = await import("../src/app/lib/auto-fetch-limit.ts");
const M = await import("../src/app/lib/moments.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const MB = 1024 * 1024;

// ── decision ────────────────────────────────────────────────────────────────
const d = (head, opts) => R.decideMomentMediaReceive(head, opts);
ok(F.autoFetchDefaultBytes() === 200 * MB, "the default value is 200 MB (the core's, 4933b)");
ok(d({ kind: "video", bytes: 150 * MB }, { cellular: false }) === "take", "a video below the default is taken on Wi-Fi");
ok(d({ kind: "video", bytes: 201 * MB }, { cellular: false }) === "size", "a video above the default waits (size)");
ok(d({ kind: "video", bytes: 5 * MB }, { cellular: true }) === "cellular", "a small video on mobile data waits (cellular)");
ok(d({ kind: "video", bytes: 5 * MB }, { cellular: true, limit: F.AUTO_FETCH_UNLIMITED }) === "take", "„Nie fragen“ asks for nothing, not even on mobile data");
ok(d({ kind: "video", bytes: 900 * MB, asked: true }, { cellular: true }) === "take", "an asked medium is taken whatever its size");
ok(d({ kind: "video", bytes: 1 * MB }, { cellular: false, limit: F.AUTO_FETCH_NONE }) === "size", "„Immer fragen“ holds every video");
ok(d({ kind: "photo", bytes: 300_000 }, { cellular: true, limit: F.AUTO_FETCH_NONE }) === "take", "„Immer fragen“ still shows a moment photo");
ok(d({ kind: "photo", bytes: 300 * MB }, { cellular: false, limit: F.AUTO_FETCH_NONE }) === "size", "…but not a huge one (bound by the default)");
ok(d({ kind: "video", bytes: 30 * MB }, { cellular: false, limit: 20 * MB }) === "size", "the person's own value decides");
// 3613: „Videos in Momenten auch über mobile Daten laden"
ok(R.loadVideoOnCellular() === false, "the mobile-data switch is off by default");
ok(d({ kind: "video", bytes: 5 * MB }, { cellular: true, videoOnCellular: true }) === "take", "switched on, a video within the value comes on mobile data");
ok(d({ kind: "video", bytes: 201 * MB }, { cellular: true, videoOnCellular: true }) === "size", "…but the value still holds");
R.saveVideoOnCellular(true);
ok(R.loadVideoOnCellular() === true && d({ kind: "video", bytes: 5 * MB }, { cellular: true }) === "take", "the stored switch is what the decision reads");
R.saveVideoOnCellular(false);
ok(d({ kind: "video", bytes: 5 * MB }, { cellular: true }) === "cellular", "switched off again, the video waits again");

// ── head size ───────────────────────────────────────────────────────────────
// 4931al: the size a head stands for is the core's (`momentrx` `headBytes`).
const { CoreCard: HB_CARD, queryCard: hbAsk } = await import("../src/app/lib/core/app-core.ts");
const headBytes = (totalChunks, mediaBytes) => hbAsk(HB_CARD.App, { momentrx: { q: "headBytes", a: JSON.stringify({ totalChunks, mediaBytes }) } });
// 5984s: the chunk is the core's (`sendtable` `chunk`), no web copy.
const upper = (n) => Math.ceil((n * hbAsk(HB_CARD.App, { sendtable: { q: "chunk", way: "sendMoment" } }) * 3) / 4);
ok(headBytes(100, upper(100) - 500) === upper(100) - 500, "an honest figure is used");
ok(headBytes(100_000, 1_000) === upper(100_000), "a small figure with many chunks is not believed");
ok(headBytes(10, undefined) === upper(10), "no figure: the chunk count is the size");

// ── receive bound at the manager ────────────────────────────────────────────
const m = new P2PManager();
const c = { roomId: "ICH:MIA" };
const heads = [];
m.onMomentMediaAdmit((roomId, head) => { heads.push(head); return head.bytes > 50 * MB ? "size" : "take"; });
const start = (id, totalChunks, extra = {}) =>
  JSON.stringify({ _t: "moment_start", momentId: id, moment: { id }, totalChunks, mediaKind: "video", ...extra });
ok(m.registerStartBuffer(c, "moment_start", start("big", 20_000, { sendId: "s1" })) === null
  && !m.momentBuffers.has("ICH:MIA|big"), "a head above the value gets no buffer");
ok(m.momentHeld.get("ICH:MIA|big")?.cause === "size" && m.momentHeld.get("ICH:MIA|big")?.sendId === "s1", "…it is recorded as held, with the transfer to stop");
await m.absorbMomentChunk(c, JSON.stringify({ _t: "moment_chunk", momentId: "big", idx: 0, data: "x".repeat(14_000) }));
ok(!m.momentBuffers.has("ICH:MIA|big"), "…and its chunks land nowhere");
ok(!!m.registerStartBuffer(c, "moment_start", start("small", 10)) && m.momentBuffers.has("ICH:MIA|small"), "a head within the value gets its buffer");
ok(heads[0]?.kind === "video" && heads[0]?.momentId === "big", "the decision sees kind and moment");
m.momentBuffers.clear(); m.momentHeld.clear();

// ── filed without its medium, filled by the asked bytes ─────────────────────
const at = new Date(Date.now() - 60_000).toISOString();
const moment = (id, extra = {}) => ({
  id, authorDeviceId: "MIA", authorName: "Mia", text: "Urlaub", createdAt: at, updatedAt: at,
  recipients: [{ deviceId: "ICH", name: "Ich" }], ...extra,
});
const find = (id) => M.loadMoments().find((x) => x.id === id);
ok(await M.applyReceivedMoment(moment("v1"), "MIA", { kind: "video", bytes: 300 * MB, cause: "size" }) === true, "a held moment is filed");
const w = find("v1")?.mediaWaiting;
ok(w?.kind === "video" && w?.bytes === 300 * MB && w?.cause === "size" && w?.peer === "MIA" && !w?.asked, "…saying what waits, how big, and whom to ask");
ok(!M.momentHasMedia(find("v1")), "…without a medium");
ok(!M.isMomentMediaAsked("v1"), "nothing is asked before the person says so");
ok(M.askMomentMedia("v1") && M.isMomentMediaAsked("v1"), "„laden“ marks it asked");
ok(M.momentsWaitingOn("MIA").some((x) => x.id === "v1"), "it waits on the device that delivered it");
ok(await M.applyReceivedMoment(moment("v1", { video: "data:video/mp4;base64,AAAA" }), "MIA") === true, "the asked bytes with the same stamp fill the moment");
ok(M.momentHasMedia(find("v1")) && !find("v1")?.mediaWaiting, "…the medium lies there and nothing waits any more");
ok(await M.applyReceivedMoment(moment("v1", { video: "data:video/mp4;base64,BBBB" }), "MIA") === false, "counter-probe: the same stamp again is a duplicate");
ok(await M.applyReceivedMoment(moment("p1"), "MIA") === true
  && await M.applyReceivedMoment(moment("p1", { photo: "data:image/jpeg;base64,AA" }), "MIA") === false, "counter-probe: without a waiting medium the same stamp stays a duplicate");

if (failed) { console.error(`\n${failed} rot`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
process.exit(0);
