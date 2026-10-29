// Smoke for the small version and the original (1490be, card 11.9).
//
// Held here:
//   [core] the receive bound takes a small version in by itself — but only a
//          head within MOMENT_SMALL_MAX_BYTES; a „small" head that announces a
//          huge medium goes through the decision like any other
//   [core] a small version is filed as the moment's medium, marked small, and
//          the original waits at the sender with its size
//   [core] the original with the same stamp replaces it; the small version
//          stays on as its preview; nothing waits any more
//   [core] a second small version with the same stamp is a duplicate
//   [core] „Bleibt klein" from the author: small, and nothing waits — there is
//          no original to ask for
//   [core] the wire copy of a moment carries none of this device's own media state
//   [core] „Bleibt klein" without a small version (none could be made) refuses
//          with its own reason instead of sharing the original silently
//   [core] „Original immer holen" is off by default
//   [core] 1490bd: the small version lies in its own record beside the medium,
//          readable without the medium; the size stands on the entry; the
//          wire copy carries neither; the orphan sweep keeps the small record
//          as long as its medium is referenced; dropping takes both
//   [core] 1490bd: an incoming medium reports its progress once per percent
//
// Runs as:  npx tsx tests/moment-small-original.smoke.mjs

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

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const R = await import("../src/app/lib/moment-media-receive.ts");
const M = await import("../src/app/lib/moments.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const { getMomentMedia } = await import("../src/app/lib/moment-media.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// ── the receive bound ───────────────────────────────────────────────────────
const m = new P2PManager();
const c = { roomId: "ICH:MIA" };
let asked = 0;
m.onMomentMediaAdmit(() => { asked++; return "size"; });
const start = (id, totalChunks, extra = {}) =>
  JSON.stringify({ _t: "moment_start", momentId: id, moment: { id }, totalChunks, mediaKind: "video", ...extra });
ok(!!m.registerStartBuffer(c, "moment_start", start("s1", 5, { mediaForm: "small", originalBytes: 300_000_000 }))
  && asked === 0 && m.momentBuffers.get("ICH:MIA|s1")?.small?.originalBytes === 300_000_000, "a small version is taken in by itself, with the original's size");
ok(m.registerStartBuffer(c, "moment_start", start("s2", 100_000, { mediaForm: "small" })) === null && asked === 1,
  "a „small“ head that announces a huge medium goes through the decision");
m.momentBuffers.clear(); m.momentHeld.clear();

// ── filed small, filled by the original ─────────────────────────────────────
const at = new Date(Date.now() - 60_000).toISOString();
const moment = (id, extra = {}) => ({
  id, authorDeviceId: "MIA", authorName: "Mia", text: "Urlaub", createdAt: at, updatedAt: at,
  recipients: [{ deviceId: "ICH", name: "Ich" }], ...extra,
});
const find = (id) => M.loadMoments().find((x) => x.id === id);
const SMALL = "data:image/jpeg;base64,c21hbGw=";
ok(await M.applyReceivedMoment(moment("v1", { photo: SMALL }), "MIA", undefined, { kind: "video", originalBytes: 300_000_000 }) === true, "a small version is filed");
const v1 = find("v1");
ok(v1?.mediaSmall === true && v1?.mediaKind === "video" && M.momentHasMedia(v1), "…as the moment's medium, marked small, of the kind the moment holds");
ok(v1?.mediaWaiting?.cause === "small" && v1.mediaWaiting.bytes === 300_000_000 && v1.mediaWaiting.peer === "MIA", "…and the original waits at the sender, with its size");
ok(M.momentsWaitingOn("MIA").some((x) => x.id === "v1"), "it waits on the device that sent it");
ok(await M.applyReceivedMoment(moment("v1", { photo: SMALL }), "MIA", undefined, { kind: "video", originalBytes: 300_000_000 }) === false, "a second small version with the same stamp is a duplicate");
ok(await M.applyReceivedMoment(moment("v1", { video: "data:video/mp4;base64,b3JpZ2luYWw=" }), "MIA") === true, "the original with the same stamp is taken");
const v1b = find("v1");
ok(!v1b?.mediaSmall && !v1b?.mediaWaiting && v1b?.mediaKind === "video", "…it replaces the small version, nothing waits any more");
const rec = await getMomentMedia(v1b.mediaId);
const smallRec = await getMomentMedia(M.momentSmallId(v1b.mediaId));
ok(rec?.dataUrl?.startsWith("data:video/mp4") && smallRec?.dataUrl === SMALL, "…and the small version stays on in its own record (1490bd)");
const wire = await M.momentSmallForWire(v1b);
ok(wire?.small === SMALL && wire.kind === "video" && wire.originalBytes > 0, "the holder of the original hands out the small version and the original's size");

// ── „Bleibt klein" ──────────────────────────────────────────────────────────
ok(await M.applyReceivedMoment(moment("k1", { photo: SMALL, keepsSmall: true }), "MIA", undefined, { kind: "photo", originalBytes: 0 }) === true, "a moment kept small is filed");
ok(find("k1")?.mediaSmall === true && find("k1")?.keepsSmall === true && !find("k1")?.mediaWaiting, "…small, and nothing waits — there is no original");

// ── the wire copy ───────────────────────────────────────────────────────────
const out = await M.inlineMomentMedia({ ...v1b, mediaSmall: true, mediaWaiting: v1.mediaWaiting });
ok(out && !("mediaSmall" in out) && !("mediaWaiting" in out) && !("mediaId" in out), "the wire copy carries none of this device's media state");

// ── the author's side ───────────────────────────────────────────────────────
const refused = await M.addOwnMoment({ authorDeviceId: "ICH", authorName: "Ich", text: "", photo: "data:image/jpeg;base64,AAAA", recipients: [{ deviceId: "MIA", name: "Mia" }], keepSmall: true });
ok("blocked" in refused && refused.blocked === "nosmall", "„Bleibt klein“ without a small version refuses with its own reason");
const plain = await M.addOwnMoment({ authorDeviceId: "ICH", authorName: "Ich", text: "", photo: "data:image/jpeg;base64,AAAA", recipients: [{ deviceId: "MIA", name: "Mia" }] });
ok("done" in plain && await M.momentSmallForWire(plain.done) === null, "without a small version a post goes out as before — the original to everyone");
ok(R.loadOriginalAlways() === false, "„Original immer holen“ is off by default");

// ── 1490bd: the small record ────────────────────────────────────────────────
const MM = await import("../src/app/lib/moment-media.ts");
const ext = await M.externalizeMomentMedia({ ...moment("e1"), video: "data:video/mp4;base64,AAAAAAAA" }, SMALL);
ok(ext.mediaId && (await MM.getMomentMedia(M.momentSmallId(ext.mediaId)))?.dataUrl === SMALL, "the small version lies in its own record beside the medium");
ok(await M.readMomentSmallUrl(ext) === SMALL, "…and is read without the medium");
ok(ext.mediaBytes === 6, "the size of what is stored stands on the entry");
const wire2 = await M.inlineMomentMedia(ext);
ok(wire2 && !("mediaBytes" in wire2), "the wire copy carries no size of this device");
// The sweep keeps the small record while the medium is referenced (a moment in the feed points at it).
const feedNow = JSON.parse(store.get("aregoland_moments") ?? "[]");
store.set("aregoland_moments", JSON.stringify([...feedNow, ext]));
await M.sweepOrphanedMomentMedia();
ok(!!(await MM.getMomentMedia(M.momentSmallId(ext.mediaId))), "the orphan sweep keeps a small record whose medium is referenced");
ok(M.removeMomentLocal("e1"), "the moment goes");
await new Promise((r) => setTimeout(r, 50));
ok(!(await MM.getMomentMedia(ext.mediaId)) && !(await MM.getMomentMedia(M.momentSmallId(ext.mediaId))), "dropping its medium takes the small version with it");

// ── 1490bd: progress ────────────────────────────────────────────────────────
const pm = new P2PManager();
const reports = [];
pm.onMomentMediaProgress((id, received, total) => reports.push([id, received, total]));
pm.registerStartBuffer({ roomId: "ICH:MIA" }, "moment_start", start("p1", 250, { mediaKind: "photo" }));
for (let i = 0; i < 249; i++) await pm.absorbMomentChunk({ roomId: "ICH:MIA" }, JSON.stringify({ _t: "moment_chunk", momentId: "p1", idx: i, data: "x" }));
ok(reports.length >= 98 && reports.length <= 100 && reports.every(([id, , total]) => id === "p1" && total === 250), `an incoming medium reports once per percent (${reports.length} reports for 249 of 250 chunks)`);

if (failed) { console.error(`\n${failed} rot`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
process.exit(0);
