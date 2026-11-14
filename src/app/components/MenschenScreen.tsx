import { formatClock, formatDate } from "@/app/lib/clock-format";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useTranslation } from "@/i18n/react";
import i18n from "@/i18n/i18n";
import {
  Phone, Video, PhoneMissed, MessageSquare, Users, BellOff,
  Search, UserPlus, Ban, Share2, Trash2, X, Home, PhoneIncoming, PhoneOutgoing, CalendarOff,
} from "lucide-react";
import { useSendingRead } from "@/app/hooks/use-sending-state";
import { readUndeliveredChats } from "@/app/lib/sending-read";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import AppHeader, { FLUSH_EDGE, SCREEN_EDGE } from "./AppHeader";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { PEOPLE_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import Badge from "./Badge";
import { identityIdOfConversation, shownPlaceOf } from "@/app/lib/identities/identity-place";
import Button from "./Button";
import TextField from "./TextField";
import CrisisHelpCard from "./CrisisHelpCard";
import { isCrisisQuery } from "@/app/lib/crisis-help";
import { AddContactScreen } from "./AddContactScreen";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { isChildLocked } from "@/app/lib/child-lock";
import { loadMenschenEntries, guardianBitteEntry, sortMenschenEntries, type MenschenEntry, type MenschenLastActivity } from "@/app/lib/menschen";
import { useGuardianBitten } from "@/app/hooks/use-guardian-bitten";
import { useContactAbsences } from "@/app/hooks/use-contact-absence";
import { formatAbsenceDay, type ShownAbsence } from "@/app/lib/contact-absence";
import { openCallbacks } from "@/app/lib/callback-request";
import { loadHistory, loadPersistedChats } from "@/app/lib/chats";
import GuardianBitteStateLine from "./GuardianBitteStateLine";
import GuardianBitteSheet from "./GuardianBitteSheet";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import { getRoomFloatingSettings, loadHiddenCallingMemberIds } from "@/app/lib/menschen-rooms";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { searchMenschen, totalHits, type MessageHit, type CallHit } from "@/app/lib/menschen-search";
import { loadContacts, blockContact, type StoredContact } from "@/app/auth/contacts";
import {
  type MenschenTab,
  DEFAULT_TAB_ID,
  loadTabs, loadActiveTabId, saveActiveTabId,
  entryMatchesFilter, sortByMode,
} from "@/app/lib/menschen-tabs";
import { type UserIdentity } from "@/app/auth/identity";
import { spaceSurfacePaint, type SpaceTextColor } from "@/app/lib/space-text-color";

interface MenschenScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  /** 599d: Öffnet den EINEN universellen Scanner (Mein Konto → QR-Code) im Scan-Modus. */
  onScanQRCode?: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** 4873m (0.1.120): the person whose chat or details stand open beside the list — their row is marked. */
  openEntryId?: string | null;
  onSelectEntry?: (entry: MenschenEntry) => void;
  onStartCall?: (entry: MenschenEntry, type: "audio" | "video") => void;
  /** Tap auf Nachricht-Treffer aus einem Direkt-/Gruppenchat — öffnet Chat mit Scroll zur Position. */
  onOpenChatAtMessage?: (entryId: string, messageId: string) => void;
  /** Tap auf Nachricht-Treffer aus einem Raum (Space) — öffnet Raum mit Channel/Scroll. */
  onOpenRoomMessage?: (spaceId: string, channelId: string, messageId: string) => void;
  /** Tap auf Anruf-Treffer — öffnet Profil/Chat des Kontakts. */
  onOpenCallContact?: (contactId: string, name: string, avatar: string) => void;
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
  /**
   * 3641g: „Entfernen" on a „Gelöschtes Konto" row — the same full removal as
   * „Kontakt löschen" (`purgeContactEverywhere`, carried to the own devices).
   */
  onRemoveDeletedAccount?: (entry: MenschenEntry) => void;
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

/**
 * Fläche hinter dem Avatar, wenn kein Bild da ist.
 *
 * Ein Raum trägt seine EIGENE Banner-Farbe (`roomColor`, aus den Haus-Vorgaben)
 * — das ist Inhalt und bleibt es. Gespeichert wird sie seit der Farb-Auswahl
 * aber als Ton-Name, nicht mehr als Verlauf (0.1.42), darum wird sie hier als
 * voll-deckender Palette-Ton gezeichnet: `bg-gradient-to-br blue` gibt es als
 * Klasse nicht, die Fläche blieb damit leer. `toPaletteTone` verträgt beides —
 * ein Bestands-Verlauf wird auf seinen Ton abgebildet. Alles ohne eigene Farbe
 * zieht aus der Icon-Palette (0.1.2): Räume violett wie ihr Raum-Marker,
 * Personen blau wie die Anruf-Zeile.
 *
 * Die Aufschrift ist weiss — die gewaehlte Schriftfarbe des Hauses (0.1.42)
 * gilt NUR auf der Flaeche, die auch seine Farbe traegt. Auf dem violetten
 * Rueckfall und bei Personen setzen WIR die Farbe, und dort bleibt es bei der
 * dokumentierten Paarung aus 0.1.2 (das ist dieselbe Trennung wie beim
 * Haus-Marker in `DayView`). Sonst zoege eine dunkle Wahl die Aufschrift auf
 * einer Flaeche mit, die das Haus nie gewaehlt hat.
 */
function avatarSurfaceFor(isRoom: boolean, roomColor?: string, roomTextColor?: SpaceTextColor): string {
  if (!isRoom) return "bg-icon-blue-solid text-white";
  return roomColor ? spaceSurfacePaint(roomColor, roomTextColor).className : "bg-icon-violet-solid text-white";
}

/** The House's free colour (4319) has no class — it comes as a style. */
function avatarStyleFor(isRoom: boolean, roomColor?: string): CSSProperties | undefined {
  return isRoom && roomColor ? spaceSurfacePaint(roomColor, undefined).style : undefined;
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
  const time = formatClock(date);
  if (isYesterday) return `${t("menschen.yesterday")}, ${time}`;
  return formatDate(date, { day: "2-digit", month: "2-digit", year: "2-digit" }) + `, ${time}`;
}

function formatTimeOfDay(ts: number): string {
  return formatClock(ts);
}

function highlight(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  // 2943: the app language, not a fixed German locale. And lower-casing can
  // change the length (e.g. "İ"); then the index from the lowered text does
  // not point into the original — no mark rather than a wrong one.
  const lang = i18n.language || undefined;
  const lower = text.toLocaleLowerCase(lang);
  const needle = q.toLocaleLowerCase(lang);
  if (lower.length !== text.length || needle.length !== q.length) return text;
  const idx = lower.indexOf(needle);
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-warning-soft text-warning px-0.5 rounded">{text.slice(idx, idx + needle.length)}</mark>
      {text.slice(idx + needle.length)}
    </>
  );
}

function ActivityLine({ activity, t, undelivered = false }: {
  activity: MenschenLastActivity;
  t: (k: string, p?: Record<string, unknown>) => string;
  /**
   * 1834 (0.1.68): a sending of mine in this chat is not delivered. It stands
   * in place of the preview for as long as it is so — otherwise not arriving
   * vanishes the moment nobody opens the chat again (**P16**). Only while it is
   * the chat's newest message: anything since goes first (4112). No reason, no
   * row marking, no counter: those say „the other one sent something".
   */
  undelivered?: boolean;
}) {
  if (activity.type === "message") {
    if (undelivered) {
      return (
        <span className="flex items-center gap-1.5 text-danger truncate">
          <X size={12} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{t("menschen.notDelivered")}</span>
        </span>
      );
    }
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

/**
 * 1827: the second line instead of the last message — an open request to call
 * back („Bittet um Rückruf" / „Rückruf-Bitte wartet"), else the contact's
 * absence („Ab <d> nicht erreichbar" before, „Nicht erreichbar bis <d>" during).
 * No mark, no counter: no notification belongs to the absence.
 */
function PersonStateLine({ callback, absence, t }: {
  callback: "mine" | "theirs" | null;
  absence: ShownAbsence | null;
  t: (k: string, p?: Record<string, unknown>) => string;
}) {
  const [Icon, text] = callback === "theirs"
    ? [PhoneIncoming, t("absence.callbackAsks")]
    : callback === "mine"
      ? [PhoneOutgoing, t("absence.callbackWaiting")]
      : absence
        ? [CalendarOff, absence.running
            ? t("absence.listRunning", { d: formatAbsenceDay(absence.absence.until, i18n.language) })
            : t("absence.listUpcoming", { d: formatAbsenceDay(absence.absence.from, i18n.language) })]
        : [null, ""];
  if (!Icon) return null;
  return (
    <span className="flex items-center gap-1.5 truncate">
      <Icon size={12} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{text}</span>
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
  openEntryId = null,
  onStartCall,
  onOpenChatAtMessage,
  onOpenRoomMessage,
  onOpenCallContact,
  onOpenRoomProfile,
  onOpenContactDetail,
  onOpenContactRequest,
  onOpenContactShare,
  onOpenPendingShare,
  onRemoveDeletedAccount,
  entriesVersion,
  identity,
  onContactAdded,
}: MenschenScreenProps) {
  // 1834 (0.1.68): in welchen Chats eine eigene Sendung nicht zugestellt ist.
  const undeliveredChats = useSendingRead(
    // Neu gelesen auch, wenn die Liste neu lädt: hat der andere inzwischen
    // geschrieben, geht seine Nachricht in der Zeile vor.
    `menschen|${entriesVersion ?? ""}`,
    (now) => readUndeliveredChats(now),
    { chatIds: new Set<string>(), nextChangeAt: null },
  );
  const isUndelivered = useMemo(() => {
    const ids = [...undeliveredChats.chatIds];
    if (ids.length === 0) return () => false;
    const index = buildDeliveryIndex();
    return (entryId: string) => ids.some((id) => id === entryId || index.sameAccount(id, entryId));
  }, [undeliveredChats]);
  // 1188/1201/4.6: Avatar-Tap-Verzweigung (Card 4.2) — Person öffnet
  // ContactDetailModal (1201), Gruppe öffnet Gruppen-Profil (1188), Raum
  // öffnet das Raum-Profil (4.6). Fällt sonst auf den Select-Pfad zurück.
  const onAvatarTap = useCallback((entry: MenschenEntry) => {
    // 2758: Die Zeile einer Bitte an die Verwalter öffnet ihr Blatt (0.1.73).
    if (entry.guardianBitte) {
      setBitteSheetId(entry.id);
      return;
    }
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
    // 2943 (K LOW 9): the `group` branch is gone — groups live only in the
    // circle since 1039e, `buildMenschenEntries` never yields one here.
    if (entry.kind === "person" && onOpenContactDetail) {
      onOpenContactDetail(entry);
      return;
    }
    if (entry.kind === "room" && onOpenRoomProfile) {
      onOpenRoomProfile(entry.roomId ?? entry.id);
      return;
    }
    onSelectEntry?.(entry);
  }, [onOpenContactDetail, onOpenRoomProfile, onOpenContactRequest, onOpenContactShare, onOpenPendingShare, onSelectEntry]);
  const { t } = useTranslation();
  // 4433ae (0.1.116): the entries are read from the open store synchronously — in
  // the first frame, so no „Noch keine Aktivität" flashes before the list.
  const [listEntries, setEntries] = useState<MenschenEntry[]>(() => loadMenschenEntries());
  // 2758 (0.1.74 → 0.1.73): Die Kontakt-Bitten eines Kindes an seine
  // Verwalter stehen als Zeile des gescannten Menschen — der Ort, zu dem es von
  // selbst zurückkommt. Hinzugefügt NACH dem Kind-Filter der Liste (der ließe
  // nur freigegebene Kontakte stehen), und nur, wo der Mensch noch keine Zeile
  // hat: ist er da, hat die Sache selbst die Bitte ersetzt.
  const contactBitten = useGuardianBitten();
  const entries = useMemo(() => {
    if (contactBitten.length === 0) return listEntries;
    const have = new Set(listEntries.map((e) => e.id));
    const extra = contactBitten
      .filter((o) => !have.has(o.bitte.deviceId))
      .map((o) => guardianBitteEntry(o.bitte));
    return extra.length ? sortMenschenEntries([...listEntries, ...extra]) : listEntries;
  }, [listEntries, contactBitten]);
  const bitteSigns = useMemo(() => new Map(contactBitten.map((o) => [o.bitte.deviceId, o.sign])), [contactBitten]);
  // 1827: the second line of a person — his absence (before and during), and
  // an open request to call back, which goes before it.
  const personIds = useMemo(() => entries.filter((e) => e.kind === "person").map((e) => e.id), [entries]);
  const absences = useContactAbsences(personIds);
  const callbackLines = useMemo(() => {
    void entriesVersion; // re-read when the list reloads (a message or call line came)
    const out = new Map<string, "mine" | "theirs">();
    const rooms = new Map(loadPersistedChats().filter((c) => !c.isGroup && c.roomId).map((c) => [c.id, c.roomId]));
    for (const id of personIds) {
      const roomId = rooms.get(id);
      if (!roomId) continue;
      const open = openCallbacks(loadHistory(roomId));
      if (open.theirs) out.set(id, "theirs");
      else if (open.mine) out.set(id, "mine");
    }
    return out;
  }, [personIds, entriesVersion]);
  const [bitteSheetId, setBitteSheetId] = useState<string | null>(null);
  const bitteSheet = useMemo(
    () => contactBitten.find((o) => o.bitte.deviceId === bitteSheetId) ?? null,
    [contactBitten, bitteSheetId],
  );
  // 1021i: Mitglieder von Räumen mit hideCallButtons → Anruf-Knöpfe in der Liste verbergen.
  const [hiddenCallIds, setHiddenCallIds] = useState<Set<string>>(() => loadHiddenCallingMemberIds());
  // 2943: the per-group hide-calls set (1021t) went — groups are no longer
  // listed here (1039e), so it never hid anything.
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

  useEffect(() => {
    setEntries(loadMenschenEntries());
    setHiddenCallIds(loadHiddenCallingMemberIds());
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
    // 732 (Forgejo #70): Der eigene lokale Spitzname überlagert den Listen-Namen
    // — nach dem Bearbeiten im Kontakt-Detail sofort neu aufbauen, sonst steht
    // noch der alte (vom Kontakt gesetzte) Name da.
    window.addEventListener("aregoland-contact-notes-changed", refresh);
    // 440ae: Neuer Anruf-Verlaufseintrag (auch bei geschlossenem Chat) → Liste
    // neu aufbauen, damit der zuletzt-Anruf-Marker / Verpasst-Zähler stimmt.
    window.addEventListener("aregoland-call-logged", refresh);
    // 2943 (Aras 2943s item 3): a changed own level re-gates the houses shown here.
    window.addEventListener("aregoland-fsk-updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland-contact-requests-changed", refresh);
      window.removeEventListener("aregoland-contact-shares-changed", refresh);
      window.removeEventListener("aregoland-pending-shares-changed", refresh);
      window.removeEventListener("aregoland-linked-children-updated", refresh);
      window.removeEventListener("aregoland-contact-notes-changed", refresh);
      window.removeEventListener("aregoland-call-logged", refresh);
      window.removeEventListener("aregoland-fsk-updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // 471: Aktiven Reiter persistieren (ändert sich hier nur noch über den
  // Default-Fallback unten; die Auswahl selbst sitzt in den Einstellungen).
  // 2943 (K LOW 10): the result is looked at. A refused write keeps the tab on
  // the catch-up shelf for this session; only the choice across a restart is
  // lost, which is a convenience — so a log line, not a notice.
  useEffect(() => {
    if (!saveActiveTabId(activeTabId)) console.warn("[menschen] aktiver Reiter nicht gespeichert (Speicher voll)");
  }, [activeTabId]);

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
    () => tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? { id: DEFAULT_TAB_ID, label: "", isDefault: true, filter: { kinds: [], categories: [], roomIds: [] }, sortMode: "activity" },
    [tabs, activeTabId],
  );
  const visibleEntries = useMemo(
    () => {
      // 2943: a saved tab's room ids count only while the room still exists.
      // Existing = stored, as the tab editor offers them — not "listed here":
      // a house hidden from this list (FSK gate, not shown in Menschen) still
      // exists, and dropping its id would turn a tab for just that house into
      // "all houses".
      const liveRoomIds = new Set(loadSpaces().map((s) => s.id));
      return entries.filter((entry) => entryMatchesFilter(entry, activeTab.filter, liveRoomIds));
    },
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

  // 3641g: a deleted account cannot be blocked — its row is removed instead,
  // after the same two-stage question as „Kontakt löschen" in the chat.
  const [removeEntry, setRemoveEntry] = useState<MenschenEntry | null>(null);
  const confirmRemoveDeletedAccount = () => {
    const entry = removeEntry;
    setRemoveEntry(null);
    if (!entry) return;
    onRemoveDeletedAccount?.(entry);
    setEntries((prev) => prev.filter((e) => e.id !== entry.id));
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      {/* 2955cb: while the full page „Kontakt hinzufügen“ covers this screen,
          the screen under it is out of reach — inert for focus and clicks,
          aria-hidden for screen readers (Playwright's tree ignores inert).
          Same pattern as LockShield; `display: contents` keeps the layout. */}
      <div
        style={{ display: "contents" }}
        aria-hidden={addContactOpen || undefined}
        {...(addContactOpen ? ({ inert: "" } as unknown as { inert?: string }) : null)}
      >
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
        ]}
      />

      {/* 1259: Suchleiste — nur sichtbar wenn Lupe aktiv oder Query befüllt. */}
      {searchBarVisible && (
        <div className={`${SCREEN_EDGE} py-2 bg-background border-b border-line`}>
          {/* Such-Form des Eingabefelds (0.1.37) — Lupe und Leeren-Kreuz bringt
              der Baustein mit, kein eigener Nachbau. */}
          <TextField
            form="search"
            autoFocus
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t("menschen.search.placeholder")}
            ariaLabel={t("menschen.search.ariaLabel")}
            size="sm"
          />
        </div>
      )}

      {/* Randbündig (0.1.50, Stufe 0): die Kontakt-Liste scrollt bis an den Rand,
          damit Tipp-Fläche und Trennstrich dort ankommen. Den Rand trägt die
          Zeile selbst (`px-4`) — hier fehlt also nichts. */}
      <div className={`flex-1 overflow-y-auto ${FLUSH_EDGE}`}>
        {/* 1445: Der volle Speicher trifft hier auch den EMPFANG — ein neuer
            Kontakt oder eine eingegangene Freigabe wird dann nicht abgelegt,
            ohne dass jemand etwas gedrückt hätte. Eine Einblendung wäre weg,
            bevor er hinsieht, und es gäbe keinen Knopf, unter den eine Absage
            gehörte (0.1.56). Darum ein ZUSTAND über der Liste, der bleibt, bis
            wieder etwas durchgeht.
            Abgedeckt sind Kontakt-Liste, gesperrte Kontakte und die offenen
            Freigaben (`PEOPLE_STORAGE_KEYS`) — nicht die Chat-Verläufe: die
            haben ihren eigenen, älteren Weg (`chat-storage-state.ts`), weil es
            dort um „gekürzt" geht statt um „gar nicht abgelegt". */}
        <StorageFailureNotice
          keys={PEOPLE_STORAGE_KEYS}
          title={t("menschen.storageFullTitle")}
          fullBody={t("menschen.storageFullBody")}
          className="mx-4 mt-3"
        />
        {/* Die Notfall-Hilfe steht unbedingt da und sagt die Karte an, sobald
            sie erscheint (1745c, 0.1.64) — kein Tor davor. */}
        <CrisisHelpCard show={searchActive && isCrisisQuery(searchQuery)} className="p-4" />
        {searchActive && isCrisisQuery(searchQuery) ? null : searchActive && searchResults ? (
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
                  const avatarSurface = avatarSurfaceFor(isRoom, entry.roomColor, entry.roomTextColor);
                  const avatarStyle = avatarStyleFor(isRoom, entry.roomColor);
                  // 343a: Eingehende Kontakt-Anfrage — eigener Marker, hat Vorrang
                  // vor der „Unbekannt"-Markierung.
                  const isRequest = entry.contactRequest === true;
                  // 2758 (0.1.74): eigene Bitte an die Verwalter — kein Streifen,
                  // keine getönte Zeile: sie will nichts von mir (**P13**).
                  const isBitte = entry.guardianBitte === true;
                  // 343b: Empfehlung — eigener Marker, hat Vorrang vor „Unbekannt",
                  // aber eine echte Anfrage (isRequest) geht vor.
                  const isShare = !isRequest && entry.contactShare === true;
                  // 864: eingehende Freigabe („X möchte etwas mit dir teilen") — grüner
                  // Marker, nach Anfrage/Empfehlung, vor „Unbekannt".
                  const isPendingShare = !isRequest && !isShare && entry.pendingShare === true;
                  // 1146b: Fremd-Markierung — Person-Einträge, deren Aregoland-ID
                  // nicht in den Kontakten steht. Gruppen/Räume sind nie „unbekannt".
                  const isUnknown = !isRequest && !isShare && !isPendingShare && !isBitte && entry.kind === "person" && !contactIds.has(entry.id);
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
                  // The row's inline action is named by its word („Antworten",
                  // „Ansehen") and described by the name it belongs to.
                  const nameId = `menschen-name-${entry.id}`;
                  const hasUnseen = entry.unreadCount > 0 || hasMissedCall;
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
                      className={`relative flex items-center gap-3 px-4 py-3 hover:bg-surface active:bg-surface transition-colors ${openEntryId === entry.id ? "bg-surface-2" : rowBg}`}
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
                          aria-label={isBitte ? t("childLock.bitteOpenAria", { name: entry.name }) : t("menschen.openProfile", { name: entry.name })}
                          style={avatarStyle}
                          className={`w-12 h-12 rounded-full overflow-hidden ${avatarSurface} flex items-center justify-center border-2 border-transparent hover:border-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                        >
                          {entry.avatar ? (
                            <ImageWithFallback src={entry.avatar} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <span className="text-sm font-bold select-none">{initials}</span>
                          )}
                        </button>
                        {/* 2955bx: the corner markers carry role="img" — an
                            aria-label on a roleless span is not exposed, so a
                            screen reader never said „Haus“, „Stumm“ or the
                            missed call. */}
                        {isRoom && (
                          <span
                            className="absolute -bottom-0.5 -end-0.5 w-5 h-5 rounded-full bg-icon-violet-solid text-white border-2 border-line flex items-center justify-center"
                            role="img"
                            title={t("menschen.roomMarker")}
                            aria-label={t("menschen.roomMarker")}
                          >
                            <Users size={10} aria-hidden="true" />
                          </span>
                        )}
                        {roomMuted && (
                          <span
                            className="absolute -top-0.5 -end-0.5 w-4 h-4 rounded-full bg-surface-2 border-2 border-line flex items-center justify-center"
                            role="img"
                            title={t("menschen.roomMuted")}
                            aria-label={t("menschen.roomMuted")}
                          >
                            <BellOff size={8} className="text-fg-muted" aria-hidden="true" />
                          </span>
                        )}
                        {/* 1201/448u: Zähler-Schildchen (0.1.39) mit 99+-Kappung —
                            nur ungelesene Nachrichten. */}
                        <Badge
                          form="count"
                          tone="danger"
                          count={entry.unreadCount}
                          ariaLabel={t("menschen.unseenBadge", { count: entry.unreadCount })}
                          className="absolute -top-1 -end-1 border-2 border-line"
                        />
                        {/* 448u: Eigener Verpasst-Anruf-Marker (Telefon-Icon, rot) am
                            unteren Avatar-Rand — getrennt vom Nachrichten-Zähler, damit
                            ein verpasster Anruf als Anruf erkennbar bleibt. Nur Personen
                            haben verpasste Anrufe; Räume belegen die Ecke (Users-Icon)
                            ohnehin nicht mit Anruf-Markern. */}
                        {hasMissedCall && (
                          <span
                            className="absolute -bottom-0.5 -end-0.5 w-5 h-5 rounded-full bg-danger text-danger-fg border-2 border-line flex items-center justify-center"
                            role="img"
                            aria-label={t("menschen.missedCallBadge", { n: entry.missedCallCount })}
                            title={t("menschen.missedCallBadge", { n: entry.missedCallCount })}
                          >
                            <PhoneMissed size={10} aria-hidden="true" />
                          </span>
                        )}
                      </div>

                      {/* Name + last activity — der Mitte-Tap öffnet den Chat (echter Knopf).
                           343a: Bei Kontakt-Anfragen öffnet er stattdessen den Antwort-Dialog. */}
                      {/* A Bitte, request, recommendation or share row is named
                          by what it shows (name, its badge word, the line
                          below) — a label of its own would not contain those
                          words (WCAG 2.5.3). */}
                      <button
                        type="button"
                        onClick={() => (isRequest || isShare || isPendingShare || isBitte ? onAvatarTap(entry) : onSelectEntry?.(entry))}
                        aria-current={openEntryId === entry.id ? "true" : undefined}
                        aria-label={isBitte || isRequest || isShare || isPendingShare ? undefined : t("menschen.openChat", { name: entry.name })}
                        className="flex-1 min-w-0 text-start rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <div className="flex items-center gap-2">
                          <h3 id={nameId} className="text-base font-semibold text-fg truncate">{entry.name}</h3>
                          {/* Merkmal-Schildchen (0.1.39) — ein Wort am Namen. */}
                          {isRequest && (
                            <Badge tone="violet" className="shrink-0">{t("menschen.contactRequestLabel")}</Badge>
                          )}
                          {isShare && (
                            <Badge tone="cyan" className="shrink-0">{t("menschen.contactShareLabel")}</Badge>
                          )}
                          {isPendingShare && (
                            <Badge tone="green" className="shrink-0">{t("menschen.pendingShareLabel")}</Badge>
                          )}
                          {isUnknown && (
                            <Badge tone="warning" className="shrink-0">{t("menschen.unknownLabel")}</Badge>
                          )}
                          {/* 2758: „Verwalter gefragt" statt „Angefragt" —
                              gefragt wurde nicht der Mensch, sondern der
                              Verwalter. Das Wort macht die Zustands-Zeile
                              darunter erst wahr. */}
                          {isBitte && (
                            <Badge tone="neutral" className="shrink-0">{t("spaces.joinWaitingGuardian")}</Badge>
                          )}
                        </div>
                        {/* 3301 (U4): a conversation under a Haus profile carries
                            „über Haus X" — never while the profile is hidden. */}
                        {(() => {
                          const place = shownPlaceOf(entry.identityId ?? identityIdOfConversation(entry.id));
                          return place ? (
                            <div className="mt-0.5 mb-0.5">
                              <Badge tone="amber" icon={Home}>{t("ownProfiles.placeTag", { haus: place.spaceName })}</Badge>
                            </div>
                          ) : null;
                        })()}
                        <div className="text-sm text-fg-muted truncate flex items-center">
                          {isBitte ? <GuardianBitteStateLine sign={bitteSigns.get(entry.id) ?? null} size="sm" />
                            : entry.kind === "person" && !isUndelivered(entry.id) && (callbackLines.has(entry.id) || absences.has(entry.id))
                              ? <PersonStateLine callback={callbackLines.get(entry.id) ?? null} absence={absences.get(entry.id) ?? null} t={t} />
                              : entry.lastActivity ? <ActivityLine activity={entry.lastActivity} t={t} undelivered={entry.kind === "person" && isUndelivered(entry.id)} /> : <span className="text-fg-muted">—</span>}
                        </div>
                      </button>

                      {/* 343a: Kontakt-Anfragen bekommen statt Anruf-Knöpfen die
                           Inline-Aktion „Antworten" — öffnet den Ja/Nein/Blockieren-Dialog.
                           Alle drei Inline-Aktionen sind Neben-Aktionen am
                           Listen-Eintrag: Standard-Knopf, grau (0.1.7). Der Ton
                           der Zeile (Streifen, Fläche, Schildchen) sagt schon,
                           worum es geht — der Knopf malt ihn nicht nach, sonst
                           trüge er eine Farbe, die die Akzent-Wahl des Nutzers
                           nicht mitnimmt. */}
                      {isRequest ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
                          title={t("menschen.contactRequestAnswer")}
                          aria-label={t("menschen.contactRequestAnswer")}
                          aria-describedby={nameId}
                        >
                          <UserPlus size={16} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.contactRequestAnswer")}</span>
                        </Button>
                      ) : isShare ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
                          title={t("menschen.contactShareView")}
                          aria-label={t("menschen.contactShareView")}
                          aria-describedby={nameId}
                        >
                          <UserPlus size={16} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.contactShareView")}</span>
                        </Button>
                      ) : isPendingShare ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); onAvatarTap(entry); }}
                          title={t("menschen.pendingShareView")}
                          aria-label={t("menschen.pendingShareView")}
                          aria-describedby={nameId}
                        >
                          <Share2 size={16} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.pendingShareView")}</span>
                        </Button>
                      ) : isBitte ? (
                        /* 2758: kein Knopf an der Zeile — es gibt kein X, also
                           kein „nochmal fragen"; der Weg hinaus steht im Blatt. */
                        null
                      ) : entry.deletedAccount && onRemoveDeletedAccount ? (
                        <Button
                          variant="soft"
                          tone="warning"
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); setRemoveEntry(entry); }}
                          title={t("common.delete")}
                          aria-label={t("common.delete")}
                          aria-describedby={nameId}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("common.delete")}</span>
                        </Button>
                      ) : isUnknown ? (
                        <Button
                          variant="soft"
                          tone="warning"
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); handleBlockUnknown(entry); }}
                          title={t("menschen.blockBtn")}
                          aria-label={t("menschen.blockBtn")}
                        >
                          <Ban size={14} aria-hidden="true" />
                          <span className="max-[420px]:hidden">{t("menschen.blockBtn")}</span>
                        </Button>
                      ) : (
                        /* Call buttons (Räume haben keine 1:1-Anruf-Knöpfe; 1021i: hideCallButtons pro Raum; 1021t: hideCallButtons pro Gruppe) */
                        !isRoom && !hiddenCallIds.has(entry.id) && (
                          /* 1172e: Waren zwei Eigenbau-`<button>` mit `p-2.5` —
                             18 px Symbol plus 2 × 10 px Polsterung = 38 × 38,
                             also unter dem EAA-Ziel (R5), und am Baustein
                             vorbei (P3). Der Icon-Knopf (0.1.7) ist genau diese
                             Form und haelt seine 44 selbst. Gefunden vom
                             Ansichts-Modus des UI-Standard-Pruefers; in einem
                             Dialog stand diese Zeile nie, also sah sie bis
                             dahin keine Messung. */
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={(e) => { e.stopPropagation(); onStartCall?.(entry, "audio"); }}
                              title={t("menschen.callBtn")}
                              aria-label={t("menschen.callBtn")}
                            >
                              <Phone size={18} aria-hidden="true" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={(e) => { e.stopPropagation(); onStartCall?.(entry, "video"); }}
                              title={t("menschen.videoBtn")}
                              aria-label={t("menschen.videoBtn")}
                            >
                              <Video size={18} aria-hidden="true" />
                            </Button>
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
      </div>

      <GuardianBitteSheet open={bitteSheet} onClose={() => setBitteSheetId(null)} />
      {/* 3641g: „Entfernen" of a „Gelöschtes Konto" row — two stages (0.1.8, 3276). */}
      <ConfirmDialog
        open={removeEntry !== null}
        onOpenChange={(open) => { if (!open) setRemoveEntry(null); }}
        title={t("chat.deleteContactDialog.title")}
        description={t("chat.deleteContactDialog.desc")}
        confirmLabel={t("chat.deleteContactDialog.confirm")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        finalDescription={t("chat.deleteContactDialog.final")}
        onConfirm={confirmRemoveDeletedAccount}
      />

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
  const { t } = useTranslation();
  return (
    <section className="mt-2 first:mt-0">
      <header className="px-4 pt-3 pb-1 flex items-center gap-2">
        <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wider">{title}</h3>
        {/* Zähler-Schildchen (0.1.39) — sagt seinen Stand auch in Worten. */}
        <Badge form="count" count={count} ariaLabel={t("menschen.search.sectionCount", { n: count, section: title })} />
      </header>
      <ul className="divide-y divide-line">{children}</ul>
    </section>
  );
}

function EntryHitRow({ entry, query, t, onSelect }: { entry: MenschenEntry; query: string; t: (k: string, p?: Record<string, unknown>) => string; onSelect?: (e: MenschenEntry) => void }) {
  const initials = getInitials(entry.name);
  const isRoom = entry.kind === "room";
  const avatarSurface = avatarSurfaceFor(isRoom, entry.roomColor, entry.roomTextColor);
  const avatarStyle = avatarStyleFor(isRoom, entry.roomColor);
  // Named by what it shows (name, kind) — WCAG 2.5.3. What the list row says
  // with its badge word, the hit carries as description.
  const context = entry.guardianBitte ? t("spaces.joinWaitingGuardian")
    : entry.contactRequest ? t("menschen.contactRequestLabel")
    : entry.contactShare ? t("menschen.contactShareLabel")
    : entry.pendingShare ? t("menschen.pendingShareLabel")
    : "";
  const contextId = `menschen-hit-${entry.kind}-${entry.id}`;
  return (
    <li
      role="button"
      tabIndex={0}
      onClick={() => onSelect?.(entry)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect?.(entry); } }}
      aria-describedby={context ? contextId : undefined}
      className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface active:bg-surface cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      <div className="relative shrink-0">
        <div style={avatarStyle} className={`w-10 h-10 rounded-full overflow-hidden ${avatarSurface} flex items-center justify-center`}>
          {entry.avatar ? (
            <ImageWithFallback src={entry.avatar} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-xs font-bold select-none" aria-hidden="true">{initials}</span>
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
        <p className="text-xs text-fg-muted truncate">{t(`menschen.kinds.${entry.kind === "person" ? "person" : "room"}`)}</p>
        {/* `hidden`: read as description only, never part of the name. */}
        {context && <span id={contextId} hidden>{context}</span>}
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
  const avatarSurface = avatarSurfaceFor(isRoom);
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
      <div className={`shrink-0 w-10 h-10 rounded-full overflow-hidden ${avatarSurface} flex items-center justify-center`}>
        {hit.chatAvatar ? (
          <ImageWithFallback src={hit.chatAvatar} alt={hit.chatName} className="w-full h-full object-cover" />
        ) : (
          <span className="text-xs font-bold select-none">{initials}</span>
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
  const dateStr = formatDate(c.timestamp, { day: "2-digit", month: "2-digit", year: "2-digit" });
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
          <span className="text-xs font-bold select-none">{initials}</span>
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

