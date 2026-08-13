// Aufgabe 1131b — „Dieses Gerät steht nicht in der Geräte-Liste" (S6).
//
// Der Hinweis sagt einem Nutzer, sein Gerät gehöre nicht mehr zum Konto, und
// bewegt ihn zum Neu-Koppeln oder lokalen Löschen. Ein Fehlalarm ist damit ein
// Schaden, den wir selbst ausgelöst hätten — die Entprellung ist die eigentliche
// Arbeit an diesem Hinweis, nicht die Anzeige. Der Test fährt das ECHTE Modul
// (`src/app/lib/device-unlisted.ts`) über eine gestellte Uhr ab und nagelt beide
// Richtungen fest:
//
//   * Was NICHT reicht: eine einzelne Antwort, drei Antworten im selben Atemzug,
//     drei Antworten über zu kurze Zeit, ausgebliebene/leere Antworten (S10),
//     eine zurückgesprungene Uhr, ein Neustart mitten in der Entprellung.
//   * Was reicht: mehrere unabhängige Abrufe über mehr als einen Tag.
//   * Dass er von selbst endet, sobald das eigene Gerät wieder in der Antwort
//     steht — ohne Wegklicken, ohne Frist.
//
// Läuft als:  npx tsx tests/device-unlisted.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};

// Gestellte Uhr — sonst dauerte der Test einen Tag.
const HOUR = 60 * 60_000;
let now = Date.parse("2026-08-01T09:00:00.000Z");
Date.now = () => now;
const advance = (ms) => { now += ms; };

let events = 0;
globalThis.window = globalThis;
globalThis.dispatchEvent = () => { events++; return true; };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

let failed = 0;
const ok = (cond, msg) => {
  if (cond) console.log("OK", msg);
  else { console.error("X ", msg); failed++; }
};

// Frischer Modul-Zustand je Fall (das Modul hält nichts im Speicher, aber so
// bildet der Test einen App-Neustart ehrlich ab: Speicher bleibt, Modul ist neu).
let caseNr = 0;
const load = () => import(`../src/app/lib/device-unlisted.ts?case=${++caseNr}`);
const reset = () => { store.clear(); events = 0; };

let m = await load();

// ── 1. Eine einzelne Antwort bestätigt nichts ────────────────────────────────
reset();
m.noteOwnRegistryEntry("missing");
ok(!m.isDeviceUnlisted(), "eine einzelne Antwort ohne eigenen Eintrag → kein Hinweis");
ok(events === 0, "und kein Ereignis");

// ── 2. Drei Antworten im selben Atemzug reichen nicht ────────────────────────
// Der Seed läuft im 60-s-Takt; ohne Mindest-Abstand wären drei „unabhängige"
// Bestätigungen nach drei Minuten Laufzeit voll.
reset();
for (let i = 0; i < 10; i++) { m.noteOwnRegistryEntry("missing"); advance(60_000); }
ok(!m.isDeviceUnlisted(), "zehn Abrufe im 60-s-Takt (10 min) → kein Hinweis");

// ── 2b. Zwei Gelegenheiten sind zwei, auch wenn eine lange offen ist ─────────
// Ohne Mindest-Abstand käme die zweite Sitzung allein auf drei Bestätigungen und
// hätte zusammen mit der ersten schon die Tages-Spanne — „mehrere unabhängige
// Abrufe" wären dann zwei Gelegenheiten, von denen eine zufällig lange dauert.
reset();
m.noteOwnRegistryEntry("missing");                 // Sitzung 1
advance(25 * HOUR);
for (let i = 0; i < 5; i++) { m.noteOwnRegistryEntry("missing"); advance(60_000); } // Sitzung 2, 5 min
ok(!m.isDeviceUnlisted(), "zwei Sitzungen über 25 h (eine davon 5 min lang) → kein Hinweis");
advance(HOUR); m.noteOwnRegistryEntry("missing");  // dritte, eigenständige Gelegenheit
// Reicht noch nicht: der 25-h-Abstand ist auf einen halben Tag gekappt (1131m),
// zusammen mit der Stunde also 13 h. Es braucht einen zweiten langen Abstand.
ok(!m.isDeviceUnlisted(), "drei Gelegenheiten, aber nur ein langer Abstand → noch kein Hinweis");
advance(12 * HOUR); m.noteOwnRegistryEntry("missing");
ok(m.isDeviceUnlisted(), "…mit dem zweiten langen Abstand geht er auf");

// ── 3. Unabhängige Abrufe, aber zu kurze Spanne ──────────────────────────────
reset();
for (let i = 0; i < 5; i++) { m.noteOwnRegistryEntry("missing"); advance(2 * HOUR); }
ok(!m.isDeviceUnlisted(), "fünf Abrufe über 8 h → noch kein Hinweis (Spanne < 1 Tag)");

// ── 4. Mehrere unabhängige Abrufe über mehr als einen Tag ────────────────────
reset();
m.noteOwnRegistryEntry("missing");           // T0
advance(12 * HOUR); m.noteOwnRegistryEntry("missing");
advance(12 * HOUR); m.noteOwnRegistryEntry("missing");   // T0 + 24 h
ok(m.isDeviceUnlisted(), "drei Abrufe über 24 h → Hinweis");
ok(events === 1, "genau EIN Ereignis beim Aufgehen");

// ── 5. Er endet von selbst, sobald das Gerät wieder in der Liste steht ───────
events = 0;
m.noteOwnRegistryEntry("listed");
ok(!m.isDeviceUnlisted(), "eigenes Gerät wieder in der Antwort → Hinweis endet von selbst");
ok(events === 1, "genau EIN Ereignis beim Verschwinden");
ok(localStorage.getItem("aregoland_device_unlisted") === null, "die Beweislage ist danach weg");

// Und er fängt danach wieder bei null an, nicht dort, wo er aufgehört hat.
advance(HOUR); m.noteOwnRegistryEntry("missing");
advance(HOUR); m.noteOwnRegistryEntry("missing");
ok(!m.isDeviceUnlisted(), "nach dem Zurücksetzen zählt die Entprellung wieder von vorn");

// ── 6. Keine Antwort ist ein Nein (S10) ──────────────────────────────────────
// Funkloch, Registry weg, leere Liste: bestätigt nichts UND widerlegt nichts.
reset();
for (let i = 0; i < 50; i++) { m.noteOwnRegistryEntry("unanswered"); advance(2 * HOUR); }
ok(!m.isDeviceUnlisted(), "50 ausgebliebene Antworten über 4 Tage → kein Hinweis");
ok(localStorage.getItem("aregoland_device_unlisted") === null, "und keine Beweislage angelegt");

reset();
m.noteOwnRegistryEntry("missing");
advance(12 * HOUR); m.noteOwnRegistryEntry("missing");
advance(12 * HOUR); m.noteOwnRegistryEntry("unanswered");
ok(!m.isDeviceUnlisted(), "eine ausgebliebene Antwort zählt nicht als dritte Bestätigung");
m.noteOwnRegistryEntry("missing");
ok(m.isDeviceUnlisted(), "…die echte dritte danach schon");

// ── 7. Zurückgesprungene Uhr lässt den Hinweis nicht zu früh aufgehen ────────
// Der gefährliche Ablauf ist NICHT der Rücksprung selbst, sondern die Korrektur
// danach: würde der Anfang auf die zurückgesprungene Zeit gesetzt, sähe die
// Spanne mit der wieder richtigen Uhr nach Tagen aus.
reset();
m.noteOwnRegistryEntry("missing");                 // Anfang mit richtiger Uhr
const richtig = now;
advance(-3 * 24 * HOUR);                           // Uhr springt drei Tage zurück
m.noteOwnRegistryEntry("missing");
ok(localStorage.getItem("aregoland_device_unlisted") === null,
  "Uhr springt zurück → Beweislage verworfen (kein Anfang aus der Vergangenheit)");
now = richtig;                                     // Uhr wieder gestellt
advance(HOUR); m.noteOwnRegistryEntry("missing");
advance(HOUR); m.noteOwnRegistryEntry("missing");
advance(HOUR); m.noteOwnRegistryEntry("missing");
ok(!m.isDeviceUnlisted(), "nach der Korrektur zählt die Entprellung von vorn, kein früher Hinweis");

// Ein schon stehender Hinweis geht dabei — und kommt einen Tag später wieder.
reset();
m.noteOwnRegistryEntry("missing");
advance(12 * HOUR); m.noteOwnRegistryEntry("missing");
advance(12 * HOUR); m.noteOwnRegistryEntry("missing");
ok(m.isDeviceUnlisted(), "Aufbau: Hinweis steht");
events = 0;
advance(-2 * HOUR); m.noteOwnRegistryEntry("missing");
ok(!m.isDeviceUnlisted(), "Uhr springt zurück → auch ein stehender Hinweis wird neu verdient");
ok(events === 1, "und das Verschwinden wird gemeldet");

// ── 7b. Uhr-Sprung nach VORN füllt die Spanne nicht (1131m) ──────────────────
// Ein Gerät ohne gepufferte Uhr (lange stromlos) startet mit altem Datum und
// wird per Netz korrigiert — der eine Schritt sähe nach Jahren aus. Gekappt
// zählt er höchstens einen halben Tag, es braucht also einen zweiten echten.
reset();
now = Date.parse("2010-05-05T08:00:00.000Z");   // falsches Datum beim Start
m.noteOwnRegistryEntry("missing");
now = Date.parse("2026-08-01T09:00:00.000Z");   // Zeit-Korrektur aus dem Netz
m.noteOwnRegistryEntry("missing");
advance(HOUR); m.noteOwnRegistryEntry("missing");
ok(!m.isDeviceUnlisted(), "Uhr-Sprung über Jahre + 1 h → kein Hinweis (Sprung ist gekappt)");
advance(13 * HOUR); m.noteOwnRegistryEntry("missing");
ok(m.isDeviceUnlisted(), "…erst ein zweiter echter halber Tag lässt ihn aufgehen");

// Von Hand vorgestelltes Datum (+26 h) — derselbe Fall, kleinerer Sprung.
reset();
m.noteOwnRegistryEntry("missing");
advance(26 * HOUR);                              // Uhr vorgestellt
m.noteOwnRegistryEntry("missing");
advance(HOUR); m.noteOwnRegistryEntry("missing");
ok(!m.isDeviceUnlisted(), "Uhr um 26 h vorgestellt → kein Hinweis");

// Gegenrichtung: bei NORMALEN Abständen ändert die Kappung nichts.
reset();
m.noteOwnRegistryEntry("missing");
for (let i = 0; i < 24; i++) { advance(HOUR + 60_000); m.noteOwnRegistryEntry("missing"); }
ok(m.isDeviceUnlisted(), "24 Abrufe im Stundentakt über einen Tag → Hinweis wie bisher");

// ── 8. Neustart mitten in der Entprellung beschleunigt nichts ────────────────
reset();
m.noteOwnRegistryEntry("missing");
advance(2 * HOUR);
m = await load();                      // „App neu gestartet" — Speicher bleibt
m.noteOwnRegistryEntry("missing");
advance(2 * HOUR);
m = await load();
m.noteOwnRegistryEntry("missing");
ok(!m.isDeviceUnlisted(), "zwei Neustarts, 4 h Gesamtspanne → kein Hinweis");
advance(24 * HOUR);
m.noteOwnRegistryEntry("missing");    // gekappt: zählt als halber Tag → 16 h
ok(!m.isDeviceUnlisted(), "ein Tag Pause zählt gekappt einen halben → noch kein Hinweis");
advance(12 * HOUR);
m.noteOwnRegistryEntry("missing");
ok(m.isDeviceUnlisted(), "…erst die Spanne über einen Tag lässt ihn aufgehen");

// ── 9. Kaputte/fremde Beweislage im Speicher trägt keinen Hinweis ────────────
reset();
localStorage.setItem("aregoland_device_unlisted", "kein json");
ok(!m.isDeviceUnlisted(), "unlesbarer Speicher → kein Hinweis");
localStorage.setItem("aregoland_device_unlisted", JSON.stringify({ count: 99 }));
ok(!m.isDeviceUnlisted(), "Beweislage ohne Zeitstempel → kein Hinweis");
localStorage.setItem("aregoland_device_unlisted", JSON.stringify({ firstAt: 1, lastAt: 9e12, count: 9 }));
ok(!m.isDeviceUnlisted(), "Vorform mit firstAt statt spanMs → kein Hinweis (1131m)");
localStorage.setItem("aregoland_device_unlisted", JSON.stringify({ lastAt: "y", count: "z", spanMs: "s" }));
ok(!m.isDeviceUnlisted(), "Beweislage mit Unsinn-Werten → kein Hinweis");

console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
