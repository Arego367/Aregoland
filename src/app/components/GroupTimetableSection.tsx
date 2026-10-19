/**
 * Stundenplan-Bereich einer Gruppe (11.31).
 *
 * Die Ansicht ist „Tag zuerst" — Aras' Wahl aus den drei Entwürfen: der heutige
 * Tag gross mit seinen Fächern, was mitmuss als eigener Kasten, morgen klein
 * darunter, die ganze Woche hinter einem Aufklapp.
 *
 * Eigene Datei statt im `KreisScreen`: der ist mit über 6000 Zeilen ohnehin die
 * grösste Datei der App, und dieser Bereich bringt zwei Blätter mit. Die
 * Nachbar-Bereiche liegen dort inline, weil sie je zwei Handvoll Zeilen sind.
 */
import { useEffect, useId, useMemo, useState } from "react";
import type { TFunction } from "@/i18n/lookup";
import { CalendarDays, Check, Clock, EyeOff, Image as ImageIcon, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, ConfirmDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import ChoicePills from "@/app/components/ChoicePills";
import CollapsibleSection from "@/app/components/CollapsibleSection";
import SelectField from "@/app/components/SelectField";
import TextField from "@/app/components/TextField";
import SettingRow from "@/app/components/SettingRow";
import Button from "@/app/components/Button";
import Badge from "@/app/components/Badge";
import AddEntryButton from "@/app/components/AddEntryButton";
import InlineError from "@/app/components/InlineError";
import Raster from "@/app/components/Raster";
import { MissingAttachmentNotice } from "@/app/components/MissingMediaNotice";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import {
  PACKED_EVENT,
  applyTimetableFromSpace,
  bringForDay,
  chosenTimetableWeek,
  createTimetablePlan,
  dayInfo,
  eigeneSlots,
  heutigerTag,
  lessonAt,
  lessonsForDay,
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
  wirksameQuelle,
  zeigtRaster,
  type TimetableImage,
  type TimetableLesson,
  type TimetablePlan,
  type TimetableSlot,
  type TimetableSource,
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

/**
 * Der Name einer Raster-Zeile, wie er gezeigt und vorgelesen wird.
 *
 * Ein selbst vergebener Name steht für sich. Ohne Namen sagt die App, was die
 * Zeile IST — „Pause" oder „3. Stunde" — in der Sprache des Lesenden, statt
 * beim Anlegen ein deutsches Wort in den Plan zu schreiben, das dann an jedes
 * Gerät der Gruppe reist. Die Nummer zählt nur die Stunden, nicht die Pausen.
 */
function slotLabel(slot: TimetableSlot, slots: TimetableSlot[], t: TFunction): string {
  const eigen = slot.label.trim();
  if (eigen) return eigen;
  if (slot.isBreak) return t("kreis.timetableSlotBreak");
  const nr = slots.filter((s) => !s.isBreak).findIndex((s) => s.id === slot.id) + 1;
  return t("kreis.timetableSlotNumber", { nr: nr > 0 ? nr : slots.indexOf(slot) + 1 });
}

/** „08:00–13:15" für einen Tag; leer, wenn der Tag keine Stunden hat. */
function spanne(plan: TimetablePlan, lessons: TimetableLesson[]): string {
  if (lessons.length === 0) return "";
  const slots = planSlots(plan);
  const von = slots.find((s) => s.id === lessons[0].slotId)?.from;
  const bis = slots.find((s) => s.id === lessons[lessons.length - 1].slotId)?.to;
  return von && bis ? `${von}–${bis}` : "";
}

/** Eine Stunde als Zeile — Zeit, Fach, dahinter Raum und Lehrkraft. */
function StundenZeile({ plan, lesson, onEdit }: {
  plan: TimetablePlan;
  lesson: TimetableLesson;
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const slot = planSlots(plan).find((s) => s.id === lesson.slotId);
  const zeit = slot ? `${slot.from}–${slot.to}` : "";
  // Fällt eine Stunde aus, steht das Fach durchgestrichen da — aber NIE nur
  // durchgestrichen: das Schildchen sagt es in Worten (**R5**), und wer die
  // Linie nicht sieht, liest sie trotzdem.
  const faelltAus = lesson.status === "cancelled";
  const ersatz = lesson.status === "substitution";
  const inhalt = (
    <>
      <span className="shrink-0 w-[6.5rem] tabular-nums text-[11px] text-fg-muted">{zeit}</span>
      <span className="min-w-0 flex-1 text-start">
        <span className={`text-sm ${faelltAus ? "text-fg-muted line-through" : "text-fg"}`}>{lesson.subject}</span>
        {(faelltAus || ersatz) && (
          <span className="ms-2 align-middle">
            <Badge tone={faelltAus ? "danger" : "warning"}>
              {t(faelltAus ? "kreis.timetableCancelled" : "kreis.timetableSubstitute")}
            </Badge>
          </span>
        )}
        {(lesson.room || lesson.teacher || lesson.substituteTeacher || lesson.substituteRoom) && (
          <span className="ms-2 text-[11px] text-fg-muted whitespace-nowrap">
            {[lesson.substituteRoom || lesson.room, lesson.substituteTeacher || lesson.teacher]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {lesson.statusNote && (
          <span className="block text-[11px] text-fg-muted text-start">{lesson.statusNote}</span>
        )}
      </span>
    </>
  );
  // Ohne Änder-Recht bleibt die Zeile Text — ein Knopf, der nichts tut, ist
  // für die Sprachausgabe ein Bedienelement ohne Wirkung.
  if (!onEdit) return <li className="flex items-baseline gap-2.5 py-1">{inhalt}</li>;
  return (
    <li>
      <button
        type="button"
        onClick={onEdit}
        aria-label={t("kreis.timetableEditLessonAria", {
          day: tagName(t, lesson.weekday),
          time: zeit,
          subject: lesson.subject,
        })}
        className="w-full flex items-baseline gap-2.5 py-1 min-h-[44px] rounded-lg px-1 -mx-1 hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {inhalt}
      </button>
    </li>
  );
}

/**
 * Die Woche als Raster (0.1.57) — wie der Zettel am Kühlschrank, nur antippbar.
 *
 * Jede Zelle nimmt ihr Fach entgegen; wer nichts ändern darf, bekommt keine
 * Knöpfe, sondern schlichten Inhalt. Pausen stehen nicht im Raster: in ihnen
 * gibt es kein Fach einzutragen, und eine Zeile, die nur Striche zeigt, kostet
 * Platz, den die Spalten für ihre Wörter brauchen.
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

/** Blatt: einen neuen Plan anlegen (Name + Wechselwochen). */
function PlanAnlegenBlatt({ onClose, onCreate }: {
  onClose: () => void;
  onCreate: (name: string, alternating: boolean) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [alternating, setAlternating] = useState(false);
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
        <p className="text-xs text-fg-muted">{t("kreis.timetablePlanSlotsHint")}</p>
        <SettingRow
          title={t("kreis.timetableAlternating")}
          description={t("kreis.timetableAlternatingDesc")}
          checked={alternating}
          onChange={setAlternating}
        />
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => { onCreate(name.trim(), alternating); onClose(); }}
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
 * Blatt: einen Plan umbenennen — und, für den, der ihn angelegt hat, löschen.
 *
 * Umbenennen darf jedes Mitglied, das am Plan ändern darf (wie jede andere
 * Änderung am Plan). Löschen nimmt den Plan ALLEN in der Gruppe weg; das bleibt
 * dem Konto, das ihn angelegt hat, und geht nur über die Rückfrage.
 *
 * Ging das Ablegen nicht, bleibt das Blatt offen und sagt es am Knopf
 * (0.1.56) — nichts wird gefächert, was hier nicht liegt (1409g).
 */
function PlanBlatt({ plan, canRemove, onClose, onRename, onRemove }: {
  plan: TimetablePlan;
  canRemove: boolean;
  onClose: () => void;
  /** `false` = nicht abgelegt. */
  onRename: (name: string) => boolean;
  /** `false` = nicht abgelegt. */
  onRemove: () => boolean;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(plan.name);
  const [fehler, setFehler] = useState<string | null>(null);
  const [rueckfrage, setRueckfrage] = useState(false);
  const fehlerId = useId();
  const neu = name.trim();
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetablePlanEditTitle")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetablePlanEditTitle")}</DialogTitle>
        <TextField
          value={name}
          onChange={(v) => { setName(v); setFehler(null); }}
          maxLength={40}
          label={t("kreis.timetablePlanNameLabel")}
          placeholder={t("kreis.timetablePlanNamePlaceholder")}
          autoFocus
        />
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => {
              if (neu === plan.name) { onClose(); return; }
              if (onRename(neu)) onClose();
              else setFehler(t("kreis.timetablePlanRenameFailed"));
            }}
            disabled={neu.length === 0}
            aria-describedby={fehlerId}
            className="flex-1"
          >
            {t("common.save")}
          </Button>
        </div>
        {canRemove && (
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

/**
 * Blatt: das Zeitraster — wann die Stunden liegen.
 *
 * Aras' Punkt: „bei Uns erste Stunde beginnt um 08:10 bei anderen wiederum
 * 08:00 das bleibt aber ganzes jahr durchgehend." Diese Maske sieht man einmal
 * im Schuljahr, darum steht sie hinter dem Plan-Namen und nicht bei jedem Fach.
 *
 * Sie arbeitet auf einer KOPIE und schreibt erst beim Übernehmen: wer eine
 * Zeile versehentlich löscht und abbricht, hat nichts verloren.
 */
function ZeitrasterBlatt({ plan, onClose, onSave }: {
  plan: TimetablePlan;
  onClose: () => void;
  onSave: (slots: TimetableSlot[]) => void;
}) {
  const { t } = useTranslation();
  const [zeilen, setZeilen] = useState<TimetableSlot[]>(() => eigeneSlots(plan));

  const aendern = (id: string, patch: Partial<TimetableSlot>) =>
    setZeilen((alt) => alt.map((z) => (z.id === id ? { ...z, ...patch } : z)));
  const entfernen = (id: string) => setZeilen((alt) => alt.filter((z) => z.id !== id));
  const anhaengen = () =>
    setZeilen((alt) => {
      const letzte = alt[alt.length - 1];
      return [...alt, neueRasterZeile(letzte?.to)];
    });

  // Eine Zeile ohne Ende nach dem Beginn ist keine Stunde — und ein Raster ohne
  // Zeilen wäre ein Plan, in den man nichts eintragen kann. Ein leerer Name ist
  // erlaubt: dann heisst die Zeile, was sie ist („3. Stunde", „Pause").
  const kannSpeichern = zeilen.length > 0 && zeilen.every((z) => z.from < z.to);

  return (
    <AdaptiveSheet open onClose={onClose} size="lg" ariaLabel={t("kreis.timetableSlotsTitle")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetableSlotsTitle")}</DialogTitle>
        <p className="text-xs text-fg-muted">{t("kreis.timetableSlotsHint")}</p>

        <ul className="space-y-2">
          {zeilen.map((z, i) => {
            const name = slotLabel(z, zeilen, t);
            return (
            <li key={z.id} className="rounded-xl border border-line bg-surface-2 px-3 py-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <TextField
                  value={z.label}
                  onChange={(v) => aendern(z.id, { label: v })}
                  maxLength={24}
                  placeholder={slotLabel({ ...z, label: "" }, zeilen, t)}
                  ariaLabel={t("kreis.timetableSlotNameAria", { nr: i + 1 })}
                  className="flex-1 min-w-0"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => entfernen(z.id)}
                  aria-label={t("kreis.timetableSlotRemoveAria", { name })}
                  className="shrink-0 text-danger"
                >
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              </div>
              <div className="flex gap-2">
                <TextField
                  form="time"
                  value={z.from}
                  onChange={(v) => aendern(z.id, { from: v })}
                  ariaLabel={t("kreis.timetableSlotFromAria", { name })}
                  className="flex-1 min-w-0"
                />
                <TextField
                  form="time"
                  value={z.to}
                  onChange={(v) => aendern(z.id, { to: v })}
                  ariaLabel={t("kreis.timetableSlotToAria", { name })}
                  className="flex-1 min-w-0"
                />
              </div>
              <SettingRow
                title={t("kreis.timetableSlotIsBreak")}
                checked={z.isBreak === true}
                onChange={(an) => aendern(z.id, { isBreak: an || undefined })}
              />
              {z.from >= z.to && (
                <p className="text-[11px] text-danger">{t("kreis.timetableSlotOrderHint")}</p>
              )}
            </li>
            );
          })}
        </ul>

        <AddEntryButton onClick={anhaengen} label={t("kreis.timetableSlotAdd")} />

        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={() => { onSave(zeilen); onClose(); }} disabled={!kannSpeichern} className="flex-1">
            {t("common.save")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Blatt: eine Stunde eintragen oder ändern. */
function StundeBlatt({ plan, woche, vorgabe, onClose, onSave, onRemove }: {
  plan: TimetablePlan;
  woche: TimetableWeek;
  /** Beim Ändern die bestehende Stunde, beim Anlegen der Wunsch-Wochentag. */
  vorgabe: { lesson: TimetableLesson } | { weekday: number; slotId?: string };
  onClose: () => void;
  onSave: (l: Parameters<typeof setTimetableLesson>[1], applyToSubject: boolean) => void;
  onRemove: (lessonId: string) => void;
}) {
  const { t } = useTranslation();
  const bestand = "lesson" in vorgabe ? vorgabe.lesson : null;
  const alleSlots = planSlots(plan);
  const slots = alleSlots.filter((s) => !s.isBreak);
  const [weekday, setWeekday] = useState(bestand?.weekday ?? ("weekday" in vorgabe ? vorgabe.weekday : 0));
  const [slotId, setSlotId] = useState(
    bestand?.slotId ?? ("slotId" in vorgabe ? vorgabe.slotId : undefined) ?? slots[0]?.id ?? "",
  );
  const [subject, setSubject] = useState(bestand?.subject ?? "");
  const [room, setRoom] = useState(bestand?.room ?? "");
  const [teacher, setTeacher] = useState(bestand?.teacher ?? "");
  const [bring, setBring] = useState((bestand?.bring ?? []).join(", "));
  const [applyToSubject, setApplyToSubject] = useState(false);

  const speichern = () => {
    onSave(
      {
        id: bestand?.id,
        weekday,
        slotId,
        week: plan.alternating ? woche : undefined,
        subject: subject.trim(),
        room,
        teacher,
        bring: bring.split(",").map((b) => b.trim()).filter(Boolean),
      },
      applyToSubject,
    );
    onClose();
  };

  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetableLessonTitle")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetableLessonTitle")}</DialogTitle>
        {plan.alternating && (
          <p className="text-xs text-fg-muted">{t("kreis.timetableLessonWeekHint", { week: woche })}</p>
        )}
        {/* Untereinander und sichtbar beschriftet: nebeneinander bleiben auf
            375 px je ~160 px, und „1. Stunde · 08:00" wird dort abgeschnitten
            (0.1.32 — im Zweifel messen, nicht zählen). Die sichtbare
            Beschriftung ist ausserdem mehr als ein `ariaLabel`: sie steht auch
            für den da, der sie sehen kann. */}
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
        <TextField value={subject} onChange={setSubject} maxLength={40} label={t("kreis.timetableSubject")} autoFocus={!bestand} />
        <div className="flex gap-2">
          <TextField value={room} onChange={setRoom} maxLength={24} label={t("kreis.timetableRoom")} className="flex-1 min-w-0" />
          <TextField value={teacher} onChange={setTeacher} maxLength={40} label={t("kreis.timetableTeacher")} className="flex-1 min-w-0" />
        </div>
        <div>
          <TextField value={bring} onChange={setBring} maxLength={120} label={t("kreis.timetableBringLabel")} placeholder={t("kreis.timetableBringPlaceholder")} />
          <p className="mt-1 text-[11px] text-fg-muted">{t("kreis.timetableBringHint")}</p>
        </div>
        <SettingRow
          title={t("kreis.timetableApplyToSubject")}
          description={t("kreis.timetableApplyToSubjectDesc")}
          checked={applyToSubject}
          onChange={setApplyToSubject}
        />
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={speichern} disabled={subject.trim().length === 0 || !slotId} className="flex-1">
            {t("common.save")}
          </Button>
        </div>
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
 */
function PackListe({ planId, posten }: { planId: string; posten: string[] }) {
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

  if (posten.length === 0) {
    return <p className="mt-1 text-xs text-fg-muted">{t("kreis.timetableBringNone")}</p>;
  }
  return (
    <ul className="mt-1 space-y-0.5">
      {posten.map((s) => {
        const drin = packed.includes(s);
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
              <span className={`min-w-0 flex-1 text-sm ${drin ? "text-fg-muted line-through" : "text-fg"}`}>{s}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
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
  // Die gezeigte Wechselwoche je Plan: gemerkt auf diesem Gerät, damit sie
  // nicht bei jedem Öffnen auf A zurückspringt. Der Zustand hier sorgt nur
  // fürs Neuzeichnen und trägt die Wahl auch, wenn das Ablegen nicht ging.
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
  const [anlegen, setAnlegen] = useState(false);
  const [zeitraster, setZeitraster] = useState(false);
  const [bildBlatt, setBildBlatt] = useState(false);
  const [hausBlatt, setHausBlatt] = useState(false);
  const [tagBlatt, setTagBlatt] = useState<number | null>(null);
  const [stunde, setStunde] = useState<{ lesson: TimetableLesson } | { weekday: number; slotId?: string } | null>(null);

  const { index: heute, wochenende } = useMemo(() => heuteIndex(tag), [tag]);
  const plan = plans.find((p) => p.id === planKey) ?? plans[0] ?? null;
  // Ohne Wechselwochen gibt es nur A — auch wenn früher einmal B gemerkt war.
  const planId = plan?.id ?? null;
  const gemerkteWoche = useMemo(() => (planId ? chosenTimetableWeek(planId) : "A"), [planId]);
  const woche: TimetableWeek = !plan?.alternating ? "A" : wochen[plan.id] ?? gemerkteWoche;
  const setWoche = (w: TimetableWeek) => {
    if (!plan) return;
    setWochen((m) => ({ ...m, [plan.id]: w }));
    setChosenTimetableWeek(plan.id, w);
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

  const heuteLabel = wochenende
    ? tagName(t, heute)
    : t("kreis.timetableTodayPrefix", { day: tagKurz(t, heute) });
  const morgenLabel = wochenende || morgenIdx === 0 ? tagName(t, morgenIdx) : t("kreis.timetableTomorrow");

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
          {/* Die drei Quellen als Schalter am SELBEN Plan — nicht drei getrennte
              Sachen. Umschalten wirft nie etwas weg; was bei den anderen liegt,
              steht darunter. */}
          {canEdit && (
            <ChoicePills<TimetableSource>
              options={[
                { value: "own", label: t("kreis.timetableSourceOwn") },
                { value: "image", label: t("kreis.timetableSourceImage") },
                { value: "space", label: t("kreis.timetableSourceSpace") },
              ]}
              value={plan.source}
              onChange={(q) => onAnnounce(setTimetableSettings(plan.id, { source: q }))}
              ariaLabel={t("kreis.timetableSourceAria", { name: plan.name })}
            />
          )}
          {quelleWeicht && (
            <p className="text-[11px] text-fg-muted">
              {t("kreis.timetableSourceEmpty", {
                chosen: t(`kreis.timetableSource${plan.source === "space" ? "Space" : plan.source === "image" ? "Image" : "Own"}`),
                shown: t(`kreis.timetableSource${wirksam === "space" ? "Space" : wirksam === "image" ? "Image" : "Own"}`),
              })}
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
              {heuteLabel}
              {zeigtTabelle
                ? spanne(plan, heutigeStunden)
                  ? ` · ${spanne(plan, heutigeStunden)}`
                  : ` · ${freiText}`
                : dayInfo(plan, heute)?.endTime
                  ? ` · ${t("kreis.timetableEndsAt", { time: dayInfo(plan, heute)?.endTime })}`
                  : ""}
            </p>
            {zeigtTabelle && heutigeStunden.length > 0 && (
              <ul className="mt-1.5 divide-y divide-line">
                {heutigeStunden.map((l) => (
                  <StundenZeile
                    key={l.id}
                    plan={plan}
                    lesson={l}
                    onEdit={canEdit && (l.src ?? "own") === "own" ? () => setStunde({ lesson: l }) : undefined}
                  />
                ))}
              </ul>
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

          {/* Was heute mitmuss. Der Kasten steht auch leer da: „heute nichts" ist
              eine Antwort, ein verschwundener Kasten wäre keine. Dieselbe Stelle
              für Kind und Erwachsene — Kind-Konten sind in einer Gruppe normale
              Mitglieder (11.10/11.11), es braucht keine Sonderrolle. */}
          <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
            <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">{t("kreis.timetableBring")}</p>
            <PackListe planId={plan.id} posten={heutigesMit} />
          </div>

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

          {zeigtTabelle && (
            <CollapsibleSection
              variant="inline"
              title={t("kreis.timetableWholeWeek")}
              summary={plan.alternating ? t("kreis.timetableWeekLabel", { week: woche }) : undefined}
              isOpen={wocheOffen}
              onToggle={() => setWocheOffen((o) => !o)}
            >
              <div className="pt-2">
                {/* Bei Haus-Quelle ist das Raster reine ANZEIGE: der Plan gehört
                    den Lehrkräften, hier wird er gelesen, nicht geändert. Ein
                    Knopf, der nichts tut, wird angekündigt und fängt die
                    Tastatur — also gibt es dann gar keinen. */}
                <WochenRaster
                  plan={plan}
                  woche={woche}
                  heute={heute}
                  onCell={canEdit && wirksam !== "space" ? (weekday, slotId) => {
                    const vorhanden = lessonAt(plan, weekday, slotId, woche);
                    setStunde(vorhanden ? { lesson: vorhanden } : { weekday, slotId });
                  } : undefined}
                />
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

          {canEdit && (
            <button
              type="button"
              onClick={() => setPlanBlatt(true)}
              aria-label={t(istMeiner ? "kreis.timetablePlanManageAria" : "kreis.timetablePlanRenameAria", { name: plan.name })}
              className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Pencil size={14} aria-hidden="true" />
              {t(istMeiner ? "kreis.timetablePlanManageOpen" : "kreis.timetablePlanRenameOpen")}
            </button>
          )}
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
          onCreate={(name, alternating) => {
            const neu = createTimetablePlan(groupId, name, { deviceId: myDeviceId }, { alternating });
            // 1409g: Nichts abgelegt ⇒ nichts gefächert. Der Speicher hat den
            // Plan nicht angenommen; das Blatt bleibt stehen, und warum es nicht
            // ging, sagt die Speicher-Karte über dem Bereich (0.1.13).
            if (!neu) return;
            setPlanKey(neu.id);
            onAnnounce(neu);
          }}
        />
      )}

      {planBlatt && plan && (
        <PlanBlatt
          plan={plan}
          canRemove={istMeiner}
          onClose={() => setPlanBlatt(false)}
          onRename={(name) => {
            const neu = renameTimetablePlan(plan.id, name);
            if (!neu) return false;
            onAnnounce(neu);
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
          onSave={(l, applyToSubject) => onAnnounce(setTimetableLesson(plan.id, l, { applyToSubject }))}
          onRemove={(lessonId) => onAnnounce(removeTimetableLesson(plan.id, lessonId))}
        />
      )}
    </div>
  );
}
