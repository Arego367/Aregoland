// 4014d — the house chat's file frames, consent and the attachment records
// run on the core (card 6 part 7d): the record rules of `space-chat-files.ts`
// and `space-attachment-transfer.ts` are adapters. This drives the real
// adapters over the real core.
//
//   1 a piece for me passes, one for someone else or unsealed does not; a request is bound to its channel
//   2 a yes is kept and forgotten; it makes a large file fetch by itself
//   3 the wanted transfers are the chunked files without bytes
//   4 the attachment key, the chain of direct providers and the folder to address
//
// MUTANT (tests/mutants/tests/house-chat-files-adapter.smoke.mjs.patch):
// the piece door forgets whom the piece is for → ✗ 1.
//
// Lauf: npx tsx tests/house-chat-files-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const F = await import("../src/app/lib/space-chat-files.ts");
const A = await import("../src/app/lib/space-attachment-transfer.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const CH = "ch-general", ME = "a1", P = "b1";
const chunk = (o = {}) => ({ type: "space-chat-file-chunk", channelId: CH, msgId: "m-1", targetId: ME, senderId: P, idx: 0, enc: { iv: "i", ct: "c" }, ...o });

// 1
ok(F.acceptFileChunk(chunk(), CH, ME)?.enc?.algo === "aes-gcm-v1", "1 a piece for me passes");
ok(F.acceptFileChunk(chunk({ targetId: P }), CH, ME) === null && F.acceptFileChunk(chunk({ enc: undefined }), CH, ME) === null, "1 not for someone else, never unsealed");
ok(F.acceptFileWant({ type: "space-chat-file-want", channelId: "ch-news", msgId: "m", fileHash: "h", fromIdx: 0, requesterId: P }, CH) === null, "1 a request is bound to its channel");

// 2
const big = { id: "m-9", fileHash: "h", fileSize: 900 * 1024 * 1024 };
ok(!F.hasFileConsent(CH, "m-9") && !F.shouldAutoRequestFrom(CH, big, () => false), "2 without a yes, a large file waits");
F.rememberFileConsent(CH, "m-9");
ok(F.hasFileConsent(CH, "m-9") && F.shouldAutoRequestFrom(CH, big, () => false), "2 with a yes it fetches by itself");
F.forgetFileConsent(CH, "m-9");
ok(!F.hasFileConsent(CH, "m-9"), "2 forgotten");

// 3
localStorage.setItem("aregoland_space_chats", JSON.stringify({ [CH]: [{ id: "m-1", fileHash: "h" }, { id: "m-2", fileHash: "h", mediaId: "x" }, { id: "m-3" }] }));
const wanted = F.collectWantedFileTransfers();
ok(wanted instanceof Set && wanted.size === 1 && wanted.has(F.fileTransferId(CH, "m-1")), "3 the wanted transfers", JSON.stringify([...wanted]));

// 4
ok(A.attachmentStorageKey("space-1", "att-1") === "room-task-attachments/space-1/att-1", "4 the attachment key");
const folder = { folderId: "f-1", providers: [{ position: 2, provider: "s3" }, { position: 0, provider: "webdav" }, { position: 1, provider: "google-drive" }] };
const chain = A.attachmentChainFrom(folder, "k", (p) => p !== "webdav");
ok(chain?.candidates.map((c) => c.provider).join() === "google-drive,s3" && chain.folderId === "f-1", "4 the direct providers by position", JSON.stringify(chain));
ok(A.attachmentFolderIdIn(folder, "rec") === "rec" && A.attachmentFolderIdIn(folder) === "f-1" && A.attachmentFolderIdIn(null) === null, "4 the folder to address");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
