// Texts of the Nest home page (5995o; sheet Nest-Heimnetz-Fassung2-5995).
//
// The page is opened in any browser of the home network, so it cannot know the
// app's language: it speaks the browser's language when the app has it, else
// English (Aras, Q1475). English is the source (Rule 25); German is the
// designer's text table word for word. The language list is the app's
// (src/i18n/locales) — a new app language gets its line here in the same go.
//
// {name} and {alId} are filled in by nest-home-page.js (HTML-escaped there).

export const HOME_TEXTS = {
  en: { connect: 'Connect with Aregoland', scan: 'Scan with your phone or enter in the app:', open: 'Open in Aregoland', linked: 'Connected with {name} ({alId})', linkedNoName: 'Connected with an Aregoland account', waiting: 'The code is being prepared …' },
  de: { connect: 'Mit Aregoland verbinden', scan: 'Mit dem Handy scannen oder in der App eingeben:', open: 'In Aregoland öffnen', linked: 'Verbunden mit {name} ({alId})', linkedNoName: 'Mit einem Aregoland-Konto verbunden', waiting: 'Der Code wird vorbereitet …' },
  ar: { connect: 'الاتصال بـ Aregoland', scan: 'امسح الرمز بهاتفك أو أدخله في التطبيق:', open: 'فتح في Aregoland', linked: 'متصل بـ {name} ({alId})', linkedNoName: 'متصل بحساب Aregoland', waiting: 'جارٍ تجهيز الرمز …' },
  bg: { connect: 'Свързване с Aregoland', scan: 'Сканирайте с телефона или въведете в приложението:', open: 'Отваряне в Aregoland', linked: 'Свързано с {name} ({alId})', linkedNoName: 'Свързано с акаунт в Aregoland', waiting: 'Кодът се подготвя …' },
  cs: { connect: 'Propojit s Aregoland', scan: 'Naskenujte telefonem nebo zadejte v aplikaci:', open: 'Otevřít v Aregoland', linked: 'Propojeno s {name} ({alId})', linkedNoName: 'Propojeno s účtem Aregoland', waiting: 'Kód se připravuje …' },
  da: { connect: 'Forbind med Aregoland', scan: 'Scan med din telefon eller indtast i appen:', open: 'Åbn i Aregoland', linked: 'Forbundet med {name} ({alId})', linkedNoName: 'Forbundet med en Aregoland-konto', waiting: 'Koden bliver klargjort …' },
  el: { connect: 'Σύνδεση με το Aregoland', scan: 'Σαρώστε με το κινητό σας ή πληκτρολογήστε στην εφαρμογή:', open: 'Άνοιγμα στο Aregoland', linked: 'Συνδέθηκε με {name} ({alId})', linkedNoName: 'Συνδέθηκε με λογαριασμό Aregoland', waiting: 'Ο κωδικός ετοιμάζεται …' },
  es: { connect: 'Conectar con Aregoland', scan: 'Escanéalo con el móvil o introdúcelo en la app:', open: 'Abrir en Aregoland', linked: 'Conectado con {name} ({alId})', linkedNoName: 'Conectado con una cuenta de Aregoland', waiting: 'Se está preparando el código …' },
  et: { connect: 'Ühenda Aregolandiga', scan: 'Skaneeri telefoniga või sisesta rakenduses:', open: 'Ava Aregolandis', linked: 'Ühendatud: {name} ({alId})', linkedNoName: 'Ühendatud Aregolandi kontoga', waiting: 'Koodi valmistatakse ette …' },
  fi: { connect: 'Yhdistä Aregolandiin', scan: 'Skannaa puhelimella tai syötä sovelluksessa:', open: 'Avaa Aregolandissa', linked: 'Yhdistetty: {name} ({alId})', linkedNoName: 'Yhdistetty Aregoland-tiliin', waiting: 'Koodia valmistellaan …' },
  fr: { connect: 'Connecter à Aregoland', scan: 'Scannez avec votre téléphone ou saisissez-le dans l’app :', open: 'Ouvrir dans Aregoland', linked: 'Connecté à {name} ({alId})', linkedNoName: 'Connecté à un compte Aregoland', waiting: 'Le code est en préparation …' },
  hr: { connect: 'Poveži s Aregolandom', scan: 'Skenirajte mobitelom ili unesite u aplikaciji:', open: 'Otvori u Aregolandu', linked: 'Povezano s {name} ({alId})', linkedNoName: 'Povezano s Aregoland računom', waiting: 'Kod se priprema …' },
  hu: { connect: 'Csatlakozás az Aregolandhez', scan: 'Olvasd be a telefonoddal, vagy írd be az alkalmazásban:', open: 'Megnyitás az Aregolandben', linked: 'Csatlakoztatva: {name} ({alId})', linkedNoName: 'Egy Aregoland-fiókhoz csatlakoztatva', waiting: 'A kód előkészítése folyamatban …' },
  it: { connect: 'Collega ad Aregoland', scan: 'Scansiona con il telefono o inseriscilo nell’app:', open: 'Apri in Aregoland', linked: 'Collegato a {name} ({alId})', linkedNoName: 'Collegato a un account Aregoland', waiting: 'Il codice è in preparazione …' },
  lt: { connect: 'Prijungti prie Aregoland', scan: 'Nuskaitykite telefonu arba įveskite programėlėje:', open: 'Atidaryti Aregoland', linked: 'Prijungta prie {name} ({alId})', linkedNoName: 'Prijungta prie Aregoland paskyros', waiting: 'Kodas ruošiamas …' },
  lv: { connect: 'Savienot ar Aregoland', scan: 'Noskenējiet ar tālruni vai ievadiet lietotnē:', open: 'Atvērt Aregoland', linked: 'Savienots ar {name} ({alId})', linkedNoName: 'Savienots ar Aregoland kontu', waiting: 'Kods tiek sagatavots …' },
  mt: { connect: 'Qabbad ma’ Aregoland', scan: 'Skennja bit-telefon jew daħħal fl-app:', open: 'Iftaħ f’Aregoland', linked: 'Imqabbad ma’ {name} ({alId})', linkedNoName: 'Imqabbad ma’ kont ta’ Aregoland', waiting: 'Il-kodiċi qed jitħejja …' },
  nl: { connect: 'Verbinden met Aregoland', scan: 'Scan met je telefoon of voer in de app in:', open: 'Openen in Aregoland', linked: 'Verbonden met {name} ({alId})', linkedNoName: 'Verbonden met een Aregoland-account', waiting: 'De code wordt voorbereid …' },
  no: { connect: 'Koble til Aregoland', scan: 'Skann med telefonen eller skriv inn i appen:', open: 'Åpne i Aregoland', linked: 'Koblet til {name} ({alId})', linkedNoName: 'Koblet til en Aregoland-konto', waiting: 'Koden klargjøres …' },
  pl: { connect: 'Połącz z Aregoland', scan: 'Zeskanuj telefonem lub wpisz w aplikacji:', open: 'Otwórz w Aregoland', linked: 'Połączono z {name} ({alId})', linkedNoName: 'Połączono z kontem Aregoland', waiting: 'Kod jest przygotowywany …' },
  pt: { connect: 'Ligar ao Aregoland', scan: 'Digitalize com o telemóvel ou introduza na app:', open: 'Abrir no Aregoland', linked: 'Ligado a {name} ({alId})', linkedNoName: 'Ligado a uma conta Aregoland', waiting: 'O código está a ser preparado …' },
  ro: { connect: 'Conectează la Aregoland', scan: 'Scanează cu telefonul sau introdu în aplicație:', open: 'Deschide în Aregoland', linked: 'Conectat cu {name} ({alId})', linkedNoName: 'Conectat la un cont Aregoland', waiting: 'Codul este în pregătire …' },
  ru: { connect: 'Подключить к Aregoland', scan: 'Отсканируйте телефоном или введите в приложении:', open: 'Открыть в Aregoland', linked: 'Подключено к {name} ({alId})', linkedNoName: 'Подключено к аккаунту Aregoland', waiting: 'Код готовится …' },
  sk: { connect: 'Prepojiť s Aregoland', scan: 'Naskenujte telefónom alebo zadajte v aplikácii:', open: 'Otvoriť v Aregoland', linked: 'Prepojené s {name} ({alId})', linkedNoName: 'Prepojené s účtom Aregoland', waiting: 'Kód sa pripravuje …' },
  sl: { connect: 'Poveži z Aregolandom', scan: 'Skenirajte s telefonom ali vnesite v aplikaciji:', open: 'Odpri v Aregolandu', linked: 'Povezano z {name} ({alId})', linkedNoName: 'Povezano z računom Aregoland', waiting: 'Koda se pripravlja …' },
  sv: { connect: 'Anslut till Aregoland', scan: 'Skanna med telefonen eller ange i appen:', open: 'Öppna i Aregoland', linked: 'Ansluten till {name} ({alId})', linkedNoName: 'Ansluten till ett Aregoland-konto', waiting: 'Koden förbereds …' },
  uk: { connect: 'Під’єднати до Aregoland', scan: 'Відскануйте телефоном або введіть у застосунку:', open: 'Відкрити в Aregoland', linked: 'Під’єднано до {name} ({alId})', linkedNoName: 'Під’єднано до облікового запису Aregoland', waiting: 'Код готується …' },
};

/** Right-to-left languages among them. */
export const RTL = new Set(['ar']);

/**
 * The page's language from the browser's `Accept-Language` header: the first
 * language (by weight, then order) the app has, else English. `nb`/`nn` count
 * as Norwegian (the app's `no`).
 */
export function pickLanguage(acceptLanguage) {
  const wanted = String(acceptLanguage ?? '')
    .split(',')
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([0-9.]+)\s*$/.exec(p)).find(Boolean);
      return { tag: tag.trim().toLowerCase(), q: q ? Number(q[1]) : 1, i };
    })
    .filter((w) => w.tag && w.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const w of wanted) {
    let base = w.tag.split('-')[0];
    if (base === 'nb' || base === 'nn') base = 'no';
    if (Object.hasOwn(HOME_TEXTS, base)) return base;
  }
  return 'en';
}
