import { useEffect, useState } from "react";
import { ArrowLeft, Phone, PhoneIncoming, PhoneOutgoing, PhoneMissed, Video } from "lucide-react";
import { useTranslation } from "react-i18next";
import { loadCallLog, type CallLogEntry } from "@/app/lib/calls";
import ProfileAvatar from "./ProfileAvatar";

interface CallsScreenProps {
  onBack: () => void;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds === 0) return "";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${s}s`;
  return `${m}:${s.toString().padStart(2, "0")} min`;
}

function formatTimestamp(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = date.toDateString() === yesterday.toDateString();

  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (isToday) return time;
  if (isYesterday) return `Gestern, ${time}`;
  return date.toLocaleDateString([], { day: "2-digit", month: "2-digit", year: "2-digit" }) + `, ${time}`;
}

function DirectionIcon({ direction }: { direction: CallLogEntry["direction"] }) {
  if (direction === "incoming")
    return <PhoneIncoming size={15} className="text-green-400 shrink-0" />;
  if (direction === "outgoing")
    return <PhoneOutgoing size={15} className="text-blue-400 shrink-0" />;
  return <PhoneMissed size={15} className="text-red-400 shrink-0" />;
}

export default function CallsScreen({ onBack }: CallsScreenProps) {
  const { t } = useTranslation();
  const [log, setLog] = useState<CallLogEntry[]>([]);

  useEffect(() => {
    setLog(loadCallLog());
  }, []);

  return (
    <div data-chapter="33" className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      {/* Header */}
      <header className="px-4 py-3 flex items-center gap-3 bg-gray-900/95 backdrop-blur-md sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
        >
          <ArrowLeft size={24} />
        </button>
        <h2 className="text-xl font-bold text-white">{t("dashboard.calls")}</h2>
      </header>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {log.length === 0 ? (
          <div data-chapter="33.1" className="flex flex-col items-center justify-center py-20 text-center px-8">
            <div className="w-20 h-20 bg-gray-800 rounded-full flex items-center justify-center text-sky-500 mb-4">
              <Phone size={36} />
            </div>
            <h3 className="text-lg font-semibold text-white mb-2">{t("calls.noCallsTitle")}</h3>
            <p className="text-gray-400 text-sm leading-relaxed max-w-xs">{t("calls.noCallsDesc")}</p>
          </div>
        ) : (
          <ul data-chapter="33.1">
            {log.map((entry) => (
              <li
                key={entry.id}
                className={`flex items-center gap-4 px-4 py-3 border-b border-gray-800 hover:bg-gray-800/50 transition-colors ${entry.direction === "missed" ? "opacity-90" : ""}`}
              >
                <ProfileAvatar
                  name={entry.contactName}
                  avatarUrl={entry.contactAvatar}
                  size={44}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <DirectionIcon direction={entry.direction} />
                    <span className={`font-medium text-sm truncate ${entry.direction === "missed" ? "text-red-400" : "text-white"}`}>
                      {entry.contactName}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 text-xs text-gray-500">
                    {entry.callType === "video" ? (
                      <Video size={11} className="shrink-0" />
                    ) : (
                      <Phone size={11} className="shrink-0" />
                    )}
                    <span>{formatTimestamp(entry.timestamp)}</span>
                    {entry.durationSeconds !== null && entry.durationSeconds > 0 && (
                      <>
                        <span>·</span>
                        <span>{formatDuration(entry.durationSeconds)}</span>
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
