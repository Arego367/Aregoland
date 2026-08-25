/**
 * Stundenplan-Bereich einer Gruppe (11.28).
 *
 * Die Ansicht ist „Tag zuerst" — Aras' Wahl aus den drei Entwürfen: der heutige
 * Tag gross mit seinen Fächern, was mitmuss als eigener Kasten, morgen klein
 * darunter, die ganze Woche hinter einem Aufklapp.
 *
 * Eigene Datei statt im `KreisScreen`: der ist mit über 6000 Zeilen ohnehin die
 * grösste Datei der App, und dieser Bereich bringt zwei Blätter mit. Die
 * Nachbar-Bereiche liegen dort inline, weil sie je zwei Handvoll Zeilen sind.
 */
import { useMemo, useState } from "react";
import { CalendarDays, Clock, EyeOff, Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import ChoicePills from "@/app/components/ChoicePills";
import CollapsibleSection from "@/app/components/CollapsibleSection";
import SelectField from "@/app/components/SelectField";
import TextField from "@/app/components/TextField";
import SettingRow from "@/app/components/SettingRow";
import Button from "@/app/components/Button";
import Badge from "@/app/components/Badge";
import AddEntryButton from "@/app/components/AddEntryButton";
import Raster from "@/app/components/Raster";
import {
  TIMETABLE_WEEKDAYS,
  TIMETABLE_WEEKDAYS_SHORT,
  bringForDay,
  createTimetablePlan,
  lessonAt,
  lessonsForDay,
  planSlots,
  neueRasterZeile,
  removeTimetableLesson,
  setTimetableLesson,
  setTimetableSlots,
  type TimetableLesson,
  type TimetablePlan,
  type TimetableSlot,
  type TimetableWeek,
} from "@/app/lib/group-timetable";

/**
 * Der Wochentag von heute als 0–4 (Montag–Freitag).
 *
 * Am Wochenende gibt es keinen Schultag — dann zeigt der Bereich den kommenden
 * Montag und sagt das auch. Ein leerer Samstag wäre keine Antwort.
 */
function heuteIndex(): { index: number; wochenende: boolean } {
  const wd = new Date().getDay(); // 0 = Sonntag
  if (wd === 0 || wd === 6) return { index: 0, wochenende: true };
  return { index: wd - 1, wochenende: false };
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
  const inhalt = (
    <>
      <span className="shrink-0 w-[6.5rem] tabular-nums text-[11px] text-fg-muted">{zeit}</span>
      <span className="min-w-0 flex-1 text-start">
        <span className="text-sm text-fg">{lesson.subject}</span>
        {(lesson.room || lesson.teacher) && (
          <span className="ms-2 text-[11px] text-fg-muted whitespace-nowrap">
            {[lesson.room, lesson.teacher].filter(Boolean).join(" · ")}
          </span>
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
          day: TIMETABLE_WEEKDAYS[lesson.weekday],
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
  const slots = planSlots(plan).filter((s) => !s.isBreak);

  return (
    <Raster
      caption={t("kreis.timetableTableCaption", {
        name: plan.name,
        week: plan.alternating ? t("kreis.timetableWeekLabel", { week: woche }) : "",
      })}
      rowHeaderLabel={t("kreis.timetableTimeColumn")}
      highlightWord={t("kreis.timetableTodayWord")}
      columns={TIMETABLE_WEEKDAYS_SHORT.map((kurz, i) => ({
        key: String(i),
        short: kurz,
        label: TIMETABLE_WEEKDAYS[i],
        highlight: i === heute,
      }))}
      rows={slots.map((s) => ({
        key: s.id,
        short: s.from,
        label: `${s.label}, ${s.from} bis ${s.to}`,
      }))}
      cell={(zeile, spalte) => {
        const tag = Number(spalte.key);
        const slot = slots.find((s) => s.id === zeile.key)!;
        const l = lessonAt(plan, tag, zeile.key, woche);
        // Der Name sagt, WO die Zelle steht — nicht nur, was drin ist. Eine
        // leere Zelle sagt ausserdem, was Antippen bewirkt.
        const ort = `${TIMETABLE_WEEKDAYS[tag]}, ${slot.label}, ${slot.from} bis ${slot.to}`;
        return {
          text: l?.subject,
          ariaLabel: l
            ? t("kreis.timetableCellAria", { where: ort, subject: l.subject })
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
  const [zeilen, setZeilen] = useState<TimetableSlot[]>(() => planSlots(plan));

  const aendern = (id: string, patch: Partial<TimetableSlot>) =>
    setZeilen((alt) => alt.map((z) => (z.id === id ? { ...z, ...patch } : z)));
  const entfernen = (id: string) => setZeilen((alt) => alt.filter((z) => z.id !== id));
  const anhaengen = () =>
    setZeilen((alt) => {
      const letzte = alt[alt.length - 1];
      return [...alt, neueRasterZeile(alt.length + 1, letzte?.to)];
    });

  // Eine Zeile ohne Ende nach dem Beginn ist keine Stunde — und ein Raster ohne
  // Zeilen wäre ein Plan, in den man nichts eintragen kann.
  const kannSpeichern =
    zeilen.length > 0 && zeilen.every((z) => z.label.trim().length > 0 && z.from < z.to);

  return (
    <AdaptiveSheet open onClose={onClose} size="lg" ariaLabel={t("kreis.timetableSlotsTitle")} layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.timetableSlotsTitle")}</DialogTitle>
        <p className="text-xs text-fg-muted">{t("kreis.timetableSlotsHint")}</p>

        <ul className="space-y-2">
          {zeilen.map((z, i) => (
            <li key={z.id} className="rounded-xl border border-line bg-surface-2 px-3 py-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <TextField
                  value={z.label}
                  onChange={(v) => aendern(z.id, { label: v })}
                  maxLength={24}
                  ariaLabel={t("kreis.timetableSlotNameAria", { nr: i + 1 })}
                  className="flex-1 min-w-0"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => entfernen(z.id)}
                  aria-label={t("kreis.timetableSlotRemoveAria", { name: z.label })}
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
                  ariaLabel={t("kreis.timetableSlotFromAria", { name: z.label })}
                  className="flex-1 min-w-0"
                />
                <TextField
                  form="time"
                  value={z.to}
                  onChange={(v) => aendern(z.id, { to: v })}
                  ariaLabel={t("kreis.timetableSlotToAria", { name: z.label })}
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
          ))}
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
  const slots = planSlots(plan).filter((s) => !s.isBreak);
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
            options={TIMETABLE_WEEKDAYS.map((d, i) => ({ value: i, label: d }))}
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
            options={slots.map((s) => ({ value: s.id, label: `${s.label} · ${s.from}–${s.to}` }))}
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

export default function GroupTimetableSection({ groupId, groupName, myDeviceId, plans, canEdit, onAnnounce, onHide }: {
  groupId: string;
  groupName: string;
  myDeviceId: string;
  plans: TimetablePlan[];
  /** Wer nichts anlegen darf (Kind-Modus ohne Freigabe), sieht den Plan trotzdem. */
  canEdit: boolean;
  onAnnounce: (p: TimetablePlan | null) => void;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  const [planKey, setPlanKey] = useState<string | null>(null);
  const [woche, setWoche] = useState<TimetableWeek>("A");
  const [wocheOffen, setWocheOffen] = useState(false);
  const [anlegen, setAnlegen] = useState(false);
  const [zeitraster, setZeitraster] = useState(false);
  const [stunde, setStunde] = useState<{ lesson: TimetableLesson } | { weekday: number; slotId?: string } | null>(null);

  const { index: heute, wochenende } = useMemo(() => heuteIndex(), []);
  const plan = plans.find((p) => p.id === planKey) ?? plans[0] ?? null;
  const morgenIdx = heute >= 4 ? 0 : heute + 1;

  const heutigeStunden = plan ? lessonsForDay(plan, heute, woche) : [];
  const morgenStunden = plan ? lessonsForDay(plan, morgenIdx, woche) : [];
  const heutigesMit = plan ? bringForDay(plan, heute, woche) : [];
  const morgenMit = plan ? bringForDay(plan, morgenIdx, woche) : [];

  const heuteLabel = wochenende
    ? TIMETABLE_WEEKDAYS[heute]
    : t("kreis.timetableTodayPrefix", { day: TIMETABLE_WEEKDAYS_SHORT[heute] });
  const morgenLabel = wochenende || morgenIdx === 0 ? TIMETABLE_WEEKDAYS[morgenIdx] : t("kreis.timetableTomorrow");

  return (
    <div className="border-t border-line px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
          <CalendarDays size={13} aria-hidden="true" /> {t("kreis.areaTimetable")}
        </h4>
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
          {plan.alternating && (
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
              {spanne(plan, heutigeStunden) ? ` · ${spanne(plan, heutigeStunden)}` : ` · ${t("kreis.timetableFreeDay")}`}
            </p>
            {heutigeStunden.length > 0 && (
              <ul className="mt-1.5 divide-y divide-line">
                {heutigeStunden.map((l) => (
                  <StundenZeile
                    key={l.id}
                    plan={plan}
                    lesson={l}
                    onEdit={canEdit ? () => setStunde({ lesson: l }) : undefined}
                  />
                ))}
              </ul>
            )}
          </div>

          {/* Was heute mitmuss. Der Kasten steht auch leer da: „heute nichts" ist
              eine Antwort, ein verschwundener Kasten wäre keine. */}
          <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
            <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">{t("kreis.timetableBring")}</p>
            {heutigesMit.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {heutigesMit.map((s) => <Badge key={s} tone="accent">{s}</Badge>)}
              </div>
            ) : (
              <p className="mt-1 text-xs text-fg-muted">{t("kreis.timetableBringNone")}</p>
            )}
          </div>

          <p className="text-xs text-fg-muted">
            <span className="font-semibold text-fg">{morgenLabel}</span>
            {" · "}
            {morgenStunden.length > 0
              ? `${spanne(plan, morgenStunden)} · ${morgenStunden.map((l) => l.subject).join(", ")}`
              : t("kreis.timetableFreeDay")}
            {morgenMit.length > 0 && (
              <>
                {" · "}
                <span className="text-fg">{t("kreis.timetableBringWith", { items: morgenMit.join(", ") })}</span>
              </>
            )}
          </p>

          <CollapsibleSection
            variant="inline"
            title={t("kreis.timetableWholeWeek")}
            summary={plan.alternating ? t("kreis.timetableWeekLabel", { week: woche }) : undefined}
            isOpen={wocheOffen}
            onToggle={() => setWocheOffen((o) => !o)}
          >
            <div className="pt-2">
              <WochenRaster
                plan={plan}
                woche={woche}
                heute={heute}
                onCell={canEdit ? (weekday, slotId) => {
                  const vorhanden = lessonAt(plan, weekday, slotId, woche);
                  setStunde(vorhanden ? { lesson: vorhanden } : { weekday, slotId });
                } : undefined}
              />
            </div>
          </CollapsibleSection>

          {canEdit && (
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
            setPlanKey(neu.id);
            onAnnounce(neu);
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
