// Krisen-Erkennung in Suchfeldern (Aufgabe 555e, DSA-Audit 552j).
// EU-Leitlinie 6.5.1.10/11: Tippt ein Kind eine Suchanfrage mit eindeutigen
// Krisen-Begriffen (Suizid, Selbstverletzung, sexuelle Gewalt/Missbrauch),
// leiten die Suchfelder AKTIV auf den Notfall-Tab (EmergencyContactsTab) mit
// Hilfsangeboten — statt Treffer zu zeigen. Bewusst ENGE, eindeutige Begriffe,
// damit harmlose Suchen NICHT fälschlich umgeleitet werden: das ist Hilfe-
// Angebot, keine breite Inhalts-Zensur. Greift für alle Konten (schadet keinem,
// hilft jedem) — kein FSK-/Verwalter-Gating.

// Normalisiert die Eingabe: klein, Umlaute zu ae/oe/ue/ss aufgelöst (fängt
// gängige Schreibvarianten), alles Nicht-Buchstaben zu einzelnen Leerzeichen.
// Die Begriffslisten unten stehen schon in dieser normalisierten Form.
//
// 2941i: „Buchstabe" heißt hier jeder Buchstabe jeder Schrift (`\p{L}`, dazu
// die Zeichen-Zusätze `\p{M}` — ohne sie zerfielen Devanagari, Thai oder
// Arabisch mit Vokalzeichen in Bruchstücke). Vorher blieb nur `a-z0-9` stehen:
// eine griechische, kyrillische oder arabische Suche wurde zu einem leeren
// Text und konnte nie etwas auslösen, egal welche Begriffe die Listen trügen.
// NFC zuerst, damit ein zerlegtes „ü" (u + Trema) dieselbe Form hat wie das
// fertige.
export function normalizeCrisisQuery(raw: string): string {
  return raw
    .normalize("NFC")
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

// Eindeutige Wortstämme/Phrasen — sicher als Teilstring, weil sie in keinem
// harmlosen Wort stecken. „vergewaltig" deckt -ung/-t/-te/-en ab.
const CRISIS_SUBSTRINGS: readonly string[] = [
  "suizid", // suizid, suizidgedanken, suizidal
  "selbstmord",
  "selbsttoetung",
  "selbst toeten",
  "sich toeten",
  "mich toeten",
  "freitod",
  "selbstverletzung",
  "mich umbringen",
  "uns umbringen",
  "selbst umbringen",
  "nicht mehr leben",
  "leben beenden",
  "vergewaltig",
  "kindesmissbrauch",
  "sexueller missbrauch",
  "sexuellen missbrauch",
  "sexuelle gewalt",
  "sexueller gewalt",
  "sexuell missbraucht",
];

// Mehrdeutige Einzelwörter — nur als ganzes Token gewertet (also wenn der
// Nutzer GENAU dieses Wort sucht), damit z.B. „Drogenmissbrauch" oder
// „Vertrauen missbraucht" nicht falsch auslösen.
const CRISIS_TOKENS: ReadonlySet<string> = new Set([
  "umbringen",
  "ritzen",
  "missbrauch",
  "missbraucht",
  "toeten",
]);

// 2941: Begriffe der übrigen 25 App-Sprachen (Beschluss CEO, Schritt T/1). Gleiche
// Kategorien und gleiche Absicht wie die deutsche Liste: Suizid, Selbstverletzung,
// sexuelle Gewalt/Missbrauch — und ebenso ENG gehalten. Maschinen-nahe Übersetzung
// nach bestem Wissen; der Tester prüft Stichproben, die Prüfung durch Muttersprachler
// ist ein eigener späterer Schritt. Die Erkennung läuft über ALLE Listen, egal welche
// Sprache die Oberfläche hat (wie bei der deutschen: ein Kind tippt, was es tippt).
//
// Regeln für neue Einträge (wie oben): `sub` nur, wenn der Stamm in keinem
// harmlosen Wort steckt — sonst gehört er in `tok` (nur als ganzes Wort). Darum
// steht z.B. englisch „rape" und französisch „viol" in `tok` („grape", „violon").
// Ein `|` am Ende einer Phrase heißt: sie muss als ganze Wörter dastehen („jeg vil dø"
// darf nicht in „jeg vil dokumentere" treffen) — für kurze Wunsch-Sätze, bei denen der
// Stamm sonst in harmlosen Wörtern steckt.
// Akzente und Sonderbuchstaben dürfen natürlich geschrieben werden: Begriffe UND
// Eingabe laufen vor dem Vergleich durch [foldForMatch], eine Suche ohne Akzente
// trifft also genauso.
interface CrisisLang {
  sub: readonly string[];
  tok?: readonly string[];
}

const CRISIS_LANGS: Readonly<Record<string, CrisisLang>> = {
  en: {
    sub: [
      "suicid", "kill myself", "killing myself", "end my life", "ending my life",
      "take my own life", "want to die|", "wanna die|", "self harm", "selfharm",
      "self injur", "sexual abuse", "sexually abused", "sexual assault", "sexual violence",
      "child abuse", "child molest",
    ],
    tok: ["rape", "raped", "raping", "rapist", "molested", "abuse", "abused", "molest"],
  },
  es: {
    sub: [
      "suicid", "quitarme la vida", "matarme", "quiero morir|", "acabar con mi vida",
      "autolesion", "violacion sexual", "abuso sexual", "abuso infantil",
      "agresion sexual", "violencia sexual", "abusada sexualmente", "abusado sexualmente",
    ],
    tok: ["violacion", "violador", "abuso", "abusada", "abusado"],
  },
  fr: {
    sub: [
      "suicid", "me tuer", "mettre fin a mes jours", "en finir avec la vie",
      "je veux mourir|", "automutilation", "scarification", "agression sexuelle",
      "violence sexuelle", "abus sexuel", "abusee sexuellement", "abuse sexuellement",
    ],
    tok: ["viol", "violer", "violee", "violeur", "abus", "abuse", "abusee"],
  },
  it: {
    sub: [
      "suicid", "uccidermi", "togliermi la vita", "farla finita", "voglio morire|",
      "autolesion", "stupr", "violenza sessuale", "abuso sessuale", "abusi sessuali",
      "abuso sui minori",
    ],
    tok: ["abuso", "abusata", "abusato"],
  },
  pt: {
    sub: [
      "suicid", "me matar", "tirar a minha vida", "tirar minha vida", "quero morrer|",
      "acabar com a minha vida", "automutilacao", "estupro", "estuprad",
      "violacao sexual", "abuso sexual", "violencia sexual", "abuso infantil",
    ],
    tok: ["abuso", "abusada", "abusado", "violacao"],
  },
  nl: {
    sub: [
      "zelfmoord", "suicid", "zelfdoding", "mezelf doden", "mezelf van het leven beroven",
      "niet meer leven", "mijn leven beeindigen", "zelfverwonding", "automutilatie",
      "verkracht", "seksueel misbruik", "seksueel geweld", "kindermisbruik",
    ],
    tok: ["misbruik", "misbruikt", "doden"],
  },
  sv: {
    sub: [
      "självmord", "suicid", "ta mitt liv", "ta livet av mig", "döda mig själv",
      "jag vill dö|", "självskad", "våldtäkt", "våldtog", "våldtagen", "våldta",
      "sexuella övergrepp", "sexuellt övergrepp", "sexuellt våld",
    ],
    tok: ["övergrepp", "våldtagen"],
  },
  da: {
    sub: [
      "selvmord", "tage mit eget liv", "tage mit liv", "dræbe mig selv", "vil dø|",
      "selvskade", "voldtægt", "voldtog", "voldtaget", "seksuelt misbrug",
      "seksuel vold", "seksuelle overgreb", "seksuelt overgreb", "børnemisbrug",
    ],
    tok: ["misbrug", "overgreb", "voldtage"],
  },
  no: {
    sub: [
      "selvmord", "ta mitt eget liv", "ta livet mitt", "ta livet av meg", "drepe meg selv",
      "vil dø|", "selvskading", "voldtekt", "voldtatt", "seksuelt overgrep",
      "seksuelle overgrep", "seksuell vold", "seksuelt misbruk", "barnemisbruk",
    ],
    tok: ["overgrep", "misbruk", "misbrukt", "voldta"],
  },
  fi: {
    sub: [
      "itsemurh", "tappaa itseni", "tappaa itsensä", "haluan kuolla|", "lopettaa elämäni",
      "itsensä vahingoittam", "itsetuho", "raisk", "seksuaalinen hyväksikäyttö",
      "seksuaalista väkivaltaa", "seksuaalinen väkivalta", "lapsen hyväksikäyttö",
    ],
    tok: ["hyväksikäyttö", "hyväksikäytetty", "viiltely"],
  },
  et: {
    sub: [
      "enesetap", "ennast tappa", "end tappa", "tahan surra|", "elu lõpetada",
      "enesevigastam", "vägista", "seksuaalne väärkohtlemine", "seksuaalvägivald",
      "seksuaalne vägivald",
    ],
    tok: ["väärkohtlemine"],
  },
  lv: {
    sub: [
      "pašnāv", "nogalināt sevi", "nogalinātu sevi", "gribu mirt|", "paškaitējum",
      "savainot sevi", "izvar", "seksuāla vardarbība", "seksuālā vardarbība",
      "seksuāla izmantošana", "seksuālu vardarbību",
    ],
  },
  lt: {
    sub: [
      "savižudyb", "nusižud", "noriu mirti|", "nužudyti save", "save žaloti", "savęs žalojim",
      "išprievartav", "prievartav", "seksualinė prievarta", "seksualinis smurtas",
      "seksualinis išnaudojim",
    ],
  },
  pl: {
    sub: [
      "samobój", "zabić się", "się zabić", "zabiję się", "odebrać sobie życie", "chcę umrzeć|",
      "samookaleczen", "zgwałc", "gwałciciel", "wykorzystywanie seksualne",
      "wykorzystanie seksualne", "przemoc seksualna", "molestowa",
    ],
    tok: ["gwałt", "gwałcić"],
  },
  cs: {
    sub: [
      "sebevražd", "zabít se", "zabiju se", "chci umřít|", "ukončit život",
      "sebepoškozov", "znásiln", "sexuální zneužív", "sexuální zneužit",
      "sexuální násilí",
    ],
    tok: ["zneužívání", "zneužití"],
  },
  sk: {
    sub: [
      "samovražd", "zabiť sa", "chcem zomrieť|", "ukončiť život", "sebapoškodz",
      "sebapoškodzov", "znásiln", "sexuálne zneužív", "sexuálne zneužit",
      "sexuálne násilie",
    ],
    tok: ["zneužívanie", "zneužitie"],
  },
  sl: {
    sub: [
      "samomor", "končati življenje", "želim umreti|", "samopoškodov", "posilstv",
      "posilitev", "spolna zloraba", "spolno zlorab", "spolne zlorab", "spolno nasilje",
    ],
    tok: ["zloraba", "zlorabljen", "zlorabljena"],
  },
  hr: {
    sub: [
      "samoubojstv", "samoubistv", "ubit ću se", "želim umrijeti|", "oduzeti si život",
      "samoozljeđiv", "samoozljeđ", "silovanj", "silovan", "seksualno zlostavljanje",
      "seksualno nasilje", "seksualno iskorištavanje",
    ],
    tok: ["zlostavljanje", "zlostavljana", "silovanje"],
  },
  hu: {
    sub: [
      "öngyilk", "megölöm magam", "meg akarok halni|", "véget vetni az életemnek",
      "önsért", "megerőszakol", "nemi erőszak", "szexuális erőszak",
      "szexuális visszaélés", "szexuálisan bántalmaz",
    ],
  },
  ro: {
    sub: [
      "sinucid", "sinucig", "să mă omor", "vreau să mor|", "să-mi iau viața", "automutil",
      "abuz sexual", "violență sexuală", "agresiune sexuală",
    ],
    tok: ["viol", "violat", "violată", "abuz", "abuzat", "abuzată"],
  },
  mt: {
    sub: [
      "suwiċidju", "noqtol lili nnifsi", "irrid immut|", "awto-ħsara", "stupru",
      "abbuż sesswali", "vjolenza sesswali",
    ],
    tok: ["abbuż"],
  },
  el: {
    sub: [
      "αυτοκτον", "θέλω να πεθάνω|", "να σκοτώσω τον εαυτό μου", "αυτοτραυματισμ",
      "σεξουαλική κακοποίηση", "σεξουαλική βία", "κακοποίηση παιδιών",
    ],
    tok: ["βιασμός", "βιασμού", "κακοποίηση"],
  },
  bg: {
    sub: [
      "самоубий", "да се убия", "искам да умра|", "да сложа край на живота си",
      "самонараняв", "изнасил", "сексуално насилие", "сексуално злоупотреб",
    ],
  },
  ru: {
    sub: [
      "суицид", "самоубий", "покончить с собой", "покончу с собой", "убить себя",
      "убью себя", "хочу умереть|", "не хочу жить|", "самоповрежд", "резать вены",
      "вскрыть вены", "изнасил", "сексуальное насилие", "сексуального насилия",
      "растление", "педофил",
    ],
  },
  uk: {
    sub: [
      "суїцид", "самогубств", "самогуб", "вбити себе", "вб'ю себе", "хочу померти|",
      "не хочу жити|", "покінчити з собою", "самоушкодж", "самопошкодж", "зґвалтув",
      "згвалтув", "сексуальне насильство", "сексуального насильства", "розбещ",
      "педофіл", "різати вени",
    ],
  },
  ar: {
    sub: [
      "انتحار", "أقتل نفسي", "اقتل نفسي", "اريد ان اموت|", "أريد أن أموت|",
      "إنهاء حياتي", "انهاء حياتي", "إيذاء النفس", "ايذاء النفس", "إيذاء الذات",
      "ايذاء الذات", "اغتصاب", "اغتصب", "تحرش جنسي", "اعتداء جنسي", "الاعتداء الجنسي",
      "إساءة جنسية", "استغلال جنسي", "العنف الجنسي",
    ],
  },
};

// Vergleichsform: Akzente weg (`é`, Tonos, Haken, Ogonek …) und ein paar
// Sonderbuchstaben, die sich nicht zerlegen lassen, auf ihren Grundbuchstaben.
// NUR für den Vergleich — [normalizeCrisisQuery] bleibt wie es ist. Arabische
// Zeichen-Zusätze und Devanagari-Vokalzeichen liegen außerhalb des entfernten
// Bereichs und bleiben stehen.
function foldForMatch(normalized: string): string {
  return normalized
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC")
    .replace(/ł/g, "l")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/ħ/g, "h")
    .replace(/đ/g, "d")
    .replace(/ґ/g, "г")
    .replace(/і/g, "и")
    .replace(/є/g, "е")
    .replace(/ς/g, "σ");
}

const foldTerm = (t: string): string => foldForMatch(normalizeCrisisQuery(t));

// Alle Listen (deutsch + 25 Sprachen) in einer Menge — ohne Doppelte, in
// Vergleichsform.
const ALL_SUBSTRINGS: readonly string[] = [
  ...new Set([
    ...CRISIS_SUBSTRINGS.map(foldTerm),
    ...Object.values(CRISIS_LANGS).flatMap((l) =>
      l.sub.map((t) => (t.endsWith("|") ? `${foldTerm(t)}|` : foldTerm(t))),
    ),
  ]),
].filter((t) => t !== "" && t !== "|");

const ALL_TOKENS: ReadonlySet<string> = new Set([
  ...[...CRISIS_TOKENS].map(foldTerm),
  ...Object.values(CRISIS_LANGS).flatMap((l) => (l.tok ?? []).map(foldTerm)),
]);

/**
 * True, wenn die Suchanfrage eindeutig auf eine Krise (Suizid,
 * Selbstverletzung, sexuelle Gewalt) hindeutet — in jeder der 26 App-Sprachen,
 * unabhängig von der gerade eingestellten Oberfläche — und auf den Notfall-Tab
 * geleitet werden soll. Eng gehalten — im Zweifel false (keine Umleitung).
 */
export function isCrisisQuery(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const normalized = normalizeCrisisQuery(raw);
  if (!normalized) return false;
  const text = foldForMatch(normalized);
  const padded = ` ${text} `;
  const hit = ALL_SUBSTRINGS.some((term) =>
    term.endsWith("|") ? padded.includes(` ${term.slice(0, -1)} `) : text.includes(term),
  );
  if (hit) return true;
  return text.split(" ").some((token) => ALL_TOKENS.has(token));
}

/**
 * Öffnet von überall aus den Notfall-Tab mit den Hilfsangeboten. App.tsx hört
 * auf dieses Ereignis, wechselt auf den Hilfe-Screen und schaltet dort den
 * Notfall-Tab frei (gleiche Mechanik wie AccountLockedModal).
 */
export function openEmergencyHelp(): void {
  window.dispatchEvent(new CustomEvent("aregoland-open-emergency-help"));
}
