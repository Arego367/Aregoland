import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Phone, Video, PhoneMissed, MessageSquare, Users, BellOff } from "lucide-react";
import AppHeader from "./AppHeader";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { loadMenschenEntries, type MenschenEntry, type MenschenLastActivity } from "@/app/lib/menschen";
import { getRoomFloatingSettings } from "@/app/lib/menschen-rooms";

interface MenschenScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onSelectEntry?: (entry: MenschenEntry) => void;
  onStartCall?: (entry: MenschenEntry, type: "audio" | "video") => void;
  /** Inkrementiert bei externem Update (neue Nachricht, neuer Anruf) → Live-Refresh */
  entriesVersion?: number;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${s}s`;
  return `${m}:${s.toString().padStart(2, "0")} min`;
}

function formatRelativeTime(ts: number, t: (k: string, p?: Record<string, unknown>) => string): string {
  const now = Date.now();
  const diffMs = now - ts;
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return t("menschen.justNow");
  if (diffMin < 60) return t("menschen.minutesAgo", { n: diffMin });
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return t("menschen.hoursAgo", { n: diffH });

  const date = new Date(ts);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday = date.toDateString() === yesterday.toDateString();
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (isYesterday) return `${t("menschen.yesterday")}, ${time}`;
  return date.toLocaleDateString([], { day: "2-digit", month: "2-digit", year: "2-digit" }) + `, ${time}`;
}

function formatTimeOfDay(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function ActivityLine({ activity, t }: { activity: MenschenLastActivity; t: (k: string, p?: Record<string, unknown>) => string }) {
  if (activity.type === "message") {
    return <span className="truncate">{activity.preview ?? ""}</span>;
  }

  // call
  if (activity.missed) {
    return (
      <span className="flex items-center gap-1.5 text-red-400 truncate">
        <PhoneMissed size={12} className="shrink-0" />
        <span className="truncate">
          {t("menschen.callMissed")}, {formatRelativeTime(activity.timestamp, t)}
        </span>
      </span>
    );
  }

  const Icon = activity.callKind === "video" ? Video : Phone;
  const label = activity.callKind === "video" ? t("menschen.callVideo") : t("menschen.callAudio");
  const duration = formatDuration(activity.callDuration);
  const time = formatTimeOfDay(activity.timestamp);
  return (
    <span className="flex items-center gap-1.5 truncate">
      <Icon size={12} className="shrink-0" />
      <span className="truncate">
        {label}, {time}{duration ? `, ${duration}` : ""}
      </span>
    </span>
  );
}

export default function MenschenScreen({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onSelectEntry,
  onStartCall,
  entriesVersion,
}: MenschenScreenProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<MenschenEntry[]>([]);

  useEffect(() => {
    setEntries(loadMenschenEntries());
  }, [entriesVersion]);

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      <AppHeader
        title={t("menschen.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto">
        {entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center px-8">
            <div className="bg-gray-800 p-5 rounded-full mb-4">
              <MessageSquare size={36} className="text-gray-600" />
            </div>
            <p className="text-base font-medium text-gray-400 mb-1">{t("menschen.empty")}</p>
            <p className="text-sm text-gray-600 max-w-xs">{t("menschen.emptyDesc")}</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-800">
            {entries.map((entry) => {
              const initials = getInitials(entry.name);
              const isRoom = entry.kind === "room";
              const roomMuted = isRoom && entry.roomSpaceId
                ? getRoomFloatingSettings(entry.roomSpaceId).notifications === "muted"
                : false;
              const avatarGradient = isRoom
                ? (entry.roomColor ?? "from-purple-600 to-purple-400")
                : "from-blue-600 to-blue-400";
              return (
                <li
                  key={entry.id}
                  onClick={() => onSelectEntry?.(entry)}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-gray-800/60 active:bg-gray-800 cursor-pointer transition-colors"
                >
                  {/* Avatar */}
                  <div className="relative shrink-0">
                    <div
                      onClick={(e) => { e.stopPropagation(); onSelectEntry?.(entry); }}
                      className={`w-12 h-12 rounded-full overflow-hidden bg-gradient-to-br ${avatarGradient} flex items-center justify-center border-2 border-transparent hover:border-blue-500 transition-colors`}
                    >
                      {entry.avatar ? (
                        <ImageWithFallback src={entry.avatar} alt={entry.name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-sm font-bold text-white select-none">{initials}</span>
                      )}
                    </div>
                    {isRoom && (
                      <span
                        className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-purple-600 border-2 border-gray-900 flex items-center justify-center"
                        title={t("menschen.roomMarker")}
                        aria-label={t("menschen.roomMarker")}
                      >
                        <Users size={10} className="text-white" />
                      </span>
                    )}
                    {roomMuted && (
                      <span
                        className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-gray-700 border-2 border-gray-900 flex items-center justify-center"
                        title={t("menschen.roomMuted")}
                        aria-label={t("menschen.roomMuted")}
                      >
                        <BellOff size={8} className="text-gray-300" />
                      </span>
                    )}
                  </div>

                  {/* Name + last activity */}
                  <div className="flex-1 min-w-0">
                    <h3 className="text-base font-semibold text-white truncate">{entry.name}</h3>
                    <div className="text-sm text-gray-400 truncate flex items-center">
                      {entry.lastActivity ? <ActivityLine activity={entry.lastActivity} t={t} /> : <span className="text-gray-600">—</span>}
                    </div>
                  </div>

                  {/* Call buttons (Räume haben keine 1:1-Anruf-Knöpfe) */}
                  {!isRoom && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => { e.stopPropagation(); onStartCall?.(entry, "audio"); }}
                        className="p-2.5 text-gray-300 hover:text-white hover:bg-blue-500/20 active:bg-blue-500/30 rounded-full transition-colors"
                        title={t("menschen.callBtn")}
                        aria-label={t("menschen.callBtn")}
                      >
                        <Phone size={18} />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); onStartCall?.(entry, "video"); }}
                        className="p-2.5 text-gray-300 hover:text-white hover:bg-blue-500/20 active:bg-blue-500/30 rounded-full transition-colors"
                        title={t("menschen.videoBtn")}
                        aria-label={t("menschen.videoBtn")}
                      >
                        <Video size={18} />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
