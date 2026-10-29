// Smoke fuer „An diesem Tag" (1490bh, Karte 0.1.105 / 11.8, Q216).
//
// Abgesichert:
//   1) Gezeigt werden nur Bilder frueherer Jahre am heutigen Tag — nicht dieses
//      Jahr, nicht der Tag daneben, kein Text-Moment, kein entfernter.
//   2) Neuestes Jahr zuerst; warm und kalt doppelt gereicht zaehlt einmal.
//   3) „Dieses Bild nie mehr zeigen" und „Tag nie mehr zeigen" nehmen genau das
//      heraus; „Zeigen" bringt es zurueck. Die Momente selbst bleiben unberuehrt.
//   4) Ab Werk an; ausgeschaltet bleibt es aus.
//
// Laeuft als:  npx tsx tests/moment-on-this-day.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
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

// Card 11: the moments' records of this device run in the core's cards module (4000a).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const day = await import("../src/app/lib/moment-on-this-day.ts");

let failed = false;
const ok = (label, cond) => { console.log(`${cond ? "OK " : "X  "}${label}`); if (!cond) failed = true; };
const expect = (label, actual, want) => {
  const a = JSON.stringify(actual), e = JSON.stringify(want);
  if (a === e) console.log(`OK ${label}`);
  else { console.error(`X  ${label}\n   erwartet: ${e}\n   bekommen: ${a}`); failed = true; }
};

const TODAY = new Date(2026, 9, 18, 9, 0, 0); // 18. Oktober 2026, Ortszeit
const at = (y, m, d, h = 12) => new Date(y, m, d, h, 0, 0).toISOString();
const pic = (id, createdAt, over = {}) => ({ id, createdAt, updatedAt: createdAt, text: "", mediaId: `mm-${id}`, mediaKind: "photo", ...over });
const all = [
  pic("a2025", at(2025, 9, 18, 10)),
  pic("b2025", at(2025, 9, 18, 15)),
  pic("c2019", at(2019, 9, 18)),
  pic("d2014", at(2014, 9, 18), { mediaId: undefined, mediaKind: "video", mediaWaiting: { kind: "video", bytes: 1, cause: "size", peer: "p" } }),
  pic("heute", at(2026, 9, 18)),
  pic("daneben", at(2025, 9, 17)),
  { id: "text", createdAt: at(2024, 9, 18), updatedAt: at(2024, 9, 18), text: "nur Text" },
  pic("weg", at(2023, 9, 18), { removedBy: { name: "Mama" }, text: "" }),
];

console.log("── 1+2) Was gezeigt wird ──");
{
  const years = day.momentsOnThisDay([...all, all[0]], TODAY, []);
  expect("Jahre, neuestes zuerst", years.map((y) => y.year), [2025, 2019, 2014]);
  expect("2025: beide, das spaetere zuerst, doppelt gereicht einmal", years[0].moments.map((m) => m.id), ["b2025", "a2025"]);
  expect("der Tag als Schluessel", years[1].date, "2019-10-18");
  ok("ein angekuendigtes Video zaehlt als Bild", years[2].moments[0].id === "d2014");
}

console.log("── 3) Nie mehr zeigen, und wieder zeigen ──");
{
  ok("ein Bild ausblenden", day.hideOnThisDay({ kind: "moment", id: "a2025", year: 2025 }));
  ok("einen Tag ausblenden", day.hideOnThisDay({ kind: "day", date: "2019-10-18" }));
  ok("doppelt ausblenden schreibt keinen zweiten Eintrag", day.hideOnThisDay({ kind: "day", date: "2019-10-18" }) && day.loadOnThisDayHidden().length === 2);
  let years = day.momentsOnThisDay(all, TODAY, day.loadOnThisDayHidden());
  expect("das Bild und der Tag fehlen", years.map((y) => [y.year, y.moments.map((m) => m.id)]), [[2025, ["b2025"]], [2014, ["d2014"]]]);
  ok("die Momente selbst sind unberuehrt", all.length === 8 && all.every((m) => m.id));
  ok("„Zeigen“", day.showOnThisDayAgain({ kind: "day", date: "2019-10-18" }));
  years = day.momentsOnThisDay(all, TODAY, day.loadOnThisDayHidden());
  expect("der Tag ist zurueck", years.map((y) => y.year), [2025, 2019, 2014]);
  store.set("aregoland_moments_on_this_day_hidden", JSON.stringify([{ kind: "moment" }, { kind: "day", date: "kaputt" }, { kind: "moment", id: "a2025", year: 2025 }]));
  expect("ein unlesbarer Eintrag faellt beim Lesen weg", day.loadOnThisDayHidden(), [{ kind: "moment", id: "a2025", year: 2025 }]);
}

console.log("── 3b) Ordner nie mehr zeigen (1490bg) ──");
{
  store.delete("aregoland_moments_on_this_day_hidden");
  const albumOf = (id) => (id === "c2019" ? "Herbstferien" : null);
  ok("ein Album ausblenden", day.hideOnThisDay({ kind: "album", name: "Herbstferien" }));
  const years = day.momentsOnThisDay(all, TODAY, day.loadOnThisDayHidden(), albumOf);
  expect("2019 lag nur im Album und fehlt", years.map((y) => y.year), [2025, 2014]);
  expect("ohne Album-Auskunft bleibt es", day.momentsOnThisDay(all, TODAY, day.loadOnThisDayHidden()).map((y) => y.year), [2025, 2019, 2014]);
  ok("„Zeigen“", day.showOnThisDayAgain({ kind: "album", name: "herbstferien" }));
  expect("zurueck", day.momentsOnThisDay(all, TODAY, day.loadOnThisDayHidden(), albumOf).map((y) => y.year), [2025, 2019, 2014]);
}

console.log("── 4) Ab Werk an ──");
{
  store.delete("aregoland_moments_on_this_day");
  ok("ab Werk an", day.loadOnThisDayOn());
  day.saveOnThisDayOn(false);
  ok("ausgeschaltet bleibt aus", !day.loadOnThisDayOn());
}

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE TESTS GRUEN");
process.exit(failed ? 1 : 0);
