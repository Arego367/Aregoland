// House images (icon + emoji bundle): load / retry / delete rules — regression net.
//
// Covered:
//   • a newer ref that arrives while a download runs is loaded right after it
//     (no wait for the next sync);
//   • a ref that fails for good (decrypt error) is marked and NOT downloaded
//     again on every sync; a transient failure waits before the next try;
//   • replacing/dropping an image deletes the old object only when this device
//     uploaded it (a received ref is never deleted);
//   • 3475: no platform storage — an old ref without `provider` is marked as
//     failed for good (no hang, no retry), an upload into a house without its
//     own storage is refused before anything is stored, the founder's start-up
//     retry does nothing without house storage and re-uploads an image whose
//     ref still points at the former platform bucket once storage is set up;
//   • custom-emoji sanitize: mime is taken from the data URL (a wrong label is corrected, not dropped), and the
//     sum of all emojis is capped.
//
// Runs as:  npx tsx tests/space-image-load.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };

const {
  ensureSpaceImagesLoaded, dropSpaceIconRef, uploadSpaceIcon, migrateLocalImagesToRefs, setImageTransportForTests,
} = await import("../src/app/lib/space-image-transfer.ts");
const { HouseStorageMissingError } = await import("../src/app/lib/room-task-attachments.ts");
const { applyIncomingImageRefs, loadSpaceImageRefs, rememberOwnImageKey } = await import("../src/app/lib/space-image-refs.ts");
const { encryptBlob, generateKey, exportKeyB64, bytesToBase64 } = await import("../src/app/lib/room-task-attachments.ts");
const { sanitizeCustomEmojis, MAX_CUSTOM_EMOJIS_TOTAL_CHARS } = await import("../src/app/lib/space-custom-emojis.ts");
const { loadAppearance, saveAppearance, saveSpaces } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SPACE = "space-image-load-test";
const uuid = (d) => `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`;
const KEY = (d) => `space-images/${SPACE}/${uuid(d)}`;

// Objects in a fake house storage: storageKey -> ciphertext; hooks per download.
// The house-storage transport is swapped for the fake (the real one needs a
// bridge's storage secret); no server is ever asked.
const bucket = new Map();
const downloads = [];
const deletes = [];
const uploads = [];
const fetched = [];
let onDownload = null;
globalThis.fetch = async (url) => { fetched.push(String(url)); return new Response("", { status: 404 }); };
setImageTransportForTests({
  async upload(args) {
    uploads.push(args.storageKey);
    bucket.set(args.storageKey, await args.encrypted.arrayBuffer());
    return { provider: "custom-s3", storageKey: args.storageKey, folderId: "folder-1" };
  },
  async download(args) {
    downloads.push(args.storageKey);
    if (onDownload) await onDownload(args.storageKey);
    const c = bucket.get(args.storageKey);
    return c ? new Blob([c]) : null; // null = no bridge online (transient)
  },
  async delete(args) {
    deletes.push(args.storageKey);
    return true;
  },
});

async function makeRef(d, text, opts = {}) {
  const key = await generateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await encryptBlob(new Blob([new TextEncoder().encode(text)]), key, iv);
  if (!opts.missing) bucket.set(KEY(d), cipher);
  return {
    storageKey: KEY(d),
    keyB64: opts.badKey ? await exportKeyB64(await generateKey()) : await exportKeyB64(key),
    ivB64: bytesToBase64(iv), size: cipher.byteLength, mime: "image/png",
    ...(opts.platform ? {} : { provider: "custom-s3", folderId: "folder-1" }),
    uploadedBy: "founder", uploadedAt: "2026-10-01T00:00:00.000Z",
  };
}

// ── 1. Newer ref during a running download ──────────────────────────────────
const r1 = await makeRef("1", "icon-one");
const r2 = await makeRef("2", "icon-two");
applyIncomingImageRefs(SPACE, { icon: r1 });
onDownload = async (k) => {
  if (k === r1.storageKey) {
    // A sync with a newer icon lands while r1 is still downloading.
    applyIncomingImageRefs(SPACE, { icon: r2 });
    void ensureSpaceImagesLoaded(SPACE, "viewer");
  }
};
await ensureSpaceImagesLoaded(SPACE, "viewer");
onDownload = null;
ok(loadSpaceImageRefs(SPACE).iconLoadedKey === r2.storageKey, "newer ref that arrived during the download is loaded in the same run");
ok(loadAppearance(SPACE).icon?.value === `data:image/png;base64,${btoa("icon-two")}`, "the stored icon is the newer one, not the stale one");

// ── 2. Permanent failure: marked, not re-downloaded per sync ────────────────
const r3 = await makeRef("3", "icon-three", { badKey: true });
applyIncomingImageRefs(SPACE, { icon: r3 });
downloads.length = 0;
await ensureSpaceImagesLoaded(SPACE, "viewer");
ok(loadSpaceImageRefs(SPACE).iconFailedKey === r3.storageKey, "undecryptable ref is marked as failed");
await ensureSpaceImagesLoaded(SPACE, "viewer");
await ensureSpaceImagesLoaded(SPACE, "viewer");
ok(downloads.filter((k) => k === r3.storageKey).length === 1, "failed ref is not downloaded again on later syncs");

// ── 3. Transient failure: waits before the next try ─────────────────────────
const r4 = await makeRef("4", "icon-four", { missing: true });
applyIncomingImageRefs(SPACE, { icon: r4 });
downloads.length = 0;
await ensureSpaceImagesLoaded(SPACE, "viewer");
await ensureSpaceImagesLoaded(SPACE, "viewer");
ok(downloads.filter((k) => k === r4.storageKey).length === 1, "transient failure (no bridge) is not retried at once on the next sync");
ok(loadSpaceImageRefs(SPACE).iconFailedKey !== r4.storageKey, "transient failure is not marked as permanent");

// ── 4. Delete only own uploads ──────────────────────────────────────────────
deletes.length = 0;
dropSpaceIconRef(SPACE);               // r4 arrived via sync
await new Promise((r) => setTimeout(r, 20));
ok(deletes.length === 0, "dropping a RECEIVED icon ref deletes nothing in the bucket");
const r5 = await makeRef("5", "own");
applyIncomingImageRefs(SPACE, { icon: r5 });
rememberOwnImageKey(SPACE, r5.storageKey);
dropSpaceIconRef(SPACE);
await new Promise((r) => setTimeout(r, 20));
ok(deletes.length === 1 && deletes[0] === r5.storageKey, "dropping an OWN icon ref deletes exactly that object");

// ── 4b. Old platform ref (3475) ─────────────────────────────────────────────
const r6 = await makeRef("6", "old-platform", { platform: true });
applyIncomingImageRefs(SPACE, { icon: r6 });
downloads.length = 0;
await ensureSpaceImagesLoaded(SPACE, "viewer");
await ensureSpaceImagesLoaded(SPACE, "viewer");
ok(loadSpaceImageRefs(SPACE).iconFailedKey === r6.storageKey, "ref without provider (former platform bucket) is marked as failed");
ok(downloads.length === 0 && fetched.length === 0, "nothing is fetched for it, not even once");
deletes.length = 0;
rememberOwnImageKey(SPACE, r6.storageKey);
dropSpaceIconRef(SPACE);
await new Promise((r) => setTimeout(r, 20));
ok(deletes.length === 0 && fetched.length === 0, "dropping an own old platform ref asks nobody to delete");

// ── 4c. No house storage: refused before anything is stored (3475) ─────────
const HOUSE = "space-image-no-storage";
const iconUrl = `data:image/png;base64,${btoa("local-icon")}`;
saveAppearance(HOUSE, { icon: { type: "image", value: iconUrl } });
uploads.length = 0;
let refused = null;
try { await uploadSpaceIcon(HOUSE, iconUrl, "founder"); } catch (e) { refused = e; }
ok(refused instanceof HouseStorageMissingError, "house image into a house without storage -> HouseStorageMissingError");
ok(uploads.length === 0 && !loadSpaceImageRefs(HOUSE).icon, "nothing uploaded, no ref written");
await migrateLocalImagesToRefs(HOUSE, "founder");
ok(uploads.length === 0, "founder's start-up retry does nothing without house storage");
applyIncomingImageRefs(HOUSE, { icon: await makeRef("7", "old", { platform: true }) });
saveSpaces([{ id: HOUSE, name: "Haus", members: [], attachmentCloudFolder: { folderId: "folder-1", providers: [{ position: 1, provider: "custom-s3" }] } }]);
await migrateLocalImagesToRefs(HOUSE, "founder");
const healed = loadSpaceImageRefs(HOUSE).icon;
ok(uploads.length === 1 && healed?.provider === "custom-s3", "with house storage the founder re-uploads an image whose ref points at the former platform bucket");
ok(fetched.length === 0, "no server was asked in any of this");

// ── 5. Emoji sanitize ───────────────────────────────────────────────────────
const pngUrl = "data:image/png;base64," + "A".repeat(1000);
const base = { id: "e1", shortcode: "logo", imageData: pngUrl, mime: "image/png" };
ok(sanitizeCustomEmojis([base], SPACE).length === 1, "PNG data URL with mime image/png is accepted");
{
  // Older clients stored mime "image/webp" for a PNG (Safari has no WEBP encoder): keep it, typed as PNG.
  const legacy = sanitizeCustomEmojis([{ ...base, mime: "image/webp" }], SPACE);
  ok(legacy.length === 1 && legacy[0].mime === "image/png", "webp-labelled PNG data URL survives as image/png");
  const noLabel = sanitizeCustomEmojis([{ ...base, mime: undefined }], SPACE);
  ok(noLabel.length === 1 && noLabel[0].mime === "image/png", "missing mime label is taken from the data URL");
}
ok(sanitizeCustomEmojis([{ ...base, imageData: "data:image/svg+xml;base64,PHN2Zz4=" , mime: "image/png" }], SPACE).length === 0, "SVG data URL under a PNG label is dropped");
ok(sanitizeCustomEmojis([{ ...base, imageData: "data:image/png;base64,<script>" }], SPACE).length === 0, "non-base64 body is dropped");
const big = "data:image/png;base64," + "A".repeat(200_000);
const many = Array.from({ length: 200 }, (_, i) => ({ id: `e${i}`, shortcode: `s${i}`, imageData: big, mime: "image/png" }));
const kept = sanitizeCustomEmojis(many, SPACE);
const total = kept.reduce((n, e) => n + e.imageData.length, 0);
ok(kept.length > 0 && kept.length < 200 && total <= MAX_CUSTOM_EMOJIS_TOTAL_CHARS, `total size is capped (${kept.length} of 200 kept, ${total} chars)`);

console.log("");
if (failed > 0) {
  console.error(`${failed} check(s) red`);
  process.exit(1);
}
console.log("space-image-load.smoke: all green");
