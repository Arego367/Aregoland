import type { ReactNode } from "react";
import { useTranslation } from "@/i18n/react";

// Aufgabe 434c: Kanonische Hinweis-/Erklärbox. Davor erfand jede Seite ihre
// eigene `flex items-start gap-2 bg-warning-soft border border-warning/30
// rounded-lg p-2.5`-Variante (mal amber, mal pink, mal blau, mit wechselnden
// Alpha-Stufen). Hier EIN Stil, der Ton kommt aus den Farb-Rollen — keine
// harten Hex/Tailwind-Paare mehr.
//
// 6136: the tone is the message kind (see notice-tone.ts). Every box carries
// the fixed glyph of its kind and the kind word in bold before its text, so
// the kind reads without colour too. No free icon any more.

import { NOTICE_GLYPH, NOTICE_KIND_KEY, NOTICE_TONE, type NoticeTone } from "./notice-tone";

export type { NoticeTone } from "./notice-tone";

interface NoticeBoxProps {
  /**
   * The message kind: danger = Gefahr, warning = Warnung, accent = Hinweis,
   * info = Information (default), safe = Bestätigt. A failure is no box but
   * the line InlineError (0.1.56).
   */
  tone?: NoticeTone;
  /**
   * @deprecated 6136: ignored — the glyph is fixed by the tone. Callers drop
   * it while their boxes are sorted into the six kinds.
   */
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Hinweis-/Erklärbox — kleine getönte Box mit dem Zeichen ihrer Art, dem
 * fetten Art-Wort („Warnung:") und dem Text. Die ganze Box trägt die
 * Ton-Farbe; der Auto-Kontrast aus dem Farb-Fundament hält sie in beiden
 * Themes lesbar (WCAG-AA).
 */
export default function NoticeBox({ tone = "info", children, className }: NoticeBoxProps) {
  const { t } = useTranslation();
  const Glyph = NOTICE_GLYPH[tone];
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border p-3 ${NOTICE_TONE[tone]} ${className ?? ""}`}
    >
      <Glyph size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
      <div className="text-xs leading-relaxed min-w-0">
        <span className="font-bold">{t(NOTICE_KIND_KEY[tone])}</span> {children}
      </div>
    </div>
  );
}
