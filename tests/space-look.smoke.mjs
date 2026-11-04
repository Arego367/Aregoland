// Haus-Look — das Aussehen, das ein Haus seinen Mitgliedern mitgibt
// (0 App Module.md 0.1.54, 6 Spaces Module.md 6.86).
//
// Warum es diesen Test gibt: Der Look reist im Haus-Sync, und dessen Sender ist
// JEDES Mitglied. Beim Anwenden wird der Wert zu einer Zahl in einer
// CSS-Variablen — kommt dort etwas Fremdes an, faerbt sich nicht nur etwas
// falsch, sondern die Farb-Formeln fallen aus (`oklch(… undefined)` faerbt gar
// nichts mehr). Besonders "__proto__"/"constructor": eine Positiv-Liste, die
// mit TABELLE[wert] nachschlaegt, liefert dort ein Objekt bzw. eine Funktion
// zurueck, und weder ?? noch || fangen das ab.
//
// Zweitens haelt der Test die GRENZE fest: genau zwei Hebel. Waechst der Look
// still um Schrift, Rundung, Dichte oder Hell/Dunkel, koennte ein Haus die
// Barrierefreiheits-Einstellungen seiner Mitglieder umstellen (R5) — die
// Legasthenie-Schrift, die grosse Schrift, der Hell-Modus gehoeren dem
// Menschen, nicht seinem Haus.
//
// Abgesichert (ohne Browser):
//   • sanitizeSpaceLook nimmt nur bekannte Ton-/Toenungs-Namen
//   • Prototyp-Namen liefern kein Objekt und keine Funktion
//   • ein halber Look (nur Akzent oder nur Hintergrund) faellt ganz weg
//   • Fremdfelder (font, roundness, dark …) reisen nicht mit
//   • sanitizeAppearance behaelt eine Appearance, die NUR aus dem Look besteht
//   • buildSyncPayload traegt den Look mit, ohne Wahl reist nichts
//   • der lokale Abschalter des Mitglieds reist NICHT mit
//
// Gegenprobe (haendisch): in sanitizeSpaceLook das `.find` durch
// `ACCENT_HUE[l.accent] ? l.accent : undefined` ersetzen -> der Prototyp-Fall
// wird rot. Die Feld-Liste in SpaceLook um `font` erweitern und im Sanitizer
// durchreichen -> der Fremdfeld-Fall wird rot.
//
// Laeuft als:  npx tsx tests/space-look.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {}, classList: { toggle() {} } }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };

const { sanitizeSpaceLook, isSpaceLookOff, setSpaceLookOff, SPACE_LOOK_OFF_KEY } =
  await import("../src/app/lib/space-look.ts");
const { ACCENT_CHOICES, TINT_CHOICES } = await import("../src/app/lib/theme.ts");
const { sanitizeAppearance, buildSyncPayload, saveAppearance, loadSpaceLook } =
  await import("../src/app/lib/spaces-domain.ts");

const ok = (m) => console.log("✓ " + m);

// ── 1. Die zwei Wahlmengen ──────────────────────────────────────────────────
assert.deepEqual([...ACCENT_CHOICES].sort(), ["amber", "blue", "cyan", "green", "indigo", "pink", "teal", "violet"]);
assert.deepEqual([...TINT_CHOICES].sort(), ["blue", "green", "neutral", "violet", "warm"]);
ok("acht Akzent-Toene, fuenf Hintergrund-Toenungen — dieselben wie im Erscheinungsbild");

for (const accent of ACCENT_CHOICES) {
  for (const background of TINT_CHOICES) {
    assert.deepEqual(sanitizeSpaceLook({ accent, background }), { accent, background });
  }
}
ok("jede erlaubte Paarung kommt durch");

// ── 2. Die Haertung ─────────────────────────────────────────────────────────
for (const junk of [undefined, null, "", 0, 1, true, "blue", [], () => {}, { accent: "blue" }, { background: "warm" }, {}]) {
  assert.equal(sanitizeSpaceLook(junk), undefined, `unerwartet angenommen: ${JSON.stringify(junk)}`);
}
ok("ein halber oder gar kein Look faellt ganz weg");

for (const bad of ["rot", "BLUE", "blue ", "#00f", "bg-blue-500", "gradient"]) {
  assert.equal(sanitizeSpaceLook({ accent: bad, background: "neutral" }), undefined, `Akzent angenommen: ${bad}`);
  assert.equal(sanitizeSpaceLook({ accent: "blue", background: bad }), undefined, `Hintergrund angenommen: ${bad}`);
}
ok("erfundene Farbnamen kommen nicht durch (auch nicht mit Grossschreibung oder Leerzeichen)");

for (const proto of ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]) {
  const a = sanitizeSpaceLook({ accent: proto, background: "neutral" });
  const b = sanitizeSpaceLook({ accent: "blue", background: proto });
  assert.equal(a, undefined, `Akzent ${proto} lieferte ${String(a)}`);
  assert.equal(b, undefined, `Hintergrund ${proto} lieferte ${String(b)}`);
}
ok("Prototyp-Namen liefern kein Objekt und keine Funktion (Positiv-Listen-Falle)");

// Ein Objekt, das sich als Farbe AUSGIBT, ist keine Farbe.
assert.equal(sanitizeSpaceLook({ accent: { toString: () => "blue" }, background: "neutral" }), undefined);
ok("ein Objekt mit passendem toString bringt nichts durch");

// ── 3. Genau zwei Hebel ─────────────────────────────────────────────────────
const fremd = sanitizeSpaceLook({
  accent: "violet", background: "warm",
  // Alles hier gehoert dem NUTZER und darf ein Haus nichts angehen (R5).
  font: "dyslexic", fontSize: "small", roundness: "square", density: "compact",
  dark: false, reduceMotion: true, textTint: "blue", iconVivid: "vivid",
});
assert.deepEqual(fremd, { accent: "violet", background: "warm" });
assert.deepEqual(Object.keys(fremd), ["accent", "background"]);
ok("Schrift, Groesse, Rundung, Dichte, Hell/Dunkel und Bewegung reisen NICHT mit");

// ── 3b. Die freie Grundfarbe (4319) ────────────────────────────────────────
assert.deepEqual(
  sanitizeSpaceLook({ accent: "pink", background: "neutral", accentColor: "#e8590c" }),
  { accent: "pink", background: "neutral", accentColor: "#E8590C" },
);
for (const bad of ["e8590c", "#e8590", "url(evil)", "#e8590c;", 16711680, null, ["#e8590c"]]) {
  assert.deepEqual(sanitizeSpaceLook({ accent: "pink", background: "neutral", accentColor: bad }), { accent: "pink", background: "neutral" }, `freie Farbe angenommen: ${bad}`);
}
ok("die freie Grundfarbe reist nur als #RRGGBB, der Ton daneben traegt den Look");

// ── 4. Der Weg ans andere Geraet ────────────────────────────────────────────
// 1274 (Schritt J): Der Sync-Payload wird pro EMPFAENGER gebaut, und an ein
// Nicht-Mitglied eines nicht gelisteten Hauses geht seither gar nichts mehr
// (`null`). Der Look reist zu MITGLIEDERN — also fragt dieser Test hier auch als
// Mitglied, statt ohne Empfaenger.
const MITGLIED = "mitglied@aregoland";
const space = { id: "sp-look", name: "Testhaus", template: "family", color: "teal", visibility: "private",
  members: [{ deviceId: MITGLIED, displayName: "Mitglied", role: "guest", joinedAt: "2026-01-01T00:00:00.000Z" }] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));

assert.equal(loadSpaceLook(space.id), undefined);
assert.equal(buildSyncPayload(space, MITGLIED).appearance, undefined);
ok("ein Haus ohne gesetzten Look aendert nichts und schickt nichts");

saveAppearance(space.id, { look: { accent: "pink", background: "green" } });
assert.deepEqual(loadSpaceLook(space.id), { accent: "pink", background: "green" });
const wire = buildSyncPayload(space, MITGLIED).appearance;
assert.deepEqual(wire?.look, { accent: "pink", background: "green" });
ok("der Look reist im Sync mit, auch ohne Icon, Banner und Schriftfarbe");

assert.deepEqual(sanitizeAppearance(wire)?.look, { accent: "pink", background: "green" });
ok("Sender und Empfaenger sind sich einig");

// Eine Appearance NUR aus dem Look muss die Pruefung ueberleben — sonst kaeme
// der Look eines Hauses ohne Icon/Banner/Schriftfarbe bei niemandem an (genau
// der Fehler, den die Schriftfarbe schon einmal hatte).
assert.ok(sanitizeAppearance({ look: { accent: "amber", background: "violet" } }));
assert.equal(sanitizeAppearance({ look: { accent: "amber" } }), undefined);
ok("eine Appearance nur aus dem Look bleibt erhalten, eine halbe faellt ganz weg");

const gemischt = sanitizeAppearance({ banner: { type: "color", value: "blue" }, look: { accent: "rot", background: "neutral" } });
assert.deepEqual(gemischt, { banner: { type: "color", value: "blue" } });
ok("der unbrauchbare Teil faellt weg, der brauchbare bleibt");

// ── 5. Der Abschalter des Mitglieds bleibt zu Hause ─────────────────────────
assert.equal(isSpaceLookOff(space.id), false);
setSpaceLookOff(space.id, true);
assert.equal(isSpaceLookOff(space.id), true);
assert.equal(buildSyncPayload(space, MITGLIED).appearance?.look?.accent, "pink");
assert.ok(!JSON.stringify(buildSyncPayload(space, MITGLIED)).includes(SPACE_LOOK_OFF_KEY));
assert.ok(!JSON.stringify(buildSyncPayload(space, MITGLIED)).includes("lookOff"));
ok("„ich will mein eigenes\" bleibt lokal — das Haus erfaehrt nichts davon");

setSpaceLookOff(space.id, false);
assert.equal(isSpaceLookOff(space.id), false);
assert.equal(localStorage.getItem(SPACE_LOOK_OFF_KEY), "{}");
ok("ausgeschaltet raeumt den Eintrag weg statt ihn auf false zu legen");

// Der Abschalter haengt am EINZELNEN Haus: Haus A darf gefallen, Haus B nicht.
setSpaceLookOff("sp-a", true);
assert.equal(isSpaceLookOff("sp-a"), true);
assert.equal(isSpaceLookOff("sp-b"), false);
ok("der Abschalter gilt je Haus, nicht global");

console.log("\nspace-look.smoke: alles gruen");
