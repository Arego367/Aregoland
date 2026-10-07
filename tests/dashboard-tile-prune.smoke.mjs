// Smoke: the orphan prune of tile images (2942k) deletes only what the tile
// prefs, read IN FULL, no longer point to.
//
//   • a prefs write the store refused sits on the shelf (`writeLocal` →
//     `shelved`); the prune reads through the same door, so the image of a
//     tile whose `hasImage` lives only there stays
//   • prefs that cannot be read (locked storage, not JSON, not a list) are not
//     „no prefs": nothing is deleted
//   • prefs read in full do prune: an image no pref points to goes
//
// Browser stand-in for IndexedDB as a small hand-made fake (same pattern as
// chat-media-mirror — no fake-indexeddb dependency).
//
// Run:  npx tsx tests/dashboard-tile-prune.smoke.mjs

const store = new Map();
let refuseKey = null;
let locked = false;
globalThis.localStorage = {
  getItem: (k) => {
    if (locked) { const e = new Error("locked"); e.name = "SecurityError"; throw e; }
    return store.has(k) ? store.get(k) : null;
  },
  setItem: (k, v) => {
    if (refuseKey && k === refuseKey) { const e = new Error("full"); e.name = "QuotaExceededError"; e.code = 22; throw e; }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.dispatchEvent = () => true;

// ── IndexedDB fake: one object store, a cursor that can delete ───────────────
const images = new Map();
globalThis.indexedDB = {
  open() {
    const req = {};
    const db = {
      objectStoreNames: { contains: () => true },
      createObjectStore() {},
      transaction() {
        const tx = {};
        tx.objectStore = () => ({
          openCursor() {
            const creq = {};
            const keys = [...images.keys()];
            let i = 0;
            const step = () => queueMicrotask(() => {
              if (i >= keys.length) {
                creq.result = null;
                creq.onsuccess?.();
                queueMicrotask(() => tx.oncomplete?.());
                return;
              }
              const key = keys[i++];
              creq.result = { key, delete: () => images.delete(key), continue: step };
              creq.onsuccess?.();
            });
            step();
            return creq;
          },
        });
        return tx;
      },
    };
    queueMicrotask(() => { req.result = db; req.onsuccess?.(); });
    return req;
  },
};

const { pruneOrphanTileImages, saveDashboardTilePrefs, DASHBOARD_TILES_PREFIX } = await import("../src/app/lib/dashboard-tiles.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const PREFS_KEY = `${DASHBOARD_TILES_PREFIX}dev-test`;
store.set("aregoland_identity", JSON.stringify({ deviceId: "dev-test" }));
const seedImages = () => { images.clear(); images.set("menschen", "img-m"); images.set("calendar", "img-c"); };

// A refused prefs write is shelved — the prune must see it.
seedImages();
store.set(PREFS_KEY, JSON.stringify([{ id: "menschen", visible: true, hasImage: true }]));
refuseKey = PREFS_KEY;
saveDashboardTilePrefs([
  { id: "menschen", visible: true, hasImage: true },
  { id: "calendar", visible: true, hasImage: true },
]);
refuseKey = null;
await pruneOrphanTileImages();
ok(images.has("menschen") && images.has("calendar"), "a shelved prefs write keeps its tile image");
store.delete(PREFS_KEY);
saveDashboardTilePrefs([{ id: "menschen", visible: true, hasImage: true }, { id: "calendar", visible: true, hasImage: true }]);

// Unreadable prefs: nothing is deleted.
seedImages();
store.set(PREFS_KEY, "{not json");
await pruneOrphanTileImages();
ok(images.size === 2, "unparsable prefs: no image deleted");
store.set(PREFS_KEY, JSON.stringify({ menschen: { hasImage: true } }));
await pruneOrphanTileImages();
ok(images.size === 2, "prefs not a list: no image deleted");
store.set(PREFS_KEY, JSON.stringify([{ id: "menschen", visible: true, hasImage: true }]));
locked = true;
await pruneOrphanTileImages().catch(() => {});
locked = false;
ok(images.size === 2, "locked storage: no image deleted");

// Read in full: the image no pref points to goes, the other stays.
await pruneOrphanTileImages();
ok(images.has("menschen") && !images.has("calendar"), "prefs read in full prune the orphan only");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall dashboard-tile-prune checks passed");
