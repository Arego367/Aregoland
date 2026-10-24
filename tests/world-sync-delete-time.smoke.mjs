// 3041k (Tages-Review 3040, T5; commit cd53b5cf, 2949t) — a REMOTE remove of
// a world entry keeps the SENDER's delete time. The sync engine sets the delete
// note (tombstone) with the sender's time before it calls the pot's
// `applyRemove`; world-sync's `remoteDeletedAt` hands exactly that time on to
// `internalRemoveFilter` / `internalRemoveList` / `internalRemoveSeen`. Before,
// those stamped `Date.now()` at receive time, which raised the note to the
// arrival time — and an edit the other device made between the delete and its
// arrival was then refused as a resurrection.
// Real `src/app/lib/world-sync.ts` + `sync-engine.ts` + `world-storage.ts` +
// `device-sync-tombstones.ts`; only localStorage, a little DOM and `fetch` are
// faked (harness of space-cloud-content-at).
//
//   D1) a remote remove of a world filter (fed through the engine's state
//       apply, `applySyncState`) deletes the local filter, and the stored
//       delete time is the sender's time, not the receive time.
//   D2) an edit of that filter made on another device AFTER the sender's
//       delete but BEFORE the remove arrived is still taken.
//   D3) + D4) the same for a world list and a seen record.
//
// Run:  npx tsx tests/world-sync-delete-time.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 204, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) });

let pass = 0;
let fail = 0;
const ok = (cond, label) => {
  if (cond) { pass += 1; console.log(`OK ${label}`); }
  else { fail += 1; console.error(`X ${label}`); }
};

store.set('aregoland_identity', JSON.stringify({ deviceId: 'devA', keyType: 'jwk', displayName: 'Ich', createdAt: '2026-01-01T00:00:00.000Z' }));

const worldSync = await import('../src/app/lib/world-sync.ts');
const engine = await import('../src/app/lib/sync-engine.ts');
const storage = await import('../src/app/lib/world-storage.ts');
const tombs = await import('../src/app/lib/device-sync-tombstones.ts');

// 3642t: the pots register once the core's cards module stands (card 0.134.5).
await worldSync.initWorldSync();

// Times hang on the run's clock (tombstones older than 180 days are swept).
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const T_CREATED = NOW - 10 * 60_000; // entry made on this device
const T_DELETE = NOW - 5 * 60_000;   // sender (device B) deleted it
const T_EDIT = NOW - 2 * 60_000;     // device C edited it — after the delete, before its arrival

const remoteState = (pots, removes) => ({ type: 'sync_state', full: false, pots, removes, ts: new Date().toISOString() });

// ── D1/D2: world filter ──────────────────────────────────────────────────────
const filter = { id: 'wf-1', kind: 'filter', name: 'Nachrichten', icon: 'Newspaper', tone: 'blue', source: 'ard-zdf', broadcasters: [], categories: [], shows: [], hideKeywords: [], hideSeen: true, sort: 'newest', contentTypes: [], createdAt: iso(T_CREATED), updatedAt: iso(T_CREATED) };
ok(storage.internalSaveFilter(filter), 'D0 filter stored locally');

await engine.applySyncState(remoteState({}, { world_filter: [{ id: 'wf-1', at: T_DELETE }] }), 'devB');
ok(!storage.listFilters().some((f) => f.id === 'wf-1'), 'D1 remote remove deleted the filter');
const fAt = tombs.tombstonedAt('world_filter', 'wf-1');
ok(fAt === T_DELETE, `D1 filter delete time is the sender's (${iso(T_DELETE)}), got ${fAt ? iso(fAt) : 0}`);

await engine.applySyncState(remoteState({ world_filter: [{ ...filter, name: 'Nachrichten neu', updatedAt: iso(T_EDIT) }] }, {}), 'devC');
const fBack = storage.listFilters().find((f) => f.id === 'wf-1');
ok(fBack?.name === 'Nachrichten neu', 'D2 edit made after the delete, before its arrival, is taken (filter)');

// ── D3: world list ───────────────────────────────────────────────────────────
const list = { id: 'wl-1', kind: 'list', name: 'Abends', icon: 'Bookmark', tone: 'blue', sort: 'newest', contentTypes: [], hideSeen: false, itemIds: [], itemAddedAt: {}, itemRemovedAt: {}, createdAt: iso(T_CREATED), updatedAt: iso(T_CREATED) };
ok(storage.internalSaveList(list), 'D0 list stored locally');
await engine.applySyncState(remoteState({}, { world_list: [{ id: 'wl-1', at: T_DELETE }] }), 'devB');
ok(!storage.listLists().some((l) => l.id === 'wl-1'), 'D3 remote remove deleted the list');
const lAt = tombs.tombstonedAt('world_list', 'wl-1');
ok(lAt === T_DELETE, `D3 list delete time is the sender's, got ${lAt ? iso(lAt) : 0}`);
await engine.applySyncState(remoteState({ world_list: [{ ...list, name: 'Abends neu', updatedAt: iso(T_EDIT) }] }, {}), 'devC');
ok(storage.listLists().find((l) => l.id === 'wl-1')?.name === 'Abends neu', 'D3 later edit is taken (list)');

// ── D4: seen record ──────────────────────────────────────────────────────────
const seen = { itemId: 'item-1', seenAt: iso(T_CREATED), updatedAt: iso(T_CREATED) };
ok(storage.internalSaveSeen(seen), 'D0 seen record stored locally');
await engine.applySyncState(remoteState({}, { world_seen: [{ id: 'item-1', at: T_DELETE }] }), 'devB');
ok(!storage.listSeen().some((r) => r.itemId === 'item-1'), 'D4 remote remove deleted the seen record');
const sAt = tombs.tombstonedAt('world_seen', 'item-1');
ok(sAt === T_DELETE, `D4 seen delete time is the sender's, got ${sAt ? iso(sAt) : 0}`);
await engine.applySyncState(remoteState({ world_seen: [{ itemId: 'item-1', seenAt: iso(T_EDIT), updatedAt: iso(T_EDIT) }] }, {}), 'devC');
ok(storage.listSeen().some((r) => r.itemId === 'item-1' && r.updatedAt === iso(T_EDIT)), 'D4 later mark is taken (seen)');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
