import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Heart,
  MessageCircle,
  Play,
  Plus,
  UsersRound,
} from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";
import ChoicePills from "./ChoicePills";
import NoticeBox from "./NoticeBox";
import Button from "./Button";
import { showAppToast } from "@/app/lib/app-toast";

/**
 * 609 — Kreis (Prototyp, erste Welle). Privater Raum für Familie & enge
 * Freunde: Gruppen-Chats + privater Feed („Momente"), nach Kreisen getrennt
 * (Familie / Freunde). Diese Fassung ist NUR ZUM ANSEHEN: alle Daten sind
 * ausgedachte Beispiel-Daten, keine echte Datenanbindung, kein Storage.
 * Drei umschaltbare Layout-Varianten (A/B/C) zum Vergleichen — die gewählte
 * Variante wird später fest, die anderen fliegen raus.
 */

type CircleId = "family" | "friends";
type VariantId = "a" | "b" | "c";
type SectionId = "moments" | "chats" | "people";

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
  members: number;
  last: string;
  unread: number;
}

interface MockPost {
  id: string;
  author: string;
  circle: CircleId;
  when: string;
  text: string;
  /** Medien-Platzhalter: Emoji statt echtem Bild/Video (Mock). */
  media?: { kind: "photo" | "short"; emoji: string };
  hearts: number;
  comments: number;
}

// Beispiel-Daten (ausgedacht, kein UI-Text — echte Inhalte kämen von Nutzern).
const MOCK_MEMBERS: MockMember[] = [
  { name: "Mama", circle: "family", tone: "bg-icon-pink-soft text-icon-pink" },
  { name: "Papa", circle: "family", tone: "bg-icon-teal-soft text-icon-teal" },
  { name: "Oma Ute", circle: "family", tone: "bg-icon-violet-soft text-icon-violet" },
  { name: "Opa Karl", circle: "family", tone: "bg-icon-green-soft text-icon-green" },
  { name: "Cousine Lena", circle: "family", tone: "bg-icon-amber-soft text-icon-amber" },
  { name: "Ben", circle: "friends", tone: "bg-icon-cyan-soft text-icon-cyan" },
  { name: "Clara", circle: "friends", tone: "bg-icon-indigo-soft text-icon-indigo" },
  { name: "Jonas", circle: "friends", tone: "bg-icon-amber-soft text-icon-amber" },
  { name: "Mia", circle: "friends", tone: "bg-icon-pink-soft text-icon-pink" },
];

const MOCK_CHATS: MockChat[] = [
  { id: "c1", name: "Familien-Chat", circle: "family", members: 5, last: "Papa: Bin um 6 zu Hause", unread: 3 },
  { id: "c2", name: "Wochenend-Planung", circle: "family", members: 4, last: "Oma Ute: Sonntag gibt es Kuchen!", unread: 1 },
  { id: "c3", name: "Fußball-Truppe", circle: "friends", members: 6, last: "Jonas: Training fällt heute aus", unread: 0 },
  { id: "c4", name: "Klassenfahrt", circle: "friends", members: 8, last: "Clara: Denkt an die Zettel!", unread: 2 },
];

const MOCK_POSTS: MockPost[] = [
  { id: "p1", author: "Oma Ute", circle: "family", when: "vor 2 Std", text: "Der Apfelkuchen ist fertig — wer kommt Sonntag vorbei?", media: { kind: "photo", emoji: "🍰" }, hearts: 6, comments: 3 },
  { id: "p2", author: "Ben", circle: "friends", when: "vor 3 Std", text: "Neuer Trick im Skatepark — endlich geschafft!", media: { kind: "short", emoji: "🛹" }, hearts: 4, comments: 2 },
  { id: "p3", author: "Mama", circle: "family", when: "gestern", text: "Unser Ausflug an den See. Nächstes Mal kommt ihr alle mit!", media: { kind: "photo", emoji: "🏞️" }, hearts: 8, comments: 5 },
  { id: "p4", author: "Mia", circle: "friends", when: "gestern", text: "Wer hat Lust auf Kino am Freitag?", hearts: 3, comments: 7 },
  { id: "p5", author: "Opa Karl", circle: "family", when: "vor 2 Tagen", text: "Die ersten Tomaten aus dem Garten!", media: { kind: "photo", emoji: "🍅" }, hearts: 5, comments: 1 },
];

const CIRCLE_BADGE: Record<CircleId, string> = {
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
  const [variant, setVariant] = useState<VariantId>("a");

  // Jede Aktion im Prototyp führt zum selben Hinweis: nur zum Anschauen.
  const mockAction = () => {
    showAppToast({ text: t("kreis.prototypeToast"), type: "info", durationMs: 2500 });
  };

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
        <div className="max-w-2xl mx-auto space-y-4 pb-8">
          <NoticeBox tone="info">
            {t("kreis.mockNotice")}
          </NoticeBox>

          <ChoicePills<VariantId>
            options={[
              { value: "a", label: t("kreis.variantA") },
              { value: "b", label: t("kreis.variantB") },
              { value: "c", label: t("kreis.variantC") },
            ]}
            value={variant}
            onChange={setVariant}
            ariaLabel={t("kreis.variantAria")}
          />

          {variant === "a" && <VariantStream onMockAction={mockAction} />}
          {variant === "b" && <VariantCircleCards onMockAction={mockAction} />}
          {variant === "c" && <VariantSections onMockAction={mockAction} />}
        </div>
      </div>
    </div>
  );
}

/** Initialen-Blase als Avatar-Platzhalter (Mock — echte Avatare kämen später). */
function InitialBubble({ name, tone, size = "md" }: { name: string; tone: string; size?: "sm" | "md" | "lg" }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : size === "lg" ? "w-12 h-12 text-lg" : "w-9 h-9 text-sm";
  return (
    <span
      aria-hidden="true"
      className={`${cls} rounded-full flex items-center justify-center font-bold shrink-0 ${tone}`}
    >
      {name.charAt(0)}
    </span>
  );
}

function CircleBadge({ circle }: { circle: CircleId }) {
  const { t } = useTranslation();
  return (
    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${CIRCLE_BADGE[circle]}`}>
      {t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends")}
    </span>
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
      className="w-full flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] rounded-2xl border border-dashed border-gray-700 text-sm font-semibold text-blue-400 hover:text-blue-300 hover:border-gray-600 hover:bg-gray-800/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <Plus size={18} aria-hidden="true" /> {t("kreis.createGroup")}
    </button>
  );
}

/** Eine Gruppen-Chat-Zeile (Mock): Name, letzte Nachricht, Ungelesen-Zähler. */
function ChatRow({ chat, onOpen }: { chat: MockChat; onOpen: () => void }) {
  const { t } = useTranslation();
  const member = MOCK_MEMBERS.find((m) => m.circle === chat.circle) ?? MOCK_MEMBERS[0];
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 px-4 py-3 min-h-[44px] text-start hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label={t("kreis.openChatAria", { name: chat.name, count: chat.unread })}
    >
      <InitialBubble name={chat.name} tone={member.tone} />
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="text-sm font-semibold text-white truncate">{chat.name}</span>
          <CircleBadge circle={chat.circle} />
        </span>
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

/** Eine Momente-Karte im Voll-Format (Variante A). */
function PostCard({ post, onMockAction }: { post: MockPost; onMockAction: () => void }) {
  const { t } = useTranslation();
  const member = MOCK_MEMBERS.find((m) => m.name === post.author) ?? MOCK_MEMBERS[0];
  return (
    <SettingsCard padding="none">
      <div className="flex items-center gap-3 px-4 pt-3">
        <InitialBubble name={post.author} tone={member.tone} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-white truncate">{post.author}</span>
            <CircleBadge circle={post.circle} />
          </div>
          <span className="text-[11px] text-gray-400">{post.when}</span>
        </div>
      </div>
      <p className="px-4 pt-2 text-sm text-gray-200 leading-relaxed">{post.text}</p>
      {post.media && (
        <div className="mt-3 relative aspect-video bg-gray-800/80 flex items-center justify-center">
          <span className="text-6xl" aria-hidden="true">{post.media.emoji}</span>
          {post.media.kind === "short" && (
            <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
              <span className="w-14 h-14 rounded-full bg-black/50 flex items-center justify-center">
                <Play size={28} className="text-white ms-1" />
              </span>
            </span>
          )}
          <span className="sr-only">
            {t(post.media.kind === "short" ? "kreis.mediaShortAria" : "kreis.mediaPhotoAria")}
          </span>
        </div>
      )}
      <div className="flex items-center gap-1 px-2 py-1 border-t border-line">
        <button
          type="button"
          onClick={onMockAction}
          aria-label={t("kreis.heartsAria", { count: post.hearts })}
          className="flex items-center gap-1.5 px-3 min-h-[44px] text-xs font-medium text-gray-300 hover:text-white hover:bg-white/5 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <Heart size={16} aria-hidden="true" /> {post.hearts}
        </button>
        <button
          type="button"
          onClick={onMockAction}
          aria-label={t("kreis.commentsAria", { count: post.comments })}
          className="flex items-center gap-1.5 px-3 min-h-[44px] text-xs font-medium text-gray-300 hover:text-white hover:bg-white/5 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <MessageCircle size={16} aria-hidden="true" /> {post.comments}
        </button>
      </div>
    </SettingsCard>
  );
}

/** Kompakte Momente-Kachel (Varianten B + C, Raster). */
function PostTile({ post, onOpen, tall }: { post: MockPost; onOpen: () => void; tall?: boolean }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.openPostAria", { author: post.author })}
      className="text-start rounded-2xl overflow-hidden bg-surface border border-line hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <span className={`relative ${tall ? "aspect-[3/4]" : "aspect-video"} bg-gray-800/80 flex items-center justify-center`}>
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

/**
 * Variante A — „Ein Strom": alles in einem Feed wie in der Welt, oben ein
 * Kreis-Filter (Alle / Familie / Freunde), Gruppen-Chats als kompakte Zeilen
 * darüber.
 */
function VariantStream({ onMockAction }: { onMockAction: () => void }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<"all" | CircleId>("all");
  const posts = MOCK_POSTS.filter((p) => filter === "all" || p.circle === filter);
  const chats = MOCK_CHATS.filter((c) => filter === "all" || c.circle === filter);

  return (
    <div className="space-y-4">
      <ChoicePills<"all" | CircleId>
        options={[
          { value: "all", label: t("kreis.filterAll") },
          { value: "family", label: t("kreis.circleFamily") },
          { value: "friends", label: t("kreis.circleFriends") },
        ]}
        value={filter}
        onChange={setFilter}
        ariaLabel={t("kreis.filterAria")}
      />

      <section aria-label={t("kreis.chatsHeading")}>
        <h2 className="text-sm font-bold text-gray-300 mb-2">{t("kreis.chatsHeading")}</h2>
        <SettingsCard padding="none" className="divide-y divide-line">
          {chats.map((chat) => (
            <ChatRow key={chat.id} chat={chat} onOpen={onMockAction} />
          ))}
        </SettingsCard>
        <div className="mt-2">
          <CreateGroupButton onClick={onMockAction} />
        </div>
      </section>

      <section aria-label={t("kreis.momentsHeading")}>
        <h2 className="text-sm font-bold text-gray-300 mb-2">{t("kreis.momentsHeading")}</h2>
        <div className="space-y-3">
          {posts.map((post) => (
            <PostCard key={post.id} post={post} onMockAction={onMockAction} />
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * Variante B — „Kreis-Karten": eine große Karte pro Kreis (Familie / Freunde)
 * mit Mitgliedern, den Gruppen-Chats und den neuesten Momenten des Kreises.
 */
function VariantCircleCards({ onMockAction }: { onMockAction: () => void }) {
  const { t } = useTranslation();
  const circles: CircleId[] = ["family", "friends"];

  return (
    <div className="space-y-4">
      {circles.map((circle) => {
        const members = MOCK_MEMBERS.filter((m) => m.circle === circle);
        const chats = MOCK_CHATS.filter((c) => c.circle === circle);
        const posts = MOCK_POSTS.filter((p) => p.circle === circle).slice(0, 2);
        const label = t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends");
        return (
          <SettingsCard key={circle} padding="none">
            <div className="flex items-center gap-3 px-4 py-3 border-b border-line">
              <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${CIRCLE_BADGE[circle]}`}>
                <UsersRound size={20} aria-hidden="true" />
              </span>
              <div className="flex-1 min-w-0">
                <h2 className="text-base font-bold text-white">{label}</h2>
                <p className="text-xs text-gray-400">{t("kreis.memberCount", { count: members.length })}</p>
              </div>
              <span className="flex -space-x-2" aria-hidden="true">
                {members.slice(0, 4).map((m) => (
                  <InitialBubble key={m.name} name={m.name} tone={`${m.tone} ring-2 ring-gray-900`} size="sm" />
                ))}
              </span>
            </div>

            <div className="divide-y divide-line">
              {chats.map((chat) => (
                <ChatRow key={chat.id} chat={chat} onOpen={onMockAction} />
              ))}
            </div>

            <div className="px-4 pt-1 pb-3 space-y-2">
              <CreateGroupButton onClick={onMockAction} />
              <h3 className="text-xs font-bold text-gray-400 pt-1">{t("kreis.latestMoments")}</h3>
              <div className="grid grid-cols-2 gap-2">
                {posts.map((post) => (
                  <PostTile key={post.id} post={post} onOpen={onMockAction} />
                ))}
              </div>
            </div>
          </SettingsCard>
        );
      })}
    </div>
  );
}

/**
 * Variante C — „Bereiche": drei Reiter (Momente / Chats / Menschen). Momente
 * als Kurzvideo-/Foto-Raster wie in der Welt, Chats als Liste nach Kreis,
 * Menschen als Mitglieder-Übersicht mit „erweiterte Familie verknüpfen".
 */
function VariantSections({ onMockAction }: { onMockAction: () => void }) {
  const { t } = useTranslation();
  const [section, setSection] = useState<SectionId>("moments");
  const circles: CircleId[] = ["family", "friends"];

  return (
    <div className="space-y-4">
      <ChoicePills<SectionId>
        options={[
          { value: "moments", label: t("kreis.momentsHeading") },
          { value: "chats", label: t("kreis.chatsHeading") },
          { value: "people", label: t("kreis.peopleHeading") },
        ]}
        value={section}
        onChange={setSection}
        ariaLabel={t("kreis.sectionAria")}
      />

      {section === "moments" && (
        <div className="grid grid-cols-2 gap-3">
          {MOCK_POSTS.map((post) => (
            <PostTile key={post.id} post={post} onOpen={onMockAction} tall />
          ))}
        </div>
      )}

      {section === "chats" && (
        <div className="space-y-4">
          {circles.map((circle) => (
            <section key={circle} aria-label={t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends")}>
              <h2 className="text-sm font-bold text-gray-300 mb-2">
                {t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends")}
              </h2>
              <SettingsCard padding="none" className="divide-y divide-line">
                {MOCK_CHATS.filter((c) => c.circle === circle).map((chat) => (
                  <ChatRow key={chat.id} chat={chat} onOpen={onMockAction} />
                ))}
              </SettingsCard>
            </section>
          ))}
          <CreateGroupButton onClick={onMockAction} />
        </div>
      )}

      {section === "people" && (
        <div className="space-y-4">
          {circles.map((circle) => (
            <section key={circle} aria-label={t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends")}>
              <h2 className="text-sm font-bold text-gray-300 mb-2">
                {t(circle === "family" ? "kreis.circleFamily" : "kreis.circleFriends")}
              </h2>
              <SettingsCard padding="md">
                <div className="grid grid-cols-3 gap-3">
                  {MOCK_MEMBERS.filter((m) => m.circle === circle).map((m) => (
                    <button
                      key={m.name}
                      type="button"
                      onClick={onMockAction}
                      aria-label={t("kreis.openMemberAria", { name: m.name })}
                      className="flex flex-col items-center gap-1.5 p-2 min-h-[44px] rounded-xl hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <InitialBubble name={m.name} tone={m.tone} size="lg" />
                      <span className="text-xs text-gray-200 text-center leading-tight">{m.name}</span>
                    </button>
                  ))}
                </div>
              </SettingsCard>
            </section>
          ))}
          <NoticeBox tone="accent">
            <p>{t("kreis.extendedFamilyHint")}</p>
            <div className="mt-2">
              <Button variant="secondary" size="sm" onClick={onMockAction}>
                {t("kreis.invitePerson")}
              </Button>
            </div>
          </NoticeBox>
        </div>
      )}
    </div>
  );
}
