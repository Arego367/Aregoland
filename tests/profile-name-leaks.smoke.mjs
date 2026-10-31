// 3301 (3301ch) — no page name or page card leaves through a profile.
//
//   1. The page's profile card (broadcast on a change) goes only over the
//      page's own rooms — never over a profile's room with the same peer.
//   2. On reconnect the page's card goes only over the page's room; over a
//      profile's room nothing of the page is sent.
//   3. Joining a Haus as a profile sends the profile's nickname; founding a
//      Haus and a house-call key name the identity that does it.
//
// Runs as:  npx tsx tests/profile-name-leaks.smoke.mjs

import ts from "typescript";
import { readFileSync } from "node:fs";
import { cut, drive, settle } from "./harness/source-reader.mjs";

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const K = "AC-KKKK-1111-2222-3333-4444-0001", P = "AC-PPPP-1111-2222-3333-4444-0001", X = "AC-BBBB-1111-2222-3333-4444-0001"; // sorts before P: a profile room reads `X:P`
const pair = (a, b) => [a, b].sort().join(":");
ls.set("aregoland_identity", JSON.stringify({ deviceId: K, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
const keys = await import("../src/app/lib/identities/keys.ts");
keys.writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "p" }, privateKeyJwk: { kty: "EC", d: "p" }, eudiHash: "h", profileRoot: P, accountSecret: null });
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const { getPeerIdFromRoomId } = await import("../src/app/lib/app-helpers.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const rooms = [pair(K, X), pair(P, X)];

// ── 1. ───────────────────────────────────────────────────────────────────────
const sent1 = [];
const bc = cut("src/app/hooks/use-profile-broadcast.ts", (n) => ts.isArrowFunction(n) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === "broadcast");
const broadcast = drive(bc.text, {
  myDeviceId: K, lastAudience: "",
  isMyProfileDeleted: () => false, bumpMyProfileUpdatedAt: () => "t1", getMyProfileUpdatedAt: () => "t1",
  loadContacts: () => [{ deviceId: X }], profileAudienceSignature: () => "a",
  manager: { getRoomIds: () => rooms, sendProfileShare: (room, msg) => sent1.push({ room, msg }), sendAvatarChunks: () => {} },
  getPeerIdFromRoomId, buildMyProfileShare: () => ({ displayName: "Anna" }), getMyAvatarBase64: () => null, chunkAvatar: () => [],
  AVATAR_SHARE_MAX: 1e9,
}).value;
broadcast();
ok(sent1.length === 1 && sent1[0].room === pair(K, X), "1: the page's card goes over the page's room only, not the profile's");

// ── 2. ───────────────────────────────────────────────────────────────────────
const sent2 = [];
const fl = cut("src/app/hooks/use-p2p-handlers.ts", "flushProfileShare");
const flush = drive(fl.text, {
  ownIdentityForRoom: haus.ownIdentityForRoom, loadIdentity, getPeerIdFromRoomId,
  loadContacts: () => [{ deviceId: X }], isMyProfileDeleted: () => false, getMyProfileUpdatedAt: () => "t1",
  manager: { sendProfileShare: async (room, msg) => { sent2.push({ room, msg }); return true; }, sendAvatarChunks: async () => true },
  buildMyProfileShare: () => ({ displayName: "Anna" }), getMyAvatarBase64: () => null, chunkAvatar: () => [], AVATAR_SHARE_MAX: 1e9,
}).value;
await flush(pair(P, X));
await flush(pair(K, X));
await settle();
ok(sent2.length === 1 && sent2[0].room === pair(K, X) && sent2[0].msg.senderDeviceId === K, "2: on reconnect the page's card goes over the page's room only");

// ── 3. ───────────────────────────────────────────────────────────────────────
const sp = readFileSync("src/app/components/SpacesScreen.tsx", "utf8");
ok(/user_name = ownShareableNameAs\(identity\.deviceId\);/.test(sp) && !/user_name = ownShareableName\(\);/.test(sp), "3: the join sends the joining identity's name");
// 3511b: the founding record is built in house-actions.ts, for the founder the screen names.
const ha = readFileSync("src/app/lib/house-actions.ts", "utf8");
// 4009z: the record is the core's (`founding.rs`): it asks the founder's own shared name of the web.
const founding = readFileSync("core/src/cards/house/server/founding.rs", "utf8");
ok(/ownShareableNameAs: \(founderId: string\) => ownShareableNameAs\(founderId\)/.test(ha)
  && /ask\(r, "ownShareableNameAs", vec!\[founder\.clone\(\)\]\)/.test(founding) && /member\.set\("displayName", own/.test(founding) && /newHouseRecord\(\{\s*founderId: identity\.deviceId,/.test(sp) && /furtherIdentityOfDevice\(identity\.deviceId\) \? ownShareableNameAs\(identity\.deviceId\)/.test(sp),
  "3: founding a Haus and a house-call key name the identity that does it");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
