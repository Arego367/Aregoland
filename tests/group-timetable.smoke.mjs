// Smoke-Test für den Gruppen-Stundenplan (src/app/lib/group-timetable.ts, 11.31).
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
//   • Drei Quellen an EINEM Plan (Schritt I): eigene und übernommene Stücke
//     liegen nebeneinander und überschreiben sich nie; die Maske und die
//     Stunden-Schreiber fassen nur Eigenes an.
//   • wirksameQuelle: eine leere Quelle nimmt dem Plan nicht die Sicht auf das,
//     was er hat (Aras' „ersetzbar" — der Jonas-Fall aus den Entwürfen).
//   • applyTimetableFromSpace: Wochentag 1–5 → 0–4, Raster aus den Zeiten,
//     abgeleitete Ids (zweites Holen verdoppelt nicht), Gestrichenes wird
//     markiert, Lehrkraft/Raum nur mit Schalter (R6), Ausfall/Vertretung immer.
//   • Bild: LWW-Anker am Plan, damit ein WEGGENOMMENES Bild sich durchsetzt.
//   • setTimetableDay + bringForDay am Bild-Plan (kein Raster, Tag statt Stunde).
//   • Pack-Liste (Schritt J): Häkchen liegen NUR lokal (P9) — nie im Plan, nie
//     im Fanout; sie gelten für EINEN Tag und werden beim Tageswechsel
//     verworfen, nicht überschrieben (R6); der Gruppen-Austritt nimmt sie mit.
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
  applyTimetableFromSpace,
  dayInfo,
  eigeneSlots,
  quelleHatInhalt,
  setTimetableDay,
  setTimetableImage,
  wirksameQuelle,
  zeigtRaster,
  heutigerTag,
  packedToday,
  setPacked,
} = await import("../src/app/lib/group-timetable.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");

// Die Bereichs-Toepfe am Daten-Verteiler anmelden (1655): seit dort spiegelt
// jede Aenderung an einem Kreis-Bereich auch auf die EIGENEN Geraete. Ohne
// Anmeldung ist der Spiegel ein No-op, und der Verteiler schreibt das laut auf
// stderr — ein gruener Lauf saehe im Gate-Protokoll aus wie ein kaputter.
// Gemessen wird der Spiegel selbst in `group-area-sync.smoke.mjs`.
initGroupAreaContentSync();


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

// ── Schritt I: die beiden anderen Quellen ───────────────────────────────────

// 15. Haus-Übernahme: Wochentag-Umrechnung, Raster aus den Zeiten, R6-Sparsamkeit.
const GI = "gi";
const hausPlan = createTimetablePlan(GI, "Mila", { deviceId: "dev1" });
setTimetableLesson(hausPlan.id, {
  weekday: 1, slotId: planSlots(hausPlan)[0].id, subject: "Eigenes Fach", bring: ["Eigener Posten"],
});
const hausEintraege = [
  { id: "e1", subject: "Mathe", weekday: 1, startTime: "08:10", endTime: "08:55", room: "R1", teacherName: "Frau A" },
  { id: "e2", subject: "Sport", weekday: 3, startTime: "09:00", endTime: "09:45", room: "Halle", teacherName: "Herr B",
    status: "cancelled", statusNote: "Halle gesperrt" },
  { id: "e3", subject: "Deutsch", weekday: 5, startTime: "08:10", endTime: "08:55", room: "R2", teacherName: "Frau C",
    status: "substitution", substituteTeacherName: "Herr D", substituteRoom: "R3" },
  // Unbrauchbar: Wochenende gibt es im Stundenplan nicht.
  { id: "e4", subject: "Nichts", weekday: 6, startTime: "10:00", endTime: "10:45" },
];
const nachHaus = applyTimetableFromSpace(hausPlan.id, { spaceId: "sp1", spaceName: "Grundschule", withDetails: false }, hausEintraege);
ok(nachHaus.source === "space", "Haus: Übernehmen setzt die Quelle");
ok(nachHaus.spaceLink && nachHaus.spaceLink.spaceId === "sp1", "Haus: die Herkunft steht am Plan");
// Montag ist im Haus die 1 und hier die 0 — die eine Stelle, wo die Zählungen
// aufeinandertreffen. Ohne Umrechnung stünde Mathe am Dienstag.
const mo = lessonsForDay(nachHaus, 0, "A");
ok(mo.length === 1 && mo[0].subject === "Mathe", "Haus: Montag (1) landet auf Index 0");
ok(lessonsForDay(nachHaus, 4, "A").some((l) => l.subject === "Deutsch"), "Haus: Freitag (5) landet auf Index 4");
ok(!nachHaus.lessons.some((l) => l.subject === "Nichts"), "Haus: Wochenend-Eintrag fällt raus");
ok(planSlots(nachHaus).length === 2, "Haus: gleiche Zeitspanne = eine Raster-Zeile");
ok(planSlots(nachHaus)[0].from === "08:10", "Haus: Raster nach Beginn sortiert");
ok(mo[0].room === undefined && mo[0].teacher === undefined, "Haus: ohne Schalter reisen Raum/Lehrkraft NICHT mit (R6)");
const sport = lessonsForDay(nachHaus, 2, "A")[0];
ok(sport.status === "cancelled", "Haus: Ausfall reist immer mit");
ok(sport.statusNote === "Halle gesperrt", "Haus: und sein Grund dazu");
const deutsch = lessonsForDay(nachHaus, 4, "A")[0];
ok(deutsch.status === "substitution", "Haus: Vertretung reist immer mit");
ok(deutsch.substituteTeacher === undefined, "Haus: der Vertretungs-NAME aber nur mit Schalter (R6)");

// 16. Mit Schalter kommen die Namen mit.
const mitDetails = applyTimetableFromSpace(hausPlan.id, { spaceId: "sp1", spaceName: "Grundschule", withDetails: true }, hausEintraege);
ok(lessonsForDay(mitDetails, 0, "A")[0].teacher === "Frau A", "Haus: mit Schalter kommt die Lehrkraft mit");
ok(lessonsForDay(mitDetails, 4, "A")[0].substituteTeacher === "Herr D", "Haus: und die Vertretung");

// 17. Zweites Holen verdoppelt nichts (abgeleitete Ids) und lässt Ruhendes ruhen.
// Die 2 ms sind Pflicht, nicht Zierde: die Stempel kommen aus der echten Uhr,
// und fielen Holen und Nachholen in dieselbe Millisekunde, wäre ein NEUER
// Stempel vom alten nicht zu unterscheiden — die Prüfung ginge auch dann durch,
// wenn jedes Stück blind neu gestempelt würde.
await new Promise((r) => setTimeout(r, 2));
const vorZahl = mitDetails.lessons.length;
const stempelVorher = lessonsForDay(mitDetails, 0, "A")[0].updatedAt;
const nochmal = applyTimetableFromSpace(hausPlan.id, { spaceId: "sp1", spaceName: "Grundschule", withDetails: true }, hausEintraege);
ok(nochmal.lessons.length === vorZahl, "Haus: zweites Holen legt nichts doppelt an");
ok(lessonsForDay(nochmal, 0, "A")[0].updatedAt === stempelVorher,
   "Haus: unverändertes Stück behält seinen Stempel (sonst überschriebe ein Neu-Holen fremde Stände)");

// 18. Was das Haus nicht mehr schickt, ist dort gestrichen worden.
const wenigerEntfernt = applyTimetableFromSpace(
  hausPlan.id, { spaceId: "sp1", spaceName: "Grundschule", withDetails: true },
  hausEintraege.filter((e) => e.id !== "e2"),
);
ok(!lessonsForDay(wenigerEntfernt, 2, "A").some((l) => l.subject === "Sport"), "Haus: gestrichene Stunde verschwindet");
ok(wenigerEntfernt.lessons.some((l) => l.subject === "Sport" && l.removed === true),
   "Haus: und zwar als MARKE, damit ein Nachzügler sie nicht zurückholt");

// 19. Der eigene Zweig hat das alles überlebt — Aras' „ersetzbar".
ok(wenigerEntfernt.lessons.some((l) => l.subject === "Eigenes Fach" && !l.removed),
   "ersetzbar: die eigene Stunde liegt unangetastet daneben");
const zurueck = setTimetableSettings(hausPlan.id, { source: "own" });
const eigenerMo = lessonsForDay(zurueck, 1, "A");
ok(eigenerMo.length === 1 && eigenerMo[0].subject === "Eigenes Fach", "ersetzbar: Zurückschalten zeigt wieder das Eigene");
ok(bringForDay(zurueck, 1, "A")[0] === "Eigener Posten", "ersetzbar: samt seiner Pack-Posten");
ok(!lessonsForDay(zurueck, 0, "A").some((l) => l.subject === "Mathe"), "ersetzbar: und NICHT das Haus-Fach");

// 20. Die Maske fasst nur die eigenen Raster-Zeilen an.
ok(eigeneSlots(zurueck).length === defaultTimetableSlots().length, "eigeneSlots: nur die selbst gesetzten Zeilen");
const nurEine = [eigeneSlots(zurueck)[0]];
const nachMaske = setTimetableSlots(hausPlan.id, nurEine);
ok(nachMaske.slots.some((s) => s.src === "space" && !s.removed),
   "Maske: das Haus-Raster überlebt ein Speichern der Zeitraster-Maske");
ok(eigeneSlots(nachMaske).length === 1, "Maske: die eigenen Zeilen folgen ihr aber");
// Ohne diese Prüfung reicht schon, dass IRGENDWO eine unmarkierte Fassung
// liegt — die markierte daneben fiele nicht auf, und beim nächsten Merge
// gewönne mal die eine, mal die andere.
ok(new Set(nachMaske.slots.map((s) => s.id)).size === nachMaske.slots.length,
   "Maske: keine Raster-Zeile liegt doppelt im Plan");
// Genau die Haus-Zeilen, die vorher standen, stehen danach noch. (Nicht
// „keine ist markiert" — eine IST zu Recht markiert, das Haus hat Sport
// gestrichen. Die Prüfung muss den Unterschied treffen, nicht den Zustand.)
const hausVorher = zurueck.slots.filter((x) => x.src === "space" && !x.removed).map((x) => x.id).sort();
const hausNachher = nachMaske.slots.filter((x) => x.src === "space" && !x.removed).map((x) => x.id).sort();
ok(hausVorher.length > 0 && hausVorher.join(",") === hausNachher.join(","),
   "Maske: dieselben Haus-Zeilen stehen davor wie danach");

// 21. Eine übernommene Stunde wird von hier aus nie geändert oder gestrichen.
const hausStunde = nachMaske.lessons.find((l) => l.src === "space" && !l.removed);
const vorherFach = hausStunde.subject;
const versucht = setTimetableLesson(hausPlan.id, {
  id: hausStunde.id, weekday: 0, slotId: hausStunde.slotId, subject: "Umgeschrieben",
});
ok(versucht.lessons.find((l) => l.id === hausStunde.id).subject === vorherFach,
   "Haus-Stunde: von hier aus nicht änderbar (sie gehört den Lehrkräften)");
const versuchtWeg = removeTimetableLesson(hausPlan.id, hausStunde.id);
ok(versuchtWeg.lessons.find((l) => l.id === hausStunde.id).removed !== true,
   "Haus-Stunde: und auch nicht streichbar");

// 22. wirksameQuelle — der Jonas-Fall: gewählte Quelle leer, Plan zeigt trotzdem.
const jonas = createTimetablePlan(GI, "Jonas", { deviceId: "dev1" });
setTimetableImage(jonas.id, { attachmentId: "att-1", mime: "image/jpeg", name: "Plan 3a" });
const jonasHaus = setTimetableSettings(jonas.id, { source: "space" });
ok(quelleHatInhalt(jonasHaus, "image"), "Jonas: sein Bild liegt da");
ok(!quelleHatInhalt(jonasHaus, "space"), "Jonas: aus dem Haus kam nichts");
ok(jonasHaus.source === "space", "Jonas: gewählt ist trotzdem das Haus");
ok(wirksameQuelle(jonasHaus) === "image", "Jonas: gezeigt wird sein Bild — Umschalten nimmt nichts weg");
ok(!zeigtRaster(jonasHaus), "Jonas: und darum eine Bild-Ansicht, keine leere Tabelle");

// 23. Bild-Plan: kein Raster, „was muss mit" hängt am TAG.
const nachTag = setTimetableDay(jonas.id, 2, { endTime: "13:15", bring: ["Schwimmzeug", "Handtuch"] });
ok(dayInfo(nachTag, 2).endTime === "13:15", "Bild-Plan: Schluss-Zeit steht am Wochentag");
ok(bringForDay(nachTag, 2, "A").join(",") === "Schwimmzeug,Handtuch", "Bild-Plan: die Posten kommen vom Tag");
ok(lessonsForDay(nachTag, 2, "A").length === 0, "Bild-Plan: hat keine Stunden (aus einem Foto liest die App nichts)");
ok(setTimetableDay(jonas.id, 7, { endTime: "13:15" }) === null, "Bild-Plan: es gibt keinen achten Wochentag");

// 24. Der Bild-Stempel liegt am PLAN, sonst könnte ein weggenommenes Bild
//     sich gegen einen Nachzügler nicht durchsetzen.
const mitBild = loadTimetablePlans(GI).find((p) => p.id === jonas.id);
const alterStand = JSON.parse(JSON.stringify(mitBild));
await new Promise((r) => setTimeout(r, 2));
const ohneBild = setTimetableImage(jonas.id, null);
ok(ohneBild.image === undefined, "Bild: weggenommen");
ok(typeof ohneBild.imageUpdatedAt === "string" && ohneBild.imageUpdatedAt > alterStand.imageUpdatedAt,
   "Bild: das Wegnehmen trägt einen NEUEN Stempel am Plan");
applyReceivedTimetablePlan(alterStand);
ok(loadTimetablePlans(GI).find((p) => p.id === jonas.id).image === undefined,
   "Bild: ein Nachzügler mit altem Stempel holt das Bild nicht zurück");

// 25. Und andersherum setzt sich ein NEUERES Bild durch.
const neuerAnkommend = { ...alterStand, imageUpdatedAt: new Date(Date.now() + 60_000).toISOString() };
applyReceivedTimetablePlan(neuerAnkommend);
ok(loadTimetablePlans(GI).find((p) => p.id === jonas.id).image?.attachmentId === "att-1",
   "Bild: ein neuerer Stand bringt es zurück");

// 26. Empfang: die Wochentage des Bild-Plans mergen je Tag (nicht als Block).
const lokalTag = setTimetableDay(jonas.id, 0, { endTime: "12:00" });
const fremdTag = JSON.parse(JSON.stringify(lokalTag));
fremdTag.days = [{ weekday: 1, endTime: "11:30", updatedAt: new Date(Date.now() + 60_000).toISOString() }];
applyReceivedTimetablePlan(fremdTag);
const beide = loadTimetablePlans(GI).find((p) => p.id === jonas.id);
ok(dayInfo(beide, 0)?.endTime === "12:00", "Empfang: der eigene Tag bleibt");
ok(dayInfo(beide, 1)?.endTime === "11:30", "Empfang: der fremde Tag kommt dazu");
// Und die Richtung: ein ÄLTERER Stand desselben Tages verliert. Ohne diese
// Prüfung wäre „je Tag mergen" von „stumpf überschreiben" nicht zu
// unterscheiden — beide bestünden den Test darüber.
const alterTag = JSON.parse(JSON.stringify(beide));
alterTag.days = [{ weekday: 0, endTime: "09:00", updatedAt: "1999-01-01T00:00:00.000Z" }];
applyReceivedTimetablePlan(alterTag);
ok(dayInfo(loadTimetablePlans(GI).find((p) => p.id === jonas.id), 0)?.endTime === "12:00",
   "Empfang: ein älterer Stand desselben Tages setzt sich NICHT durch");

// 27. Empfang: kaputte Zusatz-Felder fallen raus, statt durchzurutschen.
const dreck = JSON.parse(JSON.stringify(beide));
dreck.days = [{ weekday: 9, endTime: "13:00", updatedAt: new Date(Date.now() + 90_000).toISOString() }];
dreck.image = { attachmentId: "", mime: 5, name: 7 };
dreck.imageUpdatedAt = new Date(Date.now() + 90_000).toISOString();
dreck.spaceLink = { spaceId: "", spaceName: "x", withDetails: true, updatedAt: "z" };
applyReceivedTimetablePlan(dreck);
const sauber = loadTimetablePlans(GI).find((p) => p.id === jonas.id);
ok(!(sauber.days ?? []).some((d) => d.weekday === 9), "Empfang: unmöglicher Wochentag fällt raus");
ok(sauber.image === undefined, "Empfang: Bild ohne Kennung fällt raus");
ok(sauber.spaceLink === undefined || sauber.spaceLink.spaceId !== "", "Empfang: Haus-Verweis ohne Kennung fällt raus");

// 28. Der Herkunfts-Filter im Leser trägt gegen einen EINGEHENDEN Plan.
//     Über die eigene Oberfläche kann eine eigene Stunde nie auf einer
//     Haus-Raster-Zeile landen — über die Leitung sehr wohl: ein fremdes Gerät
//     schickt eine Stunde ohne Herkunfts-Marke, die auf eine Haus-Zeile zeigt.
//     Ohne Filter stünde sie mitten im Plan, der aus der Schule zu kommen
//     vorgibt (**S13**: Eingehendes wird geprüft, nicht geglaubt).
const hausAktiv = applyTimetableFromSpace(
  hausPlan.id, { spaceId: "sp1", spaceName: "Grundschule", withDetails: false }, hausEintraege,
);
const hausSlot = planSlots(hausAktiv)[0];
const untergeschoben = JSON.parse(JSON.stringify(hausAktiv));
untergeschoben.lessons.push({
  id: "tl-fremd", weekday: 0, slotId: hausSlot.id, subject: "Untergeschoben",
  updatedAt: new Date(Date.now() + 60_000).toISOString(),
});
applyReceivedTimetablePlan(untergeschoben);
const nachEingang = loadTimetablePlans(GI).find((p) => p.id === hausPlan.id);
ok(nachEingang.lessons.some((l) => l.id === "tl-fremd"), "Empfang: der Eintrag liegt im Plan");
ok(!lessonsForDay(nachEingang, 0, "A").some((l) => l.subject === "Untergeschoben"),
   "Empfang: aber die Haus-Ansicht zeigt ihn NICHT — sie zeigt nur, was aus dem Haus kam");
ok(lessonAt(nachEingang, 0, hausSlot.id, "A")?.subject !== "Untergeschoben",
   "Empfang: und auch die einzelne Zelle nicht");

// ── Schritt J: die Pack-Liste ───────────────────────────────────────────────

// 29. Abhaken und wieder abwählen.
const packPlan = createTimetablePlan(GI, "Pack", { deviceId: "dev1" });
ok(packedToday(packPlan.id).length === 0, "Pack: frischer Plan hat nichts eingepackt");
setPacked(packPlan.id, "Schwimmzeug", true);
setPacked(packPlan.id, "Turnbeutel", true);
ok(packedToday(packPlan.id).join(",") === "Schwimmzeug,Turnbeutel", "Pack: beide abgehakt");
setPacked(packPlan.id, "Schwimmzeug", true);
ok(packedToday(packPlan.id).length === 2, "Pack: zweimal abhaken legt nichts doppelt an");
setPacked(packPlan.id, "Schwimmzeug", false);
ok(packedToday(packPlan.id).join(",") === "Turnbeutel", "Pack: Häkchen lässt sich wieder wegnehmen");

// 30. Je Plan eigene Häkchen — zwei Kinder packen verschieden.
const packPlan2 = createTimetablePlan(GI, "Pack2", { deviceId: "dev1" });
setPacked(packPlan2.id, "Blockflöte", true);
ok(packedToday(packPlan.id).join(",") === "Turnbeutel", "Pack: der erste Plan bleibt unberührt");
ok(packedToday(packPlan2.id).join(",") === "Blockflöte", "Pack: der zweite hat seine eigenen");

// 31. **P9** — das Häkchen reist NICHT. Weder steht es im Plan, noch geht es
//     mit hinaus. Ein Häkchen, das bei den Eltern aufleuchtet, machte aus einer
//     Hilfe eine Kontrolle. Geprüft wird beides: der gespeicherte Plan UND das,
//     was der Fanout trägt.
const planNachPacken = loadTimetablePlans(GI).find((p) => p.id === packPlan.id);
ok(!JSON.stringify(planNachPacken).includes("Turnbeutel"),
   "P9: das Häkchen steht NICHT im Plan (und reist damit auch nicht mit ihm)");
let packFanout = null;
addEventListener("aregoland-send-timetable", (e) => { packFanout = e.detail; });
announceTimetablePlan(planNachPacken, ["dev2"]);
ok(packFanout && !JSON.stringify(packFanout).includes("Turnbeutel"),
   "P9: und auch der Fanout trägt es nicht hinaus");

// 32. Der Tag: gestern wird VERWORFEN, nicht überschrieben. Sonst überlebte das
//     Häkchen von gestern genau so lange, bis heute jemand etwas anhakt.
const gestern = JSON.parse(localStorage.getItem("aregoland_timetable_packed"));
ok(gestern.tag === heutigerTag(), "Pack: der Speicher trägt den heutigen Tag");
localStorage.setItem("aregoland_timetable_packed", JSON.stringify({
  tag: "2020-01-01",
  items: { [packPlan.id]: ["Von gestern"], [packPlan2.id]: ["Auch von gestern"] },
}));
ok(packedToday(packPlan.id).length === 0, "Pack: was von gestern ist, gilt heute nicht");
ok(packedToday(packPlan2.id).length === 0, "Pack: und zwar für ALLE Pläne, nicht nur den gefragten");
setPacked(packPlan.id, "Heute", true);
const nachWechsel = JSON.parse(localStorage.getItem("aregoland_timetable_packed"));
ok(nachWechsel.tag === heutigerTag(), "Pack: der Speicher wird auf heute gesetzt");
ok(!JSON.stringify(nachWechsel).includes("gestern"),
   "Pack: und die alten Häkchen sind weg, nicht bloss unsichtbar (R6)");

// 33. Kaputter Speicher legt nichts lahm.
localStorage.setItem("aregoland_timetable_packed", "{kaputt");
ok(packedToday(packPlan.id).length === 0, "Pack: kaputter Speicher liest sich als leer");
setPacked(packPlan.id, "Wieder da", true);
ok(packedToday(packPlan.id).join(",") === "Wieder da", "Pack: und lässt sich danach normal füllen");

// 34. Räumen nimmt auch die neuen Töpfe mit (R6) — inklusive der Häkchen. Der
//     Tageswechsel räumte sie zwar ohnehin, aber erst morgen; „so lange wie
//     nötig" heisst nicht „bis Mitternacht", wenn die Gruppe schon weg ist.
setPacked(packPlan2.id, "Bleibt nicht", true);
const fremderPlan = createTimetablePlan("g-fremd", "Fremd", { deviceId: "dev1" });
setPacked(fremderPlan.id, "Fremdes Häkchen", true);
removeGroupTimetableLocal(GI);
ok(timetablePlanCount(GI) === 0, "teardown: auch die Pläne mit Bild und Haus-Quelle sind weg");
ok(packedToday(packPlan.id).length === 0, "teardown: die Häkchen der Gruppe sind weg");
ok(packedToday(packPlan2.id).length === 0, "teardown: die des zweiten Plans auch");
ok(packedToday(fremderPlan.id).join(",") === "Fremdes Häkchen",
   "teardown: die einer FREMDEN Gruppe bleiben — sonst räumte ein Austritt fremde Tage mit ab");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
