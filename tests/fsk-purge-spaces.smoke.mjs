// 2942ad — the houses ride the FSK purge hook of 2942ab.
//
// A level drop takes along the non-member public houses above the new level,
// with their chats — also while the house screen is NOT mounted. The rule is
// space-fsk-load.ts's (member's house stays, 2945ai); here only the wiring:
//   1) registered as BackgroundPiece does it, a drop 16 → 6 removes the stored
//      public FSK-16 house I am not in from aregoland_spaces, and its channel
//      chat from aregoland_space_chats;
//   2) the house I am a member of stays, and so does its chat;
//   3) BackgroundPiece really registers "spaces" with purgeSpacesAboveOwnFsk
//      (source check — the component itself needs the whole app).
//
// Runs as:  npx tsx tests/fsk-purge-spaces.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const ME = "kid000000001";
const FOUNDER = "adult0000001";

const { saveFsk, registerFskPurge } = await import("../src/app/auth/fsk.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const grant = (levels) => ({ v: 1, space_id: "x", levels, issued_at: 1, founder_id: FOUNDER, sig: "s" });
const house = (id, { levels, members, visibility }) => ({
  id, name: id, founderId: FOUNDER, visibility,
  fsk: levels[0], fskLevels: levels, fskGrant: grant(levels),
  members: members.map((d) => ({ deviceId: d, displayName: d, role: d === FOUNDER ? "founder" : "guest" })),
  posts: [], channels: [{ id: `${id}-ch`, name: "Allgemein" }], rooms: [], reports: [], customRoles: [],
});
const at = (level) => ({ level, verified: true, verifiedAt: "2026-10-06T00:00:00.000Z", method: "account" });

saveFsk(at(16));
localStorage.setItem("aregoland_spaces", JSON.stringify([
  house("pub16", { levels: [16, 18], members: [FOUNDER], visibility: "public" }),
  house("mine16", { levels: [16, 18], members: [FOUNDER, ME], visibility: "public" }),
]));
localStorage.setItem("aregoland_space_chats", JSON.stringify({
  "pub16-ch": [{ id: "m1", text: "hallo" }],
  "mine16-ch": [{ id: "m2", text: "hallo" }],
}));

// As BackgroundPiece registers it (no house screen anywhere in this run).
registerFskPurge("spaces", () =>
  import("../src/app/lib/space-fsk-load.ts").then((m) => m.purgeSpacesAboveOwnFsk(ME)));

const ids = () => JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]").map((s) => s.id).sort().join(",");
const settle = async () => {
  for (let i = 0; i < 100; i++) await new Promise((r) => setTimeout(r, 10));
};
await settle();
ok(`at 16 both houses stay (got ${ids()})`, ids() === "mine16,pub16");

saveFsk(at(6));
await settle();
ok(`drop 16 → 6: the public FSK-16 house I am not in is gone (got ${ids()})`, ids() === "mine16");
const chats = JSON.parse(localStorage.getItem("aregoland_space_chats") ?? "{}");
ok("… and its chat with it", !("pub16-ch" in chats));
ok("the house I am in stays, with its chat", "mine16-ch" in chats);

const bg = readFileSync(new URL("../src/app/components/BackgroundPiece.tsx", import.meta.url), "utf8");
ok("BackgroundPiece registers the spaces purge",
  /registerFskPurge\(\s*"spaces"[\s\S]{0,200}purgeSpacesAboveOwnFsk\(/.test(bg));

if (failed) { console.error(`\n${failed} red`); process.exit(1); }
console.log("\nall green");
