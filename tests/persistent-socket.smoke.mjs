// Deckblatt 1671 — die Leitung kommt von selbst zurück, und der Mensch erfährt es.
//
// ── DER ANLASS ─────────────────────────────────────────────────────────────
//
// Die Haus-Meta-Leitung hatte keinen Wiederaufbau. Gemessen (Tester, 1671c):
// ein Verbindungsversuch vor dem Abbruch, einer danach — die Leitung blieb tot,
// bis der Mensch das Haus neu öffnete, und auf dem Schirm stand nichts davon.
// Das galt für JEDEN Abbruch, nicht nur für den Rauswurf: ein gewöhnlicher
// Netz-Wackler traf das echte Mitglied genauso hart.
//
// Der Takt dafür stand seit 1535l schon da (`reconnect-plan.ts`, gemessen in
// `mls-wiederverbinden.smoke.mjs`). Was fehlte, war das ANHÄNGEN — und genau
// darin liegen die Entscheidungen, die man beim Nachbauen übersieht. Seit 1671
// steht es einmal in `persistent-socket.ts`, und dieser Lauf misst es.
//
// ── WAS DIESER LAUF FESTNAGELT ─────────────────────────────────────────────
//
//   H1  Eine gefallene Leitung kommt von selbst zurück — und zwar erst nach der
//       Wartezeit, die der Plan verlangt hat, nicht sofort.
//   H2  Aufgegeben wird nie: auch nach dreißig Abweisungen kommt der nächste
//       Versuch, und der Abstand bleibt unter dem Deckel.
//   H3  **P14** — der Zustand wird gemeldet: `down`, sobald sie weg ist, `up`
//       erst, wenn eine Leitung wirklich gestanden hat. Eine Leitung, die vor
//       der Schwelle stirbt (der Ausgesperrte), macht KEIN `up` — sonst
//       blinkte die Anzeige bei jedem Versuch, statt zu stehen.
//   H4  `close()` beendet wirklich. Das ist der Riegel, an dem am Haus alles
//       hängt: fünf Stellen bauen die Meta-Leitung ab (Unmount, Haus gestorben,
//       Haus weg, Haus-Wechsel, neuer Aufbau), und ab 1671 heisst „abbauen"
//       nicht mehr „Leitung schliessen" — das löste jetzt genau den
//       Wiederaufbau aus, den es beenden soll.
//   H5  Der AUFBAU selbst darf werfen. Dann gibt es keine Leitung und damit
//       kein `close`, an dem der Wiederaufbau sonst hängt — ohne Klammer stürbe
//       alles genau dort, still und für immer.
//   H6  Eine bereits ersetzte Leitung löst keinen zweiten Strang aus. Sonst
//       verdoppeln sich die Versuche mit jeder Runde.
//   H7  Ohne Zustands-Rückruf wird KEIN Stabil-Zeitgeber gestellt. Das ist
//       keine Kosmetik: `mls-wiederverbinden.smoke.mjs` fährt eine virtuelle
//       Uhr mit Budget und liest jeden gestellten Zeitgeber als VERLANGTEN
//       Abstand — ein ungefragter Zeitgeber verfälschte dort die Zahlen, an
//       denen der ganze Takt gemessen wird.
//
// Jeder Halt hat unten seinen eigenen Mutanten; welcher an welchem stirbt,
// steht im Eintrag dieses Laufs in `tests/core-flows-gate.sh`.
//
// ── WARUM HIER KEIN SERVER STEHT ───────────────────────────────────────────
//
// Der Prüfling kennt weder MLS noch Haus, nur einen Socket — und genau das ist
// sein Zweck. Was am echten Draht passiert (wie schnell eine abgewiesene
// Leitung stirbt, dass der Server wirklich abweist), misst
// `mls-wiederverbinden.smoke.mjs` gegen einen echten Signaling-Server; hier
// stünde dieselbe Messung ein zweites Mal und beide könnten auseinanderlaufen.
// Gemessen wird hier die Mechanik darum an einem Socket, den dieser Lauf selbst
// in der Hand hat: nur so lässt sich „die Leitung STEHT seit 12 Sekunden"
// überhaupt herstellen, ohne zwölf Sekunden zu warten.
//
// Lauf:  npx tsx tests/persistent-socket.smoke.mjs

import { webcrypto } from 'node:crypto';

globalThis.window = globalThis;
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const { keepSocketOpen } = await import('../src/app/lib/persistent-socket.ts');
const {
  erzeugeWiederverbindePlan,
  reconnectNumbers,
} = await import('../src/app/lib/reconnect-plan.ts');
const { baseMs: WIEDERVERBINDEN_BASIS_MS, capMs: WIEDERVERBINDEN_DECKEL_MS, stableMs: WIEDERVERBINDEN_STABIL_MS } = reconnectNumbers();

let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) { ok++; console.log(`✓ ${name}`); } else { bad++; console.error(`✗ ${name}`); } };
// Eine Vorbedingung, die nicht hält, macht jede Zeile dahinter bedeutungslos.
const aufbau = (name, cond) => {
  check(`AUFBAU ${name}`, cond);
  if (!cond) { console.log(`\n${ok} ok, ${bad} fehlgeschlagen (Aufbau gescheitert — Abbruch)`); process.exit(1); }
};

// ── Die Bühne: eine Uhr, die dieser Lauf stellt ────────────────────────────
//
// Echte Zeit käme hier nicht in Frage: die Stabil-Schwelle liegt bei
// WIEDERVERBINDEN_STABIL_MS und der Deckel bei fünf Minuten. Gestellt wird
// darum die Uhr, und zwar VOR dem Feuern — sonst läse der Prüfling beim
// Ausrechnen der Lebensdauer noch den alten Stand.
function neueBuehne() {
  let uhr = 0;
  let naechsteId = 1;
  const offen = new Map();
  const verlangt = [];
  return {
    jetzt: () => uhr,
    stelle: (fn, ms) => { const id = naechsteId++; offen.set(id, { faellig: uhr + ms, fn }); verlangt.push(ms); return id; },
    loesche: (id) => { offen.delete(id); },
    laufeBis(bis) {
      for (;;) {
        let id = null, faellig = Infinity;
        for (const [k, v] of offen) if (v.faellig < faellig) { faellig = v.faellig; id = k; }
        if (id === null || faellig > bis) break;
        const eintrag = offen.get(id);
        offen.delete(id);
        uhr = faellig;   // die Uhr steht VOR dem Rückruf richtig
        eintrag.fn();
      }
      uhr = Math.max(uhr, bis);
    },
    /** Genau den NÄCHSTEN fälligen Zeitgeber feuern. H3 braucht das: dort
     *  stehen zwei (Wiederaufbau und Stabil-Schwelle), und „laufe bis X" führe
     *  beide aus — die Leitung stünde dann fünf Minuten, obwohl eine abgewiesene
     *  in Millisekunden stirbt. */
    feuereNaechsten() {
      let id = null, faellig = Infinity;
      for (const [k, v] of offen) if (v.faellig < faellig) { faellig = v.faellig; id = k; }
      if (id === null) return false;
      const eintrag = offen.get(id);
      offen.delete(id);
      uhr = faellig;
      eintrag.fn();
      return true;
    },
    offeneZeitgeber: () => offen.size,
    verlangt,
  };
}

/** Ein Socket, den dieser Lauf selbst fallen lässt. Nur `close` wird gehört —
 *  mehr fragt der Prüfling nicht ab. */
function neuerSocket() {
  const hoerer = [];
  const s = {
    gefallen: false,
    vonAussenGeschlossen: false,
    addEventListener: (art, fn) => { if (art === 'close') hoerer.push(fn); },
    close: () => { s.vonAussenGeschlossen = true; s.fallen(); },
    fallen: () => {
      if (s.gefallen) return;
      s.gefallen = true;
      for (const fn of [...hoerer]) fn();
    },
  };
  return s;
}

// ══ H1 — sie kommt von selbst zurück, und zwar nach der verlangten Zeit ═══
{
  const b = neueBuehne();
  const gebaut = [];
  const plan = erzeugeWiederverbindePlan({ zufall: () => 1 });
  keepSocketOpen({
    open: () => { const s = neuerSocket(); gebaut.push(s); return s; },
    socketOf: (s) => s,
    plan,
    setTimer: b.stelle, clearTimer: b.loesche, now: b.jetzt,
  });
  aufbau('H1: die erste Leitung steht', gebaut.length === 1);
  gebaut[0].fallen();
  check('H1 ein Abbruch allein baut noch nichts neu — erst die Wartezeit läuft',
    gebaut.length === 1);
  // Der erste Abstand ist die Basis (Streuung auf 1 festgestellt). Eine
  // Millisekunde davor darf noch nichts passieren.
  b.laufeBis(WIEDERVERBINDEN_BASIS_MS - 1);
  check(`H1 nach ${WIEDERVERBINDEN_BASIS_MS - 1} ms ist es immer noch eine Leitung`,
    gebaut.length === 1);
  b.laufeBis(WIEDERVERBINDEN_BASIS_MS);
  check(`H1 nach ${WIEDERVERBINDEN_BASIS_MS} ms steht sie von selbst wieder — ohne dass jemand das Haus neu öffnet`,
    gebaut.length === 2);
}

// ══ H2 — aufgegeben wird nie ══════════════════════════════════════════════
//
// Die Leitung wird JEDES Mal sofort abgewiesen: der dauerhaft Ausgesperrte aus
// 1672. Gemessen wird, dass trotzdem weiter angeklopft wird — und dass der
// Abstand dabei unter dem Deckel bleibt.
{
  const b = neueBuehne();
  const gebaut = [];
  keepSocketOpen({
    open: () => { const s = neuerSocket(); gebaut.push(s); return s; },
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: b.stelle, clearTimer: b.loesche, now: b.jetzt,
  });
  aufbau('H2: die erste Leitung steht', gebaut.length === 1);
  const abstaende = [];
  for (let i = 0; i < 30; i++) {
    const vorher = b.verlangt.length;
    gebaut[gebaut.length - 1].fallen();
    if (b.verlangt.length !== vorher + 1) {
      aufbau(`H2: nach Abweisung ${i + 1} ist ein Abstand verlangt worden`, false);
    }
    const abstand = b.verlangt[b.verlangt.length - 1];
    abstaende.push(abstand);
    b.laufeBis(b.jetzt() + abstand);
  }
  check(`H2 nach dreißig Abweisungen kommt der einunddreißigste Versuch (gebaut: ${gebaut.length})`,
    gebaut.length === 31);
  check(`H2 der Deckel hält: größter Abstand ${Math.max(...abstaende)} ms ≤ ${WIEDERVERBINDEN_DECKEL_MS} ms`,
    abstaende.every((x) => x <= WIEDERVERBINDEN_DECKEL_MS));
  check('H2 und es kommt nie ein „nie wieder" heraus: jeder Abstand ist endlich und positiv',
    abstaende.every((x) => Number.isFinite(x) && x > 0));
  check(`H2 der Abstand lässt dabei wirklich nach (${abstaende.slice(0, 5).join('/')} … ms)`,
    abstaende[0] < abstaende[1] && abstaende[1] < abstaende[2]);
}

// ══ H3 — P14: der Mensch erfährt es ═══════════════════════════════════════
{
  const b = neueBuehne();
  const gebaut = [];
  const zustaende = [];
  keepSocketOpen({
    open: () => { const s = neuerSocket(); gebaut.push(s); return s; },
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: b.stelle, clearTimer: b.loesche, now: b.jetzt,
    onStateChange: (z) => zustaende.push(z),
  });
  check('H3 beim Aufbau wird noch nichts angesagt — ein Kasten in der ersten Sekunde jedes Schirms wäre Tapete',
    zustaende.length === 0);

  // Der Ausgesperrte. Seine Leitung stirbt in Millisekunden (am echten Draht
  // gemessen in `mls-wiederverbinden.smoke.mjs`: 88–100 ms) — hier also 90 ms
  // nach dem Aufbau, und nicht erst nach der Wartezeit.
  const abgewiesenWerden = () => {
    b.laufeBis(b.jetzt() + 90);
    gebaut[gebaut.length - 1].fallen();
    // Offen ist jetzt genau ein Zeitgeber: der nächste Versuch. Der
    // Stabil-Zeitgeber ist mit der Leitung gefallen.
    aufbau('H3: nach der Abweisung steht genau der Wiederaufbau an', b.offeneZeitgeber() === 1);
    b.feuereNaechsten();
  };

  b.laufeBis(90);
  gebaut[0].fallen();
  check(`H3 sie ist weg → „down" (gemeldet: ${zustaende.join(',') || '—'})`,
    zustaende.join(',') === 'down');
  b.feuereNaechsten();
  // Zwei weitere Abweisungen: die Anzeige darf NICHT blinken.
  abgewiesenWerden();
  abgewiesenWerden();
  check(`H3 und sie blinkt nicht: nach zwei weiteren Abweisungen steht immer noch nur „down" (${zustaende.join(',')})`,
    zustaende.join(',') === 'down');

  // Jetzt hält eine Leitung durch.
  const stehende = gebaut[gebaut.length - 1];
  b.laufeBis(b.jetzt() + WIEDERVERBINDEN_STABIL_MS - 1);
  check(`H3 knapp vor der Schwelle ist sie noch nicht „up" — „offen" heisst nicht „steht" (${zustaende.join(',')})`,
    zustaende.join(',') === 'down');
  b.laufeBis(b.jetzt() + 2);
  check(`H3 eine Leitung, die ${WIEDERVERBINDEN_STABIL_MS} ms gestanden hat, meldet „up" (${zustaende.join(',')})`,
    zustaende.join(',') === 'down,up');
  stehende.fallen();
  check(`H3 und fällt sie wieder, steht es wieder da (${zustaende.join(',')})`,
    zustaende.join(',') === 'down,up,down');
}

// ══ H4 — `close()` beendet wirklich ═══════════════════════════════════════
{
  const b = neueBuehne();
  const gebaut = [];
  const zustaende = [];
  const leitung = keepSocketOpen({
    open: () => { const s = neuerSocket(); gebaut.push(s); return s; },
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: b.stelle, clearTimer: b.loesche, now: b.jetzt,
    onStateChange: (z) => zustaende.push(z),
  });
  aufbau('H4: eine Leitung steht', gebaut.length === 1);
  leitung.close();
  check('H4 die stehende Leitung wird dabei wirklich geschlossen',
    gebaut[0].vonAussenGeschlossen === true);
  // Genau die Falle: das Schliessen löst ein `close`-Ereignis aus. Würde der
  // Wiederaufbau daran hängen bleiben, hätte das Abbauen den Wiederaufbau
  // GESTARTET — und am Haus liefe er weiter, obwohl das Haus zu ist.
  b.laufeBis(WIEDERVERBINDEN_DECKEL_MS * 3);
  check(`H4 danach wird nichts mehr gebaut (gebaut: ${gebaut.length})`, gebaut.length === 1);
  check('H4 und es steht kein Zeitgeber mehr offen', b.offeneZeitgeber() === 0);
  check('H4 nach dem Abbauen wird auch nichts mehr angesagt — wer abbaut, weiss es',
    zustaende.length === 0);
}
// Und derselbe Riegel für den Fall, dass der Abbau kommt, WÄHREND gewartet wird.
{
  const b = neueBuehne();
  const gebaut = [];
  const leitung = keepSocketOpen({
    open: () => { const s = neuerSocket(); gebaut.push(s); return s; },
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: b.stelle, clearTimer: b.loesche, now: b.jetzt,
  });
  gebaut[0].fallen();
  aufbau('H4: es wird gerade gewartet', b.offeneZeitgeber() === 1);
  leitung.close();
  b.laufeBis(WIEDERVERBINDEN_DECKEL_MS * 3);
  check('H4 ein Abbau MITTEN in der Wartezeit lässt den Zeitgeber nicht durchlaufen',
    gebaut.length === 1 && b.offeneZeitgeber() === 0);
}

// ══ H5 — der Aufbau selbst darf werfen ════════════════════════════════════
{
  const b = neueBuehne();
  let versuche = 0;
  const fehler = [];
  const gebaut = [];
  keepSocketOpen({
    open: () => {
      versuche += 1;
      if (versuche <= 2) throw new Error('signalingWsUrl: keine brauchbare Adresse');
      const s = neuerSocket(); gebaut.push(s); return s;
    },
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: b.stelle, clearTimer: b.loesche, now: b.jetzt,
    onOpenFailed: (err) => fehler.push(String(err?.message ?? err)),
  });
  aufbau('H5: der erste Aufbau ist wirklich geworfen', versuche === 1 && gebaut.length === 0);
  check('H5 der Aufrufer erfährt davon', fehler.length === 1);
  b.laufeBis(WIEDERVERBINDEN_DECKEL_MS * 3);
  check(`H5 und es geht weiter, bis eine Leitung zustande kommt (Versuche ${versuche}, Leitungen ${gebaut.length})`,
    versuche >= 3 && gebaut.length === 1);
}

// ══ H6 — eine ersetzte Leitung löst keinen zweiten Strang aus ═════════════
{
  const b = neueBuehne();
  const gebaut = [];
  keepSocketOpen({
    open: () => { const s = neuerSocket(); gebaut.push(s); return s; },
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: b.stelle, clearTimer: b.loesche, now: b.jetzt,
  });
  const erste = gebaut[0];
  erste.fallen();
  b.laufeBis(WIEDERVERBINDEN_BASIS_MS);
  aufbau('H6: die zweite Leitung steht', gebaut.length === 2);
  // Die alte Leitung feuert ihr close ein zweites Mal — so, wie es ein Socket
  // tut, den jemand nachträglich noch einmal anfasst.
  erste.gefallen = false;
  erste.fallen();
  check('H6 das close der ERSETZTEN Leitung stellt keinen zweiten Zeitgeber',
    b.offeneZeitgeber() === 0);
  b.laufeBis(b.jetzt() + WIEDERVERBINDEN_DECKEL_MS * 3);
  check(`H6 und es entsteht kein zweiter Strang (Leitungen: ${gebaut.length})`, gebaut.length === 2);
}

// ══ H7 — ohne Zustands-Rückruf kein Stabil-Zeitgeber ══════════════════════
{
  const ohne = neueBuehne();
  keepSocketOpen({
    open: () => neuerSocket(),
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: ohne.stelle, clearTimer: ohne.loesche, now: ohne.jetzt,
  });
  check('H7 ohne Zustands-Rückruf steht KEIN Zeitgeber — die virtuelle Uhr eines anderen Laufs bleibt unverfälscht',
    ohne.offeneZeitgeber() === 0 && ohne.verlangt.length === 0);

  const mit = neueBuehne();
  keepSocketOpen({
    open: () => neuerSocket(),
    socketOf: (s) => s,
    plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
    setTimer: mit.stelle, clearTimer: mit.loesche, now: mit.jetzt,
    onStateChange: () => {},
  });
  // Die Gegenprobe: mit Rückruf steht genau einer, und zwar auf der Schwelle.
  // Ohne sie hiesse „keiner" auch dann bestanden, wenn der Prüfling gar keine
  // Zeitgeber mehr stellte.
  check(`H7 mit Rückruf steht genau einer, auf ${WIEDERVERBINDEN_STABIL_MS} ms`,
    mit.offeneZeitgeber() === 1 && mit.verlangt.length === 1 && mit.verlangt[0] === WIEDERVERBINDEN_STABIL_MS);
}

console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);
process.exit(bad === 0 ? 0 : 1);
