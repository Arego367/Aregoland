import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import {
  BookOpen,
  Camera,
  HelpCircle,
  History,
  Lightbulb,
  type LucideIcon,
  MapPin,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Smile,
  Square,
  Trash2,
  X,
} from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { DIARY_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import CollapsibleSection from "./CollapsibleSection";
import FormattedText from "./FormattedText";
import SectionTile from "./SectionTile";
import NoticeBox from "./NoticeBox";
import AddEntryButton from "./AddEntryButton";
import SettingRow from "./SettingRow";
import Button from "./Button";
import Badge from "./Badge";
import TextField, { type TextFieldElement } from "./TextField";
import FormatToolbar, { type FormatToolId } from "./FormatToolbar";
import { ConfirmDialog, FullScreenDialog } from "./ui/AppDialog";
import InlineError from "./InlineError";
import { useDraft, useDraftValue } from "@/app/hooks/use-draft";
import { clearDraft, readDraft, writeDraft } from "@/app/lib/drafts";
import { applyFormat } from "@/app/lib/diary-format";
import { plainText } from "@/app/lib/text-format";
import { compressPhotoToDataUrl } from "@/app/lib/moments";
import { useVoiceRecorder } from "@/app/hooks/use-voice-recorder";
import {
  DIARY_EVENT,
  MAX_DIARY_QUESTIONS,
  addDiaryQuestion,
  deleteDiaryEntry,
  entriesOnThisDay,
  loadDiaryEntries,
  loadDiarySettings,
  moodWeek,
  newDiaryMediaId,
  removeDiaryQuestion,
  retrieveDiaryMediaFromCloud,
  saveDiaryEntry,
  setDiaryQuestionsEnabled,
  sweepDiaryOrphans,
  todayYmd,
  updateDiaryQuestion,
  type DiaryEntry,
  type DiaryMood,
  type DiaryPlace,
} from "@/app/lib/diary";
import {
  deleteDiaryMedia,
  getDiaryMedia,
  putDiaryMedia,
  getDiaryMediaView,
  fetchDiaryMediaOriginal,
  isDiaryCloudSearchable,
  isDiaryStorageFull,
  type DiaryMediaKind,
} from "@/app/lib/diary-media";
import MediaPreviewTile from "@/app/components/MediaPreviewTile";
import { ImagePlaceholder } from "@/app/components/ImageWithFallback";
import { FetchRowButton, NotOnDeviceSentence, StorageCheckNotice } from "@/app/components/MissingMediaNotice";
import { readStorage, type StorageReadFailure } from "@/app/lib/storage-read";

/**
 * Tagebuch — schnell schreiben ohne Pflicht-Vorlage, Stimmung pro Eintrag +
 * Verlauf, Anhänge (Foto/Sprachnotiz/Ort), ein Schreib-Impuls direkt über dem
 * Schreibfeld, Rückblick „An diesem Tag" über alle vergangenen Jahre,
 * optionale eigene tägliche Fragen (freiwillig, Standard aus) und eine per
 * Schalter zuschaltbare Formatier-Leiste (0.1.25).
 *
 * Alles liegt LOKAL auf dem Gerät (`diary.ts` + `diary-media.ts`): kein
 * Server sieht einen Eintrag, eine Stimmung, einen Anhang oder auch nur die
 * Liste — auch nicht verschlüsselt. Kein KI-Mitlesen.
 */

const MOODS: { level: DiaryMood; emoji: string; labelKey: string }[] = [
  { level: 5, emoji: "😄", labelKey: "diary.moodGreat" },
  { level: 4, emoji: "🙂", labelKey: "diary.moodGood" },
  { level: 3, emoji: "😐", labelKey: "diary.moodOkay" },
  { level: 2, emoji: "😕", labelKey: "diary.moodDown" },
  { level: 1, emoji: "😢", labelKey: "diary.moodSad" },
];

function moodEmoji(level: DiaryMood): string {
  return MOODS.find((m) => m.level === level)?.emoji ?? "😐";
}

/** Schreib-Impulse gegen die leere Seite (kleine Fragen, wechselbar). */
const PROMPT_KEYS = ["diary.prompt1", "diary.prompt2", "diary.prompt3", "diary.prompt4", "diary.prompt5"];

/** Balken-Höhe je Stimmungs-Stufe — volle Literale für den Tailwind-Scanner. */
const BAR_HEIGHT: Record<DiaryMood, string> = {
  1: "h-4",
  2: "h-8",
  3: "h-12",
  4: "h-16",
  5: "h-20",
};

function ymdToDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(y, (m ?? 1) - 1, d ?? 1);
  // An Invalid Date makes `Intl.DateTimeFormat.format` throw and takes the
  // whole screen down; `normalizeDiaryEntry` already keeps such dates out.
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

// Support #91: Schlüssel des angefangenen Eintrags (Text, Titel, Antworten).
const DIARY_DRAFT_TEXT = "diary-text";
const DIARY_DRAFT_TITLE = "diary-title";
const DIARY_DRAFT_ANSWERS = "diary-answers";
// Welcher Eintrag gerade bearbeitet wird — muss mit dem Text überleben, sonst
// entsteht aus einer Bearbeitung nach dem Neuaufbau ein zweiter Eintrag.
const DIARY_DRAFT_EDITING = "diary-editing";
const DIARY_DRAFT_KEYS = [DIARY_DRAFT_TEXT, DIARY_DRAFT_TITLE, DIARY_DRAFT_ANSWERS];
// 2951b: everything else the composer holds — mood, attachments, place and the
// day the entry belongs to. Without it a rebuild brought the text back but an
// empty mood and no photos, and saving then replaced the entry without them.
const DIARY_DRAFT_EXTRAS = "diary-extras";

interface ComposerExtras {
  mood: DiaryMood | null;
  photos: string[];
  voices: string[];
  place: DiaryPlace | null;
  /** YYYY-MM-DD, pinned when the composer opens — saving after midnight keeps the day. */
  date: string;
}

function readComposerExtras(): ComposerExtras | null {
  try {
    const raw = JSON.parse(readDraft(DIARY_DRAFT_EXTRAS) || "null") as Partial<ComposerExtras> | null;
    if (!raw || typeof raw !== "object") return null;
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const mood = typeof raw.mood === "number" && raw.mood >= 1 && raw.mood <= 5 ? (raw.mood as DiaryMood) : null;
    const place = raw.place && typeof raw.place === "object" && typeof raw.place.name === "string" ? raw.place : null;
    return {
      mood,
      photos: ids(raw.photos),
      voices: ids(raw.voices),
      place,
      date: typeof raw.date === "string" ? raw.date : "",
    };
  } catch {
    return null;
  }
}

/** Does the stored extras draft hold anything a person put there? (The date alone does not.) */
function extrasHaveContent(extras: ComposerExtras | null): boolean {
  return !!extras && (extras.mood != null || extras.photos.length > 0 || extras.voices.length > 0 || !!extras.place);
}
/** Feste Leer-Belegung — ein neues Objekt pro Render würde Effekte durchtreten. */
const EMPTY_ANSWERS: Record<string, string> = {};

interface DiaryScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function DiaryScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: DiaryScreenProps) {
  const { t, i18n } = useTranslation();
  const [entries, setEntries] = useState<DiaryEntry[]>(() => loadDiaryEntries());
  const [settings, setSettings] = useState(() => loadDiarySettings());

  // Composer
  // Support #91: Steht noch ein angefangener Eintrag im Speicher, geht der
  // Schreiber damit auf — sonst läge der gerettete Text unsichtbar hinter dem
  // „Neu"-Knopf.
  const [restoredExtras] = useState(() => readComposerExtras());
  const [writing, setWriting] = useState(
    () => DIARY_DRAFT_KEYS.some((k) => readDraft(k) !== "") || extrasHaveContent(restoredExtras),
  );
  // Support #91: Der Bearbeiten-Bezug überlebt den Neuaufbau zusammen mit dem
  // Text. Ohne ihn erschiene ein bearbeiteter Eintrag danach als NEUER und das
  // Speichern legte ein Duplikat an. `""` heißt „neuer Eintrag" (alle
  // Prüfstellen fragen nur, ob überhaupt etwas gesetzt ist).
  const [editingId, setEditingId, clearEditingDraft] = useDraft(DIARY_DRAFT_EDITING);
  // Support #91: angefangener Eintrag überlebt einen Neuaufbau der Oberfläche.
  // Ein FESTER Schlüssel, also auch beim Bearbeiten eines bestehenden Eintrags —
  // zusammen mit `editingId` oben bleibt dabei auch der Bearbeiten-Bezug
  // erhalten, sodass daraus kein zweiter Eintrag wird.
  const [draft, setDraft, clearDraftText] = useDraft(DIARY_DRAFT_TEXT);
  /** Titel-Zeile nur da, wenn geholt — das Schreibfeld fragt nie von selbst. */
  const [titleOpen, setTitleOpen] = useState(false);
  const [title, setTitle, clearTitleDraft] = useDraft(DIARY_DRAFT_TITLE);
  // 2951b: restored with the text, see `DIARY_DRAFT_EXTRAS`.
  const [mood, setMood] = useState<DiaryMood | null>(() => (writing ? restoredExtras?.mood ?? null : null));
  const [photos, setPhotos] = useState<string[]>(() => (writing ? restoredExtras?.photos ?? [] : []));
  const [voices, setVoices] = useState<string[]>(() => (writing ? restoredExtras?.voices ?? [] : []));
  const [place, setPlace] = useState<DiaryPlace | null>(() => (writing ? restoredExtras?.place ?? null : null));
  const [entryDate, setEntryDate] = useState<string>(() => (writing ? restoredExtras?.date || todayYmd() : ""));
  /**
   * A finished recording the storage refused (full, 2951o). It stays here —
   * never silently gone — until it is stored, or the person closes the composer.
   */
  const [unsavedVoice, setUnsavedVoice] = useState<string | null>(null);
  // Support #91: Antworten auf die Tagesfragen sind ebenfalls getippter Text.
  const [answers, setAnswers, clearAnswersDraft] = useDraftValue<Record<string, string>>(
    DIARY_DRAFT_ANSWERS,
    EMPTY_ANSWERS,
    (a) => Object.values(a).every((v) => !v.trim()),
  );
  /** Medien-Ids, die der Eintrag beim Öffnen hatte — für das Aufräumen. */
  const [initialMedia, setInitialMedia] = useState<string[]>([]);
  /** id → DataURL, damit Vorschau/Abspielen ohne erneuten IndexedDB-Zugriff geht. */
  const [mediaCache, setMediaCache] = useState<Record<string, string>>({});
  // Fehlt beim Bearbeiten ein Medium (`""`), horcht der Composer, ob es
  // nachträglich hier ankommt (Wunsch an ein eigenes Gerät, 12.9) — sonst stünde
  // der Satz noch da, wenn die Bytes längst liegen (0.1.69, P16).
  const missingMediaKey = Object.keys(mediaCache).filter((id) => mediaCache[id] === "").sort().join(",");
  useEffect(() => {
    if (!missingMediaKey) return;
    const ids = missingMediaKey.split(",");
    let alive = true;
    const recheck = async () => {
      const found: Record<string, string> = {};
      for (const id of ids) {
        const view = await getDiaryMediaView(id).catch(() => null);
        const url = view?.full ?? view?.preview;
        if (url) found[id] = url;
      }
      if (alive && Object.keys(found).length) setMediaCache((cache) => ({ ...cache, ...found }));
    };
    const onChange = () => { void recheck(); };
    window.addEventListener(DIARY_EVENT, onChange);
    return () => { alive = false; window.removeEventListener(DIARY_EVENT, onChange); };
  }, [missingMediaKey]);
  // Photos of the edited entry this device could not look for (0.1.69, „Wenn
  // das Gerät nicht nachsehen konnte") — their `""` in `mediaCache` is then not
  // „not here".
  const [mediaUnchecked, setMediaUnchecked] = useState<{ ids: string[]; failure: StorageReadFailure } | null>(null);
  const [mediaRechecking, setMediaRechecking] = useState(false);
  const [promptIndex, setPromptIndex] = useState(0);
  const [impulseHidden, setImpulseHidden] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [dailySkipped, setDailySkipped] = useState(false);
  // Eine Zeile für alle Absagen des Schreibfelds (Speichern, Foto, Aufnahme).
  // Sie steht unter dessen Knopf-Reihe und bleibt, bis der nächste Versuch läuft (`0 App Module.md` 0.1.56).
  const [composerError, setComposerError] = useState<string | null>(null);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  /** Reader → „Bearbeiten" while another, unsaved entry is open in the composer. */
  const [confirmSwitch, setConfirmSwitch] = useState<DiaryEntry | null>(null);
  // Das Schreibfeld ist das mehrzeilige Eingabefeld (0.1.37); es reicht seinen
  // eigenen Knoten durch, damit die Formatier-Leiste (0.1.25) auf der Auswahl
  // arbeiten kann.
  const textareaRef = useRef<TextFieldElement | null>(null);
  /** Gelesener Eintrag (fertig formatiert) — Schreiben läuft über den Composer. */
  const [viewingId, setViewingId] = useState<string | null>(null);

  // Fragen-Verwaltung
  const [questionsOpen, setQuestionsOpen] = useState(false);
  const [addingQuestion, setAddingQuestion] = useState(false);
  const [questionDraft, setQuestionDraft] = useState("");
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);

  const [memoryOpen, setMemoryOpen] = useState(true);
  const [moodOpen, setMoodOpen] = useState(true);
  const [entriesOpen, setEntriesOpen] = useState(true);

  const recorder = useVoiceRecorder();
  const cancelRecording = recorder.cancel;

  useEffect(() => {
    const refresh = () => {
      setEntries(loadDiaryEntries());
      setSettings(loadDiarySettings());
    };
    window.addEventListener(DIARY_EVENT, refresh);
    return () => window.removeEventListener(DIARY_EVENT, refresh);
  }, []);

  const memories = useMemo(() => entriesOnThisDay(entries), [entries]);
  const week = useMemo(() => moodWeek(entries), [entries]);
  const viewingEntry = useMemo(
    () => entries.find((e) => e.id === viewingId) ?? null,
    [entries, viewingId],
  );
  const hasAnyMood = useMemo(() => week.some((d) => d.mood != null), [week]);
  const weekdayFmt = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { weekday: "short" }),
    [i18n.language],
  );
  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long", year: "numeric" }),
    [i18n.language],
  );

  const showDaily = settings.questionsEnabled && settings.questions.length > 0 && !dailySkipped;

  // 2786f: which composer a media read belongs to. Every open, reset and the
  // unmount move it on; a read that comes back for an earlier one (entry A,
  // while B is open now) writes nothing — otherwise A's „could not check"
  // landed in B's composer, or cleared B's.
  const composerRun = useRef(0);
  useEffect(() => () => { composerRun.current++; }, []);

  const resetComposer = useCallback(() => {
    composerRun.current++;
    // 2951d: whatever closes the composer (save, delete, discard) closes the
    // microphone with it — otherwise it kept recording with nothing on screen.
    cancelRecording();
    setWriting(false);
    // Entwürfe direkt abschließen (nicht über die State-Setzer): resetComposer
    // läuft auch aus Abläufen, die den Schreiber im selben Zug zumachen.
    clearEditingDraft();
    clearDraftText();
    clearTitleDraft();
    setTitleOpen(false);
    setMood(null);
    setPhotos([]);
    setVoices([]);
    setPlace(null);
    clearAnswersDraft();
    clearDraft(DIARY_DRAFT_EXTRAS);
    setEntryDate("");
    setUnsavedVoice(null);
    setComposerError(null);
    setInitialMedia([]);
    setMediaUnchecked(null);
    setFormatOpen(false);
    setImpulseHidden(false);
    setDailySkipped(false);
  }, [cancelRecording]);

  // 2951b: keep mood, attachments, place and day next to the text draft while
  // the composer is open. Cleared by `resetComposer`.
  useEffect(() => {
    if (!writing) return;
    const extras: ComposerExtras = { mood, photos, voices, place, date: entryDate };
    // While editing it is kept even when emptied: on resume, „no extras" would
    // otherwise bring back what the person had just removed.
    if (extrasHaveContent(extras) || editingId) writeDraft(DIARY_DRAFT_EXTRAS, JSON.stringify(extras));
    else clearDraft(DIARY_DRAFT_EXTRAS);
  }, [writing, editingId, mood, photos, voices, place, entryDate]);

  const openNew = () => {
    resetComposer();
    setEntryDate(todayYmd());
    setWriting(true);
  };

  const openEntry = async (entry: DiaryEntry) => {
    composerRun.current++;
    const media = [...(entry.photos ?? []), ...(entry.voices ?? [])];
    setEditingId(entry.id);
    setDraft(entry.text);
    // Hat der Eintrag einen Titel, ist die Zeile natürlich da — sonst nicht.
    setTitle(entry.title ?? "");
    setTitleOpen(!!entry.title);
    setMood(entry.mood);
    setPhotos(entry.photos ?? []);
    setVoices(entry.voices ?? []);
    setPlace(entry.place ?? null);
    setEntryDate(entry.date);
    setUnsavedVoice(null);
    setComposerError(null);
    setAnswers(entry.answers ?? {});
    setInitialMedia(media);
    setFormatOpen(false);
    // Beim Bearbeiten drängt sich weder Impuls noch Fragen-Block auf; die
    // Fragen erscheinen nur, wenn der Eintrag schon Antworten trägt.
    setImpulseHidden(true);
    setDailySkipped(!(entry.answers && Object.keys(entry.answers).length > 0));
    setWriting(true);

    setMediaUnchecked(null);
    await readComposerMedia(media);
  };

  const readComposerMedia = async (ids: string[]) => {
    const run = composerRun.current;
    const loaded: Record<string, string> = {};
    const unchecked: string[] = [];
    let failure: StorageReadFailure | null = null;
    for (const id of ids) {
      // Beim Bearbeiten reicht die kleine Vorschau als Miniatur, falls dieses
      // Gerät das Foto aufs Spiegelbild reduziert hat (Behalten je Gerät, 851):
      // die Medien-Id bleibt beim Speichern erhalten, das Original in der Cloud.
      // `""` heißt: nachgesehen, liegt hier nicht (0.1.69) — anders als ein
      // fehlender Eintrag, der noch gelesen wird — unless the id is in
      // `mediaUnchecked`: then the device could not look.
      const read = await readStorage(() => getDiaryMediaView(id));
      loaded[id] = read.value?.full ?? read.value?.preview ?? "";
      if (read.failure) {
        unchecked.push(id);
        failure ??= read.failure;
      }
    }
    if (run !== composerRun.current) return;
    setMediaCache((cache) => ({ ...cache, ...loaded }));
    setMediaUnchecked(failure ? { ids: unchecked, failure } : null);
  };

  // 2951b: the composer came back after a rebuild. For an edit, the entry
  // tells which media it had when it was opened (for the clean-up on save and
  // cancel); a draft from before the extras were kept takes mood, attachments
  // and place from the entry, too. Then the attachments are read like on open.
  // The orphan sweep runs once here as well (12.2).
  useEffect(() => {
    if (writing) {
      const entry = editingId ? entries.find((e) => e.id === editingId) ?? null : null;
      let ids = [...photos, ...voices];
      if (entry) {
        setInitialMedia([...entry.photos, ...entry.voices]);
        if (!restoredExtras) {
          setMood(entry.mood);
          setPhotos(entry.photos);
          setVoices(entry.voices);
          setPlace(entry.place ?? null);
          ids = [...entry.photos, ...entry.voices];
        }
        if (!restoredExtras?.date) setEntryDate(entry.date);
      }
      if (title.trim()) setTitleOpen(true);
      if (ids.length) void readComposerMedia(ids);
    }
    void sweepDiaryOrphans(writing ? [...(restoredExtras?.photos ?? []), ...(restoredExtras?.voices ?? [])] : []).catch(() => {});
    // Once, on mount — the restored draft is the state this is about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recheckComposerMedia = () => {
    if (!mediaUnchecked || mediaRechecking) return;
    setMediaRechecking(true);
    void readComposerMedia(mediaUnchecked.ids).finally(() => setMediaRechecking(false));
  };

  /** Abbrechen: neu angelegte Medien wieder wegräumen, nichts bleibt liegen. */
  const cancelComposer = async () => {
    const added = [...photos, ...voices].filter((id) => !initialMedia.includes(id));
    resetComposer();
    // A failed delete is taken by the orphan sweep at the next open.
    await deleteDiaryMedia(added).catch(() => {});
  };

  /** Is something in the composer that closing it would throw away? */
  const composerDirty =
    writing &&
    (!!draft.trim() || !!title.trim() || Object.values(answers).some((v) => v.trim()) ||
      mood != null || photos.length > 0 || voices.length > 0 || !!place || recorder.recording || !!unsavedVoice);

  /** Reader → „Bearbeiten": never overwrite another open draft without asking (2951c). */
  const requestEdit = (entry: DiaryEntry) => {
    setViewingId(null);
    if (writing && editingId === entry.id) return; // already open in the composer
    if (composerDirty) { setConfirmSwitch(entry); return; }
    void openEntry(entry);
  };

  const confirmEditSwitch = async () => {
    const entry = confirmSwitch;
    setConfirmSwitch(null);
    if (!entry) return;
    await cancelComposer();
    await openEntry(entry);
  };

  const handleSave = async () => {
    setComposerError(null);
    const text = draft.trim();
    const cleanTitle = title.trim();
    const cleanAnswers = Object.fromEntries(
      Object.entries(answers).filter(([, value]) => value.trim()).map(([k, v]) => [k, v.trim()]),
    );
    // Ein Titel allein ist auch Inhalt; ein leerer Titel hält nie vom Speichern ab.
    const empty =
      !text && !cleanTitle && photos.length === 0 && voices.length === 0 && !place && mood == null &&
      Object.keys(cleanAnswers).length === 0;
    // 2951o: a recording the storage refused before is tried once more — the
    // entry must not be saved (and the composer closed) without it.
    let savedVoices = voices;
    if (unsavedVoice) {
      const id = await storeVoice(unsavedVoice, composerRun.current);
      if (!id) return;
      savedVoices = [...voices, id];
    }
    if (empty && savedVoices.length === 0) {
      setComposerError(t("diary.nothingToSave"));
      return;
    }
    const saved = saveDiaryEntry({
      id: editingId || undefined,
      date: entryDate || undefined,
      title: cleanTitle,
      text,
      mood,
      photos,
      voices: savedVoices,
      // An emptied name would leave a pin without words in the reading view.
      place: place ? { name: place.name.trim() || t("diary.placeDefaultName") } : undefined,
      answers: cleanAnswers,
    });
    // 1409e: Nichts abgelegt ⇒ nichts weggeräumt. Der Speicher hat den Eintrag
    // nicht angenommen; würde der Verfasser hier trotzdem geleert, wäre der Text
    // weg und niemand hätte ihn je gehabt. Warum es nicht ging, steht als
    // Status-Karte über der Seite (`StorageFailureNotice`, 0.1.13) — sie steht
    // schon, sobald der Schreibvorgang scheiterte.
    if (!saved) return;
    // Beim Bearbeiten entfernte Medien endgültig löschen.
    const removed = initialMedia.filter((id) => !photos.includes(id) && !savedVoices.includes(id));
    resetComposer();
    await deleteDiaryMedia(removed).catch(() => {});
    // Kein Erfolgs-Toast: der Eintrag steht ab jetzt in der Liste — das ist die
    // Rückmeldung (`0 App Module.md` 0.1.56).
  };

  const handleDelete = async (id: string) => {
    setConfirmDeleteId(null);
    const existed = loadDiaryEntries().some((e) => e.id === id);
    // 2951c: `false` with the entry still there = the storage refused the
    // shorter list. Then nothing is deleted, so nothing closes either; the
    // storage card above says why.
    if (!(await deleteDiaryEntry(id)) && existed) return;
    setViewingId((v) => (v === id ? null : v));
    // Only the composer that holds THIS entry closes — a different draft that
    // happens to be open stays as it is.
    if (writing && editingId === id) {
      const added = [...photos, ...voices].filter((m) => !initialMedia.includes(m));
      resetComposer();
      await deleteDiaryMedia(added).catch(() => {});
    }
    // Kein Erfolgs-Toast: der Eintrag ist aus der Liste verschwunden.
  };

  const onPickPhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // dieselbe Datei soll erneut wählbar sein
    if (!file) return;
    setComposerError(null);
    // 2951f: compressing takes a moment. If the composer was closed or another
    // entry opened meanwhile, the photo belongs to none of them.
    const run = composerRun.current;
    setBusyPhoto(true);
    try {
      const dataUrl = await compressPhotoToDataUrl(file);
      if (run !== composerRun.current) return;
      const id = newDiaryMediaId();
      await putDiaryMedia({ id, kind: "photo", dataUrl, storedAt: new Date().toISOString() });
      if (run !== composerRun.current) { void deleteDiaryMedia([id]).catch(() => {}); return; }
      setMediaCache((cache) => ({ ...cache, [id]: dataUrl }));
      setPhotos((list) => [...list, id]);
    } catch (err) {
      if (run === composerRun.current) {
        setComposerError(t(isDiaryStorageFull(err) ? "diary.photoStorageFull" : "diary.photoError"));
      }
    } finally {
      setBusyPhoto(false);
    }
  };

  /**
   * Puts a finished recording into the media store. On refusal it stays in
   * `unsavedVoice` with a sentence and a retry (2951o: never silently lost).
   * Returns the new media id, or `null` when it is not stored.
   */
  const storeVoice = async (dataUrl: string, run: number): Promise<string | null> => {
    const id = newDiaryMediaId();
    try {
      await putDiaryMedia({ id, kind: "voice", dataUrl, storedAt: new Date().toISOString() });
    } catch (err) {
      if (run === composerRun.current) {
        setUnsavedVoice(dataUrl);
        setComposerError(t(isDiaryStorageFull(err) ? "diary.voiceStorageFull" : "diary.voiceSaveError"));
      }
      return null;
    }
    if (run !== composerRun.current) { void deleteDiaryMedia([id]).catch(() => {}); return null; }
    setUnsavedVoice((u) => (u === dataUrl ? null : u));
    setMediaCache((cache) => ({ ...cache, [id]: dataUrl }));
    setVoices((list) => [...list, id]);
    return id;
  };

  const retryUnsavedVoice = () => {
    if (!unsavedVoice) return;
    setComposerError(null);
    void storeVoice(unsavedVoice, composerRun.current);
  };

  const onVoiceToggle = async () => {
    setComposerError(null);
    const run = composerRun.current;
    if (recorder.recording) {
      const result = await recorder.stop();
      if (run !== composerRun.current) return;
      if (result.dataUrl === null) {
        setComposerError(t(result.reason === "short" ? "diary.voiceTooShort" : "diary.voiceReadError"));
        return;
      }
      await storeVoice(result.dataUrl, run);
      return;
    }
    const ok = await recorder.start();
    // Not started because the composer closed meanwhile: nothing to say.
    if (!ok && run === composerRun.current) setComposerError(t("diary.micError"));
  };

  /** A place is a name the person types — no position is asked for (2951q). */
  const onAddPlace = () => {
    setComposerError(null);
    setPlace((current) => current ?? { name: t("diary.placeDefaultName") });
  };

  /** Formatier-Werkzeug auf die aktuelle Auswahl anwenden (App-Textformat). */
  const onApplyFormat = (tool: FormatToolId) => {
    const node = textareaRef.current;
    const start = node?.selectionStart ?? draft.length;
    const end = node?.selectionEnd ?? draft.length;
    const result = applyFormat(draft, start, end, tool);
    setDraft(result.text);
    // Auswahl nach dem Neu-Zeichnen zurücksetzen, sonst springt der Cursor ans Ende.
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(result.start, result.end);
    });
  };

  const submitQuestion = () => {
    const text = questionDraft.trim();
    if (!text) return;
    const stored = editingQuestionId ? updateDiaryQuestion(editingQuestionId, text) : addDiaryQuestion(text);
    // Not stored (storage full): keep the field open with the text — the
    // storage card above says why.
    if (!stored) return;
    setQuestionDraft("");
    setAddingQuestion(false);
    setEditingQuestionId(null);
  };

  const atQuestionLimit = settings.questions.length >= MAX_DIARY_QUESTIONS;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={t("diary.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-3 pb-8">
          {/* 1445: Ein Tagebuch-Eintrag liegt NUR auf diesem Gerät und in der
              eigenen Sicherung — den holt kein Server zurück. Nimmt der
              Speicher ihn nicht an, muss das hier stehen, bevor jemand den
              nächsten schreibt.
              Der leiseste Fall ist die ÄNDERUNG (1445q, in der Gegenprobe an
              `saveDiaryEntry` gemessen): der alte Stand bleibt stehen, gelöscht
              wird nichts, und die Oberfläche gibt trotzdem den geänderten
              Eintrag zurück. Der Mensch sieht seine Änderung also auf dem
              Schirm, abgelegt ist sie nicht — ohne diese Karte gäbe es dafür
              kein einziges Anzeichen. */}
          <StorageFailureNotice
            keys={DIARY_STORAGE_KEYS}
            title={t("diary.storageFullTitle")}
            fullBody={t("diary.storageFullBody")}
          />
          {/* Schnell schreiben: antippen, dann schreiben — keine Pflicht-Vorlage. */}
          {writing ? (
            <div className="rounded-2xl bg-surface-2 border border-line p-3 space-y-3">
              {/* Schreib-Impuls direkt über dem Feld. */}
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

              {/* Eigene tägliche Fragen — freiwillig, überspringbar, kein Zwang. */}
              {showDaily && (
                <div className="rounded-xl bg-surface border border-line p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">
                      {t("diary.dailyComposerTitle")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDailySkipped(true)}
                      className="min-h-[44px] -my-2 px-2 text-xs text-fg-muted hover:text-fg rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {t("diary.dailySkipToday")}
                    </button>
                  </div>
                  <p className="text-[11px] text-fg-muted leading-snug">{t("diary.dailyComposerHint")}</p>
                  <div className="space-y-2.5">
                    {settings.questions.map((question) => (
                      <TextField
                        key={question.id}
                        form="multiline"
                        id={`diary-answer-${question.id}`}
                        label={question.text}
                        rows={2}
                        value={answers[question.id] ?? ""}
                        onChange={(next) => setAnswers((a) => ({ ...a, [question.id]: next }))}
                        placeholder={t("diary.dailyAnswerPlaceholder")}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Zwei ruhige Angebote nebeneinander: Titel holen, Formatierung
                  einblenden. Beides sieht nur, wer es antippt. */}
              <div className="flex items-start gap-2">
                {!titleOpen && (
                  <button
                    type="button"
                    onClick={() => setTitleOpen(true)}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-2.5 rounded-lg text-xs font-medium text-fg-muted hover:text-fg hover:bg-fg/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shrink-0"
                  >
                    <Plus size={18} aria-hidden="true" />
                    <span>{t("diary.addTitle")}</span>
                  </button>
                )}
                <FormatToolbar
                  className="flex-1 min-w-0"
                  open={formatOpen}
                  onToggle={setFormatOpen}
                  onApply={onApplyFormat}
                  hint={t("diary.formatHint")}
                />
              </div>

              {/* Titel-Zeile — nur da, wenn geholt. Leer lassen ist immer erlaubt. */}
              {titleOpen && (
                <div className="flex items-center gap-2">
                  <TextField
                    autoFocus
                    value={title}
                    onChange={setTitle}
                    ariaLabel={t("diary.titleAria")}
                    placeholder={t("diary.titlePlaceholder")}
                    className="flex-1 min-w-0"
                  />
                  <IconButton
                    icon={X}
                    label={t("diary.removeTitle")}
                    onClick={() => { setTitle(""); setTitleOpen(false); }}
                  />
                </div>
              )}

              <TextField
                form="multiline"
                autoFocus
                ref={textareaRef}
                rows={4}
                value={draft}
                onChange={setDraft}
                placeholder={t("diary.editorPlaceholder")}
                ariaLabel={t("diary.editorAria")}
              />

              {/* Angehängte Fotos */}
              {photos.length > 0 && (
                <div>
                  <div className="flex flex-wrap gap-2">
                    {photos.map((id) => (
                      <span key={id} className="relative">
                        {mediaCache[id] ? (
                          <img
                            src={mediaCache[id]}
                            alt={t("diary.photoAlt")}
                            className="w-20 h-20 object-cover rounded-xl border border-line"
                          />
                        ) : mediaCache[id] === "" ? (
                          <ImagePlaceholder decorative className="w-20 h-20 rounded-xl border border-line" />
                        ) : (
                          <span className="block w-20 h-20 rounded-xl border border-line bg-surface-2" aria-hidden="true" />
                        )}
                        <IconButton
                          icon={X}
                          label={t("diary.removePhoto")}
                          onClick={() => setPhotos((list) => list.filter((x) => x !== id))}
                          className="absolute -top-2 -end-2 w-8 h-8 bg-surface-2 border border-line"
                        />
                      </span>
                    ))}
                  </div>
                  <DiaryPhotoRowState
                    missing={photos.filter((id) => mediaCache[id] === "" && !mediaUnchecked?.ids.includes(id))}
                    unchecked={photos.filter((id) => mediaCache[id] === "" && mediaUnchecked?.ids.includes(id))}
                    failure={photos.some((id) => mediaCache[id] === "" && mediaUnchecked?.ids.includes(id)) ? mediaUnchecked?.failure ?? null : null}
                    busy={mediaRechecking}
                    onRetry={recheckComposerMedia}
                  />
                </div>
              )}

              {/* Angehängte Sprachnotizen */}
              {voices.map((id) => (
                <VoiceNote
                  key={id}
                  dataUrl={mediaCache[id]}
                  missing={mediaCache[id] === ""}
                  action={mediaCache[id] === "" ? <DiaryCloudSearch ids={[id]} kind="voice" /> : undefined}
                  onRemove={() => setVoices((list) => list.filter((x) => x !== id))}
                />
              ))}

              {/* Angehängter Ort — Name tippt der Nutzer selbst, kein Dienst. */}
              {place && (
                <div className="flex items-center gap-2">
                  <MapPin size={18} className="text-icon-teal shrink-0" aria-hidden="true" />
                  <TextField
                    value={place.name}
                    onChange={(next) => setPlace({ ...place, name: next })}
                    ariaLabel={t("diary.placeNameAria")}
                    placeholder={t("diary.placeDefaultName")}
                    className="flex-1 min-w-0"
                  />
                  <IconButton icon={X} label={t("diary.removePlace")} onClick={() => setPlace(null)} />
                </div>
              )}

              {recorder.recording && (
                <NoticeBox tone="info">
                  {t("diary.recording", { seconds: recorder.seconds })}
                </NoticeBox>
              )}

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
                      className={`w-11 h-11 rounded-full flex items-center justify-center text-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        mood === m.level ? "bg-accent-soft ring-2 ring-accent" : "bg-surface hover:bg-fg/5"
                      }`}
                    >
                      <span className="sr-only">{t(m.labelKey)}</span>
                      <span aria-hidden="true">{m.emoji}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Anhänge links, Aktionen rechts. Die Knöpfe dürfen NICHT
                  schrumpfen (sonst wird die Beschriftung abgeschnitten) — also
                  bricht die Zeile um, statt über den Rand zu laufen: auf
                  schmalen Fenstern rutschen die Aktionen in eine zweite Zeile. */}
              <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-line">
                <div className="flex items-center gap-1">
                  <label className="w-11 h-11 flex items-center justify-center rounded-full shrink-0 text-fg-muted hover:text-fg hover:bg-fg/5 transition-colors cursor-pointer focus-within:ring-2 focus-within:ring-accent">
                    <Camera size={18} aria-hidden="true" />
                    <span className="sr-only">{t("diary.attachPhoto")}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      disabled={busyPhoto}
                      onChange={onPickPhoto}
                    />
                  </label>
                  <IconButton
                    icon={recorder.recording ? Square : Mic}
                    label={recorder.recording ? t("diary.recordStop") : t("diary.attachVoice")}
                    onClick={onVoiceToggle}
                    className={recorder.recording ? "text-danger" : undefined}
                  />
                  <IconButton
                    icon={MapPin}
                    label={t("diary.attachLocation")}
                    onClick={onAddPlace}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1 ms-auto">
                  {editingId && (
                    <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteId(editingId)}>
                      {t("diary.delete")}
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={cancelComposer}>
                    {t("common.cancel")}
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSave}
                    aria-describedby={composerError ? "tagebuch-absage" : undefined}
                  >
                    {t("diary.save")}
                  </Button>
                </div>
              </div>
              {/* Absage des Schreibfelds — Speichern, Foto, Aufnahme teilen
                  sich EINE Zeile unter ihrer Knopf-Reihe und sie bleibt stehen,
                  bis der nächste Versuch läuft (`0 App Module.md` 0.1.56).
                  Der Bereich steht immer (1745), sonst bleibt sie stumm. */}
              <InlineError id="tagebuch-absage">{composerError}</InlineError>
              {unsavedVoice && (
                <Button variant="ghost" size="sm" onClick={retryUnsavedVoice}>
                  {t("diary.voiceRetry")}
                </Button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={openNew}
              aria-label={t("diary.quickWriteAria")}
              className="w-full flex items-center gap-3 p-3 min-h-[56px] rounded-2xl bg-surface-2 border border-line text-start hover:bg-fg/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span className="w-9 h-9 rounded-full flex items-center justify-center bg-accent-soft text-accent shrink-0" aria-hidden="true">
                <Pencil size={18} />
              </span>
              <span className="flex-1 min-w-0 text-sm text-fg-muted">{t("diary.quickWritePlaceholder")}</span>
            </button>
          )}

          {/* Eigene tägliche Fragen anlegen/verwalten (freiwillig, opt-in). */}
          <CollapsibleSection
            variant="card"
            title={t("diary.dailyTitle")}
            leading={<SectionTile icon={HelpCircle} tone="indigo" />}
            isOpen={questionsOpen}
            onToggle={() => setQuestionsOpen((v) => !v)}
          >
            <div className="p-4 space-y-3">
              <NoticeBox tone="info">{t("diary.dailyIntro")}</NoticeBox>
              <SettingRow
                title={t("diary.dailyEnable")}
                description={t("diary.dailyEnableDesc")}
                checked={settings.questionsEnabled}
                onChange={setDiaryQuestionsEnabled}
              />
              {settings.questions.length > 0 && (
                <div className="space-y-1">
                  {settings.questions.map((question) =>
                    editingQuestionId === question.id ? (
                      <QuestionInput
                        key={question.id}
                        value={questionDraft}
                        onChange={setQuestionDraft}
                        onSubmit={submitQuestion}
                        onCancel={() => { setEditingQuestionId(null); setQuestionDraft(""); }}
                      />
                    ) : (
                      <div key={question.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-fg/5 transition-colors">
                        <span className="flex-1 min-w-0 text-sm text-fg">{question.text}</span>
                        <IconButton
                          icon={Pencil}
                          label={t("diary.dailyEditAria", { question: question.text })}
                          onClick={() => { setEditingQuestionId(question.id); setQuestionDraft(question.text); setAddingQuestion(false); }}
                          className="-my-1"
                        />
                        <IconButton
                          icon={Trash2}
                          label={t("diary.dailyRemoveAria", { question: question.text })}
                          onClick={() => removeDiaryQuestion(question.id)}
                          className="-my-1"
                        />
                      </div>
                    ),
                  )}
                </div>
              )}
              {addingQuestion ? (
                <QuestionInput
                  value={questionDraft}
                  onChange={setQuestionDraft}
                  onSubmit={submitQuestion}
                  onCancel={() => { setAddingQuestion(false); setQuestionDraft(""); }}
                />
              ) : atQuestionLimit ? (
                <NoticeBox tone="info">{t("diary.dailyMax")}</NoticeBox>
              ) : (
                /* Das Anlege-Muster (0.4) kommt aus dem Baustein, nicht von
                   Hand. Der Nachbau hier trug `hover:text-accent`,
                   `hover:border-line` und `hover:bg-surface` — alle drei auf
                   den Wert, den sie schon hatten, also gar keine Rückmeldung. */
                <AddEntryButton
                  label={t("diary.dailyAdd")}
                  onClick={() => { setAddingQuestion(true); setEditingQuestionId(null); setQuestionDraft(""); }}
                />
              )}
            </div>
          </CollapsibleSection>

          {/* Rückblick: „An diesem Tag" über alle vergangenen Jahre. */}
          {memories.length > 0 && (
            <CollapsibleSection
              variant="card"
              title={t("diary.memoryTitle")}
              leading={<SectionTile icon={History} tone="violet" />}
              isOpen={memoryOpen}
              onToggle={() => setMemoryOpen((v) => !v)}
            >
              <div className="px-2 py-2 space-y-1">
                {memories.map(({ yearsAgo, entry }) => (
                  <MemoryRow
                    key={entry.id}
                    yearsAgo={yearsAgo}
                    entry={entry}
                    dateLabel={dateFmt.format(ymdToDate(entry.date))}
                    onOpen={() => setViewingId(entry.id)}
                  />
                ))}
              </div>
            </CollapsibleSection>
          )}

          {/* Stimmungs-Verlauf: Tage ohne Eintrag bleiben leer — kein Schreib-Zwang. */}
          {hasAnyMood && (
            <CollapsibleSection
              variant="card"
              title={t("diary.moodHistoryTitle")}
              leading={<SectionTile icon={Smile} tone="teal" />}
              isOpen={moodOpen}
              onToggle={() => setMoodOpen((v) => !v)}
            >
              <div className="p-4">
                <MoodWeekChart week={week} weekdayFmt={weekdayFmt} />
              </div>
            </CollapsibleSection>
          )}

          {/* Einträge-Liste */}
          {entries.length > 0 ? (
            <CollapsibleSection
              variant="card"
              title={t("diary.entriesTitle")}
              leading={<SectionTile icon={BookOpen} tone="pink" />}
              isOpen={entriesOpen}
              onToggle={() => setEntriesOpen((v) => !v)}
            >
              <div className="px-2 py-2 space-y-1">
                <p className="text-xs text-fg-muted px-2">{t("diary.entriesSummary", { count: entries.length })}</p>
                {entries.map((entry) => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    dateLabel={dateFmt.format(ymdToDate(entry.date))}
                    onOpen={() => setViewingId(entry.id)}
                  />
                ))}
              </div>
            </CollapsibleSection>
          ) : (
            !writing && <NoticeBox tone="info">{t("diary.empty")}</NoticeBox>
          )}
        </div>
      </div>

      {/* Eintrag lesen — fertig formatiert. Geschrieben wird im Composer. */}
      <FullScreenDialog
        open={viewingEntry !== null}
        onClose={() => setViewingId(null)}
        title={viewingEntry ? dateFmt.format(ymdToDate(viewingEntry.date)) : ""}
        ariaLabel={t("diary.readAria")}
      >
        {viewingEntry && (
          <div className="space-y-4">
            {viewingEntry.title && (
              <h2 className="text-lg font-bold text-fg">{viewingEntry.title}</h2>
            )}
            {viewingEntry.mood && (
              <div className="flex items-center gap-2">
                <span className="text-2xl" aria-hidden="true">{moodEmoji(viewingEntry.mood)}</span>
                <span className="text-sm text-fg-muted">
                  {t(MOODS.find((m) => m.level === viewingEntry.mood)?.labelKey ?? "")}
                </span>
              </div>
            )}

            {viewingEntry.text && <FormattedText text={viewingEntry.text} variant="compact" />}

            {viewingEntry.answers &&
              Object.entries(viewingEntry.answers).map(([questionId, answer]) => {
                const question = settings.questions.find((q) => q.id === questionId);
                return (
                  <div key={questionId}>
                    <div className="text-xs font-semibold text-fg-muted">
                      {question?.text ?? t("diary.questionGone")}
                    </div>
                    <div className="text-sm text-fg whitespace-pre-wrap">{answer}</div>
                  </div>
                );
              })}

            <ReadMedia entry={viewingEntry} />

            {viewingEntry.place && (
              <div className="flex items-center gap-2 text-sm text-fg">
                <MapPin size={18} className="text-icon-teal shrink-0" aria-hidden="true" />
                {viewingEntry.place.name.trim() || t("diary.placeDefaultName")}
              </div>
            )}

            <div className="flex items-center gap-2 pt-2 border-t border-line">
              <Button onClick={() => requestEdit(viewingEntry)}>
                {t("diary.edit")}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmDeleteId(viewingEntry.id)}>
                {t("diary.delete")}
              </Button>
            </div>
          </div>
        )}
      </FullScreenDialog>

      <ConfirmDialog
        open={confirmDeleteId !== null}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title={t("diary.deleteConfirmTitle")}
        description={t("diary.deleteConfirmBody")}
        confirmLabel={t("diary.delete")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        onConfirm={() => { if (confirmDeleteId) void handleDelete(confirmDeleteId); }}
      />

      {/* delete-confirm-ok: Wechseln verwirft nur einen ungespeicherten Entwurf; eine Stufe (CEO 3276d) */}
      <ConfirmDialog
        open={confirmSwitch !== null}
        onOpenChange={(open) => { if (!open) setConfirmSwitch(null); }}
        title={t("diary.switchConfirmTitle")}
        description={t("diary.switchConfirmBody")}
        confirmLabel={t("diary.switchConfirm")}
        cancelLabel={t("common.cancel")}
        variant="destructive"
        onConfirm={() => { void confirmEditSwitch(); }}
      />
    </div>
  );
}

/**
 * Einheitlicher 44×44-Icon-Knopf (Glyph 18) für die Aktionen im Schreibfeld.
 * Eine Größe im ganzen Tagebuch; Touch-Ziel ≥ 44 px (EAA).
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
      className={`w-11 h-11 flex items-center justify-center rounded-full shrink-0 text-fg-muted hover:text-fg hover:bg-fg/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className ?? ""}`}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

/** Eingabe für eine eigene tägliche Frage (anlegen oder ändern). */
function QuestionInput({
  value,
  onChange,
  onSubmit,
  onCancel,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      <TextField
        autoFocus
        value={value}
        onChange={onChange}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); onSubmit(); }
          if (e.key === "Escape") onCancel();
        }}
        ariaLabel={t("diary.dailyQuestionAria")}
        placeholder={t("diary.dailyAddPlaceholder")}
        className="flex-1 min-w-0"
      />
      <Button size="sm" onClick={onSubmit}>{t("diary.dailySaveQuestion")}</Button>
      <Button variant="ghost" size="sm" onClick={onCancel}>{t("common.cancel")}</Button>
    </div>
  );
}

/**
 * Sprachnotiz abspielen. Die DataURL wird in eine Blob-URL gewandelt — manche
 * Browser (Edge) spielen `data:audio/webm` nicht ab. Native `<audio controls>`
 * bringt Tastatur-Bedienung und Screenreader-Namen mit.
 */
function VoiceNote({ dataUrl, missing = false, onRemove, action }: {
  dataUrl?: string;
  missing?: boolean;
  onRemove?: () => void;
  /** Steht unter der Zeile — „In deiner Wolke suchen", wenn die Datei hier fehlt. */
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!dataUrl) { setSrc(null); return; }
    let url: string | null = null;
    try {
      const [meta, base64] = dataUrl.split(",");
      const mime = /:(.*?);/.exec(meta)?.[1] ?? "audio/webm";
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      setSrc(url);
    } catch {
      setSrc(null);
    }
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [dataUrl]);

  return (
    <div className="p-2 rounded-xl bg-surface border border-line">
      <div className="flex items-center gap-2">
        <Mic size={18} className="text-icon-violet shrink-0" aria-hidden="true" />
        {/* Liegt die Datei hier nicht, tritt der Satz an die Stelle des Spielers —
            ein Spieler ohne Quelle wäre ein Knopf, der nichts tut. Kein Bild-Glyph
            dazu: die Zeile hat ihr Mikrofon schon (0.1.69). */}
        {missing
          ? <NotOnDeviceSentence glyph={false} className="flex-1 min-w-0 justify-start" text={t("common.notOnDevice.voice")} />
          : <audio controls src={src ?? undefined} aria-label={t("diary.voiceAria")} className="flex-1 min-w-0 h-9" />}
        {onRemove && <IconButton icon={X} label={t("diary.removeVoice")} onClick={onRemove} className="-my-2" />}
      </div>
      {action}
    </div>
  );
}

/**
 * „In deiner Wolke suchen" an Tagebuch-Medien, die auf diesem Gerät gar nicht
 * liegen (0.1.69). Verspricht das Suchen, nicht den Fund: ob je ein eigenes Gerät
 * sie hochgeladen hat, weiß dieses Gerät nicht. Steht nur, solange die eigene
 * Wolke hier eingerichtet ist — sonst gibt es keine Runde, und es bleibt beim
 * Satz, ohne Wegweiser zur Einrichtung. Eine Runde für alle übergebenen Ids; wird
 * etwas gefunden, legt es sich ab und die Stelle liest über `DIARY_EVENT` neu.
 */
function DiaryCloudSearch({ ids, kind, className = "mt-1.5 flex items-center gap-2 p-2 rounded-lg bg-current/10 text-xs" }: {
  ids: string[];
  kind: DiaryMediaKind;
  className?: string;
}) {
  const { t } = useTranslation();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let alive = true;
    void isDiaryCloudSearchable().then((ok) => { if (alive) setAvailable(ok); });
    return () => { alive = false; mounted.current = false; };
  }, []);
  if (!available || ids.length === 0) return null;
  const search = () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    void Promise.all(ids.map((id) => retrieveDiaryMediaFromCloud(id, kind).catch(() => false)))
      .then((found) => { if (mounted.current) setFailed(found.some((ok) => !ok)); })
      .finally(() => { if (mounted.current) setBusy(false); });
  };
  return (
    <FetchRowButton
      label={t("common.notOnDevice.cloudSearch")}
      aria={t("common.notOnDevice.cloudSearch")}
      busyLabel={t("chat.mediaMissing.searching")}
      icon={<Search size={16} aria-hidden="true" />}
      busy={busy}
      failedText={failed ? t("common.notOnDevice.cloudEmpty") : null}
      onClick={search}
      className={className}
    />
  );
}

/**
 * Ein gelesenes Tagebuch-Foto — Vollbild, oder auf einem „nur Vorschau"-Gerät nur
 * das Spiegelbild mit „Original laden" (Behalten je Gerät, 851p). Liegt hier gar
 * nichts davon, behält die Kachel ihren Platz mit dem Platzhalter (0.1.26), damit
 * die Erinnerung bleibt, dass dort etwas war; den Satz dazu trägt die Reihe
 * einmal, gezählt (0.1.69).
 */
function DiaryPhoto({ id, view }: { id: string; view: DiaryPhotoView | null }) {
  const { t } = useTranslation();
  const [fetched, setFetched] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const loadOriginal = () => {
    if (loading) return;
    setLoading(true);
    fetchDiaryMediaOriginal(id)
      .then((u) => { if (mounted.current && u) setFetched(u); })
      .catch(() => { /* bleibt beim Spiegelbild */ })
      .finally(() => { if (mounted.current) setLoading(false); });
  };

  const full = view?.full ?? fetched;
  if (full) {
    return (
      <img
        src={full}
        alt={t("diary.photoAlt")}
        className="w-28 h-28 object-cover rounded-xl border border-line"
      />
    );
  }
  if (view?.preview) {
    return (
      <button
        type="button"
        onClick={loadOriginal}
        aria-label={t("common.loadOriginal")}
        aria-busy={loading}
        className="overflow-hidden rounded-xl border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <MediaPreviewTile
          previewUrl={view.preview}
          loading={loading}
          alt={t("diary.photoAlt")}
          loadLabel={t("common.loadOriginal")}
          className="w-28 h-28 rounded-xl"
        />
      </button>
    );
  }
  return <ImagePlaceholder decorative className="w-28 h-28 rounded-xl border border-line" />;
}

type DiaryPhotoView = { full: string | null; preview: string | null };

/** Liegt von diesem Foto hier weder Original noch Spiegelbild? */
function isPhotoMissing(view: DiaryPhotoView | null | undefined): boolean {
  return !view?.full && !view?.preview;
}

/**
 * Lädt die Medien eines gelesenen Eintrags aus der lokalen IndexedDB. Bis
 * nachgesehen ist, steht nichts da; danach sagt jede fehlende Stelle, dass sie
 * hier nicht liegt, statt wegzufallen (0.1.69). Photos whose read failed are
 * not „not here": the row says once that the app could not check them, and why
 * (0.1.69, „Wenn das Gerät nicht nachsehen konnte").
 */
function ReadMedia({ entry }: { entry: DiaryEntry }) {
  const [media, setMedia] = useState<{
    photos: Record<string, DiaryPhotoView | null>;
    /** Photos this device could not look for — the storage is one, so one reason. */
    unchecked: string[];
    failure: StorageReadFailure | null;
    voices: Record<string, string>;
  } | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [round, setRound] = useState(0);
  // 2951k: keyed on the media ids, not the entry object — every reload of the
  // list makes a new object, and each sync tick would re-read every photo.
  const photoKey = (entry.photos ?? []).join(",");
  const voiceKey = (entry.voices ?? []).join(",");
  /** Something is still not here — only then is a `DIARY_EVENT` worth a re-read. */
  const incomplete = useRef(true);

  useEffect(() => {
    let alive = true;
    const photoIds = photoKey ? photoKey.split(",") : [];
    const voiceIds = voiceKey ? voiceKey.split(",") : [];
    const load = async () => {
      const photos: Record<string, DiaryPhotoView | null> = {};
      const unchecked: string[] = [];
      let failure: StorageReadFailure | null = null;
      for (const id of photoIds) {
        const read = await readStorage(() => getDiaryMediaView(id));
        photos[id] = read.value;
        if (read.failure) {
          unchecked.push(id);
          failure ??= read.failure;
        }
      }
      // Sprachnotizen werden nie reduziert: da ist die Datei oder nichts.
      const voices: Record<string, string> = {};
      for (const id of voiceIds) {
        const found = await getDiaryMedia(id).catch(() => null);
        if (found?.dataUrl) voices[id] = found.dataUrl;
      }
      if (!alive) return;
      incomplete.current =
        unchecked.length > 0 || photoIds.some((id) => isPhotoMissing(photos[id])) || voiceIds.some((id) => !voices[id]);
      setMedia({ photos, unchecked, failure, voices });
      setRechecking(false);
    };
    void load();
    const onChange = () => { if (incomplete.current) void load(); };
    window.addEventListener(DIARY_EVENT, onChange);
    return () => { alive = false; window.removeEventListener(DIARY_EVENT, onChange); };
  }, [photoKey, voiceKey, round]);

  if (!media) return null;
  const photos = entry.photos ?? [];
  const missingPhotos = photos.filter((id) => isPhotoMissing(media.photos[id]) && !media.unchecked.includes(id));
  const recheck = () => {
    setRechecking(true);
    setRound((n) => n + 1);
  };
  return (
    <>
      {photos.length > 0 && (
        <div>
          <div className="flex flex-wrap gap-2">
            {photos.map((id) => <DiaryPhoto key={id} id={id} view={media.photos[id] ?? null} />)}
          </div>
          <DiaryPhotoRowState
            missing={missingPhotos}
            unchecked={media.unchecked}
            failure={media.failure}
            busy={rechecking}
            onRetry={recheck}
          />
        </div>
      )}
      {(entry.voices ?? []).map((id) => (
        <VoiceNote
          key={id}
          dataUrl={media.voices[id]}
          missing={!media.voices[id]}
          action={media.voices[id] ? undefined : <DiaryCloudSearch ids={[id]} kind="voice" />}
        />
      ))}
    </>
  );
}

/**
 * What stands once below a diary photo row (0.1.69): for photos the device
 * could not look for, that and why ({@link StorageCheckNotice}); for photos it
 * checked and did not find, the counted sentence and „In deiner Wolke suchen".
 * The notice stays mounted after a successful re-check, so the now-true
 * sentence is announced in its place.
 */
function DiaryPhotoRowState({ missing, unchecked, failure, busy, onRetry }: {
  missing: string[];
  unchecked: string[];
  failure: StorageReadFailure | null;
  busy: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  // Once a failure stood here, the notice carries the row's state from then
  // on — it unmounting after the re-check would swallow the announcement.
  const [checking, setChecking] = useState(false);
  useEffect(() => { if (failure) setChecking(true); }, [failure]);
  if (failure || checking) {
    const count = failure ? unchecked.length : missing.length;
    return (
      <>
        {(failure || count > 0) && (
          <StorageCheckNotice
            className="mt-1.5"
            align="start"
            failure={failure}
            question={t("common.notChecked.photos", { count })}
            notThere={t("common.notOnDevice.photos", { count })}
            busy={busy}
            onRetry={onRetry}
          />
        )}
        {failure && missing.length > 0 && (
          <NotOnDeviceSentence className="mt-1.5 justify-start" text={t("common.notOnDevice.photos", { count: missing.length })} />
        )}
        {missing.length > 0 && <DiaryCloudSearch ids={missing} kind="photo" />}
      </>
    );
  }
  if (missing.length === 0) return null;
  return (
    <>
      <NotOnDeviceSentence className="mt-1.5 justify-start" text={t("common.notOnDevice.photos", { count: missing.length })} />
      <DiaryCloudSearch ids={missing} kind="photo" />
    </>
  );
}

/** 7-Tage-Stimmung als Balken (Höhe = Stufe) + Emoji; leere Tage bleiben leer. */
function MoodWeekChart({
  week,
  weekdayFmt,
}: {
  week: { date: string; mood: DiaryMood | null }[];
  weekdayFmt: Intl.DateTimeFormat;
}) {
  const { t } = useTranslation();
  const summary = week
    .map((day) => {
      const label = day.mood
        ? t(MOODS.find((m) => m.level === day.mood)?.labelKey ?? "")
        : t("diary.noEntry");
      return `${weekdayFmt.format(ymdToDate(day.date))}: ${label}`;
    })
    .join(", ");
  return (
    <div role="img" aria-label={t("diary.moodHistoryAria", { summary })} className="flex items-end justify-between gap-1">
      {week.map((day) => (
        <div key={day.date} className="flex-1 flex flex-col items-center gap-1" aria-hidden="true">
          <div className="h-24 flex flex-col items-center justify-end gap-1">
            {day.mood ? (
              <>
                <span className="text-base leading-none">{moodEmoji(day.mood)}</span>
                <span className={`w-3 rounded-full bg-accent ${BAR_HEIGHT[day.mood]}`} />
              </>
            ) : (
              <span className="w-3 h-1.5 rounded-full bg-line" />
            )}
          </div>
          <span className="text-[10px] text-fg-muted">{weekdayFmt.format(ymdToDate(day.date))}</span>
        </div>
      ))}
    </div>
  );
}

/** Ein Rückblick-Eintrag „vor N Jahren". */
export function MemoryRow({
  yearsAgo,
  entry,
  dateLabel,
  onOpen,
}: {
  yearsAgo: number;
  entry: DiaryEntry;
  dateLabel: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const label = t("diary.memoryYearsAgo", { count: yearsAgo });
  // Gemerkt statt bei jedem Neuzeichnen erneut zerlegt — die Liste zeichnet
  // sich bei jeder Änderung neu, der Eintragstext ändert sich dabei nicht.
  const preview = useMemo(() => plainText(entry.text), [entry.text]);
  return (
    <button
      type="button"
      onClick={onOpen}
      // The label replaces the row's content for a screen reader (7088).
      aria-label={t("diary.openEntryAria", { when: label })}
      aria-describedby={`${id}-date ${id}-mood ${id}-text`}
      className="w-full flex items-start gap-3 px-2 py-2.5 min-h-[44px] text-start rounded-lg hover:bg-fg/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className="w-9 h-9 rounded-full flex items-center justify-center bg-surface-2 text-lg shrink-0" aria-hidden="true">
        {entry.mood ? moodEmoji(entry.mood) : "📖"}
      </span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <Badge tone="violet" className="shrink-0">{label}</Badge>
          <span id={`${id}-date`} className="text-[11px] text-fg-muted">{dateLabel}</span>
          <span id={`${id}-mood`} hidden>{moodWord(entry.mood, t)}</span>
        </span>
        <span id={`${id}-text`} className="contents">
        {entry.title && <span className="block text-sm font-semibold text-fg mt-1">{entry.title}</span>}
        <span className={`block text-sm text-fg line-clamp-2 ${entry.title ? "" : "mt-1"}`}>
          {preview || (entry.title ? "" : t("diary.noText"))}
        </span>
        </span>
      </span>
    </button>
  );
}

/** The mood of an entry in a word; none = nothing. */
function moodWord(mood: DiaryMood | null | undefined, t: (k: string) => string): string {
  const key = MOODS.find((m) => m.level === mood)?.labelKey;
  return key ? t(key) : "";
}

/** Ein Tagebuch-Eintrag in der Liste: Stimmung, Datum, Text, Anhang-Symbole. */
export function EntryRow({ entry, dateLabel, onOpen }: { entry: DiaryEntry; dateLabel: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const hasPhoto = (entry.photos?.length ?? 0) > 0;
  const hasVoice = (entry.voices?.length ?? 0) > 0;
  // What the mood and the small signs say, in words for a screen reader (7088).
  const signs = [moodWord(entry.mood, t), hasPhoto && t("kreis.composeCapturePhoto"), hasVoice && t("kreis.composeCaptureVoice"), entry.place?.name].filter(Boolean).join(", ");
  // Siehe MemoryRow: gemerkt, damit die Liste nicht bei jedem Neuzeichnen jeden
  // Eintrag erneut zerlegt.
  const preview = useMemo(() => plainText(entry.text), [entry.text]);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("diary.openEntryAria", { when: dateLabel })}
      aria-describedby={signs ? `${id}-text ${id}-signs` : `${id}-text`}
      className="w-full flex items-start gap-3 px-2 py-2.5 min-h-[44px] text-start rounded-lg hover:bg-fg/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className="w-9 h-9 rounded-full flex items-center justify-center bg-surface-2 text-lg shrink-0" aria-hidden="true">
        {entry.mood ? moodEmoji(entry.mood) : "📖"}
      </span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-fg-muted">{dateLabel}</span>
          {(hasPhoto || hasVoice || entry.place) && (
            <span className="flex items-center gap-1 text-fg-muted" aria-hidden="true">
              {hasPhoto && <Camera size={14} />}
              {hasVoice && <Mic size={14} />}
              {entry.place && <MapPin size={14} />}
            </span>
          )}
        </span>
        {signs && <span id={`${id}-signs`} hidden>{signs}</span>}
        {/* Hat der Tag einen Titel, steht er statt der Text-Vorschau. */}
        <span id={`${id}-text`} className="block text-sm text-fg line-clamp-2">
          {entry.title ? (
            <span className="font-semibold">{entry.title}</span>
          ) : (
            preview || t("diary.noText")
          )}
        </span>
      </span>
    </button>
  );
}
