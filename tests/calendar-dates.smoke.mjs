// Aufgabe 324 — Unit-Tests für die Kalender-Datumslogik.
//
// Sichert die drei Bereiche ab, die im 309-Cluster erst der Audit fand:
//   • Monatsraster-Aufbau (getMonthGrid)            — leeres/ungültiges Datum (309a)
//   • Rolling-Dates inkl. DST-Grenzen (computeRollingDates*) — Wochentag-Filter (309b)
//   • Jahres-Picker-Grenzen (visibleYears*, scrollTop)        — 9999-Knopf-Picker (309c)
//   • RRULE-Expansion über Zeitumstellungs-Grenzen (expandRecurrence)
//   • Mehrtägige Termine: Spanne, Mitternachts-Überlauf, durchgehend (1062)
//
// DST is only measured for real under a zone with summer time. Without TZ the
// run restarts itself under Europe/Berlin (block before `activeTz`); an
// explicitly set other TZ is honoured, and then the DST block only reports that
// the boundary was not really crossed.
//
// Runs as:  npx tsx tests/calendar-dates.smoke.mjs

import {
  toDateStr,
  parseDate,
  pickerStart,
  weekdayMon,
  getMonthGrid,
  computeRollingDates,
  computeRollingDatesBefore,
  YEAR_PICKER_START,
  YEAR_PICKER_END,
  YEAR_PICKER_COLS,
  YEAR_PICKER_TOTAL_HEIGHT,
  yearPickerScrollTop,
  visibleYearRange,
  visibleYears,
  yearsForRows,
} from "../src/app/lib/calendar-grid.ts";
import { expandRecurrence } from "../src/app/lib/rrule.ts";
import {
  eventSegments,
  eventDatesInRange,
  occursOn,
  hasSpan,
  fromMinutes,
  MAX_SPAN_DAYS,
  expandEventDisplay,
  occurrenceSkipDays,
  withMovedSkipDays,
} from "../src/app/lib/event-span.ts";

let failed = 0;
function ok(cond, msg) {
  if (cond) {
    console.log(`✓ ${msg}`);
  } else {
    failed++;
    console.error(`✗ ${msg}`);
  }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

// The DST block only measures under a zone that has summer time, and the gate
// runs on a UTC machine — without this the run was green there while the DST
// half checked nothing (1322a). An explicitly set TZ is honoured, so a run under
// another zone can still be asked for by hand.
if (!process.env.TZ) {
  const { spawnSync } = await import("node:child_process");
  const again = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, TZ: "Europe/Berlin" },
  });
  process.exit(again.status ?? 1);
}

const activeTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
console.log(`Aktive Zeitzone: ${activeTz}`);

// ── 1. Monatsraster (getMonthGrid) ──────────────────────────────────────────
console.log("\n── Monatsraster ──");

function checkGridShape(year, month, expectedDays, label) {
  const grid = getMonthGrid(year, month);
  // Jede Zeile genau 7 Zellen.
  ok(grid.every((row) => row.length === 7), `${label}: jede Zeile hat 7 Zellen`);
  const flat = grid.flat();
  // Gesamtzahl ist Vielfaches von 7 (volle Wochen).
  ok(flat.length % 7 === 0, `${label}: Zellzahl ist Vielfaches von 7`);
  const days = flat.filter((c) => c !== null);
  eq(days.length, expectedDays, `${label}: ${expectedDays} Tag-Zellen`);
  // Tagesnummern lückenlos 1..n in Reihenfolge.
  const nums = days.map((d) => d.getDate());
  eq(nums, Array.from({ length: expectedDays }, (_, i) => i + 1), `${label}: Tage 1..${expectedDays} lückenlos`);
  // Erste Spalte ist Montag: erste Tag-Zelle steht an Spalte = ihr weekdayMon.
  const firstCellIdx = flat.findIndex((c) => c !== null);
  eq(firstCellIdx, weekdayMon(days[0]), `${label}: führende Leerzellen = Wochentag des 1.`);
  // Keine Leerzelle zwischen zwei Tagen (nulls nur am Rand).
  const firstDay = flat.findIndex((c) => c !== null);
  const lastDay = flat.length - 1 - [...flat].reverse().findIndex((c) => c !== null);
  ok(flat.slice(firstDay, lastDay + 1).every((c) => c !== null), `${label}: keine Lücke mitten im Monat`);
}

// Feb 2026: 28 Tage, 1. ist Sonntag (weekdayMon 6) → 6 führende Leerzellen.
checkGridShape(2026, 1, 28, "Feb 2026");
const feb2026 = getMonthGrid(2026, 1);
eq(feb2026[0].slice(0, 6).every((c) => c === null), true, "Feb 2026: 6 führende Leerzellen (1. = So)");

// Schaltjahr Feb 2024: 29 Tage.
checkGridShape(2024, 1, 29, "Feb 2024 (Schaltjahr)");

// März 2026 (enthält Sommerzeit-Beginn am 29.): 31 Tage, lückenlos.
checkGridShape(2026, 2, 31, "März 2026 (DST-Monat)");

// Monat, der auf Montag beginnt → keine führenden Leerzellen. Juni 2026 beginnt Mo.
const jun2026 = getMonthGrid(2026, 5);
eq(weekdayMon(jun2026[0][0]), 0, "Juni 2026: erste Zelle ist Montag (keine Leerzelle vorne)");
ok(jun2026[0][0] !== null, "Juni 2026: erste Zelle nicht null");

// 309a-Wurzel: leeres/ungültiges Datum ergibt Invalid Date — darum validiert das
// Formular vor dem Speichern (canSave). Hier festgehalten, damit die Annahme hält.
console.log("\n── Ungültiges Datum (309a-Wurzel) ──");
ok(Number.isNaN(parseDate("").getTime()), "parseDate('') ist Invalid Date");
ok(Number.isNaN(parseDate("2026-13-40").getTime()) === false, "parseDate roll-over bleibt eine Zahl (kein Crash)");
eq(toDateStr(parseDate("2026-03-29")), "2026-03-29", "parseDate→toDateStr Roundtrip");
eq(toDateStr(parseDate("2024-02-29")), "2024-02-29", "Roundtrip Schalttag");

// ── 2. Rolling-Dates + DST ──────────────────────────────────────────────────
console.log("\n── Rolling-Dates ──");

// 309b: Einzeltag-Modus (count<=1) neutralisiert den Wochentag-Filter.
// Anker = Sonntag 2026-03-01 (weekdayMon 6), Filter nur Mo (=[0]).
const sun = parseDate("2026-03-01");
eq(weekdayMon(sun), 6, "2026-03-01 ist Sonntag");
eq(computeRollingDates(sun, 1, [0]).map(toDateStr), ["2026-03-01"], "Einzeltag-Modus zeigt Anker trotz abgewähltem Wochentag (309b)");
eq(computeRollingDatesBefore(sun, 1, [0]).map(toDateStr), ["2026-02-28"], "Einzeltag-Modus zurück = echter Vortag (309b)");

// Mehrtag-Modus filtert nach Wochentagen: Mo–Fr (0..4) ab Fr 2026-03-06.
const fri = parseDate("2026-03-06");
eq(weekdayMon(fri), 4, "2026-03-06 ist Freitag");
eq(
  computeRollingDates(fri, 3, [0, 1, 2, 3, 4]).map(toDateStr),
  ["2026-03-06", "2026-03-09", "2026-03-10"],
  "Mo–Fr: Fr, dann Mo/Di (Wochenende übersprungen)",
);

// Leere Auswahl → leeres Ergebnis.
eq(computeRollingDates(sun, 5, []), [], "leere Wochentag-Auswahl → []");

// DST-Grenzen: rollende Tage müssen lückenlose Kalendertage liefern.
function checkConsecutive(dates, label) {
  const strs = dates.map(toDateStr);
  let consecutive = true;
  for (let i = 1; i < dates.length; i++) {
    const prev = parseDate(strs[i - 1]);
    prev.setDate(prev.getDate() + 1);
    if (toDateStr(prev) !== strs[i]) consecutive = false;
  }
  ok(consecutive, `${label}: ${strs.length} lückenlose Kalendertage  (${strs[0]} … ${strs[strs.length - 1]})`);
  ok(new Set(strs).size === strs.length, `${label}: keine Dublette`);
}

// Sommerzeit-Beginn 2026 (Berlin): Nacht 28.→29. März, Mitternacht springt 29.→30.
const springSpan = computeRollingDates(parseDate("2026-03-27"), 6, [0, 1, 2, 3, 4, 5, 6]);
eq(springSpan.map(toDateStr), ["2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31", "2026-04-01"], "rollende Tage über Sommerzeit-Beginn");
checkConsecutive(springSpan, "Sommerzeit-Beginn");

// Winterzeit-Beginn 2026 (Berlin): Mitternacht springt 25.→26. Oktober.
const fallSpan = computeRollingDates(parseDate("2026-10-23"), 6, [0, 1, 2, 3, 4, 5, 6]);
eq(fallSpan.map(toDateStr), ["2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28"], "rollende Tage über Winterzeit-Beginn");
checkConsecutive(fallSpan, "Winterzeit-Beginn");

// ── 3. RRULE-Expansion über DST ───────────────────────────────────────────
console.log("\n── RRULE-Expansion + DST ──");

// Täglich über Sommerzeit-Beginn: lückenlos.
const dailySpring = expandRecurrence("2026-03-27", "FREQ=DAILY", "2026-03-27", "2026-04-01");
eq(dailySpring, ["2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31", "2026-04-01"], "FREQ=DAILY über Sommerzeit-Beginn lückenlos");

// Täglich über Winterzeit-Beginn: lückenlos.
const dailyFall = expandRecurrence("2026-10-23", "FREQ=DAILY", "2026-10-23", "2026-10-28");
eq(dailyFall, ["2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28"], "FREQ=DAILY über Winterzeit-Beginn lückenlos");

// Wöchentlich über Sommerzeit-Beginn: alle Sonntage 7 Tage auseinander.
const weeklySpring = expandRecurrence("2026-03-15", "FREQ=WEEKLY", "2026-03-15", "2026-04-05");
eq(weeklySpring, ["2026-03-15", "2026-03-22", "2026-03-29", "2026-04-05"], "FREQ=WEEKLY über Sommerzeit-Beginn (alle 7 Tage)");
ok(weeklySpring.every((d) => weekdayMon(parseDate(d)) === 6), "Wochenserie bleibt am selben Wochentag (kein DST-Drift)");

// Monatlich über DST-Grenze: 15. jedes Monats bleibt der 15.
const monthlyDst = expandRecurrence("2026-02-15", "FREQ=MONTHLY", "2026-02-15", "2026-05-15");
eq(monthlyDst, ["2026-02-15", "2026-03-15", "2026-04-15", "2026-05-15"], "FREQ=MONTHLY behält den Monatstag über DST");

// Jährlich über mehrere DST-Wechsel: selber Tag/Monat.
const yearly = expandRecurrence("2026-03-29", "FREQ=YEARLY", "2026-01-01", "2029-12-31");
eq(yearly, ["2026-03-29", "2027-03-29", "2028-03-29", "2029-03-29"], "FREQ=YEARLY behält Tag/Monat über DST-Jahre");

// RFC 5545: Monatslauf ab dem 31. überspringt Kurzmonate, in denen der 31. nicht
// existiert (Februar, April), statt in den Folgemonat überzulaufen. Februar wird
// also ausgelassen, der nächste Treffer ist der 31. März.
const monthEnd = expandRecurrence("2026-01-31", "FREQ=MONTHLY", "2026-01-31", "2026-04-30");
eq(monthEnd, ["2026-01-31", "2026-03-31"], "MONTHLY ab 31. — überspringt nicht-existente Daten (RFC 5545)");

// ── 3b. BYDAY bei MONTHLY/YEARLY (147c — Import von Google/Outlook) ─────────
console.log("\n── BYDAY (n-ter Wochentag im Monat) ──");

// FREQ=MONTHLY;BYDAY=2TH — jeder 2. Donnerstag im Monat.
const secondThu = expandRecurrence("2026-01-08", "FREQ=MONTHLY;BYDAY=2TH", "2026-01-01", "2026-04-30");
eq(secondThu, ["2026-01-08", "2026-02-12", "2026-03-12", "2026-04-09"], "MONTHLY;BYDAY=2TH landet auf dem 2. Donnerstag");
ok(secondThu.every((d) => weekdayMon(parseDate(d)) === 3), "2. Donnerstag bleibt Donnerstag");

// FREQ=MONTHLY;BYDAY=-1FR — jeder letzte Freitag im Monat.
const lastFri = expandRecurrence("2026-01-30", "FREQ=MONTHLY;BYDAY=-1FR", "2026-01-01", "2026-04-30");
eq(lastFri, ["2026-01-30", "2026-02-27", "2026-03-27", "2026-04-24"], "MONTHLY;BYDAY=-1FR landet auf dem letzten Freitag");
ok(lastFri.every((d) => weekdayMon(parseDate(d)) === 4), "letzter Freitag bleibt Freitag");

// INTERVAL bei BYDAY — jeder 1. Montag alle 2 Monate.
const firstMonEvery2 = expandRecurrence("2026-01-05", "FREQ=MONTHLY;INTERVAL=2;BYDAY=1MO", "2026-01-01", "2026-06-30");
eq(firstMonEvery2, ["2026-01-05", "2026-03-02", "2026-05-04"], "MONTHLY;INTERVAL=2;BYDAY=1MO alle 2 Monate");

// COUNT bei BYDAY — genau 3 Vorkommen vom Serienstart.
const countByday = expandRecurrence("2026-01-08", "FREQ=MONTHLY;BYDAY=2TH;COUNT=3", "2026-01-01", "2026-12-31");
eq(countByday, ["2026-01-08", "2026-02-12", "2026-03-12"], "MONTHLY;BYDAY=2TH;COUNT=3 stoppt nach 3");

// YEARLY;BYDAY — n-ter Wochentag im Startmonat, jedes Jahr.
const yearlyByday = expandRecurrence("2026-05-10", "FREQ=YEARLY;BYDAY=2SU", "2026-01-01", "2028-12-31");
eq(yearlyByday, ["2026-05-10", "2027-05-09", "2028-05-14"], "YEARLY;BYDAY=2SU — 2. Sonntag im Mai jedes Jahr");

// 5. Vorkommen existiert nicht in jedem Monat → wird übersprungen.
const fifthThu = expandRecurrence("2026-01-29", "FREQ=MONTHLY;BYDAY=5TH", "2026-01-01", "2026-05-31");
eq(fifthThu, ["2026-01-29", "2026-04-30"], "MONTHLY;BYDAY=5TH überspringt Monate ohne 5. Donnerstag");

// DST-Block war nur dann echt, wenn die Zeitzone die Umstellung kennt.
const offMar29 = parseDate("2026-03-29").getTimezoneOffset();
const offMar30 = parseDate("2026-03-30").getTimezoneOffset();
if (offMar29 !== offMar30) {
  console.log(`  ✓ DST real überquert (Offset 29.=${offMar29}min → 30.=${offMar30}min)`);
} else {
  console.log(`  ⚠ Zeitzone ${activeTz} kennt keine Sommerzeit — DST-Checks liefen nur als Konsistenz-Test. Für echte DST-Prüfung: TZ=Europe/Berlin`);
}

// ── 4. Jahres-Picker-Grenzen (309c) ─────────────────────────────────────────
console.log("\n── Jahres-Picker ──");

// scrollTop nie negativ; oberste Zeile clampt auf 0.
ok(yearPickerScrollTop(YEAR_PICKER_START, 360) === 0, "scrollTop für erstes Jahr = 0");
ok(yearPickerScrollTop(1, 99999) === 0, "scrollTop nie negativ (riesiger Viewport)");
ok(yearPickerScrollTop(2026, 360) > 0, "scrollTop für 2026 positiv");

// Sichtbare Jahre immer innerhalb [START, END].
function checkVisibleBounds(scroll, viewportH, label) {
  const ys = visibleYears(scroll, viewportH);
  ok(ys.length > 0, `${label}: nicht leer`);
  ok(ys.every((y) => y >= YEAR_PICKER_START && y <= YEAR_PICKER_END), `${label}: alle Jahre in [${YEAR_PICKER_START}, ${YEAR_PICKER_END}]`);
  // aufsteigend + dublettenfrei
  const sorted = [...ys].sort((a, b) => a - b);
  eq(ys, sorted, `${label}: aufsteigend sortiert`);
  ok(new Set(ys).size === ys.length, `${label}: keine Dublette`);
}
checkVisibleBounds(0, 360, "Scroll oben");
checkVisibleBounds(YEAR_PICKER_TOTAL_HEIGHT / 2, 360, "Scroll Mitte");

// Ganz unten: Endjahr 9999 ist enthalten, nichts darüber.
const bottom = visibleYears(YEAR_PICKER_TOTAL_HEIGHT, 360);
ok(bottom.includes(YEAR_PICKER_END), "Scroll ganz unten enthält Jahr 9999");
ok(bottom.every((y) => y <= YEAR_PICKER_END), "Scroll ganz unten: kein Jahr > 9999 (309c-Grenze)");

// Über das Ende hinaus scrollen ändert die Grenze nicht (lastRow geclampt).
const wayBeyond = visibleYears(YEAR_PICKER_TOTAL_HEIGHT * 2, 360);
ok(wayBeyond.every((y) => y <= YEAR_PICKER_END), "Über-Ende-Scroll: weiterhin kein Jahr > 9999");

// Reihen-Mathe: yearsForRows(0,0) = erste 4 Jahre ab START.
eq(yearsForRows(0, 0), [1, 2, 3, 4], "yearsForRows(0,0) = erste 4 Jahre");
// Letzte Reihe: 9999 = START(1) + r*4 + c. 9999-1=9998, /4 = 2499.5 → Reihe 2499 hat c=0..2 (9997,9998,9999), c=3 wäre 10000 > END.
const lastRowYears = yearsForRows(2499, 2499);
eq(lastRowYears, [9997, 9998, 9999], "letzte Reihe stoppt bei 9999 (kein 10000)");

// visibleYearRange clampt firstRow≥0 und lastRow≤letzte Reihe.
const r0 = visibleYearRange(0, 360);
ok(r0.firstRow === 0, "firstRow bei Scroll 0 = 0");
const rEnd = visibleYearRange(YEAR_PICKER_TOTAL_HEIGHT * 5, 360);
ok(rEnd.lastRow === Math.ceil((YEAR_PICKER_END - YEAR_PICKER_START + 1) / YEAR_PICKER_COLS) - 1, "lastRow clampt auf letzte Reihe");

// ── 5. Mehrtägige Termine (Spanne, event-span.ts) ───────────────────────────
console.log("\n── Mehrtägige Termine ──");

// Kurzform: nur Tag + Fenster, damit die Erwartungen lesbar bleiben.
const win = (segs) => segs.map((s) => `${s.date} ${fromMinutes(s.startMin)}-${fromMinutes(s.endMin)}`);
const base = { title: "T", id: "x", reminder: "none", color: "blue" };

// -- Eintägig: Bestand bleibt Bestand ---------------------------------------
const einTag = { ...base, date: "2026-08-03", startTime: "09:00", duration: "1h" };
eq(win(eventSegments(einTag)), ["2026-08-03 09:00-10:00"], "ohne End-Datum genau ein Tages-Stück");
eq(eventDatesInRange(einTag, "2026-08-01", "2026-08-31"), ["2026-08-03"], "ohne End-Datum genau ein Tag im Bereich");
ok(!hasSpan(einTag), "ohne End-Datum keine Spanne");
ok(!hasSpan({ ...einTag, endDate: "2026-08-03" }), "End-Datum gleich Start-Datum ist keine Spanne");
ok(!hasSpan({ ...einTag, endDate: "2026-08-01" }), "End-Datum vor Start-Datum ist keine Spanne");

// -- Aras' Fall: Schulung 3.-5. August, 9-17 --------------------------------
const schulung = { ...base, date: "2026-08-03", endDate: "2026-08-05", startTime: "09:00", duration: "custom", customDurationMinutes: 480 };
eq(
  win(eventSegments(schulung)),
  ["2026-08-03 09:00-17:00", "2026-08-04 09:00-17:00", "2026-08-05 09:00-17:00"],
  "Schulung 3.-5. August: drei Mal 9-17, Nächte frei",
);
eq(eventDatesInRange(schulung, "2026-08-01", "2026-08-31"), ["2026-08-03", "2026-08-04", "2026-08-05"], "Spanne belegt drei Tage");
ok(occursOn(schulung, "2026-08-04"), "mittlerer Tag der Spanne ist belegt");
ok(!occursOn(schulung, "2026-08-06"), "Tag nach der Spanne ist frei");
ok(!occursOn(schulung, "2026-08-02"), "Tag vor der Spanne ist frei");

// Ein laufender mehrtägiger Termin bleibt sichtbar, auch wenn sein erster Tag
// hinter dem Anzeige-Fenster liegt (Rückversatz der Expansion).
eq(eventDatesInRange(schulung, "2026-08-05", "2026-08-05"), ["2026-08-05"], "letzter Tag allein im Fenster gefunden");
eq(eventDatesInRange(schulung, "2026-08-04", "2026-08-04"), ["2026-08-04"], "mittlerer Tag allein im Fenster gefunden");

// -- Über Mitternacht: 20:00-06:00 ------------------------------------------
const nachtEinTag = { ...base, date: "2026-08-03", startTime: "20:00", duration: "custom", customDurationMinutes: 600 };
eq(
  win(eventSegments(nachtEinTag)),
  ["2026-08-03 20:00-24:00", "2026-08-04 00:00-06:00"],
  "Nachtschicht ohne Spanne: Abend + Auslauf am Folgetag",
);
const nachtSpanne = { ...nachtEinTag, endDate: "2026-08-05" };
eq(
  win(eventSegments(nachtSpanne)),
  [
    "2026-08-03 20:00-24:00",
    "2026-08-04 00:00-06:00",
    "2026-08-04 20:00-24:00",
    "2026-08-05 00:00-06:00",
  ],
  "20-06 über 3.-5.: erster Tag ab 20 Uhr, mittlerer doppelt, letzter läuft nur aus",
);
ok(
  !eventSegments(nachtSpanne).some((s) => s.date === "2026-08-05" && s.startMin === 1200),
  "letzter Tag der Spanne fängt abends nicht noch einmal an",
);
ok(!occursOn(nachtSpanne, "2026-08-06"), "Nacht-Spanne ragt nicht über ihren letzten Tag hinaus");

// Ein Fenster, das PUNKT Mitternacht endet, ist kein Überlauf.
const bisMitternacht = { ...base, date: "2026-08-03", startTime: "22:00", duration: "2h" };
eq(win(eventSegments(bisMitternacht)), ["2026-08-03 22:00-24:00"], "22-24 Uhr bleibt an einem Tag");

// -- Ganztägig über mehrere Tage (5.26) -------------------------------------
const urlaub = { ...base, date: "2026-08-03", endDate: "2026-08-05", startTime: "00:00", duration: "allday" };
const urlaubSegs = eventSegments(urlaub);
eq(win(urlaubSegs), ["2026-08-03 00:00-24:00", "2026-08-04 00:00-24:00", "2026-08-05 00:00-24:00"], "Ganztag-Spanne deckt jeden Tag voll");
ok(urlaubSegs.every((s) => s.allDay), "Ganztag-Spanne bleibt ganztägig");
ok(urlaubSegs[0].startsHere && !urlaubSegs[0].endsHere, "Ganztag-Spanne: Anfang nur am ersten Tag");
ok(urlaubSegs[2].endsHere && !urlaubSegs[2].startsHere, "Ganztag-Spanne: Ende nur am letzten Tag");

// -- Durchgehend mit Uhrzeiten (Import, 5.19) -------------------------------
const importiert = { ...base, date: "2026-08-03", endDate: "2026-08-05", startTime: "09:00", duration: "custom", customDurationMinutes: 480, spanMode: "continuous" };
eq(
  win(eventSegments(importiert)),
  ["2026-08-03 09:00-24:00", "2026-08-04 00:00-24:00", "2026-08-05 00:00-17:00"],
  "durchgehend: erster Tag ab 9, Mitteltag voll, letzter bis 17 Uhr",
);
ok(occursOn(importiert, "2026-08-04"), "durchgehend belegt die Nacht dazwischen");

// Bestandsheilung: alter Import legte 3 Tage als 56-Stunden-Dauer ab.
const altImport = { ...base, date: "2026-08-03", startTime: "09:00", duration: "custom", customDurationMinutes: 56 * 60 };
eq(
  win(eventSegments(altImport)),
  ["2026-08-03 09:00-24:00", "2026-08-04 00:00-24:00", "2026-08-05 00:00-17:00"],
  "Dauer über 24 Std ohne End-Datum wird als durchgehende Spanne gelesen",
);

// -- Wiederholung wiederholt die ganze Spanne (5.5) -------------------------
const serie = { ...schulung, rrule: "FREQ=WEEKLY" };
eq(
  eventDatesInRange(serie, "2026-08-01", "2026-08-14"),
  ["2026-08-03", "2026-08-04", "2026-08-05", "2026-08-10", "2026-08-11", "2026-08-12"],
  "wöchentliche Serie mit Spanne: je Vorkommen drei Tage",
);
eq(
  eventSegments(serie, "2026-08-10").map((s) => s.date),
  ["2026-08-10", "2026-08-11", "2026-08-12"],
  "die Spanne wandert mit dem Vorkommen mit",
);
eq(
  eventSegments(serie, "2026-08-10").map((s) => s.instanceDate),
  ["2026-08-10", "2026-08-10", "2026-08-10"],
  "alle Stücke tragen das Startdatum ihres Vorkommens",
);

// -- Ausgefallene Tage (exdates, 5.5.1 / 5.25) ------------------------------
const mitAusfall = { ...schulung, exdates: ["2026-08-04"] };
eq(
  eventDatesInRange(mitAusfall, "2026-08-01", "2026-08-31"),
  ["2026-08-03", "2026-08-05"],
  "ausgefallener Tag verschwindet, die Spanne bleibt bestehen",
);
// 3196 (Audit P7-2): der ausgefallene Tag liegt in `skipDays`, nicht in
// `exdates` — der ERSTE Tag eines Serien-Vorkommens nimmt das Vorkommen nicht mit.
const wochenSpanne = { ...base, date: "2026-10-05", endDate: "2026-10-07", startTime: "09:00", duration: "1h", rrule: "FREQ=WEEKLY" };
eq(
  eventDatesInRange({ ...wochenSpanne, skipDays: ["2026-10-12"] }, "2026-10-12", "2026-10-18"),
  ["2026-10-13", "2026-10-14"],
  "erster Tag einer Serien-Spanne fällt aus: Di und Mi bleiben",
);
eq(
  eventDatesInRange({ ...wochenSpanne, skipDays: ["2026-10-13"] }, "2026-10-12", "2026-10-18"),
  ["2026-10-12", "2026-10-14"],
  "mittlerer Tag einer Serien-Spanne fällt aus",
);
eq(
  eventDatesInRange({ ...wochenSpanne, skipDays: ["2026-10-12"] }, "2026-10-05", "2026-10-11"),
  ["2026-10-05", "2026-10-06", "2026-10-07"],
  "die anderen Vorkommen bleiben unberührt",
);
eq(
  eventDatesInRange({ ...wochenSpanne, exdates: ["2026-10-12"] }, "2026-10-12", "2026-10-18"),
  [],
  "exdates nimmt weiter das ganze Vorkommen heraus (Nur dieser löschen)",
);
eq(
  occurrenceSkipDays({ ...wochenSpanne, skipDays: ["2026-10-06", "2026-10-13"] }, "2026-10-12", "2026-10-19"),
  ["2026-10-20"],
  "Nur dieser: die Ausfall-Tage DIESES Vorkommens wandern mit",
);
// 3196 (Audit P7-12): verschieben nimmt die ausgefallenen Tage mit.
const training = { ...base, date: "2026-08-03", endDate: "2026-08-07", startTime: "18:00", duration: "1h", skipDays: ["2026-08-04"] };
const verschoben = withMovedSkipDays(training, { ...training, date: "2026-08-04", endDate: "2026-08-08" });
eq(verschoben.skipDays, ["2026-08-05"], "Training 3.–7. ohne den 4., auf 4.–8. verschoben: der 5. fällt aus");
eq(
  withMovedSkipDays({ ...training, skipDays: undefined, exdates: ["2026-08-04"] }, { ...training, skipDays: undefined, exdates: ["2026-08-04"], date: "2026-08-04", endDate: "2026-08-08" }),
  { ...training, date: "2026-08-04", endDate: "2026-08-08", exdates: undefined, skipDays: ["2026-08-05"] },
  "Bestand: exdates eines Einzeltermins werden zu skipDays und rücken mit",
);
eq(
  withMovedSkipDays(training, { ...training, endDate: "2026-08-03" }).skipDays,
  undefined,
  "auf einen Tag gekürzt: kein ausgefallener Tag bleibt hängen",
);
eq(
  withMovedSkipDays({ ...wochenSpanne, skipDays: ["2026-10-13"], exdates: ["2026-10-19"] }, { ...wochenSpanne, date: "2026-10-06", endDate: "2026-10-08", exdates: ["2026-10-19"] }),
  { ...wochenSpanne, date: "2026-10-06", endDate: "2026-10-08", exdates: ["2026-10-19"], skipDays: ["2026-10-14"] },
  "Serie: skipDays rücken, exdates setzt der Aufrufer",
);

// -- Zeitumstellung: die Spanne zählt Kalendertage, keine Stunden ------------
const dstSpanne = { ...base, date: "2026-03-28", endDate: "2026-03-30", startTime: "09:00", duration: "1h" };
eq(
  eventDatesInRange(dstSpanne, "2026-03-01", "2026-03-31"),
  ["2026-03-28", "2026-03-29", "2026-03-30"],
  "Spanne über die Sommerzeit-Umstellung: kein Tag fällt aus, keiner doppelt",
);
const dstHerbst = { ...base, date: "2026-10-24", endDate: "2026-10-26", startTime: "09:00", duration: "1h" };
eq(
  eventDatesInRange(dstHerbst, "2026-10-01", "2026-10-31"),
  ["2026-10-24", "2026-10-25", "2026-10-26"],
  "Spanne über die Winterzeit-Umstellung: drei Tage",
);

// -- Monatsgrenze + Jahreswechsel -------------------------------------------
const ueberMonat = { ...base, date: "2026-01-30", endDate: "2026-02-02", startTime: "09:00", duration: "1h" };
eq(
  eventDatesInRange(ueberMonat, "2026-01-01", "2026-02-28"),
  ["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"],
  "Spanne über die Monatsgrenze",
);
// Silvester: „31.12. 23:00 bis 1.1. 01:00" ist EINE Nacht — der letzte Tag der
// Spanne läuft nur aus, er fängt abends nicht noch einmal an.
const ueberJahr = { ...base, date: "2026-12-31", endDate: "2027-01-01", startTime: "23:00", duration: "2h" };
eq(
  win(eventSegments(ueberJahr)),
  ["2026-12-31 23:00-24:00", "2027-01-01 00:00-01:00"],
  "Silvester 23-01 Uhr über den Jahreswechsel",
);

// -- Kaputte Daten kippen nichts um -----------------------------------------
const rueckwaerts = { ...base, date: "2026-08-05", endDate: "2026-08-03", startTime: "09:00", duration: "1h" };
eq(win(eventSegments(rueckwaerts)), ["2026-08-05 09:00-10:00"], "End-Datum vor Start-Datum: wie eintägig");
const ohneZeit = { ...base, date: "2026-08-03", startTime: "", duration: "1h" };
eq(win(eventSegments(ohneZeit)), ["2026-08-03 00:00-01:00"], "leere Uhrzeit zählt als 00:00");
ok(eventSegments({ ...base, date: "2026-08-03", endDate: "2036-08-03", startTime: "09:00", duration: "1h" }).length <= MAX_SPAN_DAYS, "absurd lange Spanne bleibt gekappt");

// ── 6. Anzeige-Kopien (segmentToDisplayEvent / expandEventDisplay) ──────────
console.log("\n── Anzeige-Kopien ──");

// Die Ansichten rechnen Position und Höhe aus date/startTime/duration. Jedes
// Tages-Stück muss darum genau diese drei Felder tragen — sonst liegt ein
// mehrtägiger Termin an Tag 2 an der falschen Stelle im Raster.
const dispWin = (evs) => evs.map((e) => `${e.date} ${e.startTime} ${e.duration}${e.customDurationMinutes ? `/${e.customDurationMinutes}` : ""}`);

eq(
  dispWin(expandEventDisplay(schulung, "2026-08-01", "2026-08-31")),
  ["2026-08-03 09:00 custom/480", "2026-08-04 09:00 custom/480", "2026-08-05 09:00 custom/480"],
  "Spanne: jeder Tag trägt sein eigenes Fenster",
);
eq(
  dispWin(expandEventDisplay(nachtSpanne, "2026-08-01", "2026-08-31")),
  [
    "2026-08-03 20:00 custom/240",
    "2026-08-04 00:00 custom/360",
    "2026-08-04 20:00 custom/240",
    "2026-08-05 00:00 custom/360",
  ],
  "über Mitternacht: Abend-Stück und Morgen-Stück tragen ihre echte Länge",
);
ok(
  expandEventDisplay(urlaub, "2026-08-01", "2026-08-31").every((e) => e.duration === "allday"),
  "Ganztag-Spanne bleibt in jeder Kopie ganztägig",
);

// Ein gewöhnlicher Ein-Tages-Termin darf NICHT kopiert werden: Bestands-Pfade
// vergleichen Termine über die Objekt-Gleichheit.
const displayed = expandEventDisplay(einTag, "2026-08-01", "2026-08-31");
ok(displayed.length === 1 && displayed[0] === einTag, "eintägiger Termin kommt unverändert zurück (dasselbe Objekt)");
ok(displayed[0].segment === undefined, "eintägiger Termin trägt keine Stück-Angabe");

// Die Kennung bleibt die des echten Termins — Antippen/Bearbeiten/Löschen
// treffen die ganze Spanne, nicht „diesen einen Tag".
ok(
  expandEventDisplay(schulung, "2026-08-01", "2026-08-31").every((e) => e.id === schulung.id),
  "alle Stücke tragen die Kennung des echten Termins",
);
// Randlage für durchgehende Balken (Ganztags-Zeile).
const urlaubDisp = expandEventDisplay(urlaub, "2026-08-01", "2026-08-31");
eq(
  urlaubDisp.map((e) => `${e.segment.startsHere ? "|" : "-"}${e.segment.endsHere ? "|" : "-"}`),
  ["|-", "--", "-|"],
  "Ganztag-Spanne: Anfang links, Ende rechts, Mitte offen",
);

// ── 7. „Nächstes Vorkommen ab heute" bei laufender Spanne ───────────────────
console.log("\n── Laufende Spanne ──");

// Mehrere Stellen suchen „das nächste Vorkommen ab heute" (Kreis-Bildschirm,
// Aufgaben-Blocker, Übersichten). Über `ev.date >= heute` fiel eine Schulung
// raus, die gestern begann und heute noch läuft — der Termin gehört aber
// weiter angezeigt. `eventDatesInRange(ev, heute, horizont)[0]` ist die eine
// Antwort für Wiederholung UND Spanne.
const laufend = { ...base, date: "2026-08-03", endDate: "2026-08-07", startTime: "09:00", duration: "1h" };
eq(eventDatesInRange(laufend, "2026-08-05", "2026-09-05")[0], "2026-08-05", "laufende Spanne: heute ist das nächste Vorkommen");
eq(eventDatesInRange(laufend, "2026-08-08", "2026-09-08")[0], undefined, "abgelaufene Spanne liefert nichts mehr");
eq(eventDatesInRange(laufend, "2026-08-01", "2026-09-01")[0], "2026-08-03", "künftige Spanne: der erste Tag");
const laufendeSerie = { ...laufend, rrule: "FREQ=WEEKLY" };
eq(eventDatesInRange(laufendeSerie, "2026-08-05", "2026-09-05")[0], "2026-08-05", "laufende Serien-Spanne: heute");

// ── 8. Date picker start on a non-ISO value (3200, audit P4-1) ──────────────
// The sheet formats its cursor in render, while closed too; an invalid date
// made `Intl.DateTimeFormat#format` throw and took the whole screen down.
{
  const fallback = new Date(2026, 0, 1);
  const fmt = new Intl.DateTimeFormat("de", { month: "long", year: "numeric" });
  for (const bad of ["03-15", "2026-03-13T10:00", "15.03.1990", "x"]) {
    const d = pickerStart(bad, fallback);
    eq(d, fallback, `pickerStart(${JSON.stringify(bad)}) falls back`);
    let threw = false;
    try { fmt.format(d); } catch { threw = true; }
    ok(!threw, `month title for ${JSON.stringify(bad)} does not throw`);
  }
  eq(toDateStr(pickerStart("1990-03-15", fallback)), "1990-03-15", "a clean value opens on its own day");
  eq(pickerStart("", fallback), fallback, "an empty value opens on the fallback");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed === 0) {
  console.log("— Alle Kalender-Datums-Tests OK —");
} else {
  console.error(`— ${failed} Test(s) fehlgeschlagen —`);
  process.exit(1);
}
