import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Baby,
  CalendarDays,
  CheckCircle2,
  Circle,
  Heart,
  ListChecks,
  MessageCircle,
  PiggyBank,
  Phone,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  UserRound,
  UsersRound,
  Video,
} from "lucide-react";
import AppHeader from "./AppHeader";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import NoticeBox from "./NoticeBox";
import RadioCardGroup from "./RadioCardGroup";
import ActionRow from "./ActionRow";
import NewGroupModal from "./NewGroupModal";
import Button from "./Button";
import { AdaptiveSheet, DialogTitle } from "./ui/AppDialog";
import { showAppToast } from "@/app/lib/app-toast";
import { loadMenschenEntries, type MenschenEntry } from "@/app/lib/menschen";
import {
  CIRCLE_IDS,
  CONTACT_CATEGORIES_EVENT,
  setContactCategories,
  type CircleId,
} from "@/app/lib/contact-categories";
import {
  GROUP_CIRCLES_EVENT,
  loadGroupCircles,
  removeGroupCircle,
  setGroupCircle,
} from "@/app/lib/group-circles";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { loadContacts } from "@/app/auth/contacts";
import { loadPersistedChats, type PersistedChat } from "@/app/lib/chats";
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
import { findSafeSpaceGroupId } from "@/app/lib/safe-space";
import { getFamilyRound, FAMILY_ROUND_EVENT } from "@/app/lib/family-round";
import ChoicePills from "./ChoicePills";
import Toggle from "./Toggle";
import { isChildLocked } from "@/app/lib/child-lock";
import { getVerwalter, isChildAccount, type UserIdentity } from "@/app/auth/identity";
import { loadLinkedChildren, type CachedLinkedChild } from "@/app/lib/guardian-children";
import { resolveSenderDisplayName } from "@/app/lib/app-helpers";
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
function splitGroupChats(): { groupChats: PersistedChat[]; safeSpaceChats: Record<string, PersistedChat> } {
  const groupChats: PersistedChat[] = [];
  const safeSpaceChats: Record<string, PersistedChat> = {};
  for (const c of loadPersistedChats()) {
    if (!c.isGroup) continue;
    const sys = loadGroupMeta(c.id)?.system;
    if (sys?.kind === "safe-space") safeSpaceChats[sys.childId] = c;
    else groupChats.push(c);
  }
  return { groupChats, safeSpaceChats };
}

export default function KreisScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, identity, onOpenGroupChat, onGroupCreated, onOpenCalendar, onCreateCircleEvent, onCreateCircleTask, onCreateCircleList, onManageChildren, onAddChild, onLinkGuardian, onStartGroupCall }: KreisScreenProps) {
  const { t } = useTranslation();
  // Familie zuerst offen, Freunde + Kinder zu — zeigt beides: Überblick (zu) + Details (auf).
  const [open, setOpen] = useState<Record<CircleId, boolean>>({ family: true, friends: false });
  const [kinderOpen, setKinderOpen] = useState(false);

  // Echte Menschen-Einträge (Personen zusammengefasst, Kind-Sperre gefiltert)
  // plus Personen-Index + Kontakt-IDs — als EIN Schnappschuss, neu geladen bei
  // jeder Kontakt- oder Zuordnungs-Änderung (auch ferngesynct).
  const loadSnapshot = () => ({
    ...splitGroupChats(),
    entries: loadMenschenEntries(),
    personIndex: buildPersonIndex(),
    contactIds: new Set(loadContacts().map((c) => c.deviceId)),
    groupCircles: loadGroupCircles(),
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
    children: loadLinkedChildren(),
    isChild: isChildAccount(),
    guardians: isChildAccount() ? getVerwalter() : [],
  });
  const [snapshot, setSnapshot] = useState(loadSnapshot);
  const { personIndex, contactIds } = snapshot;
  useEffect(() => {
    const refresh = () => setSnapshot(loadSnapshot());
    window.addEventListener(CONTACT_CATEGORIES_EVENT, refresh);
    window.addEventListener(GROUP_CIRCLES_EVENT, refresh);
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("aregoland-calendar-events-changed", refresh);
    window.addEventListener("aregoland-calendar-invitations-changed", refresh);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener(MOMENTS_EVENT, refresh);
    window.addEventListener("aregoland-linked-children-updated", refresh);
    window.addEventListener("aregoland-group-members-changed", refresh);
    window.addEventListener("aregoland-calendar-proposals-inbox-changed", refresh);
    window.addEventListener(POCKET_MONEY_EVENT, refresh);
    window.addEventListener(FAMILY_ROUND_EVENT, refresh);
    return () => {
      window.removeEventListener(CONTACT_CATEGORIES_EVENT, refresh);
      window.removeEventListener(GROUP_CIRCLES_EVENT, refresh);
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland-calendar-events-changed", refresh);
      window.removeEventListener("aregoland-calendar-invitations-changed", refresh);
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener(MOMENTS_EVENT, refresh);
      window.removeEventListener("aregoland-linked-children-updated", refresh);
      window.removeEventListener("aregoland-group-members-changed", refresh);
      window.removeEventListener("aregoland-calendar-proposals-inbox-changed", refresh);
      window.removeEventListener(POCKET_MONEY_EVENT, refresh);
      window.removeEventListener(FAMILY_ROUND_EVENT, refresh);
    };
  }, []);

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

  // Taschengeld-Sheets: Einrichten/Ändern (Verwalter) + Voll-Verlauf.
  const [pocketSheet, setPocketSheet] = useState<{ childId: string; childName: string } | null>(null);
  const [pocketLedgerSheet, setPocketLedgerSheet] = useState<{ childId: string; childName: string } | null>(null);

  // Empfänger-Runde fürs Taschengeld: Safe-Space-Mitglieder des Kindes
  // (Kind + beide Verwalter) plus alle Geräte des Kindes — ohne mich.
  const pocketTargetsFor = useCallback((childId: string): string[] => {
    const targets = new Set<string>(devicesOfPerson(childId));
    const spaceGroupId = findSafeSpaceGroupId(childId);
    if (spaceGroupId) {
      for (const m of loadGroupMembers(spaceGroupId)) targets.add(m.deviceId);
    }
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
  const mySafeSpaceChat = snapshot.isChild && identity ? snapshot.safeSpaceChats[identity.deviceId] : undefined;

  // Nur echte Personen (keine offenen Anfragen/Empfehlungen).
  const persons = useMemo(
    () => snapshot.entries.filter((e) => e.kind === "person" && !e.contactRequest && !e.contactShare),
    [snapshot],
  );

  const membersByCircle = useMemo(() => {
    const map: Record<CircleId, MenschenEntry[]> = { family: [], friends: [] };
    for (const p of persons) {
      for (const c of CIRCLE_IDS) {
        if (p.categories?.includes(c)) map[c].push(p);
      }
    }
    for (const c of CIRCLE_IDS) map[c].sort((a, b) => a.name.localeCompare(b.name));
    return map;
  }, [persons]);

  // Gruppen-Chats je Kreis (echte People-Groups mit lokaler Kreis-Zuordnung).
  const groupsByCircle = useMemo(() => {
    const map: Record<CircleId, PersistedChat[]> = { family: [], friends: [] };
    for (const chat of snapshot.groupChats) {
      const circle = snapshot.groupCircles[chat.id];
      if (circle && map[circle]) map[circle].push(chat);
    }
    for (const c of CIRCLE_IDS) map[c].sort((a, b) => b.sortKey - a.sortKey);
    return map;
  }, [snapshot]);

  // Bestands-/unzugeordnete Gruppen — eigene Karte mit Ein-Tipp-Zuordnung.
  const unassignedGroups = useMemo(
    () =>
      snapshot.groupChats
        .filter((chat) => !snapshot.groupCircles[chat.id])
        .sort((a, b) => b.sortKey - a.sortKey),
    [snapshot],
  );
  const [unassignedOpen, setUnassignedOpen] = useState(false);

  // Gruppen-Kreis-Sheet: zuordnen / umziehen / aus dem Kreis nehmen.
  const [groupSheet, setGroupSheet] = useState<PersistedChat | null>(null);

  // Gruppen-Erstellung: nur eingeloggt und ohne aktive Kind-Sperre (gleiche
  // Regel wie der Menschen-Einstieg).
  const canCreateGroup = identity !== null && !snapshot.childLocked;
  const [createCircle, setCreateCircle] = useState<CircleId | null>(null);

  // Kommende Termine je Kreis — eigene Termine mit Kreis-Eingeladenen (Serien
  // aufs nächste Vorkommen expandiert) + empfangene Einladungen von
  // Kreis-Mitgliedern. Bestehende Kalender-Mechanik, nur gefiltert.
  const upcomingByCircle = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const horizon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
    const map: Record<CircleId, { items: CircleEventItem[]; more: number }> = {
      family: { items: [], more: 0 },
      friends: { items: [], more: 0 },
    };
    for (const circle of CIRCLE_IDS) {
      const members = membersByCircle[circle];
      if (!members.length) continue;
      // Geräte-ID → Kreis-Mitglied (eine Person kann mehrere Geräte haben).
      const memberByDevice = new Map<string, MenschenEntry>();
      for (const m of members) {
        for (const d of personIndex.devicesOf(m.id)) memberByDevice.set(d.deviceId, m);
      }
      const items: CircleEventItem[] = [];
      for (const ev of snapshot.events) {
        const inviteeIds = (ev.invitees ?? []).map((i) => i.deviceId);
        if (!inviteeIds.some((id) => memberByDevice.has(id))) continue;
        let next: string | null = null;
        if (ev.rrule) {
          next = expandRecurrence(ev.date, ev.rrule, today, horizon, ev.exdates)[0] ?? null;
        } else if (ev.date >= today) {
          next = ev.date;
        }
        if (!next) continue;
        const covered = members.filter((m) =>
          personIndex.devicesOf(m.id).some((d) => inviteeIds.includes(d.deviceId)),
        );
        items.push({
          key: `ev-${ev.id}`,
          title: ev.title,
          date: next,
          startTime: ev.startTime,
          tag:
            covered.length >= members.length
              ? { kind: "all" }
              : { kind: "person", name: covered[0]?.name ?? "", anchorId: covered[0]?.id ?? ev.id, extra: Math.max(0, covered.length - 1) },
        });
      }
      for (const inv of snapshot.invitations) {
        if (inv.blocked || inv.myStatus === "declined") continue;
        const from = memberByDevice.get(inv.organizerDeviceId);
        if (!from || inv.date < today) continue;
        items.push({
          key: `inv-${inv.eventId}`,
          title: inv.title,
          date: inv.date,
          startTime: inv.startTime,
          tag: { kind: "person", name: from.name, anchorId: from.id, extra: 0 },
        });
      }
      items.sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));
      map[circle] = { items: items.slice(0, 3), more: Math.max(0, items.length - 3) };
    }
    return map;
  }, [snapshot, membersByCircle, personIndex]);

  // Geteilte Aufgaben je Kreis — Aufgaben aus dem persönlichen Topf, deren
  // Mitglieder mindestens ein Kreis-Mitglied enthalten (bestehende
  // Pro-Person-Status-Mechanik, hier nur gefiltert + zusammengefasst).
  const tasksByCircle = useMemo(() => {
    const map: Record<CircleId, { items: CircleTaskItem[]; more: number }> = {
      family: { items: [], more: 0 },
      friends: { items: [], more: 0 },
    };
    for (const circle of CIRCLE_IDS) {
      const members = membersByCircle[circle];
      if (!members.length) continue;
      const memberByDevice = new Map<string, MenschenEntry>();
      for (const m of members) {
        for (const d of personIndex.devicesOf(m.id)) memberByDevice.set(d.deviceId, m);
      }
      const items: CircleTaskItem[] = [];
      for (const task of snapshot.tasks) {
        const memberIds = (task.invitedMembers ?? []).map((m) => m.deviceId);
        if (!memberIds.some((id) => memberByDevice.has(id))) continue;
        const covered = members.filter((m) =>
          personIndex.devicesOf(m.id).some((d) => memberIds.includes(d.deviceId)),
        );
        items.push({
          key: `task-${task.id}`,
          title: task.title,
          done: task.status === "done",
          dueDate: task.dueDate ?? "",
          tag:
            covered.length >= members.length
              ? { kind: "all" }
              : { kind: "person", name: covered[0]?.name ?? "", anchorId: covered[0]?.id ?? task.id, extra: Math.max(0, covered.length - 1) },
        });
      }
      // Offene zuerst (nach Fälligkeit, ohne Fälligkeit ans Ende), dann erledigte.
      items.sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        return (a.dueDate || "9999").localeCompare(b.dueDate || "9999");
      });
      map[circle] = { items: items.slice(0, 3), more: Math.max(0, items.length - 3) };
    }
    return map;
  }, [snapshot, membersByCircle, personIndex]);

  // Geteilte Listen je Kreis — Listen, deren Mitglieder mindestens ein
  // Kreis-Mitglied enthalten (Item-Zähler aus dem zusammengeführten Topf).
  const listsByCircle = useMemo(() => {
    const map: Record<CircleId, { items: TaskList[]; more: number }> = {
      family: { items: [], more: 0 },
      friends: { items: [], more: 0 },
    };
    for (const circle of CIRCLE_IDS) {
      const members = membersByCircle[circle];
      if (!members.length) continue;
      const circleDeviceIds = new Set<string>();
      for (const m of members) {
        for (const d of personIndex.devicesOf(m.id)) circleDeviceIds.add(d.deviceId);
      }
      const items = snapshot.taskLists
        .filter((l) => (l.invitedMembers ?? []).some((m) => circleDeviceIds.has(m.deviceId)))
        .sort((a, b) => a.title.localeCompare(b.title));
      map[circle] = { items: items.slice(0, 3), more: Math.max(0, items.length - 3) };
    }
    return map;
  }, [snapshot, membersByCircle, personIndex]);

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

  // Verwalter-Sicht: je Kind die gemeinsamen Inhalte + offene Terminvorschläge.
  const childShared = useMemo(() => {
    const map: Record<string, RoundContent & { proposals: number }> = {};
    if (snapshot.isChild) return map;
    for (const child of snapshot.children) {
      const devices = new Set(devicesOfPerson(child.childId));
      map[child.childId] = {
        ...buildRoundContent(devices),
        proposals: snapshot.proposalInbox.filter((pr) => !pr.resolved && devices.has(pr.childDeviceId)).length,
      };
    }
    return map;
  }, [snapshot, buildRoundContent, devicesOfPerson]);

  // Kind-Sicht: die gemeinsamen Inhalte mit den eigenen Verwaltern.
  const guardianShared = useMemo(() => {
    if (!snapshot.isChild || snapshot.guardians.length === 0) return null;
    const devices = new Set(snapshot.guardians.flatMap((gid) => devicesOfPerson(gid)));
    return buildRoundContent(devices);
  }, [snapshot, buildRoundContent, devicesOfPerson]);
  const guardianDeviceIds = useMemo(
    () => (snapshot.isChild ? snapshot.guardians.flatMap((gid) => devicesOfPerson(gid)) : []),
    [snapshot, devicesOfPerson],
  );

  // Familien-Runden (11.15): das feste Kind-Momente-Publikum. Ein Moment IST
  // ein Familien-Moment, wenn sein Autor zur Runde gehört UND seine Empfänger
  // komplett darin liegen — so verschwimmt die enge Runde nicht mit dem
  // offenen Familie-Kreis (ein Kreis-Moment an Oma bleibt in der Kreis-Karte).
  const familyRoundDevicesByChild = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    if (!identity) return map;
    if (snapshot.isChild) {
      const round = getFamilyRound(identity.deviceId);
      const ids = new Set<string>([...snapshot.guardians, identity.deviceId]);
      if (round) {
        for (const g of round.guardianIds) ids.add(g);
        for (const sib of round.siblingIds) ids.add(sib);
      }
      const devices = new Set<string>();
      for (const id of ids) for (const d of devicesOfPerson(id)) devices.add(d);
      map[identity.deviceId] = devices;
    } else {
      for (const child of snapshot.children) {
        const ids = new Set<string>([child.childId, identity.deviceId]);
        const spaceGroupId = findSafeSpaceGroupId(child.childId);
        if (spaceGroupId) for (const m of loadGroupMembers(spaceGroupId)) ids.add(m.deviceId);
        for (const sib of snapshot.children) ids.add(sib.childId);
        const devices = new Set<string>();
        for (const id of ids) for (const d of devicesOfPerson(id)) devices.add(d);
        map[child.childId] = devices;
      }
    }
    return map;
  }, [snapshot, identity, devicesOfPerson]);

  const isFamilyMomentOf = useCallback((m: Moment, childId: string): boolean => {
    const devices = familyRoundDevicesByChild[childId];
    if (!devices || !devices.has(m.authorDeviceId)) return false;
    const recipients = m.recipients ?? [];
    return recipients.length > 0 && recipients.every((r) => devices.has(r.deviceId));
  }, [familyRoundDevicesByChild]);

  // Verwalter: Momente je Kind (Autor = das Kind, Runde = seine Familie).
  const childMomentsById = useMemo(() => {
    const map: Record<string, Moment[]> = {};
    if (snapshot.isChild) return map;
    for (const child of snapshot.children) {
      const childDevices = new Set(devicesOfPerson(child.childId));
      map[child.childId] = snapshot.moments.filter(
        (m) => childDevices.has(m.authorDeviceId) && isFamilyMomentOf(m, child.childId),
      );
    }
    return map;
  }, [snapshot, devicesOfPerson, isFamilyMomentOf]);

  // Kind: alle Familien-Momente der Runde (Geschwister + Verwalter + eigene).
  const familyMoments = useMemo(() => {
    if (!snapshot.isChild || !identity) return [];
    return snapshot.moments.filter((m) => isFamilyMomentOf(m, identity.deviceId));
  }, [snapshot, identity, isFamilyMomentOf]);

  // Kind: die Runden-PERSONEN fürs Compose (Empfänger-Anzeige + recipients).
  const familyRoundPersons = useMemo(() => {
    if (!snapshot.isChild || !identity) return [] as AvatarPerson[];
    const round = getFamilyRound(identity.deviceId);
    const ids = new Set<string>(snapshot.guardians);
    if (round) {
      for (const g of round.guardianIds) ids.add(g);
      for (const sib of round.siblingIds) ids.add(sib);
    }
    ids.delete(identity.deviceId);
    return Array.from(ids).map((id) => {
      const resolved = resolveSenderDisplayName(id);
      return { id, name: resolved !== id ? resolved : t("kreis.familyMemberFallback") };
    });
  }, [snapshot, identity, t]);

  // Momente je Kreis — ein Moment gehört zur Karte, wenn Autor ODER Empfänger
  // sich mit den Kreis-Mitgliedern schneiden. Neueste zuerst, vier im Raster.
  // Familien-Momente (11.15) bleiben draußen — ihre Heimat ist der Kinder-Bereich.
  const momentsByCircle = useMemo(() => {
    const map: Record<CircleId, { items: Moment[]; more: number }> = {
      family: { items: [], more: 0 },
      friends: { items: [], more: 0 },
    };
    for (const circle of CIRCLE_IDS) {
      const members = membersByCircle[circle];
      if (!members.length) continue;
      const circleDeviceIds = new Set<string>();
      for (const m of members) {
        for (const d of personIndex.devicesOf(m.id)) circleDeviceIds.add(d.deviceId);
      }
      const items = snapshot.moments
        .filter((m) => !Object.keys(familyRoundDevicesByChild).some((cid) => isFamilyMomentOf(m, cid)))
        .filter(
          (m) =>
            circleDeviceIds.has(m.authorDeviceId) ||
            (m.recipients ?? []).some((r) => circleDeviceIds.has(r.deviceId)),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      map[circle] = { items: items.slice(0, 4), more: Math.max(0, items.length - 4) };
    }
    return map;
  }, [snapshot, membersByCircle, personIndex, familyRoundDevicesByChild, isFamilyMomentOf]);

  // Momente: Vollansicht + Compose-Sheet.
  const [momentView, setMomentView] = useState<Moment | null>(null);
  const [composeCircle, setComposeCircle] = useState<CircleId | null>(null);
  // Familien-Momente (11.15): Compose in der Kind-Sicht — feste Runde.
  const [composeFamily, setComposeFamily] = useState(false);
  const ownDeviceIds = useMemo(() => {
    const ids = new Set(getAccountRoster().map((d) => d.deviceId));
    if (identity) ids.add(identity.deviceId);
    return ids;
  }, [identity]);

  /** Fanout-Ziele eines Kreises: alle Geräte der Kreis-Personen + eigene Geräte. */
  const fanoutTargets = useCallback(
    (circle: CircleId) => {
      const ids = new Set<string>();
      for (const m of membersByCircle[circle]) {
        for (const d of personIndex.devicesOf(m.id)) ids.add(d.deviceId);
      }
      for (const id of ownDeviceIds) ids.add(id);
      if (identity) ids.delete(identity.deviceId);
      return Array.from(ids);
    },
    [membersByCircle, personIndex, ownDeviceIds, identity],
  );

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
      const msg = setOwnMomentHeart(moment.id, { deviceId: identity.deviceId, name: identity.displayName }, on);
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
      const msg = addOwnMomentComment(moment.id, { deviceId: identity.deviceId, name: identity.displayName }, text);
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

  const isContactPerson = useCallback(
    (e: MenschenEntry) =>
      (e.categories?.length ?? 0) > 0 ||
      personIndex.devicesOf(e.id).some((d) => contactIds.has(d.deviceId)),
    [personIndex, contactIds],
  );

  /**
   * Person einem Kreis zuordnen (ersetzt), `null` = aus allen Kreisen nehmen.
   * Wirkt auf ALLE Geräte der Person — sonst zöge die Personen-Zusammenfassung
   * die alte Kategorie eines anderen Geräts als Vereinigung wieder herein.
   */
  const assignPersonToCircle = useCallback(
    (entry: MenschenEntry, circle: CircleId | null) => {
      const devices = personIndex.devicesOf(entry.id);
      const ids = devices.length ? devices.map((d) => d.deviceId) : [entry.id];
      for (const id of ids) setContactCategories(id, circle ? [circle] : []);
    },
    [personIndex],
  );

  // Zuordnungs-Sheets: Mitglied antippen (Kreis wechseln/entfernen) bzw.
  // „+ Zuordnen" (Kontakte in diesen Kreis holen).
  const [memberSheet, setMemberSheet] = useState<{ entry: MenschenEntry; circle: CircleId } | null>(null);
  const [assignCircle, setAssignCircle] = useState<CircleId | null>(null);

  const circleLabel = useCallback(
    (circle: CircleId) => t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends"),
    [t],
  );

  // Kreis-Anruf: alle Personen des Kreises anklingeln (App macht die
  // Geräte-Auflösung + den Call-Raum). Mesh-Grenze 8 Personen inklusive mir.
  const startCircleCall = (circle: CircleId, mediaType: "audio" | "video") => {
    const members = membersByCircle[circle];
    if (members.length === 0) {
      showAppToast({ text: t("kreis.emptyCircle"), type: "info", durationMs: 2500 });
      return;
    }
    if (members.length + 1 > 8) {
      showAppToast({ text: t("groupCall.tooMany", { max: 8 }), type: "info", durationMs: 3000 });
      return;
    }
    onStartGroupCall({
      memberDeviceIds: members.map((m) => m.id),
      contextName: circleLabel(circle),
      mediaType,
    });
  };

  const assignCandidates = useMemo(() => {
    if (!assignCircle) return [];
    return persons.filter((p) => isContactPerson(p) && !p.categories?.includes(assignCircle));
  }, [assignCircle, persons, isContactPerson]);

  const hasAnyContact = useMemo(() => persons.some((p) => isContactPerson(p)), [persons, isContactPerson]);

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
            // Kreis-Wahl als flach gerendertes Untermenü — behält Mitglieder-
            // Vorbelegung + Auto-Zuordnung (setCreateCircle je Kreis).
            submenu: CIRCLE_IDS.map((c) => ({
              id: `createGroup-${c}`,
              label: circleLabel(c),
              icon: UsersRound,
              onClick: () => setCreateCircle(c),
            })),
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

          {CIRCLE_IDS.map((circle) => {
            const members = membersByCircle[circle];
            const groups = groupsByCircle[circle];
            return (
              <CollapsibleSection
                key={circle}
                variant="card"
                title={circleLabel(circle)}
                subtitle={`${t("kreis.memberCount", { count: members.length })} · ${t("kreis.groupCount", { count: groups.length })}`}
                leading={<SectionTile icon={UsersRound} tone={circle === "family" ? "pink" : "teal"} />}
                isOpen={open[circle]}
                onToggle={() => setOpen((s) => ({ ...s, [circle]: !s[circle] }))}
              >
                <CircleCardBody
                  members={members}
                  groups={groups}
                  events={upcomingByCircle[circle]}
                  tasks={tasksByCircle[circle]}
                  lists={listsByCircle[circle]}
                  moments={momentsByCircle[circle]}
                  likesBlocked={snapshot.likesBlocked}
                  onOpenMoment={setMomentView}
                  onComposeMoment={canCreateGroup ? () => setComposeCircle(circle) : undefined}
                  onOpenMember={(entry) => setMemberSheet({ entry, circle })}
                  onOpenAssign={() => setAssignCircle(circle)}
                  onOpenGroupChat={onOpenGroupChat}
                  onChangeGroupCircle={setGroupSheet}
                  onOpenCalendar={onOpenCalendar}
                  onAddEvent={() =>
                    onCreateCircleEvent(
                      members
                        .flatMap((m) => personIndex.devicesOf(m.id).map((d) => d.deviceId))
                        .filter((id) => contactIds.has(id)),
                    )
                  }
                  onAddTask={() =>
                    onCreateCircleTask(
                      members
                        .flatMap((m) => personIndex.devicesOf(m.id).map((d) => d.deviceId))
                        .filter((id) => contactIds.has(id)),
                    )
                  }
                  onAddList={() =>
                    onCreateCircleList(
                      members
                        .flatMap((m) => personIndex.devicesOf(m.id).map((d) => d.deviceId))
                        .filter((id) => contactIds.has(id)),
                    )
                  }
                  onStartCall={(mediaType) => startCircleCall(circle, mediaType)}
                />
              </CollapsibleSection>
            );
          })}

          {/* Bestands-Gruppen ohne Kreis — Zeile öffnet den Chat, der Kreis-Knopf
              rechts ordnet mühelos zu. Karte erscheint nur, wenn es welche gibt. */}
          {unassignedGroups.length > 0 && (
            <CollapsibleSection
              variant="card"
              title={t("kreis.unassignedTitle")}
              subtitle={t("kreis.groupCount", { count: unassignedGroups.length })}
              leading={<SectionTile icon={UsersRound} tone="indigo" />}
              isOpen={unassignedOpen}
              onToggle={() => setUnassignedOpen((v) => !v)}
            >
              <div className="px-4 py-3 space-y-1">
                {unassignedGroups.map((chat) => (
                  <GroupChatRow
                    key={chat.id}
                    chat={chat}
                    onOpen={() => onOpenGroupChat(chat)}
                    onChangeCircle={() => setGroupSheet(chat)}
                  />
                ))}
              </div>
            </CollapsibleSection>
          )}

          {/* Kinder — eigener, geschützter Bereich (Safe Space). Karten echt aus
              den verknüpften Kindern; ein Kind-Konto sieht seine Verwalter. */}
          {snapshot.isChild ? (
            <CollapsibleSection
              variant="card"
              title={t("kreis.safeSpaceTitleChild")}
              subtitle={t("kreis.childProtected")}
              leading={<SectionTile icon={Baby} tone="green" />}
              isOpen={kinderOpen}
              onToggle={() => setKinderOpen((v) => !v)}
            >
              <div className="p-4 space-y-3">
                <NoticeBox tone="accent" icon={<ShieldCheck size={18} aria-hidden="true" />}>
                  {t("kreis.childSafeSpaceOwn")}
                </NoticeBox>
                {snapshot.guardians.length === 0 ? (
                  <p className="text-xs text-fg-muted">{t("kreis.guardiansEmpty")}</p>
                ) : (
                  <div className="space-y-1">
                    {snapshot.guardians.map((gid) => (
                      <GuardianRow key={gid} deviceId={gid} />
                    ))}
                  </div>
                )}
                {/* Kind-Einstieg in den Verwalter-Verknüpfungs-Flow (Scan + Code).
                    Seit 609cm die Settings-„Familie"-Zeile entfiel, war dies für
                    ein Kind sonst nicht mehr erreichbar (Support #84). */}
                <DashedAddButton onClick={onLinkGuardian} label={t("kreis.linkGuardian")} />
                {mySafeSpaceChat && (
                  <button
                    type="button"
                    onClick={() => onOpenGroupChat(mySafeSpaceChat)}
                    className="w-full flex items-center justify-center gap-2 py-2.5 min-h-[44px] rounded-xl bg-surface-2 border border-line text-sm font-medium text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <MessageCircle size={16} aria-hidden="true" /> {t("kreis.openSafeSpaceChat")}
                    {mySafeSpaceChat.unreadCount > 0 && (
                      <span aria-hidden="true" className="min-w-[22px] h-[22px] px-1.5 flex items-center justify-center bg-accent text-accent-fg text-xs font-bold rounded-full">
                        {mySafeSpaceChat.unreadCount}
                      </span>
                    )}
                  </button>
                )}
                {guardianShared && (
                  <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
                    <SharedRoundSection
                      title={t("kreis.childSharedOwn")}
                      content={guardianShared}
                      emptyText={t("kreis.childSharedEmptyOwn")}
                      addEventLabel={t("kreis.childProposeEvent")}
                      addEventAria={t("kreis.childProposeEventAria")}
                      addTaskAria={t("kreis.childAddTaskOwnAria")}
                      addListAria={t("kreis.childAddListOwnAria")}
                      onOpenCalendar={onOpenCalendar}
                      onAddEvent={() => onCreateCircleEvent(guardianDeviceIds)}
                      onAddTask={() => onCreateCircleTask(guardianDeviceIds)}
                      onAddList={() => onCreateCircleList(guardianDeviceIds)}
                    />
                  </div>
                )}
                {identity && (
                  <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
                    <PocketMoneySection
                      childId={identity.deviceId}
                      childName={identity.displayName}
                      canConfigure={false}
                      onOpenLedger={() => identity && setPocketLedgerSheet({ childId: identity.deviceId, childName: identity.displayName })}
                      onAction={(mode) => setPocketAction({ mode, childId: identity.deviceId, childName: identity.displayName })}
                      onResolveRequest={handleResolveRequest}
                      onConfirmReceived={handleConfirmReceived}
                    />
                  </div>
                )}
                {identity && (
                  <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden px-3 py-2.5 space-y-1.5">
                    <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
                      <Heart size={13} aria-hidden="true" /> {t("kreis.familyMomentsChild")}
                    </h4>
                    <p className="text-xs text-fg-muted">{t("kreis.familyMomentsRoundHint")}</p>
                    {familyMoments.length === 0 ? (
                      <p className="text-xs text-fg-muted">{t("kreis.familyMomentsEmptyChild")}</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {familyMoments.slice(0, 4).map((moment) => (
                          <MomentTile key={moment.id} moment={moment} likesBlocked={snapshot.likesBlocked} onOpen={() => setMomentView(moment)} />
                        ))}
                      </div>
                    )}
                    <DashedAddButton onClick={() => setComposeFamily(true)} label={t("kreis.familyMomentsShare")} />
                  </div>
                )}
              </div>
            </CollapsibleSection>
          ) : (
            <CollapsibleSection
              variant="card"
              title={t("kreis.childrenTitle")}
              subtitle={t("kreis.childrenSummary", { count: snapshot.children.length })}
              leading={<SectionTile icon={Baby} tone="green" />}
              isOpen={kinderOpen}
              onToggle={() => setKinderOpen((v) => !v)}
            >
              <div className="p-4 space-y-3">
                <NoticeBox tone="accent" icon={<ShieldCheck size={18} aria-hidden="true" />}>
                  {t("kreis.childrenSafeSpace")}
                </NoticeBox>
                {snapshot.children.length === 0 ? (
                  <p className="text-xs text-fg-muted">{t("kreis.childrenEmpty")}</p>
                ) : (
                  <>
                    <div className="space-y-2">
                      {snapshot.children.map((child) => (
                        <RealChildCard
                          key={child.childId}
                          child={child}
                          chat={snapshot.safeSpaceChats[child.childId]}
                          onManage={() => onManageChildren(child.childId)}
                          onOpenChat={onOpenGroupChat}
                          shared={childShared[child.childId] && (
                            <SharedRoundSection
                              title={t("kreis.childShared", { name: child.displayName })}
                              content={childShared[child.childId]}
                              proposals={childShared[child.childId].proposals}
                              emptyText={t("kreis.childSharedEmpty")}
                              addEventLabel={t("kreis.childAddEventShort")}
                              addEventAria={t("kreis.childAddEventAria", { name: child.displayName })}
                              addTaskAria={t("kreis.childAddTaskAria", { name: child.displayName })}
                              addListAria={t("kreis.childAddListAria", { name: child.displayName })}
                              onOpenCalendar={onOpenCalendar}
                              onAddEvent={() => onCreateCircleEvent(devicesOfPerson(child.childId))}
                              onAddTask={() => onCreateCircleTask(devicesOfPerson(child.childId))}
                              onAddList={() => onCreateCircleList(devicesOfPerson(child.childId))}
                            />
                          )}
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
                          moments={
                            <div className="border-t border-line px-3 py-2.5 space-y-1.5">
                              <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
                                <Heart size={13} aria-hidden="true" /> {t("kreis.familyMomentsOf", { name: child.displayName })}
                              </h4>
                              {(childMomentsById[child.childId] ?? []).length === 0 ? (
                                <p className="text-xs text-fg-muted">{t("kreis.familyMomentsEmpty", { name: child.displayName })}</p>
                              ) : (
                                <div className="grid grid-cols-2 gap-2">
                                  {(childMomentsById[child.childId] ?? []).slice(0, 4).map((moment) => (
                                    <MomentTile key={moment.id} moment={moment} likesBlocked={snapshot.likesBlocked} onOpen={() => setMomentView(moment)} />
                                  ))}
                                </div>
                              )}
                            </div>
                          }
                        />
                      ))}
                    </div>
                      </>
                )}
              </div>
            </CollapsibleSection>
          )}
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

      {/* Mitglied antippen → Kreis wechseln oder aus den Kreisen nehmen. */}
      <AdaptiveSheet
        open={memberSheet !== null}
        onClose={() => setMemberSheet(null)}
        ariaLabel={memberSheet ? t("kreis.memberSheetAria", { name: memberSheet.entry.name }) : undefined}
      >
        {memberSheet && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <PersonAvatar entry={memberSheet.entry} />
              <div className="min-w-0">
                <DialogTitle className="text-base font-bold text-fg truncate">{memberSheet.entry.name}</DialogTitle>
                <p className="text-xs text-fg-muted">{t("kreis.memberSheetHint")}</p>
              </div>
            </div>
            <RadioCardGroup
              options={CIRCLE_IDS.map((c) => ({
                value: c,
                label: circleLabel(c),
                icon: <UsersRound size={18} aria-hidden="true" />,
              }))}
              value={memberSheet.circle}
              onChange={(v) => {
                assignPersonToCircle(memberSheet.entry, v);
                setMemberSheet(null);
              }}
              ariaLabel={t("kreis.memberCircleAria")}
            />
            <ActionRow
              icon={<UserRound size={18} aria-hidden="true" />}
              iconTone="danger"
              title={t("kreis.memberRemoveTitle")}
              subtitle={t("kreis.memberRemoveHint")}
              actionLabel={t("kreis.memberRemoveAction")}
              actionAriaLabel={t("kreis.memberRemoveAria", { name: memberSheet.entry.name })}
              actionVariant="danger"
              onAction={() => {
                assignPersonToCircle(memberSheet.entry, null);
                setMemberSheet(null);
              }}
            />
          </div>
        )}
      </AdaptiveSheet>

      {/* „+ Zuordnen" → Kontakte in diesen Kreis holen (Sheet bleibt für weitere Tipps offen). */}
      <AdaptiveSheet
        open={assignCircle !== null}
        onClose={() => setAssignCircle(null)}
        ariaLabel={assignCircle ? t("kreis.assignSheetTitle", { circle: circleLabel(assignCircle) }) : undefined}
      >
        {assignCircle !== null && (
          <div className="space-y-3">
            <DialogTitle className="text-base font-bold text-fg">
              {t("kreis.assignSheetTitle", { circle: circleLabel(assignCircle) })}
            </DialogTitle>
            {assignCandidates.length === 0 ? (
              <p className="text-sm text-fg-muted py-2">
                {hasAnyContact ? t("kreis.assignEmpty") : t("kreis.assignNoContacts")}
              </p>
            ) : (
              <div className="space-y-1 max-h-[50vh] overflow-y-auto">
                {assignCandidates.map((p) => {
                  const current = CIRCLE_IDS.filter((c) => p.categories?.includes(c));
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => assignPersonToCircle(p, assignCircle)}
                      aria-label={t("kreis.assignRowAria", { name: p.name, circle: circleLabel(assignCircle) })}
                      className="w-full flex items-center gap-3 px-2 py-2 min-h-[44px] text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <PersonAvatar entry={p} />
                      <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate">{p.name}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-2 text-fg-muted shrink-0">
                        {current.length ? current.map(circleLabel).join(" · ") : t("kreis.noCircleBadge")}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </AdaptiveSheet>

      {/* Gruppe antippen (Kreis-Knopf) → zuordnen, umziehen oder aus dem Kreis nehmen. */}
      <AdaptiveSheet
        open={groupSheet !== null}
        onClose={() => setGroupSheet(null)}
        ariaLabel={groupSheet ? t("kreis.memberSheetAria", { name: groupSheet.name }) : undefined}
      >
        {groupSheet && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <InitialBubble name={groupSheet.name} tone={toneForId(groupSheet.id)} />
              <div className="min-w-0">
                <DialogTitle className="text-base font-bold text-fg truncate">{groupSheet.name}</DialogTitle>
                <p className="text-xs text-fg-muted">{t("kreis.groupSheetHint")}</p>
              </div>
            </div>
            <RadioCardGroup<string>
              options={CIRCLE_IDS.map((c) => ({
                value: c,
                label: circleLabel(c),
                icon: <UsersRound size={18} aria-hidden="true" />,
              }))}
              value={snapshot.groupCircles[groupSheet.id] ?? ""}
              onChange={(v) => {
                setGroupCircle(groupSheet.id, v as CircleId);
                setGroupSheet(null);
              }}
              ariaLabel={t("kreis.memberCircleAria")}
            />
            {snapshot.groupCircles[groupSheet.id] && (
              <ActionRow
                icon={<MessageCircle size={18} aria-hidden="true" />}
                iconTone="danger"
                title={t("kreis.groupRemoveTitle")}
                subtitle={t("kreis.groupRemoveHint")}
                actionLabel={t("kreis.memberRemoveAction")}
                actionAriaLabel={t("kreis.memberRemoveAria", { name: groupSheet.name })}
                actionVariant="danger"
                onAction={() => {
                  removeGroupCircle(groupSheet.id);
                  setGroupSheet(null);
                }}
              />
            )}
          </div>
        )}
      </AdaptiveSheet>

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

      {/* Moment teilen: Text + optionales Foto (komprimiert) an die Kreis-Mitglieder. */}
      {identity && composeCircle !== null && (
        <MomentComposeSheet
          circleLabel={circleLabel(composeCircle)}
          members={membersByCircle[composeCircle]}
          onClose={() => setComposeCircle(null)}
          onShare={(text, photo, video) => {
            const circle = composeCircle;
            const recipients = membersByCircle[circle].map((m) => ({ deviceId: m.id, name: m.name }));
            const moment = addOwnMoment({
              authorDeviceId: identity.deviceId,
              authorName: identity.displayName,
              text,
              photo,
              video,
              recipients,
            });
            window.dispatchEvent(
              new CustomEvent("aregoland-send-moment", {
                detail: { moment, recipientDeviceIds: fanoutTargets(circle) },
              }),
            );
            setComposeCircle(null);
          }}
        />
      )}

      {/* Familien-Momente teilen (11.15): feste Runde (Verwalter + Geschwister),
          keine Auswahl/Abwahl — bewusst auch bei aktiver Kind-Sperre erlaubt,
          die Runde ist die strengste mögliche. */}
      {identity && composeFamily && (
        <MomentComposeSheet
          circleLabel={t("kreis.familyMomentsChild")}
          members={familyRoundPersons}
          onClose={() => setComposeFamily(false)}
          onShare={(text, photo, video) => {
            const recipients = familyRoundPersons.map((m) => ({ deviceId: m.id, name: m.name }));
            const moment = addOwnMoment({
              authorDeviceId: identity.deviceId,
              authorName: identity.displayName,
              text,
              photo,
              video,
              recipients,
            });
            const targets = new Set(familyRoundDevicesByChild[identity.deviceId] ?? []);
            targets.delete(identity.deviceId);
            window.dispatchEvent(
              new CustomEvent("aregoland-send-moment", {
                detail: { moment, recipientDeviceIds: Array.from(targets) },
              }),
            );
            setComposeFamily(false);
          }}
        />
      )}

      {/* „+ Gruppe erstellen" aus der Kreis-Karte — Kreis-Mitglieder vorausgewählt.
          Nach dem Anlegen wird die Gruppe dem Karten-Kreis zugeordnet; announce +
          Chat-Öffnen laufen über denselben App-Pfad wie in Menschen. */}
      {identity && createCircle !== null && (
        <NewGroupModal
          open
          identity={identity}
          initialMemberIds={membersByCircle[createCircle].flatMap((m) =>
            personIndex.devicesOf(m.id).map((d) => d.deviceId).filter((id) => contactIds.has(id)),
          )}
          onClose={() => setCreateCircle(null)}
          onCreated={(groupId) => {
            setGroupCircle(groupId, createCircle);
            setCreateCircle(null);
            onGroupCreated(groupId);
          }}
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
 * Safe-Space-Bereich „Gemeinsam" (11.13): Termine/Aufgaben/Listen einer festen
 * Runde (Kind ↔ Verwalter) kompakt in der Kind-Karte bzw. der Kind-Sicht —
 * bestehende Zeilen-Bausteine, dazu drei Anlege-Aktionen im gestrichelten
 * Anlege-Muster (beim Kind wird aus „Termin" der Verwalter-Vorschlag).
 */
function SharedRoundSection({
  title,
  content,
  proposals,
  emptyText,
  addEventLabel,
  addEventAria,
  addTaskAria,
  addListAria,
  onOpenCalendar,
  onAddEvent,
  onAddTask,
  onAddList,
}: {
  title: string;
  content: { events: { items: CircleEventItem[]; more: number }; tasks: { items: CircleTaskItem[]; more: number }; lists: { items: TaskList[]; more: number }; total: number };
  proposals?: number;
  emptyText: string;
  addEventLabel: string;
  addEventAria: string;
  addTaskAria: string;
  addListAria: string;
  onOpenCalendar: () => void;
  onAddEvent: () => void;
  onAddTask: () => void;
  onAddList: () => void;
}) {
  const { t } = useTranslation();
  const moreTotal = content.events.more + content.tasks.more + content.lists.more;
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
        <CalendarDays size={13} aria-hidden="true" /> {title}
      </h4>
      {proposals !== undefined && proposals > 0 && (
        <button
          type="button"
          onClick={onOpenCalendar}
          className="w-full flex items-center gap-2 px-2.5 py-2 min-h-[44px] rounded-xl bg-accent-soft text-accent text-xs font-semibold text-start hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <CalendarDays size={14} aria-hidden="true" />
          {t("kreis.childProposalsPending", { count: proposals })}
        </button>
      )}
      {content.total === 0 ? (
        <p className="text-xs text-fg-muted">{emptyText}</p>
      ) : (
        <div className="space-y-1">
          {content.events.items.map((item) => (
            <CircleEventRow key={item.key} item={item} onOpen={onOpenCalendar} />
          ))}
          {content.tasks.items.map((item) => (
            <CircleTaskRow key={item.key} item={item} onOpen={onOpenCalendar} />
          ))}
          {content.lists.items.map((l) => (
            <CircleListRow key={l.id} list={l} onOpen={onOpenCalendar} />
          ))}
          {moreTotal > 0 && (
            <button
              type="button"
              onClick={onOpenCalendar}
              className="w-full py-2 min-h-[44px] text-xs font-semibold text-accent text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t("kreis.childSharedMore", { count: moreTotal })}
            </button>
          )}
        </div>
      )}
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={onAddEvent}
          aria-label={addEventAria}
          className="flex-1 min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          + {addEventLabel}
        </button>
        <button
          type="button"
          onClick={onAddTask}
          aria-label={addTaskAria}
          className="flex-1 min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          + {t("kreis.childAddTaskShort")}
        </button>
        <button
          type="button"
          onClick={onAddList}
          aria-label={addListAria}
          className="flex-1 min-h-[44px] px-2 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          + {t("kreis.childAddListShort")}
        </button>
      </div>
    </div>
  );
}

/** Verknüpftes Kind (echt): Name + Geschützt; Direkt-Chat (Safe-Space) + Verwalten. */
function RealChildCard({ child, chat, onManage, onOpenChat, shared, money, moments }: { child: CachedLinkedChild; chat?: PersistedChat; onManage: () => void; onOpenChat: (chat: PersistedChat) => void; shared?: ReactNode; money?: ReactNode; moments?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
      <div className="flex items-center gap-3 px-3 py-3">
        <InitialBubble name={child.displayName} tone={toneForId(child.childId)} />
        <div className="flex-1 min-w-0">
          <span className="block text-sm font-bold text-fg truncate">{child.displayName}</span>
          <span className="flex items-center gap-1 text-[11px] text-icon-green">
            <ShieldCheck size={12} aria-hidden="true" /> {t("kreis.childProtected")}
          </span>
        </div>
      </div>
      <div className="flex items-center border-t border-line">
        <button
          type="button"
          onClick={() => chat && onOpenChat(chat)}
          disabled={!chat}
          aria-label={t("kreis.childDirectChatAria", { name: child.displayName })}
          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 min-h-[44px] text-xs font-medium text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
        >
          <MessageCircle size={16} aria-hidden="true" /> {t("kreis.childDirectChat")}
          {chat && chat.unreadCount > 0 && (
            <span aria-hidden="true" className="min-w-[18px] h-[18px] px-1 flex items-center justify-center bg-accent text-accent-fg text-[10px] font-bold rounded-full">
              {chat.unreadCount}
            </span>
          )}
        </button>
        <span className="w-px self-stretch bg-line" aria-hidden="true" />
        <button
          type="button"
          onClick={onManage}
          aria-label={t("kreis.childManageAria", { name: child.displayName })}
          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 min-h-[44px] text-xs font-medium text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Settings2 size={16} aria-hidden="true" /> {t("kreis.childManage")}
        </button>
      </div>
      {shared}
      {money}
      {moments}
    </div>
  );
}

/** Verwalter-Zeile in der Kind-Sicht (Name über den kanonischen Resolver). */
function GuardianRow({ deviceId }: { deviceId: string }) {
  const name = resolveSenderDisplayName(deviceId);
  return (
    <div className="flex items-center gap-3 py-2 min-h-[44px]">
      <InitialBubble name={name} tone={toneForId(deviceId)} />
      <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate">{name}</span>
    </div>
  );
}

/** Inhalt einer aufgeklappten Kreis-Karte: Mitglieder + Gruppen (echt), Rest Vorschau. */
function CircleCardBody({
  members,
  groups,
  events,
  tasks,
  lists,
  moments,
  likesBlocked,
  onOpenMoment,
  onComposeMoment,
  onOpenMember,
  onOpenAssign,
  onOpenGroupChat,
  onChangeGroupCircle,
  onOpenCalendar,
  onAddEvent,
  onAddTask,
  onAddList,
  onStartCall,
}: {
  members: MenschenEntry[];
  groups: PersistedChat[];
  events: { items: CircleEventItem[]; more: number };
  tasks: { items: CircleTaskItem[]; more: number };
  lists: { items: TaskList[]; more: number };
  moments: { items: Moment[]; more: number };
  likesBlocked: boolean;
  onOpenMoment: (moment: Moment) => void;
  /** undefined = Teilen gesperrt (keine Identität / Kind-Sperre) → Knopf ausgeblendet. */
  onComposeMoment?: () => void;
  onOpenMember: (entry: MenschenEntry) => void;
  onOpenAssign: () => void;
  onOpenGroupChat: (chat: PersistedChat) => void;
  onChangeGroupCircle: (chat: PersistedChat) => void;
  /** undefined = Anlegen gesperrt (keine Identität / Kind-Sperre) → Knopf ausgeblendet. */
  onOpenCalendar: () => void;
  onAddEvent: () => void;
  onAddTask: () => void;
  onAddList: () => void;
  onStartCall: (mediaType: "audio" | "video") => void;
}) {
  const { t } = useTranslation();

  return (
    <div>
      {/* Mitglieder-Stapel (echt) + Gruppen-Anruf (Ton/Video, echt — Mesh bis 8) */}
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="flex -space-x-2" aria-hidden="true">
          {members.slice(0, 5).map((m) => (
            <PersonAvatar key={m.id} entry={m} size="sm" ring />
          ))}
          {members.length > 5 && (
            <span className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 bg-surface-2 text-fg-muted ring-2 ring-surface">
              +{members.length - 5}
            </span>
          )}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => onStartCall("audio")}
          aria-label={t("kreis.callGroupAria")}
          className="w-11 h-11 flex items-center justify-center rounded-full bg-accent-soft text-accent hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Phone size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onStartCall("video")}
          aria-label={t("kreis.videoGroupAria")}
          className="w-11 h-11 flex items-center justify-center rounded-full bg-accent-soft text-accent hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Video size={18} aria-hidden="true" />
        </button>
      </div>

      {/* Mitglieder — echt: aus den Kontakt-Kategorien, Zuordnung per Tipp. */}
      <CardSection icon={UsersRound} title={t("kreis.membersHeading")}>
        {members.length === 0 ? (
          <p className="text-xs text-fg-muted py-1">{t("kreis.emptyCircle")}</p>
        ) : (
          <div className="space-y-1">
            {members.map((m) => (
              <MemberRow key={m.id} entry={m} onOpen={() => onOpenMember(m)} />
            ))}
          </div>
        )}
        <DashedAddButton onClick={onOpenAssign} label={t("kreis.assignMember")} />
      </CardSection>

      {/* Gruppen-Chats — echt: dem Kreis zugeordnete Gruppen, Tap öffnet den Chat. */}
      <CardSection icon={MessageCircle} title={t("kreis.chatsHeading")}>
        {groups.length === 0 ? (
          <p className="text-xs text-fg-muted py-1">{t("kreis.chatsEmpty")}</p>
        ) : (
          <div className="space-y-1">
            {groups.map((chat) => (
              <GroupChatRow
                key={chat.id}
                chat={chat}
                onOpen={() => onOpenGroupChat(chat)}
                onChangeCircle={() => onChangeGroupCircle(chat)}
              />
            ))}
          </div>
        )}
      </CardSection>

      {/* Termine — echt: bestehende Kalender-Mechanik, auf den Kreis gefiltert. */}
      <CardSection icon={CalendarDays} title={t("kreis.eventsHeading")} onAdd={onAddEvent} addLabel={t("kreis.addEvent")}>
        {events.items.length === 0 ? (
          <p className="text-xs text-fg-muted py-1">{t("kreis.eventsEmpty")}</p>
        ) : (
          <div className="space-y-1">
            {events.items.map((item) => (
              <CircleEventRow key={item.key} item={item} onOpen={onOpenCalendar} />
            ))}
            {events.more > 0 && (
              <button
                type="button"
                onClick={onOpenCalendar}
                className="w-full py-2 min-h-[44px] text-xs font-semibold text-accent text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {t("kreis.moreEvents", { count: events.more })}
              </button>
            )}
          </div>
        )}
      </CardSection>

      {/* Aufgaben — echt: geteilte Aufgaben mit Kreis-Mitgliedern (Pro-Person-Status). */}
      <CardSection icon={ListChecks} title={t("kreis.tasksHeading")} onAdd={onAddTask} addLabel={t("kreis.addTask")}>
        {tasks.items.length === 0 ? (
          <p className="text-xs text-fg-muted py-1">{t("kreis.tasksEmpty")}</p>
        ) : (
          <div className="space-y-1">
            {tasks.items.map((item) => (
              <CircleTaskRow key={item.key} item={item} onOpen={onOpenCalendar} />
            ))}
            {tasks.more > 0 && (
              <button
                type="button"
                onClick={onOpenCalendar}
                className="w-full py-2 min-h-[44px] text-xs font-semibold text-accent text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {t("kreis.moreTasks", { count: tasks.more })}
              </button>
            )}
          </div>
        )}
      </CardSection>

      {/* Listen — echt: geteilte Listen mit Kreis-Mitgliedern (Item-Status pro Person). */}
      <CardSection icon={ShoppingCart} title={t("kreis.listsHeading")} onAdd={onAddList} addLabel={t("kreis.addList")}>
        {lists.items.length === 0 ? (
          <p className="text-xs text-fg-muted py-1">{t("kreis.listsEmpty")}</p>
        ) : (
          <div className="space-y-1">
            {lists.items.map((l) => (
              <CircleListRow key={l.id} list={l} onOpen={onOpenCalendar} />
            ))}
            {lists.more > 0 && (
              <button
                type="button"
                onClick={onOpenCalendar}
                className="w-full py-2 min-h-[44px] text-xs font-semibold text-accent text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {t("kreis.moreLists", { count: lists.more })}
              </button>
            )}
          </div>
        )}
      </CardSection>

      {/* Momente — echt: privater Kreis-Feed (P2P an die Empfänger, kein Server). */}
      <CardSection
        icon={Heart}
        title={t("kreis.momentsHeading")}
        onAdd={onComposeMoment}
        addLabel={onComposeMoment ? t("kreis.addMoment") : undefined}
      >
        {moments.items.length === 0 ? (
          <p className="text-xs text-fg-muted py-1">{t("kreis.momentsEmpty")}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              {moments.items.map((moment) => (
                <MomentTile key={moment.id} moment={moment} likesBlocked={likesBlocked} onOpen={() => onOpenMoment(moment)} />
              ))}
            </div>
            {moments.more > 0 && (
              <p className="pt-2 text-xs font-semibold text-fg-muted">{t("kreis.moreMoments", { count: moments.more })}</p>
            )}
          </>
        )}
      </CardSection>
    </div>
  );
}

/** Ein beschrifteter Bereich in der Kreis-Karte (Icon + Titel + optional „+"). */
function CardSection({
  icon: Icon,
  title,
  children,
  onAdd,
  addLabel,
  badge,
}: {
  icon: typeof Heart;
  title: string;
  children: ReactNode;
  onAdd?: () => void;
  addLabel?: string;
  /** Kleines Kennzeichen neben dem Titel (z.B. Sichtbarkeits-Hinweis „Für alle"). */
  badge?: ReactNode;
}) {
  return (
    <div className="px-4 py-3 border-t border-line">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-fg-muted">
          <Icon size={14} aria-hidden="true" /> {title}
          {badge}
        </h3>
        {onAdd && addLabel && (
          <button
            type="button"
            onClick={onAdd}
            aria-label={addLabel}
            className="w-11 h-11 -my-2.5 -me-1.5 flex items-center justify-center rounded-full text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      {children}
    </div>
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

/** Mitglieder-Zeile (echt): Avatar + Name, Tipp öffnet die Kreis-Zuordnung. */
function MemberRow({ entry, onOpen }: { entry: MenschenEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.memberRowAria", { name: entry.name })}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <PersonAvatar entry={entry} />
      <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate">{entry.name}</span>
    </button>
  );
}

/** Initialen-Blase für Vorschau-Namen (Beispiel-Daten ohne echten Kontakt). */
function InitialBubble({ name, tone, size = "md" }: { name: string; tone: string; size?: "sm" | "md" }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-sm";
  return (
    <span aria-hidden="true" className={`${cls} rounded-full flex items-center justify-center font-bold shrink-0 ${tone}`}>
      {name.charAt(0)}
    </span>
  );
}

/**
 * Gruppen-Chat-Zeile (echt): Zeile öffnet den Chat; der Kreis-Knopf rechts ist
 * ein zweites Tap-Ziel (EntityCard-Muster, keine verschachtelten Buttons) und
 * öffnet die Kreis-Zuordnung der Gruppe.
 */
function GroupChatRow({ chat, onOpen, onChangeCircle }: { chat: PersistedChat; onOpen: () => void; onChangeCircle?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1 rounded-lg hover:bg-surface-2 transition-colors">
      <button
        type="button"
        onClick={onOpen}
        className="flex-1 min-w-0 flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label={t("kreis.openChatAria", { name: chat.name, count: chat.unreadCount })}
      >
        {chat.avatarUrl ? (
          <img src={chat.avatarUrl} alt="" aria-hidden="true" className="w-9 h-9 rounded-full object-cover shrink-0" />
        ) : (
          <InitialBubble name={chat.name} tone={toneForId(chat.id)} />
        )}
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-fg truncate">{chat.name}</span>
          {chat.lastMessage && <span className="block text-xs text-fg-muted truncate">{chat.lastMessage}</span>}
        </span>
        {chat.unreadCount > 0 && (
          <span aria-hidden="true" className="min-w-[22px] h-[22px] px-1.5 flex items-center justify-center bg-accent text-accent-fg text-xs font-bold rounded-full shrink-0">
            {chat.unreadCount}
          </span>
        )}
      </button>
      {onChangeCircle && (
        <button
          type="button"
          onClick={onChangeCircle}
          aria-label={t("kreis.memberRowAria", { name: chat.name })}
          className="w-11 h-11 flex items-center justify-center rounded-full text-fg-muted hover:text-accent shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <UsersRound size={16} aria-hidden="true" />
        </button>
      )}
    </div>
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
            <Play size={18} className="text-white ms-0.5" />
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
  circleLabel,
  members,
  onClose,
  onShare,
}: {
  circleLabel: string;
  members: AvatarPerson[];
  onClose: () => void;
  onShare: (text: string, photo?: string, video?: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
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
              className="absolute top-2 end-2 w-11 h-11 flex items-center justify-center rounded-full bg-black/60 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
        <Button block disabled={!canShare} onClick={() => onShare(text.trim(), photo, video)}>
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
