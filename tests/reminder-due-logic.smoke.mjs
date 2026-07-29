// Fällig-Logik der nativen Erinnerung (RemindersStore.due/nextPending,
// ReminderAlarms.fireDue, AregolandFcmService.showDueReminders) — als
// lauffähiges Modell.
//
// WARUM ALS MODELL: Der Original-Code ist Kotlin und lebt in der Android-Hülle;
// er lässt sich hier ohne Android-SDK weder bauen noch starten, und ein Fehler
// darin fiele erst am fertigen Handy auf. Die Logik ist aber knifflig genug, um
// zwei echte Fehler beherbergt zu haben (verfrühtes Feuern; Verlust des echten
// Zeitpunkts). Darum ist sie hier 1:1 nachgebaut und gegen die Fälle
// abgesichert, die sonst niemand sieht.
//
// ZWEI WEGE, die sich in einem Punkt unterscheiden:
//   • EIGENER WECKER (der Normalweg, ohne Netz): Android klingelt nach DERSELBEN
//     Uhr, mit der wir vergleichen — es gibt keinen Versatz, also KEINE
//     Vorlauf-Toleranz.
//   • WECKSIGNAL vom Server (Rückfall): dessen Uhr ist eine andere, darum die
//     Toleranz.
//
// WICHTIG: Ändert sich RemindersStore.kt / ReminderAlarms.kt /
// AregolandFcmService.kt, muss dieses Modell mitziehen — es ist ein Spiegel,
// kein Beweis für den echten Code.
//
// Läuft als:  node tests/reminder-due-logic.smoke.mjs

const SLACK_AHEAD_MS = 2 * 60_000;

/** Was eine Meldung ohne Termin-Namen anzeigt (WakeupNotifier, R.string). */
const GENERIC = "Erinnerung (ohne Namen)";

/** Spiegel von RemindersStore.due(ctx, now, allowSlack). */
function due(entries, firedUntil, now, allowSlack = true) {
  const pending = entries
    .filter((e) => e.fireAt > 0)
    .filter((e) => e.fireAt > firedUntil)
    .filter((e) => e.fireAt <= now + SLACK_AHEAD_MS)
    // Ein Eintrag OHNE Titel ist gültig: Der Nutzer hat „Termin-Namen zeigen"
    // aus, der Plan kommt dann absichtlich ohne Namen — die Erinnerung soll
    // trotzdem klingeln. Ohne Kennung geht dagegen nichts (kaputter Eintrag).
    .filter((e) => e.id)
    .sort((a, b) => a.fireAt - b.fireAt);
  const ready = pending.filter((e) => e.fireAt <= now);
  if (ready.length > 0) return ready;
  if (!allowSlack) return [];
  // Nichts exakt fällig → der nächste Kandidat in der Toleranz (oder nichts).
  return pending.slice(0, 1);
}

/** Spiegel von RemindersStore.nextPending — der Zeitpunkt des nächsten Weckers. */
function nextPending(entries, firedUntil) {
  const open = entries
    .filter((e) => e.fireAt > 0 && e.id && e.fireAt > firedUntil)
    .map((e) => e.fireAt);
  return open.length === 0 ? null : Math.min(...open);
}

/** Was der Nutzer sieht: Titel, sonst die generische Meldung. */
function labels(list) {
  return list.map((e) => (e.title ? e.title : GENERIC));
}

/**
 * Spiegel von AregolandFcmService.showDueReminders (Wecksignal-Weg). Gibt
 * zurück, was der Nutzer sieht und wie firedUntil danach steht.
 */
function wakeup(entries, firedUntil, now) {
  const list = due(entries, firedUntil, now);
  if (list.length === 0) {
    // Nichts zuzuordnen → die generische „Erinnerung" von WakeupNotifier.show.
    return { shown: ["Erinnerung (generisch)"], firedUntil };
  }
  // Alles Gezeigte abhaken, bis zum spätesten davon.
  return { shown: labels(list), firedUntil: list[list.length - 1].fireAt };
}

/**
 * Spiegel von ReminderAlarms.fireDue (eigener Wecker). Ohne Toleranz, und ohne
 * generische Ersatz-Meldung: Klingelt der eigene Wecker, ist etwas fällig —
 * findet sich nichts, wird auch nichts gezeigt. Gibt zusätzlich zurück, auf
 * wann der NÄCHSTE Wecker gestellt wird (die Kette).
 */
function alarm(entries, firedUntil, now) {
  const list = due(entries, firedUntil, now, false);
  const after = list.length === 0 ? firedUntil : list[list.length - 1].fireAt;
  return { shown: labels(list), firedUntil: after, nextAlarm: nextPending(entries, after) };
}

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

const T10_00 = Date.UTC(2026, 6, 14, 10, 0, 0);
const T10_01 = T10_00 + 60_000;
const A = { id: "ev-a", title: "Zahnarzt", body: "10:00 Uhr", fireAt: T10_00 };
const B = { id: "ev-b", title: "Oma anrufen", body: "10:01 Uhr", fireAt: T10_01 };

// ── 1. Der Normalfall: eine Erinnerung wird fällig ──────────────────────────
console.log("\n— Eine Erinnerung —");
{
  const r = wakeup([A], 0, T10_00 + 5_000);
  eq(r.shown, ["Zahnarzt"], "Die Erinnerung nennt den Termin");
  eq(r.firedUntil, T10_00, "Sie ist danach abgehakt");
  // Ein späteres, fremdes Wecksignal darf sie nicht erneut hochholen.
  eq(wakeup([A], r.firedUntil, T10_00 + 600_000).shown, ["Erinnerung (generisch)"], "Kein zweites Mal");
}

// ── 2. Zwei dicht aufeinander — der Fehler, der hier gefunden wurde ─────────
// Ohne Trennung von „nachschlagen" und „posten" käme B beim 10:00-Signal mit
// (zu früh) und beim echten 10:01-Signal stünde nur noch „Erinnerung".
console.log("\n— Zwei Erinnerungen, eine Minute auseinander —");
{
  let firedUntil = 0;
  const first = wakeup([A, B], firedUntil, T10_00 + 5_000);
  eq(first.shown, ["Zahnarzt"], "10:00 zeigt NUR den 10:00-Termin");
  ok(!first.shown.includes("Oma anrufen"), "Der 10:01-Termin wird NICHT vorgezogen");
  firedUntil = first.firedUntil;

  const second = wakeup([A, B], firedUntil, T10_01 + 5_000);
  eq(second.shown, ["Oma anrufen"], "10:01 nennt seinen Termin — nicht die nackte „Erinnerung“");
  eq(second.firedUntil, T10_01, "Danach ist auch der zweite abgehakt");
}

// ── 3. Mehrere gleichzeitig fällig ──────────────────────────────────────────
console.log("\n— Zwei zur selben Zeit —");
{
  const C = { id: "ev-c", title: "Geburtstag: Anna", body: "Ganztägig", fireAt: T10_00 };
  const r = wakeup([A, C], 0, T10_00 + 5_000);
  eq(r.shown, ["Zahnarzt", "Geburtstag: Anna"], "Beide werden genannt, keiner verschluckt");
}

// ── 4. Uhr-Versatz: der Server sagt fällig, unsere Uhr geht nach ────────────
// Ohne Toleranz fände das Gerät nichts und zeigte „Erinnerung" — genau der
// Fehler, den die Änderung behebt.
console.log("\n— Uhr-Versatz —");
{
  const now = T10_00 - 30_000; // Gerät denkt, es sei noch 09:59:30
  const r = wakeup([A], 0, now);
  eq(r.shown, ["Zahnarzt"], "Trotz nachgehender Uhr wird der Termin genannt");
  eq(r.firedUntil, T10_00, "Und ist danach abgehakt — auch über den Toleranz-Weg");
}

// ── 4b. Uhr-Versatz über mehrere Erinnerungen: keine Kaskade ────────────────
// Der gefährlichste Fall, und der Grund für 4a's Zusicherung: Der Server
// schickt pro Zeitpunkt GENAU EIN Wecksignal. Bliebe eine über die Toleranz
// gezeigte Erinnerung offen, wäre sie beim NÄCHSTEN Signal „fällig" und
// verdeckte die, die dann wirklich dran ist — ab da zeigte jeder Push
// dauerhaft den vorherigen Termin, und der echte verschwände ganz.
console.log("\n— Uhr-Versatz über mehrere Erinnerungen —");
{
  const T11 = T10_00 + 3600_000;
  const T12 = T10_00 + 2 * 3600_000;
  const b = { id: "ev-b2", title: "Oma anrufen", body: "11:00 Uhr", fireAt: T11 };
  const c = { id: "ev-c2", title: "Zug nach Köln", body: "12:00 Uhr", fireAt: T12 };
  const speicher = [A, b, c];
  const versatz = -30_000; // Gerät geht eine halbe Minute nach
  let firedUntil = 0;

  const r1 = wakeup(speicher, firedUntil, T10_00 + versatz);
  eq(r1.shown, ["Zahnarzt"], "Erstes Signal zeigt den 10:00-Termin");
  firedUntil = r1.firedUntil;

  const r2 = wakeup(speicher, firedUntil, T11 + versatz);
  eq(r2.shown, ["Oma anrufen"], "Zweites Signal zeigt den 11:00-Termin — nicht nochmal den alten");
  firedUntil = r2.firedUntil;

  const r3 = wakeup(speicher, firedUntil, T12 + versatz);
  eq(r3.shown, ["Zug nach Köln"], "Drittes Signal zeigt den 12:00-Termin — die Kette verrutscht nicht");
}

// ── 5. Die Toleranz darf nichts vorziehen ───────────────────────────────────
console.log("\n— Toleranz zieht nichts vor —");
{
  // Beide fällig-fähig, aber nur A ist wirklich dran → B bleibt unangetastet.
  const r = wakeup([A, B], 0, T10_00);
  eq(r.shown, ["Zahnarzt"], "Nur der wirklich fällige");
  ok(r.firedUntil === T10_00 && r.firedUntil < T10_01, "Der spätere behält seinen Zeitpunkt");
}

// ── 6. Nichts zuzuordnen → generisch, nie still ─────────────────────────────
console.log("\n— Nichts zuzuordnen —");
{
  eq(wakeup([], 0, T10_00).shown, ["Erinnerung (generisch)"], "Leerer Speicher → generische Meldung");
  // Vorschau-Stufe „none" spiegelt gar nichts → derselbe Fall.
  eq(wakeup([], 0, T10_00).shown, ["Erinnerung (generisch)"], "Vorschau aus → generische Meldung");
  const weitWeg = { id: "ev-z", title: "Nächste Woche", body: "", fireAt: T10_00 + 7 * 24 * 3600_000 };
  eq(wakeup([weitWeg], 0, T10_00).shown, ["Erinnerung (generisch)"], "Weit entfernter Termin wird nicht vorgezogen");
}

// ── 7. Der Voll-Ersatz-Spiegel darf nichts wiederbeleben ────────────────────
// Die WebView spiegelt Vergangenes mit 60 s Nachlauf nochmal mit — firedUntil
// muss das abfangen.
console.log("\n— Erneut gespiegelter, schon gefeuerter Eintrag —");
{
  const r = wakeup([A], T10_00, T10_00 + 30_000);
  eq(r.shown, ["Erinnerung (generisch)"], "Schon gefeuerte Erinnerung kommt nicht wieder hoch");
}

// ── 8. Kaputte Einträge werden übergangen ───────────────────────────────────
console.log("\n— Kaputte Einträge —");
{
  const ohneKennung = { id: "", title: "Kaputt", body: "", fireAt: T10_00 };
  const ohneZeit = { id: "ev-y", title: "Kaputt", body: "", fireAt: 0 };
  eq(wakeup([ohneKennung, ohneZeit], 0, T10_00).shown, ["Erinnerung (generisch)"], "Unbrauchbare Einträge → generisch statt Murks");
  eq(wakeup([ohneKennung, A], 0, T10_00).shown, ["Zahnarzt"], "Ein kaputter Eintrag verdeckt den guten nicht");
}

// ── 9. „Termin-Namen zeigen" ist AUS — es klingelt trotzdem ─────────────────
// Der Schalter regelt nur, was LESBAR ist. Früher spiegelte die WebView dann
// gar nichts, und die Hülle schlug nichts nach — das ging, solange der Server
// weckte. Jetzt hängt der WECKER am Eintrag: keine Zeile, keine Erinnerung.
console.log("\n— Ohne Termin-Namen —");
{
  const ohneNamen = { id: "ev-x", title: "", body: "", fireAt: T10_00 };
  const r = alarm([ohneNamen], 0, T10_00);
  eq(r.shown, [GENERIC], "Ohne Namen wird generisch gemeldet — aber sie wird gemeldet");
  eq(r.firedUntil, T10_00, "Und ist danach abgehakt");
}

// ── 10. Der eigene Wecker: keine Toleranz, und die Kette läuft weiter ───────
console.log("\n— Eigener Wecker —");
{
  // Der Wecker klingelt zur echten Zeit → nur der 10:00-Termin, und der
  // nächste Wecker steht auf 10:01. Die Toleranz des Wecksignal-Wegs würde hier
  // den 10:01-Termin vorziehen und ihn damit zu seiner echten Zeit verschlucken.
  const r1 = alarm([A, B], 0, T10_00);
  eq(r1.shown, ["Zahnarzt"], "10:00-Wecker zeigt nur den 10:00-Termin");
  eq(r1.nextAlarm, T10_01, "Nächster Wecker steht auf dem 10:01-Termin");

  const r2 = alarm([A, B], r1.firedUntil, T10_01);
  eq(r2.shown, ["Oma anrufen"], "10:01-Wecker zeigt seinen Termin");
  eq(r2.nextAlarm, null, "Danach steht kein Wecker mehr aus");
}
{
  // Gerät war aus: der Zeitpunkt liegt in der Vergangenheit. Der nächste Wecker
  // muss ihn trotzdem noch als Kandidaten sehen, sonst fiele er still aus.
  eq(nextPending([A], 0), T10_00, "Verpasste Erinnerung bleibt Kandidat (Nachholen nach Neustart)");
  eq(nextPending([A], T10_00), null, "Abgehaktes kommt nicht zurück");
}
{
  // Ein Wecker, der ohne fälligen Eintrag klingelt (Plan hat sich zwischen
  // Stellen und Klingeln geändert), zeigt NICHTS — statt einen späteren Termin
  // vorzuziehen und ihn dabei zu verbrauchen.
  const r = alarm([B], 0, T10_00);
  eq(r.shown, [], "Nichts fällig → nichts gezeigt");
  eq(r.firedUntil, 0, "Nichts abgehakt");
  eq(r.nextAlarm, T10_01, "Der Wecker wird auf den echten Zeitpunkt nachgestellt");
}

// ── Ergebnis ────────────────────────────────────────────────────────────────
console.log("");
if (failed === 0) {
  console.log("— Alle Erinnerungs-Fällig-Tests OK —");
} else {
  console.error(`— ${failed} Test(s) fehlgeschlagen —`);
  process.exit(1);
}
