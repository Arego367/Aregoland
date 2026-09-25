// A queue ends with the relation it serves — here: with one's own membership
// in a circle (cover sheet 1875, step f).
//
// CAUSE (measured, not read): a circle post goes to every member over the PAIR
// room with them and therefore waits under their device ID, not under the
// circle ID. `clearChatLocal(groupId)` never gets there. After one's own exit
// these stayed behind:
//   - both entries (`removeGroupForMe`): circle text in the pot, circle file,
//     a waiting moment revoke;
//   - the deletion note of another own device: the same, plus the waiting
//     circle events (`leaveGroup` does not run there).
// The resend run then finds no members any more and only ends the trying —
// text and file bytes stayed without any deadline (R6), and the pot carried
// them on to all own devices.
//
// What this run holds:
//   1. Exit via `removeGroupForMe`: nothing of this circle waits any more, in
//      none of the twelve queues.
//   2. Exit via the deletion note of another own device: likewise.
//   3. COUNTER-DIRECTION: the second circle with the same person stays whole,
//      and the 1:1 queue to them (text in the pot, direct file) stays.
//   4. COUNTER-DIRECTION: one's own `left`, which the send queues only AFTER
//      the clearing, stays — otherwise nobody would learn of the exit.
//   5. COUNTER-DIRECTION: where nothing waited, nothing appears.
//   6. The move of a circle (`purgeGroupContentLocal` after the rewrite) does
//      NOT clear these entries — there they are rewritten to the new ID, and
//      the file rewrite runs alongside. Driven (2373c): `purgeGroupContentLocal`
//      on a seeded circle, and the real `followGroupMove`.
//
// Counter-probes before entry (each proven on the tree, then turned back):
//   exit without pair-room clearing                        -> red (1)
//   deletion-note hook back to purgeGroupContentLocal      -> red (2, 6)
//   circle text of ALL circles cleared instead of this one -> red (3, 5)
//   circle events cleared only after queueing              -> red (4)
//   moments: every revoke instead of this circle's         -> red (3, 5)
//   clearChatLocal also clears the circle's pair-room text -> red (6a, 2373c)
//
// Runs as:  npx tsx tests/circle-exit-queues.smoke.mjs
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch {}
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class extends globalThis.Event { constructor(type, init) { super(type); this.detail = init?.detail; } };

const idb = new Map();
const later = (fn) => { const r = {}; queueMicrotask(() => { r.result = fn(); r.onsuccess?.(); }); return r; };
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const db = {
        objectStoreNames: { contains: (n) => idb.has(`${dbName}/${n}`) },
        createObjectStore: (n) => { if (!idb.has(`${dbName}/${n}`)) idb.set(`${dbName}/${n}`, new Map()); return { createIndex() {}, indexNames: { contains: () => true } }; },
        transaction: (name) => {
          const key = `${dbName}/${Array.isArray(name) ? name[0] : name}`;
          if (!idb.has(key)) idb.set(key, new Map());
          const rows = idb.get(key);
          const tx = {};
          tx.objectStore = () => ({
            get: (k) => later(() => (rows.has(k) ? structuredClone(rows.get(k)) : undefined)),
            getAllKeys: () => later(() => [...rows.keys()]),
            put: (v, k) => { rows.set(k, structuredClone(v)); return {}; },
            delete: (k) => { rows.delete(k); return {}; },
            openCursor: () => {
              const r = {};
              const keys = [...rows.keys()];
              let i = 0;
              const step = () => {
                if (i >= keys.length) { r.result = null; r.onsuccess?.(); queueMicrotask(() => tx.oncomplete?.()); return; }
                const k = keys[i++];
                r.result = { key: k, value: structuredClone(rows.get(k)), delete: () => rows.delete(k), update: (v) => rows.set(k, structuredClone(v)), continue: () => queueMicrotask(step) };
                r.onsuccess?.();
              };
              queueMicrotask(step);
              tx._cursor = true;
              return r;
            },
          });
          queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => { if (!tx._cursor) tx.oncomplete?.(); })));
          return tx;
        },
      };
      req.result = db;
      req.transaction = { objectStore: () => ({ createIndex() {}, indexNames: { contains: () => true } }) };
      try { req.onupgradeneeded?.(); } catch { /* fremde Datenbank mit Indizes — hier egal */ }
      req.onsuccess?.();
    });
    return req;
  },
};

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const M = "b1b1b1b1b1b1b1b1b1b1b1b1";
const G1 = "group-kreis-eins";
const G2 = "group-kreis-zwei";
const raum = [ICH, M].sort().join(":");
store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));

const chats = await import("../src/app/lib/chats.ts");
const q = await import("../src/app/lib/delivery-queue.ts");
const members = await import("../src/app/lib/menschen-group-members.ts");
const teardown = await import("../src/app/lib/group-teardown.ts");
const areas = await import("../src/app/lib/group-areas.ts");
const pin = await import("../src/app/lib/pinboard.ts");
const bring = await import("../src/app/lib/bring-list.ts");
const poll = await import("../src/app/lib/poll.ts");
const tt = await import("../src/app/lib/group-timetable.ts");
const cost = await import("../src/app/lib/cost-split.ts");
const budget = await import("../src/app/lib/group-budget.ts");
const moments = await import("../src/app/lib/moments.ts");
const att = await import("../src/app/lib/group-attachments.ts");
const ev = await import("../src/app/lib/group-event-pending.ts");
const { applySyncState } = await import("../src/app/lib/sync-engine.ts");
q.initDeliveryQueueSync();
members.initGroupSync();
teardown.initGroupTeardown();

const now = new Date().toISOString();
async function saeen(G) {
  members.saveGroupMeta({ id: G, name: G, createdAt: now });
  members.saveGroupMembers(G, [{ deviceId: ICH, displayName: "Ich", role: "owner" }, { deviceId: M, displayName: "M", role: "member" }]);
  chats.savePendingMessage(raum, `txt-${G}`, "hallo", G);
  await chats.savePendingFile(raum, { msgId: `file-${G}`, fileData: "AAAA", fileName: "a", fileMime: "text/plain", groupId: G });
  areas.addGroupAreasPending(raum, { groupId: G, updatedAt: now, areas: {} });
  pin.addPinboardPending(raum, { id: `pin-${G}`, groupId: G, updatedAt: now });
  bring.addBringPending(raum, { id: `bring-${G}`, groupId: G, updatedAt: now });
  poll.addPollPending(raum, { id: `poll-${G}`, groupId: G, updatedAt: now });
  tt.addTimetablePending(raum, { id: `tt-${G}`, groupId: G, updatedAt: now });
  cost.addCostPending(raum, "expense", { id: `cost-${G}`, groupId: G });
  budget.addBudgetPending(raum, { kind: "expense", item: { id: `bud-${G}`, groupId: G } });
  moments.addMomentPending(raum, { kind: "revoke", momentId: `mom-${G}`, msg: { momentId: `mom-${G}` }, groupId: G });
  await att.putAttachment(`att-${G}`, { dataUrl: "data:x", mime: "image/png", groupId: G });
  att.addAttachmentPending(raum, `att-${G}`);
  ev.addGroupEventPending(raum, M, { _t: "group_event", action: "meta_updated", groupId: G, senderDeviceId: ICH, ts: now });
}
async function zaehle(G) {
  const files = await chats.loadPendingFiles(raum);
  const attIds = att.loadAttachmentPending(raum);
  return {
    kreisText: q.loadOrders(M).filter((o) => o.order?.groupId === G).length,
    kreisDatei: files.filter((f) => f.groupId === G).length,
    bereiche: areas.loadGroupAreasPending(raum).filter((c) => c.groupId === G).length,
    pinnwand: pin.loadPinboardPending(raum).filter((e) => e.groupId === G).length,
    mitbringen: bring.loadBringPending(raum).filter((e) => e.groupId === G).length,
    umfrage: poll.loadPollPending(raum).filter((e) => e.groupId === G).length,
    stundenplan: tt.loadTimetablePending(raum).filter((e) => e.groupId === G).length,
    kosten: cost.loadCostPending(raum).filter((e) => e.item?.groupId === G).length,
    budget: budget.loadBudgetPending(raum).filter((e) => e.item?.groupId === G).length,
    momente: moments.loadMomentPending(raum).filter((e) => e.groupId === G).length,
    anhang: attIds.filter((id) => id === `att-${G}`).length,
    ereignis: ev.loadGroupEventPending(raum).filter((e) => e.evt?.groupId === G).length,
  };
}
let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  FEHLER  ${m}`); } };
const warte = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const EINS = "txt-eins";

async function aufbau() {
  store.clear(); idb.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  await saeen(G1); await saeen(G2);
  chats.savePendingMessage(raum, EINS, "eins zu eins");
  await chats.savePendingFile(raum, { msgId: "file-eins", fileData: "CCCC", fileName: "c", fileMime: "text/plain" });
  const v1 = await zaehle(G1), v2 = await zaehle(G2);
  ok(Object.values(v1).every((n) => n === 1) && Object.values(v2).every((n) => n === 1),
    `Vorbedingung: in beiden Kreisen wartet jede der zwoelf Warteschlangen (${JSON.stringify(v1)})`);
}
async function gegenrichtung(wo) {
  const z2 = await zaehle(G2);
  for (const [k, n] of Object.entries(z2)) ok(n === 1, `${wo}: zweiter Kreis → ${k} bleibt`);
  ok(q.loadOrders(M).some((o) => o.receipt === EINS), `${wo}: der 1:1-Text an dieselbe Person bleibt`);
  ok((await chats.loadPendingFiles(raum)).some((f) => f.msgId === "file-eins"), `${wo}: die direkte Datei an sie bleibt`);
}

// ── 1. Austritt ueber beide Einstiege ───────────────────────────────────────
{
  await aufbau();
  const left = { _t: "group_event", action: "left", groupId: G1, memberDeviceId: ICH, senderDeviceId: ICH, ts: now };
  // Wie der echte Versand: Empfaenger synchron festhalten, das `left` erst
  // nach einem `await` einreihen — also NACH der Raeumung.
  teardown.removeGroupForMe(G1, () => { void Promise.resolve().then(() => ev.addGroupEventPending(raum, M, left)); });
  await warte();
  const z = await zaehle(G1);
  for (const [k, n] of Object.entries(z)) {
    if (k === "ereignis") continue;
    ok(n === 0, `1: Austritt → ${k} wartet nicht mehr`);
  }
  const ereignisse = ev.loadGroupEventPending(raum).filter((e) => e.evt?.groupId === G1);
  ok(ereignisse.length === 1 && ereignisse[0].evt.action === "left", `4: nur das eigene left wartet noch (${ereignisse.map((e) => e.evt.action)})`);
  await gegenrichtung("3 (Austritt)");
}

// ── 2. Die Loesch-Notiz eines anderen eigenen Geraets ────────────────────────
{
  await aufbau();
  await applySyncState({ type: "sync_state", full: false, maxSeq: 0, pots: {}, removes: { group: [{ id: G1, at: Date.now() + 1000 }] }, ts: new Date().toISOString() }, "p2p");
  await warte();
  ok(!members.loadGroupMeta(G1), "2: Vorbedingung — die Notiz hat den Kreis hier genommen");
  const z = await zaehle(G1);
  for (const [k, n] of Object.entries(z)) ok(n === 0, `2: Loesch-Notiz → ${k} wartet nicht mehr`);
  await gegenrichtung("3 (Loesch-Notiz)");
}

// ── 5. Wo nichts wartete, entsteht nichts ───────────────────────────────────
{
  await aufbau();
  const G3 = "group-kreis-leer";
  members.saveGroupMeta({ id: G3, name: G3, createdAt: now });
  const vorherTopf = store.get("aregoland_delivery_queue");
  const vorherKeys = [...store.keys()].filter((k) => k.includes("pending")).sort().join();
  const vorherIdb = JSON.stringify([...(idb.get("aregoland-pending-files/files") ?? new Map()).entries()]);
  teardown.removeGroupForMe(G3);
  await warte();
  ok(store.get("aregoland_delivery_queue") === vorherTopf, "5: der Topf ist nicht neu geschrieben");
  ok([...store.keys()].filter((k) => k.includes("pending")).sort().join() === vorherKeys, "5: kein Warteschlangen-Schluessel entstanden oder verschwunden");
  ok(JSON.stringify([...(idb.get("aregoland-pending-files/files") ?? new Map()).entries()]) === vorherIdb, "5: die Datei-Warteschlange ist unveraendert");
}

// ── 6. The move does not clear these entries (2373c: driven, not read) ──────
// The move of a circle calls `purgeGroupContentLocal` on the old ID after the
// rewrite. Whatever that call reaches — however many calls deep (e.g. through
// `clearChatLocal`) — must leave the pair-room entries of the circle alone:
//   6a. `purgeGroupContentLocal` alone, on a seeded circle: circle text, circle
//       file and the moment packet still wait (the other queues it does clear).
//   6b. The real member-side move (`followGroupMove` onto a bound ID): each of
//       the three entries still waits, under the old or the new ID — none lost.
{
  const PAAR = ["kreisText", "kreisDatei", "momente"];
  await aufbau();
  teardown.purgeGroupContentLocal(G1);
  await warte();
  const z = await zaehle(G1);
  for (const k of PAAR) ok(z[k] === 1, `6a: purgeGroupContentLocal → ${k} still waits (${z[k]})`);
  ok(z.pinnwand === 0, "6a: counter-probe — purgeGroupContentLocal did run (the pinboard packet is gone)");

  await aufbau();
  const { BOUND_GROUP_ROOM_PREFIX } = await import("../src/app/lib/room-id.ts");
  const { followGroupMove } = await import("../src/app/lib/group-move.ts");
  const NEU = `${BOUND_GROUP_ROOM_PREFIX}2373c${"0".repeat(20)}`;
  followGroupMove(G1, NEU);
  await warte();
  ok(!members.loadGroupMeta(G1) && !!members.loadGroupMeta(NEU), "6b: counter-probe — the move ran (meta now under the new ID only)");
  const alt = await zaehle(G1), neu = await zaehle(NEU);
  for (const k of PAAR) ok(alt[k] + neu[k] === 1, `6b: move → ${k} still waits (old ${alt[k]}, new ${neu[k]})`);
  const { code } = await import("./harness/source-reader.mjs");
  ok(/setGroupTeardownHook\(applyGroupExitFromSisterDevice\)/.test(code("src/app/lib/group-teardown.ts")),
    "6: the deletion-note hook takes the whole exit");
}

console.log(failed ? `\n${failed} Pruefung(en) rot.` : "\nAlle Pruefungen gruen.");
process.exit(failed ? 1 : 0);
