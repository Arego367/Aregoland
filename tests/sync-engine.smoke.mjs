// Task 717 (wave A) — smoke test for the shared data distributor
// (`src/app/lib/sync-engine.ts`).
//
// It checks the REAL module through its public surface: a pot is registered
// (`registerJsonArrayPot`), entries go through `syncUpsert` / `syncRemove`, and
// the core rules are read off what `exportChangesSince`, `buildFullState` and
// `applySyncState` make of them:
//
//   1) Change history: per pot+ID only the newest state is kept.
//   2) Delta selection "what came since X?" — newer entries, removes, full-state
//      fallback.
//   3) LWW on apply: newer wins, older and equal lose.
//   4) Tombstone: a deletion is not revived by an equally old or older state
//      (delete bias on a tie).
//   5) The `accept` hook rejects a remote entry fail-closed.
//
// 1257s: up to then this test re-implemented the engine rules inside the test
// file and so only checked its own copy — no change to the module could turn it
// red. A test that stays green when the thing under test is broken proves
// nothing (S7). This test was also the one the others referred to ("like the
// other sync smokes"); the reason given ("depends on TS + @/ alias +
// localStorage") does not hold — `npx tsx` resolves the alias, and localStorage
// is environment that may be provided.
//
// Counter-checks against the REAL module: see the gate entry.
//
// TIME BOMB: every deletion time in this file is computed from the run's clock
// (`now`), never from a fixed date. A tombstone expires after 180 days, and
// `markTombstone` sweeps in the same call in which it writes: a fixed date
// passed in as the deletion time only holds until the calendar overtakes it by
// 180 days — then the tombstone is gone the moment it is written and the run
// turns red on its own (it stood here with 2026-07-01 until 1471, red from
// 2026-12-28). Only the ORDER is measured. Fixed `updatedAt` dates on entries
// without a tombstone do not age and may stay.
//
// Run:  npx tsx tests/sync-engine.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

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

const {
  registerJsonArrayPot,
  syncUpsert,
  syncRemove,
  exportChangesSince,
  buildFullState,
  applySyncState,
} = await import("../src/app/lib/sync-engine.ts");

const POT = "smoke_item";
const KEY = "aregoland_smoke_items";

// Ein Prüf-Haken, der sich zur Laufzeit umlegen lässt (Fall 5).
let acceptAll = true;
registerJsonArrayPot({
  pot: POT,
  storageKey: KEY,
  accept: (item) => acceptAll || item.id !== "abgelehnt",
});

const read = () => JSON.parse(localStorage.getItem(KEY) ?? "[]");
const write = (arr) => localStorage.setItem(KEY, JSON.stringify(arr));
const item = (id, updatedAt, text = id) => ({ id, updatedAt, text });

// Wie die App: der ORT schreibt lokal, danach kuendigt `syncUpsert` die
// Aenderung an. Der Verteiler schreibt lokale Aenderungen nicht selbst — er
// fuehrt die Historie und sendet.
const lokalSpeichern = (it) => {
  const arr = read().filter((x) => x.id !== it.id);
  arr.push(it);
  write(arr);
  syncUpsert(POT, it);
};
const lokalLoeschen = (id, atMs) => {
  write(read().filter((x) => x.id !== id));
  syncRemove(POT, id, atMs);
};
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const state = (pots, opts = {}) => ({
  type: "sync_state", full: false, maxSeq: 0, pots, ts: new Date().toISOString(), ...opts,
});

// ── 1) Historie: pro Topf+ID nur der neueste Stand ───────────────────────────
lokalSpeichern(item("a", "2026-01-01T00:00:00Z"));
lokalSpeichern(item("b", "2026-01-01T00:00:00Z"));
lokalSpeichern(item("a", "2026-01-02T00:00:00Z", "a neu"));
{
  const alles = exportChangesSince(null);
  expect("Voll-Stand kennt beide Einträge", alles.changes.filter((c) => c.pot === POT).map((c) => c.id).sort(), ["a", "b"]);
  const nurA = alles.changes.filter((c) => c.pot === POT && c.id === "a");
  expect("pro Topf+ID nur EIN Eintrag im Voll-Stand", nurA.length, 1);
  expect("und zwar der neueste", nurA[0].item.text, "a neu");
}

// ── 2) Delta-Auswahl: nur Neueres, Removes erkannt, Voll-Stand-Fallback ──────
{
  const cut = exportChangesSince(null).maxSeq; // Frager kennt alles bis hier
  lokalSpeichern(item("c", "2026-01-03T00:00:00Z"));
  lokalLoeschen("b", now - 2 * DAY);

  const delta = exportChangesSince(cut);
  expect("Delta ist kein Voll-Stand", delta.full, false);
  expect("seit X: nur die neueren Einträge",
    delta.changes.filter((c) => c.op === "upsert").map((c) => c.id).sort(), ["c"]);
  expect("seit X: die Löschung reist als remove mit",
    delta.changes.filter((c) => c.op === "remove").map((c) => c.id), ["b"]);

  expect("seit nie (null) → Voll-Stand", exportChangesSince(null).full, true);
  // Wer nach einem Stand VOR dem Horizont fragt (lange weg gewesen, die alten
  // Historie-Eintraege sind laengst weggestutzt), bekommt den Voll-Stand. Ohne
  // diesen Rueckfall bekaeme er ein Delta, das die Luecke nicht enthaelt, und
  // bliebe still fuer immer unvollstaendig. Der Fall fehlte hier: die Gegenprobe
  // (Rueckfall entfernt) lief zunaechst gruen durch.
  expect("Frage vor dem Horizont → Voll-Stand", exportChangesSince(0).full, true);
  expect("auf dem neuesten Stand → leeres Delta",
    exportChangesSince(exportChangesSince(null).maxSeq).changes.filter((c) => c.pot === POT).length, 0);
}

// ── 3) LWW beim Übernehmen ───────────────────────────────────────────────────
await applySyncState(state({ [POT]: [item("a", "2026-06-01T00:00:00Z", "von fern, jünger")] }), "peer");
expect("jünger gewinnt", read().find((i) => i.id === "a").text, "von fern, jünger");

await applySyncState(state({ [POT]: [item("a", "2026-01-01T00:00:00Z", "von fern, älter")] }), "peer");
expect("älter verliert", read().find((i) => i.id === "a").text, "von fern, jünger");

await applySyncState(state({ [POT]: [item("a", "2026-06-01T00:00:00Z", "Gleichstand")] }), "peer");
expect("Gleichstand → Bestand bleibt", read().find((i) => i.id === "a").text, "von fern, jünger");

// ── 4) Lösch-Notiz: keine Wiederbelebung ─────────────────────────────────────
{
  // One day apart each, so the order stays unambiguous across a date change.
  const geloeschtAm = now - 2 * DAY;
  lokalLoeschen("c", geloeschtAm);
  expect("c ist lokal weg", read().some((i) => i.id === "c"), false);

  // Ein Stand von GENAU dem Lösch-Zeitpunkt darf nicht wiederbeleben.
  await applySyncState(state({ [POT]: [item("c", new Date(geloeschtAm).toISOString(), "zurück?")] }), "peer");
  expect("Gleichstand mit der Lösch-Notiz → bleibt gelöscht", read().some((i) => i.id === "c"), false);

  // Ein ÄLTERER Stand erst recht nicht.
  await applySyncState(state({ [POT]: [item("c", new Date(now - 3 * DAY).toISOString(), "zurück?")] }), "peer");
  expect("älter als die Lösch-Notiz → bleibt gelöscht", read().some((i) => i.id === "c"), false);

  // Ein nachweislich JÜNGERER Stand kommt zurück — sonst wäre jede Löschung
  // endgültig und ein neu angelegter Eintrag gleicher ID käme nie an.
  await applySyncState(state({ [POT]: [item("c", new Date(now - 1 * DAY).toISOString(), "neu angelegt")] }), "peer");
  expect("jünger als die Lösch-Notiz → kommt zurück", read().find((i) => i.id === "c")?.text, "neu angelegt");
}

// ── 4b) 2943: fremde Löschung gegen JÜNGERE lokale Änderung ──────────────────
{
  lokalSpeichern(item("d", new Date(now - 1 * DAY).toISOString(), "lokal jünger"));
  await applySyncState(state({}, { removes: { [POT]: [{ id: "d", at: now - 2 * DAY }] } }), "peer");
  expect("2943: ältere fremde Löschung schluckt die jüngere lokale Änderung nicht",
    read().find((i) => i.id === "d")?.text, "lokal jünger");
  await applySyncState(state({}, { removes: { [POT]: [{ id: "d", at: now } ] } }), "peer");
  expect("2943: jüngere fremde Löschung entfernt den Eintrag", read().some((i) => i.id === "d"), false);
}

// ── 5) Prüf-Haken `accept` verwirft fail-closed ──────────────────────────────
{
  acceptAll = false;
  await applySyncState(state({ [POT]: [item("abgelehnt", "2026-09-01T00:00:00Z")] }), "peer");
  expect("accept:false verwirft den Fern-Eintrag", read().some((i) => i.id === "abgelehnt"), false);

  acceptAll = true;
  await applySyncState(state({ [POT]: [item("abgelehnt", "2026-09-01T00:00:00Z")] }), "peer");
  expect("accept:true lässt denselben Eintrag durch", read().some((i) => i.id === "abgelehnt"), true);
}

// ── 6) Voll-Stand für Antworten/Sicherung ────────────────────────────────────
{
  const voll = buildFullState();
  expect("buildFullState liefert den Topf mit", Array.isArray(voll.pots?.[POT]), true);
  expect("buildFullState markiert sich als Voll-Stand", voll.full, true);
}

if (failed) { console.error("\nFEHLGESCHLAGEN"); process.exit(1); }
console.log("\nAlle Daten-Verteiler-Checks bestanden.");
