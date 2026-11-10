// Ein Herz oder Kommentar zu einem Moment, der hier fehlt (4393u; Aras 4393c/q:
// Kreis-Sachen von seinem PC kamen bei den Kindern nie an, ohne dass ein Bericht
// sagte, warum).
//
// WAS ER HAELT:
//   1. Die Begruendung je Ursache: ein Bereichs-Paket nennt nur noch die zwei
//      Ursachen, die es haben kann (nicht belegt zugeordnet / Speichern), ein
//      Rueckzug zu einem Moment, der hier liegt, nur die Zuordnung — nicht mehr
//      ein Satz fuer drei Ursachen.
//   2. Der Empfaenger fragt nach: ein Herz und ein Kommentar, deren Moment hier
//      nicht liegt, schicken dem Absender ueber dieselbe Leitung die Moment-
//      Nachfrage (`moment_media_request`), einmal je Moment und Lauf — und die
//      Diagnose sagt ohne Inhalt, ob der Moment fehlt und ob der Absender belegt,
//      nur behauptet oder fremd ist.
//   3. Der Halter antwortet auch fuer einen Moment OHNE Medium (bisher nur mit
//      Medium) — sonst bliebe die Nachfrage fuer einen Text-Moment unbeantwortet.
//
// MUTANT (tests/mutants/tests/moment-ask-missing.smoke.mjs.patch): die Nachfrage
// im Herz-Zweig entfernt → 2a rot.
//
// Laeuft als:  npx tsx tests/moment-ask-missing.smoke.mjs
import { readFileSync } from "node:fs";

let failed = 0;
const ok = (c, m) => { if (c) console.log(`ok: ${m}`); else { failed++; console.log(`FEHLER: ${m}`); } };

const verdict = await import("../src/app/lib/receipt-verdict.ts");
const area = verdict.circleNotPlacedWhy("pinboard");
const revoke = verdict.circleNotPlacedWhy("moment-revoke");
ok(area.startsWith("[pinboard] ") && area.includes("belegt zugeordnet") && area.includes("Speichern") && !area.includes("Moment"),
   "1a: ein Bereichs-Paket nennt zwei Ursachen und keinen Moment");
ok(revoke.startsWith("[moment-revoke] ") && revoke.includes("Rückzug") && !revoke.includes("Speichern"),
   "1b: ein Rückzug nennt nur die Zuordnung");
ok(!("CIRCLE_NOT_PLACED_WHY" in verdict), "1c: der alte Drei-Ursachen-Satz ist weg");

const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
const block = (start) => { const i = src.indexOf(start); return i < 0 ? "" : src.slice(i, src.indexOf("\n    });", i)); };
const react = block("manager.onMomentReact(");
const comment = block("manager.onMomentComment(");
ok(/if \(!held\) askMissingMoment\(roomId, msg\?\.momentId\)/.test(react), "2a: ein Herz ohne Moment fragt den Absender nach dem Moment");
ok(/if \(!held\) askMissingMoment\(roomId, msg\?\.momentId\)/.test(comment), "2b: ein Kommentar ohne Moment fragt ebenso");
ok(/logReactionWaits\('Herz'/.test(react) && /logReactionWaits\('Kommentar'/.test(comment), "2c: beide schreiben die inhaltsfreie Diagnose-Zeile");
const ask = src.slice(src.indexOf("const askMissingMoment"), src.indexOf("const answerMomentMedia"));
ok(/askedMissingMoments\.has\(key\)/.test(ask) && /sendMomentMediaRequest\(roomId, \{ _t: 'moment_media_request', momentId \}\)/.test(ask),
   "2d: die Nachfrage geht einmal je Moment über dieselbe Leitung");
ok(!/askMissingMoment\(.*\)\s*;?\s*\n\s*return FILED/.test(react), "2e: ein abgelegtes Herz fragt nicht nach");

const answer = src.slice(src.indexOf("const answerMomentMedia"), src.indexOf("const answerMomentMedia") + 1200);
ok(/\(momentHasMedia\(moment\) && moment\.mediaSmall\)/.test(answer) && !/!momentHasMedia\(moment\) \|\|/.test(answer),
   "3a: der Halter antwortet auch für einen Moment ohne Medium");

if (failed) { console.log(`\nmoment-ask-missing: ${failed} rot.`); process.exit(1); }
console.log("\nmoment-ask-missing: alles gruen.");
