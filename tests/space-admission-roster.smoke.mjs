// 5949 — an admission reaches every member, not only the one taken in.
//
// Seen in 5933f: guest C joined first, then D and E; for minutes C never
// listed them. The founder sent the house after an approval only to the
// newcomer; everyone else could learn of it only through the version probe on
// the house's meta line, which reaches only devices that have this very house
// open at that moment (C sat on the house list; the founder stood in the
// house settings when C opened it).
//
// Driven: `sendAdmissionToRoster` with a recording send — every member but me
// and the newcomer gets the house, a guest included, once each.
// Guarded: every server-path approval (`respondJoinRequest` with
// `action: "approve"`) stands in a file that also calls
// `sendAdmissionToRoster`, as many times as it approves.
//
// Runs as:  npx tsx tests/space-admission-roster.smoke.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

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
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const { sendAdmissionToRoster } = await import("../src/app/lib/space-sync-send.ts");

const house = {
  id: "space-pruefhaus", name: "Prüfhaus", template: "school", founderId: "A",
  members: [
    { deviceId: "A", displayName: "A", role: "founder" },
    { deviceId: "C", displayName: "C", role: "guest" },
    { deviceId: "D", displayName: "D", role: "admin" },
    { deviceId: "E", displayName: "E", role: "guest", roles: ["guest", "r-mitglied"] },
  ],
};

const sent = [];
sendAdmissionToRoster(house, "A", "E", (to, sp) => { sent.push([to, sp]); });
const to = sent.map(([id]) => id).sort();
ok(JSON.stringify(to) === JSON.stringify(["C", "D"]), `admission goes to C and D (got ${JSON.stringify(to)})`);
ok(to.includes("C"), "the earlier guest gets the new roster");
ok(!to.includes("A"), "never to myself");
ok(!to.includes("E"), "the newcomer is skipped (its own send carries the welcome)");
ok(sent.every(([, sp]) => sp === house), "the house as it stands after the admission");

// A house with only the founder and the newcomer: nothing more goes out.
const lone = [];
sendAdmissionToRoster({ ...house, members: house.members.filter((m) => m.deviceId === "A" || m.deviceId === "E") }, "A", "E", (id) => { lone.push(id); });
ok(lone.length === 0, "founder + newcomer only: no further send");

// ── guard: every server-path approval fans the roster out ──────────────────
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "src", "app");
const files = [];
(function walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== "wasm") walk(p); continue; }
    if (/\.(ts|tsx)$/.test(n)) files.push(p);
  }
})(root);
let approveSites = 0;
for (const f of files) {
  const src = readFileSync(f, "utf8");
  // A call (not the declaration) whose first argument holds action "approve".
  const calls = [...src.matchAll(/respondJoinRequest\(\{[\s\S]{0,600}?action:\s*["']approve["']/g)]
    .filter((m) => !/function\s+$/.test(src.slice(Math.max(0, m.index - 20), m.index)));
  if (!calls.length) continue;
  approveSites += calls.length;
  const fans = (src.match(/sendAdmissionToRoster\(/g) ?? []).length;
  ok(fans >= calls.length, `${path.relative(root, f)}: ${calls.length} approval(s), ${fans} sendAdmissionToRoster call(s)`);
}
ok(approveSites >= 2, `found the approval sites (members tab + store path), got ${approveSites}`);

console.log(`space-admission-roster: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
