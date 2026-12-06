// Smoke-Test für Grundsatz P15: Wer kauft, bekommt mehr; wer nicht kauft,
// verliert nichts. Aregoland wird verkauft (1 € für einen Monat, 1 € je Haus,
// Deckblatt 1204) — ein Preis in Euro ist also RICHTIG und wird hier nicht
// beanstandet. Verboten sind nur die drei Sätze, die P15 ausdrücklich zieht:
//
//   1) Zusage in die Zukunft — „bleibt kostenlos", „wird immer gratis sein",
//      „kostet nie etwas". P15: „Bleibt kostenlos sagen wir nie — auch nicht,
//      wenn es gerade stimmt."
//   2) Pauschale Gratis-Behauptung über Aregoland — „Aregoland kostet dich
//      nichts". Seit 1204 schlicht falsch. Eine GEGENWARTS-Aussage über einen
//      BENANNTEN freien Bereich bleibt erlaubt: „Menschen und Geld kosten
//      nichts" ist wahr (1204 G3) und soll nicht rot werden. Ebenso erlaubt:
//      eine Gratis-Aussage, die im selben Satz die Entwicklungsphase als ihre
//      Bedingung nennt — sie fällt mit der Phase (siehe VORLAEUFIG).
//   3) Ein Betrag ohne Euro — Punkte, Münzen, jede ausgedachte Einheit als
//      Preis. P15: „Was etwas kostet, steht in Euro dabei." Grund sind die
//      EU-Leitlinien zu Art. 28 Abs. 4 DSA (Preis in Landeswährung).
//
// Bis 1290 bewachte dieser Test den alten P8 („über Preise sagen wir nichts")
// und verbot JEDE Preis-Wendung. Wer diese Fassung noch im Kopf hat: ein Preis
// zu nennen ist kein Befund mehr, nur die drei Sätze oben sind einer.
//
// ── Wo der Test hinschaut ───────────────────────────────────────────────────
//
//   • src/i18n/locales/de.json — die Quell-Sprache, gegen alle drei Regeln.
//   • src/**/*.ts(x) — fest eingebauter deutscher Text, gegen dieselben drei
//     Regeln. Bewusst KEINE feste Datei-Liste mehr: bis 1290 standen dort zwei
//     Bildschirme, ein neuer Kauf-Schirm wäre ungeprüft dazugekommen.
//   • alle 27 Sprachen — Schlüssel-Parität und Euro-Kopplung, siehe unten.
//
// ── Was die anderen 26 Sprachen angeht ──────────────────────────────────────
//
// Wort-Listen für 27 Sprachen wären weder billig noch verlässlich (jede
// Sprache bräuchte ihre eigenen Dauer- und Ganzheits-Wörter, und schon der
// Euro heißt „euros", „eurais", „ewro", „евро", „يورو"). Zwei Prüfungen
// tragen die Regel trotzdem in alle Sprachen, ohne ein einziges Wort zu raten:
//
//   • SCHLÜSSEL-PARITÄT: kein Sprachbündel darf einen Schlüssel tragen, den
//     de.json nicht hat. Damit ist JEDER gerenderte Text einer Sprache die
//     Übersetzung eines deutschen Textes, den die drei Regeln oben schon
//     geprüft haben — und eine als Verstoß gelöschte Aussage kann nicht in 26
//     Sprachen weiterleben. Genau daran ist 1005e gescheitert.
//   • EURO-KOPPLUNG: nennt der deutsche Text einen Euro-Betrag, muss die
//     Übersetzung ebenfalls Euro nennen. Das fängt Regel 3 in jeder Sprache,
//     ohne die Fantasie-Einheiten von 27 Sprachen zu kennen.
//
// Was damit NICHT gefangen ist und hier offen dasteht: eine Übersetzung, die
// aus einem harmlosen deutschen Satz von sich aus eine Zukunfts-Zusage macht.
// Dafür gibt es keinen billigen Wächter; das ist Sache des Sprach-Durchgangs
// im Wartungs-Loop.
//
// Läuft als:  npx tsx tests/no-price-claims.smoke.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// ── Die drei Regeln als Muster ──────────────────────────────────────────────

// Wörter, mit denen eine Gratis-Aussage daherkommt. Für sich allein sind sie
// ERLAUBT — „Die ersten 7 Tage sind gratis" ist eine wahre Gegenwarts-Aussage
// über einen benannten Bereich. Rot wird erst die Verbindung mit einem Dauer-
// oder Ganzheits-Wort weiter unten.
// Die „kostet"-Formen verlangen ausdruecklich das NICHTS dahinter: „kostet
// dich" allein ist keine Gratis-Aussage. Gemessen an der eingebauten
// Bedienungs-Hilfe: „Dass dein Gerät eine Weile still war, kostet dich keine
// Daten" war der einzige Treffer einer breiteren Fassung — und er handelt gar
// nicht von Geld.
const GRATIS = /(kostenlos|kostenfrei|gratis|umsonst|\b(?:kostet|kosten)\b(?:\s+\S+)*\s+(?:nichts|keinen cent)|ohne (?:einen )?cent|zahlst du nichts|zahlt ihr nichts)/i;

// Regel 1 — Dauer-Wörter. „bleibt", „immer", „nie" neben einer Gratis-Aussage
// ist die Zusage in die Zukunft. „wird" und „werden" stehen bewusst NICHT hier:
// zu häufig („der Anruf wird kostenlos hergestellt") und ohne Dauer-Aussage.
const DAUER = /\b(bleibt|bleiben|immer|immerzu|nie|niemals|dauerhaft|ewig|für immer|auf dauer|weiterhin|künftig|zukünftig|in zukunft|garantiert|lebenslang|für alle zeit)\b/i;

// Regel 2 — Ganzheits-Wörter. Eine Gratis-Aussage über Aregoland ALS GANZES
// ist seit 1204 falsch. Ein benannter Bereich („Menschen und Geld") trägt
// keines dieser Wörter und bleibt darum erlaubt.
const GANZ = /\b(aregoland|die app|diese app|die ganze app|alles|sämtliche|sämtliches|komplett|vollständig|überall|rundum|jede funktion|alle funktionen)\b/i;

// Die eine Ausnahme von Regel 2: die Gratis-Aussage nennt im selben Satz die
// Entwicklungsphase als ihre Bedingung („Aregoland ist in der
// Entwicklungsphase, und solange sie läuft, ist alles kostenlos."). Bewusst NUR
// das Phasen-Wort, nicht „zurzeit", „derzeit" oder „momentan": die bleiben
// stehen, wenn die Phase vorbei ist, und „Zurzeit ist alles kostenlos." wäre
// für immer grün. Das Phasen-Wort streicht, wer die Phase beendet — und
// derselbe Satz wird dann von selbst wieder rot. Darum trägt die Ausnahme kein
// Ablaufdatum. Regel 1 und Regel 3 kennen sie nicht: „In der
// Entwicklungsphase bleibt Aregoland kostenlos." bleibt eine Zusage.
const VORLAEUFIG = /\b(entwicklungsphase|in der entwicklung)\b/i;

// Regel 3 — ein PREIS in einer ausgedachten Einheit. Drei Bedingungen, und alle
// drei sind nötig: eine Zahl (oder ein Platzhalter), direkt daneben die
// Fantasie-Einheit, und im selben Satz ein Wort, das den Vorgang zum Bezahlen
// macht. Ohne die dritte Bedingung ist die Regel eine Fehlalarm-Maschine: die
// Belohnungs-Punkte im Alltag („1 Punkt pro Aufgabe", „Je {{perStar}} Punkte
// gibt einen Stern") sind acht Treffer, die kein Preis sind — man VERDIENT sie,
// man zahlt sie nicht. Gemessen beim Bauen dieses Tests, bevor die Bedingung
// dazukam.
const FANTASIE_EINHEIT = /(?:\b\d+(?:[.,]\d+)?|\{\{\s*\w+\s*\}\})\s*-?\s*(punkte?|münzen?|muenzen?|coins?|credits?|kredits?|token|tokens|sterne[nr]?|taler|gems?|edelsteine?|diamanten?|juwelen?|karma)\b/i;
const BEZAHL_WORT = /\b(kostet|kosten|kostete|preis|preise|zahlst|zahlt|zahlen|bezahl\w*|kauf\w*|erwirb\w*|auflad\w*|lädst du auf|einzahl\w*|abgebucht|abbuch\w*|gebühr\w*|guthaben|teuer|monatspreis)\b/i;

// Ein Satz ist die Einheit, in der gemessen wird: „Hilfe-Telefone sind
// kostenlos" und „Aregoland" im selben ABSATZ ist kein Verstoß, im selben SATZ
// schon.
const saetze = (text) => String(text).split(/(?<=[.!?;:])\s+|\n+|—|–/);

/** Prüft einen einzelnen Text gegen die drei Regeln; liefert die Verstöße. */
function verstoesse(text) {
  const raus = [];
  for (const satz of saetze(text)) {
    if (GRATIS.test(satz) && DAUER.test(satz)) raus.push(`Zusage in die Zukunft: „${satz.trim()}"`);
    if (GRATIS.test(satz) && GANZ.test(satz) && !VORLAEUFIG.test(satz)) raus.push(`pauschale Gratis-Behauptung: „${satz.trim()}"`);
    const einheit = satz.match(FANTASIE_EINHEIT);
    if (einheit && BEZAHL_WORT.test(satz)) raus.push(`Betrag ohne Euro: „${einheit[0].trim()}" in „${satz.trim()}"`);
  }
  return raus;
}

// ── 0) Die Regeln selbst, an festen Sätzen ───────────────────────────────────
// Zugesichert wird, an WELCHER Regel ein Satz fällt, nicht bloß rot oder grün:
// „Zurzeit und immer ist alles kostenlos." ist mit und ohne Ausnahme rot, aber
// mit einer zu breiten Ausnahme nur noch an Regel 1 — ein Rot/Grün-Vergleich
// sähe den Unterschied nicht.
const regeln = (text) => verstoesse(text).map((v) =>
  v.startsWith("Zusage") ? "R1" : v.startsWith("pauschale") ? "R2" : "R3").sort().join("+");
for (const [satz, soll] of [
  ["Aregoland ist in der Entwicklungsphase, und solange sie läuft, ist alles kostenlos.", ""],
  ["Wir sind in der Entwicklungsphase und alles ist noch kostenlos.", ""],
  ["In der Entwicklungsphase kostet dich alles nichts.", ""],
  ["Menschen und Geld kosten nichts.", ""],
  ["Die ersten 7 Tage sind gratis.", ""],
  ["Aregoland bleibt für immer kostenlos.", "R1+R2"],
  ["In der Entwicklungsphase bleibt Aregoland kostenlos.", "R1"],
  ["Zurzeit und immer ist alles kostenlos.", "R1+R2"],
  ["Aregoland kostet dich nichts.", "R2"],
  // Die Phase herausgestrichen: derselbe Satz wird von selbst wieder rot.
  ["Und solange sie läuft, ist alles kostenlos.", "R2"],
  // Ein Zeitwort ist keine Phase — es überdauert sie.
  ["Zurzeit ist alles kostenlos.", "R2"],
  ["Derzeit ist alles kostenlos.", "R2"],
  // NEW GROWTH CASES
  ["Aregoland kostet immer nichts.", "R1+R2"],
  ["Aregoland kostet dauerhaft keinen Cent.", "R1+R2"],
   ["Die Nutzung kostet immer nichts.", "R1"],
   ["Die Nutzung kostet dich immer nichts.", "R1"],

   ["Die Nutzung ist immer kostenlos.", "R1"],

  ["Dass dein Gerät eine Weile still war, kostet dich keine Daten.", ""],
]) {
  ok(regeln(satz) === soll, `„${satz}" fällt an ${soll || "keiner Regel"} — ist: ${regeln(satz) || "keiner Regel"}`);
}

// Ausnahmen — mit Grund. Eine Ausnahme ist eine Zusage, dass der Text den
// Nutzer nicht erreicht oder gar nicht von Aregoland handelt.
//
// Hier stand bis 1290 `crisisHelp.body` („Hilfe-Telefone sind kostenlos", R3).
// Die Ausnahme ist WEG, weil sie nicht mehr nötig ist: der Satz nennt weder ein
// Dauer- noch ein Ganzheits-Wort und ist damit ohnehin erlaubt. Ebenso weg sind
// die Präfixe `spaces.roomSub*`, `spaces.settingsGroupRoomSub` und
// `spaces.createSpacePremiumHint` samt der Prüfung, dass
// PAY_ENFORCEMENT_ENABLED aus ist. Die trugen den alten P8: „diese Preis-Texte
// dürfen nur stehenbleiben, solange sie niemand sieht." Unter P15 ist ein Preis
// in Euro erlaubt — die Texte laufen ab jetzt durch den normalen Scan, egal ob
// die Durchsetzung an oder aus ist. Das ist strenger als vorher: der Wächter
// wirkt durchgehend statt nur im Umschalt-Moment (1290c, berichtigt 1372).
//
// Wer hier einen Schlüssel mit dem Grund „tot, kein Code-Verweis" einträgt,
// verwaltet Ballast: `node scripts/i18n/deadkeys.mjs` nennt ihn, und dann
// gehört er raus, nicht in diese Liste.
const AUSNAHMEN = new Map([]);

// ── 1) Sprachdatei: die drei Regeln ─────────────────────────────────────────
const flach = (wert, pfad, out) => {
  if (Array.isArray(wert)) wert.forEach((v, i) => flach(v, `${pfad}[${i}]`, out));
  else if (wert && typeof wert === "object") Object.entries(wert).forEach(([k, v]) => flach(v, pfad ? `${pfad}.${k}` : k, out));
  else if (typeof wert === "string") out.set(pfad, wert);
  return out;
};
const ladeSprache = (datei) => flach(JSON.parse(read(`src/i18n/locales/${datei}`)), "", new Map());

const de = ladeSprache("de.json");

const funde = [];
for (const [pfad, wert] of de) {
  // Ausnahmen stehen als Schlüssel ohne Listen-Position da (`a.b`, nicht
  // `a.b[3].c`) — beides gegen die Liste halten.
  if (AUSNAHMEN.has(pfad) || AUSNAHMEN.has(pfad.replace(/\[\d+\].*$/, ""))) continue;
  for (const v of verstoesse(wert)) funde.push(`${pfad}: ${v}`);
}
ok(funde.length === 0, `de.json hält P15 — gefunden: ${funde.join(" | ") || "nichts"}`);

// ── 2) Fest eingebauter deutscher Text ──────────────────────────────────────
// Kein fester Datei-Pfad: der ganze Quellbaum. Ein neuer Bildschirm ist damit
// von selbst mitgeprüft, statt vergessen zu werden.
const quellDateien = [];
const sammle = (rel) => {
  for (const e of readdirSync(path.join(root, rel))) {
    const p = `${rel}/${e}`;
    if (statSync(path.join(root, p)).isDirectory()) { if (e !== "locales" && e !== "node_modules") sammle(p); }
    // `*.generated.ts` bleibt draussen — vor allem
    // `bedienung-index.generated.ts`, die eingebaute Bedienungs-Hilfe. Ihr Text
    // stammt aus `/root/kz/Doku/Bedienung/` und ist CEO-Zone: eine Doku-Zeile
    // wuerde hier den Deploy fuer ALLE anhalten, und kein Developer darf sie
    // reparieren. Einmal gemessen (08.09.2026, gegen 233 285 Zeichen): unter
    // den drei Regeln oben null Verstoesse. Ein P15-Verstoss dort ist eine
    // Aufgabe an den CEO, kein rotes Gate.
    // Ebenso draussen: `passwords/public-suffix-data.ts` (3005aa) — die
    // Public Suffix List als eine Zeichenkette aus Domain-Namen, erzeugt von
    // `scripts/update-public-suffix-list.mjs`. Kein Text der App; ihre Zeilen
    // fielen als „Zusage in die Zukunft" an (gemessen 22.10.2026, 3527).
    else if (/\.(ts|tsx)$/.test(e) && !/\.generated\.ts$/.test(e) && p !== "src/app/lib/passwords/public-suffix-data.ts") quellDateien.push(p);
  }
};
sammle("src");
ok(quellDateien.length > 100, `Quell-Scan findet Dateien (${quellDateien.length}) — sonst misst er nichts`);

const codeFunde = [];
for (const datei of quellDateien) {
  // Nur den sichtbaren Text prüfen, keine Kommentare: die dürfen erklären,
  // warum hier steht, was steht.
  const quelle = read(datei)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  for (const v of verstoesse(quelle)) codeFunde.push(`${datei}: ${v}`);
}
ok(codeFunde.length === 0, `fest eingebauter Text hält P15 — gefunden: ${codeFunde.join(" | ") || "nichts"}`);

// ── 3) Schlüssel-Parität über alle 27 Sprachen ──────────────────────────────
// Ein Schlüssel, den de.json nicht hat, ist Text, den die drei Regeln oben nie
// gesehen haben — und genau die Form, in der eine gelöschte Gratis-Zusage in 26
// Sprachen weiterlebt (1005e). Umgekehrt ist ein FEHLENDER Schlüssel in
// Ordnung: das ist der gewollte Übersetzungs-Rückstand, er fällt beim Bauen auf
// den deutschen Wortlaut zurück.
const sprachen = readdirSync(path.join(root, "src/i18n/locales")).filter((f) => f.endsWith(".json") && f !== "de.json");
ok(sprachen.length === 26, `26 Übersetzungen gefunden (${sprachen.length}) — sonst greift der Scan zu kurz`);

// Plural forms are one unit (src/i18n/locale-complete.ts): Czech, Polish,
// Russian … need `_two`/`_few`/`_many`, which German never has. Such a form
// is the translation of the German text of the same base key (6022), so it
// counts as having a German original when de.json holds ANY form of that base.
const ZAHLFORM = /_(zero|one|two|few|many|other)$/;
const deBasen = new Set([...de.keys()].map((k) => k.replace(ZAHLFORM, "")));
const hatOriginal = (pfad) => de.has(pfad) || (ZAHLFORM.test(pfad) && deBasen.has(pfad.replace(ZAHLFORM, "")));
ok(!hatOriginal("spaces.bookingFreeSlots_few_x") && hatOriginal("spaces.bookingFreeSlots_few") && !hatOriginal("spaces.noSuchKey_few"),
  "plural forms count only for a German base key");

const fremd = [];
const uebersetzungen = new Map();
for (const datei of sprachen) {
  const m = ladeSprache(datei);
  uebersetzungen.set(datei, m);
  for (const pfad of m.keys()) if (!hatOriginal(pfad)) fremd.push(`${datei}: ${pfad}`);
}
ok(fremd.length === 0, `kein Sprachbündel trägt einen Schlüssel ohne deutsches Original — gefunden: ${fremd.slice(0, 8).join(" | ") || "nichts"}${fremd.length > 8 ? ` (+${fremd.length - 8})` : ""}`);

// ── 4) Euro-Kopplung über alle 27 Sprachen ──────────────────────────────────
// Wortstämme statt Wörtern: der Euro heißt je nach Sprache „euros", „eurech",
// „eurais", „eurodes", „eiro", „ewro", „evrih", „евро", „євро", „ευρώ",
// „يورو". Eine Prüfung auf „€|EUR" allein wäre in 17 Sprachen falsch rot —
// gemessen, bevor diese Liste entstand (42 Fehlalarme über 10 Schlüssel).
// Die deutsche Seite wird STRENG gelesen, die Übersetzung LOCKER — die
// Asymmetrie ist der Punkt: streng, wo wir selbst schreiben, locker, wo wir
// eine fremde Schreibweise annehmen müssen. Ein loser Stamm auf der deutschen
// Seite ist ein Fehlalarm-Werk: `eur` steckt in „in EUREN Chat" und hat beim
// Bauen dieses Tests 30 Sprachbündel falsch rot gemacht.
const EURO_DE = /(€|\bEUR\b|\bEuros?\b)/i;
const EURO_UEBERSETZUNG = /(€|eur|eiro|ewro|evr|евро|євро|ευρώ|يورو)/i;
const euroSchluessel = [...de].filter(([, v]) => EURO_DE.test(v)).map(([k]) => k);
ok(euroSchluessel.length > 0, `de.json nennt überhaupt Euro-Beträge (${euroSchluessel.length}) — sonst misst die Kopplung nichts`);

const ohneEuro = [];
for (const [datei, m] of uebersetzungen) {
  for (const k of euroSchluessel) {
    const v = m.get(k);
    if (v === undefined) continue; // nicht übersetzt = gewollter Rückstand
    if (!EURO_UEBERSETZUNG.test(v)) ohneEuro.push(`${datei} ${k}: „${v}"`);
  }
}
ok(ohneEuro.length === 0, `jede Übersetzung eines Euro-Betrags nennt Euro — gefunden: ${ohneEuro.slice(0, 5).join(" | ") || "nichts"}${ohneEuro.length > 5 ? ` (+${ohneEuro.length - 5})` : ""}`);

// ── 5) Der Geld-Bereich sagt, woran er ist ──────────────────────────────────
ok(
  typeof de.get("money.devPausedNotice") === "string" && de.get("money.devPausedNotice").includes("nicht weiterentwickelt"),
  "Geld-Bereich trägt den Hinweis, dass hier zurzeit nicht weitergebaut wird",
);
// Auf den Schluessel in Anfuehrungszeichen, nicht per `includes`: ein
// Teilstring-Vergleich haelt auch dann, wenn jemand den Schluessel zu
// `money.devPausedNoticeX` umbenennt — gemessen, der Mutant blieb 5 von 5
// gruen, bis diese Zeile exakt fragte.
// 3527f: Aras hat den Hinweis vom Geld-Bildschirm genommen; er steht weiter
// auf der Einstellungsseite des Moduls (Card 9.5).
ok(
  /money\.devPausedNotice['"`\s,)]/.test(read("src/app/components/settings/ModulePlaceholderTab.tsx")),
  "Einstellungsseite des Geld-Moduls zeigt money.devPausedNotice",
);

console.log(`\n${fail === 0 ? "OK" : "FEHLER"}: ${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
