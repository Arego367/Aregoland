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
 * EHRLICHE GRENZE (**S7**): Das geht nur, wo es einen Service Worker gibt — im
 * Web und in der installierten Web-App. Die eingebettete Hülle (Weg A, Origin
 * `tauri.localhost`) registriert bewusst keinen (`main-app.tsx`); dort bleibt es
 * beim fertigen Blob, der bis knapp 2 GB trägt. {@link streamingAvailable} sagt,
 * was der Fall ist, und der Aufrufer entscheidet danach — statt eine Adresse
 * auszugeben, die niemand beantwortet.
 */

import {
  STREAM_URL_PREFIX,
  STREAM_RANGE_MESSAGE,
  type StreamAnswer,
} from '@/app/lib/space-download-stream-protocol';

export { STREAM_URL_PREFIX, STREAM_RANGE_MESSAGE };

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
  const out: ChunkSlice[] = [];
  if (chunkBytes <= 0 || sizeBytes <= 0) return out;
  const first = Math.max(0, Math.min(start, sizeBytes - 1));
  const last = Math.max(first, Math.min(end, sizeBytes - 1));
  const firstChunk = Math.floor(first / chunkBytes);
  const lastChunk = Math.floor(last / chunkBytes);
  for (let index = firstChunk; index <= lastChunk; index++) {
    const chunkStart = index * chunkBytes;
    const chunkEnd = Math.min(chunkStart + chunkBytes, sizeBytes) - 1;
    out.push({
      index,
      from: Math.max(first, chunkStart) - chunkStart,
      to: Math.min(last, chunkEnd) - chunkStart,
    });
  }
  return out;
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
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, rawStart, rawEnd] = m;
  if (rawStart === '' && rawEnd === '') return null;
  let start: number;
  let end: number;
  if (rawStart === '') {
    // `bytes=-500` — die letzten 500 Bytes.
    const tail = Number(rawEnd);
    if (!Number.isFinite(tail) || tail <= 0) return 'unsatisfiable';
    start = Math.max(0, sizeBytes - tail);
    end = sizeBytes - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? sizeBytes - 1 : Number(rawEnd);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start >= sizeBytes || start < 0) return 'unsatisfiable';
  if (end < start) return 'unsatisfiable';
  return { start, end: Math.min(end, sizeBytes - 1) };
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
 * Gibt es hier einen Service Worker, der die Adresse beantworten würde? Geprüft
 * wird der CONTROLLER, nicht bloß die Registrierung: eine Seite, die noch nicht
 * unter seiner Führung läuft (erster Aufruf nach dem Einrichten), bekäme sonst
 * eine Adresse, auf die niemand antwortet.
 */
export function streamingAvailable(): boolean {
  if (typeof navigator === 'undefined') return false;
  const sw = navigator.serviceWorker;
  return !!sw && !!sw.controller;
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
  const { sizeBytes, mimeType } = live.source;
  const parsed = parseRangeHeader(rangeHeader, sizeBytes);
  if (parsed === 'unsatisfiable') {
    return { ok: false, status: 416, reason: 'range_not_satisfiable' };
  }
  const rangeStart = parsed ? parsed.start : 0;
  const rangeEnd = parsed ? parsed.end : Math.max(0, sizeBytes - 1);
  const spanEnd = Math.min(rangeEnd, rangeStart + MAX_RANGE_SPAN_BYTES - 1);
  const bytes = sizeBytes > 0 ? await bytesForRange(live, rangeStart, spanEnd) : new Uint8Array(0);
  const buf = bytes.slice().buffer;
  return {
    ok: true,
    status: parsed ? 206 : 200,
    sizeBytes,
    mimeType,
    rangeStart,
    rangeEnd,
    bytes: buf,
  };
}

/** Die Folge-Anfrage beantworten: das nächste Häppchen einer laufenden Spanne. */
export async function answerStreamSpan(
  live: LiveStream,
  start: number,
  end: number,
): Promise<StreamAnswer> {
  const spanEnd = Math.min(end, start + MAX_RANGE_SPAN_BYTES - 1);
  const bytes = await bytesForRange(live, start, spanEnd);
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

/**
 * Eine Strom-Adresse ausgeben. `null`, wenn es hier keinen Service Worker gibt —
 * dann nimmt der Aufrufer den fertigen Blob.
 *
 * `release()` nimmt die Adresse zurück: ab dann antwortet der Service Worker mit
 * „gibt es nicht", und der Vorrat ist leer. Mehrfach aufrufbar.
 */
export function openStreamUrl(source: StreamSource): { url: string; release(): void } | null {
  if (!streamingAvailable()) return null;
  wireMessageListener();
  const token = randomToken();
  streams.set(token, { source, cache: new Map() });
  return {
    url: `${STREAM_URL_PREFIX}${token}`,
    release: () => {
      const live = streams.get(token);
      if (live) live.cache.clear();
      streams.delete(token);
    },
  };
}

/** Alles fallen lassen (App-Sperre, Abmelden, Profil-Wechsel). */
export function releaseAllStreams(): void {
  for (const live of streams.values()) live.cache.clear();
  streams.clear();
}

/** Nur für die Prüfungen: wie viele Adressen gerade offen sind. */
export function liveStreamCount(): number {
  return streams.size;
}
