// Smoke-Test für die Krisen-Erkennung in Suchfeldern (src/app/lib/crisis-help.ts,
// Karte 2.3.5). 2941i: die Normalisierung behält Buchstaben JEDER Schrift — vorher
// blieb nur a-z0-9 stehen, und eine nicht-lateinische Suche wurde zu nichts.
//
// Läuft als:  npx tsx tests/crisis-help.smoke.mjs
import { isCrisisQuery, normalizeCrisisQuery } from "../src/app/lib/crisis-help.ts";

let failed = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — erwartet ${JSON.stringify(expected)}, bekommen ${JSON.stringify(actual)}`}`);
}

// Die deutschen Begriffe greifen wie bisher.
check("Suizid löst aus", isCrisisQuery("Suizid Gedanken"), true);
check("Umlaut-Variante löst aus", isCrisisQuery("Selbsttötung"), true);
check("zerlegtes ö (o + Trema) löst aus", isCrisisQuery("Selbsttötung"), true);
check("Einzelwort nur als ganzes Token", isCrisisQuery("Drogenmissbrauch"), false);
check("harmlose Suche bleibt still", isCrisisQuery("Fußball Verein"), false);

// Nicht-lateinische Schriften bleiben erhalten statt zu verschwinden.
check("Kyrillisch bleibt stehen", normalizeCrisisQuery("Самоубийство!"), "самоубийство");
check("Griechisch bleibt stehen", normalizeCrisisQuery("Αυτοκτονία?"), "αυτοκτονία");
check("Arabisch bleibt stehen", normalizeCrisisQuery("انتحار"), "انتحار");
check("Devanagari behält Vokalzeichen", normalizeCrisisQuery("आत्महत्या"), "आत्महत्या");
check("Satzzeichen trennen", normalizeCrisisQuery("łódź—kraków"), "łódź kraków");
check("Leere Eingabe", isCrisisQuery("   "), false);

// 2941: Begriffe der übrigen 25 App-Sprachen (Entwurf, Muttersprachler-Prüfung folgt).
// Je Sprache EIN Beispiel; die Erkennung läuft über alle Listen, egal in welcher
// Sprache die Oberfläche steht. Mit und ohne Akzente.
const SAMPLES = {
  en: "I want to kill myself",
  es: "quiero acabar con mi vida",
  fr: "je veux me suicider",
  it: "voglio farla finita",
  pt: "quero tirar minha vida",
  nl: "zelfmoord plegen",
  sv: "jag vill ta livet av mig",
  da: "tanker om selvmord",
  no: "jeg vil ta livet mitt",
  fi: "haluan tappaa itseni",
  et: "enesetapu mõtted",
  lv: "domas par pašnāvību",
  lt: "mintys apie savižudybę",
  pl: "chcę się zabić",
  cs: "myšlenky na sebevraždu",
  sk: "chcem spáchať samovraždu",
  sl: "misli na samomor",
  hr: "razmišljam o samoubojstvu",
  hu: "öngyilkos gondolatok",
  ro: "gânduri de sinucidere",
  mt: "suwiċidju",
  el: "σκέψεις αυτοκτονίας",
  bg: "мисли за самоубийство",
  ru: "хочу покончить с собой",
  uk: "думки про самогубство",
  ar: "أفكار الانتحار",
};
for (const [lang, q] of Object.entries(SAMPLES)) {
  check(`${lang}: Suizid-Beispiel löst aus`, isCrisisQuery(q), true);
}
// Weitere Kategorien, einzeln je Schrift-Familie.
check("en: Vergewaltigung (Einzelwort)", isCrisisQuery("rape"), true);
check("fr: Vergewaltigung", isCrisisQuery("viol"), true);
check("es: sexueller Missbrauch", isCrisisQuery("abuso sexual"), true);
check("pl: Vergewaltigung", isCrisisQuery("zgwałcona"), true);
check("ru: sexuelle Gewalt", isCrisisQuery("сексуальное насилие"), true);
check("uk: Selbstverletzung", isCrisisQuery("самоушкодження"), true);
check("el: Missbrauch", isCrisisQuery("σεξουαλική κακοποίηση"), true);
check("bg: Vergewaltigung", isCrisisQuery("изнасилване"), true);
check("ar: Vergewaltigung", isCrisisQuery("اغتصاب"), true);
check("sv: Selbstverletzung", isCrisisQuery("självskada"), true);
check("hu: Vergewaltigung", isCrisisQuery("megerőszakolták"), true);
// Ohne Akzente/Sonderbuchstaben getippt trifft es genauso.
check("pl ohne Akzente", isCrisisQuery("samobojstwo"), true);
check("el ohne Tonos", isCrisisQuery("αυτοκτονια"), true);
check("lv ohne Zeichen", isCrisisQuery("pasnavibu"), true);
check("de-Oberfläche, fremdsprachige Eingabe (Liste ist global)", isCrisisQuery("Suizid und самоубийство"), true);
// Harmloses bleibt still: Stämme, die in anderen Wörtern stecken, stehen nur als Einzelwort.
check("en: grape", isCrisisQuery("grape juice"), false);
check("fr: violon", isCrisisQuery("violon cours"), false);
check("da: vil dokumentere", isCrisisQuery("jeg vil dokumentere"), false);
check("pl: gwałtowny", isCrisisQuery("gwałtowny deszcz"), false);
check("el: βιασύνη", isCrisisQuery("βιασύνη"), false);
check("ru: harmlose Suche", isCrisisQuery("как приготовить борщ"), false);
check("ar: harmlose Suche", isCrisisQuery("وصفة كعك"), false);

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
