// 3301 (H5a) — a separated profile's put-away stand: its relations go into the
// ONE view under its identity, its Häuser are bound to it, nothing of it lands
// in the page's lists, nothing is lost.
//
//   1. Contacts become the identity's contacts (with their categories); the
//      page's contact with the same person stays as it is.
//   2. 1:1 chat rows become the identity's conversations, beside the page's
//      row with the same peer; the Kreis row waits in the stand (H5c).
//   3. Histories of its pair rooms move under their (unique) keys.
//   4. Its Häuser join the page's Haus list, each bound to the identity; their
//      data merge beside the page's Häuser.
//   5. Waiting contact jobs, delivery orders and mutes become the identity's.
//   6. Its own state and its settings are kept aside, the page's stay.
//   7. Own data (H5d) and shared items (H5c) stay in the stand for now.
//   8. A second run doubles nothing; an orphan stand of the main identity
//      merges plainly.
//
// Runs as:  npx tsx tests/profile-merge-relations.smoke.mjs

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

const ME = "AC-AAAA-1111-2222-3333-4444-5555";
const P = "AC-BBBB-1111-2222-3333-4444-6666";
const X = "AC-CCCC-1111-2222-3333-4444-7777";
const Y = "AC-DDDD-1111-2222-3333-4444-8888";
const pair = (a, b) => [a, b].sort().join(":");
const S = (k, v) => ls.set(`__p_profile-P__${k}`, typeof v === "string" ? v : JSON.stringify(v));

// The page (main identity).
ls.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
ls.set("aregoland_contacts", JSON.stringify([{ deviceId: X, displayName: "Xaver (Anna)", publicKeyJwk: { kty: "EC" }, addedAt: "2026-01-01T00:00:00Z" }]));
ls.set("aregoland_chats", JSON.stringify([{ id: X, name: "Xaver (Anna)", avatarUrl: "", isGroup: false, lastMessage: "hi Anna", time: "", sortKey: 1, unreadCount: 0, roomId: pair(ME, X) }]));
ls.set("aregoland_spaces", JSON.stringify([{ id: "space-M", name: "Main-Haus", founderId: ME, members: [] }]));
ls.set("aregoland_space_appearance", JSON.stringify({ "space-M": { banner: "#111" } }));
ls.set("aregoland_theme", "light");

// The profile's identity in the registry and key store (F1/F3).
const { writeIdentityKeys } = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "p" }, privateKeyJwk: { kty: "EC", d: "p" },
  eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P], alId: "AL-PIA", nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });

// Its put-away stand.
S("aregoland_identity", { deviceId: P, displayName: "Pia", publicKeyJwk: { kty: "EC", x: "p" } });
S("aregoland_al_id", "AL-PIA");
S("aregoland_contacts", [{ deviceId: X, displayName: "Xaver (Pia)", publicKeyJwk: { kty: "EC", x: "x" }, addedAt: "2026-05-01T00:00:00Z" }]);
S("aregoland_contact_categories", { [X]: ["family"] });
S("aregoland_chats", [
  { id: X, name: "Xaver (Pia)", avatarUrl: "", isGroup: false, lastMessage: "hi Pia", time: "", sortKey: 5, unreadCount: 2, roomId: pair(P, X) },
  { id: "grp-1", name: "Kreis", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 3, unreadCount: 0, roomId: "grp-1" },
]);
S(`aregoland_msg_${pair(P, X)}`, [{ id: "m1", text: "hi Pia", sender: "them", timestamp: "10:00" }]);
S("aregoland_spaces", [{ id: "space-P", name: "Schachclub", founderId: "AC-F", members: [] }]);
S("aregoland_space_appearance", { "space-P": { banner: "#222" } });
S("aregoland_contact_outbox", [{ kind: "contact-request", targetDeviceId: Y, queuedAt: 1 }]);
S("aregoland_delivery_queue", [{ id: `${X}|r1`, family: "text", kind: "message", target: X, receipt: "r1", order: { text: "waiting" }, queuedAt: "2026-10-15T00:00:00Z", createdBy: P, updatedAt: "2026-10-15T00:00:00Z" }]);
S("aregoland_muted_chats", [X]);
S("aregoland_theme", "dark");
S("aregoland_calendar_events", [{ id: "ev1", title: "Training" }]);
S("aregoland_tasks", [{ id: "t1", title: "Brett holen" }]);

const merge = await import("../src/app/lib/identities/profile-merge.ts");
const PARTS = new Set(["relation", "union", "identity", "setting"]);
const report = await merge.mergeStand("profile-P", { separated: true, classes: PARTS });

const { listIdentityContacts } = await import("../src/app/lib/identities/identity-contacts.ts");
const chats = await import("../src/app/lib/chats.ts");
const { loadContactOutbox } = await import("../src/app/lib/contact-outbox.ts");
const queue = await import("../src/app/lib/delivery-queue.ts");
let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const page = (k) => JSON.parse(ls.get(k) ?? "null");
const stand = (k) => ls.get(`__p_profile-P__${k}`) ?? null;

// 1.
const ic = listIdentityContacts("profile-P");
ok(ic.length === 1 && ic[0].deviceId === X && ic[0].displayName === "Xaver (Pia)" && ic[0].categories?.[0] === "family",
  "1: X is the profile's contact, with its category");
ok(page("aregoland_contacts").length === 1 && page("aregoland_contacts")[0].displayName === "Xaver (Anna)", "1: the page's contact with X stays as it is");

// 2.
const rows = chats.loadPersistedChats();
const rowP = rows.find((c) => c.id === `${X}@profile-P`);
ok(rowP?.identityId === "profile-P" && rowP?.peerId === X && rowP?.roomId === pair(P, X) && rowP?.unreadCount === 2,
  "2: the profile's conversation with X stands, with its room and unread count");
ok(rows.find((c) => c.id === X)?.lastMessage === "hi Anna", "2: the page's conversation with X is untouched");
ok(JSON.parse(stand("aregoland_chats") ?? "[]").every((r) => r.isGroup), "2: the Kreis row waits in the stand (H5c)");

// 3.
ok(page(`aregoland_msg_${pair(P, X)}`)?.[0]?.id === "m1" && stand(`aregoland_msg_${pair(P, X)}`) === null, "3: the history moved under its room");

// 4.
const spaces = page("aregoland_spaces");
ok(spaces.some((s) => s.id === "space-P") && spaces.some((s) => s.id === "space-M"), "4: the profile's Haus joins the Haus list");
ok(registry.bindingFor("haus", "space-P")?.identityId === "profile-P" && !registry.bindingFor("haus", "space-M"), "4: bound to the profile; the page's Haus stays unbound");
const app = page("aregoland_space_appearance");
ok(app["space-P"]?.banner === "#222" && app["space-M"]?.banner === "#111", "4: its Haus data merge beside the page's");

// 5.
ok(loadContactOutbox().some((i) => i.targetDeviceId === Y && i.fromIdentityId === "profile-P"), "5: the waiting request is the profile's job");
ok(queue.loadOrders(`${X}@${P}`).length === 1 && queue.loadOrders(X).length === 0, "5: the waiting order leaves only through the profile's line");
ok((page("aregoland_muted_chats") ?? []).includes(`${X}@profile-P`), "5: the mute is on the profile's conversation");

// 6.
ok(ls.get("aregoland_theme") === "light", "6: the page's setting stays");
const kept = merge.keptAsideOf("profile-P");
ok(kept["aregoland_theme"] === "dark" && kept["aregoland_al_id"] === "AL-PIA", "6: the profile's setting and own state are kept aside");
ok(ls.get("aregoland_al_id") === undefined || ls.get("aregoland_al_id") === null || ls.get("aregoland_al_id") !== "AL-PIA", "6: nothing of the profile's own state reaches the page");

// 7.
ok(stand("aregoland_calendar_events") !== null && stand("aregoland_tasks") !== null, "7: own data and shared items wait in the stand");
ok(report.left.includes("aregoland_calendar_events") && report.left.includes("aregoland_tasks"), "7: and the report names them as left");

// 8.
const again = await merge.mergeStand("profile-P", { separated: true, classes: PARTS });
ok(listIdentityContacts("profile-P").length === 1 && chats.loadPersistedChats().filter((c) => c.peerId === X).length === 1
  && page("aregoland_spaces").filter((s) => s.id === "space-P").length === 1, "8: a second run doubles nothing");
ok(again.converted.length === 0 && again.merged.length === 0, "8: and has nothing left to do for these parts");
ls.set("__p_OLD__aregoland_contacts", JSON.stringify([{ deviceId: Y, displayName: "Yara", publicKeyJwk: { kty: "EC" }, addedAt: "2026-01-01T00:00:00Z" }]));
await merge.mergeStand("OLD", { separated: false, classes: PARTS });
ok(page("aregoland_contacts").some((c) => c.deviceId === Y) && page("aregoland_contacts").some((c) => c.deviceId === X),
  "8: an orphan stand of the main identity merges plainly");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
