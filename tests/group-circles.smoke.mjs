// Smoke-Test für die Gruppen-Kreis-Zuordnung (src/app/lib/group-circles.ts).
//
// Gleiche Regeln wie die Kontakt-Zuordnung (tests/contact-categories.smoke.mjs):
// Chokepoint schreibt Record + LWW-Stempel; Empfangsseite mit Backfill; nur
// gültige Kreis-Werte (family/friends) werden angenommen; leaveGroup räumt die
// Zuordnung mit (menschen-group-members.ts).
//
// Läuft als:  npx tsx tests/group-circles.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const {
  setGroupCircle,
  getGroupCircle,
  loadGroupCircles,
  removeGroupCircle,
  applyIncomingGroupCircle,
} = await import("../src/app/lib/group-circles.ts");
const { createGroup, leaveGroup } = await import("../src/app/lib/menschen-group-members.ts");

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const STAMPS = "aregoland_group_circles_at";
const stampsOf = () => JSON.parse(localStorage.getItem(STAMPS) ?? "{}");

console.log("── Chokepoint ──");
store.clear();

setGroupCircle("group-aaa", "family");
expect("setGroupCircle schreibt Record", getGroupCircle("group-aaa"), "family");
expect("setGroupCircle stempelt", typeof stampsOf()["group-aaa"], "string");

setGroupCircle("group-aaa", "friends");
expect("Umzuordnen ersetzt den Kreis", getGroupCircle("group-aaa"), "friends");

setGroupCircle("group-aaa", "haus");
expect("ungültiger Kreis-Wert wird ignoriert", getGroupCircle("group-aaa"), "friends");

removeGroupCircle("group-aaa");
expect("removeGroupCircle räumt Record + Stempel", ["group-aaa" in loadGroupCircles(), "group-aaa" in stampsOf()], [false, false]);

console.log("── Empfangsseite (LWW) ──");
store.clear();

expect("Backfill: ungestempelter Fern-Stand auf leerem Gerät", applyIncomingGroupCircle({ groupId: "group-bbb", circle: "family", updatedAt: "" }), true);
expect("Patt: beidseitig ungestempelt → verworfen", applyIncomingGroupCircle({ groupId: "group-bbb", circle: "friends", updatedAt: "" }), false);
expect("gestempelter Fern-Stand schlägt ungestempelten Bestand", applyIncomingGroupCircle({ groupId: "group-bbb", circle: "friends", updatedAt: "2026-07-01T10:00:00.000Z" }), true);
expect("älterer Fern-Stand verworfen", applyIncomingGroupCircle({ groupId: "group-bbb", circle: "family", updatedAt: "2026-06-01T10:00:00.000Z" }), false);
expect("… lokaler Stand bleibt", getGroupCircle("group-bbb"), "friends");
expect("ungültiger Kreis im Fern-Stand verworfen", applyIncomingGroupCircle({ groupId: "group-bbb", circle: "haus", updatedAt: "2026-07-05T10:00:00.000Z" }), false);

console.log("── leaveGroup räumt mit ──");
store.clear();

const meta = createGroup({
  name: "Test",
  owner: { deviceId: "me", displayName: "Ich", role: "owner" },
  members: [],
});
setGroupCircle(meta.id, "family");
expect("Gruppe zugeordnet", getGroupCircle(meta.id), "family");
leaveGroup(meta.id);
expect("leaveGroup räumt die Kreis-Zuordnung", getGroupCircle(meta.id), null);

if (failed) {
  console.error("\nX es gibt fehlgeschlagene Checks");
  process.exit(1);
}
console.log("\n✓ alle Checks bestanden");
