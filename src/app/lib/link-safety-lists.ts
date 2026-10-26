/**
 * Link-Sicherheitsprüfung — Listen-Bestand auf dem Gerät (Aufgabe 866).
 *
 * ── Bauart (von Aras festgelegt, 838j/838k) ──────────────────────────────────
 * Die Listen bekannter Betrugs-/Schadseiten werden EINMAL aufs Gerät geladen
 * und danach nur noch LOKAL abgefragt. Es gibt bewusst KEINE
 * Online-Prüfung pro Link: die würde jede angetippte Adresse an einen Dritten
 * schicken (bei einer Kinder-App ein laufendes Protokoll aller Adressen, die ein
 * Kind antippt) — genau das Gegenteil des Privatsphäre-Kerns.
 *
 * EISERNE REGEL: Keine Anfrage pro Link — weder an uns noch an einen Dritten.
 * Geladen wird nur die GANZE Liste, und zwar über unseren EU-Server (3410,
 * `signaling-server/link-lists-proxy.js`), wie beim Wetter (`weather.ts`): der
 * holt sie beim Anbieter und hält sie vor, ohne IP oder Kennung des Geräts
 * weiterzugeben oder zu speichern. Bis 3410 lud das Gerät direkt von GitHub und
 * GitLab Pages (beide USA) — die sahen dabei IP, Gerätekennung und Zeit.
 * Standard AUS: wer den Schalter nie anschaltet, lädt NIE etwas.
 *
 * ── Quellen (fallbezogen von Aras freigegeben, 838k) ─────────────────────────
 * Fremd-DATEN, die wir selbst nicht herstellen können (wie Wetter/Karten) — kein
 * Fremd-CODE. Beide Wege kommen ohne eingebauten Schlüssel und ohne Konto aus:
 *  - Phishing.Database (MIT) — Betrugs-/Phishing-Adressen, von GitHub.
 *  - URLhaus (abuse.ch, CC0) — Schadprogramm-Adressen, „nur aktive"-Ausgabe.
 *    Der Direkt-Download bei abuse.ch verlangt inzwischen einen Schlüssel; weil
 *    die Daten CC0 sind, nehmen wir den freien Spiegel des malware-filter-
 *    Projekts (12-Stunden-Takt, kein Schlüssel, kein Konto).
 *
 * ── Warum Host-Listen und kein Adress-Abgleich ───────────────────────────────
 * Beide Quellen gibt es auch als volle Adress-Listen (mit Pfad). Die von
 * Phishing.Database ist 65 MB (rund 20 MB Übertragung) — das reißt die mit Aras
 * abgestimmte Größenordnung „ein paar MB". Die Host-Ausgabe ist 11 MB (3,7 MB
 * Übertragung, gemessen 28.07.2026) und ist überwiegend host-genau: Stichprobe
 * über 66 bekannte Groß-Plattformen ergab 2 Treffer (`sites.google.com`,
 * `firebasestorage.googleapis.com`) — beides tatsächlich stark missbrauchte
 * Hoster. Verglichen wird darum der HOST, und zwar exakt (nur `www.` wird
 * abgestreift): KEIN Hochrollen auf die Eltern-Domain, sonst würde ein einzelner
 * gelisteter Host eine ganze Domain mit allen Unterseiten verdächtig machen.
 *
 * ── Warum ein Hash-Feld und keine Adress-Liste im Speicher ───────────────────
 * 391.000 Hosts als Zeichenketten wären im Arbeitsspeicher eines Handys zu
 * schwer und beim Start zu langsam zu lesen. Gespeichert wird darum ein
 * Streuwert-Feld (offene Adressierung, 4 Byte je Platz): rund 4 MB, sofort
 * einsatzbereit ohne Zerlegen, Nachschlagen in konstanter Zeit. Zwei
 * unabhängige 32-Bit-Streuwerte je Host (Platz + Fingerabdruck) — die Gefahr
 * eines falschen Treffers liegt bei etwa 1 zu 10 Milliarden.
 */

import { localKey } from "@/app/lib/local-store";
// 3642t (second part): the rules of a line and a host, the hash field, the
// tables in memory with the lookup, and the overview run in the core (card 7
// part `links`, `core/src/cards/world/links.rs`, cards module). Here stay the
// download (fetch, stream, stall timer, cancel), IndexedDB, the browser's URL
// parser, the load-once glue and the events.
import { actCard, cardsReady, queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";

// Same reading as `weather.ts`: empty in the web and the shells (same origin,
// the shells' fetch wrapper points it at the backend), set in dev.
const SERVER_BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? "";
// ── Quellen ───────────────────────────────────────────────────────────────────

export interface LinkSafetySource {
  /** Stabile ID (Speicher-Schlüssel, wandert nie mit dem Anzeige-Namen). */
  id: string;
  /** Anzeige-Name in der Einstellung. */
  name: string;
  /** Download über unseren Server (`/lists/<id>`, link-lists-proxy.js) — nie direkt beim Anbieter. */
  url: string;
  /** Wo unser Server die Liste holt (Herkunft; LINK_LISTS in link-lists-proxy.js — beide ändern). */
  upstream: string;
  /** Projekt-Seite (Herkunfts-Nachweis in der Einstellung). */
  homepage: string;
  /** Lizenz der Daten. */
  license: string;
}

export const LINK_SAFETY_SOURCES: readonly LinkSafetySource[] = [
  {
    id: "phishing-database",
    name: "Phishing.Database",
    url: `${SERVER_BASE}/lists/phishing-database`,
    upstream: "https://raw.githubusercontent.com/mitchellkrogza/Phishing.Database/master/phishing-domains-ACTIVE.txt",
    homepage: "https://github.com/mitchellkrogza/Phishing.Database",
    license: "MIT",
  },
  {
    id: "urlhaus",
    name: "URLhaus (abuse.ch)",
    url: `${SERVER_BASE}/lists/urlhaus`,
    upstream: "https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt",
    homepage: "https://gitlab.com/malware-filter/urlhaus-filter",
    license: "CC0",
  },
];

/**
 * Größen-Voranzeige in der Einstellung, BEVOR etwas geladen wird („Platz-Angabe").
 * Gemessen am 28.07.2026: 3.690.087 B + 27.554 B Übertragung, 4.194.304 B +
 * 16.384 B Streuwert-Feld auf dem Gerät. Bewusst leicht aufgerundet — die Listen
 * wachsen. Nach dem Laden zeigt die Einstellung die ECHTEN Werte des Geräts.
 */
export const LINK_SAFETY_ESTIMATED_TRANSFER_BYTES = 4 * 1024 * 1024;

/** Feuert nach jeder Änderung am Listen-Bestand (geladen, aufgefrischt, gelöscht). */
export const LINK_SAFETY_LISTS_EVENT = "aregoland-link-safety-lists-changed";

/**
 * Ab wann gilt der Bestand als alt? Eine Woche (Aras' Vorgabe aus 838j als
 * leicht änderbarer Standard). Danach FRAGT die App einmal, ob aufgefrischt
 * werden soll — erzwungen wird nie etwas, und eine alte Liste prüft weiter.
 */
export const LINK_SAFETY_STALE_MS = 7 * 24 * 60 * 60 * 1000;

// ── Rechen-Seite (im Kern) ───────────────────────────────────────────────────

/** Fragt den Links-Teil des Kerns (Karte 7). */
function ask<T>(q: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.World, { links: q });
}

/** Ein Schritt des Links-Teils: Antwort + die Ereignisse, die er nennt. */
function act<T>(op: Record<string, unknown>): { ret: T; events: string[] } {
  return actCard<{ ret: T; events: string[] }>(CoreCard.World, { links: op });
}

/**
 * Host in die Vergleichsform bringen: klein, ohne Wurzel-Punkt, ohne führendes
 * `www.`. Wird auf BEIDE Seiten angewandt (Listen-Zeile und geprüfte Adresse),
 * damit `www.beispiel.de` und `beispiel.de` dasselbe treffen (Regel im Kern).
 */
export function normalizeHost(host: string): string {
  return ask<string>({ q: "normalize", host });
}

/**
 * Eine Zeile aus einer Listen-Datei zu einem Host machen — oder `null`, wenn sie
 * keiner ist (Leerzeile, `#`-Kopfzeile der URLhaus-Ausgabe, Schrott). Bewusst
 * streng: nur was wie ein Host oder eine IP aussieht (Regel im Kern).
 */
export function parseHostLine(line: string): string | null {
  return ask<string | null>({ q: "parseLine", line });
}

/**
 * Der Host-Teil, den der URL-Leser des Browsers für eine angezeigte Adresse
 * liefert. Fehlt das Schema (`beispiel.de/x`), wird `https://` angenommen —
 * genau wie beim Öffnen des Links. `null`, wenn sich kein Web-Host ergibt
 * (z.B. `mailto:`), dann wird nicht geprüft. Bleibt im Web: `new URL()` ist
 * der WHATWG-Leser des Browsers (IDNA, IPv4-Formen, Prozent-Kodierung).
 */
function parsedHostname(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:" && u.protocol !== "ftp:") return null;
    return u.hostname;
  } catch {
    return null;
  }
}

/**
 * Host einer angezeigten Adresse in Vergleichsform ({@link normalizeHost}).
 * Liefert `null`, wenn sich kein Web-Host ergibt — und solange das
 * Karten-Modul lädt.
 */
export function hostOfUrl(raw: string): string | null {
  const hostname = parsedHostname(raw);
  if (hostname === null) return null;
  const host = queryCardOr<string, null>(CoreCard.World, { links: { q: "normalize", host: hostname } }, null);
  return host || null;
}

/** Fertiges Streuwert-Feld eines Listen-Bestands. */
export interface LinkListIndex {
  /** Offene Adressierung: 0 = frei, sonst Fingerabdruck. Länge = Zweierpotenz. */
  table: Uint32Array;
  /** Anzahl eingetragener Hosts. */
  count: number;
}

/** Ein Feld, wie es zum Kern geht und zurück: `u32` little-endian, base64. */
function tableToText(table: Uint32Array): string {
  const bytes = new Uint8Array(table.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < table.length; i++) view.setUint32(i * 4, table[i], true);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function textToTable(text: string): Uint32Array {
  const bin = atob(text);
  const view = new DataView(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) view.setUint8(i, bin.charCodeAt(i));
  const table = new Uint32Array(bin.length / 4);
  for (let i = 0; i < table.length; i++) table[i] = view.getUint32(i * 4, true);
  return table;
}

/**
 * Jeder Sammler (und sein fertiges Feld) hat im Kern einen Platz. Der Platz
 * gehört einem kleinen Halter, den Sammler und Feld gemeinsam halten; ist
 * beides vergessen, gibt der Kern den Platz frei.
 */
interface Slot { id: number; gone: boolean }
const slotOf = new WeakMap<LinkListIndex, Slot>();
const freeSlots = typeof FinalizationRegistry === "undefined"
  ? null
  : new FinalizationRegistry<number>((id) => {
      try { act({ op: "drop", build: id }); } catch { /* Kern weg (Test-Ende) */ }
    });

function newSlot(id: number): Slot {
  const slot = { id, gone: false };
  freeSlots?.register(slot, id, slot);
  return slot;
}

function freeSlot(slot: Slot): void {
  if (slot.gone) return;
  slot.gone = true;
  freeSlots?.unregister(slot);
  act({ op: "drop", build: slot.id });
}

/**
 * Sammler, der Hosts im Strom entgegennimmt (die Datei kommt in Stücken vom
 * Netz) und am Ende das Feld baut. Zwischenspeicher sind nur die beiden
 * Streuwerte je Host, im Kern.
 */
export function createLinkListBuilder() {
  const slot = newSlot(act<number>({ op: "build" }).ret);
  return {
    /** Eine Roh-Zeile anbieten; liefert true, wenn sie als Host übernommen wurde. */
    addLine(line: string): boolean {
      return act<number>({ op: "lines", build: slot.id, lines: [line] }).ret === 1;
    },
    /** Viele Roh-Zeilen auf einmal (ein Stück vom Netz); liefert, wie viele übernommen wurden. */
    addLines(lines: readonly string[]): number {
      return act<number>({ op: "lines", build: slot.id, lines }).ret;
    },
    get count(): number {
      return ask<number>({ q: "count", build: slot.id });
    },
    /** Feld bauen. Doppelte Hosts fallen dabei zusammen (count zählt sie einmal). */
    finish(): LinkListIndex {
      const done = act<{ count: number; table: string }>({ op: "finish", build: slot.id }).ret;
      const index = { table: textToTable(done.table), count: done.count };
      slotOf.set(index, slot);
      return index;
    },
    /** Den Platz im Kern freigeben (ein abgebrochenes Laden). */
    dispose(): void {
      freeSlot(slot);
    },
  };
}

/** Der Platz eines Felds im Kern — ein fremdes (z.B. selbst gebautes) Feld bekommt einen. */
function slotFor(index: LinkListIndex): Slot {
  let slot = slotOf.get(index);
  if (!slot || slot.gone) {
    slot = newSlot(act<number>({ op: "adopt", table: tableToText(index.table) }).ret);
    slotOf.set(index, slot);
  }
  return slot;
}

/** Steht dieser (bereits normalisierte) Host im Feld? */
export function indexHasHost(index: LinkListIndex, host: string): boolean {
  return ask<boolean>({ q: "has", build: slotFor(index).id, host });
}

// ── Bestands-Übersicht (localStorage, klein und sofort lesbar) ───────────────

/**
 * Die Übersicht liegt in localStorage, damit die Einstellungs-Seite und die
 * Alters-Prüfung sie ohne Warten haben. Sie wandert NICHT zwischen den Geräten
 * (kein sync-engine-Topf): sie beschreibt, was auf DIESEM Gerät liegt. Gelesen
 * und geschrieben vom Kern (Karte 7, Teil `links`); hier steht die Erklärung.
 */
export const LINK_SAFETY_LISTS_KEY = localKey("aregoland_link_safety_lists", {
  stays: "cache",
  why: "Übersicht der auf DIESES Gerät geladenen Betrugs-Listen; jedes Gerät lädt sie selbst.",
});

export interface LinkSafetySourceStatus {
  id: string;
  /** Eingetragene Hosts. */
  entryCount: number;
  /** Tatsächlich übertragene Bytes (Content-Length, also komprimiert). */
  transferBytes: number;
  /** Belegter Platz des Streuwert-Felds auf dem Gerät. */
  storedBytes: number;
  /** Zeitpunkt des Ladens (ms seit 1970). */
  fetchedAt: number;
}

export interface LinkSafetyStatus {
  /** Mindestens eine Liste liegt auf dem Gerät. */
  loaded: boolean;
  /** ÄLTESTER Lade-Zeitpunkt über alle Listen — daran hängt die Alters-Frage. */
  fetchedAt: number | null;
  entryCount: number;
  transferBytes: number;
  storedBytes: number;
  sources: LinkSafetySourceStatus[];
}

const EMPTY_STATUS: LinkSafetyStatus = {
  loaded: false,
  fetchedAt: null,
  entryCount: 0,
  transferBytes: 0,
  storedBytes: 0,
  sources: [],
};

/** Die Übersicht, wie sie liegt — nur Einträge mit Text-`id` und Zahl-`fetchedAt` (Kern). */
function readSummary(): LinkSafetySourceStatus[] {
  return JSON.parse(ask<string>({ q: "summary" })) as LinkSafetySourceStatus[];
}

/** Feuert die Listen-Ereignisse, die der Kern nennt. */
function fireLists(events: readonly string[]): void {
  if (typeof window === "undefined") return;
  for (const e of events) if (e === LINK_SAFETY_LISTS_EVENT) window.dispatchEvent(new Event(LINK_SAFETY_LISTS_EVENT));
}

/** Leer → entfernt, sonst geschrieben; Speicher voll/gesperrt — der Bestand bleibt trotzdem nutzbar. */
function writeSummary(sources: LinkSafetySourceStatus[]): void {
  fireLists(act({ op: "writeSummary", sources: JSON.stringify(sources) }).events);
}

/** Eine Summe aus dem Kern: Zahl, Text — oder NaN/±Unendlich (JSON kennt sie nicht). */
function sumOf(v: unknown): number {
  if (v && typeof v === "object" && "$num" in v) return Number((v as { $num: string }).$num);
  return v as number;
}

/**
 * Was liegt auf diesem Gerät? Sofort (ohne await) lesbar. `fetchedAt` ist der
 * ÄLTESTE Lade-Zeitpunkt; die Summen addieren wie JavaScript (Regel im Kern).
 * Solange das Karten-Modul lädt: nichts geladen.
 */
export function getLinkSafetyStatus(): LinkSafetyStatus {
  const s = queryCardOr<{ loaded: boolean; fetchedAt: number | null; entryCount: unknown; transferBytes: unknown; storedBytes: unknown; sources: string } | null, null>(
    CoreCard.World, { links: { q: "status" } }, null,
  );
  if (!s || !s.loaded) return EMPTY_STATUS;
  return {
    loaded: true,
    fetchedAt: s.fetchedAt,
    entryCount: sumOf(s.entryCount),
    transferBytes: sumOf(s.transferBytes),
    storedBytes: sumOf(s.storedBytes),
    sources: JSON.parse(s.sources) as LinkSafetySourceStatus[],
  };
}

// ── Ablage (IndexedDB — die Felder sind zu groß für localStorage) ────────────

const DB_NAME = "aregoland-link-safety";
const DB_VERSION = 1;
const STORE = "lists";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("link_safety_indexeddb_unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

interface StoredList {
  id: string;
  table: Uint32Array;
  count: number;
}

async function putStoredList(entry: StoredList): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function getStoredList(id: string): Promise<StoredList | null> {
  const db = await openDb();
  try {
    return await new Promise<StoredList | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve((req.result as StoredList) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function clearStoredLists(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Alter des Bestands in ganzen Tagen (nach der ÄLTESTEN Liste, damit eine
 * einzeln nachgeladene Liste den Bestand nicht jünger aussehen lässt als er ist).
 * `null`, wenn nichts geladen ist.
 */
export function linkSafetyAgeDays(): number | null {
  return queryCardOr<number | null, null>(CoreCard.World, { links: { q: "ageDays" } }, null);
}

/** Ist der Bestand älter als {@link LINK_SAFETY_STALE_MS}? */
export function isLinkSafetyStale(): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.World, { links: { q: "stale" } }, false);
}

// ── Felder im Arbeitsspeicher ────────────────────────────────────────────────

// Die Felder selbst liegen im Kern (einmal geladen, danach kostet jede Prüfung
// nichts mehr — kein Netz, keine DB); hier nur, ob schon geladen wurde.
let indexLoaded = false;
let loadingIndexes: Promise<boolean> | null = null;

// ── Laden vom Anbieter ───────────────────────────────────────────────────────

export interface LinkSafetyProgress {
  /** 1-basiert, für „Liste 1 von 2". */
  sourceIndex: number;
  sourceCount: number;
  sourceName: string;
  /** Bisher entpackt gelesene Bytes dieser Liste. */
  bytes: number;
}

export interface LinkSafetyDownloadResult {
  status: LinkSafetyStatus;
  /** Namen der Quellen, die nicht geladen werden konnten. */
  failed: string[];
  /** 2941f: unterwegs abgebrochen ({@link cancelLinkSafetyDownload}) — nichts abgelegt. */
  cancelled?: boolean;
}

/** Bricht ab, wenn 45 s lang kein Stück mehr ankommt (hängende Verbindung). */
const STALL_MS = 45_000;

/**
 * 2941f: Obergrenze je Liste (entpackt gelesene Bytes). Gemessen sind heute
 * rund 3,7 MB (siehe oben); das Sechzehnfache lässt den Listen Raum zum
 * Wachsen. Vorher las der Lader ohne jede Grenze — eine kaputte oder
 * übernommene Quelle hätte das Gerät bis zum Absturz vollschreiben können.
 */
export const LINK_SAFETY_MAX_LIST_BYTES = 64 * 1024 * 1024;

/**
 * 2941f: Abbruch eines laufenden Ladens. Jeder Abbruch (Schalter aus, Listen
 * löschen) zählt die Runde hoch; ein Laden, das in einer älteren Runde begann,
 * legt danach nichts mehr ab. Vorher lief es weiter und schrieb die Listen
 * hinter dem Ausschalten bzw. dem Löschen wieder hin.
 */
let downloadRound = 0;
let activeDownload: AbortController | null = null;

export function cancelLinkSafetyDownload(): void {
  downloadRound++;
  try { activeDownload?.abort(); } catch { /* schon zu */ }
  activeDownload = null;
}

async function downloadSource(
  source: LinkSafetySource,
  onChunk: (bytes: number) => void,
): Promise<{ index: LinkListIndex; transferBytes: number }> {
  const controller = new AbortController();
  activeDownload = controller;
  let stall = setTimeout(() => controller.abort(), STALL_MS);
  const bumpStall = () => {
    clearTimeout(stall);
    stall = setTimeout(() => controller.abort(), STALL_MS);
  };

  let builder: ReturnType<typeof createLinkListBuilder> | null = null;
  try {
    const res = await fetch(source.url, { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new Error(`link_safety_http_${res.status}`);

    // Content-Length ist bei CORS freigegeben und nennt die WIRKLICH übertragenen
    // (komprimierten) Bytes — das ist die Zahl, die den Nutzer sein Datenvolumen
    // kostet. Fehlt sie, zählen wir ersatzweise die entpackten Bytes.
    const declared = Number(res.headers.get("content-length") ?? "");
    builder = createLinkListBuilder();
    let decodedBytes = 0;

    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let rest = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bumpStall();
        decodedBytes += value.byteLength;
        if (decodedBytes > LINK_SAFETY_MAX_LIST_BYTES) {
          controller.abort();
          throw new Error("link_safety_too_large");
        }
        const text = rest + decoder.decode(value, { stream: true });
        const lines = text.split("\n");
        rest = lines.pop() ?? "";
        builder.addLines(lines);
        onChunk(decodedBytes);
      }
      const tail = rest + decoder.decode();
      builder.addLines(tail.split("\n"));
    } else {
      // Umgebung ohne Strom-Leser: in einem Stück lesen.
      if (Number.isFinite(declared) && declared > LINK_SAFETY_MAX_LIST_BYTES) {
        throw new Error("link_safety_too_large");
      }
      const text = await res.text();
      decodedBytes = text.length;
      if (decodedBytes > LINK_SAFETY_MAX_LIST_BYTES) throw new Error("link_safety_too_large");
      builder.addLines(text.split("\n"));
      onChunk(decodedBytes);
    }

    const index = builder.finish();
    if (index.count === 0) throw new Error("link_safety_empty_list");
    return {
      index,
      transferBytes: Number.isFinite(declared) && declared > 0 ? declared : decodedBytes,
    };
  } catch (err) {
    // Nichts abgelegt: der Platz des Sammlers im Kern geht wieder frei.
    builder?.dispose();
    throw err;
  } finally {
    clearTimeout(stall);
    if (activeDownload === controller) activeDownload = null;
  }
}

/**
 * Die freigegebenen Listen einmal laden und lokal ablegen. Wird NUR auf eine
 * bewusste Nutzer-Handlung hin gerufen (Schalter anschalten, „auffrischen") —
 * nie von selbst im Hintergrund.
 *
 * Teil-Erfolg ist erlaubt: was geladen wurde, bleibt liegen und wird geprüft;
 * die fehlgeschlagenen Quellen stehen in `failed` und behalten ihren alten
 * Bestand (samt altem Datum, damit die Alters-Frage ehrlich bleibt).
 */
export async function downloadLinkSafetyLists(
  onProgress?: (p: LinkSafetyProgress) => void,
): Promise<LinkSafetyDownloadResult> {
  const round = downloadRound;
  const cancelled = () => round !== downloadRound;
  if (!cardsReady()) await whenCards();
  const previous = readSummary();
  const next: LinkSafetySourceStatus[] = [];
  const failed: string[] = [];

  for (let i = 0; i < LINK_SAFETY_SOURCES.length; i++) {
    const source = LINK_SAFETY_SOURCES[i];
    if (cancelled()) break;
    try {
      const { index, transferBytes } = await downloadSource(source, bytes =>
        onProgress?.({
          sourceIndex: i + 1,
          sourceCount: LINK_SAFETY_SOURCES.length,
          sourceName: source.name,
          bytes,
        }),
      );
      try {
        if (cancelled()) break;
        await putStoredList({ id: source.id, table: index.table, count: index.count });
        if (cancelled()) break;
        keepIndex(source.id, index);
        next.push({
          id: source.id,
          entryCount: index.count,
          transferBytes,
          storedBytes: index.table.byteLength,
          fetchedAt: Date.now(),
        });
      } finally {
        releaseIndex(index);
      }
    } catch {
      failed.push(source.name);
      const old = previous.find(p => p.id === source.id);
      if (old) next.push(old);
    }
  }

  if (cancelled()) return { status: getLinkSafetyStatus(), failed: [], cancelled: true };
  writeSummary(next);
  return { status: getLinkSafetyStatus(), failed };
}

/** Alles wieder freigeben (Platz zurückholen). */
export async function deleteLinkSafetyLists(): Promise<void> {
  cancelLinkSafetyDownload();
  indexLoaded = false;
  if (!cardsReady()) await whenCards();
  act({ op: "clear" });
  try {
    await clearStoredLists();
  } catch {
    /* Kein IndexedDB — dann liegt auch nichts da. */
  }
  writeSummary([]);
}

// ── Nachschlagen ─────────────────────────────────────────────────────────────

/**
 * Holt die abgelegten Felder EINMAL in den Arbeitsspeicher. Danach kostet jede
 * Prüfung nichts mehr (kein Netz, keine Datenbank). Liefert false, wenn nichts
 * da ist — dann wird nicht geprüft.
 */
export function ensureLinkSafetyIndexLoaded(): Promise<boolean> {
  if (!cardsReady()) return whenCards().then(() => ensureLinkSafetyIndexLoaded());
  if (indexLoaded) return Promise.resolve(isLinkSafetyIndexReady());
  if (loadingIndexes) return loadingIndexes;

  loadingIndexes = (async () => {
    const summary = readSummary();
    for (const entry of summary) {
      if (ask<string[]>({ q: "indexed" }).includes(entry.id)) continue;
      try {
        const stored = await getStoredList(entry.id);
        if (stored?.table && stored.table.length > 0) {
          act({ op: "load", source: entry.id, table: tableToText(new Uint32Array(stored.table)) });
        }
      } catch {
        /* Feld nicht lesbar — diese Quelle prüft dann eben nicht mit. */
      }
    }
    // Übersicht und Ablage auseinandergelaufen (Browser hat IndexedDB geräumt):
    // Dann gilt „nichts geladen", damit die Einstellung nicht Schutz vortäuscht
    // — 2941f: auch wenn nur EINE Quelle fehlt (Regel im Kern, über die
    // Übersicht von vorhin).
    fireLists(act({ op: "trim", sources: JSON.stringify(summary) }).events);
    indexLoaded = true;
    loadingIndexes = null;
    const ready = isLinkSafetyIndexReady();
    // Weckt die Prüf-Stelle: bis hierher konnte sie nicht prüfen, ab jetzt schon.
    if (typeof window !== "undefined" && ready) {
      window.dispatchEvent(new Event(LINK_SAFETY_LISTS_EVENT));
    }
    return ready;
  })();

  return loadingIndexes;
}

/** Ein frisch geladenes Feld prüft ab jetzt mit (der Kern übernimmt seinen Platz). */
function keepIndex(sourceId: string, index: LinkListIndex): void {
  const slot = slotFor(index);
  act({ op: "keep", build: slot.id, source: sourceId });
  slot.gone = true;
  freeSlots?.unregister(slot);
}

/** Den Platz eines nicht übernommenen Felds im Kern freigeben. */
function releaseIndex(index: LinkListIndex): void {
  const slot = slotOf.get(index);
  if (slot) freeSlot(slot);
}

/** Liegt mindestens ein Feld im Arbeitsspeicher? Nur dann kann geprüft werden. */
export function isLinkSafetyIndexReady(): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.World, { links: { q: "ready" } }, false);
}

/**
 * Steht die Adresse auf einer geladenen Liste? Rein lokal, ohne await — setzt
 * voraus, dass {@link ensureLinkSafetyIndexLoaded} einmal gelaufen ist. Liefert
 * `false`, solange nichts geladen ist (dann wird eben nicht gewarnt) und
 * solange das Karten-Modul lädt. Der Host wird exakt verglichen — kein
 * Hochrollen auf die Eltern-Domain (Kern).
 */
export function isLinkListed(url: string): boolean {
  const hostname = parsedHostname(url);
  if (hostname === null) return false;
  return queryCardOr<boolean, boolean>(CoreCard.World, { links: { q: "listed", hostname } }, false);
}
