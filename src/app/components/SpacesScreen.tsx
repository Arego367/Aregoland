import { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { motion, AnimatePresence, Reorder } from "motion/react";
import {
  ArrowLeft, Users, LayoutGrid, Calendar, MessageCircle, Settings,
  Shield, ShieldOff, QrCode, Plus, ChevronRight, Hash, User, Trash2, Edit2, Share2,
  School, Briefcase, Heart, Home, FolderOpen, Clock, Landmark, Globe, Wrench,
  Info, Check, X, GripVertical, UserPlus, Crown, Eye, ChevronDown, ChevronUp,
  Pin, ThumbsUp, MessageSquare, Megaphone, Newspaper, Send, Lock, Layers,
  Paperclip, Mic, Play, Pause, Download, AtSign, Image as ImageIcon, FileText, Square,
  Search, Tag, CheckCircle2, Hammer, Sparkles, Map, ArrowUpDown, SortAsc, EyeOff, Camera, RotateCcw, Copy, LogOut, Phone, Video,
  ClipboardList, Filter, Bell, BellOff, BarChart3, ListChecks, Rss, Euro,
  Flag, AlertTriangle, Smile, Unlock, Network, Ban, HardDrive
} from "lucide-react";
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n/i18n';
import { loadIdentity, isChildAccount, type LinkedChild } from "@/app/auth/identity";
import { loadFsk, type FskLevel } from "@/app/auth/fsk";
import { addAbsenceStatus, queueAbsenceReport, getActiveAbsences, getAbsencesBySpace, resolveVisibility, filterByVisibility } from "@/app/lib/member-absence";
import { getEntriesBySpace, addTimetableEntry, updateTimetableEntry, deleteTimetableEntry } from "@/app/lib/timetable";
import { loadRoomTasks, createAllowed, getRewardBalance, pointsToStars, isRewardActiveForSpace, POINTS_PER_STAR } from "@/app/lib/room-tasks";
import RoomTaskManagerSection from "./RoomTaskManagerSection";
import SpaceEventManagerSection from "./SpaceEventManagerSection";
import { AppSecurityStatusBlock } from "./AppSecurityStatusBlock";
import { getConfigByChild, addScheduleConfig, updateScheduleConfig, buildDayPlan, getHolidayForDate, getHolidaysBySpace, addHoliday, updateHoliday, deleteHoliday } from "@/app/lib/school-schedule";
import { notifyCancellation } from "@/app/lib/reminder-scheduler";
import type { TimetableEntry, TimetableEntryStatus, ChildScheduleConfig, DayPlanEntry, DayPlanEntryType } from "@/app/types";
import { addTemplate, generateSlots, getTemplatesBySpace, getFreeSlots, countMemberBookings, updateSlotStatus, filterSlotsForMember, addRequest } from "@/app/lib/booking";
import type { AbsenceStatusType, MemberAbsenceStatus, SlotFlexibility, BookingTemplate, BookingSlot } from "@/app/types";
import { loadContacts, removeContact } from "@/app/auth/contacts";
import { isProtectedChildInRoom, getVerwalterForKindInRoom, registerKindInRoom, unregisterKindInRoom } from "@/app/lib/menschen-kind-schutz";
import { EntityManagerRow } from "./EntityManagerSheet";
import { Html5Qrcode } from "html5-qrcode";
import { DndContext, closestCenter, PointerSensor, TouchSensor, useSensor, useSensors, useDraggable, useDroppable, DragOverlay, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy, useSortable, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { registerPublicSpace, unregisterPublicSpace, searchPublicSpaces, fetchPublicTags, maybeHeartbeat, sendJoinRequest, fetchJoinRequests, respondJoinRequest, loadPendingRequests, savePendingRequest, removePendingRequest, sendSpaceSync, redeemFskCode, maybeFskHeartbeat, enableCaldavToken, disableCaldavToken, buildCaldavFeedUrl, initSpaceSubscription, fetchSpaceSubscription, paySpaceSubscription, setSpaceAutoRenew, checkUrlSlugAvailable, fetchSpaceUrlRequest, submitSpaceUrlRequest, acceptHeir, declineHeir, type PublicSpace, type JoinRequest, type PendingJoinRequest, type SpaceSyncPayload, type SpaceFeatures, type SpaceReport, type SpaceUrlRequest, type UrlSlugReason } from "@/app/lib/spaces-api";
import { isCurrentHeir, buildEffectiveHeirOrder } from "@/app/lib/space-heirs";
import { applyTopUpToSpacePayState, effectiveSpacePayStatus, ensureSpacePayState, makeInitialSpacePayState, spaceDeleteDaysRemaining, spaceGraceDaysRemaining, spaceShowsGraceBanner, spaceShowsSuspendedOverlay, spaceWritesAllowed, type SpacePayStatus } from "@/app/auth/space-subscription";
import { setSoftBlock, listSoftBlocks, revokeSoftBlock, findActiveBlock as findActiveSoftBlock, formatBlockExpiry, type SoftBlock, type SoftBlockScope, type SoftBlockSuggestion } from "@/app/lib/soft-blocks";
import { setSpaceBan, listSpaceBansForSpace, revokeSpaceBan, type SpaceBan } from "@/app/lib/space-bans";
import { listSpaceNodes, claimSpaceNode, revokeSpaceNode, isNodeOnline, type SpaceNode } from "@/app/lib/space-nodes";
import { getSpaceStorageProvider, type SpaceStorageProviderResponse } from "@/app/lib/space-storage-provider";
import { PAY_TOP_UP_PRICE, formatDateDE as formatPayDateDE, daysUntilIso } from "@/app/lib/pay-status";
import { loadSubscriptions, subscribeToSpaceCalendar, unsubscribeFromSpaceCalendar, broadcastSpaceCalendar, subscribeSubscriptionsChanged } from "@/app/lib/calendar-subscriptions";
import { SeenSet, SpaceVersionStore, MAX_HOP_COUNT, buildDigest, computeBackfill, randomBackfillDelay, type SpaceVersionMeta } from "@/app/lib/gossip";
import QRCodeSvg from "react-qr-code";
import ProfileAvatar from "./ProfileAvatar";
import AppHeader from "./AppHeader";
import aregolandNews from "@/app/data/aregoland-news.json";
import { roadmapSections, type RoadmapStatus } from "@/app/data/roadmap-cards";
import SpaceCallOverlay from "./SpaceCallOverlay";
import AddParticipantSheet from "./AddParticipantSheet";
import PrivacyPolicy from "./PrivacyPolicy";
import { TransparencyPanel } from "./TransparencyPanel";
import { SpaceCallManager, type SpaceCallState, type SpaceCallMode, type SpaceCallParticipant, type CallMediaType } from "@/app/lib/space-call-manager";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { getRoomFloatingSettings, setRoomFloatingSettings, type RoomNotificationsMode } from "@/app/lib/menschen-rooms";
import { getRoomChildren, getRoomAncestors, getRoomDescendants, findRoomById, validateRoomParent } from "@/app/lib/room-tree";
import { canAccessRoom, getRoomEffectiveMembers } from "@/app/lib/room-membership";
import { type OrgVisibility, DEFAULT_ORG_VISIBILITY, effectiveOrgVisibility, buildOrgTree, type OrgTreeNode } from "@/app/lib/org-tree";
import {
  type SpaceChatMessage,
  loadSpaceChatMessages,
  saveSpaceChatMessage,
  subscribeSpaceChatsChanged,
  signSpaceChatMessage,
  verifySpaceChatMessage,
  isUnsignedMessage,
  encryptSpaceChatMessage,
  decryptSpaceChatMessage,
  encryptSpaceChatMessageMls,
  decryptSpaceChatMessageMls,
} from "@/app/lib/space-chats";
import { getSigningKey } from "@/app/auth/identity";
import SpaceCloudTab from "./SpaceCloudTab";
import {
  isChannelEncryptedReady,
  subscribeSenderKeysChanged,
} from "@/app/lib/sender-keys";
import {
  reconcileSpaceSenderKeys,
} from "@/app/lib/sender-key-distribution";
import {
  runMlsBootstrapForSpace,
  getActiveEncryptionMode,
  getMlsDeviceId,
} from "@/app/lib/mls";
import {
  type SpaceCustomEmoji,
  loadCustomEmojis,
  addCustomEmoji,
  deleteCustomEmoji,
  replaceCustomEmojis,
  subscribeCustomEmojisChanged,
  resizeEmojiImage,
  EMOJI_SHORTCODE_PATTERN,
  EMOJI_RENDER_PATTERN,
  EMOJI_MAX_BYTES,
  EMOJI_ACCEPT,
} from "@/app/lib/space-custom-emojis";
import {
  loadTemplatesForSpace,
  replaceTemplates,
} from "@/app/lib/room-task-templates";

const AREGOLAND_OFFICIAL_ID = "__aregoland_official__";

// ── Stabile Settings-Section Komponente (verhindert Re-Mount bei Parent-Rerender) ──

function SettingsSection({ id, icon, title, children, visible = true, isOpen, onToggle }: {
  id: string; icon: React.ReactNode; title: string; children: React.ReactNode;
  visible?: boolean; isOpen: boolean; onToggle: () => void;
}) {
  if (!visible) return null;
  return (
    <div className="overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-gray-800/50 transition-colors"
      >
        <div className="text-gray-400">{icon}</div>
        <span className="text-sm font-semibold text-white flex-1 text-left">{title}</span>
        <ChevronDown size={14} className={`transition-all ${isOpen ? "rotate-180 text-blue-400" : "text-gray-600"}`} />
      </button>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 pt-1 space-y-3">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── 1196d: Organigramm-Drag-and-Drop ─────────────────────────────────────────
// Kleine Wrapper über `@dnd-kit/core`-Hooks. Werden im Organigramm-Tab im
// Edit-Mode benutzt: Rollen-Chips + Mitglieder-Karten sind draggable,
// Raum-Knoten + Mitglieder-Chips innerhalb der Räume sind droppable.
// Drop-Logik läuft in `handleOrgDragEnd` im SpacesScreen.

function OrgDraggable({ id, children, className }: { id: string; children: React.ReactNode; className?: string }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={`${className ?? ''} ${isDragging ? 'opacity-40' : ''} cursor-grab active:cursor-grabbing touch-none`}
    >
      {children}
    </div>
  );
}

function OrgDroppable({ id, children, className, activeClassName, disabled }: { id: string; children: React.ReactNode; className?: string; activeClassName?: string; disabled?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled });
  return (
    <div
      ref={setNodeRef}
      className={`${className ?? ''} ${isOver && !disabled ? (activeClassName ?? 'ring-2 ring-indigo-400') : ''} transition-all`}
    >
      {children}
    </div>
  );
}

// ── Types ──

type SpaceTemplate = "family" | "school" | "club" | "work" | "government" | "community" | "custom";
type SpaceRole = "founder" | "admin" | "guest";
type IdentityRule = "real_name" | "nickname" | "nickname_only" | "mixed" | "role_based";

interface SpaceMember {
  aregolandId: string;
  displayName: string;
  role: SpaceRole;
  joinedAt?: string;
  spaceNickname?: string;
  useNickname?: boolean;
  // 1172c: Belohnungs-Bilanz pro Kind in diesem Raum. Werden in der
  // `room-tasks.ts`-Funktion `awardRoomTaskCompletion` aktualisiert, sobald
  // eine RoomTask mit `rewardPoints` auf `done` geht und der Bearbeiter als
  // Kind markiert ist (isProtectedChildInRoom). Nicht-Kind-Mitglieder lassen
  // die Felder undefined.
  points?: number;
  streak?: number;
  /** YYYY-MM-DD des Tages, an dem die letzte Aufgabe erledigt wurde — für die Streak-Berechnung. */
  lastTaskDoneDay?: string;
  /**
   * 4.11: Server-propagierter Kind-Flag (`true` für FSK 6/12-Konten,
   * `false`/`undefined` sonst). Vom `/space-sync`-Handler serverseitig
   * angereichert; Sender muss nichts mitschicken. Bestandsdaten ohne Flag
   * werden vom Backfill-useEffect bei App-Start nachgezogen.
   */
  is_child?: boolean;
}

interface SpaceComment {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

interface SpacePost {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: SpaceRole;
  title: string;
  text: string;
  badge: "announcement" | "news" | "event";
  pinned: boolean;
  upvotes: string[]; // aregolandIds
  comments: SpaceComment[];
  createdAt: string;
  // 1171a: Vorraum-Flag — Gäste sehen den Post nur, wenn `public === true`.
  public?: boolean;
  // Event-specific fields
  eventDate?: string;   // ISO date YYYY-MM-DD
  eventTime?: string;   // HH:mm
  eventLocation?: string;
  rsvp?: Record<string, "yes" | "no" | "maybe">; // aregolandId → response
}

interface SpaceChannel {
  id: string;
  spaceId: string;
  name: string;
  isGlobal: boolean; // Globaler Chat — nur Admin/Moderator/Founder kann schreiben
  readRoles: (SpaceRole | string)[];  // Wer darf lesen (built-in + custom role names)
  writeRoles: (SpaceRole | string)[]; // Wer darf schreiben
  membersVisible: boolean; // Mitglieder sehen sich gegenseitig in diesem Chat
  excludedMemberIds?: string[]; // Moderatoren die sich selbst ausgeschlossen haben (aregolandIds)
  // 1171a: Gast-Sicht. Channels mit `public === true` zählen zum „Vorraum"
  // und sind für die Gast-Rolle sichtbar, auch ohne Eintrag in `readRoles`.
  public?: boolean;
  createdAt: string;
  lastMessage?: string;
  lastMessageTime?: string;
  unreadCount: number;
}

interface CustomRole {
  id: string;
  name: string;
  color: string;
  permissions: {
    inviteMembers: boolean;
    removeMembers: boolean;
    manageChats: boolean;
    postNews: boolean;
    createEvents: boolean;
    viewSettings: boolean;
    visibleSettingsSections: string[]; // e.g. ["appearance","tags","visibility","invite","chats","roles"]
    manageCalendar: boolean;
    manageSchedule: boolean;
    reportAbsence: boolean;
    viewAbsenceDetails: boolean;
    manageBookingSlots: boolean;
    sendPushToAll: boolean;
  };
}

interface Room {
  id: string;
  spaceId: string;
  name: string;
  creatorId?: string; // aregolandId des Raum-Erstellers (Moderator)
  moderatorId?: string; // expliziter Moderator (falls nicht der Ersteller)
  // Aufgabe 1195d: Privacy-Maske, KEINE eigene Mitglieder-Liste. Members,
  // Rollen, FSK und Pay-Status erbt der Raum vom Haus (Space). `memberIds`
  // ist die Teilmenge der Haus-Mitglieder, die in diesen Raum hineinsehen
  // dürfen. Bei verschachtelten Räumen multipliziert sich die Maske
  // (Schnittmenge mit allen Eltern-Räumen) — siehe lib/room-membership.ts.
  memberIds: string[];
  channels: SpaceChannel[];
  createdAt: string;
  // Aufgabe 1195b: optionale Eltern-Raum-ID für rekursive Verschachtelung.
  // null/undef = direkt unterm Haus (Space). Sonst Geschwister-Raum im selben
  // Space. Tree-Walker und Cascade-Delete leben in src/app/lib/room-tree.ts.
  parentRoomId?: string;
  // Aufgabe 1196b: Sichtbarkeit des Knotens im Organigramm-Tab (6.70).
  // 1210: 'house_members' (Default) — alle Haus-Mitglieder; 'room_members' —
  // nur Mitglieder in der Privacy-Maske des Raums (bzw. eines Sub-Raums);
  // 'none' — nur Founder/Admin. Subtree-Kaskade: unsichtbarer Knoten → alle
  // Kinder unsichtbar. Filter-Helper: lib/org-tree.ts (buildOrgTree).
  orgVisibility?: OrgVisibility;
}

interface Space {
  id: string;
  name: string;
  description: string;
  template: SpaceTemplate;
  color: string;
  identityRule: IdentityRule;
  founderId: string;
  members: SpaceMember[];
  posts: SpacePost[];
  channels: SpaceChannel[];
  rooms: Room[];
  customRoles: CustomRole[];
  tags?: string[];
  createdAt: string;
  visibility: "public" | "private";
  inactivity_policy?: "delete" | "transfer";
  fsk: FskLevel;
  // Aufgabe 1168 Sub c: Raum-Abo (Pay-as-you-go pro Raum, 1 € / 30 Tage).
  // Trial-Counter bei Erstellung 7 Tage, Karenz 7 Tage, Sperre 30 Tage, dann
  // Hard-Delete. Server ist die Wahrheit — diese Felder spiegeln den Sync.
  paidUntil?: string | null;
  autoRenew?: boolean;
  payStatus?: SpacePayStatus;
  // Aufgabe 1170a: 11 togglebare Features pro Raum. Bei Neuerstellung kommt das
  // Set aus der Vorlage (TEMPLATES.defaultFeatures), bei bestehenden Räumen
  // wird per Migration alles aktiviert (Backward-Compat, keine Regression).
  features?: SpaceFeatures;
  // Aufgabe 1171b: Melde-Inbox des Raums. Sync wie andere Space-Felder.
  // „Gesehen"-Status pro Empfänger ist lokal (siehe REPORT_SEEN_KEY).
  reports?: SpaceReport[];
  // Aufgabe 1173a: Admin-/Erben-Modell mit manueller Succession.
  // `founderLastSeen` ISO-Timestamp des letzten Gründer-Sync-Heartbeats.
  // `heirOrder` Pos 0 = erster Erbe; nur Admins, alte/entfernte Einträge
  // werden im Tick gefiltert. `inactivitySuccessionDays` Schwelle in Tagen.
  founderLastSeen?: string;
  heirOrder?: string[];
  inactivitySuccessionDays?: number;
  // Aufgabe 1209: Erben-Übergabe-Stand nach Hard-Delete des Gründer-Kontos.
  // Server-getrieben: setzt sich beim Empfang von `space_founder_deleted` /
  // `space_heir_advanced`, geht weg beim `space_heir_accepted` /
  // `space_grace_expired`. Banner-UI im Detail-View liest daraus.
  founderDeletion?: {
    oldFounderId: string;
    founderDeletedAt: string;
    graceEndsAt: string;
    currentHeirIndex: number;
    currentHeirWindowEndsAt: string;
    reason?: string;
  };
  // Aufgabe 1215 (Foundation): Verschluesselungs-Protokoll des Raums.
  //   'sender-keys' — libsignal + Sender Keys (heute live, Default fuer
  //     Bestand und Neuanlage unter der MLS-Schwelle).
  //   'mls'         — MLS (RFC 9420) per ts-mls, ab konfigurierter Schwelle
  //     (Default 1000 Mitglieder, siehe lib/mls/threshold.ts). Lock-Feld:
  //     wer einmal MLS hat, bleibt MLS.
  //   undefined     — Bestandsraum / Neuanlage unter Schwelle, Decision per
  //     `getDesiredEncryptionMode` aus Mitgliederzahl. Foundation 1215 schreibt
  //     dieses Feld nicht — Voll-Impl setzt es nach erfolgreichem MLS-Bootstrap.
  encryptionProtocol?: "sender-keys" | "mls";
}

// Aufgabe 1173a: Default-Schwelle bis Auto-Succession greift (in Tagen).
const DEFAULT_INACTIVITY_SUCCESSION_DAYS = 90;

// ── Storage ──

const SPACES_KEY = "aregoland_spaces";

// Aufgabe 1170a: Feature-Defaults.
// "All on" — Backward-Compat für bestehende Räume. Wer schon Räume nutzt,
// sieht keine Features verschwinden.
const ALL_FEATURES_ON: SpaceFeatures = {
  channels: true,
  rooms: true,
  tasks: true,
  events: true,
  news: true,
  timetable: true,
  absence: true,
  customRoles: true,
  fsk: true,
  publicVisibility: true,
  identityRule: true,
};

// "All off" — Simple-View für die Vorlage „Benutzerdefiniert" (Gründer baut
// alles selbst auf, indem er Features einzeln anhakt).
const ALL_FEATURES_OFF: SpaceFeatures = {
  channels: false,
  rooms: false,
  tasks: false,
  events: false,
  news: false,
  timetable: false,
  absence: false,
  customRoles: false,
  fsk: false,
  publicVisibility: false,
  identityRule: false,
};

/** Normalisiert ein SpaceFeatures-Objekt: füllt fehlende Keys mit dem Fallback auf. */
function normalizeFeatures(value: unknown, fallback: SpaceFeatures): SpaceFeatures {
  const v = (value ?? {}) as Partial<SpaceFeatures>;
  return {
    channels: v.channels ?? fallback.channels,
    // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze haben `subrooms` statt `rooms`.
    rooms: v.rooms ?? (v as { subrooms?: boolean }).subrooms ?? fallback.rooms,
    tasks: v.tasks ?? fallback.tasks,
    events: v.events ?? fallback.events,
    news: v.news ?? fallback.news,
    timetable: v.timetable ?? fallback.timetable,
    absence: v.absence ?? fallback.absence,
    customRoles: v.customRoles ?? fallback.customRoles,
    fsk: v.fsk ?? fallback.fsk,
    publicVisibility: v.publicVisibility ?? fallback.publicVisibility,
    identityRule: v.identityRule ?? fallback.identityRule,
  };
}

// Aufgabe 1170a: Idempotente Einmal-Migration. Räume, die vor 1170a angelegt
// wurden, haben kein `features`-Feld — die füllen wir hier mit ALL_FEATURES_ON
// auf, damit Bestandsnutzer keine Regression sehen. Marker verhindert
// Wiederausführung.
const SPACE_FEATURES_INIT_MARKER = "aregoland_space_features_init_v1_done";

function migrateSpaceFeaturesV1(): void {
  try {
    if (localStorage.getItem(SPACE_FEATURES_INIT_MARKER) === "1") return;
    const raw = localStorage.getItem(SPACES_KEY);
    if (raw) {
      const spaces: Array<Record<string, unknown>> = JSON.parse(raw);
      let changed = false;
      for (const s of spaces) {
        if (!s.features) {
          s.features = { ...ALL_FEATURES_ON };
          changed = true;
        }
      }
      if (changed) localStorage.setItem(SPACES_KEY, JSON.stringify(spaces));
    }
    localStorage.setItem(SPACE_FEATURES_INIT_MARKER, "1");
  } catch { /* ignore */ }
}

// Migration läuft beim Modul-Load (einmalig pro Tab/Session, dann gesperrt
// durch den Marker). Muss vor dem ersten loadSpaces() laufen.
migrateSpaceFeaturesV1();

function loadSpaces(): Space[] {
  try {
    const raw: Array<Space & { subrooms?: Room[] }> = JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]");
    // Migration: ensure posts, channels, rooms arrays exist.
    // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Persistenz nutzt noch `subrooms`.
    return raw.map(s => ensureSpacePayState({
      ...s,
      fsk: s.fsk ?? 18,
      posts: s.posts ?? [],
      channels: s.channels ?? [],
      rooms: s.rooms ?? s.subrooms ?? [],
      reports: s.reports ?? [],
      members: (s.members ?? []).map(m => ({ ...m, joinedAt: m.joinedAt ?? s.createdAt, role: m.role === "member" ? "guest" : m.role })),
      customRoles: (s.customRoles ?? []).map((cr: any) => ({
        ...cr,
        permissions: {
          inviteMembers: cr.permissions?.inviteMembers ?? false,
          removeMembers: cr.permissions?.removeMembers ?? false,
          manageChats: cr.permissions?.manageChats ?? false,
          postNews: cr.permissions?.postNews ?? false,
          createEvents: cr.permissions?.createEvents ?? false,
          viewSettings: cr.permissions?.viewSettings ?? false,
          visibleSettingsSections: cr.permissions?.visibleSettingsSections ?? [],
        },
      })),
      // Aufgabe 1170a: Backward-Compat-Default „alles an" für jeden Raum ohne
      // features-Feld. Doppelte Sicherung neben der Einmal-Migration:
      // Race-Conditions oder neu hereinkommende Sync-Räume ohne features
      // werden hier ebenfalls aufgefangen.
      features: normalizeFeatures(s.features, ALL_FEATURES_ON),
    }));
  }
  catch { return []; }
}

/**
 * Aufgabe 1170a: Permission-Check für das Feature-Toggle-UI.
 * Founder und Admin dürfen Features an/aus schalten, alle anderen nicht.
 */
export function canToggleFeature(space: Pick<Space, "founderId">, member: Pick<SpaceMember, "aregolandId" | "role">): boolean {
  if (!member) return false;
  if (space.founderId && member.aregolandId === space.founderId) return true;
  return member.role === "founder" || member.role === "admin";
}

// Aufgabe 1170b/c: gemeinsame Anzeige-Gruppen der togglebaren Features.
// 1266: `fsk` und `identityRule` sind Pflicht-Features (Schutz-Schalter) und
// werden hier NICHT mehr aufgeführt — sie sind in jedem neuen Raum immer an
// (siehe `featuresWithProtection()` in den Vorlagen-Defaults). Wer sie
// dennoch ausschalten will, geht über den Schutz-Antrags-Pfad (Card 6.49).
const FEATURE_GROUPS: { titleKey: string; keys: (keyof SpaceFeatures)[] }[] = [
  { titleKey: 'spaces.featuresStep_groupCommunication', keys: ['channels', 'rooms'] },
  { titleKey: 'spaces.featuresStep_groupContent', keys: ['tasks', 'events', 'news', 'timetable'] },
  { titleKey: 'spaces.featuresStep_groupAdmin', keys: ['absence', 'customRoles', 'publicVisibility'] },
];

/**
 * Aufgabe 1170c: Prüft, ob ein Feature-Aus aktuell genutzten Inhalt verstecken
 * würde. Wenn ja, erzwingt das UI eine Confirmation („Inhalte werden nur
 * ausgeblendet, beim Wieder-Einschalten sind sie zurück"). Die Daten bleiben
 * immer in der DB — das hier ist nur die Schwelle für die Sicherheitsabfrage.
 */
function featureHasContent(space: Space, key: keyof SpaceFeatures): boolean {
  switch (key) {
    case "channels":
      return (space.channels ?? []).filter(ch => !ch.isGlobal).length > 0;
    case "rooms":
      return (space.rooms ?? []).length > 0;
    case "tasks":
      return loadRoomTasks(space.id).length > 0;
    case "events":
      return (space.posts ?? []).some(p => p.badge === "event");
    case "news":
      return (space.posts ?? []).some(p => p.badge === "news" || p.badge === "announcement");
    case "timetable":
      return getEntriesBySpace(space.id).length > 0;
    case "absence":
      return getAbsencesBySpace(space.id).length > 0;
    case "customRoles":
      return (space.customRoles ?? []).length > 0;
    case "fsk":
      return (space.fsk ?? 18) !== 18;
    case "publicVisibility":
      return (space.visibility ?? "private") === "public";
    case "identityRule":
      return space.identityRule !== "mixed";
  }
}

// ── Official Aregoland Space (hardcoded, nicht löschbar) ──

const AREGOLAND_OFFICIAL_SPACE: Space = {
  id: AREGOLAND_OFFICIAL_ID,
  name: "Aregoland",
  description: "P2P Messenger & Social Media. Kindersicher ab FSK 6 — by Design.",
  template: "community",
  color: "from-blue-600 via-purple-600 to-indigo-700",
  identityRule: "nickname",
  founderId: "aregoland",
  members: [],
  posts: [],
  channels: [],
  rooms: [],
  customRoles: [],
  createdAt: "2026-04-02T00:00:00.000Z",
  visibility: "public",
  fsk: 6,
  features: { ...ALL_FEATURES_ON },
};

function createGlobalChannel(spaceId: string): SpaceChannel {
  return {
    id: `ch-global-${spaceId}`,
    spaceId,
    name: "Global",
    isGlobal: true,
    readRoles: ["founder", "admin", "guest"],
    writeRoles: ["founder", "admin"],
    membersVisible: true,
    // 1171a: Vorraum-Default — der globale Chat ist die Willkommens-Sicht
    // für neue Gäste. Gründer/Admin können weitere Kanäle gezielt
    // öffentlich schalten.
    public: true,
    createdAt: new Date().toISOString(),
    unreadCount: 0,
  };
}

function saveSpaces(spaces: Space[]) {
  localStorage.setItem(SPACES_KEY, JSON.stringify(spaces.filter(s => s.id !== AREGOLAND_OFFICIAL_ID)));
  notifySpacesChanged();
}

const APPEARANCE_KEY = "aregoland_space_appearance";
type SpaceAppearance = { icon?: { type: "emoji" | "image"; value: string }; banner?: { type: "color" | "image"; value: string } };
function loadAppearance(spaceId: string): SpaceAppearance {
  try { const all = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "{}"); return all[spaceId] ?? {}; }
  catch { return {}; }
}
function saveAppearance(spaceId: string, app: SpaceAppearance) {
  try { const all = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "{}"); all[spaceId] = app; localStorage.setItem(APPEARANCE_KEY, JSON.stringify(all)); }
  catch { /* ignore */ }
}

// Aufgabe 1171b: Lokaler „gesehen"-Status pro Empfänger. Wird NICHT mitgesendet —
// jeder Empfänger einer Rolle hat seine eigene Inbox-Sicht. Map: `{ [reportId]: true }`.
const REPORT_SEEN_KEY = "aregoland_space_report_seen";

function loadReportSeen(): Record<string, true> {
  try { return JSON.parse(localStorage.getItem(REPORT_SEEN_KEY) ?? "{}"); } catch { return {}; }
}
function isReportSeen(reportId: string): boolean {
  return loadReportSeen()[reportId] === true;
}
function markReportSeen(reportId: string) {
  const map = loadReportSeen();
  map[reportId] = true;
  localStorage.setItem(REPORT_SEEN_KEY, JSON.stringify(map));
}

function buildSyncPayload(space: Space): SpaceSyncPayload {
  const appearance = loadAppearance(space.id);
  const customEmojis = loadCustomEmojis(space.id).map(e => ({
    id: e.id,
    shortcode: e.shortcode,
    imageData: e.imageData,
    mime: e.mime,
    createdAt: e.createdAt,
    createdBy: e.createdBy,
  }));
  return {
    space_id: space.id,
    name: space.name,
    description: space.description,
    template: space.template,
    color: space.color,
    identityRule: space.identityRule,
    founderId: space.founderId,
    members: space.members.map(m => ({ aregolandId: m.aregolandId, displayName: m.displayName, role: m.role, joinedAt: m.joinedAt })),
    channels: space.channels.map(ch => ({ id: ch.id, spaceId: ch.spaceId, name: ch.name, isGlobal: ch.isGlobal, readRoles: ch.readRoles, writeRoles: ch.writeRoles, membersVisible: ch.membersVisible, public: ch.public, createdAt: ch.createdAt })),
    customRoles: space.customRoles,
    rooms: (space.rooms ?? []).map(sr => ({ id: sr.id, spaceId: sr.spaceId, name: sr.name, creatorId: sr.creatorId, moderatorId: sr.moderatorId, memberIds: sr.memberIds, channels: sr.channels.map(ch => ({ id: ch.id, spaceId: ch.spaceId, name: ch.name, isGlobal: ch.isGlobal, readRoles: ch.readRoles, writeRoles: ch.writeRoles, membersVisible: ch.membersVisible, public: ch.public, excludedMemberIds: ch.excludedMemberIds, createdAt: ch.createdAt })), createdAt: sr.createdAt })),
    tags: space.tags ?? [],
    visibility: space.visibility,
    appearance: (appearance.icon || appearance.banner) ? appearance : undefined,
    paidUntil: space.paidUntil ?? null,
    autoRenew: space.autoRenew ?? true,
    payStatus: space.payStatus,
    // Aufgabe 1170a: Features ins Sync-Payload. Fallback all-on, falls das
    // Space-Objekt im Speicher noch kein features-Feld hat (z.B. direkt nach
    // Migration in einem anderen Tab).
    features: space.features ?? { ...ALL_FEATURES_ON },
    // 1258d: FSK-Stufe des Raums mit-synchronisieren, damit Mitglieder den
    // tatsächlichen Wert sehen statt dem Bestands-Default 18.
    fsk: space.fsk ?? 18,
    // Aufgabe 1171b: Reports-Inbox des Raums. Lokaler „gesehen"-Status nicht
    // mitsenden — jeder Empfänger verwaltet seine eigene Sicht.
    reports: space.reports ?? [],
    customEmojis: customEmojis.length > 0 ? customEmojis : undefined,
    // Aufgabe 1177: Aufgaben-Vorlagen mitschicken. Voll-Ersetzung beim
    // Empfänger über `versionMeta`-LWW (wie customEmojis).
    taskTemplates: loadTemplatesForSpace(space.id),
    // Aufgabe 1173a: Erbfolge-Felder mitschicken.
    founderLastSeen: space.founderLastSeen,
    heirOrder: space.heirOrder ?? [],
    inactivitySuccessionDays: space.inactivitySuccessionDays ?? DEFAULT_INACTIVITY_SUCCESSION_DAYS,
  };
}

/** Anzeigename eines Mitglieds im Space */
function memberDisplayName(member: SpaceMember, space: Pick<Space, "identityRule" | "customRoles">): string {
  const identityRule = space.identityRule;
  if (identityRule === "nickname_only") {
    return member.spaceNickname || member.aregolandId;
  }
  if (identityRule === "real_name") {
    return member.displayName || member.aregolandId;
  }
  if (identityRule === "role_based") {
    if (member.role === "founder" || member.role === "admin" || member.role === "guest") {
      return i18n.t(`spaces.role_${member.role}`);
    }
    const custom = (space.customRoles ?? []).find(cr => cr.name === member.role);
    if (custom) return custom.name;
    return member.displayName || member.aregolandId;
  }
  // "mixed" / "nickname" / default: Mitglied entscheidet per useNickname
  if (member.useNickname && member.spaceNickname) {
    return member.spaceNickname;
  }
  return member.displayName || member.aregolandId;
}

const ORDER_KEY = "aregoland_spaces_order";

function applyOrder(spaces: Space[]): Space[] {
  try {
    const order: string[] = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]");
    if (!order.length) return spaces;
    const map = new Map(spaces.map(s => [s.id, s]));
    const ordered: Space[] = [];
    for (const id of order) { const s = map.get(id); if (s) { ordered.push(s); map.delete(id); } }
    map.forEach(s => ordered.push(s));
    return ordered;
  } catch { return spaces; }
}

function saveOrder(spaces: Space[]) {
  localStorage.setItem(ORDER_KEY, JSON.stringify(spaces.map(s => s.id)));
}

// ── Invite Payload ──

interface SpaceInvitePayload {
  type: "space-invite";
  spaceId: string;
  spaceName: string;
  spaceDesc?: string;
  template: SpaceTemplate;
  role: SpaceRole;
  founderId?: string;
  founderName?: string;
  exp: number;
  n: string;
}

function createInvitePayload(space: Space, role: SpaceRole, ttlMs: number): string {
  const founder = space.members.find(m => m.role === "founder");
  const payload: SpaceInvitePayload = {
    type: "space-invite",
    spaceId: space.id,
    spaceName: space.name,
    spaceDesc: space.description || undefined,
    template: space.template,
    role,
    founderId: space.founderId || undefined,
    founderName: founder?.displayName || undefined,
    exp: Date.now() + ttlMs,
    n: Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b => b.toString(16).padStart(2, "0")).join(""),
  };
  const json = JSON.stringify(payload);
  return btoa(new TextEncoder().encode(json).reduce((s, b) => s + String.fromCharCode(b), ""));
}

const ROLE_ORDER: SpaceRole[] = ["founder", "admin", "guest"];
const ROLE_COLORS: Record<SpaceRole, { bg: string; text: string }> = {
  founder: { bg: "bg-yellow-500/20", text: "text-yellow-400" },
  admin: { bg: "bg-red-500/20", text: "text-red-400" },
  guest: { bg: "bg-gray-800", text: "text-gray-500" },
};

// 1171a: Sichtbarkeits-Helper für Vorraum-Logik.
// Gäste sehen einen Inhalt nur, wenn er explizit als `public` markiert ist.
// Founder/Admin sehen immer alles. Andere Custom-Rollen sehen den Inhalt,
// wenn er public ist oder ihre Rolle in `readRoles` steht (sonst — bei
// Posts/Tasks ohne readRoles — default sichtbar).
function canSeeContent(
  role: SpaceRole | string | undefined,
  content: { public?: boolean; readRoles?: readonly (SpaceRole | string)[] },
): boolean {
  if (!role) return false;
  if (role === "founder" || role === "admin") return true;
  if (content.public === true) return true;
  if (role === "guest") return false;
  if (content.readRoles && content.readRoles.length > 0) {
    return content.readRoles.includes(role as SpaceRole);
  }
  return true;
}

// 1173b: Strikte Sicht-Permission für Kanäle — Privacy by Design.
// Im Gegensatz zu `canSeeContent` gibt es KEINEN Auto-Bypass für
// Founder/Admin: wer keine Rolle in `readRoles` hat, sieht den Kanal
// nicht. Global-Kanäle (`isGlobal: true`) sind für alle sichtbar,
// `public: true` öffnet den Kanal für Gäste (Vorraum-Sicht).
function canSeeChannel(
  role: SpaceRole | string | undefined,
  channel: { public?: boolean; isGlobal?: boolean; readRoles?: readonly (SpaceRole | string)[] },
): boolean {
  if (!role) return false;
  if (channel.isGlobal === true) return true;
  if (channel.public === true) return true;
  if (!channel.readRoles || channel.readRoles.length === 0) return false;
  return channel.readRoles.includes(role as SpaceRole);
}

const BANNER_PRESETS = [
  "from-pink-600 to-rose-500", "from-blue-600 to-cyan-500", "from-orange-600 to-amber-500",
  "from-indigo-600 to-violet-500", "from-emerald-600 to-teal-500", "from-purple-600 to-fuchsia-500",
  "from-red-600 to-orange-500", "from-cyan-600 to-blue-500", "from-yellow-500 to-orange-400",
];

const EMOJI_QUICK = ["🏠", "🏫", "⚽", "💼", "🏛️", "🌍", "🎮", "🎵", "📚", "🎨", "🏋️", "🍕", "🚀", "💡", "❤️", "🌟"];

const SPACE_TAGS = [
  "Familie", "Schule", "Verein", "Handwerk", "Community",
  "Gemeinde", "Sport", "Musik", "Gaming", "Sonstiges",
] as const;

const INVITE_TTLS = [
  { id: "10m", ms: 10 * 60 * 1000 },
  { id: "1h", ms: 60 * 60 * 1000 },
  { id: "24h", ms: 24 * 60 * 60 * 1000 },
  { id: "7d", ms: 7 * 24 * 60 * 60 * 1000 },
  { id: "30d", ms: 30 * 24 * 60 * 60 * 1000 },
  { id: "unlimited", ms: 365 * 24 * 60 * 60 * 1000 }, // 1 year as "unlimited"
  { id: "custom", ms: 0 },
];

const INVITABLE_ROLES: { role: SpaceRole; descKey: string }[] = [
  { role: "admin", descKey: "roleDesc_admin" },
  { role: "guest", descKey: "roleDesc_guest" },
];

function isHighRole(r: SpaceRole) { return r === "admin"; }

// ── Template Definitions ──

// Aufgabe 1170a: Helper, der ALL_FEATURES_OFF nimmt und einzelne Keys auf
// true schaltet. Hält die Vorlagen-Defaults kompakt und gut lesbar.
function featuresFromKeys(...keys: (keyof SpaceFeatures)[]): SpaceFeatures {
  const f: SpaceFeatures = { ...ALL_FEATURES_OFF };
  for (const k of keys) f[k] = true;
  return f;
}

// 1266: Vorlagen-Defaults sind die strengsten verfügbaren Werte (Linie C aus
// Aras' Schutz-Pfad). `defaultIdentityRule` ist überall `nickname_only` —
// Klarnamen sind über den Antrags-Pfad freischaltbar (siehe Card 6.49 in
// `6 Haus.md`). `fsk` und `identityRule` sind Pflicht-Features (jedes Template
// trägt sie immer mit, der Häkchen-Schritt zeigt sie nicht als Toggle).
// Die Vorlagen-spezifischen Features bleiben sonst wie 1170a.
function featuresWithProtection(...keys: (keyof SpaceFeatures)[]): SpaceFeatures {
  return featuresFromKeys("fsk", "identityRule", ...keys);
}

const TEMPLATES: {
  id: SpaceTemplate;
  icon: typeof Home;
  color: string;
  gradient: string;
  defaultIdentityRule: IdentityRule;
  defaultFeatures: SpaceFeatures;
}[] = [
  {
    id: "family", icon: Home, color: "text-pink-400", gradient: "from-pink-600 to-rose-500",
    defaultIdentityRule: "nickname_only",
    defaultFeatures: featuresWithProtection("tasks", "events", "absence", "news"),
  },
  {
    id: "school", icon: School, color: "text-blue-400", gradient: "from-blue-600 to-cyan-500",
    defaultIdentityRule: "nickname_only",
    defaultFeatures: featuresWithProtection("timetable", "tasks", "events", "news", "absence"),
  },
  {
    id: "club", icon: Heart, color: "text-orange-400", gradient: "from-orange-600 to-amber-500",
    defaultIdentityRule: "nickname_only",
    defaultFeatures: featuresWithProtection("events", "tasks", "channels", "news", "absence"),
  },
  {
    id: "work", icon: Briefcase, color: "text-indigo-400", gradient: "from-indigo-600 to-violet-500",
    defaultIdentityRule: "nickname_only",
    defaultFeatures: featuresWithProtection("channels", "tasks", "customRoles", "news", "absence"),
  },
  {
    id: "government", icon: Landmark, color: "text-emerald-400", gradient: "from-emerald-600 to-teal-500",
    defaultIdentityRule: "nickname_only",
    defaultFeatures: featuresWithProtection("channels", "news", "events", "publicVisibility"),
  },
  {
    id: "community", icon: Globe, color: "text-purple-400", gradient: "from-purple-600 to-fuchsia-500",
    defaultIdentityRule: "nickname_only",
    defaultFeatures: featuresWithProtection("channels", "news", "events", "publicVisibility"),
  },
  {
    id: "custom", icon: Wrench, color: "text-gray-400", gradient: "from-gray-600 to-gray-500",
    defaultIdentityRule: "nickname_only",
    defaultFeatures: featuresWithProtection(),
  },
];

function getTemplate(id: SpaceTemplate) {
  return TEMPLATES.find(t => t.id === id) ?? TEMPLATES[TEMPLATES.length - 1];
}

// ── Sortable Tile (dnd-kit) ──

interface SortableTileProps {
  id: string;
  children: React.ReactNode;
}

function SortableTile({ id, children }: SortableTileProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.9 : 1,
  };
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      {children}
    </div>
  );
}

// 1171b: Long-Press-Handler für Chat-Nachrichten. `onContextMenu` deckt sowohl
// den Desktop-Rechtsklick als auch das Long-Press-Gesto auf iOS/Android
// Browsern ab (Browser feuern dann ein contextmenu-Event auf das Element).
// Zusätzlich wird ein expliziter „Mehr"-Button auf jeder Bubble gerendert,
// damit es ein eindeutiges, sichtbares Affordance gibt.

// ── Component ──

interface SpacesScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onShowToast?: (text: string, type?: 'info' | 'warning') => void;
  deepLink?: {
    spaceId: string;
    tab?: string;
    autoCall?: 'audio' | 'video';
    /**
     * 1160b: Sprung in einen konkreten Channel mit optionaler Highlight-Message.
     * Wird gesetzt, wenn der Mini-Chat unter einer Multi-Member-Bubble auf
     * „Im Chat öffnen" klickt oder die Hauptchat-Pille einen Raum-Chat
     * referenziert.
     */
    channelId?: string;
    focusMessageId?: string;
  } | null;
  onDeepLinkConsumed?: () => void;
  /**
   * 1160b: Klick auf eine task_discussion_marker-Pille im Raum-Chat-Verlauf.
   * App.tsx setzt damit den `alltagDeepLink` und schaltet auf den Alltag-Tab.
   */
  onOpenTaskDiscussion?: (containerId: string, messageId: string) => void;
}

export default function SpacesScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onShowToast, deepLink, onDeepLinkConsumed, onOpenTaskDiscussion }: SpacesScreenProps) {
  const { t } = useTranslation();
  const identity = useMemo(() => loadIdentity(), []);
  const userFsk = useMemo(() => loadFsk(), []);
  const [spaces, setSpaces] = useState<Space[]>(() => {
    const userSpaces = loadSpaces().filter(s => s.id !== AREGOLAND_OFFICIAL_ID);
    const all = [AREGOLAND_OFFICIAL_SPACE, ...userSpaces];
    return applyOrder(all);
  });
  const [view, setView] = useState<"list" | "newMenu" | "templates" | "features" | "create" | "detail" | "invite" | "discover" | "scanInvite">("list");
  const [selectedTemplate, setSelectedTemplate] = useState<SpaceTemplate | null>(null);
  // Aufgabe 1170b: in der Templates-View aufgeklappte Kachel (zeigt die zwei
  // Aktions-Buttons „Sofort erstellen" + „Anpassen"). Nur eine Kachel zur Zeit
  // offen.
  const [expandedTemplate, setExpandedTemplate] = useState<SpaceTemplate | null>(null);
  // Aufgabe 1170b: Features, die der neue Raum bekommen soll. Wird beim
  // Vorlagen-Klick aus tmpl.defaultFeatures gesetzt; in der Häkchen-Sicht
  // kann der Gründer einzelne Toggle umlegen.
  const [selectedFeatures, setSelectedFeatures] = useState<SpaceFeatures>(() => ({ ...ALL_FEATURES_OFF }));
  const [selectedSpace, setSelectedSpace] = useState<Space | null>(null);

  // dnd-kit Sensoren für Kachel-Reorder (mit Aktivierungsdistanz damit Klick funktioniert)
  const tileSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
  );

  // Search & filter & sort
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterTag, setFilterTag] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<"activity" | "name" | "tags" | "joined">("activity");
  const [showSortMenu, setShowSortMenu] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const isDragging = useRef(false);

  // Create form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [customTagInput, setCustomTagInput] = useState("");
  const [toast, setToast] = useState(false);
  // Aufgabe 1173a: Hinweis-Banner nach Raum-Erstellung mit Erbfolge-Empfehlung.
  // Wird einmalig direkt nach handleCreateSpace gesetzt und vom „Verstanden"-
  // Knopf geschlossen. Default: bei jeder Erstellung anzeigen (kein Skip-Flag).
  const [successionHint, setSuccessionHint] = useState<{ spaceId: string; spaceName: string } | null>(null);
  // Space appearance
  const [spaceIcon, setSpaceIcon] = useState<{ type: "emoji" | "image"; value: string } | null>(null);
  const [spaceBanner, setSpaceBanner] = useState<{ type: "color" | "image"; value: string } | null>(null);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showBannerPicker, setShowBannerPicker] = useState(false);
  const iconFileRef = useRef<HTMLInputElement>(null);
  const bannerFileRef = useRef<HTMLInputElement>(null);

  // Detail
  const [activeTab, setActiveTab] = useState<"overview" | "news" | "chats" | "tasks" | "events" | "members" | "profile" | "settings" | "world" | "myRooms" | "status" | "timetable" | "privacy" | "reports" | "organigram">("overview");

  // 1222d: Sub-Tab im geöffneten Raum — Kanäle oder Haus-Wolke. Wir merken
  // uns die Wahl pro Session, damit Raum-Wechsel sie nicht zurücksetzen.
  const [roomSubTab, setRoomSubTab] = useState<"chats" | "files">("chats");

  // Aufgabe 1196c: ausgeklappte Organigramm-Knoten (Default: alles auf).
  // Set hält die Raum-IDs, die der Nutzer eingeklappt hat — leer = alles offen.
  const [organigramCollapsed, setOrganigramCollapsed] = useState<Set<string>>(new Set());

  // Aufgabe 1196d: Edit-Mode im Organigramm. Nur Founder/Admin schaltet ihn ein,
  // ermöglicht Drag-and-Drop: Rolle → Mitglied (setzt member.role), Mitglied → Raum
  // (erweitert Privacy-Maske memberIds). `organigramActiveDragType` steuert das
  // Highlighting der passenden Drop-Targets während eines Drag-Vorgangs.
  const [organigramEditMode, setOrganigramEditMode] = useState(false);
  const [organigramActiveDragType, setOrganigramActiveDragType] = useState<"role" | "member" | null>(null);
  const [organigramActiveDragLabel, setOrganigramActiveDragLabel] = useState<string>("");
  const organigramSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );

  // Kachel-Grid Reihenfolge
  type TileId = "news" | "chats" | "tasks" | "events" | "members" | "profile" | "settings" | "world" | "myRooms" | "status" | "timetable" | "reports" | "organigram";
  const TILE_DEFAULTS: TileId[] = ["news", "chats", "tasks", "events", "myRooms", "timetable", "status", "members", "organigram", "reports", "profile", "settings", "world"];
  const loadTileOrder = (spaceId: string): TileId[] => {
    try {
      const raw: TileId[] = JSON.parse(localStorage.getItem(`aregoland_space_tiles_${spaceId}`) ?? "[]");
      if (!raw.length) return TILE_DEFAULTS;
      const valid = new Set(TILE_DEFAULTS);
      const filtered = raw.filter(id => valid.has(id));
      for (const d of TILE_DEFAULTS) { if (!filtered.includes(d)) filtered.push(d); }
      return filtered;
    } catch { return TILE_DEFAULTS; }
  };
  const saveTileOrder = (spaceId: string, order: TileId[]) => {
    localStorage.setItem(`aregoland_space_tiles_${spaceId}`, JSON.stringify(order));
  };
  const [tileOrder, setTileOrder] = useState<TileId[]>([]);

  // Settings tag picker
  const [showSettingsTagPicker, setShowSettingsTagPicker] = useState(false);
  const [settingsCustomTag, setSettingsCustomTag] = useState("");

  // Invite
  const [inviteRole, setInviteRole] = useState<SpaceRole>("guest");
  const [inviteTtlId, setInviteTtlId] = useState("24h");
  const [customTtlValue, setCustomTtlValue] = useState("14");
  const [customTtlUnit, setCustomTtlUnit] = useState<"hours" | "days">("days");
  const [inviteEncoded, setInviteEncoded] = useState("");
  const [inviteShortCode, setInviteShortCode] = useState("");
  const [inviteCodeLoading, setInviteCodeLoading] = useState(false);
  const [inviteCodeCopied, setInviteCodeCopied] = useState(false);
  const [settingsInviteOpen, setSettingsInviteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState<Record<string, boolean>>({});
  // Aufgabe 1161: externer CalDAV-Feed pro Raum (Token lazy-geladen sobald
  // die Sektion erstmals geöffnet wird; Werte beim Wechsel des selectedSpace
  // bewusst nicht zurückgesetzt — beim nächsten Section-Open wird neu geladen).
  const [caldavToken, setCaldavToken] = useState<string | null>(null);
  const [caldavLoading, setCaldavLoading] = useState(false);
  const [caldavCopied, setCaldavCopied] = useState(false);
  // Single-Open-Akkordeon: das Öffnen einer Sektion schließt jede andere offene Sektion
  // (inkl. der separat verwalteten QR-Code-Sektion).
  const toggleSection = (key: string) => {
    setSettingsOpen(prev => (prev[key] ? {} : { [key]: true }));
    setSettingsInviteOpen(false);
  };

  const getInviteTtlMs = () => {
    if (inviteTtlId === "custom") {
      const val = parseInt(customTtlValue || "1");
      return customTtlUnit === "hours" ? val * 60 * 60 * 1000 : val * 24 * 60 * 60 * 1000;
    }
    return INVITE_TTLS.find(t => t.id === inviteTtlId)?.ms ?? 24 * 60 * 60 * 1000;
  };

  const getInviteTtlLabel = () => {
    if (inviteTtlId === "custom") {
      const val = customTtlValue || "1";
      return `${val} ${customTtlUnit === "hours" ? t('spaces.ttlHours') : t('spaces.ttlDays')}`;
    }
    return t(`spaces.ttl_${inviteTtlId}`);
  };

  // Mitglieder-Sortierung: Name oder Beitritts-Reihenfolge (kein User-Ordering)
  const [memberSort, setMemberSort] = useState<"name" | "date">("name");
  const [memberSortAsc, setMemberSortAsc] = useState(true);
  // 1171a: Aufklapp-Status der „Wartet auf Rollen-Zuweisung"-Sektion (Default offen).
  const [pendingMembersOpen, setPendingMembersOpen] = useState(true);
  // Re-Render-Trigger nach Toggle der Kind-in-Raum-Markierung (localStorage-Schreiben)
  const [kidMarkBump, setKidMarkBump] = useState(0);

  // Chats
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [channelName, setChannelName] = useState("");
  const [channelWriteRoles, setChannelWriteRoles] = useState<Set<string>>(new Set(["guest"]));
  const [channelReadRoles, setChannelReadRoles] = useState<Set<string>>(new Set(["guest"]));
  const [channelMembersVisible, setChannelMembersVisible] = useState(true);
  // 1171a: Vorraum-Flag — Channels mit `public === true` sehen Gäste.
  const [channelPublic, setChannelPublic] = useState(false);
  const [openChannel, setOpenChannel] = useState<SpaceChannel | null>(null);
  const [showChannelRoles, setShowChannelRoles] = useState(false);
  const [chatMessages, setChatMessages] = useState<SpaceChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const metaWsRef = useRef<WebSocket | null>(null);
  const seenSetsRef = useRef<Record<string, SeenSet>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [playingAudio, setPlayingAudio] = useState<string | null>(null);
  const audioRefs = useRef<Record<string, HTMLAudioElement>>({});
  const [showMentions, setShowMentions] = useState(false);
  const [mentionFilter, setMentionFilter] = useState("");
  const [uploadProgress, setUploadProgress] = useState<{ msgId: string; percent: number; fileName: string } | null>(null);
  const [showLargeFileWarning, setShowLargeFileWarning] = useState<File | null>(null);
  // 1160b: Deep-Link aus Mini-Chat „Im Chat öffnen" oder Hauptchat-Pille mit
  // `relatedTaskId`. `pendingChannelOpenId` wird vom deepLink-Pfad gesetzt;
  // ein Effekt wartet bis `selectedSpace` passt und ruft dann
  // `handleOpenChannel` (inkl. WS-Connect) auf. `spaceChatHighlightId` wird
  // anschließend beim Render scharfgestellt + nach 1.8s wieder geleert.
  const [pendingChannelOpenId, setPendingChannelOpenId] = useState<string | null>(null);
  const [spaceChatHighlightId, setSpaceChatHighlightId] = useState<string | null>(null);
  // 1175c: Re-Render-Trigger fuer das Sender-Keys-Schloss im Channel-Header.
  // `subscribeSenderKeysChanged` feuert bei jedem Save in `aregoland_sender_keys`
  // oder `aregoland_received_sender_keys` — wir bumpen die Version, damit die
  // `isChannelEncryptedReady`-Heuristik live aktualisiert wird.
  const [senderKeysVersion, setSenderKeysVersion] = useState(0);
  useEffect(() => {
    const unsub = subscribeSenderKeysChanged(() => setSenderKeysVersion(v => v + 1));
    return unsub;
  }, []);

  // Aufgabe 1172a: Custom-Emojis pro Raum. State enthält die Liste für den
  // aktuell geöffneten Raum — wird beim Raum-Wechsel neu geladen und über
  // subscribeCustomEmojisChanged synchron gehalten (Settings-Sektion,
  // Picker und Chat-Render lesen aus demselben State).
  const [customEmojis, setCustomEmojis] = useState<SpaceCustomEmoji[]>([]);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [newEmojiShortcode, setNewEmojiShortcode] = useState("");
  const [newEmojiUploadError, setNewEmojiUploadError] = useState<string | null>(null);
  const [newEmojiPreview, setNewEmojiPreview] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [deleteEmojiId, setDeleteEmojiId] = useState<string | null>(null);
  const emojiFileRef = useRef<HTMLInputElement>(null);

  // Rooms (innerhalb eines Space; bis 1195 hießen sie „Subrooms")
  const [showCreateRoom, setShowCreateRoom] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [roomMemberIds, setRoomMemberIds] = useState<Set<string>>(new Set());
  const [openRoom, setOpenRoom] = useState<Room | null>(null);
  // Aufgabe 1195b: Eltern-Raum für rekursive Verschachtelung. null = direkt
  // unterm Haus. UI-Setter folgt in 1195c (Sub a3). Bis dahin nur über
  // programmatische API (createRoomInSpace).
  const [pendingParentRoomId, setPendingParentRoomId] = useState<string | null>(null);

  // (Overview Widgets entfernt — ersetzt durch Kachel-Grid)

  // Custom Roles
  const [showCreateRole, setShowCreateRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleColor, setNewRoleColor] = useState("#3b82f6");
  const [newRolePerms, setNewRolePerms] = useState<CustomRole["permissions"]>({ inviteMembers: false, removeMembers: false, manageChats: false, postNews: false, createEvents: false, viewSettings: false, visibleSettingsSections: [], manageCalendar: false, manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, sendPushToAll: false });
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  // 1173b: Confirmation-Dialog beim Kanal-Erstellen ohne eigene
  // Sicht-Permission. `pendingCreateChannel === "create"` → neuer Kanal,
  // `"edit"` → Bearbeiten. (Raum-Erstellung läuft seit 1195c inline im
  // CreateRoomSheet — kein separater "room"-Branch mehr.)
  const [pendingCreateChannel, setPendingCreateChannel] = useState<null | "create" | "edit">(null);
  const [deleteStep, setDeleteStep] = useState(0); // 0=none, 1=confirm, 2=transfer, 3=final
  const [transferToMember, setTransferToMember] = useState<string | null>(null);
  // 1266: Schutz-Schalter-Antrag (generisches Schema). Ersetzt den reinen FSK-
  // Antrag aus 1258d — selber Forgejo-Pfad, nur erweitert um andere Schalter
  // (Anzeigename-Regel, FSK-Modul-Toggle, Identitäts-Regel-Modul-Toggle).
  // States `fskAntragInstitution`/`fskAntragWebsite`/`fskAntragEmail`/
  // `fskAntragSent`/`fskFreischaltcode` bleiben — sie sind unabhängig vom
  // konkreten Schalter und werden in jedem Antrag gebraucht.
  const [fskAntragInstitution, setFskAntragInstitution] = useState("");
  const [fskAntragWebsite, setFskAntragWebsite] = useState("");
  const [fskAntragEmail, setFskAntragEmail] = useState("");
  const [fskAntragStufe, setFskAntragStufe] = useState<6 | 12 | 16>(6);
  const [fskAntragSent, setFskAntragSent] = useState(false);
  const [fskFreischaltcode, setFskFreischaltcode] = useState("");
  type ProtectionField = "fsk" | "identityRule" | "featureFsk" | "featureIdentityRule";
  const [protectionField, setProtectionField] = useState<ProtectionField>("fsk");
  const [protectionTargetIdentityRule, setProtectionTargetIdentityRule] = useState<IdentityRule>("mixed");
  const [protectionJustification, setProtectionJustification] = useState("");
  // 1168 Sub c: Voucher-Stub im Raum-Abo (9.3-Pattern, ohne Funktion).
  const [roomVoucherCode, setRoomVoucherCode] = useState("");
  // 1178a: Öffentliche URL — Antrag-Flow
  const [urlRequest, setUrlRequest] = useState<SpaceUrlRequest | null>(null);
  const [urlRequestLoading, setUrlRequestLoading] = useState(false);
  const [urlSheetOpen, setUrlSheetOpen] = useState(false);
  const [urlSlug, setUrlSlug] = useState("");
  const [urlSlugStatus, setUrlSlugStatus] = useState<"idle" | "checking" | "available" | "invalid_format" | "reserved" | "taken">("idle");
  const [urlName, setUrlName] = useState("");
  const [urlStreet, setUrlStreet] = useState("");
  const [urlPlz, setUrlPlz] = useState("");
  const [urlCity, setUrlCity] = useState("");
  const [urlCountry, setUrlCountry] = useState("Deutschland");
  const [urlContact, setUrlContact] = useState("");
  const [urlNotes, setUrlNotes] = useState("");
  const [urlDisclaimer, setUrlDisclaimer] = useState(false);
  const [urlSubmitting, setUrlSubmitting] = useState(false);

  // 1217c: Haus-Knoten-Verwaltung. spaceNodes wird beim Öffnen der Sektion
  // geladen, refresht über WS-Events `space_node_registered`/`-revoked`, plus
  // 30 s-Polling während die Sektion offen ist (Online-Indikator hängt am
  // serverseitig angereicherten is_online aus aktiven WS-Sessions).
  const [spaceNodes, setSpaceNodes] = useState<SpaceNode[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [nodesFilter, setNodesFilter] = useState("");
  const [showAddNodeDialog, setShowAddNodeDialog] = useState(false);
  const [addNodeToken, setAddNodeToken] = useState("");
  const [addNodeLabel, setAddNodeLabel] = useState("");
  const [addNodeScopeMode, setAddNodeScopeMode] = useState<"all" | "rooms">("all");
  const [addNodeRoomIds, setAddNodeRoomIds] = useState<Set<string>>(new Set());
  const [addNodeSubmitting, setAddNodeSubmitting] = useState(false);
  const [addNodeError, setAddNodeError] = useState<string | null>(null);
  const [revokeNodeId, setRevokeNodeId] = useState<string | null>(null);
  const [revokeNodeBusy, setRevokeNodeBusy] = useState(false);

  // 1217e: Speicher-Anbieter (Card 6.73 Sub e). Foundation-Schicht — UI bietet
  // aktuell nur den Default (Aregoland-Hetzner). Weitere Anbieter (OneDrive,
  // Google Drive, NextCloud, eigener S3) folgen mit der Dokumente-Welle.
  const [storageProvider, setStorageProvider] = useState<SpaceStorageProviderResponse | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);

  // News/Posts
  const [showCreatePost, setShowCreatePost] = useState(false);
  const [postTitle, setPostTitle] = useState("");
  const [postText, setPostText] = useState("");
  const [postBadge, setPostBadge] = useState<SpacePost["badge"]>("news");
  const [postPinned, setPostPinned] = useState(false);
  // 1171a: Vorraum-Flag — Posts mit `public === true` sehen auch Gäste.
  const [postPublic, setPostPublic] = useState(false);
  const [postEventDate, setPostEventDate] = useState("");
  const [postEventTime, setPostEventTime] = useState("");
  const [postEventLocation, setPostEventLocation] = useState("");
  const [newsFilter, setNewsFilter] = useState<"all" | "announcement" | "news" | "event">("all");
  const [expandedComments, setExpandedComments] = useState<Set<string>>(new Set());
  const [commentText, setCommentText] = useState<Record<string, string>>({});

  // Status Board
  const [statusFilter, setStatusFilter] = useState<AbsenceStatusType | "all">("all");
  const [statusSort, setStatusSort] = useState<"name" | "date">("date");

  // 1171b: Melden-Sheet — wird sowohl für Nachrichten (`type: 'message'`) als
  // auch für Mitglieder (`type: 'member'`) verwendet. Bei Nachrichten ist
  // `channelId` gesetzt und `preview` der Nachrichten-Text.
  const [reportSheet, setReportSheet] = useState<{
    type: 'message' | 'member';
    targetId: string;
    channelId?: string;
    preview?: string;
  } | null>(null);
  const [reportTargetRole, setReportTargetRole] = useState<string>("founder");
  const [reportAnonymous, setReportAnonymous] = useState(false);
  const [reportNote, setReportNote] = useState("");
  // Re-Render-Trigger nach „als gesehen markieren" (lokaler localStorage-Schreiber).
  const [reportSeenBump, setReportSeenBump] = useState(0);

  // 1176: Soft-Block (Niu Niu Niu). Drei-Schritt-Flow ab Meldungen-Tab:
  // 1) Bagatell-Hinweis-Modal (Schutz vor Überreaktion),
  // 2) Soft-Block-Sheet (Scope/Dauer/Begründung),
  // 3) POST /soft-block + Re-Fetch des Listenstands.
  const [softBlockBagatelle, setSoftBlockBagatelle] = useState<{ report: SpaceReport } | null>(null);
  const [softBlockSheet, setSoftBlockSheet] = useState<{ report: SpaceReport } | null>(null);
  const [softBlockScope, setSoftBlockScope] = useState<SoftBlockScope>('space-post');
  const [softBlockDays, setSoftBlockDays] = useState<number>(1);
  const [softBlockReason, setSoftBlockReason] = useState<string>("");
  const [softBlockSuggestion, setSoftBlockSuggestion] = useState<SoftBlockSuggestion | null>(null);
  // Pro Report den gesetzten Soft-Block speichern, damit der „bearbeitet"-
  // Status im Meldungen-Tab dauerhaft sichtbar ist. Map: reportId → SoftBlock.
  const [softBlocksByReport, setSoftBlocksByReport] = useState<Record<string, SoftBlock>>({});
  // 1208: Permanent-Bann — parallel zum Soft-Block-Flow.
  const [permanentBanBagatelle, setPermanentBanBagatelle] = useState<{ report: SpaceReport } | null>(null);
  const [permanentBanSheet, setPermanentBanSheet] = useState<{ report: SpaceReport; targetId: string } | null>(null);
  const [permanentBanReason, setPermanentBanReason] = useState<string>("");
  const [permanentBansByReport, setPermanentBansByReport] = useState<Record<string, SpaceBan>>({});
  const [spacePermanentBans, setSpacePermanentBans] = useState<Record<string, SpaceBan[]>>({});
  // Pro Raum die Blocks aller Mitglieder cachen (für den Status der Meldungen).
  const [spaceSoftBlocks, setSpaceSoftBlocks] = useState<Record<string, SoftBlock[]>>({});

  // Timetable
  const [timetableDay, setTimetableDay] = useState<number>(() => {
    const d = new Date().getDay();
    return d >= 1 && d <= 5 ? d : 1;
  });
  const [showTimetableForm, setShowTimetableForm] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimetableEntry | null>(null);
  const [ttSubject, setTtSubject] = useState("");
  const [ttTeacher, setTtTeacher] = useState("");
  const [ttRoom, setTtRoom] = useState("");
  const [ttStart, setTtStart] = useState("08:00");
  const [ttEnd, setTtEnd] = useState("08:45");
  const [ttStatus, setTtStatus] = useState<TimetableEntryStatus>("normal");
  const [ttSubTeacher, setTtSubTeacher] = useState("");
  const [ttSubRoom, setTtSubRoom] = useState("");
  const [ttNote, setTtNote] = useState("");
  const [cancellationCount, setCancellationCount] = useState(0);
  const [showChildScheduleModal, setShowChildScheduleModal] = useState(false);
  const [csChildId, setCsChildId] = useState("");
  const [csOgsStart, setCsOgsStart] = useState("");
  const [csOgsEnd, setCsOgsEnd] = useState("");
  const [csHortStart, setCsHortStart] = useState("");
  const [csHortEnd, setCsHortEnd] = useState("");
  const [csBusArr, setCsBusArr] = useState("");
  const [csBusDep, setCsBusDep] = useState("");
  const [csNotes, setCsNotes] = useState("");
  const [csExistingId, setCsExistingId] = useState<string | null>(null);
  const [dayPlanDate, setDayPlanDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dayPlanChildId, setDayPlanChildId] = useState<string | null>(null);
  const [showHolidayForm, setShowHolidayForm] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<import("@/app/types").SchoolHoliday | null>(null);
  const [hdTitle, setHdTitle] = useState("");
  const [hdStart, setHdStart] = useState("");
  const [hdEnd, setHdEnd] = useState("");
  const [hdType, setHdType] = useState<"holiday" | "closure" | "teacher_day">("holiday");

  // Absence Report Modal
  const [showAbsenceModal, setShowAbsenceModal] = useState(false);
  const [absenceStep, setAbsenceStep] = useState(0);
  const [absenceIsParent, setAbsenceIsParent] = useState(false);
  const [absenceLinkedChildren, setAbsenceLinkedChildren] = useState<LinkedChild[]>([]);
  const [absenceSelectedChild, setAbsenceSelectedChild] = useState<string | null>(null);
  const [absenceType, setAbsenceType] = useState<AbsenceStatusType>("sick");
  const [absenceLabel, setAbsenceLabel] = useState("");
  const [absenceNote, setAbsenceNote] = useState("");
  const [absenceStartDate, setAbsenceStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [absenceEndDate, setAbsenceEndDate] = useState("");
  const [absenceRangeMode, setAbsenceRangeMode] = useState<"today" | "range">("today");

  // Booking Template Creator Modal
  const [showBookingWizard, setShowBookingWizard] = useState(false);
  const [bookingStep, setBookingStep] = useState(0);
  const [bookingTitle, setBookingTitle] = useState("");
  const [bookingDate, setBookingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bookingStartTime, setBookingStartTime] = useState("08:00");
  const [bookingEndTime, setBookingEndTime] = useState("12:00");
  const [bookingSlotDuration, setBookingSlotDuration] = useState(15);
  const [bookingBreakMin, setBookingBreakMin] = useState(5);
  const [bookingSlotFlex, setBookingSlotFlex] = useState<SlotFlexibility>("fixed");
  const [bookingMaxPerMember, setBookingMaxPerMember] = useState(1);

  // Booking Slot Picker (Member view)
  const [showSlotPicker, setShowSlotPicker] = useState(false);
  const [slotPickerTemplate, setSlotPickerTemplate] = useState<BookingTemplate | null>(null);
  const [slotPickerConfirm, setSlotPickerConfirm] = useState<string | null>(null); // slotId pending confirm

  // Booking Request Form (Member view — flexible/no-slot)
  const [showBookingRequest, setShowBookingRequest] = useState(false);
  const [bookingReqTemplateId, setBookingReqTemplateId] = useState("");
  const [bookingReqTimes, setBookingReqTimes] = useState<string[]>([""]);
  const [bookingReqMessage, setBookingReqMessage] = useState("");

  const openBookingWizard = useCallback(() => {
    setBookingStep(0);
    setBookingTitle("");
    setBookingDate(new Date().toISOString().slice(0, 10));
    setBookingStartTime("08:00");
    setBookingEndTime("12:00");
    setBookingSlotDuration(15);
    setBookingBreakMin(5);
    setBookingSlotFlex("fixed");
    setBookingMaxPerMember(1);
    setShowBookingWizard(true);
  }, []);

  const bookingPreviewSlots = useMemo(() => {
    if (!showBookingWizard) return [];
    return generateSlots(bookingStartTime, bookingEndTime, bookingSlotDuration, bookingBreakMin);
  }, [showBookingWizard, bookingStartTime, bookingEndTime, bookingSlotDuration, bookingBreakMin]);

  const submitBookingTemplate = useCallback(() => {
    if (!selectedSpace || !identity || !bookingTitle.trim()) return;
    addTemplate({
      spaceId: selectedSpace.id,
      title: bookingTitle.trim(),
      createdBy: identity.aregolandId,
      date: bookingDate,
      startTime: bookingStartTime,
      endTime: bookingEndTime,
      slotDuration: bookingSlotDuration,
      slotFlex: bookingSlotFlex,
      breakBetween: bookingBreakMin,
      maxBookingsPerMember: bookingMaxPerMember,
    });
    setShowBookingWizard(false);
    if (onShowToast) onShowToast(t("spaces.bookingTemplateCreated"), "info");
  }, [selectedSpace, identity, bookingTitle, bookingDate, bookingStartTime, bookingEndTime, bookingSlotDuration, bookingSlotFlex, bookingBreakMin, bookingMaxPerMember, onShowToast, t]);

  // Space booking templates for member view (memoized)
  const spaceBookingTemplates = useMemo(() => {
    if (!selectedSpace) return [];
    return getTemplatesBySpace(selectedSpace.id);
  }, [selectedSpace, showBookingWizard, showSlotPicker]); // re-derive after wizard/picker closes

  const openSlotPicker = useCallback((tmpl: BookingTemplate) => {
    setSlotPickerTemplate(tmpl);
    setSlotPickerConfirm(null);
    setShowSlotPicker(true);
  }, []);

  const confirmBookSlot = useCallback(() => {
    if (!slotPickerTemplate || !slotPickerConfirm || !identity) return;
    const memberBookings = countMemberBookings(slotPickerTemplate.id, identity.aregolandId);
    if (memberBookings >= slotPickerTemplate.maxBookingsPerMember) {
      if (onShowToast) onShowToast(t("spaces.bookingMaxReached"), "error");
      return;
    }
    updateSlotStatus(slotPickerTemplate.id, slotPickerConfirm, "booked", identity.aregolandId);
    setShowSlotPicker(false);
    if (onShowToast) onShowToast(t("spaces.bookingBooked"), "info");
  }, [slotPickerTemplate, slotPickerConfirm, identity, onShowToast, t]);

  const openBookingRequestForm = useCallback((templateId: string) => {
    setBookingReqTemplateId(templateId);
    setBookingReqTimes([""]);
    setBookingReqMessage("");
    setShowBookingRequest(true);
  }, []);

  const submitBookingRequest = useCallback(() => {
    if (!identity || !bookingReqTemplateId) return;
    const times = bookingReqTimes.filter(t => t.trim());
    addRequest({
      templateId: bookingReqTemplateId,
      requestedBy: identity.aregolandId,
      preferredTimes: times.length > 0 ? times : undefined,
      message: bookingReqMessage.trim() || undefined,
    });
    setShowBookingRequest(false);
    if (onShowToast) onShowToast(t("spaces.bookingRequestSent"), "info");
  }, [identity, bookingReqTemplateId, bookingReqTimes, bookingReqMessage, onShowToast, t]);

  const openAbsenceModal = useCallback(() => {
    // Determine if user is a parent (has linked children)
    try {
      const profiles = JSON.parse(localStorage.getItem("aregoland_child_profiles") ?? "{}");
      const childIds = Object.keys(profiles);
      if (childIds.length > 0) {
        setAbsenceIsParent(true);
        setAbsenceLinkedChildren(childIds.map(id => ({
          child_id: id,
          fsk_stufe: 0,
          displayName: profiles[id]?.displayName || profiles[id]?.nickname || id.slice(0, 8),
          firstName: profiles[id]?.firstName,
        })));
      } else {
        setAbsenceIsParent(false);
        setAbsenceLinkedChildren([]);
      }
    } catch {
      setAbsenceIsParent(false);
      setAbsenceLinkedChildren([]);
    }
    setAbsenceStep(0);
    setAbsenceSelectedChild(null);
    setAbsenceType("sick");
    setAbsenceLabel("");
    setAbsenceNote("");
    setAbsenceStartDate(new Date().toISOString().slice(0, 10));
    setAbsenceEndDate("");
    setAbsenceRangeMode("today");
    setShowAbsenceModal(true);
  }, []);

  const submitAbsenceReport = useCallback(() => {
    if (!selectedSpace || !identity) return;
    const memberId = absenceIsParent && absenceSelectedChild ? absenceSelectedChild : identity.aregolandId;
    const record = {
      memberId,
      spaceId: selectedSpace.id,
      type: absenceType,
      label: absenceType === "other" ? absenceLabel : undefined,
      startDate: absenceRangeMode === "today" ? new Date().toISOString().slice(0, 10) : absenceStartDate,
      endDate: absenceRangeMode === "range" && absenceEndDate ? absenceEndDate : undefined,
      note: absenceNote || undefined,
      reportedBy: identity.aregolandId,
      childId: absenceIsParent && absenceSelectedChild ? absenceSelectedChild : undefined,
    };
    try {
      addAbsenceStatus(record);
    } catch {
      queueAbsenceReport(record);
    }
    setShowAbsenceModal(false);
    if (onShowToast) onShowToast(t("spaces.absenceReported"), "info");
  }, [selectedSpace, identity, absenceIsParent, absenceSelectedChild, absenceType, absenceLabel, absenceStartDate, absenceEndDate, absenceRangeMode, absenceNote, onShowToast, t]);

  // Discover — öffentliche Space-Suche
  const [discoverSpaces, setDiscoverSpaces] = useState<PublicSpace[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSort, setDiscoverSort] = useState<"name" | "mitglieder" | "neueste" | "aktivitaet">("name");
  const [discoverLang, setDiscoverLang] = useState<string>(localStorage.getItem('aregoland_language') ?? 'de');
  const [discoverSearch, setDiscoverSearch] = useState("");
  const [discoverTag, setDiscoverTag] = useState<string | null>(null);
  const [discoverTags, setDiscoverTags] = useState<string[]>([]);

  // Aufgabe 1082: abonnierte Community-Kalender (Set von spaceIds für UI-Feedback)
  const [subscribedSpaceIds, setSubscribedSpaceIds] = useState<Set<string>>(() =>
    new Set(loadSubscriptions().map(s => s.spaceId))
  );
  useEffect(() => {
    const refresh = () => setSubscribedSpaceIds(new Set(loadSubscriptions().map(s => s.spaceId)));
    return subscribeSubscriptionsChanged(refresh);
  }, []);

  // 1168 Sub c: Beim Mount für jeden Raum, in dem ich Gründer bin, den
  // Server-Stand des Raum-Abos synchronisieren. Heartbeat-Pattern — Server
  // erkennt fehlende Subscription-Zeilen und legt einen 7-Tage-Trial an.
  useEffect(() => {
    if (!identity) return;
    let cancelled = false;
    (async () => {
      const owned = spaces.filter(s => s.id !== AREGOLAND_OFFICIAL_ID && s.founderId === identity.aregolandId);
      for (const space of owned) {
        const state = await initSpaceSubscription(space.id, identity.aregolandId);
        if (cancelled || !state) continue;
        setSpaces(prev => {
          const next = prev.map(s => s.id === space.id ? {
            ...s,
            paidUntil: state.paid_until,
            autoRenew: state.auto_renew,
            payStatus: state.pay_status as SpacePayStatus,
          } : s);
          saveSpaces(next);
          return next;
        });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.aregolandId]);

  // 1168 Sub c: Beim Öffnen eines Raums den Server-Pay-Stand neu laden, damit
  // Mitglieder den aktuellen Sperr-Status sehen (auch ohne erneute Sync via
  // P2P). Für Räume in denen ich nicht Mitglied bin würde sich der Aufruf
  // nicht lohnen — wir filtern in der Effekt-Closure.
  useEffect(() => {
    if (!selectedSpace || view !== "detail") return;
    if (selectedSpace.id === AREGOLAND_OFFICIAL_ID) return;
    let cancelled = false;
    fetchSpaceSubscription(selectedSpace.id).then(state => {
      if (cancelled || !state) return;
      setSpaces(prev => {
        const next = prev.map(s => s.id === selectedSpace.id ? {
          ...s,
          paidUntil: state.paid_until,
          autoRenew: state.auto_renew,
          payStatus: state.pay_status as SpacePayStatus,
        } : s);
        saveSpaces(next);
        return next;
      });
      setSelectedSpace(s => s && s.id === selectedSpace.id ? {
        ...s,
        paidUntil: state.paid_until,
        autoRenew: state.auto_renew,
        payStatus: state.pay_status as SpacePayStatus,
      } : s);
    }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSpace?.id, view]);

  // 1178a: Slug-Verfügbarkeit (debounced) prüfen, sobald der Gründer im
  // Antrag-Sheet etwas in das Slug-Feld tippt.
  useEffect(() => {
    if (!urlSheetOpen) return;
    const slug = urlSlug.trim().toLowerCase();
    if (!slug) { setUrlSlugStatus("idle"); return; }
    setUrlSlugStatus("checking");
    let cancelled = false;
    const timer = setTimeout(async () => {
      const r = await checkUrlSlugAvailable(slug);
      if (cancelled) return;
      if (r.available) setUrlSlugStatus("available");
      else setUrlSlugStatus((r.reason as any) ?? "invalid_format");
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [urlSlug, urlSheetOpen]);

  // 1178a: Aktuellen Status des URL-Antrags laden, sobald der Gründer in den
  // Settings-Tab eines Raumes wechselt. Nur Gründer brauchen den Stand.
  useEffect(() => {
    if (!selectedSpace || view !== "detail" || activeTab !== "settings") return;
    if (selectedSpace.id === AREGOLAND_OFFICIAL_ID) return;
    if (selectedSpace.founderId !== identity?.aregolandId) {
      setUrlRequest(null);
      return;
    }
    let cancelled = false;
    setUrlRequestLoading(true);
    fetchSpaceUrlRequest(selectedSpace.id).then(req => {
      if (cancelled) return;
      setUrlRequest(req);
    }).finally(() => { if (!cancelled) setUrlRequestLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSpace?.id, view, activeTab]);

  // 1178b: WS-Push „space_url_status" triggert ein Re-Fetch — der Settings-Tab
  // soll den neuen Stand ohne Reload zeigen, sobald Aras aktiviert/ablehnt.
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (!detail || !selectedSpace || detail.space_id !== selectedSpace.id) return;
      fetchSpaceUrlRequest(selectedSpace.id).then(req => setUrlRequest(req));
    };
    window.addEventListener('aregoland-space-url-status', handler);
    return () => window.removeEventListener('aregoland-space-url-status', handler);
  }, [selectedSpace?.id]);

  // Aufgabe 1082: beim Mount Snapshot aller eigenen öffentlichen Räume an Subscriber pushen.
  // Damit wird der server-seitige Feed-Cache initial seeded — sonst sehen frisch
  // abonnierte Clients leere Listen, bis der nächste Event-Post passiert.
  useEffect(() => {
    const seed = () => {
      try {
        const list: Space[] = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
        for (const s of list) {
          if (s.visibility !== "public") continue;
          const events = (s.posts ?? [])
            .filter((p: SpacePost) => p.badge === "event" && p.eventDate)
            .map((p: SpacePost) => ({
              post_id: p.id,
              title: p.title,
              event_date: p.eventDate!,
              event_time: p.eventTime ?? null,
              event_location: p.eventLocation ?? null,
              description: p.text ?? null,
              // Aufgabe 1178b: public-Flag im Seed mitsenden, damit der erste
              // Server-Cache nach App-Start nicht alle Events als „öffentlich"
              // im Public-Render zeigt.
              public: !!p.public,
            }));
          if (events.length > 0) broadcastSpaceCalendar(s.id, events).catch(() => {});
        }
      } catch { /* ignore */ }
    };
    const timer = setTimeout(seed, 1500);
    return () => clearTimeout(timer);
  }, []);

  // Beitrittsanfragen
  const [pendingRequests, setPendingRequests] = useState<PendingJoinRequest[]>(() => loadPendingRequests());
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [joinRequestSent, setJoinRequestSent] = useState<Set<string>>(new Set());

  // ── Space Call State ──
  const [spaceCallState, setSpaceCallState] = useState<SpaceCallState>("idle");
  const [spaceCallMode, setSpaceCallMode] = useState<SpaceCallMode>("mesh");
  const [spaceCallMediaType, setSpaceCallMediaType] = useState<CallMediaType>("audio");
  const [spaceCallParticipants, setSpaceCallParticipants] = useState<SpaceCallParticipant[]>([]);
  const [spaceCallLocalStream, setSpaceCallLocalStream] = useState<MediaStream | null>(null);
  const [spaceCallModeratorId, setSpaceCallModeratorId] = useState<string | null>(null);
  const spaceCallManagerRef = useRef<SpaceCallManager | null>(null);
  const [showAddParticipant, setShowAddParticipant] = useState(false);

  // Kinderschutz: calls_enabled pruefen
  const callsAllowed = useMemo(() => {
    try {
      const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}");
      if (!id.is_child && id.accountType !== "child") return true;
      // Kind-Konto: calls_enabled aus child_settings
      const settings = JSON.parse(localStorage.getItem("aregoland_child_settings") ?? "{}");
      return settings.calls_enabled !== false;
    } catch { return true; }
  }, []);

  const maxCallParticipants = useMemo(() => {
    try {
      const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}");
      if (!id.is_child && id.accountType !== "child") return Infinity;
      const settings = JSON.parse(localStorage.getItem("aregoland_child_settings") ?? "{}");
      return settings.max_call_participants ?? Infinity;
    } catch { return Infinity; }
  }, []);

  // SpaceCallManager initialisieren
  useEffect(() => {
    const mgr = new SpaceCallManager({
      onStateChange: setSpaceCallState,
      onModeChange: setSpaceCallMode,
      onParticipantsChange: setSpaceCallParticipants,
      onLocalStream: setSpaceCallLocalStream,
      onError: (err) => {
        console.error("[SpaceCall] Fehler:", err);
        if (onShowToast) onShowToast(err, "warning");
      },
      onModeratorChange: setSpaceCallModeratorId,
      onKicked: () => {
        if (onShowToast) onShowToast(t("spaceCall.kicked"), "warning");
      },
      onMutedByModerator: (track) => {
        if (onShowToast) onShowToast(t("spaceCall.mutedByModerator"), "info");
      },
    });
    spaceCallManagerRef.current = mgr;
    return () => { mgr.destroy(); spaceCallManagerRef.current = null; };
  }, []);

  // 1217c: Haus-Knoten — fetcht beim Öffnen der „nodes"-Sektion, refresht bei
  // WS-Events vom Server, pollt alle 30 s während die Sektion offen ist
  // (Online-Indikator). Wird beim Wechsel des selectedSpace neu aufgebaut.
  useEffect(() => {
    if (!selectedSpace || !settingsOpen["nodes"]) {
      setSpaceNodes([]);
      return;
    }
    const spaceId = selectedSpace.id;
    let cancelled = false;
    const load = async () => {
      setNodesLoading(true);
      const nodes = await listSpaceNodes(spaceId);
      if (!cancelled) {
        setSpaceNodes(nodes);
        setNodesLoading(false);
      }
    };
    void load();
    const poll = window.setInterval(() => { void load(); }, 30_000);
    const onRegistered = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as { node?: SpaceNode } | undefined;
      if (detail?.node?.space_id === spaceId) void load();
    };
    const onRevoked = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as { space_id?: string } | undefined;
      if (detail?.space_id === spaceId) void load();
    };
    window.addEventListener("aregoland-space-node-registered", onRegistered);
    window.addEventListener("aregoland-space-node-revoked", onRevoked);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.removeEventListener("aregoland-space-node-registered", onRegistered);
      window.removeEventListener("aregoland-space-node-revoked", onRevoked);
    };
  }, [selectedSpace?.id, settingsOpen["nodes"]]);

  // 1217e: Speicher-Anbieter laden beim Öffnen der „storage"-Sektion.
  useEffect(() => {
    if (!selectedSpace || !settingsOpen["storage"]) {
      setStorageProvider(null);
      return;
    }
    const spaceId = selectedSpace.id;
    let cancelled = false;
    const load = async () => {
      setStorageLoading(true);
      const data = await getSpaceStorageProvider(spaceId);
      if (!cancelled) {
        setStorageProvider(data);
        setStorageLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [selectedSpace?.id, settingsOpen["storage"]]);

  const handleJoinSpaceCall = useCallback((mediaType: CallMediaType) => {
    if (!selectedSpace || !identity || !callsAllowed) return;
    const mgr = spaceCallManagerRef.current;
    if (!mgr || mgr.getState() !== "idle") return;
    // Kinderschutz: max participants check
    // (Server prueft auch, aber Client-Side Gate)
    setSpaceCallMediaType(mediaType);
    mgr.join(selectedSpace.id, identity.aregolandId, mediaType);
  }, [selectedSpace, identity, callsAllowed]);

  const handleLeaveSpaceCall = useCallback(() => {
    spaceCallManagerRef.current?.leave();
  }, []);

  const getSpaceCallDisplayName = useCallback((aregolandId: string) => {
    if (!selectedSpace) return aregolandId;
    const member = selectedSpace.members.find(m => m.aregolandId === aregolandId);
    if (member) return memberDisplayName(member, selectedSpace);
    return aregolandId.slice(0, 8);
  }, [selectedSpace]);

  // Support-Chat
  // Issues landen anonym in Aregoland/aregoland auf Forgejo (Open-Source-Repo).
  // 15-Min-Aggregation: weitere Nachrichten innerhalb des Fensters werden als
  // Kommentare am bestehenden Issue angehängt statt neuer Issues zu erzeugen.
  interface SupportMsg {
    id: string;
    text: string;
    fromUser: boolean;
    issueNumber?: number;
    issueUrl?: string;
    imageUrls?: string[];
    timestamp: string;
  }
  const SUPPORT_KEY = 'aregoland_support_messages';
  const SUPPORT_LAST_ISSUE_KEY = 'aregoland_support_last_issue';
  const SUPPORT_AGGREGATION_MS = 15 * 60 * 1000;
  const SUPPORT_HINT_DISMISSED_KEY = 'aregoland_support_hint_dismissed';
  const loadSupportMsgs = (): SupportMsg[] => { try { return JSON.parse(localStorage.getItem(SUPPORT_KEY) ?? '[]'); } catch { return []; } };
  const saveSupportMsgs = (msgs: SupportMsg[]) => localStorage.setItem(SUPPORT_KEY, JSON.stringify(msgs));
  type LastIssue = { number: number; timestamp: number; htmlUrl: string };
  const loadLastSupportIssue = (): LastIssue | null => {
    try { return JSON.parse(localStorage.getItem(SUPPORT_LAST_ISSUE_KEY) ?? 'null'); }
    catch { return null; }
  };
  const saveLastSupportIssue = (v: LastIssue) => localStorage.setItem(SUPPORT_LAST_ISSUE_KEY, JSON.stringify(v));

  const detectSupportPlatform = (): string => {
    const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    if (/Android/i.test(ua)) return 'Mobile/Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'Mobile/iOS';
    if (/Mobile/i.test(ua)) return 'Mobile';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'Desktop/macOS';
    if (/Windows/i.test(ua)) return 'Desktop/Windows';
    if (/Linux/i.test(ua)) return 'Desktop/Linux';
    return 'Desktop';
  };
  const fileToSupportBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('file_read_failed'));
      reader.readAsDataURL(file);
    });

  const [supportMessages, setSupportMessages] = useState<SupportMsg[]>(() => loadSupportMsgs());
  const [supportInput, setSupportInput] = useState("");
  const [supportSending, setSupportSending] = useState(false);
  const [supportPendingFiles, setSupportPendingFiles] = useState<File[]>([]);
  const [supportHintDismissed, setSupportHintDismissed] = useState<boolean>(() => localStorage.getItem(SUPPORT_HINT_DISMISSED_KEY) === '1');
  const supportEndRef = useRef<HTMLDivElement>(null);
  const supportFileInputRef = useRef<HTMLInputElement>(null);

  const dismissSupportHint = () => {
    localStorage.setItem(SUPPORT_HINT_DISMISSED_KEY, '1');
    setSupportHintDismissed(true);
  };

  const handlePickSupportFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (!picked.length) return;
    const maxBytes = 5 * 1024 * 1024;
    const valid = picked.filter(f => f.type.startsWith('image/') && f.size <= maxBytes);
    setSupportPendingFiles(prev => [...prev, ...valid].slice(0, 5));
    e.target.value = '';
  };

  const removeSupportPendingFile = (idx: number) => {
    setSupportPendingFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSendSupport = async () => {
    const trimmed = supportInput.trim();
    if ((!trimmed && supportPendingFiles.length === 0) || !identity || supportSending) return;
    setSupportSending(true);
    const text = trimmed || '(nur Screenshot)';
    const filesSnapshot = supportPendingFiles;
    setSupportInput("");
    setSupportPendingFiles([]);

    // Nachricht optimistisch ins lokale Log
    const userMsg: SupportMsg = { id: `sup-${Date.now()}`, text, fromUser: true, timestamp: new Date().toISOString() };
    const updated = [...supportMessages, userMsg];
    setSupportMessages(updated);
    saveSupportMsgs(updated);
    setTimeout(() => supportEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);

    // Screenshots → Base64
    let screenshots: Array<{ filename: string; contentType: string; dataBase64: string }> = [];
    try {
      screenshots = await Promise.all(filesSnapshot.map(async (f) => ({
        filename: f.name,
        contentType: f.type || 'image/png',
        dataBase64: await fileToSupportBase64(f),
      })));
    } catch {
      const errMsg: SupportMsg = { id: `sup-err-${Date.now()}`, text: 'Screenshot konnte nicht gelesen werden. Bitte erneut versuchen.', fromUser: false, timestamp: new Date().toISOString() };
      const withErr = [...updated, errMsg];
      setSupportMessages(withErr);
      saveSupportMsgs(withErr);
      setSupportSending(false);
      return;
    }

    // 15-Minuten-Aggregation: zweite Nachricht innerhalb des Fensters → Kommentar
    const last = loadLastSupportIssue();
    const now = Date.now();
    const aggregateOn = last && (now - last.timestamp) < SUPPORT_AGGREGATION_MS ? last.number : null;

    try {
      const platform = detectSupportPlatform();
      const locale = i18n.language || 'de';
      const isMobile = platform.startsWith('Mobile');
      const res = await fetch('/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          aregoland_id: identity.aregolandId,
          issue_number: aggregateOn,
          version: `${__APP_VERSION__} (${__GIT_HASH__})`,
          platform,
          locale,
          labels: ['triage', 'support', isMobile ? 'mobile' : 'desktop'],
          screenshots,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const issueNumber: number = data.issue_number;
        const htmlUrl: string = data.html_url || '';
        saveLastSupportIssue({ number: issueNumber, timestamp: now, htmlUrl });
        const isComment = data.kind === 'comment';
        const confirmMsg: SupportMsg = {
          id: `sup-confirm-${Date.now()}`,
          text: isComment
            ? `Ergänzung an Issue #${issueNumber} angehängt.`
            : `Als Issue #${issueNumber} weitergeleitet.`,
          fromUser: false,
          issueNumber,
          issueUrl: htmlUrl || undefined,
          timestamp: new Date().toISOString(),
        };
        userMsg.issueNumber = issueNumber;
        userMsg.issueUrl = htmlUrl || undefined;
        const withConfirm = [...updated.map(m => m.id === userMsg.id ? userMsg : m), confirmMsg];
        setSupportMessages(withConfirm);
        saveSupportMsgs(withConfirm);
        setTimeout(() => supportEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
      } else if (res.status === 429) {
        const rateLimitMsg: SupportMsg = { id: `sup-err-${Date.now()}`, text: 'Langsamer bitte! Warte kurz bevor du weitere Nachrichten sendest.', fromUser: false, timestamp: new Date().toISOString() };
        const withErr = [...updated, rateLimitMsg];
        setSupportMessages(withErr);
        saveSupportMsgs(withErr);
      } else {
        const errMsg: SupportMsg = { id: `sup-err-${Date.now()}`, text: 'Nachricht konnte nicht gesendet werden. Bitte versuche es erneut.', fromUser: false, timestamp: new Date().toISOString() };
        const withErr = [...updated, errMsg];
        setSupportMessages(withErr);
        saveSupportMsgs(withErr);
      }
    } catch {
      const errMsg: SupportMsg = { id: `sup-err-${Date.now()}`, text: 'Server nicht erreichbar. Bitte versuche es später.', fromUser: false, timestamp: new Date().toISOString() };
      const withErr = [...updated, errMsg];
      setSupportMessages(withErr);
      saveSupportMsgs(withErr);
    }
    setSupportSending(false);
  };

  // Scan invite
  const [scanInput, setScanInput] = useState("");
  const inviteScannerRef = useRef<Html5Qrcode | null>(null);
  const inviteScanContainerRef = useRef<HTMLDivElement>(null);
  const [inviteScanning, setInviteScanning] = useState(false);
  const [inviteScanError, setInviteScanError] = useState("");
  const [inviteJoined, setInviteJoined] = useState(false);

  // Roadmap collapsible state
  const [openRoadmap, setOpenRoadmap] = useState<Record<string, boolean>>({ done: false, wip: true, planned: false });
  const toggleRoadmap = (key: string) => setOpenRoadmap(prev => ({ ...prev, [key]: !prev[key] }));

  // Deep-Link: direkt in einen Space + Tab navigieren (optional mit autoCall)
  useEffect(() => {
    if (!deepLink) return;
    // Spaces neu laden (könnte gerade per join_response hinzugefügt worden sein)
    const userSpaces = loadSpaces().filter(s => s.id !== AREGOLAND_OFFICIAL_ID);
    const all = [AREGOLAND_OFFICIAL_SPACE, ...userSpaces];
    const ordered = applyOrder(all);
    setSpaces(ordered);
    const target = ordered.find(s => s.id === deepLink.spaceId);
    if (target) {
      setSelectedSpace(target);
      setView("detail");
      setActiveTab((deepLink.tab ?? "overview") as typeof activeTab);
      // Auto-Call starten (z.B. bei Promote von 1:1 → Gruppen-Call)
      if (deepLink.autoCall && identity) {
        const mediaType = deepLink.autoCall;
        setTimeout(() => {
          const mgr = spaceCallManagerRef.current;
          if (mgr && mgr.getState() === "idle") {
            setSpaceCallMediaType(mediaType);
            mgr.join(target.id, identity.aregolandId, mediaType);
          }
        }, 300);
      }
      // 1160b: Channel-Deep-Link aus dem Mini-Chat („Im Chat öffnen") oder
      // einer task_discussion_marker-Pille im Raum-Chat. chats-Tab aktivieren,
      // Channel-Open im Folge-Effekt anstoßen (wartet auf neuen Render mit
      // gesetztem selectedSpace + frischem connectToChannel-Callback).
      if (deepLink.channelId) {
        setActiveTab("chats");
        setPendingChannelOpenId(deepLink.channelId);
        if (deepLink.focusMessageId) {
          setSpaceChatHighlightId(deepLink.focusMessageId);
        }
      }
    }
    onDeepLinkConsumed?.();
  }, [deepLink]);

  // Stiller Heartbeat für öffentliche Spaces (alle 3 Tage, für Nutzer unsichtbar)
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    if ((selectedSpace.visibility ?? "private") !== "public") return;
    if (selectedSpace.founderId !== identity.aregolandId) return;
    maybeHeartbeat({
      space_id: selectedSpace.id,
      name: selectedSpace.name,
      beschreibung: selectedSpace.description,
      sprache: localStorage.getItem('aregoland_language') ?? 'de',
      tags: selectedSpace.tags ?? [],
      mitgliederzahl: selectedSpace.members.length,
      gruender_id: identity.aregolandId,
      inactivity_policy: selectedSpace.inactivity_policy ?? 'delete',
    });
    // FSK-Heartbeat fuer freigeschaltete Spaces
    if (selectedSpace.fsk < 18) {
      maybeFskHeartbeat(selectedSpace.id);
    }
  }, [selectedSpace?.id, selectedSpace?.visibility]);

  // Beitrittsanfragen für Gründer laden wenn Mitglieder-Tab geöffnet
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    if (activeTab !== "members") return;
    if (selectedSpace.founderId !== identity.aregolandId) return;
    fetchJoinRequests(identity.aregolandId).then(setJoinRequests);
  }, [activeTab, selectedSpace?.id]);

  const loadDiscoverSpaces = useCallback(async () => {
    setDiscoverLoading(true);
    const results = await searchPublicSpaces({
      sprache: discoverLang || undefined,
      sort: discoverSort,
      tag: discoverTag ?? undefined,
      q: discoverSearch.trim() || undefined,
    });
    setDiscoverSpaces(results);
    setDiscoverLoading(false);
  }, [discoverSort, discoverLang, discoverSearch, discoverTag]);

  useEffect(() => {
    if (view === "discover") {
      loadDiscoverSpaces();
      fetchPublicTags().then(setDiscoverTags);
    }
  }, [view, loadDiscoverSpaces]);

  const processInvitePayload = useCallback((encoded: string): boolean => {
    try {
      const json = new TextDecoder().decode(Uint8Array.from(atob(encoded.trim()), c => c.charCodeAt(0)));
      const payload = JSON.parse(json);
      if (payload.type !== "space-invite") return false;
      if (payload.exp && payload.exp < Date.now()) { setInviteScanError("Einladung abgelaufen"); return false; }
      const existing = spaces.find(s => s.id === payload.spaceId);
      if (existing) {
        setSelectedSpace(existing);
        setView("detail");
        return true;
      }
      const tmpl = getTemplate(payload.template ?? "custom");
      const initialMembers: SpaceMember[] = [];
      // Gründer als Mitglied hinzufügen (falls im Payload)
      if (payload.founderId && payload.founderName) {
        initialMembers.push({
          aregolandId: payload.founderId,
          displayName: payload.founderName,
          role: "founder",
          joinedAt: new Date().toISOString(),
        });
      }
      // Eigenes Mitglied — 1171a: Beitritt setzt immer `guest`, der Gründer
      // weist im Mitglieder-Tab eine Rolle zu. `payload.role` (Bestand) wird
      // bewusst ignoriert, um Auto-Eskalation zu verhindern.
      if (identity) {
        initialMembers.push({
          aregolandId: identity.aregolandId,
          displayName: identity.displayName,
          role: "guest",
          joinedAt: new Date().toISOString(),
        });
      }
      const newSpace: Space = {
        id: payload.spaceId,
        name: payload.spaceName,
        description: payload.spaceDesc ?? "",
        template: payload.template ?? "custom",
        color: tmpl.gradient,
        identityRule: tmpl.defaultIdentityRule,
        founderId: payload.founderId ?? "",
        members: initialMembers,
        posts: [],
        channels: [],
        rooms: [],
        customRoles: [],
        tags: [],
        createdAt: new Date().toISOString(),
        visibility: "private",
        // 1258d: Beitritt via Einladung — FSK auf 18 (safe default), bis der
        // Sync vom Gründer den tatsächlichen Wert nachreicht.
        fsk: 18,
        // Aufgabe 1170a: Beitritt via Einladung — Features kommen via Sync vom
        // Gründer. Bis dahin alles an (keine Regression beim Joiner).
        features: { ...ALL_FEATURES_ON },
      };
      const updated = [...spaces, newSpace];
      setSpaces(updated);
      saveSpaces(updated);
      setSelectedSpace(newSpace);
      setView("detail");
      setActiveTab("overview");
      setInviteJoined(true);
      // Toast bei nickname_only Spaces
      if (newSpace.identityRule === "nickname_only") {
        onShowToast?.(t('spaces.nicknameOnlyJoinHint'), "info");
      }
      return true;
    } catch { return false; }
  }, [spaces, identity]);

  // Registry-basierte Einladung einlösen (Kurzcode → Server-Lookup)
  const redeemInviteCode = useCallback(async (code: string): Promise<boolean> => {
    const clean = code.trim().toUpperCase();
    if (clean.length < 4 || clean.length > 8) return false;
    try {
      const res = await fetch(`/invite/${encodeURIComponent(clean)}`);
      if (!res.ok) {
        if (res.status === 404) setInviteScanError(t('spaces.inviteCodeInvalid'));
        return false;
      }
      const data = await res.json();
      // Bereits Mitglied?
      const existing = spaces.find(s => s.id === data.spaceId);
      if (existing) {
        setSelectedSpace(existing);
        setView("detail");
        onShowToast?.(t('spaces.alreadyMember'), "info");
        return true;
      }
      // Beitrittsanfrage senden
      if (identity && data.founderId) {
        const ok = await sendJoinRequest({
          user_id: identity.aregolandId,
          user_name: identity.displayName,
          space_id: data.spaceId,
          gruender_id: data.founderId,
        });
        if (ok) {
          savePendingRequest({ space_id: data.spaceId, space_name: data.spaceName ?? "Space", gruender_id: data.founderId, sent_at: new Date().toISOString() });
          onShowToast?.(t('spaces.joinRequestSent'), "info");
          setView("list");
          return true;
        }
      }
      // Fallback: Space direkt lokal erstellen (wie bisher)
      const tmpl = getTemplate((data.template ?? "custom") as SpaceTemplate);
      const initialMembers: SpaceMember[] = [];
      if (data.founderId && data.founderName) {
        initialMembers.push({ aregolandId: data.founderId, displayName: data.founderName, role: "founder", joinedAt: new Date().toISOString() });
      }
      if (identity) {
        // 1171a: Kurzcode-Fallback — Beitritt erzwingt `guest`, Gründer
        // promotet später bewusst.
        initialMembers.push({ aregolandId: identity.aregolandId, displayName: identity.displayName, role: "guest" as SpaceRole, joinedAt: new Date().toISOString() });
      }
      const newSpace: Space = {
        id: data.spaceId, name: data.spaceName ?? "Space", description: "", template: (data.template ?? "custom") as SpaceTemplate,
        color: tmpl.gradient, identityRule: tmpl.defaultIdentityRule, founderId: data.founderId ?? "",
        members: initialMembers, posts: [], channels: [], rooms: [], customRoles: [], tags: [],
        createdAt: new Date().toISOString(), visibility: "private",
        // 1258d: Kurzcode-Beitritt — FSK auf 18 (safe default) bis Sync den
        // tatsächlichen Wert nachreicht.
        fsk: 18,
        // Aufgabe 1170a: Wie beim QR-Beitritt — Features kommen via Sync.
        features: { ...ALL_FEATURES_ON },
      };
      const updated = [...spaces, newSpace];
      setSpaces(updated); saveSpaces(updated);
      setSelectedSpace(newSpace); setView("detail"); setActiveTab("overview"); setInviteJoined(true);
      return true;
    } catch { return false; }
  }, [spaces, identity, t]);

  const handleScanInvite = async () => {
    if (!scanInput.trim()) return;
    // Versuche zuerst Registry-Lookup (Kurzcode)
    const redeemed = await redeemInviteCode(scanInput);
    if (redeemed) return;
    // Fallback: altes Base64-Payload-Format
    if (!processInvitePayload(scanInput)) {
      setInviteScanError(t('spaces.inviteCodeInvalid'));
    }
  };

  const startInviteScanner = useCallback(async () => {
    if (inviteScannerRef.current) return;
    setInviteScanError("");
    setInviteJoined(false);
    try {
      const cameras = await Promise.race([
        Html5Qrcode.getCameras(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
      ]);
      if (!cameras || cameras.length === 0) {
        setInviteScanError("Keine Kamera gefunden");
        return;
      }
      const scanner = new Html5Qrcode("invite-scan-region");
      inviteScannerRef.current = scanner;
      await Promise.race([
        scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          async (decoded) => {
            scanner.stop().catch(() => {});
            inviteScannerRef.current = null;
            setInviteScanning(false);
            // Registry-Lookup zuerst, dann Base64-Fallback
            const redeemed = await redeemInviteCode(decoded);
            if (!redeemed && !processInvitePayload(decoded)) {
              setInviteScanError(t('spaces.inviteCodeInvalid'));
            }
          },
          () => {}
        ),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
      ]);
      setInviteScanning(true);
    } catch {
      if (inviteScannerRef.current) {
        inviteScannerRef.current.stop().catch(() => {});
        inviteScannerRef.current = null;
      }
      setInviteScanError("Kamera konnte nicht gestartet werden");
    }
  }, [processInvitePayload]);

  const stopInviteScanner = useCallback(() => {
    inviteScannerRef.current?.stop().catch(() => {});
    inviteScannerRef.current = null;
    setInviteScanning(false);
  }, []);

  // Scanner starten/stoppen wenn View wechselt
  useEffect(() => {
    if (view === "scanInvite") {
      setScanInput("");
      setInviteScanError("");
      setInviteJoined(false);
      startInviteScanner();
    }
    return () => { if (view === "scanInvite") stopInviteScanner(); };
  }, [view]);

  // Aufgabe 1173a: Heartbeat des Gründers + Auto-Succession-Tick.
  // — Heartbeat: für jeden Space, in dem ich Gründer bin, setze founderLastSeen
  //   auf jetzt und broadcaste via Sync (updateSpace inkrementiert versionMeta).
  // — Auto-Succession: für jeden Space, wo ich NICHT Gründer bin, prüfe ob der
  //   Gründer-Heartbeat über `inactivitySuccessionDays` alt ist. Wenn ja und
  //   ich bin der erste verbleibende Admin in `heirOrder`, übernehme die
  //   Gründerschaft. Heuristik für „Position N ebenfalls inaktiv" ist: die
  //   Person ist nicht mehr Admin im Members-Array → übersprungen.
  // Läuft beim Mount + alle 5 Minuten. Beim Auto-Übernehmen wird ein Toast
  // angezeigt; die Browser-Notification feuert auf der Empfänger-Seite über
  // den Sync-Pfad in App.tsx (1173a).
  useEffect(() => {
    if (!identity) return;
    const myId = identity.aregolandId;
    const tick = () => {
      const HEARTBEAT_REFRESH_MS = 6 * 60 * 60 * 1000; // Heartbeat-Refresh nur, wenn >6h alt — vermeidet Sync-Spam.
      const now = Date.now();
      const current = (() => { try { return JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]") as Space[]; } catch { return []; } })();
      let mutated = false;
      const next: Space[] = current.map(space => {
        if (space.id === AREGOLAND_OFFICIAL_ID) return space;
        if (space.founderId === myId) {
          const lastTs = space.founderLastSeen ? new Date(space.founderLastSeen).getTime() : 0;
          if (now - lastTs >= HEARTBEAT_REFRESH_MS) {
            mutated = true;
            return { ...space, founderLastSeen: new Date(now).toISOString() };
          }
          return space;
        }
        // Auto-Succession-Prüfung
        const days = space.inactivitySuccessionDays ?? DEFAULT_INACTIVITY_SUCCESSION_DAYS;
        const heirOrder = space.heirOrder ?? [];
        if (!space.founderLastSeen || heirOrder.length === 0) return space;
        const ageMs = now - new Date(space.founderLastSeen).getTime();
        if (ageMs < days * 24 * 60 * 60 * 1000) return space;
        const adminIds = new Set((space.members ?? []).filter(m => m.role === "admin").map(m => m.aregolandId));
        let chosen: string | null = null;
        for (const aid of heirOrder) {
          if (!adminIds.has(aid)) continue;
          chosen = aid;
          break;
        }
        if (!chosen || chosen !== myId) return space;
        // Ich übernehme.
        const oldFounderId = space.founderId;
        mutated = true;
        onShowToast?.(t('spaces.successionAutoTakeover', { name: space.name }), 'info');
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(space.name || 'Aregoland', {
              body: i18n.t('spaces.successionAutoTakeover', { name: space.name }) as string,
              tag: `space-succession-${space.id}`,
            });
          }
        } catch { /* ignore */ }
        return {
          ...space,
          founderId: myId,
          founderLastSeen: new Date(now).toISOString(),
          members: (space.members ?? []).map(m => {
            if (m.aregolandId === myId) return { ...m, role: "founder" as SpaceRole };
            if (m.aregolandId === oldFounderId) return { ...m, role: "admin" as SpaceRole };
            return m;
          }),
        };
      });
      if (!mutated) return;
      saveSpaces(next);
      setSpaces(next);
      // Sync-Broadcast für jeden mutierten Space anstoßen.
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== current[i]) {
          const sp = next[i];
          const newMeta = SpaceVersionStore.increment(sp.id, myId, sp.members.find(m => m.aregolandId === myId)?.role ?? "guest");
          if (metaWsRef.current?.readyState === WebSocket.OPEN) {
            try { metaWsRef.current.send(JSON.stringify({ type: "space-version-probe", spaceId: sp.id, ...newMeta, responderId: myId })); } catch { /* ignore */ }
          }
          for (const m of sp.members) {
            if (m.aregolandId !== myId) {
              sendSpaceSync(m.aregolandId, buildSyncPayload(sp)).catch(() => {});
            }
          }
        }
      }
    };
    tick();
    const handle = setInterval(tick, 5 * 60 * 1000);
    return () => clearInterval(handle);
  }, [identity, onShowToast, t]);

  // Aufgabe 1170b: Klick auf Vorlagen-Kachel → klappt die Aktions-Buttons aus
  // (statt direkt in die Create-Form). Custom-Vorlage springt direkt in die
  // Häkchen-Sicht, da dort sinnvollerweise immer angepasst wird.
  const handleSelectTemplate = (templateId: SpaceTemplate) => {
    if (templateId === "custom") {
      startCustomize(templateId);
      return;
    }
    setExpandedTemplate(prev => (prev === templateId ? null : templateId));
  };

  // „Sofort erstellen": Default-Features der Vorlage übernehmen, direkt in die
  // Create-Form. Schnellpfad ohne Häkchen-Sicht.
  const startCreateNow = (templateId: SpaceTemplate) => {
    const tmpl = getTemplate(templateId);
    setSelectedTemplate(templateId);
    setSelectedFeatures({ ...tmpl.defaultFeatures });
    setName("");
    setDescription("");
    setView("create");
  };

  // „Anpassen": Default-Features als Startwert in die Häkchen-Sicht, Gründer
  // kann ein-/ausschalten, dann weiter in die Create-Form.
  const startCustomize = (templateId: SpaceTemplate) => {
    const tmpl = getTemplate(templateId);
    setSelectedTemplate(templateId);
    setSelectedFeatures({ ...tmpl.defaultFeatures });
    setName("");
    setDescription("");
    setView("features");
  };

  // Toggle in der Häkchen-Sicht. Pflicht-Features (chats, members) tauchen im
  // UI gar nicht auf — wenn doch jemand sie über die Konsole umlegt, lassen
  // wir die kein Effekt-Logik in handleCreateSpace.
  // 1266: `fsk` und `identityRule` sind Pflicht-Features (Schutz-Schalter).
  // Sie sind im UI nicht togglebar und der Toggle-Handler weist sie ab —
  // Ausschalten läuft ausschließlich über den Schutz-Antrags-Pfad (Card 6.49
  // in `6 Haus.md`). Doppel-Sicherung neben dem Feature-Group-Filter.
  const PROTECTED_FEATURES: Readonly<Set<keyof SpaceFeatures>> = new Set(["fsk", "identityRule"]);
  const toggleFeature = (key: keyof SpaceFeatures) => {
    if (PROTECTED_FEATURES.has(key)) return;
    setSelectedFeatures(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleTag = (tag: string) => {
    setSelectedTags(prev => {
      const next = new Set(prev);
      next.has(tag) ? next.delete(tag) : next.add(tag);
      return next;
    });
  };

  // Filtered spaces for list view
  const filteredSpaces = useMemo(() => {
    let result = [...spaces];
    const myLevel = userFsk?.level ?? 0;
    const myId = identity?.aregolandId;

    // 1258d: eigene Räume (Founder) sind immer sichtbar, unabhängig vom Raum-FSK.
    // Sonst: nur Räume anzeigen, deren FSK <= eigene Stufe.
    const passesFsk = (s: Space) => (myId && s.founderId === myId) || (s.fsk ?? 18) <= myLevel;

    result = result.filter(passesFsk);

    // When searching, also include public spaces from localStorage (simulated discovery).
    // Public-Discovery-Pfad: eigene Räume sind sowieso schon in `spaces`, daher gilt hier
    // ausschließlich der FSK-Filter.
    if (searchQuery.trim()) {
      try {
        const allStored: Space[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]");
        const myIds = new Set(spaces.map(s => s.id));
        const publicExtras = allStored.filter(s => !myIds.has(s.id) && (s.visibility ?? "private") === "public" && passesFsk(s));
        result = [...result, ...publicExtras];
      } catch { /* ignore */ }
    }

    if (filterTag) {
      result = result.filter(s => s.id === AREGOLAND_OFFICIAL_ID || (s.tags ?? []).includes(filterTag));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(s =>
        s.name.toLowerCase().includes(q) ||
        (s.tags ?? []).some(tag => tag.toLowerCase().includes(q))
      );
    }

    // Sort
    const official = result.filter(s => s.id === AREGOLAND_OFFICIAL_ID);
    const rest = result.filter(s => s.id !== AREGOLAND_OFFICIAL_ID);
    switch (sortMode) {
      case "name":
        rest.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "tags":
        rest.sort((a, b) => ((a.tags ?? [])[0] ?? "zzz").localeCompare((b.tags ?? [])[0] ?? "zzz"));
        break;
      case "joined":
        rest.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        break;
      case "activity":
      default:
        // Keep current order (most recently active first = default localStorage order)
        break;
    }
    return [...official, ...rest];
  }, [spaces, searchQuery, filterTag, sortMode, userFsk, identity]);

  const handleCreateSpace = () => {
    if (!name.trim() || !selectedTemplate || !identity) return;
    const tmpl = getTemplate(selectedTemplate);
    const spaceId = `space-${Date.now().toString(36)}`;
    const globalChannel = createGlobalChannel(spaceId);
    // 1168 Sub c: 7-Tage-Trial bei Erstellung. Server kriegt den Init-Aufruf
    // unten — bei Offline fällt der Client auf den lokal initialen Trial-Stand
    // zurück, der spätere Sync setzt das Server-Original drüber.
    const initialPay = makeInitialSpacePayState();
    const space: Space = {
      id: spaceId,
      name: name.trim(),
      description: description.trim(),
      template: selectedTemplate,
      color: spaceBanner?.type === "color" ? spaceBanner.value : tmpl.gradient,
      identityRule: tmpl.defaultIdentityRule,
      founderId: identity.aregolandId,
      members: [{
        aregolandId: identity.aregolandId,
        displayName: identity.displayName,
        role: "founder",
        joinedAt: new Date().toISOString(),
      }],
      posts: [],
      channels: [globalChannel],
      rooms: [],
      customRoles: [],
      tags: Array.from(selectedTags),
      createdAt: new Date().toISOString(),
      visibility: "private",
      // 1258d: jeder neue Raum entsteht als FSK 18 (Festwert). Senkung läuft
      // ausschließlich über den Antrags-/Reviewer-Pfad in den Settings (6.49).
      fsk: 18,
      paidUntil: initialPay.paidUntil,
      autoRenew: initialPay.autoRenew,
      payStatus: initialPay.payStatus,
      // Aufgabe 1170b: features kommen aus dem selectedFeatures-State —
      // entweder direkt vom Vorlagen-Default (Schnellpfad „Sofort erstellen")
      // oder vom Gründer in der Häkchen-Sicht angepasst.
      features: { ...selectedFeatures },
      // Aufgabe 1173a: Erbfolge-Initialwerte. founderLastSeen = jetzt (frischer
      // Heartbeat), heirOrder leer (Gründer pflegt das in Settings, sobald er
      // Admins ernannt hat), Default-Schwelle 90 Tage.
      founderLastSeen: new Date().toISOString(),
      heirOrder: [],
      inactivitySuccessionDays: DEFAULT_INACTIVITY_SUCCESSION_DAYS,
    };
    const updated = [...spaces, space];
    setSpaces(updated);
    saveSpaces(updated);
    // Server-Registrierung des Raum-Abos (legt space_subscriptions-Zeile an).
    initSpaceSubscription(spaceId, identity.aregolandId).then(state => {
      if (!state) return;
      setSpaces(prev => {
        const next = prev.map(s => s.id === spaceId ? {
          ...s,
          paidUntil: state.paid_until,
          autoRenew: state.auto_renew,
          payStatus: state.pay_status as SpacePayStatus,
        } : s);
        saveSpaces(next);
        return next;
      });
    }).catch(() => {});
    // Save appearance
    const app: SpaceAppearance = {};
    if (spaceIcon) app.icon = spaceIcon;
    if (spaceBanner) app.banner = spaceBanner;
    if (app.icon || app.banner) saveAppearance(spaceId, app);
    setSelectedSpace(space);
    setView("detail");
    setActiveTab("overview");
    setSpaceIcon(null); setSpaceBanner(null); setSelectedTags(new Set());
    setSelectedFeatures({ ...ALL_FEATURES_OFF });
    setExpandedTemplate(null);
    setToast(true);
    setTimeout(() => setToast(false), 2500);
    // Aufgabe 1173a: Hinweis-Banner mit Erbfolge-Empfehlung. Default-immer-anzeigen
    // (Spec). Wird via „Verstanden"-Knopf geschlossen.
    setSuccessionHint({ spaceId: space.id, spaceName: space.name });
  };

  const updateSpace = (updated: Space) => {
    const list = spaces.map(s => s.id === updated.id ? updated : s);
    setSpaces(list);
    saveSpaces(list);
    setSelectedSpace(updated);
    // Gossip: Version inkrementieren + Probe broadcasten
    if (identity) {
      const myRole = updated.members.find(m => m.aregolandId === identity.aregolandId)?.role ?? "guest";
      const newMeta = SpaceVersionStore.increment(updated.id, identity.aregolandId, myRole);
      if (metaWsRef.current?.readyState === WebSocket.OPEN) {
        metaWsRef.current.send(JSON.stringify({ type: "space-version-probe", spaceId: updated.id, ...newMeta, responderId: identity.aregolandId }));
      }
    }
  };

  const handleChangeRole = (aregolandId: string, newRole: SpaceRole) => {
    if (!selectedSpace || !identity) return;
    const member = selectedSpace.members.find(m => m.aregolandId === aregolandId);
    if (!member) return;
    const oldRole = member.role;
    const roleName = newRole;

    // Mitgliederliste aktualisieren
    const updatedMembers = selectedSpace.members.map(m => m.aregolandId === aregolandId ? { ...m, role: newRole } : m);

    // Automatischer Neuigkeiten-Post
    const rolePost: SpacePost = {
      id: `post-${Date.now().toString(36)}`,
      authorId: identity.aregolandId,
      authorName: identity.displayName,
      authorRole: (selectedSpace.members.find(m => m.aregolandId === identity.aregolandId)?.role ?? "guest") as SpaceRole,
      title: `Rolle geändert`,
      text: `${member.displayName} hat die Rolle „${roleName}" erhalten.`,
      badge: "announcement" as const,
      pinned: false,
      upvotes: [],
      comments: [],
      createdAt: new Date().toISOString(),
    };

    const updated = {
      ...selectedSpace,
      members: updatedMembers,
      posts: [...(selectedSpace.posts ?? []), rolePost],
    };
    updateSpace(updated);
    onShowToast?.("Änderung gespeichert", "info");

    // Toast an betroffenes Mitglied senden (via space_sync)
    if (aregolandId !== identity.aregolandId) {
      sendSpaceSync(aregolandId, buildSyncPayload(updated)).catch(() => {});
    }
  };

  // Aufgabe 1196d: Drag-and-Drop-Handler für den Organigramm-Edit-Mode.
  // `addMemberToRoom` schreibt die Privacy-Maske eines Raums fort (memberIds);
  // Rolle → Mitglied geht über das bestehende `handleChangeRole`, damit der
  // automatische „Rolle geändert"-Post + Sync genauso wie im Mitglieder-Tab läuft.
  const addMemberToRoom = useCallback((memberId: string, roomId: string) => {
    if (!selectedSpace) return;
    const room = (selectedSpace.rooms ?? []).find(r => r.id === roomId);
    if (!room) return;
    if (room.memberIds.includes(memberId)) {
      onShowToast?.(t('spaces.organigram.editMode.alreadyMember'), 'info');
      return;
    }
    const updatedRoom: Room = { ...room, memberIds: [...room.memberIds, memberId] };
    const updated: Space = {
      ...selectedSpace,
      rooms: (selectedSpace.rooms ?? []).map(r => r.id === roomId ? updatedRoom : r),
    };
    updateSpace(updated);
    onShowToast?.(t('spaces.organigram.editMode.memberAddedToast'), 'info');
  }, [selectedSpace, t, onShowToast]);

  const handleOrgDragStart = useCallback((event: DragStartEvent) => {
    const id = String(event.active.id);
    if (id.startsWith('palette-role:')) {
      const roleName = id.slice('palette-role:'.length);
      setOrganigramActiveDragType('role');
      setOrganigramActiveDragLabel(roleName);
    } else if (id.startsWith('palette-member:')) {
      const memberId = id.slice('palette-member:'.length);
      const member = selectedSpace?.members.find(m => m.aregolandId === memberId);
      setOrganigramActiveDragType('member');
      setOrganigramActiveDragLabel(member ? memberDisplayName(member, selectedSpace ?? { identityRule: 'real_name', customRoles: [] } as Space) : memberId);
    }
  }, [selectedSpace]);

  const handleOrgDragEnd = useCallback((event: DragEndEvent) => {
    setOrganigramActiveDragType(null);
    setOrganigramActiveDragLabel("");
    const { active, over } = event;
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    if (activeId.startsWith('palette-member:') && overId.startsWith('room:')) {
      const memberId = activeId.slice('palette-member:'.length);
      const roomId = overId.slice('room:'.length);
      addMemberToRoom(memberId, roomId);
      return;
    }
    if (activeId.startsWith('palette-role:') && overId.startsWith('member:')) {
      const roleName = activeId.slice('palette-role:'.length);
      const memberId = overId.slice('member:'.length).split('@')[0];
      handleChangeRole(memberId, roleName as SpaceRole);
      return;
    }
  }, [addMemberToRoom, handleChangeRole]);

  // 1171b: Verfügbare Empfänger-Rollen für das Melden-Sheet. Built-in
  // („founder", „admin") + alle Custom-Rollen, die im Raum existieren.
  const getTargetRoles = (space: Space): { id: string; label: string }[] => {
    const builtin: { id: string; label: string }[] = [
      { id: "founder", label: t("spaces.role_founder") },
      { id: "admin", label: t("spaces.role_admin") },
    ];
    const custom = (space.customRoles ?? []).map(cr => ({ id: cr.name, label: cr.name }));
    return [...builtin, ...custom];
  };

  // 1171b: Wer ist Empfänger einer Rolle? Rollen-Mitgliedschaft = `member.role === roleId`.
  const memberHasRole = (member: { role: string }, roleId: string) => member.role === roleId;

  const openReportMessage = (msg: SpaceChatMessage, channelId: string) => {
    const preview = (msg.text ?? msg.fileName ?? "").slice(0, 200);
    setReportSheet({ type: "message", targetId: msg.id, channelId, preview });
    setReportTargetRole("founder");
    setReportAnonymous(false);
    setReportNote("");
  };

  const openReportMember = (aregolandId: string) => {
    setReportSheet({ type: "member", targetId: aregolandId });
    setReportTargetRole("founder");
    setReportAnonymous(false);
    setReportNote("");
  };

  const submitReport = () => {
    if (!selectedSpace || !identity || !reportSheet) return;
    const report: SpaceReport = {
      id: `rep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      spaceId: selectedSpace.id,
      type: reportSheet.type,
      targetId: reportSheet.targetId,
      channelId: reportSheet.channelId,
      reporterId: identity.aregolandId,
      reporterAnonymous: reportAnonymous,
      targetRoleId: reportTargetRole,
      note: reportNote.trim() || undefined,
      createdAt: new Date().toISOString(),
      preview: reportSheet.preview,
    };
    const updated = {
      ...selectedSpace,
      reports: [...(selectedSpace.reports ?? []), report],
    };
    updateSpace(updated);
    // Sync an alle Mitglieder mit der Empfänger-Rolle. Mitglieder, die einen
    // anderen Raum-Stand haben, ziehen über die Gossip-Probe nach — wir pushen
    // hier nur einen direkten Hinweis, damit der Empfänger sofort eine Notif
    // sieht (siehe space_sync-Handler in App.tsx).
    const payload = buildSyncPayload(updated);
    const recipients = selectedSpace.members.filter(m => memberHasRole(m, reportTargetRole) && m.aregolandId !== identity.aregolandId);
    for (const r of recipients) {
      sendSpaceSync(r.aregolandId, payload).catch(() => {});
    }
    setReportSheet(null);
    onShowToast?.(t("spaces.reportSentToast"), "info");
  };

  const handleMarkReportSeen = (reportId: string) => {
    markReportSeen(reportId);
    setReportSeenBump(b => b + 1);
  };

  const handleOpenReportTarget = (report: SpaceReport) => {
    if (!selectedSpace) return;
    if (report.type === "message" && report.channelId) {
      const channel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
      if (channel) {
        setActiveTab("chats");
        setSpaceChatHighlightId(report.targetId);
        // handleOpenChannel ist später im File definiert; hier reicht der
        // pending-Open-Mechanismus aus dem deepLink-Pfad.
        setPendingChannelOpenId(channel.id);
      }
    } else if (report.type === "member") {
      // Sprung in den Mitglieder-Tab. Eigenes Mitglieds-Detail-Aufklappen
      // bleibt dem Nutzer überlassen (EntityManagerRow rendert die Liste).
      setActiveTab("members");
    }
  };

  // 1176: Soft-Block-Flow ab Meldungen-Tab. Step 1 — Bagatell-Hinweis öffnen.
  // Soll Moderatoren vor Überreaktion bei Bagatellen schützen.
  const handleOpenSoftBlockBagatelle = (report: SpaceReport) => {
    setSoftBlockBagatelle({ report });
  };

  // Step 2 — Bagatell-Banner bestätigt → Sheet öffnen. Lädt die Stufen-
  // Empfehlung (Counter über 30d/90d) und setzt Defaults entsprechend.
  const handleProceedToSoftBlockSheet = async (report: SpaceReport) => {
    setSoftBlockBagatelle(null);
    if (report.type === "member") {
      // Member-Report: Ziel ist der gemeldete aregolandId.
      const targetUser = report.targetId;
      setSoftBlockSheet({ report });
      setSoftBlockScope('space-post');
      setSoftBlockReason("");
      const { suggestion } = await listSoftBlocks(targetUser);
      setSoftBlockSuggestion(suggestion);
      setSoftBlockDays(suggestion.days);
      return;
    }
    // Nachrichten-Report: gemeldet ist die Nachricht, gesperrt wird der
    // Verfasser. Verfasser = senderId der Nachricht.
    if (!selectedSpace) return;
    const channel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
    if (!channel) return;
    const messages = loadSpaceChatMessages(channel.id);
    const targetMsg = messages.find(m => m.id === report.targetId);
    if (!targetMsg) {
      onShowToast?.(t('spaces.softBlockMessageMissing'), 'info');
      return;
    }
    const targetUser = targetMsg.senderId;
    setSoftBlockSheet({ report });
    setSoftBlockScope('space-post');
    setSoftBlockReason("");
    const { suggestion } = await listSoftBlocks(targetUser);
    setSoftBlockSuggestion(suggestion);
    setSoftBlockDays(suggestion.days);
  };

  // Step 3 — Submit. Schreibt den Block server-seitig und merkt ihn lokal
  // pro Report (für den „bearbeitet"-Status im Meldungen-Tab).
  const handleSubmitSoftBlock = async () => {
    if (!softBlockSheet || !selectedSpace || !identity) return;
    const report = softBlockSheet.report;

    let targetUser: string | null = null;
    if (report.type === "member") {
      targetUser = report.targetId;
    } else if (report.type === "message" && report.channelId) {
      const channel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
      if (channel) {
        const messages = loadSpaceChatMessages(channel.id);
        const targetMsg = messages.find(m => m.id === report.targetId);
        if (targetMsg) targetUser = targetMsg.senderId;
      }
    }
    if (!targetUser) {
      onShowToast?.(t('spaces.softBlockMessageMissing'), 'info');
      return;
    }

    const block = await setSoftBlock({
      aregoland_id: targetUser,
      scope: softBlockScope,
      scope_target: selectedSpace.id,
      reason: softBlockReason.trim(),
      duration_days: Math.max(1, Math.min(90, softBlockDays | 0)),
      set_by: identity.aregolandId,
    });
    if (!block) {
      onShowToast?.(t('spaces.softBlockFailed'), 'info');
      return;
    }
    setSoftBlocksByReport(prev => ({ ...prev, [report.id]: block }));
    setSpaceSoftBlocks(prev => {
      const list = prev[selectedSpace.id] ?? [];
      return { ...prev, [selectedSpace.id]: [block, ...list] };
    });
    setSoftBlockSheet(null);
    setSoftBlockSuggestion(null);
    onShowToast?.(t('spaces.softBlockSetToast'), 'info');
  };

  // Widerruf eines gesetzten Blocks aus dem Meldungen-Tab.
  const handleRevokeSoftBlock = async (report: SpaceReport, block: SoftBlock) => {
    if (!identity) return;
    const ok = await revokeSoftBlock(block.id, identity.aregolandId);
    if (!ok) {
      onShowToast?.(t('spaces.softBlockRevokeFailed'), 'info');
      return;
    }
    setSoftBlocksByReport(prev => {
      const next = { ...prev };
      delete next[report.id];
      return next;
    });
    if (selectedSpace) {
      setSpaceSoftBlocks(prev => ({
        ...prev,
        [selectedSpace.id]: (prev[selectedSpace.id] ?? []).filter(b => b.id !== block.id),
      }));
    }
    onShowToast?.(t('spaces.softBlockRevokedToast'), 'info');
  };

  // 1208: Permanent-Bann — Step 1: Bagatell-Hinweis öffnen.
  const handleOpenPermanentBanBagatelle = (report: SpaceReport) => {
    setPermanentBanBagatelle({ report });
  };

  // Step 2: Bagatell-Banner bestätigt → Target-User ermitteln und Sheet öffnen.
  const handleProceedToPermanentBanSheet = (report: SpaceReport) => {
    setPermanentBanBagatelle(null);
    let targetUser: string | null = null;
    if (report.type === "member") {
      targetUser = report.targetId;
    } else if (report.type === "message" && report.channelId && selectedSpace) {
      const channel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
      if (channel) {
        const messages = loadSpaceChatMessages(channel.id);
        const targetMsg = messages.find(m => m.id === report.targetId);
        if (targetMsg) targetUser = targetMsg.senderId;
      }
    }
    if (!targetUser) {
      onShowToast?.(t('spaces.permanentBanMessageMissing'), 'info');
      return;
    }
    setPermanentBanReason("");
    setPermanentBanSheet({ report, targetId: targetUser });
  };

  // Step 3: Submit. Schreibt den Bann server-seitig (mit EUDI-Hash-Spiegelung)
  // und merkt ihn lokal pro Report für den „bearbeitet"-Status im Tab.
  const handleSubmitPermanentBan = async () => {
    if (!permanentBanSheet || !selectedSpace || !identity) return;
    const { report, targetId } = permanentBanSheet;
    const ban = await setSpaceBan({
      space_id: selectedSpace.id,
      aregoland_id: targetId,
      reason: permanentBanReason.trim(),
      set_by: identity.aregolandId,
    });
    if (!ban) {
      onShowToast?.(t('spaces.permanentBanFailed'), 'info');
      return;
    }
    setPermanentBansByReport(prev => ({ ...prev, [report.id]: ban }));
    setSpacePermanentBans(prev => {
      const list = prev[selectedSpace.id] ?? [];
      return { ...prev, [selectedSpace.id]: [ban, ...list.filter(b => b.id !== ban.id)] };
    });
    setPermanentBanSheet(null);
    onShowToast?.(t('spaces.permanentBanSetToast'), 'info');
  };

  const handleRevokePermanentBan = async (report: SpaceReport, ban: SpaceBan) => {
    if (!identity) return;
    const ok = await revokeSpaceBan(ban.id, identity.aregolandId);
    if (!ok) {
      onShowToast?.(t('spaces.permanentBanRevokeFailed'), 'info');
      return;
    }
    setPermanentBansByReport(prev => {
      const next = { ...prev };
      delete next[report.id];
      return next;
    });
    if (selectedSpace) {
      setSpacePermanentBans(prev => ({
        ...prev,
        [selectedSpace.id]: (prev[selectedSpace.id] ?? []).filter(b => b.id !== ban.id),
      }));
    }
    onShowToast?.(t('spaces.permanentBanRevokedToast'), 'info');
  };

  const handleRemoveMember = (aregolandId: string) => {
    if (!selectedSpace) return;
    const updated = {
      ...selectedSpace,
      members: selectedSpace.members.filter(m => m.aregolandId !== aregolandId),
    };
    updateSpace(updated);
    // 1175c: nach Austritt eines Mitglieds rotieren bestehende Mitglieder ihren
    // eigenen Sender-Key und verteilen ihn neu — das ausgetretene Mitglied
    // kann ab jetzt keine neuen Nachrichten mehr entschlüsseln (Forward Secrecy
    // gegenüber dem ausgetretenen Teilnehmer).
    if (identity?.isMainDevice) {
      reconcileSpaceSenderKeys({
        myAregolandId: identity.aregolandId,
        spaceId: updated.id,
        channels: updated.channels,
        memberIds: updated.members.map(m => m.aregolandId),
        isMainDevice: true,
        rotate: true,
      }).catch(err => console.warn("[sender-keys] rotate after remove failed", err));
    }
    onShowToast?.("Änderung gespeichert", "info");
  };

  const registerInviteToRegistry = async (space: Space, role: SpaceRole, ttlMs: number) => {
    if (!identity) return;
    setInviteCodeLoading(true);
    setInviteShortCode("");
    try {
      const expiresAt = ttlMs >= 365 * 24 * 60 * 60 * 1000 ? null : new Date(Date.now() + ttlMs).toISOString();
      const res = await fetch('/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spaceId: space.id,
          spaceName: space.name,
          role,
          founderId: identity.aregolandId,
          founderName: identity.displayName,
          expiresAt,
          singleUse: false,
        }),
      });
      if (res.ok) {
        const { code } = await res.json();
        setInviteShortCode(code);
        // QR enthält nur den Kurzcode
        setInviteEncoded(code);
      }
    } catch { /* server unreachable */ }
    setInviteCodeLoading(false);
  };

  const handleOpenInvite = () => {
    if (!selectedSpace) return;
    setSettingsInviteOpen(true);
    setSettingsOpen({}); // Single-Open: andere offene Sektion schließt sich
    setActiveTab("settings");
    registerInviteToRegistry(selectedSpace, inviteRole, getInviteTtlMs());
  };

  const regenerateInvite = (role?: SpaceRole, ttlId?: string) => {
    if (!selectedSpace) return;
    const r = role ?? inviteRole;
    const oldId = ttlId ?? inviteTtlId;
    let finalTtlId = oldId;
    if (isHighRole(r) && (oldId === "unlimited")) finalTtlId = "30d";
    if (ttlId !== finalTtlId) setInviteTtlId(finalTtlId);
    const ms = finalTtlId === "custom"
      ? (customTtlUnit === "hours"
          ? parseInt(customTtlValue || "1") * 60 * 60 * 1000
          : parseInt(customTtlValue || "1") * 24 * 60 * 60 * 1000)
      : INVITE_TTLS.find(t => t.id === finalTtlId)?.ms ?? 24 * 60 * 60 * 1000;
    registerInviteToRegistry(selectedSpace, r, ms);
  };

  const handleCreatePost = () => {
    if (!selectedSpace || !identity || !postTitle.trim()) return;
    if (postBadge === "event" && !postEventDate) return;
    const myRole = selectedSpace.members.find(m => m.aregolandId === identity.aregolandId)?.role ?? "guest";
    const post: SpacePost = {
      id: `post-${Date.now().toString(36)}`,
      authorId: identity.aregolandId,
      authorName: identity.displayName,
      authorRole: myRole,
      title: postTitle.trim(),
      text: postText.trim(),
      badge: postBadge,
      pinned: postPinned,
      public: postPublic,
      upvotes: [],
      comments: [],
      createdAt: new Date().toISOString(),
      ...(postBadge === "event" ? {
        eventDate: postEventDate,
        eventTime: postEventTime,
        eventLocation: postEventLocation.trim() || undefined,
        rsvp: {},
      } : {}),
    };
    const updated = { ...selectedSpace, posts: [post, ...(selectedSpace.posts ?? [])] };
    updateSpace(updated);
    // Push notification for events
    if (postBadge === "event" && "Notification" in window && Notification.permission === "granted") {
      new Notification(selectedSpace.name, {
        body: `${t('spaces.newEvent')}: ${postTitle.trim()}`,
        icon: "/favicon.ico",
        tag: `aregoland-event-${post.id}`,
      });
    }
    // Aufgabe 1082: Calendar-Snapshot an alle Subscriber dieses öffentlichen Raums pushen.
    if (postBadge === "event" && updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
    setPostTitle(""); setPostText(""); setPostBadge("news"); setPostPinned(false); setPostPublic(false);
    setPostEventDate(""); setPostEventTime(""); setPostEventLocation("");
    setShowCreatePost(false);
  };

  // Aufgabe 1082: schiebt aktuellen Event-Snapshot eines öffentlichen Raums
  // an den Server. Wird nach Post-Create/Edit/Delete von Event-Posts aufgerufen.
  const maybeBroadcastSpaceCalendar = useCallback((space: Space) => {
    if (space.visibility !== "public") return;
    const events = (space.posts ?? [])
      .filter(p => p.badge === "event" && p.eventDate)
      .map(p => ({
        post_id: p.id,
        title: p.title,
        event_date: p.eventDate!,
        event_time: p.eventTime ?? null,
        event_location: p.eventLocation ?? null,
        description: p.text ?? null,
        // Aufgabe 1178b: public-Flag zum Server tunneln (steuert Sichtbarkeit
        // unter aregoland.eu/<slug>).
        public: !!p.public,
      }));
    broadcastSpaceCalendar(space.id, events).catch(() => {});
  }, []);

  const handleUpvote = (postId: string) => {
    if (!selectedSpace || !identity) return;
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => {
        if (p.id !== postId) return p;
        const has = p.upvotes.includes(identity.aregolandId);
        return { ...p, upvotes: has ? p.upvotes.filter(id => id !== identity.aregolandId) : [...p.upvotes, identity.aregolandId] };
      }),
    };
    updateSpace(updated);
  };

  const handleAddComment = (postId: string) => {
    if (!selectedSpace || !identity) return;
    const text = (commentText[postId] ?? "").trim();
    if (!text) return;
    const comment: SpaceComment = {
      id: `cmt-${Date.now().toString(36)}`,
      authorId: identity.aregolandId,
      authorName: identity.displayName,
      text,
      createdAt: new Date().toISOString(),
    };
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => p.id === postId ? { ...p, comments: [...p.comments, comment] } : p),
    };
    updateSpace(updated);
    setCommentText(prev => ({ ...prev, [postId]: "" }));
  };

  const handleTogglePin = (postId: string) => {
    if (!selectedSpace) return;
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => p.id === postId ? { ...p, pinned: !p.pinned } : p),
    };
    updateSpace(updated);
  };

  const handleRsvp = (postId: string, response: "yes" | "no" | "maybe") => {
    if (!selectedSpace || !identity) return;
    const updated = {
      ...selectedSpace,
      posts: (selectedSpace.posts ?? []).map(p => {
        if (p.id !== postId) return p;
        const rsvp = { ...(p.rsvp ?? {}), [identity.aregolandId]: response };
        return { ...p, rsvp };
      }),
    };
    updateSpace(updated);
  };

  const handleDeletePost = (postId: string) => {
    if (!selectedSpace) return;
    const removed = selectedSpace.posts.find(p => p.id === postId);
    const updated = { ...selectedSpace, posts: selectedSpace.posts.filter(p => p.id !== postId) };
    updateSpace(updated);
    // Aufgabe 1082: Event-Post aus öffentlichem Raum entfernt → Subscriber-Snapshot aktualisieren.
    if (removed?.badge === "event" && updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
  };

  // 1159b — Termine-Tab im Raum (Manager-Pattern). Schreibt in dieselbe
  // SpacePost-Liste wie der News-Tab, damit die 5.8-Layer-Mechanik
  // (Raum-Termine als Kalender-Layer) unverändert greift.
  const handleAddSpaceEvent = (input: { title: string; description: string; eventDate: string; eventTime: string; eventLocation: string; public?: boolean }, myRole: SpaceRole) => {
    if (!selectedSpace || !identity) return;
    if (!input.title.trim() || !input.eventDate) return;
    const post: SpacePost = {
      id: `post-${Date.now().toString(36)}`,
      authorId: identity.aregolandId,
      authorName: identity.displayName,
      authorRole: myRole,
      title: input.title.trim(),
      text: input.description.trim(),
      badge: "event",
      pinned: false,
      public: input.public ?? false,
      upvotes: [],
      comments: [],
      createdAt: new Date().toISOString(),
      eventDate: input.eventDate,
      eventTime: input.eventTime,
      eventLocation: input.eventLocation.trim() || undefined,
      rsvp: {},
    };
    const updated = { ...selectedSpace, posts: [post, ...(selectedSpace.posts ?? [])] };
    updateSpace(updated);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(selectedSpace.name, {
        body: `${t('spaces.newEvent')}: ${post.title}`,
        icon: "/favicon.ico",
        tag: `aregoland-event-${post.id}`,
      });
    }
    if (updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
  };

  const handleUpdateSpaceEvent = (postId: string, input: { title: string; description: string; eventDate: string; eventTime: string; eventLocation: string; public?: boolean }) => {
    if (!selectedSpace) return;
    if (!input.title.trim() || !input.eventDate) return;
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => p.id === postId && p.badge === "event"
        ? {
            ...p,
            title: input.title.trim(),
            text: input.description.trim(),
            eventDate: input.eventDate,
            eventTime: input.eventTime,
            eventLocation: input.eventLocation.trim() || undefined,
            ...(input.public !== undefined ? { public: input.public } : {}),
          }
        : p),
    };
    updateSpace(updated);
    if (updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
  };

  const handleDeleteSpace = (id: string) => {
    if (id === AREGOLAND_OFFICIAL_ID) return; // Official Space nicht löschbar
    const space = spaces.find(s => s.id === id);
    if (space?.visibility === "public") {
      unregisterPublicSpace(id).catch(() => {});
    }
    const updated = spaces.filter(s => s.id !== id);
    setSpaces(updated);
    saveSpaces(updated);
    setView("list");
    setSelectedSpace(null);
    // Zugehörige Daten bereinigen
    try {
      // Appearance
      const allApp = JSON.parse(localStorage.getItem("aregoland_space_appearance") ?? "{}");
      delete allApp[id];
      localStorage.setItem("aregoland_space_appearance", JSON.stringify(allApp));
      // Chat-Messages
      const allChats: Record<string, unknown> = JSON.parse(localStorage.getItem("aregoland_space_chats") ?? "{}");
      for (const key of Object.keys(allChats)) { if (key.includes(id)) delete allChats[key]; }
      localStorage.setItem("aregoland_space_chats", JSON.stringify(allChats));
      // Tile-Order
      localStorage.removeItem(`aregoland_space_tiles_${id}`);
      // Version
      const allVer = JSON.parse(localStorage.getItem("aregoland_space_versions") ?? "{}");
      delete allVer[id];
      localStorage.setItem("aregoland_space_versions", JSON.stringify(allVer));
      // Blocklist: verhindert dass Gossip-Sync den Space wieder anlegt
      const blocked: string[] = JSON.parse(localStorage.getItem("aregoland_deleted_spaces") ?? "[]");
      if (!blocked.includes(id)) { blocked.push(id); localStorage.setItem("aregoland_deleted_spaces", JSON.stringify(blocked)); }
    } catch { /* ignore */ }
  };

  // ── WebSocket für Space-Chat (mit Gossip Protocol) ──

  const connectToChannel = useCallback((channel: SpaceChannel) => {
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }

    // SeenSet initialisieren / hydrieren
    if (!seenSetsRef.current[channel.id]) {
      seenSetsRef.current[channel.id] = new SeenSet();
    }
    const seenSet = seenSetsRef.current[channel.id];
    const existingMsgs = loadSpaceChatMessages(channel.id);
    seenSet.hydrate(existingMsgs.map(m => m.id));

    const roomId = `space-chat:${channel.spaceId}:${channel.id}`;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws-signal`);

    const processIncomingMsg = async (msg: SpaceChatMessage) => {
      if (seenSet.has(msg.id)) return;
      // 1175c: Falls die Nachricht E2E-verschluesselt ist, zuerst mit dem
      // empfangenen Sender-Key des Absenders entschluesseln. Sub a (ECDSA)
      // verifiziert hinterher gegen den Klartext-`contentHash`.
      let workMsg = msg;
      if (msg.mls && selectedSpace) {
        try {
          const deviceId = await getMlsDeviceId();
          const { msg: decoded, result } = await decryptSpaceChatMessageMls({ msg, spaceId: selectedSpace.id, deviceId });
          if (result === 'decrypted') {
            workMsg = decoded;
          } else if (result === 'missing_state') {
            console.warn('[space-chat] dropping mls message — no local group state yet', { msgId: msg.id });
            seenSet.add(msg.id);
            return;
          } else if (result === 'failed') {
            console.warn('[space-chat] dropping mls message — decrypt failed', { msgId: msg.id });
            seenSet.add(msg.id);
            return;
          }
        } catch (err) {
          console.warn('[space-chat] mls decrypt error', err);
          seenSet.add(msg.id);
          return;
        }
      } else if (msg.enc) {
        const { msg: decoded, result } = await decryptSpaceChatMessage(msg);
        if (result === "missing_key") {
          console.warn("[space-chat] dropping encrypted message — no sender key yet", {
            msgId: msg.id, channelId: msg.channelId, authorId: msg.authorId,
          });
          seenSet.add(msg.id); // verhindert Gossip-Re-Flood; spaeter wird der Share kommen
          return;
        }
        if (result === "failed") {
          console.warn("[space-chat] dropping encrypted message — decrypt failed", {
            msgId: msg.id, channelId: msg.channelId, authorId: msg.authorId,
          });
          seenSet.add(msg.id);
          return;
        }
        workMsg = decoded;
      }
      // 1175a: Signatur prüfen — ungültige Nachrichten werden verworfen, nur
      // Bestands- und WebAuthn-Nachrichten ohne `sig` kommen als `unsigned`
      // durch (Backward-Compat).
      const verdict = await verifySpaceChatMessage(workMsg);
      if (verdict === "invalid") {
        console.warn("[space-chat] dropping message with invalid signature", {
          msgId: workMsg.id,
          channelId: workMsg.channelId,
          authorId: workMsg.authorId,
        });
        seenSet.add(workMsg.id); // verhindert wiederholtes Verifizieren bei Gossip-Re-Floods
        return;
      }
      seenSet.add(workMsg.id);
      saveSpaceChatMessage(channel.id, workMsg);
      setChatMessages(prev => [...prev, workMsg]);
      if (selectedSpace) {
        const updated = {
          ...selectedSpace,
          channels: selectedSpace.channels.map(ch =>
            ch.id === channel.id ? { ...ch, lastMessage: workMsg.text, lastMessageTime: workMsg.timestamp } : ch
          ),
        };
        updateSpace(updated);
      }
    };

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "join", roomId }));
      // Offline Catch-up: Digest senden
      if (identity) {
        const digest = buildDigest(channel.id, existingMsgs, identity.aregolandId);
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "space-chat-digest", ...digest }));
          }
        }, 300);
      }
    };

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "joined" || data.type === "peer_joined" || data.type === "peer_left") return;

        // 1176: Soft-Block-Hinweis vom Server. Server schluckt die Nachricht,
        // der Client zeigt eine klare Inline-Meldung — kein technischer Fehler.
        if (data.type === "soft_block_blocked") {
          onShowToast?.(t('spaces.softBlockBlockedToast', { date: formatBlockExpiry(String(data.expires_at)) }), 'info');
          return;
        }
        // 1208: Permanent-Bann — der Betroffene sieht eine kurze deutsche
        // Meldung ohne Begründungsdetail (Haus-internes Audit nicht offen).
        if (data.type === "space_ban_blocked") {
          onShowToast?.(t('spaces.permanentBanBlockedToast'), 'info');
          return;
        }

        // ── Direkte Nachricht ──
        if (data.type === "space-chat-msg" && data.msg) {
          const msg = data.msg as SpaceChatMessage;
          processIncomingMsg(msg);
          // Gossip: an andere Peers weiterleiten
          if (ws.readyState === WebSocket.OPEN && identity) {
            ws.send(JSON.stringify({ type: "space-chat-gossip", msg, hopCount: 1, originPeerId: identity.aregolandId }));
          }
          return;
        }

        // ── Gossip-Nachricht ──
        if (data.type === "space-chat-gossip" && data.msg) {
          const msg = data.msg as SpaceChatMessage;
          if (seenSet.has(msg.id)) return; // Bereits gesehen
          processIncomingMsg(msg);
          // Weiterleiten wenn hopCount < MAX
          if ((data.hopCount ?? 0) < MAX_HOP_COUNT && ws.readyState === WebSocket.OPEN && identity) {
            ws.send(JSON.stringify({ type: "space-chat-gossip", msg, hopCount: (data.hopCount ?? 0) + 1, originPeerId: data.originPeerId }));
          }
          return;
        }

        // ── Digest von anderem Peer → Backfill senden ──
        if (data.type === "space-chat-digest" && data.requesterId && identity && data.requesterId !== identity.aregolandId) {
          const delay = randomBackfillDelay();
          setTimeout(() => {
            if (ws.readyState !== WebSocket.OPEN) return;
            const myMsgs = loadSpaceChatMessages(channel.id);
            const missing = computeBackfill(myMsgs, data.lastMessageTimestamp);
            if (missing.length > 0) {
              ws.send(JSON.stringify({ type: "space-chat-backfill", channelId: channel.id, messages: missing, targetId: data.requesterId }));
            }
          }, delay);
          return;
        }

        // ── Backfill empfangen ──
        if (data.type === "space-chat-backfill" && data.messages && identity && data.targetId === identity.aregolandId) {
          for (const msg of data.messages as SpaceChatMessage[]) {
            processIncomingMsg(msg);
          }
          return;
        }

        // ── Chunked file transfer (existierend) ──
        if (data.type === "space-chat-chunk") {
          // Chunks werden vom bestehenden Handler verarbeitet
          return;
        }
      } catch { /* ignore */ }
    };

    ws.onerror = () => ws.close();
    wsRef.current = ws;

    // 1175c: Sender-Key reconcilen, sobald der Channel offen ist — eigenes
    // Hauptgerät erzeugt den Key falls noch keiner existiert, und verteilt ihn
    // an alle anderen Raum-Mitglieder über die 1:1-libsignal-Session. Wenn ich
    // kein Hauptgerät bin, ist der Aufruf ein No-Op (Client-Geräte verteilen
    // nicht selbst). Deckt Beitritt-Fall ab (idempotenter Share an alle
    // aktuellen Mitglieder; doppelte Shares ueberschreiben die alten Eintraege).
    if (identity?.isMainDevice && selectedSpace) {
      reconcileSpaceSenderKeys({
        myAregolandId: identity.aregolandId,
        spaceId: selectedSpace.id,
        channels: [{ id: channel.id }],
        memberIds: selectedSpace.members.map(m => m.aregolandId),
        isMainDevice: true,
      }).catch(err => console.warn("[sender-keys] reconcile on channel open failed", err));
    }
  }, [selectedSpace, identity]);

  // 1175c: Wenn dieses Geraet auf Hauptgeraet gewechselt wird (oder neu als
  // Hauptgeraet markiert wird), rotieren wir die Sender-Keys aller offenen
  // Raum-Channels und verteilen sie neu — alte Empfaenger bekommen den neuen
  // Key, der alte Key wird unbrauchbar fuer kuenftige Nachrichten.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handler = () => {
      if (!identity?.isMainDevice) return;
      for (const space of spaces) {
        reconcileSpaceSenderKeys({
          myAregolandId: identity.aregolandId,
          spaceId: space.id,
          channels: space.channels,
          memberIds: space.members.map(m => m.aregolandId),
          isMainDevice: true,
          rotate: true,
        }).catch(err => console.warn("[sender-keys] rotate after main-device-change failed", err));
      }
    };
    window.addEventListener("aregoland-main-device-changed", handler);
    return () => window.removeEventListener("aregoland-main-device-changed", handler);
  }, [identity, spaces]);

  // 1216: Automatischer Switch auf MLS, sobald der Raum die konfigurierte
  // Schwelle erreicht (Foundation 1215 hat die Decision; Voll-Impl 1216
  // löst den Bootstrap aus). Läuft nur auf dem Gründer-Hauptgerät — andere
  // Geräte/Mitglieder kommen über Welcome bzw. Commit nach.
  useEffect(() => {
    if (!identity?.isMainDevice) return;
    for (const space of spaces) {
      if (space.founderId !== identity.aregolandId) continue;
      if (space.encryptionProtocol === 'mls') continue;
      runMlsBootstrapForSpace({ space, identity }).then(result => {
        if (!result.triggered) return;
        const updated = { ...space, encryptionProtocol: 'mls' as const };
        setSpaces(prev => prev.map(s => s.id === updated.id ? updated : s));
        saveSpaces(spaces.map(s => s.id === updated.id ? updated : s));
      }).catch(err => {
        console.warn('[mls/1216] runMlsBootstrapForSpace fehlgeschlagen', err);
      });
    }
  }, [identity, spaces]);

  // ── Space-Meta WebSocket (Version-Sync, unabhängig vom Chat-Channel) ──

  const connectSpaceMeta = useCallback((spaceId: string) => {
    if (metaWsRef.current) { metaWsRef.current.close(); metaWsRef.current = null; }

    const roomId = `space-meta:${spaceId}`;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws-signal`);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "join", roomId }));
      // Version-Probe senden
      if (identity) {
        const meta = SpaceVersionStore.get(spaceId);
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "space-version-probe", spaceId, ...meta, responderId: identity.aregolandId }));
          }
        }, 200);
      }
    };

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "joined" || data.type === "peer_joined" || data.type === "peer_left") return;

        // 1176: Soft-Block — gilt auch für Meta-Sync. Stille Aktion auf Meta-
        // Ebene (Update der Mitgliederliste) ist meist Nicht-Schreib-Aktion;
        // der Toast oben am Chat-Pfad reicht für die Hauptkanal-Aktion.
        if (data.type === "soft_block_blocked") {
          return;
        }
        if (data.type === "space_ban_blocked") {
          return;
        }

        // ── Version-Probe von anderem Peer ──
        if (data.type === "space-version-probe" && data.spaceId === spaceId && identity && data.responderId !== identity.aregolandId) {
          const myMeta = SpaceVersionStore.get(spaceId);
          const incomingMeta: SpaceVersionMeta = { version: data.version ?? 0, lastChangedBy: data.lastChangedBy ?? "", lastChangedRole: data.lastChangedRole ?? "guest", lastChangedAt: data.lastChangedAt ?? "" };
          // Wenn ich eine neuere Version habe → meinen Probe als Antwort senden
          if (myMeta.version > incomingMeta.version && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "space-version-probe", spaceId, ...myMeta, responderId: identity.aregolandId }));
          }
          // Wenn der andere eine neuere Version hat → Sync anfordern
          if (SpaceVersionStore.shouldAccept(spaceId, incomingMeta)) {
            ws.send(JSON.stringify({ type: "space-version-sync-request", spaceId, requesterId: identity.aregolandId, myVersion: myMeta.version }));
          }
          return;
        }

        // ── Sync-Request von anderem Peer → Daten senden ──
        if (data.type === "space-version-sync-request" && data.spaceId === spaceId && identity && data.requesterId !== identity.aregolandId) {
          const sp = spaces.find(s => s.id === spaceId);
          if (sp) {
            const payload = buildSyncPayload(sp);
            payload.versionMeta = SpaceVersionStore.get(spaceId);
            ws.send(JSON.stringify({ type: "space-version-sync", spaceId, payload, versionMeta: payload.versionMeta }));
          }
          return;
        }

        // ── Sync-Daten empfangen ──
        if (data.type === "space-version-sync" && data.spaceId === spaceId && data.payload && data.versionMeta) {
          const incomingMeta = data.versionMeta as SpaceVersionMeta;
          if (!SpaceVersionStore.shouldAccept(spaceId, incomingMeta)) return;
          // Daten mergen
          const p = data.payload;
          const existing = spaces.find(s => s.id === spaceId);
          const merged: Space = {
            ...(existing ?? {} as Space),
            id: spaceId,
            name: p.name ?? existing?.name ?? "",
            description: p.description ?? "",
            template: p.template ?? existing?.template ?? "community",
            color: p.color ?? existing?.color ?? "from-purple-600 to-fuchsia-500",
            identityRule: p.identityRule ?? "nickname",
            founderId: p.founderId ?? "",
            members: p.members ?? existing?.members ?? [],
            posts: existing?.posts ?? [],
            channels: p.channels ?? existing?.channels ?? [],
            rooms: existing?.rooms ?? [],
            customRoles: p.customRoles ?? [],
            tags: p.tags ?? [],
            visibility: p.visibility ?? "private",
            // 1258d: FSK-Stufe aus dem Sync übernehmen, Fallback Bestand → 18.
            fsk: (p.fsk as FskLevel | undefined) ?? existing?.fsk ?? 18,
            createdAt: existing?.createdAt ?? new Date().toISOString(),
          } as Space;
          updateSpace(merged);
          SpaceVersionStore.set(spaceId, incomingMeta);
          // Appearance
          if (p.appearance) {
            saveAppearance(spaceId, p.appearance);
          }
          // Aufgabe 1172a: Custom-Emojis komplett ersetzen (LWW über
          // versionMeta wie alle anderen Space-Felder). Wenn das Feld
          // fehlt, hat der Sender keine Emojis konfiguriert — leer setzen.
          if (Array.isArray(p.customEmojis)) {
            replaceCustomEmojis(spaceId, p.customEmojis.map((e: any) => ({
              id: String(e.id),
              spaceId,
              shortcode: String(e.shortcode),
              imageData: String(e.imageData),
              mime: String(e.mime),
              createdAt: String(e.createdAt ?? new Date().toISOString()),
              createdBy: e.createdBy ? String(e.createdBy) : undefined,
            })));
          } else {
            replaceCustomEmojis(spaceId, []);
          }
          // Aufgabe 1177: Aufgaben-Vorlagen komplett ersetzen (LWW über
          // versionMeta). Fehlt das Feld, hat der Sender keine Vorlagen —
          // leere Liste.
          if (Array.isArray(p.taskTemplates)) {
            replaceTemplates(spaceId, p.taskTemplates as any[]);
          } else {
            replaceTemplates(spaceId, []);
          }
          return;
        }
      } catch { /* ignore */ }
    };

    ws.onerror = () => ws.close();
    metaWsRef.current = ws;
  }, [spaces, identity]);

  // Cleanup WebSocket on unmount
  useEffect(() => {
    return () => {
      if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
      if (metaWsRef.current) { metaWsRef.current.close(); metaWsRef.current = null; }
    };
  }, []);

  // Space-Meta WebSocket verbinden wenn ein Space geöffnet wird
  useEffect(() => {
    if (view === "detail" && selectedSpace && selectedSpace.id !== AREGOLAND_OFFICIAL_ID) {
      connectSpaceMeta(selectedSpace.id);
    }
    return () => {
      if (metaWsRef.current) { metaWsRef.current.close(); metaWsRef.current = null; }
    };
  }, [view, selectedSpace?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Aufgabe 1170c: Wenn der Founder/Admin live ein Feature ausschaltet (oder die
  // Änderung via Sync von einem anderen Gerät reinkommt), und der Nutzer hat
  // genau den ausgeschalteten Tab gerade offen, fallen wir zurück auf die
  // Übersicht. So sieht das Mitglied nach dem Sync-Tick die Kachel-Liste
  // statt eines verwaisten Tab-Inhalts.
  useEffect(() => {
    if (!selectedSpace) return;
    const features = selectedSpace.features ?? ALL_FEATURES_ON;
    const tabFeature: Partial<Record<typeof activeTab, keyof SpaceFeatures>> = {
      news: "news",
      tasks: "tasks",
      events: "events",
      timetable: "timetable",
      status: "absence",
      myRooms: "rooms",
      organigram: "rooms",
    };
    const required = tabFeature[activeTab];
    if (required && !features[required]) {
      setActiveTab("overview");
    }
  }, [selectedSpace?.features, activeTab]);

  // Auto-scroll to bottom when new messages
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  // Aufgabe 1172a: Custom-Emojis für den aktuell geöffneten Raum laden und
  // bei externen Änderungen (Sync von anderem Gerät, Upload in anderem Tab)
  // neu einlesen.
  useEffect(() => {
    if (!selectedSpace) { setCustomEmojis([]); return; }
    const refresh = () => setCustomEmojis(loadCustomEmojis(selectedSpace.id));
    refresh();
    const unsub = subscribeCustomEmojisChanged(refresh);
    return () => unsub();
  }, [selectedSpace?.id]);

  // 1160b: External space-chat-writes (z.B. Mini-Chat unter einer Container-
  // Bubble) feuern `aregoland:space-chats-changed`. Wir reloaden den offenen
  // Channel-Verlauf, damit beide Sichten synchron bleiben.
  useEffect(() => {
    if (!openChannel) return;
    return subscribeSpaceChatsChanged((channelId) => {
      if (channelId && channelId !== openChannel.id) return;
      setChatMessages(loadSpaceChatMessages(openChannel.id));
    });
  }, [openChannel?.id]);

  // 1160b: Deep-Link aus Mini-Chat/Hauptchat-Pille — sobald die Highlight-ID
  // gesetzt ist und der passende Channel geöffnet ist, scroll und blink.
  useEffect(() => {
    if (!spaceChatHighlightId || !openChannel) return;
    if (!chatMessages.some(m => m.id === spaceChatHighlightId)) return;
    const id = spaceChatHighlightId;
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-space-chat-msg="${CSS.escape(id)}"]`,
      );
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const timeout = setTimeout(() => setSpaceChatHighlightId(null), 1800);
    return () => clearTimeout(timeout);
  }, [spaceChatHighlightId, openChannel?.id, chatMessages]);

  // 1160b: Wenn ein channel-DeepLink den `pendingChannelOpenId` gesetzt hat,
  // warten wir auf einen Render mit gesetztem `selectedSpace` und öffnen dann
  // den Channel über den regulären Pfad (inkl. WS-Connect via
  // `connectToChannel`). Wir consumen die Pending-ID einmalig.
  useEffect(() => {
    if (!pendingChannelOpenId || !selectedSpace) return;
    const channel = selectedSpace.channels.find(ch => ch.id === pendingChannelOpenId);
    if (!channel) {
      setPendingChannelOpenId(null);
      return;
    }
    handleOpenChannel(channel);
    setPendingChannelOpenId(null);
    // handleOpenChannel ist eine stabile Closure auf jedem Render —
    // wir lassen sie absichtlich aus der Dep-Liste, damit der Effekt nicht
    // bei jedem Render erneut feuert.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingChannelOpenId, selectedSpace?.id]);

  const handleOpenChannel = (channel: SpaceChannel) => {
    setOpenChannel(channel);
    setChatMessages(loadSpaceChatMessages(channel.id));
    setChatInput("");
    connectToChannel(channel);
    // Reset unread
    if (selectedSpace) {
      const updated = {
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === channel.id ? { ...ch, unreadCount: 0 } : ch
        ),
      };
      updateSpace(updated);
    }
  };

  const handleCloseChannel = () => {
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
    setOpenChannel(null);
    setChatMessages([]);
    setChatInput("");
    setShowChannelRoles(false);
  };

  const handleSendMessage = () => {
    if (!chatInput.trim() || !openChannel || !identity || !wsRef.current) return;
    const mentions = selectedSpace ? extractMentions(chatInput, selectedSpace.members) : [];
    const msg: SpaceChatMessage = {
      id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      channelId: openChannel.id,
      authorId: identity.aregolandId,
      authorName: identity.displayName,
      text: chatInput.trim(),
      timestamp: new Date().toISOString(),
      type: "text",
      ...(mentions.length > 0 ? { mentions } : {}),
    };
    sendSpaceChatMsg(msg);
    setChatInput("");
    setShowMentions(false);
  };

  const sendSpaceChatMsg = async (msg: SpaceChatMessage) => {
    // 1175a: vor dem Senden signieren — WebAuthn-Identitäten und Identitäten
    // ohne Public-Key passieren die Helper-Funktion unverändert (legacy-Pfad).
    let signed = msg;
    if (identity?.publicKeyJwk) {
      try {
        signed = await signSpaceChatMessage(msg, getSigningKey(identity), identity.publicKeyJwk);
      } catch (err) {
        console.warn("[space-chat] sign failed, sending unsigned", err);
      }
    }
    // Gossip: zum SeenSet hinzufügen bevor gesendet wird
    const seenSet = seenSetsRef.current[signed.channelId];
    if (seenSet) seenSet.add(signed.id);
    // Lokale Kopie immer Klartext speichern — UI rendert direkt, ohne
    // Entschluesselung. Wire-Form wird ggf. verschluesselt (siehe unten).
    saveSpaceChatMessage(signed.channelId, signed);
    setChatMessages(prev => [...prev, signed]);
    // 1175c: Wire-Form verschluesseln, wenn der Channel Sender-Keys-ready ist
    // (eigener Key vorhanden UND von allen anderen Mitgliedern Keys empfangen).
    // Bis dahin bleibt der Channel Plaintext (Backward-Compat zu Alt-Stand-
    // Mitgliedern).
    let wire = signed;
    const memberIds = selectedSpace?.members.map(m => m.aregolandId) ?? [];
    if (selectedSpace && getActiveEncryptionMode(selectedSpace) === 'mls') {
      // 1216: Raum ist auf MLS gelockt — Application-Message statt Sender-Key.
      try {
        const deviceId = await getMlsDeviceId();
        wire = await encryptSpaceChatMessageMls({ msg: signed, spaceId: selectedSpace.id, deviceId });
      } catch (err) {
        console.warn("[space-chat] mls encrypt failed, sending plaintext", err);
      }
    } else if (identity && isChannelEncryptedReady(signed.channelId, identity.aregolandId, memberIds)) {
      try {
        wire = await encryptSpaceChatMessage(signed);
      } catch (err) {
        console.warn("[space-chat] encrypt failed, sending plaintext", err);
      }
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "space-chat-msg", msg: wire }));
    }
    if (selectedSpace && openChannel) {
      const preview = signed.type === "image" ? "[Bild]" : signed.type === "audio" ? "[Sprachnachricht]" : signed.type === "file" ? `[${signed.fileName}]` : signed.text;
      updateSpace({
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === openChannel.id ? { ...ch, lastMessage: preview, lastMessageTime: signed.timestamp } : ch
        ),
      });
    }
  };

  const CHUNK_SIZE = 64 * 1024; // 64KB per chunk

  const handleSendFile = async (file: File, type: "image" | "file") => {
    if (!openChannel || !identity || !wsRef.current) return;
    const msgId = `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    setUploadProgress({ msgId, percent: 0, fileName: file.name });

    // Read file as ArrayBuffer
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    // Send chunks
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const chunk = bytes.slice(start, start + CHUNK_SIZE);
      // Convert chunk to base64
      const b64 = btoa(Array.from(chunk, b => String.fromCharCode(b)).join(""));

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: "space-chat-chunk",
          msgId,
          channelId: openChannel.id,
          chunkIndex: i,
          totalChunks,
          data: b64,
          // Metadata only on first chunk
          ...(i === 0 ? { fileName: file.name, fileMime: file.type, msgType: type, authorId: identity.aregolandId, authorName: identity.displayName } : {}),
        }));
      }

      setUploadProgress({ msgId, percent: Math.round(((i + 1) / totalChunks) * 100), fileName: file.name });
      // Small delay to avoid flooding WebSocket
      if (totalChunks > 10 && i < totalChunks - 1) {
        await new Promise(r => setTimeout(r, 5));
      }
    }

    // Also read as dataURL for local display + storage
    const reader = new FileReader();
    reader.onload = async () => {
      const base: SpaceChatMessage = {
        id: msgId,
        channelId: openChannel.id,
        authorId: identity.aregolandId,
        authorName: identity.displayName,
        text: "",
        timestamp: new Date().toISOString(),
        type,
        fileData: reader.result as string,
        fileName: file.name,
        fileMime: file.type,
      };
      // 1175a: lokale Sender-Kopie signieren — die Empfänger-Zustellung läuft
      // heute noch über space-chat-chunk (unsigniert); wenn der Chunk-
      // Reassembler nachkommt, kann er denselben Signatur-Helper nutzen.
      let msg = base;
      if (identity.publicKeyJwk) {
        try {
          msg = await signSpaceChatMessage(base, getSigningKey(identity), identity.publicKeyJwk);
        } catch (err) {
          console.warn("[space-chat] sign failed for file message", err);
        }
      }
      saveSpaceChatMessage(openChannel.id, msg);
      setChatMessages(prev => [...prev, msg]);
      const preview = type === "image" ? "[Bild]" : `[${file.name}]`;
      if (selectedSpace) {
        updateSpace({
          ...selectedSpace,
          channels: selectedSpace.channels.map(ch =>
            ch.id === openChannel.id ? { ...ch, lastMessage: preview, lastMessageTime: msg.timestamp } : ch
          ),
        });
      }
      setUploadProgress(null);
    };
    reader.readAsDataURL(file);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    // Warn for files >50MB
    if (file.size > 50 * 1024 * 1024) {
      setShowLargeFileWarning(file);
      return;
    }
    const isImage = file.type.startsWith("image/");
    handleSendFile(file, isImage ? "image" : "file");
  };

  const confirmLargeFile = () => {
    if (!showLargeFileWarning) return;
    const file = showLargeFileWarning;
    setShowLargeFileWarning(null);
    const isImage = file.type.startsWith("image/");
    handleSendFile(file, isImage ? "image" : "file");
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm" });
      audioChunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        const reader = new FileReader();
        reader.onload = () => {
          if (!openChannel || !identity) return;
          const msg: SpaceChatMessage = {
            id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            channelId: openChannel.id,
            authorId: identity.aregolandId,
            authorName: identity.displayName,
            text: "",
            timestamp: new Date().toISOString(),
            type: "audio",
            fileData: reader.result as string,
            fileMime: "audio/webm",
          };
          sendSpaceChatMsg(msg);
        };
        reader.readAsDataURL(blob);
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setIsRecording(true);
    } catch { /* mic not available */ }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const toggleAudioPlayback = (msgId: string, dataUrl: string) => {
    if (playingAudio === msgId) {
      audioRefs.current[msgId]?.pause();
      setPlayingAudio(null);
      return;
    }
    if (playingAudio && audioRefs.current[playingAudio]) {
      audioRefs.current[playingAudio].pause();
    }
    if (!audioRefs.current[msgId]) {
      const audio = new Audio(dataUrl);
      audio.onended = () => setPlayingAudio(null);
      audioRefs.current[msgId] = audio;
    }
    audioRefs.current[msgId].play();
    setPlayingAudio(msgId);
  };

  const handleChatInputChange = (value: string) => {
    setChatInput(value);
    // Detect @mention trigger
    const lastAt = value.lastIndexOf("@");
    if (lastAt >= 0 && (lastAt === 0 || value[lastAt - 1] === " ")) {
      const after = value.slice(lastAt + 1);
      if (!after.includes(" ")) {
        setShowMentions(true);
        setMentionFilter(after.toLowerCase());
        return;
      }
    }
    setShowMentions(false);
  };

  const insertMention = (member: { aregolandId: string; displayName: string }) => {
    const lastAt = chatInput.lastIndexOf("@");
    const before = chatInput.slice(0, lastAt);
    setChatInput(`${before}@${member.displayName} `);
    setShowMentions(false);
  };

  // Extract mentions from text
  const extractMentions = (text: string, members: { aregolandId: string; displayName: string }[]): string[] => {
    return members.filter(m => text.includes(`@${m.displayName}`)).map(m => m.aregolandId);
  };

  // 1173b: Prüft, ob die eigene Rolle Lese-Zugriff auf den künftigen Kanal
  // hätte. `channelPublic === true` öffnet den Kanal für alle Rollen
  // (Vorraum-Sicht), also brauchts dann keinen Self-Access-Check.
  const wouldHaveOwnAccess = (): boolean => {
    if (channelPublic) return true;
    const myRole = selectedSpace?.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
    if (!myRole) return false;
    return channelReadRoles.has(myRole as string);
  };

  const persistCreateChannel = () => {
    if (!channelName.trim() || !selectedSpace) return;
    if (editingChannelId) {
      const updated = {
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === editingChannelId ? {
            ...ch,
            name: channelName.trim(),
            // 1173b: Kein Auto-Insert von founder/admin mehr.
            readRoles: Array.from(channelReadRoles),
            writeRoles: Array.from(channelWriteRoles),
            membersVisible: channelMembersVisible,
            public: channelPublic,
          } : ch
        ),
      };
      updateSpace(updated);
      onShowToast?.("Änderung gespeichert", "info");
    } else {
      const channel: SpaceChannel = {
        id: `ch-${Date.now().toString(36)}`,
        spaceId: selectedSpace.id,
        name: channelName.trim(),
        isGlobal: false,
        // 1173b: Kein Auto-Insert von founder/admin mehr.
        readRoles: Array.from(channelReadRoles),
        writeRoles: Array.from(channelWriteRoles),
        membersVisible: channelMembersVisible,
        public: channelPublic,
        createdAt: new Date().toISOString(),
        unreadCount: 0,
      };
      updateSpace({ ...selectedSpace, channels: [...(selectedSpace.channels ?? []), channel] });
      onShowToast?.("Änderung gespeichert", "info");
    }
    setChannelName("");
    setChannelWriteRoles(new Set(["guest"]));
    setChannelReadRoles(new Set(["guest"]));
    setChannelMembersVisible(true);
    setChannelPublic(false);
    setShowCreateChannel(false);
    setEditingChannelId(null);
    setPendingCreateChannel(null);
  };

  const handleCreateChannel = () => {
    if (!channelName.trim() || !selectedSpace) return;
    // 1173b: Wenn der Ersteller sich selbst keinen Lese-Zugriff gibt,
    // erst Confirmation-Dialog zeigen — Privacy-by-Design heißt der
    // Gründer kann sich aus eigenen Kanälen aussperren, aber nicht
    // versehentlich.
    if (!wouldHaveOwnAccess()) {
      setPendingCreateChannel(editingChannelId ? "edit" : "create");
      return;
    }
    persistCreateChannel();
  };

  // 1173b: „Mir Zugriff geben" im Confirmation-Dialog — fügt die eigene
  // Rolle in readRoles + writeRoles ein und erstellt dann den Kanal.
  const handleGrantSelfAccessAndCreate = () => {
    const myRole = selectedSpace?.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
    if (myRole) {
      setChannelReadRoles(prev => new Set([...prev, myRole as string]));
      setChannelWriteRoles(prev => new Set([...prev, myRole as string]));
    }
    setPendingCreateChannel(null);
    // Persist mit den frisch erweiterten Mengen — setState ist async,
    // also direkt mit lokalen Arrays speichern statt auf Re-Render warten.
    if (!channelName.trim() || !selectedSpace) return;
    const nextRead = myRole ? Array.from(new Set([...channelReadRoles, myRole as string])) : Array.from(channelReadRoles);
    const nextWrite = myRole ? Array.from(new Set([...channelWriteRoles, myRole as string])) : Array.from(channelWriteRoles);
    if (editingChannelId) {
      const updated = {
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === editingChannelId ? {
            ...ch,
            name: channelName.trim(),
            readRoles: nextRead,
            writeRoles: nextWrite,
            membersVisible: channelMembersVisible,
            public: channelPublic,
          } : ch
        ),
      };
      updateSpace(updated);
      onShowToast?.("Änderung gespeichert", "info");
    } else {
      const channel: SpaceChannel = {
        id: `ch-${Date.now().toString(36)}`,
        spaceId: selectedSpace.id,
        name: channelName.trim(),
        isGlobal: false,
        readRoles: nextRead,
        writeRoles: nextWrite,
        membersVisible: channelMembersVisible,
        public: channelPublic,
        createdAt: new Date().toISOString(),
        unreadCount: 0,
      };
      updateSpace({ ...selectedSpace, channels: [...(selectedSpace.channels ?? []), channel] });
      onShowToast?.("Änderung gespeichert", "info");
    }
    setChannelName("");
    setChannelWriteRoles(new Set(["guest"]));
    setChannelReadRoles(new Set(["guest"]));
    setChannelMembersVisible(true);
    setChannelPublic(false);
    setShowCreateChannel(false);
    setEditingChannelId(null);
  };

  const startEditChannel = (ch: SpaceChannel) => {
    setChannelName(ch.name);
    // 1173b: Kein Filter mehr — founder/admin sind keine Auto-Rollen,
    // sondern normale Picker-Optionen. Alte Kanäle behalten ihre Werte 1:1.
    setChannelReadRoles(new Set(ch.readRoles));
    setChannelWriteRoles(new Set(ch.writeRoles));
    setChannelMembersVisible(ch.membersVisible ?? true);
    setChannelPublic(ch.public ?? false);
    setEditingChannelId(ch.id);
    setShowCreateChannel(true);
  };

  const startEditRole = (cr: CustomRole) => {
    setNewRoleName(cr.name);
    setNewRoleColor(cr.color);
    setNewRolePerms({ manageCalendar: false, manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, sendPushToAll: false, ...cr.permissions, visibleSettingsSections: [...(cr.permissions.visibleSettingsSections ?? [])] });
    setEditingRoleId(cr.id);
    setShowCreateRole(true);
  };

  const handleTransferFounder = (toAregolandId: string) => {
    if (!selectedSpace || !identity) return;
    const updated = {
      ...selectedSpace,
      founderId: toAregolandId,
      members: selectedSpace.members.map(m => {
        if (m.aregolandId === toAregolandId) return { ...m, role: "founder" as SpaceRole };
        if (m.aregolandId === identity.aregolandId && m.role === "founder") return { ...m, role: "admin" as SpaceRole };
        return m;
      }),
    };
    updateSpace(updated);
    setTransferToMember(null);
  };

  const handleDeleteChannel = (channelId: string) => {
    if (!selectedSpace) return;
    const updated = {
      ...selectedSpace,
      channels: selectedSpace.channels.filter(ch => ch.id !== channelId),
    };
    updateSpace(updated);
    onShowToast?.("Änderung gespeichert", "info");
    if (openChannel?.id === channelId) handleCloseChannel();
  };

  // ── Unterräume ──

  // 1173b: Raum-Default-Channel hat per default `readRoles = []` — niemand
  // sieht ihn. `persistCreateRoom` persistet entweder mit leeren Rollen
  // (Creator sperrt sich aus) oder mit der Creator-Rolle in readRoles/writeRoles
  // (Self-Access-Pfad), je nach `grantSelfAccess`.
  const persistCreateRoom = (grantSelfAccess: boolean = false) => {
    if (!roomName.trim() || !selectedSpace) return;
    const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
    const newRoomId = `sub-${Date.now().toString(36)}`;
    const grantRoles = grantSelfAccess && myRole ? [myRole as string] : [];
    const generalChannel: SpaceChannel = {
      id: `ch-sub-${newRoomId}`,
      spaceId: selectedSpace.id,
      name: "Allgemein",
      isGlobal: false,
      readRoles: grantRoles,
      writeRoles: grantRoles,
      createdAt: new Date().toISOString(),
      unreadCount: 0,
    };
    // Aufgabe 1195b: parentRoomId nur übernehmen, wenn er auf einen Raum im
    // selben Space zeigt und keinen Zyklus erzeugt. Falls Validierung schief
    // geht, fällt der neue Raum still auf die Wurzel zurück — kein Crash.
    const parentValid = pendingParentRoomId
      && !validateRoomParent(selectedSpace.rooms ?? [], selectedSpace.id, null, pendingParentRoomId);
    const room: Room = {
      id: newRoomId,
      spaceId: selectedSpace.id,
      name: roomName.trim(),
      creatorId: identity?.aregolandId,
      memberIds: Array.from(roomMemberIds),
      channels: [generalChannel],
      createdAt: new Date().toISOString(),
      ...(parentValid ? { parentRoomId: pendingParentRoomId! } : {}),
      // Aufgabe 1196b: Default-Sichtbarkeit für Organigramm. b5 liefert den
      // Picker in den Raum-Settings, neue Räume starten bei 'house_members'.
      orgVisibility: DEFAULT_ORG_VISIBILITY,
    };
    const updated = {
      ...selectedSpace,
      rooms: [...(selectedSpace.rooms ?? []), room],
    };
    updateSpace(updated);
    setRoomName("");
    setRoomMemberIds(new Set());
    setShowCreateRoom(false);
    setPendingParentRoomId(null);
  };

  const handleDeleteRoom = (roomId: string) => {
    if (!selectedSpace) return;
    // Aufgabe 1195b: Cascade-Delete — alle Nachfahren (Räume mit
    // parentRoomId-Pfad zu diesem Raum) müssen mit weg, sonst bleiben
    // verwaiste Räume mit toter parentRoomId-Referenz hängen.
    const rooms = selectedSpace.rooms ?? [];
    const descendants = getRoomDescendants(rooms, roomId).map(r => r.id);
    const toRemove = new Set<string>([roomId, ...descendants]);
    const updated = {
      ...selectedSpace,
      rooms: rooms.filter(sr => !toRemove.has(sr.id)),
    };
    updateSpace(updated);
    if (openRoom && toRemove.has(openRoom.id)) setOpenRoom(null);
  };

  const renderHeader = (title: string, backAction: () => void, action?: { icon: typeof Plus; label: string; onClick: () => void }) => (
    <AppHeader
      title={title}
      onBack={backAction}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
      action={action}
    />
  );

  const handleReorder = (newOrder: Space[]) => {
    isDragging.current = true;
    setSpaces(newOrder);
    saveOrder(newOrder);
    setTimeout(() => { isDragging.current = false; }, 200);
  };

  // ── LIST VIEW ──
  if (view === "list") {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        <AppHeader
          title={t('spaces.title')}
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          action={{ icon: Plus, label: t('spaces.newSpace'), onClick: () => setView("newMenu") }}
          rightExtra={spaces.length > 0 ? (
            <div className="flex items-center gap-1">
              <div className="relative">
                <button onClick={() => setShowSortMenu(!showSortMenu)}
                  className={`p-2 rounded-full transition-all ${showSortMenu ? "text-blue-400 bg-blue-500/10" : "text-gray-400 hover:text-white hover:bg-white/10"}`}>
                  <ArrowUpDown size={20} />
                </button>
                <AnimatePresence>
                  {showSortMenu && (
                    <motion.div initial={{ opacity: 0, scale: 0.95, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: -4 }}
                      className="absolute right-0 top-full mt-1 w-48 bg-gray-800 border border-gray-700 rounded-xl shadow-xl z-50 overflow-hidden">
                      {([
                        { id: "activity" as const, label: "Aktivität" },
                        { id: "name" as const, label: "Name A–Z" },
                        { id: "tags" as const, label: "Tags" },
                        { id: "joined" as const, label: "Zuletzt beigetreten" },
                      ]).map(opt => (
                        <button key={opt.id} onClick={() => { setSortMode(opt.id); setShowSortMenu(false); }}
                          className={`w-full text-left px-4 py-2.5 text-xs font-medium transition-colors flex items-center justify-between ${
                            sortMode === opt.id ? "text-blue-400 bg-blue-500/10" : "text-gray-300 hover:bg-gray-700/50"
                          }`}>
                          {opt.label}
                          {sortMode === opt.id && <Check size={14} />}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              <button onClick={() => { setSearchOpen(!searchOpen); if (!searchOpen) setTimeout(() => searchInputRef.current?.focus(), 100); }}
                className={`p-2 rounded-full transition-all ${searchOpen ? "text-blue-400 bg-blue-500/10" : "text-gray-400 hover:text-white hover:bg-white/10"}`}>
                <Search size={20} />
              </button>
            </div>
          ) : undefined}
        />

        {/* Expandable search bar */}
        <AnimatePresence>
          {searchOpen && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-b border-gray-800">
              <div className="px-4 py-2.5 relative">
                <Search size={16} className="absolute left-7 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder={t('spaces.searchPlaceholder')}
                  className="w-full bg-gray-800/50 border border-gray-700/50 rounded-xl pl-9 pr-9 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                />
                {searchQuery ? (
                  <button onClick={() => setSearchQuery("")} className="absolute right-7 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white transition-colors">
                    <X size={16} />
                  </button>
                ) : (
                  <button onClick={() => { setSearchOpen(false); setSearchQuery(""); }} className="absolute right-7 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white transition-colors">
                    <X size={16} />
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Toast */}
        <AnimatePresence>
          {toast && (
            <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
              className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-green-600 text-white px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium"
            >
              <Check size={16} /> {t('spaces.spaceCreated')}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex-1 overflow-y-auto px-4 py-3">

          {/* Tag-Filter Chips — nur bei offener Suche */}
          {searchOpen && spaces.length > 0 && (() => {
            const allTags = Array.from(new Set(spaces.flatMap(s => s.tags ?? [])));
            if (allTags.length === 0) return null;
            return (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {filterTag && (
                  <button onClick={() => setFilterTag(null)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-800 text-gray-400 hover:bg-gray-700 transition-colors">
                    {t('spaces.filterAll')}
                  </button>
                )}
                {allTags.map(tag => (
                  <button key={tag} onClick={() => setFilterTag(filterTag === tag ? null : tag)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
                      filterTag === tag ? "bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-800/50 text-gray-500 hover:bg-gray-700/50"
                    }`}>
                    {tag}
                  </button>
                ))}
              </div>
            );
          })()}

          {filteredSpaces.length === 0 && (
            <div className="text-center py-12 text-gray-500">
              <Search size={32} className="mx-auto mb-3 opacity-50" />
              <p className="text-sm">{t('spaces.noSearchResults')}</p>
            </div>
          )}

          {filteredSpaces.length > 0 && (
            <Reorder.Group axis="y" values={spaces} onReorder={handleReorder} className="space-y-3">
              {filteredSpaces.map((space) => {
                const isOfficial = space.id === AREGOLAND_OFFICIAL_ID;
                return (
                  <Reorder.Item key={space.id} value={space} className="list-none">
                    <div
                      className={`group relative overflow-hidden rounded-2xl border border-gray-700/50 text-left bg-gradient-to-br ${space.color}`}
                    >
                      {/* Card content — clickable, horizontal layout */}
                      <button
                        onClick={() => { if (isDragging.current) return; setSelectedSpace(space); setActiveTab("overview"); setView("detail"); }}
                        className="w-full text-left min-w-0 flex items-center gap-3 p-3"
                      >
                        {/* Icon */}
                        {(() => {
                          const app = isOfficial ? null : loadAppearance(space.id);
                          if (isOfficial) return <img src="/aregoland_space_icon_notxt.svg" alt="Aregoland" className="shrink-0 w-14 h-14 rounded-xl object-cover" />;
                          if (app?.icon?.type === "image") return <img src={app.icon.value} className="shrink-0 w-14 h-14 rounded-xl object-cover" />;
                          if (app?.icon?.type === "emoji") return <div className="shrink-0 w-14 h-14 rounded-xl bg-white/15 backdrop-blur-sm flex items-center justify-center text-2xl">{app.icon.value}</div>;
                          return <div className="shrink-0 w-14 h-14 rounded-xl bg-white/15 backdrop-blur-sm flex items-center justify-center text-xl font-bold text-white">{(space.name[0] ?? "").toUpperCase()}</div>;
                        })()}
                        {/* Text-Block */}
                        <div className="flex-1 min-w-0 flex flex-col justify-center">
                          <h3 className="text-base font-bold truncate flex items-center gap-1.5">
                            {space.name}
                            {!isOfficial && (() => {
                              const ps = effectiveSpacePayStatus(ensureSpacePayState(space));
                              if (ps === "suspended" || ps === "deleted_pending") {
                                return <Lock size={12} className="text-red-400 shrink-0" />;
                              }
                              if (ps === "grace") {
                                return <Euro size={12} className="text-amber-400 shrink-0" />;
                              }
                              return null;
                            })()}
                          </h3>
                          {space.description && <p className="text-xs text-gray-300/80 mt-0.5 line-clamp-1">{space.description}</p>}
                          {!isOfficial && (() => {
                            const ps = effectiveSpacePayStatus(ensureSpacePayState(space));
                            if (ps === "suspended" || ps === "deleted_pending") {
                              return <p className="text-[10px] text-red-300/90 mt-0.5">{t('spaces.roomSubListSuspended')}</p>;
                            }
                            if (ps === "grace") {
                              return <p className="text-[10px] text-amber-300/90 mt-0.5">{t('spaces.roomSubListGrace')}</p>;
                            }
                            return null;
                          })()}
                          {!isOfficial && (() => {
                            const unread = (space.channels ?? []).reduce((s, ch) => s + (ch.unreadCount ?? 0), 0);
                            return unread > 0 ? (
                              <div className="flex items-center mt-1">
                                <span className="ml-auto w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">
                                  {unread > 9 ? "9+" : unread}
                                </span>
                              </div>
                            ) : null;
                          })()}
                        </div>
                      </button>
                    </div>
                  </Reorder.Item>
                );
              })}
            </Reorder.Group>
          )}
        </div>
      </div>
    );
  }

  // ── NEW SPACE MENU (3 Optionen) ──
  if (view === "newMenu") {
    // 1258d: Erstellen ist an User-FSK 18 (verifiziert) gebunden. Ohne EUDI-
    // Verifikation bleibt der Knopf sichtbar, aber inaktiv — mit Erklär-Text
    // statt Klickfalle.
    const canCreateSpace = userFsk?.level === 18 && userFsk.verified;
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {renderHeader(t('spaces.newSpace'), () => setView("list"))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-3 max-w-lg mx-auto">
            {/* Space erstellen */}
            <button
              onClick={() => { if (canCreateSpace) setView("templates"); }}
              disabled={!canCreateSpace}
              aria-disabled={!canCreateSpace}
              className={`w-full flex items-center gap-4 p-5 bg-gray-800/50 border border-gray-700/50 rounded-2xl transition-all text-left ${canCreateSpace ? "hover:bg-gray-800 focus-visible:ring-2 focus-visible:ring-blue-500" : "opacity-50 cursor-not-allowed"}`}
            >
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-500 flex items-center justify-center shrink-0">
                <Plus size={22} className="text-white" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm">{t('spaces.createSpace')}</div>
                <div className="text-xs text-gray-500 mt-0.5">{canCreateSpace ? t('spaces.createSpaceMenuHint') : t('spaces.createSpaceFskGateShort')}</div>
              </div>
              <ChevronRight size={18} className="text-gray-600 shrink-0" aria-hidden="true" />
            </button>

            {!canCreateSpace && (
              <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4 flex gap-3" role="note">
                <Shield size={20} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="text-sm text-amber-200/90 leading-relaxed">
                  {t('spaces.createSpaceFskGateBody')}
                </div>
              </div>
            )}

            {/* Spaces entdecken */}
            <button
              onClick={() => setView("discover")}
              className="w-full flex items-center gap-4 p-5 bg-gray-800/50 hover:bg-gray-800 border border-gray-700/50 rounded-2xl transition-all text-left"
            >
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-purple-600 to-fuchsia-500 flex items-center justify-center shrink-0">
                <Search size={22} className="text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm">Spaces entdecken</div>
                <div className="text-xs text-gray-500 mt-0.5">Öffentliche Spaces durchsuchen und beitreten</div>
              </div>
              <ChevronRight size={18} className="text-gray-600 shrink-0" />
            </button>

            {/* Einladung annehmen */}
            <button
              onClick={() => setView("scanInvite")}
              className="w-full flex items-center gap-4 p-5 bg-gray-800/50 hover:bg-gray-800 border border-gray-700/50 rounded-2xl transition-all text-left"
            >
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center shrink-0">
                <QrCode size={22} className="text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm">Einladung annehmen</div>
                <div className="text-xs text-gray-500 mt-0.5">QR-Code scannen oder Einladungscode eingeben</div>
              </div>
              <ChevronRight size={18} className="text-gray-600 shrink-0" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── DISCOVER — Öffentliche Spaces ──
  if (view === "discover") {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {renderHeader("Spaces entdecken", () => setView("newMenu"))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto">

            {/* Suchfeld */}
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                type="text"
                value={discoverSearch}
                onChange={e => setDiscoverSearch(e.target.value)}
                placeholder="Space suchen…"
                className="w-full bg-gray-800/50 border border-gray-700/50 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
              />
            </div>

            {/* Filter-Leiste */}
            <div className="flex gap-2 flex-wrap">
              {/* Sprache */}
              <select
                value={discoverLang}
                onChange={e => setDiscoverLang(e.target.value)}
                className="bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 transition-all appearance-none cursor-pointer"
                style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 8px center", paddingRight: "24px" }}
              >
                <option value="">Alle Sprachen</option>
                <option value="de">Deutsch</option>
                <option value="en">English</option>
                <option value="lt">Lietuvių</option>
                <option value="fr">Français</option>
                <option value="es">Español</option>
                <option value="it">Italiano</option>
                <option value="pl">Polski</option>
                <option value="nl">Nederlands</option>
                <option value="pt">Português</option>
                <option value="ru">Русский</option>
                <option value="uk">Українська</option>
              </select>

              {/* Sortierung */}
              <select
                value={discoverSort}
                onChange={e => setDiscoverSort(e.target.value as typeof discoverSort)}
                className="bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 transition-all appearance-none cursor-pointer"
                style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 8px center", paddingRight: "24px" }}
              >
                <option value="name">A–Z</option>
                <option value="mitglieder">Mitglieder</option>
                <option value="neueste">Neueste</option>
                <option value="aktivitaet">Aktivität</option>
              </select>

              {/* Tag-Filter */}
              <select
                value={discoverTag ?? ""}
                onChange={e => setDiscoverTag(e.target.value || null)}
                className="bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 transition-all appearance-none cursor-pointer"
                style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 8px center", paddingRight: "24px" }}
              >
                <option value="">Alle Tags</option>
                {discoverTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
              </select>
            </div>

            {/* Ergebnisse */}
            {discoverLoading ? (
              <div className="text-center py-12 text-gray-500 text-sm">Lade…</div>
            ) : discoverSpaces.length === 0 ? (
              <div className="text-center py-12">
                <Globe size={32} className="mx-auto text-gray-700 mb-3" />
                <p className="text-sm text-gray-500">Keine öffentlichen Spaces gefunden</p>
                <p className="text-xs text-gray-600 mt-1">Versuche andere Filter oder erstelle selbst einen Space</p>
              </div>
            ) : (
              <div className="space-y-2">
                {discoverSpaces.map(ps => {
                  const alreadyJoined = spaces.some(s => s.id === ps.space_id);
                  return (
                    <div key={ps.space_id}
                      className="flex items-center gap-3 p-4 bg-gray-800/50 border border-gray-700/50 rounded-2xl"
                    >
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-600 to-fuchsia-500 flex items-center justify-center shrink-0">
                        <span className="text-sm font-bold text-white">{ps.name[0]?.toUpperCase()}</span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-sm truncate">{ps.name}</div>
                        {ps.beschreibung && <div className="text-[11px] text-gray-500 truncate">{ps.beschreibung}</div>}
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-[10px] text-gray-600">{ps.mitgliederzahl} Mitglieder</span>
                          {ps.tags.length > 0 && (
                            <span className="text-[10px] text-gray-600">• {ps.tags.slice(0, 2).join(", ")}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        {alreadyJoined ? (
                          <span className="text-[10px] text-green-400 font-bold px-2 py-1 bg-green-500/10 rounded-lg">Beigetreten</span>
                        ) : pendingRequests.some(r => r.space_id === ps.space_id) || joinRequestSent.has(ps.space_id) ? (
                          <span className="text-[10px] text-amber-400 font-bold px-2 py-1 bg-amber-500/10 rounded-lg">Angefragt</span>
                        ) : (
                          <button
                            onClick={async () => {
                              if (!identity) return;
                              const ok = await sendJoinRequest({
                                user_id: identity.aregolandId,
                                user_name: identity.displayName,
                                space_id: ps.space_id,
                                gruender_id: ps.gruender_id,
                              });
                              if (ok) {
                                savePendingRequest({
                                  space_id: ps.space_id,
                                  space_name: ps.name,
                                  gruender_id: ps.gruender_id,
                                  sent_at: new Date().toISOString(),
                                });
                                setPendingRequests(loadPendingRequests());
                                setJoinRequestSent(prev => new Set([...prev, ps.space_id]));
                              }
                            }}
                            className="text-xs font-bold text-blue-400 px-3 py-1.5 bg-blue-500/10 rounded-lg hover:bg-blue-500/20 transition-colors"
                          >
                            Beitreten
                          </button>
                        )}
                        {/* Aufgabe 1082: Kalender abonnieren — funktioniert auch ohne Beitritt */}
                        {subscribedSpaceIds.has(ps.space_id) ? (
                          <button
                            onClick={async () => {
                              await unsubscribeFromSpaceCalendar(ps.space_id);
                            }}
                            className="text-[10px] font-bold text-purple-400 px-2 py-1 bg-purple-500/10 rounded-lg hover:bg-purple-500/20 transition-colors flex items-center gap-1"
                          >
                            <Calendar size={10} /> {t('calendar.unsubscribeCalendar')}
                          </button>
                        ) : (
                          <button
                            onClick={async () => {
                              const sub = await subscribeToSpaceCalendar({ id: ps.space_id, name: ps.name, color: "purple" });
                              if (!sub && onShowToast) onShowToast(t('calendar.subscribeFailed'), "error");
                            }}
                            className="text-[10px] font-bold text-purple-400 px-2 py-1 bg-purple-500/10 rounded-lg hover:bg-purple-500/20 transition-colors flex items-center gap-1"
                          >
                            <Calendar size={10} /> {t('calendar.subscribeCalendar')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── SCAN INVITE — Einladung annehmen (Kamera + Code-Eingabe) ──
  if (view === "scanInvite") {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {renderHeader("Einladung annehmen", () => { stopInviteScanner(); setView("newMenu"); })}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto">

            {/* Kamera-Scanner */}
            <div className="relative rounded-2xl overflow-hidden bg-black border border-gray-700/50">
              <div
                id="invite-scan-region"
                ref={inviteScanContainerRef}
                className="w-full aspect-square max-h-72"
              />
              {!inviteScanning && !inviteScanError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-900/80">
                  <Camera size={32} className="text-gray-500 mb-2" />
                  <p className="text-xs text-gray-500">Kamera wird gestartet…</p>
                </div>
              )}
              {inviteScanError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-900/90 gap-3">
                  <p className="text-sm text-red-400 text-center px-4">{inviteScanError}</p>
                  <button
                    onClick={() => { setInviteScanError(""); startInviteScanner(); }}
                    className="flex items-center gap-2 px-4 py-2 bg-gray-800 rounded-xl text-xs text-gray-300 hover:bg-gray-700 transition-colors"
                  >
                    <RotateCcw size={14} /> Nochmal versuchen
                  </button>
                </div>
              )}
            </div>

            {/* Trennlinie */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-gray-700/50" />
              <span className="text-xs text-gray-600">oder Code eingeben</span>
              <div className="flex-1 h-px bg-gray-700/50" />
            </div>

            {/* Code-Eingabe */}
            <div className="flex gap-2">
              <input
                type="text"
                value={scanInput}
                onChange={e => { setScanInput(e.target.value); setInviteScanError(""); }}
                placeholder="Einladungscode einfügen…"
                className="flex-1 bg-gray-800/50 border border-gray-700/50 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
              />
              <button
                onClick={handleScanInvite}
                disabled={!scanInput.trim()}
                className="px-5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-all flex items-center justify-center"
              >
                <Check size={18} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── TEMPLATE SELECTION ──
  if (view === "templates") {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {renderHeader(t('spaces.chooseTemplate'), () => { setExpandedTemplate(null); setView("newMenu"); })}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-3">
            {[...TEMPLATES].sort((a, b) => a.id === "custom" ? -1 : b.id === "custom" ? 1 : 0).map((tmpl) => {
              const isExpanded = expandedTemplate === tmpl.id;
              const isCustom = tmpl.id === "custom";
              return (
                <div
                  key={tmpl.id}
                  className="bg-gray-800/50 border border-gray-700/50 rounded-2xl overflow-hidden"
                >
                  <button
                    onClick={() => handleSelectTemplate(tmpl.id)}
                    className="w-full flex items-center gap-4 p-4 hover:bg-gray-800 transition-all text-left"
                  >
                    <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${tmpl.gradient} shrink-0`} />
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-sm">{isCustom ? t('spaces.templateAction_empty') : t(`spaces.tmpl_${tmpl.id}`)}</div>
                      <div className="text-xs text-gray-500 mt-0.5">{t(`spaces.tmplDesc_${tmpl.id}`)}</div>
                    </div>
                    {isCustom ? (
                      <ChevronRight size={18} className="text-gray-600 shrink-0" />
                    ) : (
                      <ChevronRight size={18} className={`text-gray-600 shrink-0 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                    )}
                  </button>
                  <AnimatePresence>
                    {isExpanded && !isCustom && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden border-t border-gray-700/50"
                      >
                        <div className="p-3 grid grid-cols-2 gap-2">
                          <button
                            onClick={() => startCreateNow(tmpl.id)}
                            className="py-2.5 px-3 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl transition-colors"
                          >
                            {t('spaces.templateAction_createNow')}
                          </button>
                          <button
                            onClick={() => startCustomize(tmpl.id)}
                            className="py-2.5 px-3 bg-gray-700 hover:bg-gray-600 text-white text-xs font-bold rounded-xl transition-colors"
                          >
                            {t('spaces.templateAction_customize')}
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ── FEATURES (Häkchen-Sicht, 1170b) ──
  if (view === "features" && selectedTemplate) {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {renderHeader(t('spaces.featuresStep_title'), () => setView("templates"))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto pb-24">
            <p className="text-xs text-gray-500 px-1">{t('spaces.featuresStep_subtitle')}</p>
            {/* 1266: Pflicht-Features-Hinweis. FSK-Schutz und Anzeigename-Schutz
                sind in jedem Haus aktiv und über den Antrags-Pfad lockerbar. */}
            <div className="bg-orange-500/10 border border-orange-500/20 rounded-2xl p-3 flex items-start gap-2">
              <Shield size={14} className="text-orange-400 shrink-0 mt-0.5" />
              <p className="text-xs text-orange-300/90 leading-relaxed">{t('spaces.featuresStep_protectionHint')}</p>
            </div>
            {FEATURE_GROUPS.map(group => (
              <div key={group.titleKey} className="space-y-2">
                <div className="text-[11px] uppercase tracking-wider text-gray-500 px-1 font-bold">{t(group.titleKey)}</div>
                <div className="bg-gray-800/50 border border-gray-700/50 rounded-2xl divide-y divide-gray-700/50">
                  {group.keys.map(key => {
                    const on = selectedFeatures[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => toggleFeature(key)}
                        className="w-full flex items-center gap-3 p-3.5 hover:bg-gray-800/60 transition-colors text-left"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-bold">{t(`spaces.feature_${key}_label`)}</div>
                          <div className="text-xs text-gray-500 mt-0.5">{t(`spaces.feature_${key}_desc`)}</div>
                        </div>
                        <div className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${on ? 'bg-blue-600' : 'bg-gray-700'}`}>
                          <div className={`w-5 h-5 rounded-full bg-white transition-transform ${on ? 'translate-x-4' : 'translate-x-0'}`} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="p-4 border-t border-gray-800 bg-gray-900">
          <button
            onClick={() => setView("create")}
            className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-4 rounded-xl transition-all flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20"
          >
            {t('spaces.featuresStep_continue')} <ChevronRight size={18} />
          </button>
        </div>
      </div>
    );
  }

  // ── CREATE FORM ──
  if (view === "create" && selectedTemplate) {
    const tmpl = getTemplate(selectedTemplate);
    const bannerClass = spaceBanner?.type === "color" ? `bg-gradient-to-br ${spaceBanner.value}` : `bg-gradient-to-br ${tmpl.gradient}`;
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {renderHeader(t('spaces.createSpace'), () => setView("templates"))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-5">

            {/* Banner Farbe + Icon */}
            <div>
              <label className="text-xs font-medium text-gray-400 px-1 mb-1.5 block">{t('spaces.banner')}</label>
              <div className={`relative w-full h-24 rounded-2xl overflow-hidden border border-gray-700/50 ${bannerClass}`}>
                <div className="absolute inset-0 bg-gradient-to-b from-transparent to-gray-900/60" />
                {/* Centered Icon */}
                <div className="absolute inset-0 flex items-center justify-center">
                  <button onClick={() => setShowIconPicker(!showIconPicker)}
                    className="w-16 h-16 rounded-xl bg-white/15 backdrop-blur-sm flex items-center justify-center hover:bg-white/25 transition-all overflow-hidden">
                    {spaceIcon?.type === "image" ? <img src={spaceIcon.value} className="w-full h-full object-cover" /> :
                     spaceIcon?.type === "emoji" ? <span className="text-2xl">{spaceIcon.value}</span> :
                     name.trim() ? <span className="text-xl font-bold text-white">{name.trim()[0].toUpperCase()}</span> :
                     <Edit2 size={18} className="text-white/50" />}
                  </button>
                </div>
                {/* Banner color picker toggle */}
                <button onClick={() => setShowBannerPicker(!showBannerPicker)}
                  className="absolute top-2 right-2 p-1.5 bg-black/40 backdrop-blur-sm rounded-lg text-white/50 hover:text-white transition-colors z-10">
                  <Edit2 size={14} />
                </button>
              </div>
              <input type="file" ref={iconFileRef} className="hidden" accept="image/*" onChange={e => {
                const file = e.target.files?.[0]; if (!file) return; e.target.value = "";
                const reader = new FileReader(); reader.onload = () => { setSpaceIcon({ type: "image", value: reader.result as string }); setShowIconPicker(false); }; reader.readAsDataURL(file);
              }} />
              {/* Icon Picker */}
              <AnimatePresence>
                {showIconPicker && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    <div className="mt-2 bg-gray-800/50 border border-gray-700/50 rounded-xl p-3 space-y-2">
                      <div className="flex flex-wrap gap-2">
                        {EMOJI_QUICK.map(em => (
                          <button key={em} onClick={() => { setSpaceIcon({ type: "emoji", value: em }); setShowIconPicker(false); }}
                            className="w-10 h-10 rounded-lg bg-gray-800 hover:bg-gray-700 flex items-center justify-center text-xl transition-colors">{em}</button>
                        ))}
                      </div>
                      <button onClick={() => iconFileRef.current?.click()} className="w-full py-2 text-xs text-gray-400 hover:text-white bg-gray-800 rounded-lg transition-colors">
                        {t('spaces.uploadIcon')}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              {/* Banner Color Picker */}
              <AnimatePresence>
                {showBannerPicker && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    <div className="mt-2 bg-gray-800/50 border border-gray-700/50 rounded-xl p-3">
                      <div className="flex flex-wrap gap-2">
                        {BANNER_PRESETS.map(g => (
                          <button key={g} onClick={() => { setSpaceBanner({ type: "color", value: g }); setShowBannerPicker(false); }}
                            className={`w-10 h-10 rounded-lg bg-gradient-to-br ${g} border-2 ${spaceBanner?.value === g ? "border-white" : "border-transparent"} hover:border-gray-400 transition-all`} />
                        ))}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Name + Description */}
            <div className="space-y-3">
              <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t('spaces.spaceNamePlaceholder')} autoFocus
                className="w-full bg-gray-800/50 border border-gray-700 rounded-xl px-4 py-3 text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
              <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder={t('spaces.descPlaceholder')} rows={2}
                className="w-full bg-gray-800/50 border border-gray-700 rounded-xl px-4 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all resize-none" />
            </div>

            {/* Template info + 1170b: Schnell-Link zurück in die Häkchen-Sicht. */}
            <div className="flex items-center justify-between gap-2 text-xs text-gray-500 px-1">
              <span>{t(`spaces.tmpl_${selectedTemplate}`)}</span>
              <button
                type="button"
                onClick={() => setView("features")}
                className="text-blue-400 hover:text-blue-300 font-medium"
              >
                {t('spaces.featuresStep_title')}
              </button>
            </div>

            {/* Tags */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-gray-400 px-1 flex items-center gap-1.5">
                <Tag size={12} /> {t('spaces.tags')}
              </label>
              <div className="flex flex-wrap gap-1.5 items-center">
                {Array.from(selectedTags).map(tag => (
                  <span key={tag} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50">
                    {tag}
                    <button onClick={() => toggleTag(tag)} className="hover:text-white transition-colors"><X size={12} /></button>
                  </span>
                ))}
                <button onClick={() => setShowTagPicker(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200 transition-all flex items-center gap-1">
                  <Plus size={12} /> Tag
                </button>
              </div>
              <AnimatePresence>
                {showTagPicker && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    <div className="bg-gray-800/80 border border-gray-700 rounded-xl p-3 space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {SPACE_TAGS.map(tag => (
                          <button key={tag} onClick={() => toggleTag(tag)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                              selectedTags.has(tag) ? "bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-700 text-gray-400 hover:bg-gray-600"
                            }`}>
                            {tag}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <input type="text" value={customTagInput} onChange={e => setCustomTagInput(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter" && customTagInput.trim()) {
                              toggleTag(customTagInput.trim());
                              setCustomTagInput("");
                            }
                          }}
                          placeholder={t('spaces.customTag') || "Eigenen Tag erstellen"}
                          className="flex-1 bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-500 outline-none focus:border-blue-500" />
                        <button onClick={() => { if (customTagInput.trim()) { toggleTag(customTagInput.trim()); setCustomTagInput(""); } }}
                          disabled={!customTagInput.trim()}
                          className="p-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-lg transition-colors disabled:opacity-30">
                          <Plus size={14} />
                        </button>
                      </div>
                      <button onClick={() => setShowTagPicker(false)} className="w-full text-center text-xs text-gray-500 hover:text-gray-300 pt-1">
                        {t('common.close') || "Schließen"}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Privacy Info */}
            <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-4 flex gap-3">
              <Info size={20} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm text-blue-200/80 leading-relaxed">{t('spaces.createSpaceInfo')}</div>
            </div>

            {/* 1258d: FSK-18-Hinweis. Festwert beim Erstellen, Senkung nur per Antrag. */}
            <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 flex gap-3" role="note">
              <Shield size={20} className="text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm text-emerald-200/90 leading-relaxed">
                {t('spaces.createSpaceFskHint')}
              </div>
            </div>

            {/* Premium-Hinweis (1168 Sub c): Raum-Abo = 1 €/Monat, 7 Tage Trial */}
            <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-4 flex gap-3">
              <Sparkles size={20} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm text-amber-200/80 leading-relaxed">
                {t('spaces.createSpacePremiumHint')}
              </div>
            </div>

            {/* Create Button */}
            <button onClick={handleCreateSpace} disabled={!name.trim()}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-4 rounded-xl transition-all flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20">
              <Plus size={20} /> {t('spaces.createSpace')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── OFFICIAL AREGOLAND SPACE DETAIL ──
  if (view === "detail" && selectedSpace?.id === AREGOLAND_OFFICIAL_ID) {
    type OfficialTab = "overview" | "news" | "about" | "support" | "world" | "privacy" | "transparency";
    const currentOfficialTab = (["overview", "news", "about", "support", "world", "privacy", "transparency"].includes(activeTab as string) ? activeTab : "overview") as OfficialTab;
    const officialTabLabel: Record<OfficialTab, string> = { overview: "Aregoland", news: "Neuigkeiten", about: "Über", support: "Support", world: "World", privacy: "Datenschutz", transparency: "Transparenz" };

    // Kachel-Reihenfolge
    type OfficialTileId = "news" | "about" | "support" | "world" | "privacy" | "transparency";
    const OFFICIAL_TILE_DEFAULTS: OfficialTileId[] = ["news", "about", "transparency", "support", "world", "privacy"];
    const loadOfficialTileOrder = (): OfficialTileId[] => {
      try {
        const raw: OfficialTileId[] = JSON.parse(localStorage.getItem("aregoland_official_tiles") ?? "[]");
        if (!raw.length) return OFFICIAL_TILE_DEFAULTS;
        const valid = new Set(OFFICIAL_TILE_DEFAULTS);
        const filtered = raw.filter(id => valid.has(id));
        for (const d of OFFICIAL_TILE_DEFAULTS) { if (!filtered.includes(d)) filtered.push(d); }
        return filtered;
      } catch { return OFFICIAL_TILE_DEFAULTS; }
    };

    const officialTileConfig: Record<OfficialTileId, { icon: typeof Newspaper; gradient: string; label: string; desc: string; activity?: string }> = {
      news: { icon: Newspaper, gradient: "from-amber-600 to-orange-500", label: "Neuigkeiten", desc: "Updates & Ankündigungen", activity: `${(aregolandNews as unknown[]).length} Einträge` },
      about: { icon: Heart, gradient: "from-pink-600 to-rose-500", label: "Über", desc: "Hintergrund, Roadmap, Spenden" },
      transparency: { icon: BarChart3, gradient: "from-violet-600 to-purple-500", label: "Transparenz", desc: "Konten, Räume, Einnahmen — alles offen" },
      support: { icon: MessageCircle, gradient: "from-blue-600 to-cyan-500", label: "Support", desc: "KI-Assistent", activity: "Bald verfügbar" },
      world: { icon: Globe, gradient: "from-cyan-600 to-teal-500", label: "World", desc: "Öffentlicher Feed", activity: "Bald verfügbar" },
      privacy: { icon: Shield, gradient: "from-emerald-600 to-green-500", label: "Datenschutz", desc: "DSGVO, E2E, kein Tracking" },
    };

    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {/* Header */}
        <div className={`relative ${currentOfficialTab === "overview" ? "h-36" : "h-20"} shrink-0 overflow-hidden bg-gradient-to-br from-blue-600 via-purple-600 to-indigo-700 transition-all`}>
          <div className="absolute inset-0 bg-gradient-to-b from-gray-900/30 to-gray-900 pointer-events-none" />
          <button
            onClick={() => currentOfficialTab === "overview" ? setView("list") : setActiveTab("overview" as typeof activeTab)}
            className="absolute top-4 left-4 p-2 bg-black/40 backdrop-blur-md rounded-full text-white z-20"
          >
            <ArrowLeft size={20} />
          </button>
          {currentOfficialTab === "overview" && (
            <div className="absolute inset-0 flex items-center justify-center z-0 -mt-4">
              <img src="/aregoland_space_icon_notxt.svg" alt="Aregoland" className="w-20 h-20 rounded-xl object-cover" />
            </div>
          )}
          <div className="absolute bottom-0 left-0 p-4 w-full z-10">
            <h1 className={`font-bold ${currentOfficialTab === "overview" ? "text-2xl" : "text-lg ml-10"}`}>
              {officialTabLabel[currentOfficialTab]}
            </h1>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4">

          {/* Kachel-Übersicht */}
          {currentOfficialTab === "overview" && (() => {
            const tiles = loadOfficialTileOrder();
            return (
              <div className="space-y-4">
                <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
                  <p className="text-sm text-gray-300 leading-relaxed">
                    Der offizielle Space für Neuigkeiten, Roadmap und Support.
                  </p>
                </div>
                <DndContext
                  sensors={tileSensors}
                  collisionDetection={closestCenter}
                  onDragEnd={(event: DragEndEvent) => {
                    const { active, over } = event;
                    if (over && active.id !== over.id) {
                      const oldIndex = tiles.indexOf(active.id as OfficialTileId);
                      const newIndex = tiles.indexOf(over.id as OfficialTileId);
                      const newOrder = arrayMove(tiles, oldIndex, newIndex);
                      localStorage.setItem("aregoland_official_tiles", JSON.stringify(newOrder));
                      // Force re-render
                      setActiveTab("overview" as typeof activeTab);
                    }
                  }}
                >
                  <SortableContext items={tiles} strategy={verticalListSortingStrategy}>
                    <div className="space-y-2">
                      {tiles.map(tileId => {
                        const cfg = officialTileConfig[tileId];
                        const Icon = cfg.icon;
                        return (
                          <SortableTile key={tileId} id={tileId}>
                            <button
                              onClick={() => setActiveTab(tileId as typeof activeTab)}
                              className="w-full relative bg-gray-800/50 hover:bg-gray-800 border border-gray-700/50 rounded-2xl p-4 text-left transition-all group flex items-center gap-4"
                            >
                              <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${cfg.gradient} flex items-center justify-center shrink-0`}>
                                <Icon size={22} className="text-white" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-bold text-white group-hover:text-blue-400 transition-colors">{cfg.label}</div>
                                <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{cfg.desc}</div>
                                {cfg.activity && (
                                  <div className="text-[10px] text-gray-600 mt-1 flex items-center gap-1">
                                    <Clock size={10} className="shrink-0" />
                                    <span className="truncate">{cfg.activity}</span>
                                  </div>
                                )}
                              </div>
                              <ChevronRight size={16} className="text-gray-600 shrink-0" />
                            </button>
                          </SortableTile>
                        );
                      })}
                    </div>
                  </SortableContext>
                </DndContext>
              </div>
            );
          })()}

          {currentOfficialTab === "news" && (
            <div className="space-y-3">
              {(aregolandNews as { id: string; date: string; title: string; text: string }[]).slice().reverse().map(entry => (
                <div key={entry.id} className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4">
                  <div className="flex items-center gap-2 mb-1.5">
                    <Newspaper size={14} className="text-blue-400" />
                    <span className="text-xs text-gray-500">{entry.date}</span>
                  </div>
                  <h3 className="text-sm font-bold mb-1">{entry.title}</h3>
                  <p className="text-xs text-gray-400 leading-relaxed">{entry.text}</p>
                </div>
              ))}
            </div>
          )}

          {currentOfficialTab === "about" && (
            <div className="space-y-4">
              {/* Hintergrund */}
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2"><Heart size={14} className="text-pink-400" /> Hintergrund</h3>
                <p className="text-sm text-gray-300 leading-relaxed mb-3">
                  Aregoland entstand aus einer einfachen Frage: Warum gibt es keine App, der man wirklich vertrauen kann?
                </p>
                <p className="text-sm text-gray-300 leading-relaxed">
                  Als alleinerziehender Vater von zwei Töchtern im Grundschulalter wollte ich einen Ort schaffen, an dem Familien sicher miteinander kommunizieren können — ohne Datenhunger, ohne Algorithmen die süchtig machen, ohne Kompromisse beim Datenschutz. Aregoland ist kein Startup. Es ist ein Projekt aus Überzeugung, gebaut in den Abendstunden neben einem Vollzeitjob.
                </p>
              </div>

              {/* Roadmap */}
              <p className="text-xs text-gray-500 italic leading-relaxed mb-2">
                Die Roadmap zeigt wohin die Reise geht — nicht in welcher Reihenfolge. Features entstehen wenn die Zeit reif ist, die Idee zuendet oder einfach Lust da ist. So wird gute Software gebaut.
              </p>
              {(() => {
                const sectionStyle: Record<RoadmapStatus, { key: string; label: string; icon: React.ReactNode; chevronColor: string; dotClass: string; labelColor: string; cardBg: string; cardIcon: React.ReactNode }> = {
                  done: {
                    key: "done",
                    label: "Bereits fertig",
                    icon: <CheckCircle2 size={10} className="text-white" />,
                    chevronColor: "text-emerald-400",
                    dotClass: "bg-emerald-500",
                    labelColor: "text-emerald-400",
                    cardBg: "bg-emerald-500/10 border-emerald-500/20",
                    cardIcon: <CheckCircle2 size={12} className="text-emerald-400 mt-0.5 shrink-0" />,
                  },
                  wip: {
                    key: "wip",
                    label: "In Arbeit",
                    icon: <Hammer size={10} className="text-white" />,
                    chevronColor: "text-amber-400",
                    dotClass: "bg-amber-500 animate-pulse",
                    labelColor: "text-amber-400",
                    cardBg: "bg-amber-500/10 border-amber-500/20",
                    cardIcon: <Hammer size={12} className="text-amber-400 mt-0.5 shrink-0" />,
                  },
                  planned: {
                    key: "planned",
                    label: "Geplant",
                    icon: <Sparkles size={10} className="text-white" />,
                    chevronColor: "text-purple-400",
                    dotClass: "bg-purple-500",
                    labelColor: "text-purple-400",
                    cardBg: "bg-purple-500/10 border-purple-500/20",
                    cardIcon: <Sparkles size={12} className="text-purple-400 mt-0.5 shrink-0" />,
                  },
                };

                const sections = roadmapSections.map(rs => ({ ...sectionStyle[rs.status], items: rs.items }));

                return (
                  <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                    <h3 className="text-sm font-bold mb-4 flex items-center gap-2">
                      <Map size={14} className="text-purple-400" /> Roadmap
                    </h3>

                    <div className="relative space-y-4 pl-6 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-[2px] before:bg-gradient-to-b before:from-emerald-500 before:via-amber-500 before:to-purple-500">
                      {sections.map((section) => (
                        <div key={section.key} className="relative">
                          <div className={`absolute -left-6 top-0.5 w-4 h-4 rounded-full ${section.dotClass} flex items-center justify-center`}>
                            {section.icon}
                          </div>
                          <button
                            onClick={() => toggleRoadmap(section.key)}
                            className="flex items-center gap-2 w-full text-left group"
                          >
                            <h4 className={`text-xs font-bold ${section.labelColor} uppercase tracking-wider`}>
                              {section.label}
                            </h4>
                            <span className={`text-[10px] ${section.labelColor} opacity-60`}>({section.items.length})</span>
                            <ChevronDown
                              size={14}
                              className={`${section.chevronColor} transition-transform duration-200 ${openRoadmap[section.key] ? "rotate-180" : ""}`}
                            />
                          </button>
                          <AnimatePresence>
                            {openRoadmap[section.key] && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: "auto", opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{ duration: 0.18 }}
                                className="overflow-hidden"
                              >
                                <div className="grid grid-cols-1 gap-2 mt-3">
                                  {section.items.map((item, i) => (
                                    <div key={i} className={`flex items-start gap-2 ${section.cardBg} border rounded-lg px-3 py-2`}>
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
                );
              })()}

              {/* Projekt unterstützen */}
              <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2"><Heart size={14} className="text-blue-400" /> Projekt unterstützen</h3>
                <p className="text-sm text-gray-300 leading-relaxed mb-2">
                  Aregoland ist und bleibt für 1€ pro Monat nutzbar — kein Datenhunger, keine Werbung, keine Kompromisse. Aber wenn du die Entwicklung zusätzlich beschleunigen möchtest und mich unterstützen willst, freue ich mich sehr darüber.
                </p>
                <p className="text-sm text-gray-300 leading-relaxed mb-4">
                  Jeder Betrag hilft mir, mehr Zeit in Aregoland zu investieren — und vielleicht eines Tages nur noch daran zu arbeiten.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <a href="https://paypal.me/aregoland" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-400 text-sm font-medium hover:bg-blue-600/30 transition-colors">
                    Mit PayPal spenden
                  </a>
                  <div className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-700/30 border border-gray-600/30 text-gray-500 text-sm font-medium cursor-default">
                    GitHub Sponsors — kommt bald
                  </div>
                </div>
              </div>

              {/* App-Status — Aufgabe 1261d (ersetzt die alte App-Version-Box) */}
              <AppSecurityStatusBlock />
            </div>
          )}

          {currentOfficialTab === "support" && (
            <div className="flex flex-col h-full -my-4 -mx-4">
              {/* Öffentlichkeits-Hinweis */}
              {!supportHintDismissed && (
                <div className="shrink-0 mx-4 mt-3 mb-1 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 flex items-start gap-2">
                  <Info size={14} className="text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1 text-[11px] text-amber-200/90 leading-relaxed">
                    Deine Nachrichten landen <strong>öffentlich</strong> als Issue auf forgejo.aregoland.de. Anonym (kein Konto-Bezug), aber lesbar für alle. Bitte keine sensiblen Daten in Text oder Screenshots.
                  </div>
                  <button onClick={dismissSupportHint} className="text-amber-300/70 hover:text-amber-200 shrink-0" aria-label="Hinweis ausblenden">
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Nachrichten */}
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
                {/* Willkommensnachricht */}
                {supportMessages.length === 0 && (
                  <div className="text-center py-6">
                    <div className="w-14 h-14 rounded-full bg-blue-600/20 flex items-center justify-center mx-auto mb-3">
                      <MessageCircle size={24} className="text-blue-400" />
                    </div>
                    <h3 className="text-sm font-bold mb-1">Support-Chat</h3>
                    <p className="text-xs text-gray-500 leading-relaxed max-w-xs mx-auto">
                      Schreib uns dein Anliegen — Fragen, Probleme, Ideen. Mit 📎 kannst du Screenshots anhängen.
                    </p>
                  </div>
                )}

                {supportMessages.map(msg => (
                  <div key={msg.id} className={`flex ${msg.fromUser ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] rounded-2xl px-4 py-2.5 ${
                      msg.fromUser
                        ? 'bg-blue-600 text-white rounded-br-md'
                        : 'bg-gray-800 text-gray-200 border border-gray-700/50 rounded-bl-md'
                    }`}>
                      <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className={`text-[10px] ${msg.fromUser ? 'text-blue-200/60' : 'text-gray-500'}`}>
                          {new Date(msg.timestamp).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}
                        </span>
                        {msg.issueNumber && (
                          msg.issueUrl ? (
                            <a
                              href={msg.issueUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`text-[10px] underline hover:no-underline ${msg.fromUser ? 'text-blue-100' : 'text-blue-400'}`}
                            >
                              #{msg.issueNumber}
                            </a>
                          ) : (
                            <span className={`text-[10px] ${msg.fromUser ? 'text-blue-200/60' : 'text-gray-500'}`}>
                              #{msg.issueNumber}
                            </span>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                <div ref={supportEndRef} />
              </div>

              {/* Datei-Vorschau */}
              {supportPendingFiles.length > 0 && (
                <div className="shrink-0 px-4 pt-2 pb-1 border-t border-gray-800 bg-gray-900">
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {supportPendingFiles.map((f, i) => (
                      <div key={`${f.name}-${i}`} className="relative shrink-0">
                        <img
                          src={URL.createObjectURL(f)}
                          alt={f.name}
                          className="h-14 w-14 object-cover rounded-lg border border-gray-700"
                          onLoad={e => URL.revokeObjectURL((e.target as HTMLImageElement).src)}
                        />
                        <button
                          onClick={() => removeSupportPendingFile(i)}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-gray-700 hover:bg-red-600 rounded-full flex items-center justify-center text-white"
                          aria-label="Screenshot entfernen"
                        >
                          <X size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Eingabe */}
              <div className="shrink-0 px-4 py-3 border-t border-gray-800 bg-gray-900">
                <input
                  ref={supportFileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handlePickSupportFiles}
                  className="hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => supportFileInputRef.current?.click()}
                    disabled={supportSending || supportPendingFiles.length >= 5}
                    className="p-2.5 bg-gray-800/50 hover:bg-gray-700 disabled:opacity-40 rounded-xl text-gray-300 transition-all"
                    aria-label="Screenshot anhängen"
                    title="Screenshot anhängen (max. 5)"
                  >
                    <Paperclip size={18} />
                  </button>
                  <input
                    type="text"
                    value={supportInput}
                    onChange={e => setSupportInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey && (supportInput.trim() || supportPendingFiles.length > 0)) {
                        e.preventDefault();
                        handleSendSupport();
                      }
                    }}
                    placeholder="Nachricht schreiben…"
                    disabled={supportSending}
                    className="flex-1 bg-gray-800/50 border border-gray-700/50 rounded-xl px-4 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                  />
                  <button
                    onClick={handleSendSupport}
                    disabled={(!supportInput.trim() && supportPendingFiles.length === 0) || supportSending}
                    className="p-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-xl text-white transition-all"
                  >
                    <Send size={18} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {currentOfficialTab === "world" && (
            <div className="space-y-4">
              <div className="text-center py-8">
                <div className="text-4xl mb-3">🌍</div>
                <h3 className="text-lg font-bold mb-2">Kommt bald</h3>
                <p className="text-sm text-gray-400 leading-relaxed max-w-xs mx-auto">
                  World öffnet Aregoland für öffentliche Inhalte — kuratiert, sicher, ohne Algorithmen.
                </p>
              </div>
            </div>
          )}

          {currentOfficialTab === "transparency" && <TransparencyPanel />}
        </div>
      </div>
    );
  }

  // ── DETAIL VIEW ──
  if (view === "detail" && selectedSpace) {
    const tmpl = getTemplate(selectedSpace.template);
    const appearance = loadAppearance(selectedSpace.id);
    // 1168 Sub c: Mitglieder-Sperre — bei suspended/deleted_pending nicht-Gründer
    // sehen statt des Tab-Inhalts nur das Sperr-Overlay.
    const spacePayState = ensureSpacePayState(selectedSpace);
    const spacePayStatusEff = effectiveSpacePayStatus(spacePayState);
    const myDetailRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
    const spacePayMemberBlocked = myDetailRole !== "founder"
      && (spacePayStatusEff === "suspended" || spacePayStatusEff === "deleted_pending");
    return (
      <>
      {/* Aufgabe 1173a: Hinweis-Banner direkt nach Raum-Erstellung mit Erbfolge-Empfehlung. */}
      {successionHint && successionHint.spaceId === selectedSpace.id && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md bg-gray-900 border border-yellow-700/40 rounded-2xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center gap-2 text-yellow-400">
              <Crown size={18} />
              <p className="text-sm font-bold">{t('spaces.successionHintTitle')}</p>
            </div>
            <p className="text-sm text-gray-300 leading-relaxed">{t('spaces.successionHintBody', { name: successionHint.spaceName })}</p>
            <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.successionHintAdvice')}</p>
            <button
              onClick={() => setSuccessionHint(null)}
              className="w-full bg-yellow-600 hover:bg-yellow-500 text-white font-semibold py-2.5 rounded-xl transition-colors text-sm"
            >
              {t('spaces.successionHintAck')}
            </button>
          </div>
        </div>
      )}
      {spaceCallState !== "idle" && identity && (
        <SpaceCallOverlay
          callState={spaceCallState}
          callMode={spaceCallMode}
          mediaType={spaceCallMediaType}
          spaceName={selectedSpace.name}
          participants={spaceCallParticipants}
          localStream={spaceCallLocalStream}
          moderatorId={spaceCallModeratorId}
          myAregolandId={identity.aregolandId}
          getDisplayName={getSpaceCallDisplayName}
          onLeave={handleLeaveSpaceCall}
          onToggleMic={() => spaceCallManagerRef.current?.toggleMic() ?? false}
          onToggleCamera={() => spaceCallManagerRef.current?.toggleCamera() ?? false}
          onSwitchCamera={() => { spaceCallManagerRef.current?.switchCamera(); }}
          onMuteRemote={(id) => spaceCallManagerRef.current?.muteRemote(id)}
          onKick={(id) => spaceCallManagerRef.current?.kick(id)}
          onAddParticipant={() => setShowAddParticipant(true)}
        />
      )}
      {/* Kontakt-Picker für Teilnehmer hinzufügen (Space-Call) */}
      <AddParticipantSheet
        open={showAddParticipant}
        onClose={() => setShowAddParticipant(false)}
        excludeIds={[
          ...(identity ? [identity.aregolandId] : []),
          ...spaceCallParticipants.map(p => p.aregolandId),
          ...(selectedSpace?.members.map(m => m.aregolandId) ?? []),
        ]}
        onSelect={(contact) => {
          if (!selectedSpace) return;
          // Kontakt als neues Mitglied zum Space hinzufügen
          const updated = {
            ...selectedSpace,
            members: [
              ...selectedSpace.members,
              { aregolandId: contact.aregolandId, displayName: contact.displayName, role: "guest" as const, joinedAt: new Date().toISOString() },
            ],
          };
          // Space in localStorage aktualisieren
          try {
            const all = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
            const idx = all.findIndex((s: any) => s.id === selectedSpace.id);
            if (idx >= 0) { all[idx] = updated; }
            localStorage.setItem("aregoland_spaces", JSON.stringify(all));
            notifySpacesChanged();
          } catch { /* ignore */ }
          setSelectedSpace(updated);
          if (onShowToast) onShowToast(t('call.participantAdded', { name: contact.displayName }), 'info');
        }}
      />
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {/* Header with gradient banner + centered icon */}
        <div className={`relative ${activeTab === "overview" ? "h-36" : "h-20"} shrink-0 bg-gradient-to-br ${selectedSpace.color} transition-all`}>
          <div className="absolute inset-0 bg-gradient-to-b from-gray-900/30 to-gray-900 pointer-events-none" />
          <button
            onClick={() => activeTab === "overview" ? setView("list") : setActiveTab("overview")}
            className="absolute top-4 left-4 p-2 bg-black/40 backdrop-blur-md rounded-full text-white z-20"
          >
            <ArrowLeft size={20} />
          </button>
          {/* Space Call Buttons — Übersicht Header */}
          {activeTab === "overview" && callsAllowed && spaceCallState === "idle" && (
            <div className="absolute top-4 right-4 flex items-center gap-1.5 z-20">
              <button
                onClick={() => handleJoinSpaceCall("audio")}
                className="p-2 bg-black/40 backdrop-blur-md rounded-full text-gray-300 hover:text-green-400 hover:bg-green-500/20 transition-all"
                title={t("spaceCall.startCall")}
              >
                <Phone size={18} />
              </button>
              <button
                onClick={() => handleJoinSpaceCall("video")}
                className="p-2 bg-black/40 backdrop-blur-md rounded-full text-gray-300 hover:text-blue-400 hover:bg-blue-500/20 transition-all"
                title={t("spaceCall.startCall")}
              >
                <Video size={18} />
              </button>
            </div>
          )}
          {activeTab === "overview" && spaceCallState === "active" && (
            <div className="absolute top-4 right-4 z-20">
              <button
                onClick={handleLeaveSpaceCall}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 text-white text-xs font-medium rounded-full animate-pulse"
              >
                <Phone size={14} />
                <span>{t("spaceCall.activeParticipants", { count: spaceCallParticipants.length + 1 })}</span>
              </button>
            </div>
          )}
          {/* Centered Icon — nur auf Übersicht */}
          {activeTab === "overview" && (
            <div className="absolute inset-0 flex items-center justify-center z-0 -mt-4">
              {appearance.icon?.type === "image" ? (
                <img src={appearance.icon.value} className="w-20 h-20 rounded-xl object-cover" />
              ) : appearance.icon?.type === "emoji" ? (
                <div className="w-20 h-20 rounded-xl bg-white/15 backdrop-blur-sm flex items-center justify-center text-4xl">{appearance.icon.value}</div>
              ) : (
                <div className="w-20 h-20 rounded-xl bg-white/15 backdrop-blur-sm flex items-center justify-center text-3xl font-bold text-white">{(selectedSpace.name[0] ?? "").toUpperCase()}</div>
              )}
            </div>
          )}
          <div className="absolute bottom-0 left-0 p-4 w-full z-10">
            <h1 className={`font-bold ${activeTab === "overview" ? "text-2xl" : "text-lg ml-10"}`}>
              {activeTab === "overview" ? selectedSpace.name : activeTab === "members" ? `${selectedSpace.members.length} ${t('spaces.members')}` : activeTab === "status" ? t('spaces.absenceStatusBoard') : t(`spaces.tab_${activeTab}`)}
            </h1>
          </div>
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4">

            {/* 1171a: Vorraum-Banner für Gäste */}
            {(() => {
              const myRoleForBanner = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
              if (myRoleForBanner !== "guest") return null;
              return (
                <div className="bg-gray-800/70 border border-gray-700/50 rounded-xl px-3 py-2 flex items-start gap-2.5">
                  <UserPlus size={14} className="text-gray-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-gray-300 leading-snug">{t('spaces.guestBanner')}</p>
                </div>
              );
            })()}

            {/* Aufgabe 1209: Erben-Übergabe-Banner. Sichtbar in allen Tabs des
                Detail-Views, solange founderDeletion gesetzt ist. Zwei Varianten:
                — Ich bin der aktuelle Heir (laut buildEffectiveHeirOrder +
                  currentHeirIndex) → Bestätigen/Ablehnen-Buttons + Resttage.
                — Sonst → reiner Info-Banner mit Restzeit der 60-Tage-Frist. */}
            {selectedSpace.founderDeletion && identity && (() => {
              const fd = selectedSpace.founderDeletion!;
              const myId = identity.aregolandId;
              const amHeir = isCurrentHeir(
                myId,
                selectedSpace.members,
                selectedSpace.heirOrder,
                fd.oldFounderId,
                fd.currentHeirIndex,
              );
              const nowMs = Date.now();
              const graceMs = new Date(fd.graceEndsAt).getTime();
              const windowMs = new Date(fd.currentHeirWindowEndsAt).getTime();
              const daysToGrace = Math.max(0, Math.ceil((graceMs - nowMs) / (24 * 60 * 60 * 1000)));
              const daysToWindow = Math.max(0, Math.ceil((windowMs - nowMs) / (24 * 60 * 60 * 1000)));
              const effectiveHeirs = buildEffectiveHeirOrder(selectedSpace.members, selectedSpace.heirOrder, fd.oldFounderId);
              const noHeirsAtAll = effectiveHeirs.length === 0;
              const handleAccept = async () => {
                if (!confirm(t('spaces.heirAcceptConfirm', { name: selectedSpace.name }))) return;
                const ok = await acceptHeir(selectedSpace.id, myId);
                if (!ok) {
                  onShowToast?.(t('spaces.heirAcceptFailed'), 'info');
                  return;
                }
                const updated: Space = {
                  ...selectedSpace,
                  founderId: myId,
                  founderLastSeen: new Date().toISOString(),
                  members: selectedSpace.members.map(m => {
                    if (m.aregolandId === myId) return { ...m, role: "founder" as SpaceRole };
                    if (m.aregolandId === fd.oldFounderId) return { ...m, role: "admin" as SpaceRole };
                    return m;
                  }),
                  founderDeletion: undefined,
                };
                delete (updated as any).founderDeletion;
                updateSpace(updated);
                for (const m of updated.members) {
                  if (m.aregolandId !== myId) {
                    sendSpaceSync(m.aregolandId, buildSyncPayload(updated)).catch(() => {});
                  }
                }
                onShowToast?.(t('spaces.heirAcceptedToast', { name: selectedSpace.name }), 'info');
              };
              const handleDecline = async () => {
                if (!confirm(t('spaces.heirDeclineConfirm', { name: selectedSpace.name }))) return;
                const result = await declineHeir(selectedSpace.id, myId);
                if (!result.ok) {
                  onShowToast?.(t('spaces.heirDeclineFailed'), 'info');
                  return;
                }
                onShowToast?.(t('spaces.heirDeclinedToast'), 'info');
              };
              if (amHeir) {
                return (
                  <div className="bg-yellow-500/10 border border-yellow-500/40 rounded-xl p-4 space-y-3">
                    <div className="flex gap-3 items-start">
                      <Crown size={20} className="text-yellow-400 shrink-0 mt-0.5" />
                      <div className="flex-1 text-sm">
                        <p className="font-semibold text-yellow-300">{t('spaces.heirBannerTitle')}</p>
                        <p className="text-xs text-yellow-200/80 mt-0.5 leading-relaxed">
                          {t('spaces.heirBannerHeirDesc', { name: selectedSpace.name, days: daysToWindow })}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={handleAccept}
                        className="flex-1 bg-yellow-600 hover:bg-yellow-500 text-white font-semibold py-2 rounded-lg text-sm"
                      >
                        {t('spaces.heirAcceptButton')}
                      </button>
                      <button
                        onClick={handleDecline}
                        className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-200 font-medium py-2 rounded-lg text-sm"
                      >
                        {t('spaces.heirDeclineButton')}
                      </button>
                    </div>
                  </div>
                );
              }
              return (
                <div className="bg-gray-800/70 border border-gray-700/50 rounded-xl p-3 flex gap-3 items-start">
                  <Crown size={16} className="text-yellow-400 shrink-0 mt-0.5" />
                  <div className="flex-1 text-xs text-gray-300 leading-relaxed">
                    <p className="font-medium text-gray-200">{t('spaces.heirBannerObserverTitle')}</p>
                    <p className="mt-0.5">
                      {noHeirsAtAll
                        ? t('spaces.heirBannerNoCandidates', { days: daysToGrace })
                        : t('spaces.heirBannerObserverDesc', { days: daysToGrace })}
                    </p>
                  </div>
                </div>
              );
            })()}

            {(() => {
              // 1168 Sub c: Raum-Abo Banner / Overlay
              const payState = ensureSpacePayState(selectedSpace);
              const payStatusEff = effectiveSpacePayStatus(payState);
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const isFounder = myRole === "founder";
              if (payStatusEff === "grace") {
                const days = spaceGraceDaysRemaining(payState);
                return (
                  <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 flex gap-3 items-start">
                    <Euro size={18} className="text-amber-400 shrink-0 mt-0.5" />
                    <div className="flex-1 text-sm">
                      <p className="font-medium text-amber-300">{t('spaces.roomSubBannerGraceTitle')}</p>
                      <p className="text-xs text-amber-200/80 mt-0.5">{t('spaces.roomSubBannerGraceDesc', { days })}</p>
                    </div>
                    {isFounder && (
                      <button
                        onClick={() => setActiveTab("settings" as typeof activeTab)}
                        className="bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium px-3 py-1.5 rounded-lg shrink-0"
                      >
                        {t('spaces.roomSubBannerOpenSettings')}
                      </button>
                    )}
                  </div>
                );
              }
              if (payStatusEff === "suspended" || payStatusEff === "deleted_pending") {
                const days = spaceDeleteDaysRemaining(payState);
                // Gründer-Sicht: prominenter Hinweis + Direkt-CTA in Settings.
                if (isFounder) {
                  return (
                    <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 space-y-3">
                      <div className="flex gap-3 items-start">
                        <Lock size={20} className="text-red-400 shrink-0 mt-0.5" />
                        <div className="flex-1 text-sm">
                          <p className="font-semibold text-red-300">{t('spaces.roomSubBannerSuspendedTitle')}</p>
                          <p className="text-xs text-red-200/80 mt-0.5">{t('spaces.roomSubBannerSuspendedFounder', { days })}</p>
                        </div>
                      </div>
                      <button
                        onClick={() => setActiveTab("settings" as typeof activeTab)}
                        className="w-full bg-amber-600 hover:bg-amber-500 text-white font-medium py-2 rounded-lg flex items-center justify-center gap-2 text-sm"
                      >
                        <Euro size={16} />
                        {t('spaces.roomSubTopUpNow', { price: PAY_TOP_UP_PRICE })}
                      </button>
                    </div>
                  );
                }
                // Mitglieder-Sicht: Sperr-Overlay statt Tab-Inhalt.
                return null;
              }
              return null;
            })()}

            {(() => {
              // 1168 Sub c: Wenn der Raum gesperrt ist UND ich kein Gründer
              // bin, ersetze den Tab-Inhalt durch ein Sperr-Overlay. Settings
              // selbst soll der Mitglied trotzdem öffnen können — sonst gibt
              // es kein Zurück; das ist via Back-Button im Header geregelt.
              const payState = ensureSpacePayState(selectedSpace);
              const payStatusEff = effectiveSpacePayStatus(payState);
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const isFounder = myRole === "founder";
              if (!isFounder && (payStatusEff === "suspended" || payStatusEff === "deleted_pending")) {
                const days = spaceDeleteDaysRemaining(payState);
                return (
                  <div className="bg-gray-800/60 border border-gray-700/40 rounded-2xl p-6 text-center space-y-3">
                    <Lock size={40} className="mx-auto text-red-400" />
                    <p className="text-base font-semibold text-red-300">{t('spaces.roomSubOverlayTitle')}</p>
                    <p className="text-sm text-gray-300 leading-relaxed">{t('spaces.roomSubOverlayDesc', { days })}</p>
                    <p className="text-xs text-gray-500">{t('spaces.roomSubOverlayHint')}</p>
                  </div>
                );
              }
              return null;
            })()}

            {activeTab === "overview" && !spacePayMemberBlocked && (() => {
              // Kachel-Grid Daten
              const allTiles = tileOrder.length ? tileOrder : loadTileOrder(selectedSpace.id);
              if (!tileOrder.length) setTileOrder(allTiles);

              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const isFounderOrAdmin = myRole === "founder" || myRole === "admin";
              const overviewCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
              const canSeeAnySettings = isFounderOrAdmin || !!overviewCustomRole?.permissions.viewSettings;
              const canViewAbsence = isFounderOrAdmin || !!overviewCustomRole?.permissions.viewAbsenceDetails;
              // Aufgabe 1170c: Feature-Flags blenden die zugehörigen Kacheln aus.
              // `chats`/`members`/`profile`/`settings`/`world` sind Pflicht-Funktionen
              // und kennen keinen Feature-Toggle.
              const spaceFeatures = selectedSpace.features ?? ALL_FEATURES_ON;
              // 1171b: Reports-Tab — sichtbar wenn das aktuelle Mitglied
              // Empfänger mindestens einer offenen Meldung ist (über Rolle).
              const myReportInbox = (selectedSpace.reports ?? []).filter(r => r.targetRoleId === myRole);
              const tiles = allTiles.filter(tk => {
                if (tk === "settings" && !canSeeAnySettings) return false;
                if (tk === "myRooms" && (selectedSpace.rooms ?? []).filter(sr => sr.creatorId === identity?.aregolandId || sr.moderatorId === identity?.aregolandId).length === 0) return false;
                if (tk === "status" && !canViewAbsence) return false;
                if (tk === "news" && !spaceFeatures.news) return false;
                if (tk === "tasks" && !spaceFeatures.tasks) return false;
                if (tk === "events" && !spaceFeatures.events) return false;
                if (tk === "timetable" && !spaceFeatures.timetable) return false;
                if (tk === "status" && !spaceFeatures.absence) return false;
                if (tk === "myRooms" && !spaceFeatures.rooms) return false;
                if (tk === "organigram" && !spaceFeatures.rooms) return false;
                // Reports-Tab: nur wenn ich Empfänger mindestens einer Meldung bin.
                if (tk === "reports" && myReportInbox.length === 0) return false;
                return true;
              });

              // Aktivitäts-Infos berechnen
              const newsCount = (selectedSpace.posts ?? []).length;
              const lastNewsTime = (selectedSpace.posts ?? []).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]?.createdAt;
              const chatUnread = (selectedSpace.channels ?? []).reduce((sum, ch) => sum + (ch.unreadCount ?? 0), 0);
              const lastChatTime = (selectedSpace.channels ?? []).filter(ch => ch.lastMessageTime).sort((a, b) => new Date(b.lastMessageTime!).getTime() - new Date(a.lastMessageTime!).getTime())[0]?.lastMessageTime;

              const timeAgo = (iso: string | undefined) => {
                if (!iso) return "";
                const diff = Date.now() - new Date(iso).getTime();
                if (diff < 60_000) return "Gerade eben";
                if (diff < 3_600_000) return `Vor ${Math.floor(diff / 60_000)} Min`;
                if (diff < 86_400_000) return `Vor ${Math.floor(diff / 3_600_000)} Std`;
                return `Vor ${Math.floor(diff / 86_400_000)} T`;
              };

              const myModeratorRooms = (selectedSpace.rooms ?? []).filter(sr => sr.creatorId === identity?.aregolandId || sr.moderatorId === identity?.aregolandId);
              const todayStr = new Date().toISOString().slice(0, 10);
              const activeAbsenceCount = getActiveAbsences(selectedSpace.id, todayStr).length;
              const TILE_CONFIG: Record<TileId, { icon: typeof Newspaper; color: string; gradient: string; label: string; desc: string; activity?: string }> = {
                news: {
                  icon: Newspaper, color: "text-amber-400", gradient: "from-amber-600 to-orange-500",
                  label: t('spaces.tab_news'), desc: "Beiträge, Ankündigungen, Events",
                  activity: newsCount > 0 ? `${timeAgo(lastNewsTime)}${newsCount > 0 ? ` · ${newsCount} Beiträge` : ""}` : undefined,
                },
                chats: {
                  icon: MessageCircle, color: "text-blue-400", gradient: "from-blue-600 to-cyan-500",
                  label: t('spaces.tab_chats'), desc: `${(selectedSpace.channels ?? []).length} Kanäle`,
                  activity: lastChatTime ? `${timeAgo(lastChatTime)}${chatUnread > 0 ? ` · ${chatUnread} neu` : ""}` : undefined,
                },
                tasks: (() => {
                  const allTasks = loadRoomTasks(selectedSpace.id);
                  const openTasks = allTasks.filter(rt => rt.status === "open" || rt.status === "in_progress").length;
                  return {
                    icon: ListChecks, color: "text-teal-400", gradient: "from-teal-600 to-cyan-500",
                    label: t('spaces.tab_tasks'), desc: t('spaces.roomTasks.tileDesc'),
                    activity: allTasks.length > 0
                      ? t('spaces.roomTasks.tileActivity', { open: openTasks, total: allTasks.length })
                      : undefined,
                  };
                })(),
                events: (() => {
                  const eventPosts = (selectedSpace.posts ?? []).filter(p => p.badge === "event" && p.eventDate);
                  const today = new Date().toISOString().slice(0, 10);
                  const upcomingEvents = eventPosts.filter(p => (p.eventDate ?? "") >= today).length;
                  return {
                    icon: Calendar, color: "text-purple-400", gradient: "from-purple-600 to-fuchsia-500",
                    label: t('spaces.tab_events'), desc: t('spaces.events.tileDesc'),
                    activity: eventPosts.length > 0
                      ? t('spaces.events.tileActivity', { upcoming: upcomingEvents, total: eventPosts.length })
                      : undefined,
                  };
                })(),
                myRooms: {
                  icon: LayoutGrid, color: "text-orange-400", gradient: "from-orange-600 to-red-500",
                  label: t('spaces.tab_myRooms'), desc: `${myModeratorRooms.length} ${t('spaces.myRoomsCount')}`,
                },
                members: {
                  icon: Users, color: "text-green-400", gradient: "from-green-600 to-emerald-500",
                  label: t('spaces.tab_members'), desc: `${selectedSpace.members.length} Mitglieder`,
                },
                profile: {
                  icon: User, color: "text-purple-400", gradient: "from-purple-600 to-fuchsia-500",
                  label: t('spaces.tab_profile'), desc: "Dein Space-Profil",
                },
                settings: {
                  icon: Settings, color: "text-gray-400", gradient: "from-gray-600 to-gray-500",
                  label: t('spaces.tab_settings'), desc: isFounderOrAdmin ? "Verwalten" : "Ansehen",
                },
                world: {
                  icon: Globe, color: "text-cyan-400", gradient: "from-cyan-600 to-teal-500",
                  label: t('spaces.tab_world'), desc: "Öffentlicher Feed",
                  activity: "Bald verfügbar",
                },
                status: {
                  icon: ClipboardList, color: "text-rose-400", gradient: "from-rose-600 to-pink-500",
                  label: t('spaces.absenceStatusBoard'), desc: t('spaces.statusBoardDesc'),
                  activity: activeAbsenceCount > 0 ? t('spaces.absenceAbsentCount', { count: activeAbsenceCount }) : undefined,
                },
                timetable: (() => {
                  const todayWd = new Date().getDay();
                  const todayEntries = getEntriesBySpace(selectedSpace.id).filter(e => e.weekday === todayWd);
                  const cancelledToday = todayEntries.filter(e => e.status === "cancelled" || e.status === "substitution").length;
                  return {
                    icon: Calendar, color: cancelledToday > 0 ? "text-red-400" : "text-indigo-400",
                    gradient: cancelledToday > 0 ? "from-red-600 to-orange-500" : "from-indigo-600 to-purple-500",
                    label: t('spaces.timetableTitle'), desc: t('spaces.timetableDesc'),
                    activity: cancelledToday > 0
                      ? t('spaces.timetableCancellationCount', { count: cancelledToday })
                      : todayEntries.length > 0 ? t('spaces.timetableLessonCount', { count: todayEntries.length }) : undefined,
                  };
                })(),
                reports: (() => {
                  const openInbox = myReportInbox.filter(r => !isReportSeen(r.id)).length;
                  return {
                    icon: Flag, color: "text-amber-400", gradient: "from-amber-600 to-orange-500",
                    label: t('spaces.reportsTab'), desc: t('spaces.reportsTabDesc'),
                    activity: openInbox > 0 ? t('spaces.reportsOpenCount', { count: openInbox }) : undefined,
                  };
                })(),
                organigram: (() => {
                  // Aufgabe 1196c: Tile zeigt die Anzahl der für mich sichtbaren
                  // Räume (inkl. Sub-Räume) — gefiltert über denselben buildOrgTree,
                  // den auch der Tab rendert. So sieht der Nutzer schon auf der
                  // Übersicht, ob die Struktur für ihn überhaupt etwas anzeigt.
                  const visibleTree = buildOrgTree(selectedSpace.rooms ?? [], {
                    viewerAregolandId: identity?.aregolandId ?? '',
                    spaceMembers: selectedSpace.members,
                    founderId: selectedSpace.founderId,
                  });
                  const countNodes = (nodes: OrgTreeNode<Room>[]): number =>
                    nodes.reduce((sum, n) => sum + 1 + countNodes(n.children), 0);
                  const visibleCount = countNodes(visibleTree);
                  return {
                    icon: Network, color: "text-indigo-400", gradient: "from-indigo-600 to-blue-500",
                    label: t('spaces.tab_organigram'), desc: t('spaces.organigram.tileDesc'),
                    activity: visibleCount > 0
                      ? t('spaces.organigram.tileActivityRooms', { count: visibleCount })
                      : undefined,
                  };
                })(),
              };
              // Re-Render-Trigger nach „als gesehen markieren" referenzieren.
              void reportSeenBump;

              return (
                <>
                  {/* Space-Info */}
                  <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4 mb-2">
                    {selectedSpace.description && <p className="text-sm text-gray-300 mb-2">{selectedSpace.description}</p>}
                    <div className="flex items-center gap-3 text-xs text-gray-500">
                      <span className="flex items-center gap-1"><Users size={12} /> {selectedSpace.members.length} {t('spaces.members')}</span>
                      <span className="flex items-center gap-1"><MessageCircle size={12} /> {(selectedSpace.channels ?? []).length} Kanäle</span>
                      {(selectedSpace.tags ?? []).length > 0 && <span className="flex items-center gap-1"><Tag size={12} /> {selectedSpace.tags!.slice(0, 2).join(", ")}</span>}
                    </div>
                  </div>

                  {/* Abwesenheit melden Button */}
                  {(() => {
                    const canReport = isFounderOrAdmin || !!overviewCustomRole?.permissions.reportAbsence;
                    if (!canReport) return null;
                    return (
                      <button
                        onClick={openAbsenceModal}
                        className="w-full flex items-center gap-3 p-3 rounded-xl bg-orange-500/10 border border-orange-500/30 hover:bg-orange-500/20 transition-all"
                      >
                        <div className="w-10 h-10 rounded-lg bg-orange-500/20 flex items-center justify-center shrink-0">
                          <Phone size={18} className="text-orange-400" />
                        </div>
                        <div className="flex-1 text-left">
                          <div className="text-sm font-semibold text-orange-300">{t("spaces.reportAbsence")}</div>
                          <div className="text-[11px] text-gray-500">{t("spaces.reportAbsenceDesc")}</div>
                        </div>
                        <ChevronRight size={16} className="text-orange-400/50 shrink-0" />
                      </button>
                    );
                  })()}

                  {/* Termine anlegen Button */}
                  {(() => {
                    const canManageBookings = isFounderOrAdmin || !!overviewCustomRole?.permissions.manageBookingSlots;
                    if (!canManageBookings) return null;
                    return (
                      <button
                        onClick={openBookingWizard}
                        className="w-full flex items-center gap-3 p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 hover:bg-blue-500/20 transition-all"
                      >
                        <div className="w-10 h-10 rounded-lg bg-blue-500/20 flex items-center justify-center shrink-0">
                          <Calendar size={18} className="text-blue-400" />
                        </div>
                        <div className="flex-1 text-left">
                          <div className="text-sm font-semibold text-blue-300">{t("spaces.bookingCreateSlots")}</div>
                          <div className="text-[11px] text-gray-500">{t("spaces.bookingCreateSlotsDesc")}</div>
                        </div>
                        <ChevronRight size={16} className="text-blue-400/50 shrink-0" />
                      </button>
                    );
                  })()}

                  {/* ── Buchbare Termine (Member-View) ── */}
                  {spaceBookingTemplates.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{t("spaces.bookingAvailableTitle")}</h4>
                      {spaceBookingTemplates.map(tmpl => {
                        const freeCount = tmpl.slots.filter(s => s.status === "free").length;
                        const myBookings = identity ? tmpl.slots.filter(s => s.bookedBy === identity.aregolandId).length : 0;
                        const maxPerMember = tmpl.maxBookingsPerMember ?? 1;
                        const quotaReached = myBookings >= maxPerMember;
                        return (
                          <div key={tmpl.id} className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-3">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-sm font-semibold text-white">{tmpl.title}</span>
                              <span className="text-[10px] text-gray-500">{tmpl.date}</span>
                            </div>
                            <div className="flex items-center gap-3 text-xs text-gray-400 mb-2">
                              <span className="flex items-center gap-1"><Clock size={10} /> {tmpl.startTime} – {tmpl.endTime}</span>
                              <span className="flex items-center gap-1"><Calendar size={10} /> {t("spaces.bookingFreeSlots", { count: freeCount })}</span>
                              {myBookings > 0 && (
                                <span className={`flex items-center gap-1 ${quotaReached ? "text-amber-400" : "text-green-400"}`}>
                                  <Check size={10} /> {maxPerMember > 1 ? t("spaces.bookingMyBookingsQuota", { count: myBookings, max: maxPerMember }) : t("spaces.bookingMyBookings", { count: myBookings })}
                                </span>
                              )}
                            </div>
                            <div className="flex gap-2">
                              {freeCount > 0 && !quotaReached && (
                                <button
                                  onClick={() => openSlotPicker(tmpl)}
                                  className="flex-1 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                                >{t("spaces.bookingBookSlot")}</button>
                              )}
                              {tmpl.slotFlex === "flexible" && !quotaReached && (
                                <button
                                  onClick={() => openBookingRequestForm(tmpl.id)}
                                  className="flex-1 py-2 text-xs font-semibold rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 transition-colors"
                                >{t("spaces.bookingRequestSlot")}</button>
                              )}
                              {freeCount === 0 && tmpl.slotFlex === "fixed" && !quotaReached && (
                                <div className="flex-1 py-2 text-xs text-center text-gray-600 italic">{t("spaces.bookingAllBooked")}</div>
                              )}
                              {quotaReached && (
                                <div className="flex-1 py-2 text-xs text-center text-amber-500 italic">{t("spaces.bookingMaxReached")}</div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Kachel-Grid — Drag & Drop (dnd-kit) */}
                  <DndContext
                    sensors={tileSensors}
                    collisionDetection={closestCenter}
                    onDragEnd={(event: DragEndEvent) => {
                      const { active, over } = event;
                      if (over && active.id !== over.id) {
                        const oldIndex = tiles.indexOf(active.id as TileId);
                        const newIndex = tiles.indexOf(over.id as TileId);
                        const newOrder = arrayMove(tiles, oldIndex, newIndex);
                        setTileOrder(newOrder);
                        saveTileOrder(selectedSpace.id, newOrder);
                      }
                    }}
                  >
                    <SortableContext items={tiles} strategy={verticalListSortingStrategy}>
                      <div className="space-y-2">
                        {tiles.map(tileId => {
                          const cfg = TILE_CONFIG[tileId];
                          const Icon = cfg.icon;
                          return (
                            <SortableTile key={tileId} id={tileId}>
                              <button
                                onClick={() => setActiveTab(tileId)}
                                className="w-full relative bg-gray-800/50 hover:bg-gray-800 border border-gray-700/50 rounded-2xl p-4 text-left transition-all group flex items-center gap-4"
                              >
                                <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${cfg.gradient} flex items-center justify-center shrink-0`}>
                                  <Icon size={22} className="text-white" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-bold text-white group-hover:text-blue-400 transition-colors">{cfg.label}</div>
                                  <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{cfg.desc}</div>
                                  {cfg.activity && (
                                    <div className="text-[10px] text-gray-600 mt-1 flex items-center gap-1">
                                      <Clock size={10} className="shrink-0" />
                                      <span className="truncate">{cfg.activity}</span>
                                    </div>
                                  )}
                                </div>
                                {tileId === "chats" && chatUnread > 0 && (
                                  <div className="w-6 h-6 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                                    {chatUnread > 9 ? "9+" : chatUnread}
                                  </div>
                                )}
                                <ChevronRight size={16} className="text-gray-600 shrink-0" />
                              </button>
                            </SortableTile>
                          );
                        })}
                      </div>
                    </SortableContext>
                  </DndContext>
                </>
              );
            })()}

            {/* ── NEWS TAB ── */}
            {activeTab === "news" && !spacePayMemberBlocked && (() => {
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const myCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
              const canPost = myRole === "founder" || myRole === "admin" || !!myCustomRole?.permissions.postNews;
              // 1171a: Vorraum-Filter — Gäste sehen nur Posts mit `public: true`.
              const allPosts = (selectedSpace.posts ?? []).filter(p => canSeeContent(myRole, p));
              const pinned = allPosts.filter(p => p.pinned);
              const filtered = allPosts.filter(p => !p.pinned && (newsFilter === "all" || p.badge === newsFilter));
              const sortedPosts = [...pinned, ...filtered];

              const BADGE_STYLES: Record<string, { bg: string; text: string; label: string }> = {
                announcement: { bg: "bg-red-500/20", text: "text-red-400", label: t('spaces.badgeAnnouncement') },
                news: { bg: "bg-blue-500/20", text: "text-blue-400", label: t('spaces.badgeNews') },
                event: { bg: "bg-purple-500/20", text: "text-purple-400", label: t('spaces.badgeEvent') },
              };

              return (
                <>
                  {/* Filter chips */}
                  <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    {(["all", "announcement", "news", "event"] as const).map(f => (
                      <button
                        key={f}
                        onClick={() => setNewsFilter(f)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                          newsFilter === f ? "bg-blue-600/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-800 text-gray-500 hover:bg-gray-700"
                        }`}
                      >
                        {f === "all" ? t('spaces.filterAll') : BADGE_STYLES[f]?.label ?? f}
                      </button>
                    ))}
                  </div>

                  {/* Create post button */}
                  {canPost && !showCreatePost && (
                    <button onClick={() => setShowCreatePost(true)} className="w-full flex items-center gap-3 p-3 rounded-xl bg-gray-800/50 border border-gray-700/50 border-dashed hover:border-blue-500/50 hover:bg-blue-500/5 transition-all">
                      <Plus size={18} className="text-gray-500" />
                      <span className="text-sm text-gray-400 font-medium">{t('spaces.createPost')}</span>
                    </button>
                  )}

                  {/* Create post form */}
                  <AnimatePresence>
                    {showCreatePost && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                        <div className="bg-gray-800/50 border border-blue-500/30 rounded-xl p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-sm font-bold">{t('spaces.createPost')}</h4>
                            <button onClick={() => setShowCreatePost(false)} className="p-1 text-gray-500 hover:text-white"><X size={18} /></button>
                          </div>
                          <input type="text" value={postTitle} onChange={e => setPostTitle(e.target.value)} placeholder={t('spaces.postTitlePlaceholder')}
                            className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
                          <textarea value={postText} onChange={e => setPostText(e.target.value)} placeholder={t('spaces.postTextPlaceholder')} rows={3}
                            className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all resize-none" />
                          <div className="flex items-center gap-2">
                            {(["announcement", "news", "event"] as const).map(b => (
                              <button key={b} onClick={() => setPostBadge(b)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${postBadge === b ? `${BADGE_STYLES[b].bg} ${BADGE_STYLES[b].text} ring-1 ring-current` : "bg-gray-800 text-gray-500"}`}>
                                {BADGE_STYLES[b].label}
                              </button>
                            ))}
                            <button onClick={() => setPostPinned(!postPinned)}
                              className={`ml-auto p-2 rounded-lg transition-all ${postPinned ? "bg-yellow-500/20 text-yellow-400" : "text-gray-600 hover:text-gray-400"}`}>
                              <Pin size={16} />
                            </button>
                          </div>
                          {/* Event-specific fields */}
                          {postBadge === "event" && (
                            <div className="space-y-2 bg-purple-500/5 border border-purple-500/20 rounded-xl p-3">
                              <div className="flex gap-2">
                                <div className="flex-1 space-y-1">
                                  <label className="text-xs text-gray-400">{t('spaces.eventDate')}</label>
                                  <input type="date" value={postEventDate} onChange={e => setPostEventDate(e.target.value)}
                                    className="w-full bg-gray-900/50 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-purple-500 transition-all" />
                                </div>
                                <div className="flex-1 space-y-1">
                                  <label className="text-xs text-gray-400">{t('spaces.eventTime')}</label>
                                  <input type="time" value={postEventTime} onChange={e => setPostEventTime(e.target.value)}
                                    className="w-full bg-gray-900/50 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-purple-500 transition-all" />
                                </div>
                              </div>
                              <div className="space-y-1">
                                <label className="text-xs text-gray-400">{t('spaces.eventLocation')}</label>
                                <input type="text" value={postEventLocation} onChange={e => setPostEventLocation(e.target.value)} placeholder={t('spaces.eventLocationPlaceholder')}
                                  className="w-full bg-gray-900/50 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-purple-500 transition-all" />
                              </div>
                            </div>
                          )}
                          {/* 1171a: Vorraum-Sicht — auch Gäste sehen den Beitrag */}
                          <button
                            onClick={() => setPostPublic(p => !p)}
                            className={`w-full flex items-center justify-between p-2.5 rounded-lg transition-all ${postPublic ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40" : "bg-gray-900/40 text-gray-400 hover:bg-gray-800/60"}`}
                          >
                            <span className="text-xs font-medium">{t('spaces.publicToggle')}</span>
                            <span className={`w-9 h-5 rounded-full relative transition-colors ${postPublic ? "bg-emerald-500" : "bg-gray-700"}`}>
                              <span className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${postPublic ? "translate-x-4" : "translate-x-0.5"}`} />
                            </span>
                          </button>
                          <button onClick={handleCreatePost} disabled={!postTitle.trim() || (postBadge === "event" && !postEventDate)}
                            className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-semibold py-2.5 rounded-xl transition-all text-sm">
                            {t('spaces.publishPost')}
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Posts list */}
                  {sortedPosts.length === 0 && (
                    <div className="text-center py-10 text-gray-600">
                      <Newspaper size={32} className="mx-auto mb-2 opacity-50" />
                      <p className="text-sm">{t('spaces.noPosts')}</p>
                    </div>
                  )}

                  {sortedPosts.map(post => {
                    const badge = BADGE_STYLES[post.badge];
                    const isExpanded = expandedComments.has(post.id);
                    const hasUpvoted = identity ? post.upvotes.includes(identity.aregolandId) : false;
                    const canManagePost = identity && (post.authorId === identity.aregolandId || selectedSpace.founderId === identity.aregolandId);
                    return (
                      <div key={post.id} className={`bg-gray-800/50 border rounded-xl overflow-hidden ${post.pinned ? "border-yellow-500/30" : "border-gray-700/50"}`}>
                        {/* Post header */}
                        <div className="p-4 pb-2">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-xs font-bold text-white">
                                {((() => { const m = selectedSpace.members.find(mm => mm.aregolandId === post.authorId); return m ? memberDisplayName(m, selectedSpace) : post.authorName; })()[0] ?? "?").toUpperCase()}
                              </div>
                              <div>
                                <div className="text-sm font-medium">{(() => { const m = selectedSpace.members.find(mm => mm.aregolandId === post.authorId); return m ? memberDisplayName(m, selectedSpace) : post.authorName; })()}</div>
                                <div className="text-xs text-gray-500">{t(`spaces.role_${post.authorRole}`)} · {new Date(post.createdAt).toLocaleDateString()}</div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${badge.bg} ${badge.text}`}>{badge.label}</span>
                              {post.pinned && <Pin size={12} className="text-yellow-400" />}
                            </div>
                          </div>
                          <h4 className="font-bold text-sm mb-1">{post.title}</h4>
                          {post.text && <p className="text-sm text-gray-300 leading-relaxed">{post.text}</p>}
                          {/* Event details */}
                          {post.badge === "event" && post.eventDate && (
                            <div className="mt-2 bg-purple-500/10 border border-purple-500/20 rounded-lg p-3 space-y-2">
                              <div className="flex items-center gap-4 text-sm">
                                <span className="flex items-center gap-1.5 text-purple-300"><Calendar size={14} /> {new Date(post.eventDate + "T00:00").toLocaleDateString()}{post.eventTime ? ` · ${post.eventTime}` : ""}</span>
                                {post.eventLocation && <span className="flex items-center gap-1.5 text-gray-400"><Home size={14} /> {post.eventLocation}</span>}
                              </div>
                              {/* RSVP */}
                              <div className="flex gap-2">
                                {(["yes", "no", "maybe"] as const).map(r => {
                                  const myRsvp = post.rsvp?.[identity?.aregolandId ?? ""];
                                  const count = Object.values(post.rsvp ?? {}).filter(v => v === r).length;
                                  const isSelected = myRsvp === r;
                                  const colors = r === "yes" ? "bg-green-500/20 text-green-400 ring-green-500/50" : r === "no" ? "bg-red-500/20 text-red-400 ring-red-500/50" : "bg-yellow-500/20 text-yellow-400 ring-yellow-500/50";
                                  return (
                                    <button key={r} onClick={() => handleRsvp(post.id, r)}
                                      className={`flex-1 py-2 rounded-lg text-xs font-medium transition-all ${isSelected ? `${colors} ring-1` : "bg-gray-800 text-gray-500 hover:bg-gray-700"}`}>
                                      {t(`spaces.rsvp_${r}`)} {count > 0 && <span className="ml-1 opacity-70">({count})</span>}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                        {/* Actions */}
                        <div className="px-4 py-2 border-t border-gray-700/30 flex items-center gap-4">
                          <button onClick={() => handleUpvote(post.id)} className={`flex items-center gap-1.5 text-xs font-medium transition-colors ${hasUpvoted ? "text-blue-400" : "text-gray-500 hover:text-gray-300"}`}>
                            <ThumbsUp size={14} /> {post.upvotes.length || ""}
                          </button>
                          <button onClick={() => setExpandedComments(prev => { const n = new Set(prev); n.has(post.id) ? n.delete(post.id) : n.add(post.id); return n; })}
                            className="flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-300 transition-colors">
                            <MessageSquare size={14} /> {post.comments.length || ""}
                          </button>
                          {canManagePost && (
                            <>
                              <button onClick={() => handleTogglePin(post.id)} className={`text-xs ${post.pinned ? "text-yellow-400" : "text-gray-600 hover:text-gray-400"}`}><Pin size={14} /></button>
                              <button onClick={() => handleDeletePost(post.id)} className="text-xs text-gray-600 hover:text-red-400 ml-auto"><Trash2 size={14} /></button>
                            </>
                          )}
                        </div>
                        {/* Comments */}
                        <AnimatePresence>
                          {isExpanded && (
                            <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden">
                              <div className="px-4 pb-3 space-y-2 border-t border-gray-700/30 pt-2">
                                {post.comments.map(c => (
                                  <div key={c.id} className="flex gap-2">
                                    <div className="w-6 h-6 rounded-full bg-gray-700 flex items-center justify-center text-[10px] font-bold text-gray-400 shrink-0 mt-0.5">{(c.authorName[0] ?? "").toUpperCase()}</div>
                                    <div>
                                      <span className="text-xs font-medium text-gray-300">{c.authorName}</span>
                                      <p className="text-xs text-gray-400">{c.text}</p>
                                    </div>
                                  </div>
                                ))}
                                <div className="flex gap-2 mt-1">
                                  <input type="text" value={commentText[post.id] ?? ""} onChange={e => setCommentText(prev => ({ ...prev, [post.id]: e.target.value }))}
                                    placeholder={t('spaces.commentPlaceholder')} onKeyDown={e => e.key === "Enter" && handleAddComment(post.id)}
                                    className="flex-1 bg-gray-900/50 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
                                  <button onClick={() => handleAddComment(post.id)} className="p-1.5 text-blue-400 hover:bg-blue-600/20 rounded-lg transition-colors"><Send size={14} /></button>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </>
              );
            })()}

            {activeTab === "chats" && !spacePayMemberBlocked && (() => {
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const canManage = myRole === "founder" || myRole === "admin";
              // 1173b: Privacy-by-Design — Kanal-Filter ohne Founder/Admin-Bypass.
              // Wer keine Rolle in `readRoles` hat, sieht den Kanal nicht (auch
              // nicht der Gründer). Globale + `public`-Kanäle bleiben für alle.
              const channels = (selectedSpace.channels ?? []).filter(ch => canSeeChannel(myRole, ch));

              // ── Open Channel View (Gruppen-Chat) ──
              if (openChannel) {
                const canWrite = openChannel.writeRoles.includes(myRole);
                // 1175c: Sender-Keys-Status fuer das Schloss/Plaintext-Symbol
                // im Channel-Header. Reaktiv ueber `senderKeysVersion`.
                const e2eReady = !!identity && isChannelEncryptedReady(
                  openChannel.id,
                  identity.aregolandId,
                  selectedSpace.members.map(m => m.aregolandId),
                );
                void senderKeysVersion; // re-evaluiert bei Sender-Key-Aenderungen
                return (
                  <div className="flex flex-col -m-4 h-[calc(100vh-12rem)]">
                    {/* Channel header */}
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-800 shrink-0">
                      <button onClick={handleCloseChannel} className="p-1.5 text-gray-400 hover:text-white rounded-full hover:bg-white/10 transition-all">
                        <ArrowLeft size={18} />
                      </button>
                      <Hash size={16} className="text-gray-500" />
                      <div className="flex-1 min-w-0">
                        <h3 className="text-sm font-bold truncate flex items-center gap-1.5">
                          {openChannel.name}
                          {e2eReady ? (
                            <span title={t('spaces.channelEncrypted')} className="shrink-0">
                              <Lock size={12} className="text-emerald-400" aria-label={t('spaces.channelEncrypted')} />
                            </span>
                          ) : (
                            <span title={t('spaces.channelPlaintext')} className="shrink-0">
                              <Unlock size={12} className="text-amber-400" aria-label={t('spaces.channelPlaintext')} />
                            </span>
                          )}
                          {getActiveEncryptionMode(selectedSpace) === 'mls' && (
                            <span
                              title={t('spaces.channelMls', { defaultValue: 'Raum nutzt MLS-Verschlüsselung für sehr große Gruppen' })}
                              aria-label={t('spaces.channelMls', { defaultValue: 'Raum nutzt MLS-Verschlüsselung für sehr große Gruppen' })}
                              className="shrink-0 px-1.5 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 text-[9px] font-bold uppercase tracking-wider ring-1 ring-indigo-400/40"
                            >
                              MLS
                            </span>
                          )}
                        </h3>
                        {openChannel.isGlobal && (
                          <span className="text-[10px] text-yellow-400">{t('spaces.globalChatHint')}</span>
                        )}
                        {!e2eReady && (
                          <span className="text-[10px] text-amber-400">{t('spaces.channelPlaintextWarning')}</span>
                        )}
                      </div>
                      {/* Space Call Buttons */}
                      {callsAllowed && spaceCallState === "idle" && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => handleJoinSpaceCall("audio")}
                            className="p-2 text-gray-400 hover:text-green-400 rounded-full hover:bg-green-500/10 transition-all"
                            title={t("spaceCall.startCall")}
                          >
                            <Phone size={18} />
                          </button>
                          <button
                            onClick={() => handleJoinSpaceCall("video")}
                            className="p-2 text-gray-400 hover:text-blue-400 rounded-full hover:bg-blue-500/10 transition-all"
                            title={t("spaceCall.startCall")}
                          >
                            <Video size={18} />
                          </button>
                        </div>
                      )}
                      {spaceCallState === "active" && (
                        <button
                          onClick={handleLeaveSpaceCall}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 text-white text-xs font-medium rounded-full animate-pulse"
                        >
                          <Phone size={14} />
                          <span>{t("spaceCall.activeParticipants", { count: spaceCallParticipants.length + 1 })}</span>
                        </button>
                      )}
                      <button
                        onClick={() => setShowChannelRoles(v => !v)}
                        className={`p-2 rounded-full transition-all shrink-0 ${showChannelRoles ? "text-blue-400 bg-blue-500/10" : "text-gray-400 hover:text-blue-400 hover:bg-blue-500/10"}`}
                        title={t('spaces.channelRoleInfo')}
                      >
                        <Shield size={18} />
                      </button>
                    </div>

                    {/* Channel Role Transparency Panel */}
                    <AnimatePresence>
                      {showChannelRoles && selectedSpace && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden border-b border-gray-800 shrink-0"
                        >
                          <div className="px-4 py-3 bg-gray-800/30 space-y-2">
                            <div className="flex items-center gap-2 text-xs font-bold text-gray-400">
                              <Eye size={12} />
                              <span>{t('spaces.channelRoleTransparencyTitle')}</span>
                            </div>
                            {/* Read Roles */}
                            <div className="space-y-1">
                              <span className="text-[10px] font-medium text-gray-500 uppercase tracking-wider">{t('spaces.readAccess')}</span>
                              <div className="flex flex-wrap gap-1">
                                {openChannel.readRoles.map(r => {
                                  const customRole = selectedSpace.customRoles?.find(cr => cr.name === r);
                                  return (
                                    <span key={String(r)} className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-blue-500/15 text-blue-400" style={customRole?.color ? { backgroundColor: `${customRole.color}20`, color: customRole.color } : undefined}>
                                      {String(r)}
                                    </span>
                                  );
                                })}
                                {openChannel.readRoles.length === 0 && (
                                  <span className="text-[10px] text-gray-600 italic">{t('spaces.noRolesAssigned')}</span>
                                )}
                              </div>
                            </div>
                            {/* Write Roles */}
                            <div className="space-y-1">
                              <span className="text-[10px] font-medium text-gray-500 uppercase tracking-wider">{t('spaces.writeAccess')}</span>
                              <div className="flex flex-wrap gap-1">
                                {openChannel.writeRoles.map(r => {
                                  const customRole = selectedSpace.customRoles?.find(cr => cr.name === r);
                                  return (
                                    <span key={String(r)} className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-green-500/15 text-green-400" style={customRole?.color ? { backgroundColor: `${customRole.color}20`, color: customRole.color } : undefined}>
                                      {String(r)}
                                    </span>
                                  );
                                })}
                                {openChannel.writeRoles.length === 0 && (
                                  <span className="text-[10px] text-gray-600 italic">{t('spaces.noRolesAssigned')}</span>
                                )}
                              </div>
                            </div>
                            {/* Excluded members count */}
                            {(openChannel.excludedMemberIds?.length ?? 0) > 0 && (
                              <div className="text-[10px] text-gray-500 flex items-center gap-1.5 pt-1 border-t border-gray-700/50">
                                <EyeOff size={10} />
                                <span>{t('spaces.excludedMembersCount', { count: openChannel.excludedMemberIds!.length })}</span>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {/* Messages */}
                    <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
                      {chatMessages.length === 0 && (
                        <div className="text-center py-10 text-gray-600">
                          <MessageCircle size={28} className="mx-auto mb-2 opacity-50" />
                          <p className="text-xs">{t('spaces.noMessagesYet')}</p>
                        </div>
                      )}
                      {chatMessages.map(msg => {
                        const isMe = msg.authorId === identity?.aregolandId;
                        const msgType = msg.type ?? "text";
                        // Render @mentions as bold blue + 1172a Custom-Emoji
                        // Shortcodes `:logo:` → Inline-Bild aus customEmojis.
                        // Unbekannte Shortcodes bleiben als Roh-Text stehen.
                        const renderText = (text: string) => {
                          if (!text) return null;
                          const out: React.ReactNode[] = [];
                          const mentionParts = text.split(/(@\S+)/g);
                          mentionParts.forEach((part, mIdx) => {
                            if (part.startsWith("@")) {
                              out.push(<span key={`m${mIdx}`} className="font-bold text-blue-300">{part}</span>);
                              return;
                            }
                            let lastIdx = 0;
                            const re = new RegExp(EMOJI_RENDER_PATTERN.source, "g");
                            let match: RegExpExecArray | null;
                            while ((match = re.exec(part)) !== null) {
                              const sc = match[1];
                              const emoji = customEmojis.find(e => e.shortcode === sc);
                              if (!emoji) continue;
                              if (match.index > lastIdx) {
                                out.push(<span key={`t${mIdx}-${lastIdx}`}>{part.slice(lastIdx, match.index)}</span>);
                              }
                              out.push(
                                <img
                                  key={`e${mIdx}-${match.index}`}
                                  src={emoji.imageData}
                                  alt={`:${sc}:`}
                                  title={`:${sc}:`}
                                  className="inline-block h-5 w-5 align-text-bottom object-contain"
                                />
                              );
                              lastIdx = match.index + match[0].length;
                            }
                            if (lastIdx < part.length) {
                              out.push(<span key={`t${mIdx}-end`}>{part.slice(lastIdx)}</span>);
                            }
                          });
                          return out;
                        };
                        const isHighlighted = spaceChatHighlightId === msg.id;

                        // 1160b: Container-Diskussions-Pille — Nachrichten aus
                        // einem Mini-Chat (relatedTaskId gesetzt) erscheinen im
                        // Raum-Chat-Verlauf nicht als reguläre Bubble, sondern
                        // als zentrierte Pille. Klick springt in den Alltag-Tab
                        // und hebt den Kommentar dort hervor (gleiches Muster
                        // wie die 1:1-Hauptchat-Pille aus 1155d).
                        if (msg.relatedTaskId) {
                          const authorMember = selectedSpace.members.find(mm => mm.aregolandId === msg.authorId);
                          const authorLabel = isMe
                            ? t('day.miniChatYou')
                            : authorMember
                              ? memberDisplayName(authorMember, selectedSpace)
                              : msg.authorName;
                          const verb = t('day.taskDiscussionVerb', { title: msg.relatedTaskTitle ?? t('day.miniChatFallbackTitle') });
                          const preview = msg.text.length > 80 ? msg.text.slice(0, 80) + '…' : msg.text;
                          const clickable = !!onOpenTaskDiscussion;
                          return (
                            <div
                              key={msg.id}
                              data-space-chat-msg={msg.id}
                              className={`flex justify-center transition-all ${isHighlighted ? 'ring-2 ring-yellow-400 rounded-2xl' : ''}`}
                            >
                              <button
                                type="button"
                                disabled={!clickable}
                                onClick={() => onOpenTaskDiscussion?.(msg.relatedTaskId!, msg.id)}
                                className={`max-w-[85%] flex items-start gap-2 px-3 py-2 rounded-xl border text-left transition-colors ${
                                  isMe
                                    ? 'bg-blue-900/40 border-blue-700/60 hover:bg-blue-900/60'
                                    : 'bg-gray-800/70 border-gray-700 hover:bg-gray-800'
                                } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                              >
                                <span className="text-base shrink-0 mt-0.5" aria-hidden="true">📋</span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[12px] text-gray-300">
                                    <span className="font-semibold">{authorLabel}</span>
                                    <span className="mx-1 text-gray-500">·</span>
                                    <span>{verb}</span>
                                  </span>
                                  <span className="block text-[13px] text-gray-100 mt-0.5 line-clamp-2">
                                    {preview}
                                  </span>
                                  <span className="block text-[10px] text-gray-500 mt-0.5">
                                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                  </span>
                                </span>
                              </button>
                            </div>
                          );
                        }

                        const canReportMsg = !isMe && openChannel != null;
                        const openReportForMsg = () => {
                          if (!canReportMsg || !openChannel) return;
                          openReportMessage(msg, openChannel.id);
                        };
                        return (
                          <div
                            key={msg.id}
                            data-space-chat-msg={msg.id}
                            onContextMenu={canReportMsg ? (e) => { e.preventDefault(); openReportForMsg(); } : undefined}
                            className={`group flex ${isMe ? "justify-end" : "justify-start"} transition-all ${isHighlighted ? 'ring-2 ring-yellow-400 rounded-2xl' : ''}`}
                          >
                            <div className={`max-w-[75%] ${isMe ? "order-2" : ""} relative`}>
                              {!isMe && (
                                <span className="text-[10px] text-gray-500 font-medium ml-1 mb-0.5 block">{(() => { const m = selectedSpace.members.find(mm => mm.aregolandId === msg.authorId); return m ? memberDisplayName(m, selectedSpace) : msg.authorName; })()}</span>
                              )}
                              {canReportMsg && (
                                <button
                                  type="button"
                                  onClick={openReportForMsg}
                                  aria-label={t('spaces.reportMessage')}
                                  title={t('spaces.reportMessage')}
                                  className="absolute -top-1 -right-1 z-10 w-6 h-6 rounded-full bg-gray-900/80 border border-gray-700 text-gray-300 hover:text-red-400 hover:border-red-500/50 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity flex items-center justify-center"
                                >
                                  <Flag size={11} />
                                </button>
                              )}
                              <div className={`rounded-2xl overflow-hidden ${
                                isMe ? "bg-blue-600 text-white rounded-br-md" : "bg-gray-800 text-gray-200 rounded-bl-md"
                              }`}>
                                {/* Text */}
                                {msgType === "text" && (
                                  <div className="px-3 py-2 text-sm leading-relaxed">{renderText(msg.text)}</div>
                                )}
                                {/* Image */}
                                {msgType === "image" && msg.fileData && (
                                  <div>
                                    <img src={msg.fileData} alt={msg.fileName ?? "Bild"} className="max-w-full rounded-t-2xl cursor-pointer" onClick={() => window.open(msg.fileData, "_blank")} />
                                    {msg.text && <div className="px-3 py-1.5 text-sm">{renderText(msg.text)}</div>}
                                  </div>
                                )}
                                {/* Audio */}
                                {msgType === "audio" && msg.fileData && (
                                  <div className="px-3 py-2 flex items-center gap-2">
                                    <button onClick={() => toggleAudioPlayback(msg.id, msg.fileData!)}
                                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${isMe ? "bg-white/20 hover:bg-white/30" : "bg-gray-700 hover:bg-gray-600"} transition-colors`}>
                                      {playingAudio === msg.id ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
                                    </button>
                                    <div className="flex-1">
                                      <div className={`h-1 rounded-full ${isMe ? "bg-white/30" : "bg-gray-600"}`}>
                                        <div className={`h-1 rounded-full w-0 ${isMe ? "bg-white/70" : "bg-blue-400"}`} />
                                      </div>
                                    </div>
                                    <Mic size={12} className="opacity-50 shrink-0" />
                                  </div>
                                )}
                                {/* File */}
                                {msgType === "file" && msg.fileData && (
                                  <a href={msg.fileData} download={msg.fileName} className="px-3 py-2 flex items-center gap-2 hover:opacity-80 transition-opacity">
                                    <FileText size={18} className="shrink-0 opacity-70" />
                                    <span className="text-sm truncate flex-1">{msg.fileName ?? "Datei"}</span>
                                    <Download size={14} className="shrink-0 opacity-50" />
                                  </a>
                                )}
                              </div>
                              <span className={`text-[10px] text-gray-600 mt-0.5 flex items-center gap-1 ${isMe ? "justify-end mr-1" : "ml-1"}`}>
                                <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                                {isUnsignedMessage(msg) && (
                                  <span
                                    title={t('spaces.unsignedMessageHint')}
                                    aria-label={t('spaces.unsignedMessage')}
                                    className="inline-flex items-center gap-0.5 text-gray-500"
                                  >
                                    <ShieldOff size={10} />
                                    <span className="italic">{t('spaces.unsignedMessage')}</span>
                                  </span>
                                )}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                      <div ref={chatEndRef} />
                    </div>

                    {/* Input */}
                    {canWrite ? (
                      <div className="border-t border-gray-800 shrink-0">
                        {/* @Mentions popup */}
                        {showMentions && selectedSpace && (
                          <div className="px-4 py-2 border-b border-gray-800 max-h-32 overflow-y-auto">
                            {selectedSpace.members
                              .filter(m => m.displayName.toLowerCase().includes(mentionFilter))
                              .slice(0, 6)
                              .map(m => (
                                <button key={m.aregolandId} onClick={() => insertMention(m)}
                                  className="w-full flex items-center gap-2 p-1.5 rounded-lg hover:bg-gray-800 transition-colors text-left">
                                  <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-[10px] font-bold text-white shrink-0">
                                    {(m.displayName[0] ?? "").toUpperCase()}
                                  </div>
                                  <span className="text-xs font-medium text-gray-300">{m.displayName}</span>
                                  <span className={`text-[9px] ml-auto ${ROLE_COLORS[m.role]?.text ?? "text-gray-500"}`}>{t(`spaces.role_${m.role}`)}</span>
                                </button>
                              ))}
                            {selectedSpace.members.filter(m => m.displayName.toLowerCase().includes(mentionFilter)).length === 0 && (
                              <p className="text-[10px] text-gray-600 text-center py-1">{t('spaces.noMentionResults')}</p>
                            )}
                          </div>
                        )}
                        {/* Large file warning */}
                        {showLargeFileWarning && (
                          <div className="px-4 py-3 bg-yellow-500/10 border-b border-yellow-500/20 space-y-2">
                            <p className="text-xs text-yellow-300">{t('spaces.largeFileWarning', { name: showLargeFileWarning.name, size: (showLargeFileWarning.size / (1024 * 1024)).toFixed(0) })}</p>
                            <div className="flex gap-2">
                              <button onClick={confirmLargeFile} className="flex-1 py-1.5 bg-yellow-500/20 text-yellow-300 text-xs font-medium rounded-lg hover:bg-yellow-500/30 transition-colors">{t('spaces.sendAnyway')}</button>
                              <button onClick={() => setShowLargeFileWarning(null)} className="flex-1 py-1.5 bg-gray-800 text-gray-400 text-xs font-medium rounded-lg hover:bg-gray-700 transition-colors">{t('common.cancel')}</button>
                            </div>
                          </div>
                        )}
                        {/* Upload progress */}
                        {uploadProgress && (
                          <div className="px-4 py-2 border-b border-gray-700/50">
                            <div className="flex items-center gap-2 mb-1">
                              <Paperclip size={12} className="text-blue-400 shrink-0" />
                              <span className="text-[11px] text-gray-400 truncate flex-1">{uploadProgress.fileName}</span>
                              <span className="text-[11px] text-blue-400 font-medium shrink-0">{uploadProgress.percent}%</span>
                            </div>
                            <div className="h-1 bg-gray-800 rounded-full overflow-hidden">
                              <div className="h-1 bg-blue-500 rounded-full transition-all duration-150" style={{ width: `${uploadProgress.percent}%` }} />
                            </div>
                          </div>
                        )}
                        {/* Recording indicator */}
                        {isRecording && (
                          <div className="px-4 py-2 flex items-center gap-2 bg-red-500/10 border-b border-red-500/20">
                            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                            <span className="text-xs text-red-400 font-medium flex-1">{t('spaces.recording')}</span>
                            <button onClick={stopRecording} className="p-1.5 bg-red-500/20 rounded-lg text-red-400 hover:bg-red-500/30 transition-colors">
                              <Square size={14} />
                            </button>
                          </div>
                        )}
                        {/* Aufgabe 1172a: Emoji-Picker oberhalb der Eingabe.
                            „Raum-Emojis"-Sektion mit Klick → Shortcode in
                            Eingabefeld. Leerer Zustand zeigt Hinweis-Text. */}
                        {showEmojiPicker && (
                          <div className="px-4 py-2 border-b border-gray-800 max-h-40 overflow-y-auto">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">{t('spaces.customEmoji_pickerHeader')}</span>
                              <button onClick={() => setShowEmojiPicker(false)} className="text-gray-600 hover:text-gray-300">
                                <X size={12} />
                              </button>
                            </div>
                            {customEmojis.length === 0 ? (
                              <p className="text-[10px] text-gray-600 text-center py-2">{t('spaces.customEmoji_pickerEmpty')}</p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {customEmojis.map(em => (
                                  <button
                                    key={em.id}
                                    type="button"
                                    onClick={() => {
                                      const insert = `:${em.shortcode}:`;
                                      const sep = chatInput && !chatInput.endsWith(" ") ? " " : "";
                                      setChatInput(chatInput + sep + insert + " ");
                                      setShowEmojiPicker(false);
                                    }}
                                    title={`:${em.shortcode}:`}
                                    className="w-9 h-9 rounded-lg bg-gray-800 hover:bg-gray-700 flex items-center justify-center transition-colors p-1"
                                  >
                                    <img src={em.imageData} alt={em.shortcode} className="w-full h-full object-contain" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        {/* Input bar */}
                        {!isRecording && (
                          <div className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <input type="file" ref={fileInputRef} onChange={handleFileSelect} className="hidden" />
                              <button onClick={() => fileInputRef.current?.click()} className="p-2 text-gray-500 hover:text-gray-300 hover:bg-white/5 rounded-lg transition-all">
                                <Paperclip size={18} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowEmojiPicker(p => !p)}
                                className={`p-2 hover:bg-white/5 rounded-lg transition-all ${showEmojiPicker ? "text-blue-400" : "text-gray-500 hover:text-gray-300"}`}
                                aria-label={t('spaces.customEmoji_pickerHeader')}
                              >
                                <Smile size={18} />
                              </button>
                              <input
                                type="text"
                                value={chatInput}
                                onChange={e => handleChatInputChange(e.target.value)}
                                onKeyDown={e => { if (e.key === "Enter" && !showMentions) handleSendMessage(); if (e.key === "Escape") { setShowMentions(false); setShowEmojiPicker(false); } }}
                                placeholder={t('spaces.chatInputPlaceholder')}
                                className="flex-1 bg-gray-800/50 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                              />
                              {chatInput.trim() ? (
                                <button onClick={handleSendMessage} className="p-2.5 bg-blue-600 hover:bg-blue-500 rounded-xl text-white transition-all">
                                  <Send size={18} />
                                </button>
                              ) : (
                                <button
                                  onPointerDown={startRecording}
                                  onPointerUp={stopRecording}
                                  onPointerLeave={() => { if (isRecording) stopRecording(); }}
                                  className="p-2.5 text-gray-400 hover:text-white hover:bg-white/5 rounded-xl transition-all"
                                >
                                  <Mic size={18} />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="px-4 py-3 border-t border-gray-800 shrink-0">
                        <div className="flex items-center gap-2 text-gray-500 text-xs justify-center">
                          <Lock size={14} />
                          <span>{t('spaces.readOnlyChat')}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              }

              // ── Open Room View ──
              if (openRoom) {
                // 1173b: `isRoomCreator` steuert nur noch UI-Aktionen
                // (Self-Exclude, Re-Include). Der frühere Sicht-Bypass
                // („Creator sieht alle Raum-Kanäle automatisch") ist raus —
                // jetzt strikt über `canSeeChannel` (readRoles + isGlobal/public).
                const isRoomCreator = openRoom.creatorId === identity?.aregolandId || openRoom.moderatorId === identity?.aregolandId;
                const myAregolandId = identity?.aregolandId ?? '';
                const roomChannels = (openRoom.channels ?? []).filter(ch => {
                  if (ch.excludedMemberIds?.includes(myAregolandId)) return false;
                  return canSeeChannel(myRole, ch);
                });
                // 1195c: Drill-down — direkte Kind-Räume des aktuellen Raums.
                // 1195d: Privacy-Maske wird über alle Eltern-Räume geschnitten
                // (canAccessRoom). Creator/Moderator des Raums sehen ihren
                // Raum immer, unabhängig von der Maske.
                const allRooms = selectedSpace.rooms ?? [];
                const visibleChildRooms = getRoomChildren(allRooms, openRoom.id).filter(sr =>
                  canAccessRoom(allRooms, sr, myAregolandId)
                );
                // 1195c: Breadcrumb-Pfad vom Haus zum aktuellen Raum. `getRoomAncestors`
                // liefert direkter-Elter-zuerst, also umdrehen für Haus-zuerst-Anzeige.
                const ancestors = getRoomAncestors(allRooms, openRoom.id).slice().reverse();
                return (
                  <div className="space-y-3 -mt-1">
                    {/* 1195c: Breadcrumb-Navigation */}
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-gray-500 px-1">
                      <button onClick={() => setOpenRoom(null)} className="hover:text-purple-400 transition-colors font-medium">
                        {selectedSpace.name}
                      </button>
                      {ancestors.map(a => (
                        <span key={a.id} className="flex items-center gap-1.5">
                          <ChevronRight size={11} className="text-gray-700 shrink-0" />
                          <button onClick={() => setOpenRoom(a)} className="hover:text-purple-400 transition-colors">{a.name}</button>
                        </span>
                      ))}
                      <ChevronRight size={11} className="text-gray-700 shrink-0" />
                      <span className="text-gray-300 font-medium">{openRoom.name}</span>
                    </div>
                    <div className="flex items-center gap-3 mb-2">
                      <button onClick={() => {
                        // 1195c: Zurück eine Ebene — falls Eltern-Raum existiert,
                        // dorthin springen; sonst zurück zur Wurzel.
                        const parent = openRoom.parentRoomId ? findRoomById(allRooms, openRoom.parentRoomId) : null;
                        setOpenRoom(parent);
                      }} className="p-1.5 text-gray-400 hover:text-white rounded-full hover:bg-white/10 transition-all">
                        <ArrowLeft size={18} />
                      </button>
                      <Layers size={16} className="text-purple-400" />
                      <h3 className="text-sm font-bold">{openRoom.name}</h3>
                      <span className="text-xs text-gray-500 ml-auto">{getRoomEffectiveMembers(allRooms, openRoom.id, selectedSpace.members).length} {t('spaces.members')}</span>
                    </div>
                    {/* 1222d: Sub-Tab-Umschalter „Chats" / „Dateien" — die
                       Haus-Wolke lebt parallel zu den Kanälen, beides im
                       Kontext des geöffneten Raums. */}
                    <div role="tablist" aria-label={t('spaces.roomSubTabAria')} className="flex items-center gap-1 mb-1 -mt-1">
                      <button
                        role="tab"
                        aria-selected={roomSubTab === "chats"}
                        onClick={() => setRoomSubTab("chats")}
                        className={`px-3 py-1.5 text-xs rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[36px] ${roomSubTab === "chats" ? 'bg-purple-500/15 text-purple-300 border border-purple-500/30' : 'text-gray-400 hover:text-white border border-transparent'}`}
                      >
                        {t('spaces.roomSubTabChats')}
                      </button>
                      <button
                        role="tab"
                        aria-selected={roomSubTab === "files"}
                        onClick={() => setRoomSubTab("files")}
                        className={`px-3 py-1.5 text-xs rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[36px] ${roomSubTab === "files" ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30' : 'text-gray-400 hover:text-white border border-transparent'}`}
                      >
                        {t('spaces.roomSubTabFiles')}
                      </button>
                    </div>
                    {roomSubTab === "files" && identity && (() => {
                      // 1222d: Haus-Wolke. Berechtigungen aus der Rollen-Matrix
                      // (Card 6.3). Phase-1-Mapping:
                      //   * founder/admin → lesen + schreiben + alle löschen
                      //   * andere Rollen (member, custom)  → lesen + schreiben
                      //     (eigene Datei löschen via canDeleteEntry)
                      //   * guest → nur lesen
                      const cloudCanRead = myRole !== "guest";
                      const cloudCanWrite = myRole !== "guest";
                      const cloudCanDelete = myRole === "founder" || myRole === "admin";
                      return (
                        <SpaceCloudTab
                          spaceId={selectedSpace.id}
                          spaceName={selectedSpace.name}
                          actorAregolandId={identity.aregolandId}
                          signingKey={getSigningKey(identity)}
                          canRead={cloudCanRead}
                          canWrite={cloudCanWrite}
                          canDelete={cloudCanDelete}
                          spaceMembers={(selectedSpace.members ?? []).map((m) => ({
                            aregolandId: m.aregolandId,
                            displayName: m.displayName,
                            role: m.role,
                          }))}
                        />
                      );
                    })()}
                    {roomSubTab === "chats" && roomChannels.length === 0 && !canManage && (
                      <div className="text-center py-8 text-gray-600">
                        <Lock size={24} className="mx-auto mb-2 opacity-50" />
                        <p className="text-xs">{t('spaces.noSubroomAccess')}</p>
                      </div>
                    )}
                    {roomSubTab === "chats" && roomChannels.map(ch => (
                      <div key={ch.id} className="flex items-center gap-2">
                        <button
                          onClick={() => handleOpenChannel(ch)}
                          className="flex-1 flex items-center gap-3 p-3 bg-gray-800/50 rounded-xl border border-gray-700/50 hover:border-gray-600 transition-all text-left"
                        >
                          <Hash size={16} className="text-gray-500 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium truncate">{ch.name}</div>
                            {ch.lastMessage ? (
                              <div className="text-xs text-gray-500 truncate mt-0.5">{ch.lastMessage}</div>
                            ) : (
                              <div className="flex flex-wrap gap-1 mt-0.5">
                                {ch.readRoles.filter(r => r !== "founder" && r !== "admin").map(r => {
                                  const canWrite = ch.writeRoles.includes(r);
                                  const customRole = selectedSpace?.customRoles?.find(cr => cr.name === r);
                                  return (
                                    <span key={String(r)} className={`px-1.5 py-0.5 rounded text-[9px] font-medium ${canWrite ? "bg-green-500/10 text-green-500" : "bg-blue-500/10 text-blue-400"}`} style={customRole?.color ? { backgroundColor: `${customRole.color}15`, color: customRole.color } : undefined}>
                                      {String(r)} · {canWrite ? t('spaces.writeShort') : t('spaces.readShort')}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </button>
                        {isRoomCreator && (
                          <button
                            onClick={() => {
                              const excluded = ch.excludedMemberIds ?? [];
                              const isExcluded = excluded.includes(myAregolandId);
                              const updatedChannels = (openRoom.channels ?? []).map(c =>
                                c.id !== ch.id ? c : { ...c, excludedMemberIds: isExcluded ? excluded.filter(id => id !== myAregolandId) : [...excluded, myAregolandId] }
                              );
                              const updatedRooms = (selectedSpace.rooms ?? []).map(sr =>
                                sr.id !== openRoom.id ? sr : { ...sr, channels: updatedChannels }
                              );
                              const updated = { ...selectedSpace, rooms: updatedRooms };
                              updateSpace(updated);
                              setOpenRoom({ ...openRoom, channels: updatedChannels });
                            }} className="p-2 text-gray-500 hover:text-orange-400 rounded-lg hover:bg-orange-500/10 transition-all shrink-0"
                            title={t('spaces.selfExcludeChannel')}
                          >
                            <EyeOff size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                    {/* Excluded channels — moderator can re-include */}
                    {roomSubTab === "chats" && isRoomCreator && (() => {
                      const excludedChannels = (openRoom.channels ?? []).filter(ch => ch.excludedMemberIds?.includes(myAregolandId));
                      return excludedChannels.length > 0 && (
                        <div className="mt-3 space-y-2">
                          <h4 className="text-[10px] font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1.5 px-1">
                            <EyeOff size={10} /> {t('spaces.excludedChannels')}
                          </h4>
                          {excludedChannels.map(ch => (
                            <div key={ch.id} className="flex items-center gap-2">
                              <div className="flex-1 flex items-center gap-3 p-3 bg-gray-800/30 rounded-xl border border-gray-700/30 opacity-50 text-left">
                                <Hash size={16} className="text-gray-600 shrink-0" />
                                <div className="text-sm font-medium truncate text-gray-500">{ch.name}</div>
                              </div>
                              <button
                                onClick={() => {
                                  const updatedChannels = (openRoom.channels ?? []).map(c =>
                                    c.id !== ch.id ? c : { ...c, excludedMemberIds: (c.excludedMemberIds ?? []).filter(id => id !== myAregolandId) }
                                  );
                                  const updatedRooms = (selectedSpace.rooms ?? []).map(sr =>
                                    sr.id !== openRoom.id ? sr : { ...sr, channels: updatedChannels }
                                  );
                                  const updated = { ...selectedSpace, rooms: updatedRooms };
                                  updateSpace(updated);
                                  setOpenRoom({ ...openRoom, channels: updatedChannels });
                                }}
                                className="p-2 text-gray-500 hover:text-green-400 rounded-lg hover:bg-green-500/10 transition-all shrink-0"
                                title={t('spaces.reIncludeChannel')}
                              >
                                <Eye size={14} />
                              </button>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                    {/* 1195c: Verschachtelte Kind-Räume + Add-Button */}
                    {visibleChildRooms.length > 0 && (
                      <div className="mt-4 space-y-2">
                        <h4 className="text-[10px] font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1.5 px-1">
                          <Layers size={10} /> {t('spaces.subrooms')}
                        </h4>
                        {visibleChildRooms.map(sr => (
                          <button
                            key={sr.id}
                            onClick={() => setOpenRoom(sr)}
                            className="w-full flex items-center gap-3 p-3 bg-gray-800/50 rounded-xl border border-purple-500/20 hover:border-purple-500/40 transition-all text-left"
                          >
                            <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
                              <Layers size={18} />
                            </div>
                            <div className="flex-1 min-w-0">
                              <span className="text-sm font-medium truncate block">{sr.name}</span>
                              <span className="text-xs text-gray-500">{getRoomEffectiveMembers(allRooms, sr.id, selectedSpace.members).length} {t('spaces.members')}</span>
                            </div>
                            <ChevronRight size={16} className="text-gray-600 shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                    {canManage && (
                      <button
                        onClick={() => {
                          setRoomName("");
                          setRoomMemberIds(new Set());
                          setPendingParentRoomId(openRoom.id);
                          setShowCreateRoom(true);
                        }}
                        className="w-full py-3 mt-2 rounded-2xl border border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 text-sm font-bold transition-colors flex items-center justify-center gap-2"
                      >
                        <Plus size={14} /> {t('spaces.createRoomInParent', { parent: openRoom.name })}
                      </button>
                    )}
                    {/* 1196e: Sichtbarkeits-Picker für das Organigramm.
                       Sichtbar für Raum-Manager (creator/moderator) oder Haus-Founder/Admin.
                       Schreibt Room.orgVisibility — der Tree-Filter aus 1196b/1196c
                       (buildOrgTree) übernimmt die Auswertung live. */}
                    {(canManage || isRoomCreator) && (() => {
                      // 1210: Legacy-Wert 'all' defensiv auf 'house_members' mappen, damit der Picker auch bei Alt-Räumen einen gültigen Selected-State zeigt.
                      const currentVisibility: OrgVisibility = effectiveOrgVisibility(openRoom.orgVisibility);
                      const options: { id: OrgVisibility; icon: React.ReactNode }[] = [
                        { id: 'house_members', icon: <Home size={14} /> },
                        { id: 'room_members', icon: <Users size={14} /> },
                        { id: 'none', icon: <EyeOff size={14} /> },
                      ];
                      const persistVisibility = (next: OrgVisibility) => {
                        if (next === currentVisibility) return;
                        const updatedRoom = { ...openRoom, orgVisibility: next };
                        const updatedRooms = (selectedSpace.rooms ?? []).map(sr =>
                          sr.id !== openRoom.id ? sr : updatedRoom
                        );
                        const updated = { ...selectedSpace, rooms: updatedRooms };
                        updateSpace(updated);
                        setOpenRoom(updatedRoom);
                      };
                      return (
                        <div className="mt-4 p-3 rounded-2xl border border-gray-700/50 bg-gray-900/40 space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Network size={14} className="text-indigo-400 shrink-0" />
                            <span className="text-xs font-bold text-gray-200">{t('spaces.organigram.settingsTitle')}</span>
                          </div>
                          <p className="text-[11px] text-gray-500 leading-relaxed">{t('spaces.organigram.settingsHint')}</p>
                          <div className="space-y-1.5">
                            {options.map(opt => {
                              const selected = currentVisibility === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  onClick={() => persistVisibility(opt.id)}
                                  className={`w-full flex items-start gap-2.5 p-2.5 rounded-xl border transition-all text-left ${
                                    selected
                                      ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-300'
                                      : 'border-gray-700/50 bg-gray-800/50 text-gray-300 hover:border-gray-600'
                                  }`}
                                  title={t(`spaces.organigram.visibilityDesc_${opt.id}`)}
                                >
                                  <span className={`mt-0.5 shrink-0 ${selected ? 'text-indigo-400' : 'text-gray-500'}`}>{opt.icon}</span>
                                  <span className="flex-1 min-w-0">
                                    <span className="block text-xs font-semibold">{t(`spaces.organigram.visibility_${opt.id}`)}</span>
                                    <span className={`block text-[10px] mt-0.5 leading-snug ${selected ? 'text-indigo-300/80' : 'text-gray-500'}`}>{t(`spaces.organigram.visibilityDesc_${opt.id}`)}</span>
                                  </span>
                                  {selected && <Check size={14} className="text-indigo-400 shrink-0 mt-0.5" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                    {canManage && (
                      <button onClick={() => handleDeleteRoom(openRoom.id)} className="w-full flex items-center justify-center gap-2 p-2 text-red-400 text-xs hover:bg-red-500/10 rounded-xl transition-colors mt-2">
                        <Trash2 size={14} /> {t('spaces.deleteSubroom')}
                      </button>
                    )}
                  </div>
                );
              }

              // ── Channel List View ──
              return (
                <>
                  {/* Channel list */}
                  {channels.length === 0 && (
                    <div className="text-center py-12 text-gray-600">
                      <Hash size={32} className="mx-auto mb-2 opacity-50" />
                      <p className="text-sm">{t('spaces.noChatsYet')}</p>
                    </div>
                  )}

                  {channels.map(ch => (
                    <button
                      key={ch.id}
                      onClick={() => handleOpenChannel(ch)}
                      className="w-full flex items-center gap-3 p-3 bg-gray-800/50 rounded-xl border border-gray-700/50 hover:border-gray-600 transition-all text-left"
                    >
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${ch.isGlobal ? "bg-yellow-500/15 text-yellow-400" : "bg-blue-500/15 text-blue-400"}`}>
                        {ch.isGlobal ? <Megaphone size={18} /> : <Hash size={18} />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium truncate">{ch.name}</span>
                          {ch.isGlobal && <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-yellow-500/20 text-yellow-400 font-bold shrink-0">GLOBAL</span>}
                        </div>
                        {ch.lastMessage ? (
                          <div className="text-xs text-gray-500 truncate mt-0.5">{ch.lastMessage}</div>
                        ) : (
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {ch.readRoles.filter(r => r !== "founder" && r !== "admin").map(r => {
                              const canWrite = ch.writeRoles.includes(r);
                              const customRole = selectedSpace?.customRoles?.find(cr => cr.name === r);
                              return (
                                <span key={String(r)} className={`px-1.5 py-0.5 rounded text-[9px] font-medium ${canWrite ? "bg-green-500/10 text-green-500" : "bg-blue-500/10 text-blue-400"}`} style={customRole?.color ? { backgroundColor: `${customRole.color}15`, color: customRole.color } : undefined}>
                                  {String(r)} · {canWrite ? t('spaces.writeShort') : t('spaces.readShort')}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      {ch.lastMessageTime && (
                        <span className="text-[10px] text-gray-600 shrink-0">
                          {new Date(ch.lastMessageTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      )}
                      {ch.unreadCount > 0 && (
                        <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {ch.unreadCount > 9 ? "9+" : ch.unreadCount}
                        </span>
                      )}
                    </button>
                  ))}

                  {/* Unterräume — 1195c: nur Wurzel-Räume (parentRoomId == null);
                     verschachtelte Räume sind über Drill-down im openRoom-View
                     erreichbar. „+ Raum"-Button ist der einzige Wurzel-Eintritt
                     zur zentralen CreateRoomSheet. */}
                  {(() => {
                    const myAregolandId = identity?.aregolandId ?? '';
                    const allRooms = selectedSpace.rooms ?? [];
                    // 1195d: Privacy-Maske + Creator/Moderator-Bypass über
                    // canAccessRoom. Auf der Wurzel-Ebene gibt es keine
                    // Eltern-Maske, deshalb ist die Schnittmenge identisch
                    // mit `memberIds` selbst — der Helper hält den Aufrufer
                    // aber konsistent mit der Drill-down-Sicht.
                    const visibleRootRooms = getRoomChildren(allRooms, null).filter(sr =>
                      canAccessRoom(allRooms, sr, myAregolandId)
                    );
                    const showSection = visibleRootRooms.length > 0 || canManage;
                    return showSection && (
                      <div className="mt-4 space-y-2">
                        <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1.5 px-1">
                          <Layers size={12} /> {t('spaces.subrooms')}
                        </h3>
                        {visibleRootRooms.map(sr => (
                          <button
                            key={sr.id}
                            onClick={() => setOpenRoom(sr)}
                            className="w-full flex items-center gap-3 p-3 bg-gray-800/50 rounded-xl border border-purple-500/20 hover:border-purple-500/40 transition-all text-left"
                          >
                            <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
                              <Layers size={18} />
                            </div>
                            <div className="flex-1 min-w-0">
                              <span className="text-sm font-medium truncate block">{sr.name}</span>
                              <span className="text-xs text-gray-500">{getRoomEffectiveMembers(allRooms, sr.id, selectedSpace.members).length} {t('spaces.members')}</span>
                            </div>
                            <ChevronRight size={16} className="text-gray-600 shrink-0" />
                          </button>
                        ))}
                        {canManage && (
                          <button
                            onClick={() => {
                              setRoomName("");
                              setRoomMemberIds(new Set());
                              setPendingParentRoomId(null);
                              setShowCreateRoom(true);
                            }}
                            className="w-full py-3 rounded-2xl border border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 text-sm font-bold transition-colors flex items-center justify-center gap-2"
                          >
                            <Plus size={14} /> {t('spaces.createRoomInHouse')}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </>
              );
            })()}

            {/* ── TASKS TAB (1158b) ── */}
            {activeTab === "tasks" && !spacePayMemberBlocked && (() => {
              if (!identity) return null;
              const canCreate = createAllowed(selectedSpace.id, identity.aregolandId);
              // Aufgabe 1177: `members` trägt jetzt auch die Rolle, damit der
              // Vorlagen-Editor (1177) Default-Assignee-Rolle anzeigen und
              // beim Anwenden Mitglieder per Rolle vorauswählen kann.
              const taskMembers = selectedSpace.members.map(m => ({
                aregolandId: m.aregolandId,
                displayName: memberDisplayName(m, selectedSpace),
                role: m.role,
              }));
              const customRoleNames = (selectedSpace.customRoles ?? []).map(cr => cr.name);
              // 1171a: Vorraum-Sicht — Gäste sehen nur public Tasks.
              const myRoleForTasks = selectedSpace.members.find(m => m.aregolandId === identity.aregolandId)?.role ?? "guest";
              return (
                <RoomTaskManagerSection
                  spaceId={selectedSpace.id}
                  myAregolandId={identity.aregolandId}
                  members={taskMembers}
                  customRoleNames={customRoleNames}
                  canCreate={canCreate}
                  viewerRole={myRoleForTasks}
                />
              );
            })()}

            {/* ── EVENTS TAB (1159b) ── */}
            {activeTab === "events" && !spacePayMemberBlocked && (() => {
              if (!identity) return null;
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity.aregolandId)?.role ?? "guest";
              const myCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
              const canCreateEvents = myRole === "founder" || myRole === "admin" || !!myCustomRole?.permissions.createEvents;
              // 1171a: Vorraum-Filter — Gäste sehen nur `public: true` Events.
              const eventPosts = (selectedSpace.posts ?? []).filter(p =>
                p.badge === "event" && p.eventDate && canSeeContent(myRole, p)
              );
              return (
                <SpaceEventManagerSection
                  events={eventPosts}
                  canCreate={canCreateEvents}
                  onAddEvent={(input) => handleAddSpaceEvent(input, myRole)}
                  onUpdateEvent={handleUpdateSpaceEvent}
                  onDeleteEvent={handleDeletePost}
                />
              );
            })()}

            {activeTab === "members" && !spacePayMemberBlocked && (() => {
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
              const canManage = myRole === "founder" || myRole === "admin";

              // Mitglieder mit joinedAt Fallback
              const membersWithDate = selectedSpace.members.map(m => ({
                ...m,
                joinedAt: m.joinedAt ?? selectedSpace.createdAt,
              }));

              // Sortierung — alphabetisch oder nach Beitritts-Reihenfolge (1159a)
              const sortedMembers = [...membersWithDate].sort((a, b) => {
                const cmp = memberSort === "name"
                  ? memberDisplayName(a, selectedSpace).localeCompare(memberDisplayName(b, selectedSpace))
                  : new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime();
                return memberSortAsc ? cmp : -cmp;
              });

              // 1171a: Pending-Sektion oben — Gäste warten auf Rollen-Zuweisung,
              // sortiert nach joinedAt absteigend (neueste zuerst).
              const pendingMembers = [...membersWithDate]
                .filter(m => m.role === "guest")
                .sort((a, b) => new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime());
              const regularMembers = sortedMembers.filter(m => m.role !== "guest");

              const formatJoinDate = (iso: string) => {
                const d = new Date(iso);
                return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
              };

              const allCustomRoles = selectedSpace.customRoles ?? [];
              // kidMarkBump bewusst referenziert, damit der Re-Render nach Toggle greift
              void kidMarkBump;

              const defaultChannel = selectedSpace.channels.find(c => c.isGlobal) ?? selectedSpace.channels[0];

              const renderMember = (member: typeof membersWithDate[0]) => {
                const isMe = member.aregolandId === identity?.aregolandId;
                const name = memberDisplayName(member, selectedSpace);
                const isKidMarked = !isMe && isProtectedChildInRoom(selectedSpace.id, member.aregolandId, member.is_child);
                const guardianEntry = isKidMarked ? getVerwalterForKindInRoom(selectedSpace.id, member.aregolandId) : null;
                const guardianMember = guardianEntry
                  ? selectedSpace.members.find(m => m.aregolandId === guardianEntry.parentId)
                  : null;
                const guardianName = guardianMember
                  ? memberDisplayName(guardianMember, selectedSpace)
                  : (guardianEntry?.parentName ?? null);
                const canRemove = canManage && !isMe && member.role !== "founder";

                const preview = (
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-sm font-bold text-white shrink-0">
                      {(name[0] ?? "?").toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{name}{isMe && <span className="text-[10px] text-gray-500 ml-1">({t('spaces.you')})</span>}</div>
                      <div className="text-[10px] text-gray-500 font-mono truncate">{member.aregolandId}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isKidMarked && (
                        <span className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-pink-500/15 text-pink-300" title={t('spaces.kidProtect.badgeHint')}>
                          <Shield size={10} /> {t('spaces.kidProtect.badge')}
                        </span>
                      )}
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${ROLE_COLORS[member.role]?.bg ?? "bg-gray-700"} ${ROLE_COLORS[member.role]?.text ?? "text-gray-400"}`}>
                        {t(`spaces.role_${member.role}`, member.role)}
                      </span>
                    </div>
                  </div>
                );

                const expanded = (
                  <>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-gray-500">{t('spaces.joinedAt')}</span>
                      <span className="text-gray-300">{formatJoinDate(member.joinedAt)}</span>
                    </div>

                    {canManage && !isMe && member.role !== "founder" && (
                      <div className="space-y-1.5">
                        <p className="text-xs text-gray-500 font-medium">{t('spaces.assignRole')}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {ROLE_ORDER.filter(r => r !== "founder").map(r => (
                            <button key={r}
                              onClick={() => handleChangeRole(member.aregolandId, r)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                member.role === r
                                  ? `${ROLE_COLORS[r].bg} ${ROLE_COLORS[r].text} ring-1 ring-current`
                                  : "bg-gray-800 text-gray-500 hover:bg-gray-700"
                              }`}>
                              {t(`spaces.role_${r}`)}
                            </button>
                          ))}
                          {allCustomRoles.map(cr => (
                            <button key={cr.id}
                              onClick={() => handleChangeRole(member.aregolandId, cr.name as SpaceRole)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                member.role === (cr.name as SpaceRole)
                                  ? "ring-1 ring-current"
                                  : "bg-gray-800 text-gray-500 hover:bg-gray-700"
                              }`}
                              style={member.role === (cr.name as SpaceRole) ? { backgroundColor: `${cr.color}30`, color: cr.color } : undefined}>
                              {cr.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {canManage && !isMe && (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Shield size={12} className="text-pink-400 shrink-0" />
                          <span className="text-xs text-gray-300 truncate">{t('spaces.markAsKid')}</span>
                        </div>
                        <button
                          onClick={() => {
                            if (!identity) return;
                            if (isKidMarked) {
                              unregisterKindInRoom(selectedSpace.id, member.aregolandId);
                              onShowToast?.(t('spaces.kidUnmarkToast', { name }), 'info');
                            } else {
                              registerKindInRoom(selectedSpace.id, {
                                childId: member.aregolandId,
                                parentId: identity.aregolandId,
                                parentName: identity.displayName,
                                childName: name,
                                registeredAt: Date.now(),
                              });
                              onShowToast?.(t('spaces.kidMarkToast', { name }), 'info');
                            }
                            setKidMarkBump(b => b + 1);
                          }}
                          aria-label={t('spaces.markAsKid')}
                          className={`relative w-10 h-5 rounded-full transition-colors shrink-0 ${isKidMarked ? "bg-pink-600" : "bg-gray-700"}`}>
                          <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${isKidMarked ? "translate-x-5" : "translate-x-0"}`} />
                        </button>
                      </div>
                    )}

                    {/* 1172c: Eltern-Sicht — Bilanz pro Kind in der Mitglieder-Ansicht. */}
                    {canManage && isKidMarked && (() => {
                      const balance = getRewardBalance(selectedSpace.id, member.aregolandId);
                      if (!balance) return null;
                      return (
                        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5">
                          <div className="flex items-center gap-1.5 mb-2">
                            <span aria-hidden="true">⭐</span>
                            <span className="text-[11px] font-semibold text-amber-200">{t('spaces.rewards.parentTitle', { name })}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 text-center">
                            <div className="bg-gray-900/40 rounded px-1 py-1">
                              <div className="text-sm font-bold text-amber-300" aria-hidden="true">⭐ {balance.stars}</div>
                              <div className="text-[9px] text-gray-400 uppercase">{t('spaces.rewards.stars')}</div>
                            </div>
                            <div className="bg-gray-900/40 rounded px-1 py-1">
                              <div className="text-sm font-bold text-amber-200">{balance.points}</div>
                              <div className="text-[9px] text-gray-400 uppercase">{t('spaces.rewards.points')}</div>
                            </div>
                            <div className="bg-gray-900/40 rounded px-1 py-1">
                              <div className="text-sm font-bold text-orange-300" aria-hidden="true">🔥 {balance.streak}</div>
                              <div className="text-[9px] text-gray-400 uppercase">{t('spaces.rewards.streak')}</div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {!canManage && isKidMarked && (
                      <div className="space-y-2 bg-pink-500/5 border border-pink-500/20 rounded-lg p-3">
                        <p className="text-xs text-pink-200/90 leading-relaxed">
                          {t('spaces.kidProtect.body', { name })}
                        </p>
                        {defaultChannel && (
                          <button
                            onClick={() => {
                              setActiveTab("chats");
                              handleOpenChannel(defaultChannel);
                            }}
                            className="w-full flex items-center justify-center gap-2 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg transition-all text-xs"
                          >
                            <MessageCircle size={12} />
                            {t('spaces.kidProtect.openChannel', { channel: defaultChannel.name })}
                          </button>
                        )}
                        {guardianName && (
                          <div className="text-center text-[10px] text-pink-200/70 px-2 py-1">
                            {t('spaces.kidProtect.guardianHint', { name: guardianName })}
                          </div>
                        )}
                        {!guardianName && (
                          <div className="text-center text-[10px] text-gray-500 px-2 py-1">
                            {t('spaces.kidProtect.guardianUnknown')}
                          </div>
                        )}
                      </div>
                    )}

                    {!isMe && !isKidMarked && (() => {
                      const contacts = loadContacts();
                      const isContact = contacts.some(c => c.aregolandId === member.aregolandId);
                      return isContact ? (
                        <button
                          onClick={() => {
                            removeContact(member.aregolandId);
                            onShowToast?.(t('spaces.contactRemovedToast', { name }), 'warning');
                          }}
                          className="w-full flex items-center justify-center gap-2 py-2 bg-red-600/15 hover:bg-red-600/25 text-red-400 font-medium rounded-lg transition-all border border-red-500/20 text-xs"
                        >
                          <Trash2 size={12} />
                          {t('spaces.removeContact')}
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            onOpenQRCode();
                            onShowToast?.(t('spaces.contactAddHint', { name }), 'info');
                          }}
                          className="w-full flex items-center justify-center gap-2 py-2 bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 font-medium rounded-lg transition-all border border-blue-500/20 text-xs"
                        >
                          <UserPlus size={12} />
                          {t('spaces.addContact')}
                        </button>
                      );
                    })()}

                    {/* 1171b: Mitglied melden — gleiche Mechanik wie Nachricht melden. */}
                    {!isMe && (
                      <button
                        onClick={() => openReportMember(member.aregolandId)}
                        className="w-full flex items-center justify-center gap-2 py-2 bg-amber-600/10 hover:bg-amber-600/20 text-amber-400 font-medium rounded-lg transition-all border border-amber-500/20 text-xs"
                      >
                        <Flag size={12} />
                        {t('spaces.reportMember')}
                      </button>
                    )}
                  </>
                );

                return (
                  <EntityManagerRow
                    key={member.aregolandId}
                    preview={preview}
                    expandedContent={expanded}
                    onDelete={canRemove ? () => handleRemoveMember(member.aregolandId) : undefined}
                  />
                );
              };

              // Anfragen für diesen Space filtern
              const spaceJoinRequests = joinRequests.filter(r => r.space_id === selectedSpace.id);

              return (
                <div>
                  {/* Beitrittsanfragen — nur Gründer/Admin */}
                  {canManage && spaceJoinRequests.length > 0 && (
                    <div className="space-y-2 mb-3">
                      <h3 className="text-xs font-bold text-amber-400 uppercase tracking-wider px-1 flex items-center gap-1.5">
                        <UserPlus size={12} /> Beitrittsanfragen ({spaceJoinRequests.length})
                      </h3>
                      {spaceJoinRequests.map(req => (
                        <div key={req.id} className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-amber-600 to-orange-400 flex items-center justify-center text-xs font-bold text-white">
                                {(req.user_name[0] ?? "?").toUpperCase()}
                              </div>
                              <div>
                                <div className="text-sm font-medium">{req.user_name || req.user_id}</div>
                                <div className="text-[10px] text-gray-500 font-mono">{req.user_id}</div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={async () => {
                                  if (!identity) return;
                                  const ok = await respondJoinRequest({
                                    user_id: req.user_id,
                                    space_id: req.space_id,
                                    gruender_id: identity.aregolandId,
                                    action: 'approve',
                                    space_name: selectedSpace.name,
                                    space_template: selectedSpace.template,
                                    space_description: selectedSpace.description || undefined,
                                    gruender_name: identity.displayName,
                                  });
                                  if (ok) {
                                    // Mitglied hinzufügen
                                    const newMember = {
                                      aregolandId: req.user_id,
                                      displayName: req.user_name || req.user_id,
                                      role: "guest" as SpaceRole,
                                      joinedAt: new Date().toISOString(),
                                    };
                                    const updatedSpace = { ...selectedSpace, members: [...selectedSpace.members, newMember] };
                                    updateSpace(updatedSpace);
                                    setJoinRequests(prev => prev.filter(r => r.id !== req.id));
                                    // Vollständigen Space-Sync an neues Mitglied senden
                                    sendSpaceSync(req.user_id, buildSyncPayload(updatedSpace)).catch(() => {});
                                  }
                                }}
                                className="px-3 py-1.5 bg-green-600 hover:bg-green-500 text-white text-xs font-bold rounded-lg transition-colors"
                              >
                                <Check size={14} />
                              </button>
                              <button
                                onClick={async () => {
                                  if (!identity) return;
                                  const ok = await respondJoinRequest({
                                    user_id: req.user_id,
                                    space_id: req.space_id,
                                    gruender_id: identity.aregolandId,
                                    action: 'reject',
                                    space_name: selectedSpace.name,
                                  });
                                  if (ok) {
                                    setJoinRequests(prev => prev.filter(r => r.id !== req.id));
                                  }
                                }}
                                className="px-3 py-1.5 bg-red-600/20 hover:bg-red-600/30 text-red-400 text-xs font-bold rounded-lg transition-colors border border-red-500/30"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Sortier-Leiste — Name oder Beitrittsdatum (1159a) */}
                  <div className="flex items-center gap-1.5 mb-3 mt-1">
                    {(["name", "date"] as const).map(s => (
                      <button key={s}
                        onClick={() => {
                          if (memberSort === s) { setMemberSortAsc(p => !p); }
                          else { setMemberSort(s); setMemberSortAsc(true); }
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1 ${
                          memberSort === s ? "bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-800 text-gray-500 hover:bg-gray-700"
                        }`}>
                        {s === "name" ? t('spaces.sortByName') : t('spaces.sortByDate')}
                        {memberSort === s && (
                          <ChevronDown size={12} className={`transition-transform ${memberSortAsc ? "rotate-180" : ""}`} />
                        )}
                      </button>
                    ))}
                  </div>

                  {/* 1171a: Pending-Sektion — Gäste warten auf Rollen-Zuweisung */}
                  {pendingMembers.length > 0 && (
                    <div className="mb-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 overflow-hidden">
                      <button
                        onClick={() => setPendingMembersOpen(o => !o)}
                        className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-amber-500/10 transition-colors"
                      >
                        <UserPlus size={12} className="text-amber-400" />
                        <span className="text-xs font-bold text-amber-300 uppercase tracking-wider flex-1 text-left">
                          {t('spaces.pendingMembersSection')} ({pendingMembers.length})
                        </span>
                        <ChevronDown size={14} className={`text-amber-400/70 transition-transform ${pendingMembersOpen ? "rotate-180" : ""}`} />
                      </button>
                      <AnimatePresence>
                        {pendingMembersOpen && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.18 }}
                            className="overflow-hidden"
                          >
                            <div className="px-3 pb-3 space-y-2">
                              {pendingMembers.map(renderMember)}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Mitgliederliste — EntityManagerRow pro Mitglied (1159a) */}
                  <div className="space-y-2">
                    {regularMembers.map(renderMember)}
                  </div>

                  {/* + Mitglied einladen — nur für Gründer/Admin */}
                  {canManage && (
                    <button
                      onClick={handleOpenInvite}
                      className="w-full py-3 mt-3 rounded-2xl border border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 text-sm font-bold transition-colors"
                    >
                      + {t('spaces.inviteMember')}
                    </button>
                  )}
                </div>
              );
            })()}

            {/* ── PROFIL TAB ── */}
            {activeTab === "profile" && !spacePayMemberBlocked && (() => {
              const myMember = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId);
              const myRole = myMember?.role ?? "guest";
              // Founder and Admin can always be network helper
              const canBeNetworkHelper = myRole === "founder" || myRole === "admin";
              const relayKey = `aregoland_relay_${selectedSpace.id}`;
              const mobileDataKey = `aregoland_relay_mobile_${selectedSpace.id}`;
              const NOTIF_STORAGE = "aregoland_space_notifications";
              type NotifMode = "all" | "mute" | "none";
              type NotifConfig = { mode: NotifMode; messages: boolean; events: boolean; news: boolean; calls: boolean; mentions: boolean; newMembers: boolean };
              const defaultNotif: NotifConfig = { mode: "all", messages: true, events: true, news: true, calls: true, mentions: true, newMembers: true };
              const loadNotif = (): NotifConfig => {
                try { const all = JSON.parse(localStorage.getItem(NOTIF_STORAGE) ?? "{}"); return { ...defaultNotif, ...(all[selectedSpace.id] ?? {}) }; }
                catch { return defaultNotif; }
              };
              const saveNotif = (cfg: NotifConfig) => {
                try { const all = JSON.parse(localStorage.getItem(NOTIF_STORAGE) ?? "{}"); all[selectedSpace.id] = cfg; localStorage.setItem(NOTIF_STORAGE, JSON.stringify(all)); }
                catch { /* ignore */ }
              };
              const notif = loadNotif();
              // 1172c: Belohnungs-Bilanz für mein eigenes Profil — sichtbar wenn
              // ich in diesem Raum als Kind markiert bin (Familien-/Schul-Räume).
              // `myMember.is_child` (4.11) kommt aus dem Server-Sync und wird per
              // ODER mit der Eltern-Markierung kombiniert.
              const showMyRewards = identity && isProtectedChildInRoom(selectedSpace.id, identity.aregolandId, myMember?.is_child);
              const myRewardBalance = showMyRewards
                ? getRewardBalance(selectedSpace.id, identity!.aregolandId)
                : null;
              return (
                <>
                  {/* Avatar + Name */}
                  <div className="flex flex-col items-center text-center space-y-3">
                    <div className="w-20 h-20 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-2xl font-bold text-white">
                      {(memberDisplayName(myMember!, selectedSpace)[0] ?? "?").toUpperCase()}
                    </div>
                    <div>
                      <div className="text-lg font-bold">{memberDisplayName(myMember!, selectedSpace)}</div>
                      {myMember?.spaceNickname && <div className="text-xs text-gray-400">@{myMember.spaceNickname}</div>}
                      <div className="text-xs text-gray-500 font-mono">{identity?.aregolandId}</div>
                    </div>
                    {/* Role badge */}
                    <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold ${ROLE_COLORS[myRole as SpaceRole]?.bg ?? "bg-gray-700/50"} ${ROLE_COLORS[myRole as SpaceRole]?.text ?? "text-gray-400"}`}>
                      <Shield size={12} />
                      {t(`spaces.role_${myRole}`)}
                    </div>
                  </div>

                  {/* 1172c: Belohnungs-Karte für Kind-Mitglieder. */}
                  {showMyRewards && myRewardBalance && (
                    <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <span className="text-amber-300 text-base" aria-hidden="true">⭐</span>
                        <h3 className="text-sm font-bold text-amber-200">{t('spaces.rewards.title')}</h3>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="bg-gray-900/40 rounded-lg p-2">
                          <div className="text-lg font-bold text-amber-300" aria-hidden="true">⭐ {myRewardBalance.stars}</div>
                          <div className="text-[10px] text-gray-400 uppercase tracking-wider">{t('spaces.rewards.stars')}</div>
                        </div>
                        <div className="bg-gray-900/40 rounded-lg p-2">
                          <div className="text-lg font-bold text-amber-200">{myRewardBalance.points}</div>
                          <div className="text-[10px] text-gray-400 uppercase tracking-wider">{t('spaces.rewards.points')}</div>
                        </div>
                        <div className="bg-gray-900/40 rounded-lg p-2">
                          <div className="text-lg font-bold text-orange-300" aria-hidden="true">🔥 {myRewardBalance.streak}</div>
                          <div className="text-[10px] text-gray-400 uppercase tracking-wider">{t('spaces.rewards.streak')}</div>
                        </div>
                      </div>
                      <p className="text-[10px] text-amber-200/70 mt-3 text-center">
                        {t('spaces.rewards.starsHint', { perStar: POINTS_PER_STAR })}
                      </p>
                    </div>
                  )}

                  {/* Spitzname im Space */}
                  <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4 space-y-2">
                    <label className="text-xs font-medium text-gray-400">{t('spaces.spaceNickname')}</label>
                    <input
                      type="text"
                      defaultValue={myMember?.spaceNickname ?? ""}
                      placeholder={t('spaces.spaceNicknamePlaceholder')}
                      onBlur={e => {
                        const val = e.target.value.trim();
                        if (val !== (myMember?.spaceNickname ?? "")) {
                          updateSpace({
                            ...selectedSpace,
                            members: selectedSpace.members.map(m =>
                              m.aregolandId === identity?.aregolandId ? { ...m, spaceNickname: val || undefined } : m
                            ),
                          });
                          onShowToast?.(t('spaces.nicknameSaved'), "info");
                        }
                      }}
                      onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                      className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                    />
                    {selectedSpace.identityRule === "nickname_only" && !myMember?.spaceNickname && (
                      <p className="text-[10px] text-amber-400">{t('spaces.nicknameRequired')}</p>
                    )}
                    {/* Toggle: Spitzname anzeigen — nur bei "mixed" und wenn Spitzname vorhanden */}
                    {selectedSpace.identityRule === "mixed" && myMember?.spaceNickname && (
                      <div className="flex items-center justify-between mt-2 pt-2 border-t border-gray-700/30">
                        <span className="text-xs text-gray-400">{t('spaces.showNickname')}</span>
                        <button
                          onClick={() => {
                            updateSpace({
                              ...selectedSpace,
                              members: selectedSpace.members.map(m =>
                                m.aregolandId === identity?.aregolandId ? { ...m, useNickname: !m.useNickname } : m
                              ),
                            });
                            onShowToast?.(t('spaces.nicknameSaved'), "info");
                          }}
                          className={`relative w-10 h-5 rounded-full transition-colors ${myMember.useNickname ? "bg-blue-600" : "bg-gray-700"}`}>
                          <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${myMember.useNickname ? "translate-x-5" : "translate-x-0"}`} />
                        </button>
                      </div>
                    )}
                    {selectedSpace.identityRule === "real_name" && myMember?.spaceNickname && (
                      <p className="text-[10px] text-gray-600">{t('spaces.realNameEnforced')}</p>
                    )}
                  </div>

                  {/* Netzwerk-Helfer — nur wenn Rolle es erlaubt */}
                  {canBeNetworkHelper && (
                    <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
                      <p className="text-[11px] text-blue-200/80 leading-relaxed">{t('spaces.networkHelperProfileHint')}</p>
                    </div>
                  )}
                  {canBeNetworkHelper && (() => {
                    const isOnMobile = 'connection' in navigator && (navigator as any).connection?.type === 'cellular';
                    const helperActive = localStorage.getItem(relayKey) !== "off" && !isOnMobile;
                    const mobileDataAllowed = localStorage.getItem(mobileDataKey) === "on";
                    const effectiveActive = localStorage.getItem(relayKey) !== "off" && (!isOnMobile || mobileDataAllowed);
                    return (
                      <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="text-sm font-medium">{t('spaces.networkHelperActive')}</div>
                            <div className="text-xs text-gray-500 mt-0.5">{t('spaces.networkHelperDesc')}</div>
                          </div>
                          <button
                            onClick={() => {
                              const current = localStorage.getItem(relayKey) !== "off";
                              localStorage.setItem(relayKey, current ? "off" : "on");
                              updateSpace({ ...selectedSpace });
                            }}
                            className={`w-11 h-6 rounded-full transition-colors relative ${localStorage.getItem(relayKey) !== "off" ? "bg-blue-600" : "bg-gray-700"}`}
                          >
                            <div className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${localStorage.getItem(relayKey) !== "off" ? "translate-x-5" : "translate-x-0.5"}`} />
                          </button>
                        </div>

                        {/* Mobile Daten Toggle */}
                        {localStorage.getItem(relayKey) !== "off" && (
                          <div className="flex items-center justify-between pt-1 border-t border-gray-700/30">
                            <div>
                              <div className="text-xs font-medium text-gray-300">{t('spaces.useMobileData')}</div>
                              <div className="text-[10px] text-gray-600 mt-0.5">{t('spaces.useMobileDataDesc')}</div>
                            </div>
                            <button
                              onClick={() => {
                                const current = localStorage.getItem(mobileDataKey) === "on";
                                // Warnung bei manuellem Aktivieren auf Mobilfunk
                                if (!current && isOnMobile) {
                                  if (!confirm(t('spaces.mobileDataManualWarning'))) return;
                                }
                                localStorage.setItem(mobileDataKey, current ? "off" : "on");
                                updateSpace({ ...selectedSpace });
                              }}
                              className={`w-9 h-5 rounded-full transition-colors relative ${mobileDataAllowed ? "bg-blue-600" : "bg-gray-700"}`}
                            >
                              <div className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${mobileDataAllowed ? "translate-x-4" : "translate-x-0.5"}`} />
                            </button>
                          </div>
                        )}

                        {/* Mobile Daten erkannt Warnung */}
                        {isOnMobile && !mobileDataAllowed && localStorage.getItem(relayKey) !== "off" && (
                          <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg p-2.5">
                            <p className="text-[11px] text-yellow-300/80 leading-relaxed">{t('spaces.mobileDataDetected')}</p>
                          </div>
                        )}

                        {/* Deaktiviert Warnung */}
                        {localStorage.getItem(relayKey) === "off" && (
                          <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg p-2.5">
                            <p className="text-[11px] text-yellow-300/80 leading-relaxed">{t('spaces.networkHelperOffWarning')}</p>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Space-Benachrichtigungen */}
                  <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 overflow-hidden">
                    <div className="p-4 pb-3">
                      <div className="text-sm font-bold mb-3">{t('spaces.spaceNotifications')}</div>
                      {/* Modus */}
                      <div className="flex gap-1.5">
                        {(["all", "mute", "none"] as NotifMode[]).map(mode => (
                          <button key={mode}
                            onClick={() => { const n = { ...notif, mode }; saveNotif(n); updateSpace({ ...selectedSpace }); }}
                            className={`flex-1 py-2 rounded-lg text-xs font-medium transition-all ${
                              notif.mode === mode ? "bg-blue-600/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-800 text-gray-500 hover:bg-gray-700"
                            }`}>
                            {t(`spaces.notifMode_${mode}`)}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Einzelne Toggles — nur wenn nicht "Keine" */}
                    {notif.mode !== "none" && (
                      <div className="border-t border-gray-700/50">
                        {(["messages", "events", "news", "calls", "mentions", "newMembers"] as const).map(key => (
                          <div key={key} className="flex items-center justify-between px-4 py-2.5 border-b border-gray-700/30 last:border-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-gray-300">{t(`spaces.notif_${key}`)}</span>
                              {key === "mentions" && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-green-500/15 text-green-400 font-medium">{t('spaces.notifRecommended')}</span>
                              )}
                            </div>
                            <button
                              onClick={() => { const n = { ...notif, [key]: !notif[key] }; saveNotif(n); updateSpace({ ...selectedSpace }); }}
                              className={`w-9 h-5 rounded-full transition-colors relative ${notif[key] ? "bg-blue-600" : "bg-gray-700"}`}
                            >
                              <div className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${notif[key] ? "translate-x-4" : "translate-x-0.5"}`} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Space austreten — nur für Nicht-Gründer */}
                  {myRole !== "founder" && (
                    <button
                      onClick={() => {
                        if (!confirm(t('spaces.leaveConfirm'))) return;
                        if (!selectedSpace || !identity) return;
                        // Mitglied entfernen
                        const updated = {
                          ...selectedSpace,
                          members: selectedSpace.members.filter(m => m.aregolandId !== identity.aregolandId),
                        };
                        // Space lokal löschen (nicht nur Mitglied entfernen)
                        const list = spaces.filter(s => s.id !== selectedSpace.id);
                        setSpaces(list);
                        saveSpaces(list);
                        setSelectedSpace(null);
                        setView("list");
                        onShowToast?.(t('spaces.leftSpace'), "info");
                      }}
                      className="w-full flex items-center justify-center gap-2 py-3 mt-4 text-red-400 text-sm font-medium hover:bg-red-500/10 rounded-xl transition-colors border border-red-500/20"
                    >
                      <LogOut size={16} />
                      {t('spaces.leaveSpace')}
                    </button>
                  )}
                </>
              );
            })()}

            {activeTab === "myRooms" && !spacePayMemberBlocked && (() => {
              const myAregolandId = identity?.aregolandId ?? '';
              const myRoomsList = selectedSpace.rooms ?? [];
              const moderatedRooms = myRoomsList.filter(sr => sr.creatorId === myAregolandId || sr.moderatorId === myAregolandId);

              if (moderatedRooms.length === 0) {
                return (
                  <div className="text-center py-12 text-gray-600">
                    <LayoutGrid size={32} className="mx-auto mb-2 opacity-50" />
                    <p className="text-sm">{t('spaces.myRoomsEmpty')}</p>
                  </div>
                );
              }

              return (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 mb-1 px-1">
                    <LayoutGrid size={14} className="text-orange-400" />
                    <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider">{t('spaces.myRoomsTitle')}</h3>
                    <span className="text-[10px] text-gray-600 ml-auto">{moderatedRooms.length} {t('spaces.myRoomsCount')}</span>
                  </div>
                  {moderatedRooms.map(sr => {
                    const memberCount = getRoomEffectiveMembers(myRoomsList, sr.id, selectedSpace.members).length;
                    const channelCount = (sr.channels ?? []).length;
                    return (
                      <div key={sr.id} className="bg-gray-800/50 rounded-xl border border-orange-500/20 hover:border-orange-500/40 transition-all overflow-hidden">
                        {/* Room header */}
                        <button
                          onClick={() => { setActiveTab("chats"); setOpenRoom(sr); }}
                          className="w-full flex items-center gap-3 p-3 text-left"
                        >
                          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-600 to-red-500 flex items-center justify-center shrink-0">
                            <Layers size={18} className="text-white" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-bold truncate block">{sr.name}</span>
                            <div className="flex items-center gap-3 text-[11px] text-gray-500 mt-0.5">
                              <span className="flex items-center gap-1"><Users size={10} /> {memberCount}</span>
                              <span className="flex items-center gap-1"><Hash size={10} /> {channelCount} {t('spaces.channels')}</span>
                            </div>
                          </div>
                          <ChevronRight size={16} className="text-gray-600 shrink-0" />
                        </button>
                        {/* Quick actions */}
                        <div className="border-t border-gray-700/30 px-3 py-2 flex items-center gap-2">
                          <button
                            onClick={() => { setActiveTab("chats"); setOpenRoom(sr); }}
                            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-blue-400 hover:bg-blue-500/10 rounded-lg transition-colors"
                          >
                            <Hash size={12} /> {t('spaces.myRoomsChannels')}
                          </button>
                          <div className="w-px h-4 bg-gray-700/50" />
                          <button
                            onClick={() => { setActiveTab("members"); }}
                            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-green-400 hover:bg-green-500/10 rounded-lg transition-colors"
                          >
                            <Users size={12} /> {t('spaces.myRoomsMembers')}
                          </button>
                          <div className="w-px h-4 bg-gray-700/50" />
                          <div className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-gray-600 cursor-default">
                            <Calendar size={12} /> {t('spaces.comingSoon')}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* ── 1196c + 1196d: ORGANIGRAMM TAB — rekursive Tree-View + Drag-and-Drop ── */}
            {activeTab === "organigram" && !spacePayMemberBlocked && (() => {
              const orgRooms = selectedSpace.rooms ?? [];
              const viewerAregolandId = identity?.aregolandId ?? '';
              const myRoleHere = selectedSpace.members.find(m => m.aregolandId === viewerAregolandId)?.role ?? "guest";
              const canEditOrg = myRoleHere === "founder" || myRoleHere === "admin";
              const tree = buildOrgTree(orgRooms, {
                viewerAregolandId,
                spaceMembers: selectedSpace.members,
                founderId: selectedSpace.founderId,
              });

              const toggleNode = (roomId: string) => {
                setOrganigramCollapsed(prev => {
                  const next = new Set(prev);
                  if (next.has(roomId)) next.delete(roomId);
                  else next.add(roomId);
                  return next;
                });
              };

              const visibilityBadgeClass = (v: OrgVisibility): string => {
                switch (v) {
                  case 'house_members': return 'bg-blue-500/15 text-blue-300';
                  case 'room_members': return 'bg-amber-500/15 text-amber-300';
                  case 'none': return 'bg-rose-500/15 text-rose-300';
                }
              };

              // 1196d: Im Edit-Mode sind Räume Drop-Ziele für Mitglieder, Mitglieder-Chips
              // sind Drop-Ziele für Rollen. `disabled` greift, wenn entweder Edit-Mode aus
              // ist oder der aktuell gezogene Typ nicht zum Drop-Ziel passt.
              const editActive = canEditOrg && organigramEditMode;
              const roomDropDisabled = !editActive || organigramActiveDragType !== 'member';
              const memberDropDisabled = !editActive || organigramActiveDragType !== 'role';

              // Pro Raum-Knoten: rekursive Card mit Indent nach `depth`.
              // Klick auf den Header klappt Kinder + Details auf/zu (gemeinsamer Schalter).
              // Mitglieder-Liste + Rollen werden nur gerendert, wenn der Viewer
              // den Raum betreten darf (`node.showMembers` aus buildOrgTree).
              const renderNode = (node: OrgTreeNode<Room>): React.ReactNode => {
                const isCollapsed = organigramCollapsed.has(node.room.id);
                const hasChildren = node.children.length > 0;
                const indentPx = Math.min(node.depth, 6) * 16;
                const effectiveMembers = node.showMembers
                  ? getRoomEffectiveMembers(orgRooms, node.room.id, selectedSpace.members)
                  : [];
                const memberCount = effectiveMembers.length;
                const distinctRoles = Array.from(new Set(effectiveMembers.map(m => m.role)));

                return (
                  <div key={node.room.id} className="space-y-1">
                    <div style={{ marginLeft: indentPx }}>
                      <OrgDroppable
                        id={`room:${node.room.id}`}
                        disabled={roomDropDisabled}
                        className="bg-gray-800/50 rounded-lg border border-gray-700/40 hover:border-indigo-500/30"
                        activeClassName="ring-2 ring-emerald-400 border-emerald-400/60 bg-emerald-500/5"
                      >
                        <button
                          onClick={() => toggleNode(node.room.id)}
                          className="w-full flex items-center gap-2 px-3 py-2 text-left"
                          aria-expanded={!isCollapsed}
                        >
                          <span className="w-4 shrink-0 text-gray-500">
                            {hasChildren ? (isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />) : <span className="block w-3.5" />}
                          </span>
                          <div className="w-7 h-7 rounded-md bg-gradient-to-br from-indigo-600 to-blue-500 flex items-center justify-center shrink-0">
                            <Layers size={14} className="text-white" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold truncate">{node.room.name}</div>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${visibilityBadgeClass(node.visibility)}`}>
                                {t(`spaces.organigram.visibility_${node.visibility}`)}
                              </span>
                              {node.showMembers && (
                                <span className="flex items-center gap-1 text-[11px] text-gray-500">
                                  <Users size={11} /> {t('spaces.organigram.memberCount', { count: memberCount })}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                        {!isCollapsed && (
                          <div className="border-t border-gray-700/30 px-3 py-2 space-y-2">
                            {!node.showMembers && (
                              <p className="text-[11px] text-gray-500 italic">{t('spaces.organigram.membersHidden')}</p>
                            )}
                            {node.showMembers && memberCount > 0 && (
                              <>
                                <div>
                                  <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1">{t('spaces.organigram.membersHeading')}</p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {effectiveMembers.map(m => {
                                      const isMe = m.aregolandId === viewerAregolandId;
                                      const name = memberDisplayName(m, selectedSpace);
                                      const memberChip = (
                                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-gray-900/60 text-[11px] text-gray-300 border border-gray-700/40">
                                          <span className="w-4 h-4 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-[9px] font-bold text-white">
                                            {(name[0] ?? '?').toUpperCase()}
                                          </span>
                                          <span className="truncate max-w-[120px]">{name}{isMe && <span className="text-gray-500 ml-1">({t('spaces.you')})</span>}</span>
                                        </span>
                                      );
                                      return (
                                        <OrgDroppable
                                          key={m.aregolandId}
                                          id={`member:${m.aregolandId}@${node.room.id}`}
                                          disabled={memberDropDisabled}
                                          className="rounded-md"
                                          activeClassName="ring-2 ring-amber-400"
                                        >
                                          {memberChip}
                                        </OrgDroppable>
                                      );
                                    })}
                                  </div>
                                </div>
                                {distinctRoles.length > 0 && (
                                  <div>
                                    <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1">{t('spaces.organigram.rolesHeading')}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {distinctRoles.map(r => {
                                        const colors = ROLE_COLORS[r as SpaceRole];
                                        const customRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === r);
                                        return (
                                          <span
                                            key={r}
                                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${colors ? `${colors.bg} ${colors.text}` : ''}`}
                                            style={!colors && customRole ? { backgroundColor: `${customRole.color}30`, color: customRole.color } : undefined}
                                          >
                                            {t(`spaces.role_${r}`, r)}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </OrgDroppable>
                    </div>
                    {!isCollapsed && hasChildren && (
                      <div className="space-y-1">
                        {node.children.map(renderNode)}
                      </div>
                    )}
                  </div>
                );
              };

              const treeBody = tree.length === 0 ? (
                <div className="text-center py-12 text-gray-600">
                  <Network size={32} className="mx-auto mb-2 opacity-50" />
                  <p className="text-sm">{t('spaces.organigram.empty')}</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Wurzel-Knoten = Haus selbst. Sub-Knoten sind die für mich sichtbaren Top-Level-Räume. */}
                  <div className="bg-gray-800/60 rounded-xl border border-indigo-500/30 px-3 py-3 flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${selectedSpace.color} flex items-center justify-center shrink-0`}>
                      <Home size={18} className="text-white" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">{t('spaces.organigram.houseRoot')}</div>
                      <div className="text-sm font-bold truncate">{selectedSpace.name}</div>
                      <div className="flex items-center gap-1 text-[11px] text-gray-500 mt-0.5">
                        <Users size={11} /> {t('spaces.organigram.memberCount', { count: selectedSpace.members.length })}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1">
                    {tree.map(renderNode)}
                  </div>
                </div>
              );

              // 1196d: Edit-Mode-Toggle (Stift) + Rollen-/Mitglieder-Palette für Gründer/Admin.
              // Reguläre Mitglieder sehen den Toggle nicht und das DndContext greift einfach nichts.
              const editToggle = canEditOrg ? (
                <div className="flex items-center justify-end mb-2">
                  <button
                    onClick={() => setOrganigramEditMode(prev => !prev)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      organigramEditMode
                        ? "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/50"
                        : "bg-gray-800 text-gray-400 hover:bg-gray-700"
                    }`}
                  >
                    {organigramEditMode ? <Check size={12} /> : <Edit2 size={12} />}
                    <span>{t(organigramEditMode ? 'spaces.organigram.editMode.disable' : 'spaces.organigram.editMode.enable')}</span>
                  </button>
                </div>
              ) : null;

              const palettes = editActive ? (() => {
                // Rollen: Built-in (admin, guest) + Custom-Rollen. „founder" bleibt draußen —
                // Founder-Rolle wird über expliziten Hand-Over geändert, nicht per Drag.
                const draggableRoleNames: string[] = [
                  "admin",
                  "guest",
                  ...((selectedSpace.customRoles ?? []).map(cr => cr.name)),
                ];
                return (
                  <div className="mb-3 p-3 rounded-lg bg-indigo-500/5 border border-indigo-500/20 space-y-3">
                    <p className="text-[11px] text-indigo-200/80 leading-snug">{t('spaces.organigram.editMode.hint')}</p>
                    <div>
                      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">{t('spaces.organigram.editMode.rolesPaletteHeading')}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {draggableRoleNames.map(r => {
                          const colors = ROLE_COLORS[r as SpaceRole];
                          const customRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === r);
                          return (
                            <OrgDraggable key={r} id={`palette-role:${r}`}>
                              <span
                                className={`inline-block text-[11px] font-bold px-2 py-1 rounded-md select-none ${colors ? `${colors.bg} ${colors.text}` : ''}`}
                                style={!colors && customRole ? { backgroundColor: `${customRole.color}30`, color: customRole.color } : undefined}
                              >
                                {t(`spaces.role_${r}`, r)}
                              </span>
                            </OrgDraggable>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">{t('spaces.organigram.editMode.membersPaletteHeading')}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedSpace.members.map(m => {
                          const name = memberDisplayName(m, selectedSpace);
                          return (
                            <OrgDraggable key={m.aregolandId} id={`palette-member:${m.aregolandId}`}>
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-gray-900/60 text-[11px] text-gray-200 border border-gray-700/60 select-none">
                                <span className="w-4 h-4 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-[9px] font-bold text-white">
                                  {(name[0] ?? '?').toUpperCase()}
                                </span>
                                <span className="truncate max-w-[100px]">{name}</span>
                              </span>
                            </OrgDraggable>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })() : null;

              return (
                <div>
                  {editToggle}
                  <DndContext
                    sensors={organigramSensors}
                    collisionDetection={closestCenter}
                    onDragStart={handleOrgDragStart}
                    onDragEnd={handleOrgDragEnd}
                    onDragCancel={() => { setOrganigramActiveDragType(null); setOrganigramActiveDragLabel(""); }}
                  >
                    {palettes}
                    {treeBody}
                    <DragOverlay>
                      {organigramActiveDragType && (
                        <span className="inline-block text-[11px] font-bold px-2 py-1 rounded-md bg-indigo-600 text-white shadow-lg">
                          {organigramActiveDragLabel}
                        </span>
                      )}
                    </DragOverlay>
                  </DndContext>
                </div>
              );
            })()}

            {activeTab === "settings" && (() => {
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const myCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
              const canManageSettings = myRole === "founder" || myRole === "admin" || !!myCustomRole?.permissions.viewSettings;
              // For custom roles: check if a specific section is visible
              const canSeeSection = (sectionId: string) => {
                if (myRole === "founder" || myRole === "admin") return true;
                if (!myCustomRole?.permissions.viewSettings) return false;
                return (myCustomRole.permissions.visibleSettingsSections ?? []).includes(sectionId);
              };

              // Auto-Save Wrapper für Einstellungen
              const saveSettings = (updated: Space) => {
                updateSpace(updated);
                onShowToast?.("Änderung gespeichert", "info");
              };

              // SettingsSection (stabil definiert ausserhalb) mit settingsOpen + toggleSection

              return (
                <div className="space-y-4">

                  {/* ━━ Gruppe 1: Allgemein ━━ */}
                  <div>
                    <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupGeneral')}</p>
                    <div className="rounded-2xl overflow-hidden border border-gray-700/40 divide-y divide-gray-700/40">
                  <SettingsSection id="appearance" icon={<Edit2 size={16} />} title={t('spaces.appearance')} visible={canSeeSection("appearance")} isOpen={settingsOpen["appearance"] ?? false} onToggle={() => toggleSection("appearance")}>
                    {(() => {
                      const app = loadAppearance(selectedSpace.id);
                      return (
                        <>
                          <div className="flex gap-3">
                            <div className="shrink-0 space-y-1.5">
                              <label className="text-[10px] text-gray-500 px-0.5">{t('spaces.icon')}</label>
                              <button onClick={() => setShowIconPicker(!showIconPicker)}
                                className="w-16 h-16 rounded-xl border-2 border-gray-700/50 hover:border-gray-500 flex items-center justify-center transition-all overflow-hidden bg-white/10">
                                {app.icon?.type === "image" ? <img src={app.icon.value} className="w-full h-full object-cover" /> :
                                 app.icon?.type === "emoji" ? <span className="text-2xl">{app.icon.value}</span> :
                                 <span className="text-xl font-bold text-white">{(selectedSpace.name[0] ?? "").toUpperCase()}</span>}
                              </button>
                            </div>
                            <div className="flex-1 space-y-1.5">
                              <label className="text-[10px] text-gray-500 px-0.5">{t('spaces.banner')}</label>
                              <button onClick={() => setShowBannerPicker(!showBannerPicker)}
                                className={`w-full h-16 rounded-xl border-2 border-gray-700/50 hover:border-gray-500 overflow-hidden transition-all bg-gradient-to-br ${selectedSpace.color}`}>
                                <div className="w-full h-full flex items-center justify-center text-white/40 hover:text-white/70 transition-colors">
                                  <Edit2 size={16} />
                                </div>
                              </button>
                            </div>
                          </div>
                          <input type="file" ref={iconFileRef} className="hidden" accept="image/*" onChange={e => {
                            const file = e.target.files?.[0]; if (!file) return; e.target.value = "";
                            const reader = new FileReader(); reader.onload = () => {
                              saveAppearance(selectedSpace.id, { ...app, icon: { type: "image", value: reader.result as string } });
                              saveSettings({ ...selectedSpace }); setShowIconPicker(false);
                            }; reader.readAsDataURL(file);
                          }} />
                          <AnimatePresence>
                            {showIconPicker && (
                              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                                <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-3 space-y-2">
                                  <div className="flex flex-wrap gap-2">
                                    {EMOJI_QUICK.map(em => (
                                      <button key={em} onClick={() => {
                                        saveAppearance(selectedSpace.id, { ...app, icon: { type: "emoji", value: em } });
                                        saveSettings({ ...selectedSpace }); setShowIconPicker(false);
                                      }} className="w-10 h-10 rounded-lg bg-gray-800 hover:bg-gray-700 flex items-center justify-center text-xl transition-colors">{em}</button>
                                    ))}
                                  </div>
                                  <button onClick={() => iconFileRef.current?.click()} className="w-full py-2 text-xs text-gray-400 hover:text-white bg-gray-800 rounded-lg transition-colors">
                                    {t('spaces.uploadIcon')}
                                  </button>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                          <AnimatePresence>
                            {showBannerPicker && (
                              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                                <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-3">
                                  <div className="flex flex-wrap gap-2">
                                    {BANNER_PRESETS.map(g => (
                                      <button key={g} onClick={() => {
                                        saveAppearance(selectedSpace.id, { ...app, banner: { type: "color", value: g } });
                                        saveSettings({ ...selectedSpace, color: g }); setShowBannerPicker(false);
                                      }} className={`w-10 h-10 rounded-lg bg-gradient-to-br ${g} border-2 ${selectedSpace.color === g ? "border-white" : "border-transparent"} hover:border-gray-400 transition-all`} />
                                    ))}
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                          {/* Beschreibung */}
                          <div className="space-y-1.5">
                            <label className="text-[10px] text-gray-500 px-0.5">Beschreibung</label>
                            <textarea
                              defaultValue={selectedSpace.description}
                              onBlur={e => {
                                const val = e.target.value.trim();
                                if (val !== selectedSpace.description) saveSettings({ ...selectedSpace, description: val });
                              }}
                              placeholder="Worum geht es in diesem Space?"
                              rows={3}
                              className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all resize-none"
                            />
                          </div>
                        </>
                      );
                    })()}
                  </SettingsSection>

                  {/* ── Anzeigename ── */}
                  <div>
                  <SettingsSection id="displayname" icon={<User size={16} />} title={t('spaces.displayNameRule')} visible={canSeeSection("visibility")} isOpen={settingsOpen["displayname"] ?? false} onToggle={() => toggleSection("displayname")}>
                    {/* 1266: Anzeigename-Regel ist Schutz-Schalter und nur über
                        Antrags-Pfad änderbar (Linie C). UI zeigt den aktuellen
                        Wert read-only mit Lock-Hinweis und Sprung-Link zur
                        Schutz-Antrags-Sektion. */}
                    <div className="space-y-3">
                      <div className="bg-orange-500/10 border border-orange-500/20 rounded-xl p-3 space-y-2">
                        <div className="flex items-start gap-2">
                          <Shield size={14} className="text-orange-400 shrink-0 mt-0.5" />
                          <p className="text-xs text-orange-300/90 leading-relaxed">{t('spaces.displayNameLockExplanation')}</p>
                        </div>
                        <button
                          onClick={() => { if (!settingsOpen["spaceFsk"]) toggleSection("spaceFsk"); }}
                          className="text-[11px] font-medium text-orange-300 hover:text-orange-200 underline"
                          aria-label={t('spaces.displayNameLockGoToRequest')}
                        >
                          {t('spaces.displayNameLockGoToRequest')} →
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {([
                          { id: "mixed" as IdentityRule, label: t('spaces.displayMixed'), desc: t('spaces.displayMixedDesc') },
                          { id: "real_name" as IdentityRule, label: t('spaces.displayRealName'), desc: t('spaces.displayRealNameDesc') },
                          { id: "nickname_only" as IdentityRule, label: t('spaces.displayNicknameOnly'), desc: t('spaces.displayNicknameOnlyDesc') },
                          { id: "role_based" as IdentityRule, label: t('spaces.displayRoleBased'), desc: t('spaces.displayRoleBasedDesc') },
                        ]).map(opt => {
                          const active = selectedSpace.identityRule === opt.id || (opt.id === "mixed" && !["real_name", "nickname_only", "role_based"].includes(selectedSpace.identityRule));
                          return (
                            <div key={opt.id}
                              aria-disabled="true"
                              className={`w-full flex flex-col px-3 py-2.5 rounded-xl text-left border ${
                                active
                                  ? "bg-blue-600/20 text-blue-400 border-blue-500/50"
                                  : "bg-gray-800/30 text-gray-600 border-gray-700/40 opacity-50"
                              }`}>
                              <span className="text-xs font-medium">{opt.label}</span>
                              <span className="text-[10px] opacity-70 mt-0.5">{opt.desc}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </SettingsSection>
                  </div>

                  {/* ── Tags ── */}
                  <SettingsSection id="tags" icon={<Tag size={16} />} title={t('spaces.tags')} visible={canSeeSection("tags")} isOpen={settingsOpen["tags"] ?? false} onToggle={() => toggleSection("tags")}>
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5 items-center">
                        {(selectedSpace.tags ?? []).map(tag => (
                          <span key={tag} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50">
                            {tag}
                            <button onClick={() => saveSettings({ ...selectedSpace, tags: (selectedSpace.tags ?? []).filter(t => t !== tag) })}
                              className="hover:text-white transition-colors"><X size={11} /></button>
                          </span>
                        ))}
                        <button onClick={() => setShowSettingsTagPicker(p => !p)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-800 text-gray-500 hover:bg-gray-700 hover:text-gray-300 transition-all flex items-center gap-1">
                          <Plus size={11} /> Tag
                        </button>
                      </div>
                      <AnimatePresence>
                        {showSettingsTagPicker && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                            <div className="bg-gray-800/80 border border-gray-700 rounded-xl p-3 space-y-2">
                              <div className="flex flex-wrap gap-1.5">
                                {SPACE_TAGS.map(tag => {
                                  const active = (selectedSpace.tags ?? []).includes(tag);
                                  return (
                                    <button key={tag}
                                      onClick={() => {
                                        const current = selectedSpace.tags ?? [];
                                        const next = active ? current.filter(t => t !== tag) : [...current, tag];
                                        saveSettings({ ...selectedSpace, tags: next });
                                      }}
                                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
                                        active ? "bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-700 text-gray-500 hover:bg-gray-600"
                                      }`}>
                                      {tag}
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="flex items-center gap-2">
                                <input type="text" value={settingsCustomTag} onChange={e => setSettingsCustomTag(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === "Enter" && settingsCustomTag.trim()) {
                                      const current = selectedSpace.tags ?? [];
                                      if (!current.includes(settingsCustomTag.trim())) saveSettings({ ...selectedSpace, tags: [...current, settingsCustomTag.trim()] });
                                      setSettingsCustomTag("");
                                    }
                                  }}
                                  placeholder={t('spaces.customTag') || "Eigenen Tag erstellen"}
                                  className="flex-1 bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-500 outline-none focus:border-blue-500" />
                                <button onClick={() => {
                                    if (settingsCustomTag.trim()) {
                                      const current = selectedSpace.tags ?? [];
                                      if (!current.includes(settingsCustomTag.trim())) saveSettings({ ...selectedSpace, tags: [...current, settingsCustomTag.trim()] });
                                      setSettingsCustomTag("");
                                    }
                                  }}
                                  disabled={!settingsCustomTag.trim()}
                                  className="p-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-lg transition-colors disabled:opacity-30">
                                  <Plus size={14} />
                                </button>
                              </div>
                              <button onClick={() => setShowSettingsTagPicker(false)} className="w-full text-center text-xs text-gray-500 hover:text-gray-300 pt-1">
                                {t('common.close') || "Schließen"}
                              </button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </SettingsSection>
                    </div>
                  </div>

                  {/* ━━ Gruppe 1.25: Custom Emojis (1172a) ━━
                      Pro Raum eigene Emojis (Vereinslogo, Klassenmaskottchen).
                      Sichtbar wie Banner/Icon-Upload — Founder/Admin oder
                      Custom-Rolle mit „emoji" in visibleSettingsSections. */}
                  {canSeeSection("emoji") && (
                    <div>
                      <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupCustomEmoji')}</p>
                      <div className="rounded-2xl overflow-hidden border border-gray-700/40">
                        <SettingsSection
                          id="emoji"
                          icon={<Smile size={16} />}
                          title={t('spaces.customEmoji_title')}
                          visible={true}
                          isOpen={settingsOpen["emoji"] ?? false}
                          onToggle={() => toggleSection("emoji")}
                        >
                          <p className="text-[11px] text-gray-500 leading-relaxed px-0.5">
                            {t('spaces.customEmoji_subtitle')}
                          </p>
                          <input
                            type="file"
                            ref={emojiFileRef}
                            accept={EMOJI_ACCEPT}
                            className="hidden"
                            onChange={async e => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              setNewEmojiUploadError(null);
                              if (file.size > EMOJI_MAX_BYTES) {
                                setNewEmojiUploadError(t('spaces.customEmoji_errorTooLarge'));
                                return;
                              }
                              const resized = await resizeEmojiImage(file);
                              if (!resized) {
                                setNewEmojiUploadError(t('spaces.customEmoji_errorFormat'));
                                return;
                              }
                              setNewEmojiPreview(resized);
                            }}
                          />
                          {/* Vorhandene Emojis */}
                          {customEmojis.length > 0 && (
                            <div className="grid grid-cols-3 gap-2">
                              {customEmojis.map(em => (
                                <div key={em.id} className="bg-gray-800/50 border border-gray-700/40 rounded-xl p-2 flex flex-col items-center gap-1">
                                  <img src={em.imageData} alt={em.shortcode} className="w-12 h-12 object-contain" />
                                  <span className="text-[10px] text-gray-400 font-mono truncate w-full text-center">:{em.shortcode}:</span>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteEmojiId(em.id)}
                                    className="text-[10px] text-red-400 hover:text-red-300 transition-colors"
                                    aria-label={t('spaces.customEmoji_delete')}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                          {customEmojis.length === 0 && !newEmojiPreview && (
                            <p className="text-[11px] text-gray-600 text-center py-2">{t('spaces.customEmoji_empty')}</p>
                          )}
                          {/* Upload-Formular */}
                          {newEmojiPreview ? (
                            <div className="bg-gray-800/50 border border-blue-500/30 rounded-xl p-3 space-y-2">
                              <div className="flex items-center gap-3">
                                <img src={newEmojiPreview.dataUrl} alt="preview" className="w-12 h-12 object-contain rounded-lg bg-gray-900/50" />
                                <div className="flex-1">
                                  <label className="text-[10px] text-gray-500 px-0.5">{t('spaces.customEmoji_shortcodeLabel')}</label>
                                  <div className="flex items-center gap-1 bg-gray-900/50 border border-gray-700 rounded-lg px-2 py-1.5">
                                    <span className="text-gray-500 text-sm">:</span>
                                    <input
                                      type="text"
                                      value={newEmojiShortcode}
                                      autoFocus
                                      maxLength={32}
                                      onChange={e => setNewEmojiShortcode(e.target.value.toLowerCase())}
                                      placeholder="logo"
                                      className="flex-1 bg-transparent text-sm text-white placeholder-gray-600 focus:outline-none"
                                    />
                                    <span className="text-gray-500 text-sm">:</span>
                                  </div>
                                </div>
                              </div>
                              {newEmojiUploadError && (
                                <p className="text-[10px] text-red-400 px-0.5">{newEmojiUploadError}</p>
                              )}
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const sc = newEmojiShortcode.trim();
                                    if (!EMOJI_SHORTCODE_PATTERN.test(sc)) {
                                      setNewEmojiUploadError(t('spaces.customEmoji_errorShortcode'));
                                      return;
                                    }
                                    if (customEmojis.some(e => e.shortcode === sc)) {
                                      setNewEmojiUploadError(t('spaces.customEmoji_errorDuplicate'));
                                      return;
                                    }
                                    const emoji: SpaceCustomEmoji = {
                                      id: `em-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                                      spaceId: selectedSpace.id,
                                      shortcode: sc,
                                      imageData: newEmojiPreview.dataUrl,
                                      mime: newEmojiPreview.mime,
                                      createdAt: new Date().toISOString(),
                                      createdBy: identity?.aregolandId,
                                    };
                                    const ok = addCustomEmoji(emoji);
                                    if (!ok) {
                                      setNewEmojiUploadError(t('spaces.customEmoji_errorDuplicate'));
                                      return;
                                    }
                                    setNewEmojiShortcode("");
                                    setNewEmojiPreview(null);
                                    setNewEmojiUploadError(null);
                                    // Version bumpen → triggert Sync an Mitglieder
                                    updateSpace(selectedSpace);
                                    onShowToast?.(t('spaces.customEmoji_addedToast', { code: sc }), 'info');
                                  }}
                                  disabled={!newEmojiShortcode.trim()}
                                  className="flex-1 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-all"
                                >
                                  {t('spaces.customEmoji_save')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setNewEmojiPreview(null); setNewEmojiShortcode(""); setNewEmojiUploadError(null); }}
                                  className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-all"
                                >
                                  {t('common.cancel')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => emojiFileRef.current?.click()}
                                className="w-full flex items-center justify-center gap-2 p-2.5 rounded-xl bg-gray-800/50 border border-gray-700/50 border-dashed hover:border-blue-500/50 hover:bg-blue-500/5 transition-all"
                              >
                                <Plus size={14} className="text-gray-500" />
                                <span className="text-xs text-gray-400 font-medium">{t('spaces.customEmoji_addBtn')}</span>
                              </button>
                              {newEmojiUploadError && (
                                <p className="text-[10px] text-red-400 px-0.5">{newEmojiUploadError}</p>
                              )}
                            </>
                          )}
                          <p className="text-[10px] text-gray-600 px-0.5 leading-relaxed">
                            {t('spaces.customEmoji_hint')}
                          </p>
                        </SettingsSection>
                      </div>
                    </div>
                  )}

                  {/* Lösch-Bestätigung als Inline-Bereich (oben sichtbar) */}
                  {deleteEmojiId && canSeeSection("emoji") && (() => {
                    const target = customEmojis.find(e => e.id === deleteEmojiId);
                    if (!target) return null;
                    return (
                      <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-3 space-y-2">
                        <div className="flex items-center gap-3">
                          <img src={target.imageData} alt={target.shortcode} className="w-10 h-10 object-contain" />
                          <div className="flex-1 text-xs">
                            <p className="font-semibold text-red-300">{t('spaces.customEmoji_confirmTitle')}</p>
                            <p className="text-red-200/80">:{target.shortcode}:</p>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              deleteCustomEmoji(selectedSpace.id, target.id);
                              setDeleteEmojiId(null);
                              updateSpace(selectedSpace);
                              onShowToast?.(t('spaces.customEmoji_deletedToast', { code: target.shortcode }), 'warning');
                            }}
                            className="flex-1 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-all"
                          >
                            {t('spaces.customEmoji_confirmDelete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteEmojiId(null)}
                            className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-all"
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ━━ Gruppe 1.5: Features (1170c) — nur Founder/Admin ━━
                      Position: direkt nach „Allgemein", weil das Häkchen-Set die
                      Wirkung aller anderen Sektionen mitprägt (Tabs ein/aus). */}
                  {(() => {
                    const myMember = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId);
                    if (!myMember || !canToggleFeature(selectedSpace, myMember)) return null;
                    const features = selectedSpace.features ?? ALL_FEATURES_ON;
                    const handleToggle = (key: keyof SpaceFeatures) => {
                      const next = !features[key];
                      if (!next && featureHasContent(selectedSpace, key)) {
                        if (!window.confirm(t('spaces.featuresSection_confirmBody'))) return;
                      }
                      saveSettings({ ...selectedSpace, features: { ...features, [key]: next } });
                    };
                    return (
                      <div>
                        <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupFeatures')}</p>
                        <div className="rounded-2xl overflow-hidden border border-gray-700/40">
                          <SettingsSection
                            id="features"
                            icon={<Sparkles size={16} />}
                            title={t('spaces.featuresSection_title')}
                            visible={true}
                            isOpen={settingsOpen["features"] ?? false}
                            onToggle={() => toggleSection("features")}
                          >
                            <p className="text-[11px] text-gray-500 leading-relaxed px-0.5">
                              {t('spaces.featuresSection_subtitle')}
                            </p>
                            {FEATURE_GROUPS.map(group => (
                              <div key={group.titleKey} className="space-y-1.5">
                                <div className="text-[10px] uppercase tracking-wider text-gray-500 px-0.5 font-bold">{t(group.titleKey)}</div>
                                <div className="bg-gray-900/50 border border-gray-700/40 rounded-xl divide-y divide-gray-700/40">
                                  {group.keys.map(key => {
                                    const on = features[key];
                                    return (
                                      <button
                                        key={key}
                                        type="button"
                                        onClick={() => handleToggle(key)}
                                        className="w-full flex items-center gap-3 p-3 hover:bg-gray-800/60 transition-colors text-left"
                                      >
                                        <div className="flex-1 min-w-0">
                                          <div className="text-xs font-bold">{t(`spaces.feature_${key}_label`)}</div>
                                          <div className="text-[10px] text-gray-500 mt-0.5 leading-snug">{t(`spaces.feature_${key}_desc`)}</div>
                                        </div>
                                        <div className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 ${on ? 'bg-blue-600' : 'bg-gray-700'}`}>
                                          <div className={`w-4 h-4 rounded-full bg-white transition-transform ${on ? 'translate-x-4' : 'translate-x-0'}`} />
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </SettingsSection>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ━━ Gruppe 2: Zugang & Sichtbarkeit ━━ */}
                  <div>
                    <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupAccess')}</p>
                    <div className="rounded-2xl overflow-hidden border border-gray-700/40 divide-y divide-gray-700/40">
                  <SettingsSection id="visibility" icon={<Eye size={16} />} title="Sichtbarkeit" visible={canSeeSection("visibility")} isOpen={settingsOpen["visibility"] ?? false} onToggle={() => toggleSection("visibility")}>
                      {/* 1178b: Einbahnstraße — sobald eine öffentliche URL aktiv ist, darf
                          die Sichtbarkeit nicht mehr auf privat zurückgestellt werden.
                          Was server-readable war, lässt sich nicht mehr „ungeheimen". */}
                      {(() => {
                        const urlActive = urlRequest?.status === 'approved';
                        if (!urlActive) return null;
                        return (
                          <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 mb-3">
                            <p className="text-[11px] text-amber-300/90 leading-relaxed">
                              {t('spaces.visibilityLockedByUrl', { defaultValue: 'Dieser Raum hat eine öffentliche URL — Sichtbarkeit kann nicht mehr reduziert werden. Wenn du das willst, lösche den Raum.' })}
                            </p>
                          </div>
                        );
                      })()}
                      <div className="flex gap-2">
                        {([
                          { id: "public" as const, label: "Öffentlich", icon: <Globe size={14} />, desc: "In der Suche sichtbar" },
                          { id: "private" as const, label: "Privat", icon: <EyeOff size={14} />, desc: "Nur per Einladung" },
                        ]).map(opt => {
                          const urlActive = urlRequest?.status === 'approved';
                          // Privat-Button bei aktivem Slug deaktiviert.
                          const disabled = urlActive && opt.id === 'private';
                          return (
                          <button key={opt.id}
                            disabled={disabled}
                            onClick={async () => {
                              if (disabled) return;
                              const updated = { ...selectedSpace, visibility: opt.id };
                              saveSettings(updated);
                              if (opt.id === "public" && identity) {
                                await registerPublicSpace({
                                  space_id: selectedSpace.id,
                                  name: selectedSpace.name,
                                  beschreibung: selectedSpace.description,
                                  sprache: localStorage.getItem('aregoland_language') ?? 'de',
                                  tags: selectedSpace.tags ?? [],
                                  mitgliederzahl: selectedSpace.members.length,
                                  gruender_id: identity.aregolandId,
                                  inactivity_policy: selectedSpace.inactivity_policy ?? 'delete',
                                });
                              } else if (opt.id === "private" && identity) {
                                await unregisterPublicSpace(selectedSpace.id, identity.aregolandId);
                              }
                            }}
                            className={`flex-1 flex flex-col items-center gap-1.5 p-3 rounded-xl border transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                              (selectedSpace.visibility ?? "private") === opt.id
                                ? "border-blue-500/50 bg-blue-500/10 text-blue-400"
                                : "border-gray-700/50 bg-gray-800/50 text-gray-500 hover:border-gray-600"
                            }`}>
                            {opt.icon}
                            <span className="text-xs font-bold">{opt.label}</span>
                            <span className="text-[10px] opacity-70">{opt.desc}</span>
                          </button>
                          );
                        })}
                      </div>

                      {/* Hinweis: welche Daten gemeldet werden */}
                      {(selectedSpace.visibility ?? "private") === "public" && (
                        <div className="space-y-2">
                          <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
                            <p className="text-[10px] font-bold text-blue-400 uppercase tracking-wider mb-1">Gemeldete Daten</p>
                            <p className="text-[11px] text-blue-300/80 leading-relaxed">
                              Name, Beschreibung, Sprache, Tags, Mitgliederzahl und Gründer-ID werden an den Server gemeldet. Keine Chat-Inhalte oder Mitgliederlisten.
                            </p>
                          </div>
                          <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">
                            <p className="text-[10px] font-bold text-amber-400 uppercase tracking-wider mb-1">Inaktivität</p>
                            <p className="text-[11px] text-amber-300/80 leading-relaxed">
                              Nach 30 Tagen ohne Aktivität wird der Space automatisch aus der öffentlichen Liste entfernt. Ein stiller Heartbeat wird alle 3 Tage gesendet.
                            </p>
                          </div>

                          {/* Inaktivitäts-Regelung */}
                          <div className="space-y-1.5">
                            <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider px-1">Bei Inaktivität des Gründers</p>
                            <div className="flex gap-2">
                              {([
                                { id: "delete" as const, label: "Space löschen", desc: "Eintrag wird entfernt" },
                                { id: "transfer" as const, label: "Weitergeben", desc: "An nächstes Mitglied nach Rolle" },
                              ]).map(rule => (
                                <button key={rule.id}
                                  onClick={() => saveSettings({ ...selectedSpace, inactivity_policy: rule.id })}
                                  className={`flex-1 flex flex-col items-center gap-1 p-2.5 rounded-xl border transition-all text-center ${
                                    (selectedSpace.inactivity_policy ?? "delete") === rule.id
                                      ? "border-blue-500/50 bg-blue-500/10 text-blue-400"
                                      : "border-gray-700/50 bg-gray-800/50 text-gray-500 hover:border-gray-600"
                                  }`}>
                                  <span className="text-[11px] font-bold">{rule.label}</span>
                                  <span className="text-[9px] opacity-70">{rule.desc}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                  </SettingsSection>

                  {/* ── Öffentliche URL — Antrag-Flow (Aufgabe 1178a) ── */}
                  <SettingsSection
                    id="publicUrl"
                    icon={<Globe size={16} />}
                    title={t('spaces.publicUrlTitle')}
                    visible={myRole === "founder"}
                    isOpen={settingsOpen["publicUrl"] ?? false}
                    onToggle={() => toggleSection("publicUrl")}
                  >
                    {(() => {
                      const isPublic = (selectedSpace.visibility ?? "private") === "public";
                      const status = urlRequest?.status ?? (urlRequest ? "pending" : null);
                      const issueNumber = urlRequest?.forgejo_issue_number ?? null;
                      const slug = urlRequest?.slug_wish ?? null;
                      return (
                        <div className="space-y-4">
                          {/* Status-Anzeige */}
                          {urlRequestLoading && !urlRequest && (
                            <div className="flex items-center gap-2 bg-gray-900/50 rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-gray-500 animate-pulse" />
                              <p className="text-sm text-gray-400">{t('spaces.publicUrlStatusLoading')}</p>
                            </div>
                          )}
                          {!urlRequestLoading && !urlRequest && (
                            <div className="flex items-center gap-3 bg-gray-900/50 rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-gray-500" />
                              <div>
                                <p className="text-sm font-medium">{t('spaces.publicUrlStatusNone')}</p>
                                <p className="text-[10px] text-gray-500">{t('spaces.publicUrlStatusNoneHint')}</p>
                              </div>
                            </div>
                          )}
                          {urlRequest && status === "pending" && (
                            <div className="flex items-center gap-3 bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-amber-400" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-amber-300">{t('spaces.publicUrlStatusPending', { number: issueNumber ?? '–' })}</p>
                                <p className="text-[10px] text-amber-300/70 truncate">{t('spaces.publicUrlStatusPendingHint', { slug: slug ?? '' })}</p>
                              </div>
                              {urlRequest.html_url && (
                                <button
                                  onClick={() => window.open(urlRequest.html_url!, '_blank')}
                                  className="shrink-0 text-[10px] font-medium text-amber-300 hover:text-amber-200 underline"
                                >
                                  {t('spaces.publicUrlOpenIssue')}
                                </button>
                              )}
                            </div>
                          )}
                          {urlRequest && status === "approved" && slug && (
                            <div className="space-y-2">
                              <div className="flex items-center gap-3 bg-green-500/10 border border-green-500/20 rounded-xl p-3">
                                <div className="w-3 h-3 rounded-full bg-green-400" />
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-medium text-green-300">{t('spaces.publicUrlStatusActive')}</p>
                                  <p className="text-[10px] text-green-300/70 font-mono truncate">aregoland.eu/{slug}</p>
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <button
                                  onClick={() => {
                                    navigator.clipboard?.writeText(`https://aregoland.eu/${slug}`);
                                    onShowToast?.(t('spaces.publicUrlCopied'));
                                  }}
                                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 rounded-xl transition-all text-xs flex items-center justify-center gap-2"
                                >
                                  <Copy size={12} />
                                  {t('spaces.publicUrlCopyUrl')}
                                </button>
                                <button
                                  onClick={() => window.open(`https://aregoland.eu/${slug}`, '_blank')}
                                  className="flex-1 bg-blue-600 hover:bg-blue-500 text-white font-medium py-2 rounded-xl transition-all text-xs flex items-center justify-center gap-2"
                                >
                                  <Globe size={12} />
                                  {t('spaces.publicUrlOpenWeb')}
                                </button>
                              </div>
                            </div>
                          )}
                          {/* 1178b: Antrag abgelehnt — Status + Grund, neuer Antrag möglich */}
                          {urlRequest && status === "rejected" && (
                            <div className="flex items-start gap-3 bg-red-500/10 border border-red-500/20 rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-red-400 mt-1 shrink-0" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-red-300">
                                  {t('spaces.publicUrlStatusRejected', { defaultValue: 'Antrag abgelehnt' })}
                                </p>
                                {urlRequest.rejection_reason ? (
                                  <p className="text-[11px] text-red-300/80 leading-relaxed mt-0.5">{urlRequest.rejection_reason}</p>
                                ) : (
                                  <p className="text-[10px] text-red-300/60 leading-relaxed mt-0.5">
                                    {t('spaces.publicUrlStatusRejectedHint', { defaultValue: 'Du kannst einen neuen Antrag stellen.' })}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Erklärung */}
                          <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
                            <p className="text-xs text-blue-300/80 leading-relaxed">{t('spaces.publicUrlExplanation')}</p>
                          </div>

                          {/* Antrag-Button-Bereich (kein laufender Antrag ODER vorheriger
                              wurde abgelehnt — 1178b: Reject macht den Slug wieder frei,
                              also darf der Gründer einen neuen Antrag stellen). */}
                          {(!urlRequest || status === "rejected") && (
                            <>
                              {!isPublic && (
                                <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 space-y-2">
                                  <p className="text-xs text-amber-300/90 leading-relaxed">{t('spaces.publicUrlNotPublicHint')}</p>
                                  <button
                                    onClick={() => toggleSection("visibility")}
                                    className="text-[11px] font-medium text-amber-300 hover:text-amber-200 underline"
                                  >
                                    {t('spaces.publicUrlGoToVisibility')}
                                  </button>
                                </div>
                              )}
                              <button
                                disabled={!isPublic}
                                onClick={() => {
                                  setUrlSlug("");
                                  setUrlSlugStatus("idle");
                                  setUrlName("");
                                  setUrlStreet("");
                                  setUrlPlz("");
                                  setUrlCity("");
                                  setUrlCountry("Deutschland");
                                  setUrlContact("");
                                  setUrlNotes("");
                                  setUrlDisclaimer(false);
                                  setUrlSheetOpen(true);
                                }}
                                className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium py-2.5 rounded-xl transition-all text-sm flex items-center justify-center gap-2"
                              >
                                <Send size={14} />
                                {t('spaces.publicUrlRequestButton')}
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })()}
                  </SettingsSection>

                  {/* ── Externer Kalender-Feed (Aufgabe 1161) ── */}
                  <SettingsSection
                    id="caldav"
                    icon={<Rss size={16} />}
                    title={t('spaces.caldavFeedTitle')}
                    visible={canSeeSection("visibility") && (selectedSpace.visibility ?? "private") === "public"}
                    isOpen={settingsOpen["caldav"] ?? false}
                    onToggle={() => {
                      const willOpen = !settingsOpen["caldav"];
                      toggleSection("caldav");
                      if (willOpen && identity && (selectedSpace.visibility ?? "private") === "public") {
                        // Beim Aufklappen: idempotent fragen, ob ein Token existiert.
                        // Server liefert den bestehenden Token oder erzeugt einen frischen.
                        setCaldavLoading(true);
                        // Bewusst KEIN regenerate=true beim Aufklappen — sonst würde
                        // jedes Öffnen die laufenden Drittanbieter-Abos zerstören.
                        // Stattdessen: wir wissen vorher nicht, ob der Token existiert.
                        // Lösung: erst lokal cachen (sessionStorage) — wenn nichts da
                        // ist, leer lassen und auf den „Aktivieren"-Klick warten.
                        try {
                          const cached = sessionStorage.getItem(`aregoland_caldav_${selectedSpace.id}`);
                          setCaldavToken(cached || null);
                        } catch { setCaldavToken(null); }
                        setCaldavLoading(false);
                      }
                    }}
                  >
                    <p className="text-[11px] text-gray-400 leading-relaxed">
                      {t('spaces.caldavFeedDesc')}
                    </p>
                    {!caldavToken && (
                      <button
                        disabled={caldavLoading || !identity}
                        onClick={async () => {
                          if (!identity) return;
                          setCaldavLoading(true);
                          const token = await enableCaldavToken(selectedSpace.id, identity.aregolandId, false);
                          setCaldavLoading(false);
                          if (token) {
                            setCaldavToken(token);
                            try { sessionStorage.setItem(`aregoland_caldav_${selectedSpace.id}`, token); } catch {}
                            onShowToast?.(t('spaces.caldavFeedEnabledToast'), 'info');
                          } else {
                            onShowToast?.(t('spaces.caldavFeedError'), 'warning');
                          }
                        }}
                        className="w-full py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-300 text-sm font-semibold hover:bg-blue-500/20 transition-colors disabled:opacity-50"
                      >
                        {caldavLoading ? '…' : t('spaces.caldavFeedEnable')}
                      </button>
                    )}
                    {caldavToken && (
                      <div className="space-y-2">
                        <div className="bg-gray-800/60 border border-gray-700/50 rounded-xl p-3">
                          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">{t('spaces.caldavFeedUrlLabel')}</p>
                          <p className="text-[11px] font-mono text-blue-300 break-all leading-snug select-all">
                            {buildCaldavFeedUrl(selectedSpace.id, caldavToken)}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={async () => {
                              const url = buildCaldavFeedUrl(selectedSpace.id, caldavToken);
                              try {
                                await navigator.clipboard.writeText(url);
                                setCaldavCopied(true);
                                onShowToast?.(t('spaces.caldavFeedCopied'), 'info');
                                setTimeout(() => setCaldavCopied(false), 2000);
                              } catch {
                                onShowToast?.(t('spaces.caldavFeedCopyError'), 'warning');
                              }
                            }}
                            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-300 text-[12px] font-semibold hover:bg-blue-500/20 transition-colors"
                          >
                            {caldavCopied ? <Check size={14} /> : <Copy size={14} />}
                            {caldavCopied ? t('spaces.caldavFeedCopiedShort') : t('spaces.caldavFeedCopyBtn')}
                          </button>
                          <button
                            disabled={caldavLoading || !identity}
                            onClick={async () => {
                              if (!identity) return;
                              if (!window.confirm(t('spaces.caldavFeedRegenerateConfirm'))) return;
                              setCaldavLoading(true);
                              const token = await enableCaldavToken(selectedSpace.id, identity.aregolandId, true);
                              setCaldavLoading(false);
                              if (token) {
                                setCaldavToken(token);
                                try { sessionStorage.setItem(`aregoland_caldav_${selectedSpace.id}`, token); } catch {}
                                onShowToast?.(t('spaces.caldavFeedRegenerated'), 'info');
                              } else {
                                onShowToast?.(t('spaces.caldavFeedError'), 'warning');
                              }
                            }}
                            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[12px] font-semibold hover:bg-amber-500/20 transition-colors disabled:opacity-50"
                          >
                            <RotateCcw size={14} />
                            {t('spaces.caldavFeedRegenerate')}
                          </button>
                        </div>
                        <button
                          disabled={caldavLoading || !identity}
                          onClick={async () => {
                            if (!identity) return;
                            if (!window.confirm(t('spaces.caldavFeedDisableConfirm'))) return;
                            setCaldavLoading(true);
                            const ok = await disableCaldavToken(selectedSpace.id, identity.aregolandId);
                            setCaldavLoading(false);
                            if (ok) {
                              setCaldavToken(null);
                              try { sessionStorage.removeItem(`aregoland_caldav_${selectedSpace.id}`); } catch {}
                              onShowToast?.(t('spaces.caldavFeedDisabledToast'), 'info');
                            } else {
                              onShowToast?.(t('spaces.caldavFeedError'), 'warning');
                            }
                          }}
                          className="w-full py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[12px] font-semibold hover:bg-rose-500/20 transition-colors disabled:opacity-50"
                        >
                          {t('spaces.caldavFeedDisable')}
                        </button>
                      </div>
                    )}
                    <div className="bg-blue-500/5 border border-blue-500/20 rounded-xl p-3">
                      <p className="text-[10px] font-bold text-blue-400 uppercase tracking-wider mb-1">{t('spaces.caldavFeedHowToTitle')}</p>
                      <p className="text-[11px] text-blue-300/80 leading-relaxed whitespace-pre-line">
                        {t('spaces.caldavFeedHowToBody')}
                      </p>
                    </div>
                  </SettingsSection>

                  {/* ── Menschen (Floating + Benachrichtigungen) ── */}
                  <div>
                  <SettingsSection id="menschen" icon={<Users size={16} />} title={t('spaces.menschenSection')} visible={canSeeSection("visibility")} isOpen={settingsOpen["menschen"] ?? false} onToggle={() => toggleSection("menschen")}>
                    {(() => {
                      const floating = getRoomFloatingSettings(selectedSpace.id);
                      return (
                        <div className="space-y-3">
                          {/* In Hauptliste zeigen */}
                          <div className="flex items-start gap-3 p-3 bg-gray-800/50 rounded-xl border border-gray-700/50">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-white">{t('spaces.menschenShowInList')}</p>
                              <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.menschenShowInListDesc')}</p>
                            </div>
                            <button
                              role="switch"
                              aria-checked={floating.showInMenschen}
                              onClick={() => {
                                setRoomFloatingSettings(selectedSpace.id, { showInMenschen: !floating.showInMenschen });
                                onShowToast?.("Änderung gespeichert", "info");
                                setSettingsOpen(prev => ({ ...prev }));
                              }}
                              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${floating.showInMenschen ? 'bg-blue-500' : 'bg-gray-700'}`}
                              title={t('spaces.menschenShowInList')}
                            >
                              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${floating.showInMenschen ? 'translate-x-5' : ''}`} />
                            </button>
                          </div>

                          {/* Benachrichtigungen */}
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider px-1">{t('spaces.menschenNotifications')}</p>
                            {([
                              { id: "all" as RoomNotificationsMode, label: t('spaces.menschenNotifAll'), desc: t('spaces.menschenNotifAllDesc'), icon: <Bell size={14} /> },
                              { id: "mentions" as RoomNotificationsMode, label: t('spaces.menschenNotifMentions'), desc: t('spaces.menschenNotifMentionsDesc'), icon: <AtSign size={14} /> },
                              { id: "muted" as RoomNotificationsMode, label: t('spaces.menschenNotifMuted'), desc: t('spaces.menschenNotifMutedDesc'), icon: <BellOff size={14} /> },
                            ]).map(opt => {
                              const active = floating.notifications === opt.id;
                              return (
                                <button key={opt.id}
                                  onClick={() => {
                                    setRoomFloatingSettings(selectedSpace.id, { notifications: opt.id });
                                    onShowToast?.("Änderung gespeichert", "info");
                                    setSettingsOpen(prev => ({ ...prev }));
                                  }}
                                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all border ${active ? "bg-blue-600/20 text-blue-400 border-blue-500/50" : "bg-gray-800/50 text-gray-400 border-gray-700/50 hover:bg-gray-800"}`}>
                                  <div className={active ? "text-blue-400" : "text-gray-500"}>{opt.icon}</div>
                                  <div className="flex-1 min-w-0">
                                    <span className="text-xs font-medium block">{opt.label}</span>
                                    <span className="text-[10px] opacity-70 block mt-0.5">{opt.desc}</span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {/* 1021i: Anruf-Knöpfe verstecken */}
                          <div className="flex items-start gap-3 p-3 bg-gray-800/50 rounded-xl border border-gray-700/50">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-white">{t('spaces.menschenHideCalls')}</p>
                              <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.menschenHideCallsDesc')}</p>
                            </div>
                            <button
                              role="switch"
                              aria-checked={floating.hideCallButtons}
                              onClick={() => {
                                setRoomFloatingSettings(selectedSpace.id, { hideCallButtons: !floating.hideCallButtons });
                                onShowToast?.("Änderung gespeichert", "info");
                                setSettingsOpen(prev => ({ ...prev }));
                              }}
                              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${floating.hideCallButtons ? 'bg-blue-500' : 'bg-gray-700'}`}
                              title={t('spaces.menschenHideCalls')}
                            >
                              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${floating.hideCallButtons ? 'translate-x-5' : ''}`} />
                            </button>
                          </div>

                          {/* 1021i: Mein Kind hier mit drin (aktiviert 1021l-Schutz) */}
                          <div className="flex items-start gap-3 p-3 bg-gray-800/50 rounded-xl border border-gray-700/50">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-white">{t('spaces.menschenChildMode')}</p>
                              <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.menschenChildModeDesc')}</p>
                            </div>
                            <button
                              role="switch"
                              aria-checked={floating.childMode}
                              onClick={() => {
                                setRoomFloatingSettings(selectedSpace.id, { childMode: !floating.childMode });
                                onShowToast?.("Änderung gespeichert", "info");
                                setSettingsOpen(prev => ({ ...prev }));
                              }}
                              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${floating.childMode ? 'bg-pink-500' : 'bg-gray-700'}`}
                              title={t('spaces.menschenChildMode')}
                            >
                              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${floating.childMode ? 'translate-x-5' : ''}`} />
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </SettingsSection>
                  </div>

                  {/* ── QR-Code ── */}
                  {canSeeSection("invite") && (
                    <div className="overflow-hidden">
                      <button
                        onClick={() => {
                          if (!settingsInviteOpen) handleOpenInvite();
                          else setSettingsInviteOpen(false);
                        }}
                        className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-gray-800/50 transition-colors"
                      >
                        <div className="text-gray-400"><QrCode size={16} /></div>
                        <span className="text-sm font-semibold text-white flex-1 text-left">QR-Code</span>
                        <ChevronDown size={14} className={`transition-all ${settingsInviteOpen ? "rotate-180 text-blue-400" : "text-gray-600"}`} />
                      </button>

                      <AnimatePresence>
                        {settingsInviteOpen && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="space-y-3">
                              {/* Rolle + Gültigkeit */}
                              <div className="flex gap-3">
                                <div className="flex-1 space-y-1.5">
                                  <label className="text-[10px] font-medium text-gray-500 px-1">{t('spaces.inviteAs')}</label>
                                  <select
                                    value={inviteRole}
                                    onChange={e => { const r = e.target.value as SpaceRole; setInviteRole(r); regenerateInvite(r); }}
                                    className="w-full bg-gray-800/50 border border-gray-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 transition-all appearance-none cursor-pointer"
                                    style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 10px center" }}
                                  >
                                    {INVITABLE_ROLES.map(({ role }) => (
                                      <option key={role} value={role}>{t(`spaces.role_${role}`)}</option>
                                    ))}
                                  </select>
                                </div>
                                <div className="flex-1 space-y-1.5">
                                  <label className="text-[10px] font-medium text-gray-500 px-1">{t('spaces.inviteTtl')}</label>
                                  <select
                                    value={inviteTtlId}
                                    onChange={e => {
                                      const id = e.target.value;
                                      if (id === "unlimited" && isHighRole(inviteRole)) return;
                                      setInviteTtlId(id);
                                      if (id !== "custom") regenerateInvite(undefined, id);
                                    }}
                                    className="w-full bg-gray-800/50 border border-gray-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 transition-all appearance-none cursor-pointer"
                                    style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 10px center" }}
                                  >
                                    {INVITE_TTLS.map(ttl => {
                                      const disabled = ttl.id === "unlimited" && isHighRole(inviteRole);
                                      return (
                                        <option key={ttl.id} value={ttl.id} disabled={disabled}>
                                          {t(`spaces.ttl_${ttl.id}`)}{disabled ? ` (${t('spaces.ttlMaxForRole')})` : ""}
                                        </option>
                                      );
                                    })}
                                  </select>
                                </div>
                              </div>

                              {/* Custom TTL */}
                              {inviteTtlId === "custom" && (
                                <div className="flex items-center gap-2">
                                  <input type="number" min={1} max={customTtlUnit === "hours" ? 720 : 365}
                                    value={customTtlValue} onChange={e => setCustomTtlValue(e.target.value)}
                                    onBlur={() => regenerateInvite(undefined, "custom")}
                                    className="w-20 bg-gray-800/50 border border-gray-700 rounded-xl px-2 py-2 text-xs text-white text-center focus:outline-none focus:border-blue-500 transition-all" />
                                  <select value={customTtlUnit}
                                    onChange={e => { setCustomTtlUnit(e.target.value as "hours" | "days"); setTimeout(() => regenerateInvite(undefined, "custom"), 0); }}
                                    className="bg-gray-800/50 border border-gray-700 rounded-xl px-2 py-2 text-xs text-white focus:outline-none focus:border-blue-500 transition-all appearance-none cursor-pointer"
                                    style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 8px center", paddingRight: "24px" }}>
                                    <option value="hours">{t('spaces.ttlHours')}</option>
                                    <option value="days">{t('spaces.ttlDays')}</option>
                                  </select>
                                </div>
                              )}

                              {isHighRole(inviteRole) && (
                                <p className="text-[10px] text-yellow-400/70 px-1">{t('spaces.ttlMaxForRole')}</p>
                              )}

                              {/* QR-Code */}
                              {inviteEncoded && (
                                <div className="flex flex-col items-center">
                                  <div className="bg-white p-4 rounded-2xl shadow-xl">
                                    <QRCodeSvg value={inviteEncoded} size={180} bgColor="#fff" fgColor="#111827" />
                                  </div>
                                  <div className="mt-2 flex items-center gap-1.5 text-xs text-gray-400">
                                    <Clock size={12} />
                                    <span>{t('spaces.inviteValidFor', { time: getInviteTtlLabel() })}</span>
                                  </div>
                                </div>
                              )}

                              {/* Kurzcode */}
                              <div className="bg-gray-800/60 border border-gray-700 rounded-2xl p-3">
                                <div className="flex items-center justify-between mb-2">
                                  <div className="flex items-center gap-1.5">
                                    <Hash size={13} className="text-blue-400" />
                                    <span className="text-xs font-semibold text-white">Kurzcode</span>
                                    <span className="text-[10px] text-gray-500">— 1h gültig, einmalig</span>
                                  </div>
                                </div>
                                {inviteCodeLoading ? (
                                  <div className="flex justify-center py-2">
                                    <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                                  </div>
                                ) : inviteShortCode ? (
                                  <div className="flex items-center justify-between bg-gray-900/60 rounded-xl px-4 py-2.5">
                                    <span className="text-xl font-mono font-bold tracking-[0.3em] text-blue-300">{inviteShortCode}</span>
                                    <button
                                      onClick={async () => {
                                        await navigator.clipboard.writeText(inviteShortCode);
                                        setInviteCodeCopied(true);
                                        setTimeout(() => setInviteCodeCopied(false), 2000);
                                      }}
                                      className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-700 rounded-lg transition-all"
                                    >
                                      {inviteCodeCopied ? <Check size={14} className="text-green-400" /> : <Copy size={14} />}
                                    </button>
                                  </div>
                                ) : (
                                  <p className="text-[10px] text-gray-600 text-center">Server nicht erreichbar</p>
                                )}
                              </div>

                              {/* Teilen + Deaktivieren */}
                              <div className="flex gap-2">
                                <button
                                  onClick={async () => {
                                    if (navigator.share) {
                                      try {
                                        await navigator.share({ title: selectedSpace.name, text: t('spaces.inviteShareText', { name: selectedSpace.name }), url: `https://aregoland.de/?invite=${encodeURIComponent(inviteEncoded)}` });
                                      } catch { /* cancelled */ }
                                    } else {
                                      await navigator.clipboard.writeText(inviteEncoded);
                                    }
                                  }}
                                  className="flex-1 bg-blue-600 hover:bg-blue-500 text-white font-bold py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 text-sm"
                                >
                                  <Share2 size={16} />
                                  {t('common.share')}
                                </button>
                                <button
                                  onClick={() => { setInviteEncoded(""); setInviteShortCode(""); setSettingsInviteOpen(false); }}
                                  className="px-3 bg-red-600/20 hover:bg-red-600/30 text-red-400 font-bold py-2.5 rounded-xl transition-all flex items-center justify-center border border-red-500/30"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}
                    </div>
                  </div>

                  {/* ━━ Gruppe 3: FSK ━━ */}
                  {myRole === "founder" && (
                    <div>
                      <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupFsk')}</p>
                      <div className="rounded-2xl overflow-hidden border border-gray-700/40 divide-y divide-gray-700/40">
                        <SettingsSection id="spaceFsk" icon={<Shield size={16} />} title={t('spaces.protectionRequestTitle')} visible={myRole === "founder"} isOpen={settingsOpen["spaceFsk"] ?? false} onToggle={() => toggleSection("spaceFsk")}>
                          <div className="space-y-4">
                            {/* 1266: Aktueller Status aller Schutz-Schalter — kompakte Übersicht */}
                            <div className="bg-gray-900/50 rounded-xl p-3 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-gray-500">FSK-Stufe</span>
                                <span className="font-medium text-white">FSK {selectedSpace.fsk}</span>
                              </div>
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-gray-500">{t('spaces.displayNameRule')}</span>
                                <span className="font-medium text-white">{selectedSpace.identityRule === "nickname_only" ? t('spaces.displayNicknameOnly') : selectedSpace.identityRule === "real_name" ? t('spaces.displayRealName') : selectedSpace.identityRule === "role_based" ? t('spaces.displayRoleBased') : t('spaces.displayMixed')}</span>
                              </div>
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-gray-500">FSK-Modul</span>
                                <span className="font-medium text-white">{(selectedSpace.features?.fsk ?? true) ? '✓ an' : '✕ aus'}</span>
                              </div>
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-gray-500">Identitäts-Regel-Modul</span>
                                <span className="font-medium text-white">{(selectedSpace.features?.identityRule ?? true) ? '✓ an' : '✕ aus'}</span>
                              </div>
                            </div>

                            {/* Erklaerung */}
                            <div className="bg-orange-500/10 border border-orange-500/20 rounded-xl p-3">
                              <p className="text-xs text-orange-300/80 leading-relaxed">{t('spaces.protectionExplanation')}</p>
                            </div>

                            {/* Antrag-Formular */}
                            {!fskAntragSent && (
                              <div className="space-y-3">
                                <p className="text-xs font-medium text-gray-400 uppercase tracking-wider">{t('spaces.protectionApplicationTitle')}</p>

                                {/* Schalter-Picker */}
                                <div className="space-y-1">
                                  <label className="text-[11px] text-gray-500">{t('spaces.protectionFieldLabel')}</label>
                                  <div className="grid grid-cols-2 gap-2">
                                    {([
                                      { id: "fsk" as ProtectionField, label: t('spaces.protectionFieldFsk') },
                                      { id: "identityRule" as ProtectionField, label: t('spaces.protectionFieldIdentityRule') },
                                      { id: "featureFsk" as ProtectionField, label: t('spaces.protectionFieldFeatureFsk') },
                                      { id: "featureIdentityRule" as ProtectionField, label: t('spaces.protectionFieldFeatureIdentityRule') },
                                    ]).map(opt => (
                                      <button key={opt.id} onClick={() => setProtectionField(opt.id)}
                                        className={`py-2 px-3 rounded-xl text-[11px] font-medium transition-all text-left ${protectionField === opt.id ? 'bg-blue-500/20 text-blue-300 ring-2 ring-blue-500' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}>
                                        {opt.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>

                                {/* Zielwert je nach Schalter */}
                                <div className="space-y-1">
                                  <label className="text-[11px] text-gray-500">{t('spaces.protectionTargetLabel')}</label>
                                  {protectionField === "fsk" && (
                                    <div className="grid grid-cols-3 gap-2">
                                      {([6, 12, 16] as const).map(level => (
                                        <button key={level} onClick={() => setFskAntragStufe(level)} className={`py-2 rounded-xl text-sm font-bold transition-all ${fskAntragStufe === level ? (level === 6 ? 'bg-green-500/20 text-green-400 ring-2 ring-green-500' : level === 12 ? 'bg-yellow-500/20 text-yellow-400 ring-2 ring-yellow-500' : 'bg-orange-500/20 text-orange-400 ring-2 ring-orange-500') : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}>
                                          FSK {level}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  {protectionField === "identityRule" && (
                                    <div className="grid grid-cols-1 gap-1.5">
                                      {([
                                        { id: "mixed" as IdentityRule, label: t('spaces.displayMixed') },
                                        { id: "real_name" as IdentityRule, label: t('spaces.displayRealName') },
                                        { id: "role_based" as IdentityRule, label: t('spaces.displayRoleBased') },
                                      ]).map(opt => (
                                        <button key={opt.id} onClick={() => setProtectionTargetIdentityRule(opt.id)}
                                          className={`py-2 px-3 rounded-xl text-xs font-medium transition-all text-left ${protectionTargetIdentityRule === opt.id ? 'bg-blue-500/20 text-blue-300 ring-2 ring-blue-500' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}>
                                          {opt.label}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  {(protectionField === "featureFsk" || protectionField === "featureIdentityRule") && (
                                    <div className="bg-gray-800 rounded-xl px-3 py-2 text-xs text-gray-300">{t('spaces.protectionTargetFeatureOff')}</div>
                                  )}
                                </div>

                                {/* Institutions-Felder */}
                                <div className="space-y-1">
                                  <label className="text-[11px] text-gray-500">{t('spaces.fskInstitution')}</label>
                                  <input type="text" value={fskAntragInstitution} onChange={e => setFskAntragInstitution(e.target.value)} placeholder={t('spaces.fskInstitutionPlaceholder')} className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] text-gray-500">{t('spaces.fskWebsite')}</label>
                                  <input type="url" value={fskAntragWebsite} onChange={e => setFskAntragWebsite(e.target.value)} placeholder="https://..." className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] text-gray-500">{t('spaces.fskEmail')}</label>
                                  <input type="email" value={fskAntragEmail} onChange={e => setFskAntragEmail(e.target.value)} placeholder="kontakt@institution.de" className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] text-gray-500">{t('spaces.protectionJustification')}</label>
                                  <textarea value={protectionJustification} onChange={e => setProtectionJustification(e.target.value)} placeholder={t('spaces.protectionJustificationPlaceholder')} rows={3} className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all resize-none" />
                                </div>

                                <button
                                  disabled={!fskAntragInstitution.trim() || !fskAntragEmail.trim() || !protectionJustification.trim()}
                                  onClick={async () => {
                                    // 1266: Generisches Issue-Schema. `field` ist der Schutz-Schalter,
                                    // `target_value` der Wunsch-Wert (FSK-Stufe / IdentityRule / "off").
                                    // Label `schutz-antrag` löst den bisherigen `fsk-antrag`-Pfad ab —
                                    // FSK-Senkung ist nur einer der Schalter, alle laufen denselben Weg.
                                    const targetValue =
                                      protectionField === "fsk" ? `FSK ${fskAntragStufe}` :
                                      protectionField === "identityRule" ? (protectionTargetIdentityRule === "real_name" ? t('spaces.displayRealName') : protectionTargetIdentityRule === "role_based" ? t('spaces.displayRoleBased') : t('spaces.displayMixed')) :
                                      t('spaces.protectionTargetFeatureOff');
                                    const fieldLabel =
                                      protectionField === "fsk" ? t('spaces.protectionFieldFsk') :
                                      protectionField === "identityRule" ? t('spaces.protectionFieldIdentityRule') :
                                      protectionField === "featureFsk" ? t('spaces.protectionFieldFeatureFsk') :
                                      t('spaces.protectionFieldFeatureIdentityRule');
                                    const title = `Schutz-Antrag: ${selectedSpace.name} → ${fieldLabel} (${targetValue})`;
                                    const body = [
                                      `| Feld | Wert |`,
                                      `|------|------|`,
                                      `| **Space** | ${selectedSpace.name} |`,
                                      `| **Space-ID** | \`${selectedSpace.id}\` |`,
                                      `| **Gründer-ID** | \`${selectedSpace.founderId}\` |`,
                                      `| **Schalter** | \`${protectionField}\` (${fieldLabel}) |`,
                                      `| **Zielwert** | ${targetValue} |`,
                                      `| **Institution** | ${fskAntragInstitution} |`,
                                      `| **Webseite** | ${fskAntragWebsite || '—'} |`,
                                      `| **E-Mail** | ${fskAntragEmail} |`,
                                      `| **Begründung** | ${protectionJustification} |`,
                                      `| **Datum** | ${new Date().toISOString()} |`,
                                    ].join('\n');
                                    try {
                                      const res = await fetch('https://forgejo.aregoland.de/api/v1/repos/aregoland/aregoland/issues', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${(window as any).__AREGO_FORGEJO_TOKEN ?? ''}` },
                                        body: JSON.stringify({ title, body, labels: ['schutz-antrag'] }),
                                      });
                                      if (!res.ok) throw new Error();
                                    } catch {
                                      const params = new URLSearchParams({ title, body, labels: 'schutz-antrag' });
                                      window.open(`https://forgejo.aregoland.de/aregoland/aregoland/issues/new?${params.toString()}`, '_blank');
                                    }
                                    setFskAntragSent(true);
                                    onShowToast?.(t('spaces.fskApplicationSentToast'));
                                  }}
                                  className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium py-2.5 rounded-xl transition-all text-sm flex items-center justify-center gap-2"
                                >
                                  <Send size={14} />
                                  {t('spaces.fskSendApplication')}
                                </button>
                              </div>
                            )}

                            {fskAntragSent && (
                              <div className="bg-green-500/10 border border-green-500/20 rounded-xl p-3 flex gap-2">
                                <Check size={16} className="text-green-400 shrink-0 mt-0.5" />
                                <p className="text-xs text-green-300/80">{t('spaces.fskApplicationSent')}</p>
                              </div>
                            )}

                            {/* Freischaltcode eingeben */}
                            <div className="space-y-2 pt-2 border-t border-gray-700/50">
                              <p className="text-xs font-medium text-gray-400 uppercase tracking-wider">{t('spaces.fskActivationTitle')}</p>
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={fskFreischaltcode}
                                  onChange={e => setFskFreischaltcode(e.target.value.toUpperCase())}
                                  placeholder={t('spaces.fskCodePlaceholder')}
                                  className="flex-1 bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-green-500 transition-all font-mono tracking-wider"
                                />
                                <button
                                  disabled={!fskFreischaltcode.trim()}
                                  onClick={async () => {
                                    const result = await redeemFskCode(selectedSpace.id, fskFreischaltcode.trim());
                                    if (result) {
                                      const updated = { ...selectedSpace, fsk: result.fsk_stufe as FskLevel };
                                      updateSpace(updated);
                                      setFskFreischaltcode("");
                                      onShowToast?.(t('spaces.fskActivated'));
                                    } else {
                                      onShowToast?.(t('spaces.fskInvalidCode'), 'warning');
                                    }
                                  }}
                                  className="bg-green-600 hover:bg-green-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium px-4 py-2 rounded-xl transition-all text-sm"
                                >
                                  {t('spaces.fskActivate')}
                                </button>
                              </div>
                              <p className="text-[10px] text-gray-600">{t('spaces.fskCodeHint')}</p>
                            </div>
                          </div>
                        </SettingsSection>
                      </div>
                    </div>
                  )}

                  {/* ━━ Gruppe 4: Verwaltung ━━ */}
                  <div>
                    <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupManagement')}</p>
                    <div className="rounded-2xl overflow-hidden border border-gray-700/40 divide-y divide-gray-700/40">
                  {/* Mitglieder-Verwaltung lebt seit 1159a im Mitglieder-Tab (Manager-Pattern). */}

                  {/* ── Chats verwalten ── */}
                  <div>
                  <SettingsSection id="chats" icon={<MessageCircle size={16} />} title={t('spaces.manageChats')} visible={canSeeSection("chats")} isOpen={settingsOpen["chats"] ?? false} onToggle={() => toggleSection("chats")}>
                    {/* Create Channel button */}
                      {!showCreateChannel && (
                        <button onClick={() => setShowCreateChannel(true)}
                          className="w-full flex items-center gap-2 p-2.5 rounded-xl bg-gray-800/50 border border-gray-700/50 border-dashed hover:border-blue-500/50 hover:bg-blue-500/5 transition-all">
                          <Plus size={16} className="text-gray-500" />
                          <span className="text-xs text-gray-400 font-medium">{t('spaces.createChat')}</span>
                        </button>
                      )}

                      {/* Create Channel form */}
                      <AnimatePresence>
                        {showCreateChannel && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                            <div className="bg-gray-800/50 border border-blue-500/30 rounded-xl p-4 space-y-3">
                              <div className="flex items-center justify-between">
                                <h4 className="text-sm font-bold">{editingChannelId ? t('spaces.editChat') : t('spaces.createChat')}</h4>
                                <button onClick={() => { setShowCreateChannel(false); setEditingChannelId(null); setChannelName(""); }} className="p-1 text-gray-500 hover:text-white"><X size={18} /></button>
                              </div>
                              <input type="text" value={channelName} onChange={e => setChannelName(e.target.value)} placeholder={t('spaces.chatNamePlaceholder')} autoFocus
                                className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
                              {(() => {
                                // 1173b: founder/admin sind jetzt normale Picker-Optionen
                                // (kein Auto-Insert mehr). Wer Sicht-Zugriff will, muss seine
                                // Rolle hier explizit auswählen — Privacy by Design.
                                const allRoles: { id: string; label: string; color: string }[] = [
                                  { id: "founder", label: t('spaces.role_founder'), color: ROLE_COLORS.founder.text },
                                  { id: "admin", label: t('spaces.role_admin'), color: ROLE_COLORS.admin.text },
                                  { id: "guest", label: t('spaces.role_guest'), color: ROLE_COLORS.guest.text },
                                  ...(selectedSpace.customRoles ?? []).map(cr => ({ id: cr.name, label: cr.name, color: cr.color })),
                                ];
                                const hasAnyRead = channelReadRoles.size > 0;
                                return (
                                  <>
                                    {/* Lesezugriff oben */}
                                    <div className="space-y-1.5">
                                      <label className="text-xs font-medium text-gray-400">{t('spaces.readAccess')}</label>
                                      <div className="flex flex-wrap gap-1.5">
                                        {allRoles.map(r => (
                                          <button key={r.id}
                                            onClick={() => {
                                              setChannelReadRoles(prev => {
                                                const n = new Set(prev);
                                                if (n.has(r.id)) {
                                                  n.delete(r.id);
                                                  // Aus Schreibzugriff entfernen wenn Lesen entfernt
                                                  setChannelWriteRoles(wp => { const w = new Set(wp); w.delete(r.id); return w; });
                                                } else { n.add(r.id); }
                                                return n;
                                              });
                                            }}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${channelReadRoles.has(r.id) ? "bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-800 text-gray-600"}`}>
                                            {r.label}
                                          </button>
                                        ))}
                                      </div>
                                      <p className="text-[10px] text-gray-600 px-0.5">{t('spaces.channelSelfAccessHint')}</p>
                                      <p className="text-[10px] text-gray-500 px-0.5">{t('spaces.guestHint')}</p>
                                    </div>
                                    {/* Schreibzugriff — nur wenn mindestens eine Rolle Lesen hat */}
                                    {hasAnyRead && (
                                      <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-gray-400">{t('spaces.writeAccess')}</label>
                                        <div className="flex flex-wrap gap-1.5">
                                          {allRoles.filter(r => channelReadRoles.has(r.id)).map(r => (
                                            <button key={r.id}
                                              onClick={() => setChannelWriteRoles(prev => { const n = new Set(prev); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })}
                                              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${channelWriteRoles.has(r.id) ? "bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50" : "bg-gray-800 text-gray-600"}`}>
                                              {r.label}
                                            </button>
                                          ))}
                                        </div>
                                        <p className="text-[10px] text-gray-500 px-0.5">{t('spaces.writeRequiresRead')}</p>
                                      </div>
                                    )}
                                    {/* Mitglieder sichtbar Toggle */}
                                    <div className="flex items-center justify-between p-2.5 bg-gray-900/30 rounded-lg">
                                      <span className="text-xs text-gray-300">{t('spaces.chatMembersVisible')}</span>
                                      <button onClick={() => setChannelMembersVisible(!channelMembersVisible)}
                                        className={`w-9 h-5 rounded-full transition-colors relative ${channelMembersVisible ? "bg-blue-600" : "bg-gray-700"}`}>
                                        <div className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${channelMembersVisible ? "translate-x-4" : "translate-x-0.5"}`} />
                                      </button>
                                    </div>
                                    {/* 1171a: Vorraum-Sicht für Gäste */}
                                    <div className="flex items-center justify-between p-2.5 bg-gray-900/30 rounded-lg">
                                      <div className="min-w-0">
                                        <div className="text-xs text-gray-300">{t('spaces.publicToggle')}</div>
                                        <div className="text-[10px] text-gray-500">{t('spaces.publicToggleHint')}</div>
                                      </div>
                                      <button onClick={() => setChannelPublic(!channelPublic)}
                                        className={`w-9 h-5 rounded-full transition-colors relative shrink-0 ${channelPublic ? "bg-emerald-500" : "bg-gray-700"}`}>
                                        <div className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${channelPublic ? "translate-x-4" : "translate-x-0.5"}`} />
                                      </button>
                                    </div>
                                  </>
                                );
                              })()}
                              <button onClick={handleCreateChannel} disabled={!channelName.trim()}
                                className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-semibold py-2.5 rounded-xl transition-all text-sm">
                                {t('spaces.createChat')}
                              </button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* Existing channels list for management */}
                      {(selectedSpace.channels ?? []).filter(ch => !ch.isGlobal).length > 0 && (
                        <div className="space-y-1.5">
                          {(selectedSpace.channels ?? []).filter(ch => !ch.isGlobal).map(ch => (
                            <div key={ch.id} className="bg-gray-800/30 rounded-xl border border-gray-700/30 p-2.5">
                              <div className="flex items-center gap-2">
                                <Hash size={14} className="text-blue-400 shrink-0" />
                                <span className="text-xs font-medium flex-1">{ch.name}</span>
                                <button onClick={() => startEditChannel(ch)} className="p-1 text-gray-600 hover:text-blue-400 transition-colors">
                                  <Edit2 size={13} />
                                </button>
                                <button onClick={() => handleDeleteChannel(ch.id)} className="p-1 text-gray-600 hover:text-red-400 transition-colors">
                                  <Trash2 size={13} />
                                </button>
                              </div>
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {ch.readRoles.filter(r => r !== "founder" && r !== "admin").map(r => {
                                  const canWrite = ch.writeRoles.includes(r);
                                  return (
                                    <span key={String(r)} className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${canWrite ? "bg-green-500/15 text-green-400" : "bg-blue-500/15 text-blue-400"}`}>
                                      {String(r)} · {canWrite ? "schreiben" : "lesen"}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                  </SettingsSection>
                  </div>

                  {/* ── Rollen & Rechte ── */}
                  <div>
                  <SettingsSection id="roles" icon={<Shield size={16} />} title={t('spaces.rolesAndPermissions')} visible={canSeeSection("roles")} isOpen={settingsOpen["roles"] ?? false} onToggle={() => toggleSection("roles")}>
                    {/* ── Gründer (fest) ── */}
                      <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-3 opacity-60 cursor-not-allowed">
                        <div className="flex items-center gap-2 mb-1">
                          <Crown size={14} className="text-yellow-400" />
                          <span className="text-sm font-medium text-yellow-400">{t('spaces.role_founder')}</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-yellow-500/20 text-yellow-400 font-bold ml-auto">{t('spaces.fullAccess')}</span>
                        </div>
                        <p className="text-[10px] text-gray-500 leading-relaxed">{t('spaces.founderHint')}</p>
                      </div>

                      {/* ── Admin (fest) ── */}
                      <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-3 opacity-60 cursor-not-allowed">
                        <div className="flex items-center gap-2 mb-1">
                          <Shield size={14} className="text-red-400" />
                          <span className="text-sm font-medium text-red-400">{t('spaces.role_admin')}</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-400 font-bold ml-auto">{t('spaces.fullAccess')}</span>
                        </div>
                        <p className="text-[10px] text-gray-500 leading-relaxed">{t('spaces.adminHint')}</p>
                      </div>

                      <p className="text-[10px] text-gray-600 px-1">{t('spaces.fullAccessHint')}</p>

                      {/* ── Benutzerdefinierte Rollen ── */}
                      {(selectedSpace.customRoles ?? []).map(cr => {
                        const SECTION_IDS = ["appearance", "tags", "visibility", "invite", "chats", "roles", "emoji"] as const;
                        return (
                          <div key={cr.id} className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-3">
                            <div className="flex items-center justify-between mb-2">
                              <div className="flex items-center gap-2">
                                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: cr.color }} />
                                <span className="text-sm font-medium">{cr.name}</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <button onClick={() => startEditRole(cr)} className="p-1 text-gray-600 hover:text-blue-400 transition-colors">
                                  <Edit2 size={13} />
                                </button>
                                <button onClick={() => {
                                  // Rolle löschen + betroffene Mitglieder auf "guest" zurücksetzen
                                  const updated = {
                                    ...selectedSpace,
                                    customRoles: (selectedSpace.customRoles ?? []).filter(r => r.id !== cr.id),
                                    members: selectedSpace.members.map(m =>
                                      m.role === (cr.name as SpaceRole) ? { ...m, role: "guest" as SpaceRole } : m
                                    ),
                                  };
                                  saveSettings(updated);
                                }} className="p-1 text-gray-600 hover:text-red-400 transition-colors">
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {(["inviteMembers", "removeMembers", "manageChats", "postNews", "createEvents", "viewSettings"] as const).map(key => (
                                <span key={key} className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${cr.permissions[key] ? "bg-green-500/15 text-green-400" : "bg-gray-800 text-gray-600"}`}>
                                  {t(`spaces.perm_${key}`)}
                                </span>
                              ))}
                            </div>
                            {cr.permissions.viewSettings && (cr.permissions.visibleSettingsSections ?? []).length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {(cr.permissions.visibleSettingsSections ?? []).map(sec => (
                                  <span key={sec} className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-blue-500/15 text-blue-400">
                                    {t(`spaces.section_${sec}`)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Rolle erstellen / bearbeiten */}
                      {!showCreateRole ? (
                        <button onClick={() => setShowCreateRole(true)}
                          className="w-full flex items-center gap-2 p-2.5 rounded-xl bg-gray-800/50 border border-gray-700/50 border-dashed hover:border-blue-500/50 hover:bg-blue-500/5 transition-all">
                          <Plus size={16} className="text-gray-500" />
                          <span className="text-xs text-gray-400 font-medium">{t('spaces.createRole')}</span>
                        </button>
                      ) : (
                        <div className="bg-gray-800/50 border border-blue-500/30 rounded-xl p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-sm font-bold">{editingRoleId ? t('spaces.editRole') : t('spaces.createRole')}</h4>
                            <button onClick={() => { setShowCreateRole(false); setEditingRoleId(null); setNewRoleName(""); setNewRoleColor("#3b82f6"); }} className="p-1 text-gray-500 hover:text-white"><X size={18} /></button>
                          </div>
                          <div className="flex items-center gap-2">
                            <input type="color" value={newRoleColor} onChange={e => setNewRoleColor(e.target.value)}
                              className="w-8 h-8 rounded-lg border border-gray-700 cursor-pointer bg-transparent" />
                            <input type="text" value={newRoleName} onChange={e => setNewRoleName(e.target.value)} placeholder={t('spaces.roleNamePlaceholder')} autoFocus
                              className="flex-1 bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all" />
                          </div>
                          {/* Berechtigungen */}
                          <div className="space-y-1">
                            {(["inviteMembers", "removeMembers", "manageChats", "postNews", "createEvents", "viewSettings", "manageCalendar", "manageSchedule", "reportAbsence", "viewAbsenceDetails", "manageBookingSlots", "sendPushToAll"] as const).map(perm => (
                              <button key={perm}
                                onClick={() => {
                                  setNewRolePerms(prev => {
                                    const next = { ...prev, [perm]: !prev[perm] };
                                    if (perm === "viewSettings" && !next.viewSettings) next.visibleSettingsSections = [];
                                    return next;
                                  });
                                }}
                                className="w-full flex items-center justify-between p-2.5 rounded-lg transition-colors hover:bg-gray-800/50 bg-gray-900/30">
                                <span className="text-xs text-gray-300">{t(`spaces.perm_${perm}`)}</span>
                                <div className={`w-8 h-5 rounded-full transition-colors relative ${newRolePerms[perm] ? "bg-blue-600" : "bg-gray-700"}`}>
                                  <div className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${newRolePerms[perm] ? "translate-x-3.5" : "translate-x-0.5"}`} />
                                </div>
                              </button>
                            ))}
                          </div>
                          {/* Einstellungen-Sektionen Dropdown (nur wenn viewSettings aktiv) */}
                          {newRolePerms.viewSettings && (
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-gray-400">{t('spaces.settingsSections')}</label>
                              <p className="text-[10px] text-gray-600">{t('spaces.settingsSectionsHint')}</p>
                              <div className="space-y-1">
                                {(["appearance", "tags", "visibility", "invite", "chats", "roles"] as const).map(sec => {
                                  const active = (newRolePerms.visibleSettingsSections ?? []).includes(sec);
                                  return (
                                    <button key={sec}
                                      onClick={() => {
                                        setNewRolePerms(prev => {
                                          const sections = [...(prev.visibleSettingsSections ?? [])];
                                          if (active) {
                                            return { ...prev, visibleSettingsSections: sections.filter(s => s !== sec) };
                                          } else {
                                            return { ...prev, visibleSettingsSections: [...sections, sec] };
                                          }
                                        });
                                      }}
                                      className="w-full flex items-center justify-between p-2 rounded-lg transition-colors hover:bg-gray-800/50 bg-gray-900/30">
                                      <span className="text-[11px] text-gray-300">{t(`spaces.section_${sec}`)}</span>
                                      <div className={`w-4 h-4 rounded flex items-center justify-center transition-colors ${active ? "bg-blue-600" : "bg-gray-700"}`}>
                                        {active && <Check size={10} className="text-white" />}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          <button
                            onClick={() => {
                              if (!newRoleName.trim() || !selectedSpace) return;
                              const perms = { ...newRolePerms, visibleSettingsSections: [...(newRolePerms.visibleSettingsSections ?? [])] };
                              if (!perms.viewSettings) perms.visibleSettingsSections = [];
                              if (editingRoleId) {
                                saveSettings({
                                  ...selectedSpace,
                                  customRoles: (selectedSpace.customRoles ?? []).map(r =>
                                    r.id === editingRoleId ? { ...r, name: newRoleName.trim(), color: newRoleColor, permissions: perms } : r
                                  ),
                                });
                              } else {
                                const role: CustomRole = {
                                  id: `role-${Date.now().toString(36)}`,
                                  name: newRoleName.trim(),
                                  color: newRoleColor,
                                  permissions: perms,
                                };
                                saveSettings({ ...selectedSpace, customRoles: [...(selectedSpace.customRoles ?? []), role] });
                              }
                              setNewRoleName(""); setNewRoleColor("#3b82f6");
                              setNewRolePerms({ inviteMembers: false, removeMembers: false, manageChats: false, postNews: false, createEvents: false, viewSettings: false, visibleSettingsSections: [], manageCalendar: false, manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, sendPushToAll: false });
                              setShowCreateRole(false);
                              setEditingRoleId(null);
                            }}
                            disabled={!newRoleName.trim()}
                            className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-semibold py-2.5 rounded-xl transition-all text-sm">
                            {editingRoleId ? t('spaces.editRole') : t('spaces.createRole')}
                          </button>
                        </div>
                      )}

                      {/* ── Gast (fest, nur lesen) ── */}
                      <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-3 opacity-60 cursor-not-allowed">
                        <div className="flex items-center gap-2 mb-1">
                          <div className="w-3 h-3 rounded-full bg-gray-600" />
                          <span className="text-sm font-medium text-gray-400">{t('spaces.role_guest')}</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-gray-700 text-gray-500 ml-auto">{t('spaces.guestReadOnly')}</span>
                        </div>
                        <p className="text-[10px] text-gray-500 leading-relaxed">{t('spaces.guestRoleHint')}</p>
                      </div>
                  </SettingsSection>
                  </div>

                  {/* ── Knoten (1217c, Card 6.73 Sub c) ── */}
                  <div>
                  <SettingsSection
                    id="nodes"
                    icon={<Network size={16} />}
                    title={t('spaces.nodesTitle')}
                    visible={myRole === "founder" || myRole === "admin"}
                    isOpen={settingsOpen["nodes"] ?? false}
                    onToggle={() => toggleSection("nodes")}
                  >
                    {(() => {
                      const filter = nodesFilter.trim().toLowerCase();
                      const filtered = filter.length === 0
                        ? spaceNodes
                        : spaceNodes.filter(n =>
                            n.label.toLowerCase().includes(filter) ||
                            n.id.toLowerCase().includes(filter)
                          );
                      const roomNameById = new Map((selectedSpace.rooms ?? []).map(r => [r.id, r.name]));
                      return (
                        <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4 space-y-3">
                          <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.nodesDesc')}</p>

                          <div className="flex gap-2">
                            <div className="flex-1 relative">
                              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" aria-hidden="true" />
                              <input
                                type="text"
                                value={nodesFilter}
                                onChange={e => setNodesFilter(e.target.value)}
                                placeholder={t('spaces.nodesSearchPlaceholder')}
                                aria-label={t('spaces.nodesSearchAria')}
                                className="w-full bg-gray-900/50 border border-gray-700 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus:border-blue-500 transition-all min-h-11"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setAddNodeToken("");
                                setAddNodeLabel("");
                                setAddNodeScopeMode("all");
                                setAddNodeRoomIds(new Set());
                                setAddNodeError(null);
                                setShowAddNodeDialog(true);
                              }}
                              aria-label={t('spaces.nodesAddAria')}
                              className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold px-4 rounded-xl transition-colors focus-visible:ring-2 focus-visible:ring-blue-300 min-h-11 min-w-11"
                            >
                              <Plus size={16} aria-hidden="true" />
                              <span className="hidden sm:inline">{t('spaces.nodesAdd')}</span>
                            </button>
                          </div>

                          {nodesLoading && spaceNodes.length === 0 ? (
                            <p className="text-xs text-gray-500 italic">{t('spaces.nodesLoading')}</p>
                          ) : filtered.length === 0 ? (
                            <p className="text-xs text-gray-500 italic">
                              {nodesFilter.trim() ? t('spaces.nodesNoMatch') : t('spaces.nodesEmpty')}
                            </p>
                          ) : (
                            <ul className="space-y-2" role="list">
                              {filtered.map(node => {
                                const online = isNodeOnline(node);
                                const scope = node.scoped_rooms.length === 0
                                  ? t('spaces.nodesScopeAll')
                                  : node.scoped_rooms
                                      .map(rid => roomNameById.get(rid) ?? rid)
                                      .join(", ");
                                const labelText = node.label || t('spaces.nodesUnnamed');
                                return (
                                  <li
                                    key={node.id}
                                    className="bg-gray-900/50 rounded-xl border border-gray-700 p-3 flex items-start gap-3"
                                  >
                                    <span
                                      role="img"
                                      aria-label={online ? t('spaces.nodesStatusOnline') : t('spaces.nodesStatusOffline')}
                                      className={`mt-1.5 block w-2.5 h-2.5 rounded-full shrink-0 ${online ? 'bg-green-400' : 'bg-gray-600'}`}
                                    />
                                    <div className="flex-1 min-w-0 space-y-0.5">
                                      <p className="text-sm font-medium text-white truncate">{labelText}</p>
                                      <p className="text-[10px] text-gray-500 truncate font-mono">{node.id}</p>
                                      <p className="text-[11px] text-gray-400 truncate">
                                        <span className="text-gray-500">{t('spaces.nodesScopeLabel')}:</span> {scope}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setRevokeNodeId(node.id)}
                                      aria-label={t('spaces.nodesRevokeAria', { label: labelText })}
                                      className="shrink-0 w-11 h-11 flex items-center justify-center rounded-xl bg-gray-800 text-red-400 hover:bg-red-500/20 hover:text-red-300 focus-visible:ring-2 focus-visible:ring-red-500 transition-colors"
                                    >
                                      <Trash2 size={16} aria-hidden="true" />
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}

                          <p className="text-[10px] text-gray-500 leading-relaxed">{t('spaces.nodesPairingHint')}</p>
                        </div>
                      );
                    })()}
                  </SettingsSection>
                  </div>

                  {/* ── Speicher-Anbieter (1227e, Card 6.73 Sub e → Per-Ordner-Chain) ──
                      1227e: Der frühere Disabled-Stub mit hartkodiertem
                      `aregoland-hetzner` ist raus. Speicher wird nicht mehr
                      pro Haus zentral gesetzt, sondern pro Top-Ordner in der
                      Haus-Wolke (Card 10.2 Provider-Chain, 1224b/c/d). Diese
                      Section zeigt nur einen Hinweis-Block; die Anbieter-
                      Liste pro Ordner lebt im „Dateien"-Tab. */}
                  <div>
                  <SettingsSection
                    id="storage"
                    icon={<HardDrive size={16} />}
                    title={t('spaces.storageProviderTitle')}
                    visible={myRole === "founder" || myRole === "admin"}
                    isOpen={settingsOpen["storage"] ?? false}
                    onToggle={() => toggleSection("storage")}
                  >
                    {(() => {
                      const effective = storageProvider?.effective;
                      const isExplicit = effective?.source === 'explicit';
                      const updatedAt = effective?.updated_at;
                      const updatedAtFmt = updatedAt ? formatPayDateDE(updatedAt) : '';
                      return (
                        <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4 space-y-3">
                          <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.storageProviderPerFolderHint')}</p>

                          {storageLoading && !storageProvider ? (
                            <p className="text-xs text-gray-500 italic">{t('spaces.storageProviderLoading')}</p>
                          ) : (
                            <div className="flex items-center gap-2 text-[10px] text-gray-500">
                              <span className={`inline-block w-2 h-2 rounded-full ${isExplicit ? 'bg-blue-400' : 'bg-gray-600'}`} aria-hidden="true" />
                              <span>{isExplicit ? t('spaces.storageProviderSourceExplicit') : t('spaces.storageProviderSourceDefault')}</span>
                              {isExplicit && updatedAtFmt && (
                                <span className="text-gray-600">· {t('spaces.storageProviderUpdated', { date: updatedAtFmt })}</span>
                              )}
                            </div>
                          )}

                          <p className="text-[10px] text-gray-500 leading-relaxed">{t('spaces.storageProviderManageHint')}</p>
                        </div>
                      );
                    })()}
                  </SettingsSection>
                  </div>
                    </div>
                  </div>

                  {/* ━━ Gruppe 4.5: Raum-Abo (1168 Sub c) — nur Gründer ━━ */}
                  {myRole === "founder" && (() => {
                    const payState = ensureSpacePayState(selectedSpace);
                    const status = effectiveSpacePayStatus(payState);
                    const graceDays = spaceGraceDaysRemaining(payState);
                    const deleteDays = spaceDeleteDaysRemaining(payState);
                    return (
                      <div>
                        <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupRoomSub')}</p>
                        <div className="rounded-2xl overflow-hidden border border-gray-700/40">
                          <SettingsSection id="roomsub" icon={<Euro size={16} />} title={t('spaces.roomSubTitle')} visible={true} isOpen={settingsOpen["roomsub"] ?? false} onToggle={() => toggleSection("roomsub")}>
                            <div className="space-y-3">
                              {/* Status-Block */}
                              <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-3 space-y-2">
                                {status === "trial" && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-blue-400" />
                                    <div>
                                      <p className="text-sm font-medium text-blue-400">{t('spaces.roomSubStatusTrial')}</p>
                                      <p className="text-xs text-gray-400">
                                        {payState.paidUntil
                                          ? t('spaces.roomSubTrialRemaining', { days: daysUntilIso(payState.paidUntil), date: formatPayDateDE(payState.paidUntil) })
                                          : t('spaces.roomSubTrialActive')}
                                      </p>
                                    </div>
                                  </div>
                                )}
                                {status === "active" && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-green-400" />
                                    <div>
                                      <p className="text-sm font-medium text-green-400">{t('spaces.roomSubStatusActive')}</p>
                                      <p className="text-xs text-gray-400">
                                        {payState.paidUntil
                                          ? t('spaces.roomSubPaidUntil', { date: formatPayDateDE(payState.paidUntil) })
                                          : t('spaces.roomSubStatusActive')}
                                      </p>
                                    </div>
                                  </div>
                                )}
                                {status === "grace" && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                                    <div>
                                      <p className="text-sm font-medium text-amber-400">{t('spaces.roomSubStatusGrace')}</p>
                                      <p className="text-xs text-amber-200/80">{t('spaces.roomSubGraceWarn', { days: graceDays })}</p>
                                    </div>
                                  </div>
                                )}
                                {(status === "suspended" || status === "deleted_pending") && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-red-400" />
                                    <div>
                                      <p className="text-sm font-medium text-red-400">{t('spaces.roomSubStatusSuspended')}</p>
                                      <p className="text-xs text-red-200/80">{t('spaces.roomSubSuspendedWarn', { days: deleteDays })}</p>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* Auto-Renew-Regler */}
                              <div className="flex items-center justify-between bg-gray-800/50 rounded-xl border border-gray-700/50 p-3">
                                <div>
                                  <p className="text-sm font-medium">{t('spaces.roomSubAutoRenew')}</p>
                                  <p className="text-[10px] text-gray-500">{t('spaces.roomSubAutoRenewDesc')}</p>
                                </div>
                                <div
                                  className={`relative w-12 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${payState.autoRenew ? 'bg-amber-500' : 'bg-gray-600'}`}
                                  onClick={async () => {
                                    const next = !payState.autoRenew;
                                    const updated = { ...selectedSpace, autoRenew: next };
                                    updateSpace(updated);
                                    if (identity) {
                                      const state = await setSpaceAutoRenew(selectedSpace.id, identity.aregolandId, next);
                                      if (state) {
                                        updateSpace({
                                          ...updated,
                                          paidUntil: state.paid_until,
                                          autoRenew: state.auto_renew,
                                          payStatus: state.pay_status as SpacePayStatus,
                                        });
                                      }
                                    }
                                  }}
                                >
                                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${payState.autoRenew ? 'translate-x-6' : 'translate-x-0.5'}`} />
                                </div>
                              </div>

                              {/* Top-Up-Button */}
                              <button
                                onClick={async () => {
                                  if (!identity) return;
                                  const local = applyTopUpToSpacePayState(payState);
                                  const optimistic = {
                                    ...selectedSpace,
                                    paidUntil: local.paidUntil,
                                    autoRenew: local.autoRenew,
                                    payStatus: local.payStatus,
                                  };
                                  updateSpace(optimistic);
                                  const state = await paySpaceSubscription(selectedSpace.id, identity.aregolandId);
                                  if (state) {
                                    updateSpace({
                                      ...optimistic,
                                      paidUntil: state.paid_until,
                                      autoRenew: state.auto_renew,
                                      payStatus: state.pay_status as SpacePayStatus,
                                    });
                                    onShowToast?.(t('spaces.roomSubTopUpDone'));
                                  } else {
                                    onShowToast?.(t('spaces.roomSubTopUpFailed'), 'warning');
                                  }
                                }}
                                className="w-full bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white font-semibold py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2 text-sm"
                              >
                                <Euro size={16} />
                                {t('spaces.roomSubTopUpNow', { price: PAY_TOP_UP_PRICE })}
                              </button>

                              {/* Voucher-Stub (9.3) */}
                              <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-3 space-y-2">
                                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">{t('spaces.roomSubVoucher')}</p>
                                <p className="text-[10px] text-gray-500">{t('spaces.roomSubVoucherDesc')}</p>
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    value={roomVoucherCode}
                                    onChange={e => setRoomVoucherCode(e.target.value.toUpperCase())}
                                    placeholder={t('spaces.roomSubVoucherPlaceholder')}
                                    className="flex-1 bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-amber-500 font-mono tracking-wider"
                                  />
                                  <button
                                    disabled={!roomVoucherCode.trim()}
                                    className="bg-amber-600 hover:bg-amber-500 disabled:bg-gray-600 disabled:text-gray-500 text-white text-xs font-medium px-3 py-1.5 rounded-lg transition-colors"
                                  >
                                    {t('spaces.roomSubRedeem')}
                                  </button>
                                </div>
                              </div>
                            </div>
                          </SettingsSection>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ━━ Gruppe 5: Sicherheit ━━ */}
                  <div>
                    <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupSecurity')}</p>
                    <div className="rounded-2xl overflow-hidden border border-gray-700/40 divide-y divide-gray-700/40">
                  {/* Aufgabe 1173a: Erbfolge-Section (nur Gründer). Pflegt
                      sortierte Admin-Liste + Inaktivitäts-Tage. */}
                  <div>
                  <SettingsSection id="heirs" icon={<Users size={16} />} title={t('spaces.heirsTitle')} visible={myRole === "founder"} isOpen={settingsOpen["heirs"] ?? false} onToggle={() => toggleSection("heirs")}>
                    {(() => {
                      const adminIds = selectedSpace.members
                        .filter(m => m.role === "admin")
                        .map(m => m.aregolandId);
                      const adminSet = new Set(adminIds);
                      const currentOrder = (selectedSpace.heirOrder ?? []).filter(id => adminSet.has(id));
                      const missing = adminIds.filter(id => !currentOrder.includes(id));
                      const effective = [...currentOrder, ...missing];
                      const days = selectedSpace.inactivitySuccessionDays ?? DEFAULT_INACTIVITY_SUCCESSION_DAYS;
                      const updateHeirOrder = (next: string[]) => {
                        updateSpace({ ...selectedSpace, heirOrder: next });
                      };
                      const moveUp = (idx: number) => {
                        if (idx === 0) return;
                        const next = [...effective];
                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                        updateHeirOrder(next);
                      };
                      const moveDown = (idx: number) => {
                        if (idx >= effective.length - 1) return;
                        const next = [...effective];
                        [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                        updateHeirOrder(next);
                      };
                      const setDays = (val: number) => {
                        const clamped = Math.max(1, Math.min(3650, Math.round(val)));
                        updateSpace({ ...selectedSpace, inactivitySuccessionDays: clamped });
                      };
                      return (
                        <div className="bg-gray-800/50 rounded-xl border border-yellow-900/30 p-4 space-y-3">
                          <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.heirsDesc')}</p>
                          {effective.length === 0 ? (
                            <p className="text-xs text-gray-500 italic">{t('spaces.heirsEmpty')}</p>
                          ) : (
                            <ol className="space-y-2">
                              {effective.map((aid, idx) => {
                                const m = selectedSpace.members.find(mm => mm.aregolandId === aid);
                                const name = m ? memberDisplayName(m, selectedSpace) : aid;
                                return (
                                  <li key={aid} className="flex items-center gap-2 bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2">
                                    <span className="text-xs font-bold text-yellow-400 w-5 text-center">{idx + 1}</span>
                                    <span className="flex-1 text-sm text-white truncate">{name}</span>
                                    <button
                                      onClick={() => moveUp(idx)}
                                      disabled={idx === 0}
                                      aria-label={t('spaces.heirsMoveUp')}
                                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                    >
                                      <ChevronUp size={14} />
                                    </button>
                                    <button
                                      onClick={() => moveDown(idx)}
                                      disabled={idx >= effective.length - 1}
                                      aria-label={t('spaces.heirsMoveDown')}
                                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                    >
                                      <ChevronDown size={14} />
                                    </button>
                                  </li>
                                );
                              })}
                            </ol>
                          )}
                          <div className="pt-2 border-t border-gray-700/50 space-y-2">
                            <label className="block text-xs text-gray-400">{t('spaces.heirsDaysLabel')}</label>
                            <input
                              type="number"
                              min={1}
                              max={3650}
                              value={days}
                              onChange={e => setDays(parseInt(e.target.value, 10) || DEFAULT_INACTIVITY_SUCCESSION_DAYS)}
                              className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-yellow-500"
                            />
                            <p className="text-[11px] text-gray-500 leading-relaxed">{t('spaces.heirsDaysHint', { days })}</p>
                          </div>
                        </div>
                      );
                    })()}
                  </SettingsSection>
                  </div>

                  <div>
                  <SettingsSection id="transfer" icon={<Crown size={16} />} title={t('spaces.transferFounder')} visible={myRole === "founder"} isOpen={settingsOpen["transfer"] ?? false} onToggle={() => toggleSection("transfer")}>
                    <div className="bg-gray-800/50 rounded-xl border border-yellow-900/30 p-4 space-y-3">
                        <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.transferFounderDesc')}</p>
                        <select
                          value={transferToMember ?? ""}
                          onChange={e => setTransferToMember(e.target.value || null)}
                          className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-yellow-500 transition-all appearance-none cursor-pointer"
                          style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 12px center", paddingRight: "32px" }}
                        >
                          <option value="">{t('spaces.selectMember')}</option>
                          {selectedSpace.members.filter(m => m.role === "admin").map(m => (
                            <option key={m.aregolandId} value={m.aregolandId}>{m.displayName}</option>
                          ))}
                        </select>
                        {transferToMember && (
                          <button
                            onClick={() => { if (confirm(t('spaces.transferFounderConfirm'))) handleTransferFounder(transferToMember); }}
                            className="w-full bg-yellow-600 hover:bg-yellow-500 text-white font-semibold py-2.5 rounded-xl transition-all text-sm"
                          >
                            {t('spaces.transferFounderButton')}
                          </button>
                        )}
                      </div>
                  </SettingsSection>
                  </div>

                  {/* ── Space löschen — mehrstufig ── */}
                  <div className="p-3">
                    {deleteStep === 0 && (
                      <button
                        onClick={() => setDeleteStep(1)}
                        className="w-full flex items-center justify-center gap-2 p-3 text-red-600 font-medium hover:bg-red-500/10 rounded-xl transition-colors border border-red-900/40"
                      >
                        <Trash2 size={18} />
                        {t('spaces.deleteSpace')}
                      </button>
                    )}

                    {/* Schritt 1: Bestätigung */}
                    {deleteStep === 1 && (
                      <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 space-y-3">
                        <p className="text-sm font-bold text-red-400">{t('spaces.deleteConfirmTitle')}</p>
                        <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.deleteConfirmDesc')}</p>
                        <div className="flex gap-2">
                          <button onClick={() => setDeleteStep(2)} className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded-xl transition-colors">{t('spaces.deleteYes')}</button>
                          <button onClick={() => setDeleteStep(0)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-xs font-medium rounded-xl hover:bg-gray-700 transition-colors">{t('common.cancel')}</button>
                        </div>
                      </div>
                    )}

                    {/* Schritt 2: Übertragen? */}
                    {deleteStep === 2 && (
                      <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-4 space-y-3">
                        <p className="text-sm font-bold text-yellow-300">{t('spaces.deleteTransferTitle')}</p>
                        <div className="flex gap-2">
                          <button onClick={() => {
                            setDeleteStep(0);
                            // Scroll to transfer section
                            if (myRole === "founder") {
                              setTransferToMember(null);
                            }
                          }} className="flex-1 py-2.5 bg-yellow-600 hover:bg-yellow-500 text-white text-xs font-medium rounded-xl transition-colors">{t('spaces.deleteTransferYes')}</button>
                          <button onClick={() => setDeleteStep(3)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-xs font-medium rounded-xl hover:bg-gray-700 transition-colors">{t('spaces.deleteTransferNo')}</button>
                        </div>
                      </div>
                    )}

                    {/* Schritt 3: Endgültig */}
                    {deleteStep === 3 && (
                      <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 space-y-3">
                        <p className="text-sm font-bold text-red-400">{t('spaces.deleteFinalTitle')}</p>
                        <div className="flex gap-2">
                          <button onClick={() => { handleDeleteSpace(selectedSpace.id); setDeleteStep(0); }}
                            className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded-xl transition-colors">{t('spaces.deleteFinalConfirm')}</button>
                          <button onClick={() => setDeleteStep(0)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-xs font-medium rounded-xl hover:bg-gray-700 transition-colors">{t('common.cancel')}</button>
                        </div>
                      </div>
                    )}
                  </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ── STATUS TAB ── */}
            {activeTab === "status" && !spacePayMemberBlocked && (() => {
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const isModRole = myRole === "founder" || myRole === "admin";
              const statusCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
              const isModerator = isModRole || !!statusCustomRole?.permissions.viewAbsenceDetails;

              if (!isModerator) return null; // guests have no access

              const todayStr = new Date().toISOString().slice(0, 10);
              const viewerType = isModRole || statusCustomRole?.permissions.viewAbsenceDetails ? "moderator" : "member";
              const visibility = resolveVisibility(viewerType, true);
              const allAbsences = getAbsencesBySpace(selectedSpace.id);
              const visibleAbsences = filterByVisibility(allAbsences, visibility) as MemberAbsenceStatus[];
              const activeAbsences = visibleAbsences.filter(s => {
                if (s.startDate > todayStr) return false;
                if (s.endDate && s.endDate < todayStr) return false;
                return true;
              });

              const filtered = (statusFilter === "all" ? activeAbsences : activeAbsences.filter(a => a.type === statusFilter));
              const sorted = [...filtered].sort((a, b) => {
                if (statusSort === "name") {
                  const nameA = selectedSpace.members.find(m => m.aregolandId === a.memberId)?.displayName ?? "";
                  const nameB = selectedSpace.members.find(m => m.aregolandId === b.memberId)?.displayName ?? "";
                  return nameA.localeCompare(nameB);
                }
                return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
              });

              const typeIcon = (type: AbsenceStatusType) => {
                switch (type) {
                  case "sick": return "🤒";
                  case "vacation": return "🏖️";
                  case "homeoffice": return "🏠";
                  case "other": return "📋";
                }
              };
              const typeColor = (type: AbsenceStatusType) => {
                switch (type) {
                  case "sick": return "text-red-400 bg-red-500/10 border-red-500/30";
                  case "vacation": return "text-blue-400 bg-blue-500/10 border-blue-500/30";
                  case "homeoffice": return "text-green-400 bg-green-500/10 border-green-500/30";
                  case "other": return "text-gray-400 bg-gray-500/10 border-gray-500/30";
                }
              };

              const totalMembers = selectedSpace.members.length;

              return (
                <div className="space-y-4">
                  {/* Summary banner */}
                  <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-rose-500/20 flex items-center justify-center">
                          <ClipboardList size={20} className="text-rose-400" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-white">
                            {viewerType === "moderator"
                              ? t('spaces.statusBoardModeratorTitle')
                              : t('spaces.absenceStatusBoard')}
                          </div>
                          <div className="text-xs text-gray-500">
                            {t('spaces.absenceAbsentCount', { count: activeAbsences.length })} / {totalMembers} {t('spaces.members')}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Filters */}
                  <div className="flex gap-2 flex-wrap">
                    {(["all", "sick", "vacation", "homeoffice", "other"] as const).map(f => (
                      <button
                        key={f}
                        onClick={() => setStatusFilter(f)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                          statusFilter === f
                            ? "border-rose-500 bg-rose-500/10 text-rose-300"
                            : "border-gray-700 bg-gray-800/50 text-gray-400 hover:border-gray-600"
                        }`}
                      >
                        {f === "all" ? t('spaces.filterAll') : `${typeIcon(f)} ${t(`spaces.absenceType${f.charAt(0).toUpperCase() + f.slice(1)}`)}`}
                      </button>
                    ))}
                  </div>

                  {/* Sort toggle */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setStatusSort(statusSort === "name" ? "date" : "name")}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-700 bg-gray-800/50 text-gray-400 hover:border-gray-600 transition-all"
                    >
                      <ArrowUpDown size={12} />
                      {statusSort === "name" ? t('spaces.sortByName') : t('spaces.sortByDate')}
                    </button>
                  </div>

                  {/* Absence list */}
                  {sorted.length === 0 ? (
                    <div className="flex flex-col items-center py-10 text-center space-y-3">
                      <div className="w-16 h-16 rounded-full bg-gray-800 flex items-center justify-center">
                        <CheckCircle2 size={28} className="text-green-500" />
                      </div>
                      <p className="text-sm text-gray-400">{t('spaces.absenceNoAbsences')}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {sorted.map(absence => {
                        const member = selectedSpace.members.find(m => m.aregolandId === absence.memberId);
                        const reporter = viewerType === "moderator" && absence.reportedBy
                          ? selectedSpace.members.find(m => m.aregolandId === absence.reportedBy)
                          : null;
                        const dateLabel = absence.endDate
                          ? `${absence.startDate} – ${absence.endDate}`
                          : t('spaces.absenceSince', { date: absence.startDate });
                        return (
                          <div key={absence.id} className={`rounded-xl border p-3 ${typeColor(absence.type)}`}>
                            <div className="flex items-start gap-3">
                              <div className="text-lg mt-0.5">{typeIcon(absence.type)}</div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold text-white truncate">
                                    {member?.displayName ?? absence.memberId}
                                  </span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800/50 text-gray-400 shrink-0">
                                    {t(`spaces.absenceType${absence.type.charAt(0).toUpperCase() + absence.type.slice(1)}`)}
                                  </span>
                                </div>
                                <div className="text-xs text-gray-500 mt-0.5">{dateLabel}</div>
                                {absence.label && viewerType === "moderator" && (
                                  <div className="text-xs text-gray-400 mt-1">{absence.label}</div>
                                )}
                                {absence.note && viewerType === "moderator" && (
                                  <div className="text-xs text-gray-500 mt-1 italic">
                                    💬 {absence.note}
                                  </div>
                                )}
                                {reporter && viewerType === "moderator" && (
                                  <div className="text-[10px] text-gray-600 mt-1">
                                    {t('spaces.absenceReportedBy')}: {reporter.displayName}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* ── TIMETABLE TAB ── */}
            {activeTab === "timetable" && !spacePayMemberBlocked && (() => {
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
              const isModRole = myRole === "founder" || myRole === "admin";
              const ttCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
              const canManage = isModRole || !!ttCustomRole?.permissions.manageSchedule;
              const isChild = isChildAccount();

              const WEEKDAYS = [
                { key: 1, short: t('spaces.timetableMon') },
                { key: 2, short: t('spaces.timetableTue') },
                { key: 3, short: t('spaces.timetableWed') },
                { key: 4, short: t('spaces.timetableThu') },
                { key: 5, short: t('spaces.timetableFri') },
              ];

              const allSpaceEntries = getEntriesBySpace(selectedSpace.id);
              const entries = allSpaceEntries
                .filter(e => e.weekday === timetableDay)
                .sort((a, b) => a.startTime.localeCompare(b.startTime));
              const todayWeekday = new Date().getDay();
              const todayCancellations = allSpaceEntries.filter(e =>
                e.weekday === todayWeekday && (e.status === "cancelled" || e.status === "substitution")
              );
              void cancellationCount; // trigger re-render on status changes

              const statusColor = (s: TimetableEntryStatus) => {
                switch (s) {
                  case "normal": return "border-green-500/30 bg-green-500/5";
                  case "cancelled": return "border-red-500/30 bg-red-500/5";
                  case "substitution": return "border-orange-500/30 bg-orange-500/5";
                }
              };
              const statusLabel = (s: TimetableEntryStatus) => {
                switch (s) {
                  case "normal": return t('spaces.timetableStatusNormal');
                  case "cancelled": return t('spaces.timetableStatusCancelled');
                  case "substitution": return t('spaces.timetableStatusSubstitution');
                }
              };
              const statusBadgeColor = (s: TimetableEntryStatus) => {
                switch (s) {
                  case "normal": return "bg-green-500/20 text-green-400";
                  case "cancelled": return "bg-red-500/20 text-red-400";
                  case "substitution": return "bg-orange-500/20 text-orange-400";
                }
              };

              const openForm = (entry?: TimetableEntry) => {
                if (entry) {
                  setEditingEntry(entry);
                  setTtSubject(entry.subject);
                  setTtTeacher(entry.teacherName);
                  setTtRoom(entry.room);
                  setTtStart(entry.startTime);
                  setTtEnd(entry.endTime);
                  setTtStatus(entry.status);
                  setTtSubTeacher(entry.substituteTeacherName ?? "");
                  setTtSubRoom(entry.substituteRoom ?? "");
                  setTtNote(entry.statusNote ?? "");
                } else {
                  setEditingEntry(null);
                  setTtSubject("");
                  setTtTeacher("");
                  setTtRoom("");
                  setTtStart("08:00");
                  setTtEnd("08:45");
                  setTtStatus("normal");
                  setTtSubTeacher("");
                  setTtSubRoom("");
                  setTtNote("");
                }
                setShowTimetableForm(true);
              };

              const handleSave = () => {
                if (!ttSubject.trim() || !identity) return;
                if (editingEntry) {
                  const statusChanged = editingEntry.status !== ttStatus;
                  updateTimetableEntry(editingEntry.id, {
                    subject: ttSubject.trim(),
                    teacherName: ttTeacher.trim(),
                    room: ttRoom.trim(),
                    startTime: ttStart,
                    endTime: ttEnd,
                    status: ttStatus,
                    substituteTeacherName: ttStatus === "substitution" ? ttSubTeacher.trim() || undefined : undefined,
                    substituteRoom: ttStatus === "substitution" ? ttSubRoom.trim() || undefined : undefined,
                    statusNote: ttNote.trim() || undefined,
                  });
                  // Fire push notification when status changes to cancelled/substitution
                  if (statusChanged && (ttStatus === "cancelled" || ttStatus === "substitution")) {
                    notifyCancellation({
                      entryId: editingEntry.id,
                      spaceId: selectedSpace.id,
                      subject: ttSubject.trim(),
                      startTime: ttStart,
                      newStatus: ttStatus,
                      substituteTeacherName: ttStatus === "substitution" ? ttSubTeacher.trim() : undefined,
                    });
                    setCancellationCount(c => c + 1);
                  }
                } else {
                  addTimetableEntry({
                    spaceId: selectedSpace.id,
                    subject: ttSubject.trim(),
                    teacherId: "",
                    teacherName: ttTeacher.trim(),
                    room: ttRoom.trim(),
                    weekday: timetableDay,
                    startTime: ttStart,
                    endTime: ttEnd,
                    status: ttStatus,
                    createdBy: identity.aregolandId,
                    ...(ttStatus === "substitution" ? {
                      substituteTeacherId: "",
                      substituteTeacherName: ttSubTeacher.trim(),
                      substituteRoom: ttSubRoom.trim() || undefined,
                    } : {}),
                    ...(ttNote.trim() ? { statusNote: ttNote.trim() } : {}),
                  });
                }
                setShowTimetableForm(false);
                setEditingEntry(null);
              };

              const handleDelete = (id: string) => {
                deleteTimetableEntry(id);
                setShowTimetableForm(false);
                setEditingEntry(null);
              };

              return (
                <div className="space-y-4">
                  {/* Cancellation alert banner */}
                  {todayCancellations.length > 0 && (
                    <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-red-500/20 flex items-center justify-center shrink-0">
                        <X size={16} className="text-red-400" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-red-300">{t('spaces.timetableCancellationAlert')}</div>
                        <div className="text-[11px] text-red-400/70 mt-0.5">
                          {todayCancellations.map(e => e.subject).join(", ")}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Header */}
                  <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-indigo-500/20 flex items-center justify-center">
                          <Calendar size={20} className="text-indigo-400" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-white">{t('spaces.timetableTitle')}</div>
                          <div className="text-xs text-gray-500">
                            {entries.length} {t('spaces.timetableLessonCount', { count: entries.length })}
                          </div>
                        </div>
                      </div>
                      {canManage && (
                        <button
                          onClick={() => openForm()}
                          className="w-8 h-8 rounded-lg bg-indigo-600 hover:bg-indigo-500 flex items-center justify-center transition-colors"
                        >
                          <Plus size={16} className="text-white" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Weekday selector */}
                  <div className="flex gap-1.5">
                    {WEEKDAYS.map(wd => (
                      <button
                        key={wd.key}
                        onClick={() => setTimetableDay(wd.key)}
                        className={`flex-1 py-2 rounded-lg text-xs font-medium border transition-all ${
                          timetableDay === wd.key
                            ? "border-indigo-500 bg-indigo-500/10 text-indigo-300"
                            : "border-gray-700 bg-gray-800/50 text-gray-400 hover:border-gray-600"
                        }`}
                      >
                        {wd.short}
                      </button>
                    ))}
                  </div>

                  {/* Entry list */}
                  {entries.length === 0 ? (
                    <div className="flex flex-col items-center py-10 text-center space-y-3">
                      <div className="w-16 h-16 rounded-full bg-gray-800 flex items-center justify-center">
                        <Calendar size={28} className="text-gray-600" />
                      </div>
                      <p className="text-sm text-gray-400">{t('spaces.timetableEmpty')}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {entries.map(entry => (
                        <div
                          key={entry.id}
                          className={`rounded-xl border p-3 ${statusColor(entry.status)} ${canManage ? "cursor-pointer hover:bg-gray-800/30" : ""}`}
                          onClick={canManage ? () => openForm(entry) : undefined}
                        >
                          <div className="flex items-start gap-3">
                            {/* Time column */}
                            <div className="text-center shrink-0 w-14">
                              <div className="text-sm font-bold text-white">{entry.startTime}</div>
                              <div className="text-[10px] text-gray-500">{entry.endTime}</div>
                            </div>

                            {/* Content */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className={`text-sm font-semibold ${entry.status === "cancelled" ? "line-through text-red-400" : "text-white"}`}>
                                  {entry.subject}
                                </span>
                                {entry.status !== "normal" && (
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${statusBadgeColor(entry.status)}`}>
                                    {statusLabel(entry.status)}
                                  </span>
                                )}
                              </div>

                              {/* Teacher & Room — hidden for child view */}
                              {!isChild && (
                                <div className="text-xs text-gray-500 mt-0.5">
                                  {entry.teacherName && <span>{entry.teacherName}</span>}
                                  {entry.teacherName && entry.room && <span> · </span>}
                                  {entry.room && <span>{entry.room}</span>}
                                </div>
                              )}

                              {/* Substitution info — hidden for child view */}
                              {!isChild && entry.status === "substitution" && entry.substituteTeacherName && (
                                <div className="text-xs text-orange-400 mt-1">
                                  {t('spaces.timetableSubstituteInfo', {
                                    teacher: entry.substituteTeacherName,
                                    room: entry.substituteRoom ?? entry.room,
                                  })}
                                </div>
                              )}

                              {/* Status note — moderators only */}
                              {canManage && entry.statusNote && (
                                <div className="text-xs text-gray-500 mt-1 italic">
                                  {entry.statusNote}
                                </div>
                              )}
                            </div>

                            {canManage && (
                              <ChevronRight size={14} className="text-gray-600 shrink-0 mt-1" />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* School Holidays — Moderator CRUD */}
                  {canManage && (() => {
                    const holidays = getHolidaysBySpace(selectedSpace.id)
                      .sort((a, b) => a.startDate.localeCompare(b.startDate));

                    const openHolidayForm = (h?: import("@/app/types").SchoolHoliday) => {
                      if (h) {
                        setEditingHoliday(h);
                        setHdTitle(h.title);
                        setHdStart(h.startDate);
                        setHdEnd(h.endDate);
                        setHdType(h.type);
                      } else {
                        setEditingHoliday(null);
                        setHdTitle("");
                        setHdStart("");
                        setHdEnd("");
                        setHdType("holiday");
                      }
                      setShowHolidayForm(true);
                    };

                    const handleSaveHoliday = () => {
                      if (!hdTitle.trim() || !hdStart || !hdEnd || !identity) return;
                      if (editingHoliday) {
                        updateHoliday(editingHoliday.id, {
                          title: hdTitle.trim(),
                          startDate: hdStart,
                          endDate: hdEnd,
                          type: hdType,
                        });
                      } else {
                        addHoliday({
                          spaceId: selectedSpace.id,
                          title: hdTitle.trim(),
                          startDate: hdStart,
                          endDate: hdEnd,
                          type: hdType,
                          createdBy: identity.aregolandId,
                        });
                      }
                      setShowHolidayForm(false);
                    };

                    const hdTypeIcon = (t: "holiday" | "closure" | "teacher_day") => {
                      switch (t) {
                        case "holiday": return "🎄";
                        case "closure": return "🔒";
                        case "teacher_day": return "👩‍🏫";
                      }
                    };

                    return (
                      <>
                        <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
                          <div className="flex items-center justify-between mb-2">
                            <div className="text-xs font-semibold text-white">{t('spaces.schoolHolidayTitle')}</div>
                            <button onClick={() => openHolidayForm()}
                              className="w-6 h-6 rounded-md bg-indigo-600 hover:bg-indigo-500 flex items-center justify-center transition-colors">
                              <Plus size={12} className="text-white" />
                            </button>
                          </div>
                          {holidays.length === 0 ? (
                            <div className="text-[11px] text-gray-500 py-2">{t('spaces.schoolHolidayEmpty')}</div>
                          ) : (
                            <div className="space-y-1.5">
                              {holidays.map(h => (
                                <button key={h.id} onClick={() => openHolidayForm(h)}
                                  className="w-full flex items-center gap-2.5 p-2 rounded-lg bg-gray-800 hover:bg-gray-700/50 border border-gray-700/50 transition-all text-left">
                                  <span className="text-sm">{hdTypeIcon(h.type)}</span>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-[11px] font-medium text-white truncate">{h.title}</div>
                                    <div className="text-[10px] text-gray-500">{h.startDate} – {h.endDate}</div>
                                  </div>
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-gray-700 text-gray-400">{t(`spaces.schoolHolidayType_${h.type}`)}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Holiday Form Modal */}
                        <AnimatePresence>
                          {showHolidayForm && (
                            <motion.div
                              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                              className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
                              onClick={() => setShowHolidayForm(false)}
                            >
                              <motion.div
                                initial={{ y: 100 }} animate={{ y: 0 }} exit={{ y: 100 }}
                                className="bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-md p-5 space-y-4"
                                onClick={e => e.stopPropagation()}
                              >
                                <div className="flex items-center justify-between">
                                  <h3 className="text-base font-bold text-white">
                                    {editingHoliday ? t('spaces.schoolHolidayEdit') : t('spaces.schoolHolidayAdd')}
                                  </h3>
                                  <button onClick={() => setShowHolidayForm(false)} className="text-gray-500 hover:text-white"><X size={18} /></button>
                                </div>
                                <div className="space-y-3">
                                  <div>
                                    <label className="text-xs text-gray-400 mb-1 block">{t('spaces.schoolHolidayName')}</label>
                                    <input value={hdTitle} onChange={e => setHdTitle(e.target.value)}
                                      placeholder={t('spaces.schoolHolidayNamePlaceholder')}
                                      className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-indigo-500 focus:outline-none" />
                                  </div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <div>
                                      <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableStart')}</label>
                                      <input type="date" value={hdStart} onChange={e => setHdStart(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                    <div>
                                      <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableEnd')}</label>
                                      <input type="date" value={hdEnd} onChange={e => setHdEnd(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                  </div>
                                  <div>
                                    <label className="text-xs text-gray-400 mb-1 block">{t('spaces.schoolHolidayTypeLabel')}</label>
                                    <div className="flex gap-1.5">
                                      {(["holiday", "closure", "teacher_day"] as const).map(tp => (
                                        <button key={tp} type="button" onClick={() => setHdType(tp)}
                                          className={`flex-1 py-2 rounded-lg text-xs font-medium border transition-all ${
                                            hdType === tp
                                              ? "border-indigo-500 bg-indigo-500/10 text-indigo-300"
                                              : "border-gray-700 bg-gray-800/50 text-gray-400"
                                          }`}>
                                          {hdTypeIcon(tp)} {t(`spaces.schoolHolidayType_${tp}`)}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex gap-2 pt-1">
                                  {editingHoliday && (
                                    <button onClick={() => { deleteHoliday(editingHoliday.id); setShowHolidayForm(false); }}
                                      className="px-4 py-2.5 rounded-xl bg-red-600/20 text-red-400 text-xs font-medium hover:bg-red-600/30 transition-colors">
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                  <button onClick={() => setShowHolidayForm(false)}
                                    className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-xs font-medium rounded-xl hover:bg-gray-700 transition-colors">
                                    {t('common.cancel')}
                                  </button>
                                  <button onClick={handleSaveHoliday} disabled={!hdTitle.trim() || !hdStart || !hdEnd}
                                    className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold rounded-xl transition-colors">
                                    {editingHoliday ? t('common.save') : t('spaces.schoolHolidayAdd')}
                                  </button>
                                </div>
                              </motion.div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </>
                    );
                  })()}

                  {/* Child Schedule Config — OGS/Hort/Bus (Parent view) */}
                  {!isChild && !canManage && (() => {
                    const childProfiles: Record<string, { name?: string }> = (() => {
                      try { return JSON.parse(localStorage.getItem("aregoland_child_profiles") ?? "{}"); }
                      catch { return {}; }
                    })();
                    const childIds = Object.keys(childProfiles);
                    if (childIds.length === 0) return null;

                    const openChildConfig = (childId: string) => {
                      const existing = getConfigByChild(childId, selectedSpace.id);
                      setCsChildId(childId);
                      setCsExistingId(existing?.id ?? null);
                      setCsOgsStart(existing?.ogsStart ?? "");
                      setCsOgsEnd(existing?.ogsEnd ?? "");
                      setCsHortStart(existing?.hortStart ?? "");
                      setCsHortEnd(existing?.hortEnd ?? "");
                      setCsBusArr(existing?.busArrival ?? "");
                      setCsBusDep(existing?.busDeparture ?? "");
                      setCsNotes(existing?.notes ?? "");
                      setShowChildScheduleModal(true);
                    };

                    const handleSaveConfig = () => {
                      if (!identity || !csChildId) return;
                      const data = {
                        ogsStart: csOgsStart || undefined,
                        ogsEnd: csOgsEnd || undefined,
                        hortStart: csHortStart || undefined,
                        hortEnd: csHortEnd || undefined,
                        busArrival: csBusArr || undefined,
                        busDeparture: csBusDep || undefined,
                        notes: csNotes || undefined,
                        updatedBy: identity.aregolandId,
                      };
                      if (csExistingId) {
                        updateScheduleConfig(csExistingId, data);
                      } else {
                        addScheduleConfig({
                          childId: csChildId,
                          spaceId: selectedSpace.id,
                          ...data,
                          updatedBy: identity.aregolandId,
                        });
                      }
                      setShowChildScheduleModal(false);
                    };

                    return (
                      <>
                        <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
                          <div className="text-xs font-semibold text-white mb-2">{t('spaces.childScheduleTitle')}</div>
                          <div className="space-y-2">
                            {childIds.map(cid => {
                              const name = childProfiles[cid]?.name ?? cid.slice(0, 8);
                              const config = getConfigByChild(cid, selectedSpace.id);
                              const hasConfig = !!config;
                              return (
                                <button
                                  key={cid}
                                  onClick={() => openChildConfig(cid)}
                                  className="w-full flex items-center gap-3 p-2.5 rounded-lg bg-gray-800 hover:bg-gray-700/50 border border-gray-700/50 transition-all text-left"
                                >
                                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${hasConfig ? "bg-green-500/20" : "bg-gray-700"}`}>
                                    <User size={14} className={hasConfig ? "text-green-400" : "text-gray-500"} />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-xs font-medium text-white truncate">{name}</div>
                                    <div className="text-[10px] text-gray-500">
                                      {hasConfig
                                        ? [config.ogsStart && "OGS", config.hortStart && "Hort", config.busArrival && "Bus"].filter(Boolean).join(" · ") || t('spaces.childScheduleConfigured')
                                        : t('spaces.childScheduleNotConfigured')}
                                    </div>
                                  </div>
                                  <ChevronRight size={14} className="text-gray-600 shrink-0" />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Child Schedule Modal */}
                        <AnimatePresence>
                          {showChildScheduleModal && (
                            <motion.div
                              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                              className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
                              onClick={() => setShowChildScheduleModal(false)}
                            >
                              <motion.div
                                initial={{ y: 100 }} animate={{ y: 0 }} exit={{ y: 100 }}
                                className="bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-md p-5 space-y-4"
                                onClick={e => e.stopPropagation()}
                              >
                                <div className="flex items-center justify-between">
                                  <h3 className="text-base font-bold text-white">{t('spaces.childScheduleEditTitle')}</h3>
                                  <button onClick={() => setShowChildScheduleModal(false)} className="text-gray-500 hover:text-white">
                                    <X size={18} />
                                  </button>
                                </div>
                                <div className="space-y-3">
                                  <div className="text-xs text-gray-400 font-medium">{t('spaces.childScheduleOgs')}</div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <div>
                                      <label className="text-[10px] text-gray-500 mb-1 block">{t('spaces.timetableStart')}</label>
                                      <input type="time" value={csOgsStart} onChange={e => setCsOgsStart(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                    <div>
                                      <label className="text-[10px] text-gray-500 mb-1 block">{t('spaces.timetableEnd')}</label>
                                      <input type="time" value={csOgsEnd} onChange={e => setCsOgsEnd(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                  </div>
                                  <div className="text-xs text-gray-400 font-medium">{t('spaces.childScheduleHort')}</div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <div>
                                      <label className="text-[10px] text-gray-500 mb-1 block">{t('spaces.timetableStart')}</label>
                                      <input type="time" value={csHortStart} onChange={e => setCsHortStart(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                    <div>
                                      <label className="text-[10px] text-gray-500 mb-1 block">{t('spaces.timetableEnd')}</label>
                                      <input type="time" value={csHortEnd} onChange={e => setCsHortEnd(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                  </div>
                                  <div className="text-xs text-gray-400 font-medium">{t('spaces.childScheduleBus')}</div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <div>
                                      <label className="text-[10px] text-gray-500 mb-1 block">{t('spaces.childScheduleBusArrival')}</label>
                                      <input type="time" value={csBusArr} onChange={e => setCsBusArr(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                    <div>
                                      <label className="text-[10px] text-gray-500 mb-1 block">{t('spaces.childScheduleBusDeparture')}</label>
                                      <input type="time" value={csBusDep} onChange={e => setCsBusDep(e.target.value)}
                                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                                    </div>
                                  </div>
                                  <div>
                                    <label className="text-xs text-gray-400 mb-1 block">{t('spaces.childScheduleNotes')}</label>
                                    <input value={csNotes} onChange={e => setCsNotes(e.target.value)}
                                      placeholder={t('spaces.childScheduleNotesPlaceholder')}
                                      className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-indigo-500 focus:outline-none" />
                                  </div>
                                </div>
                                <div className="flex gap-2 pt-1">
                                  <button onClick={() => setShowChildScheduleModal(false)}
                                    className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-xs font-medium rounded-xl hover:bg-gray-700 transition-colors">
                                    {t('common.cancel')}
                                  </button>
                                  <button onClick={handleSaveConfig}
                                    className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition-colors">
                                    {t('common.save')}
                                  </button>
                                </div>
                              </motion.div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </>
                    );
                  })()}

                  {/* Day Plan View (Eltern + Kind) */}
                  {!canManage && (() => {
                    const childProfiles: Record<string, { name?: string }> = (() => {
                      try { return JSON.parse(localStorage.getItem("aregoland_child_profiles") ?? "{}"); }
                      catch { return {}; }
                    })();
                    const childIds = Object.keys(childProfiles);
                    const selectedChild = dayPlanChildId ?? (childIds[0] || identity?.aregolandId || "");
                    const holiday = getHolidayForDate(selectedSpace.id, dayPlanDate);
                    const dayPlan = selectedChild ? buildDayPlan(selectedChild, dayPlanDate, selectedSpace.id) : [];

                    const typeIcon = (t: DayPlanEntryType) => {
                      switch (t) {
                        case "lesson": return "📚";
                        case "break": return "☕";
                        case "ogs": return "🏫";
                        case "bus": return "🚌";
                        case "hort": return "🎨";
                      }
                    };
                    const typeColor = (t: DayPlanEntryType) => {
                      switch (t) {
                        case "lesson": return "border-blue-500/30 bg-blue-500/5";
                        case "break": return "border-gray-500/30 bg-gray-500/5";
                        case "ogs": return "border-green-500/30 bg-green-500/5";
                        case "bus": return "border-yellow-500/30 bg-yellow-500/5";
                        case "hort": return "border-purple-500/30 bg-purple-500/5";
                      }
                    };

                    const shiftDate = (days: number) => {
                      const d = new Date(dayPlanDate + "T00:00:00");
                      d.setDate(d.getDate() + days);
                      setDayPlanDate(d.toISOString().slice(0, 10));
                    };

                    const dayLabel = (() => {
                      const today = new Date().toISOString().slice(0, 10);
                      const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); })();
                      if (dayPlanDate === today) return t('spaces.dayPlanToday');
                      if (dayPlanDate === tomorrow) return t('spaces.dayPlanTomorrow');
                      return new Date(dayPlanDate + "T00:00:00").toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
                    })();

                    // Filter for child view: only lessons and breaks
                    const visiblePlan = isChild
                      ? dayPlan.filter(e => e.type === "lesson" || e.type === "break")
                      : dayPlan;

                    return (
                      <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-semibold text-white">{t('spaces.dayPlanTitle')}</div>
                          <div className="flex items-center gap-1">
                            <button onClick={() => shiftDate(-1)} className="w-7 h-7 rounded-lg bg-gray-700 hover:bg-gray-600 flex items-center justify-center text-gray-400">
                              <ArrowLeft size={12} />
                            </button>
                            <span className="text-[11px] text-gray-400 min-w-[70px] text-center">{dayLabel}</span>
                            <button onClick={() => shiftDate(1)} className="w-7 h-7 rounded-lg bg-gray-700 hover:bg-gray-600 flex items-center justify-center text-gray-400">
                              <ChevronRight size={12} />
                            </button>
                          </div>
                        </div>

                        {/* Child selector (if multiple children) */}
                        {childIds.length > 1 && (
                          <div className="flex gap-1.5 flex-wrap">
                            {childIds.map(cid => (
                              <button
                                key={cid}
                                onClick={() => setDayPlanChildId(cid)}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-medium border transition-all ${
                                  selectedChild === cid
                                    ? "border-indigo-500 bg-indigo-500/10 text-indigo-300"
                                    : "border-gray-700 bg-gray-800/50 text-gray-400"
                                }`}
                              >
                                {childProfiles[cid]?.name ?? cid.slice(0, 8)}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Holiday notice */}
                        {holiday ? (
                          <div className="flex flex-col items-center py-6 text-center space-y-2">
                            <div className="text-2xl">🎉</div>
                            <div className="text-sm font-semibold text-white">{t('spaces.dayPlanNoSchool')}</div>
                            <div className="text-xs text-gray-500">{holiday.title}</div>
                          </div>
                        ) : visiblePlan.length === 0 ? (
                          <div className="flex flex-col items-center py-6 text-center space-y-2">
                            <div className="text-2xl">📭</div>
                            <div className="text-xs text-gray-400">{t('spaces.dayPlanEmpty')}</div>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {visiblePlan.map((entry, i) => (
                              <div key={i} className={`rounded-lg border p-2.5 flex items-center gap-3 ${typeColor(entry.type)}`}>
                                <div className="text-base shrink-0">{typeIcon(entry.type)}</div>
                                <div className="text-center shrink-0 w-12">
                                  <div className="text-[11px] font-bold text-white">{entry.time}</div>
                                  {entry.time !== entry.endTime && (
                                    <div className="text-[9px] text-gray-500">{entry.endTime}</div>
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className={`text-xs font-medium ${entry.status === "cancelled" ? "line-through text-red-400" : "text-white"}`}>
                                    {entry.label}
                                  </div>
                                  {!isChild && entry.detail && (
                                    <div className={`text-[10px] mt-0.5 ${entry.status === "substitution" ? "text-orange-400" : "text-gray-500"}`}>
                                      {entry.detail}
                                    </div>
                                  )}
                                </div>
                                {entry.status && entry.status !== "normal" && (
                                  <div className={`text-[9px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                                    entry.status === "cancelled" ? "bg-red-500/20 text-red-400" : "bg-orange-500/20 text-orange-400"
                                  }`}>
                                    {entry.status === "cancelled" ? "✕" : "↻"}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Create/Edit Form Modal */}
                  <AnimatePresence>
                    {showTimetableForm && canManage && (
                      <motion.div
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                        className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
                        onClick={() => setShowTimetableForm(false)}
                      >
                        <motion.div
                          initial={{ y: 100 }} animate={{ y: 0 }} exit={{ y: 100 }}
                          className="bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-md p-5 space-y-4"
                          onClick={e => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-between">
                            <h3 className="text-base font-bold text-white">
                              {editingEntry ? t('spaces.timetableEditEntry') : t('spaces.timetableAddEntry')}
                            </h3>
                            <button onClick={() => setShowTimetableForm(false)} className="text-gray-500 hover:text-white">
                              <X size={18} />
                            </button>
                          </div>

                          <div className="space-y-3">
                            <div>
                              <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableSubject')}</label>
                              <input
                                value={ttSubject} onChange={e => setTtSubject(e.target.value)}
                                placeholder={t('spaces.timetableSubjectPlaceholder')}
                                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-indigo-500 focus:outline-none"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableTeacher')}</label>
                                <input
                                  value={ttTeacher} onChange={e => setTtTeacher(e.target.value)}
                                  placeholder={t('spaces.timetableTeacherPlaceholder')}
                                  className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-indigo-500 focus:outline-none"
                                />
                              </div>
                              <div>
                                <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableRoom')}</label>
                                <input
                                  value={ttRoom} onChange={e => setTtRoom(e.target.value)}
                                  placeholder={t('spaces.timetableRoomPlaceholder')}
                                  className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-indigo-500 focus:outline-none"
                                />
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableStart')}</label>
                                <input
                                  type="time" value={ttStart} onChange={e => setTtStart(e.target.value)}
                                  className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                                />
                              </div>
                              <div>
                                <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableEnd')}</label>
                                <input
                                  type="time" value={ttEnd} onChange={e => setTtEnd(e.target.value)}
                                  className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                                />
                              </div>
                            </div>

                            {/* Status selector */}
                            <div>
                              <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableStatusLabel')}</label>
                              <div className="flex gap-1.5">
                                {(["normal", "cancelled", "substitution"] as const).map(s => (
                                  <button
                                    key={s}
                                    type="button"
                                    onClick={() => setTtStatus(s)}
                                    className={`flex-1 py-2 rounded-lg text-xs font-medium border transition-all ${
                                      ttStatus === s
                                        ? s === "normal" ? "border-green-500 bg-green-500/10 text-green-300"
                                          : s === "cancelled" ? "border-red-500 bg-red-500/10 text-red-300"
                                          : "border-orange-500 bg-orange-500/10 text-orange-300"
                                        : "border-gray-700 bg-gray-800/50 text-gray-400"
                                    }`}
                                  >
                                    {statusLabel(s)}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {/* Substitution fields */}
                            {ttStatus === "substitution" && (
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableSubTeacher')}</label>
                                  <input
                                    value={ttSubTeacher} onChange={e => setTtSubTeacher(e.target.value)}
                                    placeholder={t('spaces.timetableSubTeacherPlaceholder')}
                                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-orange-500 focus:outline-none"
                                  />
                                </div>
                                <div>
                                  <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableSubRoom')}</label>
                                  <input
                                    value={ttSubRoom} onChange={e => setTtSubRoom(e.target.value)}
                                    placeholder={t('spaces.timetableRoomPlaceholder')}
                                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-orange-500 focus:outline-none"
                                  />
                                </div>
                              </div>
                            )}

                            {/* Status note */}
                            {ttStatus !== "normal" && (
                              <div>
                                <label className="text-xs text-gray-400 mb-1 block">{t('spaces.timetableStatusNote')}</label>
                                <input
                                  value={ttNote} onChange={e => setTtNote(e.target.value)}
                                  placeholder={t('spaces.timetableStatusNotePlaceholder')}
                                  className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-indigo-500 focus:outline-none"
                                />
                              </div>
                            )}
                          </div>

                          <div className="flex gap-2 pt-1">
                            {editingEntry && (
                              <button
                                onClick={() => handleDelete(editingEntry.id)}
                                className="px-4 py-2.5 rounded-xl bg-red-600/20 text-red-400 text-xs font-medium hover:bg-red-600/30 transition-colors"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                            <button
                              onClick={() => setShowTimetableForm(false)}
                              className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-xs font-medium rounded-xl hover:bg-gray-700 transition-colors"
                            >
                              {t('common.cancel')}
                            </button>
                            <button
                              onClick={handleSave}
                              disabled={!ttSubject.trim()}
                              className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:hover:bg-indigo-600 text-white text-xs font-bold rounded-xl transition-colors"
                            >
                              {editingEntry ? t('common.save') : t('spaces.timetableAddEntry')}
                            </button>
                          </div>
                        </motion.div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })()}

            {/* ── WORLD TAB ── */}
            {activeTab === "world" && !spacePayMemberBlocked && (
              <div className="flex flex-col items-center text-center py-10 space-y-5">
                <div className="w-20 h-20 rounded-full bg-gradient-to-br from-emerald-600 to-teal-500 flex items-center justify-center text-3xl shadow-lg shadow-emerald-600/20">
                  <Globe size={36} className="text-white" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-xl font-bold text-white">{t('spaces.worldTitle')}</h2>
                  <p className="text-sm text-gray-400 max-w-xs leading-relaxed">{t('spaces.worldDesc')}</p>
                </div>
                <div className="flex flex-wrap justify-center gap-2 max-w-xs">
                  {["FSK 6", "FSK 12", "FSK 16", "FSK 18"].map(fsk => (
                    <span key={fsk} className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-gray-800 border border-gray-700/50 text-gray-400">{fsk}</span>
                  ))}
                </div>
                <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 max-w-xs">
                  <p className="text-xs text-emerald-300/80 leading-relaxed">{t('spaces.worldPrivacy')}</p>
                </div>
                <span className="px-4 py-2 rounded-full bg-gray-800 border border-gray-700/50 text-xs font-medium text-gray-500">{t('spaces.comingSoon')}</span>
              </div>
            )}

            {/* ── PRIVACY TAB ── */}
            {activeTab === "privacy" && <PrivacyPolicy />}

            {/* ── 1171b: REPORTS TAB — Meldungen-Inbox für die eigene Rolle ── */}
            {activeTab === "reports" && !spacePayMemberBlocked && (() => {
              const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
              // 1176: nur Gründer/Admin dürfen Soft-Blocks setzen. „Mit der
              // entsprechenden Permission" laut Aufgaben-Body — Founder/Admin
              // plus Custom-Rollen, die explizit für Mod-Aufgaben gewählt
              // wurden (heuristisch: gleich der Empfänger-Rolle der Meldung).
              const canSetSoftBlock = myRole === "founder" || myRole === "admin";
              // Inbox: alle Meldungen, deren targetRoleId meiner Rolle entspricht.
              const inbox = (selectedSpace.reports ?? [])
                .filter(r => r.targetRoleId === myRole)
                .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
              const openReports = inbox.filter(r => !isReportSeen(r.id));
              const seenReports = inbox.filter(r => isReportSeen(r.id));
              void reportSeenBump;

              const findMember = (aid: string) => selectedSpace.members.find(m => m.aregolandId === aid);
              const formatTs = (iso: string) => {
                const d = new Date(iso);
                return d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
              };

              const renderRow = (r: SpaceReport) => {
                const target = findMember(r.targetId);
                const reporter = r.reporterAnonymous ? null : findMember(r.reporterId);
                const targetLabel = r.type === "member"
                  ? (target ? memberDisplayName(target, selectedSpace) : r.targetId)
                  : (target ? memberDisplayName(target, selectedSpace) : r.targetId);
                const seen = isReportSeen(r.id);
                const attachedBlock = softBlocksByReport[r.id];
                const attachedBan = permanentBansByReport[r.id];
                return (
                  <div key={r.id} className={`rounded-xl border p-3 space-y-2 ${seen ? "bg-gray-800/30 border-gray-700/30" : "bg-amber-500/5 border-amber-500/20"}`}>
                    <div className="flex items-start gap-2">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${r.type === "message" ? "bg-blue-500/15 text-blue-400" : "bg-purple-500/15 text-purple-400"}`}>
                        {r.type === "message" ? <MessageCircle size={14} /> : <User size={14} />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                            {r.type === "message" ? t('spaces.reportTypeMessage') : t('spaces.reportTypeMember')}
                          </span>
                          <span className="text-[10px] text-gray-600">{formatTs(r.createdAt)}</span>
                        </div>
                        {r.type === "message" && r.preview && (
                          <button
                            onClick={() => handleOpenReportTarget(r)}
                            className="block w-full text-left text-xs text-gray-200 bg-gray-900/60 rounded-lg px-2 py-1.5 mb-1 hover:bg-gray-900 transition-colors line-clamp-3"
                          >
                            {r.preview}
                          </button>
                        )}
                        <div className="text-[11px] text-gray-400 space-y-0.5">
                          <button
                            onClick={() => handleOpenReportTarget(r)}
                            className="text-blue-400 hover:text-blue-300 underline underline-offset-2"
                          >
                            {r.type === "member" ? t('spaces.reportOpenMember', { name: targetLabel }) : t('spaces.reportOpenMessage')}
                          </button>
                          <div className="flex items-center gap-1">
                            <span className="text-gray-500">{t('spaces.reportReporterLabel')}:</span>
                            {r.reporterAnonymous ? (
                              <span className="text-gray-400 italic">{t('spaces.reportAnonymousLabel')}</span>
                            ) : reporter ? (
                              <button
                                onClick={() => setActiveTab("members")}
                                className="text-blue-400 hover:text-blue-300 underline underline-offset-2"
                              >
                                {memberDisplayName(reporter, selectedSpace)}
                              </button>
                            ) : (
                              <span className="text-gray-500 font-mono">{r.reporterId}</span>
                            )}
                          </div>
                          {r.note && (
                            <div className="bg-gray-900/40 rounded-md px-2 py-1.5 mt-1 text-gray-300">
                              <div className="text-[9px] text-gray-500 uppercase tracking-wider mb-0.5">{t('spaces.reportNote')}</div>
                              {r.note}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    {attachedBan ? (
                      <div className="bg-red-600/15 border border-red-500/40 rounded-lg px-2.5 py-2 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-red-200 uppercase tracking-wider">
                          <Ban size={11} />
                          {t('spaces.permanentBanStatusLabel')}
                        </div>
                        <div className="text-[11px] text-gray-300">
                          {t('spaces.permanentBanStatusBody')}
                        </div>
                        <button
                          onClick={() => handleRevokePermanentBan(r, attachedBan)}
                          className="w-full py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
                        >
                          <Unlock size={12} />
                          {t('spaces.permanentBanRevoke')}
                        </button>
                      </div>
                    ) : attachedBlock ? (
                      <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-2 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-red-300 uppercase tracking-wider">
                          <Lock size={11} />
                          {t('spaces.softBlockStatusLabel')}
                        </div>
                        <div className="text-[11px] text-gray-300">
                          {t('spaces.softBlockStatusBody', { date: formatBlockExpiry(attachedBlock.expires_at) })}
                        </div>
                        <button
                          onClick={() => handleRevokeSoftBlock(r, attachedBlock)}
                          className="w-full py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
                        >
                          <Unlock size={12} />
                          {t('spaces.softBlockRevoke')}
                        </button>
                        {canSetSoftBlock && (
                          <button
                            onClick={() => handleOpenPermanentBanBagatelle(r)}
                            className="w-full py-1.5 bg-red-700/30 hover:bg-red-700/40 text-red-200 ring-1 ring-red-500/40 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
                          >
                            <Ban size={12} />
                            {t('spaces.permanentBanSet')}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {!seen && (
                          <button
                            onClick={() => handleMarkReportSeen(r.id)}
                            className="w-full py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
                          >
                            <Check size={12} />
                            {t('spaces.reportMarkSeen')}
                          </button>
                        )}
                        {canSetSoftBlock && (
                          <button
                            onClick={() => handleOpenSoftBlockBagatelle(r)}
                            className="w-full py-1.5 bg-red-600/20 hover:bg-red-600/30 text-red-300 ring-1 ring-red-500/30 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
                          >
                            <Lock size={12} />
                            {t('spaces.softBlockSet')}
                          </button>
                        )}
                        {canSetSoftBlock && (
                          <button
                            onClick={() => handleOpenPermanentBanBagatelle(r)}
                            className="w-full py-1.5 bg-red-700/30 hover:bg-red-700/40 text-red-200 ring-1 ring-red-500/40 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
                          >
                            <Ban size={12} />
                            {t('spaces.permanentBanSet')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              };

              return (
                <div className="space-y-4">
                  <div className="bg-gray-800/40 border border-gray-700/40 rounded-xl px-3 py-2.5 flex items-start gap-2">
                    <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                    <p className="text-[11px] text-gray-400 leading-relaxed">{t('spaces.reportsTabHint')}</p>
                  </div>

                  <div>
                    <h3 className="text-xs font-bold text-amber-300 uppercase tracking-wider px-1 mb-2">
                      {t('spaces.reportOpen')} ({openReports.length})
                    </h3>
                    {openReports.length === 0 ? (
                      <p className="text-xs text-gray-600 italic px-1">{t('spaces.reportsNoneOpen')}</p>
                    ) : (
                      <div className="space-y-2">
                        {openReports.map(renderRow)}
                      </div>
                    )}
                  </div>

                  {seenReports.length > 0 && (
                    <div>
                      <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-1 mb-2">
                        {t('spaces.reportSeen')} ({seenReports.length})
                      </h3>
                      <div className="space-y-2">
                        {seenReports.map(renderRow)}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </div>

      {/* ── ABSENCE REPORT MODAL ── */}
      <AnimatePresence>
        {showAbsenceModal && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
            onClick={() => setShowAbsenceModal(false)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
              onClick={e => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white">{t("spaces.reportAbsence")}</h3>
                <button onClick={() => setShowAbsenceModal(false)} className="p-1 text-gray-500 hover:text-white"><X size={20} /></button>
              </div>

              {/* Step indicator */}
              <div className="flex gap-1">
                {(absenceIsParent ? [0, 1, 2] : [0, 1, 2]).map(s => (
                  <div key={s} className={`h-1 flex-1 rounded-full transition-colors ${absenceStep >= s ? "bg-orange-500" : "bg-gray-700"}`} />
                ))}
              </div>

              {/* ── PARENT FLOW ── */}
              {absenceIsParent && absenceStep === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.absenceSelectChild")}</p>
                  <div className="space-y-2">
                    {absenceLinkedChildren.map(child => (
                      <button
                        key={child.child_id}
                        onClick={() => { setAbsenceSelectedChild(child.child_id); setAbsenceStep(1); }}
                        className={`w-full flex items-center gap-3 p-3 rounded-xl border transition-all ${
                          absenceSelectedChild === child.child_id
                            ? "border-orange-500 bg-orange-500/10"
                            : "border-gray-700/50 bg-gray-800/50 hover:bg-gray-800"
                        }`}
                      >
                        <div className="w-10 h-10 rounded-full bg-gray-700 flex items-center justify-center text-sm font-bold text-white">
                          {(child.firstName || child.displayName || child.child_id)?.[0]?.toUpperCase() ?? "?"}
                        </div>
                        <span className="text-sm font-medium text-white">{child.firstName || child.displayName || child.child_id.slice(0, 8)}</span>
                        <ChevronRight size={16} className="ml-auto text-gray-600" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {absenceIsParent && absenceStep === 1 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.absenceSelectType")}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { type: "sick" as const, icon: Heart, label: t("spaces.absenceTypeSick"), color: "red" },
                      { type: "other" as const, icon: Info, label: t("spaces.absenceTypeOther"), color: "gray" },
                    ]).map(opt => (
                      <button
                        key={opt.type}
                        onClick={() => { setAbsenceType(opt.type); setAbsenceStep(2); }}
                        className={`flex flex-col items-center gap-2 p-4 rounded-xl border transition-all ${
                          absenceType === opt.type ? `border-${opt.color}-500 bg-${opt.color}-500/10` : "border-gray-700/50 bg-gray-800/50 hover:bg-gray-800"
                        }`}
                      >
                        <opt.icon size={24} className={`text-${opt.color}-400`} />
                        <span className="text-xs font-medium text-white">{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {absenceIsParent && absenceStep === 2 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.absenceConfirm")}</p>
                  {absenceType === "other" && (
                    <input
                      type="text" value={absenceLabel} onChange={e => setAbsenceLabel(e.target.value)}
                      placeholder={t("spaces.absenceLabelPlaceholder")}
                      className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-orange-500"
                    />
                  )}
                  <textarea
                    value={absenceNote} onChange={e => setAbsenceNote(e.target.value)}
                    placeholder={t("spaces.absenceNotePlaceholder")} rows={2}
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-orange-500 resize-none"
                  />
                  <div className="flex gap-2">
                    <button onClick={() => setAbsenceStep(1)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.back")}</button>
                    <button onClick={submitAbsenceReport} className="flex-1 py-2.5 bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold rounded-xl transition-colors">{t("spaces.absenceSubmit")}</button>
                  </div>
                </div>
              )}

              {/* ── EMPLOYEE FLOW ── */}
              {!absenceIsParent && absenceStep === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.absenceSelectType")}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { type: "sick" as const, icon: Heart, label: t("spaces.absenceTypeSick"), color: "text-red-400", border: "border-red-500 bg-red-500/10" },
                      { type: "homeoffice" as const, icon: Home, label: t("spaces.absenceTypeHomeoffice"), color: "text-blue-400", border: "border-blue-500 bg-blue-500/10" },
                      { type: "vacation" as const, icon: Calendar, label: t("spaces.absenceTypeVacation"), color: "text-green-400", border: "border-green-500 bg-green-500/10" },
                      { type: "other" as const, icon: Info, label: t("spaces.absenceTypeOther"), color: "text-gray-400", border: "border-gray-500 bg-gray-500/10" },
                    ]).map(opt => (
                      <button
                        key={opt.type}
                        onClick={() => { setAbsenceType(opt.type); setAbsenceStep(1); }}
                        className={`flex flex-col items-center gap-2 p-4 rounded-xl border transition-all ${
                          absenceType === opt.type ? opt.border : "border-gray-700/50 bg-gray-800/50 hover:bg-gray-800"
                        }`}
                      >
                        <opt.icon size={24} className={opt.color} />
                        <span className="text-xs font-medium text-white">{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {!absenceIsParent && absenceStep === 1 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.absenceSelectPeriod")}</p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setAbsenceRangeMode("today")}
                      className={`flex-1 py-2.5 text-sm font-medium rounded-xl border transition-all ${
                        absenceRangeMode === "today" ? "border-orange-500 bg-orange-500/10 text-orange-300" : "border-gray-700 bg-gray-800 text-gray-400 hover:bg-gray-700"
                      }`}
                    >{t("spaces.absenceToday")}</button>
                    <button
                      onClick={() => setAbsenceRangeMode("range")}
                      className={`flex-1 py-2.5 text-sm font-medium rounded-xl border transition-all ${
                        absenceRangeMode === "range" ? "border-orange-500 bg-orange-500/10 text-orange-300" : "border-gray-700 bg-gray-800 text-gray-400 hover:bg-gray-700"
                      }`}
                    >{t("spaces.absenceDateRange")}</button>
                  </div>
                  {absenceRangeMode === "range" && (
                    <div className="flex gap-2">
                      <div className="flex-1">
                        <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.absenceFrom")}</label>
                        <input type="date" value={absenceStartDate} onChange={e => setAbsenceStartDate(e.target.value)}
                          className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-orange-500" />
                      </div>
                      <div className="flex-1">
                        <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.absenceTo")}</label>
                        <input type="date" value={absenceEndDate} onChange={e => setAbsenceEndDate(e.target.value)}
                          className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-orange-500" />
                      </div>
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button onClick={() => setAbsenceStep(0)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.back")}</button>
                    <button onClick={() => setAbsenceStep(2)} className="flex-1 py-2.5 bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold rounded-xl transition-colors">{t("common.next")}</button>
                  </div>
                </div>
              )}

              {!absenceIsParent && absenceStep === 2 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.absenceConfirm")}</p>
                  <div className="bg-gray-800/50 rounded-xl p-3 space-y-1 text-sm">
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.absenceTypeLabel")}</span><span className="text-white font-medium">{t(`spaces.absenceType${absenceType.charAt(0).toUpperCase() + absenceType.slice(1)}`)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.absencePeriodLabel")}</span><span className="text-white font-medium">{absenceRangeMode === "today" ? t("spaces.absenceToday") : `${absenceStartDate} – ${absenceEndDate || "?"}`}</span></div>
                  </div>
                  {absenceType === "other" && (
                    <input
                      type="text" value={absenceLabel} onChange={e => setAbsenceLabel(e.target.value)}
                      placeholder={t("spaces.absenceLabelPlaceholder")}
                      className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-orange-500"
                    />
                  )}
                  <textarea
                    value={absenceNote} onChange={e => setAbsenceNote(e.target.value)}
                    placeholder={t("spaces.absenceNotePlaceholder")} rows={2}
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-orange-500 resize-none"
                  />
                  <div className="flex gap-2">
                    <button onClick={() => setAbsenceStep(1)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.back")}</button>
                    <button onClick={submitAbsenceReport} className="flex-1 py-2.5 bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold rounded-xl transition-colors">{t("spaces.absenceSubmit")}</button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── BOOKING TEMPLATE CREATOR MODAL ── */}
      <AnimatePresence>
        {showBookingWizard && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
            onClick={() => setShowBookingWizard(false)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white">{t("spaces.bookingCreateSlots")}</h3>
                <button onClick={() => setShowBookingWizard(false)} className="p-1 text-gray-500 hover:text-white"><X size={20} /></button>
              </div>

              {/* Step indicator */}
              <div className="flex gap-1">
                {[0, 1, 2, 3, 4].map(s => (
                  <div key={s} className={`h-1 flex-1 rounded-full transition-colors ${bookingStep >= s ? "bg-blue-500" : "bg-gray-700"}`} />
                ))}
              </div>

              {/* Step 0: Titel + Datum */}
              {bookingStep === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.bookingStepTitleDate")}</p>
                  <div>
                    <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.bookingTemplateTitle")}</label>
                    <input
                      type="text" value={bookingTitle} onChange={e => setBookingTitle(e.target.value)}
                      placeholder={t("spaces.bookingTitlePlaceholder")}
                      className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.bookingDateLabel")}</label>
                    <input
                      type="date" value={bookingDate} onChange={e => setBookingDate(e.target.value)}
                      className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <button
                    onClick={() => bookingTitle.trim() && setBookingStep(1)}
                    disabled={!bookingTitle.trim()}
                    className="w-full py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-sm font-bold rounded-xl transition-colors"
                  >{t("common.next")}</button>
                </div>
              )}

              {/* Step 1: Zeitfenster */}
              {bookingStep === 1 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.bookingTimeWindow")}</p>
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.bookingStartTime")}</label>
                      <input
                        type="time" value={bookingStartTime} onChange={e => setBookingStartTime(e.target.value)}
                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="flex-1">
                      <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.bookingEndTime")}</label>
                      <input
                        type="time" value={bookingEndTime} onChange={e => setBookingEndTime(e.target.value)}
                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setBookingStep(0)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.back")}</button>
                    <button onClick={() => setBookingStep(2)} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold rounded-xl transition-colors">{t("common.next")}</button>
                  </div>
                </div>
              )}

              {/* Step 2: Slot-Dauer + Pause */}
              {bookingStep === 2 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.bookingSlotDuration")}</p>
                  <div className="grid grid-cols-5 gap-2">
                    {[10, 15, 20, 30, 60].map(d => (
                      <button
                        key={d}
                        onClick={() => setBookingSlotDuration(d)}
                        className={`py-2.5 text-sm font-medium rounded-xl border transition-all ${
                          bookingSlotDuration === d
                            ? "border-blue-500 bg-blue-500/10 text-blue-300"
                            : "border-gray-700 bg-gray-800 text-gray-400 hover:bg-gray-700"
                        }`}
                      >{d} min</button>
                    ))}
                  </div>
                  <div>
                    <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.bookingBreakBetween")}</label>
                    <div className="grid grid-cols-4 gap-2">
                      {[0, 5, 10, 15].map(b => (
                        <button
                          key={b}
                          onClick={() => setBookingBreakMin(b)}
                          className={`py-2 text-sm font-medium rounded-xl border transition-all ${
                            bookingBreakMin === b
                              ? "border-blue-500 bg-blue-500/10 text-blue-300"
                              : "border-gray-700 bg-gray-800 text-gray-400 hover:bg-gray-700"
                          }`}
                        >{b === 0 ? t("spaces.bookingNoBreak") : `${b} min`}</button>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setBookingStep(1)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.back")}</button>
                    <button onClick={() => setBookingStep(3)} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold rounded-xl transition-colors">{t("common.next")}</button>
                  </div>
                </div>
              )}

              {/* Step 3: Flexibilität + Max pro Mitglied */}
              {bookingStep === 3 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.bookingSlotFlex")}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { value: "fixed" as const, icon: Lock, label: t("spaces.bookingFlexFixed"), desc: t("spaces.bookingFlexFixedDesc"), color: "blue" },
                      { value: "flexible" as const, icon: Clock, label: t("spaces.bookingFlexFlexible"), desc: t("spaces.bookingFlexFlexibleDesc"), color: "green" },
                    ]).map(opt => (
                      <button
                        key={opt.value}
                        onClick={() => setBookingSlotFlex(opt.value)}
                        className={`flex flex-col items-center gap-2 p-4 rounded-xl border transition-all ${
                          bookingSlotFlex === opt.value ? `border-${opt.color}-500 bg-${opt.color}-500/10` : "border-gray-700/50 bg-gray-800/50 hover:bg-gray-800"
                        }`}
                      >
                        <opt.icon size={24} className={`text-${opt.color}-400`} />
                        <span className="text-xs font-medium text-white">{opt.label}</span>
                        <span className="text-[10px] text-gray-500 text-center">{opt.desc}</span>
                      </button>
                    ))}
                  </div>
                  <div>
                    <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.bookingMaxPerMemberLabel")}</label>
                    <div className="grid grid-cols-5 gap-2">
                      {[1, 2, 3, 5, 10].map(n => (
                        <button
                          key={n}
                          onClick={() => setBookingMaxPerMember(n)}
                          className={`py-2 text-sm font-medium rounded-xl border transition-all ${
                            bookingMaxPerMember === n
                              ? "border-blue-500 bg-blue-500/10 text-blue-300"
                              : "border-gray-700 bg-gray-800 text-gray-400 hover:bg-gray-700"
                          }`}
                        >{n}</button>
                      ))}
                    </div>
                    <p className="text-[10px] text-gray-600 mt-1">{t("spaces.bookingMaxPerMemberDesc")}</p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setBookingStep(2)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.back")}</button>
                    <button onClick={() => setBookingStep(4)} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold rounded-xl transition-colors">{t("common.next")}</button>
                  </div>
                </div>
              )}

              {/* Step 4: Preview + Bestätigen */}
              {bookingStep === 4 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-400">{t("spaces.bookingPreview")}</p>
                  <div className="bg-gray-800/50 rounded-xl p-3 space-y-1 text-sm">
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingTemplateTitle")}</span><span className="text-white font-medium">{bookingTitle}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingDateLabel")}</span><span className="text-white font-medium">{bookingDate}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingTimeWindow")}</span><span className="text-white font-medium">{bookingStartTime} – {bookingEndTime}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingSlotDuration")}</span><span className="text-white font-medium">{bookingSlotDuration} min</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingBreakBetween")}</span><span className="text-white font-medium">{bookingBreakMin} min</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingSlotFlex")}</span><span className="text-white font-medium">{bookingSlotFlex === "fixed" ? t("spaces.bookingFlexFixed") : t("spaces.bookingFlexFlexible")}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingMaxPerMemberLabel")}</span><span className="text-white font-medium">{bookingMaxPerMember}</span></div>
                  </div>
                  {/* Generated slot preview */}
                  <div>
                    <p className="text-xs text-gray-500 mb-2">{t("spaces.bookingFreeSlots", { count: bookingPreviewSlots.length })}</p>
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {bookingPreviewSlots.map((slot, i) => (
                        <div key={i} className="flex items-center gap-2 px-3 py-1.5 bg-gray-800/50 rounded-lg text-sm">
                          <Clock size={12} className="text-blue-400 shrink-0" />
                          <span className="text-white">{slot.startTime} – {slot.endTime}</span>
                        </div>
                      ))}
                      {bookingPreviewSlots.length === 0 && (
                        <p className="text-xs text-gray-600 italic">{t("spaces.bookingNoSlotsGenerated")}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setBookingStep(3)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.back")}</button>
                    <button
                      onClick={submitBookingTemplate}
                      disabled={bookingPreviewSlots.length === 0}
                      className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-sm font-bold rounded-xl transition-colors"
                    >{t("spaces.bookingConfirmCreate")}</button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── BOOKING SLOT PICKER MODAL (Member) ── */}
      <AnimatePresence>
        {showSlotPicker && slotPickerTemplate && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
            onClick={() => setShowSlotPicker(false)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white">{t("spaces.bookingBookSlot")}</h3>
                <button onClick={() => setShowSlotPicker(false)} className="p-1 text-gray-500 hover:text-white"><X size={20} /></button>
              </div>

              {/* Template info */}
              <div className="bg-gray-800/50 rounded-xl p-3 space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingTemplateTitle")}</span><span className="text-white font-medium">{slotPickerTemplate.title}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingDateLabel")}</span><span className="text-white font-medium">{slotPickerTemplate.date}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t("spaces.bookingSlotDuration")}</span><span className="text-white font-medium">{slotPickerTemplate.slotDuration} min</span></div>
              </div>

              {/* Privacy-filtered slot list */}
              <div>
                <p className="text-xs text-gray-500 mb-2">{t("spaces.bookingSelectSlot")}</p>
                <div className="max-h-60 overflow-y-auto space-y-1">
                  {filterSlotsForMember(slotPickerTemplate.slots).map(slot => {
                    const isFree = slot.status === "free";
                    const isSelected = slotPickerConfirm === slot.id;
                    return (
                      <button
                        key={slot.id}
                        disabled={!isFree}
                        onClick={() => setSlotPickerConfirm(isSelected ? null : slot.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                          isSelected
                            ? "bg-blue-600/20 border border-blue-500 text-blue-300"
                            : isFree
                              ? "bg-gray-800/50 border border-gray-700/50 text-white hover:bg-gray-800"
                              : "bg-gray-800/30 border border-gray-800 text-gray-600 cursor-not-allowed"
                        }`}
                      >
                        <Clock size={14} className={isSelected ? "text-blue-400" : isFree ? "text-gray-400" : "text-gray-700"} />
                        <span className="flex-1 text-left">{slot.startTime} – {slot.endTime}</span>
                        {isFree && <span className="text-[10px] text-green-400">{t("spaces.bookingSlotFree")}</span>}
                        {slot.status === "booked" && <span className="text-[10px] text-gray-600">{t("spaces.bookingBooked")}</span>}
                        {slot.status === "blocked" && <Lock size={12} className="text-gray-600" />}
                        {isSelected && <Check size={14} className="text-blue-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Confirm / Request buttons */}
              <div className="flex gap-2">
                {slotPickerTemplate.slotFlex === "flexible" && (
                  <button
                    onClick={() => { setShowSlotPicker(false); openBookingRequestForm(slotPickerTemplate.id); }}
                    className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                  >{t("spaces.bookingRequestSlot")}</button>
                )}
                <button
                  onClick={confirmBookSlot}
                  disabled={!slotPickerConfirm}
                  className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-sm font-bold rounded-xl transition-colors"
                >{t("spaces.bookingConfirmBook")}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── BOOKING REQUEST FORM MODAL (Member) ── */}
      <AnimatePresence>
        {showBookingRequest && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
            onClick={() => setShowBookingRequest(false)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white">{t("spaces.bookingRequestSlot")}</h3>
                <button onClick={() => setShowBookingRequest(false)} className="p-1 text-gray-500 hover:text-white"><X size={20} /></button>
              </div>

              <p className="text-sm text-gray-400">{t("spaces.bookingRequestDesc")}</p>

              {/* Preferred times */}
              <div className="space-y-2">
                <label className="text-[10px] text-gray-500 block">{t("spaces.bookingPreferredTimes")}</label>
                {bookingReqTimes.map((time, i) => (
                  <div key={i} className="flex gap-2 items-center">
                    <input
                      type="text" value={time}
                      onChange={e => {
                        const updated = [...bookingReqTimes];
                        updated[i] = e.target.value;
                        setBookingReqTimes(updated);
                      }}
                      placeholder={t("spaces.bookingTimePlaceholder")}
                      className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500"
                    />
                    {bookingReqTimes.length > 1 && (
                      <button onClick={() => setBookingReqTimes(bookingReqTimes.filter((_, j) => j !== i))} className="p-1.5 text-gray-600 hover:text-red-400"><X size={16} /></button>
                    )}
                  </div>
                ))}
                {bookingReqTimes.length < 3 && (
                  <button
                    onClick={() => setBookingReqTimes([...bookingReqTimes, ""])}
                    className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1"
                  ><Plus size={12} /> {t("spaces.bookingAddTime")}</button>
                )}
              </div>

              {/* Message */}
              <div>
                <label className="text-[10px] text-gray-500 mb-1 block">{t("spaces.bookingRequestMessage")}</label>
                <textarea
                  value={bookingReqMessage} onChange={e => setBookingReqMessage(e.target.value)}
                  placeholder={t("spaces.bookingRequestMsgPlaceholder")} rows={3}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              {/* Submit */}
              <div className="flex gap-2">
                <button onClick={() => setShowBookingRequest(false)} className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors">{t("common.cancel")}</button>
                <button
                  onClick={submitBookingRequest}
                  className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold rounded-xl transition-colors"
                >{t("spaces.bookingRequestSubmit")}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 1171b: REPORT BOTTOM-SHEET (Nachricht oder Mitglied melden) ── */}
      <AnimatePresence>
        {reportSheet && selectedSpace && (() => {
          const targetRoles = getTargetRoles(selectedSpace);
          const isMessage = reportSheet.type === "message";
          return (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
              onClick={() => setReportSheet(null)}
            >
              <motion.div
                initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto"
                onClick={e => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-bold text-white flex items-center gap-2">
                    <Flag size={18} className="text-amber-400" />
                    {isMessage ? t('spaces.reportMessage') : t('spaces.reportMember')}
                  </h3>
                  <button onClick={() => setReportSheet(null)} className="p-1 text-gray-500 hover:text-white"><X size={20} /></button>
                </div>

                {isMessage && reportSheet.preview && (
                  <div className="bg-gray-800/60 border border-gray-700/50 rounded-xl px-3 py-2">
                    <div className="text-[10px] text-gray-500 uppercase tracking-wider mb-0.5">{t('spaces.reportPreviewLabel')}</div>
                    <div className="text-xs text-gray-300 line-clamp-3">{reportSheet.preview}</div>
                  </div>
                )}

                <div>
                  <label className="text-[10px] text-gray-500 mb-1.5 block uppercase tracking-wider">{t('spaces.reportTargetRole')}</label>
                  <div className="flex flex-wrap gap-1.5">
                    {targetRoles.map(r => (
                      <button
                        key={r.id}
                        onClick={() => setReportTargetRole(r.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                          reportTargetRole === r.id
                            ? "bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/50"
                            : "bg-gray-800 text-gray-400 hover:bg-gray-700"
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-gray-600 mt-1.5">{t('spaces.reportTargetRoleHint')}</p>
                </div>

                <div className="flex items-center justify-between gap-3 bg-gray-800/40 border border-gray-700/50 rounded-xl px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white">{t('spaces.reportAnonymous')}</div>
                    <div className="text-[10px] text-gray-500 leading-snug">
                      {reportAnonymous ? t('spaces.reportAnonymousOnDesc') : t('spaces.reportAnonymousOffDesc')}
                    </div>
                  </div>
                  <button
                    onClick={() => setReportAnonymous(a => !a)}
                    aria-label={t('spaces.reportAnonymous')}
                    className={`relative w-10 h-5 rounded-full transition-colors shrink-0 ${reportAnonymous ? "bg-blue-600" : "bg-gray-700"}`}
                  >
                    <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${reportAnonymous ? "translate-x-5" : "translate-x-0"}`} />
                  </button>
                </div>

                <div>
                  <label className="text-[10px] text-gray-500 mb-1 block uppercase tracking-wider">{t('spaces.reportNote')}</label>
                  <textarea
                    value={reportNote}
                    onChange={e => setReportNote(e.target.value)}
                    placeholder={t('spaces.reportNotePlaceholder')}
                    rows={3}
                    maxLength={500}
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={() => setReportSheet(null)}
                    className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                  >{t('common.cancel')}</button>
                  <button
                    onClick={submitReport}
                    className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold rounded-xl transition-colors"
                  >{t('spaces.reportSend')}</button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* ── 1176: BAGATELL-HINWEIS vor dem Soft-Block-Setzen ── */}
      <AnimatePresence>
        {softBlockBagatelle && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-4"
            onClick={() => setSoftBlockBagatelle(null)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-amber-500/30 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center gap-2">
                <AlertTriangle size={20} className="text-amber-400 shrink-0" />
                <h3 className="text-lg font-bold text-white">{t('spaces.softBlockBagatelleTitle')}</h3>
              </div>
              <p className="text-sm text-gray-300 leading-relaxed">{t('spaces.softBlockBagatelleBody')}</p>
              <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-amber-300 font-bold">{t('spaces.softBlockBagatelleNo')}</div>
                <div className="text-xs text-gray-300">{t('spaces.softBlockBagatelleNoList')}</div>
              </div>
              <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-red-300 font-bold">{t('spaces.softBlockBagatelleYes')}</div>
                <div className="text-xs text-gray-300">{t('spaces.softBlockBagatelleYesList')}</div>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  onClick={() => softBlockBagatelle && handleProceedToSoftBlockSheet(softBlockBagatelle.report)}
                  className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-bold rounded-xl transition-colors"
                >{t('spaces.softBlockBagatelleContinue')}</button>
                <button
                  onClick={() => setSoftBlockBagatelle(null)}
                  className="w-full py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                >{t('spaces.softBlockBagatelleAbort')}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 1176: SOFT-BLOCK-SHEET — Scope/Dauer/Begründung ── */}
      <AnimatePresence>
        {softBlockSheet && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-4"
            onClick={() => { setSoftBlockSheet(null); setSoftBlockSuggestion(null); }}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <Lock size={18} className="text-red-400" />
                  {t('spaces.softBlockSheetTitle')}
                </h3>
                <button
                  onClick={() => { setSoftBlockSheet(null); setSoftBlockSuggestion(null); }}
                  className="p-1 text-gray-500 hover:text-white"
                ><X size={20} /></button>
              </div>

              {softBlockSuggestion && softBlockSuggestion.stage > 1 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-amber-300 font-bold mb-1">
                    {t('spaces.softBlockStageLabel', { stage: softBlockSuggestion.stage })}
                  </div>
                  <div className="text-xs text-gray-300">
                    {softBlockSuggestion.stage === 2
                      ? t('spaces.softBlockStage2Hint', { count: softBlockSuggestion.count30 })
                      : t('spaces.softBlockStage3Hint', { count: softBlockSuggestion.count90 })}
                  </div>
                </div>
              )}

              <div>
                <label className="text-[10px] text-gray-500 mb-1.5 block uppercase tracking-wider">{t('spaces.softBlockScopeLabel')}</label>
                <div className="flex flex-col gap-1.5">
                  {(['space-post', 'space-call'] as SoftBlockScope[]).map(s => (
                    <button
                      key={s}
                      onClick={() => setSoftBlockScope(s)}
                      className={`text-left px-3 py-2 rounded-lg text-xs transition-all ${
                        softBlockScope === s
                          ? "bg-red-600/20 text-red-300 ring-1 ring-red-500/50"
                          : "bg-gray-800 text-gray-400 hover:bg-gray-700"
                      }`}
                    >
                      <div className="font-medium">{t(`spaces.softBlockScope_${s}`)}</div>
                      <div className="text-[10px] text-gray-500 mt-0.5">{t(`spaces.softBlockScope_${s}_desc`)}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-[10px] text-gray-500 mb-1.5 block uppercase tracking-wider">{t('spaces.softBlockDurationLabel')}</label>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 7, 30].map(d => (
                    <button
                      key={d}
                      onClick={() => setSoftBlockDays(d)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                        softBlockDays === d
                          ? "bg-red-600/20 text-red-300 ring-1 ring-red-500/50"
                          : "bg-gray-800 text-gray-400 hover:bg-gray-700"
                      }`}
                    >
                      {t('spaces.softBlockDurationDays', { count: d })}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-gray-600 mt-1.5">{t('spaces.softBlockDurationHint')}</p>
              </div>

              <div>
                <label className="text-[10px] text-gray-500 mb-1 block uppercase tracking-wider">{t('spaces.softBlockReasonLabel')}</label>
                <textarea
                  value={softBlockReason}
                  onChange={e => setSoftBlockReason(e.target.value)}
                  placeholder={t('spaces.softBlockReasonPlaceholder')}
                  rows={3}
                  maxLength={500}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-red-500 resize-none"
                />
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => { setSoftBlockSheet(null); setSoftBlockSuggestion(null); }}
                  className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                >{t('common.cancel')}</button>
                <button
                  onClick={handleSubmitSoftBlock}
                  className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-bold rounded-xl transition-colors"
                >{t('spaces.softBlockConfirm')}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 1208: PERMANENT-BANN BAGATELL-HINWEIS ── */}
      <AnimatePresence>
        {permanentBanBagatelle && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-4"
            onClick={() => setPermanentBanBagatelle(null)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-red-500/40 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center gap-2">
                <Ban size={20} className="text-red-300 shrink-0" />
                <h3 className="text-lg font-bold text-white">{t('spaces.permanentBanBagatelleTitle')}</h3>
              </div>
              <p className="text-sm text-gray-300 leading-relaxed">{t('spaces.permanentBanBagatelleBody')}</p>
              <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-amber-300 font-bold">{t('spaces.softBlockBagatelleNo')}</div>
                <div className="text-xs text-gray-300">{t('spaces.softBlockBagatelleNoList')}</div>
              </div>
              <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-red-300 font-bold">{t('spaces.softBlockBagatelleYes')}</div>
                <div className="text-xs text-gray-300">{t('spaces.softBlockBagatelleYesList')}</div>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  onClick={() => permanentBanBagatelle && handleProceedToPermanentBanSheet(permanentBanBagatelle.report)}
                  className="w-full py-2.5 bg-red-700 hover:bg-red-600 text-white text-sm font-bold rounded-xl transition-colors"
                >{t('spaces.permanentBanBagatelleContinue')}</button>
                <button
                  onClick={() => setPermanentBanBagatelle(null)}
                  className="w-full py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                >{t('spaces.softBlockBagatelleAbort')}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 1208: PERMANENT-BANN SHEET — nur Begründungs-Eingabe ── */}
      <AnimatePresence>
        {permanentBanSheet && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-4"
            onClick={() => setPermanentBanSheet(null)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-red-500/40 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <Ban size={18} className="text-red-300" />
                  {t('spaces.permanentBanSheetTitle')}
                </h3>
                <button
                  onClick={() => setPermanentBanSheet(null)}
                  className="p-1 text-gray-500 hover:text-white"
                ><X size={20} /></button>
              </div>

              <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2">
                <div className="text-xs text-gray-300 leading-relaxed">{t('spaces.permanentBanSheetHint')}</div>
              </div>

              <div>
                <label className="text-[10px] text-gray-500 mb-1 block uppercase tracking-wider">{t('spaces.permanentBanReasonLabel')}</label>
                <textarea
                  value={permanentBanReason}
                  onChange={e => setPermanentBanReason(e.target.value)}
                  placeholder={t('spaces.permanentBanReasonPlaceholder')}
                  rows={3}
                  maxLength={500}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-red-500 resize-none"
                />
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => setPermanentBanSheet(null)}
                  className="flex-1 py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                >{t('common.cancel')}</button>
                <button
                  onClick={handleSubmitPermanentBan}
                  className="flex-1 py-2.5 bg-red-700 hover:bg-red-600 text-white text-sm font-bold rounded-xl transition-colors"
                >{t('spaces.permanentBanConfirm')}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 1173b: Confirmation-Dialog wenn der Ersteller sich selbst keinen
         Lese-Zugriff auf den neuen/editierten Kanal gibt (Privacy by Design).
         Raum-Erstellung läuft seit 1195c inline im CreateRoomSheet — siehe
         dort die Self-Access-Buttons. ── */}
      <AnimatePresence>
        {pendingCreateChannel && selectedSpace && (() => {
          const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
          const myRoleIsRealRole = !!myRole; // Auch "founder"/"admin" sind valide Rollen.
          const isEdit = pendingCreateChannel === "edit";
          const bodyKey = isEdit ? "spaces.channelNoSelfAccessBodyEdit" : "spaces.channelNoSelfAccessBody";
          const confirmKey = isEdit ? "spaces.channelSaveAnyway" : "spaces.channelCreateAnyway";
          return (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-4"
              onClick={() => setPendingCreateChannel(null)}
            >
              <motion.div
                initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
                onClick={e => e.stopPropagation()}
              >
                <div className="flex items-center gap-2">
                  <Lock size={18} className="text-amber-400 shrink-0" />
                  <h3 className="text-lg font-bold text-white">{t('spaces.channelNoSelfAccessTitle')}</h3>
                </div>
                <p className="text-sm text-gray-300 leading-relaxed">{t(bodyKey)}</p>
                {!myRoleIsRealRole && (
                  <p className="text-xs text-amber-400 leading-relaxed">{t('spaces.channelNoSelfAccessNoRole')}</p>
                )}
                <div className="flex flex-col gap-2">
                  {myRoleIsRealRole && (
                    <button
                      onClick={() => handleGrantSelfAccessAndCreate()}
                      className="w-full py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold rounded-xl transition-colors"
                    >{t('spaces.channelGrantSelfAccess')}</button>
                  )}
                  <button
                    onClick={() => persistCreateChannel()}
                    className="w-full py-2.5 bg-gray-700 hover:bg-gray-600 text-white text-sm font-medium rounded-xl transition-colors"
                  >{t(confirmKey)}</button>
                  <button
                    onClick={() => setPendingCreateChannel(null)}
                    className="w-full py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                  >{t('common.cancel')}</button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* ── 1178a: URL-Antrag — Bottom-Sheet ── */}
      <AnimatePresence>
        {urlSheetOpen && selectedSpace && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-4"
            onClick={() => !urlSubmitting && setUrlSheetOpen(false)}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe size={18} className="text-blue-400 shrink-0" />
                  <h3 className="text-lg font-bold text-white">{t('spaces.publicUrlSheetTitle')}</h3>
                </div>
                <button
                  disabled={urlSubmitting}
                  onClick={() => setUrlSheetOpen(false)}
                  className="p-1 text-gray-500 hover:text-white disabled:opacity-40"
                ><X size={20} /></button>
              </div>

              <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.publicUrlSheetIntro')}</p>

              {/* Slug-Wunsch */}
              <div className="space-y-1">
                <label className="text-[11px] text-gray-500">{t('spaces.publicUrlSlugLabel')}</label>
                <div className="flex items-center gap-2 bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 focus-within:border-blue-500 transition-all">
                  <span className="text-xs text-gray-500 font-mono">aregoland.eu/</span>
                  <input
                    type="text"
                    value={urlSlug}
                    onChange={e => setUrlSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                    placeholder="mein-raum"
                    autoFocus
                    maxLength={40}
                    className="flex-1 bg-transparent text-sm text-white placeholder-gray-600 focus:outline-none font-mono"
                  />
                  {urlSlugStatus === "checking" && <span className="text-[10px] text-gray-500">…</span>}
                  {urlSlugStatus === "available" && <Check size={14} className="text-green-400" />}
                  {(urlSlugStatus === "taken" || urlSlugStatus === "reserved" || urlSlugStatus === "invalid_format") && <X size={14} className="text-red-400" />}
                </div>
                {urlSlugStatus === "available" && <p className="text-[10px] text-green-400">{t('spaces.publicUrlSlugAvailable')}</p>}
                {urlSlugStatus === "taken" && <p className="text-[10px] text-red-400">{t('spaces.publicUrlSlugTaken')}</p>}
                {urlSlugStatus === "reserved" && <p className="text-[10px] text-red-400">{t('spaces.publicUrlSlugReserved')}</p>}
                {urlSlugStatus === "invalid_format" && <p className="text-[10px] text-red-400">{t('spaces.publicUrlSlugInvalid')}</p>}
                <p className="text-[10px] text-gray-600">{t('spaces.publicUrlSlugHint')}</p>
              </div>

              <div className="space-y-3 pt-2 border-t border-gray-700/50">
                <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">{t('spaces.publicUrlImpressumTitle')}</p>

                <div className="space-y-1">
                  <label className="text-[11px] text-gray-500">{t('spaces.publicUrlNameLabel')}</label>
                  <input
                    type="text" value={urlName} onChange={e => setUrlName(e.target.value)}
                    placeholder={t('spaces.publicUrlNamePlaceholder')}
                    className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-gray-500">{t('spaces.publicUrlStreetLabel')}</label>
                  <input
                    type="text" value={urlStreet} onChange={e => setUrlStreet(e.target.value)}
                    placeholder={t('spaces.publicUrlStreetPlaceholder')}
                    className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] text-gray-500">{t('spaces.publicUrlPlzLabel')}</label>
                    <input
                      type="text" value={urlPlz} onChange={e => setUrlPlz(e.target.value)}
                      placeholder="12345"
                      className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                    />
                  </div>
                  <div className="space-y-1 col-span-2">
                    <label className="text-[11px] text-gray-500">{t('spaces.publicUrlCityLabel')}</label>
                    <input
                      type="text" value={urlCity} onChange={e => setUrlCity(e.target.value)}
                      placeholder={t('spaces.publicUrlCityPlaceholder')}
                      className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-gray-500">{t('spaces.publicUrlCountryLabel')}</label>
                  <input
                    type="text" value={urlCountry} onChange={e => setUrlCountry(e.target.value)}
                    placeholder="Deutschland"
                    className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-gray-500">{t('spaces.publicUrlContactLabel')}</label>
                  <input
                    type="text" value={urlContact} onChange={e => setUrlContact(e.target.value)}
                    placeholder={t('spaces.publicUrlContactPlaceholder')}
                    className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                  />
                  <p className="text-[10px] text-gray-600">{t('spaces.publicUrlContactHint')}</p>
                </div>
              </div>

              <div className="space-y-1 pt-2 border-t border-gray-700/50">
                <label className="text-[11px] text-gray-500">{t('spaces.publicUrlNotesLabel')}</label>
                <textarea
                  value={urlNotes} onChange={e => setUrlNotes(e.target.value)}
                  placeholder={t('spaces.publicUrlNotesPlaceholder')}
                  rows={3}
                  className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all resize-none"
                />
              </div>

              <label className="flex items-start gap-2 cursor-pointer pt-2 border-t border-gray-700/50">
                <input
                  type="checkbox"
                  checked={urlDisclaimer}
                  onChange={e => setUrlDisclaimer(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-blue-500 shrink-0"
                />
                <span className="text-[11px] text-gray-300 leading-relaxed">{t('spaces.publicUrlDisclaimer')}</span>
              </label>

              <button
                disabled={
                  urlSubmitting ||
                  urlSlugStatus !== "available" ||
                  !urlName.trim() ||
                  !urlStreet.trim() ||
                  !urlPlz.trim() ||
                  !urlCity.trim() ||
                  !urlCountry.trim() ||
                  !urlContact.trim() ||
                  !urlDisclaimer
                }
                onClick={async () => {
                  if (!identity || !selectedSpace) return;
                  setUrlSubmitting(true);
                  try {
                    const impressumAddress = [
                      urlStreet.trim(),
                      `${urlPlz.trim()} ${urlCity.trim()}`.trim(),
                      urlCountry.trim(),
                    ].filter(Boolean).join('\n');
                    const result = await submitSpaceUrlRequest({
                      space_id: selectedSpace.id,
                      gruender_id: identity.aregolandId,
                      slug_wish: urlSlug.trim().toLowerCase(),
                      impressum_name: urlName.trim(),
                      impressum_address: impressumAddress,
                      impressum_contact: urlContact.trim(),
                      anmerkung: urlNotes.trim(),
                      version: (window as any).__APP_VERSION ?? '',
                      platform: /Mobi|Android/i.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
                    });
                    if (result.ok) {
                      const fresh = await fetchSpaceUrlRequest(selectedSpace.id);
                      setUrlRequest(fresh);
                      setUrlSheetOpen(false);
                      onShowToast?.(t('spaces.publicUrlSentToast', { number: result.issue_number ?? '–' }));
                    } else if (result.reason === 'taken') {
                      setUrlSlugStatus('taken');
                      onShowToast?.(t('spaces.publicUrlSlugTaken'), 'warning');
                    } else if (result.reason === 'reserved') {
                      setUrlSlugStatus('reserved');
                      onShowToast?.(t('spaces.publicUrlSlugReserved'), 'warning');
                    } else if (result.reason === 'invalid_format') {
                      setUrlSlugStatus('invalid_format');
                      onShowToast?.(t('spaces.publicUrlSlugInvalid'), 'warning');
                    } else if (result.error === 'rate_limited') {
                      onShowToast?.(t('spaces.publicUrlRateLimited'), 'warning');
                    } else {
                      onShowToast?.(t('spaces.publicUrlSubmitFailed'), 'warning');
                    }
                  } finally {
                    setUrlSubmitting(false);
                  }
                }}
                className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-xl transition-all text-sm flex items-center justify-center gap-2"
              >
                <Send size={14} />
                {urlSubmitting ? t('spaces.publicUrlSubmitting') : t('spaces.publicUrlSubmit')}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 1195c: Zentrale Raum-Erstellungs-Maske ──
         Eine Sheet für alle Tiefen. `pendingParentRoomId` steuert den
         Kontext: null = Raum direkt unterm Haus, sonst Sub-Raum unter dem
         Eltern-Raum. Self-Access-Hinweis ist inline (kein separater Dialog
         wie früher). Eintrittspunkte: „+ Raum"-Button in der Unterräume-
         Sektion (Wurzel) und im openRoom-Detail (eine Tiefe darunter). */}
      <AnimatePresence>
        {showCreateRoom && selectedSpace && (() => {
          const rooms = selectedSpace.rooms ?? [];
          const parentRoom = pendingParentRoomId ? findRoomById(rooms, pendingParentRoomId) : null;
          const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
          const myRoleIsRealRole = !!myRole;
          const houseName = selectedSpace.name;
          const sheetTitle = parentRoom
            ? t('spaces.createRoomTitleParent', { parent: parentRoom.name })
            : t('spaces.createRoomTitleHouse', { house: houseName });
          const closeSheet = () => {
            setShowCreateRoom(false);
            setRoomName("");
            setRoomMemberIds(new Set());
            setPendingParentRoomId(null);
          };
          // Pool für Mitglieder-Auswahl: alle Haus-Members außer mir selbst
          // (der Ersteller landet implizit über `creatorId`, nicht über
          // `memberIds`).
          const memberPool = selectedSpace.members.filter(m => m.aregolandId !== identity?.aregolandId);
          return (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center p-4"
              onClick={closeSheet}
            >
              <motion.div
                initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
                onClick={e => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers size={18} className="text-purple-400 shrink-0" />
                    <h3 className="text-base font-bold text-white truncate">{sheetTitle}</h3>
                  </div>
                  <button onClick={closeSheet} className="p-1 text-gray-500 hover:text-white shrink-0">
                    <X size={20} />
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-gray-500">{t('spaces.createRoomName')}</label>
                  <input
                    type="text"
                    value={roomName}
                    onChange={e => setRoomName(e.target.value)}
                    placeholder={t('spaces.createRoomNamePlaceholder')}
                    autoFocus
                    maxLength={60}
                    className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-purple-500 transition-all"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-gray-500">{t('spaces.createRoomMembers')}</label>
                  {memberPool.length === 0 ? (
                    <p className="text-[11px] text-gray-600 py-2">{t('spaces.createRoomNoMembers')}</p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1 bg-gray-900/30 border border-gray-700/50 rounded-xl p-2">
                      {memberPool.map(m => {
                        const checked = roomMemberIds.has(m.aregolandId);
                        return (
                          <label key={m.aregolandId} className="flex items-center gap-2 cursor-pointer p-1.5 rounded-lg hover:bg-gray-800/50 transition-colors">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = new Set(roomMemberIds);
                                if (checked) next.delete(m.aregolandId); else next.add(m.aregolandId);
                                setRoomMemberIds(next);
                              }}
                              className="w-4 h-4 accent-purple-500 shrink-0"
                            />
                            <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-[10px] font-bold text-white shrink-0">
                              {(memberDisplayName(m, selectedSpace)[0] ?? "").toUpperCase()}
                            </div>
                            <span className="text-xs text-gray-200 truncate flex-1">{memberDisplayName(m, selectedSpace)}</span>
                            <span className={`text-[9px] ${ROLE_COLORS[m.role]?.text ?? "text-gray-500"}`}>{t(`spaces.role_${m.role}`)}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <Lock size={12} className="text-amber-400 shrink-0" />
                    <span className="text-[11px] font-bold text-amber-300 uppercase tracking-wider">{t('spaces.subroomNoSelfAccessTitle')}</span>
                  </div>
                  <p className="text-[11px] text-gray-300 leading-relaxed">{t('spaces.createRoomSelfAccessHint')}</p>
                  {!myRoleIsRealRole && (
                    <p className="text-[11px] text-amber-400 leading-relaxed">{t('spaces.createRoomNoRoleWarning')}</p>
                  )}
                </div>

                <div className="flex flex-col gap-2 pt-2 border-t border-gray-700/50">
                  {myRoleIsRealRole && (
                    <button
                      disabled={!roomName.trim()}
                      onClick={() => persistCreateRoom(true)}
                      className="w-full py-2.5 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl transition-colors"
                    >{t('spaces.createRoomGrantSelfAccess')}</button>
                  )}
                  <button
                    disabled={!roomName.trim()}
                    onClick={() => persistCreateRoom(false)}
                    className="w-full py-2.5 bg-gray-700 hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium rounded-xl transition-colors"
                  >{t('spaces.createRoomCreateAnyway')}</button>
                  <button
                    onClick={closeSheet}
                    className="w-full py-2.5 bg-gray-800 text-gray-400 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors"
                  >{t('common.cancel')}</button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* 1217c: Hinzufügen-Dialog für Haus-Knoten */}
      <AnimatePresence>
        {selectedSpace && showAddNodeDialog && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-4"
            onClick={() => { if (!addNodeSubmitting) setShowAddNodeDialog(false); }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-node-dialog-title"
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 id="add-node-dialog-title" className="text-lg font-bold text-white">{t('spaces.nodesAddTitle')}</h3>
                <button
                  type="button"
                  onClick={() => { if (!addNodeSubmitting) setShowAddNodeDialog(false); }}
                  aria-label={t('common.cancel')}
                  className="p-2 text-gray-500 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg w-11 h-11 flex items-center justify-center"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>

              <p className="text-xs text-gray-400 leading-relaxed">{t('spaces.nodesAddIntro')}</p>

              <div className="space-y-1.5">
                <label htmlFor="add-node-token" className="block text-xs text-gray-400">{t('spaces.nodesTokenLabel')}</label>
                <textarea
                  id="add-node-token"
                  value={addNodeToken}
                  onChange={e => { setAddNodeToken(e.target.value); setAddNodeError(null); }}
                  placeholder={t('spaces.nodesTokenPlaceholder')}
                  rows={3}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white font-mono placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus:border-blue-500 break-all"
                />
                <p className="text-[10px] text-gray-500 leading-relaxed">{t('spaces.nodesTokenHint')}</p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="add-node-label" className="block text-xs text-gray-400">{t('spaces.nodesLabelLabel')}</label>
                <input
                  id="add-node-label"
                  type="text"
                  value={addNodeLabel}
                  onChange={e => setAddNodeLabel(e.target.value)}
                  placeholder={t('spaces.nodesLabelPlaceholder')}
                  maxLength={120}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus:border-blue-500 min-h-11"
                />
              </div>

              <fieldset className="space-y-2">
                <legend className="text-xs text-gray-400 mb-1">{t('spaces.nodesScopeQuestion')}</legend>
                <label className="flex items-start gap-3 cursor-pointer bg-gray-800/70 border border-gray-700 rounded-xl p-3 hover:bg-gray-800 min-h-11">
                  <input
                    type="radio"
                    name="add-node-scope"
                    value="all"
                    checked={addNodeScopeMode === "all"}
                    onChange={() => setAddNodeScopeMode("all")}
                    className="mt-1 w-4 h-4 accent-blue-500"
                  />
                  <div className="flex-1">
                    <p className="text-sm text-white font-medium">{t('spaces.nodesScopeAllLabel')}</p>
                    <p className="text-[11px] text-gray-400 leading-relaxed">{t('spaces.nodesScopeAllHint')}</p>
                  </div>
                </label>
                <label className="flex items-start gap-3 cursor-pointer bg-gray-800/70 border border-gray-700 rounded-xl p-3 hover:bg-gray-800 min-h-11">
                  <input
                    type="radio"
                    name="add-node-scope"
                    value="rooms"
                    checked={addNodeScopeMode === "rooms"}
                    onChange={() => setAddNodeScopeMode("rooms")}
                    className="mt-1 w-4 h-4 accent-blue-500"
                  />
                  <div className="flex-1">
                    <p className="text-sm text-white font-medium">{t('spaces.nodesScopeRoomsLabel')}</p>
                    <p className="text-[11px] text-gray-400 leading-relaxed">{t('spaces.nodesScopeRoomsHint')}</p>
                  </div>
                </label>
              </fieldset>

              {addNodeScopeMode === "rooms" && (
                <div className="space-y-1.5">
                  <p className="text-xs text-gray-400">{t('spaces.nodesPickRooms')}</p>
                  {(selectedSpace.rooms ?? []).length === 0 ? (
                    <p className="text-xs text-gray-500 italic">{t('spaces.nodesNoRooms')}</p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1 bg-gray-800/50 border border-gray-700 rounded-xl p-2">
                      {(selectedSpace.rooms ?? []).map(room => {
                        const checked = addNodeRoomIds.has(room.id);
                        return (
                          <label
                            key={room.id}
                            className="flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-gray-700/50 cursor-pointer min-h-11"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setAddNodeRoomIds(prev => {
                                  const next = new Set(prev);
                                  if (next.has(room.id)) next.delete(room.id);
                                  else next.add(room.id);
                                  return next;
                                });
                              }}
                              className="w-4 h-4 accent-blue-500"
                            />
                            <span className="text-sm text-white">{room.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {addNodeError && (
                <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 text-xs text-red-300">
                  {addNodeError}
                </div>
              )}

              <div className="flex gap-2 pt-2 border-t border-gray-700/50">
                <button
                  type="button"
                  onClick={() => { if (!addNodeSubmitting) setShowAddNodeDialog(false); }}
                  disabled={addNodeSubmitting}
                  className="flex-1 py-2.5 bg-gray-800 text-gray-300 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 min-h-11 disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={addNodeSubmitting || !addNodeToken.trim() || !identity || (addNodeScopeMode === "rooms" && addNodeRoomIds.size === 0)}
                  onClick={async () => {
                    if (!identity) return;
                    setAddNodeSubmitting(true);
                    setAddNodeError(null);
                    const scopedRooms = addNodeScopeMode === "rooms" ? Array.from(addNodeRoomIds) : [];
                    const result = await claimSpaceNode({
                      token: addNodeToken.trim(),
                      space_id: selectedSpace.id,
                      claimed_by: identity.aregolandId,
                      signingKey: getSigningKey(identity),
                      scoped_rooms: scopedRooms,
                      label: addNodeLabel.trim() || undefined,
                    });
                    setAddNodeSubmitting(false);
                    if (result.ok) {
                      setShowAddNodeDialog(false);
                      setAddNodeToken("");
                      setAddNodeLabel("");
                      setAddNodeScopeMode("all");
                      setAddNodeRoomIds(new Set());
                      onShowToast?.(t('spaces.nodesAddedToast'));
                    } else {
                      const messages: Record<string, string> = {
                        token_not_found: t('spaces.nodesErrorTokenNotFound'),
                        token_already_claimed: t('spaces.nodesErrorTokenUsed'),
                        token_expired: t('spaces.nodesErrorTokenExpired'),
                        invalid: t('spaces.nodesErrorInvalid'),
                        network: t('spaces.nodesErrorNetwork'),
                      };
                      setAddNodeError(messages[result.error ?? 'invalid'] ?? t('spaces.nodesErrorInvalid'));
                    }
                  }}
                  className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl transition-colors focus-visible:ring-2 focus-visible:ring-blue-300 min-h-11"
                >
                  {addNodeSubmitting ? t('spaces.nodesAdding') : t('spaces.nodesAddConfirm')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 1217c: Entfernen-Bestätigung für Haus-Knoten */}
      <AnimatePresence>
        {selectedSpace && revokeNodeId && (() => {
          const node = spaceNodes.find(n => n.id === revokeNodeId);
          const labelText = node?.label || t('spaces.nodesUnnamed');
          return (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-4"
              onClick={() => { if (!revokeNodeBusy) setRevokeNodeId(null); }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="revoke-node-dialog-title"
            >
              <motion.div
                initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="w-full max-w-md bg-gray-900 border border-gray-700/50 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
                onClick={e => e.stopPropagation()}
              >
                <h3 id="revoke-node-dialog-title" className="text-lg font-bold text-white">{t('spaces.nodesRevokeTitle')}</h3>
                <p className="text-sm text-gray-300">{t('spaces.nodesRevokeBody', { label: labelText })}</p>
                <p className="text-xs text-gray-500 leading-relaxed">{t('spaces.nodesRevokeBodyDetails')}</p>
                <div className="flex gap-2 pt-2 border-t border-gray-700/50">
                  <button
                    type="button"
                    disabled={revokeNodeBusy}
                    onClick={() => setRevokeNodeId(null)}
                    className="flex-1 py-2.5 bg-gray-800 text-gray-300 text-sm font-medium rounded-xl hover:bg-gray-700 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 min-h-11 disabled:opacity-50"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={revokeNodeBusy || !identity}
                    onClick={async () => {
                      if (!identity || !revokeNodeId) return;
                      setRevokeNodeBusy(true);
                      const ok = await revokeSpaceNode(revokeNodeId, identity.aregolandId, getSigningKey(identity));
                      setRevokeNodeBusy(false);
                      if (ok) {
                        setRevokeNodeId(null);
                        onShowToast?.(t('spaces.nodesRevokedToast', { label: labelText }));
                      } else {
                        onShowToast?.(t('spaces.nodesErrorNetwork'), 'warning');
                      }
                    }}
                    className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl transition-colors focus-visible:ring-2 focus-visible:ring-red-300 min-h-11"
                  >
                    {revokeNodeBusy ? t('spaces.nodesRevoking') : t('spaces.nodesRevokeConfirm')}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>
      </>
    );
  }

  // ── INVITE VIEW ──
  // Fallback: alte Invite-View leitet auf Settings-Tab um
  if (view === "invite" && selectedSpace) {
    setView("detail");
    setActiveTab("settings");
    setSettingsInviteOpen(true);
    if (!inviteEncoded) handleOpenInvite();
  }

  return null;
}
