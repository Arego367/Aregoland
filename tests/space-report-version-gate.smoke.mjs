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
//   • The listener merges reports in the not-newer branch too, before the
//     roster bypass returns — and only from a sender the roster knows.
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
