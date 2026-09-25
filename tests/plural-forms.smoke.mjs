// Smoke-Test für die Zahlformen (Plural) — Aufgabe 1023.
//
// Der Fehler, den dieser Test festhält: das Nachschlagewerk sucht je nach Zahl
// eine bestimmte Form (`_one`, `_few`, `_many`, `_other`). Unsere Sprachdateien
// geben nur zwei her — eine für „1", eine für „alles andere". Deutsch und
// Englisch brauchen genau die zwei; Rumänisch braucht eine dritte für 2–19,
// Russisch und Polnisch drei, Arabisch sechs. Fehlt die gesuchte Form, steht
// am Ende kein rumänischer Satz da, sondern ein Notnagel aus dem Kürzel
// („Member count") mitten im rumänischen Text.
//
// Warum es vorher keine Prüfung gefunden hat: unsere Sprach-Prüfungen zählen,
// ob ein Text FEHLT. Hier fehlt nichts — der Text ist da, wird nur bei
// bestimmten Zahlen nicht gefunden. Das sieht man erst beim Benutzen. Darum
// misst dieser Test nicht die Dateien, sondern das, was `t()` wirklich liefert,
// und zwar gegen den Stand VOR der Reparatur: ein zweites Nachschlagewerk mit
// denselben Bündeln, aber ohne das Auffüllen.
//
// (Der Befund von 1023 sprach noch von einem Rückfall auf Deutsch. Den gibt es
// seit Card 0.30 gar nicht mehr — es ist nie eine zweite Sprache im Speicher.
// Der verbliebene, weiterhin echte Schaden ist der Notnagel aus dem Kürzel;
// genau darauf misst dieser Test seither.)
//
// Läuft als:  npx tsx tests/plural-forms.smoke.mjs
import { produktionsInstanz, ungefuellteInstanz, roheSprachdatei } from "./i18n-production-bundle.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const SPRACHEN = [
  "ar", "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu",
  "it", "lt", "lv", "mt", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk",
];

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const roh = {};
for (const lng of SPRACHEN) roh[lng] = roheSprachdatei(lng);

// VORHER: dieselben gebauten Bündel, aber OHNE aufgefüllte Zahlformen — der
// Zustand, den die Reparatur abgelöst hat.
const vorher = await ungefuellteInstanz(SPRACHEN);

// NACHHER: das Bündel, wie es im Browser ankommt — beim Bauen vervollständigt
// (Card 0.30), zur Laufzeit mit aufgefüllten Zahlformen (Card 0.26). Beide
// Schritte laufen über die echten Produktions-Funktionen; dass die App sie auch
// wirklich anwendet, steht als eigener Prüfpunkt am Ende (Abschnitt 6).
const nachher = await produktionsInstanz(SPRACHEN);
ok(vorher !== nachher, "Vorher- und Nachher-Instanz sind wirklich getrennt");

/**
 * Findet das Nachschlagewerk für diese Zahl eine Form in DIESER Sprache? Ist
 * die Antwort nein, liefert `t()` den lesbaren Notnagel aus dem Kürzel — genau
 * der Schaden, um den es hier geht.
 */
const findet = (werk, key, count, lng) => werk.exists(key, { count, lng });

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
  ok(new Intl.PluralRules(lng).select(count) === form, `${lng}/${count} sucht wirklich die Form _${form}`);
  ok(!findet(vorher, key, count, lng), `VORHER: ${lng} ${key} bei ${count} fand keine Form (der Fehler)`);
  ok(findet(nachher, key, count, lng), `NACHHER: ${lng} ${key} bei ${count} findet eine Form in ${lng}`);
  const text = nachher.t(key, { count, lng });
  ok(typeof text === "string" && text !== "", `NACHHER: ${lng} ${key} bei ${count} liefert einen Text`);
}

// ===== 2. Kein deutscher Einschub mehr — über ALLE Zahlform-Texte =====
// Die Zahlen decken jede Form ab, die in unseren 27 Sprachen vorkommt: 0/1/2,
// die Kleinzahlen 3–19, die Zehner-Grenzen 20/21/22 und die Hunderter, an denen
// Arabisch und Polnisch noch einmal umschalten.
const ZAHLEN = [0, 1, 2, 3, 5, 7, 11, 19, 20, 21, 22, 25, 42, 100, 101, 102, 111, 1000];
let geheilt = 0, restLuecken = 0, andersGeaendert = 0;
const restSchluessel = new Set();
const abweichungen = [];
for (const lng of SPRACHEN) {
  for (const key of DE_BASEN) {
    for (const count of ZAHLEN) {
      const fandVorher = findet(vorher, key, count, lng);
      const findetJetzt = findet(nachher, key, count, lng);
      const alt = vorher.t(key, { count, lng });
      const neu = nachher.t(key, { count, lng });
      if (alt !== neu) {
        if (!fandVorher && findetJetzt) geheilt++;
        else {
          if (abweichungen.length < 10) abweichungen.push(`${lng} ${key} bei ${count}: ${JSON.stringify(alt)} -> ${JSON.stringify(neu)}`);
          andersGeaendert++;
        }
      }
      // Seit Card 0.30 KANN es keinen Rückfall in eine andere Sprache mehr
      // geben — es ist keine zweite geladen. Was der Übersetzung fehlt, steht
      // als deutscher Wortlaut in IHREM Bündel (beim Bauen eingesetzt). Was
      // hier zählt, ist die verbliebene Lücke: gar keine Form gefunden.
      if (!findetJetzt) { restLuecken++; restSchluessel.add(`${lng}|${key}`); }
    }
  }
}
ok(geheilt > 0, `mindestens ein Fall geheilt (gemessen: ${geheilt})`);
ok(andersGeaendert === 0, `nichts anderes verändert (gemessen: ${andersGeaendert})`);
abweichungen.forEach((a) => console.error(`     ! ${a}`));
ok(restLuecken === 0, `keine Zahlform mehr ohne Text (gemessen: ${restLuecken} Proben, Rest: ${[...restSchluessel].slice(0, 3).join(", ")})`);

// Die Gegenprobe dazu: dass `andersGeaendert === 0` oben nicht daher kommt,
// dass fehlende Texte einfach verschwunden sind. Der Übersetzungs-Rückstand
// (840) muss ankommen — jetzt aus dem eigenen Bündel, mit deutschem Wortlaut.
const DE_FLACH = flach(roh.de);
let ausQuelleEingesetzt = 0;
for (const lng of SPRACHEN) {
  if (lng === "de") continue;
  const eigen = flach(roh[lng]);
  const gebaut = flach(nachher.getResourceBundle(lng));
  for (const key of Object.keys(DE_FLACH)) {
    if (key in eigen) continue;
    if (gebaut[key] === DE_FLACH[key] && typeof DE_FLACH[key] === "string") ausQuelleEingesetzt++;
  }
}
ok(ausQuelleEingesetzt > 1000,
  `fehlende Texte stehen als deutscher Wortlaut im eigenen Bündel (${ausQuelleEingesetzt} Stellen)`);

// ===== 3. Was schon dasteht, wird nie überschrieben =====
// Der Wartungs-Loop trägt nach und nach die grammatisch richtigen Formen ein.
// Die dürfen vom Auffüllen nicht wieder zugedeckt werden.
for (const lng of SPRACHEN) {
  const eigen = flach(roh[lng]);
  const gefuellt = flach(nachher.getResourceBundle(lng));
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
warnPoint(!("day.miniChatHeader_zero" in flach(roh.lv)), "lv: keine eigene Null-Form (sie gälte dort auch für 13)");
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

// ===== 5. Jeder Zahlform-Text stammt aus der deutschen Quelle =====
// Nicht mehr Bedingung fürs Auffüllen (das liest seine Stellen inzwischen aus
// der geladenen Sprache selbst ab), aber weiterhin die Annahme, auf der die
// Vervollständigung beim Bauen steht: was nur in einer Übersetzung lebt, kann
// die deutsche Quelle nicht nachliefern — und niemand pflegt es.
let fremdeBasen = 0;
for (const lng of SPRACHEN) {
  if (lng === "de") continue;
  for (const b of basen(roh[lng])) if (!DE_BASEN.has(b)) { fremdeBasen++; console.error(`     ! ${lng}: ${b} steht nicht in de.json`); }
}
warnPoint(fremdeBasen === 0, "kein Zahlform-Text lebt außerhalb von de.json");

// ===== 6. Das Auffüllen läuft wirklich — am ECHTEN Modul =====
// Oben wurde die Produktions-Kette nachgestellt; hier steht, dass die App sie
// auch anwendet. In i18n.ts steckt das Auffüllen in einem try/catch, damit ein
// Fehler die App nicht am Start hindert — genau deshalb muss festgehalten sein,
// dass es läuft, sonst verschwindet es still.
//
// `loadLanguages` geht durch den echten Lader (Card 0.30): die Sprache wird
// nachgeladen wie im Browser. Rumänisch ist der Fall aus dem Befund — die Form
// `_few` steht in KEINER Sprachdatei, sie kann nur aus dem Auffüllen kommen.
const echt = (await import("../src/i18n/i18n.ts")).default;
await echt.loadLanguages(["ro"]);
const roGefuellt = flach(echt.getResourceBundle("ro"));
ok(typeof roGefuellt["kreis.memberCount_few"] === "string", "ro hat die aufgefüllte Form _few (das Auffüllen ist gelaufen)");
warnPoint(!("kreis.memberCount_few" in flach(roh.ro)), "…und sie steht NICHT in der Sprachdatei (die bleibt unberührt)");
ok(echt.t("kreis.memberCount", { count: 2, lng: "ro" }) === roGefuellt["kreis.memberCount_few"].replace("{{count}}", "2"),
  "…und `t()` liefert sie bei 2 auch aus");

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ${geheilt} Proben geheilt`);
process.exit(fail === 0 ? 0 : 1);
