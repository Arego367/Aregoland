// 5951 — a role or room change reaches every member, not only open houses.
//
// Same weakness as 5949 (admissions), on the role paths: the device that set,
// added or took a role (or put a member into a room) sent the house to the
// member concerned alone; everyone else heard of it only through the version
// probe on the house's meta line, which reaches only devices that have this
// very house open. When an admin made the change, the founder did not hear it
// either, so a later open ask was answered from the old state.
//
// Driven: `sendRosterChangeToRoster` with a recording send — every member but
// me and the concerned gets the house, once each; the founder included when an
// admin changes a role.
// Guarded: every role write (`writeMemberRoleDelta(`), the room add and the
// cleanup stand next to a `sendRosterChangeToRoster(` call.
//
// Runs as:  npx tsx tests/space-role-roster.smoke.mjs
import { readFileSync } from "node:fs";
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


const { sendRosterChangeToRoster, sendAdmissionToRoster } = await import("../src/app/lib/space-sync-send.ts");

const house = {
  id: "space-pruefhaus", name: "Prüfhaus", template: "school", founderId: "A",
  members: [
    { deviceId: "A", displayName: "A", role: "founder" },
    { deviceId: "C", displayName: "C", role: "guest" },
    { deviceId: "D", displayName: "D", role: "admin" },
    { deviceId: "E", displayName: "E", role: "guest" },
  ],
};

// The founder makes D an admin: C and E hear it, D gets its own send.
const sent = [];
sendRosterChangeToRoster(house, "A", ["D"], (to, sp) => { sent.push([to, sp]); });
const to = sent.map(([id]) => id).sort();
ok(JSON.stringify(to) === JSON.stringify(["C", "E"]), `role change by the founder goes to C and E (got ${JSON.stringify(to)})`);
ok(sent.every(([, sp]) => sp === house), "the house as it stands after the change");

// Admin D makes E a moderator: the founder hears it too (answers later open asks).
const byAdmin = [];
sendRosterChangeToRoster(house, "D", ["E"], (id) => { byAdmin.push(id); });
ok(JSON.stringify(byAdmin.sort()) === JSON.stringify(["A", "C"]), `role change by an admin reaches the founder and C (got ${JSON.stringify(byAdmin)})`);

// A change on myself: everyone else hears it.
const self = [];
sendRosterChangeToRoster(house, "A", ["A"], (id) => { self.push(id); });
ok(JSON.stringify(self.sort()) === JSON.stringify(["C", "D", "E"]), `own role change goes to all others (got ${JSON.stringify(self)})`);

// Cleanup: several concerned are skipped at once.
const many = [];
sendRosterChangeToRoster(house, "A", ["C", "E"], (id) => { many.push(id); });
ok(JSON.stringify(many) === JSON.stringify(["D"]), `cleanup skips every concerned (got ${JSON.stringify(many)})`);

// The admission path still skips only the newcomer.
const adm = [];
sendAdmissionToRoster(house, "A", "E", (id) => { adm.push(id); });
ok(JSON.stringify(adm.sort()) === JSON.stringify(["C", "D"]), `admission unchanged (got ${JSON.stringify(adm)})`);

// ── guard: every role/room write fans out ───────────────────────────────────
const screen = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "src", "app", "components", "SpacesScreen.tsx");
const src = readFileSync(screen, "utf8");
// The body of a handler: from its `const NAME =` to the next handler at the same depth.
const body = (name) => {
  const at = src.indexOf(`const ${name} = `);
  if (at < 0) return null;
  const end = src.indexOf("\n  const ", at + 10);
  return src.slice(at, end < 0 ? undefined : end);
};
for (const name of ["applyRoleChange", "handleAddMemberToRole", "handleRemoveMemberFromRole", "addMemberToRoom"]) {
  const b = body(name);
  ok(b !== null, `${name} found in SpacesScreen.tsx`);
  if (b) ok(/sendRosterChangeToRoster\(/.test(b), `${name} sends the change to the roster`);
}
const writes = (src.match(/writeMemberRoleDelta\(selectedSpace/g) ?? []).length;
const fans = (src.match(/sendRosterChangeToRoster\(/g) ?? []).length;
ok(writes >= 3, `found the role writes, got ${writes}`);
ok(fans >= writes + 2, `${writes} role write(s) + room add + cleanup need ${writes + 2} roster fan-outs, got ${fans}`);
ok(!/alle anderen ziehen über die Gossip-Probe/.test(src), "no site leans on the meta-line probe alone any more");

console.log(`space-role-roster: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
