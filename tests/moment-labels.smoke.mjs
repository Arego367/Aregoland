// Smoke fuer „Nur bei dir" — Personen, Stichwoerter, Alben an Momenten (1490bg, Karte 0.1.105 / 11.8).
//
// Abgesichert:
//   1) Stichwort an einem und an vielen Momenten; gross/klein und Rand sind ein
//      Wort; Wegnehmen.
//   2) Ein Album ist ein benanntes Stichwort: jeder gewaehlte Moment traegt den
//      Namen, das Album steht in der Liste, ein gleicher Name kommt dazu statt
//      ein zweites Album zu machen. Die Stichwort-Ansicht laesst Albumnamen aus.
//   3) Personen: ein Kontakt (per Geraet) und ein freier Name, je einmal.
//   4) Die Suche findet Alben, Personen und Stichwoerter.
//   5) Lehnt der Speicher ab, faengt das Nachhol-Brett den Stand auf (0.48):
//      er liest sich zurueck und gilt als abgelegt; nur „nirgends" waere `false`.
//   6) Der Schluessel geht mit der Kategorie Kreis in die eigene Wolke.
//
// Laeuft als:  npx tsx tests/moment-labels.smoke.mjs

const store = new Map();
let full = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (full && k === "aregoland_moments_labels") { const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e; }
    store.set(k, String(v));
  },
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

const L = await import("../src/app/lib/moment-labels.ts");
const { backedUpStorageKeys } = await import("../src/app/lib/cloud-backup-engine.ts");
// 3835ay: the sources and the restore's allow-list are the core's.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = false;
const ok = (label, cond) => { console.log(`${cond ? "OK " : "X  "}${label}`); if (!cond) failed = true; };
const expect = (label, actual, want) => {
  const a = JSON.stringify(actual), e = JSON.stringify(want);
  if (a === e) console.log(`OK ${label}`);
  else { console.error(`X  ${label}\n   erwartet: ${e}\n   bekommen: ${a}`); failed = true; }
};

console.log("── 1) Stichwoerter ──");
{
  ok("an vielen Momenten", L.addMomentTag(["m1", "m2", "m3"], "Ostsee"));
  ok("dasselbe Wort anders geschrieben", L.addMomentTag(["m1"], "  ostsee "));
  expect("m1 traegt es einmal", L.momentPlainTags("m1"), ["Ostsee"]);
  expect("drei Momente mit „Ostsee“", [...L.idsWithTag("OSTSEE")].sort(), ["m1", "m2", "m3"]);
  ok("wegnehmen", L.removeMomentTag("m2", "ostsee"));
  expect("m2 ohne", L.momentPlainTags("m2"), []);
  L.addMomentTag(["m4"], "Geburtstag");
  expect("zuletzt benutzt zuerst", L.usedTags(), ["Geburtstag", "Ostsee"]);
}

console.log("── 2) Alben ──");
{
  const album = L.createMomentAlbum("Phantasialand", ["m5", "m6"], new Date("2026-10-18T10:00:00Z"));
  expect("das Album steht da", album?.name, "Phantasialand");
  expect("jeder Moment gehoert dazu", [...L.idsWithTag("Phantasialand")].sort(), ["m5", "m6"]);
  expect("m5 liegt im Album", L.momentAlbum("m5")?.name, "Phantasialand");
  expect("der Albumname ist kein einfaches Stichwort", L.momentPlainTags("m5"), []);
  ok("… und steht nicht in der Stichwort-Ansicht", !L.usedTags().includes("Phantasialand"));
  L.createMomentAlbum("phantasialand", ["m7"]);
  expect("gleicher Name: dazu, kein zweites Album", L.loadMomentLabelsState().albums.map((a) => a.name), ["Phantasialand"]);
  expect("m7 ist dabei", [...L.idsWithTag("Phantasialand")].sort(), ["m5", "m6", "m7"]);
  expect("ein leerer Name macht nichts", L.createMomentAlbum("   ", ["m8"]), null);
}

console.log("── 3) Personen ──");
{
  ok("ein Kontakt", L.addMomentPerson("m1", { deviceId: "dev-emma", name: "Emma" }));
  ok("derselbe Kontakt unter anderem Namen", L.addMomentPerson("m1", { deviceId: "dev-emma", name: "Emmi" }));
  ok("ein freier Name", L.addMomentPerson("m1", { name: "Uropa Hasan" }));
  ok("derselbe freie Name", L.addMomentPerson("m2", { name: "uropa hasan" }));
  expect("m1: Emma einmal, Uropa einmal", L.momentLabels("m1").people, [{ deviceId: "dev-emma", name: "Emma" }, { name: "Uropa Hasan" }]);
  expect("alle Markierten, einmal", L.markedPeople().map((p) => p.name), ["Emma", "Uropa Hasan"]);
  expect("Uropa an zwei Momenten", [...L.idsWithPerson("n:uropa hasan")].sort(), ["m1", "m2"]);
  ok("wegnehmen", L.removeMomentPerson("m1", { deviceId: "dev-emma", name: "x" }));
  expect("Emma ist weg", L.momentLabels("m1").people, [{ name: "Uropa Hasan" }]);
}

console.log("── 4) Suche ──");
{
  const r = L.searchMomentLabels("A");
  expect("findet Album, Person, Stichwort (ohne Gross/Klein)", [r.albums.map((a) => a.name), r.people.map((p) => p.name), r.tags], [["Phantasialand"], ["Uropa Hasan"], ["Geburtstag"]]);
  expect("leeres Wort findet nichts", L.searchMomentLabels("  "), { albums: [], people: [], tags: [] });
}

console.log("── 5) Voller Speicher ──");
{
  full = true;
  ok("Stichwort: auf dem Brett, also abgelegt", L.addMomentTag(["m9"], "Neu"));
  expect("… und es liest sich zurueck", L.momentPlainTags("m9"), ["Neu"]);
  full = false;
}

console.log("── 6) In die eigene Wolke ──");
ok("der Schluessel geht mit Kreis", backedUpStorageKeys().keys.includes("aregoland_moments_labels"));

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE TESTS GRUEN");
process.exit(failed ? 1 : 0);
