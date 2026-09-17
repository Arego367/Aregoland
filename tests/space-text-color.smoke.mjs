// Schriftfarbe eines Hauses auf seiner eigenen Farb-Flaeche (0 App Module.md 0.1.42).
//
// Warum es diesen Test gibt: Die Haus-Farbe ist eine voll-deckende Flaeche, die
// der NUTZER waehlt — also gehoert die Aufschrift-Farbe mit zu dieser Wahl, und
// wir bessern nichts automatisch nach. Zwei Dinge koennen daran leise brechen:
//
//  1. Der Wert reist im Haus-Sync, und dessen Sender ist JEDES Mitglied. Ein
//     erfundener Wert wuerde ungeprueft als Klassen-Name in die Oberflaeche
//     wandern. Besonders "__proto__"/"constructor": eine Positiv-Liste, die mit
//     TABELLE[wert] nachschlaegt, liefert dort ein Objekt bzw. eine Funktion
//     zurueck, und weder ?? noch || fangen das ab (React stuerzt ab).
//  2. "Nichts gewaehlt" muss ein eigener Zustand bleiben. Faellt er still auf
//     "hell", faerben sich Haus-Kachel und Haus-Kopf bei JEDEM Haus um, das die
//     Einstellung nie angefasst hat — die fuenf Flaechen tragen ohne Wahl naemlich
//     nicht dasselbe (Kachel/Kopf die Text-Rolle, die kleinen Kacheln Weiss).
//
// Abgesichert (ohne Browser):
//   • toSpaceTextColor nimmt genau "light"/"dark", alles andere = nichts gewaehlt
//   • Prototyp-Namen liefern KEIN Objekt/keine Funktion
//   • spaceTextClass/-MutedClass geben feste Werte, keine Theme-Rolle
//   • sanitizeAppearance laesst nur die zwei Woerter durch — und behaelt eine
//     Appearance, die NUR aus der Schriftfarbe besteht (sonst kaeme die Wahl
//     eines Hauses ohne Icon/Banner beim Empfaenger nie an)
//   • buildSyncPayload traegt die Wahl mit
//
// Gegenprobe (haendisch): in toSpaceTextColor die zwei Vergleiche durch
// `return TABLE[raw]` ersetzen -> der Prototyp-Fall wird rot.
//
// Laeuft als:  npx tsx tests/space-text-color.smoke.mjs

import assert from "node:assert";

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };

const { toSpaceTextColor, spaceTextClass, spaceTextMutedClass } =
  await import("../src/app/lib/space-text-color.ts");
const { sanitizeAppearance, buildSyncPayload, saveAppearance, loadSpaceTextColor } =
  await import("../src/app/lib/spaces-domain.ts");

const ok = (m) => console.log("✓ " + m);

// ── 1. Der Umrechner ────────────────────────────────────────────────────────
assert.equal(toSpaceTextColor("light"), "light");
assert.equal(toSpaceTextColor("dark"), "dark");
ok("die zwei bekannten Woerter kommen durch");

for (const junk of [undefined, null, "", "hell", "LIGHT", "text-white", "#fff", 1, true, {}, [], "light "]) {
  assert.equal(toSpaceTextColor(junk), undefined, `unerwartet angenommen: ${JSON.stringify(junk)}`);
}
ok("alles andere zaehlt als nichts gewaehlt (auch Grossschreibung und Leerzeichen)");

for (const proto of ["__proto__", "constructor", "prototype", "toString", "valueOf"]) {
  const got = toSpaceTextColor(proto);
  assert.equal(got, undefined, `${proto} lieferte ${String(got)}`);
  assert.equal(spaceTextClass(proto), undefined);
  assert.equal(spaceTextMutedClass(proto), undefined);
}
ok("Prototyp-Namen liefern kein Objekt und keine Funktion (Positiv-Listen-Falle)");

// ── 2. Die Klassen ──────────────────────────────────────────────────────────
assert.equal(spaceTextClass("light"), "text-white");
assert.equal(spaceTextClass("dark"), "text-black");
// Die zweite Zeile ist NICHT gedaempft — auf dieser Flaeche geht das nicht.
// Der Solid-Ton ist ein fester Mittelton (L 0.53); weiss haelt darauf im
// engsten Fall 4,62 : 1, also 0,12 ueber der Grenze. Jede Deckkraft unter
// 100 % reisst WCAG-AA — gemessen ergab `text-white/80` auf blau 4,02 : 1
// (1172h). Die zweite Zeile hebt sich ueber den Schriftgrad ab, nicht ueber
// Deckkraft.
assert.equal(spaceTextMutedClass("light"), "text-white");
assert.equal(spaceTextMutedClass("dark"), "text-black");
ok("die Klassen sind fest — und die zweite Zeile ist nicht gedaempft");

for (const cls of [spaceTextClass("light"), spaceTextClass("dark"), spaceTextMutedClass("light"), spaceTextMutedClass("dark")]) {
  // Eine Theme-Rolle (text-fg, text-fg-muted, text-accent …) verspricht
  // Mitwandern mit Hell/Dunkel. Der Grund darunter ist aber ein FESTER
  // Mittelton — die Aufschrift darf also gerade nicht mitkippen.
  assert.ok(!/^text-(fg|accent|danger|warning|icon-)/.test(cls), `Theme-Rolle als Aufschrift: ${cls}`);
}
ok("keine Theme-Rolle — die Aufschrift kippt nicht mit dem Erscheinungsbild");

assert.equal(spaceTextClass(undefined), undefined);
assert.equal(spaceTextMutedClass(undefined), undefined);
ok("ohne Wahl gibt es keine Klasse (der Aufrufer behaelt seine eigene)");

// ── 3. Die Sync-Haertung ────────────────────────────────────────────────────
assert.equal(sanitizeAppearance({ textColor: "dark" })?.textColor, "dark");
ok("eine Appearance NUR aus der Schriftfarbe ueberlebt die Pruefung");

assert.equal(sanitizeAppearance({ textColor: "rot" }), undefined);
assert.equal(sanitizeAppearance({ textColor: "__proto__" }), undefined);
assert.equal(sanitizeAppearance({ textColor: { toString: () => "light" } }), undefined);
ok("ein erfundener Wert bringt nichts durch — auch nicht als Objekt");

const mixed = sanitizeAppearance({ banner: { type: "color", value: "blue" }, textColor: "abc" });
assert.deepEqual(mixed, { banner: { type: "color", value: "blue" } });
ok("der unbrauchbare Teil faellt weg, der brauchbare bleibt");

// ── 4. Der Weg ans andere Geraet ────────────────────────────────────────────
// 1274 (Schritt J): Der Payload wird pro EMPFAENGER gebaut; an ein
// Nicht-Mitglied eines nicht gelisteten Hauses geht seither nichts mehr
// (`null`). Die Schriftfarbe reist zu MITGLIEDERN — also hier als Mitglied
// fragen statt ohne Empfaenger.
const MITGLIED = "mitglied@aregoland";
const space = { id: "sp-ink", name: "Testhaus", template: "family", color: "teal", visibility: "private",
  members: [{ deviceId: MITGLIED, displayName: "Mitglied", role: "guest", joinedAt: "2026-01-01T00:00:00.000Z" }] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));

assert.equal(loadSpaceTextColor(space.id), undefined);
assert.equal(buildSyncPayload(space, MITGLIED).appearance, undefined);
ok("ohne Wahl reist nichts mit (Bestand bleibt unveraendert)");

saveAppearance(space.id, { textColor: "dark" });
assert.equal(loadSpaceTextColor(space.id), "dark");
assert.equal(buildSyncPayload(space, MITGLIED).appearance?.textColor, "dark");
ok("die Wahl reist im Sync mit, auch ohne Icon und ohne Banner");

// Und der Empfaenger nimmt genau das an, was der Sender geschickt hat.
assert.equal(sanitizeAppearance(buildSyncPayload(space, MITGLIED).appearance)?.textColor, "dark");
ok("Sender und Empfaenger sind sich einig");

console.log("\nspace-text-color.smoke: alles gruen");
