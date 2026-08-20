// 524z Baustein 2 — Smoke-Test für die Upload-Drossel (transfer-throttle.ts).
//
// Geprüft wird der ECHTE `createTokenBucket` aus
// `src/app/lib/transfer-throttle.ts`. Uhr und Schlaf sind am Modul ausdrücklich
// injizierbar — der Test hängt eine VIRTUELLE Uhr ein, statt echt zu warten.
// Das ist Umgebung, nicht das Geprüfte: der Bucket selbst kommt aus dem Modul.
//
//   1) Unbegrenzt (rate 0): take() wartet nie.
//   2) Begrenzt: nach Aufbrauchen des Burst wartet take() exakt deficit/rate.
//   3) Chunk > Kapazität: wird in Kapazitäts-Häppchen abgearbeitet, blockiert nie.
//   4) setRate: Ratenwechsel greift ab dem nächsten take().
//   5) Refill über Zeit: verstrichene Zeit füllt den Bucket wieder auf.
//   6) `throttledByteStream` schiebt die Chunks durch denselben Bucket.
//
// 1257r: Bis hierher bildete dieser Test den Token-Bucket im Testfile NACH und
// prüfte damit nur seine eigene Kopie — keine Änderung am Modul konnte ihn rot
// machen. Ein Test, der beim Kaputtmachen des Geprüften grün bleibt, belegt
// nichts (S7). Die Begründung („der echte Modul-Code ist TypeScript und nutzt
// Date.now/setTimeout") trägt doppelt nicht: TS lädt über `npx tsx`, und eine
// gestellte Uhr ist genau das, was nachgebaut werden DARF.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/transfer-throttle.smoke.mjs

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

const { createTokenBucket, throttledByteStream } = await import(
  "../src/app/lib/transfer-throttle.ts"
);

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

  // 5b) Refill fuellt NUR das nach, was an Zeit verstrichen ist — nicht voll.
  //     Ohne diesen Fall bliebe die Refill-Rechnung ungeprueft: Fall 5 laesst
  //     genau so viel Zeit vergehen, wie der naechste Chunk braucht, und ist
  //     darum auch dann gruen, wenn der Bucket einfach immer randvoll waere.
  {
    const clk = virtualClock();
    const rate = 1024 * 1024;
    const b = createTokenBucket(rate, { now: clk.now, sleep: clk.sleep });
    await b.take(rate);      // Burst weg
    clk.advance(200);        // nur 0,2 s ⇒ 0,2 MiB Tokens
    await b.take(rate / 2);  // braucht 0,5 MiB ⇒ es fehlen 0,3 MiB ⇒ ~300 ms
    expect('refill fuellt nur die verstrichene Zeit nach', clk.time, 500);
  }

  // 5c) Runter-Regeln kappt den angesparten Ueberhang. Wer mit hoher Rate einen
  //     grossen Burst angesammelt hat, darf ihn nach dem Drosseln nicht weiter
  //     ausgeben — sonst wirkt die neue Einstellung erst Sekunden spaeter.
  {
    const clk = virtualClock();
    const hoch = 4 * 1024 * 1024;
    const runter = 1024 * 1024;
    const b = createTokenBucket(hoch, { now: clk.now, sleep: clk.sleep });
    b.setRate(runter);          // Kapazitaet 4 MiB -> 1 MiB, Tokens mit gekappt
    expect('setRate uebernimmt die neue Rate', b.rate, runter);
    await b.take(2 * runter);   // 1 MiB aus dem gekappten Burst, 1 MiB erwartet ~1 s
    expect('setRate kappt den angesparten Ueberhang', clk.time, 1000);
  }

  // 6) Der Strom-Aufsatz laeuft durch denselben Bucket: nach dem Burst wartet
  //    der zweite Chunk. Ohne diesen Fall waere `throttledByteStream` gar nicht
  //    geprueft — er ist die Stelle, an der die Drossel im Sendepfad wirkt.
  {
    const clk = virtualClock();
    const rate = 1024 * 1024;
    const bucket = createTokenBucket(rate, { now: clk.now, sleep: clk.sleep });
    const stream = throttledByteStream(bucket);
    const durch = [];
    const leser = (async () => {
      const r = stream.readable.getReader();
      for (;;) { const { done, value } = await r.read(); if (done) break; durch.push(value.byteLength); }
    })();
    const w = stream.writable.getWriter();
    await w.write(new Uint8Array(rate));
    await w.write(new Uint8Array(rate));
    await w.close();
    await leser;
    expect('Strom-Aufsatz: alle Chunks kommen durch', durch, [rate, rate]);
    expect('Strom-Aufsatz: zweiter Chunk wartet ~1s', clk.time, 1000);
  }
}

run().then(() => {
  console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE OK');
  process.exit(failed ? 1 : 0);
});
