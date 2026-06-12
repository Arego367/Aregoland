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

export const DARK_MODE_KEY = "aregoland_dark_mode";
const THEME_KEY = "aregoland_theme";

// Akzent-Farbton: dieselben 8 Töne wie die Icon-Palette (434b, gleiche OKLCH-L,
// nur der Farbton variiert). „blue" ist der Default (Aras-Wunsch: mehr Blau).
export type AccentChoice =
  | "blue" | "indigo" | "violet" | "teal" | "cyan" | "green" | "amber" | "pink";

export const ACCENT_HUE: Record<AccentChoice, number> = {
  amber: 70, green: 150, teal: 180, cyan: 215, blue: 252, indigo: 277, violet: 300, pink: 350,
};

// Hintergrund-Färbung: neutral (grau, Default) oder eine sehr dezente Tönung.
// Nur eine winzige Sättigung, damit Flächen ruhig bleiben und der Kontrast hält.
export type TintChoice = "neutral" | "blue" | "green" | "violet" | "warm";

const TINT_HUE: Record<Exclude<TintChoice, "neutral">, number> = {
  blue: 252, green: 150, violet: 300, warm: 70,
};
const BG_TINT_C = 0.012;   // Hintergrund: kaum sichtbar, nur ein Hauch Farbe
const TEXT_TINT_C = 0.03;  // Text: dezent, L bleibt geklemmt → lesbar

// Icon-Lebendigkeit: Sättigung der mehrfarbigen Icon-Palette. Glyphen & relative
// Farbtöne bleiben fest (Abschnitt C) — nur wie kräftig die Farben sind.
export type IconVivid = "standard" | "vivid" | "soft";
const ICON_C: Record<IconVivid, number> = { standard: 0.14, vivid: 0.18, soft: 0.09 };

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

export interface ThemeConfig {
  dark: boolean;
  accent: AccentChoice;
  bgTint: TintChoice;
  textTint: TintChoice;
  iconVivid: IconVivid;
  fontSize: FontSize;
  font: FontChoice;
}

export const DEFAULT_THEME: ThemeConfig = {
  dark: true,
  accent: "blue",
  bgTint: "neutral",
  textTint: "neutral",
  iconVivid: "standard",
  fontSize: "normal",
  font: "system",
};

export function loadTheme(): ThemeConfig {
  // Dunkel/Hell lebt seit jeher unter aregoland_dark_mode (App.tsx, AppSettingsTab) —
  // diesen Schlüssel weiter als Quelle nehmen, den Rest aus aregoland_theme.
  const dark = localStorage.getItem(DARK_MODE_KEY) !== "false";
  let rest: Partial<ThemeConfig> = {};
  try { rest = JSON.parse(localStorage.getItem(THEME_KEY) ?? "{}"); } catch { /* defaults */ }
  return { ...DEFAULT_THEME, ...rest, dark };
}

export function saveTheme(cfg: ThemeConfig): void {
  localStorage.setItem(DARK_MODE_KEY, String(cfg.dark));
  const { dark: _dark, ...rest } = cfg;
  localStorage.setItem(THEME_KEY, JSON.stringify(rest));
}

/**
 * Theme auf <html> anwenden: Hell/Dunkel-Klasse + die Farb-Kanal-Variablen.
 * Idempotent — beim Start (App.tsx) und nach jeder Änderung (ThemeTab) gerufen.
 */
export function applyTheme(cfg: ThemeConfig): void {
  const html = document.documentElement;
  html.classList.toggle("dark", cfg.dark);
  html.classList.toggle("light", !cfg.dark);

  const s = html.style;
  // Akzent-Farbton (Helligkeit/Sättigung bleiben aus der CSS).
  s.setProperty("--accent-h", String(ACCENT_HUE[cfg.accent]));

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
  s.setProperty("--icon-c", String(ICON_C[cfg.iconVivid]));

  // Schriftgröße — skaliert die rem-basierte ganze App (html { font-size }).
  s.setProperty("--font-size", `${FONT_SIZE_PX[cfg.fontSize]}px`);

  // Schriftart — app-weit; --font-sans (theme.css) leitet daraus ab.
  s.setProperty("--app-font", FONT_STACK[cfg.font]);
}
