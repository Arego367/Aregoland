// Smoke-Test für das Übersetzungs-Nachschlagewerk (src/i18n/lookup.ts +
// src/i18n/react.tsx, Eigenbau seit 991a — löst `i18next`/`react-i18next` ab).
//
// Warum es diesen Test gibt: JEDER Text der App läuft durch dieses eine Werk.
// Bricht darin etwas, steht auf irgendeiner Seite ein Kürzel statt eines
// Satzes — und zwar genau auf der einen Seite, die gerade niemand aufhat.
// Die Sprach-Prüfungen daneben messen die DATEIEN (fehlt ein Text? passt die
// Zahlform?); dieser Test misst das WERK: was kommt bei `t()` heraus, wenn man
// es mit den Formen füttert, die im App-Code wirklich vorkommen.
//
// Gemessen wird gegen einen kleinen, hier aufgeschriebenen Wortschatz — nicht
// gegen die echten Sprachdateien. Sonst würde jede Textänderung diesen Test
// rot färben, und er sagte nichts mehr über das Werk aus.
//
// Läuft als:  npx tsx tests/i18n-lookup.smoke.mjs
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLookup } from "../src/i18n/lookup.ts";
import { Trans, setLookupForTests } from "../src/i18n/react.tsx";

let pass = 0, fail = 0;
const ok = (bedingung, name) => { bedingung ? pass++ : (fail++, console.error(`  FAIL: ${name}`)); };
const gleich = (ist, soll, name) =>
  ok(ist === soll, `${name} — erwartet ${JSON.stringify(soll)}, bekommen ${JSON.stringify(ist)}`);

const DE = {
  common: { save: "Speichern", greet: "Hallo {{name}}!" },
  zahl: { gross: "{{count, number}} Mitglieder" },
  mitglieder_one: "{{count}} Mitglied",
  mitglieder_other: "{{count}} Mitglieder",
  nachrichten_zero: "Keine Nachrichten",
  nachrichten_one: "{{count}} Nachricht",
  nachrichten_other: "{{count}} Nachrichten",
  liste: ["eins", "zwei", "drei"],
  markiert: "Das wird <u>nicht</u> gespeichert.",
};
const IT = { common: { save: "Salva" }, zahl: { gross: "{{count, number}} membri" } };
// Rumänisch: dritte Form `_few` für 2–19. Absichtlich NUR `_other` da — so wie
// eine frisch übersetzte Datei aussieht, bevor der Wartungs-Loop nachzieht.
const RO = { mitglieder_other: "{{count}} de membri" };

const werk = createLookup();
await werk.init({
  lng: "de",
  resources: { de: { translation: DE }, it: { translation: IT }, ro: { translation: RO } },
  parseMissingKey: (key, defaultValue) => defaultValue ?? `«${key}»`,
});

// ===== 1. Nachschlagen, verschachtelt =======================================
gleich(werk.t("common.save"), "Speichern", "verschachteltes Kürzel");
gleich(werk.t("liste.0"), "«liste.0»", "ein Weg INS Blatt hinein endet nicht im Nichts");
ok(werk.exists("common.save"), "exists sagt ja bei einem vorhandenen Kürzel");
ok(!werk.exists("common.gibtsNicht"), "…und nein bei einem unbekannten");

// ===== 2. Fehlendes Kürzel: nie der rohe Name (R5) ==========================
gleich(werk.t("common.gibtsNicht"), "«common.gibtsNicht»", "unbekanntes Kürzel geht durch den Notnagel");
gleich(werk.t("common.gibtsNicht", "Ersatz"), "Ersatz", "ein mitgegebener Text gewinnt");
gleich(werk.t("common.gibtsNicht", { defaultValue: "Ersatz" }), "Ersatz", "…auch als Feld geschrieben");
// Ein Zweig statt eines Textes darf NIE als [object Object] auf den Schirm.
gleich(werk.t("common"), "«common»", "ein Zweig, wo ein Text erwartet wird, wird abgefangen");

// ===== 3. Werte einsetzen ===================================================
gleich(werk.t("common.greet", { name: "Mia" }), "Hallo Mia!", "Wert eingesetzt");
gleich(werk.t("common.greet"), "Hallo {{name}}!", "ganz ohne Werte bleibt der Platzhalter stehen");
// Der wichtigere Fall: es kommen Werte, nur eben nicht dieser. Den Platzhalter
// still zu löschen wäre schlimmer als ihn zu zeigen — der Satz läse sich
// vollständig („Hallo !") und wäre trotzdem falsch.
gleich(werk.t("common.greet", { andere: 1 }), "Hallo {{name}}!", "ein NICHT übergebener Wert bleibt stehen");
gleich(werk.t("common.greet", { name: undefined }), "Hallo !", "ein ausdrücklich leerer Wert wird leer");
gleich(werk.t("common.greet", { name: "<b>" }), "Hallo <b>!", "kein Maskieren (wie bisher escapeValue:false)");

// ===== 4. Zahlen in der Schreibweise der Sprache ============================
gleich(werk.t("zahl.gross", { count: 12345 }), "12.345 Mitglieder", "deutsche Tausender-Punkte");
gleich(werk.t("zahl.gross", { count: 12345, lng: "it" }), "12.345 membri", "italienisch");

// ===== 5. Mehrzahl-Formen ===================================================
gleich(werk.t("mitglieder", { count: 1 }), "1 Mitglied", "Einzahl");
gleich(werk.t("mitglieder", { count: 2 }), "2 Mitglieder", "Mehrzahl");
gleich(werk.t("mitglieder", { count: 0 }), "0 Mitglieder", "Null zählt im Deutschen zur Mehrzahl");
// Die eigene Null-Form gewinnt bei genau 0 — auch in Sprachen, in denen die
// Null sonst zur Mehrzahl zählt.
gleich(werk.t("nachrichten", { count: 0 }), "Keine Nachrichten", "eigene Null-Form gewinnt bei 0");
gleich(werk.t("nachrichten", { count: 1 }), "1 Nachricht", "…und nur bei 0");
// Rumänisch sucht bei 2 die Form `_few`. Die gibt es hier nicht — dann darf
// NICHT der deutsche Satz kommen (es gibt keinen Rückfall), sondern es fehlt.
ok(new Intl.PluralRules("ro").select(2) === "few", "ro/2 sucht wirklich _few");
ok(!werk.exists("mitglieder", { count: 2, lng: "ro" }), "ro: die fehlende Form wird als fehlend erkannt");
gleich(werk.t("mitglieder", { count: 2, lng: "ro" }), "«mitglieder»", "…und fällt NICHT auf Deutsch zurück");
gleich(werk.t("mitglieder", { count: 30, lng: "ro" }), "30 de membri", "ro/30 findet _other");

// ===== 6. Listen ============================================================
const liste = werk.t("liste", { returnObjects: true });
ok(Array.isArray(liste) && liste.join("|") === "eins|zwei|drei", "returnObjects gibt die Liste heraus");
ok(werk.t("liste") !== "eins", "…und ohne returnObjects wird daraus kein Text geraten");

// ===== 7. Sprache umschalten ohne Neustart ==================================
const standVorher = werk.version;
werk.t("common.save");
gleich(werk.version, standVorher, "reines Nachschlagen ändert den Stand NICHT");
// Daran hängt die React-Bindung: bliebe der Stand nicht ruhig, bekäme jede
// Seite bei jedem Zeichnen ein neues `t` — und jeder Effekt, der `t` in seiner
// Abhängigkeits-Liste führt, liefe endlos.
let gemeldet = 0;
werk.on("languageChanged", () => { gemeldet += 1; });
await werk.changeLanguage("it");
gleich(werk.language, "it", "Sprache umgestellt");
gleich(werk.t("common.save"), "Salva", "…und die Texte kommen aus der neuen Sprache");
gleich(gemeldet, 1, "der Wechsel wird gemeldet");
ok(werk.version > standVorher, "…und der Stand rückt vor (die Oberfläche zeichnet neu)");
await werk.changeLanguage("de");

// ===== 8. Nachladen ========================================================
const nachlader = createLookup();
const geholt = [];
await nachlader.init({
  lng: "de",
  load: async (code) => { geholt.push(code); return code === "de" ? DE : IT; },
});
gleich(geholt.join(","), "de", "beim Start wird genau EINE Sprache geholt");
await nachlader.changeLanguage("it");
gleich(geholt.join(","), "de,it", "der Wechsel holt die zweite nach");
await nachlader.changeLanguage("de");
gleich(geholt.join(","), "de,it", "…und eine schon geholte nicht noch einmal");
await nachlader.reloadResources(["de"]);
gleich(geholt.join(","), "de,it,de", "reloadResources schickt den Lader erneut los (zweiter Anlauf)");

// ===== 8b. Zwei schnelle Wahlen: die letzte gilt (P5-5, Aufgabe 3205) ========
// Französisch lädt noch, Deutsch liegt schon da — das spät ankommende Bündel
// darf die Sprache nicht zurück auf Französisch drehen.
const rennen = createLookup();
let freigeben;
await rennen.init({
  lng: "de",
  load: (code) => code === "fr" ? new Promise((r) => { freigeben = () => r(IT); }) : Promise.resolve(DE),
});
const langsam = rennen.changeLanguage("fr");
await rennen.changeLanguage("de");
freigeben();
await langsam;
gleich(rennen.language, "de", "die spätere Wahl gewinnt, nicht das spätere Bündel");
ok(rennen.hasResourceBundle("fr"), "…das überholte Bündel liegt trotzdem im Speicher");

// ===== 8c. Portugiesisch ist europäisch: 0 ist Mehrzahl (P5-4, Aufgabe 3205) =
const pt = createLookup();
await pt.init({ lng: "pt", resources: { pt: { translation: { msg_one: "{{count}} mensagem", msg_other: "{{count}} mensagens" } } } });
gleich(pt.t("msg", { count: 0 }), "0 mensagens", "pt: 0 nimmt die Mehrzahl (pt-PT, nicht pt-BR)");
gleich(pt.t("msg", { count: 1 }), "1 mensagem", "pt: 1 bleibt Einzahl");

// ===== 9. Der ausgezeichnete Satz (Trans) ===================================
setLookupForTests(werk);
const markup = renderToStaticMarkup(
  React.createElement(Trans, { i18nKey: "markiert", components: { u: React.createElement("u") } }),
);
gleich(markup, "Das wird <u>nicht</u> gespeichert.", "Trans setzt die Auszeichnung ins DOM");
const ohne = renderToStaticMarkup(
  React.createElement(Trans, { i18nKey: "markiert", components: { b: React.createElement("b") } }),
);
ok(ohne.includes("nicht"), "ein unbekanntes Tag verschluckt den Satzteil NICHT");

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen`);
process.exit(fail === 0 ? 0 : 1);
