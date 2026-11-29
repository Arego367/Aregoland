/**
 * „Plan bearbeiten" / „Stundenplan anlegen" — die Seite eines Stundenplans
 * (11.31, 4234; Blatt Designer/In-Bau/Stundenplan-Zeiten-4234.html, Fassung 3).
 *
 * Eine Seite statt drei Blätter (Plan, Zeiten, Anlegen): Karten wie in den
 * Einstellungen (0.1.5 CollapsibleSection, Variante `card`), immer nur eine
 * offen — Stunden (4316: die Woche zum Antippen) · Plan · Zeiten der Stunden ·
 * Fächer · Freie Tage · Links · Ansicht bei dir, darunter „Weiteren Stundenplan
 * anlegen" und „Stundenplan löschen". Beim Bearbeiten speichert jede Änderung
 * sofort, wie die Einstellungen. Beim Anlegen ist es dieselbe Seite: alles
 * liegt zuerst nur hier (ein Entwurf), unten stehen Abbrechen und Anlegen —
 * wer abbricht, hat nichts angelegt.
 *
 * Die Zeiten sind eine KETTE (Aras, 4234): oben einmal „Erste Stunde beginnt
 * um" und „Länge einer Stunde", darunter die Zeilen, jede beginnt, wo die
 * vorige endet. Eine Doppelstunde ist doppelt so lang und zählt als zwei, eine
 * Pause behält ihre eigenen Minuten. Wer eine Zeile entfernt oder ändert,
 * verschiebt alle danach.
 *
 * Die Seite rendert der `KreisScreen` an Stelle des Gruppen-Fensters (sein
 * Kopf, 0.1.1); sie bringt nur den Inhalt.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "@/i18n/lookup";
import { BookOpen, CalendarDays, Camera, ChevronDown, ChevronRight, Clock, Copy, Eye, FileText, Home, Image as ImageIcon, Lock, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, ConfirmDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import AddEntryButton from "@/app/components/AddEntryButton";
import Button from "@/app/components/Button";
import ChoicePills from "@/app/components/ChoicePills";
import CollapsibleSection from "@/app/components/CollapsibleSection";
import EventColorField from "@/app/components/EventColorField";
import IconPicker from "@/app/components/IconPicker";
import InlineError from "@/app/components/InlineError";
import MultiSelect from "@/app/components/MultiSelect";
import NoticeBox from "@/app/components/NoticeBox";
import NumberField from "@/app/components/NumberField";
import PeoplePart, { SELF_ROW, type PersonRow } from "@/app/components/PeoplePart";
import RadioCardGroup from "@/app/components/RadioCardGroup";
import SectionTile from "@/app/components/SectionTile";
import SelectField from "@/app/components/SelectField";
import SettingRow from "@/app/components/SettingRow";
import TextField from "@/app/components/TextField";
import { SCREEN_BODY_TOP, SCREEN_EDGE } from "@/app/components/AppHeader";
import { CellSheet, FACH_BILDER, WochenFarben, type CellPlace } from "@/app/components/TimetableWeekGrid";
import { BildBlatt, BildTage, HausBlatt, TagBlatt } from "@/app/components/TimetableSourceSheets";
import { announceAttachment, deleteAttachment, newAttachmentId, putAttachment } from "@/app/lib/group-attachments";
import { compressPhotoToDataUrl } from "@/app/lib/moments";
import { readPdfText } from "@/app/lib/pdf-text";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import { getEntriesBySpace } from "@/app/lib/timetable";
import type { EventColor } from "@/app/lib/event-colors";
import { GERMAN_STATES, publicHolidays } from "@/app/lib/german-holidays";
import { schoolBreaks } from "@/app/data/german-school-holidays";
import {
  applyTimetableFromSpace,
  freeOn,
  heutigerTag,
  setTimetableDay,
  setTimetableImage,
  setTimetableSick,
  sickOn,
  chainEnd,
  webAddress,
  shortAddress,
  chainOf,
  chainRowMinutes,
  chainSuggestion,
  anchoredWeek,
  cellKey,
  createTimetableFromDraft,
  isSchoolBreakSchool,
  isSchoolDay,
  layChain,
  liveFreeDays,
  liveLinks,
  mondayOf,
  newChainRow,
  newSubjectId,
  newTimetablePieceId,
  removeTimetablePlan,
  renameTimetablePlan,
  setTimetableEditors,
  setTimetableFreeDay,
  setTimetableHolidays,
  setTimetableLink,
  setTimetableSchoolBreak,
  setTimetableSchoolDay,
  setTimetableSettings,
  setTimetableSlots,
  setTimetableSubject,
  setTimetableView,
  timetableEditMode,
  timetableEntriesFromText,
  timetableSubjects,
  timetableView,
  wirksameQuelle,
  zeigtRaster,
  type TimetableChainHead,
  type TimetableChainRow,
  type TimetableEditMode,
  type TimetableFoundEntry,
  type TimetableFreeDay,
  type TimetableLink,
  type TimetablePlan,
  type TimetableSlotKind,
  type TimetableSource,
  type TimetableSubjectPhoto,
  type TimetableSubjectView,
  type TimetableView,
  SUBJECT_PHOTOS_MAX,
  type TimetableWeek,
} from "@/app/lib/group-timetable";

/** Die Karten der Seite. */
export type TimetablePageCard = "hours" | "plan" | "times" | "subjects" | "free" | "links" | "view";

/** Wie die Seite aufgeht: welcher Plan (keiner = anlegen), welche Karte offen. */
export interface TimetablePageOpen {
  groupId: string;
  planId: string | null;
  card: TimetablePageCard | null;
  /** „Neues Fach" aus dem Stunden-Blatt: die Karte Fächer mit leerem Formular. */
  newSubject?: boolean;
  /** „Fach ändern" aus dem Stunden-Blatt: die Karte Fächer mit diesem Fach offen. */
  subject?: string;
  /** 4938: „Stundenplan anlegen" as a copy of this plan, into this group. */
  copyFrom?: { planId: string; targetGroupId: string };
}

const PAUSEN = [5, 10, 15, 20, 30];
const LESSON_DEFAULT = 45;

/** Name des Wochentags 0–4 in der Sprache der Oberfläche. */
function tagName(t: TFunction, weekday: number): string {
  return t(`kreis.weekday${weekday + 1}`);
}

function tagKurz(t: TFunction, weekday: number): string {
  return t(`kreis.weekdayShort${weekday + 1}`);
}

/** Der Name einer Zeile der Kette: „1. Stunde", „3.–4. Stunde", „Pause · 20 Min". */
function chainRowName(row: TimetableChainRow, rows: TimetableChainRow[], head: TimetableChainHead, t: TFunction): string {
  if (row.label.trim()) return row.label.trim();
  if (row.kind === "break") return t("kreis.timetableBreakMinutes", { n: chainRowMinutes(row, head.lessonMinutes) });
  let nr = 0;
  for (const r of rows) {
    if (r.kind === "break") continue;
    const von = nr + 1;
    nr += r.kind === "double" ? 2 : 1;
    if (r.id === row.id) return nr > von ? t("kreis.timetableSlotRange", { from: von, to: nr }) : t("kreis.timetableSlotNumber", { nr: von });
  }
  return "";
}

function minuten(zeit: string): number {
  const [h, m] = zeit.split(":").map((x) => Number(x) || 0);
  return h * 60 + m;
}

function uhrzeit(min: number): string {
  const m = Math.max(0, Math.min(min, 23 * 60 + 59));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** „01.01.2027" — Tag, Monat, Jahr. */
function datum(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

/** „23.12.–09.01." für eine Spanne, „01.01.2027" für einen Tag. */
function spanne(from: string, to: string): string {
  if (from === to) return datum(from);
  const [, m1, d1] = from.split("-");
  const [, m2, d2] = to.split("-");
  return `${d1}.${m1}.–${d2}.${m2}.`;
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const x = new Date(y, m - 1, d + n, 12);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

/** Ein leerer Entwurf für „Stundenplan anlegen" — mit dem Zeiten-Vorschlag ab 8:00. */
function entwurf(groupId: string, me: string): TimetablePlan {
  const v = chainSuggestion();
  return {
    id: "",
    groupId,
    name: "",
    nameUpdatedAt: "",
    source: "own",
    alternating: false,
    settingsUpdatedAt: "",
    slots: layChain(v.head, v.rows),
    lessons: [],
    subjects: [],
    freeDays: [],
    schoolDays: [],
    schoolBreaks: [],
    links: [],
    holidayState: "",
    chainStart: v.head.start,
    lessonMinutes: v.head.lessonMinutes,
    createdBy: me,
    createdAt: "",
  };
}

/** Ein Stück einer Liste nach Kennung setzen — für den Entwurf. */
function upsert<T extends { id: string }>(list: T[] | undefined, x: T): T[] {
  const rest = (list ?? []).filter((y) => y.id !== x.id);
  return [...rest, x];
}

/** Name + Adresse + Hinzufügen — für die Links am Plan und an einem Fach. */
function LinkFormular({ onAdd }: { onAdd: (name: string, url: string) => boolean }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [adresse, setAdresse] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const fehlerId = useId();
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-3 space-y-3">
      <TextField value={name} onChange={(v) => { setName(v); setFehler(null); }} maxLength={80} label={t("kreis.timetableLinkName")} placeholder={t("kreis.timetableLinkNamePlaceholder")} autoFocus />
      <TextField value={adresse} onChange={(v) => { setAdresse(v); setFehler(null); }} maxLength={2000} label={t("kreis.timetableLinkAddress")} placeholder="https://" inputMode="url" />
      <Button
        variant="secondary"
        block
        aria-describedby={fehlerId}
        disabled={!name.trim() || !adresse.trim()}
        onClick={() => {
          const url = webAddress(adresse);
          if (!url) { setFehler(t("kreis.timetableLinkInvalid")); return; }
          if (onAdd(name.trim(), url)) { setName(""); setAdresse(""); }
        }}
      >
        {t("kreis.timetableLinkAdd")}
      </Button>
      <InlineError id={fehlerId}>{fehler}</InlineError>
    </div>
  );
}

/** Eine Link-Zeile mit „Entfernen". */
function LinkZeile({ link, onRemove }: { link: { name: string; url: string }; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <li className="flex items-center gap-2 px-3 py-2 min-h-[44px]">
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-fg truncate">{link.name}</span>
        <span className="block text-[11px] text-fg-muted truncate">{shortAddress(link.url)}</span>
      </span>
      <Button variant="ghost" size="sm" onClick={onRemove} aria-label={t("kreis.timetableLinkRemoveAria", { name: link.name })}>
        {t("kreis.timetableRemove")}
      </Button>
    </li>
  );
}

/**
 * Ein Fach anlegen oder ändern: Name, Bild, Farbe, was jedes Mal mitmuss und
 * (4234) seine Links. Steht in der Karte Fächer.
 */
/**
 * A photo in the subject form (5265): one the subject already carries
 * (`attachmentId`, its blob read from this device) or one just taken
 * (`dataUrl`, laid down only on „Speichern"). `key` tells them apart.
 */
type FachFoto = { key: string; attachmentId?: string; mime: string; dataUrl?: string };

/** What the subject form hands over — the photos still as {@link FachFoto}. */
type FachEingabe = { name: string; symbol: string; color: EventColor; bring: string[]; links: TimetableLink[]; photos: FachFoto[] };

/** A thumbnail in the subject form, with its ✕ (5265). */
function FachFotoKachel({ foto, alt, onRemove }: { foto: FachFoto; alt: string; onRemove: () => void }) {
  const { t } = useTranslation();
  const { url } = useAttachmentDataUrl(foto.dataUrl ? "" : (foto.attachmentId ?? ""));
  const src = foto.dataUrl ?? url;
  return (
    <div className="relative">
      {src
        ? <img src={src} alt={alt} className="h-20 w-20 rounded-lg border border-line object-cover" />
        : <div className="h-20 w-20 rounded-lg border border-line bg-surface" role="img" aria-label={alt} />}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t("kreis.timetableSubjectPhotoRemove")}
        className="absolute top-1 end-1 w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

function FachFormular({ fach, onDone }: {
  fach: TimetableSubjectView | null;
  onDone: (f: FachEingabe) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(fach?.name ?? "");
  const [symbol, setSymbol] = useState(fach?.symbol ?? "🔨");
  const [farbe, setFarbe] = useState<EventColor>(fach?.color ?? "amber");
  const [mit, setMit] = useState((fach?.bring ?? []).join(", "));
  const [links, setLinks] = useState<TimetableLink[]>(fach?.links ?? []);
  const [linkOffen, setLinkOffen] = useState(false);
  const [fotos, setFotos] = useState<FachFoto[]>(() => (fach?.photos ?? []).map((ph) => ({ key: ph.attachmentId, attachmentId: ph.attachmentId, mime: ph.mime })));
  const kameraRef = useRef<HTMLInputElement>(null);
  const galerieRef = useRef<HTMLInputElement>(null);
  const fotoLesen = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      // A page of a book is read, not looked at: the edge of the plan's
      // picture (2000), so the title stays legible.
      const dataUrl = await compressPhotoToDataUrl(file, 2000);
      setFotos((x) => (x.length >= SUBJECT_PHOTOS_MAX ? x : [...x, { key: newAttachmentId(), mime: "image/jpeg", dataUrl }]));
    } catch { /* a photo that does not read is left out, as at the plan's picture */ }
  };
  const fotoAlt = t("kreis.timetableSubjectPhotoAlt", { subject: name.trim() || t("kreis.timetableSubjectNamePlaceholder") });
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-3 space-y-3">
      <TextField
        value={name}
        onChange={setName}
        maxLength={40}
        label={t("kreis.timetableSubjectName")}
        placeholder={t("kreis.timetableSubjectNamePlaceholder")}
        autoFocus={!fach}
      />
      <div>
        <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableSubjectSymbol")}</span>
        <IconPicker
          options={FACH_BILDER.map(([icon, key]) => ({ key: icon, icon, label: t(`kreis.timetableSymbol${key}`) }))}
          value={symbol}
          onChange={setSymbol}
          ariaLabel={t("kreis.timetableSubjectSymbol")}
        />
      </div>
      <div>
        <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableSubjectColor")}</span>
        {/* 4316: the colour row of appointments (0.1.42) — named tones and „+“. */}
        <EventColorField value={farbe} onChange={setFarbe} previewTitle={name.trim() || t("kreis.timetableSubjectNamePlaceholder")} ariaLabel={t("kreis.timetableSubjectColor")} />
      </div>
      <div>
        <TextField value={mit} onChange={setMit} maxLength={200} label={t("kreis.timetableBring")} placeholder={t("kreis.timetableBringPlaceholder")} />
        <p className="mt-1 text-[11px] text-fg-muted">{t("kreis.timetableSubjectBringHint")}</p>
      </div>
      <div>
        <span className="block mb-1.5 text-sm font-medium text-fg">{t("kreis.timetableLinks")}</span>
        {links.length > 0 && (
          <ul className="mb-2 rounded-xl border border-line bg-surface divide-y divide-line">
            {links.map((l) => <LinkZeile key={l.id} link={l} onRemove={() => setLinks((x) => x.filter((y) => y.id !== l.id))} />)}
          </ul>
        )}
        {linkOffen ? (
          <LinkFormular onAdd={(n, url) => { setLinks((x) => [...x, { id: newTimetablePieceId("lk"), name: n, url }]); setLinkOffen(false); return true; }} />
        ) : links.length < 10 && (
          <Button variant="ghost" size="sm" onClick={() => setLinkOffen(true)} className="text-accent">
            <Plus size={14} aria-hidden="true" /> {t("kreis.timetableLinkAddOpen")}
          </Button>
        )}
        <p className="mt-1 text-[11px] text-fg-muted">{t("kreis.timetableSubjectLinksHint")}</p>
      </div>
      <div>
        {/* 5265: photos of the subject — the school book, the workbook. */}
        <span className="block mb-1.5 text-sm font-medium text-fg">{t("kreis.timetableSubjectPhoto")}</span>
        {fotos.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {fotos.map((f) => <FachFotoKachel key={f.key} foto={f} alt={fotoAlt} onRemove={() => setFotos((x) => x.filter((y) => y.key !== f.key))} />)}
          </div>
        )}
        <input ref={kameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void fotoLesen(e.currentTarget)} />
        <input ref={galerieRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void fotoLesen(e.currentTarget)} />
        {fotos.length < SUBJECT_PHOTOS_MAX && (
          <div className="space-y-2">
            <Button block variant="secondary" onClick={() => kameraRef.current?.click()}>
              <Camera size={16} aria-hidden="true" /> {t("kreis.timetableSubjectPhotoTake")}
            </Button>
            <Button block variant="secondary" onClick={() => galerieRef.current?.click()}>
              <ImageIcon size={16} aria-hidden="true" /> {t("kreis.timetableSubjectPhotoPick")}
            </Button>
          </div>
        )}
        <p className="mt-1 text-[11px] text-fg-muted">{t("kreis.timetableSubjectPhotoHint")}</p>
      </div>
      <Button
        block
        onClick={() => onDone({ name: name.trim(), symbol, color: farbe, bring: mit.split(",").map((b) => b.trim()).filter(Boolean), links, photos: fotos })}
        disabled={name.trim().length === 0}
      >
        {fach ? t("common.save") : t("kreis.timetableSubjectCreate")}
      </Button>
    </div>
  );
}

/**
 * Die Zeiten als Kette: Beginn, Länge einer Stunde, die Zeilen mit ✕ und
 * „Was kommt als Nächstes?". Nur Pause (Minuten) und Doppelstunde (Tage) gehen
 * beim Antippen auf.
 */
function ZeitenKarte({ head, rows, onChange }: {
  head: TimetableChainHead;
  rows: TimetableChainRow[];
  onChange: (head: TimetableChainHead, rows: TimetableChainRow[]) => void;
}) {
  const { t } = useTranslation();
  const [offen, setOffen] = useState<string | null>(null);
  const [eigeneLaenge, setEigeneLaenge] = useState(head.lessonMinutes !== LESSON_DEFAULT);
  const [eigenePause, setEigenePause] = useState<Record<string, boolean>>({});
  const passt = (h: TimetableChainHead, r: TimetableChainRow[]) => chainEnd(h, r) <= 23 * 60 + 59;
  const [zuLang, setZuLang] = useState(false);
  const fehlerId = useId();
  const aendern = (h: TimetableChainHead, r: TimetableChainRow[]) => {
    if (!passt(h, r)) { setZuLang(true); return; }
    setZuLang(false);
    onChange(h, r);
  };
  const zeile = (id: string, patch: Partial<TimetableChainRow>) => aendern(head, rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  let at = minuten(head.start);
  return (
    <div className="p-3 space-y-3">
      <TextField
        form="time"
        value={head.start}
        onChange={(v) => { if (/^\d{2}:\d{2}$/.test(v)) aendern({ ...head, start: v }, rows); }}
        label={t("kreis.timetableFirstStart")}
      />
      <div>
        <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableLessonLength")}</span>
        <ChoicePills<"45" | "eigen">
          options={[
            { value: "45", label: t("kreis.timetableMinutesN", { n: LESSON_DEFAULT }) },
            { value: "eigen", label: t("kreis.timetableLengthOwn") },
          ]}
          value={eigeneLaenge ? "eigen" : "45"}
          onChange={(v) => {
            if (v === "eigen") { setEigeneLaenge(true); return; }
            setEigeneLaenge(false);
            aendern({ ...head, lessonMinutes: LESSON_DEFAULT }, rows);
          }}
          ariaLabel={t("kreis.timetableLessonLength")}
          className="w-full *:flex-1"
        />
        {eigeneLaenge && (
          <div className="mt-2 w-40">
            <NumberField
              value={head.lessonMinutes}
              onChange={(n) => { if (n !== null && n >= 1 && n <= 120) aendern({ ...head, lessonMinutes: Math.round(n) }, rows); }}
              min={1}
              max={120}
              clampToMax
              maxLength={3}
              unit={t("kreis.timetableMinutes")}
              ariaLabel={t("kreis.timetableLessonLengthAria")}
            />
          </div>
        )}
        <p className="mt-1.5 text-xs text-fg-muted">{t("kreis.timetableLessonLengthHint")}</p>
      </div>

      {rows.length > 0 && (
        <ul className="rounded-xl border border-line bg-surface-2 overflow-hidden">
          {rows.map((r, i) => {
            const von = at;
            at += chainRowMinutes(r, head.lessonMinutes);
            const name = chainRowName(r, rows, head, t);
            const pause = r.kind === "break";
            const doppel = r.kind === "double";
            const kannAuf = pause || doppel;
            const auf = offen === r.id && kannAuf;
            const getrennt = doppel ? (r.splitDays ?? []) : [];
            const unterzeile = doppel
              ? getrennt.length > 0
                ? t("kreis.timetableDoubleSplitLine", { days: getrennt.map((d) => tagKurz(t, d)).join(", ") })
                : t("kreis.timetableDouble")
              : null;
            const kopf = (
              <>
                <span className="flex-1 min-w-0">
                  <span className={`block text-sm ${pause ? "text-fg-muted" : "font-medium text-fg"}`}>{name}</span>
                  {unterzeile && <span className="block text-xs text-fg-muted">{unterzeile}</span>}
                </span>
                <span className={`tabular-nums text-sm ${pause ? "text-fg-muted" : "text-fg"}`}>{uhrzeit(von)}–{uhrzeit(at)}</span>
                {kannAuf && (auf
                  ? <ChevronDown size={18} aria-hidden="true" className="text-fg-muted shrink-0" />
                  : <ChevronRight size={18} aria-hidden="true" className="text-fg-muted shrink-0" />)}
              </>
            );
            const minutenWahl = !pause ? null : eigenePause[r.id] || !PAUSEN.includes(chainRowMinutes(r, head.lessonMinutes)) ? "eigen" : String(chainRowMinutes(r, head.lessonMinutes));
            return (
              <li key={r.id} className={i ? "border-t border-line" : ""}>
                <div className="flex items-center gap-1 pe-1">
                  {kannAuf ? (
                    <button
                      type="button"
                      onClick={() => setOffen(auf ? null : r.id)}
                      aria-expanded={auf}
                      className={`flex-1 min-w-0 flex items-center gap-3 min-h-[44px] ps-3 py-2 text-start hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${auf ? "bg-surface" : ""}`}
                    >
                      {kopf}
                    </button>
                  ) : (
                    <div className="flex-1 min-w-0 flex items-center gap-3 min-h-[44px] ps-3 py-2">{kopf}</div>
                  )}
                  <button
                    type="button"
                    onClick={() => { if (offen === r.id) setOffen(null); aendern(head, rows.filter((x) => x.id !== r.id)); }}
                    aria-label={t("kreis.timetableRowRemoveAria", { name })}
                    className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-danger hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
                {auf && pause && (
                  <div className="px-3 pb-3 pt-1 space-y-2 bg-surface">
                    <ChoicePills<string>
                      options={[
                        ...PAUSEN.map((n) => ({ value: String(n), label: t("kreis.timetableMinutesN", { n }) })),
                        { value: "eigen", label: t("kreis.timetableLengthOwn") },
                      ]}
                      value={minutenWahl ?? "eigen"}
                      onChange={(v) => {
                        if (v === "eigen") { setEigenePause((m) => ({ ...m, [r.id]: true })); return; }
                        setEigenePause((m) => ({ ...m, [r.id]: false }));
                        zeile(r.id, { minutes: Number(v) });
                      }}
                      ariaLabel={t("kreis.timetableLengthAria", { name })}
                      className="flex-wrap"
                    />
                    {minutenWahl === "eigen" && (
                      <div className="w-40">
                        <NumberField
                          value={chainRowMinutes(r, head.lessonMinutes)}
                          onChange={(n) => { if (n !== null && n >= 1 && n <= 240) zeile(r.id, { minutes: Math.round(n) }); }}
                          min={1}
                          max={240}
                          clampToMax
                          maxLength={3}
                          unit={t("kreis.timetableMinutes")}
                          ariaLabel={t("kreis.timetableMinutesAria", { name })}
                        />
                      </div>
                    )}
                  </div>
                )}
                {auf && doppel && (
                  <div className="px-3 pb-3 pt-1 space-y-2 bg-surface">
                    <p className="text-sm font-medium text-fg" id={`dd-${r.id}`}>{t("kreis.timetableDoubleDays")}</p>
                    <div role="group" aria-labelledby={`dd-${r.id}`} className="flex gap-1.5">
                      {[0, 1, 2, 3, 4].map((d) => {
                        const an = !getrennt.includes(d);
                        return (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={an}
                            onClick={() => zeile(r.id, { splitDays: an ? [...getrennt, d].sort() : getrennt.filter((x) => x !== d) })}
                            className={`flex-1 min-h-[44px] rounded-lg border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${an ? "bg-accent-soft text-accent border-accent" : "bg-surface-2 text-fg-muted border-line-strong"}`}
                          >
                            <span aria-hidden="true">{tagKurz(t, d)}</span>
                            <span className="sr-only">{tagName(t, d)}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-fg-muted">{t("kreis.timetableDoubleDaysHint")}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-fg-muted">{t("kreis.timetableChainHint")}</p>
      <InlineError id={fehlerId}>{zuLang ? t("kreis.timetableChainTooLong") : null}</InlineError>
      <div>
        <p className="text-sm font-medium text-fg mb-1.5">{t("kreis.timetableWhatNext")}</p>
        <div className="flex gap-2">
          {(["lesson", "double", "break"] as TimetableSlotKind[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-describedby={fehlerId}
              onClick={() => {
                const neu = newChainRow(k, rows);
                aendern(head, [...rows, neu]);
                if (k !== "lesson") setOffen(neu.id);
              }}
              className="flex-1 min-w-0 min-h-[44px] flex items-center justify-center gap-1 rounded-xl border border-dashed border-line text-xs font-semibold text-accent hover:bg-accent-soft transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Plus size={14} aria-hidden="true" />
              {t(k === "lesson" ? "kreis.timetableKindLesson" : k === "double" ? "kreis.timetableDouble" : "kreis.timetableSlotBreak")}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Ein Eintrag der Liste „Ferien und Termine": ein Feiertag des Landes oder ein eigener Eintrag. */
type FreiZeile =
  | { art: "feiertag"; date: string; key: string; school: boolean }
  | { art: "ferien"; from: string; to: string; key: string; school: boolean }
  | { art: "eigen"; day: TimetableFreeDay };

type FreiTagSchreiben = (day: Omit<TimetableFreeDay, "updatedAt" | "removed"> | { id: string; removed: true }) => boolean;
/** Several new own entries at once („Aus PDF eintragen", 5186) — one announce for all. */
type FreieTageSchreiben = (days: Omit<TimetableFreeDay, "updatedAt" | "removed">[]) => boolean;

/** The second line of an own entry (5184): „Ferien", „Termin · schulfrei" or „Termin". */
function eintragArt(t: TFunction, d: Pick<TimetableFreeDay, "kind">): string {
  if (d.kind === "holidays") return t("kreis.timetableFreeKindHolidays");
  return d.kind === "holiday" ? t("kreis.timetableFreeKindEventFree") : t("kreis.timetableFreeKindEvent");
}

/**
 * What already stands in the plan for „Aus PDF eintragen" (5186): the own
 * entries, and with a state its public holidays and school holidays — also
 * those set to „Doch Schule", they stand in the plan as well.
 */
function belegteSpannen(plan: TimetablePlan, today: string): { from: string; to: string; free: boolean }[] {
  const out = liveFreeDays(plan).map((d) => ({ from: d.from, to: d.to, free: d.kind !== "event" }));
  const state = plan.holidayState;
  if (state) {
    const y = Number(today.slice(0, 4));
    for (let j = y - 1; j <= y + 2; j++) for (const h of publicHolidays(state, j)) out.push({ from: h.date, to: h.date, free: true });
    for (const b of schoolBreaks(state)) out.push({ from: b.from, to: b.to, free: true });
  }
  return out;
}

/**
 * „Aus PDF eintragen" (5186, sheet `Schultermine-PDF-Fassung2-5186.html`):
 * the school's PDF is read on this device (`pdf-text.ts`, 0.1.122), the core
 * finds the entries (`timetableEntriesFromText`), a check list shows them —
 * what already stands in the plan grey — and „{n} eintragen" writes the
 * ticked ones as own entries, exactly as the form does. The PDF is not kept.
 * Entries that ended before today are left out: the card lists none of them.
 */
function PdfEintragen({ plan, today, onFreeDays, onOpen }: {
  plan: TimetablePlan;
  today: string;
  onFreeDays: FreieTageSchreiben;
  onOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const dateiRef = useRef<HTMLInputElement>(null);
  const [lesen, setLesen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [liste, setListe] = useState<{ file: string; rows: (TimetableFoundEntry & { key: string })[] } | null>(null);
  const [an, setAn] = useState<string[]>([]);
  const fehlerId = useId();
  const zeigen = (l: typeof liste) => { setListe(l); onOpen(l !== null); };
  const lies = async (file: File | undefined) => {
    if (!file) return;
    setFehler(null);
    setLesen(true);
    try {
      const { text } = await readPdfText(file);
      const found = timetableEntriesFromText(text, today, belegteSpannen(plan, today));
      const rows = found.filter((e) => e.to >= today).map((e, i) => ({ ...e, key: String(i) }));
      // Found, but all over (last year's PDF) is not „nothing found" (designer 5186j).
      if (rows.length === 0) setFehler(t(found.length > 0 ? "kreis.timetablePdfAllPast" : "kreis.timetablePdfNothing"));
      else {
        setAn(rows.filter((r) => !r.present).map((r) => r.key));
        zeigen({ file: file.name, rows });
      }
    } catch (e) {
      const reason = e instanceof Error ? e.message : "";
      setFehler(t(
        reason === "pdf_unsupported" ? "kreis.timetablePdfUnsupported"
          : reason === "photo_text_unsupported" ? "kreis.timetablePdfScanUnsupported"
            : reason === "photo_text_blocked" ? "kreis.timetablePdfScanUpdateApp"
              : "kreis.timetablePdfUnreadable",
      ));
    } finally {
      setLesen(false);
      if (dateiRef.current) dateiRef.current.value = "";
    }
  };
  if (liste) {
    const neu = liste.rows.filter((r) => !r.present && an.includes(r.key));
    return (
      <div className="rounded-xl border border-line bg-surface-2 p-3" data-timetable-pdf-list>
        <div className="space-y-3">
          <div>
            <p className="text-sm font-semibold text-fg">{t("kreis.timetablePdfRead")}</p>
            <p className="text-xs text-fg-muted break-all">{liste.file}</p>
          </div>
          <p className="text-xs text-fg-muted">{t("kreis.timetablePdfCheckHint")}</p>
          <MultiSelect<string>
            form="list"
            ariaLabel={t("kreis.timetablePdfRead")}
            options={liste.rows.map((r) => ({
              value: r.key,
              label: r.name,
              description: r.present ? t("kreis.timetablePdfPresent") : eintragArt(t, r),
              trailing: spanne(r.from, r.to),
              disabled: r.present,
            }))}
            value={an}
            onChange={setAn}
          />
          <Button
            variant="secondary"
            block
            disabled={neu.length === 0}
            onClick={() => {
              if (onFreeDays(neu.map((r) => ({ id: newTimetablePieceId("fd"), kind: r.kind, name: r.name, from: r.from, to: r.to })))) zeigen(null);
            }}
          >
            {t("kreis.timetablePdfEnter", { n: neu.length })}
          </Button>
          <Button variant="ghost" block className="text-fg-muted" onClick={() => zeigen(null)}>
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <input
        ref={dateiRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-timetable-pdf-input
        onChange={(e) => void lies(e.target.files?.[0])}
      />
      <Button variant="ghost" size="sm" className="text-accent" disabled={lesen} aria-describedby={fehlerId} onClick={() => dateiRef.current?.click()}>
        <FileText size={14} aria-hidden="true" /> {lesen ? t("kreis.timetablePdfReading") : t("kreis.timetablePdfAdd")}
      </Button>
      <InlineError id={fehlerId}>{fehler}</InlineError>
      <p className="text-xs text-fg-muted">{t("kreis.timetablePdfHint")}</p>
    </div>
  );
}

/**
 * Das Formular eines eigenen Eintrags (5184): Art „Ferien" · „Termin", Name,
 * Von, Bis (beim Termin freiwillig), beim Termin der Schalter „Ganzer Tag
 * schulfrei". Neu → „Eintragen"; ein bestehender Eintrag kommt ausgefüllt und
 * hat „Speichern" und „Entfernen" — er behält seine Kennung.
 */
function EintragForm({ day, onFreeDay, onDone }: {
  day: TimetableFreeDay | null;
  onFreeDay: FreiTagSchreiben;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [art, setArt] = useState<"holidays" | "event">(day?.kind === "holidays" ? "holidays" : "event");
  // An existing school-free Termin (`holiday`, also the own „Feiertag" from before 5184) has the switch on.
  const [frei, setFrei] = useState(day?.kind === "holiday");
  const [name, setName] = useState(day?.name ?? "");
  const [von, setVon] = useState(day?.from ?? "");
  const [bis, setBis] = useState(day && day.to !== day.from ? day.to : "");
  const [fehler, setFehler] = useState<string | null>(null);
  const fehlerId = useId();
  const schreiben = () => {
    const bisWert = bis || von;
    if (!name.trim() || !von || bisWert < von) { setFehler(t("kreis.timetableFreeDayInvalid")); return; }
    const kind: TimetableFreeDay["kind"] = art === "holidays" ? "holidays" : frei ? "holiday" : "event";
    if (onFreeDay({ id: day?.id ?? newTimetablePieceId("fd"), kind, name: name.trim(), from: von, to: bisWert })) onDone();
  };
  return (
    <div className="space-y-3">
      <ChoicePills<"holidays" | "event">
        options={[
          { value: "holidays", label: t("kreis.timetableFreeKindHolidays") },
          { value: "event", label: t("kreis.timetableFreeKindEvent") },
        ]}
        value={art}
        onChange={(v) => { setArt(v); setFehler(null); }}
        ariaLabel={t("kreis.timetableFreeDayKind")}
        className="w-full *:flex-1"
      />
      <TextField
        value={name}
        onChange={(v) => { setName(v); setFehler(null); }}
        maxLength={80}
        label={t("kreis.timetableFreeDayName")}
        placeholder={art === "holidays" ? t("kreis.timetableFreeDayNamePlaceholder") : t("kreis.timetableEventNamePlaceholder")}
        autoFocus={!day}
      />
      <div className="flex gap-2">
        <TextField form="date" value={von} onChange={(v) => { setVon(v); setFehler(null); }} label={t("kreis.timetableFreeFrom")} className="flex-1 min-w-0" />
        <TextField form="date" value={bis} onChange={(v) => { setBis(v); setFehler(null); }} label={t("kreis.timetableFreeTo")} className="flex-1 min-w-0" />
      </div>
      {art === "event" && (
        <SettingRow
          title={t("kreis.timetableEventFree")}
          description={t("kreis.timetableEventFreeHint")}
          checked={frei}
          onChange={setFrei}
        />
      )}
      <Button variant="secondary" block onClick={schreiben} aria-describedby={fehlerId} disabled={!name.trim() || !von}>
        {day ? t("common.save") : t("kreis.timetableFreeDayEnter")}
      </Button>
      <InlineError id={fehlerId}>{fehler}</InlineError>
      {day && (
        <Button variant="ghost" block className="text-danger" onClick={() => { if (onFreeDay({ id: day.id, removed: true })) onDone(); }}>
          <Trash2 size={14} aria-hidden="true" /> {t("kreis.timetableRemove")}
        </Button>
      )}
    </div>
  );
}

/**
 * Ferien und Termine (4234, 5184, 5185): Feiertage und Schulferien von selbst
 * (Bundesland; Feiertage auf dem Gerät gerechnet, Schulferien mit der App
 * geliefert — kein Server), jeder einzeln „Frei" / „Doch Schule" (Schulferien
 * für die ganze Spanne); eigene Ferien und Termine, ein Tipp öffnet sie zum Ändern.
 */
function FreieTageKarte({ plan, today, onState, onSchool, onSchoolBreak, onFreeDay, onFreeDays }: {
  plan: TimetablePlan;
  today: string;
  onState: (state: string) => void;
  onSchool: (date: string, school: boolean) => void;
  onSchoolBreak: (from: string, school: boolean) => void;
  onFreeDay: FreiTagSchreiben;
  onFreeDays: FreieTageSchreiben;
}) {
  const { t } = useTranslation();
  const [offen, setOffen] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  // The PDF's check list stands in place of both add buttons while open (5186).
  const [pdfListe, setPdfListe] = useState(false);
  const state = plan.holidayState ?? "";
  const bisJahr = addDays(today, 365);
  const zeilen: FreiZeile[] = useMemo(() => {
    const out: FreiZeile[] = [];
    if (state) {
      const y = Number(today.slice(0, 4));
      for (const h of [...publicHolidays(state, y), ...publicHolidays(state, y + 1)]) {
        if (h.date >= today && h.date <= bisJahr) out.push({ art: "feiertag", date: h.date, key: h.key, school: isSchoolDay(plan, h.date) });
      }
      for (const b of schoolBreaks(state)) {
        if (b.to >= today && b.from <= bisJahr) out.push({ art: "ferien", from: b.from, to: b.to, key: b.key, school: isSchoolBreakSchool(plan, b.from) });
      }
    }
    for (const d of liveFreeDays(plan)) if (d.to >= today) out.push({ art: "eigen", day: d });
    const start = (z: FreiZeile) => (z.art === "feiertag" ? z.date : z.art === "ferien" ? z.from : z.day.from);
    return out.sort((a, b) => start(a).localeCompare(start(b)));
  }, [plan, state, today, bisJahr]);

  return (
    <div className="p-3 space-y-3">
      <SelectField<string>
        label={t("kreis.timetableHolidaysSchoolAuto")}
        value={state}
        onChange={onState}
        options={[
          { value: "", label: t("kreis.timetableHolidaysOff") },
          ...GERMAN_STATES.map((s) => ({ value: s, label: t(`kreis.timetableState${s}`) })),
        ]}
      />
      {state && <p className="text-xs text-fg-muted">{t("kreis.timetableSchoolBreaksHint")}</p>}
      <p className="text-xs text-fg-muted">{t("kreis.timetableFreeDaysHint")}</p>
      {zeilen.length > 0 && (
        <ul className="rounded-xl border border-line bg-surface-2 overflow-hidden">
          {zeilen.map((z, i) => {
            const key = z.art === "feiertag" ? `ph-${z.date}` : z.art === "ferien" ? `sb-${z.from}` : z.day.id;
            const auf = offen === key;
            const titel = z.art === "feiertag" ? t(`kreis.holiday${z.key}`) : z.art === "ferien" ? t(`kreis.schoolBreak${z.key}`) : z.day.name;
            const art2 = z.art === "feiertag" ? t("kreis.timetableFreeKindPublic") : z.art === "ferien" ? t("kreis.timetableFreeKindSchoolBreak") : eintragArt(t, z.day);
            const wann = z.art === "feiertag" ? datum(z.date) : z.art === "ferien" ? spanne(z.from, z.to) : spanne(z.day.from, z.day.to);
            const durch = z.art !== "eigen" && z.school;
            return (
              <li key={key} className={i ? "border-t border-line" : ""}>
                <button
                  type="button"
                  onClick={() => setOffen(auf ? null : key)}
                  aria-expanded={auf}
                  className={`w-full flex items-center gap-3 min-h-[44px] px-3 py-2 text-start hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${auf ? "bg-surface" : ""}`}
                >
                  <span className="flex-1 min-w-0">
                    <span className={`block text-sm ${durch ? "text-fg-muted line-through" : "text-fg"}`}>{titel}</span>
                    <span className="block text-xs text-fg-muted">{durch ? t("kreis.timetableSchoolAnyway") : art2}</span>
                  </span>
                  <span className="tabular-nums text-xs text-fg-muted">{wann}</span>
                  {auf ? <ChevronDown size={18} aria-hidden="true" className="text-fg-muted shrink-0" /> : <ChevronRight size={18} aria-hidden="true" className="text-fg-muted shrink-0" />}
                </button>
                {auf && (
                  <div className="px-3 pb-3 pt-1 bg-surface">
                    {z.art !== "eigen" ? (
                      <ChoicePills<"frei" | "schule">
                        options={[
                          { value: "frei", label: t("kreis.timetableFree") },
                          { value: "schule", label: t("kreis.timetableSchoolAnyway") },
                        ]}
                        value={z.school ? "schule" : "frei"}
                        onChange={(v) => (z.art === "feiertag" ? onSchool(z.date, v === "schule") : onSchoolBreak(z.from, v === "schule"))}
                        ariaLabel={titel}
                        className="w-full *:flex-1"
                      />
                    ) : (
                      <EintragForm key={`${z.day.id}-${z.day.updatedAt}`} day={z.day} onFreeDay={onFreeDay} onDone={() => setOffen(null)} />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {form ? (
        <div className="rounded-xl border border-line bg-surface-2 p-3">
          <EintragForm day={null} onFreeDay={onFreeDay} onDone={() => setForm(false)} />
        </div>
      ) : (
        <>
          {!pdfListe && (
            <div>
              <Button variant="ghost" size="sm" onClick={() => setForm(true)} className="text-accent">
                <Plus size={14} aria-hidden="true" /> {t("kreis.timetableFreeDayAdd")}
              </Button>
            </div>
          )}
          <PdfEintragen plan={plan} today={today} onFreeDays={onFreeDays} onOpen={setPdfListe} />
        </>
      )}
    </div>
  );
}

/** The weekday 0–4 of a `YYYY-MM-DD`; -1 at the weekend. */
function wochentag(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  const wd = new Date(y, m - 1, d, 12).getDay();
  return wd === 0 || wd === 6 ? -1 : wd - 1;
}

/** A group the copy can go to (4938): where the person may create a timetable. */
export interface TimetableCopyTarget {
  groupId: string;
  name: string;
}

/**
 * „Stundenplan kopieren" (4938): „Wohin?" — the groups as chips, this group
 * first and chosen, then „Kopieren". It creates nothing: „Stundenplan anlegen"
 * opens prefilled, and only its „Anlegen" lays the copy down.
 */
function KopierenBlatt({ groupId, targets, onClose, onCopy }: {
  groupId: string;
  targets: TimetableCopyTarget[];
  onClose: () => void;
  onCopy: (targetGroupId: string) => void;
}) {
  const { t } = useTranslation();
  const [ziel, setZiel] = useState(groupId);
  const titel = t("kreis.timetableCopyTitle");
  const reihe = [...targets.filter((g) => g.groupId === groupId), ...targets.filter((g) => g.groupId !== groupId)];
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={titel} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{titel}</DialogTitle>
        <p className="text-sm font-medium text-fg" id="tt-copy-where">{t("kreis.timetableCopyWhere")}</p>
        <div role="radiogroup" aria-labelledby="tt-copy-where" className="flex flex-wrap gap-1.5">
          {reihe.map((g) => {
            const an = g.groupId === ziel;
            const hier = g.groupId === groupId;
            return (
              <button
                key={g.groupId}
                type="button"
                role="radio"
                aria-checked={an}
                onClick={() => setZiel(g.groupId)}
                className={`inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-lg border text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${an ? "bg-accent-soft text-accent border-accent ring-1 ring-accent" : "bg-surface-2 text-fg border-line-strong hover:border-fg-muted"}`}
              >
                {g.name}
                {hier && <span className="text-fg-muted">· {t("kreis.timetableCopyThisGroup")}</span>}
              </button>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={() => onCopy(ziel)} className="flex-1">{t("kreis.timetableCopy")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** The quiet uppercase head over a group of cards (as in the Menschen settings, 4936). */
function GruppenKopf({ children }: { children: ReactNode }) {
  return <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 pt-1">{children}</h3>;
}

export default function GroupTimetablePage({ open, plan, draft, plans, memberDeviceIds, myDeviceId, canEdit, canRemove, editPeople, myName, mayChangeNames, groupName, today, copyTargets, onAnnounce, onClose, onOpenPlan, onCopy }: {
  open: TimetablePageOpen;
  /** Der Plan beim Bearbeiten; `null` = anlegen. */
  plan: TimetablePlan | null;
  /** 4938: „Anlegen" of a copy — the prefilled draft (its `groupId` is the target group). */
  draft?: TimetablePlan;
  /** The plans of this group, for the pills at the top (4938). */
  plans: TimetablePlan[];
  /** Where the plan's photo travels (the blob goes separately, 11.20; 5113: „Bild wechseln" is here now). */
  memberDeviceIds: string[];
  /** The device id under which the plan is created — in the draft's group. */
  myDeviceId: string;
  /** 5017: may I change this plan (creator, ticked, or „Alle")? Without, only the pills and „Ansicht". */
  canEdit: boolean;
  /** I created the plan: delete, and „Wer darf ändern" (5017). */
  canRemove: boolean;
  /** 5017: the group's other people for „Ausgewählte" — one row per person, `id` their device id in the group. */
  editPeople: { id: string; name: string }[];
  /** My name for the own row „{Name} (du)" (5017). */
  myName: string;
  /** 5017: who may change the plan, for the notice of who may not; empty = no notice. */
  mayChangeNames: string[];
  /** The group's name — „Alle aus {Name}" when everybody is ticked (5017). */
  groupName: string;
  /** Der Schultag des Geräts (`YYYY-MM-DD`) — für „Diese Woche ist" und die freien Tage. */
  today: string;
  /** Where „Duplizieren" may go (4938); this group among them. */
  copyTargets: TimetableCopyTarget[];
  onAnnounce: (p: TimetablePlan | null) => void;
  /** Zurück; nach dem Anlegen mit der Kennung des neuen Plans und seiner Gruppe. */
  onClose: (created?: { id: string; groupId: string }) => void;
  /** A pill (a plan of this group) or „+ Neu" (`null`, 4938). */
  onOpenPlan: (planId: string | null) => void;
  /** „Kopieren" in „Stundenplan kopieren" (4938). */
  onCopy: (targetGroupId: string) => void;
}) {
  const { t } = useTranslation();
  const creating = plan === null;
  const [stand, setStand] = useState<TimetablePlan>(() => plan ?? draft ?? entwurf(open.groupId, myDeviceId));
  // Ein Plan, der von einem anderen Gerät her neu ankam, zeigt die Seite neu.
  useEffect(() => { if (plan) setStand(plan); }, [plan]);
  const [karte, setKarte] = useState<TimetablePageCard | null>(open.card ?? null);
  const [name, setName] = useState(stand.name);
  const [woche, setWoche] = useState<TimetableWeek>(() => (draft ? anchoredWeek(draft, today) : null) ?? stand.weekAnchor?.week ?? "A");
  const [ansicht, setAnsicht] = useState<TimetableView>(() => (plan ? timetableView(plan.id) : "timeline"));
  const [fach, setFach] = useState<string | "neu" | null>(open.newSubject ? "neu" : open.subject ?? null);
  const [linkForm, setLinkForm] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [rueckfrage, setRueckfrage] = useState(false);
  const [kopieren, setKopieren] = useState(false);
  const fehlerId = useId();
  const kette = useMemo(() => chainOf(stand), [stand]);
  // 4316: the card „Stunden" — the week to tap, in a plan of its own (a plan
  // from a house or a photo has no lessons to enter here).
  const stundenKarte = canEdit && !creating && zeigtRaster(stand) && wirksameQuelle(stand) !== "space";
  const [rasterWoche, setRasterWoche] = useState<TimetableWeek>(() => anchoredWeek(stand, today) ?? "A");
  const zeigWoche: TimetableWeek = stand.alternating ? rasterWoche : "A";
  const [zelle, setZelle] = useState<CellPlace | null>(null);
  // 5113: the sheets that left the group area — photo, house, a weekday of a photo plan.
  const [bildBlatt, setBildBlatt] = useState(false);
  const [hausBlatt, setHausBlatt] = useState(false);
  const [tagBlatt, setTagBlatt] = useState<number | null>(null);
  // 5113: „Heute frei" moved here from the area head — same rule as there: who
  // may change, on a school day that is today, in a plan with lessons.
  const echtHeute = heutigerTag();
  const heuteWd = wochentag(echtHeute);
  const heuteSchultag = heuteWd >= 0 && heuteWd <= 4;
  const planLeer = zeigtRaster(stand) && !stand.lessons.some((l) => !l.removed);
  const krank = heuteSchultag && sickOn(stand, echtHeute);
  const freiKnopf = canEdit && !creating && heuteSchultag && !freeOn(stand, echtHeute) && !planLeer;

  /**
   * Eine Änderung: beim Bearbeiten sofort abgelegt und an die Gruppe gegeben
   * (erst abgelegt, dann gefächert, 1409g); beim Anlegen nur im Entwurf.
   */
  const schreiben = (edit: () => TimetablePlan | null, draftEdit: (p: TimetablePlan) => TimetablePlan): boolean => {
    if (creating) { setStand((p) => draftEdit(p)); return true; }
    const neu = edit();
    if (!neu) { setFehler(t("kreis.timetablePlanRenameFailed")); return false; }
    setFehler(null);
    setStand(neu);
    onAnnounce(neu);
    return true;
  };

  const nameAblegen = () => {
    const n = name.trim();
    if (creating || !n || n === stand.name) return;
    schreiben(() => renameTimetablePlan(stand.id, n), (p) => p);
  };

  const einstellungen = (patch: { source?: TimetableSource; alternating?: boolean; week?: TimetableWeek }) => {
    const alternating = patch.alternating ?? stand.alternating;
    const w = patch.week ?? woche;
    if (patch.week) setWoche(patch.week);
    const weekAnchor = alternating ? { monday: mondayOf(today), week: w } : undefined;
    schreiben(
      () => setTimetableSettings(stand.id, { ...(patch.source ? { source: patch.source } : {}), alternating, ...(weekAnchor ? { weekAnchor } : {}) }),
      (p) => ({ ...p, source: patch.source ?? p.source, alternating, weekAnchor }),
    );
  };

  const zeiten = (head: TimetableChainHead, rows: TimetableChainRow[]) => {
    const slots = layChain(head, rows);
    schreiben(
      () => setTimetableSlots(stand.id, slots, head),
      (p) => ({ ...p, slots, chainStart: head.start, lessonMinutes: head.lessonMinutes }),
    );
  };

  const fachAblegen = async ({ photos: fotos, ...f }: FachEingabe, alt: TimetableSubjectView | null, edited = true): Promise<boolean> => {
    // 5265: a new photo's blob first on this device, then the reference on
    // the subject, then the blob out to the members — as the plan's picture.
    const neu: { id: string; foto: FachFoto }[] = [];
    const photos: TimetableSubjectPhoto[] = [];
    for (const foto of fotos) {
      if (foto.attachmentId) { photos.push({ attachmentId: foto.attachmentId, mime: foto.mime }); continue; }
      if (!foto.dataUrl) continue;
      const id = newAttachmentId();
      if (!(await putAttachment(id, { dataUrl: foto.dataUrl, mime: foto.mime, groupId: stand.groupId }))) continue;
      neu.push({ id, foto });
      photos.push({ attachmentId: id, mime: foto.mime });
    }
    const subject = { id: alt?.id || newSubjectId(), ...f, ...(photos.length > 0 ? { photos } : {}) };
    const ok = schreiben(
      () => setTimetableSubject(stand.id, subject, alt?.name),
      (p) => ({ ...p, subjects: upsert(p.subjects, { ...subject, updatedAt: "" }) }),
    );
    if (!ok) {
      for (const n of neu) void deleteAttachment(n.id);
      return false;
    }
    for (const n of neu) announceAttachment(n.id, { dataUrl: n.foto.dataUrl!, mime: n.foto.mime, groupId: stand.groupId }, memberDeviceIds);
    // A photo taken off in the form: its reference is gone, so is its blob
    // here. („Neues Fach" under a known name never saw those photos — they
    // are not taken off, only no longer named; the group's clean-up takes them.)
    const behalten = new Set(photos.map((ph) => ph.attachmentId));
    if (edited) for (const ph of alt?.photos ?? []) if (!behalten.has(ph.attachmentId)) void deleteAttachment(ph.attachmentId);
    return true;
  };

  const anlegen = () => {
    const n = name.trim();
    if (!n) return;
    const weekAnchor = stand.alternating ? { monday: mondayOf(today), week: woche } : undefined;
    const neu = createTimetableFromDraft(stand, n, { deviceId: myDeviceId }, weekAnchor);
    // 1409g: nichts abgelegt ⇒ nichts gefächert; die Speicher-Karte sagt warum (0.1.13).
    if (!neu) { setFehler(t("kreis.timetablePlanCreateFailed")); return; }
    setTimetableView(neu.id, ansicht);
    onAnnounce(neu);
    onClose({ id: neu.id, groupId: neu.groupId });
  };

  // 5017: „Wer darf ändern" — the creator's own row always ticked.
  const rechteModus = timetableEditMode(stand);
  const rechteZeilen: PersonRow[] = [
    { value: SELF_ROW, label: t("day.peopleSelfRow", { name: myName }), short: t("day.peopleYou") },
    ...editPeople.map((p) => ({ value: p.id, label: p.name, short: p.name })),
  ];
  const rechteGewaehlt = [SELF_ROW, ...(stand.editors ?? []).filter((id) => editPeople.some((p) => p.id === id))];
  const rechte = (mode: TimetableEditMode, editors: string[]) => schreiben(
    () => setTimetableEditors(stand.id, mode, editors),
    (p) => ({ ...p, editMode: mode, editors: mode === "chosen" ? editors : undefined }),
  );
  const nurName = mayChangeNames.length === 0 ? null : mayChangeNames.length === 1
    ? t("kreis.timetableOnlyOneMayChange", { name: mayChangeNames[0] })
    : t("kreis.timetableOnlySomeMayChange", { names: mayChangeNames.slice(0, -1).join(", "), last: mayChangeNames[mayChangeNames.length - 1] });

  const card = (k: TimetablePageCard) => ({ isOpen: karte === k, onToggle: () => setKarte(karte === k ? null : k) });
  const faecher = timetableSubjects(stand);
  const gewaehlt = fach && fach !== "neu" ? faecher.find((f) => f.name === fach) ?? null : null;
  const links = liveLinks(stand);

  const nameFeld = (
    <TextField
      value={name}
      onChange={(v) => { setName(v); setFehler(null); }}
      onBlur={nameAblegen}
      maxLength={40}
      label={t("kreis.timetablePlanNameLabel")}
      placeholder={t("kreis.timetablePlanNamePlaceholder")}
      autoFocus={creating}
    />
  );

  // 4938: „Stundenplan anlegen" asks only the card „Plan" — the rest is set
  // on „Plan bearbeiten" of the new plan (Aras: create first, adjust after).
  if (creating) {
    return (
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-3 pb-8">
          <GruppenKopf>{t("kreis.timetableCardPlan")}</GruppenKopf>
          <div className="bg-surface border border-line rounded-2xl p-3 space-y-3">
            {nameFeld}
            <div>
              <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableSourceQuestion")}</span>
              <RadioCardGroup<TimetableSource>
                ariaLabel={t("kreis.timetableSourceQuestion")}
                value={stand.source}
                onChange={(q) => einstellungen({ source: q })}
                options={[
                  { value: "own", label: t("kreis.timetableSourceOwnTitle"), description: t("kreis.timetableSourceOwnDesc"), icon: <Pencil size={20} aria-hidden="true" /> },
                  { value: "image", label: t("kreis.timetableSourceImageTitle"), description: t("kreis.timetableSourceImageDesc"), icon: <ImageIcon size={20} aria-hidden="true" /> },
                  { value: "space", label: t("kreis.timetableSourceSpaceTitle"), description: t("kreis.timetableSourceSpaceDesc"), icon: <Home size={20} aria-hidden="true" /> },
                ]}
              />
            </div>
            <SettingRow
              title={t("kreis.timetableAlternating")}
              description={t("kreis.timetableAlternatingDesc")}
              checked={stand.alternating}
              onChange={(on) => einstellungen({ alternating: on })}
            />
            {stand.alternating && (
              <div>
                <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableWeekIs")}</span>
                <ChoicePills<TimetableWeek>
                  options={[
                    { value: "A", label: t("kreis.timetableWeekLabel", { week: "A" }) },
                    { value: "B", label: t("kreis.timetableWeekLabel", { week: "B" }) },
                  ]}
                  value={woche}
                  onChange={(w) => einstellungen({ week: w })}
                  ariaLabel={t("kreis.timetableWeekIs")}
                  className="w-full *:flex-1"
                />
                <p className="mt-1.5 text-xs text-fg-muted">{t("kreis.timetableWeekAuto")}</p>
              </div>
            )}
          </div>
          <InlineError id={fehlerId}>{fehler}</InlineError>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => onClose()} className="flex-1">{t("common.cancel")}</Button>
            <Button onClick={anlegen} disabled={!name.trim()} aria-describedby={fehlerId} className="flex-1">{t("kreis.timetableCreate")}</Button>
          </div>
        </div>
      </div>
    );
  }

  const planReihe = plans.filter((p) => !p.deleted);
  return (
    <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
      <div className="max-w-2xl mx-auto space-y-3 pb-8">
        {/* 4938: the plans of this group side by side, the open one chosen; „+ Neu" beside them. */}
        <div className="flex flex-wrap items-center gap-2">
          {planReihe.length > 0 && (
            <ChoicePills<string>
              options={planReihe.map((p) => ({ value: p.id, label: p.name }))}
              value={stand.id}
              onChange={(id) => { if (id !== stand.id) onOpenPlan(id); }}
              ariaLabel={t("kreis.timetableWhosePlan")}
              className="flex-wrap"
            />
          )}
          {canEdit && (
            <AddEntryButton size="sm" block={false} label={t("kreis.timetablePlanNew")} ariaLabel={t("kreis.timetableAddPlan")} onClick={() => onOpenPlan(null)} />
          )}
        </div>
        {!canEdit && nurName && (
          <NoticeBox tone="info" icon={<Lock size={16} />}>{nurName}</NoticeBox>
        )}
        {/* 5113: „Bild wechseln" / „Neu holen" — were under the plan in the group. */}
        {canEdit && stand.source === "image" && (
          <button
            type="button"
            onClick={() => setBildBlatt(true)}
            className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ImageIcon size={14} aria-hidden="true" />
            {t(stand.image ? "kreis.timetableImageChange" : "kreis.timetableImageAdd")}
          </button>
        )}
        {canEdit && stand.source === "space" && (
          <button
            type="button"
            onClick={() => setHausBlatt(true)}
            className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <RefreshCw size={14} aria-hidden="true" />
            {t(stand.spaceLink ? "kreis.timetableFromSpaceAgain" : "kreis.timetableFromSpaceAdd")}
          </button>
        )}

        {/* 5113: a photo plan's days — the same place as „Stunden" in a plan of its own. */}
        {canEdit && !zeigtRaster(stand) && (
          <>
            <GruppenKopf>{t("kreis.timetableCardDays")}</GruppenKopf>
            <div className="bg-surface border border-line rounded-2xl p-3 space-y-2">
              <p className="text-xs text-fg-muted">{t("kreis.timetableDaysHint")}</p>
              <BildTage plan={stand} heute={heuteSchultag ? heuteWd : -1} onTag={setTagBlatt} />
            </div>
          </>
        )}

        {stundenKarte && (
          <>
            <GruppenKopf>{t("kreis.timetableCardHours")}</GruppenKopf>
            <div className="bg-surface border border-line rounded-2xl p-3 space-y-2">
              <p className="text-xs text-fg-muted">{t("kreis.timetableHoursHint")}</p>
              {stand.alternating && (
                <ChoicePills<TimetableWeek>
                  options={[
                    { value: "A", label: t("kreis.timetableWeekLabel", { week: "A" }) },
                    { value: "B", label: t("kreis.timetableWeekLabel", { week: "B" }) },
                  ]}
                  value={zeigWoche}
                  onChange={setRasterWoche}
                  ariaLabel={t("kreis.timetableAlternatingAria", { name: stand.name })}
                />
              )}
              <WochenFarben
                plan={stand}
                woche={zeigWoche}
                heute={wochentag(today)}
                onCell={(weekday, slotId, part) => setZelle({ weekday, key: cellKey(slotId, part) })}
                selected={zelle}
              />
            </div>
          </>
        )}

        {canEdit && (
          <CollapsibleSection variant="card" title={t("kreis.timetableCardSubjects")} leading={<SectionTile icon={BookOpen} tone="green" />} {...card("subjects")}>
            <div className="p-3 space-y-3">
              {faecher.length === 0 ? (
                <p className="text-xs text-fg-muted">{t("kreis.timetableNoSubjects")}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {faecher.map((f) => {
                    const an = fach === f.name;
                    return (
                      <button
                        key={f.name}
                        type="button"
                        aria-pressed={an}
                        onClick={() => setFach(an ? null : f.name)}
                        className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-lg border text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${an ? "bg-accent-soft text-accent border-accent ring-1 ring-accent" : "bg-surface-2 text-fg-muted border-line-strong hover:border-fg-muted"}`}
                      >
                        <span className="text-base leading-none" aria-hidden="true">{f.symbol}</span>
                        {f.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {fach !== "neu" && (
                <Button variant="ghost" size="sm" onClick={() => setFach("neu")} className="text-accent">
                  <Plus size={14} aria-hidden="true" /> {t("kreis.timetableNewSubject")}
                </Button>
              )}
              {fach === "neu" && (
                <FachFormular
                  key="neu"
                  fach={null}
                  onDone={(f) => {
                    const schon = faecher.find((x) => x.name.toLocaleLowerCase() === f.name.toLocaleLowerCase()) ?? null;
                    void fachAblegen(f, schon, false).then((ok) => { if (ok) setFach(null); });
                  }}
                />
              )}
              {gewaehlt && (
                <FachFormular key={gewaehlt.name} fach={gewaehlt} onDone={(f) => { void fachAblegen(f, gewaehlt).then((ok) => { if (ok) setFach(null); }); }} />
              )}
            </div>
          </CollapsibleSection>
        )}

        {canEdit && (
          <CollapsibleSection variant="card" title={t("kreis.timetableSlotsTitle")} leading={<SectionTile icon={Clock} tone="indigo" />} {...card("times")}>
            <ZeitenKarte head={kette.head} rows={kette.rows} onChange={zeiten} />
          </CollapsibleSection>
        )}

        {/* Für jeden da, auch ohne Änder-Recht: die Ansicht stellt jeder bei sich ein. */}
        <CollapsibleSection variant="card" title={t("kreis.timetableCardViewTitle")} leading={<SectionTile icon={Eye} tone="violet" />} {...card("view")}>
          <div className="p-3 space-y-2">
            <RadioCardGroup<TimetableView>
              ariaLabel={t("kreis.timetableCardViewTitle")}
              value={ansicht}
              onChange={(v) => { setAnsicht(v); setTimetableView(stand.id, v); }}
              options={[
                { value: "pictures", label: t("kreis.timetableViewPictures"), description: t("kreis.timetableViewPicturesDesc"), icon: <span className="text-xl leading-none" aria-hidden="true">🎨</span> },
                { value: "timeline", label: t("kreis.timetableViewTimeline"), description: t("kreis.timetableViewTimelineDesc"), icon: <Clock size={20} aria-hidden="true" /> },
                { value: "week", label: t("kreis.timetableViewWeek"), description: t("kreis.timetableViewWeekDesc"), icon: <CalendarDays size={20} aria-hidden="true" /> },
              ]}
            />
            <p className="text-xs text-fg-muted">{t("kreis.timetableViewHint")}</p>
          </div>
        </CollapsibleSection>

        {canEdit && (
          <>
            <GruppenKopf>{t("kreis.timetableMoreDetails")}</GruppenKopf>
            <div className="bg-surface border border-line rounded-2xl">
              <div className="p-3">{nameFeld}</div>
              {canRemove && (
                <div className="border-t border-line p-3 space-y-2">
                  <p className="text-sm font-semibold text-fg">{t("kreis.timetableWhoMayChange")}</p>
                  <p className="text-xs text-fg-muted">{t("kreis.timetableWhoMayChangeHint")}</p>
                  <ChoicePills<TimetableEditMode>
                    options={[
                      { value: "creator", label: t("kreis.timetableEditOnlyMe") },
                      { value: "chosen", label: t("kreis.timetableEditChosen") },
                      { value: "all", label: t("kreis.timetableEditAll") },
                    ]}
                    value={rechteModus}
                    onChange={(m) => { if (m !== rechteModus) rechte(m, m === "chosen" ? (stand.editors ?? []) : []); }}
                    ariaLabel={t("kreis.timetableWhoMayChange")}
                    className="w-full *:flex-1"
                  />
                  {rechteModus === "chosen" && (
                    <PeoplePart
                      rows={rechteZeilen}
                      picked={rechteGewaehlt}
                      onChange={(next) => rechte("chosen", next.filter((v) => v !== SELF_ROW))}
                      listAriaLabel={t("kreis.timetableWhoMayChange")}
                      placeName={groupName}
                      initiallyOpen={(stand.editors ?? []).length === 0}
                      readOnly={false}
                    />
                  )}
                </div>
              )}
              <div className="border-t border-line">
                <p className="px-3 pt-3 text-sm font-semibold text-fg">{t("kreis.timetableCardFreeDays")}</p>
                {/* 5113: „Heute frei" — first thing in „Freie Tage" (was in the area head). */}
                {freiKnopf && (krank ? (
                  <div className="mx-3 mt-2 rounded-xl border border-line bg-surface-2 px-3 py-2 space-y-1">
                    <p className="text-sm font-medium text-fg">{t("kreis.timetableFreeLine", { name: stand.name })}</p>
                    <p className="text-xs text-fg-muted">{t("kreis.timetableSickAll")}</p>
                    <Button variant="ghost" size="sm" className="text-accent -ms-2" onClick={() => schreiben(() => setTimetableSick(stand.id, echtHeute, false), (p) => p)}>
                      {t("kreis.timetableSickBack")}
                    </Button>
                  </div>
                ) : (
                  <div className="px-3 pt-1">
                    <Button variant="ghost" size="sm" className="text-accent -ms-2" onClick={() => schreiben(() => setTimetableSick(stand.id, echtHeute, true), (p) => p)}>
                      {t("kreis.timetableFreeToday")}
                    </Button>
                  </div>
                ))}
                <FreieTageKarte
                  plan={stand}
                  today={today}
                  onState={(st) => schreiben(() => setTimetableHolidays(stand.id, st), (p) => ({ ...p, holidayState: st }))}
                  onSchool={(date, school) => schreiben(
                    () => setTimetableSchoolDay(stand.id, date, school),
                    (p) => ({ ...p, schoolDays: [...(p.schoolDays ?? []).filter((d) => d.date !== date), { date, school, updatedAt: "" }] }),
                  )}
                  onSchoolBreak={(from, school) => schreiben(
                    () => setTimetableSchoolBreak(stand.id, from, school),
                    (p) => ({ ...p, schoolBreaks: [...(p.schoolBreaks ?? []).filter((d) => d.from !== from), { from, school, updatedAt: "" }] }),
                  )}
                  onFreeDay={(day) => schreiben(
                    () => setTimetableFreeDay(stand.id, day),
                    (p) => ("removed" in day
                      ? { ...p, freeDays: (p.freeDays ?? []).filter((d) => d.id !== day.id) }
                      : { ...p, freeDays: upsert(p.freeDays, { ...day, updatedAt: "" }) }),
                  )}
                  onFreeDays={(days) => {
                    if (creating) {
                      setStand((p) => days.reduce((q, day) => ({ ...q, freeDays: upsert(q.freeDays, { ...day, updatedAt: "" }) }), p));
                      return true;
                    }
                    // Each through the plan's own writer, as the form; the plan
                    // announced once with all that were written (5186).
                    let neu: TimetablePlan | null = null;
                    let alle = true;
                    for (const day of days) {
                      const x = setTimetableFreeDay(stand.id, day);
                      if (!x) { alle = false; break; }
                      neu = x;
                    }
                    if (neu) { setStand(neu); onAnnounce(neu); }
                    setFehler(alle ? null : t("kreis.timetablePdfEnterFailed"));
                    return alle;
                  }}
                />
              </div>
              <div className="border-t border-line p-3 space-y-3">
                <p className="text-sm font-semibold text-fg">{t("kreis.timetableLinks")}</p>
                {links.length > 0 && (
                  <ul className="rounded-xl border border-line bg-surface-2 divide-y divide-line">
                    {links.map((l) => (
                      <LinkZeile
                        key={l.id}
                        link={l}
                        onRemove={() => schreiben(() => setTimetableLink(stand.id, { id: l.id, removed: true }), (p) => ({ ...p, links: (p.links ?? []).filter((x) => x.id !== l.id) }))}
                      />
                    ))}
                  </ul>
                )}
                {linkForm ? (
                  <LinkFormular
                    onAdd={(n, url) => {
                      const link = { id: newTimetablePieceId("lk"), name: n, url };
                      const ok = schreiben(() => setTimetableLink(stand.id, link), (p) => ({ ...p, links: upsert(p.links, { ...link, updatedAt: "" }) }));
                      if (ok) setLinkForm(false);
                      return ok;
                    }}
                  />
                ) : links.length < 20 && (
                  <Button variant="ghost" size="sm" onClick={() => setLinkForm(true)} className="text-accent">
                    <Plus size={14} aria-hidden="true" /> {t("kreis.timetableLinkAddOpen")}
                  </Button>
                )}
                <p className="text-xs text-fg-muted">{t("kreis.timetableLinksHint")}</p>
              </div>
            </div>
          </>
        )}

        <InlineError id={fehlerId}>{fehler}</InlineError>

        {canEdit && (
          <div className="flex gap-2">
            <Button variant="soft" tone="accent" onClick={() => setKopieren(true)} className="flex-1">
              <Copy size={16} aria-hidden="true" /> {t("kreis.timetableDuplicate")}
            </Button>
            {canRemove && (
              <Button variant="soft" tone="danger" onClick={() => setRueckfrage(true)} aria-describedby={fehlerId} className="flex-1">
                <Trash2 size={16} aria-hidden="true" /> {t("kreis.timetableDelete")}
              </Button>
            )}
          </div>
        )}
      </div>
      {zelle && stundenKarte && (
        <CellSheet
          plan={stand}
          woche={zeigWoche}
          start={zelle}
          onClose={() => setZelle(null)}
          onAnnounce={(p) => { setStand(p); onAnnounce(p); }}
          onPlace={setZelle}
        />
      )}
      {bildBlatt && (
        <BildBlatt
          plan={stand}
          onClose={() => setBildBlatt(false)}
          onSave={async (bild) => {
            // Erst der Blob lokal, dann die Referenz am Plan, dann beides raus:
            // umgekehrt zeigte der eigene Plan kurz auf ein Bild, das es auf
            // diesem Gerät noch gar nicht gibt.
            const id = newAttachmentId();
            await putAttachment(id, { dataUrl: bild.dataUrl, mime: bild.mime, groupId: stand.groupId });
            schreiben(() => setTimetableImage(stand.id, { attachmentId: id, mime: bild.mime, name: bild.name }), (p) => p);
            announceAttachment(id, { dataUrl: bild.dataUrl, mime: bild.mime, groupId: stand.groupId }, memberDeviceIds);
          }}
          onRemove={() => schreiben(() => setTimetableImage(stand.id, null), (p) => p)}
        />
      )}
      {hausBlatt && (
        <HausBlatt
          plan={stand}
          onClose={() => setHausBlatt(false)}
          onTake={(spaceId, spaceName, withDetails) => {
            // Gelesen wird nur, was auf DIESEM Gerät ohnehin liegt — am Haus
            // wird nichts angefasst (6.40–6.45 gehört den Lehrkräften).
            const eintraege = getEntriesBySpace(spaceId).map((e) => ({
              id: e.id,
              subject: e.subject,
              weekday: e.weekday,
              startTime: e.startTime,
              endTime: e.endTime,
              room: e.room,
              teacherName: e.teacherName,
              status: e.status,
              substituteTeacherName: e.substituteTeacherName,
              substituteRoom: e.substituteRoom,
              statusNote: e.statusNote,
            }));
            schreiben(() => applyTimetableFromSpace(stand.id, { spaceId, spaceName, withDetails }, eintraege), (p) => p);
          }}
        />
      )}
      {tagBlatt !== null && (
        <TagBlatt
          plan={stand}
          weekday={tagBlatt}
          onClose={() => setTagBlatt(null)}
          onSave={(patch) => schreiben(() => setTimetableDay(stand.id, tagBlatt, patch), (p) => p)}
        />
      )}
      {kopieren && (
        <KopierenBlatt
          groupId={stand.groupId}
          targets={copyTargets}
          onClose={() => setKopieren(false)}
          onCopy={(ziel) => { setKopieren(false); onCopy(ziel); }}
        />
      )}
      <ConfirmDialog
        open={rueckfrage}
        onOpenChange={(o) => { if (!o) setRueckfrage(false); }}
        title={t("kreis.timetablePlanRemoveConfirmTitle", { name: stand.name })}
        description={t("kreis.timetablePlanRemoveConfirmBody")}
        confirmLabel={t("kreis.timetablePlanRemove")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        onConfirm={() => {
          setRueckfrage(false);
          const weg = removeTimetablePlan(stand.id);
          if (!weg) { setFehler(t("kreis.timetablePlanRemoveFailed")); return; }
          onAnnounce(weg);
          onClose();
        }}
      />
    </div>
  );
}
