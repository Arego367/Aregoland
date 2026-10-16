// 3301 (U4) — what „über Haus X" / „als <Spitzname> · über Haus X" shows.
//
//   1. A conversation id `<peer>@<identity>` names its own identity; the
//      page's conversation and a stranger's suffix name none.
//   2. Shown only for a profile IN a Haus, never while it is hidden.
//   3. The Post entry of a profile conversation carries its identity; the
//      chat head finds it from the ROOM (App passes the plain peer as chatId —
//      3301di; the head itself is mounted in identity-place-ui.spec.ts).
//
// Runs as:  npx tsx tests/identity-place.smoke.mjs

import { readFileSync } from "node:fs";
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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const registry = await import("../src/app/lib/identities/registry.ts");
const place = await import("../src/app/lib/identities/identity-place.ts");
const { buildMenschenEntries } = await import("../src/app/lib/menschen.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };
const T0 = "2026-10-01T00:00:00.000Z";
registry.putIdentity({ id: "pia", deviceIds: ["AC-PIA"], alId: null, nickname: "Lena B.", avatar: null, createdAt: T0, hidden: false });
registry.putIdentity({ id: "leni", deviceIds: ["AC-LENI"], alId: null, nickname: "Leni", avatar: null, createdAt: T0, hidden: false });
registry.bindIdentity("pia", "haus", "space-s");
ls.set("aregoland_spaces", JSON.stringify([{ id: "space-s", name: "Sonnenweg", founderId: "AC-F", members: [], createdAt: T0 }]));

// 1.
ok(place.identityIdOfConversation("AC-JONAS@pia") === "pia", "1: `<peer>@<identity>` names its identity");
ok(place.identityIdOfConversation("AC-JONAS") === null && place.identityIdOfConversation("AC-X@fremd") === null, "1: the page's conversation and an unknown suffix name none");
// 2.
const p = place.shownPlaceOf("pia");
ok(p?.nickname === "Lena B." && p.spaceName === "Sonnenweg", "2: a profile in a Haus shows its nickname and Haus");
ok(place.shownPlaceOf("leni") === null && place.shownPlaceOf(null) === null, "2: a ready profile and the page show nothing");
registry.updateIdentity("pia", { hidden: true });
ok(place.shownPlaceOf("pia") === null, "2: a hidden profile shows nothing");
registry.updateIdentity("pia", { hidden: false });
// 3.
ls.set("aregoland_chats", JSON.stringify([{ id: "AC-JONAS@pia", name: "Jonas", avatarUrl: "", isGroup: false, lastMessage: "x", time: "", sortKey: 1, unreadCount: 0, roomId: "r", identityId: "pia", peerId: "AC-JONAS" }]));
ok(buildMenschenEntries().find((e) => e.id === "AC-JONAS@pia")?.identityId === "pia", "3: the Post entry carries its identity");
const keys = await import("../src/app/lib/identities/keys.ts");
ls.set("aregoland_identity", JSON.stringify({ deviceId: "AC-PAGE", displayName: "Lena", publicKeyJwk: { kty: "EC" } }));
keys.writeIdentityKeys({ identityId: "pia", deviceId: "AC-PIA", publicKeyJwk: { kty: "EC" }, privateKeyJwk: { kty: "EC", d: "x" }, eudiHash: "h", profileRoot: "AC-PIA", accountSecret: null });
ok(place.identityIdOfChat("AC-JONAS", ["AC-PIA", "AC-JONAS"].sort().join(":")) === "pia", "3: plain peer + the profile's room → the profile");
ok(place.identityIdOfChat("AC-MAMA", ["AC-PAGE", "AC-MAMA"].sort().join(":")) === null, "3: the main profile's room → none");
const head = readFileSync("src/app/components/ChatScreen.tsx", "utf8");
ok(/shownPlaceOf\(identityIdOfChat\(chatId, roomId\)\)/.test(head), "3: the chat head asks with the room it gets");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
