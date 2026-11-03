// 3004b — the founder deletes a channel he only ever MERGED in.
//
// 3004 made a missing channel count as deleted only where the sender showed it
// before (`Space.listKnownBy`). Gap: founder A merges admin B's channel X but
// never sends a sync containing it (his syncs go out on his own changes only,
// the version probe is quiet at equal versions). If his next change is
// deleting X, B and C never saw X from A → the deletion is ignored for good,
// and B's next sync brings X back to A (union merge, no tombstone).
//
// Fix: (1) a device with the list right that GAINS list ids in a merge shows
// its lists once more (re-send to the members); (2) the receivers record what
// a sync shows also on the stale/equal path (the re-send carries exactly the
// version it took over, so it is rejected there).
//
// The model below replays the listener's channel path with the real pure
// functions (version gate, deletion gate, deletion inference, known-by filter,
// union merge, record) for three devices — once per variant — and checks the
// wiring in `use-inbox-listener.ts`.
//
// Runs as:  npx tsx tests/space-list-known-by-reshow.smoke.mjs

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
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { channelsRemovedBySync, listDeletionGate, mergeSpaceChannels, spaceSyncSenderAuthority, spaceSyncSenderMay } = await import("../src/app/lib/spaces-domain.ts");
const { resolveConflict } = await import("../src/app/lib/gossip.ts");
const { listIdsOf, recordListKnownBy, removalsKnownToSender, listGained, listKnownByChanged } = await import("../src/app/lib/space-list-known-by.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

const T0 = Date.parse("2026-10-07T08:00:00.000Z");
let clock = T0;
const tick = () => (clock += 60_000);
const iso = (ms) => new Date(ms).toISOString();
const A = "AC-FOUNDER", B = "AC-ADMIN", C = "AC-GUEST";
const members = [
  { deviceId: A, role: "founder", roles: ["founder"] },
  { deviceId: B, role: "admin", roles: ["admin"] },
  { deviceId: C, role: "guest", roles: ["guest"] },
];
const ch = (id, at) => ({ id, spaceId: "s", name: id, isGlobal: false, readRoles: ["founder", "admin", "guest"], writeRoles: ["guest"], createdAt: iso(at) });

/**
 * One run of the flow. `knownBy` = the 3004 filter, `reshow` = 3004b (1),
 * `staleRecord` = 3004b (2).
 */
function run({ knownBy, reshow, staleRecord, D = A, K = B }) {
  const dev = {};
  const log = [];
  for (const id of [A, B, C]) {
    dev[id] = { id, channels: [], meta: { version: 0, lastChangedBy: "", lastChangedRole: "member", lastChangedAt: "" }, seen: undefined, listKnownBy: undefined, online: true, purged: [] };
  }
  const roleOf = (id) => members.find(m => m.deviceId === id).role;
  const may = (receiver, sender) => {
    const auth = spaceSyncSenderAuthority({ members, customRoles: [], founderId: A, senderDeviceId: sender, myDeviceId: receiver });
    return spaceSyncSenderMay(auth, "channels");
  };
  const iMay = (me) => spaceSyncSenderMay(spaceSyncSenderAuthority({ members, customRoles: [], founderId: A, senderDeviceId: me, myDeviceId: undefined }), "channels");
  const payloadOf = (s) => ({ channels: s.channels.map(c => ({ ...c })), members, versionMeta: { ...s.meta } });

  function receive(rId, sId, msg) {
    const r = dev[rId];
    if (!r.online) return;
    const gate = { ...msg.versionMeta, lastChangedBy: sId, lastChangedRole: roleOf(sId) };
    if (resolveConflict(r.meta, gate) !== "accept") {
      // stale / equal path
      if (staleRecord) {
        const next = recordListKnownBy(r.listKnownBy, sId, may(rId, sId), listIdsOf(msg.channels, []), listIdsOf(r.channels, []));
        if (listKnownByChanged(r.listKnownBy, next)) r.listKnownBy = next;
      }
      return;
    }
    const g = listDeletionGate({ seen: r.seen, localVersion: r.meta.version, incomingVersion: msg.versionMeta.version, mayChannels: may(rId, sId), mayRooms: may(rId, sId) });
    const raw = g.channels ? channelsRemovedBySync({
      localChannels: r.channels, localRooms: [], incomingChannels: msg.channels, incomingRooms: [],
      incomingMembers: msg.members, myDeviceId: rId, founderId: A, senderChangedAt: msg.versionMeta.lastChangedAt,
      channelsAuthoritative: g.channels, roomsAuthoritative: false, nowMs: clock,
    }) : { channelIds: [], roomIds: [] };
    const removed = knownBy ? removalsKnownToSender(raw, r.listKnownBy, sId, []) : raw;
    const before = listIdsOf(r.channels, []);
    r.seen = g.seen;
    r.channels = (may(rId, sId) ? mergeSpaceChannels(r.channels, msg.channels, clock) : r.channels)
      .filter(c => !removed.channelIds.includes(c.id));
    r.purged.push(...removed.channelIds);
    r.listKnownBy = recordListKnownBy(r.listKnownBy, sId, may(rId, sId), listIdsOf(msg.channels, []), listIdsOf(r.channels, []));
    r.meta = { version: Math.max(r.meta.version, msg.versionMeta.version), lastChangedBy: sId, lastChangedRole: roleOf(sId), lastChangedAt: msg.versionMeta.lastChangedAt };
    if (reshow && listGained(before, listIdsOf(r.channels, [])) && iMay(rId)) {
      log.push(`${rId} re-shows`);
      broadcast(rId);
    }
  }
  function broadcast(sId) {
    const msg = payloadOf(dev[sId]);
    for (const id of [A, B, C]) if (id !== sId) receive(id, sId, msg);
  }
  function change(sId, fn) {
    const s = dev[sId];
    tick();
    fn(s);
    s.meta = { version: s.meta.version + 1, lastChangedBy: sId, lastChangedRole: roleOf(sId), lastChangedAt: iso(clock) };
    broadcast(sId);
  }
  const has = (id, chId) => dev[id].channels.some(c => c.id === chId);

  // House with „general“, everybody synced.
  change(A, (s) => { s.channels = [ch("general", clock)]; });
  // D (the later deleter) goes offline. K creates X (reaches C only); D edits offline.
  dev[D].online = false;
  change(K, (s) => { s.channels = [...s.channels, ch("X", clock)]; });
  dev[D].online = true;
  const out = {};
  // D back online: his edit (sync without X) goes out.
  change(D, () => { /* rename */ });
  out.xAfterRenameK = has(K, "X");
  out.xAfterRenameC = has(C, "X");
  // K makes a further change — now D merges X.
  change(K, () => { /* edit */ });
  out.dMergedX = has(D, "X");
  // D deletes X.
  change(D, (s) => { s.channels = s.channels.filter(c => c.id !== "X"); });
  out.kAfterDelete = has(K, "X");
  out.cAfterDelete = has(C, "X");
  out.cPurgedX = dev[C].purged.includes("X");
  // Later: K edits once more — does X come back at D?
  change(K, () => { /* edit */ });
  out.dAfterKEdit = has(D, "X");
  out.log = log;
  return out;
}

// Two directions: founder A deletes admin B's X (D=A, K=B), and admin B
// deletes founder A's X (D=B, K=A). A founder's re-send wins the equal-version
// tie at the others (role tie-break, `resolveConflict`); an admin's re-send
// does not — there only the stale-path record sees it.
for (const [name, D, K] of [["founder deletes", A, B], ["admin deletes", B, A]]) {
  // ── 1) before 3004 (no known-by): the original finding ───────────────────
  {
    const r = run({ knownBy: false, reshow: false, staleRecord: false, D, K });
    if (D === A) ok(!r.xAfterRenameK, `${name} 1a without known-by D's offline-edit sync wipes K's concurrent X (the original finding)`);
    else ok(r.xAfterRenameK, `${name} 1a (admin's equal-version edit loses the tie at the founder — nothing to wipe)`);
  }
  // ── 2) 3004 only: the gap ──────────────────────────────────────────────────
  {
    const r = run({ knownBy: true, reshow: false, staleRecord: false, D, K });
    ok(r.xAfterRenameK && r.xAfterRenameC, `${name} 2a 3004 keeps the concurrent X at K and C`);
    ok(r.dMergedX, `${name} 2b D merges X from K's next sync`);
    ok(r.kAfterDelete && r.cAfterDelete, `${name} 2c GAP: D's deletion of X is ignored at K and C (D never showed X)`);
    ok(r.dAfterKEdit, `${name} 2d GAP: K's next sync brings X back to D (resurrection)`);
  }
  // ── 3) stale-path record alone: D never sends X ─────────────────────────────
  {
    const r = run({ knownBy: true, reshow: false, staleRecord: true, D, K });
    ok(r.kAfterDelete && r.cAfterDelete, `${name} 3a without the re-send nothing shows X from D`);
  }
  // ── 4) re-send alone ─────────────────────────────────────────────────────────
  {
    const r = run({ knownBy: true, reshow: true, staleRecord: false, D, K });
    ok(r.log.includes(`${D} re-shows`), `${name} 4a D re-shows its lists after merging X`);
    if (D === B) ok(r.kAfterDelete, `${name} 4b without the stale-path record the admin's equal-version re-send is rejected unseen at the founder — deletion still ignored there`);
    else ok(!r.kAfterDelete, `${name} 4b the founder's equal-version re-send wins the tie and is recorded on the normal path`);
  }
  // ── 5) 3004b: both ─────────────────────────────────────────────────────────
  {
    const r = run({ knownBy: true, reshow: true, staleRecord: true, D, K });
    ok(r.xAfterRenameK && r.xAfterRenameC, `${name} 5a the concurrent X still survives D's offline-edit sync (3004 kept)`);
    ok(r.dMergedX, `${name} 5b D merges X`);
    ok(!r.kAfterDelete && !r.cAfterDelete, `${name} 5c D's deletion of X now reaches K and C`);
    ok(r.cPurgedX, `${name} 5d and C purges its data`);
    ok(!r.dAfterKEdit, `${name} 5e K's next sync does not bring X back to D`);
    ok(!r.log.includes(`${C} re-shows`), `${name} 5f a device without the list right never re-sends`);
    ok(r.log.length <= 4, `${name} 5g the re-sends end by themselves (${r.log.join(", ")})`);
  }
}

// ── 6) helpers ────────────────────────────────────────────────────────────────
ok(listGained(new Set(["a"]), new Set(["a", "b"])) && !listGained(new Set(["a", "b"]), new Set(["a"])), "6a listGained: only new ids count");
ok(!listKnownByChanged({ x: ["b", "a"] }, { x: ["a", "b"] }) && listKnownByChanged({ x: ["a"] }, { x: ["a", "b"] }) && listKnownByChanged(undefined, { x: ["a"] }) && !listKnownByChanged(undefined, undefined),
  "6b listKnownByChanged ignores order, sees growth");

// ── 7) wiring in the listener ────────────────────────────────────────────────
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  const rejectAt = src.indexOf("!SpaceVersionStore.shouldAccept(msg.space_id, versionGate2945))) {");
  const bypassAt = src.indexOf("if (Array.isArray(msg.removedMembers))", rejectAt);
  const rejectHead = src.slice(rejectAt, bypassAt);
  ok(rejectAt > 0 && /recordListKnownBy\(\s*existing\[idx\]\?\.listKnownBy,\s*sender2945,/.test(rejectHead)
    && /spaceSyncSenderMay\(localAuth2945, 'channels'\)/.test(rejectHead)
    && /listKnownByChanged\(/.test(rejectHead) && /writeLocal\(SPACES_KEY/.test(rejectHead),
    "7a the stale path records what the sync shows (before the roster bypass)");
  const setAt = src.indexOf("SpaceVersionStore.set(msg.space_id, boundedVersionMeta(");
  const tail = src.slice(setAt, setAt + 2500);
  ok(setAt > 0 && /if \(stored2957 && identity\?\.deviceId && listGained\(/.test(tail)
    && /myDeviceId: undefined,/.test(tail)
    && /spaceSyncSenderMay\(mine3004b, 'channels'\) \|\| spaceSyncSenderMay\(mine3004b, 'rooms'\)/.test(tail)
    && /showGainedList\(msg\.space_id, identity\.deviceId, gainedIdsOf\(/.test(tail),
    "7b after the version is stored, a list-right device that gained ids re-sends to the members (on the ladder since 4012an)");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
