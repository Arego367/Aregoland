/**
 * Stundenplan je Gruppe (11.31) — ein Plan je Kind, geteilt mit der Gruppe.
 *
 * Der Bereich ist für **Eltern** gedacht, nicht für Lehrkräfte: der Haus-
 * Stundenplan (6.40–6.45) gehört den Lehrkräften und wird von hier aus nie
 * angefasst. Hier legt eine Familie den Plan ihres Kindes ab, damit ihn alle in
 * der Gruppe sehen — auch Oma, die Tagesmutter oder ein drittes Elternteil, die
 * bei den Schul-Apps keinen Zugang bekommen.
 *
 * Reist NUR P2P an die Gruppen-Mitglieder (wie Pinnwand/Wer-bringt-was/
 * Abstimmung), liegt lokal, nie am Server (**S2**) — kein Index, keine Kopie.
 *
 * **Zwei Ebenen, ein Paket.** Ein Plan trägt sein ZEITRASTER (wann die Stunden
 * liegen) und seine EINTRÄGE (was in welcher Stunde ist). Das Zeitraster ist
 * Aras' Punkt: „bei Uns erste Stunde beginnt um 08:10 bei anderen wiederum
 * 08:00 das bleibt aber ganzes jahr durchgehend" — es wird einmal gesetzt und
 * dann nie wieder angefasst, während die Einträge daran hängen.
 *
 * **Merge:** EIN Paket trägt den ganzen Plan; der Empfänger merged PRO FELD,
 * PRO RASTER-ZEILE und PRO EINTRAG per LWW (jedes Stück hat sein eigenes
 * `updatedAt`). So überleben zwei gleichzeitige Änderungen an VERSCHIEDENEN
 * Stunden beide; bei derselben Stunde gewinnt die neuere. Nichts wird hart
 * gelöscht, sondern `removed`-markiert (LWW) — sonst holte ein Nachzügler aus
 * der Outbox eine gestrichene Stunde zurück.
 *
 * Card 11 (4003a): the record `aregoland_group_timetable` (its cap of 60 with
 * the removal marks first, 2950c), the readers, every own writer (name,
 * settings, grid, lesson, picture, weekday, the copy from a house, a lesson and
 * a plan removed), the merge per field / row / lesson / weekday with the
 * creator's removal right, the receipt's questions, the record half of a
 * group's clean-up, move and of a plan's local drop, and this device's packed
 * ticks and chosen weeks run in the core (`core/src/cards/circle/group_timetable.rs`,
 * cards module); the functions here are adapters. What stays here, and why:
 * the events (fired when they fired before — the ticks' event on every write of
 * the ticks); the ids (`crypto.getRandomValues`: the plan's and the default
 * grid's before the core runs, a new lesson's when the core asks for one, so
 * they are drawn in the same order and only where the code drew them); the
 * device's day (`heutigerTag()`, local time — a platform builtin); the pure view
 * helpers over a plan the screen already holds (`wirksameQuelle`, `planSlots`,
 * `lessonsForDay`, `bringForDay`, … — no record is read, as the polls' tallies
 * stayed); the value builders with their ids (`defaultTimetableSlots`,
 * `neueRasterZeile`); the distributor's pot with its stamp (`timetableStamp`);
 * the announce with its mirror and send event; the pending queues per line (the
 * receipt queue layer); who is a member of the group (group store + account
 * proof). Nothing here calls the core while modules load.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { PALETTE_TONES, type PaletteTone } from "@/app/lib/palette-color";
import type { EventColor } from "@/app/lib/event-colors";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { publicHolidays, type PublicHoliday } from "@/app/lib/german-holidays";
import { schoolBreaks, type SchoolBreak } from "@/app/data/german-school-holidays";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

/** Woher der Plan kommt. Ein Plan, drei Quellen — umschaltbar, nichts geht weg. */
export type TimetableSource = "own" | "image" | "space";

/**
 * Woher eine einzelne Raster-Zeile bzw. eine Stunde stammt. Fehlend = selbst
 * eingetragen.
 *
 * **Das ist der Kern von Aras' „ersetzbar".** Eigene und aus einem Haus
 * übernommene Stücke liegen NEBENEINANDER in denselben Listen, nur verschieden
 * markiert — die Leser zeigen jeweils die der aktiven Quelle. Wer vom eigenen
 * Plan auf das Haus umschaltet und wieder zurück, findet seine Einträge
 * unverändert vor; kein Zweig überschreibt den anderen. Ein einziger Topf pro
 * Quelle wäre dreimal dieselbe Merge-Logik gewesen.
 */
export type TimetableOrigin = "own" | "space";

/** Was das Haus über eine Stunde sagt (6.40) — reist beim Übernehmen mit. */
export type TimetableLessonStatus = "cancelled" | "substitution";

/** Was eine Zeile der Zeiten-Kette ist (4234). */
export type TimetableSlotKind = "lesson" | "double" | "break";

/** Ein Link am Plan oder an einem Fach (4234) — geöffnet über den Weg nach draußen. */
export interface TimetableLink {
  id: string;
  name: string;
  url: string;
  /** Nur am Plan: Links eines Fachs reisen mit dem Fach. */
  updatedAt?: string;
  removed?: boolean;
}

/**
 * Ein eigener Eintrag in „Ferien und Termine" (4234, 5184): Ferien (von–bis,
 * `holidays`), ein schulfreier Termin (`holiday`, die Art von vor 5184) oder
 * ein Termin mit Schule (`event`, 5184 — nur angezeigt, der Tag behält seine
 * Stunden). Ein Gerät von vor 5184 kennt `event` nicht und verwirft es im
 * Kern, zeigt es also nie als freien Tag.
 */
export interface TimetableFreeDay {
  id: string;
  kind: "holidays" | "holiday" | "event";
  name: string;
  /** `YYYY-MM-DD` */
  from: string;
  to: string;
  updatedAt: string;
  removed?: boolean;
}

/** Wechselwoche. Ein Plan ohne Wechselwochen kennt nur „A". */
export type TimetableWeek = "A" | "B";

/**
 * Eine Zeile des Zeitrasters — wann eine Stunde (oder Pause) liegt.
 *
 * Die Zeiten hängen am RASTER, nicht am einzelnen Eintrag. Genau das ist der
 * Unterschied zum Haus-Stundenplan (`timetable.ts`), wo jeder Eintrag seine
 * eigene Zeit trägt: dort tippt eine Lehrkraft ohnehin jede Stunde einzeln,
 * hier soll ein Elternteil die Zeiten EINMAL im Jahr setzen.
 */
export interface TimetableSlot {
  id: string;
  /** „1. Stunde", „Große Pause" — frei benannt. */
  label: string;
  /** „08:10" */
  from: string;
  /** „08:55" */
  to: string;
  /** Pausen stehen im Raster, nehmen aber keine Fächer auf. */
  isBreak?: boolean;
  /**
   * Was die Zeile in der Kette ist (4234): Unterricht, Doppelstunde (doppelt
   * so lang, zählt als zwei) oder Pause. Fehlt bei Zeilen von vorher — dann
   * liest {@link chainOf} es aus `from`/`to`. `from`/`to` stehen trotzdem
   * immer da: ein Gerät von vorher liest nur sie.
   */
  kind?: TimetableSlotKind;
  /** Eigene Minuten — die einer Pause; eine alte Zeile, die in keine Kette passt, behält so ihre Länge. */
  minutes?: number;
  /** Doppelstunde: an diesen Wochentagen (0 = Montag) zwei einzelne Stunden (4234). */
  splitDays?: number[];
  /** Fehlend = selbst gesetzt; `space` = aus einem Haus übernommen. */
  src?: TimetableOrigin;
  updatedAt: string;
  removed?: boolean;
}

/** Was in einer Stunde ist. */
export interface TimetableLesson {
  id: string;
  /** 0 = Montag … 4 = Freitag. */
  weekday: number;
  /** Zeigt auf `TimetableSlot.id`. */
  slotId: string;
  /** Nur bei Wechselwochen gesetzt; sonst gilt der Eintrag in beiden Wochen. */
  week?: TimetableWeek;
  /** 2 = die zweite Hälfte einer an diesem Tag getrennten Doppelstunde (4234). */
  part?: 2;
  subject: string;
  room?: string;
  teacher?: string;
  /**
   * Was an diesem Tag mitmuss (Schwimmzeug, Sportsachen). Hängt an der STUNDE,
   * nicht am Tag: wer Schwimmen hat, braucht das Schwimmzeug — fällt die Stunde
   * weg, fällt der Posten mit weg.
   */
  bring?: string[];
  /** Fehlend = selbst eingetragen; `space` = aus einem Haus übernommen. */
  src?: TimetableOrigin;
  /**
   * Ausfall/Vertretung — kommt aus dem Haus mit und wird hier nie gesetzt.
   * Genau dafür ist die Haus-Quelle da: die Schule weiss es zuerst.
   */
  status?: TimetableLessonStatus;
  substituteTeacher?: string;
  substituteRoom?: string;
  statusNote?: string;
  updatedAt: string;
  removed?: boolean;
}

/**
 * Ein Wochentag am BILD-Plan.
 *
 * Ein Foto hat kein Raster — die App kann aus ihm nichts herauslesen, und ein
 * geratener Plan wäre schlimmer als keiner (**A17**). Der Mensch trägt darum
 * nur das ein, wonach abends wirklich gefragt wird: wann Schluss ist und was
 * mitmuss. Beides ist zugleich das, was der Sprachausgabe sonst fehlte — ein
 * Foto ist für sie stumm (**R5**).
 */
export interface TimetableDay {
  /** 0 = Montag … 4 = Freitag. */
  weekday: number;
  /** „13:15" — wann das Kind Schluss hat. Leer = nicht eingetragen. */
  endTime?: string;
  bring?: string[];
  updatedAt: string;
}

/** Das Foto des Plans (Blob liegt getrennt, 11.20). */
export interface TimetableImage {
  attachmentId: string;
  mime: string;
  /**
   * Wie das Bild heisst („Stundenplan 4b, Halbjahr 2"). Pflicht, nicht Beiwerk:
   * für die Sprachausgabe IST der Name das Bild (**R5**).
   */
  name: string;
}

/** Aus welchem Haus zuletzt übernommen wurde. */
export interface TimetableSpaceLink {
  spaceId: string;
  /** Name zum Zeitpunkt des Holens — der Plan soll auch sagen können, woher er
   *  kommt, wenn das Haus auf diesem Gerät gar nicht (mehr) liegt. */
  spaceName: string;
  /** Reisen Lehrkraft und Raum mit? Standard aus (**R6**). */
  withDetails: boolean;
  updatedAt: string;
}

/**
 * Ein Fach (4123) — ein eigenes Ding am Plan: Name, Symbol (ein Emoji aus der
 * Symbol-Auswahl, 0.1.47), Farbe (ein Ton der Farb-Auswahl, 0.1.42) und was
 * JEDES MAL mitmuss, wenn das Fach dran ist. Die Stunden zeigen über ihren
 * Fach-NAMEN darauf; so lesen auch Geräte von vor 4123 den Plan weiter.
 */
export interface TimetableSubject {
  id: string;
  name: string;
  symbol?: string;
  /** A palette tone or (4316) a free colour `#RRGGBB` from the colour row of 0.1.42. */
  color?: EventColor;
  bring?: string[];
  /** Links des Fachs (4234) — stehen bei jeder Stunde mit diesem Fach. */
  links?: TimetableLink[];
  /**
   * Photos of the subject (5265: the school book, the workbook) — shown when
   * a lesson of it is tapped. References only, the blob travels apart (11.20);
   * at most {@link SUBJECT_PHOTOS_MAX}.
   */
  photos?: TimetableSubjectPhoto[];
  updatedAt: string;
  removed?: boolean;
}

/** A photo at a subject (5265) — like the plan's picture, a reference only. */
export interface TimetableSubjectPhoto {
  attachmentId: string;
  mime: string;
}

/** Photos per subject (5265) — the core's `SUBJECT_PHOTOS_MAX`. */
export const SUBJECT_PHOTOS_MAX = 6;

/**
 * Welche Woche die Woche des Anlegens war (4123): `monday` ist ihr Montag
 * (`YYYY-MM-DD`), `week` ihre Wechselwoche. Von da an wechselt der Plan jeden
 * Montag von selbst.
 */
export interface TimetableWeekAnchor {
  monday: string;
  week: TimetableWeek;
}

/** Ein Plan — je Kind einer, mehrere je Gruppe. */
export interface TimetablePlan {
  id: string;
  groupId: string;
  /** Wessen Plan das ist (das Kind). */
  name: string;
  /** LWW-Stempel für den Namen. */
  nameUpdatedAt: string;
  /** Woher der Plan kommt. */
  source: TimetableSource;
  /** Hat der Plan Wechselwochen A/B? */
  alternating: boolean;
  /** Ab wann welche Woche gilt (4123) — reist mit den Plan-Einstellungen. */
  weekAnchor?: TimetableWeekAnchor;
  /** LWW-Stempel für Quelle + Wechselwochen (die Plan-Einstellungen). */
  settingsUpdatedAt: string;
  slots: TimetableSlot[];
  lessons: TimetableLesson[];
  /** Die Fächer (4123); fehlt bei Plänen von vorher — dann aus den Stunden abgeleitet. */
  subjects?: TimetableSubject[];
  /** Das Foto — nur bei Quelle `image` sichtbar, bleibt aber sonst liegen. */
  image?: TimetableImage;
  /**
   * LWW-Stempel fürs Bild. Liegt am PLAN, nicht am Bild: ein weggenommenes Bild
   * ist `undefined` und könnte keinen Stempel mehr tragen — der Empfänger
   * bekäme das alte zurückgespült, sobald ein Nachzügler aus einer Outbox
   * eintrifft. Ein Feld, das genau dann noch da ist, wenn das andere fehlt.
   */
  imageUpdatedAt?: string;
  /** Schluss-Zeit und „was muss mit" je Wochentag — gehört zum Bild-Plan. */
  days?: TimetableDay[];
  /** Woher zuletzt übernommen wurde — nur bei Quelle `space` sichtbar. */
  spaceLink?: TimetableSpaceLink;
  /** Kopf der Zeiten-Kette (4234): Beginn der ersten Stunde, Länge einer Stunde — ein Stempel. */
  chainStart?: string;
  lessonMinutes?: number;
  chainUpdatedAt?: string;
  /** Wessen Feiertage (4234) und Schulferien (5185) der Plan kennt (Bundesland, „" = keine) — ein Stempel. */
  holidayState?: string;
  holidayStateUpdatedAt?: string;
  /** Eigene freie Tage (4234). */
  freeDays?: TimetableFreeDay[];
  /** Feiertage, an denen doch Schule ist (`school: true`), je Datum (4234). */
  schoolDays?: { date: string; school: boolean; updatedAt: string }[];
  /** Schulferien des Bundeslands, die doch Schule sind (`school: true`), je Spanne nach ihrem ersten Tag (5185). */
  schoolBreaks?: { from: string; school: boolean; updatedAt: string }[];
  /** Krank gemeldete Tage je Datum (4234) — reisen an alle in der Gruppe. */
  sickDays?: { date: string; sick: boolean; updatedAt: string }[];
  /** Links am Plan (4234). */
  links?: TimetableLink[];
  /**
   * Who may change the plan (5017): only its creator (also when missing —
   * every plan from before 5017), the creator and `editors`, or everybody in
   * the group. Only the creator sets it; a change from anybody else is not
   * taken on any device.
   */
  editMode?: TimetableEditMode;
  /** The members (device ids in this group) with „chosen" (5017). */
  editors?: string[];
  /** LWW stamp of `editMode` + `editors` (5017). */
  editUpdatedAt?: string;
  createdBy: string;
  createdAt: string;
  deleted?: boolean;
  deletedAt?: string;
}

/** „Nur ich" · „Ausgewählte" · „Alle" (5017). */
export type TimetableEditMode = "creator" | "chosen" | "all";

/** The plan's „who may change" as the screen reads it (5017): missing = only the creator. */
export function timetableEditMode(plan: Pick<TimetablePlan, "editMode">): TimetableEditMode {
  return plan.editMode === "chosen" || plan.editMode === "all" ? plan.editMode : "creator";
}

/**
 * May I change this plan (5017)? `isMine(deviceId)`: one of my device ids in
 * the group (this device or my others). The creator always; „all" everybody;
 * „chosen" the creator and the ticked members. The receiving devices check
 * the same in the core's merge.
 */
export function mayChangeTimetable(plan: TimetablePlan, isMine: (deviceId: string) => boolean): boolean {
  if (isMine(plan.createdBy)) return true;
  const mode = timetableEditMode(plan);
  if (mode === "all") return true;
  return mode === "chosen" && (plan.editors ?? []).some(isMine);
}

/** The device ids that may change the plan besides „all" (5017): the creator first, then the ticked members. */
export function timetableEditorIds(plan: TimetablePlan): string[] {
  const extra = timetableEditMode(plan) === "chosen" ? (plan.editors ?? []).filter((id) => id !== plan.createdBy) : [];
  return [plan.createdBy, ...extra];
}

/**
 * The cap (60, removal marks trimmed first, an own plan above it refused) and
 * the tombstone age (2950c) are the core's (`group_timetable.rs`).
 */
const PLAN_KEY = localKey("aregoland_group_timetable", { travels: "pot", pot: "timetable_plan" });
void PLAN_KEY;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const TIMETABLE_PENDING_PREFIX = "aregoland_group_timetable_pending_";
const PENDING_PREFIX = TIMETABLE_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für Stundenplan-Stände an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
/** Topf am Daten-Verteiler — der Weg auf meine EIGENEN Geraete (1655). */
const POT_TIMETABLE = definePot<TimetablePlan>("timetable_plan");

export const TIMETABLE_EVENT = "aregoland-group-timetable-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(TIMETABLE_EVENT)); } catch { /* noop */ }
}

function readAll(): TimetablePlan[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return JSON.parse(circleRead<string>("groupTimetable", { q: "list" })) as TimetablePlan[];
}

function rid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function now(): string {
  return new Date().toISOString();
}

// ── Zeitraster ───────────────────────────────────────────────────────────────

/**
 * Der Vorschlag, mit dem ein neuer Plan aufmacht: sechs Stunden à 45 Minuten mit
 * zwei Pausen, beginnend um 08:00.
 *
 * Er ist ein VORSCHLAG, keine Vorgabe — jede Zeile ist änderbar, und genau
 * dafür ist das Raster ein eigenes Ding. Wer um 08:10 anfängt, verschiebt es
 * einmal und ist für das Schuljahr fertig.
 *
 * Die Zeilen tragen KEINEN Namen (2950f): ein leerer `label` heißt „Standard-
 * Name", und den setzt die Ansicht in der Sprache des LESERS ein („3. Stunde",
 * „Pause"). Bis dahin stand ein deutscher Name im Plan und reiste so an alle.
 */
export function defaultTimetableSlots(): TimetableSlot[] {
  const stamp = now();
  const roh: [string, string, boolean?][] = [
    ["08:00", "08:45"],
    ["08:45", "09:30"],
    ["09:30", "09:50", true],
    ["09:50", "10:35"],
    ["10:35", "11:20"],
    ["11:20", "11:40", true],
    ["11:40", "12:25"],
    ["12:30", "13:15"],
  ];
  return roh.map(([from, to, isBreak]) => ({
    id: rid("slot"),
    label: "",
    from,
    to,
    isBreak: isBreak || undefined,
    updatedAt: stamp,
  }));
}

/**
 * Eine frische Raster-Zeile für die Zeitraster-Maske.
 *
 * Sie schliesst an die vorherige an (`nach`), damit „Zeile dazu" nicht bei
 * 00:00 landet und der Mensch beide Zeiten von Hand setzen muss. Ohne Vorgänger
 * beginnt sie um 08:00 — derselbe Anfang wie im Standard-Raster.
 */
export function neueRasterZeile(nach?: string): TimetableSlot {
  const beginn = nach ?? "08:00";
  const [h, m] = beginn.split(":").map((x) => Number(x) || 0);
  const endeMin = Math.min(h * 60 + m + 45, 23 * 60 + 59);
  const ende = `${String(Math.floor(endeMin / 60)).padStart(2, "0")}:${String(endeMin % 60).padStart(2, "0")}`;
  // Ohne Namen (2950f): die Ansicht setzt den Standard-Namen in der Sprache des Lesers ein.
  return { id: rid("slot"), label: "", from: beginn, to: ende, updatedAt: now() };
}

/** Hat eine Quelle an diesem Plan überhaupt etwas liegen? */
export function quelleHatInhalt(plan: TimetablePlan, quelle: TimetableSource): boolean {
  if (quelle === "image") return !!plan.image;
  const h: TimetableOrigin = quelle === "space" ? "space" : "own";
  return plan.lessons.some((l) => !l.removed && (l.src ?? "own") === h);
}

/**
 * Was WIRKLICH gezeigt wird.
 *
 * Die gewählte Quelle kann leer sein — wer auf „aus dem Haus" umstellt, dessen
 * Schule aber kein Haus hat, bekommt von dort nichts. Statt einer leeren Seite
 * zeigt der Plan dann weiter, was er hat, und die Ansicht sagt es dazu. Genau
 * diesen Fall hat Aras an den Entwürfen geprüft (Jonas: Haus gewählt, es kam
 * nichts, sein Bild stand weiter) — das ist sein „ersetzbar": das Umschalten
 * darf nie etwas wegnehmen, auch nicht die Sicht darauf.
 *
 * Die Rangfolge ist fest (selbst → Bild → Haus), damit zweimal dieselbe Lage
 * nie zwei verschiedene Antworten gibt.
 */
export function wirksameQuelle(plan: TimetablePlan): TimetableSource {
  if (quelleHatInhalt(plan, plan.source)) return plan.source;
  for (const q of ["own", "image", "space"] as TimetableSource[]) {
    if (q !== plan.source && quelleHatInhalt(plan, q)) return q;
  }
  return plan.source;
}

/** Welche Herkunft die wirksame Quelle liest. Ein Bild-Plan behält sein eigenes Raster. */
function aktiveHerkunft(plan: TimetablePlan): TimetableOrigin {
  return wirksameQuelle(plan) === "space" ? "space" : "own";
}

function vonHerkunft(x: { src?: TimetableOrigin }, h: TimetableOrigin): boolean {
  return (x.src ?? "own") === h;
}

/**
 * Zeigt dieser Plan eine Stunden-Tabelle — oder das Foto?
 *
 * Ein Bild-Plan hat keine Stunden: aus einem Foto liest die App nichts heraus,
 * und ein geratener Plan wäre schlimmer als keiner (**A17**).
 */
export function zeigtRaster(plan: TimetablePlan): boolean {
  return wirksameQuelle(plan) !== "image";
}

/** Die sichtbaren Raster-Zeilen der AKTIVEN Quelle, nach Beginn sortiert. */
export function planSlots(plan: TimetablePlan): TimetableSlot[] {
  const h = aktiveHerkunft(plan);
  return plan.slots
    .filter((s) => !s.removed && vonHerkunft(s, h))
    .sort((a, b) => a.from.localeCompare(b.from));
}

/**
 * Die SELBST gesetzten Raster-Zeilen — was die Zeitraster-Maske bearbeitet.
 *
 * Getrennt von {@link planSlots}, weil die beiden bei Haus-Quelle
 * auseinanderlaufen: angezeigt wird dann das Raster des Hauses, bearbeitet
 * wird immer nur das eigene. Ohne diese Trennung würde ein Speichern der Maske
 * das übernommene Raster wegmarkieren — und beim Zurückschalten stünde der
 * Mensch vor einem leeren Plan.
 */
export function eigeneSlots(plan: TimetablePlan): TimetableSlot[] {
  return plan.slots
    .filter((s) => !s.removed && vonHerkunft(s, "own"))
    .sort((a, b) => a.from.localeCompare(b.from));
}

/** Die sichtbaren Stunden eines Tages in der gewählten Wechselwoche. */
export function lessonsForDay(plan: TimetablePlan, weekday: number, week: TimetableWeek): TimetableLesson[] {
  if (!zeigtRaster(plan)) return [];
  const h = aktiveHerkunft(plan);
  // 4234: die Zellen des Tages — eine an diesem Tag getrennte Doppelstunde
  // sind zwei; die zweite Hälfte gibt es an einem Tag ohne Trennung nicht.
  const rang = new Map(dayCells(plan, weekday).map((c, i) => [c.key, i]));
  return plan.lessons
    .filter((l) => !l.removed && l.weekday === weekday && vonHerkunft(l, h))
    // Ohne Woche gilt der Eintrag in beiden; mit Woche nur in seiner.
    .filter((l) => !plan.alternating || !l.week || l.week === week)
    .filter((l) => rang.has(cellKey(l.slotId, l.part)))
    .sort((a, b) => (rang.get(cellKey(a.slotId, a.part)) ?? 0) - (rang.get(cellKey(b.slotId, b.part)) ?? 0));
}

/** Die Stunde in einer bestimmten Zelle (Tag × Raster-Zeile, 4234: × Hälfte), falls es eine gibt. */
export function lessonAt(
  plan: TimetablePlan,
  weekday: number,
  slotId: string,
  week: TimetableWeek,
  part?: 2,
): TimetableLesson | null {
  const h = aktiveHerkunft(plan);
  return (
    plan.lessons.find(
      (l) =>
        !l.removed &&
        l.weekday === weekday &&
        l.slotId === slotId &&
        (l.part === 2) === (part === 2) &&
        vonHerkunft(l, h) &&
        (!plan.alternating || !l.week || l.week === week),
    ) ?? null
  );
}

// ── Die Zeiten als Kette (4234) ─────────────────────────────────────────────

/** Der Kopf der Kette: wann die erste Stunde beginnt, wie lang eine Stunde ist. */
export interface TimetableChainHead {
  start: string;
  lessonMinutes: number;
}

/** Eine Zeile der Kette, wie die Zeiten-Karte sie bearbeitet. */
export interface TimetableChainRow {
  id: string;
  kind: TimetableSlotKind;
  /** Eigene Minuten (Pause; eine alte Zeile, die nicht passt). */
  minutes?: number;
  splitDays?: number[];
  /** Ein selbst vergebener Name aus Plänen von vorher; sonst leer. */
  label: string;
}

/** Die Länge einer Stunde, wenn der Plan keine nennt. */
export const DEFAULT_LESSON_MINUTES = 45;
/** Die Länge einer neuen Pause, wenn es noch keine gibt. */
export const DEFAULT_BREAK_MINUTES = 15;

function minOf(zeit: string): number {
  const [h, m] = zeit.split(":").map((x) => Number(x) || 0);
  return h * 60 + m;
}

function zeitOf(min: number): string {
  const m = Math.max(0, Math.min(min, 23 * 60 + 59));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Wie lang eine Zeile der Kette ist. */
export function chainRowMinutes(row: Pick<TimetableChainRow, "kind" | "minutes">, lessonMinutes: number): number {
  if (row.minutes && row.minutes > 0) return row.minutes;
  if (row.kind === "break") return DEFAULT_BREAK_MINUTES;
  return row.kind === "double" ? 2 * lessonMinutes : lessonMinutes;
}

/**
 * Die Kette eines Plans — für die Zeiten-Karte.
 *
 * Ein Plan von vorher (nur `from`/`to`) wird gelesen, nichts geht verloren:
 * der Beginn ist die erste Zeile, die Länge einer Stunde die häufigste Länge
 * einer Unterrichts-Zeile; eine doppelt so lange ist eine Doppelstunde, eine
 * Pause behält ihre Minuten, eine Lücke zwischen zwei Zeilen wird eine Pause,
 * und eine Zeile, die in keine Länge passt, behält ihre eigenen Minuten.
 */
export function chainOf(plan: TimetablePlan): { head: TimetableChainHead; rows: TimetableChainRow[] } {
  const slots = eigeneSlots(plan);
  const len = (s: TimetableSlot) => Math.max(1, minOf(s.to) - minOf(s.from));
  let lessonMinutes = plan.lessonMinutes && plan.lessonMinutes > 0 ? plan.lessonMinutes : 0;
  if (!lessonMinutes) {
    const counts = new Map<number, number>();
    for (const s of slots) if (!s.isBreak && s.kind !== "double" && len(s) < 90) counts.set(len(s), (counts.get(len(s)) ?? 0) + 1);
    let best = DEFAULT_LESSON_MINUTES;
    let n = 0;
    for (const [l, c] of counts) if (c > n || (c === n && l === DEFAULT_LESSON_MINUTES)) { best = l; n = c; }
    lessonMinutes = best;
  }
  const start = plan.chainStart || slots[0]?.from || "08:00";
  const rows: TimetableChainRow[] = [];
  let end = minOf(start);
  for (const s of slots) {
    const gap = minOf(s.from) - end;
    // Eine Lücke in einem Plan von vorher wird eine Pause — sonst rückte alles danach nach vorn.
    if (!plan.chainStart && rows.length > 0 && gap > 0) rows.push({ id: rid("slot"), kind: "break", minutes: gap, label: "" });
    const l = len(s);
    let kind: TimetableSlotKind = s.kind ?? (s.isBreak ? "break" : l === 2 * lessonMinutes ? "double" : "lesson");
    if (s.isBreak && !s.kind) kind = "break";
    const plain = kind === "lesson" ? lessonMinutes : kind === "double" ? 2 * lessonMinutes : -1;
    // A row of a chain carries its own minutes or none; a row from before keeps its length when it fits no kind.
    const minutes = s.kind ? s.minutes : kind === "break" || l !== plain ? l : undefined;
    rows.push({ id: s.id, kind, minutes, splitDays: kind === "double" ? s.splitDays : undefined, label: s.label });
    end = minOf(s.from) + l;
  }
  return { head: { start, lessonMinutes }, rows };
}

/**
 * Der Vorschlag eines neuen Plans (4234): sechs Stunden à 45 Minuten ab 08:00,
 * nach der zweiten und vierten eine Pause von 20 Minuten.
 */
export function chainSuggestion(): { head: TimetableChainHead; rows: TimetableChainRow[] } {
  const kinds: TimetableSlotKind[] = ["lesson", "lesson", "break", "lesson", "lesson", "break", "lesson", "lesson"];
  return {
    head: { start: "08:00", lessonMinutes: DEFAULT_LESSON_MINUTES },
    rows: kinds.map((kind) => ({ id: rid("slot"), kind, minutes: kind === "break" ? 20 : undefined, label: "" })),
  };
}

/** Eine neue Zeile der Kette; eine neue Pause nimmt die Länge der letzten Pause. */
export function newChainRow(kind: TimetableSlotKind, rows: TimetableChainRow[]): TimetableChainRow {
  if (kind !== "break") return { id: rid("slot"), kind, label: "" };
  const last = [...rows].reverse().find((r) => r.kind === "break");
  return { id: rid("slot"), kind, minutes: last?.minutes ?? DEFAULT_BREAK_MINUTES, label: "" };
}

/**
 * Die Kette als Raster-Zeilen: jede beginnt, wo die vorige endet. `from`/`to`
 * stehen immer da — ein Gerät von vorher liest nur sie. Die Stempel setzt der
 * Kern (nur wo sich etwas geändert hat).
 */
export function layChain(head: TimetableChainHead, rows: TimetableChainRow[]): TimetableSlot[] {
  let at = minOf(head.start);
  return rows.map((r) => {
    const from = at;
    at += chainRowMinutes(r, head.lessonMinutes);
    const slot: TimetableSlot = { id: r.id, label: r.label, from: zeitOf(from), to: zeitOf(at), kind: r.kind, updatedAt: "" };
    if (r.kind === "break") slot.isBreak = true;
    if (r.minutes !== undefined) slot.minutes = r.minutes;
    if (r.kind === "double" && r.splitDays?.length) slot.splitDays = [...r.splitDays].sort((a, b) => a - b);
    return slot;
  });
}

/** Wo die Kette endet (Minuten seit Mitternacht) — über 23:59 passt sie nicht in den Tag. */
export function chainEnd(head: TimetableChainHead, rows: TimetableChainRow[]): number {
  return rows.reduce((at, r) => at + chainRowMinutes(r, head.lessonMinutes), minOf(head.start));
}

/** Ist diese Zeile eine Doppelstunde? Zeilen von vorher: ab 90 Minuten. */
export function isDoubleSlot(slot: TimetableSlot): boolean {
  if (slot.kind) return slot.kind === "double";
  return !slot.isBreak && minOf(slot.to) - minOf(slot.from) >= 90;
}

/** Ist die Doppelstunde an diesem Wochentag zwei einzelne Stunden? */
export function isSplitOn(slot: TimetableSlot, weekday: number): boolean {
  return isDoubleSlot(slot) && (slot.splitDays ?? []).includes(weekday);
}

/** Der Schlüssel einer Zelle: die Zeile, bei einer zweiten Hälfte mit `#2`. */
export function cellKey(slotId: string, part?: number): string {
  return part === 2 ? `${slotId}#2` : slotId;
}

/** Eine Zelle eines Tages: eine Stunde (bei einer getrennten Doppelstunde eine Hälfte). */
export interface TimetableDayCell {
  slot: TimetableSlot;
  part?: 2;
  /** Die Hälfte einer getrennten Doppelstunde. */
  half: boolean;
  from: string;
  to: string;
  key: string;
}

/** Die Unterrichts-Zellen eines Tages, in ihrer Reihenfolge (4234). */
export function dayCells(plan: TimetablePlan, weekday: number): TimetableDayCell[] {
  const out: TimetableDayCell[] = [];
  for (const s of planSlots(plan)) {
    if (s.isBreak) continue;
    if (isSplitOn(s, weekday)) {
      const mid = zeitOf(Math.round((minOf(s.from) + minOf(s.to)) / 2));
      out.push({ slot: s, half: true, from: s.from, to: mid, key: s.id });
      out.push({ slot: s, part: 2, half: true, from: mid, to: s.to, key: cellKey(s.id, 2) });
    } else {
      out.push({ slot: s, half: false, from: s.from, to: s.to, key: s.id });
    }
  }
  return out;
}

// ── Freie Tage, krank, Links (4234) ─────────────────────────────────────────

/** Eine eingetippte Adresse als Web-Adresse: ohne `http(s)://` davor mit `https://`. */
export function webAddress(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const withScheme = /^https?:\/\//i.test(v) ? v : /^[a-z][a-z0-9+.-]*:/i.test(v) ? null : `https://${v}`;
  if (!withScheme) return null;
  try {
    const url = new URL(withScheme);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.includes(".") ? withScheme : null;
  } catch {
    return null;
  }
}

/** Die Adresse ohne `https://` — so steht sie unter dem Namen. */
export function shortAddress(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

/**
 * Welcher Plan zuletzt gezeigt war, je Gruppe — nur im Speicher dieser
 * Sitzung, nie abgelegt. Die Seite „Plan bearbeiten" (4234) steht an Stelle
 * des Gruppen-Fensters; kommt man zurück, zeigt der Bereich denselben Plan
 * (nach dem Anlegen den neuen).
 */
const shownPlan = new Map<string, string>();

export function shownTimetablePlan(groupId: string): string | null {
  return shownPlan.get(groupId) ?? null;
}

export function showTimetablePlan(groupId: string, planId: string | null): void {
  if (planId) shownPlan.set(groupId, planId);
  else shownPlan.delete(groupId);
}


/** Was an einem Tag frei ist: ein eigener freier Tag (Name), ein Feiertag oder Schulferien (5185) des Bundeslands. */
export type TimetableFreeOn = { own: TimetableFreeDay } | { publicHoliday: PublicHoliday } | { schoolBreak: SchoolBreak };

/** Die eigenen freien Tage, die nicht entfernt sind, nach Beginn. */
export function liveFreeDays(plan: TimetablePlan): TimetableFreeDay[] {
  return (plan.freeDays ?? []).filter((d) => !d.removed).sort((a, b) => a.from.localeCompare(b.from));
}

/** Ist dieser Feiertag doch ein Schultag? */
export function isSchoolDay(plan: TimetablePlan, date: string): boolean {
  return (plan.schoolDays ?? []).some((d) => d.date === date && d.school);
}

/** Sind diese Schulferien (nach ihrem ersten Tag) doch Schule — für die ganze Spanne (5185)? */
export function isSchoolBreakSchool(plan: TimetablePlan, from: string): boolean {
  return (plan.schoolBreaks ?? []).some((d) => d.from === from && d.school);
}

/** Macht dieser eigene Eintrag seine Tage schulfrei? Ein Termin mit Schule nicht (5184). */
export function isFreeKind(d: TimetableFreeDay): boolean {
  return d.kind === "holidays" || d.kind === "holiday";
}

/** Ist an diesem Tag (`YYYY-MM-DD`) frei — und warum? */
export function freeOn(plan: TimetablePlan, date: string): TimetableFreeOn | null {
  const own = liveFreeDays(plan).find((d) => isFreeKind(d) && d.from <= date && date <= d.to);
  if (own) return { own };
  if (!plan.holidayState) return null;
  if (!isSchoolDay(plan, date)) {
    const year = Number(date.slice(0, 4));
    const ph = publicHolidays(plan.holidayState, year).find((h) => h.date === date);
    if (ph) return { publicHoliday: ph };
  }
  const sb = schoolBreaks(plan.holidayState).find((b) => b.from <= date && date <= b.to);
  return sb && !isSchoolBreakSchool(plan, sb.from) ? { schoolBreak: sb } : null;
}

/** Ein Tag im Monatsblatt „Ferien und Termine" (5184). */
export interface TimetableMonthDay {
  /** `YYYY-MM-DD` */
  date: string;
  /** Schulfrei (Ferien, Feiertag ohne „Doch Schule", schulfreier Termin) — wie `freeOn`. */
  free: boolean;
  /** Ein Termin mit Schule liegt auf dem Tag. */
  event: boolean;
}

/** Ein Eintrag der Monatsliste: ein eigener Eintrag, ein Feiertag oder Schulferien (5185) des Bundeslands. */
export type TimetableMonthEntry = { own: TimetableFreeDay } | { publicHoliday: PublicHoliday } | { schoolBreak: SchoolBreak };

/**
 * Das Monatsblatt eines Plans (5184): jeder Tag von `month` (`YYYY-MM`) mit
 * frei/Termin und die Einträge, die in den Monat fallen — die eigenen (auch
 * Termine mit Schule), die Feiertage und Schulferien (5185), die nicht „Doch
 * Schule" sind — nach Beginn. Nur zum Lesen; ändert nichts.
 */
export function timetableMonth(plan: TimetablePlan, month: string): { days: TimetableMonthDay[]; entries: TimetableMonthEntry[] } {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = `${month}-01`;
  const last = `${month}-${String(count).padStart(2, "0")}`;
  const own = liveFreeDays(plan);
  const days: TimetableMonthDay[] = [];
  for (let d = 1; d <= count; d++) {
    const date = `${month}-${String(d).padStart(2, "0")}`;
    days.push({
      date,
      free: freeOn(plan, date) !== null,
      event: own.some((x) => x.kind === "event" && x.from <= date && date <= x.to),
    });
  }
  const entries: TimetableMonthEntry[] = own.filter((x) => x.from <= last && x.to >= first).map((x) => ({ own: x }));
  if (plan.holidayState) {
    for (const h of publicHolidays(plan.holidayState, y)) {
      if (h.date >= first && h.date <= last && !isSchoolDay(plan, h.date)) entries.push({ publicHoliday: h });
    }
    for (const b of schoolBreaks(plan.holidayState)) {
      if (b.from <= last && b.to >= first && !isSchoolBreakSchool(plan, b.from)) entries.push({ schoolBreak: b });
    }
  }
  const start = (e: TimetableMonthEntry) => ("own" in e ? e.own.from : "publicHoliday" in e ? e.publicHoliday.date : e.schoolBreak.from);
  entries.sort((a, b) => start(a).localeCompare(start(b)));
  return { days, entries };
}

/** Ist das Kind an diesem Tag krank gemeldet? */
export function sickOn(plan: TimetablePlan, date: string): boolean {
  return (plan.sickDays ?? []).some((d) => d.date === date && d.sick);
}

/** Die Links am Plan, die nicht entfernt sind. */
export function liveLinks(plan: TimetablePlan): TimetableLink[] {
  return (plan.links ?? []).filter((l) => !l.removed);
}

/** Was für einen Wochentag am Bild-Plan eingetragen ist (Schluss-Zeit, Posten). */
export function dayInfo(plan: TimetablePlan, weekday: number): TimetableDay | null {
  return (plan.days ?? []).find((d) => d.weekday === weekday) ?? null;
}

/**
 * Was an diesem Tag mitmuss — ohne Doppelte.
 *
 * Beim Raster-Plan kommt es aus den Stunden des Tages (wer Schwimmen hat,
 * braucht das Schwimmzeug); beim Bild-Plan aus dem, was der Mensch je Wochentag
 * eingetragen hat. EINE Frage, EINE Antwort: die Pack-Liste und der Kasten in
 * der Ansicht lesen beide nur hier, egal welche Quelle der Plan gerade hat.
 */
export function bringForDay(plan: TimetablePlan, weekday: number, week: TimetableWeek): string[] {
  if (!zeigtRaster(plan)) {
    const tag = dayInfo(plan, weekday);
    const raus: string[] = [];
    for (const b of tag?.bring ?? []) {
      if (b && !raus.includes(b)) raus.push(b);
    }
    return raus;
  }
  const raus: string[] = [];
  for (const l of lessonsForDay(plan, weekday, week)) {
    // Was mitmuss, steht beim FACH (4123); eine Stunde ohne angelegtes Fach
    // trägt es noch selbst (Pläne von vorher).
    const fach = subjectOf(plan, l.subject);
    for (const b of fach && !fach.derived ? fach.bring : l.bring ?? []) {
      if (b && !raus.includes(b)) raus.push(b);
    }
  }
  return raus;
}

// ── Fächer (4123) ────────────────────────────────────────────────────────────

/** Ein Fach, wie es die Ansicht liest — `derived`: noch nicht angelegt, aus den Stunden gelesen. */
export interface TimetableSubjectView {
  /** Leer, solange das Fach nur abgeleitet ist. */
  id: string;
  name: string;
  symbol: string;
  color: EventColor;
  bring: string[];
  /** Links des Fachs (4234). */
  links: TimetableLink[];
  /** Photos of the subject (5265). */
  photos: TimetableSubjectPhoto[];
  derived: boolean;
}

/** Derselbe Name, egal wie geschrieben: „ Sport" ist „sport". */
function subjectKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/**
 * Bild und Farbe der gängigen Fächer — damit ein Plan von vorher (nur Namen)
 * nicht in einer grauen Einheit erscheint. Keine Oberflächen-Texte: die
 * Schlüssel sind die Namen, wie sie im Plan stehen.
 */
const KNOWN_SUBJECTS: [RegExp, string, PaletteTone][] = [
  [/^deutsch/, "📖", "blue"],
  [/^mathe/, "🔢", "amber"],
  [/^(sport|turnen)/, "⚽", "green"],
  [/^(kunst|bk|bildende)/, "🎨", "pink"],
  [/^musik/, "🎵", "violet"],
  [/^sach/, "🌱", "teal"],
  [/^schwimm/, "🏊", "cyan"],
  [/^englisch/, "💬", "indigo"],
  [/^(franz|spanisch|latein|italienisch|russisch|türkisch)/, "💬", "cyan"],
  [/^(religion|reli|ethik|philosophie)/, "🕊️", "violet"],
  [/^bio/, "🌿", "teal"],
  [/^(physik|nawi|naturwiss)/, "🧲", "cyan"],
  [/^chemie/, "🧪", "green"],
  [/^(geschichte|gesellschaft)/, "🏛️", "amber"],
  [/^(erdkunde|geo)/, "🌍", "green"],
  [/^(politik|sozial|wirtschaft)/, "⚖️", "indigo"],
  [/^(informatik|computer|medien)/, "💻", "blue"],
  [/^(werken|technik)/, "🔨", "amber"],
  [/^(theater|darstellen)/, "🎭", "pink"],
];

/**
 * A subject's colour as the view reads it (4316): one of the eight tones, or a
 * free colour `#RRGGBB` (the colour row of 0.1.42, as appointments have it).
 * Anything else is none — then the subject takes its colour from its name.
 */
export function subjectColor(v: unknown): EventColor | null {
  if (typeof v !== "string") return null;
  if ((PALETTE_TONES as readonly string[]).includes(v)) return v as PaletteTone;
  return /^#[0-9A-F]{6}$/.test(v) ? (v as EventColor) : null;
}

/** Bild und Farbe für ein Fach ohne eigene Wahl. Unbekannte Namen bekommen ihre Farbe aus dem Namen. */
export function subjectLook(name: string): { symbol: string; color: PaletteTone } {
  const k = subjectKey(name);
  for (const [re, symbol, color] of KNOWN_SUBJECTS) if (re.test(k)) return { symbol, color };
  let h = 0;
  for (const c of k) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return { symbol: "📘", color: PALETTE_TONES[h % PALETTE_TONES.length] };
}

/**
 * Die Fächer eines Plans: die angelegten (bei gleichem Namen das zuletzt
 * geänderte), dahinter die, die nur als Name an Stunden stehen — mit dem, was
 * diese Stunden mitbringen hießen. So bleibt ein Plan von vorher lesbar, und
 * sein „Was muss mit" wandert beim ersten Speichern aufs Fach.
 */
export function timetableSubjects(plan: TimetablePlan): TimetableSubjectView[] {
  const byName = new Map<string, TimetableSubjectView>();
  const stamps = new Map<string, string>();
  for (const s of plan.subjects ?? []) {
    if (s.removed || !s.name?.trim()) continue;
    const k = subjectKey(s.name);
    if ((stamps.get(k) ?? "") > (s.updatedAt ?? "")) continue;
    const look = subjectLook(s.name);
    stamps.set(k, s.updatedAt ?? "");
    byName.set(k, {
      id: s.id,
      name: s.name.trim(),
      symbol: s.symbol || look.symbol,
      color: subjectColor(s.color) ?? look.color,
      bring: (s.bring ?? []).filter(Boolean),
      links: Array.isArray(s.links) ? s.links.filter((l) => l && typeof l.url === "string" && /^https?:\/\//i.test(l.url)) : [],
      photos: Array.isArray(s.photos) ? s.photos.filter((ph) => ph && typeof ph.attachmentId === "string" && ph.attachmentId) : [],
      derived: false,
    });
  }
  for (const l of plan.lessons) {
    if (l.removed || !l.subject?.trim()) continue;
    const k = subjectKey(l.subject);
    const known = byName.get(k);
    if (known && !known.derived) continue;
    const view = known ?? { id: "", name: l.subject.trim(), ...subjectLook(l.subject), bring: [], links: [], photos: [], derived: true };
    for (const b of l.bring ?? []) if (b && !view.bring.includes(b)) view.bring.push(b);
    byName.set(k, view);
  }
  return [...byName.values()];
}

/** Das Fach zu einem Stunden-Namen (angelegt oder abgeleitet). */
export function subjectOf(plan: TimetablePlan, name: string): TimetableSubjectView | null {
  const k = subjectKey(name);
  return timetableSubjects(plan).find((s) => subjectKey(s.name) === k) ?? null;
}

/** Die Kennung eines neuen Fachs. */
export function newSubjectId(): string {
  return rid("tf");
}

/** Kurzform eines Fachs für die Wochen-Ansicht: „Deutsch" → „De". */
export function subjectShort(name: string): string {
  const chars = [...name.trim()];
  const two = chars.slice(0, 2).join("");
  return two.charAt(0).toLocaleUpperCase() + two.slice(1);
}

// ── Der gezeigte Schultag (5182) ────────────────────────────────────────────

function dayPlus(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const x = new Date(y, m - 1, d + n, 12);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

/** Saturday or Sunday (`YYYY-MM-DD`, device time)? */
export function isWeekendDay(iso: string): boolean {
  const [y, m, d] = iso.split("-").map(Number);
  const wd = new Date(y, m - 1, d, 12).getDay();
  return wd === 0 || wd === 6;
}

/** The school day (Mon–Fri) on or after `iso`: a Saturday/Sunday becomes the Monday after. */
export function schoolDayFrom(iso: string): string {
  let d = iso;
  while (isWeekendDay(d)) d = dayPlus(d, 1);
  return d;
}

/** One school day on (`dir` 1) or back (-1) — Saturday and Sunday are skipped. */
export function nextSchoolDay(iso: string, dir: 1 | -1): string {
  let d = dayPlus(iso, dir);
  while (isWeekendDay(d)) d = dayPlus(d, dir);
  return d;
}

/**
 * The day the group area opens on (5182, card 11.31): today; at the weekend
 * the coming Monday; once today's last lesson has ended (`nowMinutes` since
 * midnight, device time) the next school day. A free or sick today without
 * lessons keeps today.
 */
export function defaultTimetableDay(plan: TimetablePlan, today: string, nowMinutes: number, week: TimetableWeek): string {
  if (isWeekendDay(today)) return schoolDayFrom(today);
  if (freeOn(plan, today) || sickOn(plan, today)) return today;
  const [y, m, d] = today.split("-").map(Number);
  const weekday = (new Date(y, m - 1, d, 12).getDay() + 6) % 7;
  const lessons = lessonsForDay(plan, weekday, week);
  if (lessons.length === 0) return today;
  const last = lessons[lessons.length - 1];
  const end = dayCells(plan, weekday).find((c) => c.key === cellKey(last.slotId, last.part))?.to;
  if (!end) return today;
  const [h, min] = end.split(":").map((x) => Number(x) || 0);
  return h * 60 + min <= nowMinutes ? nextSchoolDay(today, 1) : today;
}

// ── Wechselwoche von selbst (4123) ──────────────────────────────────────────

/** Der Montag der Woche, in der `day` (`YYYY-MM-DD`, Gerätezeit) liegt. */
export function mondayOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const back = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - back);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * Welche Woche gerade ist — aus dem Anker des Plans, jeden Montag die andere.
 * `null` = der Plan hat keinen Anker (dann gilt die gemerkte Wahl des Geräts).
 * Gezählt wird in ganzen Kalenderwochen (Mittag statt Mitternacht, damit eine
 * Zeitumstellung keinen Tag verschluckt).
 */
export function anchoredWeek(plan: TimetablePlan, day: string): TimetableWeek | null {
  const a = plan.weekAnchor;
  if (!plan.alternating || !a) return null;
  const noon = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d, 12).getTime();
  };
  const weeks = Math.round((noon(mondayOf(day)) - noon(a.monday)) / (7 * 24 * 3600 * 1000));
  if (!Number.isFinite(weeks)) return null;
  const flip = Math.abs(weeks) % 2 === 1;
  return flip ? (a.week === "A" ? "B" : "A") : a.week;
}

// ── Lesen ────────────────────────────────────────────────────────────────────

/** Sichtbare Pläne einer Gruppe (nicht gelöscht), älteste zuerst. */
export function loadTimetablePlans(groupId: string): TimetablePlan[] {
  return JSON.parse(circleRead<string>("groupTimetable", { q: "load", groupId })) as TimetablePlan[];
}

/** Zahl der sichtbaren Pläne — fürs Aktivitäts-Signal des Bereichs. */
export function timetablePlanCount(groupId: string): number {
  return circleRead<number>("groupTimetable", { q: "count", groupId });
}

// ── Ändern ───────────────────────────────────────────────────────────────────

/** Erst abgelegt, dann gemeldet (1409g): der Aufrufer faechert die Rueckgabe an die Gruppe. */
function written(made: string | null): TimetablePlan | null {
  if (made === null) return null;
  notify();
  return JSON.parse(made) as TimetablePlan;
}

/** Neuen Plan anlegen (liefert die Wire-Form für den Fanout). */
export function createTimetablePlan(
  groupId: string,
  name: string,
  me: { deviceId: string },
  opts?: { alternating?: boolean; slots?: TimetableSlot[]; weekAnchor?: TimetableWeekAnchor; chain?: TimetableChainHead },
): TimetablePlan | null {
  // The ids in the order the code drew them: the plan's, then the default
  // grid's. Über dem Deckel wird nichts still verdrängt (2950c) — the core
  // refuses then.
  const id = rid("tt");
  const slots = opts?.slots ?? defaultTimetableSlots();
  return written(circleAct<string | null>("groupTimetable", {
    op: "create", groupId, name, deviceId: jsonOrNull(me.deviceId), alternating: opts?.alternating === true,
    slots: jsonOrNull(slots), id,
    // 4123: welche Woche diese ist — nur mit Wechselwochen.
    ...(opts?.weekAnchor && opts.alternating ? { weekAnchor: JSON.stringify(opts.weekAnchor) } : {}),
    // 4234: the head of the chain the grid was laid by.
    ...(opts?.chain ? { chain: JSON.stringify(opts.chain) } : {}),
  }));
}

/**
 * 4938: „Duplizieren" — the draft „Stundenplan anlegen" opens with: name,
 * source and alternating weeks of `source`, and what the copy takes along —
 * subjects, the own times (chain head and rows), the own lessons, free days,
 * holiday state with its „Doch Schule" days and school-holiday spans (5185), and the links. Nothing taken from
 * a house (`src: "space"`), no photo (neither the plan's nor a subject's,
 * 5265 — their blobs belong to this group), no sick days: those belong to the plan
 * they were set on. The draft is only a value; {@link createTimetableFromDraft}
 * lays it down.
 */
export function timetableCopyDraft(source: TimetablePlan, targetGroupId: string, name: string, me: string): TimetablePlan {
  const head = chainOf(source).head;
  return {
    id: "",
    groupId: targetGroupId,
    name,
    nameUpdatedAt: "",
    source: source.source,
    alternating: source.alternating,
    ...(source.weekAnchor ? { weekAnchor: source.weekAnchor } : {}),
    settingsUpdatedAt: "",
    slots: eigeneSlots(source).map(({ src: _src, ...x }) => ({ ...x, updatedAt: "" })),
    lessons: source.lessons
      .filter((l) => !l.removed && (l.src ?? "own") === "own")
      .map(({ status: _s, substituteTeacher: _t, substituteRoom: _r, statusNote: _n, ...l }) => ({ ...l, updatedAt: "" })),
    subjects: (source.subjects ?? []).filter((x) => !x.removed && x.name?.trim()).map(({ photos: _p, ...x }) => ({ ...x, updatedAt: "" })),
    freeDays: liveFreeDays(source).map((d) => ({ ...d, updatedAt: "" })),
    schoolDays: (source.schoolDays ?? []).map((d) => ({ ...d, updatedAt: "" })),
    schoolBreaks: (source.schoolBreaks ?? []).map((d) => ({ ...d, updatedAt: "" })),
    links: liveLinks(source).map((l) => ({ ...l, updatedAt: "" })),
    holidayState: source.holidayState ?? "",
    chainStart: head.start,
    lessonMinutes: head.lessonMinutes,
    createdBy: me,
    createdAt: "",
  };
}

/**
 * Lays a draft of „Stundenplan anlegen" down as a new plan (4234; 4938 also
 * for a copy): first the plan with its times, then source, subjects, lessons,
 * holidays, free days and links, each one write. `null` = the plan itself was
 * not stored (1409g: nothing stored ⇒ nothing fanned out); a later piece that
 * is refused leaves the plan with what came before it.
 */
export function createTimetableFromDraft(
  draft: TimetablePlan,
  name: string,
  me: { deviceId: string },
  weekAnchor?: TimetableWeekAnchor,
): TimetablePlan | null {
  let neu = createTimetablePlan(draft.groupId, name, me, {
    alternating: draft.alternating,
    weekAnchor,
    slots: draft.slots,
    chain: { start: draft.chainStart ?? "08:00", lessonMinutes: draft.lessonMinutes ?? DEFAULT_LESSON_MINUTES },
  });
  if (!neu) return null;
  const id = neu.id;
  const weiter = (x: TimetablePlan | null) => { if (x) neu = x; };
  if (draft.source !== "own") weiter(setTimetableSettings(id, { source: draft.source }));
  for (const s of draft.subjects ?? []) weiter(setTimetableSubject(id, { id: s.id, name: s.name, symbol: s.symbol, color: s.color, bring: s.bring, links: s.links }));
  for (const l of draft.lessons) {
    weiter(setTimetableLesson(id, {
      weekday: l.weekday, slotId: l.slotId, subject: l.subject,
      ...(l.week ? { week: l.week } : {}), ...(l.part ? { part: l.part } : {}),
      ...(l.room ? { room: l.room } : {}), ...(l.teacher ? { teacher: l.teacher } : {}),
      ...(l.bring?.length ? { bring: l.bring } : {}),
    }));
  }
  if (draft.holidayState) weiter(setTimetableHolidays(id, draft.holidayState));
  for (const d of draft.schoolDays ?? []) weiter(setTimetableSchoolDay(id, d.date, d.school));
  for (const d of draft.schoolBreaks ?? []) weiter(setTimetableSchoolBreak(id, d.from, d.school));
  for (const d of liveFreeDays(draft)) weiter(setTimetableFreeDay(id, { id: d.id, kind: d.kind, name: d.name, from: d.from, to: d.to }));
  for (const l of liveLinks(draft)) weiter(setTimetableLink(id, { id: l.id, name: l.name, url: l.url }));
  return neu;
}

/** Namen des Plans ändern. */
export function renameTimetablePlan(planId: string, name: string): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "rename", planId, name }));
}

/** Quelle, Wechselwochen und/oder ihren Anker setzen (die Plan-Einstellungen, ein Stempel). */
export function setTimetableSettings(
  planId: string,
  patch: { source?: TimetableSource; alternating?: boolean; weekAnchor?: TimetableWeekAnchor },
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "settings", planId, patch: jsonOrNull(patch) }));
}

/**
 * Das ganze Zeitraster ersetzen (die Maske gibt es am Stück zurück).
 * Übernommene Zeilen (`src: "space"`) gehen die Maske nichts an; weggenommene
 * werden MARKIERT; nur wirklich Geändertes bekommt einen neuen Stempel (im Kern).
 */
export function setTimetableSlots(planId: string, slots: TimetableSlot[], chain?: TimetableChainHead): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", {
    op: "slots", planId, slots: jsonOrNull(slots), ...(chain ? { chain: JSON.stringify(chain) } : {}),
  }));
}

/** Wessen Feiertage der Plan von selbst kennt (4234): ein Bundesland-Kürzel oder „" für keine. */
export function setTimetableHolidays(planId: string, state: string): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "holidays", planId, state }));
}

/** Einen Feiertag zum Schultag machen („Doch Schule") oder wieder frei (4234). */
export function setTimetableSchoolDay(planId: string, date: string, school: boolean): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "schoolDay", planId, date, school }));
}

/** Schulferien des Bundeslands (nach ihrem ersten Tag) für die ganze Spanne zur Schule machen („Doch Schule") oder wieder frei (5185). */
export function setTimetableSchoolBreak(planId: string, from: string, school: boolean): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "schoolBreak", planId, from, school }));
}

/** „Heute krank" / „Doch zur Schule" (4234) — reist an alle in der Gruppe. */
export function setTimetableSick(planId: string, date: string, sick: boolean): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "sick", planId, date, sick }));
}

/** Einen eigenen freien Tag eintragen oder entfernen (`{ id, removed: true }`, 4234). */
export function setTimetableFreeDay(
  planId: string,
  day: Omit<TimetableFreeDay, "updatedAt" | "removed"> | { id: string; removed: true },
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "freeDay", planId, day: JSON.stringify(day) }));
}

/** Einen Link am Plan hinzufügen oder entfernen (`{ id, removed: true }`, 4234). */
export function setTimetableLink(
  planId: string,
  link: { id: string; name: string; url: string } | { id: string; removed: true },
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "link", planId, link: JSON.stringify(link) }));
}

/** Die Kennung eines neuen freien Tags oder Links (4234). */
export function newTimetablePieceId(prefix: "fd" | "lk"): string {
  return rid(prefix);
}

/**
 * Eine Stunde setzen — neu oder ändernd.
 *
 * `applyToSubject`: dieselbe Änderung auf ALLE Stunden mit demselben Fach
 * anwenden. Aras denkt in Fächern („z.B. bei Schwimmen oder Sport"), und wer
 * Schwimmen zweimal die Woche hat, soll das Schwimmzeug nicht zweimal eintippen.
 * Nur EIGENE Stunden; die Kennung einer neuen Stunde zieht diese Datei, wenn
 * der Kern danach fragt (`rid`, `circle-core.ts`).
 */
export function setTimetableLesson(
  planId: string,
  lesson: {
    id?: string;
    weekday: number;
    slotId: string;
    week?: TimetableWeek;
    part?: 2;
    subject: string;
    room?: string;
    teacher?: string;
    bring?: string[];
  },
  opts?: { applyToSubject?: boolean },
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", {
    op: "lesson", planId, lesson: jsonOrNull(lesson), applyToSubject: !!opts?.applyToSubject,
  }));
}

/**
 * Ein Fach setzen — neu oder ändernd (4123). Die EIGENEN Stunden des Fachs
 * (über seinen Namen; nach einer Umbenennung über `renameFrom`) übernehmen im
 * Kern Namen und „Was muss mit", damit ein Gerät von vor 4123 dasselbe packt.
 */
export function setTimetableSubject(
  planId: string,
  subject: { id: string; name: string; symbol?: string; color?: EventColor; bring?: string[]; links?: TimetableLink[]; photos?: TimetableSubjectPhoto[] },
  renameFrom?: string,
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", {
    op: "subject", planId, subject: JSON.stringify(subject),
    ...(renameFrom !== undefined && renameFrom !== subject.name ? { renameFrom } : {}),
  }));
}

/**
 * Das Foto des Plans setzen oder wegnehmen.
 *
 * Weggenommen wird nur die REFERENZ; den Blob räumt der Austritt aus der Gruppe
 * mit weg (`deleteAttachmentsForGroup` geht über die Gruppen-Kennung, 11.20).
 * Ein Bild ohne Namen gibt es nicht: für die Sprachausgabe wäre der Plan sonst
 * eine stumme Fläche (**R5**).
 */
export function setTimetableImage(
  planId: string,
  image: { attachmentId: string; mime: string; name: string } | null,
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "image", planId, image: jsonOrNull(image) }));
}

/** Schluss-Zeit und Pack-Posten eines Wochentags am Bild-Plan setzen. */
export function setTimetableDay(
  planId: string,
  weekday: number,
  patch: { endTime?: string; bring?: string[] },
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", {
    op: "day", planId, weekday: jsonOrNull(weekday), patch: jsonOrNull(patch),
  }));
}


/**
 * Eine Stunde, wie sie aus dem Haus-Stundenplan kommt (6.40).
 *
 * Bewusst eine eigene, schmale Form statt `TimetableEntry`: die Übernahme
 * gehört damit keiner Haus-Datei an, ist ohne Haus-Bestand prüfbar, und die
 * eine Stelle, an der die beiden Wochentag-Zählungen aufeinandertreffen,
 * steht hier — im Haus ist Montag die **1**, hier die **0**.
 */
export interface SpaceLessonInput {
  id: string;
  subject: string;
  /** 1 = Montag … 5 = Freitag (Haus-Zählung). */
  weekday: number;
  startTime: string;
  endTime: string;
  room?: string;
  teacherName?: string;
  status?: "normal" | TimetableLessonStatus;
  substituteTeacherName?: string;
  substituteRoom?: string;
  statusNote?: string;
}

/**
 * Den Plan aus einem Haus holen — **kopieren, nicht spiegeln**.
 *
 * Ein Spiegel wäre nur für die sichtbar, die selbst im Haus sind. Genau die
 * anderen sind der Grund für diesen Bereich: Oma, die Tagesmutter, ein drittes
 * Elternteil — bei den Schul-Apps bekommen pro Kind zwei Eltern einen Zugang,
 * sonst niemand. Das Übernommene wird darum echter Inhalt des Plans und reist
 * mit ihm zu allen Gruppen-Mitgliedern.
 *
 * **Am Haus wird nichts geändert** (6.40–6.45 gehört den Lehrkräften) — hier
 * wird nur gelesen.
 *
 * **Standard ist wenig** (**R6**): Lehrkraft und Raum reisen nur mit, wenn der
 * Mensch es einschaltet. Ausfall und Vertretung kommen immer mit — dafür ist
 * die Haus-Quelle da, die Schule weiss es zuerst.
 *
 * Die Kennungen sind aus Haus und Stunde ABGELEITET, nicht gewürfelt: ein
 * zweites Holen trifft damit dieselben Zeilen (LWW ersetzt sie) statt den Plan
 * bei jedem Mal zu verdoppeln. Was nicht mehr kommt, wird `removed`-markiert.
 */
export function applyTimetableFromSpace(
  planId: string,
  link: { spaceId: string; spaceName: string; withDetails: boolean },
  lessons: SpaceLessonInput[],
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", {
    op: "space", planId, link: jsonOrNull(link), lessons: jsonOrNull(lessons),
  }));
}

/** Eine Stunde streichen (removed-LWW-Marke). */
export function removeTimetableLesson(planId: string, lessonId: string): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "removeLesson", planId, lessonId }));
}

/**
 * Who may change the plan (5017) — only its creator calls this (the screen
 * shows the part only to them; other devices take it only from the
 * creator's account). `editors` is kept only with „chosen".
 */
export function setTimetableEditors(planId: string, mode: TimetableEditMode, editors: string[]): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "editors", planId, mode, editors: jsonOrNull(editors) }));
}

/** Einen ganzen Plan löschen (deleted-LWW-Marke). */
export function removeTimetablePlan(planId: string): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "remove", planId }));
}

// ── Empfang ──────────────────────────────────────────────────────────────────

/**
 * Der reine MERGE — je Feld ein eigener Stempel (Name, Einstellungen, Bild,
 * Haus-Verweis, Löschung) und Union nach Id für Raster-Zeilen, Einträge und
 * Wochentage, im Kern (`group_timetable.rs`): derselbe für den Weg vom Kontakt
 * und vom eigenen Gerät (1655). `sender` (2950c) ist der belegte Absender, wenn
 * der Stand von einem MITGLIED kommt: LÖSCHEN darf nur der Ersteller (Konto),
 * und kein Plan wechselt über die gleiche Kennung die Gruppe.
 */
function merge(incoming: TimetablePlan, sender?: string): { ok: boolean; placed: string | null } {
  const done = circleAct<{ ok: boolean; placed: string | null }>("groupTimetable", {
    op: "merge", incoming: jsonOrNull(incoming), ...(sender === undefined ? {} : { sender }),
  });
  if (done.ok) notify();
  return done;
}

/**
 * Can `sender` NEVER place this plan? (2950c) — a known id from another group,
 * or a plan out of the bounds (4003c: an over-long id, group or creator, more
 * rows or lessons than the caps), or a change from a member the plan does not
 * let change it (5017 — unless the sender carries a newer grant than this
 * device holds). Sending it again changes nothing.
 */
export function isTimetablePlanRefused(incoming: TimetablePlan, sender: string): boolean {
  return circleAsk<boolean>("groupTimetable", { q: "refused", incoming: jsonOrNull(incoming), sender });
}

/**
 * A NEW plan meets a store whose visible plans fill the cap (4003c): it is not
 * taken — none of mine is pushed out for it. Space can come free, so the
 * packet may place later.
 */
export function isTimetableStoreFull(incoming: TimetablePlan): boolean {
  return circleRead<boolean>("groupTimetable", { q: "full", incoming: jsonOrNull(incoming) });
}

/**
 * A plan this device does not hold yet that arrives already deleted, from
 * someone who is not its creator (2950x) — a member passing on the creator's
 * deletion before the plan reached here. Not taken now, but NOT refused: it
 * places once the creator's plan is stored.
 */
export function timetablePlanWaitsForCreator(incoming: TimetablePlan, sender: string): boolean {
  return circleAsk<boolean>("groupTimetable", { q: "waits", incoming: jsonOrNull(incoming), sender });
}

/**
 * Eingehenden Plan eines MITGLIEDS übernehmen — PRO FELD, PRO RASTER-ZEILE und
 * PRO EINTRAG per LWW. Die Leitungs-/Mitglieds-Bindung prüft der Aufrufer
 * (use-p2p-handlers); `senderDeviceId` ist der dort belegte Absender, an ihm
 * hängt das Lösch-Recht (2950c). Liefert true, wenn der Plan danach so dasteht.
 */
export function applyReceivedTimetablePlan(incoming: TimetablePlan, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  const done = merge(incoming, senderDeviceId);
  if (!done.ok) return false;
  // Auch ein FREMDER Plan geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`) — gespiegelt wird der zusammengeführte Stand, nicht
  // das eingegangene Paket: sonst verlöre das Zweitgerät meine eigenen Stunden.
  mirrorTimetablePlan(done.placed === null ? null : (JSON.parse(done.placed) as TimetablePlan));
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 */
export function applySyncedTimetablePlan(incoming: TimetablePlan): boolean {
  return merge(incoming).ok;
}


/**
 * Den Stand eines Plans an meine anderen Geräte geben.
 *
 * **Was hier NICHT mitreist: die Foto-BYTES.** Am Plan hängt nur
 * `image.attachmentId`; der Blob liegt in der IndexedDB dieses Geräts
 * (`group-attachments.ts`) und wandert in Chunks über die Mitglieder-Leitungen.
 * Drüben steht darum dieselbe Verfassung, die ein Mitglied hat, solange die
 * Chunks unterwegs sind — Raster und Stunden stehen, an der Bild-Stelle ein
 * Platzhalter (**P14**).
 */
function mirrorTimetablePlan(plan: TimetablePlan | null | undefined): void {
  if (!plan) return;
  syncUpsert(POT_TIMETABLE, plan);
}

/** Einen Plan an die Gruppen-Mitglieder-Geräte fächern (Outbox fängt das Event). */
export function announceTimetablePlan(plan: TimetablePlan | null, recipientDeviceIds: string[]): void {
  if (!plan) return;
  // Meine eigenen Geräte sind NICHT in `recipientDeviceIds` (1655) — sie gehen
  // über den Verteiler, und zwar HIER: durch diese eine Stelle läuft jede
  // Änderung an einem Plan auf ihrem Weg nach draußen.
  mirrorTimetablePlan(plan);
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-timetable", { detail: { plan, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadTimetablePending(roomId: string): TimetablePlan[] {
  return loadCircleQueue<TimetablePlan>(roomId, "timetable");
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 20 still der älteste wartende Plan heraus. Die Schlange
 * hält je Plan nur den neuesten Stand, ist also durch den Deckel der Pläne
 * begrenzt.
 */
export function writeTimetablePending(roomId: string, items: TimetablePlan[]): boolean {
  const stored = writeCircleQueue(roomId, "timetable", "group-area", items);
  announceCirclePending();
  return stored;
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listTimetablePendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addTimetablePending(roomId: string, plan: TimetablePlan, ack: AckId = null): boolean {
  const rest = loadTimetablePending(roomId).filter((p) => p.id !== plan.id);
  // 2754 (0.1.68): the timetable carries its state at its place — note the park.
  const stamped = stampReceipt(plan, "group-area", ack, circleSending("timetable", plan.id));
  const stored = writeTimetablePending(roomId, [...rest, stamped]);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}


export function removeTimetablePending(roomId: string, planId: string): void {
  writeTimetablePending(roomId, loadTimetablePending(roomId).filter((p) => p.id !== planId));
}

export function listTimetablePendingRooms(): string[] {
  return circleQueueRooms("timetable");
}

/** 4348: the old device-local queue (`PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyTimetablePending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "timetable", "group-area");
}

/** Absender-/Mitglieds-Bindung: der Sender muss ein Mitglied dieser Gruppe sein. */
export function isTimetableSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
}

// ── Pack-Liste fürs Kind (die Häkchen) ──────────────────────────────────────


/**
 * Was heute schon eingepackt ist.
 *
 * **Das Häkchen bleibt auf dem Gerät und reist NIE.** Es steht in keinem Paket,
 * in keiner Outbox, in keinem `announce` — und das ist keine Sparsamkeit,
 * sondern der Punkt: das Werkzeug gibt seinem Nutzer etwas, es gibt niemandem
 * etwas über einen anderen (**P9**). Ein Häkchen, das bei den Eltern
 * aufleuchtet, macht aus einer Hilfe eine Kontrolle — und aus Aras' „oder
 * lassen" eine Pflicht.
 *
 * **Es ist an den Tag gebunden.** Morgen steht die Liste von morgen da, leer.
 * Alte Häkchen werden beim ersten Lesen des Tages weggeräumt (**R6**) — es gibt
 * kein Nachtragen und keine Vergangenheit, aus der jemand etwas ablesen könnte.
 */
const PACKED_KEY = localKey("aregoland_timetable_packed", {
  stays: "device",
  why: "Pack-Häkchen des Kindes für heute, an den Tag gebunden und bewusst nie verschickt.",
});
void PACKED_KEY;

export const PACKED_EVENT = "aregoland-timetable-packed-changed";

/** Der Schultag zu einem Tag (`YYYY-MM-DD`): am Wochenende der kommende Montag (4234). */
export function schoolDayOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d, 12);
  const wd = date.getDay();
  if (wd === 6) date.setDate(date.getDate() + 2);
  else if (wd === 0) date.setDate(date.getDate() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Der heutige Tag als `YYYY-MM-DD` in der Zeit des Geräts. */
export function heutigerTag(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The ticks were written (stored or not) — their event, as `writePacked` fired it. */
function packedWritten(): void {
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(PACKED_EVENT)); } catch { /* noop */ }
  }
}

/**
 * Die heute abgehakten Posten eines Plans. Ein Stand von gestern wird beim
 * Lesen verworfen, auch auf der Platte (2950c, im Kern). Only the store's own
 * members count (4003c): `constructor`, `__proto__`, … are plan ids like any other.
 */
export function packedToday(planId: string): string[] {
  return JSON.parse(circleAct<string>("groupTimetable", { op: "packed", planId, day: heutigerTag() })) as string[];
}

/**
 * Einen Posten für heute abhaken oder das Häkchen wieder wegnehmen. Nicht
 * abgelegt ⇒ das Haekchen gilt nicht: die Oberflaeche bekommt den
 * unveraenderten Stand zurueck, statt eines, den nur sie kennt (1409g).
 */
export function setPacked(planId: string, item: string, packed: boolean): string[] {
  const t = circleAct<string>("groupTimetable", { op: "setPacked", planId, item, packed, day: heutigerTag() });
  packedWritten();
  return JSON.parse(t) as string[];
}


/**
 * Die zuletzt gewählte Wechselwoche je Plan — nur auf DIESEM Gerät.
 *
 * Wer am Montag auf „Woche B" stellt, will am Dienstag nicht wieder Woche A
 * sehen. Die Wahl ist eine Ansicht, keine Aussage über den Plan: sie reist
 * nicht, und abgelegt wird nur „B" (A ist der Normalfall, ein leerer Speicher
 * heisst A).
 */
const CHOSEN_WEEK_KEY = localKey("aregoland_timetable_week", {
  stays: "device",
  why: "Welche Wechselwoche (A/B) dieses Gerät je Stundenplan zuletzt zeigte — reine Ansicht, nie verschickt.",
});
void CHOSEN_WEEK_KEY;

/** Die Woche, die dieses Gerät für den Plan zuletzt zeigte (ohne Wahl: A; nur eigene Einträge, 4003c). */
export function chosenTimetableWeek(planId: string): TimetableWeek {
  return circleRead<TimetableWeek>("groupTimetable", { q: "week", planId });
}

/** Die gezeigte Woche merken. `false` = nicht abgelegt (die Ansicht wechselt trotzdem). */
export function setChosenTimetableWeek(planId: string, week: TimetableWeek): boolean {
  return circleAct<boolean>("groupTimetable", { op: "setWeek", planId, week });
}

/** Wie der Plan auf diesem Gerät aussieht (4123). */
export type TimetableView = "timeline" | "pictures" | "week";

/**
 * Die Ansicht je Plan — nur auf DIESEM Gerät (4123). Mia sieht auf ihrem
 * Tablet den Bilderweg, Emma die Zeitleiste; was einer einstellt, ändert bei
 * den anderen nichts. Abgelegt wird nur, was nicht die Zeitleiste ist (jeder
 * Plan fängt mit ihr an, ein leerer Speicher heißt Zeitleiste).
 */
const VIEW_KEY = localKey("aregoland_timetable_view", {
  stays: "device",
  why: "Welche Stundenplan-Ansicht dieses Gerät je Plan zeigt (Bilderweg, Zeitleiste, Woche) — reine Ansicht, nie verschickt.",
});

export const VIEW_EVENT = "aregoland-timetable-view-changed";

// 4013g (N2, 3642s): the view record is the core's (`group_timetable.rs`,
// part `groupTimetable`, beside the packed ticks and the chosen week): only
// `pictures` and `week` count, the timeline is stored as nothing. The event
// stays here.
void VIEW_KEY;

/** An entry „Aus PDF eintragen" found (5186): kind as an own entry has it, `present` = already in the plan. */
export interface TimetableFoundEntry {
  name: string;
  kind: TimetableFreeDay["kind"];
  /** `YYYY-MM-DD` */
  from: string;
  to: string;
  present: boolean;
}

/** What already stands in the plan, for `timetableEntriesFromText`: a span and whether it is school-free. */
export interface TimetableTakenSpan {
  from: string;
  to: string;
  free: boolean;
}

/**
 * The entries of „Ferien und Termine" a school's text names (5186, core
 * `timetable_text`): dates, ranges, the school year deciding a missing year,
 * the kind by the name, and which already stand in the plan (`taken`).
 * `today` is the device's day. Pure — nothing is written.
 */
export function timetableEntriesFromText(text: string, today: string, taken: TimetableTakenSpan[]): TimetableFoundEntry[] {
  return circleRead<TimetableFoundEntry[]>("groupTimetable", { q: "fromText", text, today, taken: JSON.stringify(taken) });
}

/** Die Ansicht dieses Geräts für einen Plan (ohne Wahl: Zeitleiste). */
export function timetableView(planId: string): TimetableView {
  return circleRead<TimetableView>("groupTimetable", { q: "view", planId });
}

/** Die Ansicht merken. `false` = nicht abgelegt (die Ansicht wechselt trotzdem). */
export function setTimetableView(planId: string, view: TimetableView): boolean {
  const ok = circleAct<boolean>("groupTimetable", { op: "setView", planId, view });
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(VIEW_EVENT)); } catch { /* noop */ }
  }
  return ok;
}

/** Die gemerkten Ansichten weggeräumter Pläne mitnehmen (**R6**). */
export function forgetViews(ids: string[]): void {
  circleAct<null>("groupTimetable", { op: "forgetViews", ids });
}

/**
 * Alle Stundenpläne einer Gruppe LOKAL wegräumen — hart, ohne Fanout und ohne
 * `deleted`-Marke: Aufräumen beim eigenen Austritt (11.26), kein „für alle
 * löschen". Die Häkchen und gemerkten Wochen dieser Pläne gehen mit (**R6**).
 * Wartende Stände dieser Gruppe fliegen aus allen Outboxen.
 */
export function removeGroupTimetableLocal(groupId: string): void {
  // The record half is the core's (cards module): before it stands, it
  // follows once it does, in call order (see `removeGroupPinboardLocal`); the
  // queues are cleared now.
  if (cardsReady()) removeGroupRecordsLocal(groupId);
  else void whenCards().then(() => removeGroupRecordsLocal(groupId)).catch((err: unknown) => console.warn("[group-timetable] group clean-up failed", err));
  for (const roomId of listTimetablePendingRooms()) {
    const items = loadTimetablePending(roomId);
    const keep = items.filter((p) => p.groupId !== groupId);
    if (keep.length !== items.length) writeTimetablePending(roomId, keep);
  }
}

function removeGroupRecordsLocal(groupId: string): void {
  const done = circleAct<{ gone: string; packed: boolean }>("groupTimetable", { op: "removeGroup", groupId, day: heutigerTag() });
  if (done.packed) packedWritten();
  // Nicht abgelegt ⇒ die Pläne stehen noch (2950c): keine Lösch-Notiz — the
  // core answers none gone then.
  const gone = JSON.parse(done.gone) as TimetablePlan[];
  if (gone.length === 0) return;
  forgetViews(gone.map((p) => p.id));
  notify();
  // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
  // ohne sie böte ein Schwestergerät seinen Bestand beim nächsten Treffen an,
  // und die Pläne der verlassenen Gruppe lägen hier wieder als unsichtbare
  // Waisen (**R6**).
  if (!applyingSynced) for (const p of gone) syncRemove(POT_TIMETABLE, p.id);
}

/**
 * Die Stundenpläne einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupTimetableLocal}: derselbe Bestand, nur unter einer anderen
 * Gruppe. Liefert die Zahl der umgeschriebenen Einträge.
 *
 * Die Warteschlangen ziehen NICHT mit um — ein dort wartender Eintrag ginge an
 * eine Gruppe, die der Empfänger noch nicht hat, und fiele dort fail-closed
 * durch. Sie werden mit der alten Kennung geräumt (`purgeGroupContentLocal`
 * läuft im Anschluss an den Umzug). Die ausgelagerten Bild-Bytes hängen an der
 * PLAN-Id, nicht an der Gruppe — sie bleiben liegen.
 */
export function moveGroupTimetableLocal(from: string, to: string): number {
  // Before the cards module stands, the move follows once it does (in call
  // order, see `removeGroupPinboardLocal`); the count is then 0.
  if (!cardsReady()) {
    void whenCards().then(() => { moveGroupRecordsLocal(from, to); }).catch((err: unknown) => console.warn("[group-timetable] group move failed", err));
    return 0;
  }
  return moveGroupRecordsLocal(from, to);
}

function moveGroupRecordsLocal(from: string, to: string): number {
  // Nicht abgelegt ⇒ nicht umgezogen (2950c) — the core answers 0 then.
  const done = circleAct<{ n: number; moved: string }>("groupTimetable", { op: "move", from, to });
  if (done.n === 0) return 0;
  notify();
  if (!applyingSynced) for (const p of JSON.parse(done.moved) as TimetablePlan[]) mirrorTimetablePlan(p);
  return done.n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Einen Plan LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout; seine Häkchen und seine Woche mit. */
function dropTimetablePlanLocal(id: string): boolean {
  const done = circleAct<{ ok: boolean; packed: boolean }>("groupTimetable", { op: "drop", id: jsonOrNull(id), day: heutigerTag() });
  if (done.packed) packedWritten();
  if (!done.ok) return false;
  forgetViews([id]);
  notify();
  return true;
}


/** Der jüngste Stempel eines Plans — Kopf-Felder, Zeilen, Stunden, Wochentage. */
function timetableStamp(plan: TimetablePlan): string {
  let at = plan?.nameUpdatedAt ?? "";
  for (const cand of [plan?.settingsUpdatedAt, plan?.imageUpdatedAt, plan?.deletedAt, plan?.spaceLink?.updatedAt]) {
    if ((cand ?? "") > at) at = cand ?? "";
  }
  for (const s2 of plan?.slots ?? []) if ((s2.updatedAt ?? "") > at) at = s2.updatedAt ?? "";
  for (const l of plan?.lessons ?? []) if ((l.updatedAt ?? "") > at) at = l.updatedAt ?? "";
  for (const d of plan?.days ?? []) if ((d.updatedAt ?? "") > at) at = d.updatedAt ?? "";
  for (const f of plan?.subjects ?? []) if ((f?.updatedAt ?? "") > at) at = f.updatedAt ?? "";
  // 4234: the chain's head, the holidays' state and the lists by id / date.
  for (const cand of [plan?.chainUpdatedAt, plan?.holidayStateUpdatedAt]) if ((cand ?? "") > at) at = cand ?? "";
  for (const list of [plan?.freeDays, plan?.schoolDays, plan?.schoolBreaks, plan?.sickDays, plan?.links]) {
    for (const x of list ?? []) if ((x?.updatedAt ?? "") > at) at = x.updatedAt ?? "";
  }
  return at || plan?.createdAt || "";
}

let timetableSyncWired = false;

/**
 * Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen.
 * The records are the core's (cards module): the pot is registered once it
 * stands, as for the polls.
 */
export function initTimetableSync(): void {
  if (timetableSyncWired) return;
  timetableSyncWired = true;
  void whenCards().then(wireTimetableSync);
}

function wireTimetableSync(): void {
  registerSyncPot<TimetablePlan>({
    pot: POT_TIMETABLE,
    idOf: (p) => p?.id ?? "",
    // Kein `updatedAt` am Kopf: der Plan trägt seine Stempel je Feld und je
    // Zeile. Genommen wird der jüngste, den er trägt.
    updatedAtOf: (p) => timetableStamp(p),
    applyUpsert: (p) => applySyncedTimetablePlan(p),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropTimetablePlanLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => readAll(),
  });
  syncBackfillOnce(POT_TIMETABLE, () => readAll());
}
