// Der Einmal-Teil des Verwalter-Codes am VOLLEN Speicher (Aufgabe 1589).
//
// Der Fall, der das ausgelöst hat, ist Aras' Satz aus Support #122: „Nun
// versuche ich es zu scannen und passiert nichts." Genau das kam hier heraus,
// und zwar ohne dass irgendwo etwas stand:
//
//   Der Verwalter öffnet „Kind hinzufügen". `issueChildLinkTicket` würfelt
//   einen Einmal-Teil, legt ihn ab — und wenn der Speicher das ABLEHNT, gab die
//   Funktion den Teil trotzdem zurück und ignorierte das Ergebnis des
//   Schreibens. Der QR erschien. Das Kind scannte ihn, unterschrieb, schickte
//   seine Bitte los und sah „warte auf Bestätigung". Auf dem Verwalter-Gerät
//   fiel sie bei `claimChildLinkTicket` stumm durch (der Teil war nirgends), und
//   stumm ist dort ABSICHT (**S12** — eine Antwort wäre ein Auskunfts-Schalter
//   darüber, wer gerade ein Blatt offen hat). Ergebnis: ein Code, der nie
//   funktionieren kann, keine Meldung auf keiner der beiden Seiten, und ein
//   Kind, das für immer wartet. Ein „Ja" der App, das nicht wahr ist (**P16**).
//
// Zwei Sachen hält dieser Lauf fest:
//
//   1. **Ausstellen sagt die Wahrheit.** `issueChildLinkTicket()` liefert
//      `{ ticket, stored }`; `stored: false` heißt, dieses Gerät wird die Bitte
//      nicht wiedererkennen. Das Blatt zeigt dann gar keinen Code, sondern den
//      Grund und wer ihn auflösen kann (**P14**, `FamilyTab`).
//   2. **Der Teil überlebt einen vorübergehend vollen Speicher.** `readAll`
//      liest über `readLocal`, sieht also das Nachhol-Brett aus `local-store.ts`
//      (1445). Schafft der Mensch Platz, BEVOR das Kind scannt, geht die
//      Verknüpfung durch — statt an einem Code zu sterben, den niemand mehr
//      findet.
//
// Nicht geprüft und mit Absicht: dass der Verwalter am vollen Speicher gar
// nicht verknüpfen kann (Fall B unten, `einloesbar === false`). Das ist der
// fail-closed-Riegel aus 1409m und gehört `tests/voller-speicher.smoke.mjs` —
// hier steht er nur als Beleg dafür, dass `stored: false` das RICHTIGE
// vorhersagt: der Code wäre wirklich tot gewesen.
//
// GEMESSEN vor dem Eintragen (nicht geschätzt), je 10 Läufe, gegen
// origin/main-Stand 0ebf9073:
//   * heiler Stand -> 10x grün, 0x falsch rot.
//   * Mutant `readLocal(KEY)` -> `localStorage.getItem(KEY)` in `readAll`
//     -> 10x rot, und es stirbt GENAU **C2**. A und B bleiben grün: der Mutant
//     trifft die Selbstheilung und nur sie.
//   * Mutant `return { ticket, stored: true }` -> 10x rot, und es sterben
//     **B1 und C1** — beide Halte, die das Ausstellen beim Wort nehmen. B2
//     bleibt grün, denn der fail-closed-Riegel aus 1409m hängt nicht an diesem
//     Rückgabewert.
//   Zwei Mutanten, drei verschiedene Halte, kein Halt doppelt belegt. Übrig
//   bleiben A1/A2 (der Anker) und D — die fallen mit dem ganzen Modul, nicht
//   mit einer dieser zwei Zeilen; sie stehen als Vorbedingung bzw. als Riegel
//   dafür da, dass die Selbstheilung aus C den Einmal-Charakter nicht aufweicht.
//
// Läuft als:  npx tsx tests/child-link-ticket-speicher.smoke.mjs

const store = new Map();
/** Schaltet den Schlüssel-Speicher auf „nimmt nichts mehr an". */
let lehntAb = false;

globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (lehntAb) {
      const e = new Error("quota");
      e.name = "QuotaExceededError";
      throw e;
    }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = {
  protocol: "https:", host: "localhost", hostname: "localhost",
  href: "https://localhost/", origin: "https://localhost",
};
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };

const { issueChildLinkTicket, claimChildLinkTicket } =
  await import("../src/app/lib/child-link-tickets.ts");

let fehler = 0;
function ok(name, bedingung) {
  if (bedingung) console.log(`ok: ${name}`);
  else { console.error(`FEHLGESCHLAGEN: ${name}`); fehler++; }
}

// ── A) Heiler Speicher: das ist der Normalfall, und er muss durchgehen ───────
//    Steht hier als ANKER: ohne ihn sagt ein rotes B/C nur, dass irgendetwas
//    kaputt ist, nicht was.
lehntAb = false;
const a = issueChildLinkTicket();
ok("A1 heiler Speicher: der Teil gilt als abgelegt", a.stored === true);
ok("A2 heiler Speicher: das Kind kommt damit durch", claimChildLinkTicket(a.ticket, "kind-a") === true);

// ── B) Speicher lehnt ab: das Ausstellen gibt es ZU ──────────────────────────
//    Der Halt, an dem der stumme Code stirbt. Vorher stand hier `true`, und das
//    Blatt zeigte einen QR, den dieses Gerät nie wieder erkannt hätte.
lehntAb = true;
const b = issueChildLinkTicket();
ok("B1 abgelehnt: das Ausstellen meldet `stored: false`", b.stored === false);
ok("B2 abgelehnt: und es hat recht — einlösen geht wirklich nicht (1409m)",
   claimChildLinkTicket(b.ticket, "kind-b") === false);

// ── C) Abgelehnt beim Ausstellen, Platz VOR dem Scan: es klappt trotzdem ─────
//    Das ist, was `readLocal` bringt. Der Teil lag auf dem Nachhol-Brett; ein
//    `localStorage.getItem` hätte ihn nicht gefunden und die Bitte des Kindes
//    wäre gestorben, obwohl längst wieder Platz war.
lehntAb = true;
const c = issueChildLinkTicket();
ok("C1 (Aufbau) auch hier meldet das Ausstellen ehrlich `stored: false`", c.stored === false);
lehntAb = false; // der Mensch hat Platz geschafft
ok("C2 Platz geschafft: der ausgestellte Teil ist noch da und trägt",
   claimChildLinkTicket(c.ticket, "kind-c") === true);

// ── D) Und der Einmal-Charakter überlebt das Ganze ───────────────────────────
//    Sonst hätte die Selbstheilung aus C den Riegel aus 1357 aufgeweicht: ein
//    zweites Kind mit demselben abfotografierten Code muss abprallen.
ok("D ein ANDERES Kind kommt mit demselben Teil nicht durch",
   claimChildLinkTicket(c.ticket, "kind-fremd") === false);

if (fehler) { console.error(`\n${fehler} Prüfung(en) fehlgeschlagen.`); process.exit(1); }
console.log("\nOK: alle Prüfungen bestanden");
