import { useState } from "react";
import {
  Newspaper, Heart, MessageCircle, Globe, ChevronRight,
  Clock, ArrowLeft, CheckCircle2, Hammer, Sparkles,
  Map, ChevronDown, Info, Shield, BarChart3, Download,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import aregolandNews from "@/app/data/aregoland-news.json";
import { roadmapSections, type RoadmapStatus } from "@/app/data/roadmap-cards";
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
    activity: `${(aregolandNews as unknown[]).length} Einträge`,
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
    desc: "Hintergrund, Roadmap, Spenden",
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

type SectionStyle = {
  key: string;
  label: string;
  icon: React.ReactNode;
  chevronColor: string;
  dotClass: string;
  labelColor: string;
  cardBg: string;
  cardIcon: React.ReactNode;
};

const SECTION_STYLE: Record<RoadmapStatus, SectionStyle> = {
  done: {
    key: "done",
    label: "Bereits fertig",
    icon: <CheckCircle2 size={10} className="text-white" aria-hidden="true" />,
    chevronColor: "text-emerald-400",
    dotClass: "bg-emerald-500",
    labelColor: "text-emerald-400",
    cardBg: "bg-emerald-500/10 border-emerald-500/20",
    cardIcon: <CheckCircle2 size={12} className="text-emerald-400 mt-0.5 shrink-0" aria-hidden="true" />,
  },
  wip: {
    key: "wip",
    label: "In Arbeit",
    icon: <Hammer size={10} className="text-white" aria-hidden="true" />,
    chevronColor: "text-amber-400",
    dotClass: "bg-amber-500 animate-pulse",
    labelColor: "text-amber-400",
    cardBg: "bg-amber-500/10 border-amber-500/20",
    cardIcon: <Hammer size={12} className="text-amber-400 mt-0.5 shrink-0" aria-hidden="true" />,
  },
  planned: {
    key: "planned",
    label: "Geplant",
    icon: <Sparkles size={10} className="text-white" aria-hidden="true" />,
    chevronColor: "text-purple-400",
    dotClass: "bg-purple-500",
    labelColor: "text-purple-400",
    cardBg: "bg-purple-500/10 border-purple-500/20",
    cardIcon: <Sparkles size={12} className="text-purple-400 mt-0.5 shrink-0" aria-hidden="true" />,
  },
};

export default function PublicOfficialSpace() {
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [openRoadmap, setOpenRoadmap] = useState<Record<string, boolean>>({ wip: true });

  const toggleRoadmap = (key: string) =>
    setOpenRoadmap((prev) => ({ ...prev, [key]: !prev[key] }));

  const handleTileClick = (id: TileId) => {
    if (id === "world") return;
    setActiveTab(id as Tab);
  };

  const sections = roadmapSections.map((rs) => ({ ...SECTION_STYLE[rs.status], items: rs.items }));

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
            <h1 className={`font-bold ${activeTab === "overview" ? "text-2xl" : "text-lg ms-10"}`}>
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
                  Der offizielle Space für Neuigkeiten, Roadmap und Support.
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
              {(aregolandNews as { id: string; date: string; title: string; text: string }[])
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
                ))}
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

              {/* Roadmap */}
              <p className="text-xs text-gray-500 italic leading-relaxed mb-2">
                Die Roadmap zeigt wohin die Reise geht — nicht in welcher Reihenfolge. Features entstehen wenn die Zeit
                reif ist, die Idee zündet oder einfach Lust da ist. So wird gute Software gebaut.
              </p>
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                <h3 className="text-sm font-bold mb-4 flex items-center gap-2">
                  <Map size={14} className="text-purple-400" aria-hidden="true" /> Roadmap
                </h3>
                <div className="relative space-y-4 ps-6 before:absolute before:start-[7px] before:top-2 before:bottom-2 before:w-[2px] before:bg-gradient-to-b before:from-emerald-500 before:via-amber-500 before:to-purple-500">
                  {sections.map((section) => (
                    <div key={section.key} className="relative">
                      <div
                        className={`absolute -start-6 top-0.5 w-4 h-4 rounded-full ${section.dotClass} flex items-center justify-center`}
                      >
                        {section.icon}
                      </div>
                      <button
                        onClick={() => toggleRoadmap(section.key)}
                        className="flex items-center gap-2 w-full text-start group"
                      >
                        <h4 className={`text-xs font-bold ${section.labelColor} uppercase tracking-wider`}>
                          {section.label}
                        </h4>
                        <span className={`text-[10px] ${section.labelColor} opacity-60`}>
                          ({section.items.length})
                        </span>
                        <ChevronDown
                          size={14}
                          className={`${section.chevronColor} transition-transform duration-200 ${openRoadmap[section.key] ? "rotate-180" : ""}`}
                          aria-hidden="true"
                        />
                      </button>
                      <AnimatePresence>
                        {openRoadmap[section.key] && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.2 }}
                            className="overflow-hidden"
                          >
                            <div className="grid grid-cols-1 gap-2 mt-3">
                              {section.items.map((item, i) => (
                                <div
                                  key={i}
                                  className={`flex items-start gap-2 ${section.cardBg} border rounded-lg px-3 py-2`}
                                >
                                  {section.cardIcon}
                                  <div className="min-w-0">
                                    <span className="text-xs text-gray-200 font-medium">{item.title}</span>
                                    <p className="text-[11px] text-gray-400 mt-0.5 leading-relaxed">{item.desc}</p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  ))}
                </div>
              </div>

              {/* Projekt unterstützen */}
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
                  <Heart size={14} className="text-blue-400" aria-hidden="true" /> Projekt unterstützen
                </h3>
                <p className="text-sm text-gray-300 leading-relaxed mb-2">
                  Aregoland ist und bleibt für 1€ pro Monat nutzbar — kein Datenhunger, keine Werbung, keine Kompromisse.
                  Aber wenn du die Entwicklung zusätzlich beschleunigen möchtest und mich unterstützen willst, freue ich
                  mich sehr darüber.
                </p>
                <p className="text-sm text-gray-300 leading-relaxed mb-4">
                  Jeder Betrag hilft mir, mehr Zeit in Aregoland zu investieren — und vielleicht eines Tages nur noch
                  daran zu arbeiten.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href="https://paypal.me/aregoland"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-400 text-sm font-medium hover:bg-blue-600/30 transition-colors"
                  >
                    Mit PayPal spenden
                  </a>
                  <div className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-700/30 border border-gray-600/30 text-gray-500 text-sm font-medium cursor-default">
                    GitHub Sponsors — kommt bald
                  </div>
                </div>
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
                Der Support-Chat ist nur in der App verfügbar — er benötigt eine Aregoland-ID um Spam zu verhindern.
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
