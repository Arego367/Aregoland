// Smoke-Test: keine feste Zahl in einer Zahlform.
//
// Der Fehler, den dieser Test festhält: in der Einzahl-Form stand die Ziffer
// fest im Text statt im Platzhalter — `diary.entriesSummary_one` = „1 Eintrag",
// `kreis.memberCount_one` = „1 Mitglied". Auf Deutsch fällt das nie auf, weil
// die Einzahl-Form dort GENAU die 1 meint. In sechs Sprachen meint sie mehr:
// Kroatisch, Litauisch, Lettisch, Russisch und Ukrainisch nehmen sie für jede
// Zahl auf 1 außer 11 (21, 31, 41 …), Slowenisch für 1, 101, 201. Dort stand
// bei 21 Einträgen wörtlich „1 zapis" auf dem Schirm.
//
// Warum es vorher keine Prüfung gefunden hat: unsere Sprach-Prüfungen zählen,
// ob ein Text FEHLT. Hier fehlt nichts und die Übersetzung ist grammatisch
// richtig — nur die Zahl darin ist falsch. Und es wächst nach: die Ziffer steht
// in der deutschen Quelle, aus der übersetzt wird, also schreibt der nächste
// Sprach-Durchgang sie wieder mit ab.
//
// Der Test prüft darum zweimal, an zwei verschiedenen Stellen:
//
//   Regel 1 (Dateien) — greift SOFORT, auch in der Quelle. Eine Zahlform darf
//     keine alleinstehende Ziffer tragen, wenn irgendeine Form desselben
//     Textes zählt. Das ist die Regel, die die deutsche Quelle
//     abfängt: tippt jemand wieder „1 Eintrag" nach `de.json`, wird es hier
//     rot, lange bevor die Ziffer in 26 Übersetzungen weitergereicht ist.
//
//   Regel 2 (Laufzeit) — greift, was auf dem Schirm steht. Was `t()` liefert,
//     darf keine andere Zahl zeigen als die eingegebene. Das ist das Versprechen
//     des Deckblatts wörtlich und fängt auch, was Regel 1 nicht sieht (etwa
//     einen falschen Zahl-Platzhalter oder eine Ziffer, die an einem Wort
//     klebt). Gemessen wird am echten Modul der App, also NACH dem Auffüllen
//     der fehlenden Formen aus 0.26 — sonst prüfte der Test einen Zustand, den
//     kein Nutzer je sieht.
//
// Ausgeschriebene Zahlen („Entrata waħda", „Auf einem Gerät") fängt keine der
// beiden Regeln, und das ist Absicht: in den meisten Sprachen ist der Satz so
// richtig, und wo er es nicht ist, hilft nur Umformulieren — das ist
// Übersetzungsarbeit und läuft über den Wartungs-Loop.
//
// Ausnahmen stehen in AUSNAHMEN, je mit Grund und je auf die eine Zahl
// beschränkt, die dort richtig ist — die Anzahl selbst bleibt geprüft. Heute ist
// es genau eine: die 7 in „{{count}} von 7 Tagen gewählt".
//
// Läuft als:  npx tsx tests/plural-hardcoded-number.smoke.mjs
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const SPRACHEN = [
  "ar", "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu",
  "it", "lt", "lv", "mt", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk",
];
const SUFFIXE = ["_zero", "_one", "_two", "_few", "_many", "_other"];

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// Ausnahmen — je Basis-Schlüssel, und nur für die Zahlen, die dort fest stehen
// dürfen. Gilt in allen Sprachen: dass die Woche sieben Tage hat, ist keine
// Eigenschaft der Übersetzung. Die Anzahl selbst bleibt geprüft — eine feste 1
// in demselben Text wird weiter rot.
const AUSNAHMEN = new Map([
  ["calendar.recurWeekdaysSummary", { zahlen: [7], grund: "Der Text lautet: soundso viele von 7 Tagen gewählt. Die Woche hat sieben Tage — das ist die Bezugsgröße, nicht die Anzahl, und sie ändert sich mit keiner Zahl und in keiner Sprache." }],
]);

// Eine Zahl, die für sich allein steht: kein Buchstabe und keine weitere Ziffer
// davor oder danach. „fehlende-medien.txt" und „P2P" sind damit keine Zahlen,
// „21" in „21 zapis" schon.
//
// Tausender-Trenner gehören zur Zahl. `{{count, number}}` (die `birthday.*`-
// Texte) schiebt die Zahl durch `Intl.NumberFormat`, und die setzt je nach
// Sprache ein Zeichen zwischen die Dreiergruppen: „1,001", „1 001", „1.001".
// Ohne diese Gruppe zerfiele 1001 in die zwei Zahlen 1 und 001 — und der Test
// meldete 684 Fehler, die keine sind.
// Trenner ausgeschrieben statt als unsichtbares Zeichen — sonst kann sie
// keiner lesen und keiner nachprüfen: Punkt, Komma, normales Leerzeichen,
// geschütztes (U+00A0), schmales geschütztes (U+202F), schmales (U+2009),
// Ziffern-Leerzeichen (U+2007).
const TRENNER = "[.,\\u0020\\u00A0\\u202F\\u2009\\u2007]";
const ZAHL = new RegExp(`(?<![\\p{L}\\p{N}])\\d+(?:${TRENNER}\\d{3})*(?![\\p{L}\\p{N}])`, "gu");
const zahlWert = (token) => Number(token.replace(/[^0-9]/g, ""));
const erlaubt = (basis, token) => (AUSNAHMEN.get(basis)?.zahlen ?? []).includes(zahlWert(token));
// Platzhalter fliegen vor dem Zählen raus: `{{size}}` steht für „3 MB" und
// brächte eine Zahl mit, die nichts mit der Anzahl zu tun hat.
const ohnePlatzhalter = (s) => s.replace(/\{\{[^}]*\}\}/g, "");

const flach = (o, p = "") => {
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    const key = p ? `${p}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) Object.assign(out, flach(v, key));
    else out[key] = v;
  }
  return out;
};

const roh = {};
for (const lng of SPRACHEN) {
  roh[lng] = flach(JSON.parse(readFileSync(path.join(root, `src/i18n/locales/${lng}.json`), "utf8")));
}

// Ein Text ist eine „Zahlform", wenn er eine der sechs Endungen trägt UND
// irgendeine Form desselben Textes einen Platzhalter benutzt. Die zweite
// Bedingung trennt echte Zähl-Texte von Endungen, die zufällig so heißen.
//
// Gesucht wird **irgendein** `{{…}}`, nicht `{{count}}` — und mitgelesen wird
// auch der Eintrag ganz **ohne** Endung. Beides ist teuer erkauft: eine engere
// Fassung („eine Geschwister-Form enthält `{{count}}`") ließ vier echte Fehler
// durch. `birthday.*` schreibt die Zahl als `{{count, number}}`,
// `groupProfile.memberCount` als `{{n}}`, `restore.groupAmount` als
// `{{items}}` — alle drei wären übersprungen worden. Und `calendar.*Summary`
// hält die Zahl im endungslosen Eintrag („{{count}} Tage") und überschreibt nur
// die Einzahl („1 Tag"): dort steckte die feste Eins genau in der Form, die die
// engere Fassung nicht mehr angesehen hätte.
function zahlformen(bundle) {
  const treffer = [];
  for (const [k, v] of Object.entries(bundle)) {
    if (typeof v !== "string") continue;
    const suffix = SUFFIXE.find((s) => k.endsWith(s));
    if (!suffix) continue;
    const basis = k.slice(0, -suffix.length);
    const verwandte = [basis, ...SUFFIXE.map((s) => basis + s)].filter((x) => typeof bundle[x] === "string");
    if (verwandte.some((x) => /\{\{[^}]*\}\}/.test(bundle[x]))) treffer.push({ key: k, basis, wert: v });
  }
  return treffer;
}

// ===== Regel 1: keine feste Ziffer in einer Zahlform (Datei-Ebene) ==========
// Fängt die Quelle. Läuft über ALLE 27 Sprachen, nicht nur über die sechs, in
// denen der Fehler sichtbar wird: eine Ziffer, die heute in `de.json` steht,
// ist morgen in 26 Übersetzungen, und dann ist es Fleißarbeit statt einer
// Zeile. Deutsch und Englisch gehören ausdrücklich dazu.
let basenGesamt = 0;
const feste = [];
for (const lng of SPRACHEN) {
  const formen = zahlformen(roh[lng]);
  basenGesamt += formen.length;
  for (const { key, basis, wert } of formen) {
    const ziffern = (ohnePlatzhalter(wert).match(ZAHL) ?? []).filter((z) => !erlaubt(basis, z));
    if (ziffern.length > 0) feste.push(`${lng} ${key} = ${JSON.stringify(wert)} (feste Zahl: ${ziffern.join(", ")})`);
  }
}
for (const f of feste) console.error(`     ! ${f}`);
ok(feste.length === 0, `keine Zahlform trägt eine feste Ziffer (${feste.length} gefunden)`);
ok(basenGesamt > 2000, `es wurden überhaupt Zahlformen gefunden (${basenGesamt} über 27 Sprachen)`);

// Der Test darf nicht still leerlaufen, wenn sich die Schlüssel-Namen ändern:
// diese beiden waren die Fundstelle und müssen als Zahlform erkannt werden.
const deFormen = new Set(zahlformen(roh.de).map((f) => f.key));
ok(deFormen.has("diary.entriesSummary_one"), "diary.entriesSummary_one wird als Zahlform erkannt");
ok(deFormen.has("kreis.memberCount_one"), "kreis.memberCount_one wird als Zahlform erkannt");

// ===== Regel 2: keine falsche Zahl auf dem Schirm (Laufzeit) ================
// Das echte Modul der App, damit das Auffüllen der fehlenden Formen (0.26) mit
// drin ist. Die Zahlen decken die Grenzen der CLDR-Regeln ab: 11–19 (wo die
// Einzahl-Form gerade NICHT gilt), jede Zahl auf 1 bis 31/41/51, dazu 101/201
// für Slowenisch und ein paar vierstellige.
const i18n = (await import("../src/i18n/i18n.ts")).default;

const ZAHLEN = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  21, 22, 23, 25, 30, 31, 41, 51, 100, 101, 102, 103, 105, 111, 112, 121, 122,
  200, 201, 1001, 1011, 1021,
];

const alleBasen = new Set();
for (const lng of SPRACHEN) for (const { basis } of zahlformen(roh[lng])) alleBasen.add(basis);

let proben = 0;
const falsch = [];
for (const lng of SPRACHEN) {
  await i18n.changeLanguage(lng);
  for (const basis of alleBasen) {
    for (const n of ZAHLEN) {
      const text = i18n.t(basis, { count: n });
      if (typeof text !== "string") continue;
      proben++;
      // Verglichen wird der ZAHLWERT, nicht die Schreibweise: „1 001" und
      // „1,001" sind dieselbe Zahl wie 1001, nur anders gesetzt.
      const fremd = (ohnePlatzhalter(text).match(ZAHL) ?? []).filter((z) => zahlWert(z) !== n && !erlaubt(basis, z));
      if (fremd.length > 0) falsch.push(`${lng} ${basis} bei ${n} zeigt ${fremd.join(", ")} → ${JSON.stringify(text)}`);
    }
  }
}
for (const f of falsch.slice(0, 40)) console.error(`     ! ${f}`);
if (falsch.length > 40) console.error(`     … und ${falsch.length - 40} weitere`);
ok(falsch.length === 0, `kein Text zeigt eine andere Zahl als die eingegebene (${falsch.length} von ${proben} Proben)`);
ok(proben > 50000, `es wurde wirklich gemessen (${proben} Proben)`);

// Die Gegenprobe zur Gegenprobe: die Zahl-Erkennung muss den alten Fehler
// überhaupt sehen können. Ohne das könnte ZAHL still zu einem Muster verkommen,
// das nie greift, und der Test wäre grün, weil er nichts mehr prüft.
const alterFehler = ohnePlatzhalter("1 zapis").match(ZAHL);
ok(alterFehler?.length === 1 && alterFehler[0] === "1", "die Zahl-Erkennung findet die alte feste Eins (1 zapis)");
ok(ohnePlatzhalter("{{count}} zapis").match(ZAHL) === null, "…und hält den Platzhalter für keine Zahl");
ok(ohnePlatzhalter("fehlende-medien.txt").match(ZAHL) === null, "…und einen Dateinamen für keine Zahl");
// Der Tausender-Trenner trägt Regel 2: bricht die Zeichenklasse, zerfällt jede
// vierstellige Zahl in zwei und der Test meldet Hunderte Fehler, die keine sind.
// Jeder Trenner einzeln, per Escape geschrieben — als sichtbares Zeichen waere
// nicht nachpruefbar, welcher gemeint ist.
for (const sep of ["\u0020", "\u00A0", "\u202F", "\u2009", "\u2007", ",", "."]) {
  const treffer = `1${sep}001`.match(ZAHL);
  ok(treffer?.length === 1 && zahlWert(treffer[0]) === 1001,
    `1${sep}001 (Trenner U+${sep.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}) wird als EINE Zahl 1001 gelesen`);
}
for (const [text, erwartet] of [["1001", 1001], ["21", 21], ["7", 7]]) {
  const treffer = text.match(ZAHL);
  ok(treffer?.length === 1 && zahlWert(treffer[0]) === erwartet, `${text} wird als eine Zahl ${erwartet} gelesen`);
}

// Jede Ausnahme braucht einen Grund — sonst ist sie später nicht von einem
// übersehenen Fehler zu unterscheiden.
let ohneGrund = 0;
for (const [k, e] of AUSNAHMEN) {
  const gut = Array.isArray(e?.zahlen) && e.zahlen.length > 0 && e.zahlen.every((z) => Number.isInteger(z))
    && typeof e?.grund === "string" && e.grund.trim().length >= 20;
  if (!gut) { ohneGrund++; console.error(`     ! Ausnahme unvollständig (Zahlen + Begründung nötig): ${k}`); }
}
ok(ohneGrund === 0, "jede Ausnahme nennt ihre Zahlen und trägt eine Begründung");

// …und sie muss noch gebraucht werden. Eine Ausnahme, die nichts mehr abdeckt,
// ist nur noch ein Loch, das keiner bemerkt: sie stünde weiter da und ließe
// eine feste Zahl durch, sobald der Text wieder eine bekommt.
let toteAusnahmen = 0;
for (const [basis, e] of AUSNAHMEN) {
  const gebraucht = SPRACHEN.some((lng) => zahlformen(roh[lng])
    .some((f) => f.basis === basis && e.zahlen.some((z) => (ohnePlatzhalter(f.wert).match(ZAHL) ?? []).includes(String(z)))));
  if (!gebraucht) { toteAusnahmen++; console.error(`     ! Ausnahme deckt nichts mehr ab, bitte streichen: ${basis}`); }
}
ok(toteAusnahmen === 0, "keine Ausnahme ist verwaist");

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ${basenGesamt} Zahlformen geprüft, ${proben} Proben gerendert`);
process.exit(fail === 0 ? 0 : 1);
