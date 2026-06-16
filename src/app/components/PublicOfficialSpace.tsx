import { useState } from "react";
import {
  Newspaper, Heart, MessageCircle, Globe, ChevronRight,
  Clock, ArrowLeft, Info, Shield, BarChart3, Download,
} from "lucide-react";
import aregolandNews from "@/app/data/aregoland-news.json";
import PrivacyPolicy from "./PrivacyPolicy";
import { TransparencyPanel } from "./TransparencyPanel";
import { DownloadPanel } from "./DownloadPanel";

type Tab = "overview" | "news" | "about" | "download" | "support" | "privacy" | "transparency";

const TILES = [
  {
    id: "news" as const,
    icon: Newspaper,
    gradient: "from-amber-600 to-orange-500",
    label: "Neuigkeiten",
    desc: "Updates & Ankündigungen",
    activity: (aregolandNews as unknown[]).length > 0 ? `${(aregolandNews as unknown[]).length} Einträge` : undefined,
  },
  {
    id: "download" as const,
    icon: Download,
    gradient: "from-emerald-600 to-green-500",
    label: "Download",
    desc: "App für Handy & Computer holen",
  },
  {
    id: "about" as const,
    icon: Heart,
    gradient: "from-pink-600 to-rose-500",
    label: "Über",
    desc: "Hintergrund & Unterstützung",
  },
  {
    id: "transparency" as const,
    icon: BarChart3,
    gradient: "from-violet-600 to-purple-500",
    label: "Transparenz",
    desc: "Konten, Räume, Einnahmen — alles offen",
  },
  {
    id: "support" as const,
    icon: MessageCircle,
    gradient: "from-blue-600 to-cyan-500",
    label: "Support",
    desc: "Kommt irgendwann",
    activity: "In Planung",
  },
  {
    id: "world" as const,
    icon: Globe,
    gradient: "from-cyan-600 to-teal-500",
    label: "World",
    desc: "Öffentlicher Feed",
    activity: "Bald verfügbar",
  },
  {
    id: "privacy" as const,
    icon: Shield,
    gradient: "from-emerald-600 to-green-500",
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
  support: "Support",
  privacy: "Datenschutz",
  transparency: "Transparenz",
};

export default function PublicOfficialSpace() {
  const [activeTab, setActiveTab] = useState<Tab>("overview");

  const handleTileClick = (id: TileId) => {
    if (id === "world") return;
    setActiveTab(id as Tab);
  };

  return (
    <div className="min-h-screen bg-gray-900 text-white font-sans">
      <div className="mx-auto max-w-[960px]">

        {/* ── Header ─────────────────────────────────────────────────── */}
        <div
          className={`relative ${activeTab === "overview" ? "h-36" : "h-20"} overflow-hidden bg-gradient-to-br from-blue-600 via-purple-600 to-indigo-700 transition-all duration-200`}
        >
          <div className="absolute inset-0 bg-gradient-to-b from-gray-900/30 to-gray-900 pointer-events-none" />

          {activeTab !== "overview" && (
            <button
              onClick={() => setActiveTab("overview")}
              className="absolute top-4 start-4 p-2 bg-black/40 backdrop-blur-md rounded-full text-white z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-w-[44px] min-h-[44px] flex items-center justify-center"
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
            <h1 className={`font-bold ${activeTab === "overview" ? "text-2xl" : "text-lg ms-14"}`}>
              {TAB_LABEL[activeTab]}
            </h1>
          </div>
        </div>

        {/* ── Content ────────────────────────────────────────────────── */}
        <div className="px-4 py-4">

          {/* Overview */}
          {activeTab === "overview" && (
            <div className="space-y-4">
              <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
                <p className="text-sm text-gray-300 leading-relaxed">
                  Der offizielle Space für Neuigkeiten und Support.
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
                      className="w-full relative bg-gray-800/50 hover:bg-gray-800 disabled:opacity-60 disabled:cursor-default border border-gray-700/50 rounded-2xl p-4 text-start transition-all group flex items-center gap-4"
                    >
                      <div
                        className={`w-12 h-12 rounded-xl bg-gradient-to-br ${tile.gradient} flex items-center justify-center shrink-0`}
                      >
                        <Icon size={22} className="text-white" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-bold text-white group-hover:text-blue-400 transition-colors">
                          {tile.label}
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{tile.desc}</div>
                        {"activity" in tile && tile.activity && (
                          <div className="text-[10px] text-gray-600 mt-1 flex items-center gap-1">
                            <Clock size={10} className="shrink-0" aria-hidden="true" />
                            <span className="truncate">{tile.activity}</span>
                          </div>
                        )}
                      </div>
                      {clickable && <ChevronRight size={16} className="text-gray-600 shrink-0 rtl-mirror" aria-hidden="true" />}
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
                  <Newspaper size={32} className="text-gray-600 mb-3" aria-hidden="true" />
                  <p className="text-sm text-gray-400">Zurzeit keine Neuigkeiten.</p>
                </div>
              ) : (
                (aregolandNews as { id: string; date: string; title: string; text: string }[])
                  .slice()
                  .reverse()
                  .map((entry) => (
                    <div key={entry.id} className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4">
                      <div className="flex items-center gap-2 mb-1.5">
                        <Newspaper size={14} className="text-blue-400" aria-hidden="true" />
                        <span className="text-xs text-gray-500">{entry.date}</span>
                      </div>
                      <h3 className="text-sm font-bold mb-1">{entry.title}</h3>
                      <p className="text-xs text-gray-400 leading-relaxed">{entry.text}</p>
                    </div>
                  ))
              )}
            </div>
          )}

          {/* About */}
          {activeTab === "about" && (
            <div className="space-y-4">
              {/* Hintergrund */}
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
                  <Heart size={14} className="text-pink-400" aria-hidden="true" /> Hintergrund
                </h3>
                <p className="text-sm text-gray-300 leading-relaxed mb-3">
                  Aregoland entstand aus einer einfachen Frage: Warum gibt es keine App, der man wirklich vertrauen kann?
                </p>
                <p className="text-sm text-gray-300 leading-relaxed">
                  Als alleinerziehender Vater von zwei Töchtern im Grundschulalter wollte ich einen Ort schaffen, an dem
                  Familien sicher miteinander kommunizieren können — ohne Datenhunger, ohne Algorithmen die süchtig machen,
                  ohne Kompromisse beim Datenschutz. Aregoland ist kein Startup. Es ist ein Projekt aus Überzeugung,
                  gebaut in den Abendstunden neben einem Vollzeitjob.
                </p>
              </div>

              {/* Projekt unterstützen — statische Fassung (kein Geld-Modul ohne Login) */}
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
                  <Heart size={14} className="text-blue-400" aria-hidden="true" /> Projekt unterstützen
                </h3>
                <p className="text-sm text-gray-300 leading-relaxed mb-2">
                  Aregoland ist und bleibt für 1€ pro Monat nutzbar — kein Datenhunger, keine Werbung, keine Kompromisse.
                  Wenn du die Entwicklung zusätzlich unterstützen möchtest, freue ich mich sehr über deinen freiwilligen
                  Beitrag.
                </p>
                <p className="text-sm text-gray-300 leading-relaxed">
                  Den freiwilligen Beitrag kannst du in der App im Bereich „Geld" leisten.
                </p>
              </div>

              {/* Info */}
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4 flex items-center gap-3">
                <Info size={16} className="text-blue-400 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-xs text-gray-400">Open Source</p>
                  <p className="text-sm font-bold">Aregoland Beta</p>
                  <p className="text-[10px] text-gray-500">AGPL-3.0 • Made in Germany</p>
                </div>
              </div>
            </div>
          )}

          {/* Download */}
          {activeTab === "download" && <DownloadPanel />}

          {/* Support — Platzhalter */}
          {activeTab === "support" && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-16 h-16 rounded-full bg-blue-600/20 flex items-center justify-center mb-4">
                <MessageCircle size={28} className="text-blue-400" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-bold mb-2">Support-Chat</h2>
              <p className="text-sm text-gray-400 leading-relaxed max-w-xs">
                Kommt irgendwann.
              </p>
              <p className="text-xs text-gray-600 mt-3 max-w-xs leading-relaxed">
                Der Support-Chat ist nur in der App verfügbar — er benötigt eine AL-ID um Spam zu verhindern.
              </p>
            </div>
          )}

          {/* Datenschutz */}
          {activeTab === "privacy" && <PrivacyPolicy />}

          {/* Transparenz */}
          {activeTab === "transparency" && <TransparencyPanel />}

        </div>
      </div>
    </div>
  );
}
