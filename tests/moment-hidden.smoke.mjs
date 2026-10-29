// Smoke fuer „Ausgeblendet" — Personen und Zeitraeume nur auf diesem Handy (1490bw, Karte 0.1.105 / 11.8).
//
// Abgesichert:
//   1) Eine ausgeblendete Person nimmt alle ihre Momente heraus — nie die eigenen.
//   2) Ein Zeitraum nimmt alle Momente seiner Tage heraus, beide Enden
//      eingeschlossen, auch die eigenen; die Enden duerfen vertauscht kommen.
//   3) „Zeigen" bringt beides zurueck; ein Zeitraum ohne Tage wird abgewiesen.
//
// Laeuft als:  npx tsx tests/moment-hidden.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

// Card 11: the moments' records of this device run in the core's cards module (4000a).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const H = await import("../src/app/lib/moment-hidden.ts");

let failed = false;
const ok = (label, cond) => { console.log(`${cond ? "OK " : "X  "}${label}`); if (!cond) failed = true; };

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).toISOString();
const ben = { authorDeviceId: "ben", createdAt: at(2025, 6, 1) };
const mine = { authorDeviceId: "me", createdAt: at(2025, 6, 1) };
const own = (id) => id === "me";

console.log("── 1) Eine Person ──");
ok("ausblenden", H.hideMomentPerson({ deviceId: "ben", name: "Ben" }));
ok("doppelt bleibt einmal", H.hideMomentPerson({ deviceId: "ben", name: "Benno" }) && H.loadMomentsHidden().people.length === 1);
ok("Bens Moment ist weg", H.isMomentHidden(ben, H.loadMomentsHidden(), own));
ok("der eigene bleibt, auch wenn jemand die eigene Kennung eintruege", (H.hideMomentPerson({ deviceId: "me", name: "Ich" }), !H.isMomentHidden(mine, H.loadMomentsHidden(), own)));
H.showMomentPerson("me");

console.log("── 2) Ein Zeitraum ──");
ok("vertauschte Enden", H.hideMomentPeriod("2016-12-31", "2016-01-01"));
const p = H.loadMomentsHidden().periods[0];
ok("… werden geordnet", p.from === "2016-01-01" && p.to === "2016-12-31");
ok("erster Tag gehoert dazu", H.isMomentHidden({ authorDeviceId: "me", createdAt: at(2016, 1, 1, 0) }, H.loadMomentsHidden(), own));
ok("letzter Tag gehoert dazu, auch der eigene", H.isMomentHidden({ authorDeviceId: "me", createdAt: at(2016, 12, 31, 23) }, H.loadMomentsHidden(), own));
ok("der Tag danach nicht", !H.isMomentHidden({ authorDeviceId: "me", createdAt: at(2017, 1, 1, 0) }, H.loadMomentsHidden(), own));
ok("ein unlesbares Datum wird nicht versteckt", !H.isMomentHidden({ authorDeviceId: "me", createdAt: "kaputt" }, H.loadMomentsHidden(), own));

console.log("── 3) Zeigen ──");
ok("Person zeigen", H.showMomentPerson("ben") && !H.isMomentHidden(ben, H.loadMomentsHidden(), own));
ok("Zeitraum zeigen", H.showMomentPeriod(p) && H.loadMomentsHidden().periods.length === 0);
ok("kein Zeitraum ohne Tage", !H.hideMomentPeriod("2016", "2017-01-01"));

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE TESTS GRUEN");
process.exit(failed ? 1 : 0);
