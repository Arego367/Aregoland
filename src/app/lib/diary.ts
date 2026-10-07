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
 * Geräte-Abgleich: Einträge (`diary_entry`) und die eigenen Fragen
 * (`diary_settings`) gleichen sich über den Daten-Verteiler direkt zwischen den
 * EIGENEN Geräten ab — LWW über `updatedAt` (echter Änderungs-Zeitpunkt, nie der
 * Abgleich-Zeitpunkt). Steht keine Verbindung, wartet die Änderung lokal in der
 * Outbox, egal wie lange. Der Server puffert nichts.
 *
 * WICHTIG — warum die Medien NICHT im Eintrag stecken: Die Outbox des
 * Daten-Verteilers puffert im Klartext in localStorage (Deckel 200 Einträge).
 * Ein Foto-DataURL (~350 KB) im Eintrag würde das ~5-MB-Budget nach wenigen
 * Einträgen sprengen — und der Quota-Fehler wird still verschluckt, der Abgleich
 * fröre unbemerkt ein. Darum trägt der Eintrag nur Medien-Ids; die Bytes bleiben
 * in der IndexedDB. Aus demselben Grund gehören sie nie in `readState()`.
 *
 * Ort: nur der Name, den der Nutzer selbst tippt (2951q) — keine Standort-
 * Abfrage, keine Koordinaten, kein Dienst. Der datensparsamste Weg ist, gar
 * nicht erst nach dem Standort zu fragen.
 */
import { deleteDiaryMedia, fetchDiaryMediaOriginal, getDiaryMedia, listDiaryMediaMeta, putDiaryMedia, type DiaryMediaKind } from "@/app/lib/diary-media";
import {
  definePot,
  defineValuePot,
  registerSyncPot,
  registerSyncedValue,
  syncRemove,
  syncUpsert,
} from "@/app/lib/sync-engine";
import { placeLocal, readLocal, readLocalList, writeLocal, localKey } from "@/app/lib/local-store";

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const DIARY_ENTRIES_KEY = localKey("aregoland_diary_entries", { travels: "pot", pot: "diary_entry" });
const ENTRIES_KEY = DIARY_ENTRIES_KEY;
/** Exported for `storage-watch-keys.ts` like the entries key: a refused
 *  settings write (questions, „Beim Schreiben zeigen") shows the same notice. */
export const DIARY_SETTINGS_KEY = localKey("aregoland_diary_settings", { travels: "pot", pot: "diary_settings" });
const SETTINGS_KEY = DIARY_SETTINGS_KEY;
const WANTS_KEY = localKey("aregoland_diary_media_wants", { travels: "pot", pot: "diary_media_want" });
const POT_ENTRY = definePot<DiaryEntry>("diary_entry");
const POT_SETTINGS = defineValuePot("diary_settings");
const POT_MEDIA = definePot<DiaryMediaWire>("diary_media");
const POT_MEDIA_WANT = definePot<DiaryMediaWant>("diary_media_want");

export const DIARY_EVENT = "aregoland-diary-changed";

/** Stimmungs-Skala 1–5 (5 = richtig gut). */
export type DiaryMood = 1 | 2 | 3 | 4 | 5;

/**
 * A place is the name the person types — nothing else (2951q). No position is
 * asked for or stored: a permission prompt that only produced a default name
 * was not justified (data minimisation).
 */
export interface DiaryPlace {
  /** Vom Nutzer vergebener Name (Vorgabe: „Mein Standort"). */
  name: string;
  /** Only in entries saved before 2951q; dropped the next time the entry is saved. */
  lat?: number;
  lon?: number;
}

export interface DiaryEntry {
  id: string;
  /** Tag des Eintrags (YYYY-MM-DD) — „An diesem Tag" und der Verlauf rechnen damit. */
  date: string;
  /**
   * Optionaler Titel des Tages — Klartext, keine Formatierung. Fehlt meistens:
   * das Schreibfeld fragt NICHT danach, der Titel kommt nur, wenn der Nutzer
   * ihn selbst holt. Winzig, reist deshalb im Eintrag mit.
   */
  title?: string;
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
  // Ueber `readLocalList` (1409n) — dieselbe Sicht wie `readState` im Verteiler.
  // Every entry goes through the normaliser: a restored package is written raw,
  // and one entry without a `date` would otherwise break the whole screen.
  const out: DiaryEntry[] = [];
  for (const raw of readLocalList<unknown>(ENTRIES_KEY)) {
    const entry = normalizeDiaryEntry(raw);
    if (entry) out.push(entry);
  }
  return out;
}

/**
 * The entries for a decision that deletes (orphan sweep) — `null` when they
 * could not ALL be read: storage locked, the stored value not a JSON list, or
 * one entry that does not normalise (it may still name media). `readEntries`
 * shows what it can; this one says when that is not everything.
 */
function readEntriesInFull(): DiaryEntry[] | null {
  try {
    // A probe: throws when the storage is locked (`readLocal` would hide that).
    // No key of its own — what is read below goes through the door.
    // eslint-disable-next-line no-restricted-properties
    localStorage.getItem("");
  } catch {
    return null;
  }
  const raw = readLocal(ENTRIES_KEY);
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const out: DiaryEntry[] = [];
  for (const item of parsed) {
    const entry = normalizeDiaryEntry(item);
    if (!entry) return null;
    out.push(entry);
  }
  return out;
}

/**
 * One shape for every entry, wherever it comes from — own device, another own
 * device, a cloud restore. Only the id is required: without it the entry cannot
 * be addressed at all. Everything else falls back to something the screen can
 * show: a bad `date` becomes the day it was created (or today), a mood outside
 * 1–5 becomes „none", non-string media ids drop out.
 */
export function normalizeDiaryEntry(raw: unknown): DiaryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.id !== "string" || !e.id) return null;
  const createdAt = typeof e.createdAt === "string" ? e.createdAt : "";
  const updatedAt = typeof e.updatedAt === "string" ? e.updatedAt : createdAt;
  let date = typeof e.date === "string" && parseYmd(e.date) ? e.date : "";
  if (!date) {
    const created = Date.parse(createdAt);
    date = todayYmd(Number.isFinite(created) ? new Date(created) : new Date());
  }
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);
  const mood = typeof e.mood === "number" && Number.isInteger(e.mood) && e.mood >= 1 && e.mood <= 5 ? (e.mood as DiaryMood) : null;
  const title = typeof e.title === "string" && e.title.trim() ? e.title : undefined;
  const p = e.place as Partial<DiaryPlace> | undefined;
  // Older entries may still carry coordinates; they stay until the entry is
  // saved again (no migration sweep, 2951q).
  const place: DiaryPlace | undefined = p && typeof p === "object" && typeof p.name === "string"
    ? {
        name: p.name,
        ...(Number.isFinite(p.lat) && Number.isFinite(p.lon) ? { lat: p.lat as number, lon: p.lon as number } : {}),
      }
    : undefined;
  let answers: Record<string, string> | undefined;
  if (e.answers && typeof e.answers === "object" && !Array.isArray(e.answers)) {
    const clean = Object.entries(e.answers as Record<string, unknown>).filter((kv): kv is [string, string] => typeof kv[1] === "string");
    if (clean.length) answers = Object.fromEntries(clean);
  }
  return {
    id: e.id,
    date,
    ...(title ? { title } : {}),
    text: typeof e.text === "string" ? e.text : "",
    mood,
    photos: ids(e.photos),
    voices: ids(e.voices),
    ...(place ? { place } : {}),
    ...(answers ? { answers } : {}),
    createdAt,
    updatedAt,
  };
}

/**
 * Ablegen — `false` heisst, die Eintraege liegen NICHT so da (1409e).
 *
 * Ein Tagebuch-Eintrag liegt NUR auf diesem Geraet und in der eigenen Sicherung;
 * den holt kein Server zurueck. Jeder Aufrufer liest das Ergebnis, bevor er den
 * Eintrag zurueckgibt, spiegelt oder Medien wegwirft.
 */
function writeEntries(entries: DiaryEntry[]): boolean {
  return writeLocal(ENTRIES_KEY, JSON.stringify(entries));
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(DIARY_EVENT)); } catch { /* noop */ }
}

/**
 * One event for a whole batch of incoming entries: every `DIARY_EVENT` makes
 * the open screen re-read and parse all entries, so a first sync of a few
 * hundred entries would otherwise be quadratic. Only for incoming entries —
 * the entry pot is not wired to `DIARY_EVENT` (the settings value is, and its
 * change detection stays synchronous).
 */
let notifyTimer: ReturnType<typeof setTimeout> | null = null;
function notifySoon(): void {
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => { notifyTimer = null; notify(); }, 50);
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

export interface DiaryEntryInput {
  /** Gesetzt = bestehenden Eintrag ändern; leer = neuer Eintrag. */
  id?: string;
  date?: string;
  /** Leer/weg = kein Titel; das ist der Normalfall und völlig in Ordnung. */
  title?: string;
  text: string;
  mood: DiaryMood | null;
  photos?: string[];
  voices?: string[];
  place?: DiaryPlace;
  answers?: Record<string, string>;
}

/** Anlegen oder Ändern. `updatedAt` ist immer der echte Änderungs-Zeitpunkt. */
export function saveDiaryEntry(input: DiaryEntryInput): DiaryEntry | null {
  const entries = readEntries();
  const now = new Date().toISOString();
  const idx = input.id ? entries.findIndex((e) => e.id === input.id) : -1;
  const existing = idx >= 0 ? entries[idx] : null;

  const title = input.title?.trim();
  const entry: DiaryEntry = {
    id: existing?.id ?? randomId("dia"),
    date: input.date ?? existing?.date ?? todayYmd(),
    ...(title ? { title } : {}),
    text: input.text,
    mood: input.mood,
    photos: input.photos ?? [],
    voices: input.voices ?? [],
    // Name only: saving drops the coordinates an older entry still carried (2951q).
    ...(input.place ? { place: { name: input.place.name } } : {}),
    ...(input.answers && Object.keys(input.answers).length > 0 ? { answers: input.answers } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (idx >= 0) entries[idx] = entry;
  else entries.push(entry);
  // Erst ablegen, dann spiegeln und melden (1409e). `null` heisst: der Eintrag
  // liegt nirgends — der Aufrufer laesst den Text stehen, statt ihn wegzuraeumen.
  if (!writeEntries(entries)) return null;
  syncUpsert(POT_ENTRY, entry);
  notify();
  return entry;
}

/** Löscht den Eintrag samt seiner Medien — es bleibt nichts liegen. */
export async function deleteDiaryEntry(id: string): Promise<boolean> {
  const entries = readEntries();
  const entry = entries.find((e) => e.id === id);
  if (!entry) return false;
  // Erst ablegen, dann loeschen lassen (1409e): geht die verkuerzte Liste nicht
  // hinein, steht der Eintrag lokal weiter da — dann darf weder eine Loesch-Notiz
  // an die eigenen Geraete gehen noch duerfen die Medien weg. Sonst bliebe hier
  // ein Eintrag ohne seine Bilder stehen, und auf dem Zweitgeraet gar keiner.
  if (!writeEntries(entries.filter((e) => e.id !== id))) return false;
  // Lösch-Notiz + Historie macht der Verteiler; ohne sie käme der Eintrag beim
  // nächsten Abgleich wieder zurück.
  syncRemove(POT_ENTRY, id);
  notify();
  const media = [...(entry.photos ?? []), ...(entry.voices ?? [])];
  dropWants(media);
  // The entry is gone either way; a media delete that fails now is taken by
  // the orphan sweep at the next diary open.
  await deleteDiaryMedia(media).catch(() => {});
  return true;
}

// ── Eingehend von den eigenen Geräten (LWW, KEIN Re-Broadcast) ───────────────

/** Fern-Eintrag übernehmen. True = übernommen. Neuester `updatedAt` gewinnt. */
export function applyIncomingDiaryEntry(incoming: DiaryEntry): boolean {
  const entry = normalizeDiaryEntry(incoming);
  if (!entry) return false;
  const entries = readEntries();
  const idx = entries.findIndex((e) => e.id === entry.id);
  const local = idx >= 0 ? entries[idx] : null;
  if (local && Date.parse(local.updatedAt ?? "") >= (Date.parse(entry.updatedAt ?? "") || 0)) return false;
  if (idx >= 0) entries[idx] = entry;
  else entries.push(entry);
  if (!writeEntries(entries)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notifySoon();
  return true;
}

/** Fern-Löschung übernehmen — die Medien gehen lokal mit weg. */
export function applyRemoveDiaryEntry(id: string): boolean {
  const entries = readEntries();
  const entry = entries.find((e) => e.id === id);
  if (!entry) return false;
  if (!writeEntries(entries.filter((e) => e.id !== id))) return false;
  notifySoon();
  const media = [...(entry.photos ?? []), ...(entry.voices ?? [])];
  dropWants(media);
  void deleteDiaryMedia(media).catch(() => {});
  return true;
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
    const raw = JSON.parse(readLocal(SETTINGS_KEY) ?? "null");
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

/**
 * `false` = the change lies nowhere. Then nothing is announced: the screen
 * keeps showing what really lies there. A change the storage refused but the
 * shelf caught (`placeLocal` → `shelved`) IS there for every `readLocal` —
 * it is shown, and the storage notice says it is not yet stored for good
 * (`DIARY_STORAGE_KEYS` watches this key).
 */
function mutateSettings(mut: (s: DiarySettings) => void): boolean {
  const settings = loadDiarySettings();
  mut(settings);
  settings.updatedAt = new Date().toISOString();
  if (placeLocal(SETTINGS_KEY, JSON.stringify(settings)) === "nowhere") return false;
  notify();
  return true;
}

/** Freiwillig — Standard ist AUS, niemand muss Fragen beantworten. */
export function setDiaryQuestionsEnabled(on: boolean): boolean {
  return mutateSettings((s) => { s.questionsEnabled = on; });
}

export function addDiaryQuestion(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return mutateSettings((s) => {
    if (s.questions.length >= MAX_DIARY_QUESTIONS) return;
    s.questions.push({ id: randomId("dq"), text: clean });
  });
}

export function updateDiaryQuestion(id: string, text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return mutateSettings((s) => {
    const q = s.questions.find((x) => x.id === id);
    if (q) q.text = clean;
  });
}

export function removeDiaryQuestion(id: string): boolean {
  return mutateSettings((s) => { s.questions = s.questions.filter((x) => x.id !== id); });
}

/** Fern-Einstellung übernehmen — OHNE Re-Broadcast (der Verteiler schützt vor Echo). */
function applyIncomingDiarySettings(value: unknown): void {
  if (!value || typeof value !== "object") return;
  const incoming = value as Partial<DiarySettings>;
  const settings: DiarySettings = {
    questionsEnabled: incoming.questionsEnabled === true,
    questions: Array.isArray(incoming.questions)
      ? incoming.questions
          .filter((q): q is DiaryQuestion =>
            !!q && typeof q === "object" &&
            typeof (q as DiaryQuestion).id === "string" &&
            typeof (q as DiaryQuestion).text === "string")
          .slice(0, MAX_DIARY_QUESTIONS)
      : [],
    updatedAt: typeof incoming.updatedAt === "string" ? incoming.updatedAt : new Date().toISOString(),
  };
  // Lies nowhere ⇒ not announced; the engine counts the refused write and
  // keeps the value for the next round.
  if (placeLocal(SETTINGS_KEY, JSON.stringify(settings)) === "nowhere") return;
  notify();
}

// ── Medien zwischen den eigenen Geräten ──────────────────────────────────────

/**
 * Die Bytes reisen auf Nachfrage, nicht mit dem Eintrag:
 *
 * 1. Der Eintrag (klein) trägt nur die Medien-Ids und wird normal abgeglichen.
 * 2. Bekommt ein Gerät einen Eintrag, dessen Medium es nicht hat, legt es einen
 *    **Wunsch** an (`diary_media_want`) — winzig, normal gepuffert. Er wartet
 *    also lokal, weckt das andere Gerät und übersteht App-Schließen.
 * 3. Das haltende Gerät sieht den Wunsch und schickt die Bytes (`diary_media`)
 *    — **volatil**: nie in die Outbox (die puffert Klartext in localStorage)
 *    und nie in den Voll-Stand. Der Mesh zerlegt große Sachen selbst; dasselbe
 *    macht heute schon das eigene Profilbild.
 * 4. Erst wenn die Bytes wirklich liegen, nimmt der Wünschende den Wunsch
 *    zurück. Kommt die Antwort nicht an, bleibt der Wunsch stehen und wird beim
 *    nächsten Treffen erneut beantwortet — so konvergiert es.
 */
interface DiaryMediaWant {
  id: string;
  updatedAt: string;
}

/** Nur zum Transport — die Bytes landen beim Empfänger sofort in der IndexedDB. */
interface DiaryMediaWire {
  id: string;
  kind: DiaryMediaKind;
  dataUrl: string;
  updatedAt: string;
}

function readWants(): DiaryMediaWant[] {
  return readLocalList<DiaryMediaWant>(WANTS_KEY);
}

/** Ablegen — `false` heisst, die Wunschliste liegt NICHT so da (1409e). */
function writeWants(wants: DiaryMediaWant[]): boolean {
  return writeLocal(WANTS_KEY, JSON.stringify(wants));
}

/**
 * Withdraw the wants for media of an entry that is gone — no device has to
 * send bytes nobody will show. Only for ids no remaining entry refers to.
 */
function dropWants(ids: string[]): void {
  if (!ids.length) return;
  const referenced = new Set(readEntries().flatMap((e) => [...e.photos, ...e.voices]));
  const gone = new Set(ids.filter((id) => !referenced.has(id)));
  const wants = readWants();
  const next = wants.filter((w) => !gone.has(w.id));
  if (next.length === wants.length || !writeWants(next)) return;
  for (const w of wants) if (gone.has(w.id)) syncRemove(POT_MEDIA_WANT, w.id);
}

function removeWantLocal(id: string): boolean {
  const wants = readWants();
  const next = wants.filter((w) => w.id !== id);
  if (next.length === wants.length) return false;
  // Nicht abgelegt ⇒ der Wunsch steht noch: dann darf auch keine Loesch-Notiz an
  // die eigenen Geraete gehen, sonst fragt nie wieder jemand nach den Bytes.
  return writeWants(next);
}

/** Habe ich die Bytes? Dann live rüberschicken. */
async function answerMediaWant(id: string): Promise<void> {
  try {
    const media = await getDiaryMedia(id);
    // A „preview only" device (12.9) holds the record with `dataUrl === ""`:
    // answering with that would store an empty record on the wanting device
    // and withdraw its want — the photo would never arrive. Stay silent; a
    // device with the original, or the own cloud, answers instead.
    if (!media || !media.dataUrl) return;
    syncUpsert(POT_MEDIA, {
      id: media.id,
      kind: media.kind,
      dataUrl: media.dataUrl,
      updatedAt: media.storedAt,
    } satisfies DiaryMediaWire);
  } catch { /* nächster Versuch beim nächsten Treffen */ }
}

/** Fehlt zu einem frisch eingetroffenen Eintrag ein Medium? Dann danach fragen. */
async function requestMissingMedia(entries: DiaryEntry[]): Promise<void> {
  const wanted = new Set<string>();
  for (const entry of entries) {
    for (const id of [...(entry.photos ?? []), ...(entry.voices ?? [])]) {
      if (wanted.has(id)) continue;
      try {
        if (await getDiaryMedia(id)) continue; // schon da
      } catch { /* im Zweifel fragen */ }
      wanted.add(id);
    }
  }
  if (wanted.size === 0) return;
  const wants = readWants();
  const now = new Date().toISOString();
  // Erst ablegen, dann fragen (1409e): ein Wunsch, der nirgends liegt, wird beim
  // naechsten Start nicht wiederholt — das Foto bliebe fuer immer aus.
  const neu: DiaryMediaWant[] = [];
  for (const id of wanted) {
    if (wants.some((w) => w.id === id)) continue;
    const want: DiaryMediaWant = { id, updatedAt: now };
    wants.push(want);
    neu.push(want);
  }
  if (!neu.length) return;
  if (!writeWants(wants)) return;
  for (const want of neu) syncUpsert(POT_MEDIA_WANT, want);
}

/** Fern-Bytes übernehmen — der Wunsch fällt erst weg, wenn sie wirklich liegen. */
async function applyIncomingDiaryMedia(media: DiaryMediaWire): Promise<boolean> {
  if (!media || typeof media.id !== "string" || typeof media.dataUrl !== "string") return false;
  // Only real bytes count — an empty answer would overwrite a want with nothing.
  if (!media.dataUrl.startsWith("data:")) return false;
  // Something viewable already lies here (the original, or this device's
  // deliberate preview): keep it, the want is answered.
  const existing = await getDiaryMedia(media.id).catch(() => null);
  if (existing && (existing.dataUrl || existing.preview)) {
    if (removeWantLocal(media.id)) syncRemove(POT_MEDIA_WANT, media.id);
    return true;
  }
  try {
    await putDiaryMedia({
      id: media.id,
      kind: media.kind === "voice" ? "voice" : "photo",
      dataUrl: media.dataUrl,
      storedAt: new Date().toISOString(),
    });
  } catch {
    // Speicher voll/verweigert: Wunsch stehen lassen, sonst ist das Foto still weg.
    return false;
  }
  if (removeWantLocal(media.id)) syncRemove(POT_MEDIA_WANT, media.id);
  notify();
  return true;
}

/**
 * Bytes from an own device. Unlike the cloud fetch below (which the screen
 * asks for an id it shows), these arrive whenever another device answers a
 * want — possibly after the entry was deleted. Then they would only be an
 * orphan: not stored, the want is withdrawn.
 */
async function applyRemoteDiaryMedia(media: DiaryMediaWire): Promise<boolean> {
  if (!media || typeof media.id !== "string") return false;
  const referenced = readEntries().some((e) => e.photos.includes(media.id) || e.voices.includes(media.id));
  if (!referenced) {
    if (removeWantLocal(media.id)) syncRemove(POT_MEDIA_WANT, media.id);
    return true;
  }
  return applyIncomingDiaryMedia(media);
}

/**
 * Ein Tagebuch-Medium, das auf diesem Gerät gar nicht liegt, aus der eigenen
 * Wolke holen („In deiner Wolke suchen", 0.1.69). `true` = liegt jetzt hier.
 *
 * Eine Runde auf Antippen, kein Fund versprochen: ob je ein eigenes Gerät es
 * hochgeladen hat, weiß dieses Gerät nicht. Abgelegt wird über denselben Weg wie
 * die Bytes eines eigenen Geräts — damit fällt auch der offene Wunsch weg, und
 * `DIARY_EVENT` lässt jede Stelle neu lesen. Liegt schon etwas unter der Id
 * (inzwischen angekommen, oder ein Spiegelbild), bleibt es, wie es ist.
 */
export async function retrieveDiaryMediaFromCloud(
  id: string,
  kind: DiaryMediaKind,
  // Nur für Prüfläufe austauschbar: die echte Wolke braucht Schlüssel und Anbieter.
  fetchOriginal: (id: string) => Promise<string | null> = fetchDiaryMediaOriginal,
): Promise<boolean> {
  if (await getDiaryMedia(id).catch(() => null)) return true;
  const dataUrl = await fetchOriginal(id).catch(() => null);
  if (!dataUrl) return false;
  if (await getDiaryMedia(id).catch(() => null)) return true;
  return applyIncomingDiaryMedia({ id, kind, dataUrl, updatedAt: new Date().toISOString() });
}

/**
 * Fern-Wunsch: merken UND immer zu beantworten versuchen — auch wenn der Wunsch
 * schon bekannt ist. Genau das macht den erneuten Versuch beim Wiedersehen aus
 * (die Bytes sind volatil, ihre Zustellung also nie quittiert).
 */
function applyIncomingDiaryMediaWant(want: DiaryMediaWant): boolean {
  if (!want || typeof want.id !== "string") return false;
  void answerMediaWant(want.id);
  const wants = readWants();
  if (wants.some((w) => w.id === want.id)) return false;
  wants.push({ id: want.id, updatedAt: want.updatedAt ?? new Date().toISOString() });
  // Not stored ⇒ not taken over; the engine keeps it for the next round.
  return writeWants(wants);
}

// ── Orphan sweep ─────────────────────────────────────────────────────────────

/** Media younger than this are never swept: a composer may still be filling. */
const ORPHAN_MEDIA_GRACE_MS = 24 * 60 * 60 * 1000;
/** A want nobody's entry refers to — kept a week in case its entry is still on the way. */
const ORPHAN_WANT_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Removes what no entry needs any more (12.2): media in the IndexedDB that no
 * entry and no open draft refers to, and wants whose id no entry refers to.
 * Such media arise when the app is closed with an open composer, or a delete
 * of the bytes fails after the entry is gone — without the sweep they would
 * stay forever and be uploaded to the own cloud.
 *
 * `keep` = the media ids of the open draft. The grace times protect what is
 * on its way: a composer in another tab, an entry that has not arrived yet. A
 * cloud restore writes the entries before the media, so restored media are
 * referenced by the time they land. Returns the number of media removed.
 */
export async function sweepDiaryOrphans(keep: Iterable<string> = [], now: number = Date.now()): Promise<number> {
  // Unreadable entries are not „no entries": only a list read in full may say
  // what no entry needs — otherwise every medium would count as an orphan.
  const entries = readEntriesInFull();
  if (!entries) return 0;
  const referenced = new Set<string>(keep);
  for (const e of entries) for (const id of [...e.photos, ...e.voices]) referenced.add(id);

  const wants = readWants();
  const staleWants = wants.filter((w) => !referenced.has(w.id) && now - (Date.parse(w.updatedAt) || 0) > ORPHAN_WANT_GRACE_MS);
  if (staleWants.length && writeWants(wants.filter((w) => !staleWants.includes(w)))) {
    for (const w of staleWants) syncRemove(POT_MEDIA_WANT, w.id);
  }

  const orphans = (await listDiaryMediaMeta())
    .filter((m) => !referenced.has(m.id) && now - (Date.parse(m.storedAt) || 0) > ORPHAN_MEDIA_GRACE_MS)
    .map((m) => m.id);
  // Read again right before deleting: an entry saved meanwhile must keep its media.
  const again = readEntriesInFull();
  if (!again) return 0;
  const stillReferenced = new Set(again.flatMap((e) => [...e.photos, ...e.voices]));
  const gone = orphans.filter((id) => !stillReferenced.has(id));
  await deleteDiaryMedia(gone);
  return gone.length;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

let wired = false;

export function initDiarySync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<DiaryEntry>({
    pot: POT_ENTRY,
    idOf: (e) => e.id,
    updatedAtOf: (e) => e.updatedAt ?? e.createdAt ?? "",
    applyUpsert: (e) => applyIncomingDiaryEntry(e),
    applyRemove: (id) => applyRemoveDiaryEntry(id),
    // Nur die Einträge (klein: Text/Stimmung/Ids) — nie Medien-Bytes.
    readState: () => readEntries(),
    // Fehlt zu einem eingetroffenen Eintrag ein Foto/eine Sprachnotiz, danach fragen.
    afterApply: (applied) => { void requestMissingMedia(applied); },
  });
  registerSyncedValue({
    pot: POT_SETTINGS,
    read: () => loadDiarySettings(),
    apply: (value) => applyIncomingDiarySettings(value),
    changeEvents: [DIARY_EVENT],
  });
  // Die Bytes: nur live, nie gepuffert, nie im Voll-Stand.
  registerSyncPot<DiaryMediaWire>({
    pot: POT_MEDIA,
    idOf: (m) => m.id,
    updatedAtOf: (m) => m.updatedAt ?? "",
    applyUpsert: (m) => applyRemoteDiaryMedia(m),
    applyRemove: () => false,
    // LEER mit Absicht: ein Foto im Schnappschuss würde ihn sprengen.
    readState: () => [],
    // NIE in die Outbox — die puffert im Klartext in localStorage.
    volatileItem: () => true,
  });
  // Der Wunsch: winzig, normal gepuffert — er trägt die Warte-Garantie.
  registerSyncPot<DiaryMediaWant>({
    pot: POT_MEDIA_WANT,
    idOf: (w) => w.id,
    updatedAtOf: (w) => w.updatedAt ?? "",
    applyUpsert: (w) => applyIncomingDiaryMediaWant(w),
    applyRemove: (id) => removeWantLocal(id),
    readState: () => readWants(),
  });
}
