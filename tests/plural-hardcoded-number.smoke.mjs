// Smoke-Test: die Zahl in einer Zahlform stimmt — sie steht nicht fest im Text,
// und sie fehlt nicht.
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
// Der Test prüft darum dreimal, an drei verschiedenen Stellen:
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
//   Regel 3 (Dateien) — greift die Zahl, die GAR NICHT dasteht. Regel 1 und 2
//     fangen die falsche Zahl; „Auf einem Gerät" trägt keine, läuft an beiden
//     vorbei und sagt in Russisch bei 21 Geräten trotzdem „auf einem".
//     Mechanisch, ohne ein Wort Sprachkenntnis: eine Form, die auch für eine
//     Zahl größer 1 gilt, muss die Zahl nennen. Welche Formen weit sind, sagen
//     die CLDR-Regeln selbst — keine Sprach-Liste von Hand.
//
// Ausgeschriebene Zahlen („Entrata waħda") sind darum nur dort ein Fehler, wo
// die Form auch für mehr als eins gilt. In Maltesisch, Deutsch oder Finnisch
// meint `_one` genau die 1, der Satz ist richtig und bleibt unangetastet.
//
// Zwei Ausnahme-Listen, je mit Grund, jede mit zwei Prüfpunkten abgesichert
// (Begründung vorhanden; Ausnahme deckt noch etwas ab):
//   AUSNAHMEN — feste Zahlen, die richtig sind. Heute genau eine: die 7 in
//     „{{count}} von 7 Tagen gewählt", auf diese Zahl beschränkt.
//   AUSNAHMEN_OHNE_ZAHL — bekannte Verstöße gegen Regel 3, die nur mit
//     Sprachkenntnis zu beheben sind. Heute genau einer:
//     `settings.nestSafetyDevices`, liegt beim Wartungs-Loop.
//
// Läuft als:  npx tsx tests/plural-hardcoded-number.smoke.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { produktionsInstanz } from "./i18n-production-bundle.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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
warnPoint(feste.length === 0, `keine Zahlform trägt eine feste Ziffer (${feste.length} gefunden)`);
warnPoint(basenGesamt > 2000, `es wurden überhaupt Zahlformen gefunden (${basenGesamt} über 27 Sprachen)`);

// Der Test darf nicht still leerlaufen, wenn sich die Schlüssel-Namen ändern:
// diese beiden waren die Fundstelle und müssen als Zahlform erkannt werden.
const deFormen = new Set(zahlformen(roh.de).map((f) => f.key));
warnPoint(deFormen.has("diary.entriesSummary_one"), "diary.entriesSummary_one wird als Zahlform erkannt");
warnPoint(deFormen.has("kreis.memberCount_one"), "kreis.memberCount_one wird als Zahlform erkannt");

// ===== Regel 2: keine falsche Zahl auf dem Schirm (Laufzeit) ================
// Gemessen wird an den Bündeln, wie sie im Browser ankommen: beim Bauen aus der
// deutschen Quelle vervollständigt (Card 0.30) und mit aufgefüllten Zahlformen
// (Card 0.26). Sonst prüfte der Test einen Zustand, den kein Nutzer je sieht —
// ohne die Vervollständigung fielen alle Texte aus der Messung, die eine
// Übersetzung noch nicht hat (rund 800 je Sprache, Rückstand aus 840).
// Das App-Modul selbst lädt seit Card 0.30 nur EINE Sprache; die 27 auf einmal
// gibt es dort nicht mehr. Siehe tests/i18n-production-bundle.mjs.
//
// Die Zahlen decken die Grenzen der CLDR-Regeln ab: 11–19 (wo die Einzahl-Form
// gerade NICHT gilt), jede Zahl auf 1 bis 31/41/51, dazu 101/201 für Slowenisch
// und ein paar vierstellige.
const i18n = await produktionsInstanz(SPRACHEN);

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

// ===== Regel 3: eine weite Form MUSS die Zahl nennen (Datei-Ebene) =========
// Regel 1 und 2 fangen die falsche Zahl. Diese fängt die fehlende:
// `settings.nestSafetyDevices_one` = „Auf einem Gerät" trägt gar keine Ziffer,
// läuft an Regel 1 vorbei und zeigt in Russisch bei 21 Geräten trotzdem „auf
// einem Gerät". Regel 2 sieht es auch nicht — da steht ja keine falsche Zahl,
// da steht gar keine.
//
// Die Regel ist rein mechanisch, ohne ein Wort Sprachkenntnis: **eine Form, die
// auch für eine Zahl größer 1 gilt, muss die Zahl nennen.** Deutsch darf „Eine
// Datei" schreiben, weil `_one` dort nur die 1 meint; Russisch darf es nicht,
// weil `_one` dort auch 21 und 101 meint.
//
// WELCHE Formen weit sind, sagen die CLDR-Regeln selbst (`Intl.PluralRules`) —
// keine Sprach-Liste von Hand. Das ist dieselbe Überlegung wie beim Auffüllen in
// 0.26: leitet man es woanders her, laufen Regel und Wirklichkeit auseinander.
// Und es findet mehr als eine Liste der „sechs Sprachen mit weitem `_one`"
// gefunden hätte: Lettisch hat eine weite NULL-Form (`_zero` gilt für 0 und für
// 10–20, 110–120 …), und genau dort sagt die App bei 13 Nachrichten „keine
// Nachrichten".
//
// Die Schwelle ist „größer 1", nicht „mehr als eine Zahl". Sonst fielen auch
// Französisch und Portugiesisch darunter, deren `_one` für 0 UND 1 gilt: dort
// wäre die Aussage bei 0 zwar auch schief, aber die Oberflächen zeigen
// Zähl-Texte fast nie mit 0, und der Fehler ist ein anderer als „21 sieht aus
// wie 1".
const AUSNAHMEN_OHNE_ZAHL = new Map([
  ["settings.nestSafetyDevices", { grund: "Bekannter Fehler, liegt beim Wartungs-Loop: die Eins steht ausgeschrieben da (Auf einem Gerät), und sie herauszuziehen heisst den Satz je Sprache neu zu formulieren — Übersetzungsarbeit, keine Reparatur." }],
]);

// Welche Endung gilt in welcher Sprache auch für eine Zahl größer 1.
const weiteFormen = {};
for (const lng of SPRACHEN) {
  const regeln = new Intl.PluralRules(lng);
  const weit = new Set();
  for (let n = 2; n <= 1000; n++) weit.add(`_${regeln.select(n)}`);
  weiteFormen[lng] = weit;
}
// Ohne diese Prüfpunkte könnte die Ableitung still leerlaufen (andere ICU-Daten,
// kaputtes `Intl`) und Regel 3 wäre grün, weil sie nichts mehr ansieht.
warnPoint(weiteFormen.ru.has("_one"), "Russisch: _one gilt auch für Zahlen über 1 (21, 31 …)");
warnPoint(weiteFormen.sl.has("_one"), "Slowenisch: _one gilt auch für Zahlen über 1 (101, 201 …)");
warnPoint(weiteFormen.lv.has("_zero"), "Lettisch: _zero gilt auch für Zahlen über 1 (10–20 …)");
warnPoint(!weiteFormen.de.has("_one") && !weiteFormen.en.has("_one"), "Deutsch und Englisch: _one meint nur die 1");
warnPoint(SPRACHEN.every((l) => weiteFormen[l].size > 0), "jede Sprache hat mindestens eine weite Form");

const platzhalter = (s) => new Set([...s.matchAll(/\{\{\s*([A-Za-z0-9_]+)/g)].map((m) => m[1]));
const ohneZahl = [];
let weiteGeprueft = 0;
for (const lng of SPRACHEN) {
  const bundle = roh[lng];
  const basen = new Set(zahlformen(bundle).map((f) => f.basis));
  for (const basis of basen) {
    // Vorbild ist die „alles andere"-Form, ersatzweise der endungslose Eintrag —
    // dort steht, welche Platzhalter dieser Text zum Zählen benutzt.
    const vorbild = [`${basis}_other`, basis].map((k) => bundle[k]).find((v) => typeof v === "string" && /\{\{/.test(v));
    if (!vorbild) continue;
    const noetig = platzhalter(vorbild);
    for (const suffix of SUFFIXE) {
      if (!weiteFormen[lng].has(suffix)) continue;
      const wert = bundle[basis + suffix];
      if (typeof wert !== "string") continue;
      weiteGeprueft++;
      const ausnahme = AUSNAHMEN_OHNE_ZAHL.get(basis);
      if (ausnahme && (!ausnahme.sprachen || ausnahme.sprachen.includes(lng))) continue;
      const fehlt = [...noetig].filter((t) => !platzhalter(wert).has(t));
      if (fehlt.length > 0) ohneZahl.push(`${lng} ${basis}${suffix} = ${JSON.stringify(wert)} — es fehlt {{${fehlt.join("}} {{")}}} (Vorbild: ${JSON.stringify(vorbild)})`);
    }
  }
}
for (const f of ohneZahl) console.error(`     ! ${f}`);
warnPoint(ohneZahl.length === 0, `jede weite Zahlform nennt die Zahl (${ohneZahl.length} tun es nicht)`);
warnPoint(weiteGeprueft > 500, `es wurden überhaupt weite Formen angesehen (${weiteGeprueft})`);

// Jede Ausnahme braucht einen Grund — sonst ist sie später nicht von einem
// übersehenen Fehler zu unterscheiden.
let ohneGrund = 0;
for (const [k, e] of AUSNAHMEN) {
  const gut = Array.isArray(e?.zahlen) && e.zahlen.length > 0 && e.zahlen.every((z) => Number.isInteger(z))
    && typeof e?.grund === "string" && e.grund.trim().length >= 20;
  if (!gut) { ohneGrund++; console.error(`     ! Ausnahme unvollständig (Zahlen + Begründung nötig): ${k}`); }
}
warnPoint(ohneGrund === 0, "jede Ausnahme nennt ihre Zahlen und trägt eine Begründung");

let ohneGrund3 = 0;
for (const [k, e] of AUSNAHMEN_OHNE_ZAHL) {
  const gut = typeof e?.grund === "string" && e.grund.trim().length >= 20
    && (e.sprachen === undefined || (Array.isArray(e.sprachen) && e.sprachen.length > 0 && e.sprachen.every((l) => SPRACHEN.includes(l))));
  if (!gut) { ohneGrund3++; console.error(`     ! Ausnahme unvollständig (Begründung, ggf. gültige Sprachen): ${k}`); }
}
warnPoint(ohneGrund3 === 0, "jede Regel-3-Ausnahme trägt eine Begründung und nennt gültige Sprachen");

// Auch die Regel-3-Ausnahmen dürfen nicht verwaisen: deckt eine nichts mehr ab,
// ist der Text repariert worden und die Ausnahme hält nur noch ein Loch offen.
let tote3 = 0;
for (const [basis, e] of AUSNAHMEN_OHNE_ZAHL) {
  const gebraucht = SPRACHEN.filter((l) => !e.sprachen || e.sprachen.includes(l)).some((lng) => {
    const bundle = roh[lng];
    const vorbild = [`${basis}_other`, basis].map((k) => bundle[k]).find((v) => typeof v === "string" && /\{\{/.test(v));
    if (!vorbild) return false;
    const noetig = platzhalter(vorbild);
    return SUFFIXE.filter((s) => weiteFormen[lng].has(s))
      .some((s) => typeof bundle[basis + s] === "string" && [...noetig].some((t) => !platzhalter(bundle[basis + s]).has(t)));
  });
  if (!gebraucht) { tote3++; console.error(`     ! Regel-3-Ausnahme deckt nichts mehr ab, bitte streichen: ${basis}`); }
}
warnPoint(tote3 === 0, "keine Regel-3-Ausnahme ist verwaist");

// …und sie muss noch gebraucht werden. Eine Ausnahme, die nichts mehr abdeckt,
// ist nur noch ein Loch, das keiner bemerkt: sie stünde weiter da und ließe
// eine feste Zahl durch, sobald der Text wieder eine bekommt.
let toteAusnahmen = 0;
for (const [basis, e] of AUSNAHMEN) {
  const gebraucht = SPRACHEN.some((lng) => zahlformen(roh[lng])
    .some((f) => f.basis === basis && e.zahlen.some((z) => (ohnePlatzhalter(f.wert).match(ZAHL) ?? []).includes(String(z)))));
  if (!gebraucht) { toteAusnahmen++; console.error(`     ! Ausnahme deckt nichts mehr ab, bitte streichen: ${basis}`); }
}
warnPoint(toteAusnahmen === 0, "keine Ausnahme ist verwaist");

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ${basenGesamt} Zahlformen geprüft, ${proben} Proben gerendert`);
process.exit(fail === 0 ? 0 : 1);
