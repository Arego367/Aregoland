/**
 * transfer-throttle.ts — Eigenbau-Drossel für den Wolke-Direkt-Transfer (524z,
 * Baustein 2). Reiner Token-Bucket, keine Fremd-Lib.
 *
 * Aras-Wunsch (524p): „Daten-Transfer-Begrenzung" — der Nutzer soll seinen
 * Upload drosseln können, damit die Wolke nicht die ganze Leitung belegt. Die
 * Drossel sitzt am CLIENT-Sendepfad der Direkt-Übertragung (Gerät→Speicher bzw.
 * Gerät→Gerät) — kein Server ist beteiligt.
 *
 * Token-Bucket: Es füllt sich gleichmäßig mit `rateBytesPerSec` Tokens pro
 * Sekunde bis zur Kapazität (Burst). `take(n)` wartet, bis n Tokens da sind, und
 * verbraucht sie. Rate 0 (oder nicht-endlich) = unbegrenzt: `take` kehrt sofort
 * zurück. So bremst der Bucket den Sendepfad sauber ein, ohne CPU-Leerlauf.
 *
 * Testbar: Uhr und Schlaf sind injizierbar (Default: Date.now / setTimeout).
 */

export interface TokenBucketOptions {
  /**
   * Burst-Kapazität in Bytes. Default: max(rate, 256 KiB) — so passt mindestens
   * ein typischer Chunk durch, ohne dass winzige Chunks künstlich zerstückeln.
   */
  capacityBytes?: number;
  /** Monotone Zeitquelle in ms (Default Date.now). Für Tests injizierbar. */
  now?: () => number;
  /** Schlaf-Funktion (Default setTimeout). Für Tests injizierbar. */
  sleep?: (ms: number) => Promise<void>;
}

export interface TokenBucket {
  /** Wartet, bis `bytes` Tokens verfügbar sind, und verbraucht sie. */
  take(bytes: number): Promise<void>;
  /** Setzt die Rate neu (z.B. wenn der Nutzer die Einstellung ändert). */
  setRate(rateBytesPerSec: number): void;
  /** Aktuelle Rate in Bytes/Sekunde (0 = unbegrenzt). */
  readonly rate: number;
}

const DEFAULT_MIN_CAPACITY = 256 * 1024;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Erzeugt einen Token-Bucket. `rateBytesPerSec <= 0` oder nicht-endlich heißt
 * „unbegrenzt".
 */
export function createTokenBucket(
  rateBytesPerSec: number,
  options: TokenBucketOptions = {},
): TokenBucket {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;

  let rate = normalizeRate(rateBytesPerSec);
  let capacity = computeCapacity(rate, options.capacityBytes);
  // Voll starten, damit der erste Chunk nicht künstlich wartet.
  let tokens = capacity;
  let last = now();

  function refill(): void {
    const t = now();
    const elapsedMs = t - last;
    if (elapsedMs <= 0) return;
    last = t;
    if (rate <= 0) return; // unbegrenzt — Refill bedeutungslos
    tokens = Math.min(capacity, tokens + (elapsedMs / 1000) * rate);
  }

  return {
    get rate() {
      return rate;
    },
    setRate(next: number) {
      refill();
      rate = normalizeRate(next);
      capacity = computeCapacity(rate, options.capacityBytes);
      if (tokens > capacity) tokens = capacity;
    },
    async take(bytes: number) {
      if (rate <= 0) return; // unbegrenzt
      let need = Math.max(0, bytes);
      // Mehr als die Kapazität auf einmal: in Kapazitäts-Häppchen abarbeiten,
      // damit beliebig große Chunks nie dauerhaft blockieren.
      while (need > 0) {
        refill();
        const chunk = Math.min(need, capacity);
        if (tokens >= chunk) {
          tokens -= chunk;
          need -= chunk;
          continue;
        }
        const deficit = chunk - tokens;
        const waitMs = Math.max(1, Math.ceil((deficit / rate) * 1000));
        await sleep(waitMs);
      }
    },
  };
}

function normalizeRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return rate;
}

function computeCapacity(rate: number, override?: number): number {
  if (override && override > 0) return override;
  if (rate <= 0) return DEFAULT_MIN_CAPACITY;
  return Math.max(rate, DEFAULT_MIN_CAPACITY);
}

/**
 * Hüllt einen Byte-Strom in einen TransformStream, der den Durchsatz auf den
 * Bucket drosselt. Der Direkt-Transfer-Motor (524z Baustein 1) schickt seine
 * Chunks hier durch, bevor sie ans Netz gehen. Backpressure entsteht von selbst:
 * solange `take` wartet, zieht der Transform keinen neuen Chunk nach.
 */
export function throttledByteStream(bucket: TokenBucket): TransformStream<Uint8Array, Uint8Array> {
  return new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      await bucket.take(chunk.byteLength);
      controller.enqueue(chunk);
    },
  });
}
