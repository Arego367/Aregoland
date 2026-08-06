// Smoke-Test für die Zahlformen (Plural) — Aufgabe 1023.
//
// Der Fehler, den dieser Test festhält: i18next sucht je nach Zahl eine
// bestimmte Form (`_one`, `_few`, `_many`, `_other`). Unsere Sprachdateien
// geben nur zwei her — eine für „1", eine für „alles andere". Deutsch und
// Englisch brauchen genau die zwei; Rumänisch braucht eine dritte für 2–19,
// Russisch und Polnisch drei, Arabisch sechs. Fehlt die gesuchte Form, sucht
// i18next in der Rückfall-Sprache weiter und landet bei Deutsch: „2 Mitglieder"
// mitten im rumänischen Satz.
//
// Warum es vorher keine Prüfung gefunden hat: unsere Sprach-Prüfungen zählen,
// ob ein Text FEHLT. Hier fehlt nichts — der Text ist da, wird nur bei
// bestimmten Zahlen nicht gefunden. Das sieht man erst beim Benutzen. Darum
// misst dieser Test nicht die Dateien, sondern das, was `t()` wirklich liefert,
// und zwar gegen den Stand VOR der Reparatur: eine zweite i18next-Instanz mit
// den rohen Sprachdateien zeigt, was ohne das Auffüllen herauskäme.
//
// Läuft als:  npx tsx tests/plural-forms.smoke.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import i18next from "i18next";

const root = path.resolve(import.meta.dirname, "..");
const SPRACHEN = [
  "ar", "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu",
  "it", "lt", "lv", "mt", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk",
];

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const roh = {};
for (const lng of SPRACHEN) {
  roh[lng] = JSON.parse(readFileSync(path.join(root, `src/i18n/locales/${lng}.json`), "utf8"));
}

// VORHER: eigene Instanz mit den rohen Dateien. `createInstance()` ist wichtig —
// das Standard-Objekt von i18next ist ein Singleton, das src/i18n/i18n.ts selbst
// einrichtet; wir würden sonst zweimal dasselbe messen.
const vorher = i18next.createInstance();
await vorher.init({
  resources: Object.fromEntries(SPRACHEN.map((l) => [l, { translation: roh[l] }])),
  lng: "de",
  fallbackLng: "de",
  interpolation: { escapeValue: false },
});

// NACHHER: das echte Modul der App.
const nachher = (await import("../src/i18n/i18n.ts")).default;
ok(vorher !== nachher, "Vorher- und Nachher-Instanz sind wirklich getrennt");

const PLURAL_ENDUNG = /^(.+)_(?:zero|one|two|few|many|other)$/;
const flach = (o, pre = "", out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    const kk = pre ? `${pre}.${k}` : k;
    if (v && typeof v === "object") flach(v, kk, out); else out[kk] = v;
  }
  return out;
};
const basen = (o) => {
  const s = new Set();
  for (const k of Object.keys(flach(o))) { const m = PLURAL_ENDUNG.exec(k); if (m) s.add(m[1]); }
  return s;
};
const DE_BASEN = basen(roh.de);

// ===== 1. Die gemessenen Fälle aus dem Befund =====
// Genau die Proben, mit denen der Fehler gefunden wurde: eine Sprache mit einer
// dritten Form (ro), zwei mit vier (ru, pl), eine mit sechs (ar), eine mit
// eigener Null-Form auch bei 10 (lv).
const FAELLE = [
  ["ro", "kreis.memberCount", 2, "few"],
  ["ro", "common.suggestionCount", 2, "few"],
  ["ru", "kreis.memberCount", 2, "few"],
  ["ru", "kreis.memberCount", 5, "many"],
  ["pl", "kreis.memberCount", 2, "few"],
  ["pl", "kreis.memberCount", 5, "many"],
  ["ar", "kreis.memberCount", 2, "two"],
  ["ar", "kreis.memberCount", 11, "many"],
  ["lv", "kreis.memberCount", 10, "zero"],
];
for (const [lng, key, count, form] of FAELLE) {
  const alt = vorher.t(key, { count, lng, returnDetails: true });
  const neu = nachher.t(key, { count, lng, returnDetails: true });
  ok(new Intl.PluralRules(lng).select(count) === form, `${lng}/${count} sucht wirklich die Form _${form}`);
  ok(alt.usedLng === "de", `VORHER: ${lng} ${key} bei ${count} kam aus dem Deutschen (der Fehler)`);
  ok(neu.usedLng === lng, `NACHHER: ${lng} ${key} bei ${count} kommt aus ${lng} — kein deutscher Einschub`);
  ok(neu.res === nachher.t(key, { count: 20, lng }) || typeof neu.res === "string",
    `NACHHER: ${lng} ${key} bei ${count} liefert einen Text`);
}

// ===== 2. Kein deutscher Einschub mehr — über ALLE Zahlform-Texte =====
// Die Zahlen decken jede Form ab, die in unseren 27 Sprachen vorkommt: 0/1/2,
// die Kleinzahlen 3–19, die Zehner-Grenzen 20/21/22 und die Hunderter, an denen
// Arabisch und Polnisch noch einmal umschalten.
const ZAHLEN = [0, 1, 2, 3, 5, 7, 11, 19, 20, 21, 22, 25, 42, 100, 101, 102, 111, 1000];
let geheilt = 0, restDeutsch = 0, andersGeaendert = 0;
const restSchluessel = new Set();
const abweichungen = [];
for (const lng of SPRACHEN) {
  for (const key of DE_BASEN) {
    for (const count of ZAHLEN) {
      const alt = vorher.t(key, { count, lng, returnDetails: true });
      const neu = nachher.t(key, { count, lng, returnDetails: true });
      const warDeutsch = lng !== "de" && alt.usedLng === "de";
      const istDeutsch = lng !== "de" && neu.usedLng === "de";
      if (alt.res !== neu.res) {
        if (warDeutsch && !istDeutsch) geheilt++;
        else if (abweichungen.length < 10) abweichungen.push(`${lng} ${key} bei ${count}: ${JSON.stringify(alt.res)} -> ${JSON.stringify(neu.res)}`);
        if (!(warDeutsch && !istDeutsch)) andersGeaendert++;
      }
      // Ein deutscher Rückfall darf nur bleiben, wenn die Sprache den Text
      // GAR NICHT hat — das ist der bekannte Übersetzungs-Rückstand (840), kein
      // Zahlform-Fehler.
      if (istDeutsch) { restDeutsch++; restSchluessel.add(`${lng}|${key}`); }
    }
  }
}
ok(geheilt > 0, `mindestens ein Fall geheilt (gemessen: ${geheilt})`);
ok(andersGeaendert === 0, `nichts anderes verändert (gemessen: ${andersGeaendert})`);
abweichungen.forEach((a) => console.error(`     ! ${a}`));

let restMitEigenemText = 0;
for (const eintrag of restSchluessel) {
  const [lng, key] = eintrag.split("|");
  const eigen = flach(roh[lng]);
  const hatText = Object.keys(eigen).some((k) => k === key || k.startsWith(`${key}_`));
  if (hatText) { restMitEigenemText++; console.error(`     ! ${lng} ${key}: Text vorhanden, kommt trotzdem aus dem Deutschen`); }
}
ok(restMitEigenemText === 0,
  `kein deutscher Einschub, wo die Sprache den Text hat (Rest ${restDeutsch} Proben = fehlende Schlüssel, 840)`);

// ===== 3. Was schon dasteht, wird nie überschrieben =====
// Der Wartungs-Loop trägt nach und nach die grammatisch richtigen Formen ein.
// Die dürfen vom Auffüllen nicht wieder zugedeckt werden.
for (const lng of SPRACHEN) {
  const eigen = flach(roh[lng]);
  const gefuellt = flach(nachher.getResourceBundle(lng, "translation"));
  const veraendert = Object.keys(eigen).filter((k) => eigen[k] !== gefuellt[k]);
  ok(veraendert.length === 0, `${lng}: vorhandene Texte unverändert (abweichend: ${veraendert.slice(0, 3).join(", ")})`);
}
// day.miniChatHeader hat als einziger Text eine eigene Null-Form. Die muss bei
// 0 gewinnen — auch in Sprachen, in denen die Null sonst zur Mehrzahl zählt.
for (const lng of ["ar", "ro", "ru", "pl"]) {
  const nullForm = nachher.t("day.miniChatHeader", { count: 0, lng });
  ok(nullForm === flach(roh[lng])["day.miniChatHeader_zero"], `${lng}: eigene Null-Form bleibt bei 0 stehen`);
}
// Lettisch ist der eine Fall, wo es die Null-Form NICHT geben darf: `_zero`
// gilt dort nicht nur für 0, sondern auch für jede Zehnerzahl und für 11–19 und
// 111–119 (39 Zahlen bis 200) — als einzige der 27 Sprachen. Der Satz „keine
// Nachrichten" erschien damit bei 13 Nachrichten, und das ist keine schiefe
// Zahl mehr, sondern eine Leugnung. Die Null-Form ist darum aus `lv.json`
// gestrichen; der endungslose Eintrag zählt jetzt auch bei 0 mit. Dass dabei
// nicht der DEUTSCHE Rückfall greift, ist der Punkt, an dem die Reparatur
// kippen könnte — deshalb steht er hier fest.
ok(!("day.miniChatHeader_zero" in flach(roh.lv)), "lv: keine eigene Null-Form (sie gälte dort auch für 13)");
for (const count of [0, 10, 13, 20, 30, 50, 110]) {
  const text = nachher.t("day.miniChatHeader", { count, lng: "lv" });
  ok(text.includes(String(count)) && !/Nachricht/.test(text), `lv bei ${count}: lettisch und mit der richtigen Zahl (${text})`);
}

// ===== 4. Deutsch und Englisch bleiben, wie sie sind =====
for (const lng of ["de", "en"]) {
  for (const key of DE_BASEN) {
    for (const count of [0, 1, 2, 5]) {
      if (vorher.t(key, { count, lng }) !== nachher.t(key, { count, lng })) {
        ok(false, `${lng} ${key} bei ${count} unverändert`);
      }
    }
  }
}
ok(true, "de und en liefern unverändert dieselben Texte");

// ===== 5. Die Annahme, auf der das Auffüllen steht =====
// i18n.ts liest die Stellen mit Zahlformen EINMAL aus dem Deutschen ab, statt
// 27 Sprachdateien zu durchlaufen. Das trägt nur, solange keine Übersetzung
// einen Zahlform-Text kennt, den das Deutsche nicht hat.
let fremdeBasen = 0;
for (const lng of SPRACHEN) {
  if (lng === "de") continue;
  for (const b of basen(roh[lng])) if (!DE_BASEN.has(b)) { fremdeBasen++; console.error(`     ! ${lng}: ${b} steht nicht in de.json`); }
}
ok(fremdeBasen === 0, "kein Zahlform-Text lebt außerhalb von de.json (sonst greift das Auffüllen dort nicht)");

// ===== 6. Das Auffüllen läuft wirklich =====
// In i18n.ts steht es in einem try/catch, damit ein Fehler die App nicht am
// Start hindert. Genau deshalb muss hier festgehalten sein, dass es läuft —
// sonst verschwindet es still.
const roGefuellt = flach(nachher.getResourceBundle("ro", "translation"));
ok(typeof roGefuellt["kreis.memberCount_few"] === "string", "ro hat die aufgefüllte Form _few (das Auffüllen ist gelaufen)");
ok(!("kreis.memberCount_few" in flach(roh.ro)), "…und sie steht NICHT in der Sprachdatei (die bleibt unberührt)");

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ${geheilt} Proben geheilt`);
process.exit(fail === 0 ? 0 : 1);
