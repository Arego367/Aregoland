import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, ChevronDown, ChevronRight } from "lucide-react";
import Button from "./Button";
import { requestHelpTarget } from "@/app/lib/help-target";

// 0 App Modul.md 0.1.34: Der EINE Weg, wie eine Seite auf ihre Erklärung zeigt —
// Ersatz für die dauerhaften Erklär-Boxen (0.1.12). Statt denselben Text bei
// jedem Besuch zu wiederholen, steht unten eine dezente Zeile, die direkt ins
// passende Kapitel der Bedienungsanleitung springt. Die Anleitung ist die
// Quelle der Erklärung; die Seite wiederholt sie nicht.

interface HelpLinkProps {
  /** Datei der Anleitung, z.B. `"2 Mein Konto Bedienung.md"`. */
  file: string;
  /**
   * Überschrift des Kapitels, **wortgleich zur Anleitung**. Fehlt sie, öffnet
   * die Datei oben. Stimmt sie nicht mehr, öffnet die Datei ebenfalls oben —
   * der Verweis läuft nie ins Leere. `tests/help-link.smoke.mjs` hält die
   * Angaben deckungsgleich zur Anleitung.
   */
  section?: string;
  /** Beschriftung, nennt das Thema — „Mehr zu Profilen". */
  label: string;
  /** Wechselt auf die Hilfe-Seite. Fehlt er, zeigt der Verweis nichts an. */
  onOpenHelp?: () => void;
  /**
   * Optionale Kurz-Antwort direkt auf der Seite. Ist sie da, wird die Zeile
   * aufklappbar — **zugeklappt** ist der Default, damit die Seite ruhig bleibt.
   */
  children?: ReactNode;
  className?: string;
}

/**
 * Hilfe-Verweis — dezente Zeile am Seiten-Ende, springt ins passende Kapitel
 * der Bedienungsanleitung. Aussehen ausschließlich aus den Theme-Rollen (0.1.2);
 * Touch-Ziel ≥ 44 px (EAA).
 */
export default function HelpLink({ file, section, label, onOpenHelp, children, className }: HelpLinkProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();

  // Ohne Weg zur Hilfe-Seite wäre die Zeile ein toter Knopf — dann lieber nichts.
  if (!onOpenHelp) return null;

  const openChapter = () => {
    requestHelpTarget({ file, section });
    onOpenHelp();
  };

  const rowClass =
    "w-full min-h-[44px] flex items-center gap-2 rounded-lg px-2 py-2 text-start text-sm " +
    "text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors " +
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

  if (children) {
    return (
      <div className={`mt-4 ${className ?? ""}`}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={panelId}
          className={rowClass}
        >
          <BookOpen size={16} aria-hidden="true" className="shrink-0" />
          <span className="flex-1">{label}</span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          />
        </button>

        {open && (
          <div id={panelId} className="ps-4 pe-2">
            <div className="text-sm text-fg-muted leading-relaxed py-1">{children}</div>
            {/* „Mehr lesen" ist kein Zustand des Bausteins, sondern eine
                Handlung — es verlässt die Seite Richtung Anleitung. Darum der
                Standard-Knopf (0.1.7) und nicht die Zeilen-Optik des äußeren,
                gedämpften Verweises. `secondary`, weil dieser Knopf als
                einziges Bedien-Element in einer Fläche aus gedämpftem Fließtext
                steht: ohne eigene Fläche wäre er von der Kurz-Antwort darüber
                nicht zu unterscheiden. Vorher Akzent-Schrift, deren
                `hover:text-accent` die Farbe auf sich selbst setzte. */}
            <Button
              variant="secondary"
              size="sm"
              block
              onClick={openChapter}
              aria-label={t("help.link.openAria", { topic: label })}
              className="mt-1 justify-start whitespace-normal py-2 text-start"
            >
              <span className="flex-1">{t("help.link.readMore")}</span>
              <ChevronRight size={16} aria-hidden="true" className="shrink-0 rtl-mirror" />
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={openChapter}
      aria-label={t("help.link.openAria", { topic: label })}
      className={`${rowClass} mt-4 ${className ?? ""}`}
    >
      <BookOpen size={16} aria-hidden="true" className="shrink-0" />
      <span className="flex-1">{label}</span>
      <ChevronRight size={16} aria-hidden="true" className="shrink-0 rtl-mirror" />
    </button>
  );
}
