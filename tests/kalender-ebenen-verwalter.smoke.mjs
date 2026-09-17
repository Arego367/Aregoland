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
ok(mergeVisibleSpacesSelection(own, null, ["sp-1", "sp-2"]) === null, "1a alles ausgewählt ohne Auswahl → null");
ok(mergeVisibleSpacesSelection(own, ["sp-1"], ["sp-2", "sp-1"]) === null, "1a alles wieder ausgewählt → null, nicht die volle Liste");
ok(eq(mergeVisibleSpacesSelection(own, null, ["sp-1"]), ["sp-1"]), "1a eins abgewählt → Liste");
ok(eq(mergeVisibleSpacesSelection(own, ["sp-1"], []), []), "1a alles abgewählt → leere Liste, nicht null");
ok(eq(mergeVisibleSpacesSelection(own, ["sp-1", "b-haus"], ["sp-1", "sp-2"]), ["sp-1", "sp-2", "b-haus"]),
  "1a Freigabe eines anderen Verwalters bleibt stehen und hält die Liste");

// ── 1b) Kind-Gerät ────────────────────────────────────────────────────────────
useDevice("child");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: CHILD, is_child: true, accountType: "child", guardians: [G1] }));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, method: "parent" }));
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

if (failed) { console.error(`\n${failed} Fehler`); process.exit(1); }
console.log("\nalle Prüfungen bestanden");
