import { useEffect, useMemo, useState } from "react";
import type { ComponentPropsWithoutRef } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, BookOpen, ChevronRight, Search } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import bedienungIndex from "../data/bedienung-index.generated";

interface BedienungTabProps {
  onBack: () => void;
  initialFile?: string | null;
  onInitialFileConsumed?: () => void;
}

const markdownComponents = {
  h1: (props: ComponentPropsWithoutRef<"h1">) => (
    <h1 className="text-2xl font-bold text-white mt-6 mb-4 first:mt-0" {...props} />
  ),
  h2: (props: ComponentPropsWithoutRef<"h2">) => (
    <h2 className="text-xl font-semibold text-white mt-6 mb-3" {...props} />
  ),
  h3: (props: ComponentPropsWithoutRef<"h3">) => (
    <h3 className="text-lg font-semibold text-white mt-5 mb-2" {...props} />
  ),
  h4: (props: ComponentPropsWithoutRef<"h4">) => (
    <h4 className="text-base font-semibold text-white mt-4 mb-2" {...props} />
  ),
  p: (props: ComponentPropsWithoutRef<"p">) => (
    <p className="text-sm text-gray-300 leading-relaxed my-3" {...props} />
  ),
  ul: (props: ComponentPropsWithoutRef<"ul">) => (
    <ul className="list-disc list-outside pl-5 my-3 space-y-1.5 text-sm text-gray-300" {...props} />
  ),
  ol: (props: ComponentPropsWithoutRef<"ol">) => (
    <ol className="list-decimal list-outside pl-5 my-3 space-y-1.5 text-sm text-gray-300" {...props} />
  ),
  li: (props: ComponentPropsWithoutRef<"li">) => (
    <li className="leading-relaxed" {...props} />
  ),
  a: (props: ComponentPropsWithoutRef<"a">) => (
    <a className="text-blue-400 hover:underline" target="_blank" rel="noreferrer" {...props} />
  ),
  strong: (props: ComponentPropsWithoutRef<"strong">) => (
    <strong className="text-white font-semibold" {...props} />
  ),
  em: (props: ComponentPropsWithoutRef<"em">) => (
    <em className="italic text-gray-200" {...props} />
  ),
  code: (props: ComponentPropsWithoutRef<"code">) => (
    <code className="bg-gray-800 text-emerald-300 px-1.5 py-0.5 rounded text-[0.85em]" {...props} />
  ),
  pre: (props: ComponentPropsWithoutRef<"pre">) => (
    <pre className="bg-gray-800 text-gray-200 p-3 rounded-lg overflow-x-auto text-xs my-3" {...props} />
  ),
  blockquote: (props: ComponentPropsWithoutRef<"blockquote">) => (
    <blockquote className="border-l-4 border-gray-600 pl-4 my-3 text-gray-400 italic" {...props} />
  ),
  hr: () => <hr className="border-gray-700 my-6" />,
  table: (props: ComponentPropsWithoutRef<"table">) => (
    <div className="overflow-x-auto my-3">
      <table className="w-full text-sm border border-gray-700 rounded-lg overflow-hidden" {...props} />
    </div>
  ),
  thead: (props: ComponentPropsWithoutRef<"thead">) => (
    <thead className="bg-gray-800" {...props} />
  ),
  th: (props: ComponentPropsWithoutRef<"th">) => (
    <th className="text-left p-2 border-b border-gray-700 font-semibold text-white" {...props} />
  ),
  td: (props: ComponentPropsWithoutRef<"td">) => (
    <td className="p-2 border-b border-gray-700/60 text-gray-300 align-top" {...props} />
  ),
};

export default function BedienungTab({ onBack, initialFile, onInitialFileConsumed }: BedienungTabProps) {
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
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
          <button
            onClick={() => setActiveFile(null)}
            className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
            aria-label={t("help.bedienung.backToList")}
          >
            <ArrowLeft size={24} />
          </button>
          <h1 className="text-xl font-bold truncate">{active.title}</h1>
        </header>

        <div className="flex-1 overflow-y-auto p-4 pb-20">
          <article className="max-w-2xl mx-auto">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
              {active.body}
            </ReactMarkdown>
          </article>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
          aria-label={t("help.bedienung.back")}
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold">{t("help.usage")}</h1>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="p-4 max-w-lg mx-auto space-y-4">
          <div className="relative">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("help.bedienung.searchPlaceholder")}
              className="w-full bg-gray-800/60 border border-gray-700/50 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-emerald-500/60 focus:bg-gray-800"
            />
          </div>

          {filtered.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-8">{t("help.bedienung.noResults")}</p>
          ) : (
            <div className="bg-gray-800/50 rounded-2xl overflow-hidden border border-gray-700/50">
              {filtered.map((entry) => (
                <button
                  key={entry.file}
                  onClick={() => setActiveFile(entry.file)}
                  className="w-full flex items-center justify-between gap-3 p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0 text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="bg-emerald-500/20 p-2 rounded-lg text-emerald-400 shrink-0">
                      <BookOpen size={18} />
                    </div>
                    <span className="font-medium truncate">{entry.title}</span>
                  </div>
                  <ChevronRight size={20} className="text-gray-500 shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
