/**
 * Haus-Look — das Aussehen, das ein Haus seinen Mitgliedern mitgibt
 * (`0 App Module.md` 0.1.54, `6 Spaces Module.md` 6.86).
 *
 * GENAU ZWEI HEBEL: Hintergrund und Akzentfarbe. Es sind dieselben zwei Werte,
 * die der Nutzer in seinem Erscheinungsbild stellt (theme.ts) — ein Haus wählt
 * nichts, was ein Nutzer nicht auch wählen könnte. Schrift, Schriftgröße,
 * Rundung, Dichte, Hell/Dunkel, Icon-Lebendigkeit, Text-Tönung und Animationen
 * bleiben beim Nutzer, ausnahmslos: was ein Mensch zum Lesen braucht, gehört
 * ihm und nicht seinem Haus (R5).
 *
 * DER AUTO-KONTRAST BLEIBT. Gesetzt werden nur der Akzent-Farbton und
 * Sättigung + Farbton des Grundes; die Helligkeit und die Klemmung des Textes
 * gegen den Grund kommen unverändert aus dem Farb-Fundament (theme.css,
 * `0 App Module.md` 0.1.2). Ein Haus kann die App seiner Mitglieder also nicht
 * unleserlich machen — anders als bei seiner eigenen vollflächigen Farbe
 * (space-text-color.ts), wo die Fläche dem Haus gehört und wir nichts
 * nachbessern.
 *
 * NICHTS WIRD GEMERKT: der Look liegt als Inline-Stil auf `<html>`, gesetzt an
 * dem Haus, das gerade auf dem Schirm ist (use-space-look.ts) — kein
 * gespeicherter „ich bin in Haus X"-Merker, der einen Absturz überlebt und
 * danach eine App einfärbt, die längst nicht mehr im Haus steht.
 */

import {
  ACCENT_CHOICES,
  TINT_CHOICES,
  applyTheme,
  loadTheme,
  type AccentChoice,
  type TintChoice,
} from "@/app/lib/theme";
import { writeLocal, localKey } from "@/app/lib/local-store";

export interface SpaceLook {
  /** Grundfarbe der App im Haus — einer der acht Palette-Töne. */
  accent: AccentChoice;
  /** Färbung der Grundfläche — neutral oder eine der vier Tönungen. */
  background: TintChoice;
}

/**
 * Gespeicherten/eingehenden Look prüfen, bevor er angewendet wird.
 * `undefined` = kein Look; dann bleibt alles beim Erscheinungsbild des Nutzers.
 *
 * Der Wert kommt aus dem Haus-Sync, und dessen Sender ist JEDES Mitglied — er
 * landet beim Anwenden als Zahl in einer CSS-Variablen. Verglichen wird darum
 * gegen die bekannten Listen, nie per `TABELLE[wert]` (Prototyp-Falle, siehe
 * theme.ts). Ein halber Look (nur Akzent oder nur Hintergrund) fällt ganz weg:
 * ein Haus hat einen Look oder keinen, ein Mischzustand wäre bei den
 * Empfängern nicht mehr erklärbar.
 */
export function sanitizeSpaceLook(raw: unknown): SpaceLook | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const l = raw as { accent?: unknown; background?: unknown };
  if (typeof l.accent !== "string" || typeof l.background !== "string") return undefined;
  const accent = ACCENT_CHOICES.find((a) => a === l.accent);
  const background = TINT_CHOICES.find((b) => b === l.background);
  if (!accent || !background) return undefined;
  return { accent, background };
}

/**
 * Look anwenden (`null` = abräumen). Läuft bewusst über `applyTheme` mit zwei
 * getauschten Feldern statt über eigene CSS-Regeln: so ist „Look weg" schlicht
 * das Erscheinungsbild des Nutzers und kann nicht davon abdriften — und alle
 * übrigen Hebel (Schrift, Rundung, Dichte, Hell/Dunkel) werden im selben Zug
 * aus SEINER Einstellung neu gesetzt, nicht bloß in Ruhe gelassen.
 */
export function applySpaceLook(look: SpaceLook | null): void {
  const cfg = loadTheme();
  applyTheme(look ? { ...cfg, accent: look.accent, bgTint: look.background } : cfg);
}

// ── Ebene 3: „ich will mein eigenes" ───────────────────────────────────────
// Rein lokal und pro Haus (Haus A darf gefallen, Haus B nicht). Reist NIE — das
// Haus erfährt nichts davon und kann es nicht verhindern.

export const SPACE_LOOK_OFF_KEY = localKey("aregoland_space_look_off", {
  stays: "unserved",
  why: "Die Wahl „eigenes Aussehen statt Haus-Look“ gehört dem Menschen, reist aber nie.",
});

function loadOffMap(): Record<string, true> {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACE_LOOK_OFF_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** Hat dieses Gerät den Look dieses Hauses abgeschaltet? */
export function isSpaceLookOff(spaceId: string): boolean {
  return loadOffMap()[spaceId] === true;
}

/** Abschalter setzen. `false` räumt den Eintrag weg statt ihn auf false zu legen. */
export function setSpaceLookOff(spaceId: string, off: boolean): void {
  const map = loadOffMap();
  if (off) map[spaceId] = true;
  else delete map[spaceId];
  writeLocal(SPACE_LOOK_OFF_KEY, JSON.stringify(map));
}
