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
import { listLocalKeys, readLocalList, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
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
  /** LWW-Stempel für Quelle + Wechselwochen (die Plan-Einstellungen). */
  settingsUpdatedAt: string;
  slots: TimetableSlot[];
  lessons: TimetableLesson[];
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
  createdBy: string;
  createdAt: string;
  deleted?: boolean;
  deletedAt?: string;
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
  why: "Warteschlange je Leitung für Stundenplan-Stände an Mitglieder.",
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

/**
 * Hat dieses Gerät den Stand übernommen? (Muster 1889x, `pocket-money.ts`.)
 * Ein Stand auf dem Nachhol-Brett ist DA; nur `nowhere` heißt „nicht
 * übernommen" (2950c). The record's writer is the core's; this one serves the
 * pending queues.
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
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
  const slots = planSlots(plan);
  const rang = new Map(slots.map((s, i) => [s.id, i]));
  return plan.lessons
    .filter((l) => !l.removed && l.weekday === weekday && vonHerkunft(l, h))
    // Ohne Woche gilt der Eintrag in beiden; mit Woche nur in seiner.
    .filter((l) => !plan.alternating || !l.week || l.week === week)
    .filter((l) => rang.has(l.slotId))
    .sort((a, b) => (rang.get(a.slotId) ?? 0) - (rang.get(b.slotId) ?? 0));
}

/** Die Stunde in einer bestimmten Zelle (Tag × Raster-Zeile), falls es eine gibt. */
export function lessonAt(
  plan: TimetablePlan,
  weekday: number,
  slotId: string,
  week: TimetableWeek,
): TimetableLesson | null {
  const h = aktiveHerkunft(plan);
  return (
    plan.lessons.find(
      (l) =>
        !l.removed &&
        l.weekday === weekday &&
        l.slotId === slotId &&
        vonHerkunft(l, h) &&
        (!plan.alternating || !l.week || l.week === week),
    ) ?? null
  );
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
    for (const b of l.bring ?? []) {
      if (b && !raus.includes(b)) raus.push(b);
    }
  }
  return raus;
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
  opts?: { alternating?: boolean; slots?: TimetableSlot[] },
): TimetablePlan | null {
  // The ids in the order the code drew them: the plan's, then the default
  // grid's. Über dem Deckel wird nichts still verdrängt (2950c) — the core
  // refuses then.
  const id = rid("tt");
  const slots = opts?.slots ?? defaultTimetableSlots();
  return written(circleAct<string | null>("groupTimetable", {
    op: "create", groupId, name, deviceId: jsonOrNull(me.deviceId), alternating: opts?.alternating === true,
    slots: jsonOrNull(slots), id,
  }));
}

/** Namen des Plans ändern. */
export function renameTimetablePlan(planId: string, name: string): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "rename", planId, name }));
}

/** Quelle und/oder Wechselwochen setzen (die Plan-Einstellungen, ein Stempel). */
export function setTimetableSettings(
  planId: string,
  patch: { source?: TimetableSource; alternating?: boolean },
): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "settings", planId, patch: jsonOrNull(patch) }));
}

/**
 * Das ganze Zeitraster ersetzen (die Maske gibt es am Stück zurück).
 * Übernommene Zeilen (`src: "space"`) gehen die Maske nichts an; weggenommene
 * werden MARKIERT; nur wirklich Geändertes bekommt einen neuen Stempel (im Kern).
 */
export function setTimetableSlots(planId: string, slots: TimetableSlot[]): TimetablePlan | null {
  return written(circleAct<string | null>("groupTimetable", { op: "slots", planId, slots: jsonOrNull(slots) }));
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
 * rows or lessons than the caps). Sending it again changes nothing.
 */
export function isTimetablePlanRefused(incoming: TimetablePlan, sender: string): boolean {
  void sender;
  return circleRead<boolean>("groupTimetable", { q: "refused", incoming: jsonOrNull(incoming) });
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
  return readLocalList<TimetablePlan>(PENDING_PREFIX + roomId);
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 20 still der älteste wartende Plan heraus. Die Schlange
 * hält je Plan nur den neuesten Stand, ist also durch den Deckel der Pläne
 * begrenzt.
 */
export function writeTimetablePending(roomId: string, items: TimetablePlan[]): boolean {
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), items));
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
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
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
