// 1246 — die AL-ID eines Kontakts aus dem Haus-Roster nachtragen.
//
// 1187f gab der AL-ID eines Kontakts einen Nachzieh-Weg (sie reist im geteilten
// Profil mit). Der hat eine Wartezeit: die GEGENSEITE muss ihre App
// aktualisieren und sich einmal verbinden, denn sie ist der Absender. Für einen
// Kontakt, mit dem man ohnehin ein Haus teilt, ist das unnötig — seine Kennung
// liegt dann längst auf dem Gerät, sie reist seit 6.88 im Haus-Roster mit.
//
// Übertragen wird also NICHTS. Es geht allein ums Übernehmen: kein neuer Kanal,
// kein neues Feld auf der Leitung, kein Server-Nachschlag (S2).
//
// Geprüft wird die Eigenschaft, nicht die Formulierung:
//   1) Lücke füllen — Kontakt ohne Kennung bekommt die aus dem Roster
//   2) Ein Haus ist kein Verzeichnis — über Nicht-Kontakte wird nichts gemerkt,
//      und es wird nie ein Kontakt angelegt
//   3) Entscheidung 1: eine bekannte Kennung wird NIE abgelöst (die Roster-
//      Kennung ist zweiter Hand — der Gründer trägt sie weiter, unsigniert)
//   4) Form gedeckelt — der Wert kommt von außen
//   5) Entscheidung 2 (S15): der schon gespeicherte Bestand wird mit
//      ausgewertet, und der Durchlauf ist idempotent
//
// 2943 (E LOW 13): seitdem füllt NUR ein Eintrag erster Hand (vom
// authentifizierten Absender über sich selbst, `authenticatedSender`) eine
// Lücke; Heartbeat-Roster und gespeicherte Häuser (5) füllen nichts mehr. Die
// Gegenproben-Zahlen unten beschreiben den Stand von 1246.
//
// Gegenprobe (Quelltext gebrochen, jedes Mal wie erwartet rot, zurückgebaut
// wieder grün) — die gemessenen Zahlen stehen dabei:
//   • `fresher: false` auf `fresher: true` → 5 rot: die ganze Entscheidung 1
//     unter 3), plus die beiden Stellen unter 5), wo der Bestands-Durchlauf über
//     dieselbe Regel läuft. Das ist der Riegel, an dem hier alles hängt.
//   • In `adoptStoredRosterAlIdsIntoContacts` die Häuser-Schleife auf `[]`
//     → 2 rot: der Bestand unter 5) wird nicht mehr ausgewertet. (Die beiden
//     „bleibt stehen"/„kein neuer Kontakt"-Prüfungen daneben gehen dabei
//     durch — wo nichts passiert, passiert auch nichts Falsches.)
//   • Die `dispatchEvent`-Schleife gestrichen → 1 rot: das offene Kontakt-Detail
//     unter 1) erführe nichts.
//
// Ausdrücklich NICHT von diesem Modul getragen: dass nie ein Kontakt ANGELEGT
// wird. `if (current === undefined) continue;` auf `if (false) continue;` → 0
// rot, denn `updateContactAlId` schreibt ohnehin nur an einem BESTEHENDEN
// Eintrag; der Filter hier ist die Abkürzung, nicht der Riegel. Die Prüfungen
// unter 2) bleiben trotzdem stehen: sie halten die Eigenschaft fest, damit ein
// späterer Umbau dieses Moduls sie nicht stillschweigend verliert.
//
// Läuft als:  npx tsx tests/space-roster-contact-al-id.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const seenEvents = [];
globalThis.dispatchEvent = (e) => { seenEvents.push(e); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const ME = "aa11bb22cc33";
const FREUND = "dd44ee55ff66";   // Kontakt OHNE Kennung — der gemeldete Fall
const BEKANNT = "99aa88bb77cc";  // Kontakt, dessen Kennung schon feststeht
const FREMD = "1122334455aa";    // Haus-Mitglied, das KEIN Kontakt ist

const { adoptRosterAlIdsIntoContacts, adoptStoredRosterAlIdsIntoContacts } =
  await import("../src/app/lib/space-roster-contact-al-id.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

/** Frischer Ausgangszustand: ich, zwei Kontakte, kein Haus. */
function seed() {
  store.clear();
  seenEvents.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: {} }));
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: FREUND, displayName: "Ben", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: BEKANNT, displayName: "Cara", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z", alId: "AL-CARA1" },
  ]));
}

const contactAlId = (deviceId) =>
  JSON.parse(localStorage.getItem("aregoland_contacts") ?? "[]")
    .find((c) => c.deviceId === deviceId)?.alId ?? null;

const contactCount = () => JSON.parse(localStorage.getItem("aregoland_contacts") ?? "[]").length;

console.log("── 1) Kontakt ohne Kennung: die Lücke wird gefüllt ──");
{
  // 2943 (E LOW 13): nur ERSTER Hand — der Eintrag kommt vom authentifizierten
  // Absender über sich selbst (authenticatedSender). Zweiter Hand füllt nichts.
  seed();
  ok("zweiter Hand (Heartbeat-Roster ohne Absender) füllt nichts",
    adoptRosterAlIdsIntoContacts([{ deviceId: FREUND, alId: "AL-BEN42" }]).length === 0 && contactAlId(FREUND) === null);
  ok("ein Absender kann keinem ANDEREN Mitglied eine Kennung anhängen",
    adoptRosterAlIdsIntoContacts([{ deviceId: FREUND, alId: "AL-BEN42" }], { authenticatedSender: FREMD }).length === 0
      && contactAlId(FREUND) === null);
  const changed = adoptRosterAlIdsIntoContacts([
    { deviceId: FREUND, alId: "AL-BEN42", alIdAt: "2026-08-01T00:00:00.000Z" },
  ], { authenticatedSender: FREUND });
  ok("die Roster-Kennung landet im Kontakt", contactAlId(FREUND) === "AL-BEN42");
  ok("und wird als Änderung gemeldet", changed.length === 1 && changed[0] === FREUND);
  // Ein offenes Kontakt-Detail liest den Kontakt nur beim Öffnen — ohne dieses
  // Ereignis zöge es erst beim nächsten Öffnen nach (gleiche Zeile wie in 1187f).
  ok("das offene Kontakt-Detail wird geweckt",
    seenEvents.some((e) => e.type === "aregoland-shared-profile-updated" && e.detail?.deviceId === FREUND));

  // Zweiter Lauf mit demselben Roster darf nicht erneut schreiben.
  seenEvents.length = 0;
  const again = adoptRosterAlIdsIntoContacts([{ deviceId: FREUND, alId: "AL-BEN42" }], { authenticatedSender: FREUND });
  ok("derselbe Roster nochmal → nichts zu tun", again.length === 0 && seenEvents.length === 0);
}

console.log("\n── 2) Ein Haus ist kein Verzeichnis ──");
{
  seed();
  const changed = [
    ...adoptRosterAlIdsIntoContacts([{ deviceId: FREMD, alId: "AL-XY7Q" }], { authenticatedSender: FREMD }),
    ...adoptRosterAlIdsIntoContacts([{ deviceId: ME, alId: "AL-Arego" }], { authenticatedSender: ME }),
  ];
  ok("ein Mitglied, das kein Kontakt ist, wird nicht gemerkt", changed.length === 0);
  ok("und es entsteht kein neuer Kontakt", contactCount() === 2);
  ok("auch der eigene Roster-Eintrag legt nichts an", contactAlId(ME) === null);
}

console.log("\n── 3) Bekannte Kennung wird NIE abgelöst (Entscheidung 1) ──");
{
  seed();
  // Die Roster-Kennung ist ZWEITER Hand: der Gründer trägt die Einträge aller
  // Mitglieder weiter, unsigniert (6.88 „Anzeige, kein Recht"). Was im Kontakt
  // steht, kam erster Hand von der Person selbst. Ohne diesen Riegel könnte der
  // Gründer eines gemeinsamen Hauses einem Kontakt app-weit eine fremde Kennung
  // anhängen — die Verwechslung von Menschen, gegen die 1187f den Absender-
  // Riegel gebaut hat.
  const changed = adoptRosterAlIdsIntoContacts([{ deviceId: BEKANNT, alId: "AL-FALSCH" }], { authenticatedSender: BEKANNT });
  ok("abweichende Roster-Kennung prallt ab", contactAlId(BEKANNT) === "AL-CARA1");
  ok("und wird nicht als Änderung gemeldet", changed.length === 0);

  // Steht derselbe Mensch in zwei Häusern verschieden drin, gewinnt der erste
  // Treffer — die zweite trifft auf „schon bekannt" und prallt an derselben Regel ab.
  seed();
  adoptRosterAlIdsIntoContacts([
    { deviceId: FREUND, alId: "AL-BEN42" },
    { deviceId: FREUND, alId: "AL-ANDERS" },
  ], { authenticatedSender: FREUND });
  ok("zwei Häuser, zwei Kennungen → der erste Treffer bleibt stehen", contactAlId(FREUND) === "AL-BEN42");
}

console.log("\n── 4) Form gedeckelt (der Wert kommt von außen) ──");
{
  const take = (alId) => { seed(); adoptRosterAlIdsIntoContacts([{ deviceId: FREUND, alId }], { authenticatedSender: FREUND }); return contactAlId(FREUND); };
  ok("gültige Kennung wird genommen", take("AL-BEN42") === "AL-BEN42");
  ok("mit Leerraum drumherum wird getrimmt", take("  AL-BEN42  ") === "AL-BEN42");
  ok("Freitext ist keine Kennung", take("Onkel Ben") === null);
  // 1431g: Was wir von Hand vergeben, trägt jede Vorsilbe oder keine — die
  // Form allein kann eine Geräte-Kennung darum nicht mehr von einer AL-ID
  // unterscheiden (wie in profile-share-al-id.smoke.mjs). Die Form deckelt nur.
  ok("Kennung ohne AL- davor wird genommen (1431g)", take("Arego") === "Arego");
  ok("über 37 Zeichen → verworfen", take("A".repeat(38)) === null);
  ok("überlange Zeichenkette wird abgewiesen", take("AL-" + "X".repeat(40)) === null);
  ok("fehlendes Feld ist kein Fehler", take(undefined) === null);
}

console.log("\n── 5) Der Bestand auf dem Gerät (S15, Entscheidung 2) ──");
{
  seed();
  // Genau der Zustand vor dieser Änderung: die Häuser liegen samt Kennungen im
  // Speicher, der Kontakt hat trotzdem keine. Erst auf den nächsten Roster zu
  // warten hieße Gründer-Heartbeat abwarten (6 h aufwärts) — die Wartezeit, die
  // hier weg soll.
  localStorage.setItem("aregoland_spaces", JSON.stringify([
    { id: "s1", name: "Haus A", members: [
      { deviceId: ME, alId: "AL-Arego" },
      { deviceId: FREUND, alId: "AL-BEN42", alIdAt: "2026-08-01T00:00:00.000Z" },
    ] },
    { id: "s2", name: "Haus B", members: [
      { deviceId: FREMD, alId: "AL-XY7Q" },
      { deviceId: BEKANNT, alId: "AL-FALSCH" },
    ] },
  ]));

  // 2943 (E LOW 13): der gespeicherte Roster ist zweiter Hand — er trägt seit
  // 2943 nichts mehr nach. Die Kennung kommt über das geteilte Profil (1187f)
  // oder einen Roster-Eintrag des Kontakts über sich selbst.
  const changed = adoptStoredRosterAlIdsIntoContacts();
  ok("die Kennung aus dem gespeicherten Haus wird NICHT nachgetragen (zweiter Hand)", contactAlId(FREUND) === null);
  ok("keine Änderung", changed.length === 0);
  ok("die bekannte Kennung bleibt auch hier stehen", contactAlId(BEKANNT) === "AL-CARA1");
  ok("kein Kontakt aus dem fremden Mitglied", contactCount() === 2);

  // Läuft bei JEDEM Start — also muss der zweite Lauf ein No-op sein, sonst
  // schriebe die App bei jedem Start am Kontakt-Speicher herum.
  seenEvents.length = 0;
  ok("zweiter Durchlauf schreibt nichts mehr", adoptStoredRosterAlIdsIntoContacts().length === 0 && seenEvents.length === 0);

  // Kaputter/leerer Speicher darf den Start nicht kosten.
  localStorage.setItem("aregoland_spaces", "{kaputt");
  ok("unlesbarer Haus-Speicher wirft nicht", adoptStoredRosterAlIdsIntoContacts().length === 0);
  localStorage.removeItem("aregoland_spaces");
  ok("gar kein Haus wirft nicht", adoptStoredRosterAlIdsIntoContacts().length === 0);
}

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
