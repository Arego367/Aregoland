// Smoke-Test für den Profil-Geburtstag (src/app/lib/birthday.ts, 4 Menschen Modul.md 4.66).
//
// Abgesichert:
//   • Daten-Sparsamkeit: abgewählte Teile verlassen das Gerät NICHT. Das ist
//     eine Zusage an den Nutzer, kein Anzeige-Detail — der Empfänger blendet
//     nichts aus, er bekommt es gar nicht erst. Fällt diese Prüfung, teilt
//     jemand sein Geburtsjahr, obwohl er es abgewählt hat.
//   • Die Übersetzung der alten festen Stufen (`full`/`monthday`/`month`/`day`)
//     auf die freien Schalter. Ohne sie stünde jedes Bestandsprofil auf der
//     Voreinstellung „alles an" und teilte plötzlich mehr als eingestellt.
//   • Prüfung eingehender Formen: ein Peer kann beliebiges JSON schicken.
//   • Die Kombinationen, die es mit den vier festen Stufen nie gab
//     (nur Jahr, Monat+Jahr, Tag+Jahr).
//
// Läuft als:  npx tsx tests/birthday.smoke.mjs

import {
  reduceBirthday,
  readBirthdayParts,
  readAgeUnits,
  legacyPrecisionFor,
  sanitizeSharedBirthday,
  visibleAgeUnits,
  partsAllowAge,
  hasAge,
  computeAge,
  formatBirthdayFragment,
  AGE_UNITS,
} from "../src/app/lib/birthday.ts";

let pass = 0;
let fail = 0;
const ok = (cond, name) => {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.error(`  FAIL: ${name}`);
  }
};
const eq = (actual, expected, name) => {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  ok(a === e, `${name}\n    erwartet: ${e}\n    bekommen: ${a}`);
};

const ALL = { day: true, month: true, year: true };
const NONE_UNITS = [];

// ===== 1. Daten-Sparsamkeit: was NICHT rausgeht =====

const noYear = reduceBirthday("1985-03-15", { day: true, month: true, year: false }, AGE_UNITS);
ok(noYear.year === undefined, "Jahr abgewählt → das Jahr reist nicht mit");
ok(!("year" in noYear), "Jahr abgewählt → der Schlüssel fehlt ganz (nicht undefined-Feld)");
eq(noYear, { month: 3, day: 15 }, "Tag+Monat ohne Jahr");

eq(reduceBirthday("1985-03-15", { day: false, month: true, year: false }, AGE_UNITS),
  { month: 3 }, "nur Monat");
eq(reduceBirthday("1985-03-15", { day: true, month: false, year: false }, AGE_UNITS),
  { day: 15 }, "nur Tag");
eq(reduceBirthday("1985-03-15", { day: false, month: false, year: true }, AGE_UNITS),
  { year: 1985 }, "nur Jahr — mit den festen Stufen unerreichbar");
eq(reduceBirthday("1985-03-15", { day: false, month: true, year: true }, AGE_UNITS),
  { year: 1985, month: 3 }, "Monat+Jahr — mit den festen Stufen unerreichbar");

ok(reduceBirthday("1985-03-15", { day: false, month: false, year: false }, AGE_UNITS) === null,
  "kein Teil an → null, das Feld fehlt im Snapshot (Withdraw-Flow räumt beim Empfänger auf)");
ok(reduceBirthday("quatsch", ALL, AGE_UNITS) === null, "ungültiges Datum → null");
ok(reduceBirthday("1985-13-15", ALL, AGE_UNITS) === null, "Monat 13 → null");

// ===== 2. Alters-Einheiten reisen nur mit, wenn ein Alter berechenbar ist =====

const full = reduceBirthday("1985-03-15", ALL, ["years", "days"]);
eq(full, { year: 1985, month: 3, day: 15, ageUnits: ["years", "days"] },
  "volles Datum → Einheiten reisen mit");

const partial = reduceBirthday("1985-03-15", { day: true, month: true, year: false }, ["years", "days"]);
ok(partial.ageUnits === undefined,
  "ohne volles Datum ist kein Alter berechenbar → Einheiten-Wahl reist nicht mit");

eq(reduceBirthday("1985-03-15", ALL, NONE_UNITS),
  { year: 1985, month: 3, day: 15, ageUnits: [] },
  "keine Einheit gewählt → leere Liste (echte Wahl: Datum ohne Alter)");

eq(reduceBirthday("1985-03-15", ALL, ["seconds", "years"]).ageUnits, ["years", "seconds"],
  "Einheiten kommen in kanonischer Reihenfolge, nicht in Aufrufer-Reihenfolge");

// ===== 3. Übersetzung der alten festen Stufen =====

eq(readBirthdayParts({ birthdayPrecision: "full" }), ALL, "alt `full` → alle drei an");
eq(readBirthdayParts({ birthdayPrecision: "monthday" }), { day: true, month: true, year: false },
  "alt `monthday` → Tag+Monat, Jahr bleibt aus");
eq(readBirthdayParts({ birthdayPrecision: "month" }), { day: false, month: true, year: false },
  "alt `month` → nur Monat");
eq(readBirthdayParts({ birthdayPrecision: "day" }), { day: true, month: false, year: false },
  "alt `day` → nur Tag");

// Der Kern-Fallstrick: wer „Tag und Monat" eingestellt hatte, darf nach dem
// Update nicht plötzlich sein Geburtsjahr teilen.
ok(readBirthdayParts({ birthdayPrecision: "monthday" }).year === false,
  "Bestandsprofil ohne Jahr behält sein Jahr für sich");

eq(readBirthdayParts({}), ALL, "ohne jede Angabe → alle an (die frühere Voreinstellung `full`)");
eq(readBirthdayParts(null), ALL, "kein Profil → alle an");
eq(readBirthdayParts({ birthdayPrecision: "quatsch" }), ALL, "unbekannte alte Stufe → alle an");

// Der Rückweg: ein altes Gerät schickt die Stufe unverändert zurück. Für `none`
// darf das NICHT in „alles an" laufen — sonst ginge das Jahr über die Bande
// eines alten Geräts doch noch raus.
eq(readBirthdayParts({ birthdayPrecision: "none" }), { day: false, month: false, year: false },
  "`none` vom alten Gerät zurück → nichts teilen, nicht alles");

// Neue Form gewinnt über die alte.
eq(readBirthdayParts({ birthdayPrecision: "full", birthdayParts: { day: true, month: false, year: false } }),
  { day: true, month: false, year: false }, "neue Auswahl schlägt die alte Stufe");
eq(readBirthdayParts({ birthdayParts: {} }), { day: false, month: false, year: false },
  "leere neue Auswahl heißt nichts teilen — nicht „alles an\"");
eq(readBirthdayParts({ birthdayParts: { day: "ja", month: 1, year: null } }),
  { day: false, month: false, year: false }, "nur echtes true zählt");

// Idempotent: zweimal lesen ändert nichts.
const once = readBirthdayParts({ birthdayPrecision: "monthday" });
eq(readBirthdayParts({ birthdayParts: once }), once, "übersetzt gespeichert und wieder gelesen → gleich");

// ===== 3b. Rückübersetzung für Geräte mit älterer App =====
//
// `own-profile-sync` schickt das Profil an ALLE eigenen Geräte, auch an eine
// ältere App. Die liest nur `birthdayPrecision`. Fehlte das Feld, fiele sie auf
// ihre Voreinstellung `full` zurück und teilte das Jahr — fail-open bei genau
// dem Datum, das hier geschützt gehört. Nachgeprüft gegen die 0.0.30-Fassung:
// eine unbekannte Stufe lässt deren `reduceBirthday` durchfallen (undefined),
// sie teilt dann gar nichts.

eq(legacyPrecisionFor({ day: true, month: true, year: true }), "full", "alle drei → alt teilt alle drei");
eq(legacyPrecisionFor({ day: true, month: true, year: false }), "monthday",
  "Tag+Monat → alt teilt Tag+Monat, NICHT das Jahr");
eq(legacyPrecisionFor({ day: false, month: true, year: false }), "month", "nur Monat → alt teilt nur Monat");
eq(legacyPrecisionFor({ day: true, month: false, year: false }), "day", "nur Tag → alt teilt nur Tag");

// Kombinationen, die keine alte Stufe genau trifft: lieber zu wenig zeigen.
eq(legacyPrecisionFor({ day: false, month: true, year: true }), "month",
  "Monat+Jahr → alt zeigt nur den Monat (Teilmenge), nie das Jahr obendrauf");
eq(legacyPrecisionFor({ day: true, month: false, year: true }), "day",
  "Tag+Jahr → alt zeigt nur den Tag (Teilmenge)");
eq(legacyPrecisionFor({ day: false, month: false, year: true }), "none",
  "nur Jahr → keine alte Stufe kann das → alt teilt gar nichts");
eq(legacyPrecisionFor({ day: false, month: false, year: false }), "none",
  "nichts teilen → alt teilt auch nichts");

// Der Kern: was die alte Stufe freigibt, darf NIE mehr sein als die Auswahl.
const LEGACY_SHOWS = {
  full: { day: true, month: true, year: true },
  monthday: { day: true, month: true, year: false },
  month: { day: false, month: true, year: false },
  day: { day: true, month: false, year: false },
  none: { day: false, month: false, year: false },
};
for (const day of [false, true]) {
  for (const month of [false, true]) {
    for (const year of [false, true]) {
      const parts = { day, month, year };
      const shows = LEGACY_SHOWS[legacyPrecisionFor(parts)];
      const name = `[${[day && "Tag", month && "Monat", year && "Jahr"].filter(Boolean).join("+") || "nichts"}]`;
      ok(!shows.year || year, `${name}: altes Gerät zeigt das Jahr nur, wenn es freigegeben ist`);
      ok(!shows.month || month, `${name}: altes Gerät zeigt den Monat nur, wenn er freigegeben ist`);
      ok(!shows.day || day, `${name}: altes Gerät zeigt den Tag nur, wenn er freigegeben ist`);
    }
  }
}

// Rundlauf: was die Rückübersetzung schreibt, muss der Leser wieder verstehen.
for (const precision of ["full", "monthday", "month", "day"]) {
  const parts = readBirthdayParts({ birthdayPrecision: precision });
  eq(legacyPrecisionFor(parts), precision, `Rundlauf über die alte Stufe „${precision}"`);
}

// ===== 4. Alters-Einheiten aus dem Profil lesen =====

eq(readAgeUnits({}), [...AGE_UNITS], "ohne Angabe → alle Einheiten (so sah es vorher aus)");
eq(readAgeUnits({ birthdayAgeUnits: [] }), [], "leere Liste ist eine echte Wahl: kein Alter");
eq(readAgeUnits({ birthdayAgeUnits: ["days", "years"] }), ["years", "days"],
  "Reihenfolge wird kanonisiert");
eq(readAgeUnits({ birthdayAgeUnits: ["days", "quatsch", 5] }), ["days"], "Unbekanntes fliegt raus");
eq(readAgeUnits({ birthdayAgeUnits: "days" }), [...AGE_UNITS], "kein Array → Voreinstellung");

// ===== 5. Eingehende Formen prüfen (fremdes Gerät, ungeprüftes JSON) =====

ok(sanitizeSharedBirthday(null) === null, "null → null");
ok(sanitizeSharedBirthday("15.3.") === null, "String → null");
ok(sanitizeSharedBirthday({}) === null, "leeres Objekt → null");
ok(sanitizeSharedBirthday({ month: 99 }) === null, "Monat 99 → raus (liefe beim Formatieren still über)");
ok(sanitizeSharedBirthday({ day: -5 }) === null, "negativer Tag → raus");
ok(sanitizeSharedBirthday({ month: 3.5 }) === null, "krumme Zahl → raus");
eq(sanitizeSharedBirthday({ month: 3, day: 99 }), { month: 3 }, "Teil-Müll: nur der kaputte Teil fliegt raus");
eq(sanitizeSharedBirthday({ year: 1985, month: 3, day: 15, gift: "böse" }),
  { year: 1985, month: 3, day: 15 }, "Fremdfelder werden nicht übernommen");
eq(sanitizeSharedBirthday({ year: 1985, month: 3, day: 15, ageUnits: "böse" }),
  { year: 1985, month: 3, day: 15 }, "kaputte Einheiten-Liste → weg statt in die Anzeige");
eq(sanitizeSharedBirthday({ year: 1985, month: 3, day: 15, ageUnits: ["days", "hack"] }),
  { year: 1985, month: 3, day: 15, ageUnits: ["days"] }, "unbekannte Einheit fliegt raus");
eq(sanitizeSharedBirthday({ month: 3, ageUnits: ["days"] }), { month: 3 },
  "Einheiten ohne volles Datum → weg (kein Alter berechenbar)");

// ===== 6. Anzeige-Einheiten beim Empfänger =====

eq(visibleAgeUnits({ year: 1985, month: 3, day: 15 }), [...AGE_UNITS],
  "Absender ohne Einheiten-Wahl → alle zeigen (sieht aus wie vorher)");
eq(visibleAgeUnits({ year: 1985, month: 3, day: 15, ageUnits: [] }), [], "leere Wahl → keine Einheit");
eq(visibleAgeUnits({ year: 1985, month: 3, day: 15, ageUnits: ["seconds", "years"] }), ["years", "seconds"],
  "kanonische Reihenfolge, nicht die des Absenders");

// Gespeicherte Stände von vor der Empfangs-Prüfung können alles tragen. Auf
// einer Zahl gäbe `.includes` einen Absturz beim Öffnen des Kontakts.
eq(visibleAgeUnits({ year: 1985, month: 3, day: 15, ageUnits: 123 }), [...AGE_UNITS],
  "Zahl statt Liste → alle Einheiten statt Absturz");
eq(visibleAgeUnits({ year: 1985, month: 3, day: 15, ageUnits: "days" }), [...AGE_UNITS],
  "String statt Liste → alle Einheiten statt Buchstaben-Salat");

// ===== 7. Alter nur bei vollem Datum =====

ok(partsAllowAge(ALL) === true, "alle drei Teile → Alter berechenbar");
ok(partsAllowAge({ day: true, month: true, year: false }) === false, "ohne Jahr kein Alter");
ok(partsAllowAge({ day: false, month: true, year: true }) === false, "ohne Tag kein Alter");
ok(hasAge({ year: 1985, month: 3, day: 15 }) === true, "volle Form hat ein Alter");
ok(hasAge({ month: 3, day: 15 }) === false, "Form ohne Jahr hat kein Alter");

// ===== 8. Alters-Rechnung =====

const birth = new Date(1985, 2, 15).getTime();
const age = computeAge(birth, new Date(1985, 2, 16).getTime());
eq(age.years, 0, "einen Tag alt → 0 Jahre");
eq(age.totalDays, 1, "einen Tag alt → 1 Tag");
eq(computeAge(birth, new Date(2026, 2, 14).getTime()).years, 40, "Tag vor dem Geburtstag → noch 40");
eq(computeAge(birth, new Date(2026, 2, 15).getTime()).years, 41, "am Geburtstag → 41");
// „Zukunft" relativ zur echten Uhr — ein festes Jahr hier ist eine Zeitbombe: es
// kommt irgendwann an und die Prüfung wird von selbst rot (vorher stand `2030`).
ok(computeAge(Date.now() + 365 * 86_400_000, Date.now()) === null, "Datum in der Zukunft → kein Alter");

// ===== 9. Teil-Datum formatieren — auch die neuen Kombinationen =====

eq(formatBirthdayFragment({ month: 3, day: 15 }, "de-DE"), "15. März", "Tag+Monat");
eq(formatBirthdayFragment({ month: 3 }, "de-DE"), "März", "nur Monat");
eq(formatBirthdayFragment({ day: 15 }, "de-DE"), "15.", "nur Tag — mit Punkt, sonst läse es sich als Alter");
eq(formatBirthdayFragment({ year: 1985 }, "de-DE"), "1985", "nur Jahr");
eq(formatBirthdayFragment({ month: 3, year: 1985 }, "de-DE"), "März 1985", "Monat+Jahr");
eq(formatBirthdayFragment({}, "de-DE"), "", "nichts → leer");
ok(formatBirthdayFragment({ day: 15, year: 1985 }, "de-DE").includes("1985"),
  "Tag+Jahr ohne Monat nennt das Jahr");
ok(formatBirthdayFragment({ day: 15, year: 1985 }, "de-DE").includes("15"),
  "Tag+Jahr ohne Monat nennt den Tag");
eq(formatBirthdayFragment({ month: 2, day: 29 }, "de-DE"), "29. Februar",
  "29.02. ohne Jahr verrutscht nicht (Schaltjahr als Basis)");
eq(formatBirthdayFragment({ month: 3, day: 15 }, "en-GB"), "15 March", "englische Form");

console.log(`\n  ${pass} bestanden, ${fail} fehlgeschlagen\n`);
process.exit(fail === 0 ? 0 : 1);
