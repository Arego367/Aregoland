/**
 * Aregoland — einen gebundenen Inhalt als STROM zeigen (Card 6.95, Aufgabe 1215b).
 *
 * WARUM: Nach 1215a liegt ein großer Eintrag in Stücken, und jedes Stück wird
 * einzeln geholt und aufgemacht. Der Betrachter bekam davon aber nichts mit — er
 * wartete, bis alles da war, und bekam dann EINEN fertigen Klotz. Ein Film
 * musste also erst ganz geladen werden, bevor die erste Sekunde lief, und über
 * die harte 2-GB-Grenze eines Blobs kam er gar nicht.
 *
 * WIE: Der Anzeige-Bereich bekommt eine gewöhnliche Adresse
 * (`/__regal/<Kennung>`), und unser eigener Service Worker beantwortet sie —
 * mit Bereichs-Anfragen (`Range`), so wie ein Datei-Server. Springt jemand im
 * Film an Minute 40, fragt der Abspieler genau die Bytes ab Minute 40 an; wir
 * machen die zwei Stücke auf, die dort liegen, und geben sie heraus. Der Rest
 * der Datei wird nie angefasst.
 *
 * WER WAS WEISS — die Aufteilung ist der Kern:
 *  - Der **Service Worker** ist eine dumme Leitung. Er kennt weder Schlüssel
 *    noch Stücke; er fragt die Seite „gib mir Byte X bis Y" und reicht durch,
 *    was zurückkommt.
 *  - Die **Seite** hält den Eintrags-Schlüssel (wie bisher, aus der Berechtigung)
 *    und macht die Stücke auf. Ohne offene Seite gibt es nichts — schließt sie,
 *    läuft die Adresse ins Leere.
 * Damit ändert sich an **S16** nichts: der Klartext entsteht im Arbeitsspeicher
 * und endet dort, kein Stück und kein Zwischenstand geht auf das Dateisystem.
 *
 * NIE MEHR ALS EINE HANDVOLL STÜCKE: was aufgemacht wurde, liegt in einem
 * kleinen Vorrat ({@link MAX_CACHED_CHUNKS}) — genug, damit ein Abspieler beim
 * Vorwärtslesen nicht dasselbe Stück zweimal aufmacht, und klein genug, dass der
 * Arbeitsspeicher flach bleibt.
 *
 * ZWEI LEITUNGEN, EINE RECHNUNG (1215p): Im Web beantwortet der Service Worker
 * die Adresse. In der eingebetteten Hülle (Android und Schreibtisch, Origin
 * `tauri.localhost`) gibt es keinen — dort meldet die Hülle selbst ein eigenes
 * Protokoll an (`regal:`) und reicht jede Bereichs-Anfrage an diese Seite
 * weiter (`regal_stream.rs`). Gerechnet wird beides Mal HIER; nur der Träger
 * unterscheidet sich. Damit gibt es auf keinem Gerät mehr einen fertigen
 * Klartext-Blob — und damit weder die still tötende 2-GB-Wand noch das
 * Auslagern des Klartexts in Dateien durch den Browser (**S16**).
 *
 * {@link streamingAvailable} sagt, ob hier überhaupt eine Leitung da ist; ohne
 * sie gibt der Aufrufer keine Adresse aus, die niemand beantwortet (**S7**).
 */

import {
  STREAM_URL_PREFIX,
  STREAM_RANGE_MESSAGE,
  type StreamAnswer,
} from '@/app/lib/space-download-stream-protocol';
import { isTauri } from '@/app/lib/tauri-bridge';
import { CoreCard, queryCard, queryCardOr, whenCards, cardsReady } from '@/app/lib/core/app-core';

export { STREAM_URL_PREFIX, STREAM_RANGE_MESSAGE };

// 3835aj: the ranges' rules are the core's (`core/src/cards/cloud/stream.rs`, part
// `streamRules`, card 10 10.59): the `Range` header, the pieces of a range, the
// answers' plans and one span's end. The pieces, their cache and the two answer
// lines stay here.
const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { streamRules: q });
const J = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);

/**
 * So viele aufgemachte Stücke liegen höchstens gleichzeitig im Vorrat. Vier ×
 * 8 MiB ≈ 32 MiB — der Abspieler liest meist vorwärts und trifft damit fast
 * immer, ohne dass sich der Klartext im Speicher stapelt.
 */
export const MAX_CACHED_CHUNKS = 4;

/**
 * So viel geht in EINER Antwort heraus. Ein Abspieler fragt gern `bytes=0-`
 * („den ganzen Rest") — würden wir das wörtlich nehmen, läge die Datei wieder am
 * Stück im Speicher. Stattdessen kommt der Rest in Häppchen nach, während er
 * liest; der Kopf der Antwort nennt trotzdem die volle Spanne, sodass Springen
 * und Fortschritts-Balken stimmen.
 */
export const MAX_RANGE_SPAN_BYTES = 8 * 1024 * 1024;

/** Woher die Bytes kommen — der Aufrufer weiß, wie ein Stück aufgemacht wird. */
export interface StreamSource {
  /** Klartext-Größe der ganzen Datei. */
  sizeBytes: number;
  /** Klartext-Bytes je Stück. */
  chunkBytes: number;
  chunkCount: number;
  mimeType: string;
  /** Den Klartext EINES Stücks holen — geprüft. Wirft, wenn es nicht geht. */
  readChunk(index: number): Promise<Uint8Array>;
}

/** Ein Ausschnitt aus einem Stück: welches, und welche Bytes daraus. */
export interface ChunkSlice {
  index: number;
  /** Erstes Byte IM STÜCK (einschließlich). */
  from: number;
  /** Letztes Byte IM STÜCK (einschließlich). */
  to: number;
}

/**
 * Welche Stücke einen Byte-Bereich abdecken — reine Rechnung, das Herz des
 * Springens. `start`/`end` sind einschließlich, wie im `Range`-Kopf.
 */
export function chunksForRange(
  start: number,
  end: number,
  chunkBytes: number,
  sizeBytes: number,
): ChunkSlice[] {
  // While the cards module loads: no pieces (nothing is handed out).
  return JSON.parse(queryCardOr<string, string>(CoreCard.Cloud, { streamRules: { q: 'chunks', start, end, chunkBytes, size: sizeBytes } }, '[]'));
}

/**
 * Einen `Range`-Kopf lesen. Nur die eine Form, die Abspieler schicken
 * (`bytes=<von>-<bis>`, `bytes=<von>-`, `bytes=-<letzte>`); alles andere heißt
 * „kein Bereich", und dann geht die ganze Datei als Strom heraus.
 * `null` = kein/unbrauchbarer Bereich. `unsatisfiable` = außerhalb der Datei.
 */
export function parseRangeHeader(
  header: string | null,
  sizeBytes: number,
): { start: number; end: number } | null | 'unsatisfiable' {
  // While the cards module loads: no range (the answers wait for it anyway).
  return JSON.parse(queryCardOr<string, string>(CoreCard.Cloud, { streamRules: { q: 'range', header: J(header), size: sizeBytes } }, 'null'));
}

// ── 3835aj: the answers' plans, one by one ───────────────────────────────────

/** The service worker's head answer: 416 outside the file; else the asked range and the first span of it. */
function headPlan(rangeHeader: string | null, sizeBytes: number):
  | { status: 416 }
  | { status: 200 | 206; rangeStart: number; rangeEnd: number; spanEnd: number } {
  return JSON.parse(ask<string>({ q: 'headPlan', header: J(rangeHeader), size: sizeBytes }));
}

/** The native answer: a small file without a range goes whole (200), everything else as one span (206). */
function nativePlan(rangeHeader: string | null, sizeBytes: number):
  | { status: 416 }
  | { status: 200 | 206; start: number; end: number } {
  return JSON.parse(ask<string>({ q: 'nativePlan', header: J(rangeHeader), size: sizeBytes }));
}

/** One span from `start` toward `end`, at most MAX_RANGE_SPAN_BYTES. */
function spanEndOf(start: number, end: number): number {
  return ask<number>({ q: 'spanEnd', start, end });
}

// ── Register der ausgegebenen Adressen ──────────────────────────────────────

interface LiveStream {
  source: StreamSource;
  /** Kleiner Vorrat aufgemachter Stücke, älteste zuerst raus. */
  cache: Map<number, Uint8Array>;
}

const streams = new Map<string, LiveStream>();
let messageWired = false;

/**
 * Beantwortet die Hülle selbst? In der eingebetteten Hülle gibt es keinen
 * Service Worker, dafür das eigene Protokoll aus `regal_stream.rs`.
 */
export function nativeStreamingAvailable(): boolean {
  return isTauri();
}

/**
 * Gibt es hier einen Service Worker, der die Adresse beantworten würde? Geprüft
 * wird der CONTROLLER, nicht bloß die Registrierung: eine Seite, die noch nicht
 * unter seiner Führung läuft (erster Aufruf nach dem Einrichten), bekäme sonst
 * eine Adresse, auf die niemand antwortet.
 */
export function serviceWorkerStreamingAvailable(): boolean {
  if (typeof navigator === 'undefined') return false;
  const sw = navigator.serviceWorker;
  return !!sw && !!sw.controller;
}

/** Ist hier IRGENDEINE Leitung da, die eine Strom-Adresse beantwortet? */
export function streamingAvailable(): boolean {
  return nativeStreamingAvailable() || serviceWorkerStreamingAvailable();
}

/**
 * Bis hierher geht eine Anfrage OHNE Bereich als Ganzes heraus (Bild, kurzer
 * Text). Darüber wird auch sie als Ausschnitt beantwortet — sonst läge die
 * Datei wieder am Stück im Speicher, und genau das soll fallen. Ein Abspieler
 * fragt ohnehin immer mit Bereich.
 */
export const NATIVE_FULL_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Die Antwort für den NATIVEN Weg. Unterschied zum Service Worker: dort wird
 * der Rumpf nachgezogen (`pull`), hier geht eine Antwort als GANZES heraus —
 * der Responder der Hülle kann keinen Strom. Darum nennt der Kopf hier genau
 * das, was auch drin ist: `Content-Range` endet am gelieferten Häppchen, und
 * der Abspieler fragt das nächste nach. Das ist erlaubt und üblich; ein Kopf,
 * der mehr verspricht als der Rumpf hält, wäre der Fehler.
 */
export async function answerNativeAsk(
  live: LiveStream,
  rangeHeader: string | null,
): Promise<
  | { ok: true; status: 200 | 206; mimeType: string; rangeStart: number; rangeEnd: number; sizeBytes: number; bytes: Uint8Array }
  | { ok: false; status: number }
> {
  if (!cardsReady()) await whenCards();
  const { sizeBytes, mimeType } = live.source;
  const plan = nativePlan(rangeHeader, sizeBytes);
  if (plan.status === 416) return { ok: false, status: 416 };
  const bytes = sizeBytes > 0 ? await bytesForRange(live, plan.start, plan.end) : new Uint8Array(0);
  return {
    ok: true,
    status: plan.status,
    mimeType,
    rangeStart: plan.start,
    rangeEnd: plan.end,
    sizeBytes,
    bytes,
  };
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

async function chunkFor(live: LiveStream, index: number): Promise<Uint8Array> {
  const cached = live.cache.get(index);
  if (cached) {
    // Frisch halten: wieder ans Ende der Reihe, damit der Vorrat das wegwirft,
    // was am längsten niemand wollte.
    live.cache.delete(index);
    live.cache.set(index, cached);
    return cached;
  }
  const plain = await live.source.readChunk(index);
  live.cache.set(index, plain);
  while (live.cache.size > MAX_CACHED_CHUNKS) {
    const oldest = live.cache.keys().next();
    if (oldest.done) break;
    live.cache.delete(oldest.value);
  }
  return plain;
}

/** Die Bytes eines Bereichs zusammenstellen — Stück für Stück, nie mehr. */
async function bytesForRange(live: LiveStream, start: number, end: number): Promise<Uint8Array> {
  const { chunkBytes, sizeBytes } = live.source;
  const slices = chunksForRange(start, end, chunkBytes, sizeBytes);
  const total = slices.reduce((n, s) => n + (s.to - s.from + 1), 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const slice of slices) {
    const plain = await chunkFor(live, slice.index);
    // Das Stück muss den Ausschnitt ganz tragen — sonst gingen verschobene oder
    // fehlende Bytes unter einer Spanne hinaus, die mehr verspricht.
    if (plain.length <= slice.to) throw new Error('space_download_chunk_short');
    const part = plain.subarray(slice.from, slice.to + 1);
    out.set(part, off);
    off += part.length;
  }
  return out;
}

/**
 * Die Kopf-Anfrage beantworten: Bereich lesen, begrenzen, erste Bytes holen.
 * Hier liegt die ganze Rechnung — der Service Worker baut daraus nur noch die
 * Antwort. Ein Bereich außerhalb der Datei bekommt 416, so wie bei jedem
 * Datei-Server; ein stilles Zurechtbiegen ließe einen Abspieler ewig im Kreis
 * fragen.
 */
export async function answerStreamHead(
  live: LiveStream,
  rangeHeader: string | null,
): Promise<StreamAnswer> {
  if (!cardsReady()) await whenCards();
  const { sizeBytes, mimeType } = live.source;
  const plan = headPlan(rangeHeader, sizeBytes);
  if (plan.status === 416) {
    return { ok: false, status: 416, reason: 'range_not_satisfiable' };
  }
  const bytes = sizeBytes > 0 ? await bytesForRange(live, plan.rangeStart, plan.spanEnd) : new Uint8Array(0);
  const buf = bytes.slice().buffer;
  return {
    ok: true,
    status: plan.status,
    sizeBytes,
    mimeType,
    rangeStart: plan.rangeStart,
    rangeEnd: plan.rangeEnd,
    bytes: buf,
  };
}

/** Die Folge-Anfrage beantworten: das nächste Häppchen einer laufenden Spanne. */
export async function answerStreamSpan(
  live: LiveStream,
  start: number,
  end: number,
): Promise<StreamAnswer> {
  if (!cardsReady()) await whenCards();
  const bytes = await bytesForRange(live, start, spanEndOf(start, end));
  const buf = bytes.slice().buffer;
  return { ok: true, bytes: buf };
}

/** Nur für die Prüfungen: eine Quelle ohne Service Worker durchrechnen lassen. */
export function testOnlyLiveStream(source: StreamSource): LiveStream {
  return { source, cache: new Map() };
}

function wireMessageListener(): void {
  if (messageWired || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  messageWired = true;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as {
      type?: string; token?: string; head?: boolean;
      rangeHeader?: string | null; start?: number; end?: number;
    } | null;
    if (!data || data.type !== STREAM_RANGE_MESSAGE) return;
    const port = event.ports?.[0];
    if (!port) return;
    void (async () => {
      const live = data.token ? streams.get(data.token) : undefined;
      // Zurückgenommen (losgelassen, App zu) → die Adresse gibt es nicht mehr.
      if (!live) { port.postMessage({ ok: false, status: 404, reason: 'gone' }); return; }
      try {
        const reply = data.head
          ? await answerStreamHead(live, data.rangeHeader ?? null)
          : await answerStreamSpan(live, Number(data.start), Number(data.end));
        // Übergeben statt kopieren: die Bytes wandern zum Worker und sind hier weg.
        const transfer = 'bytes' in reply && reply.bytes ? [reply.bytes] : [];
        port.postMessage(reply, transfer);
      } catch (err) {
        port.postMessage({ ok: false, reason: err instanceof Error ? err.message : 'failed' });
      }
    })();
  });
}

// ── Die native Leitung (Hülle, 1215p) ───────────────────────────────────────

/** Blockweise, damit auch ein 8-MiB-Häppchen nicht den Aufruf-Stapel sprengt. */
function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const BLOCK = 8192;
  for (let i = 0; i < bytes.length; i += BLOCK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + BLOCK));
  }
  return btoa(bin);
}

let nativeWired: Promise<boolean> | null = null;

/**
 * Einmal auf die Fragen der Hülle hören. Sie kommen als Ereignis `regal-ask`
 * herein; beantwortet wird über den Befehl `regal_answer`. Die Hülle hält dabei
 * die Anfrage offen — sie kennt weder Schlüssel noch Stücke.
 */
function wireNativeListener(): Promise<boolean> {
  if (nativeWired) return nativeWired;
  nativeWired = (async () => {
    try {
      const [{ listen }, { invoke }] = await Promise.all([
        import('@tauri-apps/api/event'),
        import('@tauri-apps/api/core'),
      ]);
      await listen<{ id: number; token: string; range?: string | null }>('regal-ask', (event) => {
        void (async () => {
          const { id, token, range } = event.payload ?? { id: 0, token: '' };
          const live = token ? streams.get(token) : undefined;
          if (!live) {
            await invoke('regal_answer', {
              id, ok: false, status: 404, mimeType: '',
              rangeStart: 0, rangeEnd: 0, sizeBytes: 0, dataB64: '',
            }).catch(() => {});
            return;
          }
          try {
            const answer = await answerNativeAsk(live, range ?? null);
            if (!answer.ok) {
              await invoke('regal_answer', {
                id, ok: false, status: answer.status, mimeType: '',
                rangeStart: 0, rangeEnd: 0, sizeBytes: 0, dataB64: '',
              });
              return;
            }
            await invoke('regal_answer', {
              id,
              ok: true,
              status: answer.status,
              mimeType: answer.mimeType,
              rangeStart: answer.rangeStart,
              rangeEnd: answer.rangeEnd,
              sizeBytes: answer.sizeBytes,
              dataB64: bytesToBase64(answer.bytes),
            });
          } catch {
            await invoke('regal_answer', {
              id, ok: false, status: 500, mimeType: '',
              rangeStart: 0, rangeEnd: 0, sizeBytes: 0, dataB64: '',
            }).catch(() => {});
          }
        })();
      });
      return true;
    } catch {
      // Kein Tauri-Modul erreichbar → keine native Leitung. Der Aufrufer nimmt
      // dann den fertigen Blob, statt eine tote Adresse auszugeben.
      nativeWired = null;
      return false;
    }
  })();
  return nativeWired;
}

/** Die Adresse für den nativen Weg — plattformrichtig gebaut. */
async function nativeStreamUrl(token: string): Promise<string | null> {
  try {
    const { convertFileSrc } = await import('@tauri-apps/api/core');
    return convertFileSrc(token, 'regal');
  } catch {
    return null;
  }
}

/**
 * Eine Strom-Adresse ausgeben. `null`, wenn es hier gar keine Leitung gibt —
 * dann nimmt der Aufrufer den fertigen Blob.
 *
 * `release()` nimmt die Adresse zurück: ab dann antwortet die Leitung mit „gibt
 * es nicht", und der Vorrat ist leer. Mehrfach aufrufbar.
 */
export async function openStreamUrl(
  source: StreamSource,
): Promise<{ url: string; release(): void } | null> {
  const token = randomToken();
  const release = () => {
    const live = streams.get(token);
    if (live) live.cache.clear();
    streams.delete(token);
  };

  // Die Hülle zuerst: dort gibt es keinen Service Worker, und der Blob-Weg ist
  // genau der, der weg soll.
  if (nativeStreamingAvailable()) {
    const wired = await wireNativeListener();
    const url = wired ? await nativeStreamUrl(token) : null;
    if (url) {
      streams.set(token, { source, cache: new Map() });
      return { url, release };
    }
    return null;
  }

  if (!serviceWorkerStreamingAvailable()) return null;
  wireMessageListener();
  streams.set(token, { source, cache: new Map() });
  return { url: `${STREAM_URL_PREFIX}${token}`, release };
}

/** Alles fallen lassen (App-Sperre, Abmelden, Profil-Wechsel). */
export function releaseAllStreams(): void {
  for (const live of streams.values()) live.cache.clear();
  streams.clear();
}

/** 3835aj: the stream's rules, one by one (the vectors `large-stream.json` are written through these). */
export const streamRules = {
  range: parseRangeHeader,
  chunks: chunksForRange,
  headPlan,
  nativePlan,
  spanEnd: spanEndOf,
};
