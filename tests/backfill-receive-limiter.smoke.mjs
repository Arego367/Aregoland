// Aufgabe 861 — Smoke-Test fuer die Backfill-Empfangs-Bremse
// (BackfillReceiveLimiter, gossip.ts).
//
// Anlass: Der `space-chat-backfill`-Handler in SpacesScreen.tsx lief roh in
// einer fire-and-forget-Schleife ueber `data.messages` — ein voll angreifer-
// kontrolliertes Array — und rief je Element `processIncomingMsg` OHNE await,
// OHNE Laengen-Grenze, OHNE Bremse. Der Relay reicht den Frame roh an alle
// Raum-Peers durch (kein Rate-Limit, kein pruefbarer Absender). `acceptIncomingWire`
// deckelt nur die Groesse EINER Nachricht, nicht die Anzahl: ein einzelner
// ~100-MiB-Frame fasst grob ~1600 x 64-KB-Nachrichten → ~1600 nebenlaeufige
// Decrypts + ~100 MB synchrone base64-Arbeit aus EINEM Frame, mit variierender
// `msg.id` (SeenSet blind) beliebig wiederholbar. Der Tab rechnet sich fest.
//
// Der Limiter deckelt das mit drei Grenzen: (1) Serialisierung — hoechstens EINE
// Nachricht gleichzeitig, ueber alle Frames dieser Verbindung (der DoS-Riegel);
// (2) Anzahl-Deckel; (3) Byte-Deckel gegen wenige Riesen-Nachrichten. Bei leerer
// Schlange wird immer angenommen (Fortschritts-Garantie), sonst ueber dem Deckel
// verworfen (Backfill ist best-effort). Die Kette ist vergiftungssicher
// (Buchfuehrung im finally, terminierender catch). Die Laengen-Grenze pro Frame
// (auf BACKFILL_MAX kappen) sitzt im Handler direkt vor `enqueue`.
//
// Der Test importiert die ECHTE Klasse (kein Nachbau, der driften koennte) und
// spielt die Verarbeitung mit steuerbaren Promises durch (kein echtes Krypto,
// kein Browser). gossip.ts ist beim Laden nebenwirkungsfrei — kein Shim noetig.
//
// Lauf:  npx tsx tests/backfill-receive-limiter.smoke.mjs

import {
  BackfillReceiveLimiter,
  BACKFILL_RECV_MAX_QUEUE,
  BACKFILL_RECV_MAX_QUEUE_BYTES,
} from "../src/app/lib/gossip.ts";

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

// Ein Makrotask-Tick leert die Microtask-Warteschlange der Promise-Kette
// deterministisch (kein echtes Warten noetig).
const tick = () => new Promise((r) => setTimeout(r, 0));
// Eine Verarbeitung, die nie von selbst fertig wird (haelt die Schlange offen).
const blocker = () => { const holds = []; return { holds, block: () => new Promise((res) => holds.push(res)) }; };
const one = () => 1;   // sizeOf: jedes Element 1 Byte
const zero = () => 0;  // sizeOf: jedes Element 0 Byte (isoliert den Anzahl-Deckel)

// ── 1) Serialisierung: eine Nachricht nach der anderen ─────────────────────────
// Der Kern gegen die Main-Thread-Flut: auch wenn ein Batch (oder mehrere Frames)
// viele Nachrichten enthaelt, laeuft immer nur EINE `process`-Aufruf, der
// naechste erst NACH dem Aufloesen des vorigen.
{
  const lim = new BackfillReceiveLimiter();
  const order = [];
  const gates = [];
  const process = (item) => {
    order.push(`start:${item}`);
    return new Promise((res) => {
      gates.push(() => { order.push(`end:${item}`); res(); });
    });
  };

  expect("seriell: enqueue nimmt Batch an", lim.enqueue([1, 2, 3], one, process), true);
  expect("seriell: pending = Batch-Laenge", lim.pending, 3);

  await tick();
  // Nur die erste laeuft — die zweite wartet auf das Promise der ersten.
  expect("seriell: nur die erste gestartet", order, ["start:1"]);

  gates[0]();
  await tick();
  expect("seriell: nach der ersten startet die zweite", order,
    ["start:1", "end:1", "start:2"]);
  expect("seriell: pending sinkt beim Fertigwerden", lim.pending, 2);

  gates[1]();
  await tick();
  gates[2]();
  await tick();
  expect("seriell: alle der Reihe nach verarbeitet", order,
    ["start:1", "end:1", "start:2", "end:2", "start:3", "end:3"]);
  expect("seriell: pending leer am Ende", lim.pending, 0);
}

// ── 2) Anzahl-Deckel: gegen viele (auch winzige) Frames ────────────────────────
{
  const lim = new BackfillReceiveLimiter();
  const { block } = blocker();

  // Idle → erster Batch immer akzeptiert; block haelt die Schlange offen.
  expect("anzahl: erster Batch (idle) akzeptiert", lim.enqueue([0], zero, block), true);
  // Bis exakt zum Anzahl-Deckel auffuellen (Schlange nicht mehr leer).
  expect("anzahl: bis zum Deckel akzeptiert",
    lim.enqueue(new Array(BACKFILL_RECV_MAX_QUEUE - 1).fill(0), zero, block), true);
  expect("anzahl: pending = Deckel", lim.pending, BACKFILL_RECV_MAX_QUEUE);
  // Eins darueber → ganzer Batch verworfen, pending unveraendert.
  expect("anzahl: ueber dem Deckel verworfen", lim.enqueue([0], zero, block), false);
  expect("anzahl: verworfener Batch zaehlt nicht", lim.pending, BACKFILL_RECV_MAX_QUEUE);
}

// ── 3) Byte-Deckel: gegen wenige Riesen-Nachrichten ────────────────────────────
{
  const lim = new BackfillReceiveLimiter();
  const { block } = blocker();

  // Idle → erster (kleiner) Batch akzeptiert, haelt offen.
  expect("bytes: erster Batch (idle) akzeptiert", lim.enqueue([1000], (n) => n, block), true);
  expect("bytes: pendingBytes gezaehlt", lim.pendingBytes, 1000);
  // Nicht leer: ein Batch, der das Byte-Budget exakt auffuellt, passt noch.
  const fit = BACKFILL_RECV_MAX_QUEUE_BYTES - 1000;
  expect("bytes: bis zum Byte-Deckel akzeptiert", lim.enqueue([fit], (n) => n, block), true);
  expect("bytes: pendingBytes = Deckel", lim.pendingBytes, BACKFILL_RECV_MAX_QUEUE_BYTES);
  // Ein Byte darueber → verworfen (obwohl der Anzahl-Deckel noch lange nicht voll ist).
  expect("bytes: ueber dem Byte-Deckel verworfen", lim.enqueue([1], (n) => n, block), false);
  expect("bytes: verworfener Batch zaehlt nicht", lim.pendingBytes, BACKFILL_RECV_MAX_QUEUE_BYTES);
  expect("bytes: pending klein (nur der Anzahl nach ok)", lim.pending, 2);
}

// ── 4) Fortschritts-Garantie: leere Schlange nimmt IMMER an ────────────────────
// Sonst koennte eine einzelne, legitime, aber uebergrosse Nachricht nie
// nachgeliefert werden. Auf leerer Schlange wird auch ueber BEIDE Deckel
// hinaus angenommen; danach greift der Deckel fuer alles Weitere.
{
  const lim = new BackfillReceiveLimiter();
  const { block } = blocker();
  const huge = BACKFILL_RECV_MAX_QUEUE_BYTES * 3; // weit ueber dem Byte-Deckel
  expect("fortschritt: uebergrosse Einzel-Nachricht (idle) akzeptiert",
    lim.enqueue([huge], (n) => n, block), true);
  expect("fortschritt: pendingBytes trotz Ueberschreitung gesetzt", lim.pendingBytes, huge);
  // Jetzt nicht leer → selbst ein winziger Folge-Batch faellt in den Deckel.
  expect("fortschritt: danach greift der Deckel wieder", lim.enqueue([1], (n) => n, block), false);

  const lim2 = new BackfillReceiveLimiter();
  const { block: block2 } = blocker();
  const over = BACKFILL_RECV_MAX_QUEUE + 500; // ueber dem Anzahl-Deckel
  expect("fortschritt: uebergrosser Batch (idle) akzeptiert trotz Anzahl-Deckel",
    lim2.enqueue(new Array(over).fill(0), zero, block2), true);
  expect("fortschritt: pending = ganzer Batch", lim2.pending, over);
}

// ── 5) Nachruecken: geleerte Plaetze werden wieder frei ────────────────────────
{
  const lim = new BackfillReceiveLimiter();
  const { holds, block } = blocker();

  lim.enqueue(new Array(BACKFILL_RECV_MAX_QUEUE).fill(0), zero, block); // idle → bis Anzahl-Deckel
  await tick();                 // erste gestartet → holds[0]
  holds[0](); await tick();     // erste fertig → pending -1, zweite gestartet → holds[1]
  holds[1](); await tick();     // zweite fertig → pending -1
  expect("nachruecken: zwei Plaetze frei", lim.pending, BACKFILL_RECV_MAX_QUEUE - 2);
  expect("nachruecken: freier Platz nimmt neuen Batch",
    lim.enqueue([0, 0], zero, block), true);
  expect("nachruecken: pending wieder am Deckel", lim.pending, BACKFILL_RECV_MAX_QUEUE);
}

// ── 6) Ein Fehler bricht die Kette nicht ab (Buchfuehrung ausgeglichen) ────────
// Eine geworfene Nachricht (z.B. Krypto-Fehler) darf die folgenden Backfill-
// Nachrichten nicht mitreissen — und ihre Anzahl/Bytes muessen trotzdem sauber
// zurueckgerechnet werden (sonst leckt der Deckel nach oben).
{
  const lim = new BackfillReceiveLimiter();
  const seen = [];
  const process = async (item) => {
    if (item === "boom") throw new Error("simulierter Verarbeitungsfehler");
    seen.push(item);
  };

  lim.enqueue(["a", "boom", "b"], () => 5, process);
  await tick(); await tick(); await tick();
  expect("fehler: die uebrigen werden verarbeitet", seen, ["a", "b"]);
  expect("fehler: pending sauber geleert (auch der geworfene)", lim.pending, 0);
  expect("fehler: pendingBytes sauber geleert", lim.pendingBytes, 0);
}

// ── 7) Kette ist nicht vergiftbar: nach einem Wurf laeuft der naechste Batch ────
{
  const lim = new BackfillReceiveLimiter();
  const done = [];
  lim.enqueue(["x"], one, async () => { throw new Error("boom"); });
  await tick(); await tick();
  expect("vergiftung: pending nach Wurf zurueckgerechnet", lim.pending, 0);
  // Ein spaeter eingereihter Batch muss trotzdem verarbeitet werden.
  lim.enqueue(["y"], one, async (i) => { done.push(i); });
  await tick(); await tick();
  expect("vergiftung: die Kette lebt weiter", done, ["y"]);
  expect("vergiftung: pending wieder leer", lim.pending, 0);
}

// ── 8) Leerer Batch ist ein No-Op ──────────────────────────────────────────────
{
  const lim = new BackfillReceiveLimiter();
  expect("leer: leerer Batch angenommen (No-Op)", lim.enqueue([], one, async () => {}), true);
  expect("leer: pending bleibt 0", lim.pending, 0);
  expect("leer: pendingBytes bleibt 0", lim.pendingBytes, 0);
}

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE OK");
process.exit(failed ? 1 : 0);
