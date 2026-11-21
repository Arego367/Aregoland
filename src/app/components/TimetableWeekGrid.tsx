/**
 * The week grid of a group timetable and the slim sheet behind one of its
 * cells (11.31, 4316 Fassung 2; sheet Designer/In-Bau/Stundenplan-Fassung2-4316.html).
 *
 * The same grid stands in the group area („Ganze Woche“ and the view „Woche“)
 * and on the page „Plan bearbeiten“ (card „Stunden“): every filled cell in its
 * subject's soft colour with the subject's picture above the name, today ringed.
 * Tapping a cell opens {@link CellSheet}: only the subjects — a tap saves and
 * moves on to the next lesson, so a whole day is one go: subject, subject,
 * subject, „Fertig“. „Neues Fach“ stays in the same sheet.
 *
 * Shared by `GroupTimetableSection` and `GroupTimetablePage`, so neither
 * imports the other at run time.
 */
import { useId, useState, type CSSProperties } from "react";
import type { TFunction } from "@/i18n/lookup";
import { Plus } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "@/app/components/Button";
import EventColorField from "@/app/components/EventColorField";
import IconPicker from "@/app/components/IconPicker";
import InlineError from "@/app/components/InlineError";
import TextField from "@/app/components/TextField";
import { PALETTE_SOFT_CLASS, PALETTE_SOLID_CLASS, isPaletteTone } from "@/app/lib/palette-color";
import type { EventColor } from "@/app/lib/event-colors";
import {
  dayCells,
  isDoubleSlot,
  isSplitOn,
  lessonAt,
  newSubjectId,
  planSlots,
  removeTimetableLesson,
  setTimetableLesson,
  setTimetableSubject,
  subjectOf,
  timetableSubjects,
  type TimetableDayCell,
  type TimetableLesson,
  type TimetablePlan,
  type TimetableSlot,
  type TimetableSubjectView,
  type TimetableWeek,
} from "@/app/lib/group-timetable";

/** Name of the weekday 0–4 (Monday–Friday) in the interface language. */
export function tagName(t: TFunction, weekday: number): string {
  return t(`kreis.weekday${weekday + 1}`);
}

/** Short form „Mo“…„Fr“ in the interface language. */
export function tagKurz(t: TFunction, weekday: number): string {
  return t(`kreis.weekdayShort${weekday + 1}`);
}

/** A double lesson counts as two (4234: by its kind, rows from before from 90 minutes). */
export function istDoppel(slot: TimetableSlot): boolean {
  return isDoubleSlot(slot);
}

/**
 * The name of a grid row as it is shown and read out.
 *
 * A name given by hand (plans from before 4123) stands for itself. Without one
 * the app says what the row IS — „Pause“, „3. Stunde“ or, for a double lesson,
 * „3.–4. Stunde“ — in the reader's language. Only lessons count, a double as two.
 */
export function slotLabel(slot: TimetableSlot, slots: TimetableSlot[], t: TFunction): string {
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

/** Which lesson number a half of a split double is (0 = none). */
export function cellNumber(cell: TimetableDayCell, slots: TimetableSlot[]): number {
  let nr = 0;
  for (const s of slots) {
    if (s.isBreak) continue;
    if (s.id === cell.slot.id) return nr + (cell.part === 2 ? 2 : 1);
    nr += istDoppel(s) ? 2 : 1;
  }
  return 0;
}

/**
 * The lesson numbers a cell covers, for the number column of the day view
 * (5182): `{ from: 4, to: 5 }` for a whole double, `from === to` otherwise.
 * `null` when the row carries a name given by hand (plans from before 4123) —
 * the same rule as `slotLabel`, so such a row shows no number.
 */
export function cellNumbers(cell: TimetableDayCell, slots: TimetableSlot[]): { from: number; to: number } | null {
  if (cell.slot.label.trim() || cell.slot.isBreak) return null;
  const von = cellNumber(cell, slots);
  if (von <= 0) return null;
  return { from: von, to: !cell.half && istDoppel(cell.slot) ? von + 1 : von };
}

/** The name of a cell: a split double lesson is two single lessons (4234). */
export function cellLabel(cell: TimetableDayCell, slots: TimetableSlot[], t: TFunction): string {
  const nr = cell.half ? cellNumber(cell, slots) : 0;
  return nr > 0 ? t("kreis.timetableSlotNumber", { nr }) : slotLabel(cell.slot, slots, t);
}

/** The pictures a subject picks one from (0.1.47) — with names for read-out. */
export const FACH_BILDER: [string, string][] = [
  ["📖", "Book"], ["🔢", "Numbers"], ["⚽", "Ball"], ["🎨", "Paint"], ["🎵", "Music"],
  ["🌱", "Plant"], ["🏊", "Swim"], ["💬", "Speech"], ["🕊️", "Dove"], ["🌿", "Leaf"],
  ["🧲", "Magnet"], ["🧪", "Flask"], ["🏛️", "Columns"], ["🌍", "Globe"], ["⚖️", "Scales"],
  ["💻", "Computer"], ["🔨", "Hammer"], ["🎭", "Masks"], ["📘", "Notebook"], ["🧮", "Abacus"],
  // 4938 (Aras Q812): forty more, after today's twenty.
  ["✏️", "Pencil"], ["📐", "SetSquare"], ["📏", "Ruler"], ["🔬", "Microscope"], ["⚡", "Lightning"],
  ["🗺️", "Map"], ["📜", "Scroll"], ["🔤", "Letters"], ["🗣️", "Talk"], ["🎹", "Piano"],
  ["🎻", "Violin"], ["🖌️", "Brush"], ["🧵", "Yarn"], ["🍳", "Pan"], ["🤸", "Gymnastics"],
  ["🏃", "Running"], ["🎓", "GradCap"], ["📚", "Books"], ["🧠", "Brain"], ["📈", "Chart"],
  ["🩺", "Stethoscope"], ["⚙️", "Gear"], ["🏗️", "Crane"], ["🤖", "Robot"], ["🧬", "Dna"],
  ["🔭", "Telescope"], ["🗳️", "BallotBox"], ["💶", "Banknote"], ["✍️", "Writing"], ["♟️", "Chess"],
  ["🦠", "Microbe"], ["🌋", "Volcano"], ["🖥️", "Screen"], ["🎬", "Clapper"], ["📷", "Camera"],
  ["📝", "Notepad"], ["🏫", "School"], ["🎸", "Guitar"], ["🥁", "Drum"], ["🏀", "Basketball"],
];

/**
 * How a subject's colour is painted (4316): a tone by its class (it moves with
 * light/dark), a free colour by an inline style. `soft` is the quiet surface of
 * a cell or a picture circle, `solid` a stripe or a dot.
 */
export function fachFarbe(color: EventColor | undefined, art: "soft" | "solid"): { className: string; style?: CSSProperties } {
  const c = color ?? "blue";
  if (isPaletteTone(c)) return { className: art === "soft" ? PALETTE_SOFT_CLASS[c] : PALETTE_SOLID_CLASS[c] };
  // 30 % of the free colour over the surface — readable lettering in both themes.
  return { className: "", style: { backgroundColor: art === "soft" ? `${c}4D` : c } };
}

/**
 * The rows of the week views (4234): a double lesson split on at least one day
 * stands as two rows — on the days without the split both show the double.
 */
interface WochenZeile {
  key: string;
  slot: TimetableSlot;
  part?: 2;
  half: boolean;
  from: string;
  to: string;
}

function wochenZeilen(plan: TimetablePlan): WochenZeile[] {
  const out: WochenZeile[] = [];
  for (const s of planSlots(plan)) {
    if (s.isBreak) continue;
    if (istDoppel(s) && (s.splitDays ?? []).length > 0) {
      const tag = s.splitDays![0];
      for (const c of dayCells(plan, tag)) if (c.slot.id === s.id) out.push({ key: c.key, slot: s, part: c.part, half: true, from: c.from, to: c.to });
    } else {
      out.push({ key: s.id, slot: s, half: false, from: s.from, to: s.to });
    }
  }
  return out;
}

/** The lesson of a week cell; `part` only when the double is split on that day. */
function wochenStunde(plan: TimetablePlan, z: WochenZeile, tag: number, woche: TimetableWeek): { lesson: TimetableLesson | null; part?: 2 } {
  const part = z.half && isSplitOn(z.slot, tag) ? z.part : undefined;
  return { lesson: lessonAt(plan, tag, z.slot.id, woche, part), part };
}

function wochenName(plan: TimetablePlan, z: WochenZeile, t: TFunction): string {
  const cell: TimetableDayCell = { slot: z.slot, part: z.part, half: z.half, from: z.from, to: z.to, key: z.key };
  return cellLabel(cell, planSlots(plan), t);
}

/**
 * The week as a colour grid (4123, 4316): the five days, every filled cell in
 * its subject's soft colour with the picture above the name, today ringed —
 * like the note on the fridge. The full name and the place stand in the
 * read-out; a cell is a button only where it may be changed.
 */
export function WochenFarben({ plan, woche, heute, onCell, selected }: {
  plan: TimetablePlan;
  woche: TimetableWeek;
  /** Today's column 0–4; -1 = none. */
  heute: number;
  onCell?: (weekday: number, slotId: string, part?: 2) => void;
  /** The cell the sheet is open on — ringed, so the eye finds it. */
  selected?: { weekday: number; key: string } | null;
}) {
  const { t } = useTranslation();
  const zeilen = wochenZeilen(plan);
  if (zeilen.length === 0) return null;
  const wann = (s: WochenZeile) => t("kreis.timetableSlotWhen", { label: wochenName(plan, s, t), from: s.from, to: s.to });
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
        {zeilen.map((s) => (
          <tr key={s.key}>
            <th scope="row" className="tabular-nums text-[11px] font-normal text-fg-muted align-middle">
              <span aria-hidden="true">{s.from}</span>
              <span className="sr-only">{wann(s)}</span>
            </th>
            {[0, 1, 2, 3, 4].map((tag) => {
              const { lesson: l, part } = wochenStunde(plan, s, tag, woche);
              const fach = l ? subjectOf(plan, l.subject) : null;
              const ort = `${tagName(t, tag)}, ${wann(s)}`;
              const farbe = fach ? fachFarbe(fach.color, "soft") : { className: "bg-surface-2" };
              // On a day the double is not split, both its rows show it — and both ring.
              const gewaehlt = !!selected && selected.weekday === tag && (selected.key === s.key || (selected.key === s.slot.id && !isSplitOn(s.slot, tag)));
              const ring = gewaehlt ? "ring-2 ring-inset ring-accent" : tag === heute ? "ring-1 ring-inset ring-accent" : "";
              const zustand = l?.status === "cancelled"
                ? t("kreis.timetableCancelled")
                : l?.status === "substitution"
                  ? t("kreis.timetableSubstitute")
                  : null;
              const inhalt = l ? (
                <span className="flex flex-col items-center gap-0.5 min-w-0" aria-hidden="true">
                  <span className="text-base leading-none">{fach?.symbol ?? "📘"}</span>
                  <span className={`block max-w-full truncate text-[11px] font-semibold ${l.status === "cancelled" ? "line-through text-fg-muted" : "text-fg"}`}>
                    {l.subject}
                  </span>
                </span>
              ) : (
                <span className="block text-[11px] text-fg-muted" aria-hidden="true">–</span>
              );
              const ansage = l
                ? zustand
                  ? t("kreis.timetableCellStateAria", { where: ort, subject: l.subject, state: zustand })
                  : onCell ? t("kreis.timetableCellAria", { where: ort, subject: l.subject }) : `${ort}, ${l.subject}`
                : onCell ? t("kreis.timetableCellEmptyAria", { where: ort }) : ort;
              const flaeche = `w-full min-h-[44px] rounded-md px-0.5 py-1.5 flex items-center justify-center ${farbe.className} ${ring}`;
              return (
                <td key={tag} className="p-0">
                  {onCell ? (
                    <button
                      type="button"
                      onClick={() => onCell(tag, s.slot.id, part)}
                      aria-label={ansage}
                      style={farbe.style}
                      className={`${flaeche} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                    >
                      {inhalt}
                    </button>
                  ) : (
                    <span className={flaeche} style={farbe.style}>
                      {inhalt}
                      <span className="sr-only">{ansage}</span>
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

/** Where the cell sheet stands: a weekday and the key of one of its cells. */
export interface CellPlace {
  weekday: number;
  key: string;
}

/** The cell of a place — by its key, or (a double split since) by its slot. */
function cellAt(plan: TimetablePlan, place: CellPlace): TimetableDayCell | null {
  const cells = dayCells(plan, place.weekday);
  return cells.find((c) => c.key === place.key) ?? cells.find((c) => c.slot.id === place.key.split("#")[0]) ?? null;
}

/** The next cell after `place`: the next row, after the last row the next day; `null` after Friday. */
function nextPlace(plan: TimetablePlan, place: CellPlace): CellPlace | null {
  const cells = dayCells(plan, place.weekday);
  const i = cells.findIndex((c) => c.key === place.key);
  if (i >= 0 && i + 1 < cells.length) return { weekday: place.weekday, key: cells[i + 1].key };
  for (let d = place.weekday + 1; d <= 4; d++) {
    const first = dayCells(plan, d)[0];
    if (first) return { weekday: d, key: first.key };
  }
  return null;
}

/**
 * The slim sheet behind a grid cell (4316): title „Mittwoch · 4. Stunde“, the
 * time, only the subjects as chips (dot, picture, name) and „Neues Fach“. A
 * chip tap saves at once and moves to the next lesson; „Stunde streichen“
 * empties the cell, „Fertig“ closes. Room and teacher stay with the lesson
 * sheet behind the day list.
 *
 * Every write goes the plan's own way (`setTimetableLesson`, …) and out to the
 * group through `onAnnounce`; the sheet keeps the newest plan it wrote, so the
 * next cell already shows what was just set.
 */
export function CellSheet({ plan, woche, start, onClose, onAnnounce, onPlace }: {
  plan: TimetablePlan;
  woche: TimetableWeek;
  start: CellPlace;
  onClose: () => void;
  onAnnounce: (p: TimetablePlan) => void;
  /** Where the sheet stands now — for the ring in the grid behind it. */
  onPlace?: (place: CellPlace) => void;
}) {
  const { t } = useTranslation();
  const [stand, setStand] = useState(plan);
  const [place, setPlaceState] = useState<CellPlace>(start);
  const [neu, setNeu] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const fehlerId = useId();
  const setPlace = (p: CellPlace) => { setPlaceState(p); onPlace?.(p); };

  const cell = cellAt(stand, place);
  const lesson = cell ? lessonAt(stand, place.weekday, cell.slot.id, woche, cell.part) : null;
  const faecher = timetableSubjects(stand);
  const gewaehlt = lesson ? subjectOf(stand, lesson.subject) : null;
  const titel = cell ? `${tagName(t, place.weekday)} · ${cellLabel(cell, planSlots(stand), t)}` : tagName(t, place.weekday);

  const geschrieben = (p: TimetablePlan | null): TimetablePlan | null => {
    if (!p) { setFehler(t("kreis.timetableCellSaveFailed")); return null; }
    setFehler(null);
    setStand(p);
    onAnnounce(p);
    return p;
  };

  /** Put a subject into the cell and move on. */
  const setzen = (fach: TimetableSubjectView, basis: TimetablePlan = stand) => {
    if (!cell) return;
    // A subject from before (only a name at lessons) is laid down first, with
    // what its lessons used to bring — as the lesson sheet does on saving.
    if (fach.derived) {
      if (!geschrieben(setTimetableSubject(basis.id, { id: newSubjectId(), name: fach.name, symbol: fach.symbol, color: fach.color, bring: fach.bring }))) return;
    }
    const neuPlan = geschrieben(setTimetableLesson(basis.id, {
      id: lesson?.id,
      weekday: place.weekday,
      slotId: cell.slot.id,
      week: basis.alternating ? woche : undefined,
      part: cell.part,
      subject: fach.name,
      room: lesson?.room ?? "",
      teacher: lesson?.teacher ?? "",
      // For devices from before 4123 that read it at the lesson.
      bring: fach.bring,
    }));
    if (!neuPlan) return;
    const weiter = nextPlace(neuPlan, place);
    if (weiter) setPlace(weiter);
    else onClose();
  };

  const streichen = () => {
    if (!lesson) return;
    geschrieben(removeTimetableLesson(stand.id, lesson.id));
  };

  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={titel} layer="stacked">
      <div className="p-4 space-y-3">
        <div>
          <DialogTitle className="text-base font-bold text-fg">{titel}</DialogTitle>
          {cell && <p className="text-xs text-fg-muted tabular-nums">{cell.from}–{cell.to}</p>}
          {stand.alternating && <p className="text-xs text-fg-muted">{t("kreis.timetableLessonWeekHint", { week: woche })}</p>}
        </div>
        {neu ? (
          <NeuesFach
            faecher={faecher}
            onBack={() => setNeu(false)}
            onCreate={(f) => {
              const schon = faecher.find((x) => x.name.toLocaleLowerCase() === f.name.toLocaleLowerCase());
              if (schon) { setNeu(false); setzen(schon); return; }
              const subject = { id: newSubjectId(), name: f.name, symbol: f.symbol, color: f.color, bring: [] as string[] };
              const mit = geschrieben(setTimetableSubject(stand.id, subject));
              if (!mit) return;
              setNeu(false);
              const view = subjectOf(mit, f.name);
              if (view) setzen(view, mit);
            }}
            errorId={fehlerId}
          />
        ) : (
          <>
            <div role="group" aria-label={t("kreis.timetableSubject")} className="flex flex-wrap gap-1.5">
              {faecher.map((f) => {
                const an = !!gewaehlt && gewaehlt.name === f.name;
                const punkt = fachFarbe(f.color, "solid");
                return (
                  <button
                    key={f.name}
                    type="button"
                    aria-pressed={an}
                    onClick={() => setzen(f)}
                    className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-lg border text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${an ? "bg-accent-soft text-accent border-accent ring-1 ring-accent" : "bg-surface-2 text-fg border-line-strong hover:border-fg-muted"}`}
                  >
                    <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${punkt.className}`} style={punkt.style} aria-hidden="true" />
                    <span className="text-base leading-none" aria-hidden="true">{f.symbol}</span>
                    {f.name}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setNeu(true)}
                className="inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-lg border border-dashed border-line text-xs font-semibold text-accent hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Plus size={14} aria-hidden="true" /> {t("kreis.timetableNewSubject")}
              </button>
            </div>
            <p className="text-xs text-fg-muted">{t("kreis.timetableCellSheetHint")}</p>
            {/* 5113: Raum and Lehrkraft of a filled own cell — saved when the field is left. */}
            {cell && lesson && (lesson.src ?? "own") === "own" && (
              <OrtFelder
                key={lesson.id}
                lesson={lesson}
                onSave={(room, teacher) => {
                  geschrieben(setTimetableLesson(stand.id, {
                    id: lesson.id,
                    weekday: place.weekday,
                    slotId: cell.slot.id,
                    week: stand.alternating ? woche : undefined,
                    part: cell.part,
                    subject: lesson.subject,
                    room,
                    teacher,
                    bring: gewaehlt?.bring ?? lesson.bring ?? [],
                  }));
                }}
              />
            )}
            <div className="flex gap-2">
              {lesson && (lesson.src ?? "own") === "own" && (
                <Button variant="ghost" onClick={streichen} aria-describedby={fehlerId} className="flex-1 text-danger">
                  {t("kreis.timetableRemoveLesson")}
                </Button>
              )}
              <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.done")}</Button>
            </div>
          </>
        )}
        <InlineError id={fehlerId}>{fehler}</InlineError>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * „Raum“ and „Lehrkraft“ of one lesson in the cell sheet (5113): they were in
 * the lesson sheet of the group area, which is only read now. Each field saves
 * when it is left, and only when it changed.
 */
function OrtFelder({ lesson, onSave }: {
  lesson: TimetableLesson;
  onSave: (room: string, teacher: string) => void;
}) {
  const { t } = useTranslation();
  const [room, setRoom] = useState(lesson.room ?? "");
  const [teacher, setTeacher] = useState(lesson.teacher ?? "");
  const ablegen = () => {
    const r = room.trim();
    const l = teacher.trim();
    if (r === (lesson.room ?? "") && l === (lesson.teacher ?? "")) return;
    onSave(r, l);
  };
  return (
    <div className="flex gap-2">
      <TextField value={room} onChange={setRoom} onBlur={ablegen} maxLength={24} label={t("kreis.timetableRoom")} className="flex-1 min-w-0" />
      <TextField value={teacher} onChange={setTeacher} onBlur={ablegen} maxLength={40} label={t("kreis.timetableTeacher")} className="flex-1 min-w-0" />
    </div>
  );
}

/** „Neues Fach“ inside the cell sheet: name, picture, colour (the appointment row, 0.1.42). */
function NeuesFach({ faecher, onBack, onCreate, errorId }: {
  faecher: TimetableSubjectView[];
  onBack: () => void;
  onCreate: (f: { name: string; symbol: string; color: EventColor }) => void;
  errorId: string;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("🔨");
  // A colour no subject has yet, so the new one stands out in the grid.
  const [farbe, setFarbe] = useState<EventColor>(() => {
    const frei = (["teal", "amber", "green", "cyan", "blue", "indigo", "violet", "pink"] as const).find((c) => !faecher.some((f) => f.color === c));
    return frei ?? "teal";
  });
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-3 space-y-3">
      <TextField
        value={name}
        onChange={setName}
        maxLength={40}
        label={t("kreis.timetableSubjectName")}
        placeholder={t("kreis.timetableSubjectNamePlaceholder")}
        autoFocus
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
        <EventColorField
          value={farbe}
          onChange={setFarbe}
          previewTitle={name.trim() || t("kreis.timetableSubjectNamePlaceholder")}
          ariaLabel={t("kreis.timetableSubjectColor")}
        />
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={onBack} className="flex-1">{t("common.back")}</Button>
        <Button
          onClick={() => onCreate({ name: name.trim(), symbol, color: farbe })}
          disabled={name.trim().length === 0}
          aria-describedby={errorId}
          className="flex-1"
        >
          {t("kreis.timetableSubjectCreate")}
        </Button>
      </div>
    </div>
  );
}
