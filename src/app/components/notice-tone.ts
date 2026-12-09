// Aufgabe 434c: die Töne der kanonischen Hinweis-Box (0.1.12). Pro Ton: weiche
// Tönung als Fläche + gleicher Ton als Rand + als Text-/Icon-Farbe. „info" ist
// neutral (gemuteter Text auf der zweiten Fläche).
//
// Eigene Datei (3400da): auch der Hinweis-Kasten des formatierten Texts (0.1.28
// „box") nimmt diese Töne — eine Komponenten-Datei darf für das schnelle
// Neuladen nur Komponenten ausführen.
//
// 6136: six fixed message kinds (Vision rule „Sechs feste Meldungsarten").
// Each box tone IS one kind with one fixed glyph and one kind word; the sixth
// kind, „Fehler", is not a box but the line InlineError (0.1.56).
//   danger  → Gefahr       (OctagonAlert)  before something you cannot undo
//   warning → Warnung      (TriangleAlert) a choice to make, buttons inside
//   accent  → Hinweis      (Lightbulb)     stays until it is done
//   info    → Information  (Info)          neutral grey
//   safe    → Bestätigt    (CircleCheck)   something worked and holds now

import { CircleCheck, Info, Lightbulb, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";

export type NoticeTone = "info" | "accent" | "warning" | "danger" | "safe";

export const NOTICE_TONE: Record<NoticeTone, string> = {
  info: "bg-surface-2 border-line text-fg-muted",
  accent: "bg-accent-soft border-accent/30 text-accent",
  warning: "bg-warning-soft border-warning/30 text-warning",
  danger: "bg-danger-soft border-danger/30 text-danger",
  safe: "bg-safe-soft border-safe/30 text-safe",
};

/** The one glyph of each kind — no box chooses its own icon any more. */
export const NOTICE_GLYPH: Record<NoticeTone, LucideIcon> = {
  info: Info,
  accent: Lightbulb,
  warning: TriangleAlert,
  danger: OctagonAlert,
  safe: CircleCheck,
};

/** i18n key of the kind word („Warnung:") written in bold before the text. */
export const NOTICE_KIND_KEY: Record<NoticeTone, string> = {
  info: "common.noticeKindInfo",
  accent: "common.noticeKindHint",
  warning: "common.noticeKindWarning",
  danger: "common.noticeKindDanger",
  safe: "common.noticeKindConfirmed",
};

/** The kind word of the error line (InlineError, 0.1.56). */
export const ERROR_KIND_KEY = "common.noticeKindError";

/**
 * The kind words as the bundle without the app's vocabulary writes them — the
 * public Haus page is German throughout. Same wording as `common.noticeKind*`
 * in `src/i18n/locales/de.json`; NOT the app's fallback (the app always gets
 * the translated word).
 */
export const KIND_WORD_DE: Record<NoticeTone | "error", string> = {
  error: "Fehler:",
  danger: "Gefahr:",
  warning: "Warnung:",
  accent: "Hinweis:",
  info: "Information:",
  safe: "Bestätigt:",
};
