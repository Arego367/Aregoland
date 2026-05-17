import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Phone, Video, PhoneMissed, MessageSquare, Users, BellOff, X, ShieldCheck,
  Search, UserPlus, Ban, Plus, MoreVertical, Lock, ArrowDownAZ, Pencil, Check,
  UsersRound,
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  DndContext, closestCenter, PointerSensor, TouchSensor, useSensor, useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext, useSortable, arrayMove, horizontalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import AppHeader from "./AppHeader";
import { AddContactModal } from "./AddContactModal";
import { MenschenTabEditor } from "./MenschenTabEditor";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { isChildLocked } from "@/app/lib/child-lock";
import { loadMenschenEntries, type MenschenEntry, type MenschenLastActivity } from "@/app/lib/menschen";
import { getRoomFloatingSettings, loadHiddenCallingMemberIds } from "@/app/lib/menschen-rooms";
import { loadHiddenCallingGroupIds } from "@/app/lib/menschen-groups";
import { searchMenschen, totalHits, type MessageHit, type CallHit } from "@/app/lib/menschen-search";
import { loadContacts, blockContact, type StoredContact } from "@/app/auth/contacts";
import {
  type MenschenTab, type MenschenSortMode,
  DEFAULT_TAB_ID, MAX_USER_TABS,
  loadTabs, saveTabs, loadActiveTabId, saveActiveTabId,
  entryMatchesFilter, sortByMode,
} from "@/app/lib/menschen-tabs";
import {
  createGroup, type GroupMember,
} from "@/app/lib/menschen-group-members";
import { savePersistedChat } from "@/app/lib/chats";
import type { UserIdentity } from "@/app/auth/identity";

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
  /** 1188: Avatar-Tap auf einen Gruppen-Eintrag öffnet das Gruppen-Profil. */
  onOpenGroupProfile?: (groupId: string) => void;
  /** 1201: Avatar-Tap auf einen Person-Eintrag öffnet das ContactDetailModal auf App-Level. */
  onOpenContactDetail?: (entry: MenschenEntry) => void;
  /** 1188: Nach „Neue Gruppe anlegen" — App.tsx routet in den Gruppen-Chat. */
  onCreateGroup?: (groupId: string) => void;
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

const SORT_LABEL_KEYS: Record<MenschenSortMode, string> = {
  activity: "menschen.sort.activity",
  calls: "menschen.sort.calls",
  az: "menschen.sort.az",
  za: "menschen.sort.za",
};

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
  onOpenGroupProfile,
  onOpenContactDetail,
  onCreateGroup,
  entriesVersion,
  identity,
  onContactAdded,
}: MenschenScreenProps) {
  // 1188/1201: Avatar-Tap-Verzweigung (Card 4.2) — Person öffnet
  // ContactDetailModal (1201), Gruppe öffnet Gruppen-Profil (1188), Raum
  // fällt auf den regulären Select-Pfad (Raum-DeepLink) zurück.
  const onAvatarTap = useCallback((entry: MenschenEntry) => {
    if (entry.kind === "group" && onOpenGroupProfile) {
      onOpenGroupProfile(entry.id);
      return;
    }
    if (entry.kind === "person" && onOpenContactDetail) {
      onOpenContactDetail(entry);
      return;
    }
    onSelectEntry?.(entry);
  }, [onOpenGroupProfile, onOpenContactDetail, onSelectEntry]);
  const { t } = useTranslation();
  const [entries, setEntries] = useState<MenschenEntry[]>([]);
  // 1021i: Mitglieder von Räumen mit hideCallButtons → Anruf-Knöpfe in der Liste verbergen.
  const [hiddenCallIds, setHiddenCallIds] = useState<Set<string>>(() => new Set());
  // 1021t: Gruppen mit hideCallButtons → Anruf-Knöpfe der Gruppe in der Liste verbergen.
  const [hiddenGroupIds, setHiddenGroupIds] = useState<Set<string>>(() => new Set());
  // 1021s: Suche
  const [searchQuery, setSearchQuery] = useState("");
  // 1143b: Plus-Button öffnet AddContactModal (Kontakt hinzufügen).
  const [addContactOpen, setAddContactOpen] = useState(false);
  // 1146b: aregolandIds der bekannten Kontakte — Listen-Einträge ausserhalb
  // dieser Menge bekommen die „Unbekannt"-Markierung. Refresh bei Kontakt-
  // Änderungen via 'aregoland-contacts-changed'.
  const [contactIds, setContactIds] = useState<Set<string>>(() => new Set(loadContacts().map((c) => c.aregolandId)));
  // 1187: Reiter-System (4.3/4.4) — Tabs mit eigenem Filter + Sortier-Modus.
  const [tabs, setTabs] = useState<MenschenTab[]>(() => loadTabs());
  const [activeTabId, setActiveTabId] = useState<string>(() => loadActiveTabId());
  const [tabEditorOpen, setTabEditorOpen] = useState(false);
  const [tabEditorEditing, setTabEditorEditing] = useState<MenschenTab | null>(null);
  // 1188: Neue-Gruppe-Modal.
  const [newGroupOpen, setNewGroupOpen] = useState(false);

  useEffect(() => {
    setEntries(loadMenschenEntries());
    setHiddenCallIds(loadHiddenCallingMemberIds());
    setHiddenGroupIds(loadHiddenCallingGroupIds());
    setContactIds(new Set(loadContacts().map((c) => c.aregolandId)));
  }, [entriesVersion]);

  useEffect(() => {
    const refresh = () => {
      setContactIds(new Set(loadContacts().map((c) => c.aregolandId)));
      setEntries(loadMenschenEntries());
    };
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // 1187: Reiter persistieren, sobald sie sich ändern.
  useEffect(() => { saveTabs(tabs); }, [tabs]);
  useEffect(() => { saveActiveTabId(activeTabId); }, [activeTabId]);

  // 1187: Falls der aktive Reiter weg ist (z.B. nach Löschen), auf Default zurück.
  useEffect(() => {
    if (!tabs.some((tab) => tab.id === activeTabId)) {
      setActiveTabId(DEFAULT_TAB_ID);
    }
  }, [tabs, activeTabId]);

  // FSK-Hardlock (4.9): auf Kind-Konten weiterhin nur freigegebene Kontakte.
  const childLocked = useMemo(() => isChildLocked(), [entriesVersion]);

  // 1187: Aktiver Reiter (Fallback Default), gefilterte + sortierte Liste.
  const activeTab = useMemo<MenschenTab>(
    () => tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? { id: DEFAULT_TAB_ID, label: "", isDefault: true, filter: { kinds: [], categories: [], groupIds: [], roomIds: [] }, sortMode: "activity" },
    [tabs, activeTabId],
  );
  const visibleEntries = useMemo(
    () => entries.filter((entry) => entryMatchesFilter(entry, activeTab.filter)),
    [entries, activeTab],
  );
  const displayEntries = useMemo(
    () => sortByMode(visibleEntries, activeTab.sortMode),
    [visibleEntries, activeTab.sortMode],
  );

  const searchActive = searchQuery.trim().length > 0;
  // 1187: Reiter-Filter wirkt auch auf Suche — visibleEntries statt entries.
  const searchResults = useMemo(
    () => (searchActive ? searchMenschen(searchQuery, visibleEntries) : null),
    [searchQuery, visibleEntries, searchActive],
  );

  // 1146b: Klick auf „Blockieren" — Sender wandert in die Blocklist, sein
  // Listen-Eintrag verschwindet, künftige Pakete werden im P2P-Receiver
  // verworfen. Wir entfernen den Eintrag direkt aus dem State.
  const handleBlockUnknown = (entry: MenschenEntry) => {
    blockContact(entry.id);
    setEntries((prev) => prev.filter((e) => e.id !== entry.id));
  };

  // 1187: Reiter-Mutationen.
  const userTabs = useMemo(() => tabs.filter((tab) => tab.id !== DEFAULT_TAB_ID), [tabs]);
  const userTabCount = userTabs.length;

  const handleSaveTab = useCallback((tab: MenschenTab) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tab.id);
      if (idx >= 0) {
        const copy = prev.slice();
        copy[idx] = tab;
        return copy;
      }
      // Neu — Default bleibt Index 0, neuer Reiter ans Ende.
      return [...prev, tab];
    });
    setActiveTabId(tab.id);
  }, []);

  const handleDeleteTab = useCallback((tabId: string) => {
    if (tabId === DEFAULT_TAB_ID) return;
    setTabs((prev) => prev.filter((t) => t.id !== tabId));
    setActiveTabId((prev) => (prev === tabId ? DEFAULT_TAB_ID : prev));
  }, []);

  const handleSortMode = useCallback((mode: MenschenSortMode) => {
    setTabs((prev) => prev.map((t) => (t.id === activeTabId ? { ...t, sortMode: mode } : t)));
  }, [activeTabId]);

  const openTabEditor = useCallback((tab: MenschenTab | null) => {
    setTabEditorEditing(tab);
    setTabEditorOpen(true);
  }, []);

  // 1187: dnd-kit für Drag-Sortierung der User-Reiter (Default bleibt fest links).
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );
  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setTabs((prev) => {
      const def = prev.find((t) => t.id === DEFAULT_TAB_ID);
      const users = prev.filter((t) => t.id !== DEFAULT_TAB_ID);
      const from = users.findIndex((t) => t.id === active.id);
      const to = users.findIndex((t) => t.id === over.id);
      if (from < 0 || to < 0) return prev;
      const reordered = arrayMove(users, from, to);
      return def ? [def, ...reordered] : reordered;
    });
  }, []);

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
        rightExtra={
          <MenschenMenu
            t={t}
            activeTab={activeTab}
            userTabCount={userTabCount}
            onEditActive={() => openTabEditor(activeTab)}
            onNewTab={() => openTabEditor(null)}
            onSortMode={handleSortMode}
            onNewGroup={(identity && !childLocked) ? () => setNewGroupOpen(true) : undefined}
          />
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

      {/* 1187: Reiter-Bar — sticky zwischen Header und Suche. Default links, danach User-Reiter (drag-sortierbar), Plus rechts. */}
      <div className="px-2 pt-1 bg-gray-900 border-b border-gray-800 sticky top-0 z-10">
        <div className="flex items-stretch gap-1 overflow-x-auto">
          <TabButton
            tab={tabs.find((tb) => tb.id === DEFAULT_TAB_ID) ?? null}
            active={activeTabId === DEFAULT_TAB_ID}
            onClick={() => setActiveTabId(DEFAULT_TAB_ID)}
            t={t}
          />
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={userTabs.map((tb) => tb.id)} strategy={horizontalListSortingStrategy}>
              <div className="flex items-stretch gap-1">
                {userTabs.map((tb) => (
                  <SortableTab
                    key={tb.id}
                    tab={tb}
                    active={activeTabId === tb.id}
                    onClick={() => setActiveTabId(tb.id)}
                    onEdit={() => openTabEditor(tb)}
                    t={t}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
          {userTabCount < MAX_USER_TABS && (
            <button
              onClick={() => openTabEditor(null)}
              title={t("menschen.menu.newTab")}
              aria-label={t("menschen.menu.newTab")}
              className="shrink-0 px-2.5 py-2 my-1 ml-1 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
            >
              <Plus size={16} />
            </button>
          )}
        </div>
      </div>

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
            onSelectEntry={onAvatarTap}
            onOpenChatAtMessage={onOpenChatAtMessage}
            onOpenRoomMessage={onOpenRoomMessage}
            onOpenCallContact={onOpenCallContact}
          />
        ) : (
          <>
            {entries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-center px-8">
                <div className="bg-gray-800 p-5 rounded-full mb-4">
                  <MessageSquare size={36} className="text-gray-600" />
                </div>
                <p className="text-base font-medium text-gray-400 mb-1">{t("menschen.empty")}</p>
                <p className="text-sm text-gray-600 max-w-xs">{t("menschen.emptyDesc")}</p>
              </div>
            ) : displayEntries.length === 0 ? (
              /* 1187: Reiter-Filter leert die Liste — eigener Leer-Zustand mit Hinweis. */
              <div className="flex flex-col items-center justify-center py-20 text-center px-8">
                <div className="bg-gray-800 p-5 rounded-full mb-4">
                  <Search size={36} className="text-gray-600" />
                </div>
                <p className="text-base font-medium text-gray-400 mb-1">{t("menschen.tabEmpty")}</p>
                <p className="text-sm text-gray-600 max-w-xs">{t("menschen.tabEmptyDesc")}</p>
              </div>
            ) : (
              <ul className="divide-y divide-gray-800">
                {displayEntries.map((entry) => {
                  const initials = getInitials(entry.name);
                  const isRoom = entry.kind === "room";
                  const roomMuted = isRoom && entry.roomId
                    ? getRoomFloatingSettings(entry.roomId).notifications === "muted"
                    : false;
                  const avatarGradient = isRoom
                    ? (entry.roomColor ?? "from-purple-600 to-purple-400")
                    : "from-blue-600 to-blue-400";
                  // 1146b: Fremd-Markierung — Person-Einträge, deren Aregoland-ID
                  // nicht in den Kontakten steht. Gruppen/Räume sind nie „unbekannt".
                  const isUnknown = entry.kind === "person" && !contactIds.has(entry.id);
                  // 1201: Ungelesen/Verpasst-Markierung (Card 4.2). Rote 4px-
                  // Akzent-Linie + dezent roter Hintergrund + Counter-Badge.
                  // Rot gewinnt gegenüber Orange (Fremd-Markierung) wenn beides
                  // zutrifft — dringender Status.
                  const unseenCount = entry.unreadCount + entry.missedCallCount;
                  const hasUnseen = unseenCount > 0;
                  const badgeLabel = unseenCount > 99 ? "99+" : String(unseenCount);
                  const rowBg = hasUnseen
                    ? "bg-red-500/5"
                    : isUnknown
                      ? "bg-orange-500/5"
                      : "";
                  return (
                    <li
                      key={entry.id}
                      onClick={() => onSelectEntry?.(entry)}
                      className={`relative flex items-center gap-3 px-4 py-3 hover:bg-gray-800/60 active:bg-gray-800 cursor-pointer transition-colors ${rowBg}`}
                    >
                      {/* 1201: rote 4px-Akzent-Linie bei Ungelesen/Verpasst (Card 4.2). */}
                      {/* 1146b: orange 4px-Linie bei Fremd-Einträgen — rot überschreibt orange. */}
                      {hasUnseen ? (
                        <span aria-hidden="true" className="absolute left-0 top-0 bottom-0 w-1 bg-red-500/80" />
                      ) : isUnknown ? (
                        <span aria-hidden="true" className="absolute left-0 top-0 bottom-0 w-1 bg-orange-500/80" />
                      ) : null}
                      {/* Avatar */}
                      <div className="relative shrink-0">
                        <div
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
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
                        {/* 1201: Counter-Badge mit 99+-Cap — Ungelesen-Nachrichten + Verpasste-Anrufe summiert. */}
                        {hasUnseen && (
                          <span
                            className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 border-2 border-gray-900 text-white text-[10px] font-bold leading-none flex items-center justify-center"
                            aria-label={t("menschen.unseenBadge", { n: unseenCount })}
                            title={t("menschen.unseenBadge", { n: unseenCount })}
                          >
                            {badgeLabel}
                          </span>
                        )}
                      </div>

                      {/* Name + last activity */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-semibold text-white truncate">{entry.name}</h3>
                          {isUnknown && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider bg-orange-500/15 text-orange-300 border border-orange-500/30 px-1.5 py-0.5 rounded-md shrink-0"
                              title={t("menschen.unknownLabelHint")}
                            >
                              {t("menschen.unknownLabel")}
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-gray-400 truncate flex items-center">
                          {entry.lastActivity ? <ActivityLine activity={entry.lastActivity} t={t} /> : <span className="text-gray-600">—</span>}
                        </div>
                      </div>

                      {/* 1146b: Fremd-Einträge bekommen statt Anruf-/Video-Buttons die
                           Inline-Aktion „Blockieren". „Chatten" ist weiterhin Mitte-Tap. */}
                      {isUnknown ? (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleBlockUnknown(entry); }}
                          className="flex items-center gap-1.5 px-3 py-2 text-orange-300 hover:text-white bg-orange-500/10 hover:bg-orange-500/30 rounded-lg transition-colors shrink-0 text-sm font-medium"
                          title={t("menschen.blockBtn")}
                          aria-label={t("menschen.blockBtn")}
                        >
                          <Ban size={14} />
                          <span className="max-[420px]:hidden">{t("menschen.blockBtn")}</span>
                        </button>
                      ) : (
                        /* Call buttons (Räume haben keine 1:1-Anruf-Knöpfe; 1021i: hideCallButtons pro Raum; 1021t: hideCallButtons pro Gruppe) */
                        !isRoom && !hiddenCallIds.has(entry.id) && !(entry.kind === "group" && hiddenGroupIds.has(entry.id)) && (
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
                        )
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

      {/* 1187: Reiter-Editor — Anlegen + Bearbeiten in einem Modal. */}
      <MenschenTabEditor
        open={tabEditorOpen}
        editing={tabEditorEditing}
        userTabCount={userTabCount}
        onClose={() => setTabEditorOpen(false)}
        onSave={handleSaveTab}
        onDelete={handleDeleteTab}
      />

      {/* 1188: Neue-Gruppe-Modal — Name eintragen + Mitglieder picken. */}
      {identity && (
        <NewGroupModal
          open={newGroupOpen}
          identity={identity}
          onClose={() => setNewGroupOpen(false)}
          onCreated={(groupId) => {
            setNewGroupOpen(false);
            setEntries(loadMenschenEntries());
            onCreateGroup?.(groupId);
          }}
        />
      )}
    </div>
  );
}

// ── 1187: Reiter-Bar-Bausteine ──────────────────────────────────────────────

function TabButton({
  tab, active, onClick, t,
}: {
  tab: MenschenTab | null;
  active: boolean;
  onClick: () => void;
  t: (k: string, p?: Record<string, unknown>) => string;
}) {
  if (!tab) return null;
  const label = tab.id === DEFAULT_TAB_ID
    ? t("menschen.tabs.activity")
    : tab.label.trim() || t("menschen.tabs.unnamed");
  return (
    <button
      onClick={onClick}
      className={`shrink-0 flex items-center gap-1.5 px-3 py-2 my-1 rounded-lg text-sm font-medium transition-colors border-b-2 ${
        active
          ? "text-white border-blue-500 bg-gray-800/50"
          : "text-gray-400 border-transparent hover:text-white hover:bg-gray-800/40"
      }`}
    >
      {tab.id === DEFAULT_TAB_ID && <Lock size={12} className="text-gray-500" aria-hidden="true" />}
      <span className="truncate max-w-[140px]">{label}</span>
    </button>
  );
}

function SortableTab({
  tab, active, onClick, onEdit, t,
}: {
  tab: MenschenTab;
  active: boolean;
  onClick: () => void;
  onEdit: () => void;
  t: (k: string, p?: Record<string, unknown>) => string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tab.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : undefined,
    opacity: isDragging ? 0.85 : 1,
  };
  const label = tab.label.trim() || t("menschen.tabs.unnamed");
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`shrink-0 flex items-stretch my-1 rounded-lg border-b-2 ${
        active ? "border-blue-500 bg-gray-800/50" : "border-transparent"
      }`}
      {...attributes}
    >
      <button
        onClick={onClick}
        {...listeners}
        className={`flex items-center gap-1.5 pl-3 pr-1 py-2 text-sm font-medium transition-colors rounded-l-lg ${
          active ? "text-white" : "text-gray-400 hover:text-white hover:bg-gray-800/40"
        }`}
      >
        <span className="truncate max-w-[140px]">{label}</span>
      </button>
      {active && (
        <button
          onClick={(e) => { e.stopPropagation(); onEdit(); }}
          title={t("menschen.menu.editActive")}
          aria-label={t("menschen.menu.editActive")}
          className="px-1.5 text-gray-400 hover:text-white rounded-r-lg"
        >
          <Pencil size={12} />
        </button>
      )}
    </div>
  );
}

function MenschenMenu({
  t, activeTab, userTabCount, onEditActive, onNewTab, onSortMode, onNewGroup,
}: {
  t: (k: string, p?: Record<string, unknown>) => string;
  activeTab: MenschenTab;
  userTabCount: number;
  onEditActive: () => void;
  onNewTab: () => void;
  onSortMode: (mode: MenschenSortMode) => void;
  onNewGroup?: () => void;
}) {
  const activeName = activeTab.id === DEFAULT_TAB_ID
    ? t("menschen.tabs.activity")
    : (activeTab.label.trim() || t("menschen.tabs.unnamed"));
  const canAddMore = userTabCount < MAX_USER_TABS;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          title={t("menschen.menu.title")}
          aria-label={t("menschen.menu.title")}
          className="p-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-full transition-colors"
        >
          <MoreVertical size={18} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="min-w-[240px] bg-gray-800 rounded-xl shadow-2xl p-2 border border-gray-700 z-50"
          sideOffset={8}
          align="end"
        >
          <DropdownMenu.Label className="px-2 py-2 text-xs font-semibold text-gray-500 uppercase tracking-wider">
            {t("menschen.menu.activeTab", { name: activeName })}
          </DropdownMenu.Label>

          <DropdownMenu.Item
            onClick={onEditActive}
            disabled={activeTab.id === DEFAULT_TAB_ID}
            className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed data-[disabled]:hover:bg-transparent data-[disabled]:hover:text-gray-200"
          >
            <Pencil size={16} />
            <span className="font-medium">{t("menschen.menu.editActive")}</span>
          </DropdownMenu.Item>

          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors">
              <ArrowDownAZ size={16} />
              <span className="font-medium flex-1">{t("menschen.menu.sort")}</span>
              <span className="text-xs text-gray-400 group-hover:text-blue-100">{t(SORT_LABEL_KEYS[activeTab.sortMode])}</span>
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                className="min-w-[180px] bg-gray-800 rounded-xl shadow-2xl p-2 border border-gray-700 z-50"
                sideOffset={4}
                alignOffset={-4}
              >
                {(["activity", "calls", "az", "za"] as const).map((m) => (
                  <DropdownMenu.Item
                    key={m}
                    onClick={() => onSortMode(m)}
                    className="group flex items-center gap-2 px-3 py-2 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
                  >
                    {activeTab.sortMode === m ? <Check size={14} /> : <span className="w-[14px]" aria-hidden="true" />}
                    <span className="font-medium">{t(SORT_LABEL_KEYS[m])}</span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>

          <DropdownMenu.Separator className="my-1 h-px bg-gray-700" />

          <DropdownMenu.Item
            onClick={onNewTab}
            disabled={!canAddMore}
            className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed data-[disabled]:hover:bg-transparent data-[disabled]:hover:text-gray-200"
          >
            <Plus size={16} />
            <span className="font-medium">{t("menschen.menu.newTab")}</span>
            <span className="ml-auto text-xs text-gray-500">{userTabCount}/{MAX_USER_TABS}</span>
          </DropdownMenu.Item>

          {onNewGroup && (
            <DropdownMenu.Item
              onClick={onNewGroup}
              className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
            >
              <UsersRound size={16} />
              <span className="font-medium">{t("menschen.menu.newGroup")}</span>
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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

// ── 1188: Neue-Gruppe-Modal ─────────────────────────────────────────────────

function NewGroupModal({
  open, identity, onClose, onCreated,
}: {
  open: boolean;
  identity: UserIdentity;
  onClose: () => void;
  onCreated: (groupId: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [contacts, setContacts] = useState(() => loadContacts());

  useEffect(() => {
    if (open) {
      setName("");
      setPicked(new Set());
      setContacts(loadContacts());
    }
  }, [open]);

  if (!open) return null;

  const togglePick = (aregolandId: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(aregolandId)) next.delete(aregolandId);
      else next.add(aregolandId);
      return next;
    });
  };

  const handleCreate = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const memberContacts = contacts.filter((c) => picked.has(c.aregolandId));
    const owner: GroupMember = {
      aregolandId: identity.aregolandId,
      displayName: identity.displayName,
      role: "owner",
    };
    const members: GroupMember[] = memberContacts.map((c) => ({
      aregolandId: c.aregolandId,
      displayName: c.displayName,
      role: "member",
    }));
    const meta = createGroup({ name: trimmedName, owner, members });
    // PersistedChat-Eintrag anlegen.
    savePersistedChat({
      id: meta.id,
      name: meta.name,
      avatarUrl: meta.avatar ?? "",
      isGroup: true,
      lastMessage: "",
      roomId: meta.id,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      sortKey: Date.now(),
      unreadCount: 0,
    });
    onCreated(meta.id);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center" onClick={onClose}>
      <div
        className="w-full sm:w-[480px] max-h-[80vh] bg-gray-900 border border-gray-800 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="px-4 py-3 flex items-center justify-between border-b border-gray-800">
          <h3 className="text-base font-bold text-white">{t("menschen.newGroup.title")}</h3>
          <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-white hover:bg-white/10 rounded-full">
            <X size={20} />
          </button>
        </header>
        <div className="px-4 py-3 border-b border-gray-800">
          <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
            {t("menschen.newGroup.nameLabel")}
          </label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("menschen.newGroup.namePlaceholder")}
            maxLength={40}
            autoFocus
            className="mt-1 w-full px-3 py-2 text-sm bg-gray-800 border border-gray-700 focus:border-blue-500 outline-none rounded-xl text-white"
          />
        </div>
        <div className="px-4 py-2 border-b border-gray-800">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
            {t("menschen.newGroup.membersLabel", { n: picked.size })}
          </p>
        </div>
        <ul className="flex-1 overflow-y-auto divide-y divide-gray-800/60">
          {contacts.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-gray-500">
              {t("menschen.newGroup.noContacts")}
            </li>
          )}
          {contacts.map((c) => {
            const isPicked = picked.has(c.aregolandId);
            return (
              <li key={c.aregolandId}>
                <button
                  onClick={() => togglePick(c.aregolandId)}
                  className="w-full px-4 py-3 flex items-center gap-3 hover:bg-gray-800/60 text-left transition-colors"
                >
                  <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
                    <span className="text-xs font-bold text-white select-none">{getInitials(c.displayName)}</span>
                  </div>
                  <p className="text-sm font-medium text-white truncate flex-1">{c.displayName}</p>
                  <span className={`shrink-0 w-5 h-5 rounded-md border-2 ${isPicked ? "bg-blue-600 border-blue-600" : "border-gray-600"} flex items-center justify-center transition-colors`}>
                    {isPicked && <Check size={12} className="text-white" />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <footer className="px-4 py-3 border-t border-gray-800 flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 bg-gray-800 hover:bg-gray-700 text-white rounded-xl font-medium text-sm"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={handleCreate}
            disabled={!name.trim()}
            className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white rounded-xl font-medium text-sm"
          >
            {t("menschen.newGroup.create")}
          </button>
        </footer>
      </div>
    </div>
  );
}
