// Drafts through the catch-up shelf (3199a, `0 App Module.md` 0.1.13).
//
// When the store is full, `writeDraft` lands on the shelf only (writeLocal
// shelves what the store refused). Before 3199a the draft was read and removed
// straight at `localStorage`, past the shelf:
//   • a draft typed while the store was full read back as empty;
//   • a draft emptied (sent) while it lay on the shelf came back as soon as
//     there was room again — sent text stood in the field once more;
//   • pruneDrafts never saw a stale draft on the shelf.
// Now read, removal and the sweep go through readLocal / dropLocal /
// listLocalKeys.
//
// Mutant (tests/mutants/tests/drafts-shelf.smoke.mjs.patch): the removal in
// writeDraft goes past the shelf again (`localStorage.removeItem`) -> red:
// the sent draft comes back once there is room.
//
// Runs as:  npx tsx tests/drafts-shelf.smoke.mjs

let full = false;
const store = new Map();
function quotaError() {
  const err = new Error("quota");
  err.name = "QuotaExceededError";
  return err;
}
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { if (full) throw quotaError(); store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = Object.assign(new EventTarget(), { localStorage: globalThis.localStorage });

const { readDraft, writeDraft, pruneDrafts, DRAFT_MAX_AGE_MS } = await import("../src/app/lib/drafts.ts");
const { writeLocal, localKey } = await import("../src/app/lib/local-store.ts");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✓ ${m}`); } else { fail++; console.error(`✗ ${m}`); } };

// Any write that gets through proves there is room again and retries the shelf.
const ROOM = localKey("aregoland_test_room_probe", { stays: "diagnostics", why: "test rig only" });
function roomAgain() {
  full = false;
  writeLocal(ROOM, String(Date.now()));
}

// 1. Typed while the store is full: the draft is on the shelf and reads back.
full = true;
writeDraft("chat:room-a", "halb getippt bei vollem Speicher");
ok(!store.has("aregoland_draft:chat:room-a"), "precondition: the full store refused the draft");
ok(readDraft("chat:room-a") === "halb getippt bei vollem Speicher", "a shelved draft reads back");

// 2. Sent while still full: the field is empty, the draft is gone — and stays
//    gone when room comes back.
writeDraft("chat:room-a", "");
ok(readDraft("chat:room-a") === "", "an emptied draft reads empty while the store is full");
roomAgain();
ok(readDraft("chat:room-a") === "", "the sent draft does not come back once there is room");
ok(!store.has("aregoland_draft:chat:room-a"), "nor does it land in the store");

// 3. A draft kept on the shelf lands in the store once there is room.
full = true;
writeDraft("chat:room-b", "bleibt stehen");
roomAgain();
ok(store.has("aregoland_draft:chat:room-b") && readDraft("chat:room-b") === "bleibt stehen",
  "a kept draft moves from the shelf into the store when room comes back");

// 4. The sweep sees a stale draft on the shelf.
const now = Date.now();
full = true;
writeDraft("chat:alt", "uralt");
const realNow = Date.now;
Date.now = () => now + DRAFT_MAX_AGE_MS + 60_000;
try {
  pruneDrafts(Date.now());
} finally {
  Date.now = realNow;
}
ok(readDraft("chat:alt") === "", "pruneDrafts removes a stale draft that lies on the shelf");
roomAgain();
ok(readDraft("chat:alt") === "" && !store.has("aregoland_draft:chat:alt"), "and it does not come back with room");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
