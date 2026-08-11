// Korrektheits-Regression Aufgabe 992c — unser eigener .ics-Leser.
//
// Worum es geht: Seit 992c zerlegen wir Kalender-Dateien selbst (ics-parse.ts)
// statt mit der Fremd-Bibliothek `ical.js`. Eine .ics-Datei kommt von AUSSEN —
// aus Google, Outlook, Apple oder von irgendeinem Server. Das ist ungeprüfte
// Eingabe, und dieser Lauf prüft beide Seiten davon:
//
//   • Wird richtig gelesen, was drinsteht? Die Dateien unten sind in genau den
//     Formen geschrieben, die die großen Kalender wirklich ausgeben —
//     umgebrochene Zeilen, maskierte Zeichen, Zeitzonen-Blöcke, Wecker im
//     Termin, Ganztags-Termine, Dauer statt Ende.
//   • Bleibt der Leser an kaputten Dateien heil? Er darf an keiner Zeile
//     hängenbleiben und die App nicht lahmlegen — eine kaputte Zeile wird
//     übersprungen, nicht zum Absturz.
//
// Geprüft:
//   1. Google-Export: ein Termin mit allen Feldern.
//   2. Zusammensetzen umgebrochener Zeilen (sonst zerfällt jeder lange Text).
//   3. Maskierte Zeichen (\n, \, \; \\).
//   4. Ganztags-Termine (VALUE=DATE), auch mehrtägige.
//   5. DURATION statt DTEND — auch wenn sie VOR dem Beginn steht.
//   6. Der Wecker im Termin überschreibt die Beschreibung des Termins NICHT.
//   7. Wiederhol-Regel und Ausnahmen (mehrere Zeilen + kommagetrennt).
//   8. Zeitzonen werden bewusst ignoriert (Wand-Uhr-Werte, wie vorher).
//   9. Kaputte Eingaben: keine Ausnahme, kein Hängenbleiben, kein Unsinn.
//  10. Kein Kalender → sauberer Fehler (der Aufrufer zeigt seinen Hinweis).
//  11. Große Datei bleibt schnell (kein Zurückspringen im Suchmuster).
//
// Lauf: npx tsx tests/ics-parse.smoke.mjs

import { parseIcsEvents, parseIcsTime, parseIcsDuration } from "../src/app/lib/ics-parse.ts";
import { parseIcs } from "../src/app/lib/ics-import.ts";

/** Echte .ics-Dateien haben CRLF-Zeilenenden — genau so testen. */
const ics = (body) => body.trim().split("\n").map((l) => l.replace(/\s+$/, "")).join("\r\n") + "\r\n";

function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
}
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`FAIL ${label}:\n  erwartet: ${e}\n  bekommen: ${a}`);
}

let failed = false;
try {
  // ── 1) Google-Export ──────────────────────────────────────────────────────
  {
    const [ev] = parseIcsEvents(ics(`
BEGIN:VCALENDAR
PRODID:-//Google Inc//Google Calendar 70.9054//EN
VERSION:2.0
BEGIN:VEVENT
DTSTART;TZID=Europe/Berlin:20260812T140000
DTEND;TZID=Europe/Berlin:20260812T150000
DTSTAMP:20260811T090000Z
UID:abc123@google.com
DESCRIPTION:Elternabend in der Aula
LOCATION:Schule\\, Aula
SEQUENCE:0
STATUS:CONFIRMED
SUMMARY:Elternabend
END:VEVENT
END:VCALENDAR`));
    assertEq(ev.uid, "abc123@google.com", "1 UID");
    assertEq(ev.summary, "Elternabend", "1 Titel");
    assertEq(ev.location, "Schule, Aula", "1 Ort (Komma war maskiert)");
    assertEq(ev.description, "Elternabend in der Aula", "1 Beschreibung");
    assertEq(ev.start, { year: 2026, month: 8, day: 12, hour: 14, minute: 0, second: 0, isDate: false }, "1 Beginn");
    assertEq(ev.end?.hour, 15, "1 Ende");
    console.log("  ok: 1 Google-Export wird vollständig gelesen");
  }

  // ── 2) Umgebrochene Zeilen ────────────────────────────────────────────────
  // Jedes Kalender-Programm bricht Zeilen über 75 Zeichen um. Ohne das
  // Zusammensetzen zerfiele jeder längere Titel in Bruchstücke.
  {
    const [ev] = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:folded
DTSTART:20260820T093000
SUMMARY:Ein sehr langer Titel der ueber mehrere Zeilen umgebrochen wu
 rde weil er die Grenze reisst
END:VEVENT
END:VCALENDAR`));
    assertEq(
      ev.summary,
      "Ein sehr langer Titel der ueber mehrere Zeilen umgebrochen wurde weil er die Grenze reisst",
      "2 Umgebrochener Titel wieder zusammengesetzt",
    );
    console.log("  ok: 2 Umgebrochene Zeilen werden zusammengesetzt");
  }

  // ── 3) Maskierte Zeichen ──────────────────────────────────────────────────
  {
    const [ev] = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:esc
DTSTART:20260820T093000
DESCRIPTION:Zeile eins\\nZeile zwei\\; mit Semikolon\\, und Komma\\\\ Ende
END:VEVENT
END:VCALENDAR`));
    assertEq(ev.description, "Zeile eins\nZeile zwei; mit Semikolon, und Komma\\ Ende", "3 Maskierungen aufgelöst");
    console.log("  ok: 3 Maskierte Zeichen werden aufgelöst");
  }

  // ── 4) Ganztags-Termine ───────────────────────────────────────────────────
  {
    const evs = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:allday-1
DTSTART;VALUE=DATE:20260814
DTEND;VALUE=DATE:20260815
SUMMARY:Ferientag
END:VEVENT
BEGIN:VEVENT
UID:allday-multi
DTSTART;VALUE=DATE:20260901
DTEND;VALUE=DATE:20260905
SUMMARY:Klassenfahrt
END:VEVENT
END:VCALENDAR`));
    assertEq(evs.length, 2, "4 zwei Termine");
    assert(evs[0].start?.isDate === true, "4 als reines Datum erkannt");
    assert(evs[0].start?.hour === 0, "4 keine Uhrzeit");
    // Zuordnung: Ganztags wird zu "allday", auch mehrtägig.
    const mapped = parseIcs(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:allday-1
DTSTART;VALUE=DATE:20260814
DTEND;VALUE=DATE:20260815
SUMMARY:Ferientag
END:VEVENT
END:VCALENDAR`));
    assertEq(mapped[0].duration, "allday", "4 Ganztags-Zuordnung");
    assertEq(mapped[0].date, "2026-08-14", "4 Ganztags-Datum");
    console.log("  ok: 4 Ganztags-Termine (auch mehrtägig)");
  }

  // ── 5) DURATION statt DTEND ───────────────────────────────────────────────
  // Die Reihenfolge der Zeilen ist im Standard NICHT festgelegt: DURATION darf
  // vor DTSTART stehen. Wer sie sofort verrechnet, bekommt dort nichts heraus.
  {
    const evs = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:dur-1
DTSTART:20260822T080000
DURATION:PT30M
SUMMARY:Kurztermin
END:VEVENT
BEGIN:VEVENT
UID:dur-2
DURATION:PT2H
DTSTART:20260822T100000
SUMMARY:Dauer steht vor Beginn
END:VEVENT
BEGIN:VEVENT
UID:dur-3
DTSTART:20260822T233000
DURATION:PT1H
SUMMARY:Ueber Mitternacht
END:VEVENT
END:VCALENDAR`));
    assertEq(evs[0].end?.hour, 8, "5 PT30M: Stunde");
    assertEq(evs[0].end?.minute, 30, "5 PT30M: Minute");
    assertEq(evs[1].end?.hour, 12, "5 DURATION vor DTSTART");
    assertEq(evs[2].end?.day, 23, "5 über Mitternacht: Tag springt");
    assertEq(evs[2].end?.hour, 0, "5 über Mitternacht: Stunde");
    assertEq(parseIcsDuration("P1W"), 604800, "5 eine Woche");
    assertEq(parseIcsDuration("P2DT3H"), 2 * 86400 + 3 * 3600, "5 Tage plus Stunden");
    assertEq(parseIcsDuration("Quatsch"), null, "5 Unsinn ergibt null");
    console.log("  ok: 5 DURATION statt DTEND (auch vor DTSTART, auch über Mitternacht)");
  }

  // ── 6) Wecker im Termin ───────────────────────────────────────────────────
  // Ein VALARM steht INNERHALB des VEVENT und hat selbst eine DESCRIPTION. Wer
  // die Verschachtelung nicht mitzählt, zeigt dem Nutzer den Wecker-Text als
  // Termin-Notiz.
  {
    const [ev] = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:alarm
DTSTART:20260825T110000
DTEND:20260825T120000
SUMMARY:Zahnarzt
DESCRIPTION:Richtige Beschreibung
BEGIN:VALARM
TRIGGER:-PT15M
ACTION:DISPLAY
DESCRIPTION:Erinnerung des Weckers
SUMMARY:Wecker-Titel
END:VALARM
END:VEVENT
END:VCALENDAR`));
    assertEq(ev.description, "Richtige Beschreibung", "6 Wecker-Beschreibung darf nicht gewinnen");
    assertEq(ev.summary, "Zahnarzt", "6 Wecker-Titel darf nicht gewinnen");
    console.log("  ok: 6 Der Wecker im Termin überschreibt nichts");
  }

  // ── 7) Wiederholung und Ausnahmen ─────────────────────────────────────────
  {
    const [ev] = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:weekly
DTSTART;TZID=Europe/Berlin:20260901T160000
DTEND;TZID=Europe/Berlin:20260901T173000
RRULE:FREQ=WEEKLY;BYDAY=TU;INTERVAL=1;COUNT=20
EXDATE;TZID=Europe/Berlin:20261006T160000
EXDATE;TZID=Europe/Berlin:20261013T160000,20261020T160000
SUMMARY:Fussballtraining
END:VEVENT
END:VCALENDAR`));
    assertEq(ev.rrule, "FREQ=WEEKLY;BYDAY=TU;INTERVAL=1;COUNT=20", "7 Regel bleibt unverändert");
    assertEq(ev.exdates.length, 3, "7 drei Ausnahmen (zwei Zeilen, eine mit Komma-Liste)");
    const mapped = parseIcs(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:weekly
DTSTART:20260901T160000
DTEND:20260901T173000
RRULE:FREQ=WEEKLY;BYDAY=TU
EXDATE:20261006T160000,20261013T160000
SUMMARY:Fussballtraining
END:VEVENT
END:VCALENDAR`));
    assertEq(mapped[0].exdates, ["2026-10-06", "2026-10-13"], "7 Ausnahmen als Datum, sortiert");
    assertEq(mapped[0].duration, "custom", "7 90 Minuten sind keine feste Stufe");
    assertEq(mapped[0].customDurationMinutes, 90, "7 Dauer in Minuten");
    console.log("  ok: 7 Wiederhol-Regel und Ausnahmen");
  }

  // ── 8) Zeitzonen bleiben unbeachtet ───────────────────────────────────────
  // Bewusste Festlegung (unverändert seit der ersten Fassung): die Uhrzeit wird
  // genommen, wie sie dasteht. Ein `Z` (UTC) ändert daran nichts.
  {
    const [ev] = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VTIMEZONE
TZID:W. Europe Standard Time
BEGIN:STANDARD
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:tz
DTSTART:20260830T120000Z
DTEND:20260830T130000Z
SUMMARY:UTC-Termin
END:VEVENT
END:VCALENDAR`));
    assertEq(ev.start?.hour, 12, "8 Uhrzeit wie geschrieben (kein Umrechnen)");
    assertEq(ev.summary, "UTC-Termin", "8 der Zeitzonen-Block liefert keinen Termin");
    assertEq(parseIcsTime("20260830T120000Z")?.hour, 12, "8 Z wird ignoriert");
    console.log("  ok: 8 Zeitzonen werden bewusst ignoriert, VTIMEZONE liefert keinen Termin");
  }

  // ── 9) Kaputte Eingaben ───────────────────────────────────────────────────
  // Der Kern der Sache: fremde Datei = ungeprüfte Eingabe. Kaputte Zeilen
  // werden übersprungen, der Rest wird trotzdem gelesen.
  {
    const evs = parseIcsEvents(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:heil
DTSTART:20260901T100000
SUMMARY:Heiler Termin
ZEILE OHNE DOPPELPUNKT
:leerer Name
DTSTART:nicht-datum
DTEND:20261301T990000
SUMMARY;KAPUTT="unbeendet:Trotzdem lesbar
END:VEVENT
BEGIN:VEVENT
UID:ohne-beginn
SUMMARY:Ohne DTSTART
END:VEVENT
BEGIN:VEVENT
UID:nach-muell
DTSTART:20260902T100000
SUMMARY:Zweiter heiler Termin
END:VEVENT
END:VCALENDAR`));
    assertEq(evs.length, 3, "9 alle drei Blöcke kamen an");
    assertEq(evs[0].uid, "heil", "9 erster Termin überlebt die kaputten Zeilen");
    assertEq(evs[0].start?.day, 1, "9 gültiges DTSTART bleibt stehen");
    assert(evs[0].end === undefined, "9 unmögliches Datum (Monat 13) wird verworfen");
    assert(evs[1].start === undefined, "9 Termin ohne Beginn hat keinen");
    assertEq(evs[2].summary, "Zweiter heiler Termin", "9 nach dem Müll geht es weiter");

    // Der Aufrufer (ics-import) lässt Termine ohne Beginn weg.
    const mapped = parseIcs(ics(`
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:ohne-beginn
SUMMARY:Ohne DTSTART
END:VEVENT
BEGIN:VEVENT
UID:mit
DTSTART:20260902T100000
SUMMARY:Mit
END:VEVENT
END:VCALENDAR`));
    assertEq(mapped.length, 1, "9 Termin ohne Beginn wird nicht übernommen");

    // Nie hängenbleiben, egal was kommt.
    const gemein = [
      "", "\r\n\r\n", "BEGIN:VCALENDAR\r\n", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n",
      "BEGIN:VCALENDAR\r\nEND:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
      "BEGIN:VCALENDAR\r\n" + "BEGIN:VEVENT\r\n".repeat(500) + "END:VCALENDAR\r\n",
      "BEGIN:VCALENDAR\r\nDTSTART:" + "9".repeat(5000) + "\r\nEND:VCALENDAR\r\n",
      "BEGIN:VCALENDAR\r\nSUMMARY:" + "\\".repeat(5000) + "\r\nEND:VCALENDAR\r\n",
      "BEGIN:VEVENT\r\nDTSTART:20260901T100000\r\nEND:VEVENT\r\n", // ohne VCALENDAR
    ];
    for (const text of gemein) {
      try {
        const r = parseIcsEvents(text);
        assert(Array.isArray(r), `9 kein Feld zurück für ${JSON.stringify(text.slice(0, 30))}`);
      } catch (e) {
        // Nur der „kein Kalender"-Fehler ist erlaubt.
        assert(/Keine iCalendar-Datei/.test(e.message), `9 unerwartete Ausnahme: ${e.message}`);
      }
    }
    console.log("  ok: 9 Kaputte und bösartige Eingaben werden überstanden");
  }

  // ── 10) Kein Kalender → sauberer Fehler ───────────────────────────────────
  {
    for (const text of ["Hallo Welt", "{\"json\": true}", "%PDF-1.4 binaerkram", "<html></html>"]) {
      let threw = false;
      try { parseIcsEvents(text); } catch { threw = true; }
      assert(threw, `10 „${text.slice(0, 20)}" hätte einen Fehler geben müssen`);
    }
    console.log("  ok: 10 Nicht-Kalender-Text ergibt einen sauberen Fehler");
  }

  // ── 11) Große Datei bleibt schnell ────────────────────────────────────────
  // Ein Jahres-Export hat leicht ein paar tausend Termine. Bleibt das im
  // Millisekunden-Bereich, kann keine Datei den Reiter einfrieren.
  {
    const block = `BEGIN:VEVENT
UID:mass-%i%@aregoland
DTSTART:20260901T100000
DTEND:20260901T110000
SUMMARY:Termin %i% mit einer laenglichen Beschreibung die umgebrochen wu
 rde damit auch das Zusammensetzen mitgemessen wird
DESCRIPTION:Zeile eins\\nZeile zwei\\, mit Komma
LOCATION:Irgendwo
END:VEVENT`;
    let body = "BEGIN:VCALENDAR\n";
    for (let i = 0; i < 3000; i++) body += block.replaceAll("%i%", String(i)) + "\n";
    body += "END:VCALENDAR";
    const text = ics(body);
    const t0 = performance.now();
    const evs = parseIcsEvents(text);
    const ms = performance.now() - t0;
    assertEq(evs.length, 3000, "11 alle Termine gelesen");
    assert(ms < 2000, `11 ${Math.round(ms)} ms für ${Math.round(text.length / 1024)} KB — zu langsam`);
    console.log(`  ok: 11 ${evs.length} Termine (${Math.round(text.length / 1024)} KB) in ${Math.round(ms)} ms`);
  }

  console.log("\nALL PASS");
} catch (e) {
  failed = true;
  console.error("\n" + (e?.message || e));
} finally {
  process.exit(failed ? 1 : 0);
}
