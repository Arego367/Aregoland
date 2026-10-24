// Welt — Listen-Einträge über Geräte zusammenführen, ehrliches Ablegen,
// Form-Prüfung an der Tür (Aufgabe 2946c).
//
// Eine Liste ist EIN Satz im Abgleich. Ging sie als Ganzes nach
// Last-Write-Wins, verlor ein Gerät, das offline etwas zu „Für später" legte,
// seinen Eintrag still an den neueren Stand des anderen. Dieser Lauf hält fest:
//
//   A. Zwei Geräte legen je einen anderen Eintrag hinein → beide bleiben.
//   B. Ein Gerät entfernt, das andere hat den alten Stand → entfernt bleibt.
//   C. Ein älterer App-Stand ohne Eintrags-Stempel zählt mit seinem updatedAt.
//   D. Lehnt der Speicher ab, meldet addItemToList `null` (nichts zu senden).
//   E. Ein Satz ohne Felder-Listen wird an der Tür heil gemacht, einer ohne
//      ID abgewiesen.
//   F. „Gesehen" direkt nach „ungesehen" in derselben Millisekunde gilt.
//
// Läuft als:  npx tsx tests/world-list-merge.smoke.mjs

const store = new Map();
let lehntAb = false;

globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (lehntAb) {
      const e = new Error("quota");
      e.name = "QuotaExceededError";
      throw e;
    }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = {
  protocol: "https:", host: "localhost", hostname: "localhost",
  href: "https://localhost/", origin: "https://localhost",
};
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };

// 3642t: the world runs in the core's cards module (card 0.134.5) — load it once first.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const ws = await import("../src/app/lib/world-storage.ts");

let fehler = 0;
function ok(name, bedingung) {
  if (bedingung) console.log(`ok: ${name}`);
  else { console.error(`FEHLGESCHLAGEN: ${name}`); fehler++; }
}
const iso = (ms) => new Date(ms).toISOString();
const t0 = Date.now() - 60_000;

// Eine eigene Liste anlegen (über den Editor-Weg).
const base = {
  id: "world-list-test", kind: "list", name: "Test", icon: "Bookmark", tone: "blue",
  sort: "newest", contentTypes: [], hideSeen: false, itemIds: [],
  createdAt: iso(t0), updatedAt: iso(t0),
};
ok("Aufbau: Liste angelegt", ws.saveList(base) !== null);
const here = () => ws.listLists().find((l) => l.id === "world-list-test");

// ── A) Zwei Geräte, je ein Eintrag ───────────────────────────────────────────
const afterX = ws.addItemToList("world-list-test", "item-x");
ok("A0 eigener Eintrag abgelegt", afterX?.itemIds.includes("item-x"));
// Gerät B: alter Stand + item-y, NEUER als unser Stand.
const later = Date.parse(afterX.updatedAt) + 5_000;
const fromB = {
  ...base, itemIds: ["item-y"], itemAddedAt: { "item-y": iso(later) }, updatedAt: iso(later),
};
ws.internalSaveList(fromB);
ok("A1 der Eintrag von B ist da", here().itemIds.includes("item-y"));
ok("A2 der eigene Eintrag ging NICHT verloren", here().itemIds.includes("item-x"));
ok("A3 neueste zuerst", here().itemIds[0] === "item-y");

// Gerät B bekommt unseren (älteren) Stand mit item-x — muss trotzdem greifen.
const olderFromA = { ...afterX };
const merged = ws.internalSaveList(olderFromA);
ok("A4 ein älterer Stand mit nichts Neuem ändert nichts", merged === false);

// ── B) Entfernt bleibt entfernt ──────────────────────────────────────────────
const stale = structuredClone(here()); // Gerät B kennt noch item-x
const removed = ws.removeItemFromList("world-list-test", "item-x");
ok("B0 entfernt", removed && !removed.itemIds.includes("item-x"));
// B ändert danach nur den Namen — sein Satz ist neuer, trägt aber item-x noch.
const renamed = { ...stale, name: "Umbenannt", updatedAt: iso(Date.parse(removed.updatedAt) + 1_000) };
ws.internalSaveList(renamed);
ok("B1 der neuere Name gilt", here().name === "Umbenannt");
ok("B2 item-x bleibt entfernt (sein Stempel ist älter als das Entfernen)", !here().itemIds.includes("item-x"));
ok("B3 der Entfernt-Vermerk liegt", typeof here().itemRemovedAt?.["item-x"] === "string");

// ── C) Älterer App-Stand ohne Stempel ────────────────────────────────────────
const legacyAt = Date.parse(here().updatedAt) + 10_000;
ws.internalSaveList({ ...base, name: "Umbenannt", itemIds: ["item-z"], updatedAt: iso(legacyAt) });
ok("C1 Eintrag ohne Stempel kommt mit updatedAt hinein", here().itemIds.includes("item-z"));
ok("C2 und verdrängt die anderen nicht", here().itemIds.includes("item-y"));

// ── D) Voller Speicher ───────────────────────────────────────────────────────
lehntAb = true;
ok("D1 abgelehnt: addItemToList meldet null", ws.addItemToList("world-list-test", "item-q") === null);
ok("D2 abgelehnt: saveFilter meldet null", ws.saveFilter({
  id: "world-filter-q", kind: "filter", name: "Q", icon: "Newspaper", tone: "blue", source: "ard-zdf",
  broadcasters: [], categories: [], shows: [], hideKeywords: [], hideSeen: true, sort: "newest",
  contentTypes: [], createdAt: iso(t0), updatedAt: iso(t0),
}) === null);
lehntAb = false;

// ── E) Form-Prüfung ──────────────────────────────────────────────────────────
ok("E1 ohne ID abgewiesen", ws.internalSaveFilter({ kind: "filter", name: "x" }) === false);
ok("E2 ohne Felder-Listen angenommen", ws.internalSaveFilter({
  id: "world-filter-kaputt", name: "y".repeat(500), updatedAt: iso(Date.now()),
}) === true);
const kaputt = ws.listFilters().find((f) => f.id === "world-filter-kaputt");
ok("E3 und heil gemacht", Array.isArray(kaputt?.broadcasters) && Array.isArray(kaputt?.hideKeywords));
ok("E4 Name gekürzt", kaputt.name.length === ws.WORLD_NAME_MAX);

// ── F) Gesehen nach Ungesehen in derselben Millisekunde ─────────────────────
const r1 = ws.markSeen("item-s");
ok("F0 gesehen", r1 !== null);
ok("F1 ungesehen", ws.unmarkSeen("item-s") === true);
const r2 = ws.markSeen("item-s");
ok("F2 sofort wieder gesehen — nicht als Wiederbelebung abgewiesen", r2 !== null && ws.seenIdSet().has("item-s"));

if (fehler > 0) {
  console.error(`\n${fehler} Halt(e) rot.`);
  process.exit(1);
}
console.log("\nalles grün");
