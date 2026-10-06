/**
 * Erst-Start-Wortschatz — der EINZIGE fest eingebaute Text (Card 0.30).
 *
 * Die App lädt genau eine Sprache, und zwar die, die der Nutzer wählt. Vor
 * dieser Wahl ist keine Sprachdatei da — die Sprachwahl selbst wäre also
 * unbeschriftet. Dafür liegen diese paar Sätze fest im Bündel.
 *
 * **In ALLEN 27 Sprachen (1056aa).** Vorher lag hier nur Englisch, mit der
 * Begründung „vor der Wahl ist es niemandes Sprache". Aras hat das widerlegt,
 * indem er den Bildschirm einfach angeschaut hat: sein Browser steht auf
 * Deutsch, Deutsch war auch vorausgewählt — und trotzdem stand alles auf
 * Englisch. Vor der Wahl ist die Gerätesprache sehr wohl seine Sprache, der
 * Browser weiß sie längst (`deviceLanguage()`, ohne Server und ohne Ortung).
 * Sein Wort: „Dass einer, der kein Englisch kann, sofort verstehen kann was da
 * steht." Kosten: ein paar Kilobyte gegen ~100 KB je Sprachdatei.
 *
 * Weil alles fest liegt, schaltet die Sprachwahl beim Antippen einer anderen
 * Sprache SOFORT um — sie muss auf keinen Download warten.
 *
 * SO KLEIN WIE MÖGLICH — hier gehört nur hinein, was VOR der Wahl auf dem
 * Schirm steht. Alles andere kommt aus der gewählten Sprache. Jeder Text hier
 * wiegt jetzt 27-fach. Die Obergrenze steht als Prüfpunkt in
 * `tests/i18n-lazy-locales.smoke.mjs`.
 *
 * Die geladene Sprache gewinnt: bringt sie eigene `boot.*`-Texte mit (sobald
 * der Wartungs-Loop sie übersetzt), werden diese hier nicht darübergelegt.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WER DIESE DATEI ANFASST, BRICHT VIER TESTS. Sie stehen hier, damit sie
 * niemand suchen muss — 1056aa hat sie gesucht, zwei gefunden und damit einen
 * roten Deploy ausgelöst (Fehler #73):
 *
 *   • `tests/i18n-lazy-locales.smoke.mjs` — die Grenzen (27 Sprachen, höchstens
 *     8 Texte je Sprache, keine Sprache mit Lücken, alles zusammen unter 12 KB)
 *     und die Zusicherung „liegt komplett unter `boot.`".
 *   • `tests/i18n-missing-keys.smoke.mjs` — zieht die Schlüsselnamen über
 *     `bootTree("de")` in die Menge der bekannten Schlüssel.
 *   • `tests/i18n-offline-locale.spec.ts` — liest `t('boot.needsInternet')` und
 *     prüft den WORTLAUT. **Das ist der, der rot wurde.**
 *   • `tests/language-setup.spec.ts` — prüft die sichtbaren Texte des
 *     Bildschirms (Überschrift, Knöpfe, Fehlermeldung) in mehreren Sprachen.
 *
 * UND SO FINDET MAN SIE WIEDER. Ein grep nach dem NAMEN der Konstante findet
 * nur die ersten beiden — genau daran ging 1056aa vorbei. Die anderen zwei
 * hängen am i18n-SCHLÜSSEL bzw. am sichtbaren TEXT. Also beides suchen:
 *
 *     rg "BOOT_STRINGS|bootStrings|bootTree|boot\." tests/
 *
 * Zwei Fehl-Treffer sind normal (`contact-delivery.smoke.mjs`,
 * `signaling-mux.spec.ts`) — dort ist `boot` eine Variable bzw. eine Methode,
 * das sieht man beim Draufschauen.
 *
 * Die allgemeine Regel dahinter: Wer die FORM einer geteilten Konstante ändert,
 * sucht nicht nach dem Feature, sondern nach dem Namen der Konstante UND nach
 * dem, was sie ausliefert (Schlüssel, sichtbarer Text). Nur der Name reicht
 * nicht — die Tests, die an der Ausgabe hängen, kennen ihn gar nicht.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Die Texte, die VOR der Sprachwahl auf dem Schirm stehen. */
export interface BootStrings {
  /** Überschrift der Sprachwahl beim allerersten Start. */
  chooseLanguage: string;
  /** Screenreader-Name der zweiten Liste (alle übrigen Sprachen). Unsichtbar. */
  allLanguages: string;
  /**
   * Größe am jeweiligen Eintrag, `{{size}}` z.B. „102 KB". Bewusst „Größe"
   * und nicht „wird geladen": in der eigenen App (Android/PC) liegt die
   * Sprache schon bei, dort wäre von Herunterladen zu sprechen unwahr. Aras
   * hat ohnehin nach dem PLATZ gefragt („wie viel Platz es benötigt").
   */
  size: string;
  /** Knopf, der die Wahl bestätigt und den Download auslöst. */
  continue: string;
  /** Während die gewählte Sprache geladen wird. */
  loading: string;
  /** Ohne Netz und die Sprache war noch nie auf diesem Gerät. */
  needsInternet: string;
  /** Erneut versuchen. */
  retry: string;
}

/**
 * 1056aa: `boot.hint` ist ERSATZLOS weg — „Your language is downloaded once and
 * then works offline. You can change it later in the settings." Aras: „Keiner
 * denkt sofort, omg wenn ich jetzt falsch auswähle, dann kann ich nie wieder es
 * ändern… jedem ist sofort klar, das kann ich definitiv später auch ändern. Dass
 * es noch offline arbeitet, viele werden es nicht mal begreifen was es ist."
 * Die Größe je Eintrag (`size`) bleibt — die beantwortet seine ursprüngliche
 * Frage nach dem Platz.
 */
export const BOOT_STRINGS: Record<string, BootStrings> = {
  ar: {
    chooseLanguage: "اختر لغتك",
    allLanguages: "كل اللغات",
    size: "الحجم {{size}}",
    continue: "متابعة",
    loading: "جارٍ تحميل اللغة…",
    needsInternet: "يجب تنزيل هذه اللغة مرة واحدة. يرجى الاتصال بالإنترنت والمحاولة مرة أخرى.",
    retry: "حاول مرة أخرى",
  },
  bg: {
    chooseLanguage: "Изберете своя език",
    allLanguages: "Всички езици",
    size: "Размер {{size}}",
    continue: "Продължи",
    loading: "Езикът се зарежда…",
    needsInternet: "Този език трябва да се изтегли веднъж. Свържете се с интернет и опитайте отново.",
    retry: "Опитайте отново",
  },
  cs: {
    chooseLanguage: "Vyberte svůj jazyk",
    allLanguages: "Všechny jazyky",
    size: "Velikost {{size}}",
    continue: "Pokračovat",
    loading: "Načítání jazyka…",
    needsInternet: "Tento jazyk je nutné jednou stáhnout. Připojte se k internetu a zkuste to znovu.",
    retry: "Zkusit znovu",
  },
  da: {
    chooseLanguage: "Vælg dit sprog",
    allLanguages: "Alle sprog",
    size: "Størrelse {{size}}",
    continue: "Fortsæt",
    loading: "Indlæser sprog…",
    needsInternet: "Dette sprog skal hentes én gang. Opret forbindelse til internettet, og prøv igen.",
    retry: "Prøv igen",
  },
  de: {
    chooseLanguage: "Wähle deine Sprache",
    allLanguages: "Alle Sprachen",
    size: "Größe {{size}}",
    continue: "Weiter",
    loading: "Sprache wird geladen…",
    needsInternet: "Diese Sprache muss einmal geladen werden. Verbinde dich mit dem Internet und versuch es noch einmal.",
    retry: "Erneut versuchen",
  },
  el: {
    chooseLanguage: "Επιλέξτε τη γλώσσα σας",
    allLanguages: "Όλες οι γλώσσες",
    size: "Μέγεθος {{size}}",
    continue: "Συνέχεια",
    loading: "Φόρτωση γλώσσας…",
    needsInternet: "Αυτή η γλώσσα πρέπει να ληφθεί μία φορά. Συνδεθείτε στο διαδίκτυο και δοκιμάστε ξανά.",
    retry: "Δοκιμάστε ξανά",
  },
  en: {
    chooseLanguage: "Choose your language",
    allLanguages: "All languages",
    size: "Size {{size}}",
    continue: "Continue",
    loading: "Loading language…",
    needsInternet: "This language has to be downloaded once. Please connect to the internet and try again.",
    retry: "Try again",
  },
  es: {
    chooseLanguage: "Elige tu idioma",
    allLanguages: "Todos los idiomas",
    size: "Tamaño {{size}}",
    continue: "Continuar",
    loading: "Cargando idioma…",
    needsInternet: "Este idioma debe descargarse una vez. Conéctate a internet e inténtalo de nuevo.",
    retry: "Inténtalo de nuevo",
  },
  et: {
    chooseLanguage: "Vali oma keel",
    allLanguages: "Kõik keeled",
    size: "Suurus {{size}}",
    continue: "Jätka",
    loading: "Keele laadimine…",
    needsInternet: "See keel tuleb ühe korra alla laadida. Ühenda internetiga ja proovi uuesti.",
    retry: "Proovi uuesti",
  },
  fi: {
    chooseLanguage: "Valitse kielesi",
    allLanguages: "Kaikki kielet",
    size: "Koko {{size}}",
    continue: "Jatka",
    loading: "Ladataan kieltä…",
    needsInternet: "Tämä kieli on ladattava kerran. Yhdistä internetiin ja yritä uudelleen.",
    retry: "Yritä uudelleen",
  },
  fr: {
    chooseLanguage: "Choisissez votre langue",
    allLanguages: "Toutes les langues",
    size: "Taille {{size}}",
    continue: "Continuer",
    loading: "Chargement de la langue…",
    needsInternet: "Cette langue doit être téléchargée une fois. Connectez-vous à Internet et réessayez.",
    retry: "Réessayer",
  },
  hr: {
    chooseLanguage: "Odaberite svoj jezik",
    allLanguages: "Svi jezici",
    size: "Veličina {{size}}",
    continue: "Nastavi",
    loading: "Učitavanje jezika…",
    needsInternet: "Ovaj jezik potrebno je jednom preuzeti. Povežite se s internetom i pokušajte ponovno.",
    retry: "Pokušaj ponovno",
  },
  hu: {
    chooseLanguage: "Válaszd ki a nyelvedet",
    allLanguages: "Minden nyelv",
    size: "Méret {{size}}",
    continue: "Tovább",
    loading: "Nyelv betöltése…",
    needsInternet: "Ezt a nyelvet egyszer le kell tölteni. Csatlakozz az internethez, és próbáld újra.",
    retry: "Próbáld újra",
  },
  it: {
    chooseLanguage: "Scegli la tua lingua",
    allLanguages: "Tutte le lingue",
    size: "Dimensione {{size}}",
    continue: "Continua",
    loading: "Caricamento della lingua…",
    needsInternet: "Questa lingua deve essere scaricata una volta. Collegati a internet e riprova.",
    retry: "Riprova",
  },
  lt: {
    chooseLanguage: "Pasirinkite savo kalbą",
    allLanguages: "Visos kalbos",
    size: "Dydis {{size}}",
    continue: "Tęsti",
    loading: "Įkeliama kalba…",
    needsInternet: "Šią kalbą reikia vieną kartą atsisiųsti. Prisijunkite prie interneto ir bandykite dar kartą.",
    retry: "Bandyti dar kartą",
  },
  lv: {
    chooseLanguage: "Izvēlieties savu valodu",
    allLanguages: "Visas valodas",
    size: "Izmērs {{size}}",
    continue: "Turpināt",
    loading: "Notiek valodas ielāde…",
    needsInternet: "Šī valoda vienreiz jālejupielādē. Izveidojiet savienojumu ar internetu un mēģiniet vēlreiz.",
    retry: "Mēģināt vēlreiz",
  },
  mt: {
    chooseLanguage: "Agħżel il-lingwa tiegħek",
    allLanguages: "Il-lingwi kollha",
    size: "Daqs {{size}}",
    continue: "Kompli",
    loading: "Qed titgħabba l-lingwa…",
    needsInternet: "Din il-lingwa trid titniżżel darba. Qabbad mal-internet u erġa' pprova.",
    retry: "Erġa' pprova",
  },
  nl: {
    chooseLanguage: "Kies je taal",
    allLanguages: "Alle talen",
    size: "Grootte {{size}}",
    continue: "Doorgaan",
    loading: "Taal laden…",
    needsInternet: "Deze taal moet één keer worden gedownload. Maak verbinding met internet en probeer het opnieuw.",
    retry: "Opnieuw proberen",
  },
  no: {
    chooseLanguage: "Velg språket ditt",
    allLanguages: "Alle språk",
    size: "Størrelse {{size}}",
    continue: "Fortsett",
    loading: "Laster språk…",
    needsInternet: "Dette språket må lastes ned én gang. Koble til internett og prøv igjen.",
    retry: "Prøv igjen",
  },
  pl: {
    chooseLanguage: "Wybierz swój język",
    allLanguages: "Wszystkie języki",
    size: "Rozmiar {{size}}",
    continue: "Dalej",
    loading: "Ładowanie języka…",
    needsInternet: "Ten język trzeba raz pobrać. Połącz się z internetem i spróbuj ponownie.",
    retry: "Spróbuj ponownie",
  },
  pt: {
    chooseLanguage: "Escolhe o teu idioma",
    allLanguages: "Todos os idiomas",
    size: "Tamanho {{size}}",
    continue: "Continuar",
    loading: "A carregar o idioma…",
    needsInternet: "Este idioma tem de ser transferido uma vez. Liga-te à internet e tenta novamente.",
    retry: "Tentar novamente",
  },
  ro: {
    chooseLanguage: "Alege-ți limba",
    allLanguages: "Toate limbile",
    size: "Dimensiune {{size}}",
    continue: "Continuă",
    loading: "Se încarcă limba…",
    needsInternet: "Această limbă trebuie descărcată o dată. Conectează-te la internet și încearcă din nou.",
    retry: "Încearcă din nou",
  },
  ru: {
    chooseLanguage: "Выберите свой язык",
    allLanguages: "Все языки",
    size: "Размер {{size}}",
    continue: "Продолжить",
    loading: "Загрузка языка…",
    needsInternet: "Этот язык нужно загрузить один раз. Подключитесь к интернету и попробуйте снова.",
    retry: "Попробовать снова",
  },
  sk: {
    chooseLanguage: "Vyberte si svoj jazyk",
    allLanguages: "Všetky jazyky",
    size: "Veľkosť {{size}}",
    continue: "Pokračovať",
    loading: "Načítava sa jazyk…",
    needsInternet: "Tento jazyk je potrebné raz stiahnuť. Pripojte sa na internet a skúste to znova.",
    retry: "Skúsiť znova",
  },
  sl: {
    chooseLanguage: "Izberite svoj jezik",
    allLanguages: "Vsi jeziki",
    size: "Velikost {{size}}",
    continue: "Naprej",
    loading: "Nalaganje jezika…",
    needsInternet: "Ta jezik je treba enkrat prenesti. Povežite se z internetom in poskusite znova.",
    retry: "Poskusite znova",
  },
  sv: {
    chooseLanguage: "Välj ditt språk",
    allLanguages: "Alla språk",
    size: "Storlek {{size}}",
    continue: "Fortsätt",
    loading: "Laddar språk…",
    needsInternet: "Det här språket måste hämtas en gång. Anslut till internet och försök igen.",
    retry: "Försök igen",
  },
  uk: {
    chooseLanguage: "Виберіть свою мову",
    allLanguages: "Усі мови",
    size: "Розмір {{size}}",
    continue: "Продовжити",
    loading: "Завантаження мови…",
    needsInternet: "Цю мову потрібно завантажити один раз. Підключіться до інтернету та спробуйте ще раз.",
    retry: "Спробувати ще раз",
  },
};

/** Rückfall, wenn ein Code nicht im Wortschatz steht (dürfte nie greifen). */
export const BOOT_LANGUAGE = "en";

/**
 * Der Erst-Start-Wortschatz in der gewünschten Sprache. Unbekannter Code →
 * Englisch, damit der Bildschirm nie ohne Beschriftung dasteht (R5).
 */
export function bootStrings(code: string | undefined | null): BootStrings {
  return (code && BOOT_STRINGS[code]) || BOOT_STRINGS[BOOT_LANGUAGE];
}

/**
 * The playground notice (0 App Module 0.1.79, band 0) on the language picker.
 * On dev it stands from the very first screen, and that is this one — before
 * any language file is there. It lives beside `BOOT_STRINGS`, not in it: the
 * notice exists on the dev hosts only, so it carries German and English and
 * nothing more instead of weighing 27-fold for every live user; any other
 * language reads the English one. Word for word the `playground.*` texts of
 * de.json / en.json (`tests/playground-boot.smoke.mjs` holds them together).
 */
export interface BootPlaygroundStrings {
  title: string;
  body: string;
  toRealApp: string;
  dismissAria: string;
}

export const BOOT_PLAYGROUND: Record<"de" | "en", BootPlaygroundStrings> = {
  de: {
    title: "Spielwiese – nicht die echte App",
    body: "Hier kannst du alles ausprobieren. Alles hier wird jede Nacht um 3 Uhr gelöscht: Konten, Kontakte und Chats. Nichts davon kommt in der echten App an.",
    toRealApp: "Zur echten App",
    dismissAria: "Hinweis schließen",
  },
  en: {
    title: "Playground – not the real app",
    body: "Try out anything here. Everything here is deleted every night at 3 a.m.: accounts, contacts and chats. None of it reaches the real app.",
    toRealApp: "To the real app",
    dismissAria: "Close notice",
  },
};

/** The playground notice in the tapped language — German for German, else English. */
export function bootPlayground(code: string | undefined | null): BootPlaygroundStrings {
  return code === "de" ? BOOT_PLAYGROUND.de : BOOT_PLAYGROUND.en;
}

/** Als i18next-Baum (`{ boot: … }`) für eine Sprache. */
export function bootTree(code: string | undefined | null): { boot: BootStrings } {
  return { boot: bootStrings(code) };
}
