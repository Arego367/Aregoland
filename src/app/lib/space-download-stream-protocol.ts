/**
 * Aregoland — die Verabredung zwischen Seite und Service Worker für den
 * Regal-Strom (Card 6.95, Aufgabe 1215b).
 *
 * Eine eigene, winzige Datei, weil sie von BEIDEN Seiten geladen wird: von der
 * App (`space-download-stream.ts`) und vom Service Worker (`sw.ts`). Läge sie im
 * großen Modul, zöge der Worker dessen ganzen Rumpf mit; stünden die Werte
 * zweimal da, liefen sie irgendwann auseinander und der Strom bräche still.
 */

/** Namensraum der Strom-Adressen. Der Service Worker hört genau darauf. */
export const STREAM_URL_PREFIX = '/__regal/';

/** Nachrichten-Art zwischen Service Worker und Seite. */
export const STREAM_RANGE_MESSAGE = 'aregoland-regal-range';

/** So lange wartet der Worker auf die Seite, bevor er aufgibt. */
export const STREAM_ANSWER_TIMEOUT_MS = 15_000;

/** Frage des Workers: entweder der Kopf einer Anfrage oder das nächste Häppchen. */
export interface StreamAsk {
  type: typeof STREAM_RANGE_MESSAGE;
  token: string;
  /** true = Kopf-Anfrage (mit `rangeHeader`), sonst Folge-Häppchen (`start`/`end`). */
  head?: boolean;
  rangeHeader?: string | null;
  start?: number;
  end?: number;
}

/** Antwort der Seite auf eine Kopf-Anfrage. */
export interface StreamHeadAnswer {
  ok: true;
  status: 200 | 206;
  sizeBytes: number;
  mimeType: string;
  /** Anfang und Ende der ANGEFRAGTEN Spanne (einschließlich). */
  rangeStart: number;
  rangeEnd: number;
  /** Die ersten Bytes dieser Spanne. */
  bytes: ArrayBuffer;
}

/** Antwort auf ein Folge-Häppchen. */
export interface StreamSpanAnswer {
  ok: true;
  bytes: ArrayBuffer;
}

/** Es gibt nichts (mehr) — zurückgenommene Adresse, Bereich außerhalb, Fehler. */
export interface StreamErrorAnswer {
  ok: false;
  status?: number;
  reason: string;
}

export type StreamAnswer = StreamHeadAnswer | StreamSpanAnswer | StreamErrorAnswer;
