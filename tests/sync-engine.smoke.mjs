// Aufgabe 717 (Welle A) — Smoke-Test für den gemeinsamen Daten-Verteiler
// (`src/app/lib/sync-engine.ts`).
//
// Geprüft wird das ECHTE Modul über seine öffentliche Fläche: ein Topf wird
// registriert (`registerJsonArrayPot`), Einträge laufen durch `syncUpsert` /
// `syncRemove`, und die Kern-Regeln werden an dem abgelesen, was
// `exportChangesSince`, `buildFullState` und `applySyncState` daraus machen:
//
//   1) Änderungs-Historie: pro Topf+ID bleibt nur der neueste Stand.
//   2) Delta-Auswahl „was kam seit X?" — Neueres, Removes, Voll-Stand-Fallback.
//   3) LWW beim Übernehmen: jünger gewinnt, älter und Gleichstand verlieren.
//   4) Lösch-Notiz: eine Löschung wird nicht durch einen gleich alten oder
//      älteren Stand wiederbelebt (Lösch-Bias bei Gleichstand).
//   5) Der Prüf-Haken `accept` verwirft einen Fern-Eintrag fail-closed.
//
// 1257s: Bis hierher bildete dieser Test die Engine-Regeln im Testfile NACH und
// prüfte damit nur seine eigene Kopie — keine Änderung am Modul konnte ihn rot
// machen. Ein Test, der beim Kaputtmachen des Geprüften grün bleibt, belegt
// nichts (S7). Dieser Test war ausserdem der, auf den sich die anderen beriefen
// („wie die anderen Sync-Smokes"); die Begründung („hängt an TS + @/-Alias +
// localStorage") trägt nicht — `npx tsx` löst den Alias auf, und localStorage
// ist Umgebung, die man stellen darf.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/sync-engine.smoke.mjs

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
  lokalLoeschen("b", Date.parse("2026-01-03T00:00:00Z"));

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
  const geloeschtAm = Date.parse("2026-07-01T00:00:00Z");
  lokalLoeschen("c", geloeschtAm);
  expect("c ist lokal weg", read().some((i) => i.id === "c"), false);

  // Ein Stand von GENAU dem Lösch-Zeitpunkt darf nicht wiederbeleben.
  await applySyncState(state({ [POT]: [item("c", new Date(geloeschtAm).toISOString(), "zurück?")] }), "peer");
  expect("Gleichstand mit der Lösch-Notiz → bleibt gelöscht", read().some((i) => i.id === "c"), false);

  // Ein ÄLTERER Stand erst recht nicht.
  await applySyncState(state({ [POT]: [item("c", "2026-06-01T00:00:00Z", "zurück?")] }), "peer");
  expect("älter als die Lösch-Notiz → bleibt gelöscht", read().some((i) => i.id === "c"), false);

  // Ein nachweislich JÜNGERER Stand kommt zurück — sonst wäre jede Löschung
  // endgültig und ein neu angelegter Eintrag gleicher ID käme nie an.
  await applySyncState(state({ [POT]: [item("c", "2026-08-01T00:00:00Z", "neu angelegt")] }), "peer");
  expect("jünger als die Lösch-Notiz → kommt zurück", read().find((i) => i.id === "c")?.text, "neu angelegt");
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
