// Smoke for the small feed entry (1490bi, card 11.8 „Storage form").
//
// Every moment carried its whole recipient list — about 7,200 characters per
// entry in a group of 100, the same list again on every moment, in the feed AND
// in every offline line's outbox. Now each list is stored once and the entries
// point at it.
//
// Held here:
//   [core] what loadMoments / loadMomentPending hand out is unchanged — the
//          whole recipient list, in the same order
//   [core] stored, a 100-person entry no longer carries the list (and a 2-person
//          entry keeps its own, the pointer would cost as much)
//   [core] one list for many moments of the group; a changed membership is a
//          second list, never a mix-up of the two
//   [core] a pointer whose list is missing gives an empty list — sent to nobody,
//          shown in no group, never someone else's list
//   [core] the daily sweep drops lists nothing points at, and keeps the rest
//   [measure] the two walls of a 100-person group under a 5 MiB store:
//          moments in the feed, and posts while 99 members are offline
//
// Runs as:  npx tsx tests/moment-recipient-lists.smoke.mjs

const FULL = 5 * 1024 * 1024;
let CAP = FULL;
const store = new Map();
let capped = false;
const used = () => { let n = 0; for (const [k, v] of store) n += k.length + v.length; return n; };
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    const s = String(v);
    if (capped && used() - (store.has(k) ? k.length + store.get(k).length : 0) + k.length + s.length > CAP) {
      const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
    }
    store.set(k, s);
  },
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

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const M = await import("../src/app/lib/moments.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const ME = "AL7Q2K9M4X8P3V6T1R5N0H2J8";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich" }));
const id = (i) => `AL${String(i).padStart(4, "0")}Q2K9M4X8P3V6T1R5N0H`;
const people = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ deviceId: id(from + i), name: `Mitglied Nummer ${from + i}` }));
const GROUP = "group-" + "e".repeat(24);
const BIG = people(99);
const rawFeed = () => JSON.parse(store.get("aregoland_moments") ?? "[]");
const lists = () => JSON.parse(store.get("aregoland_moments_recipients") ?? "{}");

async function post(text, recipients = BIG) {
  const r = await M.addOwnMoment({ authorDeviceId: ME, authorName: "Ich", text, recipients, groupId: GROUP });
  return "done" in r ? r.done : null;
}

// ── handed out unchanged, stored small ─────────────────────────────────────
const a = await post("Erster");
const b = await post("Zweiter");
const small = await post("Zu zweit", people(2, 500));
const loaded = M.loadMoments();
ok(JSON.stringify(loaded.find((m) => m.id === a.id)?.recipients) === JSON.stringify(BIG), "loadMoments hands out the whole list, in order");
const stored = rawFeed().find((m) => m.id === a.id);
ok(stored && !("recipients" in stored) && typeof stored.recipientsRef === "string", "stored, the 100-person entry carries a pointer, not the list");
ok(rawFeed().find((m) => m.id === b.id)?.recipientsRef === stored.recipientsRef && Object.keys(lists()).length === 1, "two moments of the group share ONE list");
ok(Array.isArray(rawFeed().find((m) => m.id === small.id)?.recipients), "a 2-person entry keeps its own list");
ok(JSON.stringify(stored).length < 600, `a stored 100-person entry is small (${JSON.stringify(stored).length} chars)`);

// A changed membership: a second list, both moments keep theirs.
const c = await post("Nach dem Wechsel", people(98, 1));
ok(Object.keys(lists()).length === 2, "a changed membership is a second list");
ok(M.loadMoments().find((m) => m.id === a.id)?.recipients.length === 99
  && M.loadMoments().find((m) => m.id === c.id)?.recipients[0].deviceId === id(1), "each moment keeps its own list");

// ── outbox ──────────────────────────────────────────────────────────────────
// 4348c: the queue lies in the travelling pot — a waiting post carries NO list
// there (neither the list nor a pointer into this device's table); it is filled
// from the feed's copy of the moment when the queue is read.
const LINE = `${ME}:room-x`;
ok(M.addMomentPending(LINE, { kind: "post", momentId: a.id, moment: M.loadMoments().find((m) => m.id === a.id) }), "a post waits in a line");
const rawItem = JSON.parse(store.get("aregoland_delivery_queue")).find((o) => o.order?.item?.kind === "post")?.order.item;
ok(rawItem && !("recipients" in rawItem.moment) && !("recipientsRef" in rawItem.moment), "stored, the waiting post carries no list (and no pointer into the table)");
ok(JSON.stringify(M.loadMomentPending(LINE).find((x) => x.kind === "post")?.moment.recipients) === JSON.stringify(BIG), "loadMomentPending hands it out whole");

// ── a missing list ──────────────────────────────────────────────────────────
const feed = rawFeed();
feed.push({ ...feed[0], id: "moment-lost", recipientsRef: "rl-nowhere" });
store.set("aregoland_moments", JSON.stringify(feed));
ok(JSON.stringify(M.loadMoments().find((m) => m.id === "moment-lost")?.recipients) === "[]", "a pointer to a missing list gives an empty list");

// ── the sweep ───────────────────────────────────────────────────────────────
M.removeMomentLocal("moment-lost");
const t = lists(); t["rl-orphan"] = people(5, 900); store.set("aregoland_moments_recipients", JSON.stringify(t));
await M.sweepOrphanedMomentMedia();
ok(!("rl-orphan" in lists()) && stored.recipientsRef in lists(), "the daily sweep drops an unused list and keeps the used ones");

// ── measure: the two walls of a 100-person group ───────────────────────────
for (const k of [...store.keys()]) if (k.startsWith("aregoland_moments")) store.delete(k);
capped = true;
const room = (i) => `${ME}:${id(i)}`;
let feedCount = 0;
for (;;) { if (!(await post(`Feed ${feedCount}`))) break; feedCount++; if (feedCount >= 200) break; }
const perEntry = Math.round((store.get("aregoland_moments")?.length ?? 0) / Math.max(1, feedCount));
console.log(`MEASURE feed: ${feedCount} moments fit before the cap of 200 moved anything (${perEntry} chars per stored entry)`);
ok(feedCount === 200, "200 moments of a 100-person group fit in the feed");

for (const k of [...store.keys()]) if (k.startsWith("aregoland_moments") || k === "aregoland_delivery_queue") store.delete(k);
// 5222: the queue of all lines is ONE stored text (4348c), and every waiting
// post rewrites it whole — a call costs ~70 ms per MiB already lying there, so
// filling the 5 MiB store for real (≈6,600 calls) took ~20 minutes and looked
// like a hang. Measured for real: 10 posts on 99 lines; each post adds the same
// bytes (one order per member), so the wall is projected from that. That the
// wall then REFUSES (false, no throw, nothing pushed out) is held below with
// the cap lowered to just above what lies there.
const MEASURED = 10;
let posts = 0, stoppedAt = null;
const before = used();
outer: for (;;) {
  const m = await post(`Offline ${posts}`);
  if (!m) { stoppedAt = "feed"; break; }
  for (let r = 0; r < 99; r++) {
    if (!M.addMomentPending(room(r), { kind: "post", momentId: m.id, moment: m })) { stoppedAt = `line ${r + 1}`; break outer; }
  }
  posts++;
  if (posts >= MEASURED) break;
}
ok(posts === MEASURED && stoppedAt === null, `${MEASURED} posts on 99 offline lines wait without hitting the wall`);
const perPost = (used() - before) / Math.max(1, posts);
const projected = posts + Math.floor((FULL - used()) / perPost);
console.log(`MEASURE outbox: ${Math.round(perPost)} chars per post on 99 lines → about ${projected} posts while 99 members are offline before the 5 MiB store is full (the per-line cap of 200 is not reached)`);

// The wall itself: room for about half a post more — the next post fills some
// lines and is refused (false) on the rest, and what waited stays.
const queueBefore = JSON.parse(store.get("aregoland_delivery_queue") ?? "[]").length;
CAP = used() + Math.floor(perPost / 2);
const last = await post(`Offline ${posts}`);
let refusedAt = null;
if (last) for (let r = 0; r < 99; r++) if (!M.addMomentPending(room(r), { kind: "post", momentId: last.id, moment: last })) { refusedAt = r + 1; break; }
ok(refusedAt !== null && refusedAt > 1, `at the full store the post is refused (false) at line ${refusedAt}, not thrown`);
ok(JSON.parse(store.get("aregoland_delivery_queue") ?? "[]").length >= queueBefore, "the posts that waited are not pushed out at the wall");
CAP = FULL;
posts = projected;
ok(posts >= 50, "far more than 7 posts while 99 members are offline");

if (failed) { console.error(`\n${failed} rot`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
process.exit(0);
