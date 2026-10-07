// 2944ab / 2944d #21 / 3006a — how the reminder sync handles the server's
// answers to a set (src/app/lib/reminder-sync.ts, postWithRetry + syncOnce).
//
// The server takes a set only if its signed stamp is younger than the last one
// it took. Its refusals each need their own handling:
//   • 409 stale_sync — a younger set is there (another tab read the plan
//     later). Sending the SAME older list again with a new stamp would
//     overwrite the younger set (the 2944ab finding). The sync must read the
//     plan ONCE more and send what it reads then — and stop after that.
//   • 413 — the set is too large: send again with the nearer half (an
//     incomplete set wakes the next reminders, a refused one none).
//   • 400 timestamp_expired — if only the REMEMBERED stamp ran far ahead of the
//     clock, reset it to the clock once and resend; if the stamp is the clock
//     itself, a resend cannot help.
//
// HOLDS (real reminder-sync.ts + reminder-store.ts on an in-memory IndexedDB,
// fetch stubbed with a queue of answers, browser = web push):
//   A1  anchor: an accepted set is one POST and the sync reports success
//   S1  409 → exactly one more POST …
//   S2  … carrying the plan as READ AGAIN (a reminder added meanwhile is in it)
//   S3  … with a younger stamp, and the sync reports success
//   S4  409 twice → it stops after two POSTs and reports failure
//   S5  … and a failed set is not remembered: the same set goes out next time
//   L1  413 → a second POST with half the list
//   L2  … the nearest reminders, and the sync reports success
//   L3  413 every time → halves down to one entry and then gives up (3 POSTs)
//   E1  expired with the remembered stamp an hour ahead → one resend
//   E2  … whose stamp is back at the clock, and the sync reports success
//   E3  … and the remembered stamp is reset (not left an hour ahead)
//   E4  expired with a stamp AT the clock → no resend, failure
//   X1  any other refusal → no resend, failure
//
// Runs as:  npx tsx tests/reminder-sync-answers.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true, serviceWorker: {} }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// Web push is there: this device needs the server to wake it.
globalThis.PushManager = function PushManager() {};
globalThis.Notification = { permission: "granted" };

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB().indexedDB;

// ── fetch: answers from a queue, every POST recorded ────────────────────────
const posts = [];
let answers = [];
let onPost = null;
globalThis.fetch = async (url, init = {}) => {
  if (!String(url).includes("/push/reminders")) return { ok: true, status: 200, json: async () => ({}) };
  const body = JSON.parse(init.body);
  posts.push({ list: JSON.parse(body.reminders), ts: Date.parse(body.timestamp) });
  const a = answers.length ? answers.shift() : { status: 200 };
  if (onPost) await onPost(posts.length);
  return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => (a.error ? { error: a.error } : {}) };
};

const sync = await import("../src/app/lib/reminder-sync.ts");
const remStore = await import("../src/app/lib/reminder-store.ts");
const { readLocal, writeLocal } = await import("../src/app/lib/local-store.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const signingKey = { keyType: "jwk", privateKeyJwk: await crypto.subtle.exportKey("jwk", kp.privateKey) };
const DEVICE = "dev-smoke";
const H = 60 * 60_000;

/** A fresh scene: empty plan, no memory of a sent set, given reminders in the plan. */
async function scene(n, ans) {
  await sync.wipeDeviceReminderMirrors(); // forgets the last sent set
  // (the in-memory IndexedDB has no store.clear(), so empty the plan by hand)
  await remStore.removeReminders((await remStore.readAllReminders()).map((r) => r.eventId));
  const now = Date.now();
  const rs = [];
  for (let i = 0; i < n; i++) rs.push({ eventId: `ev-${n}-${i}-${now}`, title: "t", body: "", fireAt: now + (n - i) * H });
  await remStore.putReminders(rs);
  posts.length = 0;
  answers = ans;
  onPost = null;
  return rs;
}

// ── A1 ──────────────────────────────────────────────────────────────────────
await scene(2, [{ status: 200 }]);
let res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(res === true && posts.length === 1 && posts[0].list.length === 2,
  `A1 anchor: accepted set → one POST with the plan, success (${posts.length} posts, ${posts[0]?.list.length} entries)`);

// ── S1–S3: 409 once → plan read again ───────────────────────────────────────
await scene(2, [{ status: 409, error: "stale_sync" }, { status: 200 }]);
onPost = async (i) => {
  if (i === 1) await remStore.putReminder({ eventId: `late-${Date.now()}`, title: "t", body: "", fireAt: Date.now() + 5 * H });
};
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.length === 2, `S1 409 → exactly one more POST (${posts.length})`);
ok(posts[1]?.list.length === 3 && posts[0].list.length === 2,
  `S2 … carrying the plan read again (${posts[0]?.list.length} → ${posts[1]?.list.length} entries)`);
ok(posts[1]?.ts > posts[0]?.ts && res === true, `S3 … with a younger stamp, success (${res})`);

// ── S4/S5: 409 twice ────────────────────────────────────────────────────────
await scene(2, [{ status: 409, error: "stale_sync" }, { status: 409, error: "stale_sync" }, { status: 409 }, { status: 409 }]);
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.length === 2 && res === false, `S4 409 twice → stops after two POSTs, failure (${posts.length} posts, ${res})`);
posts.length = 0;
answers = [{ status: 200 }];
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.length === 1 && res === true, `S5 the refused set is not remembered — it goes out next time (${posts.length})`);

// ── L1–L3: 413 ──────────────────────────────────────────────────────────────
const rs = await scene(4, [{ status: 413 }, { status: 200 }]);
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.length === 2 && posts[0].list.length === 4 && posts[1].list.length === 2,
  `L1 413 → a second POST with half the list (${posts.map((p) => p.list.length).join(" → ")})`);
const nearest = rs.map((r) => r.fireAt).sort((a, b) => a - b).slice(0, 2);
ok(JSON.stringify(posts[1]?.list.map((e) => e.fireAt)) === JSON.stringify(nearest) && res === true,
  `L2 … the two nearest reminders, success (${res})`);
await scene(4, [{ status: 413 }, { status: 413 }, { status: 413 }, { status: 413 }, { status: 413 }]);
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.map((p) => p.list.length).join(",") === "4,2,1" && res === false,
  `L3 413 every time → 4, 2, 1 entries, then gives up (${posts.map((p) => p.list.length).join(",")}, ${res})`);

// ── E1–E4: timestamp_expired ────────────────────────────────────────────────
await scene(2, [{ status: 400, error: "timestamp_expired" }, { status: 200 }]);
writeLocal(sync.REMINDER_SYNC_STAMP_KEY, String(Date.now() + H));
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.length === 2, `E1 expired with the remembered stamp an hour ahead → one resend (${posts.length} posts)`);
ok(posts[0]?.ts > Date.now() + H / 2 && Math.abs(posts[1]?.ts - Date.now()) < 60_000 && res === true,
  `E2 … the resend carries the clock again, success (${res})`);
ok(Number(readLocal(sync.REMINDER_SYNC_STAMP_KEY)) < Date.now() + 60_000,
  "E3 … and the remembered stamp is no longer an hour ahead");
await scene(2, [{ status: 400, error: "timestamp_expired" }, { status: 200 }]);
writeLocal(sync.REMINDER_SYNC_STAMP_KEY, "0");
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.length === 1 && res === false, `E4 expired with the stamp at the clock → no resend, failure (${posts.length}, ${res})`);

// ── X1 ──────────────────────────────────────────────────────────────────────
await scene(2, [{ status: 400, error: "bad_signature" }, { status: 200 }]);
res = await sync.syncReminderSchedule(DEVICE, signingKey);
ok(posts.length === 1 && res === false, `X1 another refusal → no resend, failure (${posts.length}, ${res})`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
