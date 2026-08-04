import { useState } from "react";
import {
  Newspaper, Heart, Globe, ChevronRight,
  Clock, ArrowLeft, Info, Shield, Download,
} from "lucide-react";
import { MediaScrim, MEDIA_SURFACE, MEDIA_SURFACE_HOVER } from "./MediaOverlay";
import aregolandNews from "@/app/data/aregoland-news.json";
import PrivacyPolicy from "./PrivacyPolicy";
import { DownloadPanel } from "./DownloadPanel";

// 570a: Der Support-Chat ist in die App-Hilfe herausgelöst (Hilfe → Support-Chat).
// Die öffentliche Webseite ist reines Schaufenster (News, Download, Über, World,
// Datenschutz) und braucht keinen Support-Eintrag.
type Tab = "overview" | "news" | "about" | "download" | "privacy";

const TILES = [
  {
    id: "news" as const,
    icon: Newspaper,
    tone: "bg-icon-amber-solid text-white",
    label: "Neuigkeiten",
    desc: "Updates & Ankündigungen",
    activity: (aregolandNews as unknown[]).length > 0 ? `${(aregolandNews as unknown[]).length} Einträge` : undefined,
  },
  {
    id: "download" as const,
    icon: Download,
    tone: "bg-icon-green-solid text-white",
    label: "Download",
    desc: "App für Handy & Computer holen",
  },
  {
    id: "about" as const,
    icon: Heart,
    tone: "bg-icon-pink-solid text-white",
    label: "Über",
    desc: "Hintergrund & Unterstützung",
  },
  {
    id: "world" as const,
    icon: Globe,
    tone: "bg-icon-cyan-solid text-white",
    label: "World",
    desc: "Öffentlicher Feed",
    activity: "Bald verfügbar",
  },
  {
    id: "privacy" as const,
    icon: Shield,
    tone: "bg-icon-green-solid text-white",
    label: "Datenschutz",
    desc: "DSGVO, E2E, kein Tracking",
  },
] as const;

type TileId = (typeof TILES)[number]["id"];

const TAB_LABEL: Record<Tab, string> = {
  overview: "Aregoland",
  news: "Neuigkeiten",
  about: "Über",
  download: "Download",
  privacy: "Datenschutz",
};

export default function PublicOfficialSpace() {
  const [activeTab, setActiveTab] = useState<Tab>("overview");

  const handleTileClick = (id: TileId) => {
    if (id === "world") return;
    setActiveTab(id as Tab);
  };

  return (
    <div className="min-h-screen bg-background text-fg font-sans">
      <div className="mx-auto max-w-[960px]">

        {/* ── Header ─────────────────────────────────────────────────── */}
        {/* Banner = Medien-Fläche (0.1.27): Grund ist die Akzent-Rolle, die
            Aufschrift darauf bleibt weiss und liegt auf dem MediaScrim. */}
        <div
          className={`relative ${activeTab === "overview" ? "h-36" : "h-20"} overflow-hidden bg-accent transition-all duration-200`}
        >
          <MediaScrim side="bottom" />

          {activeTab !== "overview" && (
            <button
              onClick={() => setActiveTab("overview")}
              className={`absolute top-4 start-4 p-2 ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} backdrop-blur-md rounded-full z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-w-[44px] min-h-[44px] flex items-center justify-center`}
              aria-label="Zurück"
            >
              <ArrowLeft className="rtl-mirror" size={20} aria-hidden="true" />
            </button>
          )}

          {activeTab === "overview" && (
            <div className="absolute inset-0 flex items-center justify-center z-0 -mt-4">
              <img
                src="/aregoland_space_icon_notxt.svg"
                alt="Aregoland"
                className="w-20 h-20 rounded-xl object-cover"
              />
            </div>
          )}

          <div className="absolute bottom-0 start-0 p-4 w-full z-10">
            <h1 className={`font-bold text-white ${activeTab === "overview" ? "text-2xl" : "text-lg ms-14"}`}>
              {TAB_LABEL[activeTab]}
            </h1>
          </div>
        </div>

        {/* ── Content ────────────────────────────────────────────────── */}
        <div className="px-4 py-4">

          {/* Overview */}
          {activeTab === "overview" && (
            <div className="space-y-4">
              <div className="bg-surface rounded-xl border border-line p-4">
                <p className="text-sm text-fg-muted leading-relaxed">
                  Das offizielle Haus für Neuigkeiten rund um Aregoland.
                </p>
              </div>
              <div className="space-y-2">
                {TILES.map((tile) => {
                  const Icon = tile.icon;
                  const clickable = tile.id !== "world";
                  return (
                    <button
                      key={tile.id}
                      onClick={() => handleTileClick(tile.id)}
                      disabled={!clickable}
                      className="w-full relative bg-surface hover:bg-surface disabled:opacity-60 disabled:cursor-default border border-line rounded-2xl p-4 text-start transition-all group flex items-center gap-4"
                    >
                      {/* `tile.tone` ist längst ein voll-deckender Palette-Ton; das
                          frühere `bg-gradient-to-br` davor war eine tote Klasse ohne
                          Farb-Halte. Glyph weiss — die dokumentierte Paarung (0.1.2);
                          `text-fg` überschrieb das Weiss der Kachel und war im
                          Hell-Theme dunkel auf sattem Ton. */}
                      <div
                        className={`w-12 h-12 rounded-xl ${tile.tone} flex items-center justify-center shrink-0`}
                      >
                        <Icon size={22} className="text-white" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-bold text-fg group-hover:text-accent transition-colors">
                          {tile.label}
                        </div>
                        <div className="text-[11px] text-fg-muted mt-0.5 leading-snug">{tile.desc}</div>
                        {"activity" in tile && tile.activity && (
                          <div className="text-[10px] text-fg-muted mt-1 flex items-center gap-1">
                            <Clock size={10} className="shrink-0" aria-hidden="true" />
                            <span className="truncate">{tile.activity}</span>
                          </div>
                        )}
                      </div>
                      {clickable && <ChevronRight size={16} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* News */}
          {activeTab === "news" && (
            <div className="space-y-3">
              {(aregolandNews as { id: string; date: string; title: string; text: string }[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-12 px-4">
                  <Newspaper size={32} className="text-fg-muted mb-3" aria-hidden="true" />
                  <p className="text-sm text-fg-muted">Zurzeit keine Neuigkeiten.</p>
                </div>
              ) : (
                (aregolandNews as { id: string; date: string; title: string; text: string }[])
                  .slice()
                  .reverse()
                  .map((entry) => (
                    <div key={entry.id} className="bg-surface border border-line rounded-xl p-4">
                      <div className="flex items-center gap-2 mb-1.5">
                        <Newspaper size={14} className="text-accent" aria-hidden="true" />
                        <span className="text-xs text-fg-muted">{entry.date}</span>
                      </div>
                      <h3 className="text-sm font-bold mb-1">{entry.title}</h3>
                      <p className="text-xs text-fg-muted leading-relaxed">{entry.text}</p>
                    </div>
                  ))
              )}
            </div>
          )}

          {/* About */}
          {activeTab === "about" && (
            <div className="space-y-4">
              {/* Hintergrund */}
              <div className="bg-surface border border-line rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
                  <Heart size={14} className="text-icon-pink" aria-hidden="true" /> Hintergrund
                </h3>
                <p className="text-sm text-fg-muted leading-relaxed mb-3">
                  Aregoland entstand aus einer einfachen Frage: Warum gibt es keine App, der man wirklich vertrauen kann?
                </p>
                <p className="text-sm text-fg-muted leading-relaxed">
                  Als alleinerziehender Vater von zwei Töchtern im Grundschulalter wollte ich einen Ort schaffen, an dem
                  Familien sicher miteinander kommunizieren können — ohne Datenhunger, ohne Algorithmen die süchtig machen,
                  ohne Kompromisse beim Datenschutz. Aregoland ist kein Startup. Es ist ein Projekt aus Überzeugung,
                  gebaut in den Abendstunden neben einem Vollzeitjob.
                </p>
              </div>

              {/* Projekt unterstützen — statische Fassung (kein Geld-Modul ohne Login) */}
              <div className="bg-surface border border-line rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
                  <Heart size={14} className="text-accent" aria-hidden="true" /> Projekt unterstützen
                </h3>
                <p className="text-sm text-fg-muted leading-relaxed mb-2">
                  Aregoland ist und bleibt für 1€ pro Monat nutzbar — kein Datenhunger, keine Werbung, keine Kompromisse.
                  Wenn du die Entwicklung zusätzlich unterstützen möchtest, freue ich mich sehr über deinen freiwilligen
                  Beitrag.
                </p>
                <p className="text-sm text-fg-muted leading-relaxed">
                  Den freiwilligen Beitrag kannst du in der App im Bereich „Geld" leisten.
                </p>
              </div>

              {/* Info */}
              <div className="bg-surface border border-line rounded-xl p-4 flex items-center gap-3">
                <Info size={16} className="text-accent shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-xs text-fg-muted">Open Source</p>
                  <p className="text-sm font-bold">Aregoland Beta</p>
                  <p className="text-[10px] text-fg-muted">AGPL-3.0 • Made in Germany</p>
                </div>
              </div>
            </div>
          )}

          {/* Download */}
          {activeTab === "download" && <DownloadPanel />}

          {/* Datenschutz */}
          {activeTab === "privacy" && <PrivacyPolicy />}

        </div>
      </div>
    </div>
  );
}
