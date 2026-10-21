// Aufgabe 434e: Themen-Einstellung — der Nutzer passt das Farb-System selbst an.
//
// Das Farb-Fundament (434a, styles/theme.css) leitet ALLES aus benannten Kanal-
// Variablen ab: Hintergrund (--bg-l/-c/-h), Akzent-Farbton (--accent-h),
// Text-Tönung (--text-c/--text-h) und Icon-Sättigung (--icon-c). Die Helligkeit
// (L) bleibt überall gegen den Grund geklemmt (--ink) → WCAG-AA garantiert.
//
// Hier wird die Nutzer-Wahl pro Gerät/Konto in localStorage gehalten und beim
// Start als INLINE-Style auf <html> gesetzt. Inline-Properties überschreiben die
// :root-Defaults aus der CSS — die Auto-Kontrast-Formeln lesen sie automatisch.
// Bewusst NICHT gesetzt wird --bg-l (das steuert die .dark/.light-Klasse), damit
// Hell/Dunkel die Helligkeit behält und nur der Farbton/die Sättigung wandert.

import { dropLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { shareLinkUrl } from "@/app/lib/share-link";

export const DARK_MODE_KEY = localKey("aregoland_dark_mode", {
  stays: "unserved",
  why: "Die Hell-Dunkel-Wahl gehört dem Menschen, liegt aber nur auf diesem Gerät.",
});
export const THEME_KEY = localKey("aregoland_theme", {
  stays: "unserved",
  why: "Das selbst eingestellte Farb-System liegt nur auf diesem Gerät.",
});
// Benannte Themes (405e): die gespeicherten Profile pro Gerät. Reine
// Stil-Parameter (ThemeConfig) — kein Hintergrundbild, keine Personendaten.
export const THEME_PROFILES_KEY = localKey("aregoland_theme_profiles", {
  stays: "unserved",
  why: "Selbst angelegte Themes liegen je Gerät, nichts trägt sie zu den anderen.",
});

// Akzent-Farbton: dieselben 8 Töne wie die Icon-Palette (434b, gleiche OKLCH-L,
// nur der Farbton variiert). „blue" ist der Default (Aras-Wunsch: mehr Blau).
export type AccentChoice =
  | "blue" | "indigo" | "violet" | "teal" | "cyan" | "green" | "amber" | "pink";

export const ACCENT_HUE: Record<AccentChoice, number> = {
  amber: 70, green: 150, teal: 180, cyan: 215, blue: 252, indigo: 277, violet: 300, pink: 350,
};

// Accent lightness per hue (0 App Module.md 0.1.2, table "Accent lightness per
// hue"): one L does not hold AA at all eight hues — chroma 0.15 reaches
// differently far at each, and amber/green/teal/cyan leave sRGB. Each pair is
// the tightest at which `text-accent` on `bg-accent-soft` holds 4.5 on all
// three grounds, both themes, all five background tints. Blue is the default
// in theme.css (dark 0.71 since 3500d: 0.70 painted 4.49 on the green tint).
// Whoever adds a hue fits its pair first.
export const ACCENT_L: Record<AccentChoice, { light: number; dark: number }> = {
  amber: { light: 0.48, dark: 0.71 },
  green: { light: 0.45, dark: 0.69 },
  teal: { light: 0.43, dark: 0.68 },
  cyan: { light: 0.44, dark: 0.68 },
  blue: { light: 0.47, dark: 0.71 },
  indigo: { light: 0.49, dark: 0.72 },
  violet: { light: 0.49, dark: 0.72 },
  pink: { light: 0.49, dark: 0.73 },
};

// Hintergrund-Färbung: neutral (grau, Default) oder eine sehr dezente Tönung.
// Nur eine winzige Sättigung, damit Flächen ruhig bleiben und der Kontrast hält.
export type TintChoice = "neutral" | "blue" | "green" | "violet" | "warm";

const TINT_HUE: Record<Exclude<TintChoice, "neutral">, number> = {
  blue: 252, green: 150, violet: 300, warm: 70,
};

// Die beiden Wahlmengen als Liste — gebraucht dort, wo ein GESPEICHERTER oder
// EINGEHENDER Wert gegen das Bekannte geprüft wird (Haus-Look, space-look.ts).
// Bewusst aus den Records abgeleitet statt abgeschrieben: eine Hand-Liste
// driftet ab, sobald ein Ton dazukommt. Und bewusst eine LISTE zum Vergleichen
// statt eines Nachschlagens per `TABELLE[wert]` — das liefert bei "__proto__"
// ein Objekt und bei "constructor" eine Funktion zurück, und weder `??` noch
// `||` fangen das ab (0 App Module.md 0.1.42).
export const ACCENT_CHOICES = Object.keys(ACCENT_HUE) as AccentChoice[];
export const TINT_CHOICES: TintChoice[] = [
  "neutral",
  ...(Object.keys(TINT_HUE) as Exclude<TintChoice, "neutral">[]),
];

const BG_TINT_C = 0.012;   // Hintergrund: kaum sichtbar, nur ein Hauch Farbe
const TEXT_TINT_C = 0.03;  // Text: dezent, L bleibt geklemmt → lesbar

// Icon-Lebendigkeit: Sättigung der mehrfarbigen Icon-Palette. Glyphen & relative
// Farbtöne bleiben fest (Abschnitt C) — nur wie kräftig die Farben sind.
// Der Regler endet bei 0,14 (2194b, 0 App Module.md 0.1.2): darüber verlässt
// die Palette bei L 0,44 bzw. 0,53 auf den meisten Tönen sRGB, der Browser
// klemmt, die Fläche wird heller — Weiß auf teal/cyan-solid und der teal-Glyph
// auf der Tönung reißen dann 4,5. ICON_C ist der ganze Wertebereich von
// --icon-c, also die eine Stelle, die die Linie hält: wer hier einen Wert über
// 0,14 einträgt, misst beide Paare neu. Das frühere „Kräftig" (0,18) wird beim
// Lesen als „standard" gedeutet, nie abgewiesen (readIconVivid).
export type IconVivid = "standard" | "soft";
const ICON_C: Record<IconVivid, number> = { standard: 0.14, soft: 0.09 };

/** Gespeicherten/fremden Wert deuten: alles außer "soft" — auch das alte "vivid" — ist "standard". */
export function readIconVivid(raw: unknown): IconVivid {
  return raw === "soft" ? "soft" : "standard";
}

// Schriftgröße (405b): vier diskrete Stufen statt freier Regler — vorhersehbar
// und bricht das Layout nicht. Alles ist rem-basiert, der eine Basis-Wert
// (`--font-size`) skaliert die ganze App. „normal" = 16px wie bisher. Obergrenze
// bewusst moderat (20px / 1.25×), damit feste Flächen lesbar bleiben.
export type FontSize = "small" | "normal" | "large" | "xlarge";
const FONT_SIZE_PX: Record<FontSize, number> = {
  small: 14, normal: 16, large: 18, xlarge: 20,
};

// Schriftart (405b): kleine kuratierte Auswahl, KEINE Font-Bibliothek. „system"
// und „serif" nutzen geräte-eigene Schriften (kein Download). „legible" (Atkinson
// Hyperlegible) und „dyslexic" (OpenDyslexic) sind selbst-gehostet (styles/
// fonts.css, /public/fonts) — beides Barrierefreiheits-Schriften, „dyslexic" ist
// die Legasthenie-freundliche Pflicht-Option (EAA).
export type FontChoice = "system" | "serif" | "legible" | "dyslexic";
const SYSTEM_SANS =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif';
export const FONT_STACK: Record<FontChoice, string> = {
  system: SYSTEM_SANS,
  serif: 'Georgia, Cambria, "Times New Roman", Times, serif',
  legible: `"Atkinson Hyperlegible", ${SYSTEM_SANS}`,
  dyslexic: `"OpenDyslexic", ${SYSTEM_SANS}`,
};

// Eck-Rundung (405c): wie rund Karten, Knöpfe und Felder sind. EIN Faktor
// skaliert die --radius-Stufen (sm..3xl) gemeinsam (theme.css, @theme inline):
// „square" = 0 (alles kantig), „normal" = der bisherige Look (Faktor 1),
// „round" = deutlich runder. Kreise (rounded-full) bleiben Kreise.
export type Roundness = "square" | "normal" | "round";
const RADIUS_SCALE: Record<Roundness, number> = {
  square: 0, normal: 1, round: 1.6,
};

// Dichte (405c): wie viel Luft zwischen den Elementen ist. Skaliert Tailwinds
// Basis-Abstand `--spacing` (Default 0.25rem), aus dem ALLE Abstände/Polster/
// Lücken abgeleitet sind — ein Wert dreht die ganze App kompakter oder luftiger.
// Die festen 44px-Touch-Ziele (min-h-[44px], arbitrary px) bleiben unberührt,
// also bleiben Knöpfe/Schalter ≥ 44px (EAA). Bewusst moderater Bereich.
export type Density = "compact" | "normal" | "airy";
const SPACING_REM: Record<Density, number> = {
  compact: 0.22, normal: 0.25, airy: 0.3,
};

// Hell oder Dunkel (0.1.92): drei ausdrückliche Werte, „system" ist der
// Default. Bewusst ein WERT und kein „nichts gespeichert": saveTheme schreibt
// den Schlüssel bei jeder Änderung im Erscheinungsbild mit — wer nur die
// Schrift vergrößert, darf dabei nicht unbemerkt aus „Wie das Gerät" fallen.
export type ThemeMode = "system" | "light" | "dark";

export interface ThemeConfig {
  mode: ThemeMode;
  accent: AccentChoice;
  bgTint: TintChoice;
  textTint: TintChoice;
  iconVivid: IconVivid;
  fontSize: FontSize;
  font: FontChoice;
  roundness: Roundness;
  density: Density;
  // Animationen-Schalter (405c). true = Bewegung aus (Reduced-Motion) — der
  // Nutzer kann Animationen unabhängig von der System-Einstellung abschalten.
  reduceMotion: boolean;
}

export const DEFAULT_THEME: ThemeConfig = {
  mode: "system",
  accent: "blue",
  bgTint: "neutral",
  textTint: "neutral",
  iconVivid: "standard",
  fontSize: "normal",
  font: "system",
  roundness: "normal",
  density: "normal",
  reduceMotion: false,
};

/**
 * Den gespeicherten Wert unter aregoland_dark_mode lesen. `public/boot-theme.js`
 * liest denselben Schlüssel mit derselben Regel — wer hier etwas ändert, ändert
 * beide.
 *
 * Die alten Werte bis 2762: "false" war immer eine Wahl (hell war nie der
 * Default) und bleibt hell. "true" dagegen schrieb saveTheme bei jeder Änderung
 * mit, solange dunkel der Default war — es heißt fast immer „nie gewählt" und
 * steht darum auf „Wie das Gerät".
 */
export function readThemeMode(raw: string | null): ThemeMode {
  if (raw === "light" || raw === "false") return "light";
  if (raw === "dark") return "dark";
  return "system";
}

export function loadTheme(): ThemeConfig {
  // Hell/Dunkel lebt seit jeher unter aregoland_dark_mode — diesen Schlüssel
  // weiter als Quelle nehmen, den Rest aus aregoland_theme.
  const mode = readThemeMode(localStorage.getItem(DARK_MODE_KEY));
  let rest: Partial<ThemeConfig> & { dark?: unknown } = {};
  try { rest = JSON.parse(localStorage.getItem(THEME_KEY) ?? "{}"); } catch { /* defaults */ }
  const { dark: _old, mode: _mode, ...style } = rest;
  return { ...DEFAULT_THEME, ...style, iconVivid: readIconVivid(style.iconVivid), mode };
}

/**
 * Das gewählte Erscheinungsbild ablegen. `false` heißt: es liegt NICHT — der
 * nächste Start zeigt wieder das alte Bild.
 *
 * **Warum das hier einen Rückgabewert hat (1445s).** Bis dahin schrieben diese
 * beiden Zeilen ohne jedes `try` — und kein Aufrufer fing etwas ab. Bei vollem
 * Speicher flog der Fehler aus `update()` heraus, also aus dem State-Updater,
 * der an JEDEM Regler unter Mein Konto → Erscheinungsbild hängt: Vollbild-
 * Absturz, genau die Form, die `chats.ts` als Präzedenzfall festhält.
 *
 * Die Einstufung „unbedenklich" aus 1445b war auf eine Frage bezogen — ist es
 * schlimm, wenn der Schreibvorgang VERLOREN geht? Nein. Die zweite Frage — ist
 * es schlimm, wenn er WIRFT? — war nicht gestellt. Ein gewähltes Erscheinungs-
 * bild ist Inhalt: der Mensch hat es eingestellt, also erfährt er auch, wenn es
 * nicht abgelegt wurde.
 */
export function saveTheme(cfg: ThemeConfig): boolean {
  const okDark = writeLocal(DARK_MODE_KEY, cfg.mode);
  const { mode: _mode, ...rest } = cfg;
  const okRest = writeLocal(THEME_KEY, JSON.stringify(rest));
  // Reduced-Motion wirkt nicht nur über CSS (theme.css), sondern auch auf die
  // JS-getriebenen JS-Animationen (ui/motion): App.tsx hält dafür ein MotionConfig
  // und lauscht auf dieses Ereignis, um nach jeder Theme-Änderung neu zu lesen.
  // Das Ereignis geht in JEDEM Fall raus: angewendet ist das Bild ja, auch wenn
  // es den nächsten Start nicht überlebt.
  window.dispatchEvent(new Event("aregoland-theme-updated"));
  return okDark && okRest;
}

/**
 * Will das Gerät hell? Gefragt wird nach `light`, nicht nach `dark` — wie in
 * `public/public-theme.js` (1436): ein Browser ohne Antwort fällt so auf dunkel,
 * nicht auf die falsche Seite.
 */
function deviceWantsLight(): boolean {
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
  } catch {
    return false;
  }
}

/** Steht die App mit diesem Wert gerade dunkel? */
export function isDarkMode(mode: ThemeMode): boolean {
  return mode === "system" ? !deviceWantsLight() : mode === "dark";
}

function setDarkClass(dark: boolean): void {
  const html = document.documentElement;
  html.classList.toggle("dark", dark);
  html.classList.toggle("light", !dark);
  // boot-theme.js malt <html> inline vor, damit kein Blitz entsteht. Steht das
  // noch, zieht es mit — sonst bliebe nach einem Umschalten des Geräts der
  // Rand in der alten Farbe stehen.
  if (html.style.background) html.style.background = dark ? "#1c1c1c" : "#fafafa";
}

// Der Wert, dem die App gerade folgt — der eine Geräte-Lauscher liest ihn, statt
// dass jedes applyTheme einen eigenen anhängt.
let appliedMode: ThemeMode = DEFAULT_THEME.mode;
let followingDevice = false;

function followDevice(): void {
  if (followingDevice) return;
  followingDevice = true;
  try {
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => { if (appliedMode === "system") setDarkClass(isDarkMode("system")); };
    if (query.addEventListener) query.addEventListener("change", onChange);
    else if (query.addListener) query.addListener(onChange);
  } catch { /* alter Browser: es bleibt bei der Entscheidung beim Anwenden */ }
}

/**
 * Theme auf <html> anwenden: Hell/Dunkel-Klasse + die Farb-Kanal-Variablen.
 * Idempotent — beim Start (App.tsx) und nach jeder Änderung (ThemeTab) gerufen.
 * Bei „Wie das Gerät" zieht die App mit, sobald das Gerät umgestellt wird.
 */
export function applyTheme(cfg: ThemeConfig): void {
  const html = document.documentElement;
  appliedMode = cfg.mode;
  setDarkClass(isDarkMode(cfg.mode));
  if (cfg.mode === "system") followDevice();

  const s = html.style;
  // Accent hue plus its lightness pair per hue (chroma stays in the CSS).
  s.setProperty("--accent-h", String(ACCENT_HUE[cfg.accent]));
  s.setProperty("--accent-l-light", String(ACCENT_L[cfg.accent].light));
  s.setProperty("--accent-l-dark", String(ACCENT_L[cfg.accent].dark));

  // Hintergrund-Tönung — nur Sättigung+Farbton, L kommt aus .dark/.light.
  if (cfg.bgTint === "neutral") {
    s.setProperty("--bg-c", "0");
    s.setProperty("--bg-h", "0");
  } else {
    s.setProperty("--bg-c", String(BG_TINT_C));
    s.setProperty("--bg-h", String(TINT_HUE[cfg.bgTint]));
  }

  // Text-Tönung — dezent, Helligkeit bleibt geklemmt (Auto-Kontrast).
  if (cfg.textTint === "neutral") {
    s.setProperty("--text-c", "0");
    s.setProperty("--text-h", "0");
  } else {
    s.setProperty("--text-c", String(TEXT_TINT_C));
    s.setProperty("--text-h", String(TINT_HUE[cfg.textTint]));
  }

  // Icon-Sättigung (Palette bleibt mehrfarbig, gleiche L pro Ton).
  s.setProperty("--icon-c", String(ICON_C[readIconVivid(cfg.iconVivid)]));

  // Schriftgröße — skaliert die rem-basierte ganze App (html { font-size }).
  s.setProperty("--font-size", `${FONT_SIZE_PX[cfg.fontSize]}px`);

  // Schriftart — app-weit; --font-sans (theme.css) leitet daraus ab.
  s.setProperty("--app-font", FONT_STACK[cfg.font]);

  // Eck-Rundung — EIN Faktor skaliert alle --radius-Stufen (theme.css).
  s.setProperty("--radius-scale", String(RADIUS_SCALE[cfg.roundness]));

  // Dichte — Tailwinds Basis-Abstand; alle Polster/Lücken leiten daraus ab.
  s.setProperty("--spacing", `${SPACING_REM[cfg.density]}rem`);

  // Animationen aus — Klasse spiegelt die prefers-reduced-motion-Regel
  // (theme.css) als Nutzer-Schalter; deckt alle CSS-Übergänge/-Animationen ab.
  html.classList.toggle("reduce-motion", cfg.reduceMotion);
}

// ---------------------------------------------------------------------------
// Benannte Themes (405e): die aktuelle Einstellung als Theme speichern, mehrere
// halten und umschalten. Alles pro Gerät in localStorage — KEIN Server, kein
// Konto (schlank, EU-souverän). Ein Theme ist nur ein benannter Schnappschuss
// der ThemeConfig (Stil-Parameter) — das Hintergrundbild (background.ts) gehört
// bewusst NICHT dazu (bleibt lokal, wandert beim Teilen nicht mit).

export interface SavedTheme {
  id: string;
  name: string;
  config: ThemeConfig;
}

export function loadThemeProfiles(): SavedTheme[] {
  try {
    const raw = JSON.parse(localStorage.getItem(THEME_PROFILES_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    // Fehlende Felder gegen die Defaults auffüllen, damit ältere/teil-gefüllte
    // Themes vollständig laden (wie loadTheme es für das aktive Theme tut).
    return raw
      .filter((p): p is SavedTheme => p && typeof p.id === "string" && typeof p.name === "string")
      .map((p) => ({ id: p.id, name: p.name, config: profileConfig(p.config) }));
  } catch {
    return [];
  }
}

// Themes von vor 2762 tragen `dark: boolean` statt `mode`. Ein gesichertes Theme
// war eine Wahl, also wird daraus hell oder dunkel — nicht „Wie das Gerät".
function profileConfig(raw: unknown): ThemeConfig {
  const { dark, mode, ...style } = (raw && typeof raw === "object" ? raw : {}) as Partial<ThemeConfig> & { dark?: unknown };
  const known: ThemeMode[] = ["system", "light", "dark"];
  const resolved: ThemeMode = known.includes(mode as ThemeMode)
    ? (mode as ThemeMode)
    : typeof dark === "boolean" ? (dark ? "dark" : "light") : DEFAULT_THEME.mode;
  return { ...DEFAULT_THEME, ...style, iconVivid: readIconVivid(style.iconVivid), mode: resolved };
}

function persistThemeProfiles(list: SavedTheme[]): boolean {
  return writeLocal(THEME_PROFILES_KEY, JSON.stringify(list));
}

/**
 * Das Ergebnis einer Änderung an den gesicherten Themes: die neue Liste, und ob
 * sie wirklich abgelegt wurde.
 *
 * Getrennt, weil beides gebraucht wird — die Liste zeigt die Oberfläche sofort
 * an (das Theme IST ja da), `stored` entscheidet, ob daneben die Absage steht.
 * Ein `SavedTheme[]` allein könnte das nicht sagen (1445s).
 */
export interface ThemeProfileResult {
  list: SavedTheme[];
  stored: boolean;
}

/** Neues benanntes Theme aus der gegebenen Einstellung anlegen. */
export function addThemeProfile(name: string, config: ThemeConfig): ThemeProfileResult {
  const list = loadThemeProfiles();
  list.push({ id: crypto.randomUUID(), name, config: { ...config } });
  return { list, stored: persistThemeProfiles(list) };
}

/** Ein gespeichertes Theme löschen. */
export function deleteThemeProfile(id: string): ThemeProfileResult {
  const list = loadThemeProfiles().filter((p) => p.id !== id);
  // Bleibt nichts übrig, kommt der Schlüssel weg — Löschen macht Platz und geht
  // darum auch bei vollem Speicher.
  if (!list.length) { dropLocal(THEME_PROFILES_KEY); return { list, stored: true }; }
  return { list, stored: persistThemeProfiles(list) };
}

/** Zwei Einstellungen vergleichen — so erkennt die UI das gerade aktive Theme. */
export function themesEqual(a: ThemeConfig, b: ThemeConfig): boolean {
  return (
    a.mode === b.mode &&
    a.accent === b.accent &&
    a.bgTint === b.bgTint &&
    a.textTint === b.textTint &&
    a.iconVivid === b.iconVivid &&
    a.fontSize === b.fontSize &&
    a.font === b.font &&
    a.roundness === b.roundness &&
    a.density === b.density &&
    a.reduceMotion === b.reduceMotion
  );
}

// ---------------------------------------------------------------------------
// Theme teilen (405f): ein Theme SELBST-ENTHALTEND als kompakter Code/QR/Link
// weitergeben — KEIN Server, kein Konto, offline-tauglich. Es wandern NUR die
// Stil-Parameter mit (ThemeConfig), KEIN Hintergrundbild, kein Name, keine
// Personendaten (Kinderschutz + Datenschutz). Das Hintergrundbild (background.ts)
// bleibt rein lokal und reist nie mit.
//
// Format: Präfix "AT1" (Aregoland-Theme, Version 1) + 10 Dezimalziffern, je eine
// pro Parameter in fester Reihenfolge. Jeder Wert ist der Index in der zugehörigen
// Liste — alle Listen haben < 10 Einträge, daher genau eine Ziffer pro Feld.
// Beispiel: "AT1" + "1052030110". Robust: unbekannte/zukünftige Indizes fallen
// auf den Default zurück. Kommen Parameter dazu, wird die Version erhöht (AT2…),
// alte Codes bleiben über den Default lesbar.

export const THEME_SHARE_PREFIX = "AT1";

// Feste Reihenfolge der Wert-Listen — das IST das Austausch-Format, also NICHT
// umsortieren. Neue Werte nur hinten anhängen, damit alte Codes stabil bleiben.
const SHARE_ACCENTS: AccentChoice[] = ["blue", "indigo", "violet", "teal", "cyan", "green", "amber", "pink"];
const SHARE_TINTS: TintChoice[] = ["neutral", "blue", "green", "violet", "warm"];
// Platz 1 war „vivid" (Kräftig) — seit 2194b liest er sich als „standard",
// damit alte Codes weiter aufgehen und die Ziffer für „soft" stehen bleibt.
const SHARE_ICONS: IconVivid[] = ["standard", "standard", "soft"];
const SHARE_FONT_SIZES: FontSize[] = ["small", "normal", "large", "xlarge"];
const SHARE_FONTS: FontChoice[] = ["system", "serif", "legible", "dyslexic"];
const SHARE_ROUNDNESS: Roundness[] = ["square", "normal", "round"];
const SHARE_DENSITY: Density[] = ["compact", "normal", "airy"];
// Erste Ziffer: 0 hell, 1 dunkel waren das alte Hell/Dunkel — „Wie das Gerät"
// kam als 2 hinten dazu, alte Codes lesen sich also unverändert.
const SHARE_MODES: ThemeMode[] = ["light", "dark", "system"];

/** Theme in den kompakten, selbst-enthaltenden Teilen-Code wandeln. */
export function encodeThemeShare(cfg: ThemeConfig): string {
  const at = <V,>(list: V[], v: V): number => Math.max(0, list.indexOf(v));
  const digits = [
    at(SHARE_MODES, cfg.mode),
    at(SHARE_ACCENTS, cfg.accent),
    at(SHARE_TINTS, cfg.bgTint),
    at(SHARE_TINTS, cfg.textTint),
    at(SHARE_ICONS, cfg.iconVivid),
    at(SHARE_FONT_SIZES, cfg.fontSize),
    at(SHARE_FONTS, cfg.font),
    at(SHARE_ROUNDNESS, cfg.roundness),
    at(SHARE_DENSITY, cfg.density),
    cfg.reduceMotion ? 1 : 0,
  ];
  return THEME_SHARE_PREFIX + digits.join("");
}

/**
 * Einen geteilten Theme-Code lesen. Nimmt den reinen Code ("AT1…") ODER einen
 * Text, der ihn enthält (z.B. den Link „https://…/?theme=AT1…") — so funktioniert
 * Einfügen genauso wie Scannen. Gibt eine vollständige ThemeConfig zurück
 * (fehlende/unbekannte Werte fallen auf den Default) oder null, wenn kein
 * gültiger Code enthalten ist.
 */
export function decodeThemeShare(input: string): ThemeConfig | null {
  const m = input.match(/AT1(\d{10})/);
  if (!m) return null;
  const d = m[1].split("").map(Number);
  const pick = <V,>(list: V[], i: number, fallback: V): V => list[i] ?? fallback;
  return {
    mode: pick(SHARE_MODES, d[0], DEFAULT_THEME.mode),
    accent: pick(SHARE_ACCENTS, d[1], DEFAULT_THEME.accent),
    bgTint: pick(SHARE_TINTS, d[2], DEFAULT_THEME.bgTint),
    textTint: pick(SHARE_TINTS, d[3], DEFAULT_THEME.textTint),
    iconVivid: pick(SHARE_ICONS, d[4], DEFAULT_THEME.iconVivid),
    fontSize: pick(SHARE_FONT_SIZES, d[5], DEFAULT_THEME.fontSize),
    font: pick(SHARE_FONTS, d[6], DEFAULT_THEME.font),
    roundness: pick(SHARE_ROUNDNESS, d[7], DEFAULT_THEME.roundness),
    density: pick(SHARE_DENSITY, d[8], DEFAULT_THEME.density),
    reduceMotion: d[9] === 1,
  };
}

/**
 * Selbst-enthaltender Teilen-Link mit dem Code im `theme`-Parameter. Feste
 * App-Adresse wie bei Kontakt-/Haus-Links (share-link.ts, 3337), damit der
 * Link überall auf die echte App zeigt — App.tsx liest `?theme=` aus.
 */
export function buildThemeShareUrl(cfg: ThemeConfig): string {
  return shareLinkUrl("theme", encodeThemeShare(cfg));
}

// i18n-Schlüssel pro Parameter-Wert — für die Vorschau („was steckt im Theme")
// in ThemeTab und im Link-Dialog. Explizite Maps statt abgeleiteter Namen, weil
// die Schlüssel nicht durchgängig dem Wert folgen (z.B. fontSizeXLarge).
const MODE_KEY: Record<ThemeMode, string> = {
  system: "appearanceSystem", light: "appearanceLight", dark: "appearanceDark",
};
// Exportiert, weil der Haus-Look (space-look.ts) dieselben fünf Tönungen zur
// Wahl stellt — zwei Namens-Listen derselben Farben liefen auseinander.
export const TINT_KEY: Record<TintChoice, string> = {
  neutral: "themeColorNeutral", blue: "themeColorBlue", green: "themeColorGreen",
  violet: "themeColorViolet", warm: "themeColorWarm",
};
const ACCENT_KEY: Record<AccentChoice, string> = {
  blue: "themeColorBlue", indigo: "themeColorIndigo", violet: "themeColorViolet",
  teal: "themeColorTeal", cyan: "themeColorCyan", green: "themeColorGreen",
  amber: "themeColorAmber", pink: "themeColorPink",
};
const ICON_KEY: Record<IconVivid, string> = {
  soft: "themeVividSoft", standard: "themeVividStandard",
};
const FONT_SIZE_KEY: Record<FontSize, string> = {
  small: "fontSizeSmall", normal: "fontSizeNormal", large: "fontSizeLarge", xlarge: "fontSizeXLarge",
};
const FONT_KEY: Record<FontChoice, string> = {
  system: "fontSystem", serif: "fontSerif", legible: "fontLegible", dyslexic: "fontDyslexic",
};
const ROUNDNESS_KEY: Record<Roundness, string> = {
  square: "roundnessSquare", normal: "roundnessNormal", round: "roundnessRound",
};
const DENSITY_KEY: Record<Density, string> = {
  compact: "densityCompact", normal: "densityNormal", airy: "densityAiry",
};

/**
 * Klartext-Zusammenfassung eines Themes für die Vorschau: pro Zeile ein
 * Label-Schlüssel + ein Wert-Schlüssel (beide i18n, `settings.`-Namensraum).
 * Die Komponente übersetzt — so sieht der Empfänger genau, was übernommen wird,
 * bevor er tippt (Transparenz + Barrierefreiheit).
 */
export function themeShareSummary(cfg: ThemeConfig): { labelKey: string; valueKey: string }[] {
  const s = (k: string) => `settings.${k}`;
  return [
    { labelKey: s("themeAppearance"), valueKey: s(MODE_KEY[cfg.mode]) },
    { labelKey: s("themeAccent"), valueKey: s(ACCENT_KEY[cfg.accent]) },
    { labelKey: s("themeBackground"), valueKey: s(TINT_KEY[cfg.bgTint]) },
    { labelKey: s("themeText"), valueKey: s(TINT_KEY[cfg.textTint]) },
    { labelKey: s("themeIcons"), valueKey: s(ICON_KEY[cfg.iconVivid]) },
    { labelKey: s("themeFontSize"), valueKey: s(FONT_SIZE_KEY[cfg.fontSize]) },
    { labelKey: s("themeFont"), valueKey: s(FONT_KEY[cfg.font]) },
    { labelKey: s("themeRoundness"), valueKey: s(ROUNDNESS_KEY[cfg.roundness]) },
    { labelKey: s("themeDensity"), valueKey: s(DENSITY_KEY[cfg.density]) },
    { labelKey: s("themeMotion"), valueKey: s(cfg.reduceMotion ? "themeShareMotionOff" : "themeShareMotionOn") },
  ];
}
