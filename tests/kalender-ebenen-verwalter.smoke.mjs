// Die Kalender-Ebenen eines Kindes, die sein Verwalter freigibt (Deckblatt 1774).
//
// SICHERT AB:
//   1. Der Rückweg „keine Auswahl". Wählt der Verwalter wieder alles aus, wird
//      daraus `null` und nicht die volle Liste — die hielte jedes Haus draußen,
//      das später dazukommt, und ließe sich nie wieder loswerden.
//      a) die Auswahl-Regel: alles → `null`, eins weg → Liste, Freigaben eines
//         anderen Verwalters bleiben stehen und halten die Liste;
//      b) beim Kind: `null` nimmt die Liste weg, meldet „geändert", ein zweites
//         `null` nicht; danach steht kein Verwalter-Hinweis mehr, obwohl der
//         Merker der Übernahme liegt; ein kaputter Wert wird nicht übernommen;
//      c) im Verwalter-Spiegel: `null` räumt die Liste unter JEDER Kennung des
//         Kindes, eine ältere Liste kommt danach nicht zurück, die Rückmeldung
//         des Kindes („null") wird übernommen;
//      d) ein zweites eigenes Gerät des Verwalters bekommt die Rücknahme über
//         den Geräte-Abgleich, auch als Voll-Stand.
//   2. Nur gemeinsame Häuser (Aras, 1774g). Ein Haus, in dem kein Verwalter
//      ist, fällt nie aus dem Kalender des Kindes; über gemeinsame bestimmt der
//      Verwalter weiter; eine Liste von vorher heilt ohne Zutun.
//      a) die Regel beim Kind, rein: Häuser ohne Verwalter kommen zur Liste,
//         gemeinsame nur, wenn freigegeben; `null` bleibt `null`; ein Verwalter
//         als belegtes Geschwister-Gerät zählt als Mitglied;
//      b) gefahren über die echte Lese-Stelle aller Kalender-Flächen
//         (`loadCalendarSpaceFilter` + `filterBySpaceFilter`) mit der Verfassung
//         aus der Messung: Liste `["sp-1"]` mit nur fremden Kennungen, Kind in
//         zwei eigenen Häusern → beide Häuser stehen wieder da; ein Erwachsener
//         wird nie gefiltert;
//      c) der Verwalter bekommt nur Häuser angeboten, in denen das Kind ist
//         (auch über ein Geschwister-Gerät des Kindes);
//      d) seine Auswahl: nicht angebotene eigene Häuser fallen heraus und
//         halten die Liste nicht fest.
//   3. Der Grund beim Kind nennt nur, was wirklich fehlt (**P14**):
//      a) rein: nur gemeinsame, nicht freigegebene Häuser, mit Namen;
//      b) der Verwalter-Hinweis steht genau dann, wenn eins fehlt — nicht bei
//         einer Liste, die nur fremde Kennungen trägt (Messung), nicht ohne
//         Liste, nicht ab 12.
//
// Läuft als:  npx tsx tests/kalender-ebenen-verwalter.smoke.mjs

const stores = { child: new Map(), a1: new Map(), a2: new Map() };
let active = stores.child;
function useDevice(name) { active = stores[name]; }
globalThis.localStorage = {
  getItem: (k) => (active.has(k) ? active.get(k) : null),
  setItem: (k, v) => active.set(k, String(v)),
  removeItem: (k) => active.delete(k),
  clear: () => active.clear(),
  key: (i) => Array.from(active.keys())[i] ?? null,
  get length() { return active.size; },
};
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const { applyGuardianSetting } = await import("../src/app/lib/guardian-settings.ts");
const { loadVisibleSpaceIds } = await import("../src/app/lib/calendar-proposals.ts");
const { isGuardianLocked } = await import("../src/app/lib/guardian-locks.ts");
const {
  mergeVisibleSpacesSelection, writeVisibleSpacesMirror, adoptVisibleSpaces, adoptReportedSetting,
  initGuardianMirrorSync, CHILD_VISIBLE_SPACES_KEY,
} = await import("../src/app/lib/guardian-mirror.ts");
const { buildFullState, applySyncState } = await import("../src/app/lib/sync-engine.ts");
const { scopeGuardianSpaceFilter, spacesSharedWithChild } = await import("../src/app/lib/guardian-calendar-scope.ts");
const { loadCalendarSpaceFilter, filterBySpaceFilter, loadHiddenGuardianSpaces } = await import("../src/app/lib/calendar-proposals.ts");
const { hiddenGuardianSpaces } = await import("../src/app/lib/guardian-calendar-scope.ts");
initGuardianMirrorSync();

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const G1 = "verwalter-eins";
const CHILD = "kind-geraet-1";
const CHILD_2 = "kind-geraet-2";
const t1 = "2026-09-17T10:00:00.000Z";
const t2 = "2026-09-17T10:05:00.000Z";
const t3 = "2026-09-17T10:10:00.000Z";

// ── 1a) Auswahl-Regel ─────────────────────────────────────────────────────────
const own = ["sp-1", "sp-2"];
ok(mergeVisibleSpacesSelection(own, own, null, ["sp-1", "sp-2"]) === null, "1a alles ausgewählt ohne Auswahl → null");
ok(mergeVisibleSpacesSelection(own, own, ["sp-1"], ["sp-2", "sp-1"]) === null, "1a alles wieder ausgewählt → null, nicht die volle Liste");
ok(eq(mergeVisibleSpacesSelection(own, own, null, ["sp-1"]), ["sp-1"]), "1a eins abgewählt → Liste");
ok(eq(mergeVisibleSpacesSelection(own, own, ["sp-1"], []), []), "1a alles abgewählt → leere Liste, nicht null");
ok(eq(mergeVisibleSpacesSelection(own, own, ["sp-1", "b-haus"], ["sp-1", "sp-2"]), ["sp-1", "sp-2", "b-haus"]),
  "1a Freigabe eines anderen Verwalters bleibt stehen und hält die Liste");

// ── 1b) Kind-Gerät ────────────────────────────────────────────────────────────
useDevice("child");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: CHILD, is_child: true, accountType: "child", guardians: [G1] }));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, method: "parent" }));
// Ein gemeinsames Haus, das die Liste nicht freigibt — sonst fehlte nichts.
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: "sp-2", name: "Familie", members: [{ deviceId: CHILD }, { deviceId: G1 }] }]));
let r = applyGuardianSetting("visible_spaces", JSON.stringify(["sp-1"]), G1);
ok(r.applied && r.changed && eq(loadVisibleSpaceIds(), ["sp-1"]), "1b Liste kommt an");
ok(isGuardianLocked("visible_spaces"), "1b mit Liste steht der Verwalter-Hinweis");
r = applyGuardianSetting("visible_spaces", "null", G1);
ok(r.applied && r.changed, "1b null wird übernommen und meldet geändert");
ok(loadVisibleSpaceIds() === null, "1b danach keine Liste mehr — alle Häuser sichtbar");
ok(!("visibleSpaceIds" in JSON.parse(localStorage.getItem("aregoland_child_settings") ?? "{}")), "1b der Schlüssel ist weg, nicht leer");
ok(!isGuardianLocked("visible_spaces"), "1b ohne Liste kein Verwalter-Hinweis, obwohl der Merker liegt");
r = applyGuardianSetting("visible_spaces", "null", G1);
ok(r.applied && !r.changed, "1b ein zweites null ändert nichts");
r = applyGuardianSetting("visible_spaces", JSON.stringify({ ids: ["x"] }), G1);
ok(!r.applied && loadVisibleSpaceIds() === null, "1b ein unlesbarer Wert wird nicht übernommen");

// ── 1c) Verwalter-Spiegel ─────────────────────────────────────────────────────
useDevice("a1");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "a1-geraet" }));
localStorage.setItem("aregoland_linked_children", JSON.stringify([
  { childId: CHILD, displayName: "Mia", groupId: CHILD },
  { childId: CHILD_2, displayName: "Mia", groupId: CHILD },
]));
const spacesMap = () => JSON.parse(localStorage.getItem(CHILD_VISIBLE_SPACES_KEY) ?? "{}");
ok(writeVisibleSpacesMirror(CHILD, ["sp-1"], t1) && eq(spacesMap()[CHILD], ["sp-1"]), "1c Liste im Spiegel");
// Ein Alt-Eintrag unter der Kennung des zweiten Kind-Geräts.
localStorage.setItem(CHILD_VISIBLE_SPACES_KEY, JSON.stringify({ ...spacesMap(), [CHILD_2]: ["sp-2"] }));
ok(writeVisibleSpacesMirror(CHILD, null, t2), "1c Rücknahme abgelegt");
ok(Object.keys(spacesMap()).length === 0, "1c Rücknahme räumt die Liste unter jeder Kennung des Kindes");
ok(!adoptVisibleSpaces(CHILD, ["sp-1"], t1) && Object.keys(spacesMap()).length === 0, "1c eine ältere Liste kommt nicht zurück");
ok(adoptReportedSetting(CHILD, "visible_spaces", JSON.stringify(["sp-2"]), t3) && eq(spacesMap()[CHILD], ["sp-2"]), "1c neuere Liste vom Kind gilt");
ok(adoptReportedSetting(CHILD, "visible_spaces", "null", "2026-09-17T10:15:00.000Z") && Object.keys(spacesMap()).length === 0,
  "1c Rückmeldung „null“ des Kindes wird übernommen");
ok(!adoptReportedSetting(CHILD, "visible_spaces", "{}", "2026-09-17T10:20:00.000Z"), "1c unlesbare Rückmeldung bleibt draußen");

// ── 1d) Zweites eigenes Gerät, Voll-Stand ─────────────────────────────────────
const full = buildFullState((pot) => pot === "child_visible_spaces");
const items = full.pots.child_visible_spaces ?? [];
ok(items.length === 1 && items[0].ids === null && items[0].childId === CHILD, "1d der Voll-Stand trägt die Rücknahme");
useDevice("a2");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "a2-geraet" }));
localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: CHILD, displayName: "Mia", groupId: CHILD }]));
adoptVisibleSpaces(CHILD, ["sp-1"], t1);
ok(eq(spacesMap()[CHILD], ["sp-1"]), "1d zweites Gerät hält noch die alte Liste");
await applySyncState(full, "test");
ok(Object.keys(spacesMap()).length === 0, "1d zweites Gerät übernimmt die Rücknahme");

// ── 2a) Regel beim Kind, rein ────────────────────────────────────────────────
const member = (deviceId, siblings = []) => ({ deviceId, memberDevices: { devices: siblings.map((d) => ({ deviceId: d })) } });
const G1_PHONE = "verwalter-eins-handy";
const kindHaus1 = { id: "kind-haus-1", members: [member(CHILD), member("lehrerin")] };
const kindHaus2 = { id: "kind-haus-2", members: [member(CHILD)] };
const familie = { id: "familie", members: [member(CHILD), member(G1)] };
const verein = { id: "verein", members: [member(CHILD), member("trainer"), member(G1_PHONE, [G1])] };
const guardians = new Set([G1]);
const scoped = (list) => scopeGuardianSpaceFilter(list, [kindHaus1, kindHaus2, familie, verein], guardians);
ok(scoped(null) === null, "2a keine Liste bleibt keine Liste");
const nurFremde = new Set(scoped(["sp-1"]));
ok(nurFremde.has("kind-haus-1") && nurFremde.has("kind-haus-2"), "2a Häuser ohne Verwalter kommen immer dazu");
ok(!nurFremde.has("familie"), "2a ein gemeinsames Haus, das nicht freigegeben ist, bleibt draußen");
ok(!nurFremde.has("verein"), "2a ein Verwalter als belegtes Geschwister-Gerät zählt als Mitglied");
ok(new Set(scoped(["familie"])).has("familie"), "2a ein freigegebenes gemeinsames Haus ist drin");

// ── 2b) Gefahren über die Lese-Stelle der Kalender-Flächen ───────────────────
useDevice("child");
localStorage.setItem("aregoland_spaces", JSON.stringify([kindHaus1, kindHaus2, familie]));
localStorage.setItem("aregoland_child_settings", JSON.stringify({ visibleSpaceIds: ["sp-1"] }));
const events = [
  { id: "e1", spaceId: "kind-haus-1" }, { id: "e2", spaceId: "kind-haus-2" }, { id: "e3", spaceId: "familie" },
];
let shown = filterBySpaceFilter(events, loadCalendarSpaceFilter()).map((e) => e.id);
ok(eq(shown, ["e1", "e2"]), `2b Messung: Liste nur mit fremden Kennungen → beide Häuser des Kindes stehen wieder da (${shown})`);
localStorage.setItem("aregoland_child_settings", JSON.stringify({ visibleSpaceIds: ["sp-1", "familie"] }));
shown = filterBySpaceFilter(events, loadCalendarSpaceFilter()).map((e) => e.id);
ok(eq(shown, ["e1", "e2", "e3"]), "2b ein freigegebenes gemeinsames Haus erscheint");
localStorage.setItem("aregoland_child_settings", JSON.stringify({}));
ok(loadCalendarSpaceFilter() === null, "2b ohne Liste kein Filter");
localStorage.setItem("aregoland_child_settings", JSON.stringify({ visibleSpaceIds: [] }));
shown = filterBySpaceFilter(events, loadCalendarSpaceFilter()).map((e) => e.id);
ok(eq(shown, ["e1", "e2"]), "2b leere Liste nimmt nur gemeinsame Häuser weg");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "erwachsen", guardians: [G1] }));
ok(loadCalendarSpaceFilter() === null, "2b ein Erwachsener wird nie gefiltert");

// ── 2c) Angebot beim Verwalter ───────────────────────────────────────────────
const parentSpaces = [
  { id: "familie", members: [member(G1), member(CHILD)] },
  { id: "arbeit", members: [member(G1)] },
  { id: "fussball", members: [member(G1), member("anderes-kind", [CHILD_2])] },
];
ok(eq(spacesSharedWithChild(parentSpaces, [CHILD, CHILD_2]).map((s) => s.id), ["familie", "fussball"]),
  "2c angeboten werden nur Häuser mit dem Kind, auch über ein Geschwister-Gerät");
ok(spacesSharedWithChild(parentSpaces, []).length === 0, "2c ohne Kind-Kennung nichts");

// ── 2d) Auswahl über den Ausschnitt ──────────────────────────────────────────
const ownAll = ["familie", "arbeit", "fussball"];
const offered = ["familie", "fussball"];
ok(mergeVisibleSpacesSelection(ownAll, offered, ["arbeit"], ["familie", "fussball"]) === null,
  "2d alles Angebotene ausgewählt → null, auch wenn ein nicht angebotenes eigenes Haus in der alten Liste stand");
ok(eq(mergeVisibleSpacesSelection(ownAll, offered, ["arbeit", "familie"], ["familie"]), ["familie"]),
  "2d nicht angebotene eigene Häuser fallen aus der Liste");

// ── 3a) Was fehlt, rein ──────────────────────────────────────────────────────
const familieNamed = { ...familie, name: "Familie Wilkat" };
ok(eq(hiddenGuardianSpaces(["sp-1"], [kindHaus1, kindHaus2, familieNamed], guardians), [{ id: "familie", name: "Familie Wilkat" }]),
  "3a fehlt nur das gemeinsame, nicht freigegebene Haus — mit Namen");
ok(hiddenGuardianSpaces(null, [familieNamed], guardians).length === 0, "3a ohne Liste fehlt nichts");
ok(hiddenGuardianSpaces(["familie"], [familieNamed], guardians).length === 0, "3a freigegeben fehlt nichts");

// ── 3b) Verwalter-Hinweis am Kind-Gerät ──────────────────────────────────────
useDevice("child");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: CHILD, is_child: true, accountType: "child", guardians: [G1] }));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, method: "parent" }));
localStorage.setItem("aregoland_spaces", JSON.stringify([kindHaus1, kindHaus2]));
applyGuardianSetting("visible_spaces", JSON.stringify(["sp-1"]), G1);
ok(!isGuardianLocked("visible_spaces") && loadHiddenGuardianSpaces().length === 0,
  "3b Messung: Liste nur mit fremden Kennungen → kein Hinweis, nichts fehlt");
localStorage.setItem("aregoland_spaces", JSON.stringify([kindHaus1, kindHaus2, familieNamed]));
ok(isGuardianLocked("visible_spaces") && eq(loadHiddenGuardianSpaces().map((s) => s.name), ["Familie Wilkat"]),
  "3b ein gemeinsames Haus fehlt → Hinweis mit genau diesem Haus");
applyGuardianSetting("visible_spaces", "null", G1);
ok(!isGuardianLocked("visible_spaces") && loadHiddenGuardianSpaces().length === 0, "3b Liste zurückgenommen → kein Hinweis");
applyGuardianSetting("visible_spaces", "[]", G1);
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 12, method: "self" }));
ok(!isGuardianLocked("visible_spaces") && loadHiddenGuardianSpaces().length === 0, "3b ab 12 kein Hinweis und nichts fehlt");

if (failed) { console.error(`\n${failed} Fehler`); process.exit(1); }
console.log("\nalle Prüfungen bestanden");
