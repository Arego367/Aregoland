// Smoke-Test für die Dauer-Vorschläge (src/app/lib/duration-presets.ts).
//
// Warum es diesen Test gibt: Die Liste wird seit der Trennung von WÄHLEN und
// VERWALTEN (`0 App Module.md` 0.1.32) an ZWEI Stellen benutzt — der Termin-
// Editor liest sie, die Kalender-Einstellungen pflegen sie. Genau da geht es
// leise kaputt: legt die eine Seite etwas an, das die andere nicht sieht (oder
// löscht sie einen eingebauten Vorschlag weg), merkt das niemand beim Klicken.
//
// Abgesichert (reine Kern-Logik, ohne Browser):
//   • loadDurationPresets: eingebaute + eigene, aufsteigend, ohne Dopplungen
//   • addDurationPreset: legt an; ignoriert Dopplungen, Eingebaute und Unsinn
//   • removeDurationPreset: entfernt Eigene; Eingebaute bleiben stehen (sie
//     liegen nicht im Speicher — der Test nagelt genau diese Trennung fest)
//   • kaputter Speicher-Inhalt wirft nicht, sondern liefert die Eingebauten
//   • formatDurationMinutes: Minuten / Stunden / gemischt / null Minuten
//
// Läuft als:  npx tsx tests/duration-presets.smoke.mjs

import assert from "node:assert";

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

const {
  BUILTIN_DURATION_MINUTES,
  addDurationPreset,
  formatDurationMinutes,
  isValidDurationMinutes,
  loadDurationPresets,
  loadUserDurationPresets,
  removeDurationPreset,
} = await import("../src/app/lib/duration-presets.ts");

const KEY = "aregoland_calendar_duration_presets";
const reset = () => store.clear();

// ── Grundzustand ───────────────────────────────────────────────────────────
reset();
assert.deepStrictEqual(
  loadDurationPresets(),
  [...BUILTIN_DURATION_MINUTES].sort((a, b) => a - b),
  "ohne eigene Vorschläge stehen genau die eingebauten da",
);
assert.deepStrictEqual(loadUserDurationPresets(), [], "frisch: keine eigenen");

// ── Anlegen ────────────────────────────────────────────────────────────────
addDurationPreset(90);
addDurationPreset(20);
assert.deepStrictEqual(loadUserDurationPresets(), [20, 90], "eigene kommen aufsteigend zurück");
assert.deepStrictEqual(
  loadDurationPresets(),
  [15, 20, 30, 45, 60, 90, 120],
  "eingebaute und eigene stehen gemeinsam in einer Reihe",
);

// Dopplungen und Eingebaute legen nichts Neues an — sonst stünde ein Wert
// zweimal in der Auswahl und wäre einmal löschbar, einmal nicht.
addDurationPreset(90);
addDurationPreset(30);
assert.deepStrictEqual(loadUserDurationPresets(), [20, 90], "keine Dopplung, kein Eingebauter als Eigener");

// Unsinn wird still übergangen (das Feld begrenzt schon, die Schicht darf sich
// darauf aber nicht verlassen).
for (const bad of [0, -5, 1441, 1.5 * 10 ** 400, NaN, Infinity, "60", null, undefined]) {
  addDurationPreset(bad);
}
assert.deepStrictEqual(loadUserDurationPresets(), [20, 90], "ungültige Werte landen nicht im Speicher");

// ── Löschen ────────────────────────────────────────────────────────────────
removeDurationPreset(20);
assert.deepStrictEqual(loadUserDurationPresets(), [90], "eigener Vorschlag ist weg");

// Eingebaute überstehen jeden Löschversuch, weil sie gar nicht im Speicher
// liegen. Der Test klagt diese Trennung ein: wanderten sie je mit hinein,
// könnte sich der Nutzer die Auswahl leerräumen und käme nicht mehr an die
// Standard-Dauern.
for (const builtin of BUILTIN_DURATION_MINUTES) removeDurationPreset(builtin);
assert.deepStrictEqual(
  loadDurationPresets(),
  [15, 30, 45, 60, 90, 120],
  "eingebaute Vorschläge stehen nach dem Löschversuch unverändert da",
);

// ── Kaputter Speicher ──────────────────────────────────────────────────────
reset();
store.set(KEY, "{kein json");
assert.deepStrictEqual(loadUserDurationPresets(), [], "kaputtes JSON wirft nicht");
reset();
store.set(KEY, JSON.stringify({ nicht: "array" }));
assert.deepStrictEqual(loadUserDurationPresets(), [], "falscher Typ wirft nicht");
reset();
store.set(KEY, JSON.stringify([30, "60", null, 9999, 45]));
assert.deepStrictEqual(loadUserDurationPresets(), [30, 45], "nur gültige Zahlen überleben das Lesen");

// ── Gültigkeits-Prüfung ────────────────────────────────────────────────────
assert.ok(isValidDurationMinutes(1) && isValidDurationMinutes(1440), "Grenzen sind gültig");
assert.ok(!isValidDurationMinutes(0) && !isValidDurationMinutes(1441), "außerhalb der Grenzen ungültig");

// ── Beschriftung ───────────────────────────────────────────────────────────
assert.strictEqual(formatDurationMinutes(30, "Std", "Min"), "30 Min");
assert.strictEqual(formatDurationMinutes(60, "Std", "Min"), "1 Std");
assert.strictEqual(formatDurationMinutes(90, "Std", "Min"), "1 Std 30 Min");
assert.strictEqual(formatDurationMinutes(120, "Std", "Min"), "2 Std");
// Volle Stunden lassen die Minuten weg, aber 0 Minuten allein muss „0 Min"
// heißen — sonst stünde in der Auswahl ein leerer Eintrag.
assert.strictEqual(formatDurationMinutes(0, "Std", "Min"), "0 Min");

console.log("✓ duration-presets: Anlegen, Löschen, Lesen und Beschriftung stimmen");
