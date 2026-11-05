// 4013d — a room task's attachment record rules run on the core (card 6
// part 6d): the record rules of `room-task-attachments.ts` are adapters.
// This drives the real adapters over the real core.
//
//   1 a good record comes back clean (extra fields gone, absent optional ones absent)
//   2 another house's key, an active type, no size: `undefined`
//   3 the safe type, image and PDF, and the house a storage key names
//   4 the receive path takes the core's own check: a task carrying another house's record is refused
//
// MUTANT (tests/mutants/tests/house-room-attachments-adapter.smoke.mjs.patch):
// the adapter hands back the record as it came → ✗ 1 and ✗ 2.
//
// Lauf: npx tsx tests/house-room-attachments-adapter.smoke.mjs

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
const A = await import("../src/app/lib/room-task-attachments.ts");
const T = await import("../src/app/lib/room-tasks.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-smoke";
const good = { id: "att-1", s3Key: `room-task-attachments/${S}/att-1`, mimeType: "image/png", size: 10, keyB64: "a2V5", ivB64: "aXY=", uploadedBy: "u", extra: "weg" };

// 1
const clean = A.sanitizeIncomingRoomTaskAttachment(good, S);
ok(clean && clean.id === "att-1" && clean.fileName === "" && !("extra" in clean) && !("provider" in clean) && !("folderId" in clean), "1 a good record comes back clean", JSON.stringify(clean));

// 2
ok(A.sanitizeIncomingRoomTaskAttachment({ ...good, s3Key: "room-task-attachments/other/att-1" }, S) === undefined, "2 another house's key is refused");
ok(A.sanitizeIncomingRoomTaskAttachment({ ...good, mimeType: "image/svg+xml" }, S) === undefined, "2 an active type is refused");
ok(A.sanitizeIncomingRoomTaskAttachment({ ...good, size: 0 }, S) === undefined, "2 no size is refused");

// 3
ok(A.safeAttachmentMimeType("text/html") === "application/octet-stream" && A.safeAttachmentMimeType("image/png") === "image/png", "3 the safe type");
ok(A.isImageAttachment({ mimeType: "image/gif" }) && !A.isImageAttachment({ mimeType: "image/svg+xml" }) && A.isPdfAttachment({ mimeType: "application/pdf" }), "3 image and PDF by the safe type");
ok(A.spaceIdFromStorageKey(`room-task-attachments/${S}/x`) === S && A.spaceIdFromStorageKey("other/a/b") === "", "3 the house of a storage key");
ok(A.isAcceptedMimeType("application/pdf") && !A.isAcceptedMimeType("IMAGE/JPEG"), "3 the whitelist, exactly");

// 4
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: S, founderId: "f", members: [{ deviceId: "f", role: "founder" }] }]));
const now = new Date().toISOString();
const task = (att) => ({ id: "t-1", spaceId: S, title: "x", assignedTo: [], status: "open", createdBy: "f", createdAt: now, updatedAt: now, proofAttachment: att });
ok(!T.applyIncomingRoomTask(S, task({ ...good, s3Key: "room-task-attachments/other/att-1" }), "f"), "4 a task carrying another house's record is refused");
ok(T.applyIncomingRoomTask(S, task(good), "f") && T.getRoomTask(S, "t-1")?.proofAttachment?.extra === undefined, "4 a good one is kept, cleaned");

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
