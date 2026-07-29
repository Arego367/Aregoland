import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, ChevronRight, Search } from "lucide-react";
import bedienungIndex from "../data/bedienung-index.generated";
import { HELP_TARGET_EVENT, type HelpTarget } from "@/app/lib/help-target";
import { sectionAnchor } from "@/app/lib/text-format";
import AppHeader from "./AppHeader";
import FormattedText from "./FormattedText";
import SettingsCard from "./SettingsCard";

interface BedienungTabProps {
  onBack: () => void;
  initialFile?: string | null;
  /** Überschrift des Kapitels, zu dem gesprungen werden soll (0 App Modul.md 0.1.34). */
  initialSection?: string | null;
  onInitialFileConsumed?: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function BedienungTab({ onBack, initialFile, initialSection, onInitialFileConsumed, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: BedienungTabProps) {
  const { t } = useTranslation();
  const [activeFile, setActiveFile] = useState<string | null>(initialFile ?? null);
  const [query, setQuery] = useState("");
  // Kapitel, das nach dem Aufbau angesprungen werden soll. Steht schon beim
  // ersten Zeichnen fest, wenn der Verweis eines mitgebracht hat.
  const [jumpTo, setJumpTo] = useState<string | null>(initialSection ?? null);

  // Deep-Link: Sub f 1137f. Externer Aufruf (Hilfe-Verweis 0.1.34, „Mehr Infos"
  // in der Gefahrenzone) setzt eine Datei vor — wir springen direkt in den
  // Reader. Window-Event als zusätzlicher Pfad, falls der Tab schon gemountet
  // ist und nur die Datei wechseln soll.
  useEffect(() => {
    if (initialFile && bedienungIndex.some((e) => e.file === initialFile)) {
      setActiveFile(initialFile);
      if (initialSection) setJumpTo(initialSection);
      onInitialFileConsumed?.();
    }
  }, [initialFile, initialSection, onInitialFileConsumed]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<HelpTarget>).detail;
      const file = detail?.file;
      if (file && bedienungIndex.some((e) => e.file === file)) {
        setJumpTo(detail?.section ?? null);
        setActiveFile(file);
      }
    };
    window.addEventListener(HELP_TARGET_EVENT, handler as EventListener);
    return () => window.removeEventListener(HELP_TARGET_EVENT, handler as EventListener);
  }, []);

  const active = activeFile ? bedienungIndex.find((e) => e.file === activeFile) ?? null : null;

  // Sprung ins Kapitel. Läuft nach dem Aufbau der Anzeige, darum steht die
  // Überschrift hier sicher im Dokument. Findet sich die Überschrift nicht
  // (umbenannt), bleibt es beim Dateianfang — der Verweis führt nie ins Leere.
  // EAA: der Fokus wandert mit, sonst säße er nach dem Sprung weiter am
  // Seitenanfang und Tastatur/Screenreader läsen wieder von vorn.
  //
  // `setJumpTo(null)` sorgt fürs Einmal-Springen. Der Bild-Takt wird bewusst
  // NICHT wieder abbestellt: dieser Effekt läuft direkt danach ein zweites Mal
  // (der Auftrag ist ja abgeräumt), und ein Aufräumer würde genau den Sprung
  // abbrechen, auf den wir warten. Ein Takt, der ins Leere läuft, tut nichts —
  // dann findet er die Überschrift schlicht nicht mehr.
  useEffect(() => {
    if (!active || !jumpTo) return;
    const id = sectionAnchor(jumpTo);
    setJumpTo(null);
    if (!id) return;
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "start" });
    });
  }, [active, jumpTo]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bedienungIndex;
    return bedienungIndex.filter(
      (e) => e.title.toLowerCase().includes(q) || e.body.toLowerCase().includes(q),
    );
  }, [query]);

  if (active) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={active.title}
          onBack={() => setActiveFile(null)}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />

        <div className="flex-1 overflow-y-auto p-4 pb-20">
          <article className="max-w-2xl mx-auto">
            {/* `anchors`: Überschriften bekommen Sprungmarken, damit der
                Hilfe-Verweis (0.1.34) ein Kapitel ansteuern kann. */}
            <FormattedText text={active.body} variant="reader" anchors />
          </article>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.usage")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto">
        <div className="p-4 max-w-lg mx-auto space-y-4">
          <div className="relative">
            <Search size={18} aria-hidden="true" className="absolute start-3 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
            <input aria-label={t("help.bedienung.searchPlaceholder")}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("help.bedienung.searchPlaceholder")}
              className="w-full bg-surface border border-line rounded-xl ps-10 pe-4 py-3 text-sm text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent focus:bg-surface"
            />
          </div>

          {filtered.length === 0 ? (
            <p className="text-sm text-fg-muted text-center py-8">{t("help.bedienung.noResults")}</p>
          ) : (
            <SettingsCard padding="none">
              {filtered.map((entry) => (
                <button
                  key={entry.file}
                  onClick={() => setActiveFile(entry.file)}
                  className="w-full flex items-center justify-between gap-3 p-4 hover:bg-surface transition-colors border-b border-line last:border-0 text-start"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="bg-accent-soft p-2 rounded-lg text-accent shrink-0">
                      <BookOpen size={18} aria-hidden="true" />
                    </div>
                    <span className="font-medium truncate">{entry.title}</span>
                  </div>
                  <ChevronRight size={20} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                </button>
              ))}
            </SettingsCard>
          )}
        </div>
      </div>
    </div>
  );
}
