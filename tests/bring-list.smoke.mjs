// Smoke-Test für „Wer bringt was" (src/app/lib/bring-list.ts, 11.19).
//
// Abgesichert (lokale Kern-Logik + Merge):
//   • createBringList: Titel, leere Posten gefiltert; Zähler.
//   • addBringItem / setBringClaim (Claim + Freigabe) / removeBringItem.
//   • applyReceivedBringList: Titel-LWW, PRO-POSTEN-LWW (Claim), Union neuer
//     Posten, älterer Stand verworfen; Löschen per deletedAt-LWW.
//   • Pending-Outbox: pro Listen-Id nur eine Fassung; entfernen.
// (Die Absender-/Mitglieds-Bindung folgt dem group_areas/pinboard-Muster und
//  wird — wie alle P2P-Stränge — über 2 Geräte vom Tester geprüft.)
//
// Läuft als:  npx tsx tests/bring-list.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const {
  createBringList,
  addBringItem,
  setBringClaim,
  removeBringItem,
  loadBringLists,
  bringListCount,
  applyReceivedBringList,
  loadBringPending,
  addBringPending,
  removeBringPending,
  announceBringList,
} = await import("../src/app/lib/bring-list.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");

// Die Bereichs-Toepfe am Daten-Verteiler anmelden (1655): seit dort spiegelt
// jede Aenderung an einem Kreis-Bereich auch auf die EIGENEN Geraete. Ohne
// Anmeldung ist der Spiegel ein No-op, und der Verteiler schreibt das laut auf
// stderr — ein gruener Lauf saehe im Gate-Protokoll aus wie ein kaputter.
// Gemessen wird der Spiegel selbst in `group-area-sync.smoke.mjs`.
initGroupAreaContentSync();
// Card 11 part 2: the Pinnwand and „Wer bringt was“ run in the core's cards
// module; their pots are registered once it stands — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();


let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const G = "g1";
const me = { deviceId: "me1" };

const l = createBringList(G, "Grillfest", ["Salat", "Kohle", "   "], me);
ok(l.title === "Grillfest", "Titel");
ok(l.items.length === 2, "leere Posten gefiltert (Salat+Kohle)");
ok(bringListCount(G) === 1, "count 1");

ok(addBringItem(l.id, "Getränke").items.length === 3, "addItem → 3 Posten");
ok(addBringItem(l.id, "   ") === null, "leerer Posten → null");

const salatId = l.items[0].id;
const c = setBringClaim(l.id, salatId, { deviceId: "u2", name: "Ben" });
ok(c.items.find((i) => i.id === salatId).claimedByName === "Ben", "Claim gesetzt");
ok(!setBringClaim(l.id, salatId, null).items.find((i) => i.id === salatId).claimedByDeviceId, "Freigabe");

const kohleId = l.items[1].id;
removeBringItem(l.id, kohleId);
ok(!loadBringLists(G)[0].items.find((i) => i.id === kohleId), "entfernter Posten raus aus load");
ok(loadBringLists(G)[0].items.length === 2, "2 sichtbare Posten (Salat+Getränke)");

// Merge: Titel-LWW + Pro-Posten-Claim-LWW + Union neuer Posten
const stored = loadBringLists(G)[0];
const items = stored.items;
// 2950c: Stempel duerfen nicht aus der Zukunft kommen, und jedes Mitglied
// bringt nur, was ihm zusteht — der Ersteller (me1) Titel und neue Posten,
// Cara (u9) nur IHREN Claim. Darum zwei Pakete statt einem.
const SPAETER = new Date(Date.now() + 60_000).toISOString();
const incoming = {
  id: stored.id, groupId: G, title: "Grillfest 2025", titleUpdatedAt: SPAETER,
  items: [
    { id: "bi-brot", label: "Brot", updatedAt: SPAETER },
  ],
  createdBy: "me1", createdAt: stored.createdAt,
};
ok(applyReceivedBringList(incoming, "me1") === true, "applyReceived → true");
applyReceivedBringList({
  id: stored.id, groupId: G, title: "Grillfest 2025", titleUpdatedAt: SPAETER,
  items: [{ id: items[0].id, label: items[0].label, claimedByDeviceId: "u9", claimedByName: "Cara", updatedAt: SPAETER }],
  createdBy: "me1", createdAt: stored.createdAt,
}, "u9");
const m = loadBringLists(G)[0];
ok(m.title === "Grillfest 2025", "Titel-LWW übernommen");
ok(m.items.find((i) => i.id === items[0].id).claimedByName === "Cara", "neuerer Salat-Claim übernommen");
ok(m.items.find((i) => i.id === "bi-brot"), "neuer Posten Brot per Union");
ok(m.items.find((i) => i.id === items[1].id), "Getränke (nur lokal) bleibt (Union überlebt)");

// 2950c: niemand beansprucht fuer einen anderen, und nur der Ersteller benennt um.
applyReceivedBringList({
  id: stored.id, groupId: G, title: "Fremd", titleUpdatedAt: new Date(Date.now() + 90_000).toISOString(),
  items: [{ id: items[1].id, label: items[1].label, claimedByDeviceId: "u2", claimedByName: "Ben", updatedAt: new Date(Date.now() + 90_000).toISOString() }],
  createdBy: "me1", createdAt: stored.createdAt,
}, "u9");
ok(loadBringLists(G)[0].title === "Grillfest 2025", "Titel nur vom Ersteller (2950c)");
ok(!loadBringLists(G)[0].items.find((i) => i.id === items[1].id).claimedByDeviceId, "kein Claim fuer einen anderen (2950c)");

// älterer Titel verworfen
applyReceivedBringList({ id: stored.id, groupId: G, title: "ALT", titleUpdatedAt: "2000-01-01T00:00:00.000Z", items: [], createdBy: "me1", createdAt: stored.createdAt }, "me1");
ok(loadBringLists(G)[0].title === "Grillfest 2025", "älterer Titel verworfen (LWW)");

// An OLDER claim on the same item loses too (1322z): without this the per-item
// LWW was only half measured — an incoming item that always wins stayed green.
applyReceivedBringList({
  id: stored.id, groupId: G, title: "Grillfest 2025", titleUpdatedAt: SPAETER,
  items: [{ id: items[0].id, label: items[0].label, claimedByDeviceId: "u7", claimedByName: "Dora", updatedAt: "2000-01-01T00:00:00.000Z" }],
  createdBy: "me1", createdAt: stored.createdAt,
}, "u7");
ok(loadBringLists(G)[0].items.find((i) => i.id === items[0].id).claimedByName === "Cara", "älterer Salat-Claim verworfen (Posten-LWW)");

// Löschen per deletedAt-LWW — und ein Stempel aus der Zukunft zaehlt nicht (2950c)
applyReceivedBringList({ id: stored.id, groupId: G, title: "x", titleUpdatedAt: "", items: [], createdBy: "me1", createdAt: stored.createdAt, deleted: true, deletedAt: "2999-02-01T00:00:00.000Z" }, "me1");
ok(bringListCount(G) === 1, "Löschen mit Zukunfts-Stempel verworfen (2950c)");
applyReceivedBringList({ id: stored.id, groupId: G, title: "x", titleUpdatedAt: "", items: [], createdBy: "me1", createdAt: stored.createdAt, deleted: true, deletedAt: new Date(Date.now() + 120_000).toISOString() }, "me1");
ok(bringListCount(G) === 0, "Löschen per LWW übernommen");

// Pending
// 4348: the queue lies in the travelling pot, addressed by the TARGET device — a
// room is a pair room of THIS device (`targetOfRoom`), so the world has one.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "me", keyType: "jwk" }));
const room = "me:peer";
addBringPending(room, stored);
addBringPending(room, { ...stored, title: "neu" });
ok(loadBringPending(room).length === 1, "Pending: pro Id nur eine Fassung");
removeBringPending(room, stored.id);
ok(loadBringPending(room).length === 0, "Pending: entfernt");

// Fanout-Event-Vertrag: announce feuert mit `recipientDeviceIds` (Regression 757ad).
let firedBL = null;
addEventListener("aregoland-send-bring-list", (e) => { firedBL = e.detail; });
announceBringList(stored, ["dev2"]);
ok(firedBL && Array.isArray(firedBL.recipientDeviceIds) && firedBL.recipientDeviceIds[0] === "dev2", "announce feuert mit recipientDeviceIds");
ok(firedBL && firedBL.list && firedBL.list.id === stored.id, "announce trägt die Liste");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
