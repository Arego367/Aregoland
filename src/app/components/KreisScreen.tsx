import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Award,
  Baby,
  BarChart3,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  EyeOff,
  X,
  Heart,
  Image as ImageIcon,
  Layers,
  Link as LinkIcon,
  ListChecks,
  ListTodo,
  MessageCircle,
  Package,
  Phone,
  Pin,
  Video,
  PiggyBank,
  Play,
  Plus,
  Settings2,
  ShoppingCart,
  UsersRound,
  Wallet,
} from "lucide-react";
import AppHeader from "./AppHeader";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import SettingRow from "./SettingRow";
import NoticeBox from "./NoticeBox";
import RadioCardGroup from "./RadioCardGroup";
import ActionRow from "./ActionRow";
import NewGroupModal from "./NewGroupModal";
import Button from "./Button";
import Badge from "./Badge";
import { AdaptiveSheet, DialogTitle } from "./ui/AppDialog";
import { showAppToast } from "@/app/lib/app-toast";
import { useDraft } from "@/app/hooks/use-draft";
import ContentLink from "@/app/components/ContentLink";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { loadPersistedChats, CHATS_CHANGED_EVENT, type PersistedChat } from "@/app/lib/chats";
import { loadGroupMeta, loadGroupMembers } from "@/app/lib/menschen-group-members";
import { loadInbox as loadProposalInbox } from "@/app/lib/calendar-proposals";
import {
  loadPocketMoneyConfigs, getPocketMoneyConfig, setPocketMoneyConfig,
  ensurePocketMoneyCredits, loadPocketMoneyLedger, pocketMoneyBalanceCents,
  formatCents, POCKET_MONEY_EVENT,
  addPocketMoneyExpense, addPocketMoneyRequest, resolvePocketMoneyRequest,
  markPocketMoneyPaid, confirmPocketMoneyReceived, loadPocketMoneyRequests,
  type PocketMoneyConfig, type PocketMoneyRhythm, type PocketMoneyEntry, type PocketMoneyRequest,
} from "@/app/lib/pocket-money";
import {
  getBudgetConfig, setBudgetConfig, listBudgetConfigs, listAllBudgetConfigs,
  ensureBudgetCredits, budgetBalanceCents, loadBudgetLedger, addBudgetExpense, removeBudgetExpense,
  announceBudgetItem, budgetCount, BUDGET_EVENT,
  type BudgetConfig, type BudgetEntry, type BudgetRhythm,
} from "@/app/lib/group-budget";
import { getFamilyRound, FAMILY_ROUND_EVENT } from "@/app/lib/family-round";
import { familyRewardBalance, todayLocalDay as familyRewardToday, FAMILY_REWARD_EVENT } from "@/app/lib/family-rewards";
import { FAMILY_GROUP_EVENT } from "@/app/lib/family-group";
import { materializeFamilyGroups, isFamilyGroup } from "@/app/lib/family-group-materialize";
import {
  GROUP_AREAS_EVENT,
  visibleGroupAreas,
  enabledGroupAreas,
  setGroupAreaEnabled,
  setGroupAreaHidden,
  hiddenGroupAreas,
  announceGroupAreaConfig,
  type GroupAreaKey,
} from "@/app/lib/group-areas";
import {
  PINBOARD_EVENT,
  loadPinboardEntries,
  pinboardCount,
  addOwnPinboardEntry,
  removeOwnPinboardEntry,
  announcePinboardEntry,
  type PinboardEntry,
} from "@/app/lib/pinboard";
import {
  BRING_EVENT,
  loadBringLists,
  bringListCount,
  createBringList,
  addBringItem,
  setBringClaim,
  removeBringItem,
  removeBringList,
  announceBringList,
  type BringList,
} from "@/app/lib/bring-list";
import {
  POLL_EVENT,
  loadPolls,
  pollCount,
  createPoll,
  castVote,
  removePoll,
  announcePoll,
  isPollClosed,
  optionVoteCount,
  pollVoterCount,
  optionVoterNames,
  myPollChoice,
  type Poll,
} from "@/app/lib/poll";
import {
  COST_EVENT,
  loadExpenses,
  costCount,
  claimedSettlements,
  createExpense,
  removeExpense,
  claimSettlement,
  confirmSettlement,
  removeSettlement,
  computeDebts,
  announceCostItem,
  type Expense,
  type CostParticipant,
} from "@/app/lib/cost-split";
import {
  ATTACHMENT_EVENT,
  getAttachment,
  putAttachment,
  announceAttachment,
  newAttachmentId,
} from "@/app/lib/group-attachments";
import ChoicePills from "./ChoicePills";
import Toggle from "./Toggle";
import { isChildLocked } from "@/app/lib/child-lock";
import { getVerwalter, isChildAccount, type UserIdentity } from "@/app/auth/identity";
import { loadLinkedChildPersons, type CachedLinkedChild } from "@/app/lib/guardian-children";
import { resolveSenderDisplayName, ownDisplayName, resolveMemberName } from "@/app/lib/app-helpers";
import { loadCalendarEvents } from "@/app/lib/calendar-events-store";
import { loadInvitations } from "@/app/lib/calendar-invitations";
import { expandRecurrence } from "@/app/lib/rrule";
import { loadTasks, loadTaskLists } from "@/app/lib/tasks";
import type { TaskList } from "@/app/types";
import {
  MOMENTS_EVENT,
  activeHearts,
  addOwnMoment,
  addOwnMomentComment,
  compressPhotoToDataUrl,
  loadMoments,
  removeMomentLocal,
  setOwnMomentHeart,
  type Moment,
} from "@/app/lib/moments";
import type { MomentRevokeMessage } from "@/app/lib/p2p-manager";
import { getAccountRoster } from "@/app/lib/account-devices";
import { areChildRoomLikesBlocked } from "@/app/lib/child-lock";

/**
 * Kreis — privater Raum für Familie & enge Freunde (Variante B „Kreis-Karten").
 * Jede Kreis-Karte ist zuklappbar; ein Kreis bündelt Mitglieder, Gruppen-Chats,
 * Momente (privater Feed), Termine, Aufgaben, geteilte Listen und Gruppen-Anruf.
 *
 * Stand: Die MITGLIEDER und ihre Kreis-Zuordnung sind ECHT — gespeist aus den
 * Kontakt-Kategorien (contact-categories.ts, Familie/Freunde), Personen über
 * den Personen-Index zusammengefasst, Zuordnung wirkt auf alle Geräte einer
 * Person und synct zwischen den eigenen Geräten. Die übrigen Bereiche
 * (Chats, Termine, Aufgaben, Listen, Momente, Anruf, Kinder) zeigen noch
 * Komplett echt — alle Bereiche arbeiten auf echten Daten (Cards 11.1–11.15).
 */


/** Kommender Kreis-Termin (echt): eigener Termin oder empfangene Einladung. */
interface CircleEventItem {
  key: string;
  title: string;
  /** Nächstes Vorkommen (Serien expandiert), YYYY-MM-DD. */
  date: string;
  startTime: string;
  tag:
    | { kind: "all" }
    | { kind: "person"; name: string; anchorId: string; extra: number };
}

/** Geteilte Kreis-Aufgabe (echt) mit Beteiligten-Zusammenfassung. */
interface CircleTaskItem {
  key: string;
  title: string;
  done: boolean;
  dueDate: string;
  tag:
    | { kind: "all" }
    | { kind: "person"; name: string; anchorId: string; extra: number };
}

/** Deterministischer Palette-Soft-Ton je Person (Initialen-Blase ohne Profilbild). */
const AVATAR_TONES = [
  "bg-icon-amber-soft text-icon-amber",
  "bg-icon-green-soft text-icon-green",
  "bg-icon-teal-soft text-icon-teal",
  "bg-icon-cyan-soft text-icon-cyan",
  "bg-icon-blue-soft text-icon-blue",
  "bg-icon-indigo-soft text-icon-indigo",
  "bg-icon-violet-soft text-icon-violet",
  "bg-icon-pink-soft text-icon-pink",
] as const;

function toneForId(id: string): string {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum = (sum + id.charCodeAt(i)) % 997;
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

interface KreisScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** Eingeloggte Identität — ohne sie gibt es keine Gruppen-Erstellung. */
  identity: UserIdentity | null;
  /** Öffnet den echten Gruppen-Chat (App-Level `openChat`). */
  onOpenGroupChat: (chat: PersistedChat) => void;
  /** Öffnet den normalen 1:1-Chat mit einer Person (Kind/Verwalter) — derselbe
   *  Chat wie in Menschen auf die Person tippen (kein separater Raum). */
  onOpenPersonChat: (deviceId: string, displayName: string) => void;
  /** Nach dem Anlegen: P2P-Einladung + Chat öffnen (gleicher Pfad wie in Menschen). */
  onGroupCreated: (groupId: string) => void;
  /** Öffnet den Kalender (Tap auf einen Kreis-Termin / „+N weitere"). */
  onOpenCalendar: () => void;
  /** „+ Termin" im Kreis: Kalender öffnen + Termin-Maske mit diesen Eingeladenen vorbelegen. */
  onCreateCircleEvent: (inviteeIds: string[]) => void;
  /** „+ Aufgabe" im Kreis: Kalender öffnen + Aufgaben-Editor mit diesen Mitgliedern vorbelegen. */
  onCreateCircleTask: (memberIds: string[]) => void;
  /** „+ Liste" im Kreis: Kalender öffnen + Listen-Editor mit diesen Mitgliedern vorbelegen. */
  onCreateCircleList: (memberIds: string[]) => void;
  /** „Verwalten" am Kind: Einstellungen direkt im Familie-Untermenü öffnen. */
  onManageChildren: (childId?: string) => void;
  /** „+ Kind hinzufügen": bestehender QR-Verknüpfungs-Flow (Kind-Code zeigen). */
  onAddChild: () => void;
  /** Kind-Konto: „Elternteil verknüpfen" — öffnet die Familie-Sicht mit dem
   *  Verwalter-Verknüpfungs-Flow (Scan + Code). Für ein Kind der einzige
   *  Einstieg, seit 609cm die Settings-„Familie"-Zeile entfiel. */
  onLinkGuardian: () => void;
  /** Gruppen-Anruf (11.12): Kreis-Karte ruft ihre Mitglieder an (Mesh bis 8). */
  onStartGroupCall: (args: { memberDeviceIds: string[]; contextName: string; mediaType: "audio" | "video" }) => void;
}

/**
 * Gruppen-Chats aufgeteilt: normale Gruppen (für die Kreis-Zuordnung) vs.
 * Safe-Space-Räume (System-Gruppen, je Kind-Id) — erkannt am `system`-Flag
 * der Gruppen-Meta. Safe-Space-Räume hängen NICHT in den Kreis-Listen,
 * sondern nur an der Kind-Karte.
 */
function loadKreisGroupChats(): PersistedChat[] {
  const groupChats: PersistedChat[] = [];
  for (const c of loadPersistedChats()) {
    if (!c.isGroup) continue;
    // Familien-Gruppen (11.15) sind seit 757l reguläre Gruppen-Karten und bleiben
    // in der Liste. Andere System-Gruppen (Alt-Bestände des früheren Safe-Space)
    // gehören nicht hierher — sie werden nicht mehr erzeugt und beim Start
    // aufgeräumt; dieser Filter fängt noch nicht abgebaute Reste ab.
    const meta = loadGroupMeta(c.id);
    if (meta?.system && meta.system.kind !== "family") continue;
    groupChats.push(c);
  }
  return groupChats;
}

export default function KreisScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, identity, onOpenGroupChat, onOpenPersonChat, onGroupCreated, onOpenCalendar, onCreateCircleEvent, onCreateCircleTask, onCreateCircleList, onManageChildren, onAddChild, onLinkGuardian, onStartGroupCall }: KreisScreenProps) {
  const { t } = useTranslation();
  const [kinderOpen, setKinderOpen] = useState(false);

  // Echte Menschen-Einträge (Personen zusammengefasst, Kind-Sperre gefiltert)
  // plus Personen-Index + Kontakt-IDs — als EIN Schnappschuss, neu geladen bei
  // jeder Kontakt- oder Zuordnungs-Änderung (auch ferngesynct).
  const loadSnapshot = () => ({
    groupChats: loadKreisGroupChats(),
    personIndex: buildPersonIndex(),
    childLocked: isChildLocked(),
    events: loadCalendarEvents(),
    invitations: loadInvitations(),
    tasks: loadTasks(),
    taskLists: loadTaskLists(),
    moments: loadMoments(),
    // Offene Terminvorschläge der Kinder (Verwalter-Posteingang, 11.13).
    proposalInbox: loadProposalInbox(),
    // Taschengeld-Einstellungen (11.14) — Kassenbuch liest die Sektion direkt.
    pocketConfigs: loadPocketMoneyConfigs(),
    // Kind-Gate wie im Haus (Engagement-Metrik): Herzen erst nach Freigabe.
    likesBlocked: areChildRoomLikesBlocked(),
    // Kinder-Bereich: Verwalter sehen ihre verknüpften Kinder, ein Kind-Konto
    // seinen eigenen geschützten Bereich mit seinen Verwaltern.
    // 941F: Ein Eintrag je KIND, nicht je Gerät. `loadLinkedChildren()` liefert
    // eine Zeile pro Gerät — daraus gezeichnet erschien ein Kind mit zwei
    // Geräten als zwei Kinder, beide mit derselben AL-ID (Aras' Befund).
    children: loadLinkedChildPersons(),
    isChild: isChildAccount(),
    guardians: isChildAccount() ? getVerwalter() : [],
  });
  const [snapshot, setSnapshot] = useState(loadSnapshot);
  const { personIndex } = snapshot;
  useEffect(() => {
    const refresh = () => setSnapshot(loadSnapshot());
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("aregoland-calendar-events-changed", refresh);
    window.addEventListener("aregoland-calendar-invitations-changed", refresh);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener(MOMENTS_EVENT, refresh);
    window.addEventListener("aregoland-linked-children-updated", refresh);
    window.addEventListener("aregoland-group-members-changed", refresh);
    // Forgejo #98: Kommt eine Gruppen-Nachricht an, während der Kreis offen
    // ist, änderte sich hier bisher nichts — der Ungelesen-Zähler an der Karte
    // stand erst nach einem Neuaufbau des Bildschirms da. Die Chat-Liste meldet
    // ihre Änderungen jetzt selbst (Vorschau, Sortierung, Ungelesen).
    window.addEventListener(CHATS_CHANGED_EVENT, refresh);
    window.addEventListener("aregoland-calendar-proposals-inbox-changed", refresh);
    window.addEventListener(POCKET_MONEY_EVENT, refresh);
    window.addEventListener(FAMILY_ROUND_EVENT, refresh);
    window.addEventListener(FAMILY_GROUP_EVENT, refresh);
    window.addEventListener(GROUP_AREAS_EVENT, refresh);
    window.addEventListener(PINBOARD_EVENT, refresh);
    window.addEventListener(BRING_EVENT, refresh);
    window.addEventListener(POLL_EVENT, refresh);
    window.addEventListener(COST_EVENT, refresh);
    window.addEventListener(BUDGET_EVENT, refresh);
    window.addEventListener(ATTACHMENT_EVENT, refresh);
    return () => {
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland-calendar-events-changed", refresh);
      window.removeEventListener("aregoland-calendar-invitations-changed", refresh);
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener(MOMENTS_EVENT, refresh);
      window.removeEventListener("aregoland-linked-children-updated", refresh);
      window.removeEventListener("aregoland-group-members-changed", refresh);
      window.removeEventListener(CHATS_CHANGED_EVENT, refresh);
      window.removeEventListener("aregoland-calendar-proposals-inbox-changed", refresh);
      window.removeEventListener(POCKET_MONEY_EVENT, refresh);
      window.removeEventListener(FAMILY_ROUND_EVENT, refresh);
      window.removeEventListener(FAMILY_GROUP_EVENT, refresh);
      window.removeEventListener(GROUP_AREAS_EVENT, refresh);
      window.removeEventListener(PINBOARD_EVENT, refresh);
      window.removeEventListener(BRING_EVENT, refresh);
      window.removeEventListener(POLL_EVENT, refresh);
      window.removeEventListener(COST_EVENT, refresh);
      window.removeEventListener(BUDGET_EVENT, refresh);
      window.removeEventListener(ATTACHMENT_EVENT, refresh);
    };
  }, []);

  // Familien-Gruppen (11.15) als reguläre Gruppen-Karten spiegeln (757l Teil 2):
  // einmal beim Öffnen und immer, wenn sich die Familien-Zusammensetzung ändert.
  // materialize schreibt PersistedChat + GroupMeta(family) + Mitglieder und löst
  // dabei „group-members-changed" aus → der Snapshot-Refresh oben zieht die frisch
  // projizierte Familien-Karte nach. Bewusst NICHT im loadSnapshot/refresh selbst
  // (das lauscht auf group-members-changed → Endlosschleife).
  useEffect(() => {
    const dev = identity?.deviceId;
    if (!dev) return;
    const project = () => { materializeFamilyGroups(dev, resolveSenderDisplayName, ownDisplayName(), (creatorName) => t("kreis.familyOf", { name: creatorName })); };
    project();
    window.addEventListener(FAMILY_GROUP_EVENT, project);
    window.addEventListener("aregoland-linked-children-updated", project);
    return () => {
      window.removeEventListener(FAMILY_GROUP_EVENT, project);
      window.removeEventListener("aregoland-linked-children-updated", project);
    };
  }, [identity?.deviceId, t]);

  /** Alle Geräte einer Person (inkl. der Kennung selbst). */
  const devicesOfPerson = useCallback((id: string): string[] => {
    const out = new Set<string>([id]);
    for (const d of personIndex.devicesOf(id)) out.add(d.deviceId);
    return Array.from(out);
  }, [personIndex]);

  // Taschengeld: fällige Gutschriften beim Öffnen materialisieren — auf JEDER
  // Seite dieselbe deterministische Rechnung, kein Hintergrund-Job. Läuft auch
  // nach jedem Einstellungs-Empfang (Event); ohne Neues ist es ein No-Op.
  useEffect(() => {
    const run = () => {
      for (const c of Object.values(loadPocketMoneyConfigs())) ensurePocketMoneyCredits(c.childId);
    };
    run();
    window.addEventListener(POCKET_MONEY_EVENT, run);
    return () => window.removeEventListener(POCKET_MONEY_EVENT, run);
  }, []);

  // Budget (11.23): dieselbe Mechanik je MITGLIED. Läuft über ALLE bekannten
  // Einstellungen — auch die der anderen Mitglieder, denn Gutschriften reisen nie
  // (jedes Gerät rechnet sie selbst; feste Ids + Zäsur machen das deckungsgleich).
  useEffect(() => {
    const run = () => {
      for (const c of listAllBudgetConfigs()) ensureBudgetCredits(c.groupId, c.memberDeviceId);
    };
    run();
    window.addEventListener(BUDGET_EVENT, run);
    return () => window.removeEventListener(BUDGET_EVENT, run);
  }, []);

  // Taschengeld-Sheets: Einrichten/Ändern (Verwalter) + Voll-Verlauf.
  const [pocketSheet, setPocketSheet] = useState<{ childId: string; childName: string } | null>(null);
  const [pocketLedgerSheet, setPocketLedgerSheet] = useState<{ childId: string; childName: string } | null>(null);

  // Empfänger-Runde fürs Taschengeld: Safe-Space-Mitglieder des Kindes
  // (Kind + beide Verwalter) plus alle Geräte des Kindes — ohne mich.
  const pocketTargetsFor = useCallback((childId: string): string[] => {
    const targets = new Set<string>(devicesOfPerson(childId));
    // Verwalter-Seite: den Mit-Verwalter liefert die vom Kind gesendete Runde
    // (guardianIds) — kein Safe-Space-Spiegel mehr.
    for (const gid of getFamilyRound(childId)?.guardianIds ?? []) {
      for (const d of devicesOfPerson(gid)) targets.add(d);
    }
    // Kind-Seite: meine Verwalter kenne ich direkt.
    if (snapshot.isChild) {
      for (const gid of snapshot.guardians) for (const d of devicesOfPerson(gid)) targets.add(d);
    }
    if (identity) targets.delete(identity.deviceId);
    return Array.from(targets);
  }, [devicesOfPerson, identity, snapshot]);

  // Einstellung speichern → Zäsur in der Lib, dann P2P an die Runde (Outbox offline).
  const savePocketMoney = (config: PocketMoneyConfig) => {
    window.dispatchEvent(new CustomEvent("aregoland-send-pocket-money-config", {
      detail: { config, targetDeviceIds: pocketTargetsFor(config.childId) },
    }));
  };
  const sendPocketEntry = (entry: PocketMoneyEntry) => {
    window.dispatchEvent(new CustomEvent("aregoland-send-pocket-money-entry", {
      detail: { entry, targetDeviceIds: pocketTargetsFor(entry.childId) },
    }));
  };
  const sendPocketRequest = (request: PocketMoneyRequest) => {
    window.dispatchEvent(new CustomEvent("aregoland-send-pocket-money-request", {
      detail: { request, targetDeviceIds: pocketTargetsFor(request.childId) },
    }));
  };
  // Aktions-Sheet (Ausgabe / Wunsch / Bargeld) — ein Sheet, drei Spielarten.
  const [pocketAction, setPocketAction] = useState<{ mode: "expense" | "wish" | "cash"; childId: string; childName: string } | null>(null);
  const handlePocketAction = (mode: "expense" | "wish" | "cash", amountCents: number, text: string) => {
    if (!pocketAction || !identity) return;
    if (mode === "expense") {
      const entry = addPocketMoneyExpense({ childId: pocketAction.childId, amountCents, note: text, createdBy: identity.deviceId });
      if (entry) sendPocketEntry(entry);
    } else {
      const request = addPocketMoneyRequest({
        childId: pocketAction.childId,
        kind: mode,
        text: text || undefined,
        amountCents: mode === "cash" ? amountCents : undefined,
        createdBy: identity.deviceId,
      });
      if (request) sendPocketRequest(request);
    }
    setPocketAction(null);
  };
  const handleResolveRequest = (request: PocketMoneyRequest, status: "done" | "declined") => {
    if (!identity) return;
    if (request.kind === "cash" && status === "done") {
      // „Ausgezahlt": Anfrage erledigen + payout mit Kind-Quittung anstoßen.
      const entry = markPocketMoneyPaid(request, identity.deviceId);
      if (entry) {
        sendPocketEntry(entry);
        const resolved = loadPocketMoneyRequests(request.childId).find((r) => r.id === request.id);
        if (resolved) sendPocketRequest(resolved);
      }
      return;
    }
    const resolved = resolvePocketMoneyRequest(request.id, status, identity.deviceId);
    if (resolved) sendPocketRequest(resolved);
  };
  const handleConfirmReceived = (entry: PocketMoneyEntry) => {
    const updated = confirmPocketMoneyReceived(entry.id);
    if (updated) sendPocketEntry(updated);
  };

  // Kind-Sicht: der eigene Safe-Space-Raum (System-Gruppe, childId = ich).




  // Alle selbst-erstellten Gruppen — die Haupt-Ansicht des Kreises.
  const allGroups = useMemo(
    () => [...snapshot.groupChats].sort((a, b) => b.sortKey - a.sortKey),
    [snapshot],
  );


  // Gruppen-Erstellung: nur eingeloggt und ohne aktive Kind-Sperre (gleiche
  // Regel wie der Menschen-Einstieg).
  const canCreateGroup = identity !== null && !snapshot.childLocked;
  const [createGroupOpen, setCreateGroupOpen] = useState(false);




  // Safe-Space-Inhalte (11.13): Termine/Aufgaben/Listen einer festen Runde —
  // dieselbe Kalender-/Aufgaben-Mechanik wie die Kreis-Karten, nur auf die
  // Geräte-Menge Kind(+seine Geräte) bzw. Verwalter gefiltert. Abgeschirmt ist
  // das automatisch: Einladungen reisen ohnehin nur an genau diese Geräte.
  type RoundContent = {
    events: { items: CircleEventItem[]; more: number };
    tasks: { items: CircleTaskItem[]; more: number };
    lists: { items: TaskList[]; more: number };
    total: number;
  };
  const buildRoundContent = useCallback((deviceIds: Set<string>): RoundContent => {
    const today = new Date().toISOString().slice(0, 10);
    const horizon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
    const events: CircleEventItem[] = [];
    for (const ev of snapshot.events) {
      const inviteeIds = (ev.invitees ?? []).map((i) => i.deviceId);
      if (!inviteeIds.some((id) => deviceIds.has(id))) continue;
      let next: string | null = null;
      if (ev.rrule) {
        next = expandRecurrence(ev.date, ev.rrule, today, horizon, ev.exdates)[0] ?? null;
      } else if (ev.date >= today) {
        next = ev.date;
      }
      if (!next) continue;
      events.push({ key: `ev-${ev.id}`, title: ev.title, date: next, startTime: ev.startTime, tag: { kind: "all" } });
    }
    for (const inv of snapshot.invitations) {
      if (inv.blocked || inv.myStatus === "declined") continue;
      if (!deviceIds.has(inv.organizerDeviceId) || inv.date < today) continue;
      events.push({ key: `inv-${inv.eventId}`, title: inv.title, date: inv.date, startTime: inv.startTime, tag: { kind: "all" } });
    }
    events.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
    const tasks: CircleTaskItem[] = snapshot.tasks
      .filter((task) => (task.invitedMembers ?? []).some((m) => deviceIds.has(m.deviceId)))
      .map((task) => ({
        key: `task-${task.id}`,
        title: task.title,
        done: task.status === "done",
        dueDate: task.dueDate ?? "",
        tag: { kind: "all" } as const,
      }))
      .sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        return (a.dueDate || "9999").localeCompare(b.dueDate || "9999");
      });
    const lists = snapshot.taskLists
      .filter((l) => (l.invitedMembers ?? []).some((m) => deviceIds.has(m.deviceId)))
      .sort((a, b) => a.title.localeCompare(b.title));
    return {
      events: { items: events.slice(0, 2), more: Math.max(0, events.length - 2) },
      tasks: { items: tasks.slice(0, 2), more: Math.max(0, tasks.length - 2) },
      lists: { items: lists.slice(0, 2), more: Math.max(0, lists.length - 2) },
      total: events.length + tasks.length + lists.length,
    };
  }, [snapshot]);

  // Familien-Momente (11.15): das Publikum eines Familien-Moments ist die
  // Mitglieder-Runde der Familien-GRUPPE — explizit gepflegt. Klassifizierung
  // liest die `family`-Fahne bzw. die Gruppen-Zugehörigkeit; Anzeige + Compose
  // laufen jetzt über die Familien-Gruppen-KARTE (materialisiert, siehe oben),
  // nicht mehr über einen eigenen Kind-Silo.


  // ── R5: Extras pro selbst-erstellter Gruppe (Aras 609cx: Kreis = Social-Ecke
  // für Gruppen). Jede Gruppe speist mit ihren Mitglieder-Geräten dieselbe
  // Runden-Engine (Termine/Aufgaben/Listen) + die Momente-Zuordnung wie der
  // Kinder-Bereich. Alles hängt an den Kontakt-Kennungen — kein Datenverlust.
  const groupMemberDevicesById = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    for (const chat of allGroups) {
      const devices = new Set<string>();
      for (const m of loadGroupMembers(chat.id)) for (const d of devicesOfPerson(m.deviceId)) devices.add(d);
      map[chat.id] = devices;
    }
    return map;
  }, [allGroups, devicesOfPerson]);

  // Budget-Fanout (11.23): an alle Mitglieder-Geräte der Gruppe. Die Menge enthält
  // auch MEINE weiteren Geräte (devicesOfPerson expandiert jedes Mitglied) — der
  // Outbox-Handler überspringt nur das sendende Gerät selbst.
  const announceBudgetForGroup = useCallback(
    (groupId: string, kind: "config" | "entry", item: BudgetConfig | BudgetEntry | null) =>
      announceBudgetItem(kind, item, Array.from(groupMemberDevicesById[groupId] ?? new Set<string>())),
    [groupMemberDevicesById],
  );

  // Extras-Runde OHNE meine eigenen Geräte: buildRoundContent matcht Aufgaben/
  // Listen per .some() — und JEDES geteilte Element enthält mich als Sender.
  // Mit mir in der Menge würde jede Gruppe alle meine geteilten Inhalte zeigen
  // (keine Pro-Gruppe-Trennung). Der Kinder-Bereich schließt sich aus demselben
  // Grund aus (guardianShared/childShared). Die Momente-Menge behält mich.
  const groupSharedDevicesById = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    const mine = new Set(identity ? devicesOfPerson(identity.deviceId) : []);
    for (const chat of allGroups) {
      const devices = new Set(groupMemberDevicesById[chat.id] ?? new Set<string>());
      for (const id of mine) devices.delete(id);
      map[chat.id] = devices;
    }
    return map;
  }, [allGroups, groupMemberDevicesById, identity, devicesOfPerson]);

  const groupSharedById = useMemo(() => {
    const map: Record<string, RoundContent> = {};
    for (const chat of allGroups) map[chat.id] = buildRoundContent(groupSharedDevicesById[chat.id] ?? new Set());
    return map;
  }, [allGroups, groupSharedDevicesById, buildRoundContent]);

  // Momente einer Gruppe: Autor UND alle Empfänger liegen in der Mitglieder-
  // Runde (gleiche Regel wie die Familien-Momente — so bleibt ein Moment an
  // seiner Gruppe hängen, ohne eigenes Gruppen-Feld am Moment).
  const groupMomentsById = useMemo(() => {
    const map: Record<string, Moment[]> = {};
    for (const chat of allGroups) {
      const devices = groupMemberDevicesById[chat.id] ?? new Set<string>();
      map[chat.id] = snapshot.moments.filter((m) => {
        if (m.family) {
          // Familien-Moment (11.15): erscheint in der/den Familien-Karte(n), deren
          // Mitglied der Autor ist — nach Autor-Zugehörigkeit gefiltert, NICHT nach
          // Empfängern (ein Kind getrennter Eltern sendet an die Vereinigung mehrerer
          // Familien; die Karte grenzt allein über ihre Mitglieder-Runde ab). Nie in
          // einer Nicht-Familien-Gruppe (isFamilyGroup-Sperre) → 609cc bleibt dicht.
          return isFamilyGroup(chat.id) && devices.has(m.authorDeviceId);
        }
        if (!devices.has(m.authorDeviceId)) return false;
        const recipients = m.recipients ?? [];
        return recipients.length > 0 && recipients.every((r) => devices.has(r.deviceId));
      });
    }
    return map;
  }, [allGroups, groupMemberDevicesById, snapshot]);

  // Die Gruppen-PERSONEN (ohne mich) fürs Momente-Compose (Anzeige + recipients).
  const groupMemberPersonsById = useMemo(() => {
    const map: Record<string, AvatarPerson[]> = {};
    if (!identity) return map;
    for (const chat of allGroups) {
      map[chat.id] = loadGroupMembers(chat.id)
        .filter((m) => m.deviceId !== identity.deviceId)
        .map((m) => ({ id: m.deviceId, name: m.displayName }));
    }
    return map;
  }, [allGroups, identity]);

  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const [composeGroup, setComposeGroup] = useState<PersistedChat | null>(null);
  const [areaManagerGroup, setAreaManagerGroup] = useState<PersistedChat | null>(null);
  // „Mitglied zuweisen" (609dv): beim Anlegen eines Termins/einer Aufgabe/Liste in
  // einer Gruppe wählt der Nutzer die Mitglieder (Default = alle, abwählbar). Die
  // Auswahl wird zu Geräte-Ids expandiert und als Eingeladene übergeben.
  const [assignTarget, setAssignTarget] = useState<{ chat: PersistedChat; kind: "event" | "task" | "list" } | null>(null);
  const confirmAssign = (memberIds: string[]) => {
    if (!assignTarget) return;
    const devices = Array.from(new Set(memberIds.flatMap((id) => devicesOfPerson(id))));
    if (assignTarget.kind === "event") onCreateCircleEvent(devices);
    else if (assignTarget.kind === "task") onCreateCircleTask(devices);
    else onCreateCircleList(devices);
    setAssignTarget(null);
  };
  const [composePinboard, setComposePinboard] = useState<PersistedChat | null>(null);
  const [composeBring, setComposeBring] = useState<PersistedChat | null>(null);
  const [composePoll, setComposePoll] = useState<PersistedChat | null>(null);
  const [composeCost, setComposeCost] = useState<PersistedChat | null>(null);
  const [budgetConfigTarget, setBudgetConfigTarget] = useState<{ groupId: string; groupName: string } | null>(null);
  const [budgetSpendTarget, setBudgetSpendTarget] = useState<{ groupId: string; groupName: string } | null>(null);
  const [budgetLedgerTarget, setBudgetLedgerTarget] = useState<{ groupId: string; groupName: string } | null>(null);

  /** Gruppen-Anruf: alle Mitglieder anklingeln (Mesh-Grenze 8 inkl. mir). */
  const startGroupCallForGroup = useCallback((chat: PersistedChat, mediaType: "audio" | "video") => {
    const members = loadGroupMembers(chat.id);
    if (members.length > 8) {
      showAppToast({ text: t("groupCall.tooMany", { max: 8 }), type: "info", durationMs: 3000 });
      return;
    }
    onStartGroupCall({ memberDeviceIds: members.map((m) => m.deviceId), contextName: chat.name, mediaType });
  }, [onStartGroupCall, t]);

  // Momente: Vollansicht + Compose-Sheet.
  const [momentView, setMomentView] = useState<Moment | null>(null);
  const ownDeviceIds = useMemo(() => {
    const ids = new Set(getAccountRoster().map((d) => d.deviceId));
    if (identity) ids.add(identity.deviceId);
    return ids;
  }, [identity]);

  /** Fanout-Ziele eines Kreises: alle Geräte der Kreis-Personen + eigene Geräte. */

  /** Fanout-Ziele eines Moments: alle Geräte von Autor + Empfängern + eigene, ohne mich. */
  const momentFanoutTargets = useCallback(
    (moment: Moment) => {
      const ids = new Set<string>();
      for (const d of personIndex.devicesOf(moment.authorDeviceId)) ids.add(d.deviceId);
      for (const r of moment.recipients ?? []) {
        for (const d of personIndex.devicesOf(r.deviceId)) ids.add(d.deviceId);
      }
      for (const id of ownDeviceIds) ids.add(id);
      if (identity) ids.delete(identity.deviceId);
      return Array.from(ids);
    },
    [personIndex, ownDeviceIds, identity],
  );

  /** Eigenes Herz setzen/zurücknehmen + an Autor und Empfänger fächern. */
  const toggleMomentHeart = useCallback(
    (moment: Moment, on: boolean) => {
      if (!identity) return;
      const msg = setOwnMomentHeart(moment.id, { deviceId: identity.deviceId, name: ownDisplayName() }, on);
      if (!msg) return;
      window.dispatchEvent(
        new CustomEvent("aregoland-send-moment-react", {
          detail: { msg, recipientDeviceIds: momentFanoutTargets(moment) },
        }),
      );
    },
    [identity, momentFanoutTargets],
  );

  /** Eigenen Kommentar anlegen + an Autor und Empfänger fächern. */
  const commentMoment = useCallback(
    (moment: Moment, text: string) => {
      if (!identity) return;
      const msg = addOwnMomentComment(moment.id, { deviceId: identity.deviceId, name: ownDisplayName() }, text);
      if (!msg) return;
      window.dispatchEvent(
        new CustomEvent("aregoland-send-moment-comment", {
          detail: { msg, recipientDeviceIds: momentFanoutTargets(moment) },
        }),
      );
    },
    [identity, momentFanoutTargets],
  );

  /** Eigenen Moment zurückziehen: Fern-Rückzug an alle Ziel-Geräte + lokal löschen. */
  const revokeOwnMoment = useCallback(
    (moment: Moment) => {
      if (!identity) return;
      const ids = new Set<string>();
      for (const r of moment.recipients ?? []) {
        for (const d of personIndex.devicesOf(r.deviceId)) ids.add(d.deviceId);
      }
      for (const id of ownDeviceIds) ids.add(id);
      ids.delete(identity.deviceId);
      const msg: MomentRevokeMessage = {
        _t: "moment_revoke",
        momentId: moment.id,
        authorDeviceId: moment.authorDeviceId,
        deletedAt: new Date().toISOString(),
      };
      window.dispatchEvent(
        new CustomEvent("aregoland-send-moment-revoke", {
          detail: { msg, recipientDeviceIds: Array.from(ids) },
        }),
      );
      removeMomentLocal(moment.id);
    },
    [identity, personIndex, ownDeviceIds],
  );








  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={t("kreis.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        actions={[
          ...(canCreateGroup ? [{
            id: "createGroup",
            label: t("kreis.createGroup"),
            icon: UsersRound,
            onClick: () => setCreateGroupOpen(true),
          }] : []),
          ...(!snapshot.isChild ? [{
            id: "addChild",
            label: t("kreis.addChild"),
            icon: Baby,
            onClick: onAddChild,
            separatorBefore: canCreateGroup,
          }] : []),
        ]}
      />

      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="max-w-2xl mx-auto space-y-3 pb-8">


          {/* Selbst-erstellte Gruppen — die Haupt-Ansicht des Kreises (Aras 609cx:
              Social-Ecke für Gruppen). Jede Gruppe ist eine reiche, zuklappbare
              Karte: Chat + Anruf/Video + gemeinsame Termine/Aufgaben/Listen +
              Momente — alles bezogen auf die Mitglieder genau dieser Gruppe. */}
          {allGroups.length > 0 ? (
            <div className="space-y-2">
              {allGroups.map((chat) => {
                const gMoments = groupMomentsById[chat.id] ?? [];
                const content = groupSharedById[chat.id] ?? { events: { items: [], more: 0 }, tasks: { items: [], more: 0 }, lists: { items: [], more: 0 }, total: 0 };
                // Ein Bereich ist "aktiv", wenn dort etwas liegt — dann blendet
                // der Auflöser ihn auch ohne Einschalten ein (Auto-Aktivität).
                const activity: Partial<Record<GroupAreaKey, boolean>> = {
                  events: content.events.items.length > 0 || content.events.more > 0,
                  tasks: content.tasks.items.length > 0 || content.tasks.more > 0,
                  lists: content.lists.items.length > 0 || content.lists.more > 0,
                  moments: gMoments.length > 0,
                  pinboard: pinboardCount(chat.id) > 0,
                  bring: bringListCount(chat.id) > 0,
                  polls: pollCount(chat.id) > 0,
                  costs: costCount(chat.id) > 0,
                  budget: budgetCount(chat.id) > 0,
                };
                // Familien-Karte: Kern-Bereiche standardmäßig sichtbar (Momente +
                // gemeinsame Runde), damit die Familie ohne „Bereiche verwalten" reich
                // ist (ersetzt den früheren pro-Kind-Silo) UND ein kind-gesperrtes Kind
                // seinen ersten Familien-Moment teilen kann — sonst wäre der Momente-
                // Bereich leer/unsichtbar und die Teilen-Aktion unerreichbar. Rein lokal
                // (kein synced Config-Schreiben); persönliches Ausblenden sticht weiter.
                if (isFamilyGroup(chat.id)) {
                  activity.moments = true;
                  activity.events = true;
                  activity.tasks = true;
                  activity.lists = true;
                }
                const memberDevicesWithMe = Array.from(groupMemberDevicesById[chat.id] ?? new Set<string>());
                const removePinboard = (id: string) => announcePinboardEntry(removeOwnPinboardEntry(id), memberDevicesWithMe);
                const announceBring = (list: BringList | null) => announceBringList(list, memberDevicesWithMe);
                const announcePollTo = (p: Poll | null) => announcePoll(p, memberDevicesWithMe);
                const announceCostTo = (kind: "expense" | "settlement", item: Expense | import("@/app/lib/cost-split").Settlement | null) =>
                  announceCostItem(kind, item, memberDevicesWithMe);
                const visible = visibleGroupAreas(chat.id, activity);
                const hideArea = (area: GroupAreaKey) => setGroupAreaHidden(chat.id, area, true);
                const sections: ReactNode[] = [];
                for (const area of visible) {
                  if (area === "events") {
                    sections.push(
                      <GroupAreaExtras key="events" title={t("kreis.areaEvents")} icon={<CalendarDays size={13} aria-hidden="true" />}
                        rows={content.events.items.map((item) => <CircleEventRow key={item.key} item={item} onOpen={onOpenCalendar} />)}
                        moreCount={content.events.more} onOpenMore={onOpenCalendar}
                        addLabel={t("kreis.childAddEventShort")} addAria={t("kreis.groupAddEventAria", { name: chat.name })}
                        onAdd={() => setAssignTarget({ chat, kind: "event" })} onHide={() => hideArea("events")} groupName={chat.name} />,
                    );
                  } else if (area === "tasks") {
                    sections.push(
                      <GroupAreaExtras key="tasks" title={t("kreis.areaTasks")} icon={<ListTodo size={13} aria-hidden="true" />}
                        rows={content.tasks.items.map((item) => <CircleTaskRow key={item.key} item={item} onOpen={onOpenCalendar} />)}
                        moreCount={content.tasks.more} onOpenMore={onOpenCalendar}
                        addLabel={t("kreis.childAddTaskShort")} addAria={t("kreis.groupAddTaskAria", { name: chat.name })}
                        onAdd={() => setAssignTarget({ chat, kind: "task" })} onHide={() => hideArea("tasks")} groupName={chat.name} />,
                    );
                  } else if (area === "lists") {
                    sections.push(
                      <GroupAreaExtras key="lists" title={t("kreis.areaLists")} icon={<ListChecks size={13} aria-hidden="true" />}
                        rows={content.lists.items.map((l) => <CircleListRow key={l.id} list={l} onOpen={onOpenCalendar} />)}
                        moreCount={content.lists.more} onOpenMore={onOpenCalendar}
                        addLabel={t("kreis.childAddListShort")} addAria={t("kreis.groupAddListAria", { name: chat.name })}
                        onAdd={() => setAssignTarget({ chat, kind: "list" })} onHide={() => hideArea("lists")} groupName={chat.name} />,
                    );
                  } else if (area === "moments") {
                    sections.push(
                      <GroupMomentsSection key="moments" moments={gMoments} likesBlocked={snapshot.likesBlocked}
                        onOpenMoment={(m) => setMomentView(m)}
                        /* Familien-Karte: Teilen auch bei aktiver Kind-Sperre erlaubt — die
                           Familie ist die strengste mögliche Runde (Übernahme aus dem früheren
                           composeFamily). Sonst nur, wenn Gruppen erlaubt sind. */
                        canShare={canCreateGroup || isFamilyGroup(chat.id)} onShare={() => setComposeGroup(chat)}
                        onHide={() => hideArea("moments")} groupName={chat.name} />,
                    );
                  } else if (area === "pinboard") {
                    sections.push(
                      <GroupPinboardSection key="pinboard" entries={loadPinboardEntries(chat.id)} myDeviceId={identity?.deviceId ?? ""}
                        canAdd={canCreateGroup} onAdd={() => setComposePinboard(chat)} onRemove={removePinboard}
                        onHide={() => hideArea("pinboard")} groupName={chat.name} />,
                    );
                  } else if (area === "bring") {
                    sections.push(
                      <GroupBringSection key="bring" lists={loadBringLists(chat.id)}
                        myDeviceId={identity?.deviceId ?? ""} myName={ownDisplayName()}
                        canAdd={canCreateGroup} onCreate={() => setComposeBring(chat)} onAnnounce={announceBring}
                        onHide={() => hideArea("bring")} groupName={chat.name} />,
                    );
                  } else if (area === "polls") {
                    sections.push(
                      <GroupPollSection key="polls" polls={loadPolls(chat.id)}
                        myDeviceId={identity?.deviceId ?? ""} myName={ownDisplayName()}
                        canAdd={canCreateGroup} onCreate={() => setComposePoll(chat)} onAnnounce={announcePollTo}
                        onHide={() => hideArea("polls")} groupName={chat.name} />,
                    );
                  } else if (area === "budget") {
                    sections.push(
                      <GroupBudgetSection key="budget" groupId={chat.id}
                        myDeviceId={identity?.deviceId ?? ""}
                        onConfigure={() => setBudgetConfigTarget({ groupId: chat.id, groupName: chat.name })}
                        onSpend={() => setBudgetSpendTarget({ groupId: chat.id, groupName: chat.name })}
                        onOpenLedger={() => setBudgetLedgerTarget({ groupId: chat.id, groupName: chat.name })}
                        onRemove={(entry) => announceBudgetForGroup(entry.groupId, "entry", removeBudgetExpense(entry.id, identity?.deviceId ?? ""))}
                        onHide={() => hideArea("budget")} groupName={chat.name} />,
                    );
                  } else if (area === "costs") {
                    sections.push(
                      <GroupCostSection key="costs" groupId={chat.id}
                        myDeviceId={identity?.deviceId ?? ""} myName={ownDisplayName()}
                        canAdd={canCreateGroup} onCreate={() => setComposeCost(chat)} onAnnounce={announceCostTo}
                        onHide={() => hideArea("costs")} groupName={chat.name} />,
                    );
                  }
                }
                sections.push(
                  <button key="__manage" type="button" onClick={() => setAreaManagerGroup(chat)}
                    aria-label={t("kreis.areaManageAria", { name: chat.name })}
                    className="w-full border-t border-line px-3 py-2.5 flex items-center justify-center gap-1.5 min-h-[44px] text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                    <Layers size={14} aria-hidden="true" /> {t("kreis.areaManage")}
                  </button>,
                );
                return (
                  <GroupCard
                    key={chat.id}
                    chat={chat}
                    isOpen={groupOpen[chat.id] ?? false}
                    onToggle={() => setGroupOpen((s) => ({ ...s, [chat.id]: !s[chat.id] }))}
                    onOpenChat={() => onOpenGroupChat(chat)}
                    onCall={(mediaType) => startGroupCallForGroup(chat, mediaType)}
                    areas={<>{sections}</>}
                  />
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl bg-surface-2 border border-line px-4 py-8 text-center">
              <p className="text-sm text-fg-muted">{canCreateGroup ? t("kreis.groupsEmpty") : t("kreis.groupsEmptyChild")}</p>
            </div>
          )}

          {/* Kinder — erscheint beim Verknüpfen eines Kindes. Karten echt aus
              den verknüpften Kindern; ein Kind-Konto sieht seine Verwalter,
              Chat = normaler 1:1-Chat (kein Safe-Space-Raum mehr). */}
          {snapshot.isChild ? (
            <CollapsibleSection
              variant="card"
              title={t("kreis.childrenTitleOwn")}
              leading={<SectionTile icon={Baby} tone="green" />}
              isOpen={kinderOpen}
              onToggle={() => setKinderOpen((v) => !v)}
            >
              <div className="p-4 space-y-3">
                <p className="text-xs text-fg-muted">{t("kreis.childGuardiansHint")}</p>
                {snapshot.guardians.length === 0 ? (
                  <p className="text-xs text-fg-muted">{t("kreis.guardiansEmpty")}</p>
                ) : (
                  <div className="space-y-1">
                    {snapshot.guardians.map((gid) => (
                      <GuardianRow key={gid} deviceId={gid} onOpen={() => onOpenPersonChat(gid, resolveSenderDisplayName(gid))} />
                    ))}
                  </div>
                )}
                {/* Kind-Einstieg in den Verwalter-Verknüpfungs-Flow (Scan + Code).
                    Seit 609cm die Settings-„Familie"-Zeile entfiel, war dies für
                    ein Kind sonst nicht mehr erreichbar (Support #84). */}
                <DashedAddButton onClick={onLinkGuardian} label={t("kreis.linkGuardian")} />
                {/* Gemeinsame Runde + Familien-Momente laufen jetzt über die Familien-
                    Gruppe oben (757l Teil 2) — der frühere pro-Kind-Teilen-Silo fiel weg. */}
                <p className="text-xs text-fg-muted">{t("kreis.childFamilyHint")}</p>
                {identity && (
                  <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
                    <PocketMoneySection
                      childId={identity.deviceId}
                      childName={ownDisplayName()}
                      canConfigure={false}
                      onOpenLedger={() => identity && setPocketLedgerSheet({ childId: identity.deviceId, childName: ownDisplayName() })}
                      onAction={(mode) => setPocketAction({ mode, childId: identity.deviceId, childName: ownDisplayName() })}
                      onResolveRequest={handleResolveRequest}
                      onConfirmReceived={handleConfirmReceived}
                    />
                    <FamilyRewardBlock childId={identity.deviceId} childName={ownDisplayName()} />
                  </div>
                )}
              </div>
            </CollapsibleSection>
          ) : snapshot.children.length > 0 ? (
            <CollapsibleSection
              variant="card"
              title={t("kreis.childrenTitle")}
              subtitle={t("kreis.childrenSummary", { count: snapshot.children.length })}
              leading={<SectionTile icon={Baby} tone="green" />}
              isOpen={kinderOpen}
              onToggle={() => setKinderOpen((v) => !v)}
            >
              <div className="p-4 space-y-3">
                {/* „Kinder"-Sub-Sektion (757l Teil 2): je Kind nur noch Taschengeld +
                    „Verwalten". Gemeinsame Termine/Aufgaben/Listen, Chat und Momente
                    laufen jetzt über die Familien-Gruppe oben — kein pro-Kind-Silo mehr. */}
                <p className="text-xs text-fg-muted">{t("kreis.childrenSubHint")}</p>
                <div className="space-y-2">
                  {snapshot.children.map((child) => (
                    <RealChildCard
                      key={child.childId}
                      child={child}
                      onManage={() => onManageChildren(child.childId)}
                      money={
                        <PocketMoneySection
                          childId={child.childId}
                          childName={child.displayName}
                          canConfigure
                          onConfigure={() => setPocketSheet({ childId: child.childId, childName: child.displayName })}
                          onOpenLedger={() => setPocketLedgerSheet({ childId: child.childId, childName: child.displayName })}
                          onAction={(mode) => setPocketAction({ mode, childId: child.childId, childName: child.displayName })}
                          onResolveRequest={handleResolveRequest}
                          onConfirmReceived={handleConfirmReceived}
                        />
                      }
                      reward={<FamilyRewardBlock childId={child.childId} childName={child.displayName} />}
                    />
                  ))}
                </div>
              </div>
            </CollapsibleSection>
          ) : null}
        </div>
      </div>

      {/* Taschengeld: Einrichten/Ändern (Verwalter) + Voll-Verlauf (beide). */}
      {identity && (
        <PocketMoneySheet
          target={pocketSheet}
          myDeviceId={identity.deviceId}
          onClose={() => setPocketSheet(null)}
          onSaved={savePocketMoney}
        />
      )}
      <PocketMoneyLedgerSheet target={pocketLedgerSheet} onClose={() => setPocketLedgerSheet(null)} />
      <PocketActionSheet target={pocketAction} onClose={() => setPocketAction(null)} onSave={handlePocketAction} />


      {/* Moment-Vollansicht: Foto groß + Text + Autor; eigener Moment ist zurückziehbar. */}
      <AdaptiveSheet
        open={momentView !== null}
        onClose={() => setMomentView(null)}
        ariaLabel={momentView ? t("kreis.openPostAria", { author: momentView.authorName }) : undefined}
      >
        {momentView && (() => {
          // Live-Stand aus dem Snapshot — Herzen/Kommentare aktualisieren im offenen Sheet.
          const live = snapshot.moments.find((m) => m.id === momentView.id) ?? momentView;
          const myHeart = identity ? activeHearts(live).some((h) => h.deviceId === identity.deviceId) : false;
          return (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <InitialBubble name={live.authorName} tone={toneForId(live.authorDeviceId)} />
              <div className="min-w-0">
                <DialogTitle className="text-base font-bold text-fg truncate">{live.authorName}</DialogTitle>
                <p className="text-xs text-fg-muted">
                  {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(live.createdAt))}
                </p>
              </div>
            </div>
            {live.photo && (
              <img src={live.photo} alt={t("kreis.momentPhotoAlt", { author: live.authorName })} className="w-full rounded-2xl object-contain max-h-[50vh] bg-surface-2" />
            )}
            {live.video && (
              <video src={live.video} controls playsInline aria-label={t("kreis.momentVideoAria", { author: live.authorName })} className="w-full rounded-2xl max-h-[50vh] bg-surface-2" />
            )}
            {live.text && <p className="text-sm text-fg whitespace-pre-wrap">{live.text}</p>}

            {/* Herz — Kind-Gate wie im Haus: bei Sperre weder Knopf noch Zähler. */}
            {!snapshot.likesBlocked && identity && (
              <button
                type="button"
                onClick={() => toggleMomentHeart(live, !myHeart)}
                aria-pressed={myHeart}
                aria-label={myHeart ? t("kreis.momentUnlikeAria") : t("kreis.momentLikeAria")}
                className={`flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-xl text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${myHeart ? "bg-icon-pink-soft text-icon-pink" : "bg-surface-2 text-fg-muted hover:text-fg"}`}
              >
                <Heart size={16} aria-hidden="true" fill={myHeart ? "currentColor" : "none"} />
                {activeHearts(live).length}
              </button>
            )}

            {/* Kommentare — Insert-only, Union per Id. */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-fg-muted">
                {t("kreis.commentsHeading", { count: (live.comments ?? []).length })}
              </h3>
              {(live.comments ?? []).map((c) => (
                <div key={c.id} className="flex items-start gap-2">
                  <InitialBubble name={c.authorName} tone={toneForId(c.authorDeviceId)} size="sm" />
                  <div className="min-w-0 flex-1 rounded-xl bg-surface-2 px-3 py-2">
                    <span className="block text-[11px] font-semibold text-fg-muted">{c.authorName}</span>
                    <span className="block text-sm text-fg whitespace-pre-wrap">{c.text}</span>
                  </div>
                </div>
              ))}
              {identity && <MomentCommentInput onSend={(text) => commentMoment(live, text)} />}
            </div>

            {ownDeviceIds.has(live.authorDeviceId) && (
              <ActionRow
                icon={<Heart size={18} aria-hidden="true" />}
                iconTone="danger"
                title={t("kreis.momentRevokeTitle")}
                subtitle={t("kreis.momentRevokeHint")}
                actionLabel={t("kreis.memberRemoveAction")}
                actionAriaLabel={t("kreis.momentRevokeAria")}
                actionVariant="danger"
                onAction={() => {
                  revokeOwnMoment(live);
                  setMomentView(null);
                }}
              />
            )}
          </div>
          );
        })()}
      </AdaptiveSheet>


      {/* Moment in einer Gruppe teilen (R5): Empfänger = genau die Mitglieder
          dieser Gruppe (Personen als recipients, ihre Geräte als Fanout-Ziele).
          Gleiche Momente-Mechanik wie Familien-Momente, nur die Runde ist die
          Gruppe. */}
      {identity && composeGroup && (
        <MomentComposeSheet
          circleId={composeGroup.id}
          circleLabel={composeGroup.name}
          members={groupMemberPersonsById[composeGroup.id] ?? []}
          onClose={() => setComposeGroup(null)}
          onShare={(text, photo, video) => {
            const persons = groupMemberPersonsById[composeGroup.id] ?? [];
            const recipients = persons.map((m) => ({ deviceId: m.id, name: m.name }));
            const moment = addOwnMoment({
              authorDeviceId: identity.deviceId,
              authorName: ownDisplayName(),
              text,
              photo,
              video,
              recipients,
            });
            const targets = new Set(groupMemberDevicesById[composeGroup.id] ?? []);
            targets.delete(identity.deviceId);
            window.dispatchEvent(
              new CustomEvent("aregoland-send-moment", {
                detail: { moment, recipientDeviceIds: Array.from(targets) },
              }),
            );
            setComposeGroup(null);
          }}
        />
      )}

      {/* „Gruppe erstellen" aus dem Kopf-Menü — Gruppe OHNE Kreis-Zuordnung
          (Kreis = Social-Ecke für eigene Gruppen, Aras 609cu). Announce +
          Chat-Öffnen laufen über denselben App-Pfad wie in Menschen. */}
      {identity && createGroupOpen && (
        <NewGroupModal
          open
          identity={identity}
          onClose={() => setCreateGroupOpen(false)}
          onCreated={(groupId) => {
            setCreateGroupOpen(false);
            onGroupCreated(groupId);
          }}
        />
      )}
      {/* „Mitglied zuweisen" (609dv): Auswahl der Empfänger beim Anlegen. */}
      <AssignMembersSheet
        key={assignTarget ? assignTarget.chat.id + assignTarget.kind : "none"}
        target={assignTarget}
        members={assignTarget ? (groupMemberPersonsById[assignTarget.chat.id] ?? []) : []}
        onClose={() => setAssignTarget(null)}
        onConfirm={confirmAssign}
      />
      {identity && areaManagerGroup && (
        <GroupAreaManagerSheet
          group={areaManagerGroup}
          identity={identity}
          memberDeviceIds={Array.from(groupMemberDevicesById[areaManagerGroup.id] ?? new Set<string>())}
          onClose={() => setAreaManagerGroup(null)}
        />
      )}
      {identity && composePinboard && (
        <PinboardComposeSheet
          group={composePinboard}
          identity={identity}
          memberDeviceIds={Array.from(groupMemberDevicesById[composePinboard.id] ?? new Set<string>())}
          onClose={() => setComposePinboard(null)}
        />
      )}
      {identity && composeBring && (
        <BringComposeSheet
          group={composeBring}
          identity={identity}
          memberDeviceIds={Array.from(groupMemberDevicesById[composeBring.id] ?? new Set<string>())}
          onClose={() => setComposeBring(null)}
        />
      )}
      {identity && composePoll && (
        <PollComposeSheet
          group={composePoll}
          identity={identity}
          memberDeviceIds={Array.from(groupMemberDevicesById[composePoll.id] ?? new Set<string>())}
          onClose={() => setComposePoll(null)}
        />
      )}
      {identity && (
        <>
          <BudgetConfigSheet target={budgetConfigTarget} myDeviceId={identity.deviceId}
            onClose={() => setBudgetConfigTarget(null)}
            onSaved={(config) => announceBudgetForGroup(config.groupId, "config", config)} />
          <BudgetSpendSheet target={budgetSpendTarget} myDeviceId={identity.deviceId}
            onClose={() => setBudgetSpendTarget(null)}
            onSaved={(entry) => announceBudgetForGroup(entry.groupId, "entry", entry)} />
          <BudgetLedgerSheet target={budgetLedgerTarget} myDeviceId={identity.deviceId}
            onClose={() => setBudgetLedgerTarget(null)} />
        </>
      )}
      {identity && composeCost && (
        <ExpenseComposeSheet
          group={composeCost}
          identity={identity}
          members={groupMemberPersonsById[composeCost.id] ?? []}
          memberDeviceIds={Array.from(groupMemberDevicesById[composeCost.id] ?? new Set<string>())}
          onClose={() => setComposeCost(null)}
        />
      )}
    </div>
  );
}

/** Rhythmus-Zeile der Taschengeld-Einstellung („2,50 € jeden Samstag"). */
function pocketRhythmLine(t: (k: string, o?: Record<string, unknown>) => string, config: PocketMoneyConfig): string {
  const amount = formatCents(config.amountCents);
  const base = config.rhythm === "weekly"
    ? t("kreis.pocketWeekly", { amount, day: t(`kreis.weekday${config.weekday ?? 0}`) })
    : t("kreis.pocketMonthly", { amount, day: config.dayOfMonth ?? 1 });
  return config.active ? base : `${base} · ${t("kreis.pocketPaused")}`;
}

/** Rhythmus-Zeile des Frei-Betrags (11.23) — gleiches Muster wie beim Taschengeld. */
function budgetRhythmLine(t: (k: string, o?: Record<string, unknown>) => string, config: BudgetConfig): string {
  const amount = formatCents(config.amountCents);
  const base = config.rhythm === "weekly"
    ? t("kreis.budgetWeekly", { amount, day: t(`kreis.weekday${config.weekday ?? 0}`) })
    : t("kreis.budgetMonthly", { amount, day: config.dayOfMonth ?? 1 });
  return config.active ? base : `${base} · ${t("kreis.pocketPaused")}`;
}

/**
 * Taschengeld (11.14) — reines Kassenbuch, kein echtes Geld: Stand +
 * Rhythmus + letzte Buchungen; der Verwalter richtet ein/ändert, das Kind
 * liest (Wünsche + Bargeld-Quittung folgen im zweiten Teil).
 */
function PocketMoneySection({
  childId,
  childName,
  canConfigure,
  onConfigure,
  onOpenLedger,
  onAction,
  onResolveRequest,
  onConfirmReceived,
}: {
  childId: string;
  childName: string;
  canConfigure: boolean;
  onConfigure?: () => void;
  onOpenLedger: () => void;
  onAction: (mode: "expense" | "wish" | "cash") => void;
  onResolveRequest: (request: PocketMoneyRequest, status: "done" | "declined") => void;
  onConfirmReceived: (entry: PocketMoneyEntry) => void;
}) {
  const { t } = useTranslation();
  const config = getPocketMoneyConfig(childId);
  const ledger = loadPocketMoneyLedger(childId);
  const balance = pocketMoneyBalanceCents(childId);
  const openRequests = loadPocketMoneyRequests(childId).filter((r) => r.status === "open");
  const pendingPayouts = ledger.filter((e) => e.kind === "payout" && e.payoutStatus === "pending_child");
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
        <PiggyBank size={13} aria-hidden="true" /> {t("kreis.pocketHeading")}
      </h4>
      {!config ? (
        canConfigure ? (
          <button
            type="button"
            onClick={onConfigure}
            className="w-full min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            + {t("kreis.pocketSetup", { name: childName })}
          </button>
        ) : (
          <p className="text-xs text-fg-muted">{t("kreis.pocketEmptyChild")}</p>
        )
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold text-fg">{formatCents(balance)}</span>
            {canConfigure && (
              <button
                type="button"
                onClick={onConfigure}
                className="min-h-[44px] px-2 text-xs font-semibold text-accent rounded-lg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-label={t("kreis.pocketChangeAria", { name: childName })}
              >
                {t("kreis.pocketChange")}
              </button>
            )}
          </div>
          <p className="text-xs text-fg-muted">{pocketRhythmLine(t, config)}</p>
          {ledger.length > 0 && (
            <div className="space-y-0.5">
              {ledger.slice(0, 2).map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-2 text-xs py-1">
                  <span className="text-fg-muted truncate">
                    {new Date(e.date + "T00:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })}
                    {" · "}
                    {e.kind === "credit" ? t("kreis.pocketCredit") : e.note ?? t("kreis.pocketEntry")}
                  </span>
                  <span className={`font-semibold ${e.kind === "credit" ? "text-icon-green" : "text-fg"}`}>
                    {e.kind === "credit" ? "+" : "−"}{formatCents(e.amountCents)}
                  </span>
                </div>
              ))}
              <button
                type="button"
                onClick={onOpenLedger}
                className="w-full py-2 min-h-[44px] text-xs font-semibold text-accent text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {t("kreis.pocketLedgerAll", { count: ledger.length })}
              </button>
            </div>
          )}
          {/* Schwebende Bargeld-Quittungen: das Kind bestätigt „erhalten". */}
          {pendingPayouts.map((e) => (
            <div key={e.id} className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-accent-soft text-xs">
              <span className="flex-1 min-w-0 text-fg truncate">
                {canConfigure
                  ? t("kreis.pocketPayoutWaiting", { amount: formatCents(e.amountCents), name: childName })
                  : t("kreis.pocketPayoutConfirmQ", { amount: formatCents(e.amountCents) })}
              </span>
              {!canConfigure && (
                <button
                  type="button"
                  onClick={() => onConfirmReceived(e)}
                  className="min-h-[44px] px-3 rounded-lg bg-accent text-accent-fg text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {t("kreis.pocketReceived")}
                </button>
              )}
            </div>
          ))}
          {/* Offene Wünsche/Anfragen: der Verwalter löst auf, das Kind sieht den Status. */}
          {openRequests.map((r) => (
            <div key={r.id} className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-surface text-xs">
              <span className="flex-1 min-w-0 text-fg truncate">
                {r.kind === "cash"
                  ? t("kreis.pocketCashRequest", { amount: formatCents(r.amountCents ?? 0) })
                  : t("kreis.pocketWishLine", { text: r.text ?? "" })}
              </span>
              {canConfigure ? (
                <>
                  <button
                    type="button"
                    onClick={() => onResolveRequest(r, "done")}
                    aria-label={r.kind === "cash" ? t("kreis.pocketMarkPaidAria") : t("kreis.pocketWishDoneAria")}
                    className="min-h-[44px] px-3 rounded-lg bg-accent text-accent-fg text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {r.kind === "cash" ? t("kreis.pocketMarkPaid") : t("kreis.pocketWishDone")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolveRequest(r, "declined")}
                    aria-label={t("kreis.pocketDeclineAria")}
                    className="min-h-[44px] px-2.5 rounded-lg bg-surface-2 border border-line text-xs font-semibold text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {t("kreis.pocketDecline")}
                  </button>
                </>
              ) : (
                <span className="text-fg-muted shrink-0">{t("kreis.pocketRequestOpen")}</span>
              )}
            </div>
          ))}
          <div className="flex gap-1.5">
            {canConfigure ? (
              <button
                type="button"
                onClick={() => onAction("expense")}
                className="flex-1 min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                + {t("kreis.pocketExpense")}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onAction("wish")}
                  className="flex-1 min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  + {t("kreis.pocketWish")}
                </button>
                <button
                  type="button"
                  onClick={() => onAction("cash")}
                  className="flex-1 min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  + {t("kreis.pocketCash")}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Ein Sheet, drei Spielarten: Ausgabe (Verwalter), Wunsch + Bargeld (Kind). */
function PocketActionSheet({
  target,
  onClose,
  onSave,
}: {
  target: { mode: "expense" | "wish" | "cash"; childId: string; childName: string } | null;
  onClose: () => void;
  onSave: (mode: "expense" | "wish" | "cash", amountCents: number, text: string) => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState("");
  const [text, setText] = useState("");
  useEffect(() => { if (target) { setAmount(""); setText(""); } }, [target]);
  const mode = target?.mode ?? "expense";
  const needsAmount = mode !== "wish";
  const parsedCents = Math.round(parseFloat(amount.replace(",", ".")) * 100);
  const amountOk = !needsAmount || (Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000);
  const textOk = mode !== "wish" || text.trim().length > 0;
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="md">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">
            {t(`kreis.pocketAction_${mode}`, { name: target.childName })}
          </DialogTitle>
          {needsAmount && (
            <div>
              <label htmlFor="pocket-action-amount" className="block text-xs font-semibold text-fg-muted mb-1">
                {t("kreis.pocketAmountLabel")}
              </label>
              <input
                id="pocket-action-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="2,50"
                className="w-full px-3 py-2.5 min-h-[44px] text-base bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg"
              />
            </div>
          )}
          <div>
            <label htmlFor="pocket-action-text" className="block text-xs font-semibold text-fg-muted mb-1">
              {mode === "wish" ? t("kreis.pocketWishLabel") : t("kreis.pocketNoteLabel")}
            </label>
            <input
              id="pocket-action-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={120}
              placeholder={mode === "wish" ? t("kreis.pocketWishPlaceholder") : t("kreis.pocketNotePlaceholder")}
              className="w-full px-3 py-2.5 min-h-[44px] text-base bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg"
            />
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!amountOk || !textOk} onClick={() => onSave(mode, needsAmount ? parsedCents : 0, text)}>
              {t(`kreis.pocketActionSave_${mode}`)}
            </Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Einrichtungs-/Änderungs-Sheet fürs Taschengeld (nur Verwalter). */
function PocketMoneySheet({
  target,
  myDeviceId,
  onClose,
  onSaved,
}: {
  target: { childId: string; childName: string } | null;
  myDeviceId: string;
  onClose: () => void;
  onSaved: (config: PocketMoneyConfig) => void;
}) {
  const { t } = useTranslation();
  const existing = target ? getPocketMoneyConfig(target.childId) : null;
  const [amount, setAmount] = useState("");
  const [rhythm, setRhythm] = useState<PocketMoneyRhythm>("weekly");
  const [weekday, setWeekday] = useState("6");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [active, setActive] = useState(true);
  useEffect(() => {
    if (!target) return;
    const cfg = getPocketMoneyConfig(target.childId);
    setAmount(cfg ? (cfg.amountCents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 }) : "");
    setRhythm(cfg?.rhythm ?? "weekly");
    setWeekday(String(cfg?.weekday ?? 6));
    setDayOfMonth(String(cfg?.dayOfMonth ?? 1));
    setActive(cfg?.active ?? true);
  }, [target]);
  const parsedCents = Math.round(parseFloat(amount.replace(",", ".")) * 100);
  const valid = Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000;
  const save = () => {
    if (!target || !valid) return;
    const config = setPocketMoneyConfig({
      childId: target.childId,
      amountCents: parsedCents,
      rhythm,
      weekday: Number(weekday),
      dayOfMonth: Number(dayOfMonth),
      active,
      configuredBy: myDeviceId,
    });
    if (config) {
      ensurePocketMoneyCredits(target.childId);
      onSaved(config);
    }
    onClose();
  };
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="md">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.pocketSheetTitle", { name: target.childName })}
          </DialogTitle>
          <NoticeBox tone="info">{t("kreis.pocketNoRealMoney")}</NoticeBox>
          <div>
            <label htmlFor="pocket-amount" className="block text-xs font-semibold text-fg-muted mb-1">
              {t("kreis.pocketAmountLabel")}
            </label>
            <input
              id="pocket-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="2,50"
              className="w-full px-3 py-2.5 min-h-[44px] text-base bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg"
            />
          </div>
          <RadioCardGroup<string>
            options={[
              { value: "weekly", label: t("kreis.pocketRhythmWeekly") },
              { value: "monthly", label: t("kreis.pocketRhythmMonthly") },
            ]}
            value={rhythm}
            onChange={(v) => setRhythm(v as PocketMoneyRhythm)}
            ariaLabel={t("kreis.pocketRhythmAria")}
          />
          {rhythm === "weekly" ? (
            <ChoicePills
              options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: t(`kreis.weekdayShort${d}`) }))}
              value={weekday}
              onChange={setWeekday}
              ariaLabel={t("kreis.pocketWeekdayAria")}
            />
          ) : (
            <ChoicePills
              options={["1", "15", "28"].map((d) => ({ value: d, label: `${d}.` }))}
              value={dayOfMonth}
              onChange={setDayOfMonth}
              ariaLabel={t("kreis.pocketDayAria")}
            />
          )}
          {existing && (
            <label className="flex items-center justify-between gap-3 min-h-[44px]">
              <span className="text-sm text-fg">{t("kreis.pocketActiveLabel")}</span>
              <Toggle checked={active} onChange={setActive} aria-label={t("kreis.pocketActiveLabel")} />
            </label>
          )}
          <NoticeBox tone="accent">{t("kreis.pocketFromToday")}</NoticeBox>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!valid} onClick={save}>{t("common.save")}</Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Voll-Verlauf des Kassenbuchs (beide Seiten, read-only). */
function PocketMoneyLedgerSheet({
  target,
  onClose,
}: {
  target: { childId: string; childName: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ledger = target ? loadPocketMoneyLedger(target.childId) : [];
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="lg" className="max-h-[80vh] overflow-y-auto">
      {target && (
        <div className="space-y-3">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.pocketLedgerTitle", { name: target.childName })}
          </DialogTitle>
          <p className="text-sm font-bold text-fg">{formatCents(pocketMoneyBalanceCents(target.childId))}</p>
          {ledger.length === 0 ? (
            <p className="text-xs text-fg-muted">{t("kreis.pocketLedgerEmpty")}</p>
          ) : (
            <div className="divide-y divide-line">
              {ledger.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="text-fg-muted truncate">
                    {new Date(e.date + "T00:00:00").toLocaleDateString("de-DE")}
                    {" · "}
                    {e.kind === "credit" ? t("kreis.pocketCredit") : e.note ?? t("kreis.pocketEntry")}
                  </span>
                  <span className={`font-semibold ${e.kind === "credit" ? "text-icon-green" : "text-fg"}`}>
                    {e.kind === "credit" ? "+" : "−"}{formatCents(e.amountCents)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </AdaptiveSheet>
  );
}


/**
 * EIN eigenständig ein-/ausblendbarer Extras-Bereich einer Gruppe (Termine
 * bzw. Aufgaben bzw. Listen). Standard-Shell + Kopf mit „ausblenden"-Knopf
 * (persönlich, lokal) + vorgerenderte Zeilen + „mehr"-Zeile + Anlege-Chip.
 */
function GroupAreaExtras({ title, icon, rows, moreCount, onOpenMore, addLabel, addAria, onAdd, onHide, groupName }: {
  title: string;
  icon: ReactNode;
  rows: ReactNode[];
  moreCount: number;
  onOpenMore: () => void;
  addLabel: string;
  addAria: string;
  onAdd: () => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          {icon} {title}
        </h4>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: title, name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>
      {rows.length > 0 && <div className="space-y-1">{rows}</div>}
      {moreCount > 0 && (
        <button
          type="button"
          onClick={onOpenMore}
          className="w-full py-2 min-h-[44px] text-xs font-semibold text-accent text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {t("kreis.childSharedMore", { count: moreCount })}
        </button>
      )}
      <button
        type="button"
        onClick={onAdd}
        aria-label={addAria}
        className="w-full min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        + {addLabel}
      </button>
    </div>
  );
}

/** Der Momente-Bereich einer Gruppe (eigenständig ausblendbar). */
function GroupMomentsSection({ moments, likesBlocked, onOpenMoment, canShare, onShare, onHide, groupName }: {
  moments: Moment[];
  likesBlocked: boolean;
  onOpenMoment: (m: Moment) => void;
  canShare: boolean;
  onShare: () => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          <Heart size={13} aria-hidden="true" /> {t("kreis.groupMoments")}
        </h4>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaMoments"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>
      {moments.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.groupMomentsEmpty")}</p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {moments.slice(0, 4).map((moment) => (
            <MomentTile key={moment.id} moment={moment} likesBlocked={likesBlocked} onOpen={() => onOpenMoment(moment)} />
          ))}
        </div>
      )}
      {canShare && <DashedAddButton onClick={onShare} label={t("kreis.familyMomentsShare")} />}
    </div>
  );
}

/** Zeigt ein Pinnwand-Foto aus IndexedDB (async; Platzhalter, bis der Blob per P2P da ist). */
function PinboardPhoto({ photoId }: { photoId: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => { getAttachment(photoId).then((blob) => { if (alive) setUrl(blob?.dataUrl ?? null); }); };
    load();
    window.addEventListener(ATTACHMENT_EVENT, load);
    return () => { alive = false; window.removeEventListener(ATTACHMENT_EVENT, load); };
  }, [photoId]);
  if (!url) {
    return (
      <div className="mt-1 h-20 rounded-lg bg-surface border border-line flex items-center justify-center text-[11px] text-fg-muted">
        {t("kreis.pinboardPhotoLoading")}
      </div>
    );
  }
  return <img src={url} alt={t("kreis.pinboardPhotoAlt")} className="mt-1 max-h-56 w-auto rounded-lg border border-line object-contain" />;
}

/** Der Pinnwand-Bereich einer Gruppe (angepinnte Infos/Links, 11.18). */
function GroupPinboardSection({ entries, myDeviceId, canAdd, onAdd, onRemove, onHide, groupName }: {
  entries: PinboardEntry[];
  myDeviceId: string;
  canAdd: boolean;
  onAdd: () => void;
  onRemove: (id: string) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  // 838b: Pinboard-Links respektieren den „Links erlauben"-Schalter.
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          <Pin size={13} aria-hidden="true" /> {t("kreis.areaPinboard")}
        </h4>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaPinboard"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>
      {entries.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.pinboardEmpty")}</p>
      ) : (
        <ul className="space-y-1.5">
          {entries.map((e) => (
            <li key={e.id} className="rounded-xl bg-surface-2 border border-line px-3 py-2">
              {e.text && <p className="text-sm text-fg whitespace-pre-wrap break-words">{e.text}</p>}
              {e.link && (
                // ContentLink entscheidet beides: klickbar (838b) und gegen die
                // lokalen Gefahren-Listen geprüft (866b).
                <ContentLink
                  href={e.link}
                  className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-accent break-all hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                  blockedClassName="mt-0.5 inline-flex items-center gap-1 text-xs text-fg-muted break-all"
                >
                  <LinkIcon size={12} aria-hidden="true" /> {e.link}
                </ContentLink>
              )}
              {e.photoId && <PinboardPhoto photoId={e.photoId} />}
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="text-[11px] text-fg-muted truncate">{resolveMemberName(e.authorDeviceId, myDeviceId)}</span>
                {e.authorDeviceId === myDeviceId && (
                  <button
                    type="button"
                    onClick={() => onRemove(e.id)}
                    aria-label={t("kreis.pinboardRemoveAria")}
                    className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                  >
                    {t("common.delete")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canAdd && <DashedAddButton onClick={onAdd} label={t("kreis.pinboardAdd")} />}
    </div>
  );
}

/** Compose-Sheet für einen Pinnwand-Eintrag (Text + Link; Foto folgt). */
function PinboardComposeSheet({ group, identity, memberDeviceIds, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  memberDeviceIds: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // Support #91: angefangener Pinnwand-Eintrag überlebt das Schließen des
  // Blattes und einen Neuaufbau der Oberfläche — je Kreis ein eigener Entwurf.
  const [text, setText, clearTextDraft] = useDraft(`kreis-pinboard:${group.id}`);
  const [link, setLink, clearLinkDraft] = useDraft(`kreis-pinboard-link:${group.id}`);
  const [photo, setPhoto] = useState<{ dataUrl: string; mime: string } | null>(null);
  const canSave = text.trim().length > 0 || link.trim().length > 0 || photo !== null;
  const save = async () => {
    if (!canSave) return;
    let photoId: string | undefined;
    let photoMime: string | undefined;
    if (photo) {
      photoId = newAttachmentId();
      photoMime = photo.mime;
      await putAttachment(photoId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id });
    }
    const entry = addOwnPinboardEntry(group.id, { text, link, photoId, photoMime }, { deviceId: identity.deviceId, name: ownDisplayName() });
    announcePinboardEntry(entry, memberDeviceIds);
    if (photoId && photo) announceAttachment(photoId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id }, memberDeviceIds);
    // Abgeschickt → Entwurf abschließen, und zwar VOR `onClose`: das Blatt geht
    // im selben Zug zu, ein State-Setzer danach liefe auf einer ausgehängten
    // Komponente ins Leere und der Text käme beim nächsten Öffnen wieder hoch.
    clearTextDraft();
    clearLinkDraft();
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.pinboardComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.pinboardComposeTitle")}</DialogTitle>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder={t("kreis.pinboardTextPlaceholder")}
          aria-label={t("kreis.pinboardTextPlaceholder")}
          className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          inputMode="url"
          maxLength={500}
          placeholder={t("kreis.pinboardLinkPlaceholder")}
          aria-label={t("kreis.pinboardLinkPlaceholder")}
          className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        {photo ? (
          <div className="flex items-center gap-2">
            <img src={photo.dataUrl} alt={t("kreis.pinboardPhotoAlt")} className="h-16 w-16 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => setPhoto(null)}
              className="min-h-[44px] px-2 text-xs font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.pinboardPhotoRemove")}
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-accent">
            <ImageIcon size={14} aria-hidden="true" /> {t("kreis.pinboardPhotoAdd")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label={t("kreis.pinboardPhotoAdd")}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                try {
                  const dataUrl = await compressPhotoToDataUrl(file);
                  setPhoto({ dataUrl, mime: "image/jpeg" });
                } catch { /* Foto-Fehler ignorieren */ }
              }}
            />
          </label>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={save} disabled={!canSave} className="flex-1">{t("kreis.pinboardAdd")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Eine „Wer bringt was"-Liste mit beanspruchbaren Posten (11.19). */
function BringListCard({ list, myDeviceId, myName, onAnnounce }: {
  list: BringList;
  myDeviceId: string;
  myName: string;
  onAnnounce: (l: BringList | null) => void;
}) {
  const { t } = useTranslation();
  const [newItem, setNewItem] = useState("");
  const isOwner = list.createdBy === myDeviceId;
  const claim = (itemId: string, on: boolean) =>
    onAnnounce(setBringClaim(list.id, itemId, on ? { deviceId: myDeviceId, name: myName } : null));
  const addItem = () => {
    if (!newItem.trim()) return;
    onAnnounce(addBringItem(list.id, newItem));
    setNewItem("");
  };
  return (
    <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-fg truncate">{list.title}</span>
        {isOwner && (
          <button
            type="button"
            onClick={() => onAnnounce(removeBringList(list.id))}
            aria-label={t("kreis.bringRemoveListAria", { title: list.title })}
            className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            {t("common.delete")}
          </button>
        )}
      </div>
      <ul className="mt-1 divide-y divide-line/60">
        {list.items.length === 0 && <li className="py-1 text-xs text-fg-muted">{t("kreis.bringNoItems")}</li>}
        {list.items.map((it) => {
          const mine = it.claimedByDeviceId === myDeviceId;
          const claimed = !!it.claimedByDeviceId;
          return (
            <li key={it.id} className="flex items-center gap-2 min-h-[44px]">
              <span className="flex-1 min-w-0 text-sm text-fg">
                <span className="truncate">{it.label}</span>
                {claimed && it.claimedByDeviceId && (
                  <span className="text-xs text-fg-muted"> · {resolveMemberName(it.claimedByDeviceId, myDeviceId)}</span>
                )}
              </span>
              {!claimed ? (
                <button
                  type="button"
                  onClick={() => claim(it.id, true)}
                  className="shrink-0 min-h-[44px] px-2.5 text-xs font-semibold text-accent hover:bg-accent-soft transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  {t("kreis.bringClaim")}
                </button>
              ) : mine ? (
                <button
                  type="button"
                  onClick={() => claim(it.id, false)}
                  className="shrink-0 min-h-[44px] px-2.5 text-xs font-medium text-fg-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  {t("kreis.bringRelease")}
                </button>
              ) : (
                <Check size={16} className="shrink-0 text-accent" aria-label={t("kreis.bringClaimedAria", { name: it.claimedByDeviceId ? resolveMemberName(it.claimedByDeviceId, myDeviceId) : "" })} />
              )}
              {isOwner && (
                <button
                  type="button"
                  onClick={() => onAnnounce(removeBringItem(list.id, it.id))}
                  aria-label={t("kreis.bringRemoveItemAria", { label: it.label })}
                  className="shrink-0 w-11 h-11 -my-2 flex items-center justify-center text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-1.5 flex gap-1.5">
        <input
          value={newItem}
          onChange={(e) => setNewItem(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") addItem(); }}
          maxLength={80}
          placeholder={t("kreis.bringItemPlaceholder")}
          aria-label={t("kreis.bringItemPlaceholder")}
          className="flex-1 min-h-[44px] px-2.5 text-sm bg-surface border border-line rounded-lg text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <button
          type="button"
          onClick={addItem}
          disabled={!newItem.trim()}
          aria-label={t("kreis.bringAddItemAria")}
          className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg bg-surface border border-line text-fg-muted hover:text-accent disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Der „Wer bringt was"-Bereich einer Gruppe (11.19). */
function GroupBringSection({ lists, myDeviceId, myName, canAdd, onCreate, onAnnounce, onHide, groupName }: {
  lists: BringList[];
  myDeviceId: string;
  myName: string;
  canAdd: boolean;
  onCreate: () => void;
  onAnnounce: (l: BringList | null) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          <Package size={13} aria-hidden="true" /> {t("kreis.areaBring")}
        </h4>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaBring"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>
      {lists.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.bringEmpty")}</p>
      ) : (
        <div className="space-y-2">
          {lists.map((l) => (
            <BringListCard key={l.id} list={l} myDeviceId={myDeviceId} myName={myName} onAnnounce={onAnnounce} />
          ))}
        </div>
      )}
      {canAdd && <DashedAddButton onClick={onCreate} label={t("kreis.bringAdd")} />}
    </div>
  );
}

/** Compose-Sheet für eine neue „Wer bringt was"-Liste (Titel + Posten). */
function BringComposeSheet({ group, identity, memberDeviceIds, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  memberDeviceIds: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [items, setItems] = useState<string[]>(["", "", ""]);
  const canSave = title.trim().length > 0;
  const setItem = (i: number, v: string) => setItems((prev) => prev.map((x, idx) => (idx === i ? v : x)));
  const save = () => {
    if (!canSave) return;
    const list = createBringList(group.id, title, items, { deviceId: identity.deviceId });
    announceBringList(list, memberDeviceIds);
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.bringComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.bringComposeTitle")}</DialogTitle>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={60}
          placeholder={t("kreis.bringTitlePlaceholder")}
          aria-label={t("kreis.bringTitlePlaceholder")}
          className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.bringItemsLabel")}</p>
          {items.map((it, i) => (
            <input
              key={i}
              value={it}
              onChange={(e) => setItem(i, e.target.value)}
              maxLength={80}
              placeholder={t("kreis.bringItemPlaceholder")}
              aria-label={t("kreis.bringItemPlaceholder")}
              className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          ))}
          <button
            type="button"
            onClick={() => setItems((p) => [...p, ""])}
            className="min-h-[44px] text-xs font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            + {t("kreis.bringMoreItems")}
          </button>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={save} disabled={!canSave} className="flex-1">{t("kreis.bringCreate")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Eine Abstimmungs-Karte (Baustein 0.1.23): Frage, Optionen mit Anteils-Balken. */
function PollCard({ poll, myDeviceId, myName, onAnnounce }: {
  poll: Poll;
  myDeviceId: string;
  myName: string;
  onAnnounce: (p: Poll | null) => void;
}) {
  const { t } = useTranslation();
  const [showVoters, setShowVoters] = useState(false);
  const isOwner = poll.createdBy === myDeviceId;
  const closed = isPollClosed(poll);
  const myChoice = myPollChoice(poll, myDeviceId);
  const voterTotal = pollVoterCount(poll);
  const vote = (optionId: string) => {
    if (closed) return;
    const has = myChoice.includes(optionId);
    const next = poll.multi
      ? (has ? myChoice.filter((id) => id !== optionId) : [...myChoice, optionId])
      : (has ? [] : [optionId]);
    onAnnounce(castVote(poll.id, next, { deviceId: myDeviceId, name: myName }));
  };
  return (
    <div className="rounded-xl bg-surface-2 border border-line px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-fg">{poll.question}</p>
        {isOwner && (
          <button
            type="button"
            onClick={() => onAnnounce(removePoll(poll.id))}
            aria-label={t("kreis.pollRemoveAria", { question: poll.question })}
            className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            {t("common.delete")}
          </button>
        )}
      </div>
      {poll.deadline && (
        <p className="mt-0.5 text-[11px] text-fg-muted">
          {closed ? t("kreis.pollClosedNote") : t("kreis.pollDeadlineNote", { date: new Date(poll.deadline).toLocaleDateString() })}
        </p>
      )}
      <div className="mt-2 space-y-1.5">
        {poll.options.map((o) => {
          const count = optionVoteCount(poll, o.id);
          const mine = myChoice.includes(o.id);
          const share = voterTotal > 0 ? Math.round((count / voterTotal) * 100) : 0;
          const inner = (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm text-fg min-w-0">
                  {mine && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                  <span className="truncate">{o.label}</span>
                </span>
                <span className="shrink-0 text-xs text-fg-muted">{count}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-surface overflow-hidden" aria-hidden="true">
                <div className="h-full bg-accent rounded-full transition-[width]" style={{ width: `${share}%` }} />
              </div>
            </>
          );
          if (closed) return <div key={o.id} className="px-2.5 py-1.5 rounded-lg border border-line">{inner}</div>;
          return (
            <button
              key={o.id}
              type="button"
              role={poll.multi ? "checkbox" : "radio"}
              aria-checked={mine}
              onClick={() => vote(o.id)}
              className={`w-full text-start px-2.5 py-1.5 rounded-lg border transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${mine ? "border-accent bg-accent-soft" : "border-line hover:bg-surface"}`}
            >
              {inner}
            </button>
          );
        })}
      </div>
      {voterTotal > 0 && (
        <button
          type="button"
          onClick={() => setShowVoters((v) => !v)}
          aria-expanded={showVoters}
          className="mt-1.5 min-h-[44px] text-[11px] font-medium text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
        >
          {t("kreis.pollVoterCount", { count: voterTotal })}
        </button>
      )}
      {showVoters && (
        <ul className="mt-1 space-y-1">
          {poll.options.map((o) => {
            const names = optionVoterNames(poll, o.id);
            if (names.length === 0) return null;
            return (
              <li key={o.id} className="text-[11px] text-fg-muted">
                <span className="font-semibold text-fg">{o.label}:</span> {names.join(", ")}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Der Abstimmungs-Bereich einer Gruppe (11.21). */
function GroupPollSection({ polls, myDeviceId, myName, canAdd, onCreate, onAnnounce, onHide, groupName }: {
  polls: Poll[];
  myDeviceId: string;
  myName: string;
  canAdd: boolean;
  onCreate: () => void;
  onAnnounce: (p: Poll | null) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          <BarChart3 size={13} aria-hidden="true" /> {t("kreis.areaPolls")}
        </h4>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaPolls"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>
      {polls.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.pollEmpty")}</p>
      ) : (
        <div className="space-y-2">
          {polls.map((p) => (
            <PollCard key={p.id} poll={p} myDeviceId={myDeviceId} myName={myName} onAnnounce={onAnnounce} />
          ))}
        </div>
      )}
      {canAdd && <DashedAddButton onClick={onCreate} label={t("kreis.pollAdd")} />}
    </div>
  );
}

/** Compose-Sheet für eine neue Abstimmung (Frage, Optionen, Einzel-/Mehrfachwahl, Frist). */
function PollComposeSheet({ group, identity, memberDeviceIds, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  memberDeviceIds: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [multi, setMulti] = useState(false);
  const [deadline, setDeadline] = useState("");
  const validOptions = options.map((o) => o.trim()).filter(Boolean);
  const canSave = question.trim().length > 0 && validOptions.length >= 2;
  const setOption = (i: number, v: string) => setOptions((prev) => prev.map((x, idx) => (idx === i ? v : x)));
  const save = () => {
    if (!canSave) return;
    const poll = createPoll(
      group.id,
      { question, options, multi, deadline: deadline ? `${deadline}T23:59` : undefined },
      { deviceId: identity.deviceId },
    );
    announcePoll(poll, memberDeviceIds);
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.pollComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.pollComposeTitle")}</DialogTitle>
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={140}
          placeholder={t("kreis.pollQuestionPlaceholder")}
          aria-label={t("kreis.pollQuestionPlaceholder")}
          className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.pollOptionsLabel")}</p>
          {options.map((o, i) => (
            <input
              key={i}
              value={o}
              onChange={(e) => setOption(i, e.target.value)}
              maxLength={80}
              placeholder={t("kreis.pollOptionPlaceholder")}
              aria-label={t("kreis.pollOptionPlaceholder")}
              className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          ))}
          <button
            type="button"
            onClick={() => setOptions((p) => [...p, ""])}
            className="min-h-[44px] text-xs font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            + {t("kreis.pollMoreOptions")}
          </button>
        </div>
        <SettingRow title={t("kreis.pollMultiLabel")} description={t("kreis.pollMultiDesc")} checked={multi} onChange={setMulti} />
        <div className="space-y-1">
          <label htmlFor="poll-deadline" className="text-xs font-semibold text-fg-muted">{t("kreis.pollDeadlineLabel")}</label>
          <input
            id="poll-deadline"
            type="date"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={save} disabled={!canSave} className="flex-1">{t("kreis.pollCreate")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Beleg-Anzeige einer Ausgabe (11.22) — kleines Symbol, Antippen zeigt groß. */
function CostReceipt({ receiptId }: { receiptId: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => { getAttachment(receiptId).then((blob) => { if (alive) setUrl(blob?.dataUrl ?? null); }); };
    load();
    window.addEventListener(ATTACHMENT_EVENT, load);
    return () => { alive = false; window.removeEventListener(ATTACHMENT_EVENT, load); };
  }, [receiptId]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t("kreis.costReceiptView")}
        aria-expanded={open}
        className="shrink-0 w-11 h-11 -my-1.5 flex items-center justify-center rounded-lg text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {url ? <img src={url} alt="" className="h-7 w-7 rounded object-cover border border-line" /> : <ImageIcon size={16} aria-hidden="true" />}
      </button>
      {open && url && (
        <img src={url} alt={t("kreis.costReceiptAlt")} className="mt-1 basis-full max-h-56 w-auto rounded-lg border border-line object-contain" />
      )}
    </>
  );
}

/** Der Kosten-teilen-Bereich einer Gruppe (11.22, Baustein 0.1.24). */
function GroupCostSection({ groupId, myDeviceId, canAdd, onCreate, onAnnounce, onHide, groupName }: {
  groupId: string;
  myDeviceId: string;
  myName: string;
  canAdd: boolean;
  onCreate: () => void;
  onAnnounce: (kind: "expense" | "settlement", item: Expense | import("@/app/lib/cost-split").Settlement | null) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  const expenses = loadExpenses(groupId);
  const debts = computeDebts(groupId);
  const claimed = claimedSettlements(groupId);
  const claim = (from: { deviceId: string; name: string }, to: { deviceId: string; name: string }, amount: number) =>
    onAnnounce("settlement", claimSettlement(groupId, from, to, amount, { deviceId: myDeviceId }));
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          <ShoppingCart size={13} aria-hidden="true" /> {t("kreis.areaCosts")}
        </h4>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaCosts"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>

      {expenses.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.costEmpty")}</p>
      ) : (
        <ul className="space-y-1">
          {expenses.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg bg-surface-2 border border-line px-2.5 py-1.5">
              {e.receiptId && <CostReceipt receiptId={e.receiptId} />}
              <span className="flex-1 min-w-0 text-sm text-fg">
                <span className="truncate">{e.note}</span>
                <span className="text-xs text-fg-muted"> · {resolveMemberName(e.payerDeviceId, myDeviceId)}</span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-fg tabular-nums">{formatCents(e.amountCents)}</span>
              {e.createdBy === myDeviceId && (
                <button
                  type="button"
                  onClick={() => onAnnounce("expense", removeExpense(e.id))}
                  aria-label={t("kreis.costRemoveAria", { note: e.note })}
                  className="shrink-0 w-11 h-11 -my-1.5 flex items-center justify-center text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {debts.length > 0 && (
        <div className="pt-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">{t("kreis.costDebtsTitle")}</p>
          <div className="divide-y divide-line/60">
            {debts.map((d) => {
              const fromName = resolveMemberName(d.fromDeviceId, myDeviceId);
              const toName = resolveMemberName(d.toDeviceId, myDeviceId);
              const title = `${fromName} → ${toName}: ${formatCents(d.amountCents)}`;
              const pending = claimed.find((s) => s.fromDeviceId === d.fromDeviceId && s.toDeviceId === d.toDeviceId);
              if (d.fromDeviceId === myDeviceId) {
                if (pending) {
                  return (
                    <ActionRow key={`${d.fromDeviceId}-${d.toDeviceId}`} className="!px-0 !py-2" title={title}
                      subtitle={t("kreis.costWaitConfirm")} actionLabel={t("common.undo")}
                      actionAriaLabel={t("kreis.costUndoAria", { name: toName })}
                      onAction={() => onAnnounce("settlement", removeSettlement(pending.id))} />
                  );
                }
                return (
                  <ActionRow key={`${d.fromDeviceId}-${d.toDeviceId}`} className="!px-0 !py-2" title={title}
                    actionLabel={t("kreis.costMarkPaid")} actionVariant="primary"
                    actionAriaLabel={t("kreis.costMarkPaidAria", { name: toName })}
                    onAction={() => claim({ deviceId: myDeviceId, name: fromName }, { deviceId: d.toDeviceId, name: toName }, d.amountCents)} />
                );
              }
              if (d.toDeviceId === myDeviceId && pending) {
                return (
                  <ActionRow key={`${d.fromDeviceId}-${d.toDeviceId}`} className="!px-0 !py-2" iconTone="accent" title={title}
                    subtitle={t("kreis.costMarkedPaid", { name: fromName })} actionLabel={t("kreis.costConfirmPaid")} actionVariant="primary"
                    actionAriaLabel={t("kreis.costConfirmPaidAria", { name: fromName })}
                    onAction={() => onAnnounce("settlement", confirmSettlement(pending.id))} />
                );
              }
              return (
                <div key={`${d.fromDeviceId}-${d.toDeviceId}`} className="py-2 text-sm text-fg">{title}</div>
              );
            })}
          </div>
        </div>
      )}

      {canAdd && <DashedAddButton onClick={onCreate} label={t("kreis.costAdd")} />}
    </div>
  );
}

/**
 * „Mitglied zuweisen" (609dv): beim Anlegen eines Termins/einer Aufgabe/Liste in
 * einer Gruppe wählt der Nutzer die Empfänger. Default = ALLE vorausgewählt (=
 * bisheriges Verhalten, reibungsloses Anlegen), abwählbar auf einzelne Mitglieder
 * („nur für Kai"). Kanonische Ankreuz-Bausteine. Der Aufrufer expandiert die
 * gewählten Mitglieder-Ids zu Geräten. Bei jedem Öffnen frisch (Remount per key).
 */
function AssignMembersSheet({ target, members, onClose, onConfirm }: {
  target: { chat: PersistedChat; kind: "event" | "task" | "list" } | null;
  members: AvatarPerson[];
  onClose: () => void;
  onConfirm: (memberIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(members.map((m) => m.id)));
  if (!target) return null;
  const kindLabel = t(`kreis.assignKind_${target.kind}`);
  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.assignTitle", { kind: kindLabel }) as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.assignTitle", { kind: kindLabel })}</DialogTitle>
        <p className="text-xs text-fg-muted">{t("kreis.assignHint")}</p>
        {members.length === 0 ? (
          <p className="text-xs text-fg-muted">{t("kreis.assignNoMembers")}</p>
        ) : (
          <ul className="space-y-1">
            {members.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={selected.has(m.id)}
                  onClick={() => toggle(m.id)}
                  className={`w-full flex items-center gap-2 min-h-[44px] px-2.5 rounded-lg border text-start text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected.has(m.id) ? "border-accent bg-accent-soft text-fg" : "border-line text-fg-muted hover:bg-surface"}`}
                >
                  {selected.has(m.id) && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                  <span className="truncate">{m.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Button onClick={() => onConfirm(Array.from(selected))} disabled={selected.size === 0} className="w-full">
          {t("kreis.assignConfirm")}
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Budget-Bereich (11.23) — der persönliche Frei-Betrag je Mitglied. Komponiert aus
 * denselben Bausteinen wie die Kosten-Karte (0.1.24): Kopfzeile mit Ausblenden,
 * Zeilen-Liste, `formatCents` rechts. Oben das EIGENE Budget (nur ich darf es
 * einstellen und bebuchen), darunter die Übersicht der anderen Mitglieder.
 */
function GroupBudgetSection({ groupId, myDeviceId, onConfigure, onSpend, onOpenLedger, onRemove, onHide, groupName }: {
  groupId: string;
  myDeviceId: string;
  onConfigure: () => void;
  onSpend: () => void;
  onOpenLedger: () => void;
  onRemove: (entry: BudgetEntry) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  const mine = getBudgetConfig(groupId, myDeviceId);
  // Auch PAUSIERTE Mitglieder zeigen (mit „· pausiert" in der Zeile) — sonst
  // verschwindet ein Mitglied kommentarlos aus der Übersicht.
  const others = listBudgetConfigs(groupId).filter((c) => c.memberDeviceId !== myDeviceId);
  const balance = mine ? budgetBalanceCents(groupId, myDeviceId) : 0;
  const ledger = mine ? loadBudgetLedger(groupId, myDeviceId) : [];
  const recent = ledger.slice(0, 2);
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          <Wallet size={13} aria-hidden="true" /> {t("kreis.areaBudget")}
        </h4>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaBudget"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>

      {!mine ? (
        <>
          <p className="text-xs text-fg-muted">{t("kreis.budgetEmpty")}</p>
          <DashedAddButton onClick={onConfigure} label={t("kreis.budgetSetUp")} />
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 border border-line px-2.5 py-2">
            <span className="min-w-0 text-xs text-fg-muted">
              {t("kreis.budgetFreeLeft")}
              <span className="block truncate">{budgetRhythmLine(t, mine)}</span>
            </span>
            <span className={`shrink-0 text-base font-bold tabular-nums ${balance < 0 ? "text-danger" : "text-fg"}`}>
              {formatCents(balance)}
            </span>
          </div>

          {recent.length > 0 && (
            <ul className="space-y-1">
              {recent.map((e) => (
                <li key={e.id} className="flex items-center gap-2 px-2.5 text-xs">
                  <span className="flex-1 min-w-0 truncate text-fg-muted">
                    {e.kind === "credit" ? t("kreis.budgetCredit") : (e.note || t("kreis.budgetExpense"))}
                  </span>
                  <span className={`shrink-0 tabular-nums ${e.kind === "credit" ? "text-icon-green" : "text-fg-muted"}`}>
                    {e.kind === "credit" ? "+" : "−"}{formatCents(e.amountCents)}
                  </span>
                  {e.kind === "expense" && (
                    <button
                      type="button"
                      onClick={() => onRemove(e)}
                      aria-label={t("kreis.budgetRemoveAria", { note: e.note || t("kreis.budgetExpense") })}
                      className="shrink-0 w-11 h-11 -my-3 flex items-center justify-center rounded-lg text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {ledger.length > recent.length && (
            <button
              type="button"
              onClick={onOpenLedger}
              className="w-full min-h-[44px] px-2.5 text-xs font-medium text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.budgetLedgerAll", { count: ledger.length })}
            </button>
          )}

          <DashedAddButton onClick={onSpend} label={t("kreis.budgetAddExpense")} />
          <button
            type="button"
            onClick={onConfigure}
            className="w-full min-h-[44px] px-3 rounded-lg border border-line text-sm text-fg-muted hover:text-accent hover:border-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {t("kreis.budgetChangeAria")}
          </button>
        </>
      )}

      {others.length > 0 && (
        <ul className="space-y-1 pt-1 border-t border-line">
          {others.map((c) => (
            <li key={c.memberDeviceId} className="flex items-center gap-2 px-2.5 pt-1.5 text-xs">
              <span className="flex-1 min-w-0 truncate text-fg-muted">
                {resolveMemberName(c.memberDeviceId, myDeviceId)}
                {!c.active && ` · ${t("kreis.pocketPaused")}`}
              </span>
              <span className="shrink-0 tabular-nums text-fg-muted">
                {formatCents(budgetBalanceCents(groupId, c.memberDeviceId))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Eigenen Frei-Betrag einstellen (11.23). Nur fürs EIGENE Budget — der Sheet wird
 * nie für ein fremdes Mitglied geöffnet. Zäsur-Hinweis wie beim Taschengeld: ein
 * geänderter Betrag gilt ab heute, nicht rückwirkend.
 */
function BudgetConfigSheet({ target, myDeviceId, onClose, onSaved }: {
  target: { groupId: string; groupName: string } | null;
  myDeviceId: string;
  onClose: () => void;
  onSaved: (config: BudgetConfig) => void;
}) {
  const { t } = useTranslation();
  const existing = target ? getBudgetConfig(target.groupId, myDeviceId) : null;
  const [amount, setAmount] = useState("");
  const [rhythm, setRhythm] = useState<BudgetRhythm>("monthly");
  const [weekday, setWeekday] = useState("1");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [active, setActive] = useState(true);
  useEffect(() => {
    if (!target) return;
    const cfg = getBudgetConfig(target.groupId, myDeviceId);
    setAmount(cfg ? (cfg.amountCents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 }) : "");
    setRhythm(cfg?.rhythm ?? "monthly");
    setWeekday(String(cfg?.weekday ?? 1));
    setDayOfMonth(String(cfg?.dayOfMonth ?? 1));
    setActive(cfg?.active ?? true);
  }, [target, myDeviceId]);
  const parsedCents = Math.round(parseFloat(amount.replace(",", ".")) * 100);
  const valid = Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000;
  const save = () => {
    if (!target || !valid) return;
    const config = setBudgetConfig({
      groupId: target.groupId,
      memberDeviceId: myDeviceId,
      amountCents: parsedCents,
      rhythm,
      weekday: Number(weekday),
      dayOfMonth: Number(dayOfMonth),
      active,
    });
    if (config) {
      ensureBudgetCredits(target.groupId, myDeviceId);
      onSaved(config);
    }
    onClose();
  };
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="md">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.budgetSheetTitle", { name: target.groupName })}
          </DialogTitle>
          <NoticeBox tone="info">{t("kreis.budgetNoRealMoney")}</NoticeBox>
          <div>
            <label htmlFor="budget-amount" className="block text-xs font-semibold text-fg-muted mb-1">
              {t("kreis.budgetAmountLabel")}
            </label>
            <input
              id="budget-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="200,00"
              className="w-full px-3 py-2.5 min-h-[44px] text-base bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg"
            />
          </div>
          <RadioCardGroup<string>
            options={[
              { value: "monthly", label: t("kreis.pocketRhythmMonthly") },
              { value: "weekly", label: t("kreis.pocketRhythmWeekly") },
            ]}
            value={rhythm}
            onChange={(v) => setRhythm(v as BudgetRhythm)}
            ariaLabel={t("kreis.pocketRhythmAria")}
          />
          {rhythm === "weekly" ? (
            <ChoicePills
              options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: t(`kreis.weekdayShort${d}`) }))}
              value={weekday}
              onChange={setWeekday}
              ariaLabel={t("kreis.pocketWeekdayAria")}
            />
          ) : (
            <ChoicePills
              options={["1", "15", "28"].map((d) => ({ value: d, label: `${d}.` }))}
              value={dayOfMonth}
              onChange={setDayOfMonth}
              ariaLabel={t("kreis.pocketDayAria")}
            />
          )}
          {existing && (
            <label className="flex items-center justify-between gap-3 min-h-[44px]">
              <span className="text-sm text-fg">{t("kreis.budgetActiveLabel")}</span>
              <Toggle checked={active} onChange={setActive} aria-label={t("kreis.budgetActiveLabel")} />
            </label>
          )}
          <NoticeBox tone="accent">{t("kreis.pocketFromToday")}</NoticeBox>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!valid} onClick={save}>{t("common.save")}</Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Eigene persönliche Ausgabe gegen den eigenen Frei-Betrag (11.23). */
function BudgetSpendSheet({ target, myDeviceId, onClose, onSaved }: {
  target: { groupId: string; groupName: string } | null;
  myDeviceId: string;
  onClose: () => void;
  onSaved: (entry: BudgetEntry) => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => { setAmount(""); setNote(""); }, [target]);
  const parsedCents = Math.round(parseFloat(amount.replace(",", ".")) * 100);
  const valid = Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000;
  const save = () => {
    if (!target || !valid) return;
    const entry = addBudgetExpense({ groupId: target.groupId, memberDeviceId: myDeviceId, amountCents: parsedCents, note });
    if (entry) onSaved(entry);
    onClose();
  };
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="sm">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">{t("kreis.budgetSpendTitle")}</DialogTitle>
          <div>
            <label htmlFor="budget-spend-amount" className="block text-xs font-semibold text-fg-muted mb-1">
              {t("kreis.budgetAmountLabel")}
            </label>
            <input
              id="budget-spend-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="12,50"
              className="w-full px-3 py-2.5 min-h-[44px] text-base bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg"
            />
          </div>
          <div>
            <label htmlFor="budget-spend-note" className="block text-xs font-semibold text-fg-muted mb-1">
              {t("kreis.budgetNoteLabel")}
            </label>
            <input
              id="budget-spend-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("kreis.budgetNotePlaceholder")}
              className="w-full px-3 py-2.5 min-h-[44px] text-base bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg"
            />
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!valid} onClick={save}>{t("common.save")}</Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Voll-Verlauf des eigenen Frei-Betrags (11.23, read-only) — Vorbild `PocketMoneyLedgerSheet`. */
function BudgetLedgerSheet({ target, myDeviceId, onClose }: {
  target: { groupId: string; groupName: string } | null;
  myDeviceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ledger = target ? loadBudgetLedger(target.groupId, myDeviceId) : [];
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="lg" className="max-h-[80vh] overflow-y-auto">
      {target && (
        <div className="space-y-3">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.budgetLedgerTitle", { name: target.groupName })}
          </DialogTitle>
          <p className="text-sm font-bold text-fg">{formatCents(budgetBalanceCents(target.groupId, myDeviceId))}</p>
          {ledger.length === 0 ? (
            <p className="text-xs text-fg-muted">{t("kreis.budgetLedgerEmpty")}</p>
          ) : (
            <div className="divide-y divide-line">
              {ledger.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="text-fg-muted truncate">
                    {new Date(e.date + "T00:00:00").toLocaleDateString("de-DE")}
                    {" · "}
                    {e.kind === "credit" ? t("kreis.budgetCredit") : e.note ?? t("kreis.budgetExpense")}
                  </span>
                  <span className={`font-semibold ${e.kind === "credit" ? "text-icon-green" : "text-fg"}`}>
                    {e.kind === "credit" ? "+" : "−"}{formatCents(e.amountCents)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Compose-Sheet für eine neue Ausgabe (Betrag, Zahler, Teilnehmer, Aufteilung, Beleg). */
function ExpenseComposeSheet({ group, identity, members, memberDeviceIds, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  members: AvatarPerson[];
  memberDeviceIds: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const allMembers: AvatarPerson[] = [{ id: identity.deviceId, name: ownDisplayName() }, ...members];
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [payerId, setPayerId] = useState(identity.deviceId);
  const [participants, setParticipants] = useState<Set<string>>(() => new Set(allMembers.map((m) => m.id)));
  const [splitMode, setSplitMode] = useState<"equal" | "shares">("equal");
  const [shares, setShares] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<{ dataUrl: string; mime: string } | null>(null);
  const amountCents = Math.round((parseFloat(amount.replace(",", ".")) || 0) * 100);
  const canSave = amountCents > 0 && participants.size >= 1;
  const toggleParticipant = (id: string) =>
    setParticipants((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    if (!canSave) return;
    let receiptId: string | undefined;
    let receiptMime: string | undefined;
    if (photo) {
      receiptId = newAttachmentId();
      receiptMime = photo.mime;
      await putAttachment(receiptId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id });
    }
    const chosen: CostParticipant[] = allMembers
      .filter((m) => participants.has(m.id))
      .map((m) => ({ deviceId: m.id, name: m.name, shares: splitMode === "shares" ? Math.max(1, parseInt(shares[m.id] ?? "1", 10) || 1) : undefined }));
    const payer = allMembers.find((m) => m.id === payerId) ?? allMembers[0];
    const expense = createExpense(group.id, {
      note, amountCents, payerDeviceId: payer.id, payerName: payer.name,
      participants: chosen, splitMode, receiptId, receiptMime,
    }, { deviceId: identity.deviceId });
    announceCostItem("expense", expense, memberDeviceIds);
    if (receiptId && photo) announceAttachment(receiptId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id }, memberDeviceIds);
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.costComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.costComposeTitle")}</DialogTitle>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={80}
          placeholder={t("kreis.costNotePlaceholder")}
          aria-label={t("kreis.costNotePlaceholder")}
          className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <div className="space-y-1">
          <label htmlFor="exp-amount" className="text-xs font-semibold text-fg-muted">{t("kreis.costAmountLabel")}</label>
          <input
            id="exp-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="0,00"
            className="w-full px-3 py-2 text-sm bg-surface-2 border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </div>
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.costPayerLabel")}</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("kreis.costPayerLabel")}>
            {allMembers.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={payerId === m.id}
                onClick={() => setPayerId(m.id)}
                className={`min-h-[44px] px-3 rounded-xl border text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${payerId === m.id ? "border-accent bg-accent-soft text-fg" : "border-line text-fg-muted hover:bg-surface"}`}
              >
                {m.id === identity.deviceId ? t("kreis.costPayerMe") : m.name}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.costParticipantsLabel")}</p>
          <ul className="space-y-1">
            {allMembers.map((m) => (
              <li key={m.id} className="flex items-center gap-2">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={participants.has(m.id)}
                  onClick={() => toggleParticipant(m.id)}
                  className={`flex-1 flex items-center gap-2 min-h-[44px] px-2.5 rounded-lg border text-start text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${participants.has(m.id) ? "border-accent bg-accent-soft text-fg" : "border-line text-fg-muted hover:bg-surface"}`}
                >
                  {participants.has(m.id) && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                  <span className="truncate">{m.id === identity.deviceId ? t("kreis.costPayerMe") : m.name}</span>
                </button>
                {splitMode === "shares" && participants.has(m.id) && (
                  <input
                    value={shares[m.id] ?? "1"}
                    onChange={(e) => setShares((p) => ({ ...p, [m.id]: e.target.value }))}
                    inputMode="numeric"
                    aria-label={t("kreis.costSharesAria", { name: m.id === identity.deviceId ? t("kreis.costPayerMe") : m.name })}
                    className="w-14 min-h-[44px] px-2 text-sm text-center bg-surface-2 border border-line rounded-lg text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.costSplitLabel")}</p>
          <ChoicePills
            options={[{ value: "equal", label: t("kreis.costSplitEqual") }, { value: "shares", label: t("kreis.costSplitShares") }]}
            value={splitMode}
            onChange={(v) => setSplitMode(v as "equal" | "shares")}
            ariaLabel={t("kreis.costSplitLabel")}
          />
        </div>
        {photo ? (
          <div className="flex items-center gap-2">
            <img src={photo.dataUrl} alt={t("kreis.costReceiptAlt")} className="h-16 w-16 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => setPhoto(null)}
              className="min-h-[44px] px-2 text-xs font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.costReceiptRemove")}
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-accent">
            <ImageIcon size={14} aria-hidden="true" /> {t("kreis.costReceiptAdd")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label={t("kreis.costReceiptAdd")}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (file) { const dataUrl = await compressPhotoToDataUrl(file); setPhoto({ dataUrl, mime: "image/jpeg" }); }
              }}
            />
          </label>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={save} disabled={!canSave} className="flex-1">{t("kreis.costCreate")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Bereichs-Verwaltung einer Gruppe (aus „Bereiche verwalten"): je Bereich
 * ein-/ausschalten (geteilt) + einen von MIR ausgeblendeten Bereich wieder
 * einblenden (persönlich). Nur die schon gebauten Bereiche erscheinen hier;
 * die neuen (Kosten/…) reihen sich ein, sobald sie gebaut sind.
 */
function GroupAreaManagerSheet({ group, identity, memberDeviceIds, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  /** Alle Mitglieder-Geräte (für den geteilten Fanout; eigenes Gerät wird übersprungen). */
  memberDeviceIds: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [rev, setRev] = useState(0);
  void rev;
  const enabled = new Set(enabledGroupAreas(group.id));
  const hidden = new Set(hiddenGroupAreas(group.id));
  const areas: { key: GroupAreaKey; label: string; desc: string }[] = [
    { key: "events", label: t("kreis.areaEvents"), desc: t("kreis.areaEventsDesc") },
    { key: "tasks", label: t("kreis.areaTasks"), desc: t("kreis.areaTasksDesc") },
    { key: "lists", label: t("kreis.areaLists"), desc: t("kreis.areaListsDesc") },
    { key: "moments", label: t("kreis.areaMoments"), desc: t("kreis.areaMomentsDesc") },
    { key: "pinboard", label: t("kreis.areaPinboard"), desc: t("kreis.areaPinboardDesc") },
    { key: "costs", label: t("kreis.areaCosts"), desc: t("kreis.areaCostsDesc") },
    { key: "budget", label: t("kreis.areaBudget"), desc: t("kreis.areaBudgetDesc") },
    { key: "polls", label: t("kreis.areaPolls"), desc: t("kreis.areaPollsDesc") },
    { key: "bring", label: t("kreis.areaBring"), desc: t("kreis.areaBringDesc") },
  ];
  const toggle = (area: GroupAreaKey, on: boolean) => {
    const config = setGroupAreaEnabled(group.id, area, on, identity.deviceId);
    // Einschalten hebt ein persönliches Ausblenden auf — „an" heißt sichtbar.
    if (on) setGroupAreaHidden(group.id, area, false);
    // Geteilte Eigenschaft → an die Mitglieder fächern (kein Server).
    announceGroupAreaConfig(config, memberDeviceIds);
    setRev((n) => n + 1);
  };
  const unhide = (area: GroupAreaKey) => { setGroupAreaHidden(group.id, area, false); setRev((n) => n + 1); };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.areaManageTitle") as string}>
      <div className="p-4 space-y-3">
        {/* Schließen liegt im Kopf (0.1.8) — die Schalter greifen sofort, es gibt
            keine Fuß-Aktion und darum auch keinen Fuß-Knopf. */}
        <div className="flex items-start gap-2">
          <DialogTitle className="flex-1 text-base font-bold text-fg">{t("kreis.areaManageTitle")}</DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="shrink-0 min-h-[44px] min-w-[44px] -me-2 -mt-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <p className="text-xs text-fg-muted">{t("kreis.areaManageHint")}</p>
        <div className="space-y-2">
          {areas.map((a) => (
            <div key={a.key} className="rounded-xl bg-surface-2 border border-line px-3 py-1">
              <SettingRow title={a.label} description={a.desc} checked={enabled.has(a.key)} onChange={(on) => toggle(a.key, on)} />
              {hidden.has(a.key) && (
                <button
                  type="button"
                  onClick={() => unhide(a.key)}
                  className="mb-2 min-h-[44px] flex items-center gap-1.5 text-xs font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  {t("kreis.areaUnhide")}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Verknüpftes Kind (echt): Name; Direkt-Chat (normaler 1:1-Chat) + Verwalten. */
function RealChildCard({ child, onManage, money, reward }: { child: CachedLinkedChild; onManage: () => void; money?: ReactNode; reward?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
      <div className="flex items-center gap-3 px-3 py-3">
        <InitialBubble name={child.displayName} tone={toneForId(child.childId)} />
        <div className="flex-1 min-w-0">
          <span className="block text-sm font-bold text-fg truncate">{child.displayName}</span>
        </div>
        {/* Nur noch „Verwalten" — der eigene Direkt-Chat je Kind fiel weg (757e):
            Chat/Momente/gemeinsame Runde laufen jetzt über die Familien-Gruppe. */}
        <button
          type="button"
          onClick={onManage}
          aria-label={t("kreis.childManageAria", { name: child.displayName })}
          className="shrink-0 flex items-center gap-1.5 rounded-full border border-line px-3 py-2 min-h-[44px] text-xs font-medium text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Settings2 size={16} aria-hidden="true" /> {t("kreis.childManage")}
        </button>
      </div>
      {money}
      {reward}
    </div>
  );
}

/**
 * Familien-Belohnung (11.24) — die gemeinsame Punkte-Tabelle eines Kindes:
 * Punkte + Serie + jüngste bestätigte Aufgaben. Read-only, gleicher Stand beim
 * Verwalter wie beim Kind (der Ledger reist P2P). Erscheint erst, wenn der erste
 * Punkt gefallen ist. Der Verwalter prägt die Punkte selbst (beim Bestätigen) —
 * daher kein „beruht auf Angaben"-Hinweis nötig.
 */
function FamilyRewardBlock({ childId, childName }: { childId: string; childName: string }) {
  const { t, i18n } = useTranslation();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const refresh = () => setTick((n) => n + 1);
    window.addEventListener(FAMILY_REWARD_EVENT, refresh);
    return () => window.removeEventListener(FAMILY_REWARD_EVENT, refresh);
  }, []);
  const bal = useMemo(() => familyRewardBalance(childId, familyRewardToday()), [childId, tick]);
  if (bal.count === 0) return null;
  const dayLabel = (day: string): string => {
    const d = new Date(`${day}T12:00:00`);
    if (Number.isNaN(d.getTime())) return day;
    return d.toLocaleDateString(i18n.language, { day: "numeric", month: "short" });
  };
  return (
    <div className="border-t border-line px-3 py-3 space-y-2">
      <div className="flex items-center gap-2">
        <Award size={16} className="text-warning shrink-0" aria-hidden="true" />
        <span className="text-xs font-semibold text-fg">{t("kreis.rewardHeading")}</span>
        <span className="ms-auto text-sm font-bold text-warning">{t("reward.points", { count: bal.points })}</span>
      </div>
      {bal.streak > 0 && (
        <p className="text-xs text-warning">{t("reward.streak", { count: bal.streak })}</p>
      )}
      <ul className="space-y-1" aria-label={t("kreis.rewardTableAria", { name: childName })}>
        {bal.awards.slice(0, 5).map((a) => (
          <li key={a.id} className="flex items-center gap-2 text-xs">
            <span className="flex-1 min-w-0 truncate text-fg">{a.taskTitle || t("kreis.rewardTaskFallback")}</span>
            <span className="shrink-0 text-warning font-medium">+{a.points}</span>
            <span className="shrink-0 text-fg-muted tabular-nums">{dayLabel(a.day)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Verwalter-Zeile in der Kind-Sicht (Name über den kanonischen Resolver). */
function GuardianRow({ deviceId, onOpen }: { deviceId: string; onOpen?: () => void }) {
  const { t } = useTranslation();
  const name = resolveSenderDisplayName(deviceId);
  const inner = (
    <>
      <InitialBubble name={name} tone={toneForId(deviceId)} />
      <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate text-left">{name}</span>
      {onOpen && <MessageCircle size={16} className="text-fg-muted shrink-0" aria-hidden="true" />}
    </>
  );
  if (!onOpen) return <div className="flex items-center gap-3 py-2 min-h-[44px]">{inner}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.childDirectChatAria", { name })}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] rounded-xl hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {inner}
    </button>
  );
}



/** Avatar einer echten Person: Profilbild, sonst Initialen-Blase mit festem Palette-Ton. */
interface AvatarPerson { id: string; name: string; avatar?: string }

function PersonAvatar({ entry, size = "md", ring = false }: { entry: AvatarPerson; size?: "sm" | "md"; ring?: boolean }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-sm";
  const ringCls = ring ? " ring-2 ring-surface" : "";
  if (entry.avatar) {
    return (
      <img
        src={entry.avatar}
        alt=""
        aria-hidden="true"
        className={`${cls}${ringCls} rounded-full object-cover shrink-0`}
      />
    );
  }
  return (
    <span aria-hidden="true" className={`${cls}${ringCls} rounded-full flex items-center justify-center font-bold shrink-0 ${toneForId(entry.id)}`}>
      {entry.name.charAt(0).toUpperCase()}
    </span>
  );
}


/** Initialen-Blase für einen Namen (Avatar-Fallback). */
function InitialBubble({ name, tone, size = "md" }: { name: string; tone: string; size?: "sm" | "md" }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-sm";
  return (
    <span aria-hidden="true" className={`${cls} rounded-full flex items-center justify-center font-bold shrink-0 ${tone}`}>
      {name.charAt(0)}
    </span>
  );
}

/** Reiche Gruppen-Karte: zuklappbar; oben Chat/Anruf/Video, darunter die
 *  gemeinsamen Termine/Aufgaben/Listen (shared) und die Momente (moments). */
function GroupCard({ chat, isOpen, onToggle, onOpenChat, onCall, areas }: {
  chat: PersistedChat;
  isOpen: boolean;
  onToggle: () => void;
  onOpenChat: () => void;
  onCall: (mediaType: "audio" | "video") => void;
  /** Die sichtbaren Bereiche dieser Gruppe (bereits geordnet + gefiltert). */
  areas: ReactNode;
}) {
  const { t } = useTranslation();
  const unread = chat.unreadCount;
  // Forgejo #98: Zugeklappt sagt die Karte den Stand doppelt — als Zähler-
  // Schildchen an der Ecke des Bildchens (auf einen Blick sichtbar) UND als
  // Text darunter. Farbe/Position allein trägt die Bedeutung nie (0.3), und
  // der kleine graue Untertitel allein ging im Bild unter.
  const subtitle = unread > 0 ? t("kreis.groupUnread", { count: unread }) : (chat.lastMessage || undefined);
  const avatar = chat.avatarUrl
    ? <img src={chat.avatarUrl} alt="" aria-hidden="true" className="w-9 h-9 rounded-full object-cover shrink-0" />
    : <InitialBubble name={chat.name} tone={toneForId(chat.id)} />;
  return (
    <CollapsibleSection
      variant="card"
      title={chat.name}
      subtitle={subtitle}
      leading={
        unread > 0 ? (
          <span className="relative inline-flex">
            {avatar}
            <Badge
              form="count"
              tone="danger"
              count={unread}
              ariaLabel={t("kreis.groupUnread", { count: unread })}
              className="absolute -top-1 -end-1 shadow-lg"
            />
          </span>
        ) : avatar
      }
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="flex items-center gap-1.5 px-3 pt-3 pb-1">
        <button
          type="button"
          onClick={onOpenChat}
          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 min-h-[44px] rounded-xl bg-surface-2 border border-line text-xs font-medium text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <MessageCircle size={16} aria-hidden="true" /> {t("kreis.groupOpenChat")}
        </button>
        <button
          type="button"
          onClick={() => onCall("audio")}
          aria-label={t("kreis.callGroupAria")}
          className="w-11 h-11 flex items-center justify-center rounded-full bg-surface-2 border border-line text-fg-muted hover:text-accent shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Phone size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onCall("video")}
          aria-label={t("kreis.videoGroupAria")}
          className="w-11 h-11 flex items-center justify-center rounded-full bg-surface-2 border border-line text-fg-muted hover:text-accent shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Video size={16} aria-hidden="true" />
        </button>
      </div>
      {areas}
    </CollapsibleSection>
  );
}

/** Echter Kreis-Termin: Titel + nächstes Datum/Zeit, rechts die Zuordnung. */
function CircleEventRow({ item, onOpen }: { item: CircleEventItem; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const when = `${new Intl.DateTimeFormat(i18n.language, { weekday: "short", day: "numeric", month: "numeric" }).format(new Date(`${item.date}T00:00:00`))} · ${item.startTime}`;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={t("kreis.openEventAria", { title: item.title })}
    >
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-fg truncate">{item.title}</span>
        <span className="block text-xs text-fg-muted">{when}</span>
      </span>
      {item.tag.kind === "all" ? (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-2 text-fg-muted shrink-0">
          {t("kreis.assignedAll")}
        </span>
      ) : (
        <span className="flex items-center gap-1 shrink-0">
          <InitialBubble name={item.tag.name} tone={toneForId(item.tag.anchorId)} size="sm" />
          <span className="text-[11px] text-fg-muted">
            {item.tag.name}
            {item.tag.extra > 0 ? ` +${item.tag.extra}` : ""}
          </span>
        </span>
      )}
    </button>
  );
}

/** Echte Kreis-Aufgabe: Status-Häkchen, Titel, rechts die Beteiligten. */
function CircleTaskRow({ item, onOpen }: { item: CircleTaskItem; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={t("kreis.openTaskAria", { title: item.title })}
    >
      {item.done ? (
        <CheckCircle2 size={18} className="text-icon-green shrink-0" aria-hidden="true" />
      ) : (
        <Circle size={18} className="text-fg-muted shrink-0" aria-hidden="true" />
      )}
      <span className={`flex-1 min-w-0 text-sm truncate ${item.done ? "text-fg-muted line-through" : "text-fg"}`}>
        {item.title}
      </span>
      {item.tag.kind === "all" ? (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-2 text-fg-muted shrink-0">
          {t("kreis.assignedAll")}
        </span>
      ) : (
        <span className="flex items-center gap-1 shrink-0">
          <InitialBubble name={item.tag.name} tone={toneForId(item.tag.anchorId)} size="sm" />
          <span className="text-[11px] text-fg-muted">
            {item.tag.name}
            {item.tag.extra > 0 ? ` +${item.tag.extra}` : ""}
          </span>
        </span>
      )}
    </button>
  );
}

/** Echte Kreis-Liste: Name + zusammengeführter Eintrags-Zähler. */
function CircleListRow({ list, onOpen }: { list: TaskList; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={t("kreis.openListAria", { name: list.title })}
    >
      <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-surface-2 text-fg-muted shrink-0" aria-hidden="true">
        <ShoppingCart size={16} />
      </span>
      <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate">{list.title}</span>
      <span className="text-xs text-fg-muted shrink-0">{t("kreis.listItems", { count: list.items.length })}</span>
    </button>
  );
}

/** Echter Moment als Raster-Kachel: Foto/Video bzw. Text, darunter Autor + Zähler. */
function MomentTile({ moment, onOpen, likesBlocked }: { moment: Moment; onOpen: () => void; likesBlocked: boolean }) {
  const { t } = useTranslation();
  const hearts = activeHearts(moment).length;
  const comments = (moment.comments ?? []).length;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.openPostAria", { author: moment.authorName })}
      className="text-start rounded-2xl overflow-hidden bg-surface-2 border border-line hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {moment.photo ? (
        <img src={moment.photo} alt="" aria-hidden="true" className="w-full aspect-video object-cover" />
      ) : moment.video ? (
        <span className="relative aspect-video bg-surface flex items-center justify-center">
          <span aria-hidden="true" className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center">
            <Play size={18} className="text-fg ms-0.5" />
          </span>
        </span>
      ) : (
        <span className="aspect-video bg-surface flex items-center justify-center p-2">
          <span className="text-xs text-fg line-clamp-3 text-center">{moment.text}</span>
        </span>
      )}
      <span className="block p-2.5">
        <span className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-fg truncate">{moment.authorName}</span>
          <span className="flex items-center gap-2 text-[10px] text-fg-muted shrink-0">
            {!likesBlocked && hearts > 0 && (
              <span className="flex items-center gap-0.5"><Heart size={11} aria-hidden="true" /> {hearts}</span>
            )}
            {comments > 0 && (
              <span className="flex items-center gap-0.5"><MessageCircle size={11} aria-hidden="true" /> {comments}</span>
            )}
          </span>
        </span>
        {(moment.photo || moment.video) && moment.text && <span className="block text-[11px] text-fg-muted truncate">{moment.text}</span>}
      </span>
    </button>
  );
}

/** Kommentar-Eingabe der Vollansicht (Enter oder Knopf sendet). */
function MomentCommentInput({ onSend }: { onSend: (text: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const send = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setText("");
  };
  return (
    <div className="flex items-center gap-2">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); send(); } }}
        placeholder={t("kreis.commentPlaceholder")}
        aria-label={t("kreis.commentPlaceholder")}
        maxLength={500}
        className="flex-1 min-w-0 px-3 py-2 min-h-[44px] text-sm bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg"
      />
      <Button size="sm" disabled={!text.trim()} onClick={send} aria-label={t("kreis.commentSendAria")}>
        {t("kreis.commentSend")}
      </Button>
    </div>
  );
}

/** Moment-teilen-Sheet: Text + optionales Foto (komprimiert) + sichtbare Empfänger. */
function MomentComposeSheet({
  circleId,
  circleLabel,
  members,
  onClose,
  onShare,
}: {
  /** Kreis, für den geschrieben wird — hält den Entwurf an der richtigen Runde. */
  circleId: string;
  circleLabel: string;
  members: AvatarPerson[];
  onClose: () => void;
  onShare: (text: string, photo?: string, video?: string) => void;
}) {
  const { t } = useTranslation();
  // Support #91: angefangener Moment-Text überlebt das Schließen des Blattes
  // und einen Neuaufbau der Oberfläche — je Kreis ein eigener Entwurf, sonst
  // stünde der für Runde A gedachte Text im Feld für Runde B.
  const [text, setText, clearTextDraft] = useDraft(`kreis-moment:${circleId}`);
  const [photo, setPhoto] = useState<string | undefined>(undefined);
  const [video, setVideo] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const canShare = !busy && (text.trim().length > 0 || !!photo || !!video);

  const pickMedia = async (file: File | undefined) => {
    if (!file) return;
    if (file.type.startsWith("video/")) {
      // Browser können Videos nicht nachkomprimieren — harte Größen-Grenze.
      if (file.size > 3 * 1024 * 1024) {
        showAppToast({ text: t("kreis.videoTooBig"), type: "warning", durationMs: 3500 });
        return;
      }
      setBusy(true);
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        setVideo(dataUrl);
        setPhoto(undefined);
      } catch {
        showAppToast({ text: t("kreis.momentPhotoFailed"), type: "warning", durationMs: 3000 });
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      setPhoto(await compressPhotoToDataUrl(file));
      setVideo(undefined);
    } catch {
      showAppToast({ text: t("kreis.momentPhotoFailed"), type: "warning", durationMs: 3000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet open onClose={onClose} ariaLabel={t("kreis.composeTitle", { circle: circleLabel })}>
      <div className="space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.composeTitle", { circle: circleLabel })}</DialogTitle>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("kreis.composePlaceholder")}
          aria-label={t("kreis.composePlaceholder")}
          rows={3}
          maxLength={1000}
          className="w-full px-3 py-2 text-sm bg-surface-2 border border-line focus:border-accent outline-none rounded-xl text-fg resize-none"
        />
        {photo || video ? (
          <div className="relative">
            {photo ? (
              <img src={photo} alt={t("kreis.composePhotoAlt")} className="w-full rounded-2xl object-cover max-h-56" />
            ) : (
              <video src={video} controls playsInline aria-label={t("kreis.composeVideoAlt")} className="w-full rounded-2xl max-h-56 bg-surface-2" />
            )}
            <button
              type="button"
              onClick={() => { setPhoto(undefined); setVideo(undefined); }}
              aria-label={t("kreis.composeRemovePhoto")}
              className="absolute top-2 end-2 w-11 h-11 flex items-center justify-center rounded-full bg-black/60 text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Plus size={18} className="rotate-45" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <label className="w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-2xl border border-dashed border-line text-sm font-semibold text-accent hover:bg-surface-2 transition-colors cursor-pointer focus-within:ring-2 focus-within:ring-accent">
            <Plus size={18} aria-hidden="true" /> {t("kreis.composeAddMedia")}
            <input
              type="file"
              accept="image/*,video/*"
              className="sr-only"
              aria-label={t("kreis.composeAddMedia")}
              onChange={(e) => void pickMedia(e.target.files?.[0])}
            />
          </label>
        )}
        <div className="flex items-center gap-2">
          <span className="text-xs text-fg-muted shrink-0">{t("kreis.composeRecipients")}</span>
          <span className="flex -space-x-2" aria-hidden="true">
            {members.slice(0, 6).map((m) => (
              <PersonAvatar key={m.id} entry={m} size="sm" ring />
            ))}
          </span>
          <span className="text-xs text-fg-muted truncate">{t("kreis.memberCount", { count: members.length })}</span>
        </div>
        <Button block disabled={!canShare} onClick={() => { const t = text.trim(); clearTextDraft(); onShare(t, photo, video); }}>
          {busy ? t("kreis.composeBusy") : t("kreis.composeShare")}
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

/** „+ hinzufügen"-Knopf — Anlege-Muster 0.4 (gestrichelte Karte, Akzent-Plus). */
function DashedAddButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="mt-2 w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-2xl border border-dashed border-line text-sm font-semibold text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <Plus size={18} aria-hidden="true" /> {label}
    </button>
  );
}
