import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Baby,
  CalendarDays,
  CheckCircle2,
  Circle,
  Heart,
  ListChecks,
  MessageCircle,
  Phone,
  PiggyBank,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  UsersRound,
  Video,
} from "lucide-react";
import AppHeader from "./AppHeader";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import NoticeBox from "./NoticeBox";
import { showAppToast } from "@/app/lib/app-toast";

/**
 * 609 — Kreis (Prototyp, Variante B „Kreis-Karten"). Privater Raum für Familie
 * & enge Freunde. Aras hat nach dem Varianten-Vergleich B gewählt und
 * verfeinert (609f/609i): jede Kreis-Karte ist zuklappbar (Überblick über alle
 * Kreise auf einen Blick), und jeder Kreis bündelt Gruppen-Chats, Momente
 * (privater Feed), Termine, Aufgaben, geteilte Listen und einen Gruppen-Anruf
 * (Ton + Video). Termine/Aufgaben zeigen sichtbar, WER beteiligt ist (z.B. eine
 * Aufgabe an ein Kind) — alle sehen sie, zugeordnet ist sie nur an einzelne.
 *
 * Diese Fassung ist NUR ZUM ANSEHEN: alle Daten sind ausgedacht, keine echte
 * Datenanbindung, kein Storage. Jeder Knopf zeigt denselben Prototyp-Hinweis.
 */

type CircleId = "family" | "friends";

interface MockMember {
  name: string;
  circle: CircleId;
  /** Palette-Soft-Ton für die Initialen-Blase (Icon-Palette 0.1.2). */
  tone: string;
}

interface MockChat {
  id: string;
  name: string;
  circle: CircleId;
  last: string;
  unread: number;
}

/* Basis-Einträge ohne Kreis-Bezug — gleiche Zeilen-Bausteine für Kreis-Karten
 * UND den Kinder-Bereich (609ah: Kinder bekommen dieselben Bereiche). */

interface PostEntry {
  id: string;
  author: string;
  when: string;
  text: string;
  /** Medien-Platzhalter: Emoji statt echtem Bild/Video (Mock). */
  media?: { kind: "photo" | "short"; emoji: string };
  hearts: number;
}

interface MockPost extends PostEntry {
  circle: CircleId;
}

/** Zuordnung: an alle (`"all"`) oder an einen bestimmten Menschen (Name). */
type Assignee = "all" | string;

interface EventEntry {
  id: string;
  title: string;
  when: string;
  assignee: Assignee;
}

interface MockEvent extends EventEntry {
  circle: CircleId;
}

interface TaskEntry {
  id: string;
  title: string;
  assignee: Assignee;
  done: boolean;
}

interface MockTask extends TaskEntry {
  circle: CircleId;
}

interface ListEntry {
  id: string;
  name: string;
  itemCount: number;
}

interface MockList extends ListEntry {
  circle: CircleId;
}

/**
 * 609 (Schritt W) — Kind im geschützten „Kinder"-Bereich. Anders als die Kreise:
 * ein abgeschirmter Safe Space, in dem NUR das Kind und seine Verwalter (Eltern,
 * Oma/Opa, Betreuung) direkt reden — kein anderes Kreis-Mitglied ist einbezogen.
 */
interface MockChild {
  id: string;
  name: string;
  age: number;
  /** Verwalter des Kindes (Eltern, Großeltern, Heim-Personal). */
  guardians: string[];
  tone: string;
  /** Ungelesene im geschützten Direkt-Raum. */
  unread: number;
  /** Taschengeld-Mock (609ac, Support #81): aktuelles Guthaben + wiederkehrender Betrag. */
  pocketMoney: { balance: string; weekly: string; nextPayment: string };
}

// Beispiel-Daten (ausgedacht, kein UI-Text — echte Inhalte kämen von Nutzern).
const MOCK_MEMBERS: MockMember[] = [
  { name: "Mama", circle: "family", tone: "bg-icon-pink-soft text-icon-pink" },
  { name: "Papa", circle: "family", tone: "bg-icon-teal-soft text-icon-teal" },
  { name: "Oma Ute", circle: "family", tone: "bg-icon-violet-soft text-icon-violet" },
  { name: "Opa Karl", circle: "family", tone: "bg-icon-green-soft text-icon-green" },
  { name: "Lena", circle: "family", tone: "bg-icon-amber-soft text-icon-amber" },
  { name: "Ben", circle: "friends", tone: "bg-icon-cyan-soft text-icon-cyan" },
  { name: "Clara", circle: "friends", tone: "bg-icon-indigo-soft text-icon-indigo" },
  { name: "Jonas", circle: "friends", tone: "bg-icon-amber-soft text-icon-amber" },
  { name: "Mia", circle: "friends", tone: "bg-icon-pink-soft text-icon-pink" },
];

const MOCK_CHATS: MockChat[] = [
  { id: "c1", name: "Familien-Chat", circle: "family", last: "Papa: Bin um 6 zu Hause", unread: 3 },
  { id: "c2", name: "Wochenend-Planung", circle: "family", last: "Oma Ute: Sonntag gibt es Kuchen!", unread: 1 },
  { id: "c3", name: "Fußball-Truppe", circle: "friends", last: "Jonas: Training fällt heute aus", unread: 0 },
  { id: "c4", name: "Klassenfahrt", circle: "friends", last: "Clara: Denkt an die Zettel!", unread: 2 },
];

const MOCK_POSTS: MockPost[] = [
  { id: "p1", author: "Oma Ute", circle: "family", when: "vor 2 Std", text: "Der Apfelkuchen ist fertig — wer kommt Sonntag vorbei?", media: { kind: "photo", emoji: "🍰" }, hearts: 6 },
  { id: "p3", author: "Mama", circle: "family", when: "gestern", text: "Unser Ausflug an den See.", media: { kind: "photo", emoji: "🏞️" }, hearts: 8 },
  { id: "p2", author: "Ben", circle: "friends", when: "vor 3 Std", text: "Neuer Trick im Skatepark!", media: { kind: "short", emoji: "🛹" }, hearts: 4 },
  { id: "p4", author: "Mia", circle: "friends", when: "gestern", text: "Wer hat Lust auf Kino am Freitag?", hearts: 3 },
];

const MOCK_EVENTS: MockEvent[] = [
  { id: "e1", title: "Omas Geburtstag", circle: "family", when: "So, 15 Uhr", assignee: "all" },
  { id: "e2", title: "Zahnarzt", circle: "family", when: "Di, 9 Uhr", assignee: "Lena" },
  { id: "e3", title: "Kinoabend", circle: "friends", when: "Fr, 20 Uhr", assignee: "all" },
  { id: "e4", title: "Fußballturnier", circle: "friends", when: "Sa, 10 Uhr", assignee: "Jonas" },
];

const MOCK_TASKS: MockTask[] = [
  { id: "t1", title: "Zimmer aufräumen", circle: "family", assignee: "Lena", done: false },
  { id: "t2", title: "Getränke besorgen", circle: "family", assignee: "Papa", done: true },
  { id: "t3", title: "Tickets kaufen", circle: "friends", assignee: "Jonas", done: false },
];

const MOCK_LISTS: MockList[] = [
  { id: "l1", name: "Einkauf", circle: "family", itemCount: 12 },
  { id: "l2", name: "Für die Schule", circle: "family", itemCount: 5 },
  { id: "l3", name: "Party-Besorgungen", circle: "friends", itemCount: 8 },
];

const MOCK_CHILDREN: MockChild[] = [
  { id: "k1", name: "Lena", age: 8, guardians: ["Mama", "Papa", "Oma Ute"], tone: "bg-icon-amber-soft text-icon-amber", unread: 2, pocketMoney: { balance: "12,50 €", weekly: "5,00 €", nextPayment: "Mo" } },
  { id: "k2", name: "Max", age: 6, guardians: ["Mama", "Papa"], tone: "bg-icon-cyan-soft text-icon-cyan", unread: 0, pocketMoney: { balance: "6,00 €", weekly: "3,00 €", nextPayment: "Mo" } },
];

/**
 * 609ah — Bereiche je Kind. Termine/Aufgaben/Listen leben im GESCHÜTZTEN Rahmen
 * (nur Kind + seine Verwalter). Die Momente sind bewusst anders: das Kind teilt
 * sie „für alle" (Aras 609ag) — breit sichtbar, nicht abgeschirmt.
 */
const MOCK_CHILD_CONTENT: Record<string, { events: EventEntry[]; tasks: TaskEntry[]; lists: ListEntry[]; posts: PostEntry[] }> = {
  k1: {
    events: [
      { id: "ke1", title: "Schwimmkurs", when: "Mi, 16 Uhr", assignee: "Mama" },
      { id: "ke2", title: "Schulfest", when: "Fr, 14 Uhr", assignee: "all" },
    ],
    tasks: [
      { id: "kt1", title: "Mathe-Hausaufgaben", assignee: "Lena", done: false },
      { id: "kt2", title: "Bücherei-Buch zurückgeben", assignee: "Oma Ute", done: true },
    ],
    lists: [{ id: "kl1", name: "Schulsachen", itemCount: 4 }],
    posts: [
      { id: "kp1", author: "Lena", when: "vor 1 Std", text: "Mein Bild vom Ausflug!", media: { kind: "photo", emoji: "🎨" }, hearts: 5 },
      { id: "kp2", author: "Lena", when: "gestern", text: "Unser Baumhaus ist fertig!", media: { kind: "photo", emoji: "🌳" }, hearts: 7 },
    ],
  },
  k2: {
    events: [{ id: "ke3", title: "Kinderarzt", when: "Do, 10 Uhr", assignee: "Papa" }],
    tasks: [{ id: "kt3", title: "Spielzeug aufräumen", assignee: "Max", done: false }],
    lists: [{ id: "kl2", name: "Wunschzettel", itemCount: 7 }],
    posts: [
      { id: "kp3", author: "Max", when: "vor 2 Std", text: "Mein größter Turm!", media: { kind: "photo", emoji: "🧱" }, hearts: 4 },
    ],
  },
};

const CIRCLE_TONE: Record<CircleId, string> = {
  family: "bg-icon-pink-soft text-icon-pink",
  friends: "bg-icon-teal-soft text-icon-teal",
};

interface KreisScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function KreisScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: KreisScreenProps) {
  const { t } = useTranslation();
  // Familie zuerst offen, Freunde + Kinder zu — zeigt beides: Überblick (zu) + Details (auf).
  const [open, setOpen] = useState<Record<CircleId, boolean>>({ family: true, friends: false });
  const [kinderOpen, setKinderOpen] = useState(false);

  // Jede Aktion im Prototyp führt zum selben Hinweis: nur zum Anschauen.
  const mockAction = () => {
    showAppToast({ text: t("kreis.prototypeToast"), type: "info", durationMs: 2500 });
  };

  const circles: CircleId[] = ["family", "friends"];

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans overflow-hidden">
      <AppHeader
        title={t("kreis.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="max-w-2xl mx-auto space-y-3 pb-8">
          <NoticeBox tone="info">{t("kreis.mockNotice")}</NoticeBox>

          {circles.map((circle) => {
            const members = MOCK_MEMBERS.filter((m) => m.circle === circle);
            const chats = MOCK_CHATS.filter((c) => c.circle === circle);
            const label = t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends");
            return (
              <CollapsibleSection
                key={circle}
                variant="card"
                title={label}
                subtitle={t("kreis.cardSummary", { members: members.length, groups: chats.length })}
                leading={<SectionTile icon={UsersRound} tone={circle === "family" ? "pink" : "teal"} />}
                isOpen={open[circle]}
                onToggle={() => setOpen((s) => ({ ...s, [circle]: !s[circle] }))}
              >
                <CircleCardBody circle={circle} onMockAction={mockAction} />
              </CollapsibleSection>
            );
          })}

          {/* Kinder — eigener, geschützter Bereich (Safe Space), anders als die Kreise. */}
          <CollapsibleSection
            variant="card"
            title={t("kreis.childrenTitle")}
            subtitle={t("kreis.childrenSummary", { count: MOCK_CHILDREN.length })}
            leading={<SectionTile icon={Baby} tone="green" />}
            isOpen={kinderOpen}
            onToggle={() => setKinderOpen((v) => !v)}
          >
            <KinderCardBody onMockAction={mockAction} />
          </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}

/**
 * Inhalt des geschützten „Kinder"-Bereichs. Je Kind ein abgeschirmter Direkt-Raum
 * (Kind + seine Verwalter), plus der warm gerahmte Einstieg „Kind hinzufügen"
 * (heute in Mein Konto → Familie). Kein Verwalter-Admin-Ton.
 */
function KinderCardBody({ onMockAction }: { onMockAction: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="p-4 space-y-3">
      <NoticeBox tone="accent" icon={<ShieldCheck size={18} aria-hidden="true" />}>
        {t("kreis.childrenSafeSpace")}
      </NoticeBox>

      <div className="space-y-2">
        {MOCK_CHILDREN.map((child) => (
          <ChildCard key={child.id} child={child} onMockAction={onMockAction} />
        ))}
      </div>

      <button
        type="button"
        onClick={onMockAction}
        aria-label={t("kreis.addChild")}
        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-2xl border border-dashed border-gray-700 text-sm font-semibold text-blue-400 hover:text-blue-300 hover:border-gray-600 hover:bg-gray-800/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <Plus size={18} aria-hidden="true" /> {t("kreis.addChild")}
      </button>
    </div>
  );
}

/** Ein Kind im Safe Space: Name/Alter + „Geschützt", Verwalter, Direkt-Chat + Verwalten. */
function ChildCard({ child, onMockAction }: { child: MockChild; onMockAction: () => void }) {
  const { t } = useTranslation();
  const content = MOCK_CHILD_CONTENT[child.id] ?? { events: [], tasks: [], lists: [], posts: [] };
  return (
    <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
      <div className="flex items-center gap-3 px-3 py-3">
        <InitialBubble name={child.name} tone={child.tone} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-white truncate">{child.name}</span>
            <span className="text-xs text-gray-400">{t("kreis.childAge", { age: child.age })}</span>
          </div>
          <span className="flex items-center gap-1 text-[11px] text-icon-green">
            <ShieldCheck size={12} aria-hidden="true" /> {t("kreis.childProtected")}
          </span>
        </div>
      </div>

      {/* Verwalter des Kindes (Eltern, Oma/Opa, Betreuung) */}
      <div className="flex items-center gap-2 px-3 pb-3">
        <span className="text-[11px] text-gray-400 shrink-0">{t("kreis.childGuardians")}</span>
        <span className="flex -space-x-2" aria-hidden="true">
          {child.guardians.map((g) => {
            const m = MOCK_MEMBERS.find((mm) => mm.name === g);
            return <InitialBubble key={g} name={g} tone={`${m?.tone ?? "bg-surface text-fg-muted"} ring-2 ring-surface-2`} size="sm" />;
          })}
        </span>
        <span className="text-[11px] text-gray-400 truncate">{child.guardians.join(", ")}</span>
      </div>

      {/* Taschengeld (609ac, Mock): Guthaben + wiederkehrender Betrag, antippbar. */}
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={onMockAction}
          aria-label={t("kreis.pocketMoneyAria", { name: child.name, balance: child.pocketMoney.balance })}
          className="w-full flex items-center gap-3 p-2.5 min-h-[44px] rounded-xl bg-icon-green-soft text-start hover:bg-icon-green-soft/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-icon-green-solid text-white shrink-0" aria-hidden="true">
            <PiggyBank size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-xs font-semibold text-icon-green">{t("kreis.pocketMoney")}</span>
            <span className="block text-[11px] text-gray-400 truncate">
              {t("kreis.pocketMoneyWeekly", { amount: child.pocketMoney.weekly, day: child.pocketMoney.nextPayment })}
            </span>
          </span>
          <span className="text-base font-bold text-white shrink-0">{child.pocketMoney.balance}</span>
        </button>
      </div>

      {/* 609ah: Termine/Aufgaben/Listen im geschützten Rahmen (nur Kind + Verwalter). */}
      <CardSection icon={CalendarDays} title={t("kreis.eventsHeading")} onAdd={onMockAction} addLabel={t("kreis.addEvent")}>
        <div className="space-y-1">
          {content.events.map((e) => (
            <EventRow key={e.id} event={e} onOpen={onMockAction} />
          ))}
        </div>
      </CardSection>

      <CardSection icon={ListChecks} title={t("kreis.tasksHeading")} onAdd={onMockAction} addLabel={t("kreis.addTask")}>
        <div className="space-y-1">
          {content.tasks.map((tk) => (
            <TaskRow key={tk.id} task={tk} onOpen={onMockAction} />
          ))}
        </div>
      </CardSection>

      <CardSection icon={ShoppingCart} title={t("kreis.listsHeading")} onAdd={onMockAction} addLabel={t("kreis.addList")}>
        <div className="space-y-1">
          {content.lists.map((l) => (
            <ListRow key={l.id} list={l} onOpen={onMockAction} />
          ))}
        </div>
      </CardSection>

      {/* 609ah/609ag: Momente des Kindes — bewusst NICHT abgeschirmt, das Kind
          teilt „für alle". Der Badge macht den Unterschied zum Rest sichtbar. */}
      <CardSection
        icon={Heart}
        title={t("kreis.momentsHeading")}
        badge={
          <span className="normal-case tracking-normal px-2 py-0.5 rounded-full text-[10px] font-semibold bg-icon-teal-soft text-icon-teal">
            {t("kreis.forEveryone")}
          </span>
        }
        onAdd={onMockAction}
        addLabel={t("kreis.addMoment")}
      >
        <div className="grid grid-cols-2 gap-2">
          {content.posts.map((post) => (
            <PostTile key={post.id} post={post} onOpen={onMockAction} />
          ))}
        </div>
      </CardSection>

      <div className="flex items-center border-t border-line">
        <button
          type="button"
          onClick={onMockAction}
          aria-label={t("kreis.childDirectChatAria", { name: child.name, count: child.unread })}
          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 min-h-[44px] text-xs font-medium text-gray-200 hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <MessageCircle size={16} aria-hidden="true" /> {t("kreis.childDirectChat")}
          {child.unread > 0 && (
            <span aria-hidden="true" className="min-w-[18px] h-[18px] px-1 flex items-center justify-center bg-accent text-accent-fg text-[10px] font-bold rounded-full">
              {child.unread}
            </span>
          )}
        </button>
        <span className="w-px self-stretch bg-line" aria-hidden="true" />
        <button
          type="button"
          onClick={onMockAction}
          aria-label={t("kreis.childManageAria", { name: child.name })}
          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 min-h-[44px] text-xs font-medium text-gray-200 hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <Settings2 size={16} aria-hidden="true" /> {t("kreis.childManage")}
        </button>
      </div>
    </div>
  );
}

/** Inhalt einer aufgeklappten Kreis-Karte: Mitglieder + Anruf, dann alle Bereiche. */
function CircleCardBody({ circle, onMockAction }: { circle: CircleId; onMockAction: () => void }) {
  const { t } = useTranslation();
  const members = MOCK_MEMBERS.filter((m) => m.circle === circle);
  const chats = MOCK_CHATS.filter((c) => c.circle === circle);
  const posts = MOCK_POSTS.filter((p) => p.circle === circle);
  const events = MOCK_EVENTS.filter((e) => e.circle === circle);
  const tasks = MOCK_TASKS.filter((tk) => tk.circle === circle);
  const lists = MOCK_LISTS.filter((l) => l.circle === circle);

  return (
    <div>
      {/* Mitglieder-Stapel + Gruppen-Anruf (Ton/Video) */}
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="flex -space-x-2" aria-hidden="true">
          {members.slice(0, 5).map((m) => (
            <InitialBubble key={m.name} name={m.name} tone={`${m.tone} ring-2 ring-surface`} size="sm" />
          ))}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onMockAction}
          aria-label={t("kreis.callGroupAria")}
          className="w-11 h-11 flex items-center justify-center rounded-full bg-accent-soft text-accent hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Phone size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onMockAction}
          aria-label={t("kreis.videoGroupAria")}
          className="w-11 h-11 flex items-center justify-center rounded-full bg-accent-soft text-accent hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Video size={18} aria-hidden="true" />
        </button>
      </div>

      {/* Gruppen-Chats */}
      <CardSection icon={MessageCircle} title={t("kreis.chatsHeading")}>
        <div className="space-y-1">
          {chats.map((chat) => (
            <ChatRow key={chat.id} chat={chat} onOpen={onMockAction} />
          ))}
        </div>
        <CreateGroupButton onClick={onMockAction} />
      </CardSection>

      {/* Termine */}
      <CardSection icon={CalendarDays} title={t("kreis.eventsHeading")} onAdd={onMockAction} addLabel={t("kreis.addEvent")}>
        <div className="space-y-1">
          {events.map((e) => (
            <EventRow key={e.id} event={e} onOpen={onMockAction} />
          ))}
        </div>
      </CardSection>

      {/* Aufgaben */}
      <CardSection icon={ListChecks} title={t("kreis.tasksHeading")} onAdd={onMockAction} addLabel={t("kreis.addTask")}>
        <div className="space-y-1">
          {tasks.map((tk) => (
            <TaskRow key={tk.id} task={tk} onOpen={onMockAction} />
          ))}
        </div>
      </CardSection>

      {/* Listen */}
      <CardSection icon={ShoppingCart} title={t("kreis.listsHeading")} onAdd={onMockAction} addLabel={t("kreis.addList")}>
        <div className="space-y-1">
          {lists.map((l) => (
            <ListRow key={l.id} list={l} onOpen={onMockAction} />
          ))}
        </div>
      </CardSection>

      {/* Momente (privater Feed) */}
      <CardSection icon={Heart} title={t("kreis.momentsHeading")}>
        <div className="grid grid-cols-2 gap-2">
          {posts.map((post) => (
            <PostTile key={post.id} post={post} onOpen={onMockAction} />
          ))}
        </div>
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
            className="w-8 h-8 -my-1 flex items-center justify-center rounded-full text-blue-400 hover:text-blue-300 hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Initialen-Blase als Avatar-Platzhalter (Mock — echte Avatare kämen später). */
function InitialBubble({ name, tone, size = "md" }: { name: string; tone: string; size?: "sm" | "md" }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-sm";
  return (
    <span aria-hidden="true" className={`${cls} rounded-full flex items-center justify-center font-bold shrink-0 ${tone}`}>
      {name.charAt(0)}
    </span>
  );
}

/** Zuordnungs-Anzeige: „Alle" als Badge oder eine Person mit Initialen-Blase. */
function AssigneeTag({ assignee }: { assignee: Assignee }) {
  const { t } = useTranslation();
  if (assignee === "all") {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-2 text-fg-muted shrink-0">
        {t("kreis.assignedAll")}
      </span>
    );
  }
  // Ton aus Kreis-Mitgliedern oder Kindern auflösen (Kinder wie Max stehen
  // nicht in MOCK_MEMBERS, tragen ihren Ton aber selbst).
  const tone =
    MOCK_MEMBERS.find((m) => m.name === assignee)?.tone ??
    MOCK_CHILDREN.find((c) => c.name === assignee)?.tone ??
    "bg-surface-2 text-fg-muted";
  return (
    <span className="flex items-center gap-1 shrink-0">
      <InitialBubble name={assignee} tone={tone} size="sm" />
      <span className="text-[11px] text-fg-muted">{assignee}</span>
    </span>
  );
}

function ChatRow({ chat, onOpen }: { chat: MockChat; onOpen: () => void }) {
  const { t } = useTranslation();
  const member = MOCK_MEMBERS.find((m) => m.circle === chat.circle) ?? MOCK_MEMBERS[0];
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label={t("kreis.openChatAria", { name: chat.name, count: chat.unread })}
    >
      <InitialBubble name={chat.name} tone={member.tone} />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold text-white truncate">{chat.name}</span>
        <span className="block text-xs text-gray-400 truncate">{chat.last}</span>
      </span>
      {chat.unread > 0 && (
        <span aria-hidden="true" className="min-w-[22px] h-[22px] px-1.5 flex items-center justify-center bg-accent text-accent-fg text-xs font-bold rounded-full shrink-0">
          {chat.unread}
        </span>
      )}
    </button>
  );
}

function EventRow({ event, onOpen }: { event: EventEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label={t("kreis.openEventAria", { title: event.title })}
    >
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-white truncate">{event.title}</span>
        <span className="block text-xs text-gray-400">{event.when}</span>
      </span>
      <AssigneeTag assignee={event.assignee} />
    </button>
  );
}

function TaskRow({ task, onOpen }: { task: TaskEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label={t("kreis.openTaskAria", { title: task.title })}
    >
      {task.done ? (
        <CheckCircle2 size={18} className="text-green-400 shrink-0" aria-hidden="true" />
      ) : (
        <Circle size={18} className="text-gray-500 shrink-0" aria-hidden="true" />
      )}
      <span className={`flex-1 min-w-0 text-sm truncate ${task.done ? "text-gray-500 line-through" : "text-white"}`}>
        {task.title}
      </span>
      <AssigneeTag assignee={task.assignee} />
    </button>
  );
}

function ListRow({ list, onOpen }: { list: ListEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label={t("kreis.openListAria", { name: list.name })}
    >
      <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-surface-2 text-fg-muted shrink-0" aria-hidden="true">
        <ShoppingCart size={16} />
      </span>
      <span className="flex-1 min-w-0 text-sm font-medium text-white truncate">{list.name}</span>
      <span className="text-xs text-gray-400 shrink-0">{t("kreis.listItems", { count: list.itemCount })}</span>
    </button>
  );
}

function PostTile({ post, onOpen }: { post: PostEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.openPostAria", { author: post.author })}
      className="text-start rounded-2xl overflow-hidden bg-surface-2 border border-line hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <span className="relative aspect-video bg-gray-800/80 flex items-center justify-center">
        <span className="text-4xl" aria-hidden="true">{post.media?.emoji ?? "💬"}</span>
        {post.media?.kind === "short" && (
          <span aria-hidden="true" className="absolute top-2 end-2 w-8 h-8 rounded-full bg-black/50 flex items-center justify-center">
            <Play size={16} className="text-white ms-0.5" />
          </span>
        )}
      </span>
      <span className="block p-2.5">
        <span className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-white truncate">{post.author}</span>
          <span className="flex items-center gap-1 text-[10px] text-gray-400 shrink-0">
            <Heart size={11} aria-hidden="true" /> {post.hearts}
          </span>
        </span>
        <span className="block text-[11px] text-gray-400 truncate">{post.text}</span>
      </span>
    </button>
  );
}

/** „+ Gruppe erstellen" — Anlege-Muster 0.4 (gestrichelte Karte, blaues Plus). */
function CreateGroupButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t("kreis.createGroup")}
      className="mt-2 w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-2xl border border-dashed border-gray-700 text-sm font-semibold text-blue-400 hover:text-blue-300 hover:border-gray-600 hover:bg-gray-800/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <Plus size={18} aria-hidden="true" /> {t("kreis.createGroup")}
    </button>
  );
}
