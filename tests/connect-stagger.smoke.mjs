// Die eine Staffel für Kaltstart und Rückkehr (connect-stagger.ts, Card 4.115).
//
// Anlass (1826): Die Rückkehr — Netz wieder da, App nach vorn, entsperrt — zog
// jeden Raum mit Wartendem im selben Durchlauf hoch; gemessen zwölf Räume,
// zwölf Aufbauten auf einen Schlag. Beim Kaltstart staffelte die App längst.
// Seitdem nehmen beide Wege dieselbe Funktion; dieser Lauf hält ihre REGEL
// fest. Dass die App sie auf allen Wegen wirklich nimmt, hielt eine Spec, die
// der Schnitt 2870a69d gelöscht hat.
//
// Mit Attrappen-Zeitgebern statt echter Uhr — kein Warten, keine Last-
// Abhängigkeit, jede Zahl unten ist gerechnet und nicht geschätzt.
//
// Lauf:  npx tsx tests/connect-stagger.smoke.mjs

import {
  connectStaggerDelayMs,
  preferRooms,
  staggerConnects,
  staggerNumbers,
} from "../src/app/lib/connect-stagger.ts";

const { stepMs: CONNECT_STAGGER_STEP_MS, windowMs: CONNECT_STAGGER_WINDOW_MS } = staggerNumbers();

let failed = 0;
const ok = (cond, label, detail = "") => {
  if (!cond) { failed++; console.error(`✗ ${label}${detail ? `\n  ${detail}` : ""}`); }
};

/** Attrappen-Zeitgeber: merken, nichts ausführen, bis `runAll`. */
function fakeTimers({ clearWorks = true } = {}) {
  const pending = new Map();
  let next = 1;
  return {
    set(fn, ms) { const id = next++; pending.set(id, { fn, ms }); return id; },
    clear(id) { if (clearWorks) pending.delete(id); },
    delays() { return [...pending.values()].map((t) => t.ms).sort((a, b) => a - b); },
    runAll() {
      const all = [...pending.values()].sort((a, b) => a.ms - b.ms);
      pending.clear();
      for (const t of all) t.fn();
    },
    size() { return pending.size; },
  };
}

const rooms = (n) => Array.from({ length: n }, (_, i) => `r${String(i).padStart(3, "0")}`);

// ── Zwölf wartende Räume, der gemessene Fall aus 1801s ────────────────────────
{
  const t = fakeTimers();
  const calls = [];
  staggerConnects(rooms(12), (r) => calls.push(r), t);
  ok(calls.length === 1, "zwölf Räume: genau EINER sofort, synchron (P10)", `bekommen ${calls.length}`);
  ok(calls[0] === "r000", "zwölf Räume: der erste der Liste kommt zuerst", `bekommen ${calls[0]}`);
  const delays = t.delays();
  const expected = Array.from({ length: 11 }, (_, i) => (i + 1) * CONNECT_STAGGER_STEP_MS);
  ok(JSON.stringify(delays) === JSON.stringify(expected), "zwölf Räume: je 150 ms versetzt, der letzte bei 1650 ms",
    `bekommen ${delays.join(",")}`);
  // Höchstzahl in einem beliebigen Sekunden-Fenster, gerechnet über die Plätze.
  const at = [0, ...delays];
  const perSecond = Math.max(...at.map((s) => at.filter((x) => x >= s && x < s + 1000).length));
  ok(perSecond === 7, "zwölf Räume: höchstens 7 in einer Sekunde (vorher 12)", `bekommen ${perSecond}`);
  t.runAll();
  ok(calls.length === 12 && new Set(calls).size === 12, "zwölf Räume: am Ende jeder genau einmal", `bekommen ${calls.length}`);
  ok(JSON.stringify(calls) === JSON.stringify(rooms(12)), "zwölf Räume: Reihenfolge bleibt die der Liste");
}

// ── Die Regel über viele Größen ───────────────────────────────────────────────
{
  let later = null, burst = null, overWindow = null;
  for (let n = 1; n <= 300; n++) {
    let prev = -1;
    for (let i = 0; i < n; i++) {
      const d = connectStaggerDelayMs(i, n);
      const old = Math.min(i * CONNECT_STAGGER_STEP_MS, CONNECT_STAGGER_WINDOW_MS);
      if (d > old && later === null) later = `n=${n} i=${i}: ${d} ms statt höchstens ${old}`;
      if (i > 0 && d <= prev && burst === null) burst = `n=${n}: Raum ${i - 1} und ${i} beide bei ${d} ms`;
      if (d > CONNECT_STAGGER_WINDOW_MS && overWindow === null) overWindow = `n=${n} i=${i}: ${d} ms`;
      prev = d;
    }
  }
  ok(later === null, "kein Raum kommt später dran als unter der alten Kaltstart-Formel", later ?? "");
  ok(burst === null, "keine zwei Räume im selben Moment — auch über 17 Räume nicht (alte Formel stapelte ab dem 18. auf 2,5 s)", burst ?? "");
  ok(overWindow === null, "der letzte Raum spätestens nach 2,5 s", overWindow ?? "");
  ok(connectStaggerDelayMs(0, 50) === 0, "Platz 0 ist immer sofort");
  ok(connectStaggerDelayMs(49, 50) === CONNECT_STAGGER_WINDOW_MS, "50 Räume: der letzte genau am Fensterende",
    `bekommen ${connectStaggerDelayMs(49, 50)}`);
}

// ── Randfälle der Ausführung ──────────────────────────────────────────────────
{
  const t = fakeTimers();
  const calls = [];
  staggerConnects([], (r) => calls.push(r), t);
  ok(calls.length === 0 && t.size() === 0, "keine Räume: nichts passiert");

  staggerConnects(["solo"], (r) => calls.push(r), t);
  ok(calls.length === 1 && t.size() === 0, "ein Raum: sofort, kein Zeitgeber");
}
{
  const t = fakeTimers();
  const calls = [];
  staggerConnects(["a", "b", "a", "c", "b"], (r) => calls.push(r), t);
  ok(JSON.stringify(t.delays()) === JSON.stringify([150, 300]), "doppelte Räume zählen einmal — auch für die Plätze",
    `bekommen ${t.delays().join(",")}`);
  t.runAll();
  ok(JSON.stringify(calls) === JSON.stringify(["a", "b", "c"]), "doppelte Räume: jeder einmal", `bekommen ${calls.join(",")}`);
}
{
  const t = fakeTimers();
  const calls = [];
  const s = staggerConnects(rooms(5), (r) => calls.push(r), t);
  s.cancel();
  ok(t.size() === 0, "cancel räumt die noch offenen Zeitgeber ab");
  t.runAll();
  ok(calls.length === 1, "cancel: nach dem Abbruch kommt keiner mehr", `bekommen ${calls.length}`);
}
{
  // Ein Zeitgeber, der schon fällig war, als abgebrochen wurde, feuert trotzdem
  // — das Abräumen allein genügt dann nicht.
  const t = fakeTimers({ clearWorks: false });
  const calls = [];
  const s = staggerConnects(rooms(5), (r) => calls.push(r), t);
  s.cancel();
  t.runAll();
  ok(calls.length === 1, "cancel hält auch einen schon fälligen Zeitgeber an", `bekommen ${calls.length}`);
}
{
  const t = fakeTimers();
  const calls = [];
  const warn = console.warn;
  console.warn = () => {};
  let escaped = null;
  try {
    staggerConnects(rooms(4), (r) => { if (r === "r000" || r === "r002") throw new Error("kaputt"); calls.push(r); }, t);
    t.runAll();
  } catch (err) { escaped = err; } finally { console.warn = warn; }
  ok(escaped === null && JSON.stringify(calls) === JSON.stringify(["r001", "r003"]), "ein Raum, der wirft, hält die übrigen nicht auf",
    `bekommen ${calls.join(",")}${escaped ? ` — der Wurf kam heraus: ${escaped.message}` : ""}`);
}

// ── Der offene Chat zuerst ────────────────────────────────────────────────────
{
  const out = preferRooms(["a", "b", "c", "d", "b"], new Set(["c", "x"]));
  ok(JSON.stringify(out) === JSON.stringify(["c", "a", "b", "d"]), "bevorzugter Raum vorn, Rest in alter Reihenfolge, Doppelte weg",
    `bekommen ${out.join(",")}`);
  const two = preferRooms(["a", "b", "c", "d"], new Set(["d", "b"]));
  ok(JSON.stringify(two) === JSON.stringify(["b", "d", "a", "c"]), "mehrere bevorzugte (Gruppe) behalten untereinander ihre Reihenfolge",
    `bekommen ${two.join(",")}`);
  const none = preferRooms(["a", "b"], new Set());
  ok(JSON.stringify(none) === JSON.stringify(["a", "b"]), "ohne offenen Chat bleibt alles, wie es ist");
}

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot`);
  process.exit(1);
}
console.log("✓ connect-stagger: alle Prüfungen grün");
