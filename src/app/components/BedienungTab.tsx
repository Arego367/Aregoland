import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, ChevronRight, Search } from "lucide-react";
import bedienungIndex from "../data/bedienung-index.generated";
import AppHeader from "./AppHeader";
import FormattedText from "./FormattedText";
import SettingsCard from "./SettingsCard";

interface BedienungTabProps {
  onBack: () => void;
  initialFile?: string | null;
  onInitialFileConsumed?: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function BedienungTab({ onBack, initialFile, onInitialFileConsumed, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: BedienungTabProps) {
  const { t } = useTranslation();
  const [activeFile, setActiveFile] = useState<string | null>(initialFile ?? null);
  const [query, setQuery] = useState("");

  // Deep-Link: Sub f 1137f. Externer Aufruf (z.B. "Mehr Infos"-Link in der
  // Gefahrenzone der Einstellungen) setzt eine Datei vor — wir scrollen direkt
  // in den Reader. Window-Event als zusätzlicher Pfad, falls der Tab schon
  // gemountet ist und nur die Datei wechseln soll.
  useEffect(() => {
    if (initialFile && bedienungIndex.some((e) => e.file === initialFile)) {
      setActiveFile(initialFile);
      onInitialFileConsumed?.();
    }
  }, [initialFile, onInitialFileConsumed]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ file?: string }>).detail;
      const file = detail?.file;
      if (file && bedienungIndex.some((e) => e.file === file)) {
        setActiveFile(file);
      }
    };
    window.addEventListener("aregoland-open-bedienung", handler as EventListener);
    return () => window.removeEventListener("aregoland-open-bedienung", handler as EventListener);
  }, []);

  const active = activeFile ? bedienungIndex.find((e) => e.file === activeFile) ?? null : null;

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
            <FormattedText text={active.body} variant="reader" />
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
