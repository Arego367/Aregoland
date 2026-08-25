/**
 * Stundenplan je Gruppe (11.28) — ein Plan je Kind, geteilt mit der Gruppe.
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
import { isSenderAccountBound } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";

/** Woher der Plan kommt. Ein Plan, drei Quellen — umschaltbar, nichts geht weg. */
export type TimetableSource = "own" | "image" | "space";

/** Wechselwoche. Ein Plan ohne Wechselwochen kennt nur „A". */
export type TimetableWeek = "A" | "B";

/** Montag = 0 … Freitag = 4. Wochenenden hat kein Stundenplan. */
export const TIMETABLE_WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"];
export const TIMETABLE_WEEKDAYS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr"];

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
  updatedAt: string;
  removed?: boolean;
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
  createdBy: string;
  createdAt: string;
  deleted?: boolean;
  deletedAt?: string;
}

const PLAN_KEY = "aregoland_group_timetable";
const PLAN_CAP = 60;
const PENDING_PREFIX = "aregoland_group_timetable_pending_";
const PENDING_CAP_PER_ROOM = 20;

export const TIMETABLE_EVENT = "aregoland-group-timetable-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(TIMETABLE_EVENT)); } catch { /* noop */ }
}

function readAll(): TimetablePlan[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PLAN_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeAll(plans: TimetablePlan[]): void {
  try { localStorage.setItem(PLAN_KEY, JSON.stringify(plans.slice(-PLAN_CAP))); } catch { /* Quota */ }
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
 */
export function defaultTimetableSlots(): TimetableSlot[] {
  const stamp = now();
  const roh: [string, string, string, boolean?][] = [
    ["1. Stunde", "08:00", "08:45"],
    ["2. Stunde", "08:45", "09:30"],
    ["Große Pause", "09:30", "09:50", true],
    ["3. Stunde", "09:50", "10:35"],
    ["4. Stunde", "10:35", "11:20"],
    ["Pause", "11:20", "11:40", true],
    ["5. Stunde", "11:40", "12:25"],
    ["6. Stunde", "12:30", "13:15"],
  ];
  return roh.map(([label, from, to, isBreak]) => ({
    id: rid("slot"),
    label,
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
export function neueRasterZeile(nummer: number, nach?: string): TimetableSlot {
  const beginn = nach ?? "08:00";
  const [h, m] = beginn.split(":").map((x) => Number(x) || 0);
  const endeMin = Math.min(h * 60 + m + 45, 23 * 60 + 59);
  const ende = `${String(Math.floor(endeMin / 60)).padStart(2, "0")}:${String(endeMin % 60).padStart(2, "0")}`;
  return { id: rid("slot"), label: `${nummer}. Stunde`, from: beginn, to: ende, updatedAt: now() };
}

/** Die sichtbaren Raster-Zeilen eines Plans, nach Beginn sortiert. */
export function planSlots(plan: TimetablePlan): TimetableSlot[] {
  return plan.slots
    .filter((s) => !s.removed)
    .sort((a, b) => a.from.localeCompare(b.from));
}

/** Die sichtbaren Stunden eines Tages in der gewählten Wechselwoche. */
export function lessonsForDay(plan: TimetablePlan, weekday: number, week: TimetableWeek): TimetableLesson[] {
  const slots = planSlots(plan);
  const rang = new Map(slots.map((s, i) => [s.id, i]));
  return plan.lessons
    .filter((l) => !l.removed && l.weekday === weekday)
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
  return (
    plan.lessons.find(
      (l) =>
        !l.removed &&
        l.weekday === weekday &&
        l.slotId === slotId &&
        (!plan.alternating || !l.week || l.week === week),
    ) ?? null
  );
}

/** Was an diesem Tag mitmuss — aus den Stunden des Tages, ohne Doppelte. */
export function bringForDay(plan: TimetablePlan, weekday: number, week: TimetableWeek): string[] {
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
  writeAll(all);
  notify();
  return next;
}

/** Neuen Plan anlegen (liefert die Wire-Form für den Fanout). */
export function createTimetablePlan(
  groupId: string,
  name: string,
  me: { deviceId: string },
  opts?: { alternating?: boolean; slots?: TimetableSlot[] },
): TimetablePlan {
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
  all.push(plan);
  writeAll(all);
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
    // Weggenommene Zeilen werden MARKIERT, nicht entfernt — sonst brächte ein
    // Nachzügler aus der Outbox sie zurück, und die Stunden daran hingen wieder
    // an einer Zeile, die es nicht mehr geben soll.
    const alt = p.slots
      .filter((s) => !bleibt.has(s.id))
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
      return gleich ? vorher : { ...s, removed: undefined, updatedAt: stamp };
    });
    return { ...p, slots: [...neu, ...alt] };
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
    const treffer = lesson.id
      ? p.lessons.find((l) => l.id === lesson.id)
      : p.lessons.find(
          (l) =>
            !l.removed &&
            l.weekday === lesson.weekday &&
            l.slotId === lesson.slotId &&
            (l.week ?? null) === (lesson.week ?? null),
        );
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
        l.id !== gesetzt.id && !l.removed && l.subject === altesFach
          ? { ...l, subject, room: gesetzt.room, teacher: gesetzt.teacher, bring: gesetzt.bring, updatedAt: stamp }
          : l,
      );
    }
    return { ...p, lessons };
  });
}

/** Eine Stunde streichen (removed-LWW-Marke). */
export function removeTimetableLesson(planId: string, lessonId: string): TimetablePlan | null {
  const stamp = now();
  return mutatePlan(planId, (p) => ({
    ...p,
    lessons: p.lessons.map((l) => (l.id === lessonId ? { ...l, removed: true, updatedAt: stamp } : l)),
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
      typeof s.from === "string" && typeof s.to === "string" && typeof s.updatedAt === "string"
    ) {
      out.push({
        id: s.id,
        label: s.label,
        from: s.from,
        to: s.to,
        isBreak: s.isBreak === true ? true : undefined,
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
      typeof l.subject === "string" && typeof l.updatedAt === "string" &&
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
        updatedAt: l.updatedAt,
        removed: l.removed === true ? true : undefined,
      });
    }
  }
  return out;
}

/**
 * Eingehenden Plan übernehmen — PRO FELD, PRO RASTER-ZEILE und PRO EINTRAG per
 * LWW. Die Absender-/Mitglieds-Bindung prüft der Aufrufer (use-p2p-handlers).
 * Liefert true, wenn sich etwas geändert hat.
 */
export function applyReceivedTimetablePlan(incoming: TimetablePlan): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  const clean: TimetablePlan = {
    id: incoming.id,
    groupId: incoming.groupId,
    name: typeof incoming.name === "string" ? incoming.name : "—",
    nameUpdatedAt: typeof incoming.nameUpdatedAt === "string" ? incoming.nameUpdatedAt : "",
    source:
      incoming.source === "image" || incoming.source === "space" || incoming.source === "own"
        ? incoming.source
        : "own",
    alternating: incoming.alternating === true,
    settingsUpdatedAt: typeof incoming.settingsUpdatedAt === "string" ? incoming.settingsUpdatedAt : "",
    slots: sanitizeSlots(incoming.slots),
    lessons: sanitizeLessons(incoming.lessons),
    createdBy: typeof incoming.createdBy === "string" ? incoming.createdBy : "",
    createdAt: typeof incoming.createdAt === "string" ? incoming.createdAt : now(),
    deleted: incoming.deleted === true ? true : undefined,
    deletedAt: typeof incoming.deletedAt === "string" ? incoming.deletedAt : undefined,
  };
  const all = readAll();
  const idx = all.findIndex((p) => p.id === clean.id);
  if (idx < 0) {
    all.push(clean);
    writeAll(all);
    notify();
    return true;
  }
  const local = all[idx];

  const nameNeuer = clean.nameUpdatedAt > (local.nameUpdatedAt ?? "");
  const settingsNeuer = clean.settingsUpdatedAt > (local.settingsUpdatedAt ?? "");
  const delNeuer = (clean.deletedAt ?? "") > (local.deletedAt ?? "");

  // Raster-Zeilen und Einträge: Union nach Id, je Stück LWW über updatedAt.
  const slots = new Map<string, TimetableSlot>();
  for (const s of local.slots) slots.set(s.id, s);
  for (const s of clean.slots) {
    const cur = slots.get(s.id);
    if (!cur || (s.updatedAt ?? "") > (cur.updatedAt ?? "")) slots.set(s.id, s);
  }
  const lessons = new Map<string, TimetableLesson>();
  for (const l of local.lessons) lessons.set(l.id, l);
  for (const l of clean.lessons) {
    const cur = lessons.get(l.id);
    if (!cur || (l.updatedAt ?? "") > (cur.updatedAt ?? "")) lessons.set(l.id, l);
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
    slots: Array.from(slots.values()),
    lessons: Array.from(lessons.values()),
  };
  writeAll(all);
  notify();
  return true;
}

/** Einen Plan an die Gruppen-Mitglieder-Geräte fächern (Outbox fängt das Event). */
export function announceTimetablePlan(plan: TimetablePlan | null, recipientDeviceIds: string[]): void {
  if (!plan || typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-timetable", { detail: { plan, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadTimetablePending(roomId: string): TimetablePlan[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeTimetablePending(roomId: string, items: TimetablePlan[]): void {
  try {
    if (items.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
    else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(items.slice(-PENDING_CAP_PER_ROOM)));
  } catch { /* Quota */ }
}

export function addTimetablePending(roomId: string, plan: TimetablePlan): void {
  const rest = loadTimetablePending(roomId).filter((p) => p.id !== plan.id);
  writeTimetablePending(roomId, [...rest, plan]);
}

export function removeTimetablePending(roomId: string, planId: string): void {
  writeTimetablePending(roomId, loadTimetablePending(roomId).filter((p) => p.id !== planId));
}

export function listTimetablePendingRooms(): string[] {
  const rooms: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
    }
  } catch { /* noop */ }
  return rooms;
}

/** Absender-/Mitglieds-Bindung: der Sender muss ein Mitglied dieser Gruppe sein. */
export function isTimetableSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountBound(m.deviceId, senderDeviceId),
  );
}

/**
 * Alle Stundenpläne einer Gruppe LOKAL wegräumen — hart, ohne Fanout und ohne
 * `deleted`-Marke: Aufräumen beim eigenen Austritt (11.26), kein „für alle
 * löschen". Wartende Stände dieser Gruppe fliegen aus allen Outboxen.
 */
export function removeGroupTimetableLocal(groupId: string): void {
  const all = readAll();
  const rest = all.filter((p) => p.groupId !== groupId);
  if (rest.length !== all.length) {
    writeAll(rest);
    notify();
  }
  for (const roomId of listTimetablePendingRooms()) {
    const items = loadTimetablePending(roomId);
    const keep = items.filter((p) => p.groupId !== groupId);
    if (keep.length !== items.length) writeTimetablePending(roomId, keep);
  }
}
