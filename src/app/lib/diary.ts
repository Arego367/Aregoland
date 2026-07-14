/**
 * Tagebuch — private Einträge, ausschließlich LOKAL auf dem Gerät.
 *
 * Eiserne Regel, hier besonders hart: Der Server bekommt NICHTS zu sehen —
 * keinen Eintrag, keine Stimmung, keinen Anhang, keine Liste, keinen Index,
 * auch nicht verschlüsselt. Kein KI-Mitlesen, keine Auswertung. Ein Tagebuch
 * ist das Privateste, was die App hat.
 *
 * Aufteilung: Einträge (Text, Stimmung, Ids der Medien) liegen als JSON-Array
 * in localStorage; die Medien selbst (Fotos, Sprachnotizen) in einer eigenen
 * IndexedDB (`diary-media.ts`) — Bytes sprengen sonst das ~5-MB-Limit.
 *
 * Datenmodell: `id` + `updatedAt` (echter Änderungs-Zeitpunkt) machen den
 * Eintrag anschlussfähig für den späteren Geräte-Abgleich (LWW, neuester
 * Änderungs-Zeitstempel gewinnt). Der Abgleich selbst ist bewusst NOCH NICHT
 * angemeldet — dieses Modul bleibt vorerst rein gerätelokal.
 *
 * Ort: bewusst OHNE Dienst — wir speichern die Koordinaten und den Namen, den
 * der Nutzer selbst vergibt. Koordinaten in einen Ortsnamen umzurechnen kann
 * Open-Meteo nicht (deren Geocoding geht nur Name → Koordinaten); ein anderer
 * Dienst wäre eine nicht freigegebene Fremd-Abhängigkeit — und der
 * datensparsamste Weg ist ohnehin, gar keinen zu fragen.
 */
import { deleteDiaryMedia } from "@/app/lib/diary-media";

const ENTRIES_KEY = "aregoland_diary_entries";
const SETTINGS_KEY = "aregoland_diary_settings";

export const DIARY_EVENT = "aregoland-diary-changed";

/** Stimmungs-Skala 1–5 (5 = richtig gut). */
export type DiaryMood = 1 | 2 | 3 | 4 | 5;

export interface DiaryPlace {
  lat: number;
  lon: number;
  /** Vom Nutzer vergebener Name (Vorgabe wie beim Wetter: „Mein Standort"). */
  name: string;
}

export interface DiaryEntry {
  id: string;
  /** Tag des Eintrags (YYYY-MM-DD) — „An diesem Tag" und der Verlauf rechnen damit. */
  date: string;
  text: string;
  mood: DiaryMood | null;
  /** Medien-Ids in der Tagebuch-IndexedDB. */
  photos: string[];
  voices: string[];
  place?: DiaryPlace;
  /** Antworten auf die eigenen täglichen Fragen (Frage-Id → Antwort). */
  answers?: Record<string, string>;
  createdAt: string;
  /** ISO, echter ÄNDERUNGS-Zeitpunkt (nie der Abgleich-Zeitpunkt). */
  updatedAt: string;
}

/** Eine selbst gestellte tägliche Frage. */
export interface DiaryQuestion {
  id: string;
  text: string;
}

export interface DiarySettings {
  /** Eigene Fragen beim Schreiben zeigen — Standard AUS, immer freiwillig. */
  questionsEnabled: boolean;
  questions: DiaryQuestion[];
  updatedAt: string;
}

/** Bewusst gedeckelt — Tagebuch soll leicht bleiben. */
export const MAX_DIARY_QUESTIONS = 5;

// ── Speicher ─────────────────────────────────────────────────────────────────

function readEntries(): DiaryEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ENTRIES_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeEntries(entries: DiaryEntry[]): void {
  try { localStorage.setItem(ENTRIES_KEY, JSON.stringify(entries)); } catch { /* Quota */ }
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(DIARY_EVENT)); } catch { /* noop */ }
}

function randomId(prefix: string): string {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Lokales Datum als YYYY-MM-DD (nicht UTC — sonst kippt der Tag je Zeitzone). */
export function todayYmd(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** YYYY-MM-DD in Zahlen zerlegen — rein numerisch, damit keine Zeitzone stört. */
function parseYmd(s: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

/** Neue Medien-Id (der Aufrufer legt die Bytes selbst in der IndexedDB ab). */
export function newDiaryMediaId(): string {
  return randomId("dm");
}

// ── Einträge ─────────────────────────────────────────────────────────────────

/** Alle Einträge, neueste zuerst. */
export function loadDiaryEntries(): DiaryEntry[] {
  return readEntries().sort(
    (a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
  );
}

export function getDiaryEntry(id: string): DiaryEntry | null {
  return readEntries().find((e) => e.id === id) ?? null;
}

export interface DiaryEntryInput {
  /** Gesetzt = bestehenden Eintrag ändern; leer = neuer Eintrag. */
  id?: string;
  date?: string;
  text: string;
  mood: DiaryMood | null;
  photos?: string[];
  voices?: string[];
  place?: DiaryPlace;
  answers?: Record<string, string>;
}

/** Anlegen oder Ändern. `updatedAt` ist immer der echte Änderungs-Zeitpunkt. */
export function saveDiaryEntry(input: DiaryEntryInput): DiaryEntry {
  const entries = readEntries();
  const now = new Date().toISOString();
  const idx = input.id ? entries.findIndex((e) => e.id === input.id) : -1;
  const existing = idx >= 0 ? entries[idx] : null;

  const entry: DiaryEntry = {
    id: existing?.id ?? randomId("dia"),
    date: input.date ?? existing?.date ?? todayYmd(),
    text: input.text,
    mood: input.mood,
    photos: input.photos ?? [],
    voices: input.voices ?? [],
    ...(input.place ? { place: input.place } : {}),
    ...(input.answers && Object.keys(input.answers).length > 0 ? { answers: input.answers } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (idx >= 0) entries[idx] = entry;
  else entries.push(entry);
  writeEntries(entries);
  notify();
  return entry;
}

/** Löscht den Eintrag samt seiner Medien — es bleibt nichts liegen. */
export async function deleteDiaryEntry(id: string): Promise<void> {
  const entries = readEntries();
  const entry = entries.find((e) => e.id === id);
  if (!entry) return;
  writeEntries(entries.filter((e) => e.id !== id));
  notify();
  await deleteDiaryMedia([...(entry.photos ?? []), ...(entry.voices ?? [])]);
}

// ── „An diesem Tag" ──────────────────────────────────────────────────────────

export interface DiaryMemory {
  /** 1 = vor einem Jahr, 2 = vor zwei Jahren … (nur vergangene Jahre). */
  yearsAgo: number;
  entry: DiaryEntry;
}

/**
 * Einträge von HEUTE aus allen vergangenen Jahren — nicht nur vor einem Jahr.
 * Vergleicht Tag + Monat rein numerisch; das Jahr liefert den Abstand.
 */
export function entriesOnThisDay(entries: DiaryEntry[], today: Date = new Date()): DiaryMemory[] {
  const month = today.getMonth() + 1;
  const day = today.getDate();
  const year = today.getFullYear();
  const out: DiaryMemory[] = [];
  for (const entry of entries) {
    const ymd = parseYmd(entry.date);
    if (!ymd || ymd.m !== month || ymd.d !== day) continue;
    const yearsAgo = year - ymd.y;
    if (yearsAgo <= 0) continue;
    out.push({ yearsAgo, entry });
  }
  return out.sort((a, b) => a.yearsAgo - b.yearsAgo);
}

// ── Stimmungs-Verlauf ────────────────────────────────────────────────────────

export interface DiaryMoodDay {
  /** YYYY-MM-DD — der Aufrufer beschriftet den Wochentag (Sprache!). */
  date: string;
  /** Stimmung des Tages, `null` = kein Eintrag (kein Schreib-Zwang). */
  mood: DiaryMood | null;
}

/** Die letzten 7 Tage bis heute. Mehrere Einträge am Tag: der neueste zählt. */
export function moodWeek(entries: DiaryEntry[], today: Date = new Date()): DiaryMoodDay[] {
  const days: DiaryMoodDay[] = [];
  for (let back = 6; back >= 0; back--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
    const date = todayYmd(d);
    const ofDay = entries
      .filter((e) => e.date === date && e.mood != null)
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    days.push({ date, mood: ofDay[0]?.mood ?? null });
  }
  return days;
}

// ── Eigene tägliche Fragen ───────────────────────────────────────────────────

const DEFAULT_SETTINGS: DiarySettings = { questionsEnabled: false, questions: [], updatedAt: "" };

export function loadDiarySettings(): DiarySettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
    const questions = Array.isArray(raw.questions)
      ? raw.questions
          .filter((q: unknown): q is DiaryQuestion =>
            !!q && typeof q === "object" &&
            typeof (q as DiaryQuestion).id === "string" &&
            typeof (q as DiaryQuestion).text === "string")
          .slice(0, MAX_DIARY_QUESTIONS)
      : [];
    return {
      questionsEnabled: raw.questionsEnabled === true,
      questions,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    };
  } catch { return { ...DEFAULT_SETTINGS }; }
}

function mutateSettings(mut: (s: DiarySettings) => void): void {
  const settings = loadDiarySettings();
  mut(settings);
  settings.updatedAt = new Date().toISOString();
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* Quota */ }
  notify();
}

/** Freiwillig — Standard ist AUS, niemand muss Fragen beantworten. */
export function setDiaryQuestionsEnabled(on: boolean): void {
  mutateSettings((s) => { s.questionsEnabled = on; });
}

export function addDiaryQuestion(text: string): void {
  const clean = text.trim();
  if (!clean) return;
  mutateSettings((s) => {
    if (s.questions.length >= MAX_DIARY_QUESTIONS) return;
    s.questions.push({ id: randomId("dq"), text: clean });
  });
}

export function updateDiaryQuestion(id: string, text: string): void {
  const clean = text.trim();
  if (!clean) return;
  mutateSettings((s) => {
    const q = s.questions.find((x) => x.id === id);
    if (q) q.text = clean;
  });
}

export function removeDiaryQuestion(id: string): void {
  mutateSettings((s) => { s.questions = s.questions.filter((x) => x.id !== id); });
}
