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
 *
 * 3642y: the rules and the stored forms run in the core
 * (`core/src/cards/diary/`, card 12); this file is the adapter. It keeps the
 * key declarations, the event, the sync engine's registration and its sends,
 * the random ids, the device's zone and the media store's asynchronous reads.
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
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard } from "@/app/lib/core/app-core";
import { deviceZone } from "@/app/lib/diag-time";

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const DIARY_ENTRIES_KEY = localKey("aregoland_diary_entries", { travels: "pot", pot: "diary_entry" });
/** Exported for `storage-watch-keys.ts` like the entries key: a refused
 *  settings write (questions, „Beim Schreiben zeigen") shows the same notice. */
export const DIARY_SETTINGS_KEY = localKey("aregoland_diary_settings", { travels: "pot", pot: "diary_settings" });
/** The media wants (12.9). Declared here so the door list carries it; the core
 *  (`core/src/cards/diary/wants.rs`) reads and writes it — exported only so the
 *  declaration is not an unused constant. */
export const DIARY_MEDIA_WANTS_KEY = localKey("aregoland_diary_media_wants", { travels: "pot", pot: "diary_media_want" });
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

/** Bewusst gedeckelt — Tagebuch soll leicht bleiben. The core's
 *  `questions::MAX_QUESTIONS` holds the cap; a constant here because the
 *  screen reads it while modules load (the vectors hold both equal). */
export const MAX_DIARY_QUESTIONS = 5;

// ── Speicher ─────────────────────────────────────────────────────────────────

/** Where the web code threw a `TypeError` (a `null` want read as `w.id`), the core says so; it is thrown as one. */
function typeErrors<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    const text = err instanceof Error ? err.message : "";
    const at = text.indexOf("diary: TypeError: ");
    if (at >= 0) throw new TypeError(text.slice(at + "diary: TypeError: ".length));
    throw err;
  }
}

function ask<T>(question: unknown): T {
  return typeErrors(() => queryCard<T>(CoreCard.Diary, question));
}

function act<T>(action: unknown): T {
  return typeErrors(() => actCard<T>(CoreCard.Diary, action));
}

/** `JSON.stringify(v)` as a member: absent when it gives nothing (`undefined`). */
function textMember(name: string, v: unknown): Record<string, string> {
  const text = JSON.stringify(v);
  return text === undefined ? {} : { [name]: text };
}

/**
 * The device's zone for the instants the core asks about — now, and the
 * creation time of every entry without a valid day (its day is the LOCAL
 * day it was created). Only the platform knows `getTimezoneOffset`.
 */
function zone(incoming?: unknown): [number, number][] {
  return deviceZone(ask<number[]>({ entries: { q: "times", ...textMember("entry", incoming) } }));
}

/** Today's (or `d`'s) day in the device's calendar. */
function localDay(d: Date): [number, number, number] {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()];
}

/** The first characters of a DataURL — what the byte rules look at; never the bytes. */
function head(v: unknown): unknown {
  return typeof v === "string" ? v.slice(0, 16) : v;
}

function readEntries(): DiaryEntry[] {
  // The sync state: every stored entry, normalised (2951h).
  return JSON.parse(ask<string>({ entries: { q: "list", zone: zone() } })) as DiaryEntry[];
}

/**
 * Is the storage locked? (A probe: `localStorage.getItem` throws then;
 * `readLocal` would hide that.) The orphan sweep may decide only on entries
 * read in full.
 */
function storageLocked(): boolean {
  try {
    // No key of its own — what is read goes through the door.
    // eslint-disable-next-line no-restricted-properties
    localStorage.getItem("");
    return false;
  } catch {
    return true;
  }
}

/**
 * One shape for every entry, wherever it comes from — own device, another own
 * device, a cloud restore (2951h; the rule in the core: only the id is
 * required, a bad `date` becomes the local day it was created, or today).
 */
export function normalizeDiaryEntry(raw: unknown): DiaryEntry | null {
  const text = ask<string | null>({ entries: { q: "normalize", ...textMember("raw", raw), zone: zone(raw) } });
  return text === null ? null : (JSON.parse(text) as DiaryEntry);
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

/** Neue Medien-Id (der Aufrufer legt die Bytes selbst in der IndexedDB ab). */
export function newDiaryMediaId(): string {
  return randomId("dm");
}

// ── Einträge ─────────────────────────────────────────────────────────────────

/** Alle Einträge, neueste zuerst. */
export function loadDiaryEntries(): DiaryEntry[] {
  return JSON.parse(ask<string>({ entries: { q: "load", zone: zone() } })) as DiaryEntry[];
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
  // A new id only where the entry is new — the random draws stay as they were.
  const known = input.id ? ask<boolean>({ entries: { q: "has", id: input.id } }) : false;
  const done = act<{ entry: string | null }>({
    entries: { op: "save", input: JSON.stringify(input), ...(known ? {} : { newId: randomId("dia") }), zone: zone() },
  });
  // Erst ablegen, dann spiegeln und melden (1409e). `null` heisst: der Eintrag
  // liegt nirgends — der Aufrufer laesst den Text stehen, statt ihn wegzuraeumen.
  if (done.entry === null) return null;
  const entry = JSON.parse(done.entry) as DiaryEntry;
  syncUpsert(POT_ENTRY, entry);
  notify();
  return entry;
}

/** Löscht den Eintrag samt seiner Medien — es bleibt nichts liegen. */
export async function deleteDiaryEntry(id: string): Promise<boolean> {
  // Erst ablegen, dann loeschen lassen (1409e): geht die verkuerzte Liste nicht
  // hinein, steht der Eintrag lokal weiter da — dann darf weder eine Loesch-Notiz
  // an die eigenen Geraete gehen noch duerfen die Medien weg.
  const done = act<{ removed: boolean; media?: string[] }>({ entries: { op: "delete", id, zone: zone() } });
  if (!done.removed) return false;
  // Lösch-Notiz + Historie macht der Verteiler; ohne sie käme der Eintrag beim
  // nächsten Abgleich wieder zurück.
  syncRemove(POT_ENTRY, id);
  notify();
  const media = done.media ?? [];
  dropWants(media);
  // The entry is gone either way; a media delete that fails now is taken by
  // the orphan sweep at the next diary open.
  await deleteDiaryMedia(media).catch(() => {});
  return true;
}

// ── Eingehend von den eigenen Geräten (LWW, KEIN Re-Broadcast) ───────────────

/** Fern-Eintrag übernehmen. True = übernommen. Neuester `updatedAt` gewinnt. */
export function applyIncomingDiaryEntry(incoming: DiaryEntry): boolean {
  // Nicht abgelegt ⇒ nicht uebernommen.
  const taken = act<boolean>({ entries: { op: "incoming", ...textMember("entry", incoming), zone: zone(incoming) } });
  if (taken) notifySoon();
  return taken;
}

/** Fern-Löschung übernehmen — die Medien gehen lokal mit weg. */
export function applyRemoveDiaryEntry(id: string): boolean {
  const done = act<{ removed: boolean; media?: string[] }>({ entries: { op: "remove", id, zone: zone() } });
  if (!done.removed) return false;
  notifySoon();
  const media = done.media ?? [];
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
  const hits = ask<{ yearsAgo: number; index: number }[]>({
    entries: { q: "onThisDay", entries: JSON.stringify(entries), today: localDay(today) },
  });
  return hits.map((h) => ({ yearsAgo: h.yearsAgo, entry: entries[h.index] }));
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
  const days = ask<{ date: string; index: number | null }[]>({
    entries: { q: "moodWeek", entries: JSON.stringify(entries), today: localDay(today) },
  });
  return days.map((d) => ({ date: d.date, mood: d.index === null ? null : (entries[d.index].mood ?? null) }));
}

// ── Eigene tägliche Fragen ───────────────────────────────────────────────────

export function loadDiarySettings(): DiarySettings {
  return JSON.parse(ask<string>({ questions: { q: "load" } })) as DiarySettings;
}

/**
 * `false` = the change lies nowhere. Then nothing is announced: the screen
 * keeps showing what really lies there. A change the storage refused but the
 * shelf caught (`placeLocal` → `shelved`) IS there for every `readLocal` —
 * it is shown, and the storage notice says it is not yet stored for good
 * (`DIARY_STORAGE_KEYS` watches this key).
 */
function announced(placed: boolean): boolean {
  if (placed) notify();
  return placed;
}

/** Freiwillig — Standard ist AUS, niemand muss Fragen beantworten. */
export function setDiaryQuestionsEnabled(on: boolean): boolean {
  return announced(act<boolean>({ questions: { op: "enabled", on } }));
}

export function addDiaryQuestion(text: string): boolean {
  // A new id only where a question is really added — the random draws stay as they were.
  const id = text.trim() && loadDiarySettings().questions.length < MAX_DIARY_QUESTIONS ? randomId("dq") : undefined;
  return announced(act<boolean>({ questions: { op: "add", text, ...(id ? { id } : {}) } }));
}

export function updateDiaryQuestion(id: string, text: string): boolean {
  return announced(act<boolean>({ questions: { op: "update", id, text } }));
}

export function removeDiaryQuestion(id: string): boolean {
  return announced(act<boolean>({ questions: { op: "remove", id } }));
}

/** Fern-Einstellung übernehmen — OHNE Re-Broadcast (der Verteiler schützt vor Echo). */
function applyIncomingDiarySettings(value: unknown): void {
  // Lies nowhere ⇒ not announced; the engine counts the refused write and
  // keeps the value for the next round.
  announced(act<boolean>({ questions: { op: "incoming", ...textMember("value", value) } }));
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
  return JSON.parse(ask<string>({ wants: { q: "list" } })) as DiaryMediaWant[];
}

/**
 * Withdraw the wants for media of an entry that is gone — no device has to
 * send bytes nobody will show. Only for ids no remaining entry refers to.
 */
function dropWants(ids: string[]): void {
  for (const id of act<string[]>({ wants: { op: "drop", ids } })) syncRemove(POT_MEDIA_WANT, id);
}

function removeWantLocal(id: string): boolean {
  // Nicht abgelegt ⇒ der Wunsch steht noch: dann darf auch keine Loesch-Notiz an
  // die eigenen Geraete gehen, sonst fragt nie wieder jemand nach den Bytes.
  return act<boolean>({ wants: { op: "withdraw", id } });
}

/** Habe ich die Bytes? Dann live rüberschicken. */
async function answerMediaWant(id: string): Promise<void> {
  try {
    const media = await getDiaryMedia(id);
    // Only real bytes answer (2951e): a „preview only" device (12.9) holds the
    // record with `dataUrl === ""` and stays silent; a device with the
    // original, or the own cloud, answers instead.
    if (!ask<boolean>({ media: { q: "answers", held: media ? { dataUrl: head(media.dataUrl) } : null } })) return;
    syncUpsert(POT_MEDIA, {
      id: media!.id,
      kind: media!.kind,
      dataUrl: media!.dataUrl,
      updatedAt: media!.storedAt,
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
  // Erst ablegen, dann fragen (1409e): ein Wunsch, der nirgends liegt, wird beim
  // naechsten Start nicht wiederholt — das Foto bliebe fuer immer aus.
  const fresh = act<string | null>({ wants: { op: "request", missing: [...wanted] } });
  if (fresh === null) return;
  for (const want of JSON.parse(fresh) as DiaryMediaWant[]) syncUpsert(POT_MEDIA_WANT, want);
}

/** Fern-Bytes übernehmen — der Wunsch fällt erst weg, wenn sie wirklich liegen. */
async function applyIncomingDiaryMedia(media: DiaryMediaWire): Promise<boolean> {
  // Only real bytes count (a `data:` URL) — an empty answer would overwrite a want with nothing.
  const kind = ask<DiaryMediaKind | null>({
    media: { q: "accept", media: media ? { id: media.id, kind: media.kind, dataUrl: head(media.dataUrl) } : null },
  });
  if (!kind) return false;
  // Something viewable already lies here (the original, or this device's
  // deliberate preview): keep it, the want is answered.
  const existing = await getDiaryMedia(media.id).catch(() => null);
  if (ask<boolean>({ media: { q: "viewable", existing: existing ? { dataUrl: head(existing.dataUrl), preview: head(existing.preview) } : null } })) {
    if (removeWantLocal(media.id)) syncRemove(POT_MEDIA_WANT, media.id);
    return true;
  }
  try {
    await putDiaryMedia({
      id: media.id,
      kind,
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
  const named = ask<boolean | null>({ entries: { q: "referenced", id: media?.id } });
  if (named === null) return false;
  if (!named) {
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
  const done = act<{ valid: boolean; taken: boolean; typeError?: string }>({ wants: { op: "incoming", ...textMember("want", want) } });
  if (done.valid) void answerMediaWant(want.id);
  // A `null` in the stored list: the web read `w.id` there and threw.
  if (done.typeError) throw new TypeError(done.typeError);
  // Not stored ⇒ not taken over; the engine keeps it for the next round.
  return done.taken;
}

// ── Orphan sweep ─────────────────────────────────────────────────────────────

/**
 * Removes what no entry needs any more (12.2): media in the IndexedDB that no
 * entry and no open draft refers to, and wants whose id no entry refers to.
 * Such media arise when the app is closed with an open composer, or a delete
 * of the bytes fails after the entry is gone — without the sweep they would
 * stay forever and be uploaded to the own cloud.
 *
 * `keep` = the media ids of the open draft. The grace times (in the core)
 * protect what is on its way: a composer in another tab, an entry that has
 * not arrived yet. A cloud restore writes the entries before the media, so
 * restored media are referenced by the time they land. Returns the number of
 * media removed.
 */
export async function sweepDiaryOrphans(keep: Iterable<string> = [], now: number = Date.now()): Promise<number> {
  // Unreadable entries are not „no entries" — then `null`, and nothing is swept.
  const first = act<{ referenced: string[]; staleWants: string[] } | null>({
    wants: { op: "sweep", keep: [...keep], now, locked: storageLocked() },
  });
  if (!first) return 0;
  for (const id of first.staleWants) syncRemove(POT_MEDIA_WANT, id);
  const media = await listDiaryMediaMeta();
  // Read again right before deleting: an entry saved meanwhile must keep its media.
  const gone = ask<string[] | null>({ wants: { q: "orphans", referenced: first.referenced, media, now, locked: storageLocked() } });
  if (!gone) return 0;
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
