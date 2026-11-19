// Was und wo in der System-Meldung fuer Termin, Aufgabe und Liste (4393,
// Aras 4393c: „es zeigt nie was und wo, nur z.B. Neues im Kreis").
//
// WAS ER HAELT:
//   1. Die Woerter nach der WIRKSAMEN Vorschau-Stufe (wie beim Chat):
//      `none` → nur die Sorte, `sender` → wer + Sorte, `full` → wer + Sorte + Titel.
//      Eine weitere Identitaet (3301) nennt keinen Namen, ein unbekannter
//      Absender auch nicht, ein leerer Titel faellt auf die Sorte zurueck.
//   2. Die Verdrahtung: die drei Empfangs-Zweige (Termin-Einladung, Aufgabe/
//      Listen-Eintrag, geteilte Liste) rufen `announceDayWake` mit der Weck-
//      Sorte, mit der der Absender weckt (DELIVERY_RULES `wake`) — Termin
//      `calendar`, Aufgabe UND Listen-Eintrag `task`, Liste `list`. Und
//      `firePushTrigger` reichert die Meldung an, BEVOR es nach der Web-
//      `Notification` fragt (die Android-Huelle hat keine).
//
// MUTANT (tests/mutants/tests/day-wake-notice.smoke.mjs.patch): die Stufe
// `full` ohne Titel → 1c rot.
//
// Laeuft als:  npx tsx tests/day-wake-notice.smoke.mjs
import { readFileSync } from "node:fs";

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`ok: ${msg}`); else { failed++; console.log(`FEHLER: ${msg}`); } };

// 4460c: the words are card 5's part `triggers`, in the cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { dayWakeNoticeText } = await import("../src/app/lib/push-triggers.ts");
const words = {
  "settings.notifToastNewCalendar": "Neuer Termin",
  "settings.notifToastNewTask": "Neue Aufgabe",
  "settings.notifToastNewListItem": "Neuer Listen-Eintrag",
  "settings.notifToastNewList": "Neue geteilte Liste",
};
const t = (k, v) => k === "settings.notifWakeWithTitle" ? `${v.what}: ${v.title}` : (words[k] ?? k);
const base = { senderName: "Anna", objectTitle: "Grillen am See", named: true };

let n = dayWakeNoticeText("calendar", { ...base, level: "none" }, t);
ok(n.title === "Neuer Termin" && n.body === undefined, `1a: Stufe none — nur die Sorte (${JSON.stringify(n)})`);
n = dayWakeNoticeText("calendar", { ...base, level: "sender" }, t);
ok(n.title === "Anna" && n.body === "Neuer Termin", `1b: Stufe sender — wer und die Sorte, kein Titel (${JSON.stringify(n)})`);
n = dayWakeNoticeText("calendar", { ...base, level: "full" }, t);
ok(n.title === "Anna" && n.body === "Neuer Termin: Grillen am See", `1c: Stufe full — wer, Sorte und Titel (${JSON.stringify(n)})`);
n = dayWakeNoticeText("listItem", { ...base, level: "full", named: false }, t);
ok(n.title === "Neuer Listen-Eintrag" && n.body === undefined, `1d: weitere Identitaet — kein Name, kein Titel (${JSON.stringify(n)})`);
n = dayWakeNoticeText("task", { ...base, level: "full", senderName: null }, t);
ok(n.title === "Neue Aufgabe" && n.body === undefined, `1e: unbekannter Absender — generisch (${JSON.stringify(n)})`);
n = dayWakeNoticeText("list", { ...base, level: "full", objectTitle: "  " }, t);
ok(n.title === "Anna" && n.body === "Neue geteilte Liste", `1f: leerer Titel — wer und die Sorte (${JSON.stringify(n)})`);

const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
ok(typeof de.settings?.notifWakeWithTitle === "string" && de.settings.notifWakeWithTitle.includes("{{what}}") && de.settings.notifWakeWithTitle.includes("{{title}}"),
   "1g: der deutsche Text settings.notifWakeWithTitle steht, mit {{what}} und {{title}}");

const handlers = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
ok(/announceDayWake\('calendar', 'calendar'/.test(handlers), "2a: die Termin-Einladung meldet sich als calendar");
ok(/announceDayWake\('task', isListItem \? 'listItem' : 'task'/.test(handlers), "2b: Aufgabe und Listen-Eintrag melden sich als task (dieselbe Zeile)");
ok(/announceDayWake\('list', 'list'/.test(handlers), "2c: die geteilte Liste meldet sich als list");
// 4454e: the rows are the core's (card 0 part `delivery`) — read from there, not from the source text.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { deliveryAsk } = await import("../src/app/lib/core/delivery-core.ts");
const coreRows = deliveryAsk({ q: "rules" });
const wakeOf = (row) => {
  const w = coreRows[row.replace(/"/g, "")]?.wake;
  return w?.via === "wakeup" ? w.kind : null;
};
ok(wakeOf('calendar') === "calendar" && wakeOf('task') === "task" && wakeOf('"task-list"') === "list",
   `2d: die Weck-Sorten der Zeilen stimmen mit der Anreicherung (calendar=${wakeOf('calendar')}, task=${wakeOf('task')}, task-list=${wakeOf('"task-list"')})`);
const triggers = readFileSync(new URL("../src/app/lib/push-triggers.ts", import.meta.url), "utf8");
const fire = triggers.slice(triggers.indexOf("export function firePushTrigger"));
ok(fire.indexOf("nativeEnrichWakeup(") > 0 && fire.indexOf("nativeEnrichWakeup(") < fire.indexOf('Notification.permission'),
   "2e: firePushTrigger reichert die Huellen-Meldung an, bevor es nach der Web-Notification fragt");

if (failed) { console.log(`\nday-wake-notice: ${failed} rot.`); process.exit(1); }
console.log("\nday-wake-notice: alles gruen.");
