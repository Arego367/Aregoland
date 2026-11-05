// Smoke-Test für die Pinnwand (src/app/lib/pinboard.ts, 11.18).
//
// Abgesichert (lokale Kern-Logik):
//   • addOwnPinboardEntry: Felder, Trim, leere Felder → undefined, order steigt.
//   • loadPinboardEntries: pro Gruppe getrennt, oberster (größte order) zuerst.
//   • removeOwnPinboardEntry: deleted-Marke, fällt aus der Liste, Zähler stimmt.
//   • applyReceivedPinboardEntry: kaputte Eingabe → false.
//   • Pending-Outbox: pro Eintrag-Id nur neueste Fassung; entfernen.
// (Die Absender-/Mitglieds-Bindung im Empfang folgt dem group_areas-Muster und
//  wird — wie bei allen P2P-Strängen — über 2 Geräte vom Tester geprüft.)
//
// Läuft als:  npx tsx tests/pinboard.smoke.mjs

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
  addOwnPinboardEntry,
  loadPinboardEntries,
  pinboardCount,
  removeOwnPinboardEntry,
  applyReceivedPinboardEntry,
  loadPinboardPending,
  addPinboardPending,
  removePinboardPending,
  announcePinboardEntry,
} = await import("../src/app/lib/pinboard.ts");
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
const me = { deviceId: "me1", name: "Ich" };

ok(pinboardCount(G) === 0 && loadPinboardEntries(G).length === 0, "Start: leer");

const e1 = addOwnPinboardEntry(G, { text: "Hallo", link: "https://x.de" }, me);
ok(e1.text === "Hallo" && e1.link === "https://x.de" && e1.groupId === G, "add: Felder");
ok(e1.authorDeviceId === "me1" && e1.authorName === "Ich", "add: Autor");
ok(pinboardCount(G) === 1, "count 1");

const e2 = addOwnPinboardEntry(G, { text: "Zweiter" }, me);
ok(e2.order > e1.order, "order steigt");
ok(loadPinboardEntries(G)[0].id === e2.id, "oberster (größte order) zuerst");

addOwnPinboardEntry("g2", { text: "Andere" }, me);
ok(pinboardCount(G) === 2 && pinboardCount("g2") === 1, "Gruppen getrennt");

const e3 = addOwnPinboardEntry(G, { text: "   ", link: "  https://y.de  " }, me);
ok(e3.text === undefined, "leerer Text → undefined");
ok(e3.link === "https://y.de", "Link getrimmt");

const removed = removeOwnPinboardEntry(e1.id);
ok(removed && removed.deleted === true, "remove → deleted-Marke");
ok(!loadPinboardEntries(G).some((e) => e.id === e1.id), "gelöschter fällt aus der Liste");
ok(pinboardCount(G) === 2, "count nach remove (e2+e3)");
ok(removeOwnPinboardEntry("gibtsnicht") === null, "remove unbekannt → null");

ok(applyReceivedPinboardEntry(null, "peer") === false, "receive null → false");
ok(applyReceivedPinboardEntry({ id: 1 }, "peer") === false, "receive kaputte Struktur → false");

// 4348: the queue lies in the travelling pot, addressed by the TARGET device — a
// room is a pair room of THIS device (`targetOfRoom`), so the world has one.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "me", keyType: "jwk" }));
const room = "me:peer";
addPinboardPending(room, { id: "p1", groupId: G, authorDeviceId: "me1", authorName: "Ich", order: 1, createdAt: "t1", updatedAt: "t1" });
addPinboardPending(room, { id: "p1", groupId: G, authorDeviceId: "me1", authorName: "Ich", order: 1, createdAt: "t1", updatedAt: "t2" });
ok(loadPinboardPending(room).length === 1, "Pending: pro Id nur eine Fassung");
ok(loadPinboardPending(room)[0].updatedAt === "t2", "Pending: neueste behalten");
removePinboardPending(room, "p1", "t2");
ok(loadPinboardPending(room).length === 0, "Pending: entfernt");

// Fanout-Event-Vertrag: announce feuert mit `recipientDeviceIds` (Regression 757ad).
let firedPB = null;
addEventListener("aregoland-send-pinboard", (e) => { firedPB = e.detail; });
announcePinboardEntry({ id: "px", groupId: G, authorDeviceId: "me1", authorName: "Ich", order: 1, createdAt: "t", updatedAt: "t" }, ["dev2"]);
ok(firedPB && Array.isArray(firedPB.recipientDeviceIds) && firedPB.recipientDeviceIds[0] === "dev2", "announce feuert mit recipientDeviceIds");
ok(firedPB && firedPB.entry && firedPB.entry.id === "px", "announce trägt den Eintrag");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
