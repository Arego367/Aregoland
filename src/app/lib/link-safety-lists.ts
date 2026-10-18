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

import { writeLocal, localKey } from "@/app/lib/local-store";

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

// ── Reine Rechen-Seite (ohne Browser-Umgebung testbar) ───────────────────────

/**
 * Host in die Vergleichsform bringen: klein, ohne Wurzel-Punkt, ohne führendes
 * `www.`. Wird auf BEIDE Seiten angewandt (Listen-Zeile und geprüfte Adresse),
 * damit `www.beispiel.de` und `beispiel.de` dasselbe treffen.
 */
export function normalizeHost(host: string): string {
  let s = host.trim().toLowerCase();
  // IPv6 kommt aus `new URL()` in eckigen Klammern, in den Listen ohne.
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  while (s.endsWith(".")) s = s.slice(0, -1);
  if (s.startsWith("www.")) s = s.slice(4);
  return s;
}

/**
 * Eine Zeile aus einer Listen-Datei zu einem Host machen — oder `null`, wenn sie
 * keiner ist (Leerzeile, `#`-Kopfzeile der URLhaus-Ausgabe, Schrott). Bewusst
 * streng: nur was wie ein Host oder eine IP aussieht, kommt ins Feld.
 */
export function parseHostLine(line: string): string | null {
  const raw = line.trim();
  if (!raw || raw.startsWith("#") || raw.startsWith("!")) return null;
  const host = normalizeHost(raw);
  if (host.length < 4 || host.length > 253) return null;
  // Kein Pfad, kein Schema, kein Leerzeichen — sonst ist es keine reine Host-Zeile.
  if (!/^[a-z0-9._:\-[\]]+$/.test(host)) return null;
  // Muss einen Punkt (Domain/IPv4) oder Doppelpunkt (IPv6) enthalten.
  if (!host.includes(".") && !host.includes(":")) return null;
  return host;
}

/**
 * Host einer angezeigten Adresse. Fehlt das Schema (`beispiel.de/x`), wird
 * `https://` angenommen — genau wie beim Öffnen des Links. Liefert `null`, wenn
 * sich kein Web-Host ergibt (z.B. `mailto:`), dann wird nicht geprüft.
 */
export function hostOfUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:" && u.protocol !== "ftp:") return null;
    const host = normalizeHost(u.hostname);
    return host || null;
  } catch {
    return null;
  }
}

/** FNV-1a über 32 Bit mit Murmur3-Nachmischung — schnell, gut gestreut, Eigenbau. */
function hash32(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

const SEED_SLOT = 0x811c9dc5;
const SEED_FINGERPRINT = 0x9e3779b9;

/** 0 markiert einen freien Platz — ein Fingerabdruck 0 wird auf 1 gezogen. */
function fingerprintOf(host: string): number {
  const fp = hash32(host, SEED_FINGERPRINT);
  return fp === 0 ? 1 : fp;
}

/** Fertiges Streuwert-Feld eines Listen-Bestands. */
export interface LinkListIndex {
  /** Offene Adressierung: 0 = frei, sonst Fingerabdruck. Länge = Zweierpotenz. */
  table: Uint32Array;
  /** Anzahl eingetragener Hosts. */
  count: number;
}

/** Kleinste Zweierpotenz ≥ 2·n (Füllgrad ≤ 0,5 — hält das Suchen kurz). */
function tableSizeFor(n: number): number {
  let size = 16;
  while (size < n * 2) size *= 2;
  return size;
}

/**
 * Sammler, der Hosts im Strom entgegennimmt (die Datei kommt in Stücken vom
 * Netz) und am Ende das Feld baut. Zwischenspeicher sind nur die beiden
 * Streuwerte je Host (8 Byte), nicht die Zeichenketten.
 */
export function createLinkListBuilder() {
  let pairs = new Uint32Array(1 << 15);
  let used = 0;

  const addHost = (host: string): void => {
    if (used + 2 > pairs.length) {
      const bigger = new Uint32Array(pairs.length * 2);
      bigger.set(pairs);
      pairs = bigger;
    }
    pairs[used++] = hash32(host, SEED_SLOT);
    pairs[used++] = fingerprintOf(host);
  };

  return {
    /** Eine Roh-Zeile anbieten; liefert true, wenn sie als Host übernommen wurde. */
    addLine(line: string): boolean {
      const host = parseHostLine(line);
      if (!host) return false;
      addHost(host);
      return true;
    },
    get count(): number {
      return used / 2;
    },
    /** Feld bauen. Doppelte Hosts fallen dabei zusammen (count zählt sie einmal). */
    finish(): LinkListIndex {
      const size = tableSizeFor(used / 2);
      const mask = size - 1;
      const table = new Uint32Array(size);
      let unique = 0;
      for (let i = 0; i < used; i += 2) {
        const fp = pairs[i + 1];
        let slot = pairs[i] & mask;
        for (;;) {
          const cur = table[slot];
          if (cur === 0) {
            table[slot] = fp;
            unique++;
            break;
          }
          if (cur === fp) break; // schon drin (oder gleicher Fingerabdruck — egal)
          slot = (slot + 1) & mask;
        }
      }
      return { table, count: unique };
    },
  };
}

/** Steht dieser (bereits normalisierte) Host im Feld? */
export function indexHasHost(index: LinkListIndex, host: string): boolean {
  const mask = index.table.length - 1;
  if (mask <= 0) return false;
  const fp = fingerprintOf(host);
  let slot = hash32(host, SEED_SLOT) & mask;
  for (let probes = 0; probes <= mask; probes++) {
    const cur = index.table[slot];
    if (cur === 0) return false;
    if (cur === fp) return true;
    slot = (slot + 1) & mask;
  }
  return false;
}

// ── Bestands-Übersicht (localStorage, klein und sofort lesbar) ───────────────

/**
 * Die Übersicht liegt in localStorage, damit die Einstellungs-Seite und die
 * Alters-Prüfung sie ohne Warten haben. Sie wandert NICHT zwischen den Geräten
 * (kein sync-engine-Topf): sie beschreibt, was auf DIESEM Gerät liegt.
 */
const SUMMARY_KEY = localKey("aregoland_link_safety_lists", {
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

function readSummary(): LinkSafetySourceStatus[] {
  try {
    const raw = localStorage.getItem(SUMMARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is LinkSafetySourceStatus =>
        !!s && typeof s.id === "string" && typeof s.fetchedAt === "number",
    );
  } catch {
    return [];
  }
}

function writeSummary(sources: LinkSafetySourceStatus[]): void {
  try {
    if (sources.length === 0) localStorage.removeItem(SUMMARY_KEY);
    else writeLocal(SUMMARY_KEY, JSON.stringify(sources));
  } catch {
    /* Speicher voll/gesperrt — der Bestand bleibt trotzdem nutzbar. */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(LINK_SAFETY_LISTS_EVENT));
  }
}

/** Was liegt auf diesem Gerät? Sofort (ohne await) lesbar. */
export function getLinkSafetyStatus(): LinkSafetyStatus {
  const sources = readSummary();
  if (sources.length === 0) return EMPTY_STATUS;
  return {
    loaded: true,
    fetchedAt: Math.min(...sources.map(s => s.fetchedAt)),
    entryCount: sources.reduce((n, s) => n + s.entryCount, 0),
    transferBytes: sources.reduce((n, s) => n + s.transferBytes, 0),
    storedBytes: sources.reduce((n, s) => n + s.storedBytes, 0),
    sources,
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
  const { fetchedAt } = getLinkSafetyStatus();
  if (!fetchedAt) return null;
  return Math.max(0, Math.floor((Date.now() - fetchedAt) / (24 * 60 * 60 * 1000)));
}

/** Ist der Bestand älter als {@link LINK_SAFETY_STALE_MS}? */
export function isLinkSafetyStale(): boolean {
  const { fetchedAt } = getLinkSafetyStatus();
  if (!fetchedAt) return false;
  return Date.now() - fetchedAt > LINK_SAFETY_STALE_MS;
}

// ── Felder im Arbeitsspeicher ────────────────────────────────────────────────

/** Einmal geladen, danach kostet jede Prüfung nichts mehr (kein Netz, keine DB). */
const indexCache = new Map<string, LinkListIndex>();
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

  try {
    const res = await fetch(source.url, { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new Error(`link_safety_http_${res.status}`);

    // Content-Length ist bei CORS freigegeben und nennt die WIRKLICH übertragenen
    // (komprimierten) Bytes — das ist die Zahl, die den Nutzer sein Datenvolumen
    // kostet. Fehlt sie, zählen wir ersatzweise die entpackten Bytes.
    const declared = Number(res.headers.get("content-length") ?? "");
    const builder = createLinkListBuilder();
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
        for (const line of lines) builder.addLine(line);
        onChunk(decodedBytes);
      }
      const tail = rest + decoder.decode();
      for (const line of tail.split("\n")) builder.addLine(line);
    } else {
      // Umgebung ohne Strom-Leser: in einem Stück lesen.
      if (Number.isFinite(declared) && declared > LINK_SAFETY_MAX_LIST_BYTES) {
        throw new Error("link_safety_too_large");
      }
      const text = await res.text();
      decodedBytes = text.length;
      if (decodedBytes > LINK_SAFETY_MAX_LIST_BYTES) throw new Error("link_safety_too_large");
      for (const line of text.split("\n")) builder.addLine(line);
      onChunk(decodedBytes);
    }

    const index = builder.finish();
    if (index.count === 0) throw new Error("link_safety_empty_list");
    return {
      index,
      transferBytes: Number.isFinite(declared) && declared > 0 ? declared : decodedBytes,
    };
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
  const previous = readSummary();
  const next: LinkSafetySourceStatus[] = [];
  const failed: string[] = [];
  const round = downloadRound;
  const cancelled = () => round !== downloadRound;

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
      if (cancelled()) break;
      await putStoredList({ id: source.id, table: index.table, count: index.count });
      if (cancelled()) break;
      indexCache.set(source.id, index);
      next.push({
        id: source.id,
        entryCount: index.count,
        transferBytes,
        storedBytes: index.table.byteLength,
        fetchedAt: Date.now(),
      });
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
  indexCache.clear();
  indexLoaded = false;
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
  if (indexLoaded) return Promise.resolve(indexCache.size > 0);
  if (loadingIndexes) return loadingIndexes;

  loadingIndexes = (async () => {
    const summary = readSummary();
    for (const entry of summary) {
      if (indexCache.has(entry.id)) continue;
      try {
        const stored = await getStoredList(entry.id);
        if (stored?.table && stored.table.length > 0) {
          indexCache.set(entry.id, { table: new Uint32Array(stored.table), count: stored.count });
        }
      } catch {
        /* Feld nicht lesbar — diese Quelle prüft dann eben nicht mit. */
      }
    }
    // Übersicht und Ablage auseinandergelaufen (Browser hat IndexedDB geräumt):
    // Dann gilt „nichts geladen", damit die Einstellung nicht Schutz vortäuscht.
    // 2941f: auch wenn nur EINE Quelle fehlt — vorher nannte die Übersicht sie
    // weiter als geladen (Einträge, Datum), obwohl sie nicht mitprüfte.
    const present = summary.filter((entry) => indexCache.has(entry.id));
    if (present.length !== summary.length) writeSummary(present);
    indexLoaded = true;
    loadingIndexes = null;
    // Weckt die Prüf-Stelle: bis hierher konnte sie nicht prüfen, ab jetzt schon.
    if (typeof window !== "undefined" && indexCache.size > 0) {
      window.dispatchEvent(new Event(LINK_SAFETY_LISTS_EVENT));
    }
    return indexCache.size > 0;
  })();

  return loadingIndexes;
}

/** Liegt mindestens ein Feld im Arbeitsspeicher? Nur dann kann geprüft werden. */
export function isLinkSafetyIndexReady(): boolean {
  return indexCache.size > 0;
}

/**
 * Steht die Adresse auf einer geladenen Liste? Rein lokal, ohne await — setzt
 * voraus, dass {@link ensureLinkSafetyIndexLoaded} einmal gelaufen ist. Liefert
 * `false`, solange nichts geladen ist (dann wird eben nicht gewarnt).
 */
export function isLinkListed(url: string): boolean {
  if (indexCache.size === 0) return false;
  const host = hostOfUrl(url);
  if (!host) return false;
  for (const index of indexCache.values()) {
    if (indexHasHost(index, host)) return true;
  }
  return false;
}
