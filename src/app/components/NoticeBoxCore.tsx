import type { ReactNode } from "react";

// Aufgabe 434c: Kanonische Hinweis-/Erklärbox. Davor erfand jede Seite ihre
// eigene `flex items-start gap-2 bg-warning-soft border border-warning/30
// rounded-lg p-2.5`-Variante (mal amber, mal pink, mal blau, mit wechselnden
// Alpha-Stufen). Hier EIN Stil, der Ton kommt aus den Farb-Rollen — keine
// harten Hex/Tailwind-Paare mehr.
//
// 6136: the tone is the message kind (see notice-tone.ts). Every box carries
// the fixed glyph of its kind and the kind word in bold before its text, so
// the kind reads without colour too. No free icon any more.
//
// The kind word comes from outside (same split as InlineErrorCore and
// TextFieldCore): `NoticeBox.tsx` is the app's shell with the translated word,
// `NoticeBoxPlain` below serves the public Haus page in German.

import { KIND_WORD_DE, NOTICE_GLYPH, NOTICE_TONE, type NoticeTone } from "./notice-tone";

export interface NoticeBoxProps {
  /**
   * The message kind: danger = Gefahr, warning = Warnung, accent = Hinweis,
   * info = Information (default), safe = Bestätigt. A failure is no box but
   * the line InlineError (0.1.56).
   */
  tone?: NoticeTone;
  children: ReactNode;
  className?: string;
}

/**
 * Hinweis-/Erklärbox — kleine getönte Box mit dem Zeichen ihrer Art, dem
 * fetten Art-Wort („Warnung:") und dem Text. Die ganze Box trägt die
 * Ton-Farbe; der Auto-Kontrast aus dem Farb-Fundament hält sie in beiden
 * Themes lesbar (WCAG-AA).
 */
export default function NoticeBoxCore({ tone = "info", children, className, word }: NoticeBoxProps & { word: string }) {
  const Glyph = NOTICE_GLYPH[tone];
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border p-3 ${NOTICE_TONE[tone]} ${className ?? ""}`}
    >
      <Glyph size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
      <div className="text-xs leading-relaxed min-w-0">
        <span className="font-bold">{word}</span> {children}
      </div>
    </div>
  );
}

/** The shell for a bundle without the app's vocabulary — the public Haus page. */
export function NoticeBoxPlain(props: NoticeBoxProps) {
  return <NoticeBoxCore {...props} word={KIND_WORD_DE[props.tone ?? "info"]} />;
}
