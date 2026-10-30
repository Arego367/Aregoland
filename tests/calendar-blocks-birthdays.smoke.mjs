// Aufgabe 2944 (Helfer F2) — Zeitblöcke und Geburtstage im Kalender.
//
//   • EINE Vorrang-Regel bei überlappenden Blöcken: Tagesraster (`blockAtMinute`
//     auf `blocksOnDate`) und Nicht-stören (`getActiveBlockDND`) wählen denselben
//     Block — den ersten in Rangfolge (niedrigste `priority`).
//   • Blöcke laufen nicht über Mitternacht: Ende <= Beginn ist kein gültiges
//     Fenster (der Editor speichert es nicht) und nirgends aktiv.
//   • Geburtstage: 31.02./30.02. werden abgelehnt, der 29.02. steht in
//     Nicht-Schaltjahren am 28.02., kein negatives Alter.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/calendar-blocks-birthdays.smoke.mjs

import { blocksOnDate } from "../src/app/lib/block-substitute.ts";
import {
  parseBirthdayDE,
  birthdayDateInYear,
  birthdayAges,
  isValidDayMonth,
} from "../src/app/lib/calendar-birthdays.ts";

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ok   ${msg}`);
  else { console.error(`  FAIL ${msg}`); failed++; }
}

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
const { getActiveBlockDND, blockAtMinute, isBlockWindowValid } = await import("../src/app/lib/block-dnd.ts");
// 4025: the block and booking rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const dnd = (mode) => ({ enabled: true, allowedContacts: [], notificationMode: mode });
// Zwei überlappende Blöcke Mo–Fr: „Arbeit" 08–17 (Rang 0) und „Meeting" 10–12 (Rang 1).
const work = { id: "w", name: "Arbeit", daysOfWeek: [0, 1, 2, 3, 4], startTime: "08:00", endTime: "17:00", isInterruptible: true, priority: 0, doNotDisturb: dnd("vibrate") };
const meeting = { id: "m", name: "Meeting", daysOfWeek: [0, 1, 2, 3, 4], startTime: "10:00", endTime: "12:00", isInterruptible: false, priority: 1, doNotDisturb: dnd("silent") };
const blocks = [work, meeting];
store.set("aregoland_calendar_time_blocks", JSON.stringify(blocks));

console.log("Eine Vorrang-Regel für Raster und Nicht-stören");
{
  const monday = "2026-10-05"; // Montag
  const day = blocksOnDate(blocks, monday, 0);
  const at11 = blockAtMinute(day, 11 * 60);
  const dnd11 = getActiveBlockDND(new Date(2026, 9, 5, 11, 0));
  ok(at11?.id === "w", "Raster: um 11:00 gilt der vorrangige Block (Arbeit)");
  ok(dnd11?.blockId === "w", "Nicht-stören: um 11:00 derselbe Block (Arbeit)");
  ok(dnd11?.mode === "vibrate", "…mit SEINEM Modus");
  ok(blockAtMinute(day, 7 * 60) === undefined && getActiveBlockDND(new Date(2026, 9, 5, 7, 0)) === null, "vor 08:00 beide leer");
  ok(blockAtMinute(day, 17 * 60) === undefined, "Ende exklusiv");

  // Umgekehrte Rangfolge → beide wechseln gemeinsam.
  const swapped = [{ ...meeting, priority: 0 }, { ...work, priority: 1 }];
  store.set("aregoland_calendar_time_blocks", JSON.stringify(swapped));
  const day2 = blocksOnDate(swapped, monday, 0);
  ok(blockAtMinute(day2, 11 * 60)?.id === "m", "Raster nach Umsortieren: Meeting");
  ok(getActiveBlockDND(new Date(2026, 9, 5, 11, 0))?.blockId === "m", "Nicht-stören nach Umsortieren: Meeting");
  ok(blockAtMinute(day2, 13 * 60)?.id === "w", "außerhalb des Meetings wieder Arbeit");
  ok(getActiveBlockDND(new Date(2026, 9, 5, 13, 0))?.blockId === "w", "…auch bei Nicht-stören");

  // Gespeichertes Array in falscher Reihenfolge: Nicht-stören sortiert nach priority.
  store.set("aregoland_calendar_time_blocks", JSON.stringify([work, { ...meeting, priority: -1 }]));
  ok(getActiveBlockDND(new Date(2026, 9, 5, 11, 0))?.blockId === "m", "Nicht-stören liest in Rangfolge, nicht in Speicher-Reihenfolge");
}

console.log("Kein Lauf über Mitternacht");
{
  ok(isBlockWindowValid("09:00", "17:00"), "09–17 gültig");
  ok(!isBlockWindowValid("22:00", "06:00"), "22–06 ungültig");
  ok(!isBlockWindowValid("10:00", "10:00"), "Länge null ungültig");
  const night = { id: "n", name: "Nacht", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: "22:00", endTime: "06:00", isInterruptible: false, priority: 0, doNotDisturb: dnd("silent") };
  store.set("aregoland_calendar_time_blocks", JSON.stringify([night]));
  ok(blockAtMinute([night], 23 * 60) === undefined, "Altbestand 22–06: im Raster nirgends aktiv");
  ok(getActiveBlockDND(new Date(2026, 9, 5, 23, 0)) === null, "…und bei Nicht-stören auch nicht");
}

console.log("Geburtstage");
{
  ok(parseBirthdayDE("31.02.") === null, "31.02. abgelehnt");
  ok(parseBirthdayDE("30.02.1990") === null, "30.02. abgelehnt");
  ok(parseBirthdayDE("29.02.1990") === null, "29.02. eines Nicht-Schaltjahres abgelehnt");
  ok(JSON.stringify(parseBirthdayDE("29.02.1992")) === JSON.stringify({ day: 29, month: 2, year: 1992 }), "29.02.1992 angenommen");
  ok(JSON.stringify(parseBirthdayDE("29.02.")) === JSON.stringify({ day: 29, month: 2, year: undefined }), "29.02. ohne Jahr angenommen");
  ok(parseBirthdayDE("31.04.") === null, "31.04. abgelehnt");
  ok(parseBirthdayDE("15.13.") === null, "Monat 13 abgelehnt");
  ok(JSON.stringify(parseBirthdayDE("05.10.1980")) === JSON.stringify({ day: 5, month: 10, year: 1980 }), "05.10.1980 angenommen");
  ok(isValidDayMonth(29, 2) && !isValidDayMonth(29, 2, 2027) && isValidDayMonth(29, 2, 2000) && !isValidDayMonth(29, 2, 1900), "Schaltjahr-Regel (400/100/4)");

  ok(birthdayDateInYear("02-29", 2027) === "2027-02-28", "29.02. steht 2027 am 28.02.");
  ok(birthdayDateInYear("02-29", 2028) === "2028-02-29", "29.02. steht 2028 am 29.02.");
  ok(birthdayDateInYear("10-05", 2026) === "2026-10-05", "normales Datum unverändert");
  ok(birthdayDateInYear("02-31", 2026) === null, "unmögliches Datum → null");

  const ages = (mmdd, year, y, m, d) => JSON.stringify(birthdayAges(mmdd, year, new Date(y, m - 1, d)));
  ok(ages("10-05", 1990, 2026, 10, 5) === JSON.stringify({ current: 36, next: 37 }), "am Geburtstag gilt das neue Alter");
  ok(ages("10-06", 1990, 2026, 10, 5) === JSON.stringify({ current: 35, next: 36 }), "am Vortag noch das alte");
  ok(ages("02-29", 2000, 2027, 2, 28) === JSON.stringify({ current: 27, next: 28 }), "29.02.-Kind: 2027 am 28.02. das neue Alter");
  ok(ages("02-29", 2000, 2027, 2, 27) === JSON.stringify({ current: 26, next: 27 }), "…am 27.02. noch nicht");
  ok(birthdayAges("12-01", 2026, new Date(2026, 9, 5)) === null, "Geburtsjahr in der Zukunft-Lage → kein negatives Alter");
  ok(ages("01-01", 2026, 2026, 10, 5) === JSON.stringify({ current: 0, next: 1 }), "im ersten Jahr: 0");
  ok(birthdayAges("10-05", undefined) === null, "ohne Jahr kein Alter");
}

if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) fehlgeschlagen`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün");
