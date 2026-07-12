import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Bold,
  BookOpen,
  Camera,
  Heading,
  HelpCircle,
  History,
  Italic,
  Lightbulb,
  List,
  ListOrdered,
  type LucideIcon,
  MapPin,
  Mic,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Smile,
  Table,
  Trash2,
  Type,
  X,
} from "lucide-react";
import AppHeader from "./AppHeader";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import NoticeBox from "./NoticeBox";
import SettingRow from "./SettingRow";
import Button from "./Button";
import { showAppToast } from "@/app/lib/app-toast";

/**
 * Tagebuch (Prototyp, Kreis-Stil). Privates Tagebuch: schnell schreiben ohne
 * Pflicht-Vorlage, Stimmung pro Eintrag + Verlauf, Anhänge (Foto/Sprachnotiz/
 * Ort) als Platzhalter, ein Schreib-Impuls direkt über dem Schreibfeld, ein
 * Rückblick „An diesem Tag" über alle vergangenen Jahre, optionale eigene
 * tägliche Fragen (freiwillig) und eine per Schalter zuschaltbare Formatier-
 * Leiste (Standard bleibt einfaches Schreiben).
 *
 * Diese Fassung ist NUR ZUM ANSEHEN: alle Einträge sind ausgedacht, keine
 * echte Datenanbindung, kein Storage. Jeder Knopf zeigt denselben
 * Prototyp-Hinweis; nur das Schreibfeld (samt Impuls, täglichen Fragen und
 * Formatier-Schalter) lässt sich echt bedienen, damit der Fluss fühlbar ist.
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

/**
 * „An diesem Tag" — Rückblick über ALLE vergangenen Jahre (nicht nur vor einem
 * Jahr, Aras 749): je ein alter Eintrag von heute vor 1, 2, 3 … Jahren.
 */
interface MemoryEntry {
  yearsAgo: number;
  /** Ausgedachtes Datum des alten Eintrags. */
  date: string;
  mood: MoodLevel;
  text: string;
}

const MOCK_MEMORIES: MemoryEntry[] = [
  { yearsAgo: 1, date: "12. Juli 2025", mood: 5, text: "Erster Ferientag! Wir sind ans Meer gefahren und ich habe eine Sandburg mit drei Türmen gebaut." },
  { yearsAgo: 2, date: "12. Juli 2024", mood: 4, text: "Schulausflug in den Zoo. Die Erdmännchen waren am lustigsten — eins hat direkt in unsere Richtung geschaut." },
  { yearsAgo: 3, date: "12. Juli 2023", mood: 3, text: "Verregneter Tag zu Hause. Wir haben ein riesiges Puzzle angefangen und Kakao getrunken." },
];

/** Schreib-Impulse gegen die leere Seite (kleine Fragen, wechselbar). */
const PROMPT_KEYS = ["diary.prompt1", "diary.prompt2", "diary.prompt3", "diary.prompt4", "diary.prompt5"];

/**
 * Eigene tägliche Fragen (freiwillig, NIE Pflicht — Aras 749): der Nutzer legt
 * sich bis zu 5 kleine Fragen an, die beim Schreiben oben im Feld auftauchen.
 * Mock: drei Beispiel-Fragen. Standard ist AUS (opt-in), damit „klein schreiben"
 * die Voreinstellung bleibt.
 */
const DAILY_QUESTION_KEYS = ["diary.dailyQ1", "diary.dailyQ2", "diary.dailyQ3"];
const MAX_DAILY_QUESTIONS = 5;

/** Zuschaltbare Formatier-Werkzeuge (versteckt bis der Nutzer sie einschaltet). */
const FORMAT_TOOLS: { icon: LucideIcon; labelKey: string }[] = [
  { icon: Bold, labelKey: "diary.formatBold" },
  { icon: Italic, labelKey: "diary.formatItalic" },
  { icon: Heading, labelKey: "diary.formatHeading" },
  { icon: List, labelKey: "diary.formatList" },
  { icon: ListOrdered, labelKey: "diary.formatNumberedList" },
  { icon: Quote, labelKey: "diary.formatQuote" },
  { icon: Table, labelKey: "diary.formatTable" },
];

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
  /** Impuls im Schreibfeld ausgeblendet (bis der Editor neu geöffnet wird). */
  const [impulseHidden, setImpulseHidden] = useState(false);
  /** Formatier-Leiste eingeblendet — Standard aus (nur wer will). */
  const [formatOpen, setFormatOpen] = useState(false);
  /** Eigene tägliche Fragen aktiv (opt-in, Standard aus). */
  const [dailyEnabled, setDailyEnabled] = useState(false);
  /** Tägliche Fragen für diese Sitzung übersprungen (kein Zwang). */
  const [dailySkipped, setDailySkipped] = useState(false);
  const [dailyOpen, setDailyOpen] = useState(true);
  const [moodOpen, setMoodOpen] = useState(true);
  const [memoryOpen, setMemoryOpen] = useState(true);
  const [entriesOpen, setEntriesOpen] = useState(true);

  // Jede Aktion im Prototyp führt zum selben Hinweis: nur zum Anschauen.
  const mockAction = () => {
    showAppToast({ text: t("diary.prototypeToast"), type: "info", durationMs: 2500 });
  };

  const openEditor = () => {
    setWriting(true);
    setImpulseHidden(false);
    setDailySkipped(false);
  };

  const closeEditor = () => {
    setWriting(false);
    setDraft("");
    setMood(null);
    setFormatOpen(false);
    setImpulseHidden(false);
    setDailySkipped(false);
  };

  const showDailyInComposer = dailyEnabled && !dailySkipped;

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

          {/* Schnell schreiben: antippen, dann schreiben — keine Pflicht-Vorlage.
              Impuls + tägliche Fragen + Formatierung leben direkt im Schreibfeld. */}
          {writing ? (
            <div className="rounded-2xl bg-surface-2 border border-line p-3 space-y-3">
              {/* Schreib-Impuls direkt über dem Feld (Aras 749): antippen zum
                  Wechseln, ausblendbar — sofort hier weiterschreiben. */}
              {!impulseHidden && (
                <div className="flex items-center gap-2 p-2 rounded-xl bg-icon-amber-soft">
                  <Lightbulb size={18} className="text-icon-amber shrink-0" aria-hidden="true" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-[11px] font-semibold text-icon-amber">{t("diary.promptTitle")}</span>
                    <span className="block text-sm text-fg">{t(PROMPT_KEYS[promptIndex])}</span>
                  </span>
                  <IconButton
                    icon={RefreshCw}
                    label={t("diary.promptNext")}
                    onClick={() => setPromptIndex((i) => (i + 1) % PROMPT_KEYS.length)}
                    className="-my-2"
                  />
                  <IconButton
                    icon={X}
                    label={t("diary.promptRemove")}
                    onClick={() => setImpulseHidden(true)}
                    className="-my-2 -me-1"
                  />
                </div>
              )}

              {/* Eigene tägliche Fragen (nur wenn eingeschaltet) — freiwillig,
                  überspringbar, kein Zwang und keine Schuld-Anzeige. */}
              {showDailyInComposer && (
                <div className="rounded-xl bg-surface border border-line p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">
                      {t("diary.dailyComposerTitle")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDailySkipped(true)}
                      className="min-h-[44px] -my-2 px-2 text-xs text-gray-400 hover:text-white rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      {t("diary.dailySkipToday")}
                    </button>
                  </div>
                  <p className="text-[11px] text-fg-muted leading-snug">{t("diary.dailyComposerHint")}</p>
                  <div className="space-y-2.5">
                    {DAILY_QUESTION_KEYS.map((key, i) => (
                      <div key={key}>
                        <label htmlFor={`diary-daily-${i}`} className="block text-xs font-medium text-fg mb-1">
                          {t(key)}
                        </label>
                        <textarea
                          id={`diary-daily-${i}`}
                          rows={2}
                          placeholder={t("diary.dailyAnswerPlaceholder")}
                          className="w-full p-2.5 rounded-lg bg-surface-2 border border-line text-sm text-fg placeholder:text-fg-muted resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Formatierung: Standard aus, ein Schalter blendet die Leiste ein. */}
              <div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setFormatOpen((v) => !v)}
                    aria-pressed={formatOpen}
                    aria-label={formatOpen ? t("diary.formatHide") : t("diary.formatShow")}
                    className={`inline-flex items-center gap-1.5 min-h-[44px] px-2.5 rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      formatOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:text-fg hover:bg-white/5"
                    }`}
                  >
                    <Type size={18} aria-hidden="true" />
                    <span>{t("diary.formatGroupAria")}</span>
                  </button>
                </div>
                {formatOpen && (
                  <>
                    <div
                      role="group"
                      aria-label={t("diary.formatGroupAria")}
                      className="mt-1.5 flex flex-wrap gap-0.5 p-1 rounded-xl bg-surface border border-line"
                    >
                      {FORMAT_TOOLS.map((tool) => (
                        <IconButton key={tool.labelKey} icon={tool.icon} label={t(tool.labelKey)} onClick={mockAction} />
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-muted leading-snug">{t("diary.formatHint")}</p>
                  </>
                )}
              </div>

              <textarea
                autoFocus
                rows={4}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t("diary.editorPlaceholder")}
                aria-label={t("diary.editorAria")}
                className="w-full p-3 rounded-xl bg-surface border border-line text-sm text-fg placeholder:text-fg-muted resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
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
                <IconButton icon={Camera} label={t("diary.attachPhoto")} onClick={mockAction} />
                <IconButton icon={Mic} label={t("diary.attachVoice")} onClick={mockAction} />
                <IconButton icon={MapPin} label={t("diary.attachLocation")} onClick={mockAction} />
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
              onClick={openEditor}
              aria-label={t("diary.quickWriteAria")}
              className="w-full flex items-center gap-3 p-3 min-h-[56px] rounded-2xl bg-surface-2 border border-line text-start hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <span className="w-9 h-9 rounded-full flex items-center justify-center bg-accent-soft text-accent shrink-0" aria-hidden="true">
                <Pencil size={18} />
              </span>
              <span className="flex-1 min-w-0 text-sm text-gray-400">{t("diary.quickWritePlaceholder")}</span>
            </button>
          )}

          {/* Eigene tägliche Fragen anlegen/verwalten (freiwillig, opt-in). */}
          <CollapsibleSection
            variant="card"
            title={t("diary.dailyTitle")}
            subtitle={t("diary.dailySubtitle", { count: DAILY_QUESTION_KEYS.length })}
            leading={<SectionTile icon={HelpCircle} tone="indigo" />}
            isOpen={dailyOpen}
            onToggle={() => setDailyOpen((v) => !v)}
          >
            <div className="p-4 space-y-3">
              <NoticeBox tone="info">{t("diary.dailyIntro")}</NoticeBox>
              <SettingRow
                title={t("diary.dailyEnable")}
                description={t("diary.dailyEnableDesc")}
                checked={dailyEnabled}
                onChange={setDailyEnabled}
              />
              <div className="space-y-1">
                {DAILY_QUESTION_KEYS.map((key) => (
                  <QuestionRow key={key} question={t(key)} onEdit={mockAction} onRemove={mockAction} />
                ))}
              </div>
              {DAILY_QUESTION_KEYS.length >= MAX_DAILY_QUESTIONS ? (
                <NoticeBox tone="info">{t("diary.dailyMax")}</NoticeBox>
              ) : (
                <button
                  type="button"
                  onClick={mockAction}
                  aria-label={t("diary.dailyAdd")}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-2xl border border-dashed border-gray-700 text-sm font-semibold text-blue-400 hover:text-blue-300 hover:border-gray-600 hover:bg-gray-800/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <Plus size={18} aria-hidden="true" /> {t("diary.dailyAdd")}
                </button>
              )}
            </div>
          </CollapsibleSection>

          {/* Rückblick: „An diesem Tag" über alle vergangenen Jahre. */}
          <CollapsibleSection
            variant="card"
            title={t("diary.memoryTitle")}
            subtitle={t("diary.memorySubtitle", { count: MOCK_MEMORIES.length })}
            leading={<SectionTile icon={History} tone="violet" />}
            isOpen={memoryOpen}
            onToggle={() => setMemoryOpen((v) => !v)}
          >
            <div className="px-2 py-2 space-y-1">
              {MOCK_MEMORIES.map((memory) => (
                <MemoryRow key={memory.yearsAgo} memory={memory} onOpen={mockAction} />
              ))}
            </div>
          </CollapsibleSection>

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

/**
 * Einheitlicher 44×44-Icon-Knopf (Glyph 18) für alle Aktionen im Schreibfeld
 * (Impuls wechseln/ausblenden, Anhänge, Formatier-Werkzeuge, Frage bearbeiten/
 * entfernen). Eine Größe app-weit im Tagebuch (Aras 749: „Icons gleich groß").
 * Touch-Ziel ≥ 44 px (EAA); `className` erlaubt negative Ränder in engen Leisten.
 */
function IconButton({
  icon: Icon,
  label,
  onClick,
  className,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`w-11 h-11 flex items-center justify-center rounded-full shrink-0 text-fg-muted hover:text-fg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${className ?? ""}`}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

/** Eine anlegbare tägliche Frage in der Verwaltung: Text + Bearbeiten + Entfernen. */
function QuestionRow({ question, onEdit, onRemove }: { question: string; onEdit: () => void; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/5 transition-colors">
      <span className="flex-1 min-w-0 text-sm text-fg">{question}</span>
      <IconButton icon={Pencil} label={t("diary.dailyEditAria", { question })} onClick={onEdit} className="-my-1" />
      <IconButton icon={Trash2} label={t("diary.dailyRemoveAria", { question })} onClick={onRemove} className="-my-1" />
    </div>
  );
}

/** Ein Rückblick-Eintrag „vor N Jahren": Stimmungs-Blase, Jahr-Pille, Datum, Text. */
function MemoryRow({ memory, onOpen }: { memory: MemoryEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  const yearsAgo = t("diary.memoryYearsAgo", { count: memory.yearsAgo });
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("diary.openEntryAria", { when: yearsAgo })}
      className="w-full flex items-start gap-3 px-2 py-2.5 min-h-[44px] text-start rounded-lg hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <span className="w-9 h-9 rounded-full flex items-center justify-center bg-surface-2 text-lg shrink-0" aria-hidden="true">
        {moodEmoji(memory.mood)}
      </span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-icon-violet-soft text-icon-violet shrink-0">
            {yearsAgo}
          </span>
          <span className="text-[11px] text-gray-400">{memory.date}</span>
        </span>
        <span className="block text-sm text-fg mt-1 line-clamp-2">{memory.text}</span>
      </span>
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
              {entry.attachments.includes("photo") && <Camera size={14} />}
              {entry.attachments.includes("voice") && <Mic size={14} />}
              {entry.attachments.includes("location") && <MapPin size={14} />}
            </span>
          )}
        </span>
        <span className="block text-sm text-fg line-clamp-2">{entry.text}</span>
      </span>
    </button>
  );
}
