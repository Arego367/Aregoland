// 3301 (H5, step 3301ah) — the ONE view, end to end: nothing lost.
//
// A device from before H5: it was left INSIDE a separated profile P (its
// namespace live), the main identity K and a second, HIDDEN profile Q lie in
// stands. Each holds relations, own data and shared items. The start runs as
// the app runs it: back to the main namespace, then (after the pots) every
// stand merged.
//
//   1. Nothing lost: every entry of every stand (by its id) is found again in
//      the one view — in the page's stores, the identities' stores, a
//      profile's own shopping list or kept aside — and the stands are gone.
//   2. Tagged where it belongs: P's and Q's contacts and conversations are the
//      identities', their groups speak as them, their shopping lists are their
//      own; the page's things stay the page's.
//   3. Hidden (CEO 3301ag/3301t): Q's tagged data are in no send to the
//      person's other devices, and Q's conversation is not in the Post.
//   4. A second start changes nothing.
//
// Runs as:  npx tsx tests/one-view-e2e.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(), P = await makeKeys(), Q = await makeKeys(), X = await makeKeys(), Y = await makeKeys(), Z = await makeKeys();
const T0 = "2026-10-01T00:00:00.000Z";
const pair = (a, b) => [a, b].sort().join(":");
const ident = (k, name) => ({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, keyType: "jwk", createdAt: T0 });

/** One namespace's content, as the old app kept it. */
function namespace(me, name, peer, tag) {
  return {
    aregoland_identity: ident(me, name),
    aregoland_eudi_hash: "hash-1",
    aregoland_contacts: [{ deviceId: peer.deviceId, displayName: `Peer ${tag}`, publicKeyJwk: peer.publicKeyJwk, addedAt: T0 }],
    aregoland_chats: [
      { id: peer.deviceId, name: `Peer ${tag}`, avatarUrl: "", isGroup: false, lastMessage: `hi ${tag}`, time: "", sortKey: 1, unreadCount: 1, roomId: pair(me.deviceId, peer.deviceId) },
      { id: `group-${tag}`, name: `Kreis ${tag}`, avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 2, unreadCount: 0, roomId: `group-${tag}` },
    ],
    [`aregoland_msg_${pair(me.deviceId, peer.deviceId)}`]: [{ id: `msg-${tag}`, text: `Nachricht ${tag}`, sender: "them", timestamp: "10:00" }],
    aregoland_group_members: { [`group-${tag}`]: [{ deviceId: me.deviceId, displayName: name, role: "owner" }, { deviceId: peer.deviceId, displayName: `Peer ${tag}`, role: "member" }] },
    aregoland_group_meta: { [`group-${tag}`]: { id: `group-${tag}`, name: `Kreis ${tag}`, createdAt: T0 } },
    aregoland_pinboard: [{ id: `pin-${tag}`, groupId: `group-${tag}`, text: `Pin ${tag}`, authorDeviceId: me.deviceId, updatedAt: T0 }],
    aregoland_tasks: [{ id: `task-${tag}`, title: `Aufgabe ${tag}`, invitedBy: me.deviceId, invitedMembers: [{ deviceId: me.deviceId, name, status: "open", updatedAt: T0 }, { deviceId: peer.deviceId, name: `Peer ${tag}`, status: "open", updatedAt: T0 }], updatedAt: T0 }],
    aregoland_calendar_events: [{ id: `ev-${tag}`, title: `Termin ${tag}`, updatedAt: T0 }],
    aregoland_recipes: [{ id: `recipe-${tag}`, name: `Rezept ${tag}`, updatedAt: T0 }],
    aregoland_shopping_items: [{ id: `shop-${tag}`, key: `ding${tag}`, name: `Ding ${tag}`, origin: "manual", boughtBy: [], updatedAt: T0 }],
    aregoland_shopping_members: [{ deviceId: me.deviceId, name, updatedAt: T0 }, { deviceId: peer.deviceId, name: `Peer ${tag}`, updatedAt: T0 }],
    aregoland_theme: tag === "K" ? "light" : "dark",
  };
}
const nsK = namespace(K, "Anna", X, "K");
const nsP = namespace(P, "Pia", Y, "P");
const nsQ = namespace(Q, "Quinn", Z, "Q");

ls.set("aregoland_profiles", JSON.stringify([
  { id: K.deviceId, name: "Persönlich", deviceId: K.deviceId, isSeparated: false, isHidden: false, createdAt: T0 },
  { id: P.deviceId, name: "Schach", deviceId: P.deviceId, isSeparated: true, isHidden: false, createdAt: T0 },
  { id: Q.deviceId, name: "Chor", deviceId: Q.deviceId, isSeparated: true, isHidden: true, createdAt: T0 },
]));
ls.set("aregoland_active_profile_id", P.deviceId);
for (const [k, v] of Object.entries(nsP)) ls.set(k, typeof v === "string" ? v : JSON.stringify(v));
for (const [k, v] of Object.entries(nsK)) ls.set(`__p_${K.deviceId}__${k}`, typeof v === "string" ? v : JSON.stringify(v));
for (const [k, v] of Object.entries(nsQ)) ls.set(`__p_${Q.deviceId}__${k}`, typeof v === "string" ? v : JSON.stringify(v));

// Every entry id the stands hold (nothing-lost list).
const idsOf = (ns) => {
  const out = [];
  for (const [k, v] of Object.entries(ns)) {
    if (Array.isArray(v)) for (const e of v) out.push(e.id ?? e.deviceId);
    else if (v && typeof v === "object" && k !== "aregoland_identity") for (const key of Object.keys(v)) out.push(key);
  }
  return out.filter(Boolean);
};
const expected = [...idsOf(nsP), ...idsOf(nsQ), ...idsOf(nsK)];

// ── The start, as the app runs it ───────────────────────────────────────────
const oneView = await import("../src/app/lib/identities/one-view.ts");
ok(await oneView.returnToMainNamespace() === "switched", "start: the main namespace comes back");
const engine = await import("../src/app/lib/sync-engine.ts");
for (const [mod, fn] of [["calendar-sync", "initCalendarSync"], ["recipes", "initRecipesSync"], ["shopping-list", "initShoppingListSync"], ["chat-mirror-sync", "initChatMirrorSync"]]) {
  (await import(`../src/app/lib/${mod}.ts`))[fn]();
}
(await import("../src/app/lib/identities/identity-contacts.ts")).initIdentityContactsSync();
engine.initSyncEngine();
const report = await oneView.mergeProfileStandsIntoOneView();
ok(report.merged.length === 2 && report.waiting.length === 0, "start: both profile stands merged");

// ── 1. ───────────────────────────────────────────────────────────────────────
const everything = [...ls.entries()].filter(([k]) => !k.startsWith("__p_")).map(([k, v]) => `${k}=${v}`).join("\n");
const missing = expected.filter((id) => !everything.includes(id));
ok(missing.length === 0, `1: every entry of every stand is found again (${expected.length} entries${missing.length ? `, missing: ${missing.join(",")}` : ""})`);
ok(![...ls.keys()].some((k) => k.startsWith("__p_")), "1: no stand is left");
ok(JSON.parse(ls.get("aregoland_identity")).deviceId === K.deviceId && ls.get("aregoland_theme") === "light", "1: the page is the main identity with its own settings");

// ── 2. ───────────────────────────────────────────────────────────────────────
const contacts = await import("../src/app/lib/identities/identity-contacts.ts");
const chats = await import("../src/app/lib/chats.ts");
const kreis = await import("../src/app/lib/identities/kreis-identity.ts");
const items = await import("../src/app/lib/identities/item-identity.ts");
const shop = await import("../src/app/lib/shopping-list.ts");
const tasks = await import("../src/app/lib/tasks.ts");
ok(contacts.findIdentityContact(P.deviceId, Y.deviceId) && contacts.findIdentityContact(Q.deviceId, Z.deviceId)
  && JSON.parse(ls.get("aregoland_contacts")).every((c) => c.deviceId === X.deviceId), "2: the profiles' contacts are theirs; the page's list holds only its own");
const rows = chats.loadPersistedChats();
ok(rows.some((c) => c.id === `${Y.deviceId}@${P.deviceId}`) && rows.some((c) => c.id === X.deviceId && !c.identityId), "2: P's conversation is P's row, the page's is the page's");
ok(kreis.kreisDeviceId("group-P") === P.deviceId && kreis.kreisDeviceId("group-K") === K.deviceId, "2: P's group speaks as P, the page's as the page");
ok(items.itemSpeakerOf(tasks.loadTasks().find((t) => t.id === "task-P"), K.deviceId) === P.deviceId, "2: P's task speaks as P");
ok(shop.loadShoppingItems(P.deviceId).some((i) => i.id === "shop-P") && shop.loadShoppingItems().every((i) => i.id === "shop-K"),
  "2: P's shopping list is its own; the page's holds only the page's");

// ── 3. ───────────────────────────────────────────────────────────────────────
const out = JSON.stringify(engine.exportChangesSince(null).changes);
ok(!out.includes(Q.deviceId) && !out.includes("group-Q") && !out.includes("msg-Q"), "3: nothing tagged with the hidden Q is in a send to the other own devices");
ok(out.includes(P.deviceId) && out.includes("msg-P"), "3: P's tagged data do travel");
const menschen = await import("../src/app/lib/menschen.ts");
const entries = menschen.buildMenschenEntries().map((e) => e.id);
ok(!entries.some((id) => id.includes(Q.deviceId)) && entries.includes(`${Y.deviceId}@${P.deviceId}`), "3: Q's conversation is not in the Post; P's is");

// ── 4. ───────────────────────────────────────────────────────────────────────
const snap = JSON.stringify([...ls.entries()].filter(([k]) => !k.startsWith("aregoland_sync")).sort());
ok(await oneView.returnToMainNamespace() === "stay", "4: a second start does not switch");
const again = await oneView.mergeProfileStandsIntoOneView();
ok(again.merged.length === 0 && JSON.stringify([...ls.entries()].filter(([k]) => !k.startsWith("aregoland_sync")).sort()) === snap, "4: and changes nothing");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
