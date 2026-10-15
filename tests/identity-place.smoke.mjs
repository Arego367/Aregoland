// 3301 (H4) — „als <Spitzname> · über Haus X", derived from the binding.
//
//   1. A profile bound to a Haus names its nickname and that Haus's name.
//   2. A conversation row, call or request carrying `identityId` reads the same.
//   3. A profile without a Haus (ready, or left) names no Haus; the page names nothing.
//
// Runs as:  npx tsx tests/identity-place.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

ls.set("aregoland_identity", JSON.stringify({ deviceId: "AC-PAGE", displayName: "Anna" }));
ls.set("aregoland_spaces", JSON.stringify([{ id: "space-H", name: "Schachclub", founderId: "AC-F", members: [] }]));
const registry = await import("../src/app/lib/identities/registry.ts");
registry.putIdentity({ id: "profile-P", deviceIds: ["AC-P"], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
registry.putIdentity({ id: "profile-R", deviceIds: ["AC-R"], alId: null, nickname: "Ruth", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
registry.bindIdentity("profile-P", "haus", "space-H");
const { identityPlaceOf, conversationPlaceOf } = await import("../src/app/lib/identities/identity-place.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const p = identityPlaceOf("profile-P");
ok(p?.nickname === "Pia" && p?.spaceId === "space-H" && p?.spaceName === "Schachclub", "1: Pia · über Schachclub");
ok(conversationPlaceOf({ identityId: "profile-P" })?.spaceName === "Schachclub", "2: a row with identityId reads the same");
const r = identityPlaceOf("profile-R");
ok(r?.nickname === "Ruth" && r?.spaceId === null && r?.spaceName === null, "3: a ready profile names no Haus");
registry.leaveBinding("haus", "space-H");
ok(identityPlaceOf("profile-P")?.spaceId === null, "3: after leaving, no Haus either");
ok(conversationPlaceOf({}) === null && identityPlaceOf("unknown") === null, "3: the page's conversation names nothing");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
