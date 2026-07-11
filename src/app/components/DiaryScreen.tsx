import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Camera,
  History,
  Lightbulb,
  Lock,
  MapPin,
  Mic,
  Pencil,
  RefreshCw,
  Smile,
  X,
} from "lucide-react";
import AppHeader from "./AppHeader";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import NoticeBox from "./NoticeBox";
import StatusCard from "./StatusCard";
import Button from "./Button";
import { showAppToast } from "@/app/lib/app-toast";

/**
 * Tagebuch (Prototyp, Kreis-Stil). Privates Tagebuch: schnell schreiben ohne
 * Pflicht-Vorlage, Stimmung pro Eintrag + Verlauf, Anhänge (Foto/Sprachnotiz/
 * Ort) als Platzhalter, Schreib-Impuls gegen die leere Seite, Heute-vor-einem-
 * Jahr-Erinnerung — alles betont privat (nur lokal + eigene Wolke, kein
 * Server, kein KI-Mitlesen).
 *
 * Diese Fassung ist NUR ZUM ANSEHEN: alle Einträge sind ausgedacht, keine
 * echte Datenanbindung, kein Storage. Jeder Knopf zeigt denselben
 * Prototyp-Hinweis; nur das Schreibfeld lässt sich echt aufklappen, damit der
 * „antippen → losschreiben"-Fluss fühlbar ist.
 */

/** Stimmungs-Skala 1–5 (5 = richtig gut). Emoji trägt die Semantik sichtbar. */
type MoodLevel = 1 | 2 | 3 | 4 | 5;

const MOODS: { level: MoodLevel; emoji: string; labelKey: string }[] = [
  { level: 5, emoji: "😄", labelKey: "diary.moodGreat" },
  { level: 4, emoji: "🙂", labelKey: "diary.moodGood" },
  { level: 3, emoji: "😐", labelKey: "diary.moodOkay" },
  { level: 2, emoji: "😕", labelKey: "diary.moodDown" },
  { level: 1, emoji: "😢", labelKey: "diary.moodSad" },
];

function moodEmoji(level: MoodLevel): string {
  return MOODS.find((m) => m.level === level)?.emoji ?? "😐";
}

type AttachmentKind = "photo" | "voice" | "location";

interface MockEntry {
  id: string;
  /** Anzeige-Datum (ausgedacht, wie alle Mock-Inhalte). */
  when: string;
  mood: MoodLevel;
  text: string;
  attachments?: AttachmentKind[];
}

// Beispiel-Daten (ausgedacht, kein UI-Text — echte Einträge kämen vom Nutzer).
const MOCK_ENTRIES: MockEntry[] = [
  { id: "d1", when: "Heute", mood: 5, text: "Mit Papa am See gewesen — wir haben Stockbrot gemacht und ich bin zum ersten Mal vom Steg gesprungen!", attachments: ["photo", "location"] },
  { id: "d2", when: "Gestern", mood: 4, text: "Lena hat mir ihr neues Fahrrad gezeigt. Nachmittags Regen — wir haben drinnen Karten gespielt.", attachments: ["voice"] },
  { id: "d3", when: "Donnerstag", mood: 3, text: "Mathearbeit zurückbekommen. War okay, aber nächstes Mal übe ich früher." },
  { id: "d4", when: "Mittwoch", mood: 5, text: "Oma war da und wir haben zusammen Apfelkuchen gebacken. Bester Nachmittag!", attachments: ["photo"] },
  { id: "d5", when: "Montag", mood: 2, text: "Streit mit Ben in der Pause. Abends haben wir uns wieder vertragen — trotzdem ein doofer Tag." },
  { id: "d6", when: "Samstag, 4. Juli", mood: 4, text: "Fußballturnier! Wir sind Zweiter geworden und der Trainer war richtig stolz auf uns.", attachments: ["photo", "location"] },
];

/** Letzte 7 Tage für den Stimmungs-Verlauf; Tage ohne Eintrag bleiben leer. */
const MOCK_MOOD_WEEK: { day: string; mood: MoodLevel | null }[] = [
  { day: "So", mood: null },
  { day: "Mo", mood: 2 },
  { day: "Di", mood: null },
  { day: "Mi", mood: 5 },
  { day: "Do", mood: 3 },
  { day: "Fr", mood: 4 },
  { day: "Sa", mood: 5 },
];

const MOCK_MEMORY: { date: string; mood: MoodLevel; text: string } = {
  date: "11. Juli 2025",
  mood: 5,
  text: "Erster Ferientag! Wir sind ans Meer gefahren und ich habe eine Sandburg mit drei Türmen gebaut.",
};

const PROMPT_KEYS = ["diary.prompt1", "diary.prompt2", "diary.prompt3", "diary.prompt4", "diary.prompt5"];

/** Balken-Höhe je Stimmungs-Stufe — volle Literale für den Tailwind-Scanner. */
const BAR_HEIGHT: Record<MoodLevel, string> = {
  1: "h-4",
  2: "h-8",
  3: "h-12",
  4: "h-16",
  5: "h-20",
};

interface DiaryScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function DiaryScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: DiaryScreenProps) {
  const { t } = useTranslation();
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState("");
  const [mood, setMood] = useState<MoodLevel | null>(null);
  const [promptIndex, setPromptIndex] = useState(0);
  /** In den Editor übernommener Schreib-Impuls (Frage gegen die leere Seite). */
  const [activePrompt, setActivePrompt] = useState<string | null>(null);
  const [moodOpen, setMoodOpen] = useState(true);
  const [entriesOpen, setEntriesOpen] = useState(true);

  // Jede Aktion im Prototyp führt zum selben Hinweis: nur zum Anschauen.
  const mockAction = () => {
    showAppToast({ text: t("diary.prototypeToast"), type: "info", durationMs: 2500 });
  };

  const closeEditor = () => {
    setWriting(false);
    setDraft("");
    setMood(null);
    setActivePrompt(null);
  };

  const startWithPrompt = () => {
    setActivePrompt(t(PROMPT_KEYS[promptIndex]));
    setWriting(true);
  };

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans overflow-hidden">
      <AppHeader
        title={t("diary.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="max-w-2xl mx-auto space-y-3 pb-8">
          <NoticeBox tone="info">{t("diary.mockNotice")}</NoticeBox>

          {/* Das Verkaufsargument: das Privateste überhaupt — und genau hier
              speichert der Server nichts, liest keine KI mit. */}
          <StatusCard
            tone="accent"
            icon={<Lock size={18} />}
            title={t("diary.privateTitle")}
            description={t("diary.privateBody")}
          />

          {/* Schnell schreiben: antippen, dann schreiben — keine Pflicht-Vorlage. */}
          {writing ? (
            <div className="rounded-2xl bg-surface-2 border border-line p-3 space-y-3">
              {activePrompt && (
                <div className="flex items-center gap-2 p-2 rounded-xl bg-icon-amber-soft">
                  <Lightbulb size={14} className="text-icon-amber shrink-0" aria-hidden="true" />
                  <span className="flex-1 min-w-0 text-xs text-fg">{activePrompt}</span>
                  <button
                    type="button"
                    onClick={() => setActivePrompt(null)}
                    aria-label={t("diary.promptRemove")}
                    className="w-11 h-11 -my-2.5 -me-1.5 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
              <textarea
                autoFocus
                rows={4}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t("diary.editorPlaceholder")}
                aria-label={t("diary.editorAria")}
                className="w-full p-3 rounded-xl bg-surface border border-line text-sm text-white placeholder:text-fg-muted resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              />
              <div>
                <span className="block text-xs font-bold uppercase tracking-wide text-fg-muted mb-2">
                  {t("diary.moodQuestion")}
                </span>
                <div className="flex gap-2" role="group" aria-label={t("diary.moodQuestion")}>
                  {MOODS.map((m) => (
                    <button
                      key={m.level}
                      type="button"
                      onClick={() => setMood(mood === m.level ? null : m.level)}
                      aria-pressed={mood === m.level}
                      aria-label={t(m.labelKey)}
                      className={`w-11 h-11 rounded-full flex items-center justify-center text-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        mood === m.level ? "bg-accent-soft ring-2 ring-accent" : "bg-surface hover:bg-white/5"
                      }`}
                    >
                      <span aria-hidden="true">{m.emoji}</span>
                    </button>
                  ))}
                </div>
              </div>
              {/* Anhänge als Platzhalter: Foto, Sprachnotiz, Ort. */}
              <div className="flex items-center gap-1 pt-2 border-t border-line">
                <AttachButton icon={Camera} label={t("diary.attachPhoto")} onClick={mockAction} />
                <AttachButton icon={Mic} label={t("diary.attachVoice")} onClick={mockAction} />
                <AttachButton icon={MapPin} label={t("diary.attachLocation")} onClick={mockAction} />
                <span className="flex-1" />
                <Button variant="ghost" size="sm" onClick={closeEditor}>
                  {t("common.cancel")}
                </Button>
                <Button size="sm" onClick={mockAction}>
                  {t("diary.save")}
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setWriting(true)}
              aria-label={t("diary.quickWriteAria")}
              className="w-full flex items-center gap-3 p-3 min-h-[56px] rounded-2xl bg-surface-2 border border-line text-start hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <span className="w-9 h-9 rounded-full flex items-center justify-center bg-accent-soft text-accent shrink-0" aria-hidden="true">
                <Pencil size={16} />
              </span>
              <span className="flex-1 min-w-0 text-sm text-gray-400">{t("diary.quickWritePlaceholder")}</span>
            </button>
          )}

          {/* Schreib-Impuls gegen die leere Seite: kleine Frage, wechselbar. */}
          <div className="flex items-stretch gap-1 rounded-2xl bg-icon-amber-soft p-1.5">
            <button
              type="button"
              onClick={startWithPrompt}
              aria-label={t("diary.promptWriteAria", { prompt: t(PROMPT_KEYS[promptIndex]) })}
              className="flex-1 min-w-0 flex items-center gap-3 p-2 min-h-[44px] rounded-xl text-start hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-icon-amber-solid text-white shrink-0" aria-hidden="true">
                <Lightbulb size={18} />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-xs font-semibold text-icon-amber">{t("diary.promptTitle")}</span>
                <span className="block text-sm text-fg">{t(PROMPT_KEYS[promptIndex])}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPromptIndex((i) => (i + 1) % PROMPT_KEYS.length)}
              aria-label={t("diary.promptNext")}
              className="w-11 min-h-[44px] flex items-center justify-center rounded-xl text-icon-amber hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
            >
              <RefreshCw size={18} aria-hidden="true" />
            </button>
          </div>

          {/* Erinnerung: Heute vor einem Jahr. */}
          <button
            type="button"
            onClick={mockAction}
            aria-label={t("diary.memoryAria")}
            className="w-full flex items-start gap-3 p-3 min-h-[44px] rounded-2xl bg-icon-violet-soft text-start hover:bg-icon-violet-soft/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-icon-violet-solid text-white shrink-0" aria-hidden="true">
              <History size={18} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-xs font-semibold text-icon-violet">{t("diary.memoryTitle")}</span>
              <span className="block text-[11px] text-gray-400">{MOCK_MEMORY.date}</span>
              <span className="block text-sm text-fg mt-1">{MOCK_MEMORY.text}</span>
            </span>
            <span className="text-lg shrink-0" aria-hidden="true">{moodEmoji(MOCK_MEMORY.mood)}</span>
          </button>

          {/* Stimmungs-Verlauf: einfache Balken, Emoji trägt die Bedeutung. */}
          <CollapsibleSection
            variant="card"
            title={t("diary.moodHistoryTitle")}
            subtitle={t("diary.moodHistorySubtitle")}
            leading={<SectionTile icon={Smile} tone="teal" />}
            isOpen={moodOpen}
            onToggle={() => setMoodOpen((v) => !v)}
          >
            <div className="p-4">
              <MoodWeekChart />
            </div>
          </CollapsibleSection>

          {/* Einträge-Liste: Datum + kurzer Text + Stimmungs-Symbol. */}
          <CollapsibleSection
            variant="card"
            title={t("diary.entriesTitle")}
            subtitle={t("diary.entriesSummary", { count: MOCK_ENTRIES.length })}
            leading={<SectionTile icon={BookOpen} tone="pink" />}
            isOpen={entriesOpen}
            onToggle={() => setEntriesOpen((v) => !v)}
          >
            <div className="px-2 py-2 space-y-1">
              {MOCK_ENTRIES.map((entry) => (
                <EntryRow key={entry.id} entry={entry} onOpen={mockAction} />
              ))}
            </div>
          </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}

/** Anhang-Platzhalter-Knopf im Schreibfeld (Foto/Sprachnotiz/Ort). */
function AttachButton({ icon: Icon, label, onClick }: { icon: typeof Camera; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="w-11 h-11 flex items-center justify-center rounded-full text-fg-muted hover:text-fg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

/** 7-Tage-Stimmung als Balken (Höhe = Stufe) + Emoji; leere Tage bleiben leer. */
function MoodWeekChart() {
  const { t } = useTranslation();
  const summary = MOCK_MOOD_WEEK.map((d) => {
    const label = d.mood ? t(MOODS.find((m) => m.level === d.mood)?.labelKey ?? "") : t("diary.noEntry");
    return `${d.day}: ${label}`;
  }).join(", ");
  return (
    <div role="img" aria-label={t("diary.moodHistoryAria", { summary })} className="flex items-end justify-between gap-1">
      {MOCK_MOOD_WEEK.map((d) => (
        <div key={d.day} className="flex-1 flex flex-col items-center gap-1" aria-hidden="true">
          <div className="h-24 flex flex-col items-center justify-end gap-1">
            {d.mood ? (
              <>
                <span className="text-base leading-none">{moodEmoji(d.mood)}</span>
                <span className={`w-3 rounded-full bg-accent ${BAR_HEIGHT[d.mood]}`} />
              </>
            ) : (
              <span className="w-3 h-1.5 rounded-full bg-line" />
            )}
          </div>
          <span className="text-[10px] text-gray-400">{d.day}</span>
        </div>
      ))}
    </div>
  );
}

/** Ein Tagebuch-Eintrag in der Liste: Stimmungs-Blase, Datum, Text, Anhänge. */
function EntryRow({ entry, onOpen }: { entry: MockEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("diary.openEntryAria", { when: entry.when })}
      className="w-full flex items-start gap-3 px-2 py-2.5 min-h-[44px] text-start rounded-lg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <span className="w-9 h-9 rounded-full flex items-center justify-center bg-surface-2 text-lg shrink-0" aria-hidden="true">
        {moodEmoji(entry.mood)}
      </span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-gray-400">{entry.when}</span>
          {entry.attachments && entry.attachments.length > 0 && (
            <span className="flex items-center gap-1 text-gray-400" aria-hidden="true">
              {entry.attachments.includes("photo") && <Camera size={12} />}
              {entry.attachments.includes("voice") && <Mic size={12} />}
              {entry.attachments.includes("location") && <MapPin size={12} />}
            </span>
          )}
        </span>
        <span className="block text-sm text-fg line-clamp-2">{entry.text}</span>
      </span>
    </button>
  );
}
