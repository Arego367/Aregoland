// Smoke-Test für die Uhrzeit in der App-Sprache (src/app/lib/clock-format.ts,
// 0 App Module.md 0.1.84, Aufgabe 2820).
//
// Abgesichert:
//   • Gespeichert wird die Maschinenform `HH:MM` (24 Stunden, ohne Locale) —
//     nicht die Schreibweise des Geräts.
//   • Angezeigt wird in der App-Sprache: Deutsch „23:50", Englisch „11:50 PM",
//     egal was das Gerät eingestellt hat.
//   • Alte Stempel aus der Zeit davor („11:50 PM", „23.50", „오후 11:50")
//     werden gelesen und ebenfalls in der App-Sprache geschrieben.
//   • Vor der Sprachwahl („boot") wirft nichts.
//
// Läuft als:  npx tsx tests/clock-format.smoke.mjs

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import i18n from "../src/i18n/i18n.ts";
import {
  appLocale, clockStamp, formatClock, formatClockStamp, formatDateTime, parseClockStamp,
} from "../src/app/lib/clock-format.ts";

let pass = 0;
let fail = 0;
const ok = (cond, name) => {
  if (cond) pass++;
  else { fail++; console.error(`  FAIL: ${name}`); }
};
const eq = (a, b, name) => ok(a === b, `${name}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
// `Intl` setzt in manchen Sprachen ein schmales Leerzeichen vor AM/PM.
const plain = (s) => s.replace(/[  ]/g, " ");

const late = new Date(2026, 9, 2, 23, 50);
const early = new Date(2026, 9, 2, 7, 5);

// ── Maschinenform ─────────────────────────────────────────────────────────────
eq(clockStamp(late), "23:50", "Stempel spät");
eq(clockStamp(early), "07:05", "Stempel früh");
eq(clockStamp(late.getTime()), "23:50", "Stempel aus Zahl");

// ── Vor der Sprachwahl ────────────────────────────────────────────────────────
ok(i18n.language === "boot", "Start steht auf boot");
ok(appLocale() !== "boot", "boot geht nie an Intl");
ok(formatClock(late).length > 0, "boot wirft nicht");

// ── App-Sprache Deutsch ───────────────────────────────────────────────────────
await i18n.changeLanguage("de");
eq(formatClock(late), "23:50", "de Uhrzeit");
eq(formatClockStamp("23:50"), "23:50", "de Stempel");
eq(formatClockStamp("11:50 PM"), "23:50", "de alter englischer Stempel");
eq(formatClockStamp("11:50 pm"), "23:50", "de klein pm");
eq(formatClockStamp("12:10 AM"), "00:10", "de Mitternacht");
eq(formatClockStamp("12:10 PM"), "12:10", "de Mittag");
eq(formatClockStamp("23.50"), "23:50", "de Punkt-Trenner");
eq(formatClockStamp("오후 11:50"), "23:50", "de koreanisch");
eq(formatClockStamp("下午11:50"), "23:50", "de chinesisch");

// ── App-Sprache Englisch ──────────────────────────────────────────────────────
await i18n.changeLanguage("en");
eq(plain(formatClock(late)), "11:50 PM", "en Uhrzeit");
eq(plain(formatClockStamp("23:50")), "11:50 PM", "en Stempel");
eq(plain(formatClockStamp("07:05")), "07:05 AM", "en früh");
ok(/PM/.test(formatDateTime(late, { dateStyle: "short", timeStyle: "short" })),
  "en Datum+Uhrzeit (Sicherheitsstatus, Update-Pflicht) folgt der App-Sprache");

// ── Unlesbares bleibt, wie es steht ───────────────────────────────────────────
eq(formatClockStamp(""), "", "leer");
eq(formatClockStamp(undefined), "", "undefined");
eq(formatClockStamp("۲۳:۰۵"), "۲۳:۰۵", "fremde Ziffern unverändert");
eq(parseClockStamp("25:00"), null, "Stunde 25");
eq(parseClockStamp("13:00 PM"), null, "13 PM");
eq(parseClockStamp("10:75"), null, "Minute 75");

// ── Kein fest verdrahtetes deutsches Datum mehr (2887d) ───────────────────────
// Ein `toLocale…String("de-DE")` schreibt Datum oder Uhrzeit unter jeder
// App-Sprache deutsch. Ausnahmen: die öffentlichen Seiten ohne Übersetzung —
// die Space-Seite (PublicSpace.tsx), „Echtheit prüfen" (EchtheitSeite.tsx) und
// das Melde-Fenster der Seite (PageReportWindow.tsx, 3400). Ihr ganzer Text ist
// deutsch, das Datum folgt dem Text.
const HARD_DE = /toLocale(?:Date|Time)?String\(\s*["']de-DE["']/;
const HARD_DE_OK = new Set([
  "src/app/components/PublicSpace.tsx",
  "src/app/components/EchtheitSeite.tsx",
  "src/app/components/PageReportWindow.tsx",
]);
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
});
for (const file of walk("src/app")) {
  if (HARD_DE_OK.has(file)) continue;
  ok(!HARD_DE.test(readFileSync(file, "utf8")), `fest „de-DE" in ${file}`);
}

console.log(`clock-format: ${pass} ok, ${fail} fehlgeschlagen`);
if (fail > 0) process.exit(1);
