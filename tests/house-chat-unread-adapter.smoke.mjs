// 4014c — the house chat's unread mark and the report that travels on its
// own run on the core (card 6 part 7c): `space-chat-unread.ts` and
// `space-report-send.ts` are adapters. This drives the real adapters over the
// real core.
//
//   1 a channel never seen is seeded, not lit; a later message lights it; reading puts it out
//   2 a known gap lights it whatever the times say; forgetting takes mark and gap
//   3 the report message carries one report and the stale version
//   4 a received report: taken from the reporter, refused under another's name, the event fires once
//
// MUTANT (tests/mutants/tests/house-chat-unread-adapter.smoke.mjs.patch):
// the read mark never goes forward → ✗ 1.
//
// Lauf: npx tsx tests/house-chat-unread-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const U = await import("../src/app/lib/space-chat-unread.ts");
const R = await import("../src/app/lib/space-report-send.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const now = Date.now();
const t = (ms) => new Date(now + ms).toISOString();

// 1
U.seedChannelRead([{ id: "c1", lastMessageTime: t(-60_000) }]);
ok(!U.channelHasUnseen({ id: "c1", lastMessageTime: t(-60_000) }), "1 a channel never seen is seeded, not lit");
ok(U.channelHasUnseen({ id: "c1", lastMessageTime: t(1_000) }), "1 a later message lights it");
U.markChannelRead("c1", t(1_000));
ok(!U.channelHasUnseen({ id: "c1", lastMessageTime: t(1_000) }) && U.countUnseenChannels([{ id: "c1", lastMessageTime: t(1_000) }]) === 0, "1 reading puts it out", String(U.channelReadAt("c1") - now));

// 2
U.noteChannelGap("c1", true);
ok(U.channelHasGap("c1") && U.channelHasUnseen({ id: "c1" }), "2 a known gap lights it");
U.forgetChannelRead(["c1"]);
ok(!U.channelHasGap("c1") && U.channelReadAt("c1") === 0, "2 forgetting takes mark and gap");

// 3
const report = { id: "r-1", spaceId: "space-1", targetRoleId: "founder", reporterId: "b1", reason: "spam", createdAt: t(0) };
const m = R.spaceReportMessage("space-1", report);
ok(R.isSpaceReportMessage(m) && m.reports.length === 1 && m.versionMeta.version === -1 && m.space_id === "space-1", "3 the report message", JSON.stringify(m));

// 4
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: "space-1", founderId: "a1", members: [{ deviceId: "a1", role: "founder" }, { deviceId: "b1", role: "member" }, { deviceId: "c1", role: "member" }] }]));
events.length = 0;
ok(R.applyIncomingSpaceReport({ ...m, reports: [{ ...report, id: "r-2", reporterId: "c1" }] }, "space-1", "b1", "a1").length === 0, "4 refused under another's name");
ok(R.applyIncomingSpaceReport(m, "space-1", "b1", "a1").length === 1 && R.applyIncomingSpaceReport(m, "space-1", "b1", "a1").length === 0, "4 taken once from the reporter");
ok(events.filter((e) => e === "aregoland:spaces-changed").length === 1, "4 the event fires once", JSON.stringify(events));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
