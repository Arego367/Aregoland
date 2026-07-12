// Smoke-Test fürs Bereichs-Schalter-System (src/app/lib/group-areas.ts, 11.17).
//
// Abgesichert:
//   • visibleGroupAreas: Standard alle AUS; sichtbar = (eingeschaltet ODER
//     Aktivität) UND NICHT ausgeblendet; Ausblenden schlägt Aktivität.
//   • setGroupAreaEnabled: liefert Config, No-Op-Toggle = null, Ausschalten.
//   • setGroupAreasEnabled: Bulk + kanonische Reihenfolge.
//   • applyIncomingGroupAreaConfig: LWW über updatedAt; sanitize wirft
//     unbekannte Bereichs-Schlüssel weg.
//   • Pending-Outbox: pro Gruppe nur die neueste Fassung; entfernen.
//
// Läuft als:  npx tsx tests/group-areas.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const {
  GROUP_AREA_KEYS,
  visibleGroupAreas,
  enabledGroupAreas,
  isGroupAreaEnabled,
  loadGroupAreaConfig,
  setGroupAreaEnabled,
  setGroupAreasEnabled,
  setGroupAreaHidden,
  hiddenGroupAreas,
  applyIncomingGroupAreaConfig,
  loadGroupAreasPending,
  addGroupAreasPending,
  removeGroupAreasPending,
  announceGroupAreaConfig,
  initGroupAreasSync,
} = await import("../src/app/lib/group-areas.ts");

initGroupAreasSync();

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const G = "group-x";

// 1. Standard: alle Bereiche aus
ok(visibleGroupAreas(G, {}).length === 0, "Standard: kein Bereich sichtbar");

// 2. Einschalten
const c1 = setGroupAreaEnabled(G, "events", true, "dev1");
ok(c1 && c1.enabled.includes("events"), "enable events → config.enabled hat events");
ok(visibleGroupAreas(G, {}).includes("events"), "events eingeschaltet → sichtbar");
ok(isGroupAreaEnabled(G, "events"), "isGroupAreaEnabled(events)");

// 3. Auto-Aktivität
ok(visibleGroupAreas(G, { moments: true }).includes("moments"), "moments mit Aktivität → sichtbar (ohne Einschalten)");
ok(!visibleGroupAreas(G, {}).includes("moments"), "moments ohne Aktivität/Einschalten → nicht sichtbar");

// 4. Persönlich ausblenden — schlägt Einschalten UND Aktivität
setGroupAreaHidden(G, "events", true);
ok(!visibleGroupAreas(G, {}).includes("events"), "ausgeblendet → nicht sichtbar trotz Einschalten");
ok(hiddenGroupAreas(G).includes("events"), "hiddenGroupAreas hat events");
ok(!visibleGroupAreas(G, { events: true }).includes("events"), "ausgeblendet schlägt Aktivität");

// 5. Wieder einblenden
setGroupAreaHidden(G, "events", false);
ok(visibleGroupAreas(G, {}).includes("events"), "wieder eingeblendet → sichtbar");

// 6. Toggle-Idempotenz + Ausschalten
ok(setGroupAreaEnabled(G, "events", true, "dev1") === null, "erneut einschalten (schon an) → null");
const cOff = setGroupAreaEnabled(G, "events", false, "dev1");
ok(cOff && !cOff.enabled.includes("events"), "ausschalten → enabled ohne events");
ok(!visibleGroupAreas(G, {}).includes("events"), "ausgeschaltet → nicht sichtbar");

// 7. Bulk + kanonische Reihenfolge
const cb = setGroupAreasEnabled(G, ["lists", "tasks"], "dev1");
const expected = GROUP_AREA_KEYS.filter((k) => ["tasks", "lists"].includes(k));
ok(JSON.stringify(cb.enabled) === JSON.stringify(expected), "bulk set → kanonische Reihenfolge (tasks vor lists)");

// 8. LWW: älterer verworfen, neuerer übernommen
const older = { groupId: G, enabled: ["events"], updatedAt: "2000-01-01T00:00:00.000Z", setBy: "peer" };
ok(applyIncomingGroupAreaConfig(older) === false, "älterer Stand verworfen (LWW)");
ok(!enabledGroupAreas(G).includes("events"), "älterer Stand nicht übernommen");
const newer = { groupId: G, enabled: ["events", "tasks"], updatedAt: "2999-01-01T00:00:00.000Z", setBy: "peer" };
ok(applyIncomingGroupAreaConfig(newer) === true, "neuerer Stand übernommen (LWW)");
ok(enabledGroupAreas(G).includes("events") && enabledGroupAreas(G).includes("tasks"), "neuerer Stand aktiv");
ok(loadGroupAreaConfig(G).setBy === "peer", "setBy übernommen");

// 9. sanitize: unbekannte Schlüssel raus
applyIncomingGroupAreaConfig({ groupId: "gy", enabled: ["events", "BOGUS", "tasks"], updatedAt: "2999-01-01T00:00:00.000Z", setBy: "peer" });
ok(!enabledGroupAreas("gy").includes("BOGUS") && enabledGroupAreas("gy").includes("events"), "unbekannte Bereichs-Schlüssel verworfen");

// 10. Pending-Outbox: pro Gruppe nur neueste Fassung
const room = "me:peer";
addGroupAreasPending(room, { groupId: G, enabled: ["events"], updatedAt: "t1", setBy: "me" });
addGroupAreasPending(room, { groupId: G, enabled: ["events", "tasks"], updatedAt: "t2", setBy: "me" });
ok(loadGroupAreasPending(room).length === 1, "Pending: pro Gruppe nur eine Fassung");
ok(loadGroupAreasPending(room)[0].updatedAt === "t2", "Pending: neueste behalten");
removeGroupAreasPending(room, G, "t2");
ok(loadGroupAreasPending(room).length === 0, "Pending: entfernt");

// 11. Fanout-Event-Vertrag: announce feuert mit `recipientDeviceIds` (Regression 757ad —
//     der Outbox-Handler liest genau diesen Schlüssel; ein Mismatch verschluckte den Fanout).
let firedGA = null;
addEventListener("aregoland-send-group-areas", (e) => { firedGA = e.detail; });
announceGroupAreaConfig({ groupId: G, enabled: ["events"], updatedAt: "z", setBy: "me1" }, ["dev2"]);
ok(firedGA && Array.isArray(firedGA.recipientDeviceIds) && firedGA.recipientDeviceIds[0] === "dev2", "announce feuert mit recipientDeviceIds");
ok(firedGA && firedGA.config && firedGA.config.groupId === G, "announce trägt die config");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
