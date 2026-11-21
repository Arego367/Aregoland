/**
 * Stundenplan-Bereich einer Gruppe (11.31).
 *
 * Die Ansicht ist „Tag zuerst": der heutige Tag gross mit seinen Fächern, was
 * mitmuss als eigener Kasten, morgen klein darunter. Seit 4123 (Fassung 2)
 * sieht jeder den Tag so, wie er es auf SEINEM Gerät eingestellt hat —
 * Zeitleiste (Uhrzeit, Raum, was gerade dran ist), Bilderweg (große Bilder,
 * keine Uhrzeit, für Kinder, die noch nicht lesen) oder Woche (die ganze Woche
 * in Farbe). Die Wahl steht nur unter „Plan bearbeiten", nie über dem Plan.
 * Seit 4316 (Fassung 2 der Ansicht) hat der Bereich keine Tageszeile und
 * keine Knöpfe unter dem Plan: im Kopf stehen der Stift (die Seite, bei der
 * Karte „Stunden"). Seit 5113 (Aras, Fassung 2 von Blatt
 * `Stundenplan-Nur-ansehen-5113.html`) ist der Bereich nur zum Lesen: keine
 * Stunde, kein Feld der Woche, kein Wochentag unter dem Foto ist ein Knopf, und
 * „Heute frei", „Bild wechseln" und „Neu holen" stehen auf der Seite „Plan
 * bearbeiten". Ändern geht nur hinter dem Stift. Was hier bleibt: die Häkchen
 * bei „Was muss mit" (nur auf diesem Gerät), Plan-Namen, Woche A/B und „Ganze
 * Woche" zum Aufklappen.
 *
 * Eigene Datei statt im `KreisScreen`: der ist mit über 6000 Zeilen ohnehin die
 * grösste Datei der App, und dieser Bereich bringt mehrere Blätter mit.
 */
import { AreaSettingsButton } from "./GroupTasksArea";
import { useEffect, useMemo, useState } from "react";
import type { TFunction } from "@/i18n/lookup";
import { CalendarDays, Check, Link as LinkIcon, Pencil } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import ChoicePills from "@/app/components/ChoicePills";
import CollapsibleSection from "@/app/components/CollapsibleSection";
import Badge from "@/app/components/Badge";
import AddEntryButton from "@/app/components/AddEntryButton";
import { MissingAttachmentNotice } from "@/app/components/MissingMediaNotice";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import { WochenFarben, cellNumbers, fachFarbe, istDoppel, tagName } from "@/app/components/TimetableWeekGrid";
import {
  PACKED_EVENT,
  VIEW_EVENT,
  anchoredWeek,
  bringForDay,
  cellKey,
  chosenTimetableWeek,
  dayCells,
  freeOn,
  heutigerTag,
  lessonsForDay,
  liveLinks,
  planSlots,
  packedToday,
  setChosenTimetableWeek,
  setPacked,
  shortAddress,
  showTimetablePlan,
  shownTimetablePlan,
  sickOn,
  subjectOf,
  timetableView,
  wirksameQuelle,
  zeigtRaster,
  type TimetableDayCell,
  type TimetableFreeOn,
  type TimetableImage,
  type TimetableLesson,
  type TimetablePlan,
  type TimetableSlot,
  type TimetableSource,
  type TimetableView,
  type TimetableWeek,
} from "@/app/lib/group-timetable";
import ContentLink from "@/app/components/ContentLink";
import { BildTage } from "@/app/components/TimetableSourceSheets";
import type { TimetablePageCard, TimetablePageOpen } from "@/app/components/GroupTimetablePage";
import { getHolidayForDate } from "@/app/lib/school-schedule";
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

/** „08:10" → Minuten seit Mitternacht; Unlesbares → 0. */
function minuten(zeit: string): number {
  const [h, m] = zeit.split(":").map((x) => Number(x) || 0);
  return h * 60 + m;
}

/** Wie lang eine Raster-Zeile ist, in Minuten. */
function laenge(slot: { from: string; to: string }): number {
  return minuten(slot.to) - minuten(slot.from);
}

/** Die Zelle, in der eine Stunde an ihrem Tag steht. */
function cellOf(plan: TimetablePlan, l: TimetableLesson): TimetableDayCell | undefined {
  return dayCells(plan, l.weekday).find((c) => c.key === cellKey(l.slotId, l.part));
}

/** „08:00–13:15" für einen Tag; leer, wenn der Tag keine Stunden hat. */
function spanne(plan: TimetablePlan, lessons: TimetableLesson[]): string {
  if (lessons.length === 0) return "";
  const von = cellOf(plan, lessons[0])?.from;
  const bis = cellOf(plan, lessons[lessons.length - 1])?.to;
  return von && bis ? `${von}–${bis}` : "";
}

/** Wo eine Stunde gerade steht — nur heute, an einem Schultag. */
type Lage = "vorbei" | "jetzt" | "kommt";

function lageVon(slot: { from: string; to: string } | undefined, jetzt: number | null): Lage {
  if (!slot || jetzt === null) return "kommt";
  if (minuten(slot.to) <= jetzt) return "vorbei";
  if (minuten(slot.from) <= jetzt) return "jetzt";
  return "kommt";
}

/**
 * Die Zeilen eines Tages in ihrer Reihenfolge: die Stunden und die Pausen
 * ZWISCHEN ihnen (vor der ersten und nach der letzten Stunde ist keine Pause).
 */
type TagZeile = { art: "stunde"; lesson: TimetableLesson; cell: TimetableDayCell } | { art: "pause"; slot: TimetableSlot };

function tagesZeilen(plan: TimetablePlan, stunden: TimetableLesson[]): TagZeile[] {
  if (stunden.length === 0) return [];
  const weekday = stunden[0].weekday;
  // Die Zeilen des Tages in Reihenfolge: Zellen (4234: eine getrennte
  // Doppelstunde sind zwei) und Pausen.
  const cells = dayCells(plan, weekday);
  const reihe: ({ cell: TimetableDayCell } | { pause: TimetableSlot })[] = [];
  for (const s of planSlots(plan)) {
    if (s.isBreak) reihe.push({ pause: s });
    else for (const c of cells) if (c.slot.id === s.id) reihe.push({ cell: c });
  }
  const byKey = new Map(stunden.map((l) => [cellKey(l.slotId, l.part), l]));
  const idx = reihe.map((r, i) => ("cell" in r && byKey.has(r.cell.key) ? i : -1)).filter((i) => i >= 0);
  if (idx.length === 0) return [];
  const out: TagZeile[] = [];
  for (let i = idx[0]; i <= idx[idx.length - 1]; i++) {
    const r = reihe[i];
    if ("pause" in r) out.push({ art: "pause", slot: r.pause });
    else {
      const l = byKey.get(r.cell.key);
      if (l) out.push({ art: "stunde", lesson: l, cell: r.cell });
    }
  }
  return out;
}

/** Die Links des Fachs einer Stunde (4234) — unter der Stunde, nicht im Knopf. */
function FachLinks({ plan, lesson, indent = "ps-[5.5rem]" }: { plan: TimetablePlan; lesson: TimetableLesson; indent?: string }) {
  const fach = subjectOf(plan, lesson.subject);
  const links = fach?.links ?? [];
  if (links.length === 0) return null;
  return (
    <span className={`flex flex-wrap gap-x-3 gap-y-0.5 pb-1 ${indent}`}>
      {links.map((l) => (
        <ContentLink
          key={l.id}
          href={l.url}
          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          blockedClassName="inline-flex items-center gap-1 text-xs text-fg-muted"
        >
          <LinkIcon size={12} aria-hidden="true" /> {l.name}
        </ContentLink>
      ))}
    </span>
  );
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

/**
 * Zeitleiste (4123, Zeilen seit 5182): vorn die Nummer der Stunde, dann das
 * Bild des Fachs in seiner Farbe, daneben der Name und darunter in einer Zeile
 * Uhrzeit · Raum · Lehrer. Was gerade dran ist, liegt auf der Akzent-Fläche mit
 * „Jetzt"; Pausen sind eine dünne Zeile „Pause · 20 Min"; eine Doppelstunde
 * sagt es dazu.
 */
function Zeitleiste({ plan, stunden, jetzt }: {
  plan: TimetablePlan;
  stunden: TimetableLesson[];
  jetzt: number | null;
}) {
  const { t } = useTranslation();
  const slots = planSlots(plan);
  return (
    <ul className="mt-1.5 divide-y divide-line">
      {tagesZeilen(plan, stunden).map((z) => {
        if (z.art === "pause") {
          return (
            <li key={z.slot.id} className="flex items-center gap-2.5 py-1">
              <span className="shrink-0 w-7" aria-hidden="true" />
              <span className="shrink-0 w-9" aria-hidden="true" />
              <span className="text-[11px] text-fg-muted">{t("kreis.timetableBreakMinutes", { n: laenge(z.slot) })}</span>
            </li>
          );
        }
        const { lesson: l, cell } = z;
        const lage = lageVon(cell, jetzt);
        const fach = subjectOf(plan, l.subject);
        const bild = fachFarbe(fach?.color, "soft");
        const nr = cellNumbers(cell, slots);
        const zeit = `${cell.from}–${cell.to}`;
        const aus = l.status === "cancelled";
        const ort = [l.substituteRoom || l.room, l.substituteTeacher || l.teacher].filter(Boolean).join(" · ");
        return (
          <li key={l.id}>
            <div className={`flex items-center gap-2.5 py-1.5 min-h-[44px] rounded-lg px-1 -mx-1 ${lage === "jetzt" ? "bg-accent-soft" : ""}`}>
              <span
                className={`w-7 shrink-0 self-center text-center font-bold tabular-nums ${nr && nr.to > nr.from ? "text-xs leading-tight" : "text-base"} ${lage === "jetzt" ? "text-accent" : "text-fg-muted"}`}
                aria-hidden="true"
              >
                {nr ? (nr.to > nr.from ? `${nr.from}–${nr.to}` : nr.from) : null}
              </span>
              <span
                className={`w-9 h-9 rounded-full flex items-center justify-center text-lg shrink-0 self-center ${bild.className} ${lage === "vorbei" ? "opacity-60" : ""}`}
                style={bild.style}
                aria-hidden="true"
              >
                {fach?.symbol ?? "📘"}
              </span>
              <span className="min-w-0 flex-1">
                {nr && (
                  <span className="sr-only">
                    {nr.to > nr.from
                      ? t("kreis.timetableSlotRange", { from: nr.from, to: nr.to })
                      : t("kreis.timetableSlotNumber", { nr: nr.from })}
                  </span>
                )}
                <span className={`block text-sm font-medium ${aus ? "text-fg-muted line-through" : lage === "vorbei" ? "text-fg-muted" : "text-fg"}`}>
                  {l.subject}
                  {istDoppel(cell.slot) && !cell.half && <span className="text-[11px] font-normal text-fg-muted"> · {t("kreis.timetableDouble")}</span>}
                  <StatusMarke lesson={l} />
                </span>
                <span className="block text-xs text-fg-muted tabular-nums">
                  {zeit}
                  {ort && ` · ${ort}`}
                </span>
                {l.statusNote && <span className="block text-[11px] text-fg-muted">{l.statusNote}</span>}
              </span>
              {lage === "jetzt" && <span className="shrink-0 self-center"><JetztMarke /></span>}
            </div>
            <FachLinks plan={plan} lesson={l} />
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
function Bilderweg({ plan, stunden, jetzt }: {
  plan: TimetablePlan;
  stunden: TimetableLesson[];
  jetzt: number | null;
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
        const { lesson: l, cell } = z;
        const lage = lageVon(cell, jetzt);
        const fach = subjectOf(plan, l.subject);
        const kreis = fachFarbe(fach?.color, "soft");
        return (
          <li key={l.id}>
            <div className={`flex items-center gap-3 py-1 min-h-[44px] rounded-lg ${lage === "vorbei" ? "opacity-60" : ""}`}>
              <span
                className={`w-14 h-14 rounded-full flex items-center justify-center text-3xl shrink-0 ${kreis.className} ${lage === "jetzt" ? "ring-2 ring-accent" : ""}`}
                style={kreis.style}
                aria-hidden="true"
              >
                {fach?.symbol ?? "📘"}
              </span>
              <span className={`flex-1 min-w-0 text-base font-semibold ${l.status === "cancelled" ? "text-fg-muted line-through" : "text-fg"}`}>
                {l.subject}
                <StatusMarke lesson={l} />
              </span>
              {lage === "jetzt" && <JetztMarke />}
            </div>
            <FachLinks plan={plan} lesson={l} indent="ps-[4.25rem]" />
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

/** Wie eine Quelle heißt — für den Hinweis, wenn die gewählte leer ist. */
function quellenName(t: TFunction, q: TimetableSource): string {
  return t(q === "space" ? "kreis.timetableSourceSpaceTitle" : q === "image" ? "kreis.timetableSourceImageTitle" : "kreis.timetableSourceOwnTitle");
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

/** Der Tag `n` Tage nach `iso`. */
function tagPlus(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const x = new Date(y, m - 1, d + n, 12);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

/** Der Name eines freien Tages: der eigene Name, ein Feiertag in der Sprache des Lesers. */
function freiName(t: TFunction, f: TimetableFreeOn): string {
  return "own" in f ? f.own.name : t(`kreis.holiday${f.publicHoliday.key}`);
}

export default function GroupTimetableSection({ groupId, groupName, plans, canEdit: mayAdd, mayChange, onHide, onOpenPage }: {
  groupId: string;
  groupName: string;
  plans: TimetablePlan[];
  /** Wer nichts anlegen darf (Kind-Modus ohne Freigabe), sieht den Plan trotzdem. */
  canEdit: boolean;
  /** 5017: may I change this plan („Wer darf ändern")? — on top of `canEdit`. */
  mayChange: (plan: TimetablePlan) => boolean;
  onHide: () => void;
  /** Die Seite „Plan bearbeiten" / „Stundenplan anlegen" öffnen (4234) — sie steht an Stelle des Gruppen-Fensters. */
  onOpenPage: (open: TimetablePageOpen) => void;
}) {
  const { t } = useTranslation();
  const [planKey, setPlanKeyState] = useState<string | null>(() => shownTimetablePlan(groupId));
  const setPlanKey = (id: string | null) => {
    setPlanKeyState(id);
    showTimetablePlan(groupId, id);
  };
  // Die gezeigte Wechselwoche je Plan. Ohne Anker gemerkt auf diesem Gerät,
  // damit sie nicht bei jedem Öffnen auf A zurückspringt; mit Anker (4123)
  // rechnet der Plan sie selbst aus, und ein Umschalten von Hand gilt nur,
  // bis der Bereich zugeht. Der Zustand hier sorgt fürs Neuzeichnen und trägt
  // die Wahl auch, wenn das Ablegen nicht ging.
  const [wochen, setWochen] = useState<Record<string, TimetableWeek>>({});
  const [wocheOffen, setWocheOffen] = useState(false);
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

  const { index: heute, wochenende } = useMemo(() => heuteIndex(tag), [tag]);
  const plan = plans.find((p) => p.id === planKey) ?? plans[0] ?? null;
  // 5017: who may not change the shown plan sees it, with the pencil for
  // the view — no „Heute frei", no lesson to change.
  const canEdit = !!plan && mayAdd && mayChange(plan);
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
  // 4234: ein freier Tag (eigene Ferien, Feiertag des Landes) zeigt keine
  // Stunden und kein „Was muss mit"; krank genauso — beides reist mit dem Plan.
  const morgenDatum = tagPlus(schultag, heute >= 4 ? 3 : 1);
  const freiHeute = plan ? freeOn(plan, schultag) : null;
  const freiMorgen = plan ? freeOn(plan, morgenDatum) : null;
  const krank = !!plan && !wochenende && sickOn(plan, tag);
  const ohneStunden = !!freiHeute || krank;
  const heutigeStunden = plan && !ohneStunden ? lessonsForDay(plan, heute, woche) : [];
  const morgenStunden = plan && !freiMorgen ? lessonsForDay(plan, morgenIdx, woche) : [];
  const heutigesMit = plan && !ohneStunden ? bringForDay(plan, heute, woche) : [];
  const morgenMit = plan && !freiMorgen ? bringForDay(plan, morgenIdx, woche) : [];
  const planLinks = plan ? liveLinks(plan) : [];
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

  const morgenLabel = wochenende || morgenIdx === 0 ? tagName(t, morgenIdx) : t("kreis.timetableTomorrow");
  // The page opens on „Stunden“ wherever that card exists (the pencil, 4316).
  const stundenKarte = canEdit && !!plan && zeigtTabelle && wirksam !== "space";
  const stiftKarte: TimetablePageCard = !canEdit ? "view" : stundenKarte ? "hours" : "plan";
  const seite = (card: TimetablePageCard | null, extra?: Partial<TimetablePageOpen>) => {
    if (plan) showTimetablePlan(groupId, plan.id);
    onOpenPage({ groupId, planId: plan?.id ?? null, card, ...extra });
  };
  // A school day without lessons still says so — the day's title line is gone.
  const tagOhneStunden = !!plan && zeigtTabelle && !ohneStunden && heutigeStunden.length === 0 && ansicht !== "week";

  return (
    <div className="border-t border-line px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <CalendarDays size={13} aria-hidden="true" /> {t("kreis.areaTimetable")}
          </h4>
          <AreaNewsMark />
        </span>
        <span className="flex items-center shrink-0">
          {/* Für jeden da, auch ohne Änder-Recht: die Ansicht stellt jeder bei
              sich ein (Mias Tablet zeigt den Bilderweg). */}
          {plan && (
            <button
              type="button"
              onClick={() => seite(stiftKarte)}
              aria-label={t("kreis.timetablePlanEditAria", { name: plan.name })}
              className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Pencil size={14} aria-hidden="true" />
            </button>
          )}
          <AreaSettingsButton area={t("kreis.areaTimetable")} groupName={groupName} onOpen={onHide} />
        </span>
      </div>

      {!plan ? (
        <>
          <p className="text-xs text-fg-muted">{t("kreis.timetableEmpty")}</p>
          {mayAdd && (
            <button
              type="button"
              onClick={() => onOpenPage({ groupId, planId: null, card: "plan" })}
              className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Pencil size={14} aria-hidden="true" /> {t("kreis.timetableAddPlan")}
            </button>
          )}
        </>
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
          {/* 4316: no „In Zustellung" line here — it stays at every other circle object. */}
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

          {planLeer ? (
            // 4316: an empty plan is one sentence and one button.
            <>
              <p className="text-sm text-fg-muted">{t("kreis.timetableEmptyPlanFor", { name: plan.name })}</p>
              {canEdit && plan.source === "own" && (
                <AddEntryButton onClick={() => seite("hours")} label={t("kreis.timetableAddLesson")} />
              )}
            </>
          ) : (
            <>
              {ferien && (
                <p className="text-xs text-fg">{t("kreis.timetableHoliday", { title: ferien.title })}</p>
              )}
              {!ferien && freiHeute && (
                <p className="text-xs text-fg">
                  {wochenende ? `${tagName(t, heute)} · ${freiName(t, freiHeute)}` : t("kreis.timetableHoliday", { title: freiName(t, freiHeute) })}
                </p>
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

              {wochenende && <p className="text-[11px] text-fg-muted">{t("kreis.timetableWeekendShows", { day: tagName(t, heute) })}</p>}

              <div>
                {krank && (
                  <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                    <p className="text-sm font-medium text-fg">{t("kreis.timetableFreeLine", { name: plan.name })}</p>
                    <p className="text-xs text-fg-muted">{t("kreis.timetableSickAll")}</p>
                  </div>
                )}
                {tagOhneStunden && (
                  <p className="text-xs text-fg-muted">
                    {wochenende ? `${tagName(t, heute)} · ${freiText}` : t("kreis.timetableHoliday", { title: freiText })}
                  </p>
                )}
                {zeigtTabelle && ansicht === "timeline" && heutigeStunden.length > 0 && (
                  <Zeitleiste plan={plan} stunden={heutigeStunden} jetzt={jetzt} />
                )}
                {zeigtTabelle && ansicht === "pictures" && heutigeStunden.length > 0 && (
                  <Bilderweg plan={plan} stunden={heutigeStunden} jetzt={jetzt} />
                )}
                {zeigtTabelle && ansicht === "week" && (
                  <WochenFarben plan={plan} woche={woche} heute={wochenende ? -1 : heute} />
                )}
              </div>
            </>
          )}

          {/* Die Links am Plan (4234) — unter dem Tag; geöffnet über den Weg nach draußen (ContentLink). */}
          {planLinks.length > 0 && (
            <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">{t("kreis.timetableLinks")}</p>
              <ul className="mt-1 space-y-1">
                {planLinks.map((l) => (
                  <li key={l.id} className="min-h-[44px] flex items-center">
                    <ContentLink
                      href={l.url}
                      className="flex items-start gap-2 text-sm text-fg hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                      blockedClassName="flex items-start gap-2 text-sm text-fg-muted"
                    >
                      <LinkIcon size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
                      <span className="min-w-0">
                        <span className="block">{l.name}</span>
                        <span className="block text-[11px] text-fg-muted break-all">{shortAddress(l.url)}</span>
                      </span>
                    </ContentLink>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Der Bild-Plan IST das Foto — darunter nur, wonach abends gefragt
              wird: wann Schluss ist und was mitmuss. */}
          {!zeigtTabelle && plan.image && (
            <div className="space-y-2">
              <PlanBild image={plan.image} groupId={plan.groupId} />
              <BildTage plan={plan} heute={heute} />
            </div>
          )}

          {/* 4316: an empty plan shows no day, no „Morgen", no week. */}
          {!planLeer && (
            <>
              {/* Was heute mitmuss — dieselbe Stelle für Kind und Erwachsene; Kind-
                  Konten sind in einer Gruppe normale Mitglieder (11.10/11.11). */}
              <PackListe planId={plan.id} posten={heutigesMit} bilder={postenBilder} />

              <p className="text-xs text-fg-muted">
                <span className="font-semibold text-fg">{morgenLabel}</span>
                {" · "}
                {freiMorgen
                  ? freiName(t, freiMorgen)
                  : morgenStunden.length > 0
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
                        den Lehrkräften, hier wird er gelesen, nicht geändert. 4316:
                        dasselbe Farbraster wie die Ansicht „Woche". */}
                    <WochenFarben plan={plan} woche={woche} heute={wochenende ? -1 : heute} />
                  </div>
                </CollapsibleSection>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
