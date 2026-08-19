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
 * EIGENBAU (**P2**), nach dem Standard FIPS 180-4 (**A13**) — kein fremdes
 * Paket. Gegen `crypto.subtle.digest` geprüft (`tests/sha256-stream.smoke.mjs`).
 */

/** Die 64 Runden-Konstanten (Nachkommastellen der Kubikwurzeln der ersten 64 Primzahlen). */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const BLOCK_BYTES = 64;

/**
 * Ein mitlaufender SHA-256. `update()` beliebig oft, `digestHex()` genau einmal
 * — danach ist der Rechner verbraucht (ein zweiter Aufruf wirft, damit niemand
 * versehentlich einen halb fertigen Wert weiterreicht).
 */
export class Sha256Stream {
  private readonly h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly w = new Uint32Array(64);
  private readonly tail = new Uint8Array(BLOCK_BYTES);
  private tailLen = 0;
  private total = 0;
  private finished = false;

  /** Wie viele Bytes bisher eingeflossen sind. */
  get bytesRead(): number {
    return this.total;
  }

  update(data: Uint8Array | ArrayBuffer): this {
    if (this.finished) throw new Error('sha256_stream_already_finished');
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.total += bytes.length;
    let off = 0;
    // Erst den Rest der letzten Runde auffüllen — SHA-256 rechnet in 64-Byte-
    // Blöcken, und die Stücke von außen passen dazu nicht zwangsläufig.
    if (this.tailLen > 0) {
      const need = BLOCK_BYTES - this.tailLen;
      const take = Math.min(need, bytes.length);
      this.tail.set(bytes.subarray(0, take), this.tailLen);
      this.tailLen += take;
      off = take;
      if (this.tailLen === BLOCK_BYTES) {
        this.compress(this.tail, 0);
        this.tailLen = 0;
      }
    }
    while (off + BLOCK_BYTES <= bytes.length) {
      this.compress(bytes, off);
      off += BLOCK_BYTES;
    }
    if (off < bytes.length) {
      this.tail.set(bytes.subarray(off), 0);
      this.tailLen = bytes.length - off;
    }
    return this;
  }

  /** Abschluss: Polsterung + Längenfeld, dann der Wert als Klein-Hex. */
  digestHex(): string {
    if (this.finished) throw new Error('sha256_stream_already_finished');
    this.finished = true;
    // Polsterung nach FIPS 180-4: eine 1-Bit, Nullen, dann die Länge in Bit als
    // 64-Bit-Zahl (big endian). Zwei Halbwörter, weil eine Datei mehr als
    // 2^32 Bit haben darf.
    const bitsHi = Math.floor(this.total / 0x20000000);
    const bitsLo = (this.total * 8) >>> 0;
    const padLen = this.tailLen < 56 ? 56 - this.tailLen : 120 - this.tailLen;
    const pad = new Uint8Array(padLen + 8);
    pad[0] = 0x80;
    const dv = new DataView(pad.buffer);
    dv.setUint32(padLen, bitsHi, false);
    dv.setUint32(padLen + 4, bitsLo, false);
    // Bewusst über `update`: der füllt den Rest korrekt auf und rechnet die
    // Blöcke — die Polsterlänge ist so gewählt, dass es genau aufgeht.
    this.finished = false;
    this.update(pad);
    this.finished = true;
    let out = '';
    for (let i = 0; i < 8; i++) out += this.h[i].toString(16).padStart(8, '0');
    return out;
  }

  private compress(p: Uint8Array, o: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = o + i * 4;
      w[i] = ((p[j] << 24) | (p[j + 1] << 16) | (p[j + 2] << 8) | p[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) >>> 0;
      const s1 = (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    const h = this.h;
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e;
      e = (d + t1) >>> 0;
      d = c; c = b; b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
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
  const stream = new Sha256Stream();
  for (let start = 0; start < blob.size; start += READ_BLOCK_BYTES) {
    if (opts?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const buf = await blob.slice(start, start + READ_BLOCK_BYTES).arrayBuffer();
    stream.update(new Uint8Array(buf));
    opts?.onProgress?.(Math.min(start + READ_BLOCK_BYTES, blob.size), blob.size);
  }
  return stream.digestHex();
}
