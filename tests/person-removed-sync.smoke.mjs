// Smoke 3641 — a person removed on one own device goes on all of them.
//
// Aras removed contacts on his phone; the PC kept showing them as orange
// „Unbekannt" rows. The contact's removal note arrived, but the chat row, its
// history and the call log stayed — the chat mirror knows no removal.
//
// Checked:
//   1. Purging a person on A sends the removal note of `person_removed` (and
//      the contact's), and clears A's chat row.
//   2. On B the live note clears chat row, history and call log of that
//      person; another person stays.
//   3. A conversation on B newer than the removal stays (added again, wrote).
//   4. A device that was offline: the note in a full state clears the row.
//   5. A contact's own removal note alone (Haus „aus Kontakten entfernen")
//      leaves the conversation standing.
//
// CROSS-CHECKED: with `syncRemove(POT_PERSON_REMOVED, id)` taken out of
// purgePersonLocally, 1 goes red; with applyRemove returning before
// forgetPersonData, 2 and 4 go red.
//
// Run: npx tsx tests/person-removed-sync.smoke.mjs

let store = new Map();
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const A = "AC-MMMM-1111-2222-3333-4444-0001";
const B = "AC-MMMM-1111-2222-3333-4444-0002";
const X = "AC-XXXX-1111-2222-3333-4444-0001";
const Y = "AC-YYYY-1111-2222-3333-4444-0001";
const pair = (a, b) => [a, b].sort().join(":");
const row = (me, id, sortKey) => ({ id, name: id, avatarUrl: "", isGroup: false, lastMessage: "hi", time: "", sortKey, unreadCount: 0, roomId: pair(me, id) });
const msg = (id, at) => ({ id, text: id, sender: "them", timestamp: "10:00", at, status: "delivered", type: "text" });
const call = (contactId, timestamp) => ({ id: `c-${contactId}-${timestamp}`, contactId, contactName: contactId, direction: "incoming", callType: "audio", timestamp, durationSeconds: 10 });
const contact = (deviceId) => ({ deviceId, displayName: deviceId.slice(3, 7), publicKeyJwk: { kty: "EC" }, addedAt: new Date(1000).toISOString() });

const device = (me, rows) => {
  store = new Map();
  store.set("aregoland_identity", JSON.stringify({ deviceId: me, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
  store.set("aregoland_chats", JSON.stringify(rows));
};

const chats = await import("../src/app/lib/chats.ts");
const calls = await import("../src/app/lib/calls.ts");
const contacts = await import("../src/app/auth/contacts.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const purge = await import("../src/app/lib/person-purge.ts");
const engine = await import("../src/app/lib/sync-engine.ts");

const sent = [];
getDeviceSync().broadcast = async (event) => { sent.push(event); };
contacts.initContactSync();
purge.initPersonRemovedSync();
engine.initSyncEngine();
chats.setHistoryMirror(null);

const rowIds = () => chats.loadPersistedChats().map((c) => c.id).sort().join(",");
const removeNote = (pot, id, at) => getDeviceSync().injectEvent(
  { type: "sync_change", pot, op: "remove", id, updatedAt: new Date(at).toISOString(), origin: "A", ts: new Date(at).toISOString() }, A);

// 1 — device A purges X
device(A, [row(A, X, 100), row(A, Y, 100)]);
store.set("aregoland_contacts", JSON.stringify([contact(X), contact(Y)]));
purge.purgePersonLocally(X, { meDeviceId: A });
await wait(20);
ok(sent.some((e) => e.type === "sync_change" && e.pot === "person_removed" && e.op === "remove" && e.id === X), "1 the purge sends the person's removal note");
ok(sent.some((e) => e.type === "sync_change" && e.pot === "contact" && e.op === "remove" && e.id === X), "1 and the contact's");
ok(rowIds() === Y, `1 A's row of X is gone (rows: ${rowIds()})`);

// 2 — device B gets the live note
device(B, [row(B, X, 100), row(B, Y, 100)]);
chats.saveHistory(pair(B, X), [msg("x1", 100)]);
store.set("aregoland_call_log", JSON.stringify([call(X, 90), call(Y, 90)]));
removeNote("person_removed", X, Date.now());
await wait(50);
ok(rowIds() === Y, `2 B's row of X is gone (rows: ${rowIds()})`);
ok(chats.loadHistory(pair(B, X)).length === 0, "2 B's history with X is gone");
ok(calls.loadCallLog().map((c) => c.contactId).join(",") === Y, "2 B's call log keeps only Y");

// 3 — a conversation newer than the removal stays
const removedAt = Date.now();
device(B, [row(B, X, removedAt + 60_000)]);
removeNote("person_removed", X, removedAt);
await wait(50);
ok(rowIds() === X, "3 a newer conversation with X stays");

// 4 — offline device, note in a full state
device(B, [row(B, X, 100), row(B, Y, 100)]);
await engine.applySyncState({ type: "sync_state", full: true, maxSeq: 0, pots: {}, tombstones: { person_removed: { [X]: Date.now() } } }, A);
await wait(50);
ok(rowIds() === Y, `4 the full state's note clears X (rows: ${rowIds()})`);

// 5 — only the contact's note (Haus „aus Kontakten entfernen")
device(B, [row(B, X, 100)]);
store.set("aregoland_contacts", JSON.stringify([contact(X)]));
removeNote("contact", X, Date.now());
await wait(50);
ok(contacts.loadContacts().length === 0, "5 the contact goes");
ok(rowIds() === X, "5 the conversation stays");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
