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
// Dazu der .ics-Export (5.42): die Serie des Originals lässt die Urlaubs-Tage
// per EXDATE aus — steht dort ein Ersatz, muss er als eigener Eintrag mit raus,
// sonst fehlt im ausgelieferten Kalender genau das, was die App zeigt.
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
import { generateIcs, PERSONAL_LAYER_ID } from "../src/app/lib/ics-export.ts";
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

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

console.log(".ics-Export (5.42)");
function exportIcs(blocks) {
  return generateIcs({
    ownEvents: [], spaceEvents: [], birthdays: [], blocks,
    contentTypes: new Set(["blocks"]),
    selectedLayerIds: new Set([PERSONAL_LAYER_ID]),
    rangeStart: "2026-08-01", rangeEnd: "2026-08-31",
  });
}
{
  // Ohne Ersatz: nur die Wochen-Serie, die Urlaubs-Tage per EXDATE ausgelassen.
  const plain = exportIcs([work]);
  ok(plain.includes("EXDATE:20260810T080000"), "Urlaubs-Tag fällt per EXDATE aus der Serie");
  ok(!plain.includes("blocksub-"), "ohne Ersatz gibt es keinen Zusatz-Eintrag");

  const withSub = exportIcs([swapped, vacation]);
  const summaries = [...withSub.matchAll(/SUMMARY:(.+)/g)].map((m) => m[1].trim());
  ok(summaries.filter((s) => s.includes("Urlaub")).length === 5, "fünf Urlaubs-Tage (Mo–Fr) als eigene Einträge");
  ok(summaries.filter((s) => s.includes("Arbeit")).length === 1, "die Arbeits-Serie bleibt ein einziger Eintrag");
  ok(withSub.includes("DTSTART:20260810T080000"), "der Ersatz beginnt zur Uhrzeit des Originals");
  ok(withSub.includes("DTEND:20260810T170000"), "…und endet zur Uhrzeit des Originals");
  ok(!withSub.includes("T090000"), "die eigene Uhrzeit des Ersatz-Blocks (09:00) taucht nirgends auf");
  ok(withSub.includes("EXDATE:20260810T080000"), "die Serie lässt die Tage weiter aus (kein Doppel-Eintrag)");
  const uids = [...withSub.matchAll(/UID:(.+)/g)].map((m) => m[1].trim());
  ok(new Set(uids).size === uids.length, "jeder Eintrag hat seine eigene Kennung");

  // Der Ersatz-Block selbst hat keine Wochentage → keine eigene Serie.
  ok(!/UID:block-tb-vac@/.test(withSub), "ein reiner Ersatz-Block bringt keine eigene Serie mit");

  // Ausschnitt: liegt nur ein Teil des Urlaubs im Ausfuhr-Zeitraum, kommt auch
  // nur dieser Teil mit — nichts außerhalb der Grenzen.
  const clipped = generateIcs({
    ownEvents: [], spaceEvents: [], birthdays: [], blocks: [swapped, vacation],
    contentTypes: new Set(["blocks"]),
    selectedLayerIds: new Set([PERSONAL_LAYER_ID]),
    rangeStart: "2026-08-01", rangeEnd: "2026-08-12",
  });
  const clippedDays = [...clipped.matchAll(/UID:blocksub-[^@]*-(\d{4}-\d{2}-\d{2})@/g)].map((m) => m[1]);
  ok(clippedDays.join() === "2026-08-10,2026-08-11,2026-08-12", "nur die Tage im Ausfuhr-Zeitraum");

  // Toter Verweis: kein Zusatz-Eintrag, und die Serie lässt die Tage trotzdem aus.
  const deadIcs = exportIcs([dangling]);
  ok(!deadIcs.includes("blocksub-"), "gelöschter Ersatz → kein Eintrag");
  ok(deadIcs.includes("EXDATE:20260810T080000"), "…die Tage bleiben trotzdem ausgelassen");
}

console.log("Nicht stören folgt dem Ersatz (5.10.5)");
{
  // `getActiveBlockDND` liest die Blöcke aus dem Geräte-Speicher — hier ein
  // Mini-Speicher, damit der Lauf ohne Browser auskommt.
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  const { getActiveBlockDND } = await import("../src/app/lib/block-dnd.ts");
  const put = (blocks) => store.set("aregoland_calendar_time_blocks", JSON.stringify(blocks));
  // Mittwoch, 12.08.2026, 10:00 — mitten im Arbeits-Fenster und im Urlaub.
  const imUrlaub = new Date(2026, 7, 12, 10, 0, 0);
  const davor = new Date(2026, 7, 5, 10, 0, 0);

  put([work]);
  ok(getActiveBlockDND(davor)?.blockName === "Arbeit", "normaler Tag: Nicht-stören des Blocks greift");
  ok(getActiveBlockDND(imUrlaub) === null, "Urlaubs-Tag ohne Ersatz: kein Block, kein Nicht-stören");

  // Ersatz OHNE Nicht-stören → an dem Tag stört nichts mehr, obwohl „Arbeit" es täte.
  put([swapped, vacation]);
  ok(getActiveBlockDND(imUrlaub) === null, "Ersatz ohne Nicht-stören: das Handy bleibt normal");
  ok(getActiveBlockDND(davor)?.blockName === "Arbeit", "…außerhalb des Urlaubs unverändert");

  // Ersatz MIT eigenem Nicht-stören → seine Regel gilt, nicht die des Originals.
  const quietVacation = {
    ...vacation,
    doNotDisturb: { enabled: true, allowedContacts: ["dev-oma"], notificationMode: "vibration" },
  };
  put([swapped, quietVacation]);
  const aktiv = getActiveBlockDND(imUrlaub);
  ok(aktiv?.blockName === "Urlaub", "der Ersatz ist der aktive Block");
  ok(aktiv?.mode === "vibration", "sein Modus gilt (statt „silent\" vom Original)");
  ok(aktiv?.whitelist.join() === "dev-oma", "seine Ausnahme-Liste gilt");
  ok(aktiv?.blockId === "tb-vac", "gemeldet wird die ID des echten Ersatz-Blocks");
}

if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) fehlgeschlagen`);
  process.exit(1);
}
console.log("\nalle Prüfungen bestanden");
