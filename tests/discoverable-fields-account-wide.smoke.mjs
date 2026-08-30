// Die Feld-Freigabe im Verzeichnis gehört dem KONTO, nicht dem Gerät (1253).
//
// Der Schalter „Was in der Suche von dir sichtbar ist" (Vorname, Nachname,
// Spitzname, kurze AL-ID) lag bis 1253 je Gerät im lokalen Speicher. Solange die
// Suche eine Zeile je Gerät lieferte, fiel das kaum auf. Seit sie je Konto nur noch
// EINE Zeile ausliefert, entscheidet allein das kanonische Gerät, was sichtbar ist —
// und welches das ist, sagt dem Menschen niemand. Ein Feld, das jemand hier
// abschaltet, konnte über sein anderes Gerät weiter sichtbar bleiben: ein
// Versprechen ohne Deckung (S7).
//
// Was hier abgesichert wird — alles davon bricht STILL, man sieht es keiner Datei
// an und auf dem eigenen Gerät sieht alles richtig aus:
//   1. `saveDiscoverableFields` feuert das Änderungs-Ereignis. Das ist der EINZIGE
//      Auslöser für beides: den Abgleich zu den eigenen Geräten und das Nachziehen
//      des Schalters auf der Einstellungs-Seite. Fällt es weg, ist der ganze
//      kontoweite Abgleich totes Gerüst — und nichts meldet sich.
//   2. Erst-Zusammenführung: die schützendere Einstellung gewinnt feldweise. Wer
//      ein Feld auf einem Gerät abgeschaltet hat, meinte es.
//   3. Der Sonderfall, den 2. selbst erzeugt: bliebe feldweise NICHTS an (auf A nur
//      die AL-ID, auf B nur der Spitzname), darf das nicht das Ergebnis sein —
//      `loadDiscoverableFields` machte daraus beim nächsten Lesen wieder „alles an",
//      also das genaue Gegenteil von schützend. Beide Geräte müssen dabei DASSELBE
//      ausrechnen, sonst schieben sie ihre Stände ewig hin und her.
//   4. Nach dem ersten Abgleich zählt der Fern-Wert wie jede Einstellung (LWW) —
//      auch wenn er ein Feld wieder EINschaltet. Ohne das ließe sich eine einmal
//      abgeschaltete Freigabe kontoweit nie wieder lockern.
//   5. Ein Fern-Wert, der kein Feld anlässt, wird liegen gelassen statt normalisiert.
//      Durch `loadDiscoverableFields` gedreht würde daraus „alles an" — ein leerer
//      Wert schaltete also ALLES ein. Fail-open genau an der Datenschutz-Stelle.
//
// Gegenproben am Code gemessen (jede einzeln gesetzt, als im Baum gelandet
// geprüft und wieder zurückgedreht → wieder grün):
//   * Ereignis aus `saveDiscoverableFields` entfernt          → 1 rot
//   * `a[k] && b[k]` → `a[k] || b[k]` (Erst-Zusammenführung)   → 4 rot
//   * Gleichstands-Regel → „immer der Fern-Wert"               → 1 rot
//   * Erst-Zusammenführung IMMER statt nur beim ersten Mal     → 1 rot
//   * leerer Fern-Wert durch `loadDiscoverableFields` gedreht  → 2 rot
// Gegen den heilen Stand 5 von 5 Läufen grün (~2,7 s).
// Punkt 5 hat dabei einen echten Fehler gefunden, der vorher drin stand: ein
// Fern-Wert mit Unsinn statt Ja/Nein fiel auf die Voreinstellung zurück und
// schaltete damit ALLE Felder ein. Jetzt behält ein Feld, zu dem der Fern-Wert
// nichts sagt, den lokalen Stand.
//
// Rein rechnerisch, kein Browser, kein Netz (~1 s).
// Läuft als:  npx tsx tests/discoverable-fields-account-wide.smoke.mjs

// ── localStorage-Ersatz + Ereignis-Bus (vor dem Import setzen) ───────────────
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
globalThis.Event = globalThis.Event ?? class { constructor(t) { this.type = t; } };
globalThis.CustomEvent = globalThis.CustomEvent ?? class { constructor(t) { this.type = t; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Echter kleiner Ereignis-Bus statt eines Blindgängers — Punkt 1 misst genau ihn.
const listeners = new Map();
globalThis.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
};
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = (ev) => {
  for (const fn of listeners.get(ev?.type) ?? []) { try { fn(ev); } catch { /* egal */ } }
  return true;
};

// Kein Netz in diesem Test: `republishDirectoryIfDiscoverable` läuft nur, wenn
// dieses Gerät im Verzeichnis steht — das schalten wir hier gar nicht erst an.
globalThis.fetch = async () => ({ ok: false, status: 599, json: async () => ({}) });

const {
  DISCOVERABLE_FIELDS_CHANGED_EVENT,
  DISCOVERABLE_FIELDS_KEY,
  DISCOVERABLE_FIELDS_SYNC_AT_KEY,
  internalApplyDiscoverableFields,
  loadDiscoverableFields,
  mergeDiscoverableFields,
  saveDiscoverableFields,
} = await import("../src/app/lib/directory.ts");

let failed = false;
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) { failed = true; console.error(`  ✗ ${label}\n      erwartet ${e}\n      bekommen ${a}`); return; }
  console.log(`  ✓ ${label}`);
}
function assert(cond, label) {
  if (!cond) { failed = true; console.error(`  ✗ ${label}`); return; }
  console.log(`  ✓ ${label}`);
}

/** Ein Feld-Set kurz schreiben: `alId,nickname` heißt „nur diese beiden an". */
function set(...on) {
  return {
    alId: on.includes("alId"),
    firstName: on.includes("firstName"),
    lastName: on.includes("lastName"),
    nickname: on.includes("nickname"),
  };
}
/** Frischer Geräte-Zustand: lokales Feld-Set, noch nie abgeglichen. */
function frischesGeraet(lokal) {
  store.clear();
  store.set(DISCOVERABLE_FIELDS_KEY, JSON.stringify(lokal));
}

console.log("── 1. das Änderungs-Ereignis (der einzige Auslöser) ──");
{
  store.clear();
  let gefeuert = 0;
  const hoerer = () => { gefeuert++; };
  globalThis.addEventListener(DISCOVERABLE_FIELDS_CHANGED_EVENT, hoerer);
  saveDiscoverableFields(set("alId", "firstName"));
  globalThis.removeEventListener(DISCOVERABLE_FIELDS_CHANGED_EVENT, hoerer);
  assertEq(gefeuert, 1, "Speichern meldet die Änderung — sonst erfährt weder das andere Gerät noch der Schalter davon");
  assertEq(loadDiscoverableFields(), set("alId", "firstName"), "…und der Wert steht auch wirklich im Speicher");
}

console.log("\n── 2. Erst-Zusammenführung: das Abgeschaltete gewinnt ──");
{
  // Auf diesem Gerät ist der Spitzname aus, auf dem anderen der Nachname.
  frischesGeraet(set("alId", "firstName", "lastName"));
  internalApplyDiscoverableFields(set("alId", "firstName", "nickname"));
  assertEq(loadDiscoverableFields(), set("alId", "firstName"),
    "beide Abschaltungen überleben — nicht die zuletzt gesprochene");

  // Gegenrichtung: das andere Gerät kommt zum selben Ergebnis.
  frischesGeraet(set("alId", "firstName", "nickname"));
  internalApplyDiscoverableFields(set("alId", "firstName", "lastName"));
  assertEq(loadDiscoverableFields(), set("alId", "firstName"),
    "…und das andere Gerät rechnet dasselbe aus");
}

console.log("\n── 3. wenn feldweise nichts übrig bliebe ──");
{
  const a = set("alId"), b = set("nickname");
  const ab = mergeDiscoverableFields(a, b);
  const ba = mergeDiscoverableFields(b, a);
  assert(Object.values(ab).some(Boolean), "es bleibt ein Feld an — sonst läse `loadDiscoverableFields` gleich wieder ALLES an");
  assertEq(ab, ba, "beide Geräte kommen auf denselben Stand (sonst tauschen sie ewig)");
  assert(Object.values(ab).filter(Boolean).length === 1, "und zwar auf den engeren der beiden Stände");

  // Das Ergebnis muss den Weg durch den Speicher heil überstehen.
  frischesGeraet(a);
  internalApplyDiscoverableFields(b);
  assertEq(loadDiscoverableFields(), ab, "…und es kommt genau so wieder heraus, wie es hineinging");
}

console.log("\n── 4. nach dem ersten Abgleich zählt der Fern-Wert ──");
{
  frischesGeraet(set("alId"));
  store.set(DISCOVERABLE_FIELDS_SYNC_AT_KEY, "2026-08-20T10:00:00.000Z");  // schon einmal abgeglichen
  internalApplyDiscoverableFields(set("alId", "nickname"));
  assertEq(loadDiscoverableFields(), set("alId", "nickname"),
    "ein wieder EINgeschaltetes Feld kommt an — sonst ließe sich nie wieder lockern");

  // Und die Erst-Zusammenführung greift wirklich nur beim ersten Mal.
  frischesGeraet(set("alId"));
  internalApplyDiscoverableFields(set("alId", "nickname"));
  assertEq(loadDiscoverableFields(), set("alId"), "ohne Stempel dagegen wird zusammengeführt, nicht überschrieben");
}

console.log("\n── 5. ein Fern-Wert ohne jedes Feld wird liegen gelassen ──");
{
  frischesGeraet(set("alId", "nickname"));
  store.set(DISCOVERABLE_FIELDS_SYNC_AT_KEY, "2026-08-20T10:00:00.000Z");
  internalApplyDiscoverableFields(set());
  assertEq(loadDiscoverableFields(), set("alId", "nickname"),
    "alles-aus wird nicht übernommen (durch `loadDiscoverableFields` gedreht hieße es: alles AN)");
  internalApplyDiscoverableFields(null);
  internalApplyDiscoverableFields("kaputt");
  internalApplyDiscoverableFields({ alId: "ja", firstName: 1 });
  assertEq(loadDiscoverableFields(), set("alId", "nickname"), "…ebenso Unsinn statt eines Feld-Sets");
}

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nAlle Prüfungen grün.");
process.exit(failed ? 1 : 0);
