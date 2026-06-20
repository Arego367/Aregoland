// 524z Baustein 2 — Smoke-Test für die Upload-Drossel (transfer-throttle.ts).
// Der echte Modul-Code ist TypeScript und nutzt Date.now/setTimeout; dieser Test
// bildet die reine Token-Bucket-Logik 1:1 mit einer VIRTUELLEN Uhr nach (wie die
// sibling-Smokes ihren Modul-Code spiegeln) und prüft das Pacing-Verhalten:
//
//   1) Unbegrenzt (rate 0): take() wartet nie.
//   2) Begrenzt: nach Aufbrauchen des Burst wartet take() exakt deficit/rate.
//   3) Chunk > Kapazität: wird in Kapazitäts-Häppchen abgearbeitet, blockiert nie.
//   4) setRate: Ratenwechsel greift ab dem nächsten take().
//
// Lauf:  node tests/transfer-throttle.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// ── Spiegel von transfer-throttle.ts (createTokenBucket) mit virtueller Uhr ──
const DEFAULT_MIN_CAPACITY = 256 * 1024;
function normalizeRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return rate;
}
function computeCapacity(rate, override) {
  if (override && override > 0) return override;
  if (rate <= 0) return DEFAULT_MIN_CAPACITY;
  return Math.max(rate, DEFAULT_MIN_CAPACITY);
}
function createTokenBucket(rateBytesPerSec, options = {}) {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let rate = normalizeRate(rateBytesPerSec);
  let capacity = computeCapacity(rate, options.capacityBytes);
  let tokens = capacity;
  let last = now();
  function refill() {
    const t = now();
    const elapsedMs = t - last;
    if (elapsedMs <= 0) return;
    last = t;
    if (rate <= 0) return;
    tokens = Math.min(capacity, tokens + (elapsedMs / 1000) * rate);
  }
  return {
    get rate() { return rate; },
    setRate(next) {
      refill();
      rate = normalizeRate(next);
      capacity = computeCapacity(rate, options.capacityBytes);
      if (tokens > capacity) tokens = capacity;
    },
    async take(bytes) {
      if (rate <= 0) return;
      let need = Math.max(0, bytes);
      while (need > 0) {
        refill();
        const chunk = Math.min(need, capacity);
        if (tokens >= chunk) { tokens -= chunk; need -= chunk; continue; }
        const deficit = chunk - tokens;
        const waitMs = Math.max(1, Math.ceil((deficit / rate) * 1000));
        await sleep(waitMs);
      }
    },
  };
}

// Virtuelle Uhr: sleep(ms) springt die Uhr vor, statt echt zu warten.
function virtualClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => { t += ms; },
    advance: (ms) => { t += ms; },
    get time() { return t; },
  };
}

async function run() {
  // 1) Unbegrenzt — keine Wartezeit, egal wie viel.
  {
    const clk = virtualClock();
    const b = createTokenBucket(0, { now: clk.now, sleep: clk.sleep });
    await b.take(100 * 1024 * 1024);
    expect('unbegrenzt: keine Wartezeit', clk.time, 0);
  }

  // 2) Begrenzt — Burst aufbrauchen, dann exaktes Pacing. Rate 1 MiB/s,
  //    Kapazität = 1 MiB (= rate). Erster take(1 MiB) zehrt den vollen Burst
  //    ohne Warten; ein zweiter take(1 MiB) muss ~1000 ms warten.
  {
    const clk = virtualClock();
    const rate = 1024 * 1024;
    const b = createTokenBucket(rate, { now: clk.now, sleep: clk.sleep });
    await b.take(rate);
    expect('begrenzt: erster Burst ohne Warten', clk.time, 0);
    await b.take(rate);
    expect('begrenzt: zweiter Chunk wartet ~1s', clk.time, 1000);
  }

  // 3) Chunk größer als Kapazität — wird in Häppchen abgearbeitet, terminiert.
  //    Rate 1 MiB/s, Burst voll (1 MiB). take(3 MiB): 1 MiB sofort, dann 2×1 MiB
  //    je ~1000 ms ⇒ insgesamt ~2000 ms.
  {
    const clk = virtualClock();
    const rate = 1024 * 1024;
    const b = createTokenBucket(rate, { now: clk.now, sleep: clk.sleep });
    await b.take(3 * rate);
    expect('chunk>kapazität: terminiert mit ~2s', clk.time, 2000);
  }

  // 4) setRate — Wechsel auf unbegrenzt lässt den nächsten take sofort durch.
  {
    const clk = virtualClock();
    const rate = 1024 * 1024;
    const b = createTokenBucket(rate, { now: clk.now, sleep: clk.sleep });
    await b.take(rate); // Burst weg
    b.setRate(0);       // jetzt unbegrenzt
    await b.take(50 * rate);
    expect('setRate→unbegrenzt: kein Warten mehr', clk.time, 0);
  }

  // 5) Zeit-Refill — nach Aufbrauchen 500 ms vergehen lassen, dann passt ein
  //    halber MiB-Chunk ohne weiteres Warten.
  {
    const clk = virtualClock();
    const rate = 1024 * 1024;
    const b = createTokenBucket(rate, { now: clk.now, sleep: clk.sleep });
    await b.take(rate);     // Burst weg
    clk.advance(500);       // 0,5 s Refill ⇒ 0,5 MiB Tokens
    await b.take(rate / 2); // genau aufgefüllt ⇒ kein Warten
    expect('refill über Zeit: halber Chunk ohne Warten', clk.time, 500);
  }
}

run().then(() => {
  console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE OK');
  process.exit(failed ? 1 : 0);
});
