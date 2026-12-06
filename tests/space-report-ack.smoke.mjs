// 5999 — a sent report goes again until its recipient answers. The server
// relays a report live only and says „taken" whether or not it arrived; a
// soft-blocked member has no full sync to heal a missed frame (6:P77, 5961i:
// the first report after the block never reached the founder). This drives
// the real adapter (`space-report-send.ts`) over the real core, the wire
// replaced (`reportTransport`), the clock moved by hand.
//
//   1 a taken report is parked: nothing again before 10 s, then to every recipient
//   2 an answer ends the resends to that device only; a stranger's or another house's answer ends nothing
//   3 the last answer empties the list; nothing is due and no time is armed
//   4 a house gone here, or seven days, end the resends
//   5 the recipient answers with the ids it holds — a resend of a held report too — and not for one it holds not
//   6 the answer rides the report mark (it passes the sender's own soft block)
//
// MUTANT (tests/mutants/tests/space-report-ack.smoke.mjs.patch): the
// recipient never answers → ✗ 5.
//
// Lauf: npx tsx tests/space-report-ack.smoke.mjs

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

const realNow = Date.now;
let now = realNow();
Date.now = () => now;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const R = await import("../src/app/lib/space-report-send.ts");
const { reportMarkCarries } = await import("../src/app/lib/sender-key-ask.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const sent = [];
R.reportTransport.send = async (to, message) => { sent.push({ to, message }); return { ok: true }; };

const S = "space-1";
const house = (reports = []) => ({ id: S, founderId: "a1", members: [
  { deviceId: "a1", role: "founder" }, { deviceId: "a2", role: "founder" }, { deviceId: "b1", role: "member" },
], reports });
localStorage.setItem("aregoland_spaces", JSON.stringify([house(), { id: "space-2", founderId: "a1", members: [{ deviceId: "a1", role: "founder" }] }]));

const report = { id: "r-1", spaceId: S, type: "member", targetId: "c1", targetRoleId: "founder", reporterId: "b1", reporterAnonymous: false, createdAt: new Date(now).toISOString() };
const pending = () => JSON.parse(localStorage.getItem("aregoland_space_report_pending") ?? "[]");
const resend = async () => { sent.length = 0; await R.sendReportResends(); R.stopSpaceReportResends(); return sent.map((s) => s.to).sort().join(","); };
const ack = (ids, space = S) => ({ kind: "space-report-ack", space_id: space, report_ids: ids, versionMeta: { version: -1, lastChangedBy: "", lastChangedRole: "guest", lastChangedAt: "" } });

// 1
const taken = await R.sendSpaceReport(S, report, ["a1", "a2"]);
R.stopSpaceReportResends();
ok(taken && sent.length === 2 && pending().length === 1 && pending()[0].waiting.join(",") === "a1,a2", "1 a taken report is parked for every recipient", JSON.stringify(pending()));
now += 5_000;
ok(await resend() === "", "1 nothing again before 10 s");
now += 5_000;
ok(await resend() === "a1,a2", "1 at 10 s again to every recipient");
ok(sent.every((s) => R.isSpaceReportMessage(s.message) && s.message.reports[0].id === "r-1"), "1 the resend is the same report message");
now += 15_000;
ok(await resend() === "", "1 the next gap is longer (20 s)");
now += 5_000;
ok(await resend() === "a1,a2", "1 at 20 s again");

// 2
ok(!R.applyIncomingSpaceReportAck(ack(["r-1"]), S, "x9"), "2 a stranger's answer ends nothing");
ok(!R.applyIncomingSpaceReportAck(ack(["r-1"], "space-2"), "space-2", "a1"), "2 an answer for another house ends nothing");
ok(!R.applyIncomingSpaceReportAck(ack(["r-1"]), "space-2", "a1"), "2 an answer through another envelope ends nothing");
ok(R.applyIncomingSpaceReportAck(ack(["r-1"]), S, "a1"), "2 the recipient's answer is taken");
now += 3_600_000;
ok(await resend() === "a2", "2 only the device without answer gets it again");

// 3
ok(R.applyIncomingSpaceReportAck(ack(["r-1"]), S, "a2") && pending().length === 0, "3 the last answer empties the list", JSON.stringify(pending()));
now += 3_600_000;
ok(await resend() === "", "3 nothing is due any more");

// 4
await R.sendSpaceReport(S, { ...report, id: "r-2" }, ["a1"]);
await R.sendSpaceReport("space-2", { ...report, id: "r-3", spaceId: "space-2" }, ["a1"]);
R.stopSpaceReportResends();
localStorage.setItem("aregoland_spaces", JSON.stringify([house()]));
now += 60_000;
ok(await resend() === "a1" && pending().length === 1 && pending()[0].reportId === "r-2", "4 a house gone here ends its resends", JSON.stringify(pending()));
now += 7 * 24 * 3_600_000;
ok(await resend() === "" && pending().length === 0, "4 seven days end the resends", JSON.stringify(pending()));

// 5 (the recipient's side: a1 holds r-1)
localStorage.setItem("aregoland_spaces", JSON.stringify([house([report])]));
sent.length = 0;
const m = R.spaceReportMessage(S, report);
R.answerSpaceReport(m, S, "b1");
await Promise.resolve();
ok(sent.length === 1 && sent[0].to === "b1" && R.isSpaceReportAckMessage(sent[0].message) && sent[0].message.report_ids.join(",") === "r-1" && sent[0].message.versionMeta.version === -1,
  "5 the recipient answers with the id it holds", JSON.stringify(sent));
sent.length = 0;
R.answerSpaceReport(R.spaceReportMessage(S, { ...report, id: "r-9" }), S, "b1");
R.answerSpaceReport(m, "space-2", "b1");
ok(sent.length === 0, "5 no answer for a report not held, nor through another envelope", JSON.stringify(sent));

// 6
ok(reportMarkCarries(ack(["r-1"])) && !reportMarkCarries({ ...ack(["r-1"]), kind: "space-sync" }), "6 the answer rides the report mark");

Date.now = realNow;
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
