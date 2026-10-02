// Hell oder Dunkel — die App folgt dem Gerät (0 App Module.md 0.1.92).
//
// Warum es diesen Test gibt: „Wie das Gerät" muss ein WERT sein, kein „nichts
// gespeichert". saveTheme schreibt aregoland_dark_mode bei JEDER Änderung im
// Erscheinungsbild mit — wer nur die Schrift vergrößert, darf dabei nicht
// unbemerkt auf dem Wert dieses Augenblicks einfrieren (P16).
//
// Abgesichert (ohne Browser):
//   • ohne gespeicherten Wert steht die App auf „system"
//   • eine andere Änderung (Schriftgröße) lässt „system" stehen
//   • die alten Werte: "false" bleibt hell, "true" wird „Wie das Gerät"
//   • „system" folgt dem Gerät, auch wenn es umgestellt wird, solange die App offen ist
//   • hell/dunkel folgen dem Gerät NICHT
//   • public/boot-theme.js liest denselben Schlüssel mit derselben Regel
//   • Teilen-Code: alte Codes lesen sich unverändert, „system" kommt hin und zurück
//   • alte gesicherte Themes (`dark: boolean`) werden hell bzw. dunkel
//   • Icon-Lebendigkeit endet bei 0,14 (2194b): ein gespeichertes, gesichertes
//     oder geteiltes „Kräftig" (vivid) landet auf „standard", --icon-c nie > 0,14
//
// Gegenprobe (händisch): in readThemeMode `if (raw === "dark")` durch
// `if (raw !== "light")` ersetzen -> der Fall „ohne Wert" wird rot.
//
// Läuft als:  npx tsx tests/theme-mode.smoke.mjs

import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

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
const classes = new Set();
const cssVars = new Map();
const htmlStyle = { setProperty: (k, v) => cssVars.set(k, v), background: "" };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = {
  addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; },
  documentElement: { style: htmlStyle, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
  body: {},
};
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class Event { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };

// Das Gerät: hell oder dunkel, umstellbar wie ein echtes.
let deviceLight = false;
const listeners = [];
globalThis.matchMedia = (q) => ({
  get matches() { return q === "(prefers-color-scheme: light)" ? deviceLight : false; },
  addEventListener: (_t, fn) => listeners.push(fn),
  removeEventListener() {},
});
function switchDevice(light) { deviceLight = light; listeners.forEach((fn) => fn()); }

const {
  DARK_MODE_KEY, THEME_KEY, THEME_PROFILES_KEY, DEFAULT_THEME, readThemeMode, loadTheme, saveTheme, applyTheme,
  encodeThemeShare, decodeThemeShare, loadThemeProfiles, themeShareSummary,
} = await import("../src/app/lib/theme.ts");

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); } catch (e) { failed++; console.error(`  FAIL ${name}\n       ${e.message}`); }
}

check("ohne gespeicherten Wert: Wie das Gerät", () => {
  store.clear();
  assert.strictEqual(DEFAULT_THEME.mode, "system");
  assert.strictEqual(loadTheme().mode, "system");
});

check("die Schrift vergrößern lässt „Wie das Gerät“ stehen", () => {
  store.clear();
  saveTheme({ ...loadTheme(), fontSize: "large" });
  assert.strictEqual(store.get(DARK_MODE_KEY), "system");
  const back = loadTheme();
  assert.strictEqual(back.mode, "system");
  assert.strictEqual(back.fontSize, "large");
});

check("die drei Werte kommen so zurück, wie sie gespeichert wurden", () => {
  for (const mode of ["system", "light", "dark"]) {
    store.clear();
    saveTheme({ ...DEFAULT_THEME, mode });
    assert.strictEqual(loadTheme().mode, mode);
  }
});

check("alte Werte: \"false\" bleibt hell, \"true\" wird Wie das Gerät", () => {
  assert.strictEqual(readThemeMode("false"), "light");
  assert.strictEqual(readThemeMode("true"), "system");
  assert.strictEqual(readThemeMode(null), "system");
  assert.strictEqual(readThemeMode("Unsinn"), "system");
});

check("ein altes `dark` im Rest-Schlüssel überstimmt den Wert nicht", () => {
  store.clear();
  store.set(DARK_MODE_KEY, "light");
  store.set(THEME_KEY, JSON.stringify({ dark: true, mode: "dark", fontSize: "small" }));
  const cfg = loadTheme();
  assert.strictEqual(cfg.mode, "light");
  assert.strictEqual("dark" in cfg, false);
});

check("Wie das Gerät folgt dem Gerät, auch beim Umstellen", () => {
  deviceLight = true;
  applyTheme({ ...DEFAULT_THEME, mode: "system" });
  assert.ok(classes.has("light") && !classes.has("dark"));
  switchDevice(false);
  assert.ok(classes.has("dark") && !classes.has("light"));
  switchDevice(true);
  assert.ok(classes.has("light"));
});

check("hell und dunkel folgen dem Gerät nicht", () => {
  deviceLight = true;
  applyTheme({ ...DEFAULT_THEME, mode: "dark" });
  assert.ok(classes.has("dark"));
  switchDevice(true);
  switchDevice(true);
  assert.ok(classes.has("dark"), "dunkel bleibt dunkel");
  deviceLight = false;
  applyTheme({ ...DEFAULT_THEME, mode: "light" });
  switchDevice(false);
  assert.ok(classes.has("light"), "hell bleibt hell");
});

check("ein einziger Geräte-Lauscher, egal wie oft angewendet wird", () => {
  for (let i = 0; i < 5; i++) applyTheme({ ...DEFAULT_THEME, mode: "system" });
  assert.strictEqual(listeners.length, 1);
});

check("boot-theme.js liest denselben Schlüssel mit derselben Regel", () => {
  const src = readFileSync(new URL("../public/boot-theme.js", import.meta.url), "utf8");
  const cases = [
    [null, false, true], [null, true, false],
    ["system", true, false], ["system", false, true],
    ["true", true, false], ["true", false, true],
    ["false", false, false], ["light", false, false],
    ["dark", true, true],
  ];
  for (const [raw, light, wantDark] of cases) {
    const cls = new Set();
    const ctx = {
      localStorage: { getItem: () => raw },
      window: { matchMedia: () => ({ matches: light }) },
      document: { documentElement: { classList: { add: (c) => cls.add(c) }, style: { setProperty() {} } } },
    };
    vm.runInNewContext(src, ctx);
    assert.strictEqual(cls.has("dark"), wantDark, `raw=${raw} light=${light}`);
    deviceLight = light;
    assert.strictEqual(readThemeMode(raw) === "system" ? !deviceLight : readThemeMode(raw) === "dark", wantDark, `theme.ts raw=${raw}`);
  }
});

check("Teilen-Code: alte Codes unverändert, Wie das Gerät hin und zurück", () => {
  assert.strictEqual(decodeThemeShare("AT10000000000").mode, "light");
  assert.strictEqual(decodeThemeShare("AT11000000000").mode, "dark");
  const sys = { ...DEFAULT_THEME, mode: "system" };
  assert.strictEqual(decodeThemeShare(encodeThemeShare(sys)).mode, "system");
  assert.strictEqual(encodeThemeShare({ ...DEFAULT_THEME, mode: "dark" })[3], "1");
  const row = themeShareSummary(sys)[0];
  assert.strictEqual(row.valueKey, "settings.appearanceSystem");
});

check("alte gesicherte Themes werden hell bzw. dunkel", () => {
  store.clear();
  store.set(THEME_PROFILES_KEY, JSON.stringify([
    { id: "a", name: "Alt hell", config: { dark: false, fontSize: "large" } },
    { id: "b", name: "Alt dunkel", config: { dark: true } },
    { id: "c", name: "Neu", config: { mode: "system" } },
  ]));
  const [a, b, c] = loadThemeProfiles();
  assert.strictEqual(a.config.mode, "light");
  assert.strictEqual(a.config.fontSize, "large");
  assert.strictEqual("dark" in a.config, false);
  assert.strictEqual(b.config.mode, "dark");
  assert.strictEqual(c.config.mode, "system");
});

check("Kräftig gibt es nicht mehr: gespeichert, gesichert und geteilt wird es Standard", () => {
  store.clear();
  store.set(THEME_KEY, JSON.stringify({ iconVivid: "vivid", fontSize: "small" }));
  const cfg = loadTheme();
  assert.strictEqual(cfg.iconVivid, "standard");
  assert.strictEqual(cfg.fontSize, "small");
  store.set(THEME_KEY, JSON.stringify({ iconVivid: "soft" }));
  assert.strictEqual(loadTheme().iconVivid, "soft");
  store.set(THEME_PROFILES_KEY, JSON.stringify([{ id: "v", name: "Alt kräftig", config: { iconVivid: "vivid" } }]));
  assert.strictEqual(loadThemeProfiles()[0].config.iconVivid, "standard");
  // Ziffer 5 ist die Icon-Lebendigkeit: 1 war „vivid", 2 bleibt „soft".
  assert.strictEqual(decodeThemeShare("AT10000100000").iconVivid, "standard");
  assert.strictEqual(decodeThemeShare("AT10000200000").iconVivid, "soft");
  assert.strictEqual(encodeThemeShare({ ...DEFAULT_THEME, iconVivid: "standard" })[7], "0");
  assert.strictEqual(encodeThemeShare({ ...DEFAULT_THEME, iconVivid: "soft" })[7], "2");
  for (const iconVivid of ["standard", "soft", "vivid"]) {
    applyTheme({ ...DEFAULT_THEME, iconVivid });
    assert.ok(Number(cssVars.get("--icon-c")) <= 0.14, `${iconVivid} → --icon-c ${cssVars.get("--icon-c")}`);
  }
});

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
