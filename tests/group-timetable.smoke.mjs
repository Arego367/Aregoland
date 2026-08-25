// Smoke-Test für den Gruppen-Stundenplan (src/app/lib/group-timetable.ts, 11.28).
//
// Abgesichert (lokale Kern-Logik):
//   • createTimetablePlan: Felder, Standard-Zeitraster, Wechselwochen aus.
//   • planSlots/lessonsForDay: Sortierung nach Raster, Wechselwochen-Filter.
//   • setTimetableLesson: anlegen, ändern, dieselbe Zelle trifft denselben
//     Eintrag; `applyToSubject` zieht Raum/Lehrkraft/Pack-Posten mit.
//   • bringForDay: Posten aus den Stunden des Tages, ohne Doppelte; eine
//     gestrichene Stunde nimmt ihre Posten mit.
//   • setTimetableSlots: weggenommene Zeile wird MARKIERT (nicht entfernt),
//     unveränderte Zeilen behalten ihren Stempel.
//   • removeTimetableLesson/removeTimetablePlan: removed-/deleted-Marken.
//   • applyReceivedTimetablePlan: kaputte Eingabe → false; Name/Einstellungen
//     per LWW; Raster-Zeilen und Einträge union-nach-Id + LWW je Stück.
//   • Struktur-Schutz: Einträge mit unmöglichem Wochentag fallen raus.
//   • Pending-Outbox: pro Plan nur die neueste Fassung.
//   • removeGroupTimetableLocal: Räumung beim Gruppen-Austritt (R6) — auch aus
//     den Outboxen.
//   • Fanout-Event-Vertrag: announce feuert mit `recipientDeviceIds`.
//
// Läuft als:  npx tsx tests/group-timetable.smoke.mjs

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
  createTimetablePlan,
  loadTimetablePlans,
  timetablePlanCount,
  defaultTimetableSlots,
  planSlots,
  lessonsForDay,
  lessonAt,
  bringForDay,
  setTimetableLesson,
  setTimetableSlots,
  setTimetableSettings,
  renameTimetablePlan,
  removeTimetableLesson,
  removeTimetablePlan,
  applyReceivedTimetablePlan,
  loadTimetablePending,
  addTimetablePending,
  removeTimetablePending,
  removeGroupTimetableLocal,
  announceTimetablePlan,
} = await import("../src/app/lib/group-timetable.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const G = "g1";
const me = { deviceId: "me1" };

// 1. Anlegen — Standard-Zeitraster steht, Wechselwochen aus.
const p1 = createTimetablePlan(G, "  Mila  ", me);
ok(p1.name === "Mila" && p1.groupId === G, "create: Name getrimmt + Gruppe");
ok(p1.source === "own" && p1.alternating === false, "create: eigene Quelle, keine Wechselwochen");
ok(p1.slots.length === 8 && p1.lessons.length === 0, "create: Standard-Raster, keine Stunden");
ok(planSlots(p1).filter((s) => s.isBreak).length === 2, "create: zwei Pausen im Raster");
ok(timetablePlanCount(G) === 1, "count 1");

const stunden = planSlots(p1).filter((s) => !s.isBreak);
const [s1, s2, s3] = stunden.map((s) => s.id);

// 2. Stunde eintragen + dieselbe Zelle trifft denselben Eintrag.
setTimetableLesson(p1.id, { weekday: 0, slotId: s1, subject: " Mathe " });
let plan = loadTimetablePlans(G)[0];
ok(lessonsForDay(plan, 0, "A").length === 1, "lesson: eine Stunde am Montag");
ok(lessonsForDay(plan, 0, "A")[0].subject === "Mathe", "lesson: Fach getrimmt");
setTimetableLesson(p1.id, { weekday: 0, slotId: s1, subject: "Deutsch", room: "R 12" });
plan = loadTimetablePlans(G)[0];
ok(lessonsForDay(plan, 0, "A").length === 1, "lesson: dieselbe Zelle legt nichts Zweites an");
ok(lessonAt(plan, 0, s1, "A").subject === "Deutsch", "lesson: Zelle überschrieben");
ok(lessonAt(plan, 0, s1, "A").room === "R 12", "lesson: Raum gesetzt");
ok(setTimetableLesson(p1.id, { weekday: 0, slotId: s2, subject: "   " }) === null, "lesson: leeres Fach wird abgewiesen");

// 3. Sortierung nach dem Raster, nicht nach Anlege-Reihenfolge.
setTimetableLesson(p1.id, { weekday: 1, slotId: s3, subject: "Sport" });
setTimetableLesson(p1.id, { weekday: 1, slotId: s1, subject: "Englisch" });
plan = loadTimetablePlans(G)[0];
ok(lessonsForDay(plan, 1, "A").map((l) => l.subject).join() === "Englisch,Sport", "lesson: nach Raster sortiert");

// 4. „was muss mit" — aus den Stunden des Tages, ohne Doppelte.
setTimetableLesson(p1.id, { weekday: 2, slotId: s1, subject: "Schwimmen", bring: ["Schwimmzeug", " Handtuch "] });
setTimetableLesson(p1.id, { weekday: 2, slotId: s2, subject: "Sport", bring: ["Schwimmzeug", "Turnschuhe"] });
plan = loadTimetablePlans(G)[0];
ok(bringForDay(plan, 2, "A").join() === "Schwimmzeug,Handtuch,Turnschuhe", "bring: getrimmt, ohne Doppelte");
ok(bringForDay(plan, 3, "A").length === 0, "bring: Tag ohne Stunden bringt nichts");

// 5. Eine gestrichene Stunde nimmt ihre Pack-Posten mit.
const schwimmen = lessonAt(loadTimetablePlans(G)[0], 2, s1, "A");
removeTimetableLesson(p1.id, schwimmen.id);
plan = loadTimetablePlans(G)[0];
ok(bringForDay(plan, 2, "A").join() === "Schwimmzeug,Turnschuhe", "bring: gestrichene Stunde nimmt „Handtuch\" mit");
ok(lessonsForDay(plan, 2, "A").length === 1, "remove: Stunde ist weg");
ok(plan.lessons.some((l) => l.id === schwimmen.id && l.removed), "remove: als Marke, nicht hart gelöscht");

// 6. `applyToSubject` zieht Raum/Lehrkraft/Posten auf alle Stunden des Fachs.
const p2 = createTimetablePlan(G, "Jonas", me);
const jStunden = planSlots(p2).filter((s) => !s.isBreak).map((s) => s.id);
setTimetableLesson(p2.id, { weekday: 0, slotId: jStunden[0], subject: "Sport" });
setTimetableLesson(p2.id, { weekday: 3, slotId: jStunden[1], subject: "Sport" });
setTimetableLesson(p2.id, { weekday: 1, slotId: jStunden[0], subject: "Mathe" });
setTimetableLesson(
  p2.id,
  { weekday: 0, slotId: jStunden[0], subject: "Sport", room: "Turnhalle", bring: ["Sportsachen"] },
  { applyToSubject: true },
);
const jp = loadTimetablePlans(G).find((p) => p.id === p2.id);
ok(lessonAt(jp, 3, jStunden[1], "A").room === "Turnhalle", "applyToSubject: Geschwister-Stunde bekommt den Raum");
ok(bringForDay(jp, 3, "A").join() === "Sportsachen", "applyToSubject: Pack-Posten wandern mit");
ok(lessonAt(jp, 1, jStunden[0], "A").room === undefined, "applyToSubject: fremdes Fach bleibt unberührt");

// 7. Wechselwochen: ein Eintrag mit Woche gilt nur in seiner.
setTimetableSettings(p2.id, { alternating: true });
setTimetableLesson(p2.id, { weekday: 4, slotId: jStunden[0], week: "B", subject: "Musik" });
const jw = loadTimetablePlans(G).find((p) => p.id === p2.id);
ok(lessonsForDay(jw, 4, "B").length === 1, "wechselwoche: B zeigt die B-Stunde");
ok(lessonsForDay(jw, 4, "A").length === 0, "wechselwoche: A zeigt sie nicht");
ok(lessonsForDay(jw, 0, "A").length === 1, "wechselwoche: Eintrag ohne Woche gilt in beiden");

// 8. Zeitraster ersetzen: Weggenommenes wird markiert, Unverändertes behält den Stempel.
//
// Die 2 ms sind kein Schmuck: die Stempel kommen aus `new Date()`, und ohne
// Wartezeit läuft das Anlegen in DERSELBEN Millisekunde wie das Ersetzen —
// dann sind alter und neuer Stempel gleich, und die Prüfung „bekommt einen
// neuen Stempel" ginge auch dann durch, wenn der Code gar keinen setzte.
const p3 = createTimetablePlan(G, "Raster", me);
const vorher = planSlots(p3);
const ersteStempel = vorher[0].updatedAt;
await new Promise((r) => setTimeout(r, 2));
setTimetableSlots(p3.id, [{ ...vorher[0] }, { ...vorher[1], from: "08:10", to: "08:55" }]);
const rp = loadTimetablePlans(G).find((p) => p.id === p3.id);
ok(planSlots(rp).length === 2, "slots: nur die beiden bleiben sichtbar");
ok(rp.slots.filter((s) => s.removed).length === vorher.length - 2, "slots: Rest als Marke, nicht entfernt");
ok(planSlots(rp)[0].updatedAt === ersteStempel, "slots: unveränderte Zeile behält ihren Stempel");
ok(planSlots(rp)[1].from === "08:10", "slots: geänderte Zeile übernommen");
ok(planSlots(rp)[1].updatedAt > vorher[1].updatedAt, "slots: geänderte Zeile bekommt einen NEUEREN Stempel");

// Und der neue Stempel muss auch tragen: ein eingehender Stand mit dem ALTEN
// Stempel darf die Änderung nicht zurückdrehen. Ohne neuen Stempel gewänne hier
// der Nachzügler aus einer fremden Outbox.
applyReceivedTimetablePlan({
  ...rp,
  slots: rp.slots.map((s) => (s.id === vorher[1].id ? { ...s, from: "08:00", to: "08:45", updatedAt: vorher[1].updatedAt } : s)),
});
ok(planSlots(loadTimetablePlans(G).find((p) => p.id === p3.id))[1].from === "08:10",
   "slots: alter Nachzügler dreht die geänderte Zeile nicht zurück");

// 9. Umbenennen + Löschen.
renameTimetablePlan(p3.id, "Neu");
ok(loadTimetablePlans(G).find((p) => p.id === p3.id).name === "Neu", "rename");
removeTimetablePlan(p3.id);
ok(!loadTimetablePlans(G).some((p) => p.id === p3.id), "remove: Plan fällt aus der Liste");

// 10. Empfang: kaputte Eingabe, LWW je Stück.
ok(applyReceivedTimetablePlan(null) === false, "apply: null → false");
ok(applyReceivedTimetablePlan({ id: 1 }) === false, "apply: kaputte Id → false");

const fremd = {
  id: "tt-fremd", groupId: G, name: "Von drüben", nameUpdatedAt: "2026-01-01T00:00:00.000Z",
  source: "own", alternating: false, settingsUpdatedAt: "2026-01-01T00:00:00.000Z",
  slots: [{ id: "sl1", label: "1.", from: "08:00", to: "08:45", updatedAt: "2026-01-01T00:00:00.000Z" }],
  lessons: [{ id: "l1", weekday: 0, slotId: "sl1", subject: "Fremd", updatedAt: "2026-01-01T00:00:00.000Z" }],
  createdBy: "them", createdAt: "2026-01-01T00:00:00.000Z",
};
ok(applyReceivedTimetablePlan(fremd) === true, "apply: neuer Plan kommt an");
ok(loadTimetablePlans(G).some((p) => p.id === "tt-fremd"), "apply: Plan steht in der Liste");

// Älterer Name verliert, neuerer gewinnt.
applyReceivedTimetablePlan({ ...fremd, name: "Alt", nameUpdatedAt: "2025-01-01T00:00:00.000Z" });
ok(loadTimetablePlans(G).find((p) => p.id === "tt-fremd").name === "Von drüben", "apply: älterer Name verliert");
applyReceivedTimetablePlan({ ...fremd, name: "Neuer", nameUpdatedAt: "2027-01-01T00:00:00.000Z" });
ok(loadTimetablePlans(G).find((p) => p.id === "tt-fremd").name === "Neuer", "apply: neuerer Name gewinnt");

// Einträge: union nach Id, je Eintrag LWW.
applyReceivedTimetablePlan({
  ...fremd,
  lessons: [
    { id: "l1", weekday: 0, slotId: "sl1", subject: "ZuAlt", updatedAt: "2025-01-01T00:00:00.000Z" },
    { id: "l2", weekday: 1, slotId: "sl1", subject: "Dazu", updatedAt: "2026-06-01T00:00:00.000Z" },
  ],
});
let f = loadTimetablePlans(G).find((p) => p.id === "tt-fremd");
ok(lessonAt(f, 0, "sl1", "A").subject === "Fremd", "apply: älterer Eintrag verliert");
ok(lessonAt(f, 1, "sl1", "A").subject === "Dazu", "apply: neuer Eintrag kommt dazu");
applyReceivedTimetablePlan({
  ...fremd,
  lessons: [{ id: "l1", weekday: 0, slotId: "sl1", subject: "Neuer", updatedAt: "2027-01-01T00:00:00.000Z" }],
});
f = loadTimetablePlans(G).find((p) => p.id === "tt-fremd");
ok(lessonAt(f, 0, "sl1", "A").subject === "Neuer", "apply: neuerer Eintrag gewinnt");
ok(f.lessons.some((l) => l.id === "l2"), "apply: nicht mitgeschickter Eintrag bleibt stehen");

// Struktur-Schutz: unmöglicher Wochentag fällt raus.
applyReceivedTimetablePlan({
  ...fremd, id: "tt-krumm",
  lessons: [
    { id: "x1", weekday: 9, slotId: "sl1", subject: "Samstag?", updatedAt: "2026-06-01T00:00:00.000Z" },
    { id: "x2", weekday: 2, slotId: "sl1", subject: "Gut", updatedAt: "2026-06-01T00:00:00.000Z" },
  ],
});
const krumm = loadTimetablePlans(G).find((p) => p.id === "tt-krumm");
ok(krumm.lessons.length === 1 && krumm.lessons[0].id === "x2", "apply: Wochentag ausserhalb Mo–Fr fällt raus");

// Löschen per LWW.
applyReceivedTimetablePlan({ ...fremd, deleted: true, deletedAt: "2027-06-01T00:00:00.000Z" });
ok(!loadTimetablePlans(G).some((p) => p.id === "tt-fremd"), "apply: Lösch-Marke greift");

// 11. Pending-Outbox: pro Plan nur die neueste Fassung.
const room = "r1";
addTimetablePending(room, p1);
addTimetablePending(room, { ...p1, name: "später" });
ok(loadTimetablePending(room).length === 1, "pending: pro Plan nur eine Fassung");
ok(loadTimetablePending(room)[0].name === "später", "pending: die neuere Fassung");
removeTimetablePending(room, p1.id);
ok(loadTimetablePending(room).length === 0, "pending: entfernt");

// 12. Räumung beim Gruppen-Austritt (R6) — auch aus den Outboxen.
//
// Der zweite Plan in einer ANDEREN Gruppe ist kein Beiwerk: eine Räumung, die
// zu viel mitnimmt, erfüllt R6 genauso und ist trotzdem Datenverlust. Ohne
// diesen Zeugen bliebe ein „räumt alles weg" unbemerkt.
const fremdePlan = createTimetablePlan("g2", "Andere Gruppe", me);
addTimetablePending(room, p1);
addTimetablePending(room, { ...p1, id: "tt-andere", groupId: "g2" });
removeGroupTimetableLocal(G);
ok(timetablePlanCount(G) === 0, "teardown: keine Pläne der Gruppe mehr");
ok(timetablePlanCount("g2") === 1, "teardown: fremde Gruppe behält ihren Plan");
ok(loadTimetablePlans("g2")[0].id === fremdePlan.id, "teardown: und zwar genau den");
ok(loadTimetablePending(room).length === 1, "teardown: wartende Pakete der Gruppe raus");
ok(loadTimetablePending(room)[0].groupId === "g2", "teardown: fremde Gruppe bleibt liegen");

// 13. Fanout-Event-Vertrag.
let fired = null;
addEventListener("aregoland-send-timetable", (e) => { fired = e.detail; });
announceTimetablePlan(p1, ["dev2"]);
ok(fired && Array.isArray(fired.recipientDeviceIds) && fired.recipientDeviceIds[0] === "dev2", "announce feuert mit recipientDeviceIds");
ok(fired && fired.plan && fired.plan.id === p1.id, "announce trägt den Plan");
fired = null;
announceTimetablePlan(null, ["dev2"]);
ok(fired === null, "announce: nichts zu melden → kein Event");

// 14. Das Standard-Raster ist bei jedem Aufruf frisch (eigene Ids je Plan).
const r1 = defaultTimetableSlots();
const r2 = defaultTimetableSlots();
ok(r1[0].id !== r2[0].id, "defaultSlots: eigene Ids je Aufruf");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
