import { useEffect, useState } from "react";
import {
  Newspaper, Calendar, FileText, Globe, ChevronRight,
  ArrowLeft, Users, MapPin, Clock, Info, MessageSquare,
} from "lucide-react";

/**
 * Aufgabe 1178b — Öffentlicher Render eines Raums unter aregoland.eu/<slug>.
 *
 * Datenquellen:
 *   - public_space_urls  → Slug + Impressum
 *   - public_spaces      → Raum-Metadaten (Name, Beschreibung, Mitgliederzahl, Tags)
 *   - calendar_feed      → Events (gefiltert auf is_public = 1, kommt vom Gründer-Push
 *                          via /spaces/:id/calendar-broadcast inkl. public-Flag)
 *
 * Im ersten Wurf (Sub b) sind News-Posts und Channels Stubs („Inhalte werden noch
 * nicht synchronisiert") — die Publikations-Pipeline für arbiträre Raum-Inhalte
 * kommt mit Sub c. Aregoland Official lebt weiter unter / als hardcodierter
 * Sonderfall (siehe PublicOfficialSpace.tsx).
 */

type Tab = "overview" | "news" | "events" | "impressum";

interface PublicSpaceData {
  slug: string;
  space: {
    id: string;
    name: string;
    description: string;
    language: string;
    tags: string[];
    member_count: number;
    created_at: string;
  } | null;
  impressum: {
    name: string;
    address: string;
    contact: string;
  };
  granted_at: string;
  events: Array<{
    post_id: string;
    title: string;
    event_date: string;
    event_time: string | null;
    event_location: string | null;
    event_end_time: string | null;
    description: string | null;
    rrule: string | null;
    updated_at: string;
  }>;
  news: { available: boolean; items: Array<unknown> };
  channels: { available: boolean; items: Array<unknown> };
}

const TAB_LABEL: Record<Tab, string> = {
  overview: "Übersicht",
  news: "Neuigkeiten",
  events: "Termine",
  impressum: "Impressum",
};

function formatDate(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "long", year: "numeric" });
  } catch {
    return iso;
  }
}

export default function PublicSpace({ slug }: { slug: string }) {
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [data, setData] = useState<PublicSpaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/public-space/${encodeURIComponent(slug)}`)
      .then(async (r) => {
        if (cancelled) return;
        if (r.status === 404) { setError("not_found"); return; }
        if (!r.ok) { setError("server_error"); return; }
        const json: PublicSpaceData = await r.json();
        setData(json);
      })
      .catch(() => { if (!cancelled) setError("network_error"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [slug]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 text-white font-sans flex items-center justify-center">
        <p className="text-sm text-gray-400">Lädt…</p>
      </div>
    );
  }

  if (error === "not_found" || !data || !data.space) {
    return (
      <div className="min-h-screen bg-gray-900 text-white font-sans flex flex-col items-center justify-center px-6 text-center">
        <div className="w-16 h-16 rounded-full bg-red-600/20 flex items-center justify-center mb-4">
          <Globe size={28} className="text-red-400" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold mb-2">Diese Seite existiert nicht</h1>
        <p className="text-sm text-gray-400 max-w-xs">
          Die URL <span className="font-mono text-gray-300">aregoland.eu/{slug}</span> ist nicht aktiv.
        </p>
        <a href="/" className="mt-6 text-sm text-blue-400 hover:text-blue-300 underline">Zurück zu Aregoland</a>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-900 text-white font-sans flex flex-col items-center justify-center px-6 text-center">
        <p className="text-sm text-gray-400">Konnte den Raum nicht laden. Bitte später erneut versuchen.</p>
      </div>
    );
  }

  const { space, impressum, events } = data;
  const upcomingEvents = events
    .map((e) => ({ ...e, ts: Date.parse(`${e.event_date}T${e.event_time ?? "00:00"}`) }))
    .filter((e) => Number.isFinite(e.ts))
    .sort((a, b) => a.ts - b.ts);

  return (
    <div className="min-h-screen bg-gray-900 text-white font-sans">
      <div className="mx-auto max-w-[960px]">

        {/* ── Header ──────────────────────────────────────────────── */}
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
          <div className="absolute bottom-0 start-0 p-4 w-full z-10">
            <h1 className={`font-bold ${activeTab === "overview" ? "text-2xl" : "text-lg ms-14"}`}>
              {activeTab === "overview" ? space.name : TAB_LABEL[activeTab]}
            </h1>
            {activeTab === "overview" && (
              <p className="text-xs text-white/80 mt-1 flex items-center gap-1">
                <Users size={11} aria-hidden="true" />
                {space.member_count} {space.member_count === 1 ? "Mitglied" : "Mitglieder"}
                <span className="mx-1 opacity-50">·</span>
                <span className="font-mono opacity-75">aregoland.eu/{slug}</span>
              </p>
            )}
          </div>
        </div>

        {/* ── Content ─────────────────────────────────────────────── */}
        <div className="px-4 py-4">

          {/* Overview */}
          {activeTab === "overview" && (
            <div className="space-y-4">
              {space.description && (
                <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
                  <p className="text-sm text-gray-300 leading-relaxed whitespace-pre-line">{space.description}</p>
                </div>
              )}

              {space.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {space.tags.map((tag) => (
                    <span key={tag} className="px-2 py-0.5 text-[10px] rounded-full bg-gray-800 text-gray-400 border border-gray-700/50">
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {([
                  { id: "news" as const, icon: Newspaper, gradient: "from-amber-600 to-orange-500", label: "Neuigkeiten", desc: "Beiträge des Raums" },
                  { id: "events" as const, icon: Calendar, gradient: "from-pink-600 to-rose-500", label: "Termine", desc: `${upcomingEvents.length} öffentlich` },
                  { id: "impressum" as const, icon: FileText, gradient: "from-emerald-600 to-green-500", label: "Impressum", desc: "Verantwortlich für diese Seite" },
                ]).map((tile) => {
                  const Icon = tile.icon;
                  return (
                    <button
                      key={tile.id}
                      onClick={() => setActiveTab(tile.id)}
                      className="w-full relative bg-gray-800/50 hover:bg-gray-800 border border-gray-700/50 rounded-2xl p-4 text-start transition-all group flex items-center gap-4"
                    >
                      <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${tile.gradient} flex items-center justify-center shrink-0`}>
                        <Icon size={22} className="text-white" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-bold text-white group-hover:text-blue-400 transition-colors">{tile.label}</div>
                        <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{tile.desc}</div>
                      </div>
                      <ChevronRight size={16} className="text-gray-600 shrink-0 rtl-mirror" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>

              <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3 flex items-start gap-2">
                <Info size={14} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[11px] text-blue-300/80 leading-relaxed">
                  Diese Seite zeigt nur Inhalte, die im Raum als öffentlich markiert sind. Der vollständige Raum-Inhalt ist nur in der Aregoland-App sichtbar.
                </p>
              </div>
            </div>
          )}

          {/* News — Stub für Sub b */}
          {activeTab === "news" && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-16 h-16 rounded-full bg-amber-600/20 flex items-center justify-center mb-4">
                <Newspaper size={28} className="text-amber-400" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-bold mb-2">Inhalte werden noch nicht synchronisiert</h2>
              <p className="text-sm text-gray-400 leading-relaxed max-w-xs">
                Öffentliche Beiträge dieses Raums werden im nächsten Aregoland-Update auf dieser Seite sichtbar.
              </p>
              <p className="text-[10px] text-gray-600 mt-3 max-w-xs leading-relaxed">
                In der Aregoland-App ist der Raum für Mitglieder bereits vollständig nutzbar.
              </p>
            </div>
          )}

          {/* Events */}
          {activeTab === "events" && (
            <div className="space-y-3">
              {upcomingEvents.length === 0 && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <div className="w-16 h-16 rounded-full bg-pink-600/20 flex items-center justify-center mb-4">
                    <Calendar size={28} className="text-pink-400" aria-hidden="true" />
                  </div>
                  <h2 className="text-lg font-bold mb-2">Keine öffentlichen Termine</h2>
                  <p className="text-sm text-gray-400 leading-relaxed max-w-xs">
                    Dieser Raum hat aktuell keine als öffentlich markierten Termine.
                  </p>
                </div>
              )}
              {upcomingEvents.map((ev) => (
                <div key={ev.post_id} className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4">
                  <div className="flex items-center gap-2 mb-1.5 text-xs text-pink-300">
                    <Calendar size={12} aria-hidden="true" />
                    <span>{formatDate(ev.event_date)}</span>
                    {ev.event_time && (
                      <>
                        <span className="mx-1 text-gray-600">·</span>
                        <Clock size={11} aria-hidden="true" />
                        <span>{ev.event_time}{ev.event_end_time ? ` – ${ev.event_end_time}` : ""}</span>
                      </>
                    )}
                  </div>
                  <h3 className="text-sm font-bold mb-1">{ev.title}</h3>
                  {ev.event_location && (
                    <p className="text-[11px] text-gray-500 mb-2 flex items-center gap-1">
                      <MapPin size={10} aria-hidden="true" />{ev.event_location}
                    </p>
                  )}
                  {ev.description && (
                    <p className="text-xs text-gray-400 leading-relaxed whitespace-pre-line">{ev.description}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Impressum */}
          {activeTab === "impressum" && (
            <div className="space-y-4">
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
                  <FileText size={14} className="text-emerald-400" aria-hidden="true" />
                  Verantwortlich für diese Seite
                </h3>
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Name</p>
                <p className="text-sm text-gray-200 whitespace-pre-line mb-4">{impressum.name}</p>
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Anschrift</p>
                <p className="text-sm text-gray-200 whitespace-pre-line mb-4">{impressum.address}</p>
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1 flex items-center gap-1">
                  <MessageSquare size={10} aria-hidden="true" />Kontakt
                </p>
                <p className="text-sm text-gray-200 whitespace-pre-line">{impressum.contact}</p>
              </div>
              <div className="bg-gray-800/40 border border-gray-700/40 rounded-xl p-3 flex items-start gap-2">
                <Info size={14} className="text-gray-400 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[11px] text-gray-400 leading-relaxed">
                  Aregoland stellt nur die Plattform — die Verantwortung für Inhalte und Impressum-Angaben dieses Raums liegt beim oben genannten Verantwortlichen (§ 5 DDG).
                </p>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
