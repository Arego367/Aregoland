import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Phone, Video, PhoneMissed, MessageSquare, Users, BellOff, Inbox, ArrowLeft, Check, X, ShieldCheck, Search, UserPlus } from "lucide-react";
import AppHeader from "./AppHeader";
import { AddContactModal } from "./AddContactModal";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { isChildLocked } from "@/app/lib/child-lock";
import { loadMenschenEntries, type MenschenEntry, type MenschenLastActivity } from "@/app/lib/menschen";
import { getRoomFloatingSettings, loadHiddenCallingMemberIds } from "@/app/lib/menschen-rooms";
import { loadHiddenCallingGroupIds } from "@/app/lib/menschen-groups";
import { loadRequestMode, loadRequests, acceptRequest, rejectRequest, type MenschenRequest } from "@/app/lib/menschen-requests";
import { searchMenschen, totalHits, type MessageHit, type CallHit } from "@/app/lib/menschen-search";
import type { UserIdentity } from "@/app/auth/identity";
import type { StoredContact } from "@/app/auth/contacts";

interface MenschenScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onSelectEntry?: (entry: MenschenEntry) => void;
  onStartCall?: (entry: MenschenEntry, type: "audio" | "video") => void;
  /** Tap auf Nachricht-Treffer aus einem Direkt-/Gruppenchat — öffnet Chat mit Scroll zur Position. */
  onOpenChatAtMessage?: (entryId: string, messageId: string) => void;
  /** Tap auf Nachricht-Treffer aus einem Raum (Space) — öffnet Raum mit Channel/Scroll. */
  onOpenRoomMessage?: (spaceId: string, channelId: string, messageId: string) => void;
  /** Tap auf Anruf-Treffer — öffnet Profil/Chat des Kontakts. */
  onOpenCallContact?: (contactId: string, name: string, avatar: string) => void;
  /** Inkrementiert bei externem Update (neue Nachricht, neuer Anruf) → Live-Refresh */
  entriesVersion?: number;
  /** Identität für AddContactModal (QR/Shortcode-Generierung). */
  identity?: UserIdentity | null;
  /** Wird nach erfolgreichem Kontakt-Hinzufügen aus AddContactModal aufgerufen. */
  onContactAdded?: (contact: StoredContact) => void;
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

function highlight(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLocaleLowerCase("de-DE");
  const needle = q.toLocaleLowerCase("de-DE");
  const idx = lower.indexOf(needle);
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-yellow-400/30 text-yellow-100 px-0.5 rounded">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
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
  onOpenChatAtMessage,
  onOpenRoomMessage,
  onOpenCallContact,
  entriesVersion,
  identity,
  onContactAdded,
}: MenschenScreenProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<MenschenEntry[]>([]);
  const [view, setView] = useState<"list" | "requests">("list");
  const [requestMode, setRequestModeLocal] = useState<"strict" | "locker">("strict");
  const [requests, setRequests] = useState<MenschenRequest[]>([]);
  // 1021i: Mitglieder von Räumen mit hideCallButtons → Anruf-Knöpfe in der Liste verbergen.
  const [hiddenCallIds, setHiddenCallIds] = useState<Set<string>>(() => new Set());
  // 1021t: Gruppen mit hideCallButtons → Anruf-Knöpfe der Gruppe in der Liste verbergen.
  const [hiddenGroupIds, setHiddenGroupIds] = useState<Set<string>>(() => new Set());
  // 1021s: Suche
  const [searchQuery, setSearchQuery] = useState("");
  // 1143b: Plus-Button öffnet AddContactModal (Kontakt hinzufügen).
  const [addContactOpen, setAddContactOpen] = useState(false);

  useEffect(() => {
    setEntries(loadMenschenEntries());
    setHiddenCallIds(loadHiddenCallingMemberIds());
    setHiddenGroupIds(loadHiddenCallingGroupIds());
  }, [entriesVersion]);

  useEffect(() => {
    const refresh = () => {
      setRequestModeLocal(loadRequestMode());
      setRequests(loadRequests());
    };
    refresh();
    window.addEventListener("aregoland-requests-changed", refresh);
    window.addEventListener("aregoland-request-mode-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-requests-changed", refresh);
      window.removeEventListener("aregoland-request-mode-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // Wenn Locker-Modus aktiv wird während Anfragen-View offen → zurück zur Liste
  useEffect(() => {
    if (requestMode === "locker" && view === "requests") setView("list");
  }, [requestMode, view]);

  // FSK-Hardlock (Aufgabe 1021k): Anfragen-Banner für Kinder-Konten hart unterdrücken,
  // damit fremde Anfragen nie auf der Kind-Seite landen — sie gehen in die Verwalter-Inbox.
  const childLocked = useMemo(() => isChildLocked(), [entriesVersion]);
  const showRequestsBanner = !childLocked && requestMode === "strict" && requests.length > 0 && view === "list";

  const searchActive = searchQuery.trim().length > 0;
  const searchResults = useMemo(
    () => (searchActive ? searchMenschen(searchQuery, entries) : null),
    [searchQuery, entries, searchActive],
  );

  const handleAccept = (req: MenschenRequest) => {
    acceptRequest(req.id);
    setEntries(loadMenschenEntries());
    setRequests(loadRequests());
  };
  const handleReject = (req: MenschenRequest) => {
    rejectRequest(req.id);
    setRequests(loadRequests());
  };

  if (view === "requests") {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
        <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
          <button
            onClick={() => setView("list")}
            className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
            aria-label={t("menschen.requests.back")}
          >
            <ArrowLeft size={24} />
          </button>
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <Inbox size={20} className="text-blue-400 shrink-0" />
            <h1 className="text-xl font-bold truncate">{t("menschen.requests.title")}</h1>
            {requests.length > 0 && (
              <span className="text-xs font-semibold bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-md">{requests.length}</span>
            )}
          </div>
        </header>
        <div className="flex-1 overflow-y-auto">
          {requests.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center px-8">
              <div className="bg-gray-800 p-5 rounded-full mb-4">
                <Inbox size={36} className="text-gray-600" />
              </div>
              <p className="text-base font-medium text-gray-400 mb-1">{t("menschen.requests.empty")}</p>
              <p className="text-sm text-gray-600 max-w-xs">{t("menschen.requests.emptyDesc")}</p>
            </div>
          ) : (
            <ul className="divide-y divide-gray-800">
              {requests.map((req) => {
                const initials = getInitials(req.name);
                const previewText = req.kind === "call"
                  ? (req.callKind === "video" ? t("menschen.callVideo") : t("menschen.callAudio"))
                  : (req.preview ?? "");
                return (
                  <li key={req.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="w-12 h-12 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center shrink-0">
                      {req.avatar ? (
                        <ImageWithFallback src={req.avatar} alt={req.name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-sm font-bold text-white select-none">{initials}</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-base font-semibold text-white truncate">{req.name}</h3>
                      <div className="text-sm text-gray-400 truncate flex items-center gap-1.5">
                        {req.kind === "call" ? (
                          <Phone size={12} className="shrink-0" />
                        ) : (
                          <MessageSquare size={12} className="shrink-0" />
                        )}
                        <span className="truncate">{previewText}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleAccept(req)}
                        className="px-3 py-2 bg-green-600/20 hover:bg-green-600/30 text-green-300 rounded-lg flex items-center gap-1.5 text-sm font-medium transition-colors"
                        aria-label={t("menschen.requests.accept")}
                      >
                        <Check size={14} />
                        <span>{t("menschen.requests.accept")}</span>
                      </button>
                      <button
                        onClick={() => handleReject(req)}
                        className="px-3 py-2 bg-gray-800 hover:bg-red-600/20 text-gray-300 hover:text-red-300 rounded-lg flex items-center gap-1.5 text-sm font-medium transition-colors"
                        aria-label={t("menschen.requests.reject")}
                      >
                        <X size={14} />
                        <span>{t("menschen.requests.reject")}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      <AppHeader
        title={t("menschen.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        centerExtra={
          <button
            onClick={() => {
              if (childLocked) return;
              setAddContactOpen(true);
            }}
            disabled={childLocked}
            title={childLocked ? t("menschen.addContactDisabled") : t("menschen.addContactBtn")}
            aria-label={childLocked ? t("menschen.addContactDisabled") : t("menschen.addContactBtn")}
            className="flex items-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed text-white rounded-xl max-[480px]:rounded-full max-[480px]:p-2.5 transition-all text-sm font-medium min-w-[44px] min-h-[44px] justify-center shrink-0"
          >
            <UserPlus size={18} />
            <span className="max-[480px]:hidden">{t("menschen.addContactBtn")}</span>
          </button>
        }
      />

      {childLocked && (
        <div className="px-4 py-3 bg-pink-500/10 border-b border-pink-500/20 flex items-start gap-3">
          <ShieldCheck size={18} className="text-pink-400 shrink-0 mt-0.5" />
          <div className="text-xs text-pink-200/90 leading-relaxed">
            <p className="font-medium">{t("menschen.childLockTitle")}</p>
            <p className="text-pink-300/70 mt-0.5">{t("menschen.childLockDesc")}</p>
          </div>
        </div>
      )}

      {/* 1021s: Suchleiste — sticky oberhalb der Liste */}
      <div className="px-3 py-2 bg-gray-900 border-b border-gray-800">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("menschen.search.placeholder")}
            aria-label={t("menschen.search.ariaLabel")}
            className="w-full pl-9 pr-9 py-2 text-sm bg-gray-800 text-white placeholder-gray-500 border border-gray-700 focus:border-blue-500 focus:outline-none rounded-xl transition-colors"
          />
          {searchActive && (
            <button
              onClick={() => setSearchQuery("")}
              aria-label={t("menschen.search.clear")}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-colors"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {searchActive && searchResults ? (
          <SearchResultsView
            query={searchQuery}
            results={searchResults}
            t={t}
            onSelectEntry={onSelectEntry}
            onOpenChatAtMessage={onOpenChatAtMessage}
            onOpenRoomMessage={onOpenRoomMessage}
            onOpenCallContact={onOpenCallContact}
          />
        ) : (
          <>
            {showRequestsBanner && (
              <button
                onClick={() => setView("requests")}
                className="w-full flex items-center gap-3 px-4 py-3 bg-blue-600/15 hover:bg-blue-600/25 border-b border-blue-500/30 transition-colors text-left"
              >
                <div className="p-2 rounded-full bg-blue-500/20 text-blue-300 shrink-0">
                  <Inbox size={18} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-blue-200">
                    {t("menschen.requests.bannerTitle", { count: requests.length })}
                  </p>
                  <p className="text-xs text-blue-300/70 truncate">{t("menschen.requests.bannerHint")}</p>
                </div>
                <span className="text-blue-300 text-xs font-semibold shrink-0">{t("menschen.requests.bannerCta")} →</span>
              </button>
            )}
            {entries.length === 0 && !showRequestsBanner ? (
              <div className="flex flex-col items-center justify-center py-20 text-center px-8">
                <div className="bg-gray-800 p-5 rounded-full mb-4">
                  <MessageSquare size={36} className="text-gray-600" />
                </div>
                <p className="text-base font-medium text-gray-400 mb-1">{t("menschen.empty")}</p>
                <p className="text-sm text-gray-600 max-w-xs">{t("menschen.emptyDesc")}</p>
              </div>
            ) : entries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center px-8">
                <p className="text-sm text-gray-500">{t("menschen.empty")}</p>
              </div>
            ) : (
              <ul className="divide-y divide-gray-800">
                {entries.map((entry) => {
                  const initials = getInitials(entry.name);
                  const isRoom = entry.kind === "room";
                  const roomMuted = isRoom && entry.roomId
                    ? getRoomFloatingSettings(entry.roomId).notifications === "muted"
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

                      {/* Call buttons (Räume haben keine 1:1-Anruf-Knöpfe; 1021i: hideCallButtons pro Raum; 1021t: hideCallButtons pro Gruppe) */}
                      {!isRoom && !hiddenCallIds.has(entry.id) && !(entry.kind === "group" && hiddenGroupIds.has(entry.id)) && (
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
          </>
        )}
      </div>

      {/* 1143b: Plus-Button → AddContactModal (auf Kind-Konten ist der Button disabled — defensiver Child-Lock-Check zusätzlich im Modal selbst, vgl. 4.9) */}
      <AddContactModal
        open={addContactOpen}
        onClose={() => setAddContactOpen(false)}
        identity={identity ?? null}
        onContactAdded={(c) => {
          onContactAdded?.(c);
          setEntries(loadMenschenEntries());
        }}
      />
    </div>
  );
}

// ── 1021s: Such-Ergebnis-Ansicht ────────────────────────────────────────────

interface SearchResultsViewProps {
  query: string;
  results: ReturnType<typeof searchMenschen>;
  t: (k: string, p?: Record<string, unknown>) => string;
  onSelectEntry?: (entry: MenschenEntry) => void;
  onOpenChatAtMessage?: (entryId: string, messageId: string) => void;
  onOpenRoomMessage?: (spaceId: string, channelId: string, messageId: string) => void;
  onOpenCallContact?: (contactId: string, name: string, avatar: string) => void;
}

function SearchResultsView({ query, results, t, onSelectEntry, onOpenChatAtMessage, onOpenRoomMessage, onOpenCallContact }: SearchResultsViewProps) {
  const total = totalHits(results);
  if (total === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center px-8">
        <div className="bg-gray-800 p-5 rounded-full mb-4">
          <Search size={32} className="text-gray-600" />
        </div>
        <p className="text-base font-medium text-gray-400 mb-1">{t("menschen.search.emptyHeader")}</p>
        <p className="text-sm text-gray-600 max-w-xs">{t("menschen.search.emptyDesc", { q: query })}</p>
      </div>
    );
  }

  return (
    <div className="pb-4">
      {results.people.length > 0 && (
        <SearchSection title={t("menschen.search.peopleHeader")} count={results.people.length}>
          {results.people.map((e) => (
            <EntryHitRow key={`p-${e.id}`} entry={e} query={query} t={t} onSelect={onSelectEntry} />
          ))}
        </SearchSection>
      )}
      {results.groups.length > 0 && (
        <SearchSection title={t("menschen.search.groupsHeader")} count={results.groups.length}>
          {results.groups.map((e) => (
            <EntryHitRow key={`g-${e.id}`} entry={e} query={query} t={t} onSelect={onSelectEntry} />
          ))}
        </SearchSection>
      )}
      {results.rooms.length > 0 && (
        <SearchSection title={t("menschen.search.roomsHeader")} count={results.rooms.length}>
          {results.rooms.map((e) => (
            <EntryHitRow key={`r-${e.id}`} entry={e} query={query} t={t} onSelect={onSelectEntry} />
          ))}
        </SearchSection>
      )}
      {results.messages.length > 0 && (
        <SearchSection title={t("menschen.search.messagesHeader")} count={results.messages.length}>
          {results.messages.map((m) => (
            <MessageHitRow
              key={`m-${m.entryId}-${m.messageId}`}
              hit={m}
              query={query}
              t={t}
              onOpenChatAtMessage={onOpenChatAtMessage}
              onOpenRoomMessage={onOpenRoomMessage}
            />
          ))}
        </SearchSection>
      )}
      {results.calls.length > 0 && (
        <SearchSection title={t("menschen.search.callsHeader")} count={results.calls.length}>
          {results.calls.map((c) => (
            <CallHitRow
              key={`c-${c.call.id}`}
              hit={c}
              query={query}
              t={t}
              onOpenCallContact={onOpenCallContact}
            />
          ))}
        </SearchSection>
      )}
    </div>
  );
}

function SearchSection({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mt-2 first:mt-0">
      <header className="px-4 pt-3 pb-1 flex items-center gap-2">
        <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">{title}</h3>
        <span className="text-[10px] font-semibold bg-gray-800 text-gray-300 px-1.5 py-0.5 rounded">{count}</span>
      </header>
      <ul className="divide-y divide-gray-800/60">{children}</ul>
    </section>
  );
}

function EntryHitRow({ entry, query, t, onSelect }: { entry: MenschenEntry; query: string; t: (k: string, p?: Record<string, unknown>) => string; onSelect?: (e: MenschenEntry) => void }) {
  const initials = getInitials(entry.name);
  const isRoom = entry.kind === "room";
  const avatarGradient = isRoom ? (entry.roomColor ?? "from-purple-600 to-purple-400") : "from-blue-600 to-blue-400";
  return (
    <li
      onClick={() => onSelect?.(entry)}
      className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-800/60 active:bg-gray-800 cursor-pointer transition-colors"
    >
      <div className="relative shrink-0">
        <div className={`w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br ${avatarGradient} flex items-center justify-center`}>
          {entry.avatar ? (
            <ImageWithFallback src={entry.avatar} alt={entry.name} className="w-full h-full object-cover" />
          ) : (
            <span className="text-xs font-bold text-white select-none">{initials}</span>
          )}
        </div>
        {isRoom && (
          <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-purple-600 border-2 border-gray-900 flex items-center justify-center">
            <Users size={8} className="text-white" />
          </span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-white truncate">{highlight(entry.name, query)}</p>
        <p className="text-xs text-gray-500 truncate">{t(`menschen.kinds.${entry.kind === "person" ? "person" : entry.kind === "group" ? "group" : "room"}`)}</p>
      </div>
    </li>
  );
}

function MessageHitRow({ hit, query, t, onOpenChatAtMessage, onOpenRoomMessage }: {
  hit: MessageHit;
  query: string;
  t: (k: string, p?: Record<string, unknown>) => string;
  onOpenChatAtMessage?: (entryId: string, messageId: string) => void;
  onOpenRoomMessage?: (spaceId: string, channelId: string, messageId: string) => void;
}) {
  const initials = getInitials(hit.chatName);
  const isRoom = hit.kind === "room";
  const avatarGradient = isRoom ? "from-purple-600 to-purple-400" : "from-blue-600 to-blue-400";
  const tap = () => {
    if (isRoom && hit.channelId) onOpenRoomMessage?.(hit.entryId, hit.channelId, hit.messageId);
    else onOpenChatAtMessage?.(hit.entryId, hit.messageId);
  };
  const senderLabel = hit.kind === "direct"
    ? (hit.sender === "me" ? t("menschen.search.senderMe") : hit.chatName)
    : hit.sender;
  return (
    <li
      onClick={tap}
      className="flex items-start gap-3 px-4 py-2.5 hover:bg-gray-800/60 active:bg-gray-800 cursor-pointer transition-colors"
    >
      <div className={`shrink-0 w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br ${avatarGradient} flex items-center justify-center`}>
        {hit.chatAvatar ? (
          <ImageWithFallback src={hit.chatAvatar} alt={hit.chatName} className="w-full h-full object-cover" />
        ) : (
          <span className="text-xs font-bold text-white select-none">{initials}</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-white truncate">{hit.chatName}</p>
          {hit.timestamp > 0 && (
            <span className="text-[10px] text-gray-500 shrink-0">{formatRelativeTime(hit.timestamp, t)}</span>
          )}
        </div>
        <p className="text-xs text-gray-400 truncate">
          <span className="text-gray-500">{senderLabel}: </span>
          {highlight(hit.text, query)}
        </p>
      </div>
    </li>
  );
}

function CallHitRow({ hit, query, t, onOpenCallContact }: {
  hit: CallHit;
  query: string;
  t: (k: string, p?: Record<string, unknown>) => string;
  onOpenCallContact?: (contactId: string, name: string, avatar: string) => void;
}) {
  const c = hit.call;
  const initials = getInitials(c.contactName);
  const Icon = c.direction === "missed" ? PhoneMissed : c.callType === "video" ? Video : Phone;
  const iconColor = c.direction === "missed" ? "text-red-400" : "text-gray-400";
  const typeLabel = c.callType === "video" ? t("menschen.callVideo") : t("menschen.callAudio");
  const directionLabel = c.direction === "missed"
    ? t("menschen.callMissed")
    : c.direction === "outgoing"
      ? t("menschen.search.callOutgoing")
      : t("menschen.search.callIncoming");
  const dur = formatDuration(c.durationSeconds);
  const dateStr = new Date(c.timestamp).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
  const timeStr = formatTimeOfDay(c.timestamp);
  return (
    <li
      onClick={() => onOpenCallContact?.(c.contactId, c.contactName, c.contactAvatar)}
      className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-800/60 active:bg-gray-800 cursor-pointer transition-colors"
    >
      <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
        {c.contactAvatar ? (
          <ImageWithFallback src={c.contactAvatar} alt={c.contactName} className="w-full h-full object-cover" />
        ) : (
          <span className="text-xs font-bold text-white select-none">{initials}</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-white truncate">{highlight(c.contactName, query)}</p>
        <div className="flex items-center gap-1.5 text-xs text-gray-400 truncate">
          <Icon size={12} className={`shrink-0 ${iconColor}`} />
          <span className="truncate">
            {directionLabel} · {typeLabel} · {dateStr}, {timeStr}{dur ? ` · ${dur}` : ""}
          </span>
        </div>
      </div>
    </li>
  );
}
