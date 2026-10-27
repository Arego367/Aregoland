/**
 * Aregoland — SHA-256, das mitläuft statt alles auf einmal zu verlangen
 * (Aufgabe 1215a).
 *
 * WARUM ES DAS BRAUCHT: `crypto.subtle.digest` kann nur alles auf einmal — die
 * Bytes müssen dafür am Stück im Arbeitsspeicher liegen. Genau das soll im Regal
 * fallen (Card 6.94/6.95): eine große Datei wird stückweise gelesen, stückweise
 * verschlüsselt und stückweise abgelegt. Der Inhalt-Hash über das GANZE muss
 * dabei aber derselbe bleiben — er steht im Datensatz und im Siegel des Hauses
 * und darf sich nicht ändern. Also rechnet er hier mit, Block für Block.
 *
 * ABGRENZUNG ZUM FINGER-ABDRUCK der Datei-Übertragung (`file-chunk-store.ts`):
 * Dort wird bewusst NICHT SHA-256 über das Ganze gerechnet, sondern eine Kette
 * aus Block-Abdrücken — weil dort niemand einen bestimmten Zahlenwert vorgibt
 * und der eingebaute Hash pro Block um ein Vielfaches schneller ist. Im Regal
 * ist der Wert dagegen vorgegeben (Siegel, Datensatz, Bestand). Darum hier der
 * echte Algorithmus, mit dem ehrlichen Preis: reines JavaScript, also deutlich
 * langsamer als der eingebaute. Für alles, was in EINEN Aufruf passt, wird
 * weiterhin der eingebaute genommen ({@link sha256HexOfBlob}).
 *
 * 3835aj: Der mitlaufende Rechner ist der des Kerns (cards module, Byte-
 * Schnittstelle `Sha256Stream`, `core/src/cards/cloud/stream.rs`, Card 10 10.59)
 * — der bisherige Eigenbau in reinem JavaScript ist dorthin gewandert. Gegen
 * `crypto.subtle.digest` geprüft (`tests/sha256-stream.smoke.mjs`); die Vektoren
 * `large-stream.json` schrieb noch der Eigenbau.
 */

import { CoreCard, CoreNotReady, cardsWasm, cardsWasmNow } from '@/app/lib/core/app-core';

type CoreSha256Stream = { update(bytes: Uint8Array): void; digestHex(): string; readonly bytesRead: number; free(): void };

/**
 * SHA-256, das mitläuft: Stück für Stück `update`, am Ende EIN Wert
 * (`digestHex`); danach ist der Rechner verbraucht — ein zweiter Wert oder
 * weitere Bytes werfen `sha256_stream_already_finished`. Der Rechner ist der
 * des Kerns; solange das cards module lädt, wirft der Konstruktor
 * (`CoreNotReady`) — wer wartet, nimmt {@link openSha256Stream}.
 */
export class Sha256Stream {
  private readonly inner: CoreSha256Stream;
  private finished = false;
  private spentBytes = 0;

  constructor() {
    const wasm = cardsWasmNow() as unknown as { Sha256Stream?: new () => CoreSha256Stream } | null;
    if (!wasm?.Sha256Stream) throw new CoreNotReady(CoreCard.Cloud);
    this.inner = new wasm.Sha256Stream();
  }

  /** Wie viele Bytes bisher eingeflossen sind. */
  get bytesRead(): number {
    return this.finished ? this.spentBytes : this.inner.bytesRead;
  }

  update(data: Uint8Array | ArrayBuffer): this {
    if (this.finished) throw new Error('sha256_stream_already_finished');
    this.inner.update(data instanceof Uint8Array ? data : new Uint8Array(data));
    return this;
  }

  /** Abschluss: der Wert als Klein-Hex. Der Rechner des Kerns wird dabei freigegeben. */
  digestHex(): string {
    if (this.finished) throw new Error('sha256_stream_already_finished');
    this.finished = true;
    this.spentBytes = this.inner.bytesRead;
    const hex = this.inner.digestHex();
    this.inner.free();
    return hex;
  }
}

/** 3835aj: ein mitlaufender Rechner, sobald das cards module steht. */
export async function openSha256Stream(): Promise<Sha256Stream> {
  await cardsWasm();
  return new Sha256Stream();
}

/**
 * Bis hierher passt eine Datei in EINEN `crypto.subtle.digest`-Aufruf, ohne dass
 * der Arbeitsspeicher darunter leidet. Darüber läuft der mitlaufende Rechner.
 * Bewusst dieselbe Zahl wie die Stückgröße des Regals: was in ein Stück passt,
 * geht auch in einen Aufruf.
 */
export const SINGLE_SHOT_MAX_BYTES = 8 * 1024 * 1024;

/** Leseblock des mitlaufenden Wegs. Kein Format — nur, wie viel je Runde geholt wird. */
const READ_BLOCK_BYTES = 4 * 1024 * 1024;

/**
 * SHA-256 einer Datei/eines Blobs als Klein-Hex — ohne sie je am Stück in den
 * Arbeitsspeicher zu ziehen. Kleine Eingaben nehmen den eingebauten Weg (schnell),
 * große den mitlaufenden (speicherschonend). Das Ergebnis ist in beiden Fällen
 * derselbe Wert; der Unterschied ist reine Bauart.
 */
export async function sha256HexOfBlob(
  blob: Blob,
  opts?: { onProgress?: (readBytes: number, totalBytes: number) => void; signal?: AbortSignal },
): Promise<string> {
  if (blob.size <= SINGLE_SHOT_MAX_BYTES) {
    const buf = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const view = new Uint8Array(digest);
    let out = '';
    for (let i = 0; i < view.length; i++) out += view[i].toString(16).padStart(2, '0');
    opts?.onProgress?.(blob.size, blob.size);
    return out;
  }
  const stream = await openSha256Stream();
  for (let start = 0; start < blob.size; start += READ_BLOCK_BYTES) {
    if (opts?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const buf = await blob.slice(start, start + READ_BLOCK_BYTES).arrayBuffer();
    stream.update(new Uint8Array(buf));
    opts?.onProgress?.(Math.min(start + READ_BLOCK_BYTES, blob.size), blob.size);
  }
  return stream.digestHex();
}
