// Proof attachments: the type a decrypted attachment gets on THIS device is
// never the sender's claim as is — regression net.
//
// A room_task_upsert from any member carries the attachment record
// (mimeType, keyB64, ivB64, s3Key). A hostile member could set
// `mimeType: "image/svg+xml"` (or text/html) and encrypt an SVG with a
// <script>; "open" made a blob: URL with that type in a new tab -> script in
// the app origin. Now:
//   • decryptAttachment (the download's last step) builds the Blob with a
//     whitelisted type only, anything else becomes application/octet-stream;
//   • isImageAttachment / isPdfAttachment only hold for whitelisted types
//     (SVG is not an image here), so the UI opens nothing else in a tab;
//   • sanitizeIncomingRoomTaskAttachment drops malformed / foreign records;
//   • encryptBlob refuses a file above the bound BEFORE reading it;
//   • a house-stored attachment without recorded folder and no configured
//     folder throws AttachmentFolderMissingError (not "bridge offline");
//   • 3475: there is no platform storage any more — an old record without
//     `provider` throws AttachmentPlatformGoneError and asks no server, its
//     delete only drops the reference, and an upload into a house without its
//     own storage is refused before the file is read (HouseStorageMissingError).
//
// Runs as:  npx tsx tests/room-task-attachments-mime.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };

const {
  downloadRoomTaskAttachment,
  decryptAttachment,
  uploadRoomTaskAttachment,
  deleteRoomTaskAttachment,
  AttachmentPlatformGoneError,
  HouseStorageMissingError,
  isImageAttachment,
  isPdfAttachment,
  safeAttachmentMimeType,
  sanitizeIncomingRoomTaskAttachment,
  encryptBlob,
  generateKey,
  exportKeyB64,
  bytesToBase64,
  AttachmentTooLargeError,
  AttachmentFolderMissingError,
} = await import("../src/app/lib/room-task-attachments.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SPACE = "space-rta-test";
const ATT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

// ── 1. Type whitelist ───────────────────────────────────────────────────────
ok(safeAttachmentMimeType("image/png") === "image/png", "whitelisted type stays");
ok(safeAttachmentMimeType("application/pdf") === "application/pdf", "PDF stays");
for (const bad of ["image/svg+xml", "text/html", "application/xhtml+xml", "", undefined, 42]) {
  ok(safeAttachmentMimeType(bad) === "application/octet-stream", `not whitelisted -> octet-stream: ${String(bad)}`);
}
const svgRecord = { id: ATT_ID, s3Key: `room-task-attachments/${SPACE}/${ATT_ID}`, fileName: "x.svg", mimeType: "image/svg+xml", size: 100, keyB64: "k", ivB64: "i", uploadedBy: "a", uploadedAt: "" };
ok(isImageAttachment(svgRecord) === false, "SVG is NOT treated as an image (no new-tab open, no inline preview)");
ok(isImageAttachment({ ...svgRecord, mimeType: "image/png" }) === true, "PNG is an image");
ok(isPdfAttachment({ ...svgRecord, mimeType: "application/pdf" }) === true, "PDF is a PDF");
ok(isPdfAttachment({ ...svgRecord, mimeType: "text/html" }) === false, "HTML is neither image nor PDF (download path)");

// ── 2. Decrypt: Blob type is forced, not the record's claim ─────────────────
const key = await generateKey();
const iv = crypto.getRandomValues(new Uint8Array(12));
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const cipher = await encryptBlob(new Blob([svg]), key, iv);
const keyB64 = await exportKeyB64(key);
const ivB64 = bytesToBase64(iv);
const fetched = [];
globalThis.fetch = async (url) => { fetched.push(String(url)); return new Response("", { status: 404 }); };
const hostile = { ...svgRecord, keyB64, ivB64, size: cipher.byteLength };
const blob = await decryptAttachment(hostile, cipher);
ok(blob.type === "application/octet-stream", `hostile SVG decrypts to an octet-stream blob (got "${blob.type}")`);
const png = await decryptAttachment({ ...hostile, mimeType: "image/png" }, cipher);
ok(png.type === "image/png", "whitelisted type is kept on decrypt");

// ── 2b. No platform storage (3475) ──────────────────────────────────────────
let goneErr = null;
try { await downloadRoomTaskAttachment(hostile, "viewer"); } catch (e) { goneErr = e; }
ok(goneErr instanceof AttachmentPlatformGoneError, "old record without provider -> AttachmentPlatformGoneError");
await deleteRoomTaskAttachment(hostile);
ok(fetched.length === 0, "an old record's download and delete ask no server");
let fileRead = false;
const pickedProof = {
  name: "proof.jpg", type: "image/jpeg", size: 1000,
  arrayBuffer: async () => { fileRead = true; return new ArrayBuffer(1000); },
  slice: () => { fileRead = true; return new Blob([new Uint8Array(10)]); },
};
let storageErr = null;
try { await uploadRoomTaskAttachment({ spaceId: SPACE, file: pickedProof, uploadedBy: "me" }); } catch (e) { storageErr = e; }
ok(storageErr instanceof HouseStorageMissingError, "upload into a house without its own storage -> HouseStorageMissingError");
ok(!fileRead && fetched.length === 0, "the refused proof is not read and nothing is sent");

// ── 3. Folder missing is its own error ──────────────────────────────────────
let folderErr = null;
try {
  await downloadRoomTaskAttachment({ ...hostile, provider: "custom-s3" }, "viewer");
} catch (e) { folderErr = e; }
ok(folderErr instanceof AttachmentFolderMissingError, "house-stored attachment, no folder recorded or configured -> AttachmentFolderMissingError");

// ── 4. Shape check for incoming records ─────────────────────────────────────
const good = { ...hostile, mimeType: "image/jpeg", provider: "custom-s3", folderId: "scfolder-1" };
const clean = sanitizeIncomingRoomTaskAttachment(good, SPACE);
ok(clean?.s3Key === good.s3Key && clean?.folderId === "scfolder-1", "well-formed record survives with folderId");
ok(sanitizeIncomingRoomTaskAttachment(hostile, SPACE) === undefined, "record with non-whitelisted mimeType is dropped");
ok(sanitizeIncomingRoomTaskAttachment({ ...good, s3Key: `room-task-attachments/other/${ATT_ID}` }, SPACE) === undefined, "record of another house is dropped");
ok(sanitizeIncomingRoomTaskAttachment({ ...good, s3Key: `room-task-attachments/${SPACE}/../x` }, SPACE) === undefined, "record with '..' key is dropped");
ok(sanitizeIncomingRoomTaskAttachment({ ...good, size: -1 }, SPACE) === undefined, "record with bad size is dropped");
ok(sanitizeIncomingRoomTaskAttachment(null, SPACE) === undefined, "non-object is dropped");

// ── 5. Size bound before reading ────────────────────────────────────────────
let read = false;
const fakeHuge = { size: 200 * 1024 * 1024, arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } };
let sizeErr = null;
try { await encryptBlob(fakeHuge, key, iv); } catch (e) { sizeErr = e; }
ok(sizeErr instanceof AttachmentTooLargeError && !read, "file above the bound is refused before its bytes are read");

console.log("");
if (failed > 0) {
  console.error(`${failed} check(s) red`);
  process.exit(1);
}
console.log("room-task-attachments-mime.smoke: all green");
