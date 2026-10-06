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
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { dropLocal, listLocalKeys, readLocal, readLocalList, placeLocal, placeLocalList, writeLocal, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";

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

const PLAN_KEY = localKey("aregoland_group_timetable", { travels: "pot", pot: "timetable_plan" });
/** Deckel; gekürzt wird zuerst bei gelöschten Plänen (2950c). */
const PLAN_CAP = 60;
/** Gelöschte Pläne, die so alt sind, fallen weg (2950c). */
const TOMBSTONE_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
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
  return readLocalList<TimetablePlan>(PLAN_KEY);
}

/**
 * Hat dieses Gerät den Stand übernommen? (Muster 1889x, `pocket-money.ts`.)
 * Ein Stand auf dem Nachhol-Brett ist DA — `readLocalList` liest ihn — und muss
 * darum auch an die Gruppe gehen; nur `nowhere` heißt „nicht übernommen" (2950c).
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

/**
 * Auf den Deckel kürzen (2950c): alte gelöschte Pläne fallen weg, dann die
 * übrigen gelöschten (älteste zuerst), erst danach die ältesten.
 */
function trimToCap(plans: TimetablePlan[]): TimetablePlan[] {
  const cutoff = Date.now() - TOMBSTONE_KEEP_MS;
  let rest = plans.filter((p) => !(p?.deleted && areaStampMs(p.deletedAt) < cutoff));
  if (rest.length <= PLAN_CAP) return rest;
  const marks = rest.filter((p) => p?.deleted).sort((a, b) => areaStampMs(a.deletedAt) - areaStampMs(b.deletedAt));
  const dropMarks = new Set(marks.slice(0, rest.length - PLAN_CAP));
  rest = rest.filter((p) => !dropMarks.has(p));
  return rest.slice(-PLAN_CAP);
}

/** Ablegen — `false` heisst, die Plaene liegen NIRGENDS (1409g, 1889x). */
function writeAll(plans: TimetablePlan[]): boolean {
  return heldOnDevice(placeLocal(PLAN_KEY, JSON.stringify(trimToCap(plans))));
}

/** Dasselbe Konto? Gleiche Kennung oder belegt zusammengehörig. */
function sameAccount(a: string, b: string): boolean {
  return !!a && !!b && (a === b || isSenderAccountProven(a, b));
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
  return readAll()
    .filter((p) => p.groupId === groupId && !p.deleted)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

/** Zahl der sichtbaren Pläne — fürs Aktivitäts-Signal des Bereichs. */
export function timetablePlanCount(groupId: string): number {
  return readAll().filter((p) => p.groupId === groupId && !p.deleted).length;
}

// ── Ändern ───────────────────────────────────────────────────────────────────

/** Interne Mutation; schreibt + notify + liefert den neuen Plan. */
function mutatePlan(planId: string, fn: (p: TimetablePlan) => TimetablePlan): TimetablePlan | null {
  const all = readAll();
  const idx = all.findIndex((p) => p.id === planId);
  if (idx < 0) return null;
  const next = fn(all[idx]);
  all[idx] = next;
  // Erst ablegen, dann melden (1409g): der Aufrufer faechert die Rueckgabe.
  if (!writeAll(all)) return null;
  notify();
  return next;
}

/** Neuen Plan anlegen (liefert die Wire-Form für den Fanout). */
export function createTimetablePlan(
  groupId: string,
  name: string,
  me: { deviceId: string },
  opts?: { alternating?: boolean; slots?: TimetableSlot[] },
): TimetablePlan | null {
  const stamp = now();
  const plan: TimetablePlan = {
    id: rid("tt"),
    groupId,
    name: name.trim() || "—",
    nameUpdatedAt: stamp,
    source: "own",
    alternating: opts?.alternating === true,
    settingsUpdatedAt: stamp,
    slots: opts?.slots ?? defaultTimetableSlots(),
    lessons: [],
    createdBy: me.deviceId,
    createdAt: stamp,
  };
  const all = readAll();
  // Über dem Deckel wird nichts still verdrängt (2950c).
  if (all.filter((p) => !p?.deleted).length >= PLAN_CAP) return null;
  all.push(plan);
  if (!writeAll(all)) return null;
  notify();
  return plan;
}

/** Namen des Plans ändern. */
export function renameTimetablePlan(planId: string, name: string): TimetablePlan | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  return mutatePlan(planId, (p) => ({ ...p, name: trimmed, nameUpdatedAt: now() }));
}

/** Quelle und/oder Wechselwochen setzen (die Plan-Einstellungen, ein Stempel). */
export function setTimetableSettings(
  planId: string,
  patch: { source?: TimetableSource; alternating?: boolean },
): TimetablePlan | null {
  return mutatePlan(planId, (p) => ({
    ...p,
    source: patch.source ?? p.source,
    alternating: patch.alternating ?? p.alternating,
    settingsUpdatedAt: now(),
  }));
}

/** Das ganze Zeitraster ersetzen (die Maske gibt es am Stück zurück). */
export function setTimetableSlots(planId: string, slots: TimetableSlot[]): TimetablePlan | null {
  const stamp = now();
  return mutatePlan(planId, (p) => {
    const bleibt = new Set(slots.map((s) => s.id));
    // Übernommene Zeilen (`src: "space"`) gehen die Maske nichts an — sie
    // gehören dem Haus. Ohne diese Grenze würde ein Speichern der Maske das
    // Haus-Raster wegmarkieren, und der Plan stünde beim Zurückschalten leer da.
    const fremd = p.slots.filter((s) => !vonHerkunft(s, "own"));
    // Weggenommene Zeilen werden MARKIERT, nicht entfernt — sonst brächte ein
    // Nachzügler aus der Outbox sie zurück, und die Stunden daran hingen wieder
    // an einer Zeile, die es nicht mehr geben soll.
    const alt = p.slots
      .filter((s) => vonHerkunft(s, "own") && !bleibt.has(s.id))
      .map((s) => (s.removed ? s : { ...s, removed: true, updatedAt: stamp }));
    const neu = slots.map((s) => {
      const vorher = p.slots.find((x) => x.id === s.id);
      const gleich =
        vorher &&
        vorher.label === s.label &&
        vorher.from === s.from &&
        vorher.to === s.to &&
        !!vorher.isBreak === !!s.isBreak &&
        !vorher.removed;
      // Nur wirklich Geändertes bekommt einen neuen Stempel: sonst überschriebe
      // ein Aufmachen-und-Speichern ohne Änderung die Zeile eines anderen.
      return gleich ? vorher : { ...s, src: undefined, removed: undefined, updatedAt: stamp };
    });
    // Über eine Map statt über drei aneinandergehängte Listen: so kann keine
    // Zeile zweimal im Ergebnis landen, egal wie die Filter oben stehen.
    const zusammen = new Map<string, TimetableSlot>();
    for (const s of [...fremd, ...alt, ...neu]) zusammen.set(s.id, s);
    return { ...p, slots: Array.from(zusammen.values()) };
  });
}

/**
 * Eine Stunde setzen — neu oder ändernd.
 *
 * `applyToSubject`: dieselbe Änderung auf ALLE Stunden mit demselben Fach
 * anwenden. Aras denkt in Fächern („z.B. bei Schwimmen oder Sport"), und wer
 * Schwimmen zweimal die Woche hat, soll das Schwimmzeug nicht zweimal eintippen.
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
  const subject = lesson.subject.trim();
  if (!subject) return null;
  const stamp = now();
  const bring = (lesson.bring ?? []).map((b) => b.trim()).filter(Boolean);
  return mutatePlan(planId, (p) => {
    // Nur EIGENE Stunden: eine übernommene gehört dem Haus und wird hier weder
    // geändert noch aus Versehen getroffen, wenn sie zufällig in derselben Zelle
    // liegt (die Zellen sind bei Haus-Quelle ohnehin nur anzeigend).
    const treffer = lesson.id
      ? p.lessons.find((l) => l.id === lesson.id && vonHerkunft(l, "own"))
      : p.lessons.find(
          (l) =>
            !l.removed &&
            vonHerkunft(l, "own") &&
            l.weekday === lesson.weekday &&
            l.slotId === lesson.slotId &&
            (l.week ?? null) === (lesson.week ?? null),
        );
    if (lesson.id && !treffer) return p;
    const gesetzt: TimetableLesson = {
      id: treffer?.id ?? rid("tl"),
      weekday: lesson.weekday,
      slotId: lesson.slotId,
      week: p.alternating ? lesson.week : undefined,
      subject,
      room: lesson.room?.trim() || undefined,
      teacher: lesson.teacher?.trim() || undefined,
      bring: bring.length > 0 ? bring : undefined,
      updatedAt: stamp,
      removed: undefined,
    };
    let lessons = treffer
      ? p.lessons.map((l) => (l.id === gesetzt.id ? gesetzt : l))
      : [...p.lessons, gesetzt];

    if (opts?.applyToSubject) {
      // Raum, Lehrkraft und die Pack-Posten wandern auf die Geschwister-Stunden
      // desselben Fachs — NICHT Tag und Zeile, die sind je Stunde eigen.
      const altesFach = treffer?.subject ?? subject;
      lessons = lessons.map((l) =>
        l.id !== gesetzt.id && !l.removed && vonHerkunft(l, "own") && l.subject === altesFach
          ? { ...l, subject, room: gesetzt.room, teacher: gesetzt.teacher, bring: gesetzt.bring, updatedAt: stamp }
          : l,
      );
    }
    return { ...p, lessons };
  });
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
  const stamp = now();
  return mutatePlan(planId, (p) => ({
    ...p,
    image: image
      ? { attachmentId: image.attachmentId, mime: image.mime, name: image.name.trim() || "—" }
      : undefined,
    imageUpdatedAt: stamp,
  }));
}

/** Schluss-Zeit und Pack-Posten eines Wochentags am Bild-Plan setzen. */
export function setTimetableDay(
  planId: string,
  weekday: number,
  patch: { endTime?: string; bring?: string[] },
): TimetablePlan | null {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 4) return null;
  const stamp = now();
  const bring = (patch.bring ?? []).map((b) => b.trim()).filter(Boolean);
  return mutatePlan(planId, (p) => {
    const tag: TimetableDay = {
      weekday,
      endTime: patch.endTime?.trim() || undefined,
      bring: bring.length > 0 ? bring : undefined,
      updatedAt: stamp,
    };
    const rest = (p.days ?? []).filter((d) => d.weekday !== weekday);
    return { ...p, days: [...rest, tag] };
  });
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
  const stamp = now();
  const brauchbar = lessons.filter(
    (e) =>
      e && typeof e.id === "string" && typeof e.subject === "string" && e.subject.trim() !== "" &&
      Number.isInteger(e.weekday) && e.weekday >= 1 && e.weekday <= 5 &&
      typeof e.startTime === "string" && typeof e.endTime === "string",
  );

  // Raster aus den Zeiten ableiten: das Haus setzt jede Stunde einzeln, hier
  // hängen die Zeiten am Raster. Gleiche Zeitspanne = eine Zeile.
  const spannen: string[] = [];
  for (const e of brauchbar) {
    const key = `${e.startTime}-${e.endTime}`;
    if (!spannen.includes(key)) spannen.push(key);
  }
  spannen.sort();
  const slotId = (key: string) => `tts-${link.spaceId}-${key}`;
  const neueSlots: TimetableSlot[] = spannen.map((key, i) => {
    const [from, to] = key.split("-");
    return { id: slotId(key), label: `${i + 1}. Stunde`, from, to, src: "space", updatedAt: stamp };
  });

  const neueLessons: TimetableLesson[] = brauchbar.map((e) => ({
    id: `ttx-${link.spaceId}-${e.id}`,
    weekday: e.weekday - 1, // Haus zählt Montag als 1, hier ist Montag die 0.
    slotId: slotId(`${e.startTime}-${e.endTime}`),
    subject: e.subject.trim(),
    room: link.withDetails ? e.room?.trim() || undefined : undefined,
    teacher: link.withDetails ? e.teacherName?.trim() || undefined : undefined,
    src: "space",
    status: e.status === "cancelled" || e.status === "substitution" ? e.status : undefined,
    substituteTeacher: link.withDetails ? e.substituteTeacherName?.trim() || undefined : undefined,
    substituteRoom: link.withDetails ? e.substituteRoom?.trim() || undefined : undefined,
    statusNote: e.statusNote?.trim() || undefined,
    updatedAt: stamp,
  }));

  return mutatePlan(planId, (p) => {
    const eigeneS = p.slots.filter((x) => vonHerkunft(x, "own"));
    const eigeneL = p.lessons.filter((x) => vonHerkunft(x, "own"));
    const kommtS = new Set(neueSlots.map((x) => x.id));
    const kommtL = new Set(neueLessons.map((x) => x.id));

    // Nur wirklich Geändertes bekommt einen neuen Stempel — sonst überschriebe
    // ein zweites Holen ohne Änderung den Stand eines anderen Geräts.
    const gleichS = (a: TimetableSlot, b: TimetableSlot) =>
      a.label === b.label && a.from === b.from && a.to === b.to && !a.removed;
    const gleichL = (a: TimetableLesson, b: TimetableLesson) =>
      a.subject === b.subject && a.weekday === b.weekday && a.slotId === b.slotId &&
      (a.room ?? "") === (b.room ?? "") && (a.teacher ?? "") === (b.teacher ?? "") &&
      (a.status ?? "") === (b.status ?? "") &&
      (a.substituteTeacher ?? "") === (b.substituteTeacher ?? "") &&
      (a.substituteRoom ?? "") === (b.substituteRoom ?? "") &&
      (a.statusNote ?? "") === (b.statusNote ?? "") && !a.removed;

    const slots = [
      ...eigeneS,
      ...neueSlots.map((n) => {
        const vor = p.slots.find((x) => x.id === n.id);
        return vor && gleichS(vor, n) ? vor : n;
      }),
      // Was das Haus nicht mehr schickt, ist dort gestrichen worden.
      ...p.slots
        .filter((x) => !vonHerkunft(x, "own") && !kommtS.has(x.id))
        .map((x) => (x.removed ? x : { ...x, removed: true, updatedAt: stamp })),
    ];
    const lessons = [
      ...eigeneL,
      ...neueLessons.map((n) => {
        const vor = p.lessons.find((x) => x.id === n.id);
        return vor && gleichL(vor, n) ? vor : n;
      }),
      ...p.lessons
        .filter((x) => !vonHerkunft(x, "own") && !kommtL.has(x.id))
        .map((x) => (x.removed ? x : { ...x, removed: true, updatedAt: stamp })),
    ];
    return {
      ...p,
      slots,
      lessons,
      source: "space",
      settingsUpdatedAt: stamp,
      spaceLink: {
        spaceId: link.spaceId,
        spaceName: link.spaceName.trim() || "—",
        withDetails: link.withDetails === true,
        updatedAt: stamp,
      },
    };
  });
}

/** Eine Stunde streichen (removed-LWW-Marke). */
export function removeTimetableLesson(planId: string, lessonId: string): TimetablePlan | null {
  const stamp = now();
  return mutatePlan(planId, (p) => ({
    ...p,
    lessons: p.lessons.map((l) =>
      l.id === lessonId && vonHerkunft(l, "own") ? { ...l, removed: true, updatedAt: stamp } : l,
    ),
  }));
}

/** Einen ganzen Plan löschen (deleted-LWW-Marke). */
export function removeTimetablePlan(planId: string): TimetablePlan | null {
  return mutatePlan(planId, (p) => ({ ...p, deleted: true, deletedAt: now() }));
}

// ── Empfang ──────────────────────────────────────────────────────────────────

function sanitizeSlots(raw: unknown): TimetableSlot[] {
  if (!Array.isArray(raw)) return [];
  const out: TimetableSlot[] = [];
  for (const s of raw) {
    if (
      s && typeof s.id === "string" && typeof s.label === "string" &&
      typeof s.from === "string" && typeof s.to === "string" && isAcceptableAreaStamp(s.updatedAt)
    ) {
      out.push({
        id: s.id,
        label: s.label,
        from: s.from,
        to: s.to,
        isBreak: s.isBreak === true ? true : undefined,
        src: s.src === "space" ? "space" : undefined,
        updatedAt: s.updatedAt,
        removed: s.removed === true ? true : undefined,
      });
    }
  }
  return out;
}

function sanitizeLessons(raw: unknown): TimetableLesson[] {
  if (!Array.isArray(raw)) return [];
  const out: TimetableLesson[] = [];
  for (const l of raw) {
    if (
      l && typeof l.id === "string" && typeof l.slotId === "string" &&
      typeof l.subject === "string" && isAcceptableAreaStamp(l.updatedAt) &&
      Number.isInteger(l.weekday) && l.weekday >= 0 && l.weekday <= 4
    ) {
      out.push({
        id: l.id,
        weekday: l.weekday,
        slotId: l.slotId,
        week: l.week === "A" || l.week === "B" ? l.week : undefined,
        subject: l.subject,
        room: typeof l.room === "string" ? l.room : undefined,
        teacher: typeof l.teacher === "string" ? l.teacher : undefined,
        bring: Array.isArray(l.bring) ? l.bring.filter((b: unknown) => typeof b === "string") : undefined,
        src: l.src === "space" ? "space" : undefined,
        status: l.status === "cancelled" || l.status === "substitution" ? l.status : undefined,
        substituteTeacher: typeof l.substituteTeacher === "string" ? l.substituteTeacher : undefined,
        substituteRoom: typeof l.substituteRoom === "string" ? l.substituteRoom : undefined,
        statusNote: typeof l.statusNote === "string" ? l.statusNote : undefined,
        updatedAt: l.updatedAt,
        removed: l.removed === true ? true : undefined,
      });
    }
  }
  return out;
}

function sanitizeDays(raw: unknown): TimetableDay[] {
  if (!Array.isArray(raw)) return [];
  const out: TimetableDay[] = [];
  for (const d of raw) {
    if (
      d && Number.isInteger(d.weekday) && d.weekday >= 0 && d.weekday <= 4 &&
      isAcceptableAreaStamp(d.updatedAt) && !out.some((x) => x.weekday === d.weekday)
    ) {
      out.push({
        weekday: d.weekday,
        endTime: typeof d.endTime === "string" ? d.endTime : undefined,
        bring: Array.isArray(d.bring) ? d.bring.filter((b: unknown) => typeof b === "string") : undefined,
        updatedAt: d.updatedAt,
      });
    }
  }
  return out;
}

function sanitizeImage(raw: unknown): TimetableImage | undefined {
  const i = raw as TimetableImage | undefined;
  if (!i || typeof i.attachmentId !== "string" || !i.attachmentId) return undefined;
  return {
    attachmentId: i.attachmentId,
    mime: typeof i.mime === "string" ? i.mime : "image/jpeg",
    name: typeof i.name === "string" && i.name.trim() ? i.name : "—",
  };
}

function sanitizeSpaceLink(raw: unknown): TimetableSpaceLink | undefined {
  const l = raw as TimetableSpaceLink | undefined;
  if (!l || typeof l.spaceId !== "string" || !l.spaceId || !isAcceptableAreaStamp(l.updatedAt)) return undefined;
  return {
    spaceId: l.spaceId,
    spaceName: typeof l.spaceName === "string" && l.spaceName.trim() ? l.spaceName : "—",
    withDetails: l.withDetails === true,
    updatedAt: l.updatedAt,
  };
}

/**
 * Der reine MERGE — je Feld ein eigener Stempel (Name, Einstellungen, Bild,
 * Haus-Verweis, Löschung) und Union nach Id für Raster-Zeilen, Einträge und
 * Wochentage. Herausgelöst (1655), damit der Weg vom Kontakt und der Weg vom
 * eigenen Gerät dieselbe Zusammenführung benutzen: ein „neuester Stempel
 * gewinnt" über den ganzen Plan würde beim Zusammenführen zweier Geräte eine
 * Stunde wegwerfen, die nur auf einem eingetragen wurde.
 *
 * `sender` (2950c) ist der belegte Absender, wenn der Stand von einem MITGLIED
 * kommt (`undefined` = vom eigenen Gerät über den Verteiler). Den Plan pflegen
 * alle Mitglieder gemeinsam; LÖSCHEN darf aber nur der Ersteller (Konto) — wie
 * es die Oberfläche anbietet —, und kein Plan wechselt über die gleiche Kennung
 * die Gruppe. Für alle Wege: Stempel gültig und nicht zu weit voraus.
 */
function mergeIncomingTimetablePlan(incoming: TimetablePlan, sender?: string): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  const stampOrEmpty = (x: unknown): string => (isAcceptableAreaStamp(x) ? x : "");
  const clean: TimetablePlan = {
    id: incoming.id,
    groupId: incoming.groupId,
    name: typeof incoming.name === "string" ? incoming.name.slice(0, 200) : "—",
    nameUpdatedAt: stampOrEmpty(incoming.nameUpdatedAt),
    source:
      incoming.source === "image" || incoming.source === "space" || incoming.source === "own"
        ? incoming.source
        : "own",
    alternating: incoming.alternating === true,
    settingsUpdatedAt: stampOrEmpty(incoming.settingsUpdatedAt),
    slots: sanitizeSlots(incoming.slots),
    lessons: sanitizeLessons(incoming.lessons),
    image: sanitizeImage(incoming.image),
    imageUpdatedAt: isAcceptableAreaStamp(incoming.imageUpdatedAt) ? incoming.imageUpdatedAt : undefined,
    days: sanitizeDays(incoming.days),
    spaceLink: sanitizeSpaceLink(incoming.spaceLink),
    createdBy: typeof incoming.createdBy === "string" ? incoming.createdBy : "",
    createdAt: isAcceptableAreaStamp(incoming.createdAt) ? incoming.createdAt : now(),
    deleted: incoming.deleted === true && isAcceptableAreaStamp(incoming.deletedAt) ? true : undefined,
    deletedAt: incoming.deleted === true && isAcceptableAreaStamp(incoming.deletedAt) ? incoming.deletedAt : undefined,
  };
  const fromMember = sender !== undefined;
  const all = readAll();
  const idx = all.findIndex((p) => p.id === clean.id);
  if (idx < 0) {
    // Ein NEUER Plan darf von jedem Mitglied mitkommen (er wird gemeinsam
    // gepflegt) — als gelöscht aber nur vom Ersteller.
    if (fromMember && clean.deleted && !sameAccount(clean.createdBy, sender)) return false;
    all.push(clean);
    if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
    notify();
    return true;
  }
  const local = all[idx];
  if (fromMember && local.groupId !== clean.groupId) return false;

  const nameNeuer = isAreaStampNewer(clean.nameUpdatedAt, local.nameUpdatedAt);
  const settingsNeuer = isAreaStampNewer(clean.settingsUpdatedAt, local.settingsUpdatedAt);
  // Löschen nur vom Konto des Erstellers (2950c).
  const delNeuer = (!fromMember || sameAccount(local.createdBy, sender)) && isAreaStampNewer(clean.deletedAt, local.deletedAt);
  // Das Bild hängt am eigenen Stempel: ein WEGGENOMMENES Bild ist `undefined`
  // und hätte sonst nichts, womit es sich gegen das alte durchsetzen könnte.
  const bildNeuer = isAreaStampNewer(clean.imageUpdatedAt, local.imageUpdatedAt);
  const hausNeuer = isAreaStampNewer(clean.spaceLink?.updatedAt, local.spaceLink?.updatedAt);

  // Raster-Zeilen und Einträge: Union nach Id, je Stück LWW über updatedAt.
  const slots = new Map<string, TimetableSlot>();
  for (const s of local.slots) slots.set(s.id, s);
  for (const s of clean.slots) {
    const cur = slots.get(s.id);
    if (!cur || isAreaStampNewer(s.updatedAt, cur.updatedAt)) slots.set(s.id, s);
  }
  const lessons = new Map<string, TimetableLesson>();
  for (const l of local.lessons) lessons.set(l.id, l);
  for (const l of clean.lessons) {
    const cur = lessons.get(l.id);
    if (!cur || isAreaStampNewer(l.updatedAt, cur.updatedAt)) lessons.set(l.id, l);
  }
  // Die Wochentage des Bild-Plans: je Tag ein eigener Stempel, damit zwei
  // Menschen an verschiedenen Tagen gleichzeitig eintragen können.
  const days = new Map<number, TimetableDay>();
  for (const d of local.days ?? []) days.set(d.weekday, d);
  for (const d of clean.days ?? []) {
    const cur = days.get(d.weekday);
    if (!cur || isAreaStampNewer(d.updatedAt, cur.updatedAt)) days.set(d.weekday, d);
  }

  all[idx] = {
    ...local,
    name: nameNeuer ? clean.name : local.name,
    nameUpdatedAt: nameNeuer ? clean.nameUpdatedAt : local.nameUpdatedAt,
    source: settingsNeuer ? clean.source : local.source,
    alternating: settingsNeuer ? clean.alternating : local.alternating,
    settingsUpdatedAt: settingsNeuer ? clean.settingsUpdatedAt : local.settingsUpdatedAt,
    deleted: delNeuer ? clean.deleted : local.deleted,
    deletedAt: delNeuer ? clean.deletedAt : local.deletedAt,
    image: bildNeuer ? clean.image : local.image,
    imageUpdatedAt: bildNeuer ? clean.imageUpdatedAt : local.imageUpdatedAt,
    spaceLink: hausNeuer ? clean.spaceLink : local.spaceLink,
    slots: Array.from(slots.values()),
    lessons: Array.from(lessons.values()),
    days: Array.from(days.values()),
  };
  if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/**
 * Can `sender` NEVER place this plan? (2950c) — a known id from another group.
 * Sending it again changes nothing.
 */
export function isTimetablePlanRefused(incoming: TimetablePlan, sender: string): boolean {
  void sender;
  const local = readAll().find((p) => p.id === incoming?.id);
  return !!local && local.groupId !== incoming.groupId;
}

/**
 * A plan this device does not hold yet that arrives already deleted, from
 * someone who is not its creator (2950x) — a member passing on the creator's
 * deletion before the plan reached here. Not taken now, but NOT refused: it
 * places once the creator's plan is stored.
 */
export function timetablePlanWaitsForCreator(incoming: TimetablePlan, sender: string): boolean {
  if (readAll().some((p) => p.id === incoming?.id)) return false;
  return incoming?.deleted === true && !sameAccount(typeof incoming.createdBy === "string" ? incoming.createdBy : "", sender);
}

/**
 * Eingehenden Plan eines MITGLIEDS übernehmen — PRO FELD, PRO RASTER-ZEILE und
 * PRO EINTRAG per LWW. Die Leitungs-/Mitglieds-Bindung prüft der Aufrufer
 * (use-p2p-handlers); `senderDeviceId` ist der dort belegte Absender, an ihm
 * hängt das Lösch-Recht (2950c). Liefert true, wenn der Plan danach so dasteht.
 */
export function applyReceivedTimetablePlan(incoming: TimetablePlan, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  if (!mergeIncomingTimetablePlan(incoming, senderDeviceId)) return false;
  // Auch ein FREMDER Plan geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`) — gespiegelt wird der zusammengeführte Stand, nicht
  // das eingegangene Paket: sonst verlöre das Zweitgerät meine eigenen Stunden.
  mirrorTimetablePlan(readAll().find((p) => p.id === incoming?.id) ?? null);
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 */
export function applySyncedTimetablePlan(incoming: TimetablePlan): boolean {
  return mergeIncomingTimetablePlan(incoming);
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

/**
 * Alle Stundenpläne einer Gruppe LOKAL wegräumen — hart, ohne Fanout und ohne
 * `deleted`-Marke: Aufräumen beim eigenen Austritt (11.26), kein „für alle
 * löschen". Wartende Stände dieser Gruppe fliegen aus allen Outboxen.
 */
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

export const PACKED_EVENT = "aregoland-timetable-packed-changed";

/** Der heutige Tag als `YYYY-MM-DD` in der Zeit des Geräts. */
export function heutigerTag(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type PackedStore = { tag: string; items: Record<string, string[]> };

function readPacked(): PackedStore {
  const heute = heutigerTag();
  try {
    const raw = JSON.parse(readLocal(PACKED_KEY) ?? "null");
    // Ein anderer Tag wird nicht gelesen, sondern verworfen — nicht erst beim
    // Schreiben. Sonst überlebte das Häkchen von gestern genau so lange, bis
    // jemand heute etwas anhakt.
    // Ein Stand von gestern bleibt auch nicht auf der Platte liegen (2950c):
    // bis dahin stand er dort, bis jemand heute wieder etwas anhakte.
    if (raw && typeof raw === "object" && raw.tag !== heute) dropLocal(PACKED_KEY);
    if (raw && typeof raw === "object" && raw.tag === heute && raw.items && typeof raw.items === "object") {
      const items: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(raw.items)) {
        if (Array.isArray(v)) items[k] = v.filter((x): x is string => typeof x === "string");
      }
      return { tag: heute, items };
    }
  } catch { /* kaputt = leer */ }
  return { tag: heute, items: {} };
}

/**
 * Ablegen — `false` heisst, die Haekchen liegen NICHT so da (1409g/1409h).
 *
 * Das `try` von frueher ist weg: `writeLocal` wirft seit 1445 nicht mehr, es
 * MELDET. Ein Fangnetz um etwas, das nicht faellt, liest sich wie ein Schutz und
 * ist keiner.
 */
function writePacked(store: PackedStore): boolean {
  const written = Object.keys(store.items).length === 0
    ? (dropLocal(PACKED_KEY), true)
    : writeLocal(PACKED_KEY, JSON.stringify(store));
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(PACKED_EVENT)); } catch { /* noop */ }
  }
  return written;
}

/** Die heute abgehakten Posten eines Plans. */
export function packedToday(planId: string): string[] {
  return readPacked().items[planId] ?? [];
}

/** Einen Posten für heute abhaken oder das Häkchen wieder wegnehmen. */
export function setPacked(planId: string, item: string, packed: boolean): string[] {
  const store = readPacked();
  const cur = store.items[planId] ?? [];
  const next = packed ? (cur.includes(item) ? cur : [...cur, item]) : cur.filter((x) => x !== item);
  if (next.length === 0) delete store.items[planId];
  else store.items[planId] = next;
  // Nicht abgelegt ⇒ das Haekchen gilt nicht: die Oberflaeche bekommt den
  // unveraenderten Stand zurueck, statt eines, den nur sie kennt (1409g).
  if (!writePacked(store)) return cur;
  return next;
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

function readChosenWeeks(): Record<string, TimetableWeek> {
  try {
    const raw = JSON.parse(readLocal(CHOSEN_WEEK_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return {};
    const out: Record<string, TimetableWeek> = {};
    for (const [k, v] of Object.entries(raw)) if (v === "B") out[k] = "B";
    return out;
  } catch { return {}; /* kaputt = Woche A */ }
}

function writeChosenWeeks(store: Record<string, TimetableWeek>): boolean {
  return Object.keys(store).length === 0
    ? (dropLocal(CHOSEN_WEEK_KEY), true)
    : writeLocal(CHOSEN_WEEK_KEY, JSON.stringify(store));
}

/** Die Woche, die dieses Gerät für den Plan zuletzt zeigte (ohne Wahl: A). */
export function chosenTimetableWeek(planId: string): TimetableWeek {
  return readChosenWeeks()[planId] ?? "A";
}

/** Die gezeigte Woche merken. `false` = nicht abgelegt (die Ansicht wechselt trotzdem). */
export function setChosenTimetableWeek(planId: string, week: TimetableWeek): boolean {
  const store = readChosenWeeks();
  if ((store[planId] ?? "A") === week) return true;
  if (week === "B") store[planId] = "B";
  else delete store[planId];
  return writeChosenWeeks(store);
}

/** Die gemerkten Wochen weggeräumter Pläne vergessen (**R6**). */
function forgetChosenWeeks(planIds: string[]): void {
  const store = readChosenWeeks();
  let geaendert = false;
  for (const id of planIds) {
    if (id in store) { delete store[id]; geaendert = true; }
  }
  if (geaendert) writeChosenWeeks(store);
}

/**
 * Die Häkchen der Pläne einer Gruppe wegräumen (Austritt, **R6**).
 *
 * Der Tageswechsel räumt zwar ohnehin auf — aber erst morgen. „So lange wie
 * nötig" heisst nicht „bis Mitternacht", wenn die Gruppe schon weg ist.
 */
function removePackedForPlans(planIds: string[]): void {
  if (planIds.length === 0) return;
  forgetChosenWeeks(planIds);
  const store = readPacked();
  let geaendert = false;
  for (const id of planIds) {
    if (id in store.items) { delete store.items[id]; geaendert = true; }
  }
  if (geaendert) writePacked(store);
}

export function removeGroupTimetableLocal(groupId: string): void {
  const all = readAll();
  const gone = all.filter((p) => p.groupId === groupId);
  removePackedForPlans(gone.map((p) => p.id));
  const rest = all.filter((p) => p.groupId !== groupId);
  // Nicht abgelegt ⇒ die Pläne stehen noch (2950c): keine Lösch-Notiz.
  if (rest.length !== all.length && writeAll(rest)) {
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
    // ohne sie böte ein Schwestergerät seinen Bestand beim nächsten Treffen an,
    // und die Pläne der verlassenen Gruppe lägen hier wieder als unsichtbare
    // Waisen (**R6**).
    if (!applyingSynced) for (const p of gone) syncRemove(POT_TIMETABLE, p.id);
  }
  for (const roomId of listTimetablePendingRooms()) {
    const items = loadTimetablePending(roomId);
    const keep = items.filter((p) => p.groupId !== groupId);
    if (keep.length !== items.length) writeTimetablePending(roomId, keep);
  }
}

/**
 * Die Stundenpläne einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupTimetableLocal}: derselbe Bestand, nur unter einer anderen
 * Gruppe. Liefert die Zahl der umgeschriebenen Einträge.
 *
 * Die Warteschlangen ziehen NICHT mit um — ein dort wartender Eintrag ginge an
 * eine Gruppe, die der Empfänger noch nicht hat, und fiele dort fail-closed
 * durch. Sie werden mit der alten Kennung geräumt (`purgeGroupContentLocal`
 * läuft im Anschluss an den Umzug).
 */
export function moveGroupTimetableLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const all = readAll();
  let n = 0;
  const next = all.map((p) => (p?.groupId === from ? (n++, { ...p, groupId: to }) : p));
  if (n === 0) return 0;
  // Die ausgelagerten Bild-Bytes hängen an der PLAN-Id, nicht an der Gruppe —
  // sie bleiben unangetastet liegen und gehören danach zum umgezogenen Plan.
  if (!writeAll(next)) return 0; // nicht abgelegt ⇒ nicht umgezogen (2950c)
  notify();
  if (!applyingSynced) for (const p of next) { if (p?.groupId === to) mirrorTimetablePlan(p); }
  return n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Einen Plan LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropTimetablePlanLocal(id: string): boolean {
  const all = readAll();
  const rest = all.filter((p) => p.id !== id);
  if (rest.length === all.length) return false;
  if (!writeAll(rest)) return false;
  removePackedForPlans([id]);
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

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initTimetableSync(): void {
  if (timetableSyncWired) return;
  timetableSyncWired = true;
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
