// Aufgabe 324 — Unit-Tests für die Kalender-Datumslogik.
//
// Sichert die drei Bereiche ab, die im 309-Cluster erst der Audit fand:
//   • Monatsraster-Aufbau (getMonthGrid)            — leeres/ungültiges Datum (309a)
//   • Rolling-Dates inkl. DST-Grenzen (computeRollingDates*) — Wochentag-Filter (309b)
//   • Jahres-Picker-Grenzen (visibleYears*, scrollTop)        — 9999-Knopf-Picker (309c)
//   • RRULE-Expansion über Zeitumstellungs-Grenzen (expandRecurrence)
//
// DST wird nur dann *echt* geprüft, wenn die Test-Zeitzone Sommer-/Winterzeit
// kennt. Darum starten:  TZ=Europe/Berlin npx tsx tests/calendar-dates.smoke.mjs
// Unter anderer TZ laufen die Konsistenz-Checks trotzdem, der DST-Block meldet
// nur, dass die Grenze nicht real überquert wurde.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/calendar-dates.smoke.mjs

import {
  toDateStr,
  parseDate,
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

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed === 0) {
  console.log("— Alle Kalender-Datums-Tests OK —");
} else {
  console.error(`— ${failed} Test(s) fehlgeschlagen —`);
  process.exit(1);
}
