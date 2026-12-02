// A report from a sync that loses the version gate (2961at).
//
// Seen on dev: guest Prüf-B reported Prüf-C twice, both times „Meldung
// gesendet", and the founder's „Meldungen" tab never showed it. The founder's
// device drops a space_sync that is not newer than its own house state — a
// tie goes to the founder role — and only the roster passed that gate. A
// guest's counter often stands level with or behind the founder's, so its
// report vanished on arrival.
//
// Covered:
//   • `mergeIncomingReports`: union by id, local entry wins, only reports for
//     my roles are kept, `added` = new AND kept (what gets announced).
//   • Without an own member entry nothing is emptied (old rule of the merge).
//   • Garbage entries (no id) never land.
//   • 5726: the reporter's own copy follows the same role rule — kept when he
//     holds the target role, dropped when not.
//   • The listener merges reports in the not-newer branch too, before the
//     roster bypass returns — and only from a sender the roster knows.
//
//   • 2961ax: the report message of its own (`space-report-send.ts`) — lands
//     only from a roster member, in its own name or anonymous, for this house
//     and my roles; a packet marked `report` yields nothing else; the sheet
//     says „sent“ only once the server took it.
//
// Runs as:  npx tsx tests/space-report-version-gate.smoke.mjs

import { readFileSync } from "node:fs";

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
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

const { mergeIncomingReports } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) failed++; };

const members = [
  { deviceId: "A", role: "founder" },
  { deviceId: "B", role: "guest" },
  { deviceId: "M", role: "moderator" },
];
const rep = (id, targetRoleId, note) => ({ id, spaceId: "s1", type: "member", targetId: "C", targetRoleId, createdAt: "2026-10-19T10:00:00.000Z", reporterAnonymous: false, note });

{
  const local = [rep("r1", "founder", "local")];
  const remote = [rep("r1", "founder", "remote"), rep("r2", "founder"), rep("r3", "moderator")];
  const out = mergeIncomingReports(local, remote, "A", members);
  check("union keeps local entry on the same id", out.reports.find((r) => r.id === "r1")?.note === "local");
  check("new report for my role is kept", out.reports.some((r) => r.id === "r2"));
  check("report for a role I lack is not kept", !out.reports.some((r) => r.id === "r3"));
  check("added = new and kept only", out.added.map((r) => r.id).join(",") === "r2");
}
{
  const out = mergeIncomingReports([rep("r1", "founder")], [rep("r1", "founder")], "A", members);
  check("nothing new → nothing added", out.added.length === 0 && out.reports.length === 1);
}
{
  const out = mergeIncomingReports([rep("r1", "moderator")], [rep("r2", "founder")], "X", members);
  check("unknown own member → union untouched", out.reports.length === 2);
}
{
  const out = mergeIncomingReports([], [null, { note: "no id" }, 7, rep("r4", "founder")], "A", members);
  check("entries without id never land", out.reports.length === 1 && out.reports[0].id === "r4");
  const notArray = mergeIncomingReports([rep("r1", "founder")], { r: 1 }, "A", members);
  check("non-array remote is no statement", notArray.reports.length === 1 && notArray.added.length === 0);
}
// 5726: the rule is the role, not who reported. A reporter who holds the
// target role himself is one of its recipients and keeps his own report (card
// 6.63, checklist P1 opens it in his „Meldungen“); a reporter without the role
// drops his own copy at his next merge.
{
  const own = { ...rep("r5", "moderator"), reporterId: "M" };
  const holder = mergeIncomingReports([own], [], "M", members);
  check("reporter holding the target role keeps his own report", holder.reports.length === 1 && holder.reports[0].id === "r5");
  const notHolder = mergeIncomingReports([{ ...rep("r6", "moderator"), reporterId: "B" }], [], "B", members);
  check("reporter without the target role drops his own report", notHolder.reports.length === 0);
}

// 2961ax: the report message of its own (passes a soft block on the server).
{
  const { applyIncomingSpaceReport, isSpaceReportMessage, SPACE_REPORT_MESSAGE_MAX } = await import("../src/app/lib/space-report-send.ts");
  const { SPACES_KEY } = await import("../src/app/lib/spaces-domain.ts");
  const seed = () => localStorage.setItem(SPACES_KEY, JSON.stringify([{ id: "s1", name: "H", members, reports: [] }]));
  const msgOf = (...reports) => ({ kind: "space-report", space_id: "s1", reports });
  // An app without the kind treats the message as a full sync: its version
  // must count as stale there, so nothing is merged (see module head).
  const { sanitizeIncomingVersionMeta, resolveConflict } = await import("../src/app/lib/gossip.ts");
  const { STALE_VERSION_META } = await import("../src/app/lib/space-report-send.ts");
  check("report message version is malformed for the old gate", sanitizeIncomingVersionMeta(STALE_VERSION_META) === null);
  check("…and below every stored version for an older one", resolveConflict({ version: 0, lastChangedBy: "", lastChangedRole: "member", lastChangedAt: "" }, STALE_VERSION_META) === "reject");
  const fromB = (id, extra = {}) => ({ ...rep(id, "founder"), reporterId: "B", ...extra });
  const stored = () => JSON.parse(localStorage.getItem(SPACES_KEY))[0].reports.map((r) => r.id).join(",");

  check("isSpaceReportMessage knows its kind", isSpaceReportMessage(msgOf()) && !isSpaceReportMessage({ kind: "space-member-seen", reports: [] }) && !isSpaceReportMessage({ kind: "space-report" }));
  seed();
  const added = applyIncomingSpaceReport(msgOf(fromB("m1")), "s1", "B", "A");
  check("member's own report lands on the founder", added.length === 1 && stored() === "m1");
  check("the same report again adds nothing", applyIncomingSpaceReport(msgOf(fromB("m1")), "s1", "B", "A").length === 0);
  seed();
  check("anonymous report (no reporterId) lands", applyIncomingSpaceReport(msgOf({ ...rep("m2", "founder"), reporterAnonymous: true }), "s1", "B", "A").length === 1);
  seed();
  check("a report in someone else's name never lands", applyIncomingSpaceReport(msgOf(fromB("m3", { reporterId: "M" })), "s1", "B", "A").length === 0 && stored() === "");
  check("a sender outside the roster is not heard", applyIncomingSpaceReport(msgOf(fromB("m4", { reporterId: "X" })), "s1", "X", "A").length === 0);
  check("message for another house than its envelope: nothing", applyIncomingSpaceReport({ ...msgOf(fromB("m5")), space_id: "s2" }, "s1", "B", "A").length === 0);
  check("report naming another house: nothing", applyIncomingSpaceReport(msgOf(fromB("m6", { spaceId: "s2" })), "s1", "B", "A").length === 0);
  check("report for a role I lack: not kept", applyIncomingSpaceReport(msgOf(fromB("m7", { targetRoleId: "moderator" })), "s1", "B", "A").length === 0);
  const many = Array.from({ length: SPACE_REPORT_MESSAGE_MAX + 1 }, (_, i) => fromB("n" + i));
  check("an oversized message is not taken", applyIncomingSpaceReport(msgOf(...many), "s1", "B", "A").length === 0 && stored() === "");
}

// The listener: a packet marked `report` yields nothing but what the mark may
// carry — a report message, or since 4012ce a reader's sender-key ask
// (`reportMarkCarries`, held in tests/sender-key-ask-blocked.smoke.mjs).
{
  const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
  check("marked packet: anything the mark may not carry is dropped", /\.report === true && !reportMarkCarries\(payload\)\) \{\s*return;/.test(src));
  check("report message applied against the envelope sender", src.includes("applyIncomingSpaceReport(payload, encSpaceId, encSender, myId)"));
  const screen = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  const submit = screen.slice(screen.indexOf("const submitReport = async"), screen.indexOf("const handleMarkReportSeen"));
  check("sheet: report sent on its own before „sent“ is shown", submit.indexOf("sendSpaceReport(") > 0 && submit.indexOf("sendSpaceReport(") < submit.indexOf("setReportSent(true)"));
  check("sheet: nothing taken → no „sent“, nothing stored", /if \(!taken\) \{\s*setReportNotSent\(true\);\s*return;/.test(submit));
}

// The listener: the not-newer branch merges reports before the roster bypass.
const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
const gate = src.indexOf("SpaceVersionStore.shouldAccept(msg.space_id, versionGate2945)");
const bypass = src.indexOf("if (Array.isArray(msg.removedMembers)) {", gate);
const branch = gate >= 0 && bypass > gate ? src.slice(gate, bypass) : "";
check("not-newer branch merges reports", branch.includes("mergeIncomingReports("));
check("…only from a sender the roster knows", /findSpaceMember\(existing\[idx\]\?\.members, sender2945\)/.test(branch));
check("…and announces what it added", branch.includes("announceNewReports("));
check("full merge uses the same helper", (src.match(/mergeIncomingReports\(/g) ?? []).length === 2);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
