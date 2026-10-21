// Aufgabe 434c: die Töne der kanonischen Hinweis-Box (0.1.12). Pro Ton: weiche
// Tönung als Fläche + gleicher Ton als Rand + als Text-/Icon-Farbe. „info" ist
// neutral (gemuteter Text auf der zweiten Fläche).
//
// Eigene Datei (3400da): auch der Hinweis-Kasten des formatierten Texts (0.1.28
// „box") nimmt diese Töne — eine Komponenten-Datei darf für das schnelle
// Neuladen nur Komponenten ausführen.

export type NoticeTone = "info" | "accent" | "warning" | "danger";

export const NOTICE_TONE: Record<NoticeTone, string> = {
  info: "bg-surface-2 border-line text-fg-muted",
  accent: "bg-accent-soft border-accent/30 text-accent",
  warning: "bg-warning-soft border-warning/30 text-warning",
  danger: "bg-danger-soft border-danger/30 text-danger",
};
