// 4015g — the house's images and the group image run on the core (card 6 part
// 8g): `space-image-refs.ts`, `space-image-transfer.ts` and `group-avatar.ts`
// are adapters. This drives the real adapters over the real core with a fake
// house storage (the transport the image smokes use) and the real AES.
//
//   1 the ref store: saved, loaded, the own keys bounded to 20
//   2 receive hardening: another house's key, an oversized ref and a URL as group image are refused
//   3 the transfer: an icon uploaded and loaded on another device, the old own object deleted
//   4 a received ref is never deleted
//
// The whole load/retry flow stays proven by tests/space-image-load.smoke.mjs and
// tests/space-image-sync.smoke.mjs.
//
// MUTANT (tests/mutants/tests/house-images-adapter.smoke.mjs.patch):
// a received ref is deleted as well → ✗ 4.
//
// Lauf: npx tsx tests/house-images-adapter.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };
globalThis.fetch = async () => new Response("", { status: 404 });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const refs = await import("../src/app/lib/space-image-refs.ts");
const tr = await import("../src/app/lib/space-image-transfer.ts");
const av = await import("../src/app/lib/group-avatar.ts");
const { encryptBlob, generateKey, exportKeyB64, bytesToBase64 } = await import("../src/app/lib/room-task-attachments.ts");
const { loadAppearance, saveSpaces } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const settle = () => new Promise((r) => setTimeout(r, 20));

const S = "space-4015g";
const uuid = (d) => `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`;
const bucket = new Map();
const deletes = [];
tr.setImageTransportForTests({
  async upload(a) { bucket.set(a.storageKey, await a.encrypted.arrayBuffer()); return { provider: "custom-s3", storageKey: a.storageKey, folderId: "scfolder-1" }; },
  async download(a) { const c = bucket.get(a.storageKey); return c ? new Blob([c]) : null; },
  async delete(a) { deletes.push(a.storageKey); return true; },
});
saveSpaces([{ id: S, name: "Haus", members: [], attachmentCloudFolder: { folderId: "scfolder-1", providers: [{ position: 1, provider: "custom-s3" }] } }]);

// 1
refs.saveSpaceImageRefs(S, { iconLoadedKey: "x" });
ok(refs.loadSpaceImageRefs(S).iconLoadedKey === "x" && JSON.stringify(refs.loadSpaceImageRefs("none")) === "{}", "1 saved and loaded");
for (let i = 0; i < 30; i++) refs.rememberOwnImageKey(S, `k${i}`);
const own = refs.loadSpaceImageRefs(S).ownKeys;
ok(own.length === 20 && own[19] === "k29" && refs.isOwnImageKey(S, "k29") && !refs.isOwnImageKey(S, "k0"), "1 the own keys keep the newest 20");
refs.clearSpaceImageRefs(S);
ok(JSON.stringify(refs.loadSpaceImageRefs(S)) === "{}", "1 cleared");

// 2
const good = { storageKey: `space-images/${S}/${uuid("a")}`, provider: "custom-s3", keyB64: "k".repeat(44), ivB64: "i".repeat(16), size: 300, mime: "image/png" };
ok(refs.sanitizeSpaceImageRef(good, refs.MAX_ENCRYPTED_IMAGE_BYTES, S)?.storageKey === good.storageKey, "2 a good ref is taken");
ok(refs.sanitizeSpaceImageRef({ ...good, storageKey: `space-images/other/${uuid("a")}` }, refs.MAX_ENCRYPTED_IMAGE_BYTES, S) === undefined, "2 another house's key is refused");
ok(refs.sanitizeSpaceImageRef({ ...good, size: refs.MAX_ENCRYPTED_IMAGE_BYTES + 1 }, refs.MAX_ENCRYPTED_IMAGE_BYTES, S) === undefined, "2 an oversized ref is refused");
ok(av.acceptGroupAvatar("https://tracker.example/p.png") === undefined && av.acceptGroupAvatar("") === "" && av.acceptGroupName("  Familie ") === "Familie", "2 a URL is no group image; the name is trimmed");

// 3
const icon = (t) => `data:image/png;base64,${Buffer.from(t).toString("base64")}`;
const first = await tr.uploadSpaceIcon(S, icon("one"), "dev-a");
const second = await tr.uploadSpaceIcon(S, icon("two"), "dev-a");
await settle();
ok(deletes.length === 1 && deletes[0] === first.storageKey, "3 the old own icon is deleted", JSON.stringify(deletes));
ok(refs.loadSpaceImageRefs(S).iconLoadedKey === second.storageKey, "3 the new icon counts as loaded here");
// The same ref on another device: loaded once into the appearance.
const raw = store.get("aregoland_space_image_refs");
store.set("aregoland_space_image_refs", "{}");
refs.applyIncomingImageRefs(S, { icon: JSON.parse(raw)[S].icon });
await tr.ensureSpaceImagesLoaded(S, "dev-b");
ok(loadAppearance(S).icon?.value === icon("two"), "3 another device loads and decrypts it", JSON.stringify(loadAppearance(S).icon));

// 4
deletes.length = 0;
const key = await generateKey();
const iv = crypto.getRandomValues(new Uint8Array(12));
const cipher = await encryptBlob(new Blob([new TextEncoder().encode("theirs")]), key, iv);
const theirs = { ...good, storageKey: `space-images/${S}/${uuid("c")}`, keyB64: await exportKeyB64(key), ivB64: bytesToBase64(iv), size: cipher.byteLength };
bucket.set(theirs.storageKey, cipher);
refs.applyIncomingImageRefs(S, { icon: theirs });
tr.dropSpaceIconRef(S);
await settle();
ok(deletes.length === 0 && !refs.loadSpaceImageRefs(S).icon, "4 a received ref is dropped, never deleted", JSON.stringify(deletes));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
