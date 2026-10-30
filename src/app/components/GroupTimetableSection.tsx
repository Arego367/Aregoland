/**
 * Stundenplan-Bereich einer Gruppe (11.31).
 *
 * Die Ansicht ist „Tag zuerst": der heutige Tag gross mit seinen Fächern, was
 * mitmuss als eigener Kasten, morgen klein darunter. Seit 4123 (Fassung 2)
 * sieht jeder den Tag so, wie er es auf SEINEM Gerät eingestellt hat —
 * Zeitleiste (Uhrzeit, Raum, was gerade dran ist), Bilderweg (große Bilder,
 * keine Uhrzeit, für Kinder, die noch nicht lesen) oder Woche (die ganze Woche
 * in Farbe). Die Wahl steht nur unter „Plan bearbeiten", nie über dem Plan.
 *
 * Eigene Datei statt im `KreisScreen`: der ist mit über 6000 Zeilen ohnehin die
 * grösste Datei der App, und dieser Bereich bringt mehrere Blätter mit.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { TFunction } from "@/i18n/lookup";
import { CalendarDays, Check, ChevronRight, Clock, EyeOff, Home, Image as ImageIcon, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, ConfirmDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import ChoicePills from "@/app/components/ChoicePills";
import CollapsibleSection from "@/app/components/CollapsibleSection";
import SelectField from "@/app/components/SelectField";
import TextField from "@/app/components/TextField";
import NumberField from "@/app/components/NumberField";
import SettingRow from "@/app/components/SettingRow";
import RadioCardGroup from "@/app/components/RadioCardGroup";
import IconPicker from "@/app/components/IconPicker";
import ColorPicker from "@/app/components/ColorPicker";
import Button from "@/app/components/Button";
import Badge from "@/app/components/Badge";
import AddEntryButton from "@/app/components/AddEntryButton";
import InlineError from "@/app/components/InlineError";
import Raster from "@/app/components/Raster";
import { MissingAttachmentNotice } from "@/app/components/MissingMediaNotice";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import { PALETTE_SOFT_CLASS, PALETTE_SOLID_CLASS, type PaletteTone } from "@/app/lib/palette-color";
import {
  PACKED_EVENT,
  VIEW_EVENT,
  anchoredWeek,
  applyTimetableFromSpace,
  bringForDay,
  chosenTimetableWeek,
  createTimetablePlan,
  dayInfo,
  eigeneSlots,
  heutigerTag,
  lessonAt,
  lessonsForDay,
  mondayOf,
  newSubjectId,
  planSlots,
  neueRasterZeile,
  packedToday,
  removeTimetableLesson,
  removeTimetablePlan,
  renameTimetablePlan,
  setChosenTimetableWeek,
  setPacked,
  setTimetableDay,
  setTimetableImage,
  setTimetableLesson,
  setTimetableSettings,
  setTimetableSlots,
  setTimetableSubject,
  setTimetableView,
  subjectOf,
  subjectShort,
  timetableSubjects,
  timetableView,
  wirksameQuelle,
  zeigtRaster,
  type TimetableImage,
  type TimetableLesson,
  type TimetablePlan,
  type TimetableSlot,
  type TimetableSource,
  type TimetableSubjectView,
  type TimetableView,
  type TimetableWeek,
} from "@/app/lib/group-timetable";
import {
  announceAttachment,
  newAttachmentId,
  putAttachment,
} from "@/app/lib/group-attachments";
import { compressPhotoToDataUrl } from "@/app/lib/moments";
import { getEntriesBySpace } from "@/app/lib/timetable";
import { getHolidayForDate } from "@/app/lib/school-schedule";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { CircleObjectLine } from "./SendingLine";
import { AreaNewsMark } from "./KreisAreaNews";

/**
 * Der Wochentag von heute als 0–4 (Montag–Freitag).
 *
 * Am Wochenende gibt es keinen Schultag — dann zeigt der Bereich den kommenden
 * Montag und sagt das auch. Ein leerer Samstag wäre keine Antwort.
 */
function heuteIndex(tag: string): { index: number; wochenende: boolean } {
  // Aus dem Tag des Geräts (`heutigerTag`), nicht aus „jetzt": so wechselt der
  // Bereich genau dann, wenn der gemerkte Tag wechselt.
  const [y, m, d] = tag.split("-").map(Number);
  const wd = new Date(y, m - 1, d).getDay(); // 0 = Sonntag
  if (wd === 0 || wd === 6) return { index: 0, wochenende: true };
  return { index: wd - 1, wochenende: false };
}

/** Name des Wochentags 0–4 (Montag–Freitag) in der Sprache der Oberfläche. */
function tagName(t: TFunction, weekday: number): string {
  return t(`kreis.weekday${weekday + 1}`);
}

/** Kurzform „Mo"…„Fr" in der Sprache der Oberfläche. */
function tagKurz(t: TFunction, weekday: number): string {
  return t(`kreis.weekdayShort${weekday + 1}`);
}

/** „08:10" → Minuten seit Mitternacht; Unlesbares → 0. */
function minuten(zeit: string): number {
  const [h, m] = zeit.split(":").map((x) => Number(x) || 0);
  return h * 60 + m;
}

/** Minuten seit Mitternacht → „08:10" (innerhalb des Tages). */
function uhrzeit(min: number): string {
  const m = Math.max(0, Math.min(min, 23 * 60 + 59));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Wie lang eine Raster-Zeile ist, in Minuten. */
function laenge(slot: { from: string; to: string }): number {
  return minuten(slot.to) - minuten(slot.from);
}

/** Ab 90 Minuten ist eine Stunde eine Doppelstunde und zählt als zwei. */
const DOPPEL_AB = 90;

function istDoppel(slot: TimetableSlot): boolean {
  return !slot.isBreak && laenge(slot) >= DOPPEL_AB;
}

/**
 * Der Name einer Raster-Zeile, wie er gezeigt und vorgelesen wird.
 *
 * Ein selbst vergebener Name (aus Plänen von vor 4123) steht für sich. Ohne
 * Namen sagt die App, was die Zeile IST — „Pause", „3. Stunde" oder, bei einer
 * Doppelstunde, „3.–4. Stunde" — in der Sprache des Lesenden, statt beim
 * Anlegen ein deutsches Wort in den Plan zu schreiben, das dann an jedes Gerät
 * der Gruppe reist. Gezählt werden nur die Stunden, eine Doppelstunde als zwei.
 */
function slotLabel(slot: TimetableSlot, slots: TimetableSlot[], t: TFunction): string {
  const eigen = slot.label.trim();
  if (eigen) return eigen;
  if (slot.isBreak) return t("kreis.timetableSlotBreak");
  let nr = 0;
  for (const s of slots) {
    if (s.isBreak) continue;
    const von = nr + 1;
    nr += istDoppel(s) ? 2 : 1;
    if (s.id === slot.id) {
      return nr > von ? t("kreis.timetableSlotRange", { from: von, to: nr }) : t("kreis.timetableSlotNumber", { nr: von });
    }
  }
  return t("kreis.timetableSlotNumber", { nr: slots.indexOf(slot) + 1 });
}

/** „08:00–13:15" für einen Tag; leer, wenn der Tag keine Stunden hat. */
function spanne(plan: TimetablePlan, lessons: TimetableLesson[]): string {
  if (lessons.length === 0) return "";
  const slots = planSlots(plan);
  const von = slots.find((s) => s.id === lessons[0].slotId)?.from;
  const bis = slots.find((s) => s.id === lessons[lessons.length - 1].slotId)?.to;
  return von && bis ? `${von}–${bis}` : "";
}

/** Wo eine Stunde gerade steht — nur heute, an einem Schultag. */
type Lage = "vorbei" | "jetzt" | "kommt";

function lageVon(slot: TimetableSlot | undefined, jetzt: number | null): Lage {
  if (!slot || jetzt === null) return "kommt";
  if (minuten(slot.to) <= jetzt) return "vorbei";
  if (minuten(slot.from) <= jetzt) return "jetzt";
  return "kommt";
}

/**
 * Die Zeilen eines Tages in ihrer Reihenfolge: die Stunden und die Pausen
 * ZWISCHEN ihnen (vor der ersten und nach der letzten Stunde ist keine Pause).
 */
type TagZeile = { art: "stunde"; lesson: TimetableLesson; slot: TimetableSlot } | { art: "pause"; slot: TimetableSlot };

function tagesZeilen(plan: TimetablePlan, stunden: TimetableLesson[]): TagZeile[] {
  const slots = planSlots(plan);
  const byId = new Map(stunden.map((l) => [l.slotId, l]));
  const idx = slots.map((s, i) => (byId.has(s.id) ? i : -1)).filter((i) => i >= 0);
  if (idx.length === 0) return [];
  const out: TagZeile[] = [];
  for (let i = idx[0]; i <= idx[idx.length - 1]; i++) {
    const s = slots[i];
    const l = byId.get(s.id);
    if (l) out.push({ art: "stunde", lesson: l, slot: s });
    else if (s.isBreak) out.push({ art: "pause", slot: s });
  }
  return out;
}

/** Das Schildchen „Jetzt" — mit Wort, nie nur Farbe (**R5**). */
function JetztMarke() {
  const { t } = useTranslation();
  return <span className="text-[11px] font-bold uppercase tracking-wide text-accent">{t("kreis.timetableNow")}</span>;
}

/** Ausfall/Vertretung aus dem Haus — als Wort am Fach. */
function StatusMarke({ lesson }: { lesson: TimetableLesson }) {
  const { t } = useTranslation();
  if (lesson.status !== "cancelled" && lesson.status !== "substitution") return null;
  const aus = lesson.status === "cancelled";
  return (
    <span className="ms-2 align-middle">
      <Badge tone={aus ? "danger" : "warning"}>{t(aus ? "kreis.timetableCancelled" : "kreis.timetableSubstitute")}</Badge>
    </span>
  );
}

/** Eine Zeile, die antippbar ist, wenn jemand ändern darf — sonst schlichter Inhalt. */
function Antippbar({ onEdit, ariaLabel, className, children }: {
  onEdit?: () => void;
  ariaLabel: string;
  className: string;
  children: ReactNode;
}) {
  // Ohne Änder-Recht bleibt die Zeile Text — ein Knopf, der nichts tut, ist
  // für die Sprachausgabe ein Bedienelement ohne Wirkung.
  if (!onEdit) return <div className={className}>{children}</div>;
  return (
    <button
      type="button"
      onClick={onEdit}
      aria-label={ariaLabel}
      className={`w-full text-start hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * Zeitleiste (4123): Uhrzeit, Farbstreifen des Fachs, Raum darunter. Was gerade
 * dran ist, liegt auf der Akzent-Fläche mit „Jetzt"; Pausen sind eine dünne
 * Zeile „Pause · 20 Min"; eine Doppelstunde sagt es dazu.
 */
function Zeitleiste({ plan, stunden, jetzt, onEdit }: {
  plan: TimetablePlan;
  stunden: TimetableLesson[];
  jetzt: number | null;
  onEdit?: (l: TimetableLesson) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="mt-1.5 divide-y divide-line">
      {tagesZeilen(plan, stunden).map((z) => {
        if (z.art === "pause") {
          return (
            <li key={z.slot.id} className="flex items-center gap-2.5 py-1">
              <span className="shrink-0 w-[6.5rem]" aria-hidden="true" />
              <span className="text-[11px] text-fg-muted">{t("kreis.timetableBreakMinutes", { n: laenge(z.slot) })}</span>
            </li>
          );
        }
        const { lesson: l, slot } = z;
        const lage = lageVon(slot, jetzt);
        const fach = subjectOf(plan, l.subject);
        const zeit = `${slot.from}–${slot.to}`;
        const aus = l.status === "cancelled";
        const ort = [l.substituteRoom || l.room, l.substituteTeacher || l.teacher].filter(Boolean).join(" · ");
        return (
          <li key={l.id}>
            <Antippbar
              onEdit={onEdit && (l.src ?? "own") === "own" ? () => onEdit(l) : undefined}
              ariaLabel={t("kreis.timetableEditLessonAria", { day: tagName(t, l.weekday), time: zeit, subject: l.subject })}
              className={`flex items-stretch gap-2.5 py-1.5 min-h-[44px] rounded-lg px-1 -mx-1 ${lage === "jetzt" ? "bg-accent-soft" : ""}`}
            >
              <span className="shrink-0 w-[6.5rem] tabular-nums text-[11px] text-fg-muted pt-0.5">{zeit}</span>
              <span className={`w-1 rounded-full shrink-0 ${PALETTE_SOLID_CLASS[fach?.color ?? "blue"]}`} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-medium ${aus ? "text-fg-muted line-through" : lage === "vorbei" ? "text-fg-muted" : "text-fg"}`}>
                  {l.subject}
                  {istDoppel(slot) && <span className="text-[11px] font-normal text-fg-muted"> · {t("kreis.timetableDouble")}</span>}
                  <StatusMarke lesson={l} />
                </span>
                {ort && <span className="block text-xs text-fg-muted">{ort}</span>}
                {l.statusNote && <span className="block text-[11px] text-fg-muted">{l.statusNote}</span>}
              </span>
              {lage === "jetzt" && <span className="shrink-0 self-center"><JetztMarke /></span>}
            </Antippbar>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Bilderweg (4123): ein großes rundes Bild je Fach in seiner Farbe, der Name
 * daneben, keine Uhrzeit. Vorbei ist blasser, „Jetzt" steht als Wort da, eine
 * Pause ist ein Apfel, am Ende steht „Schluss".
 */
function Bilderweg({ plan, stunden, jetzt, onEdit }: {
  plan: TimetablePlan;
  stunden: TimetableLesson[];
  jetzt: number | null;
  onEdit?: (l: TimetableLesson) => void;
}) {
  const { t } = useTranslation();
  const zeilen = tagesZeilen(plan, stunden);
  if (zeilen.length === 0) return null;
  return (
    <ul className="mt-2">
      {zeilen.map((z) => {
        if (z.art === "pause") {
          return (
            <li key={z.slot.id} className="flex items-center gap-3 py-0.5">
              <span className="w-14 flex justify-center text-lg" aria-hidden="true">🍎</span>
              <span className="text-xs text-fg-muted">{t("kreis.timetableSlotBreak")}</span>
            </li>
          );
        }
        const { lesson: l, slot } = z;
        const lage = lageVon(slot, jetzt);
        const fach = subjectOf(plan, l.subject);
        const ton: PaletteTone = fach?.color ?? "blue";
        return (
          <li key={l.id}>
            <Antippbar
              onEdit={onEdit && (l.src ?? "own") === "own" ? () => onEdit(l) : undefined}
              ariaLabel={t("kreis.timetableEditLessonAria", { day: tagName(t, l.weekday), time: `${slot.from}–${slot.to}`, subject: l.subject })}
              className={`flex items-center gap-3 py-1 min-h-[44px] rounded-lg ${lage === "vorbei" ? "opacity-60" : ""}`}
            >
              <span
                className={`w-14 h-14 rounded-full flex items-center justify-center text-3xl shrink-0 ${PALETTE_SOFT_CLASS[ton]} ${lage === "jetzt" ? "ring-2 ring-accent" : ""}`}
                aria-hidden="true"
              >
                {fach?.symbol ?? "📘"}
              </span>
              <span className={`flex-1 min-w-0 text-base font-semibold ${l.status === "cancelled" ? "text-fg-muted line-through" : "text-fg"}`}>
                {l.subject}
                <StatusMarke lesson={l} />
              </span>
              {lage === "jetzt" && <JetztMarke />}
            </Antippbar>
          </li>
        );
      })}
      <li className="flex items-center gap-3 py-1">
        <span className="w-14 flex justify-center text-2xl" aria-hidden="true">🏁</span>
        <span className="text-sm text-fg-muted">{t("kreis.timetableEnd")}</span>
      </li>
    </ul>
  );
}

/**
 * Woche (4123): die fünf Tage als Farbraster mit gekürzten Fächern, heute
 * umrandet — wie der Zettel am Kühlschrank. Ersetzt in dieser Ansicht die
 * Liste und das Aufklappen der ganzen Woche. Die Abkürzung trägt den vollen
 * Namen in der Ansage; antippbar ist eine Zelle nur, wo geändert werden darf.
 */
function WochenFarben({ plan, woche, heute, onCell }: {
  plan: TimetablePlan;
  woche: TimetableWeek;
  heute: number;
  onCell?: (weekday: number, slotId: string) => void;
}) {
  const { t } = useTranslation();
  const alle = planSlots(plan);
  const slots = alle.filter((s) => !s.isBreak);
  if (slots.length === 0) return null;
  return (
    <table className="mt-2 w-full table-fixed border-separate border-spacing-1 text-center">
      <caption className="sr-only">
        {t("kreis.timetableTableCaption", { name: plan.name, week: plan.alternating ? t("kreis.timetableWeekLabel", { week: woche }) : "" })}
      </caption>
      <thead>
        <tr>
          <th scope="col" className="w-12"><span className="sr-only">{t("kreis.timetableTimeColumn")}</span></th>
          {[0, 1, 2, 3, 4].map((i) => (
            <th key={i} scope="col" className={`text-[11px] font-bold ${i === heute ? "text-accent" : "text-fg-muted"}`}>
              <span aria-hidden="true">{tagKurz(t, i)}</span>
              <span className="sr-only">{tagName(t, i)}{i === heute ? ` · ${t("kreis.timetableTodayWord")}` : ""}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {slots.map((s) => (
          <tr key={s.id}>
            <th scope="row" className="tabular-nums text-[11px] font-normal text-fg-muted align-middle">
              <span aria-hidden="true">{s.from}</span>
              <span className="sr-only">{t("kreis.timetableSlotWhen", { label: slotLabel(s, alle, t), from: s.from, to: s.to })}</span>
            </th>
            {[0, 1, 2, 3, 4].map((tag) => {
              const l = lessonAt(plan, tag, s.id, woche);
              const fach = l ? subjectOf(plan, l.subject) : null;
              const ort = `${tagName(t, tag)}, ${t("kreis.timetableSlotWhen", { label: slotLabel(s, alle, t), from: s.from, to: s.to })}`;
              const flaeche = `${fach ? PALETTE_SOFT_CLASS[fach.color] : "bg-surface-2"} ${tag === heute ? "ring-1 ring-accent" : ""}`;
              const inhalt = l ? (
                <span className={`block truncate text-[11px] font-semibold ${l.status === "cancelled" ? "line-through text-fg-muted" : "text-fg"}`} aria-hidden="true">
                  {subjectShort(l.subject)}
                </span>
              ) : null;
              const ansage = l
                ? t("kreis.timetableCellAria", { where: ort, subject: l.subject })
                : t("kreis.timetableCellEmptyAria", { where: ort });
              return (
                <td key={tag} className="p-0">
                  {onCell ? (
                    <button
                      type="button"
                      onClick={() => onCell(tag, s.id)}
                      aria-label={ansage}
                      className={`w-full min-h-[44px] rounded-md py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${flaeche}`}
                    >
                      {inhalt}
                    </button>
                  ) : (
                    <span className={`block min-h-[32px] rounded-md py-1.5 ${flaeche}`}>
                      {inhalt}
                      <span className="sr-only">{l ? l.subject : ""}</span>
                    </span>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Die Woche als Raster (0.1.57) — antippbar zum Eintragen, in Zeitleiste und
 * Bilderweg hinter „Ganze Woche". Pausen stehen nicht im Raster: in ihnen gibt
 * es kein Fach einzutragen.
 */
function WochenRaster({ plan, woche, heute, onCell }: {
  plan: TimetablePlan;
  woche: TimetableWeek;
  heute: number;
  /** Fehlt der Rückruf, ist das Raster reine Anzeige (kein Knopf, der nichts tut). */
  onCell?: (weekday: number, slotId: string) => void;
}) {
  const { t } = useTranslation();
  const alle = planSlots(plan);
  const slots = alle.filter((s) => !s.isBreak);
  // „1. Stunde, 08:00 bis 08:45" — der Zeilen-Name samt Zeit, einmal gebaut.
  const wann = (s: TimetableSlot) =>
    t("kreis.timetableSlotWhen", { label: slotLabel(s, alle, t), from: s.from, to: s.to });

  return (
    <Raster
      caption={t("kreis.timetableTableCaption", {
        name: plan.name,
        week: plan.alternating ? t("kreis.timetableWeekLabel", { week: woche }) : "",
      })}
      rowHeaderLabel={t("kreis.timetableTimeColumn")}
      highlightWord={t("kreis.timetableTodayWord")}
      columns={[0, 1, 2, 3, 4].map((i) => ({
        key: String(i),
        short: tagKurz(t, i),
        label: tagName(t, i),
        highlight: i === heute,
      }))}
      rows={slots.map((s) => ({
        key: s.id,
        short: s.from,
        label: wann(s),
      }))}
      cell={(zeile, spalte) => {
        const tag = Number(spalte.key);
        const slot = slots.find((s) => s.id === zeile.key)!;
        const l = lessonAt(plan, tag, zeile.key, woche);
        // Der Name sagt, WO die Zelle steht — nicht nur, was drin ist. Eine
        // leere Zelle sagt ausserdem, was Antippen bewirkt.
        const ort = `${tagName(t, tag)}, ${wann(slot)}`;
        const zustand = l?.status === "cancelled"
          ? t("kreis.timetableCancelled")
          : l?.status === "substitution"
            ? t("kreis.timetableSubstitute")
            : null;
        return {
          text: l?.subject,
          badge: zustand ? <Badge tone={l?.status === "cancelled" ? "danger" : "warning"}>{zustand}</Badge> : undefined,
          ariaLabel: l
            ? t(zustand ? "kreis.timetableCellStateAria" : "kreis.timetableCellAria", {
                where: ort,
                subject: l.subject,
                state: zustand ?? "",
              })
            : t("kreis.timetableCellEmptyAria", { where: ort }),
          onSelect: onCell ? () => onCell(tag, zeile.key) : undefined,
        };
      }}
    />
  );
}

/** Die drei Wege, wie ein Plan hereinkommt — als große Felder (0.1.16). */
function QuellenWahl({ value, onChange }: { value: TimetableSource; onChange: (q: TimetableSource) => void }) {
  const { t } = useTranslation();
  return (
    <div>
      <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableSourceQuestion")}</span>
      <RadioCardGroup<TimetableSource>
        ariaLabel={t("kreis.timetableSourceQuestion")}
        value={value}
        onChange={onChange}
        options={[
          { value: "own", label: t("kreis.timetableSourceOwnTitle"), description: t("kreis.timetableSourceOwnDesc"), icon: <Pencil size={20} aria-hidden="true" /> },
          { value: "image", label: t("kreis.timetableSourceImageTitle"), description: t("kreis.timetableSourceImageDesc"), icon: <ImageIcon size={20} aria-hidden="true" /> },
          { value: "space", label: t("kreis.timetableSourceSpaceTitle"), description: t("kreis.timetableSourceSpaceDesc"), icon: <Home size={20} aria-hidden="true" /> },
        ]}
      />
    </div>
  );
}

/** Wie eine Quelle heißt — für den Hinweis, wenn die gewählte leer ist. */
function quellenName(t: TFunction, q: TimetableSource): string {
  return t(q === "space" ? "kreis.timetableSourceSpaceTitle" : q === "image" ? "kreis.timetableSourceImageTitle" : "kreis.timetableSourceOwnTitle");
}

/** Blatt: einen neuen Plan anlegen (Name, woher er kommt, Wechselwochen). */
function PlanAnlegenBlatt({ onClose, onCreate }: {
  onClose: () => void;
  onCreate: (name: string, source: TimetableSource, alternating: boolean, week: TimetableWeek) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [quelle, setQuelle] = useState<TimetableSource>("own");
  const [alternating, setAlternating] = useState(false);
  const [woche, setWoche] = useState<TimetableWeek>("A");
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetablePlanTitle")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetablePlanTitle")}</DialogTitle>
        <TextField
          value={name}
          onChange={setName}
          maxLength={40}
          label={t("kreis.timetablePlanNameLabel")}
          placeholder={t("kreis.timetablePlanNamePlaceholder")}
          autoFocus
        />
        <QuellenWahl value={quelle} onChange={setQuelle} />
        {quelle === "own" && <p className="text-xs text-fg-muted">{t("kreis.timetablePlanSlotsHint")}</p>}
        <SettingRow
          title={t("kreis.timetableAlternating")}
          description={t("kreis.timetableAlternatingDesc")}
          checked={alternating}
          onChange={setAlternating}
        />
        {alternating && (
          <div>
            <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableWeekIs")}</span>
            <ChoicePills<TimetableWeek>
              options={[
                { value: "A", label: t("kreis.timetableWeekLabel", { week: "A" }) },
                { value: "B", label: t("kreis.timetableWeekLabel", { week: "B" }) },
              ]}
              value={woche}
              onChange={setWoche}
              ariaLabel={t("kreis.timetableWeekIs")}
            />
            <p className="mt-1.5 text-xs text-fg-muted">{t("kreis.timetableWeekAuto")}</p>
          </div>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => { onCreate(name.trim(), quelle, alternating, woche); onClose(); }}
            disabled={name.trim().length === 0}
            className="flex-1"
          >
            {t("kreis.timetableCreate")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Blatt „Plan bearbeiten": Name, woher der Plan kommt, die Ansicht auf diesem
 * Gerät — und, für den, der ihn angelegt hat, löschen.
 *
 * Name und Quelle darf jedes Mitglied ändern, das am Plan ändern darf; die
 * Ansicht stellt JEDER bei sich ein, auch wer sonst nichts ändern darf (Mias
 * Tablet zeigt den Bilderweg). Löschen nimmt den Plan ALLEN in der Gruppe weg;
 * das bleibt dem Konto, das ihn angelegt hat, und geht nur über die Rückfrage.
 *
 * Ging das Ablegen nicht, bleibt das Blatt offen und sagt es am Knopf
 * (0.1.56) — nichts wird gefächert, was hier nicht liegt (1409g).
 */
function PlanBlatt({ plan, canEdit, canRemove, onClose, onSave, onRemove }: {
  plan: TimetablePlan;
  canEdit: boolean;
  canRemove: boolean;
  onClose: () => void;
  /** `false` = nicht abgelegt. */
  onSave: (name: string, source: TimetableSource, view: TimetableView) => boolean;
  /** `false` = nicht abgelegt. */
  onRemove: () => boolean;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(plan.name);
  const [quelle, setQuelle] = useState<TimetableSource>(plan.source);
  const [ansicht, setAnsicht] = useState<TimetableView>(() => timetableView(plan.id));
  const [fehler, setFehler] = useState<string | null>(null);
  const [rueckfrage, setRueckfrage] = useState(false);
  const fehlerId = useId();
  const neu = name.trim();
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetablePlanEditOpen")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetablePlanEditOpen")}</DialogTitle>
        {canEdit && (
          <>
            <TextField
              value={name}
              onChange={(v) => { setName(v); setFehler(null); }}
              maxLength={40}
              label={t("kreis.timetablePlanNameLabel")}
              placeholder={t("kreis.timetablePlanNamePlaceholder")}
            />
            <QuellenWahl value={quelle} onChange={(q) => { setQuelle(q); setFehler(null); }} />
          </>
        )}
        <div>
          <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableViewQuestion")}</span>
          <RadioCardGroup<TimetableView>
            ariaLabel={t("kreis.timetableViewQuestion")}
            value={ansicht}
            onChange={setAnsicht}
            options={[
              { value: "pictures", label: t("kreis.timetableViewPictures"), description: t("kreis.timetableViewPicturesDesc"), icon: <span className="text-xl leading-none" aria-hidden="true">🎨</span> },
              { value: "timeline", label: t("kreis.timetableViewTimeline"), description: t("kreis.timetableViewTimelineDesc"), icon: <Clock size={20} aria-hidden="true" /> },
              { value: "week", label: t("kreis.timetableViewWeek"), description: t("kreis.timetableViewWeekDesc"), icon: <CalendarDays size={20} aria-hidden="true" /> },
            ]}
          />
          <p className="mt-1.5 text-xs text-fg-muted">{t("kreis.timetableViewHint")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => {
              if (onSave(canEdit ? neu : plan.name, canEdit ? quelle : plan.source, ansicht)) onClose();
              else setFehler(t("kreis.timetablePlanRenameFailed"));
            }}
            disabled={canEdit && neu.length === 0}
            aria-describedby={fehlerId}
            className="flex-1"
          >
            {t("common.save")}
          </Button>
        </div>
        {canRemove && canEdit && (
          <Button
            variant="ghost"
            block
            onClick={() => setRueckfrage(true)}
            aria-describedby={fehlerId}
            className="text-danger"
          >
            <Trash2 size={14} aria-hidden="true" /> {t("kreis.timetablePlanRemove")}
          </Button>
        )}
        <InlineError id={fehlerId}>{fehler}</InlineError>
      </div>
      <ConfirmDialog
        open={rueckfrage}
        onOpenChange={(o) => { if (!o) setRueckfrage(false); }}
        layer="stacked"
        title={t("kreis.timetablePlanRemoveConfirmTitle", { name: plan.name })}
        description={t("kreis.timetablePlanRemoveConfirmBody")}
        confirmLabel={t("kreis.timetablePlanRemove")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        onConfirm={() => {
          setRueckfrage(false);
          if (onRemove()) onClose();
          else setFehler(t("kreis.timetablePlanRemoveFailed"));
        }}
      />
    </AdaptiveSheet>
  );
}

/** Die Längen, die eine Zeile mit einem Tipp bekommt. */
const STUNDEN_LAENGEN = [45, 90];
const PAUSEN_LAENGEN = [5, 10, 15, 20, 30];

/**
 * Eine Zeile der Zeiten-Maske in Arbeit: Beginn und Länge statt Beginn und
 * Ende — so ändert ein neuer Beginn NUR diese Zeile, ihr Ende geht mit, und
 * keine andere rückt nach (Aras, 4123).
 */
interface ZeitZeile {
  id: string;
  label: string;
  from: string;
  len: number;
  isBreak: boolean;
  /** „Eigene" gewählt: das Minuten-Feld steht offen, auch bei 45. */
  eigen: boolean;
}

function zuZeitZeile(s: TimetableSlot): ZeitZeile {
  const len = Math.max(1, laenge(s));
  const isBreak = s.isBreak === true;
  return { id: s.id, label: s.label, from: s.from, len, isBreak, eigen: !(isBreak ? PAUSEN_LAENGEN : STUNDEN_LAENGEN).includes(len) };
}

function zuSlot(z: ZeitZeile, alt: TimetableSlot | undefined): TimetableSlot {
  return {
    ...(alt ?? { updatedAt: "" }),
    id: z.id,
    label: z.label,
    from: z.from,
    to: uhrzeit(minuten(z.from) + z.len),
    isBreak: z.isBreak || undefined,
  };
}

/** Als Raster-Zeile für die Namens-Zählung (Doppelstunden zählen zwei). */
function alsSlot(z: ZeitZeile): TimetableSlot {
  return zuSlot(z, undefined);
}

/**
 * Blatt: die Zeiten der Stunden (4123).
 *
 * Eine kurze Liste — Name und von–bis, eine Zeile geht beim Antippen auf:
 * Unterricht oder Pause, Beginn, Länge, das Ende wird ausgerechnet. Liegt eine
 * Zeile in der nächsten, steht das rot darunter. Darunter „Was kommt als
 * Nächstes?" mit Unterricht oder Pause — es wird nichts mehr ungefragt
 * angehängt.
 *
 * Die Maske sieht man einmal im Schuljahr. Sie arbeitet auf einer KOPIE und
 * schreibt erst beim Speichern: wer eine Zeile versehentlich löscht und
 * abbricht, hat nichts verloren.
 */
function ZeitrasterBlatt({ plan, onClose, onSave }: {
  plan: TimetablePlan;
  onClose: () => void;
  onSave: (slots: TimetableSlot[]) => void;
}) {
  const { t } = useTranslation();
  const vorher = useMemo(() => eigeneSlots(plan), [plan]);
  const [zeilen, setZeilen] = useState<ZeitZeile[]>(() => vorher.map(zuZeitZeile));
  const [offen, setOffen] = useState<string | null>(null);

  const aendern = (id: string, patch: Partial<ZeitZeile>) =>
    setZeilen((alt) => alt.map((z) => (z.id === id ? { ...z, ...patch } : z)));
  const anhaengen = (pause: boolean) => {
    const letzte = zeilen[zeilen.length - 1];
    const ab = letzte ? uhrzeit(minuten(letzte.from) + letzte.len) : undefined;
    const neu = neueRasterZeile(ab);
    const zeile: ZeitZeile = { id: neu.id, label: "", from: neu.from, len: pause ? 15 : 45, isBreak: pause, eigen: false };
    setZeilen((alt) => [...alt, zeile]);
    setOffen(zeile.id);
  };

  const slots = zeilen.map(alsSlot);
  const kannSpeichern = zeilen.length > 0 && zeilen.every((z) => z.len > 0 && minuten(z.from) + z.len <= 23 * 60 + 59);

  return (
    <AdaptiveSheet open onClose={onClose} size="lg" ariaLabel={t("kreis.timetableSlotsTitle")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetableSlotsTitle")}</DialogTitle>
        <p className="text-xs text-fg-muted">{t("kreis.timetableSlotsHint")}</p>

        <ul className="rounded-xl border border-line bg-surface-2 overflow-hidden">
          {zeilen.map((z, i) => {
            const name = slotLabel(slots[i], slots, t);
            const ende = uhrzeit(minuten(z.from) + z.len);
            const auf = offen === z.id;
            const naechste = zeilen[i + 1];
            const ueber = naechste && minuten(z.from) + z.len > minuten(naechste.from);
            const laengen = z.isBreak ? PAUSEN_LAENGEN : STUNDEN_LAENGEN;
            const wahl = z.eigen || !laengen.includes(z.len) ? "eigen" : String(z.len);
            return (
              <li key={z.id} className={i ? "border-t border-line" : ""}>
                <button
                  type="button"
                  onClick={() => setOffen(auf ? null : z.id)}
                  aria-expanded={auf}
                  className={`w-full flex items-center gap-3 min-h-[44px] px-3 py-2 text-start hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${auf ? "bg-surface" : ""}`}
                >
                  <span className="flex-1 min-w-0">
                    <span className={`block text-sm ${z.isBreak ? "text-fg-muted" : "font-medium text-fg"}`}>
                      {z.isBreak ? t("kreis.timetableBreakMinutes", { n: z.len }) : name}
                    </span>
                    {istDoppel(slots[i]) && <span className="block text-xs text-fg-muted">{t("kreis.timetableDouble")}</span>}
                  </span>
                  <span className={`tabular-nums text-sm ${z.isBreak ? "text-fg-muted" : "text-fg"}`}>{z.from}–{ende}</span>
                  <ChevronRight size={18} aria-hidden="true" className={`text-fg-muted shrink-0 transition-transform ${auf ? "rotate-90" : ""}`} />
                </button>
                {auf && (
                  <div className="px-3 pb-3 pt-2 space-y-3 bg-surface">
                    <ChoicePills<"u" | "p">
                      options={[
                        { value: "u", label: t("kreis.timetableKindLesson") },
                        { value: "p", label: t("kreis.timetableSlotBreak") },
                      ]}
                      value={z.isBreak ? "p" : "u"}
                      onChange={(k) => {
                        const pause = k === "p";
                        if (pause !== z.isBreak) aendern(z.id, { isBreak: pause, len: pause ? 15 : 45, eigen: false, label: "" });
                      }}
                      ariaLabel={t("kreis.timetableKindAria", { name })}
                    />
                    <TextField
                      form="time"
                      value={z.from}
                      onChange={(v) => { if (v) aendern(z.id, { from: v }); }}
                      label={t("kreis.timetableStart")}
                      ariaLabel={t("kreis.timetableSlotFromAria", { name })}
                    />
                    <div>
                      <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableLength")}</span>
                      <ChoicePills<string>
                        options={[
                          ...laengen.map((n) => ({
                            value: String(n),
                            label: n === 90 ? t("kreis.timetableLength90") : t("kreis.timetableMinutesN", { n }),
                          })),
                          { value: "eigen", label: t("kreis.timetableLengthOwn") },
                        ]}
                        value={wahl}
                        onChange={(v) => aendern(z.id, v === "eigen" ? { eigen: true } : { eigen: false, len: Number(v) })}
                        ariaLabel={t("kreis.timetableLengthAria", { name })}
                        className="flex-wrap"
                      />
                      {wahl === "eigen" && (
                        <div className="mt-2 w-40">
                          <NumberField
                            value={z.len}
                            onChange={(n) => { if (n !== null && n >= 1 && n <= 240) aendern(z.id, { len: Math.round(n) }); }}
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
                    <p className="text-xs text-fg-muted tabular-nums">{t("kreis.timetableEndAt", { time: ende })}</p>
                    {ueber && (
                      <p className="text-[11px] text-danger">
                        {t("kreis.timetableOverlap", { label: slotLabel(slots[i + 1], slots, t), time: naechste.from })}
                      </p>
                    )}
                    <Button
                      variant="ghost"
                      block
                      onClick={() => { setZeilen((alt) => alt.filter((x) => x.id !== z.id)); setOffen(null); }}
                      className="text-danger"
                    >
                      {t("kreis.timetableSlotRemove")}
                    </Button>
                  </div>
                )}
                {!auf && ueber && (
                  <p className="px-3 pb-2 text-[11px] text-danger">
                    {t("kreis.timetableOverlap", { label: slotLabel(slots[i + 1], slots, t), time: naechste.from })}
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        <div>
          <p className="text-sm font-medium text-fg mb-1.5">{t("kreis.timetableWhatNext")}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => anhaengen(false)}
              className="flex-1 min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-line text-sm font-semibold text-accent hover:bg-accent-soft transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Plus size={18} aria-hidden="true" /> {t("kreis.timetableKindLesson")}
            </button>
            <button
              type="button"
              onClick={() => anhaengen(true)}
              className="flex-1 min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-line text-sm font-semibold text-accent hover:bg-accent-soft transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Plus size={18} aria-hidden="true" /> {t("kreis.timetableSlotBreak")}
            </button>
          </div>
        </div>

        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => {
              const alt = new Map(vorher.map((s) => [s.id, s]));
              onSave(zeilen.map((z) => zuSlot(z, alt.get(z.id))));
              onClose();
            }}
            disabled={!kannSpeichern}
            className="flex-1"
          >
            {t("common.save")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Die Bilder, aus denen ein Fach eins wählt (0.1.47) — mit Namen für die Ansage. */
const FACH_BILDER: [string, string][] = [
  ["📖", "Book"], ["🔢", "Numbers"], ["⚽", "Ball"], ["🎨", "Paint"], ["🎵", "Music"],
  ["🌱", "Plant"], ["🏊", "Swim"], ["💬", "Speech"], ["🕊️", "Dove"], ["🌿", "Leaf"],
  ["🧲", "Magnet"], ["🧪", "Flask"], ["🏛️", "Columns"], ["🌍", "Globe"], ["⚖️", "Scales"],
  ["💻", "Computer"], ["🔨", "Hammer"], ["🎭", "Masks"], ["📘", "Notebook"], ["🧮", "Abacus"],
];

/**
 * Ein Fach anlegen oder ändern (4123): Name, Bild, Farbe und was jedes Mal
 * mitmuss. Steht im Stunden-Blatt unter den Fächern, nicht als eigenes Blatt —
 * wer eine Stunde einträgt, soll dafür nicht wegnavigieren.
 */
function FachFormular({ fach, onDone }: {
  /** Beim Ändern das Fach; beim Anlegen nichts. */
  fach: TimetableSubjectView | null;
  onDone: (f: { name: string; symbol: string; color: PaletteTone; bring: string[] }) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(fach?.name ?? "");
  const [symbol, setSymbol] = useState(fach?.symbol ?? "🔨");
  const [farbe, setFarbe] = useState<PaletteTone>(fach?.color ?? "amber");
  const [mit, setMit] = useState((fach?.bring ?? []).join(", "));
  return (
    <div className="mt-2 rounded-xl border border-line bg-surface-2 p-3 space-y-3">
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
        <ColorPicker value={farbe} onChange={setFarbe} ariaLabel={t("kreis.timetableSubjectColor")} />
      </div>
      <div>
        <TextField value={mit} onChange={setMit} maxLength={200} label={t("kreis.timetableBring")} placeholder={t("kreis.timetableBringPlaceholder")} />
        <p className="mt-1 text-[11px] text-fg-muted">{t("kreis.timetableSubjectBringHint")}</p>
      </div>
      <Button
        block
        onClick={() => onDone({ name: name.trim(), symbol, color: farbe, bring: mit.split(",").map((b) => b.trim()).filter(Boolean) })}
        disabled={name.trim().length === 0}
      >
        {fach ? t("common.save") : t("kreis.timetableSubjectCreate")}
      </Button>
    </div>
  );
}

/**
 * Blatt: eine Stunde eintragen oder ändern.
 *
 * Seit 4123 wählt man das Fach als Kärtchen mit seinem Bild statt es zu
 * tippen; „Neues Fach" legt eines an. Was mitmuss, hängt am FACH und steht
 * darum nicht mehr hier — Raum und Lehrkraft bleiben an der Stunde.
 */
function StundeBlatt({ plan, woche, vorgabe, onClose, onSubject, onSave, onRemove }: {
  plan: TimetablePlan;
  woche: TimetableWeek;
  /** Beim Ändern die bestehende Stunde, beim Anlegen der Wunsch-Wochentag. */
  vorgabe: { lesson: TimetableLesson } | { weekday: number; slotId?: string };
  onClose: () => void;
  /** Ein Fach ablegen; liefert den neuen Plan (`null` = nicht abgelegt). */
  onSubject: (f: Parameters<typeof setTimetableSubject>[1], renameFrom?: string) => TimetablePlan | null;
  onSave: (l: Parameters<typeof setTimetableLesson>[1]) => void;
  onRemove: (lessonId: string) => void;
}) {
  const { t } = useTranslation();
  const bestand = "lesson" in vorgabe ? vorgabe.lesson : null;
  const [stand, setStand] = useState(plan);
  const alleSlots = planSlots(stand);
  const slots = alleSlots.filter((s) => !s.isBreak);
  const [weekday, setWeekday] = useState(bestand?.weekday ?? ("weekday" in vorgabe ? vorgabe.weekday : 0));
  const [slotId, setSlotId] = useState(
    bestand?.slotId ?? ("slotId" in vorgabe ? vorgabe.slotId : undefined) ?? slots[0]?.id ?? "",
  );
  const [subject, setSubject] = useState(bestand?.subject ?? "");
  const [room, setRoom] = useState(bestand?.room ?? "");
  const [teacher, setTeacher] = useState(bestand?.teacher ?? "");
  const [formular, setFormular] = useState<"neu" | "aendern" | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const fehlerId = useId();
  const faecher = timetableSubjects(stand);
  const gewaehlt = subject ? subjectOf(stand, subject) : null;

  /** Ein Fach ablegen: neu, geändert — oder ein abgeleitetes zum ersten Mal. */
  const fachAblegen = (f: { name: string; symbol: string; color: PaletteTone; bring: string[] }, alt: TimetableSubjectView | null): boolean => {
    const neu = onSubject({ id: alt?.id || newSubjectId(), ...f }, alt?.name);
    if (!neu) { setFehler(t("kreis.timetablePlanRenameFailed")); return false; }
    setStand(neu);
    setSubject(f.name);
    setFehler(null);
    return true;
  };

  const speichern = () => {
    let fach = gewaehlt;
    // Ein Fach von vorher (nur Name an Stunden) wird beim ersten Speichern
    // angelegt — samt dem, was seine Stunden bisher mitbringen hießen.
    if (fach?.derived) {
      if (!fachAblegen({ name: fach.name, symbol: fach.symbol, color: fach.color, bring: fach.bring }, null)) return;
      fach = { ...fach, derived: false };
    }
    onSave({
      id: bestand?.id,
      weekday,
      slotId,
      week: stand.alternating ? woche : undefined,
      subject: subject.trim(),
      room,
      teacher,
      // Für Geräte von vor 4123, die es an der Stunde lesen.
      bring: fach?.bring ?? [],
    });
    onClose();
  };

  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetableLessonTitle")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetableLessonTitle")}</DialogTitle>
        {stand.alternating && (
          <p className="text-xs text-fg-muted">{t("kreis.timetableLessonWeekHint", { week: woche })}</p>
        )}
        {/* Untereinander und sichtbar beschriftet: nebeneinander bleiben auf
            375 px je ~160 px, und „1. Stunde · 08:00" wird dort abgeschnitten
            (0.1.32 — im Zweifel messen, nicht zählen). */}
        <div>
          <label htmlFor="tt-weekday" className="block mb-1.5 text-sm font-medium text-fg">
            {t("kreis.timetableWeekday")}
          </label>
          <SelectField<number>
            id="tt-weekday"
            value={weekday}
            onChange={setWeekday}
            options={[0, 1, 2, 3, 4].map((i) => ({ value: i, label: tagName(t, i) }))}
            ariaLabel={t("kreis.timetableWeekday")}
          />
        </div>
        <div>
          <label htmlFor="tt-slot" className="block mb-1.5 text-sm font-medium text-fg">
            {t("kreis.timetableSlot")}
          </label>
          <SelectField<string>
            id="tt-slot"
            value={slotId}
            onChange={setSlotId}
            options={slots.map((s) => ({ value: s.id, label: `${slotLabel(s, alleSlots, t)} · ${s.from}–${s.to}` }))}
            ariaLabel={t("kreis.timetableSlot")}
          />
        </div>
        <div role="group" aria-label={t("kreis.timetableSubject")}>
          <span className="block mb-1.5 text-sm font-medium text-fg" aria-hidden="true">{t("kreis.timetableSubject")}</span>
          <div className="flex flex-wrap gap-1.5">
            {faecher.map((f) => {
              const an = !!gewaehlt && gewaehlt.name === f.name;
              return (
                <button
                  key={f.name}
                  type="button"
                  aria-pressed={an}
                  onClick={() => { setSubject(f.name); setFormular(null); }}
                  className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-lg border text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${an ? "bg-accent-soft text-accent border-accent ring-1 ring-accent" : "bg-surface-2 text-fg-muted border-line-strong hover:border-fg-muted"}`}
                >
                  <span className="text-base leading-none" aria-hidden="true">{f.symbol}</span>
                  {f.name}
                </button>
              );
            })}
            <button
              type="button"
              aria-expanded={formular === "neu"}
              onClick={() => setFormular(formular === "neu" ? null : "neu")}
              className="inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-lg border border-dashed border-line text-xs font-semibold text-accent hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Plus size={14} aria-hidden="true" /> {t("kreis.timetableNewSubject")}
            </button>
          </div>
          {formular === "neu" && (
            <FachFormular
              fach={null}
              onDone={(f) => {
                const schon = subjectOf(stand, f.name);
                if (fachAblegen(f, schon)) setFormular(null);
              }}
            />
          )}
          {gewaehlt && formular !== "neu" && (
            <div className="mt-2 flex items-center gap-2">
              <p className="flex-1 min-w-0 text-xs text-fg-muted">
                {gewaehlt.bring.length > 0 ? t("kreis.timetableSubjectBringLine", { items: gewaehlt.bring.join(", ") }) : ""}
              </p>
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={formular === "aendern"}
                onClick={() => setFormular(formular === "aendern" ? null : "aendern")}
                className="shrink-0 text-accent"
              >
                <Pencil size={14} aria-hidden="true" /> {t("kreis.timetableSubjectEdit")}
              </Button>
            </div>
          )}
          {gewaehlt && formular === "aendern" && (
            <FachFormular
              key={gewaehlt.name}
              fach={gewaehlt}
              onDone={(f) => { if (fachAblegen(f, gewaehlt)) setFormular(null); }}
            />
          )}
        </div>
        <div className="flex gap-2">
          <TextField value={room} onChange={setRoom} maxLength={24} label={t("kreis.timetableRoom")} className="flex-1 min-w-0" />
          <TextField value={teacher} onChange={setTeacher} maxLength={40} label={t("kreis.timetableTeacher")} className="flex-1 min-w-0" />
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={speichern} disabled={!gewaehlt || !slotId} aria-describedby={fehlerId} className="flex-1">
            {t("common.save")}
          </Button>
        </div>
        <InlineError id={fehlerId}>{fehler}</InlineError>
        {bestand && (
          <Button
            variant="ghost"
            block
            onClick={() => { onRemove(bestand.id); onClose(); }}
            className="text-danger"
          >
            {t("kreis.timetableRemoveLesson")}
          </Button>
        )}
      </div>
    </AdaptiveSheet>
  );
}

/** Häuser und Räume auf DIESEM Gerät, für die ein Stundenplan vorliegt. */
function hausKandidaten(): { spaceId: string; spaceName: string; anzahl: number }[] {
  const out: { spaceId: string; spaceName: string; anzahl: number }[] = [];
  for (const space of loadSpaces()) {
    const eigen = getEntriesBySpace(space.id);
    if (eigen.length > 0) out.push({ spaceId: space.id, spaceName: space.name, anzahl: eigen.length });
    // Räume liegen flach am Haus; ein Stundenplan kann an einem Raum hängen
    // (die Klasse) statt an der ganzen Schule.
    for (const room of space.rooms ?? []) {
      const drin = getEntriesBySpace(room.id);
      if (drin.length > 0) {
        out.push({ spaceId: room.id, spaceName: `${space.name} · ${room.name}`, anzahl: drin.length });
      }
    }
  }
  return out;
}

/**
 * Zeigt das Foto des Plans aus IndexedDB.
 *
 * Der Blob reist getrennt vom Plan (11.20): an ein eigenes anderes Gerät gar
 * nicht, an ein Mitglied nur, wenn es beim Fächern zuhörte. Liegt er hier nicht,
 * bleibt der Name stehen, den der Mensch dem Bild gegeben hat (für die
 * Sprachausgabe ist der ohnehin das Bild, **R5**), und darunter steht der
 * Zustand aus 10.14a statt des Bildes (0.1.69). Solange nachgesehen wird, bleibt
 * die Fläche leer.
 */
function PlanBild({ image, groupId }: { image: TimetableImage; groupId: string }) {
  const { url, checked } = useAttachmentDataUrl(image.attachmentId);
  if (!url) {
    return (
      <div className="min-h-24 rounded-xl bg-surface-2 border border-line px-3 py-4 text-center">
        {checked && (
          <>
            <p className="text-xs text-fg">{image.name}</p>
            <MissingAttachmentNotice attachmentId={image.attachmentId} groupId={groupId} className="mt-2" />
          </>
        )}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={image.name}
      className="w-full max-h-[60vh] rounded-xl border border-line object-contain bg-surface-2"
    />
  );
}

/**
 * Die Tage eines BILD-Plans: wann Schluss ist und was mitmuss.
 *
 * Aus einem Foto liest die App nichts heraus, also trägt der Mensch das ein,
 * wonach abends wirklich gefragt wird — mehr nicht. Der heutige Tag steht
 * hervorgehoben, und zwar mit einem WORT, nicht nur in Farbe (**R5**).
 */
function BildTage({ plan, heute, onTag }: {
  plan: TimetablePlan;
  heute: number;
  onTag?: (weekday: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="divide-y divide-line">
      {[0, 1, 2, 3, 4].map((i) => {
        const name = tagName(t, i);
        const tag = dayInfo(plan, i);
        const zeile = (
          <>
            <span className="shrink-0 w-24 text-start text-sm text-fg">
              {name}
              {i === heute && <span className="sr-only"> · {t("kreis.timetableTodayWord")}</span>}
            </span>
            <span className="min-w-0 flex-1 text-start text-[11px] text-fg-muted">
              {tag?.endTime ? t("kreis.timetableEndsAt", { time: tag.endTime }) : t("kreis.timetableNoEndTime")}
              {tag?.bring?.length ? ` · ${t("kreis.timetableBringWith", { items: tag.bring.join(", ") })}` : ""}
            </span>
          </>
        );
        const markiert = i === heute ? "bg-surface-2" : "";
        if (!onTag) return <li key={name} className={`flex items-center gap-2 py-1.5 px-1 ${markiert}`}>{zeile}</li>;
        return (
          <li key={name}>
            <button
              type="button"
              onClick={() => onTag(i)}
              aria-label={t("kreis.timetableEditDayAria", { day: name })}
              className={`w-full min-h-[44px] flex items-center gap-2 py-1.5 px-1 rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${markiert}`}
            >
              {zeile}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Blatt: das Foto des Plans wählen (Bild + Name). */
function BildBlatt({ plan, onClose, onSave, onRemove }: {
  plan: TimetablePlan;
  onClose: () => void;
  onSave: (bild: { dataUrl: string; mime: string; name: string }) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [foto, setFoto] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [name, setName] = useState(plan.image?.name ?? "");
  const kannSpeichern = foto !== null && name.trim().length > 0;
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetableImageTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle>{t("kreis.timetableImageTitle")}</DialogTitle>
        {/* Kein PDF — die App zeigt nirgends eines (**S16**), und ein eigener
            Betrachter wäre eine Fremd-Abhängigkeit (**P2**). Hier steht darum
            der WEG, nicht eine Absage ohne Grund (**P14**). */}
        <p className="text-xs text-fg-muted">{t("kreis.timetableImageHint")}</p>
        {foto ? (
          <div className="flex items-center gap-2">
            <img src={foto.dataUrl} alt={name || t("kreis.timetableImageAlt")} className="h-20 w-20 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => setFoto(null)}
              className="min-h-[44px] px-2 text-xs font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.timetableImagePick")}
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-accent">
            <ImageIcon size={14} aria-hidden="true" /> {t("kreis.timetableImagePick")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label={t("kreis.timetableImagePick")}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                try {
                  // Ein Stundenplan wird GELESEN, nicht angeschaut: er darf
                  // deutlich mehr Kantenlänge behalten als ein Moment-Foto,
                  // sonst sind die Fächer nicht mehr zu entziffern.
                  const dataUrl = await compressPhotoToDataUrl(file, 2000);
                  setFoto({ dataUrl, mime: "image/jpeg" });
                } catch { /* Foto-Fehler ignorieren */ }
              }}
            />
          </label>
        )}
        <TextField
          value={name}
          onChange={setName}
          maxLength={80}
          placeholder={t("kreis.timetableImageNamePlaceholder")}
          ariaLabel={t("kreis.timetableImageName")}
        />
        <p className="text-[11px] text-fg-muted">{t("kreis.timetableImageNameWhy")}</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => { if (foto) { onSave({ ...foto, name: name.trim() }); onClose(); } }}
            disabled={!kannSpeichern}
            className="flex-1"
          >
            {t("common.save")}
          </Button>
        </div>
        {plan.image && (
          <button
            type="button"
            onClick={() => { onRemove(); onClose(); }}
            className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Trash2 size={14} aria-hidden="true" /> {t("kreis.timetableImageRemove")}
          </button>
        )}
      </div>
    </AdaptiveSheet>
  );
}

/** Blatt: einen Wochentag des Bild-Plans füllen (Schluss-Zeit + was mitmuss). */
function TagBlatt({ plan, weekday, onClose, onSave }: {
  plan: TimetablePlan;
  weekday: number;
  onClose: () => void;
  onSave: (patch: { endTime?: string; bring: string[] }) => void;
}) {
  const { t } = useTranslation();
  const tag = dayInfo(plan, weekday);
  const [ende, setEnde] = useState(tag?.endTime ?? "");
  const [mit, setMit] = useState((tag?.bring ?? []).join(", "));
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={tagName(t, weekday)}>
      <div className="p-4 space-y-3">
        <DialogTitle>{tagName(t, weekday)}</DialogTitle>
        <label className="block">
          <span className="text-[11px] font-medium text-fg-muted">{t("kreis.timetableEndTime")}</span>
          <input
            type="time"
            value={ende}
            onChange={(e) => setEnde(e.target.value)}
            aria-label={t("kreis.timetableEndTime")}
            className="mt-1 w-full min-w-0 min-h-[44px] rounded-lg border border-line bg-surface px-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
        <TextField
          value={mit}
          onChange={setMit}
          maxLength={200}
          placeholder={t("kreis.timetableBringPlaceholder")}
          ariaLabel={t("kreis.timetableBring")}
        />
        <p className="text-[11px] text-fg-muted">{t("kreis.timetableBringDayHint")}</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => {
              onSave({ endTime: ende || undefined, bring: mit.split(",").map((x) => x.trim()).filter(Boolean) });
              onClose();
            }}
            className="flex-1"
          >
            {t("common.save")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Blatt: den Plan aus einem Haus holen.
 *
 * Gelesen wird nur, was auf DIESEM Gerät ohnehin liegt — am Haus wird nichts
 * geändert (6.40–6.45 gehört den Lehrkräften).
 */
function HausBlatt({ plan, onClose, onTake }: {
  plan: TimetablePlan;
  onClose: () => void;
  onTake: (spaceId: string, spaceName: string, withDetails: boolean) => void;
}) {
  const { t } = useTranslation();
  const kandidaten = useMemo(() => hausKandidaten(), []);
  const [wahl, setWahl] = useState(plan.spaceLink?.spaceId ?? kandidaten[0]?.spaceId ?? "");
  // Standard ist WENIG (**R6**): Lehrkraft und Raum reisen nur mit, wenn der
  // Mensch es einschaltet — beim erneuten Holen so, wie er es zuletzt wollte.
  const [details, setDetails] = useState(plan.spaceLink?.withDetails === true);
  const gewaehlt = kandidaten.find((k) => k.spaceId === wahl);
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetableFromSpaceTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle>{t("kreis.timetableFromSpaceTitle")}</DialogTitle>
        {kandidaten.length === 0 ? (
          // **P14**: „geht nicht" ohne Grund ist keine Antwort. Hier steht,
          // warum nichts kommt und wer es auflösen kann.
          <p className="text-xs text-fg-muted">{t("kreis.timetableNoSpaces")}</p>
        ) : (
          <>
            <SelectField
              value={wahl}
              onChange={setWahl}
              ariaLabel={t("kreis.timetableFromSpacePick")}
              options={kandidaten.map((k) => ({
                value: k.spaceId,
                label: t("kreis.timetableSpaceOption", { name: k.spaceName, count: k.anzahl }),
              }))}
            />
            <SettingRow
              title={t("kreis.timetableWithDetails")}
              description={t("kreis.timetableWithDetailsDesc")}
              checked={details}
              onChange={setDetails}
            />
            <p className="text-[11px] text-fg-muted">{t("kreis.timetableFromSpaceCopyHint")}</p>
          </>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => { if (gewaehlt) { onTake(gewaehlt.spaceId, gewaehlt.spaceName, details); onClose(); } }}
            disabled={!gewaehlt}
            className="flex-1"
          >
            {t("kreis.timetableFromSpaceTake")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Was heute mitmuss — mit Häkchen zum Einpacken.
 *
 * Aras' Wortlaut: „So wird ein Kind wissen was er einpacken muss, das könnte
 * gerne als Aufgaben für ein Kind automatisch erscheinen die er nur an diesem
 * Tag als erledigt markieren kann oder lassen, morgen ist was anders drin."
 *
 * Drei Sachen, die dieser Kasten NICHT tut:
 *
 * * **Er drängt nicht** (**P13**). Kein Zähler „2 von 3", keine Belohnung, kein
 *   Rot für „noch nicht". Ein offener Posten sieht aus wie ein Posten; ein
 *   eingepackter ist ruhiger. Wer nicht abhakt, hat nichts falsch gemacht —
 *   das ist Aras' „oder lassen".
 * * **Er erzählt nichts weiter** (**P9**). Das Häkchen bleibt auf dem Gerät.
 *   Die LISTE sehen alle in der Gruppe, die Häkchen nur der, der sie setzt.
 * * **Er wird nicht gepflegt.** Nichts wird von Hand angelegt, nichts bleibt
 *   stehen; die Liste entsteht aus dem heutigen Tag und ist morgen die von
 *   morgen.
 *
 * Muss heute nichts mit, steht der Kasten gar nicht da (4123).
 */
function PackListe({ planId, posten, bilder }: {
  planId: string;
  posten: string[];
  /** Im Bilderweg: das Bild des Fachs vor jedem Posten. */
  bilder?: Map<string, string>;
}) {
  const { t } = useTranslation();
  // KEIN gespiegelter Zustand: die Häkchen werden bei jedem Zeichnen frisch
  // gelesen. Ein Spiegel liefe auseinander, und zwar genau an der Stelle, auf
  // die es Aras ankommt — liegt die App über Mitternacht offen, kennt der
  // Spiegel den Tageswechsel nicht und zeigt weiter die Häkchen von gestern
  // („morgen ist was anders drin"). `tick` erzwingt nur das Neuzeichnen nach
  // einem Klick; die Wahrheit steht im Speicher, nicht hier.
  const [tick, setTick] = useState(0);
  const packed = packedToday(planId);
  useEffect(() => {
    const load = () => setTick((n) => n + 1);
    window.addEventListener(PACKED_EVENT, load);
    return () => window.removeEventListener(PACKED_EVENT, load);
  }, []);
  void tick;

  if (posten.length === 0) return null;
  return (
    <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
      <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">{t("kreis.timetableBring")}</p>
      <ul className="mt-1 space-y-0.5">
        {posten.map((s) => {
          const drin = packed.includes(s);
          const bild = bilder?.get(s);
          return (
            <li key={s}>
              <button
                type="button"
                role="checkbox"
                aria-checked={drin}
                onClick={() => { setPacked(planId, s, !drin); setTick((n) => n + 1); }}
                className="w-full min-h-[44px] flex items-center gap-2 rounded-lg px-1 -mx-1 text-start hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span
                  aria-hidden="true"
                  className={`shrink-0 w-5 h-5 rounded-md border-2 flex items-center justify-center transition-colors ${drin ? "bg-accent border-accent" : "border-line"}`}
                >
                  {drin && <Check size={12} className="text-accent-fg" />}
                </span>
                {bild && <span className="text-xl leading-none" aria-hidden="true">{bild}</span>}
                <span className={`min-w-0 flex-1 text-sm ${drin ? "text-fg-muted line-through" : "text-fg"}`}>{s}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Minuten seit Mitternacht in Gerätezeit — läuft jede halbe Minute weiter. */
function useJetzt(): number {
  const lesen = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const [jetzt, setJetzt] = useState(lesen);
  useEffect(() => {
    const id = setInterval(() => setJetzt(lesen()), 30_000);
    return () => clearInterval(id);
  }, []);
  return jetzt;
}

export default function GroupTimetableSection({ groupId, groupName, myDeviceId, ownDeviceIds, memberDeviceIds, plans, canEdit, onAnnounce, onHide }: {
  groupId: string;
  groupName: string;
  myDeviceId: string;
  /** Alle Geräte MEINES Kontos — ein Plan, den eines davon anlegte, ist meiner (Löschen). */
  ownDeviceIds?: ReadonlySet<string>;
  /** Wohin das Foto des Plans reist (der Blob wandert getrennt, 11.20). */
  memberDeviceIds: string[];
  plans: TimetablePlan[];
  /** Wer nichts anlegen darf (Kind-Modus ohne Freigabe), sieht den Plan trotzdem. */
  canEdit: boolean;
  onAnnounce: (p: TimetablePlan | null) => void;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  const [planKey, setPlanKey] = useState<string | null>(null);
  // Die gezeigte Wechselwoche je Plan. Ohne Anker gemerkt auf diesem Gerät,
  // damit sie nicht bei jedem Öffnen auf A zurückspringt; mit Anker (4123)
  // rechnet der Plan sie selbst aus, und ein Umschalten von Hand gilt nur,
  // bis der Bereich zugeht. Der Zustand hier sorgt fürs Neuzeichnen und trägt
  // die Wahl auch, wenn das Ablegen nicht ging.
  const [wochen, setWochen] = useState<Record<string, TimetableWeek>>({});
  const [wocheOffen, setWocheOffen] = useState(false);
  const [planBlatt, setPlanBlatt] = useState(false);
  // Der heutige Tag des Geräts — als Zustand, damit der Bereich über
  // Mitternacht weiterspringt, statt bis zum nächsten Öffnen „gestern" zu zeigen.
  const [tag, setTag] = useState(() => heutigerTag());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pruefen = () => setTag(heutigerTag());
    const planen = () => {
      if (timer) clearTimeout(timer);
      const jetzt = new Date();
      const mitternacht = new Date(jetzt.getFullYear(), jetzt.getMonth(), jetzt.getDate() + 1);
      // Eine Sekunde Luft: ein Timer, der knapp vor Mitternacht feuert, fände
      // noch den alten Tag und plante sich auf dieselbe Mitternacht neu.
      timer = setTimeout(() => { pruefen(); planen(); }, mitternacht.getTime() - jetzt.getTime() + 1000);
    };
    // Ein schlafendes Gerät verpasst den Timer; beim Zurückkommen neu schauen.
    const wach = () => { if (document.visibilityState !== "hidden") { pruefen(); planen(); } };
    planen();
    document.addEventListener("visibilitychange", wach);
    window.addEventListener("focus", wach);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", wach);
      window.removeEventListener("focus", wach);
    };
  }, []);
  const minuteJetzt = useJetzt();
  // Die Ansicht dieses Geräts (4123) — frisch gelesen, wenn sie sich ändert.
  const [ansichtTick, setAnsichtTick] = useState(0);
  useEffect(() => {
    const neu = () => setAnsichtTick((n) => n + 1);
    window.addEventListener(VIEW_EVENT, neu);
    return () => window.removeEventListener(VIEW_EVENT, neu);
  }, []);
  const [anlegen, setAnlegen] = useState(false);
  const [zeitraster, setZeitraster] = useState(false);
  const [bildBlatt, setBildBlatt] = useState(false);
  const [hausBlatt, setHausBlatt] = useState(false);
  const [tagBlatt, setTagBlatt] = useState<number | null>(null);
  const [stunde, setStunde] = useState<{ lesson: TimetableLesson } | { weekday: number; slotId?: string } | null>(null);

  const { index: heute, wochenende } = useMemo(() => heuteIndex(tag), [tag]);
  const plan = plans.find((p) => p.id === planKey) ?? plans[0] ?? null;
  const planId = plan?.id ?? null;
  // Frisch gelesen bei jedem Zeichnen (wie die Häkchen); `ansichtTick` sorgt
  // nur dafür, dass nach einer Änderung neu gezeichnet wird.
  void ansichtTick;
  const ansicht: TimetableView = planId ? timetableView(planId) : "timeline";
  // Ohne Wechselwochen gibt es nur A — auch wenn früher einmal B gemerkt war.
  const gemerkteWoche = useMemo(() => (planId ? chosenTimetableWeek(planId) : "A"), [planId]);
  // Am Wochenende zeigt der Bereich den kommenden Montag — und dessen Woche.
  const schultag = useMemo(() => {
    if (!wochenende) return tag;
    const [y, m, d] = tag.split("-").map(Number);
    const datum = new Date(y, m - 1, d);
    datum.setDate(datum.getDate() + (datum.getDay() === 6 ? 2 : 1));
    return `${datum.getFullYear()}-${String(datum.getMonth() + 1).padStart(2, "0")}-${String(datum.getDate()).padStart(2, "0")}`;
  }, [tag, wochenende]);
  const selbst = plan ? anchoredWeek(plan, schultag) : null;
  const woche: TimetableWeek = !plan?.alternating ? "A" : wochen[plan.id] ?? selbst ?? gemerkteWoche;
  const setWoche = (w: TimetableWeek) => {
    if (!plan) return;
    setWochen((m) => ({ ...m, [plan.id]: w }));
    if (!plan.weekAnchor) setChosenTimetableWeek(plan.id, w);
  };
  const istMeiner = !!plan && (plan.createdBy === myDeviceId || (ownDeviceIds?.has(plan.createdBy) ?? false));
  const morgenIdx = heute >= 4 ? 0 : heute + 1;
  // Was WIRKLICH gezeigt wird: eine gewählte Quelle, an der nichts liegt,
  // nimmt dem Plan nicht die Sicht auf das, was er hat (Aras' „ersetzbar").
  const wirksam = plan ? wirksameQuelle(plan) : "own";
  const zeigtTabelle = plan ? zeigtRaster(plan) : true;
  const quelleWeicht = !!plan && wirksam !== plan.source;
  // Ferien kommen aus dem Haus mit — ein leerer Ferientag sähe sonst aus wie
  // ein Plan, den keiner gepflegt hat.
  const ferien = useMemo(() => {
    if (!plan?.spaceLink || wirksam !== "space") return null;
    // Der Tag des Geräts, nicht der UTC-Tag: kurz nach Mitternacht wäre der
    // sonst noch „gestern" (und am Ferienende ein Tag zu viel frei).
    return getHolidayForDate(plan.spaceLink.spaceId, tag) ?? null;
  }, [plan?.spaceLink, wirksam, tag]);

  // Ein FRISCH angelegter Plan ist nicht „schulfrei" — dort ist nur noch nichts
  // eingetragen. Der Unterschied fällt am Bildschirm sofort auf (ein neuer Plan
  // behauptete an jedem Wochentag schulfrei), im Code aber nicht: beide Fälle
  // sind „keine Stunde an diesem Tag".
  const planLeer = !!plan && zeigtRaster(plan) && !plan.lessons.some((l) => !l.removed);
  const freiText = planLeer ? t("kreis.timetableNothingYet") : t("kreis.timetableFreeDay");
  const heutigeStunden = plan ? lessonsForDay(plan, heute, woche) : [];
  const morgenStunden = plan ? lessonsForDay(plan, morgenIdx, woche) : [];
  const heutigesMit = plan ? bringForDay(plan, heute, woche) : [];
  const morgenMit = plan ? bringForDay(plan, morgenIdx, woche) : [];
  // „Jetzt" und „vorbei" gibt es nur an einem Schultag, der heute ist.
  const jetzt = wochenende ? null : minuteJetzt;
  // Im Bilderweg steht vor jedem Posten das Bild des Fachs, das ihn mitbringt.
  const postenBilder = new Map<string, string>();
  if (plan && ansicht === "pictures") {
    for (const l of heutigeStunden) {
      const f = subjectOf(plan, l.subject);
      for (const b of f && !f.derived ? f.bring : l.bring ?? []) if (f && !postenBilder.has(b)) postenBilder.set(b, f.symbol);
    }
  }

  const heuteKurz = wochenende
    ? tagName(t, heute)
    : t("kreis.timetableTodayPrefix", { day: tagKurz(t, heute) });
  const heuteLang = wochenende
    ? tagName(t, heute)
    : t("kreis.timetableTodayPrefix", { day: tagName(t, heute) });
  const morgenLabel = wochenende || morgenIdx === 0 ? tagName(t, morgenIdx) : t("kreis.timetableTomorrow");
  const stundeAendern = canEdit ? (l: TimetableLesson) => setStunde({ lesson: l }) : undefined;
  const zelleAendern = canEdit && plan && wirksam !== "space" ? (weekday: number, slotId: string) => {
    const vorhanden = lessonAt(plan, weekday, slotId, woche);
    setStunde(vorhanden ? { lesson: vorhanden } : { weekday, slotId });
  } : undefined;

  return (
    <div className="border-t border-line px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <CalendarDays size={13} aria-hidden="true" /> {t("kreis.areaTimetable")}
          </h4>
          <AreaNewsMark />
        </span>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaTimetable"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>

      {!plan ? (
        <p className="text-xs text-fg-muted">{t("kreis.timetableEmpty")}</p>
      ) : (
        <>
          {plans.length > 1 && (
            <ChoicePills
              options={plans.map((p) => ({ value: p.id, label: p.name }))}
              value={plan.id}
              onChange={setPlanKey}
              ariaLabel={t("kreis.timetableWhosePlan")}
            />
          )}
          {/* 2754 (0.1.68): the timetable's own line, once I sent it. */}
          <CircleObjectLine object="timetable" id={plan.id} className="" />
          {/* Woher der Plan kommt, stellt man unter „Plan bearbeiten" um
              (4123) — über dem Plan steht nur, wenn die gewählte Quelle leer
              ist und darum eine andere gezeigt wird. */}
          {quelleWeicht && (
            <p className="text-[11px] text-fg-muted">
              {t("kreis.timetableSourceEmpty", { chosen: quellenName(t, plan.source), shown: quellenName(t, wirksam) })}
            </p>
          )}
          {wirksam === "space" && plan.spaceLink && (
            <p className="text-[11px] text-fg-muted">
              {t("kreis.timetableFromSpaceLine", { name: plan.spaceLink.spaceName })}
            </p>
          )}
          {ferien && (
            <p className="text-xs text-fg">{t("kreis.timetableHoliday", { title: ferien.title })}</p>
          )}

          {plan.alternating && zeigtTabelle && (
            <ChoicePills<TimetableWeek>
              options={[
                { value: "A", label: t("kreis.timetableWeekLabel", { week: "A" }) },
                { value: "B", label: t("kreis.timetableWeekLabel", { week: "B" }) },
              ]}
              value={woche}
              onChange={setWoche}
              ariaLabel={t("kreis.timetableAlternatingAria", { name: plan.name })}
            />
          )}

          {wochenende && <p className="text-[11px] text-fg-muted">{t("kreis.timetableWeekendHint")}</p>}

          <div>
            <p className="text-lg font-bold leading-tight text-fg">
              {zeigtTabelle && ansicht === "pictures" ? heuteLang : heuteKurz}
              {zeigtTabelle
                ? ansicht === "pictures"
                  ? heutigeStunden.length === 0 ? ` · ${freiText}` : ""
                  : spanne(plan, heutigeStunden)
                    ? ` · ${spanne(plan, heutigeStunden)}`
                    : ` · ${freiText}`
                : dayInfo(plan, heute)?.endTime
                  ? ` · ${t("kreis.timetableEndsAt", { time: dayInfo(plan, heute)?.endTime })}`
                  : ""}
            </p>
            {zeigtTabelle && ansicht === "timeline" && heutigeStunden.length > 0 && (
              <Zeitleiste plan={plan} stunden={heutigeStunden} jetzt={jetzt} onEdit={stundeAendern} />
            )}
            {zeigtTabelle && ansicht === "pictures" && heutigeStunden.length > 0 && (
              <Bilderweg plan={plan} stunden={heutigeStunden} jetzt={jetzt} onEdit={stundeAendern} />
            )}
            {zeigtTabelle && ansicht === "week" && (
              <WochenFarben plan={plan} woche={woche} heute={heute} onCell={zelleAendern} />
            )}
          </div>

          {/* Der Bild-Plan IST das Foto — darunter nur, wonach abends gefragt
              wird: wann Schluss ist und was mitmuss. */}
          {!zeigtTabelle && plan.image && (
            <div className="space-y-2">
              <PlanBild image={plan.image} groupId={plan.groupId} />
              <BildTage plan={plan} heute={heute} onTag={canEdit ? (wd) => setTagBlatt(wd) : undefined} />
            </div>
          )}

          {/* Was heute mitmuss — dieselbe Stelle für Kind und Erwachsene; Kind-
              Konten sind in einer Gruppe normale Mitglieder (11.10/11.11). */}
          <PackListe planId={plan.id} posten={heutigesMit} bilder={postenBilder} />

          <p className="text-xs text-fg-muted">
            <span className="font-semibold text-fg">{morgenLabel}</span>
            {" · "}
            {morgenStunden.length > 0
              ? `${spanne(plan, morgenStunden)} · ${morgenStunden.map((l) => l.subject).join(", ")}`
              : freiText}
            {morgenMit.length > 0 && (
              <>
                {" · "}
                <span className="text-fg">{t("kreis.timetableBringWith", { items: morgenMit.join(", ") })}</span>
              </>
            )}
          </p>

          {zeigtTabelle && ansicht !== "week" && (
            <CollapsibleSection
              variant="inline"
              title={t("kreis.timetableWholeWeek")}
              summary={plan.alternating ? t("kreis.timetableWeekLabel", { week: woche }) : undefined}
              isOpen={wocheOffen}
              onToggle={() => setWocheOffen((o) => !o)}
            >
              <div className="pt-2">
                {/* Bei Haus-Quelle ist das Raster reine ANZEIGE: der Plan gehört
                    den Lehrkräften, hier wird er gelesen, nicht geändert. */}
                <WochenRaster plan={plan} woche={woche} heute={heute} onCell={zelleAendern} />
              </div>
            </CollapsibleSection>
          )}

          {canEdit && plan.source === "own" && (
            <>
              <AddEntryButton onClick={() => setStunde({ weekday: heute })} label={t("kreis.timetableAddLesson")} />
              {/* Die Zeiten stellt man einmal im Schuljahr ein — darum steht der
                  Weg dorthin ruhig am Rand und nicht bei jedem Fach. */}
              <button
                type="button"
                onClick={() => setZeitraster(true)}
                className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Clock size={14} aria-hidden="true" /> {t("kreis.timetableSlotsOpen")}
              </button>
            </>
          )}

          {canEdit && plan.source === "image" && (
            <button
              type="button"
              onClick={() => setBildBlatt(true)}
              className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ImageIcon size={14} aria-hidden="true" />
              {t(plan.image ? "kreis.timetableImageChange" : "kreis.timetableImageAdd")}
            </button>
          )}

          {canEdit && plan.source === "space" && (
            <button
              type="button"
              onClick={() => setHausBlatt(true)}
              className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <RefreshCw size={14} aria-hidden="true" />
              {t(plan.spaceLink ? "kreis.timetableFromSpaceAgain" : "kreis.timetableFromSpaceAdd")}
            </button>
          )}

          {/* Für jeden da, auch ohne Änder-Recht: die Ansicht stellt jeder bei
              sich ein (Mias Tablet zeigt den Bilderweg). */}
          <button
            type="button"
            onClick={() => setPlanBlatt(true)}
            aria-label={t("kreis.timetablePlanEditAria", { name: plan.name })}
            className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Pencil size={14} aria-hidden="true" />
            {t("kreis.timetablePlanEditOpen")}
          </button>
        </>
      )}

      {canEdit && (
        <button
          type="button"
          onClick={() => setAnlegen(true)}
          className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Pencil size={14} aria-hidden="true" /> {t(plans.length > 0 ? "kreis.timetableAddAnotherPlan" : "kreis.timetableAddPlan")}
        </button>
      )}

      {anlegen && (
        <PlanAnlegenBlatt
          onClose={() => setAnlegen(false)}
          onCreate={(name, source, alternating, week) => {
            let neu = createTimetablePlan(groupId, name, { deviceId: myDeviceId }, {
              alternating,
              // Die Woche, die gerade ist (am Wochenende: die kommende).
              weekAnchor: alternating ? { monday: mondayOf(schultag), week } : undefined,
            });
            // 1409g: Nichts abgelegt ⇒ nichts gefächert. Der Speicher hat den
            // Plan nicht angenommen; warum es nicht ging, sagt die Speicher-
            // Karte über dem Bereich (0.1.13).
            if (!neu) return;
            if (source !== "own") neu = setTimetableSettings(neu.id, { source }) ?? neu;
            setPlanKey(neu.id);
            onAnnounce(neu);
          }}
        />
      )}

      {planBlatt && plan && (
        <PlanBlatt
          plan={plan}
          canEdit={canEdit}
          canRemove={istMeiner}
          onClose={() => setPlanBlatt(false)}
          onSave={(name, source, view) => {
            // Die Ansicht bleibt auf diesem Gerät — sie reist nie.
            setTimetableView(plan.id, view);
            let neu: TimetablePlan | null = plan;
            if (name !== plan.name) neu = renameTimetablePlan(plan.id, name);
            if (!neu) return false;
            if (source !== plan.source) neu = setTimetableSettings(plan.id, { source });
            if (!neu) return false;
            if (neu !== plan) onAnnounce(neu);
            return true;
          }}
          onRemove={() => {
            const weg = removeTimetablePlan(plan.id);
            if (!weg) return false;
            setPlanKey(null);
            onAnnounce(weg);
            return true;
          }}
        />
      )}

      {zeitraster && plan && (
        <ZeitrasterBlatt
          plan={plan}
          onClose={() => setZeitraster(false)}
          onSave={(slots) => onAnnounce(setTimetableSlots(plan.id, slots))}
        />
      )}

      {bildBlatt && plan && (
        <BildBlatt
          plan={plan}
          onClose={() => setBildBlatt(false)}
          onSave={async (bild) => {
            // Erst der Blob lokal, dann die Referenz am Plan, dann beides raus:
            // umgekehrt zeigte der eigene Plan kurz auf ein Bild, das es auf
            // diesem Gerät noch gar nicht gibt.
            const id = newAttachmentId();
            await putAttachment(id, { dataUrl: bild.dataUrl, mime: bild.mime, groupId });
            onAnnounce(setTimetableImage(plan.id, { attachmentId: id, mime: bild.mime, name: bild.name }));
            announceAttachment(id, { dataUrl: bild.dataUrl, mime: bild.mime, groupId }, memberDeviceIds);
          }}
          onRemove={() => onAnnounce(setTimetableImage(plan.id, null))}
        />
      )}

      {hausBlatt && plan && (
        <HausBlatt
          plan={plan}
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
            onAnnounce(applyTimetableFromSpace(plan.id, { spaceId, spaceName, withDetails }, eintraege));
          }}
        />
      )}

      {tagBlatt !== null && plan && (
        <TagBlatt
          plan={plan}
          weekday={tagBlatt}
          onClose={() => setTagBlatt(null)}
          onSave={(patch) => onAnnounce(setTimetableDay(plan.id, tagBlatt, patch))}
        />
      )}

      {stunde && plan && (
        <StundeBlatt
          plan={plan}
          woche={woche}
          vorgabe={stunde}
          onClose={() => setStunde(null)}
          onSubject={(f, renameFrom) => {
            const neu = setTimetableSubject(plan.id, f, renameFrom);
            if (neu) onAnnounce(neu);
            return neu;
          }}
          onSave={(l) => onAnnounce(setTimetableLesson(plan.id, l))}
          onRemove={(lessonId) => onAnnounce(removeTimetableLesson(plan.id, lessonId))}
        />
      )}
    </div>
  );
}
