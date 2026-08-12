// Aufgabe 1064 — Ersatz-Block einer Zeitblock-Unterbrechung (5.10.3).
//
// Eine Unterbrechung („Urlaub / Auszeit") ließ den Block bisher nur ausfallen.
// Jetzt kann an ihre Stelle ein anderer Block treten. Geprüft wird die eine
// Auflösung, an der alle Verbraucher hängen (Tagesraster, Nicht-stören,
// Slot-Auswahl, Erinnerungen, .ics):
//   • ohne Ausnahme bleibt alles wie es war
//   • Ausnahme ohne Ersatz  → Loch (das Verhalten vor 1064)
//   • Ausnahme mit Ersatz   → Fenster vom Original, Regeln vom Ersatz
//   • toter Verweis (Block gelöscht) → Loch, kein Absturz
//   • keine Ketten und keine Selbst-Vertretung
//
// Läuft als:  npx tsx tests/block-substitute.smoke.mjs

import {
  blockDays,
  exceptionOn,
  substituteFor,
  resolveBlockOnDate,
  blocksOnDate,
  stripSubstituteRefs,
} from "../src/app/lib/block-substitute.ts";

let failed = 0;
function ok(cond, msg) {
  if (cond) {
    console.log(`  ok   ${msg}`);
  } else {
    console.error(`  FAIL ${msg}`);
    failed++;
  }
}

// „Arbeit" Mo–Fr 08:00–17:00, nicht unterbrechbar, eine Woche Urlaub.
const work = {
  id: "tb-work",
  name: "Arbeit",
  daysOfWeek: [0, 1, 2, 3, 4],
  startTime: "08:00",
  endTime: "17:00",
  isInterruptible: false,
  priority: 0,
  color: "blue",
  blockType: "work",
  reminders: [{ preset: "10min" }],
  doNotDisturb: { enabled: true, allowedContacts: [], notificationMode: "silent" },
  exceptions: [{ id: "exc-1", startDate: "2026-08-10", endDate: "2026-08-14" }],
};

// „Urlaub" — reiner Ersatz-Block: eigene Wochentage/Zeiten hat er nicht.
const vacation = {
  id: "tb-vac",
  name: "Urlaub",
  daysOfWeek: [],
  startTime: "09:00",
  endTime: "12:00",
  isInterruptible: true,
  priority: 7,
  color: "green",
  blockType: "leisure",
  doNotDisturb: undefined,
};

function withSubstitute(subId) {
  return {
    ...work,
    exceptions: [{ ...work.exceptions[0], substituteBlockId: subId }],
  };
}

console.log("Wochentage + Ausnahme finden");
ok(blockDays(work).length === 5, "blockDays liest daysOfWeek");
ok(blockDays({ id: "x", name: "Alt", startTime: "08:00", endTime: "09:00", isInterruptible: false, priority: 0, dayOfWeek: 2 }).join() === "2",
  "blockDays fällt auf den Legacy-Einzeltag zurück");
ok(exceptionOn(work, "2026-08-12")?.id === "exc-1", "Tag mitten in der Spanne trifft die Ausnahme");
ok(exceptionOn(work, "2026-08-10")?.id === "exc-1", "erster Tag der Spanne zählt mit");
ok(exceptionOn(work, "2026-08-14")?.id === "exc-1", "letzter Tag der Spanne zählt mit");
ok(exceptionOn(work, "2026-08-09") === undefined, "Tag davor trifft nicht");
ok(exceptionOn(work, "2026-08-15") === undefined, "Tag danach trifft nicht");

console.log("Ohne Ersatz bleibt es beim Loch (Verhalten vor 1064)");
ok(resolveBlockOnDate(work, "2026-08-07", [work]) === work, "normaler Tag → der Block selbst");
ok(resolveBlockOnDate(work, "2026-08-12", [work]) === null, "Ausnahme-Tag ohne Ersatz → null");
ok(blocksOnDate([work], "2026-08-12", 2).length === 0, "an dem Tag steht nichts im Raster");
ok(blocksOnDate([work], "2026-08-05", 2).length === 1, "am Vorwochen-Mittwoch steht der Block");
ok(blocksOnDate([work], "2026-08-08", 5).length === 0, "Samstag ist ohnehin kein Block-Tag");

console.log("Mit Ersatz: Fenster vom Original, Regeln vom Ersatz");
const swapped = withSubstitute("tb-vac");
const eff = resolveBlockOnDate(swapped, "2026-08-12", [swapped, vacation]);
ok(eff !== null, "Ausnahme-Tag mit Ersatz → ein Block statt Loch");
ok(eff.name === "Urlaub", "Name kommt vom Ersatz");
ok(eff.color === "green", "Farbe kommt vom Ersatz");
ok(eff.blockType === "leisure", "Typ kommt vom Ersatz");
ok(eff.isInterruptible === true, "„Unterbrechbar\" kommt vom Ersatz");
ok(eff.doNotDisturb === undefined, "Nicht-stören kommt vom Ersatz (hier: keins)");
ok(eff.id === "tb-vac", "die ID bleibt die des echten Ersatz-Blocks");
ok(eff.startTime === "08:00" && eff.endTime === "17:00", "Uhrzeit kommt vom Original");
ok(eff.daysOfWeek.join() === "0,1,2,3,4", "Wochentage kommen vom Original");
ok(eff.priority === work.priority, "Platz in der Rangfolge bleibt der des Originals");
ok(eff.exceptions === undefined, "die eigenen Ausnahmen des Ersatzes gelten hier nicht");
ok(work.exceptions[0].substituteBlockId === undefined, "das Original-Objekt wurde nicht verändert");
ok(vacation.startTime === "09:00", "der Ersatz-Block selbst wurde nicht verändert");

console.log("Der Ersatz bringt seine eigenen Wochentage NICHT mit");
const inRaster = blocksOnDate([swapped, vacation], "2026-08-12", 2);
ok(inRaster.length === 1, "genau ein Band an dem Tag");
ok(inRaster[0].name === "Urlaub" && inRaster[0].startTime === "08:00", "und zwar der Ersatz im Fenster des Originals");
ok(blocksOnDate([swapped, vacation], "2026-08-13", 3).length === 1, "auch am nächsten Ausnahme-Tag");
ok(blocksOnDate([swapped, vacation], "2026-08-19", 2).length === 1, "nach dem Urlaub steht wieder Arbeit");
ok(blocksOnDate([swapped, vacation], "2026-08-19", 2)[0].name === "Arbeit", "…mit dem Original-Namen");

console.log("Toter Verweis, Selbst-Vertretung, Ketten");
const dangling = withSubstitute("tb-geloescht");
ok(resolveBlockOnDate(dangling, "2026-08-12", [dangling]) === null, "gelöschter Ersatz → Loch statt Absturz");
ok(blocksOnDate([dangling], "2026-08-12", 2).length === 0, "und im Raster steht nichts");
const selfRef = withSubstitute("tb-work");
ok(resolveBlockOnDate(selfRef, "2026-08-12", [selfRef]) === null, "ein Block kann nicht sein eigener Ersatz sein");
// Der Ersatz ist an demselben Tag selbst „im Urlaub" — das darf das Fenster
// nicht erneut leeren, sonst hinge das Ergebnis an einer Kette.
const busyVacation = {
  ...vacation,
  exceptions: [{ id: "exc-2", startDate: "2026-08-12", endDate: "2026-08-12" }],
};
const chained = resolveBlockOnDate(swapped, "2026-08-12", [swapped, busyVacation]);
ok(chained !== null && chained.name === "Urlaub", "eine eigene Ausnahme des Ersatzes greift nicht durch");

console.log("Gelöschten Block aus allen Ausnahmen entfernen");
const other = { ...vacation, id: "tb-other", name: "Anderes", exceptions: undefined };
const cleaned = stripSubstituteRefs([swapped, other], "tb-vac");
ok(cleaned[0].exceptions[0].substituteBlockId === undefined, "der Verweis auf den gelöschten Block ist weg");
ok(cleaned[0].exceptions[0].startDate === "2026-08-10", "die Ausnahme selbst bleibt bestehen");
ok(cleaned[1] === other, "unbeteiligte Blöcke kommen unverändert zurück (kein neuer Zeitstempel im Sync)");
ok(stripSubstituteRefs([swapped, other], "tb-fremd")[0] === swapped, "ein fremder Block ändert gar nichts");
ok(swapped.exceptions[0].substituteBlockId === "tb-vac", "die Eingabe bleibt unangetastet");

if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) fehlgeschlagen`);
  process.exit(1);
}
console.log("\nalle Prüfungen bestanden");
