import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Phone, Video, PhoneMissed, MessageSquare, Users, BellOff, X,
  Search, UserPlus, Ban, Lock, Share2,
} from "lucide-react";
import AppHeader from "./AppHeader";
import Button from "./Button";
import CrisisHelpCard from "./CrisisHelpCard";
import { isCrisisQuery } from "@/app/lib/crisis-help";
import { AddContactScreen } from "./AddContactScreen";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { isChildLocked } from "@/app/lib/child-lock";
import { loadMenschenEntries, type MenschenEntry, type MenschenLastActivity } from "@/app/lib/menschen";
import { getRoomFloatingSettings, loadHiddenCallingMemberIds } from "@/app/lib/menschen-rooms";
import { loadHiddenCallingGroupIds } from "@/app/lib/menschen-groups";
import { searchMenschen, totalHits, type MessageHit, type CallHit } from "@/app/lib/menschen-search";
import { loadContacts, blockContact, type StoredContact } from "@/app/auth/contacts";
import {
  type MenschenTab,
  DEFAULT_TAB_ID,
  loadTabs, loadActiveTabId, saveActiveTabId,
  entryMatchesFilter, sortByMode,
} from "@/app/lib/menschen-tabs";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import NoticeBox from "@/app/components/NoticeBox";
import { listSoftBlocks, formatBlockExpiry, type SoftBlock } from "@/app/lib/soft-blocks";
import { listSpaceBansForUser, type SpaceBan } from "@/app/lib/space-bans";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";

interface MenschenScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  /** 599d: Öffnet den EINEN universellen Scanner (Mein Konto → QR-Code) im Scan-Modus. */
  onScanQRCode?: () => void;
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
  /** 4.6: Avatar-Tap auf einen Floating-Raum-Eintrag öffnet das Raum-Profil. */
  onOpenRoomProfile?: (spaceId: string) => void;
  /** 1201: Avatar-Tap auf einen Person-Eintrag öffnet das ContactDetailModal auf App-Level. */
  onOpenContactDetail?: (entry: MenschenEntry) => void;
  /** 343a: Tap auf einen Kontakt-Anfrage-Eintrag öffnet den Antwort-Dialog. */
  onOpenContactRequest?: (entry: MenschenEntry) => void;
  /** 343b: Tap auf einen Empfehlungs-Eintrag öffnet den Empfehlungs-Dialog. */
  onOpenContactShare?: (entry: MenschenEntry) => void;
  /** 864: Tap auf einen Freigabe-Eintrag öffnet den Annehmen/Ablehnen-Dialog. */
  onOpenPendingShare?: (entry: MenschenEntry) => void;
  /** 1188: Nach „Neue Gruppe anlegen" — App.tsx routet in den Gruppen-Chat. */
  /** Inkrementiert bei externem Update (neue Nachricht, neuer Anruf) → Live-Refresh */
  entriesVersion?: number;
  /** Identität für AddContactScreen (QR/Shortcode-Generierung). */
  identity?: UserIdentity | null;
  /** Wird nach erfolgreichem Kontakt-Hinzufügen aus AddContactScreen aufgerufen. */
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
      <mark className="bg-warning-soft text-warning px-0.5 rounded">{text.slice(idx, idx + q.length)}</mark>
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
      <span className="flex items-center gap-1.5 text-danger truncate">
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
  onScanQRCode,
  onOpenSettings,
  onOpenHelp,
  onSelectEntry,
  onStartCall,
  onOpenChatAtMessage,
  onOpenRoomMessage,
  onOpenCallContact,
  onOpenGroupProfile,
  onOpenRoomProfile,
  onOpenContactDetail,
  onOpenContactRequest,
  onOpenContactShare,
  onOpenPendingShare,
  entriesVersion,
  identity,
  onContactAdded,
}: MenschenScreenProps) {
  // 1188/1201/4.6: Avatar-Tap-Verzweigung (Card 4.2) — Person öffnet
  // ContactDetailModal (1201), Gruppe öffnet Gruppen-Profil (1188), Raum
  // öffnet das Raum-Profil (4.6). Fällt sonst auf den Select-Pfad zurück.
  const onAvatarTap = useCallback((entry: MenschenEntry) => {
    // 343a: Kontakt-Anfrage-Einträge öffnen immer den Antwort-Dialog.
    if (entry.contactRequest && onOpenContactRequest) {
      onOpenContactRequest(entry);
      return;
    }
    // 343b: Empfehlungs-Einträge öffnen den Empfehlungs-Dialog (Anfragen/Verwerfen).
    if (entry.contactShare && onOpenContactShare) {
      onOpenContactShare(entry);
      return;
    }
    // 864: Freigabe-Einträge öffnen den Annehmen/Ablehnen-Dialog.
    if (entry.pendingShare && onOpenPendingShare) {
      onOpenPendingShare(entry);
      return;
    }
    if (entry.kind === "group" && onOpenGroupProfile) {
      onOpenGroupProfile(entry.id);
      return;
    }
    if (entry.kind === "person" && onOpenContactDetail) {
      onOpenContactDetail(entry);
      return;
    }
    if (entry.kind === "room" && onOpenRoomProfile) {
      onOpenRoomProfile(entry.roomId ?? entry.id);
      return;
    }
    onSelectEntry?.(entry);
  }, [onOpenGroupProfile, onOpenContactDetail, onOpenRoomProfile, onOpenContactRequest, onOpenContactShare, onOpenPendingShare, onSelectEntry]);
  const { t } = useTranslation();
  const [entries, setEntries] = useState<MenschenEntry[]>([]);
  // 1021i: Mitglieder von Räumen mit hideCallButtons → Anruf-Knöpfe in der Liste verbergen.
  const [hiddenCallIds, setHiddenCallIds] = useState<Set<string>>(() => new Set());
  // 1021t: Gruppen mit hideCallButtons → Anruf-Knöpfe der Gruppe in der Liste verbergen.
  const [hiddenGroupIds, setHiddenGroupIds] = useState<Set<string>>(() => new Set());
  // 1021s: Suche
  const [searchQuery, setSearchQuery] = useState("");
  // 1259: Lupe-Toggle im Header — Suchleiste nur sichtbar wenn aufgeklappt oder Query befüllt.
  const [searchOpen, setSearchOpen] = useState(false);
  // 1143b: Plus-Button öffnet die Kontakt-hinzufügen-Seite.
  // 358c: kein Dropdown und kein Bottom-Sheet mehr — der Plus-Knopf öffnet
  // direkt eine ganz normale Seite (AddContactScreen) mit drei aufklappbaren
  // Karten (+ Kontakt / Mein Code / Suchen).
  const [addContactOpen, setAddContactOpen] = useState(false);
  // 1146b: deviceIds der bekannten Kontakte — Listen-Einträge ausserhalb
  // dieser Menge bekommen die „Unbekannt"-Markierung. Refresh bei Kontakt-
  // Änderungen via 'aregoland-contacts-changed'.
  const [contactIds, setContactIds] = useState<Set<string>>(() => new Set(loadContacts().map((c) => c.deviceId)));
  // 1187: Reiter-System (4.3/4.4) — Tabs mit eigenem Filter + Sortier-Modus.
  // 471: Reiter-Auswahl + -Bearbeitung + Sortierung sind nach „Mein Konto →
  // Einstellungen → Menschen" gewandert. Hier werden Reiter nur noch GELESEN
  // (beim Öffnen frisch aus localStorage) und auf die Liste angewendet.
  const [tabs] = useState<MenschenTab[]>(() => loadTabs());
  const [activeTabId, setActiveTabId] = useState<string>(() => loadActiveTabId());
  // 1188: Neue-Gruppe-Modal.
  // Aktive Sperren (Soft-Blocks + Haus-Permanent-Banns) — aus den Einstellungen
  // hierher gewandert; erreichbar über das Drei-Punkte-Menü.
  const [blocksOpen, setBlocksOpen] = useState(false);

  useEffect(() => {
    setEntries(loadMenschenEntries());
    setHiddenCallIds(loadHiddenCallingMemberIds());
    setHiddenGroupIds(loadHiddenCallingGroupIds());
    setContactIds(new Set(loadContacts().map((c) => c.deviceId)));
  }, [entriesVersion]);

  useEffect(() => {
    const refresh = () => {
      setContactIds(new Set(loadContacts().map((c) => c.deviceId)));
      setEntries(loadMenschenEntries());
    };
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("aregoland-contact-requests-changed", refresh);
    window.addEventListener("aregoland-contact-shares-changed", refresh);
    // 864: offene Freigaben („X möchte etwas mit dir teilen") als Einträge einblenden.
    window.addEventListener("aregoland-pending-shares-changed", refresh);
    // 417u: Kind-Namen werden über linked_children überlagert — bei Namens-Änderung
    // (FamilyTab → reapplyChildProfilesToCache) die Liste neu aufbauen.
    window.addEventListener("aregoland-linked-children-updated", refresh);
    // 440ae: Neuer Anruf-Verlaufseintrag (auch bei geschlossenem Chat) → Liste
    // neu aufbauen, damit der zuletzt-Anruf-Marker / Verpasst-Zähler stimmt.
    window.addEventListener("aregoland-call-logged", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland-contact-requests-changed", refresh);
      window.removeEventListener("aregoland-contact-shares-changed", refresh);
      window.removeEventListener("aregoland-pending-shares-changed", refresh);
      window.removeEventListener("aregoland-linked-children-updated", refresh);
      window.removeEventListener("aregoland-call-logged", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // 471: Aktiven Reiter persistieren (ändert sich hier nur noch über den
  // Default-Fallback unten; die Auswahl selbst sitzt in den Einstellungen).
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
  const searchBarVisible = searchOpen || searchActive;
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

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={t("menschen.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        actions={[
          {
            id: "addContact",
            label: childLocked ? t("menschen.addContactDisabled") : t("menschen.addContactBtn"),
            icon: UserPlus,
            onClick: () => setAddContactOpen(true),
            disabled: childLocked,
            disabledLabel: t("menschen.addContactDisabled"),
          },
          {
            id: "search",
            label: searchBarVisible ? t("menschen.search.collapse") : t("menschen.search.expand"),
            icon: Search,
            active: searchBarVisible,
            onClick: () => {
              setSearchOpen((prev) => {
                const next = !prev;
                if (!next) setSearchQuery("");
                return next;
              });
            },
          },
          {
            id: "blocks",
            label: t("menschen.menu.blocks"),
            icon: Ban,
            onClick: () => setBlocksOpen(true),
            separatorBefore: true,
          },
        ]}
      />

      {/* 1259: Suchleiste — nur sichtbar wenn Lupe aktiv oder Query befüllt. */}
      {searchBarVisible && (
        <div className="px-3 py-2 bg-background border-b border-line">
          <div className="relative">
            <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("menschen.search.placeholder")}
              aria-label={t("menschen.search.ariaLabel")}
              className="w-full ps-9 pe-9 py-2 text-sm bg-surface text-fg placeholder:text-fg-muted border border-line focus:border-accent focus:outline-none rounded-xl transition-colors"
            />
            {searchActive && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setSearchQuery("")}
                aria-label={t("menschen.search.clear")}
                className="absolute end-2 top-1/2 -translate-y-1/2 w-7 h-7 text-fg-muted"
              >
                <X size={14} aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {searchActive && isCrisisQuery(searchQuery) ? (
          <div className="p-4">
            <CrisisHelpCard />
          </div>
        ) : searchActive && searchResults ? (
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
                <div className="bg-surface p-5 rounded-full mb-4">
                  <MessageSquare size={36} className="text-fg-muted" aria-hidden="true" />
                </div>
                <p className="text-base font-medium text-fg-muted mb-1">{t("menschen.empty")}</p>
                <p className="text-sm text-fg-muted max-w-xs">{t("menschen.emptyDesc")}</p>
              </div>
            ) : displayEntries.length === 0 ? (
              /* 1187: Reiter-Filter leert die Liste — eigener Leer-Zustand mit Hinweis. */
              <div className="flex flex-col items-center justify-center py-20 text-center px-8">
                <div className="bg-surface p-5 rounded-full mb-4">
                  <Search size={36} className="text-fg-muted" aria-hidden="true" />
                </div>
                <p className="text-base font-medium text-fg-muted mb-1">{t("menschen.tabEmpty")}</p>
                <p className="text-sm text-fg-muted max-w-xs">{t("menschen.tabEmptyDesc")}</p>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {displayEntries.map((entry) => {
                  const initials = getInitials(entry.name);
                  const isRoom = entry.kind === "room";
                  const roomMuted = isRoom && entry.roomId
                    ? getRoomFloatingSettings(entry.roomId).notifications === "muted"
                    : false;
                  // roomColor ist Inhalt (der Raum traegt seine Farbe) — der
                  // Fallback gehoert dazu. rollen-umbau: nicht anfassen
                  const avatarGradient = isRoom
                    ? (entry.roomColor ?? "from-purple-600 to-purple-400")
                    : "from-blue-600 to-blue-400"; /* rollen-umbau: nicht anfassen — Raum-/Kontakt-Farbe ist Inhalt */
                  // 343a: Eingehende Kontakt-Anfrage — eigener Marker, hat Vorrang
                  // vor der „Unbekannt"-Markierung.
                  const isRequest = entry.contactRequest === true;
                  // 343b: Empfehlung — eigener Marker, hat Vorrang vor „Unbekannt",
                  // aber eine echte Anfrage (isRequest) geht vor.
                  const isShare = !isRequest && entry.contactShare === true;
                  // 864: eingehende Freigabe („X möchte etwas mit dir teilen") — grüner
                  // Marker, nach Anfrage/Empfehlung, vor „Unbekannt".
                  const isPendingShare = !isRequest && !isShare && entry.pendingShare === true;
                  // 1146b: Fremd-Markierung — Person-Einträge, deren Aregoland-ID
                  // nicht in den Kontakten steht. Gruppen/Räume sind nie „unbekannt".
                  const isUnknown = !isRequest && !isShare && !isPendingShare && entry.kind === "person" && !contactIds.has(entry.id);
                  // 1201: Ungelesen/Verpasst-Markierung (Card 4.2). Rote 4px-
                  // Akzent-Linie + dezent roter Hintergrund + Counter-Badge.
                  // Rot gewinnt gegenüber Orange (Fremd-Markierung) wenn beides
                  // zutrifft — dringender Status.
                  // 448u: Verpasste Anrufe als EIGENE Anzeige, nicht mehr im
                  // Ungelesen-Zähler versteckt. Zähler-Badge = nur Nachrichten,
                  // Telefon-Marker (unten am Avatar) = verpasste Anrufe. Beide
                  // lassen die rote Zeilen-Markierung greifen und verschwinden
                  // beim Öffnen des Chats (clearChatUnread + markMissedCallsSeen).
                  const hasMissedCall = entry.missedCallCount > 0;
                  const hasUnseen = entry.unreadCount > 0 || hasMissedCall;
                  const badgeLabel = entry.unreadCount > 99 ? "99+" : String(entry.unreadCount);
                  const rowBg = isRequest
                    ? "bg-icon-violet-soft"
                    : isShare
                      ? "bg-icon-cyan-soft"
                      : isPendingShare
                        ? "bg-icon-green-soft"
                        : hasUnseen
                          ? "bg-danger-soft"
                          : isUnknown
                            ? "bg-warning-soft"
                            : "";
                  return (
                    <li
                      key={entry.id}
                      className={`relative flex items-center gap-3 px-4 py-3 hover:bg-surface active:bg-surface transition-colors ${rowBg}`}
                    >
                      {/* 1201: rote 4px-Akzent-Linie bei Ungelesen/Verpasst (Card 4.2). */}
                      {/* 1146b: orange 4px-Linie bei Fremd-Einträgen — rot überschreibt orange. */}
                      {/* 343a: violette 4px-Linie bei Kontakt-Anfragen — hat Vorrang. */}
                      {/* 343b: sky-blaue 4px-Linie bei Empfehlungen — nach Anfrage, vor Unbekannt. */}
                      {isRequest ? (
                        <span aria-hidden="true" className="absolute start-0 top-0 bottom-0 w-1 bg-icon-violet-solid" />
                      ) : isShare ? (
                        <span aria-hidden="true" className="absolute start-0 top-0 bottom-0 w-1 bg-icon-cyan-solid" />
                      ) : isPendingShare ? (
                        <span aria-hidden="true" className="absolute start-0 top-0 bottom-0 w-1 bg-icon-green-solid" />
                      ) : hasUnseen ? (
                        <span aria-hidden="true" className="absolute start-0 top-0 bottom-0 w-1 bg-danger" />
                      ) : isUnknown ? (
                        <span aria-hidden="true" className="absolute start-0 top-0 bottom-0 w-1 bg-warning" />
                      ) : null}
                      {/* Avatar */}
                      <div className="relative shrink-0">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
                          aria-label={t("menschen.openProfile", { name: entry.name })}
                          className={`w-12 h-12 rounded-full overflow-hidden bg-gradient-to-br ${avatarGradient} flex items-center justify-center border-2 border-transparent hover:border-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                        >
                          {entry.avatar ? (
                            <ImageWithFallback src={entry.avatar} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <span className="text-sm font-bold text-fg select-none">{initials}</span>
                          )}
                        </button>
                        {isRoom && (
                          <span
                            className="absolute -bottom-0.5 -end-0.5 w-5 h-5 rounded-full bg-icon-violet-solid border-2 border-line flex items-center justify-center"
                            title={t("menschen.roomMarker")}
                            aria-label={t("menschen.roomMarker")}
                          >
                            <Users size={10} className="text-fg" aria-hidden="true" />
                          </span>
                        )}
                        {roomMuted && (
                          <span
                            className="absolute -top-0.5 -end-0.5 w-4 h-4 rounded-full bg-surface-2 border-2 border-line flex items-center justify-center"
                            title={t("menschen.roomMuted")}
                            aria-label={t("menschen.roomMuted")}
                          >
                            <BellOff size={8} className="text-fg-muted" aria-hidden="true" />
                          </span>
                        )}
                        {/* 1201/448u: Counter-Badge mit 99+-Cap — nur ungelesene Nachrichten. */}
                        {entry.unreadCount > 0 && (
                          <span
                            className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-danger border-2 border-line text-danger-fg text-[10px] font-bold leading-none flex items-center justify-center"
                            aria-label={t("menschen.unseenBadge", { n: entry.unreadCount })}
                            title={t("menschen.unseenBadge", { n: entry.unreadCount })}
                          >
                            {badgeLabel}
                          </span>
                        )}
                        {/* 448u: Eigener Verpasst-Anruf-Marker (Telefon-Icon, rot) am
                            unteren Avatar-Rand — getrennt vom Nachrichten-Zähler, damit
                            ein verpasster Anruf als Anruf erkennbar bleibt. Nur Personen
                            haben verpasste Anrufe; Räume belegen die Ecke (Users-Icon)
                            ohnehin nicht mit Anruf-Markern. */}
                        {hasMissedCall && (
                          <span
                            className="absolute -bottom-0.5 -end-0.5 w-5 h-5 rounded-full bg-danger border-2 border-line flex items-center justify-center"
                            aria-label={t("menschen.missedCallBadge", { n: entry.missedCallCount })}
                            title={t("menschen.missedCallBadge", { n: entry.missedCallCount })}
                          >
                            <PhoneMissed size={10} className="text-fg" aria-hidden="true" />
                          </span>
                        )}
                      </div>

                      {/* Name + last activity — der Mitte-Tap öffnet den Chat (echter Knopf).
                           343a: Bei Kontakt-Anfragen öffnet er stattdessen den Antwort-Dialog. */}
                      <button
                        type="button"
                        onClick={() => (isRequest || isShare || isPendingShare ? onAvatarTap(entry) : onSelectEntry?.(entry))}
                        aria-label={isRequest ? t("menschen.contactRequestOpen", { name: entry.name }) : isShare ? t("menschen.contactShareOpen", { name: entry.name }) : isPendingShare ? t("menschen.pendingShareOpen", { name: entry.name }) : t("menschen.openChat", { name: entry.name })}
                        className="flex-1 min-w-0 text-start rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-semibold text-fg truncate">{entry.name}</h3>
                          {isRequest && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider bg-icon-violet-soft text-icon-violet border border-icon-violet/30 px-1.5 py-0.5 rounded-md shrink-0"
                              title={t("menschen.contactRequestHint")}
                            >
                              {t("menschen.contactRequestLabel")}
                            </span>
                          )}
                          {isShare && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider bg-icon-cyan-soft text-icon-cyan border border-icon-cyan/30 px-1.5 py-0.5 rounded-md shrink-0"
                              title={t("menschen.contactShareHint")}
                            >
                              {t("menschen.contactShareLabel")}
                            </span>
                          )}
                          {isPendingShare && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider bg-icon-green-soft text-icon-green border border-icon-green/30 px-1.5 py-0.5 rounded-md shrink-0"
                              title={t("menschen.pendingShareHint")}
                            >
                              {t("menschen.pendingShareLabel")}
                            </span>
                          )}
                          {isUnknown && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider bg-warning-soft text-warning border border-warning/30 px-1.5 py-0.5 rounded-md shrink-0"
                              title={t("menschen.unknownLabelHint")}
                            >
                              {t("menschen.unknownLabel")}
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-fg-muted truncate flex items-center">
                          {entry.lastActivity ? <ActivityLine activity={entry.lastActivity} t={t} /> : <span className="text-fg-muted">—</span>}
                        </div>
                      </button>

                      {/* 343a: Kontakt-Anfragen bekommen statt Anruf-Knöpfen die
                           Inline-Aktion „Antworten" — öffnet den Ja/Nein/Blockieren-Dialog. */}
                      {isRequest ? (
                        <button
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
                          className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-icon-violet hover:text-fg bg-icon-violet-soft hover:bg-icon-violet-soft rounded-lg transition-colors shrink-0 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          title={t("menschen.contactRequestAnswer")}
                          aria-label={t("menschen.contactRequestOpen", { name: entry.name })}
                        >
                          <UserPlus size={16} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.contactRequestAnswer")}</span>
                        </button>
                      ) : isShare ? (
                        <button
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
                          className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-icon-cyan hover:text-fg bg-icon-cyan-soft hover:bg-icon-cyan-soft rounded-lg transition-colors shrink-0 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          title={t("menschen.contactShareView")}
                          aria-label={t("menschen.contactShareOpen", { name: entry.name })}
                        >
                          <UserPlus size={16} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.contactShareView")}</span>
                        </button>
                      ) : isPendingShare ? (
                        <button
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
                          className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-icon-green hover:text-fg bg-icon-green-soft hover:bg-icon-green-soft rounded-lg transition-colors shrink-0 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          title={t("menschen.pendingShareView")}
                          aria-label={t("menschen.pendingShareOpen", { name: entry.name })}
                        >
                          <Share2 size={16} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.pendingShareView")}</span>
                        </button>
                      ) : isUnknown ? (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleBlockUnknown(entry); }}
                          className="flex items-center gap-1.5 px-3 py-2 text-warning hover:text-fg bg-warning-soft hover:bg-warning-soft rounded-lg transition-colors shrink-0 text-sm font-medium"
                          title={t("menschen.blockBtn")}
                          aria-label={t("menschen.blockBtn")}
                        >
                          <Ban size={14} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.blockBtn")}</span>
                        </button>
                      ) : (
                        /* Call buttons (Räume haben keine 1:1-Anruf-Knöpfe; 1021i: hideCallButtons pro Raum; 1021t: hideCallButtons pro Gruppe) */
                        !isRoom && !hiddenCallIds.has(entry.id) && !(entry.kind === "group" && hiddenGroupIds.has(entry.id)) && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={(e) => { e.stopPropagation(); onStartCall?.(entry, "audio"); }}
                              className="p-2.5 text-fg-muted hover:text-fg hover:bg-accent-soft active:bg-accent-soft rounded-full transition-colors"
                              title={t("menschen.callBtn")}
                              aria-label={t("menschen.callBtn")}
                            >
                              <Phone size={18} aria-hidden="true" />
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); onStartCall?.(entry, "video"); }}
                              className="p-2.5 text-fg-muted hover:text-fg hover:bg-accent-soft active:bg-accent-soft rounded-full transition-colors"
                              title={t("menschen.videoBtn")}
                              aria-label={t("menschen.videoBtn")}
                            >
                              <Video size={18} aria-hidden="true" />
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

      {/* 1143b/358c: Plus-Button → AddContactScreen (Vollbild-Seite). Auf Kind-Konten
          ist der Button disabled — defensiver Child-Lock-Check zusätzlich im Screen selbst, vgl. 4.9 */}
      <AddContactScreen
        open={addContactOpen}
        onClose={() => setAddContactOpen(false)}
        identity={identity ?? null}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onScanQRCode={onScanQRCode ? () => { setAddContactOpen(false); onScanQRCode(); } : undefined}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        onContactAdded={(c) => {
          onContactAdded?.(c);
          setEntries(loadMenschenEntries());
        }}
      />

      {/* Aktive Sperren — Sheet aus dem Drei-Punkte-Menü. */}
      <ActiveBlocksSheet
        open={blocksOpen}
        onClose={() => setBlocksOpen(false)}
        identity={identity ?? null}
        t={t}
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
        <div className="bg-surface p-5 rounded-full mb-4">
          <Search size={32} className="text-fg-muted" />
        </div>
        <p className="text-base font-medium text-fg-muted mb-1">{t("menschen.search.emptyHeader")}</p>
        <p className="text-sm text-fg-muted max-w-xs">{t("menschen.search.emptyDesc", { q: query })}</p>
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
        <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wider">{title}</h3>
        <span className="text-[10px] font-semibold bg-surface text-fg-muted px-1.5 py-0.5 rounded">{count}</span>
      </header>
      <ul className="divide-y divide-line">{children}</ul>
    </section>
  );
}

function EntryHitRow({ entry, query, t, onSelect }: { entry: MenschenEntry; query: string; t: (k: string, p?: Record<string, unknown>) => string; onSelect?: (e: MenschenEntry) => void }) {
  const initials = getInitials(entry.name);
  const isRoom = entry.kind === "room";
  const avatarGradient = isRoom ? (entry.roomColor ?? "from-purple-600 to-purple-400") : "from-blue-600 to-blue-400"; /* rollen-umbau: nicht anfassen — roomColor ist Inhalt */
  return (
    <li
      role="button"
      tabIndex={0}
      onClick={() => onSelect?.(entry)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect?.(entry); } }}
      aria-label={t("menschen.openChat", { name: entry.name })}
      className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface active:bg-surface cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      <div className="relative shrink-0">
        <div className={`w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br ${avatarGradient} flex items-center justify-center`}>
          {entry.avatar ? (
            <ImageWithFallback src={entry.avatar} alt={entry.name} className="w-full h-full object-cover" />
          ) : (
            <span className="text-xs font-bold text-fg select-none">{initials}</span>
          )}
        </div>
        {isRoom && (
          <span className="absolute -bottom-0.5 -end-0.5 w-4 h-4 rounded-full bg-icon-violet-solid border-2 border-line flex items-center justify-center">
            <Users size={8} className="text-fg" aria-hidden="true" />
          </span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-fg truncate">{highlight(entry.name, query)}</p>
        <p className="text-xs text-fg-muted truncate">{t(`menschen.kinds.${entry.kind === "person" ? "person" : entry.kind === "group" ? "group" : "room"}`)}</p>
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
  const avatarGradient = isRoom ? "from-purple-600 to-purple-400" : "from-blue-600 to-blue-400"; /* rollen-umbau: nicht anfassen — Raum-Farbe ist Inhalt */
  const tap = () => {
    if (isRoom && hit.channelId) onOpenRoomMessage?.(hit.entryId, hit.channelId, hit.messageId);
    else onOpenChatAtMessage?.(hit.entryId, hit.messageId);
  };
  const senderLabel = hit.kind === "direct"
    ? (hit.sender === "me" ? t("menschen.search.senderMe") : hit.chatName)
    : hit.sender;
  return (
    <li
      role="button"
      tabIndex={0}
      onClick={tap}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tap(); } }}
      aria-label={t("menschen.openChat", { name: hit.chatName })}
      className="flex items-start gap-3 px-4 py-2.5 hover:bg-surface active:bg-surface cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      <div className={`shrink-0 w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br ${avatarGradient} flex items-center justify-center`}>
        {hit.chatAvatar ? (
          <ImageWithFallback src={hit.chatAvatar} alt={hit.chatName} className="w-full h-full object-cover" />
        ) : (
          <span className="text-xs font-bold text-fg select-none">{initials}</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-fg truncate">{hit.chatName}</p>
          {hit.timestamp > 0 && (
            <span className="text-[10px] text-fg-muted shrink-0">{formatRelativeTime(hit.timestamp, t)}</span>
          )}
        </div>
        <p className="text-xs text-fg-muted truncate">
          <span className="text-fg-muted">{senderLabel}: </span>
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
  const iconColor = c.direction === "missed" ? "text-danger" : "text-fg-muted";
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
      role="button"
      tabIndex={0}
      onClick={() => onOpenCallContact?.(c.contactId, c.contactName, c.contactAvatar ?? "")}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenCallContact?.(c.contactId, c.contactName, c.contactAvatar ?? ""); } }}
      aria-label={t("menschen.openProfile", { name: c.contactName })}
      className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface active:bg-surface cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
        {c.contactAvatar ? (
          <ImageWithFallback src={c.contactAvatar} alt={c.contactName} className="w-full h-full object-cover" />
        ) : (
          <span className="text-xs font-bold text-fg select-none">{initials}</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-fg truncate">{highlight(c.contactName, query)}</p>
        <div className="flex items-center gap-1.5 text-xs text-fg-muted truncate">
          <Icon size={12} className={`shrink-0 ${iconColor}`} aria-hidden="true" />
          <span className="truncate">
            {directionLabel} · {typeLabel} · {dateStr}, {timeStr}{dur ? ` · ${dur}` : ""}
          </span>
        </div>
      </div>
    </li>
  );
}

// ── Aktive Sperren — Soft-Blocks + Haus-Permanent-Banns (1176/1208) ─────────
//
// Aus „Mein Konto → Einstellungen" (SoftBlocksSection) hierher gewandert:
// erreichbar über das Drei-Punkte-Menü im Menschen-Header. Lädt beim Öffnen
// die aktiven Sperren für den eigenen Account; leer → ruhiger Leer-Zustand.
// Permanent-Banns sind über EUDI-Hash gespiegelt — ein abgespaltenes Zweit-
// Profil sieht hier ebenfalls den Bann der Haupt-ID.

const SPACES_STORAGE_KEY = "aregoland_spaces";

function loadSpaceNamesFromStorage(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_STORAGE_KEY) ?? "[]");
    const map: Record<string, string> = {};
    if (Array.isArray(raw)) {
      for (const s of raw) {
        if (s && typeof s.id === "string" && typeof s.name === "string") {
          map[s.id] = s.name;
        }
      }
    }
    return map;
  } catch { return {}; }
}

function ActiveBlocksSheet({
  open, onClose, identity, t,
}: {
  open: boolean;
  onClose: () => void;
  identity: UserIdentity | null;
  t: (k: string, p?: Record<string, unknown>) => string;
}) {
  const [blocks, setBlocks] = useState<SoftBlock[]>([]);
  const [bans, setBans] = useState<SpaceBan[]>([]);
  const [loaded, setLoaded] = useState(false);
  const spaceNames = useMemo(() => (open ? loadSpaceNamesFromStorage() : {}), [open]);

  useEffect(() => {
    if (!open) return;
    if (!identity) { setLoaded(true); return; }
    let cancelled = false;
    setLoaded(false);
    // Eigene Sperren lesen — der Server gibt die vollen Datensätze nur an den
    // Betroffenen selbst heraus (240b/B2), darum signierte Abfrage.
    const auth = { callerId: identity.deviceId, signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    const reload = () => {
      Promise.all([
        listSoftBlocks(identity.deviceId, auth),
        listSpaceBansForUser(identity.deviceId, auth),
      ]).then(([softRes, banList]) => {
        if (cancelled) return;
        setBlocks(softRes.blocks);
        setBans(banList);
        setLoaded(true);
      });
    };
    reload();
    // 1208 (Audit 6.71): Setzt/widerruft ein Admin einen Permanent-Bann,
    // schickt der Server einen Live-Push, den der Inbox-Listener als
    // CustomEvent weiterreicht — offene Liste sofort neu laden.
    const onBanChanged = () => reload();
    window.addEventListener("aregoland-space-ban-changed", onBanChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("aregoland-space-ban-changed", onBanChanged);
    };
  }, [open, identity]);

  const empty = loaded && blocks.length === 0 && bans.length === 0;

  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      size="lg"
      padding="none"
      className="flex flex-col overflow-hidden"
      ariaLabel={t("menschen.blocks.title") as string}
    >
      <header className="px-4 py-3 flex items-center justify-between border-b border-line">
        <DialogTitle className="text-base font-bold text-fg">{t("menschen.blocks.title")}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} className="text-fg-muted" aria-label={t("common.close")}>
          <X size={20} aria-hidden="true" />
        </Button>
      </header>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {!loaded && (
          <p className="py-8 text-center text-sm text-fg-muted">{t("common.loading")}</p>
        )}
        {empty && (
          <p className="py-8 text-center text-sm text-fg-muted">{t("menschen.blocks.empty")}</p>
        )}
        {loaded && !empty && (
          <>
            <p className="text-xs text-fg-muted leading-relaxed">{t("menschen.blocks.hint")}</p>
            {bans.map((b) => (
              <NoticeBox key={b.id} tone="danger" icon={<Ban size={14} />}>
                <span className="font-semibold">
                  {t("menschen.blocks.banLabel", { space: spaceNames[b.space_id] ?? b.space_id })}
                </span>
                <div className="text-fg-muted mt-1">{t("menschen.blocks.banSetAt", { date: formatBlockExpiry(b.set_at) })}</div>
                <div className="text-fg-muted">{t("menschen.blocks.banHint")}</div>
              </NoticeBox>
            ))}
            {blocks.map((b) => (
              <NoticeBox key={b.id} tone="danger" icon={<Lock size={14} />}>
                <span className="font-semibold">{t(`menschen.blocks.scope_${b.scope}`)}</span>
                <div className="text-fg-muted mt-1">{t("menschen.blocks.expiresAt", { date: formatBlockExpiry(b.expires_at) })}</div>
                {b.reason && (
                  <div className="text-fg-muted mt-1">{t("menschen.blocks.reason")}: {b.reason}</div>
                )}
              </NoticeBox>
            ))}
          </>
        )}
      </div>
    </AdaptiveSheet>
  );
}
