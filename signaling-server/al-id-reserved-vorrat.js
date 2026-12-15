/**
 * Aregoland Signaling — die VORRAT-Wörter der reservierten Liste (1100h/1100i)
 *
 * Reine Daten, kein Ablauf. Sie gehören zu `AL_ID_RESERVED_ENTRIES` in
 * `al-id-policy.js` und werden dort angehängt — es bleibt EINE Liste, wie Aras
 * es verlangt hat („Muss die Liste wirklich aufgeteilt? Kann die nicht in einer
 * Datei bleiben?"). Nur der Platz ist ein anderer: mit ein paar tausend Wörtern
 * fände man die Logik zwischen ihnen nicht mehr, und der CEO hat den Umzug
 * genau dafür erlaubt (1100i). Achtung, das kostet einen Eintrag in der
 * COPY-Liste des Dockerfiles.
 *
 * ── Was ein Vorrat-Wort ist ────────────────────────────────────────────────
 *
 * Ein Name, den wir FREIHALTEN, um ihn später von Hand zu vergeben — kein
 * Schutz-Name. Daraus folgt alles Weitere:
 *
 *   * EXAKT, kein Platzhalter. `BERLIN` sperrt nur `AL-BERLIN`; `AL-BERLINER`
 *     bleibt frei. Genau das macht eine Liste dieser Größe erst möglich —
 *     `*BERLIN*` hätte jedem Berliner die AL-ID genommen.
 *   * KEIN Bestands-Tausch (`swaps` fehlt) und darum auch keine Begründung
 *     (Aras 1100d: „gar keine begründung … Gar keine."). Wer eine solche AL-ID
 *     heute schon trägt, behält sie; wir halten nur frei, was noch niemand hat.
 *   * Bei der Wunsch-Adresse eines Hauses landen sie im engsten Topf: gesperrt
 *     ist nur der Slug, der genau dieses eine Wort IST (1100l). `musik` ja,
 *     `musik-schule-berlin` nein.
 *
 * ── Was hier NICHT hineingehört ───────────────────────────────────────────
 *
 *   * Wörter unter 5 Zeichen. Die vergibt der Zähler ohnehin nie (Vorrat ab
 *     1000/1099e) — `ROM`, `OSLO`, `RIGA`, `WIEN`, `GRAZ`, `LINZ`, `GENF`,
 *     `BERN`, `KINO`, `BANK` brauchen keinen Eintrag. Der Lader wirft deswegen
 *     nicht; die Prüfung steht im Smoke, weil ein zu kurzer Eintrag nur nutzlos
 *     ist und nichts kaputt macht.
 *   * Vor- und Nachnamen. Jeder darf heißen wie er heißt (Aras' Vorgabe aus
 *     1100a). Dass `SOFIA`, `MALTA` und `PARIS` auch Vornamen sind, ist kein
 *     Widerspruch: sie stehen als HAUPTSTADT bzw. Land da, und weil ein
 *     Vorrat-Eintrag niemandem etwas wegnimmt, kostet das keinen Menschen seine
 *     AL-ID — nur ein künftiger Wunsch wird abgelehnt.
 *   * Fremde Marken. Uferlos, und dafür gibt es den Melde-Weg (2.1.13) und den
 *     Freibrief (1099c).
 *   * Schöne Zahlen (`11111`, `12345`). Sie lägen mitten im Zähler-Bereich und
 *     nähmen ihn jemandem weg, der sie nie verlangt hat — ein Vorrat-Eintrag
 *     ist dafür da, dass wir etwas SPÄTER VERGEBEN, nicht dafür, dass wir uns
 *     hübsche Nummern beiseitelegen.
 *     **Es ist eine Regel, kein Riegel** — hier stand „Smoke-Prüfung 10 lässt
 *     sie gar nicht zu", und das trägt nicht (nachgelesen in
 *     `al-id-policy.smoke.mjs`, Abschnitt 10): Prüfung 10 wirft nur bei einem
 *     Muster, das den BESTAND TAUSCHT, und ein Vorrat-Eintrag tauscht nie.
 *     Ein Vorrat-Wort im Zähler-Fenster ist dort sogar ausdrücklich gewollt
 *     („der Zähler geht um die Nummer herum und hält sie damit frei", Beispiel
 *     `LIBRI` → `11BR1`). Gezählt wird es von 10b, und erst ab 1000 solchen
 *     Nummern in den ersten 300 000 wird es rot.
 *
 * Ein Wort steht nur EINMAL da: doppelte Wörter weist der Lader ab
 * (`assertKeineDoppeltenWoerter`), weil sonst die Reihenfolge entschiede, welcher
 * Eintrag gilt.
 *
 * Hier drin stehen keine Zeichen. Deutsch wird umschrieben (MUENCHEN, ZUERICH,
 * GLUECK), alles andere verliert seine Zeichen (Č→C, ě→E); nicht-lateinische
 * Schriften stehen umgeschrieben da, wie in der Schimpfwort-Liste.
 *
 * 1342em: Eine AL-ID kann seither sehr wohl Zeichen tragen (`AL-ST26-München`) —
 * an dieser Liste ändert das nichts, denn beide Umschriften werden abgedeckt.
 * Gefragt wird gegen zwei Formen der AL-ID (`alIdCoreForms`): `MÜNCHEN` gefaltet
 * ist `MUNCHEN` und trifft die zeichenlose Schreibweise, ausgeschrieben ist es
 * `MUENCHEN` und trifft die deutsche. Wer hier ein Wort einträgt, schreibt es
 * also weiter ohne Zeichen — in DER Umschrift, in der man es sucht.
 */

// ── 1100h: unsere eigenen Namen, Orte, Länder ──────────────────────────────
//
// Die Modulnamen kommen aus den echten Sprachdateien (`src/i18n/locales`), nicht
// aus dem Gedächtnis. Städte und Länder stehen je in Landessprache UND in den
// gängigen Fassungen (MUENCHEN / MUNICH / MONACO), weil eine Adresse in jeder
// davon gesucht wird.
export const AL_ID_VORRAT_NAMEN_ORTE = [

  // Unsere eigenen Namen (110)
  'ALLTAG', 'ANAKALYPSE', 'ANTHROPOI', 'ATKLAJ', 'ATRASK', 'AVASTA',
  'CHOROI', 'CILVEKI', 'CLOUD', 'COTIDIAN', 'DECOUVRIR', 'DESCOBRIR',
  'DESCOPERA', 'DESCUBRIR', 'DIENA', 'DINJA', 'DISCOVER', 'DOCUMENTE',
  'DOCUMENTEN', 'DOCUMENTI', 'DOCUMENTOS', 'DOCUMENTS', 'DOKUMENDID', 'DOKUMENT',
  'DOKUMENTAI', 'DOKUMENTER', 'DOKUMENTI', 'DOKUMENTY', 'DZIEN', 'EMBEREK',
  'ENTDECKEN', 'ERDVES', 'ESPACES', 'ESPACIO', 'ESPACO', 'FELFEDEZ',
  'FELHO', 'GIORNATA', 'IHMISET', 'IMERA', 'INIMESED', 'KONTO',
  'KOSMOS', 'LJUDI', 'LJUDJE', 'LUDIA', 'LYUDI', 'LYUDY',
  'MAAILM', 'MAAILMA', 'MENSCHEN', 'MENSEN', 'MONDE', 'MONDO',
  'MUNDO', 'NUAGE', 'OBJAVOVAT', 'OBJEVIT', 'ODKRIJTE', 'ODKRYJ',
  'ONTDEKKEN', 'OPDAG', 'OPPDAGE', 'OSOBY', 'OTKRIJ', 'OTKRYT',
  'PAIVA', 'PASAULE', 'PASAULIS', 'PEOPLE', 'PERSOANE', 'PERSONAS',
  'PERSONE', 'PERSONER', 'PERSONNES', 'PESSOAS', 'PILVI', 'PRIESTORY',
  'PROSTORI', 'PROSTORY', 'PROSTRANSTVA', 'PRZESTRZENIE', 'RUIMTES', 'RUUMID',
  'SCOPRI', 'SHABA', 'SKOPRI', 'SPACES', 'SPATII', 'SPAZI',
  'SPAZJI', 'SVIJET', 'SVYAT', 'SWIAT', 'SYNNEFO', 'TELPAS',
  'TEREK', 'TILAT', 'TUTUSTU', 'UPPTACK', 'UTRYMMEN', 'VARLD',
  'VERDEN', 'VIDKRYTY', 'VILAG', 'WERELD', 'WILLKOMMEN', 'WOLKE',
  'WORLD', 'ZMONES',

  // Städte (85)
  'AMSTERDAM', 'ATHEN', 'ATHENS', 'ATHINA', 'AUGSBURG', 'BAILEATHACLIATH',
  'BASEL', 'BERLIN', 'BIELEFELD', 'BOCHUM', 'BRATISLAVA', 'BREMEN',
  'BRUESSEL', 'BRUSSEL', 'BRUSSELS', 'BRUXELLES', 'BUCHAREST', 'BUCURESTI',
  'BUDAPEST', 'BUKAREST', 'COLOGNE', 'COPENHAGEN', 'DORTMUND', 'DRESDEN',
  'DUBLIN', 'DUESSELDORF', 'DUSSELDORF', 'ERFURT', 'ESSEN', 'FRANKFURT',
  'FREIBURG', 'GENEVA', 'GENEVE', 'HAMBURG', 'HANNOVER', 'HANOVER',
  'HELSINGFORS', 'HELSINKI', 'INNSBRUCK', 'KARLSRUHE', 'KOEBENHAVN', 'KOELN',
  'KOPENHAGEN', 'LAUSANNE', 'LEFKOSIA', 'LEIPZIG', 'LISBOA', 'LISBON',
  'LISSABON', 'LJUBLJANA', 'LUCERNE', 'LUXEMBOURG', 'LUXEMBURG', 'LUZERN',
  'MADRID', 'MAGDEBURG', 'MANNHEIM', 'MONACO', 'MUENCHEN', 'MUENSTER',
  'MUNICH', 'MUNSTER', 'NICOSIA', 'NIKOSIA', 'NUERNBERG', 'NUREMBERG',
  'PARIS', 'POTSDAM', 'ROSTOCK', 'SALZBURG', 'SOFIA', 'SOFIYA',
  'STOCKHOLM', 'STUTTGART', 'TALLINN', 'VALLETTA', 'VILNIUS', 'WARSAW',
  'WARSCHAU', 'WARSZAWA', 'WIESBADEN', 'WUPPERTAL', 'ZAGREB', 'ZUERICH',
  'ZURICH',

  // Länder und Regionen (94)
  'AUSTRIA', 'BALGARIYA', 'BAVARIA', 'BAYERN', 'BELGIE', 'BELGIEN',
  'BELGIUM', 'BRANDENBURG', 'BULGARIA', 'BULGARIEN', 'BURGENLAND', 'CESKO',
  'CROATIA', 'CYPRUS', 'CZECHIA', 'DAENEMARK', 'DANMARK', 'DENMARK',
  'DEUTSCHLAND', 'EESTI', 'ELLADA', 'ESPANA', 'ESTLAND', 'ESTONIA',
  'EUROPA', 'EUROPE', 'FINLAND', 'FINNLAND', 'FRANCE', 'FRANKEN',
  'FRANKREICH', 'GERMANY', 'GREECE', 'GRIECHENLAND', 'HESSEN', 'HRVATSKA',
  'HUNGARY', 'IRELAND', 'IRLAND', 'ITALIA', 'ITALIEN', 'ITALY',
  'KAERNTEN', 'KROATIEN', 'KYPROS', 'LATVIA', 'LATVIJA', 'LETTLAND',
  'LIETUVA', 'LITAUEN', 'LITHUANIA', 'MAGYARORSZAG', 'MALTA', 'NEDERLAND',
  'NETHERLANDS', 'NIEDERLANDE', 'NORGE', 'NORWAY', 'NORWEGEN', 'OESTERREICH',
  'POLAND', 'POLEN', 'POLSKA', 'PORTUGAL', 'ROMANIA', 'RUMAENIEN',
  'SAARLAND', 'SACHSEN', 'SAXONY', 'SCHWABEN', 'SCHWEDEN', 'SCHWEIZ',
  'SLOVAKIA', 'SLOVENIA', 'SLOVENIJA', 'SLOVENSKO', 'SLOWAKEI', 'SLOWENIEN',
  'SPAIN', 'SPANIEN', 'STEIERMARK', 'SUISSE', 'SUOMI', 'SVERIGE',
  'SVIZZERA', 'SWEDEN', 'SWITZERLAND', 'THUERINGEN', 'TIROL', 'TSCHECHIEN',
  'UNGARN', 'VORARLBERG', 'WESTFALEN', 'ZYPERN',
];

// ── 1100i: Gattungsbegriffe in allen 27 UI-Sprachen ────────────────────────
//
// Der größte Block, und Aras wollte ihn genau so („ja, die wird riesig, aber so
// oft wird nicht geprüft"). Je Konzept die Wörter der Sprachen, in denen ich das
// übliche Einzelwort sicher wusste — wo eine Sprache keines hat oder ich nicht
// sicher war, steht keines: lieber eine Lücke, die jemand später füllt, als ein
// konstruiertes Wort. Ein Wort steht nur einmal da; teilen sich zwei Sprachen
// eines (`MUSIK` für Deutsch und Schwedisch), erscheint es beim ersten Konzept.
//
// Alles hier ist EXAKT und tauscht nichts: `MUSIC` hält `AL-MUSIC` frei,
// `AL-MUSICIAN` bleibt jedem. Genau dafür hat Aras das pauschale Teilstück
// gekippt (1100b) — mit `*MUSIC*` wäre diese Liste unbaubar.
export const AL_ID_VORRAT_GATTUNG = [

  // MUSIK
  'GLASBA', 'GLAZBA', 'HUDBA', 'MOUSIKI', 'MUSIC', 'MUSICA',
  'MUSIIKKI', 'MUSIK', 'MUSIKK', 'MUSIQA', 'MUSIQUE', 'MUUSIKA',
  'MUZIEK', 'MUZIKA', 'MUZYKA',

  // SPORT
  'ATHLITISMOS', 'DEPORTE', 'DESPORTO', 'IDROTT', 'SPORT', 'SPORTAS',
  'SPORTS', 'SPORTU', 'URHEILU',

  // KUNST
  'KONST', 'KUNST', 'MAKSLA', 'MENAS', 'MUVESZET', 'SZTUKA',
  'TAIDE', 'TECHNI', 'UMENI', 'UMENIE', 'UMETNOST', 'UMJETNOST',

  // KULTUR
  'CULTURA', 'CULTURE', 'CULTUUR', 'KOULTOURA', 'KULTUR', 'KULTURA',
  'KULTUUR', 'KULTUURI',

  // SCHULE
  'ECOLE', 'ESCOLA', 'ESCUELA', 'ISKOLA', 'KOULU', 'MOKYKLA',
  'SCHOLEIO', 'SCHOOL', 'SCHULE', 'SCOALA', 'SCUOLA', 'SHKOLA',
  'SKEJJEL', 'SKOLA', 'SKOLE', 'SZKOLA', 'UCHILISHTE',

  // FAMILIE
  'CSALAD', 'DRUZINA', 'FAMIGLIA', 'FAMILIA', 'FAMILIE', 'FAMILJ',
  'FAMILJA', 'FAMILY', 'GEZIN', 'GIMENE', 'OBITELJ', 'OIKOGENEIA',
  'PERHE', 'RODINA', 'RODZINA', 'SEIMA', 'SEMEYSTVO', 'SEMYA',
  'SIMYA',

  // VEREIN
  'ASOCIACIJA', 'ASOCIACION', 'ASOCIATIE', 'ASSOCIACAO', 'ASSOCIATION', 'ASSOCIAZIONE',
  'BIEDRIBA', 'DRUSTVO', 'EGYESULET', 'FORENING', 'SPOLEK', 'STOWARZYSZENIE',
  'SYLLOGOS', 'UHING', 'VEREIN', 'VERENIGING', 'YHDISTYS', 'ZDRUZENIE',

  // KIRCHE
  'BAZNICA', 'BAZNYCIA', 'BISERICA', 'CERKEV', 'CHIESA', 'CHURCH',
  'CRKVA', 'EGLISE', 'EKKLISIA', 'IGLESIA', 'IGREJA', 'KIRCHE',
  'KIRIK', 'KIRKE', 'KIRKKO', 'KNISJA', 'KOSCIOL', 'KOSTEL',
  'KOSTOL', 'KYRKA', 'TEMPLOM', 'TSARKVA', 'TSERKOV',

  // BIBLIOTHEK
  'BIBLIJOTEKA', 'BIBLIOTECA', 'BIBLIOTEK', 'BIBLIOTEKA', 'BIBLIOTHEEK', 'BIBLIOTHEK',
  'BIBLIOTHEQUE', 'KIRJASTO', 'KNIHOVNA', 'KNIZNICA', 'KNJIZNICA', 'KONYVTAR',
  'LIBRARY', 'RAAMATUKOGU', 'VIVLIOTHIKI',

  // MUSEUM
  'MOUSEIO', 'MUSEE', 'MUSEO', 'MUSEU', 'MUSEUM', 'MUUSEUM',
  'MUZEJ', 'MUZEJS', 'MUZEUM', 'MUZEW', 'MUZEY', 'MUZIEJUS',

  // THEATER
  'DIVADLO', 'GLEDALISCE', 'KAZALISTE', 'SZINHAZ', 'TEATER', 'TEATR',
  'TEATRAS', 'TEATRIS', 'TEATRO', 'TEATRU', 'TEATTERI', 'THEATER',
  'THEATRE', 'THEATRO',

  // RADIO
  'RADIJAS', 'RADIO', 'RADIOFONO',

  // PRESSE
  'IMPRENSA', 'LEHDISTO', 'PRASA', 'PRENSA', 'PRESE', 'PRESSE',
  'SAJTO', 'SPAUDA', 'STAMPA', 'TISAK', 'TYPOS',

  // NACHRICHTEN
  'AHBAR', 'EIDISEIS', 'HIREK', 'NACHRICHTEN', 'NAUJIENOS', 'NIEUWS',
  'NOTICIAS', 'NOTIZIE', 'NOUVELLES', 'NOVICE', 'NOVINI', 'NOVOSTI',
  'NYHEDER', 'NYHETER', 'SPRAVY', 'STIRI', 'UUDISED', 'UUTISET',
  'VIJESTI', 'WIADOMOSCI', 'ZINAS', 'ZPRAVY',

  // WETTER
  'IDOJARAS', 'KAIROS', 'LAIKS', 'METEO', 'POCASI', 'POCASIE',
  'POGODA', 'TIEMPO', 'VADER', 'VREME', 'WEATHER', 'WETTER',

  // SPIELE
  'GAMES', 'GIOCHI', 'JATEKOK', 'JOCURI', 'JOGOS', 'JUEGOS',
  'LOGHOB', 'MANGUD', 'PAICHNIDIA', 'PELIT', 'SPELES', 'SPELLEN',
  'SPIELE', 'SPILL', 'ZAIDIMAI',

  // VIDEO
  'VAIZDO', 'VIDEO', 'VIDEOS', 'VINTEO',

  // MARKT
  'AGORA', 'MARCHE', 'MARKED', 'MARKET', 'MARKNAD', 'MARKT',
  'MERCADO', 'MERCATO', 'PAZAR', 'PIATA', 'RYNEK', 'RYNOK',
  'TIRGUS', 'TRZNICA', 'TURGUS',

  // ARBEIT
  'ARBEID', 'ARBEIT', 'ARBEJDE', 'ARBETE', 'DARBAS', 'DARBS',
  'ERGASIA', 'LAVORO', 'MUNCA', 'MUNKA', 'PRACA', 'PRACE',
  'RABOTA', 'ROBOTA', 'TRABAJO', 'TRABALHO', 'TRAVAIL', 'XOGHOL',

  // REISE
  'CALATORIE', 'CELOJUMS', 'CESTA', 'CESTOVANIE', 'KELIONE', 'MATKA',
  'PATUVANE', 'PODOROZH', 'PODROZ', 'POTOVANJE', 'PUTESHESTVIE', 'PUTOVANJE',
  'REISE', 'REJSE', 'TAXIDI', 'TRAVEL', 'UTAZAS', 'VIAGEM',
  'VIAGGIO', 'VIAJE', 'VJAGG', 'VOYAGE',

  // KAFFEE
  'CAFEA', 'CAFFE', 'COFFEE', 'KAFES', 'KAFFE', 'KAFFEE',
  'KAFIJA', 'KAHVI', 'KOFFIE',

  // GARTEN
  'DARZS', 'GARDEN', 'GARTEN', 'GIARDINO', 'GNIEN', 'GRADINA',
  'JARDIM', 'JARDIN', 'KIPOS', 'OGROD', 'PUUTARHA', 'SODAS',
  'TRADGARD', 'ZAHRADA',

  // TIERE
  'ALLATOK', 'ANIMALE', 'ANIMALES', 'ANIMALI', 'ANIMALS', 'ANIMAUX',
  'ANNIMALI', 'DIEREN', 'DZIVNIEKI', 'ELAIMET', 'GYVUNAI', 'LOOMAD',
  'TIERE', 'TVARYNY', 'ZHIVOTNI', 'ZHIVOTNYE', 'ZIVALI', 'ZIVOTINJE',
  'ZVIERATA', 'ZVIRATA', 'ZWIERZETA',

  // NATUR
  'GAMTA', 'LOODUS', 'LUONTO', 'NATUR', 'NATURA', 'NATURALEZA',
  'NATURE', 'NATUREZA', 'NATUUR', 'PRIRODA', 'TERMESZET',

  // UMWELT
  'AMBIENTE', 'APLINKA', 'ENVIRONMENT', 'ENVIRONNEMENT', 'KESKKOND', 'KORNYEZET',
  'MEDIU', 'MILIEU', 'MILJO', 'OKOLIS', 'OKOLJE', 'PERIVALLON',
  'SRODOWISKO', 'UMWELT', 'YMPARISTO',

  // KLIMA
  'CLIMA', 'CLIMAT', 'CLIMATE', 'ILMASTO', 'KLIIMA', 'KLIMA',
  'KLIMAAT', 'KLIMAT', 'KLIMATAS', 'KLIMATS',

  // GESUNDHEIT
  'EGESZSEG', 'GESUNDHEIT', 'GEZONDHEID', 'HALSA', 'HEALTH', 'HELSE',
  'SAHHA', 'SALUD', 'SALUTE', 'SANATATE', 'SANTE', 'SAUDE',
  'SUNDHED', 'SVEIKATA', 'TERVEYS', 'TERVIS', 'VESELIBA', 'YGEIA',
  'ZDOROVYA', 'ZDOROVYE', 'ZDRAVE', 'ZDRAVI', 'ZDRAVIE', 'ZDRAVJE',
  'ZDRAVLJE', 'ZDROWIE',

  // FITNESS
  'FITNESS', 'KUNTOILU', 'TRANING', 'TRENING',

  // LIEBE
  'AMORE', 'AMOUR', 'ARMASTUS', 'IMHABBA', 'IUBIRE', 'KAERLIGHED',
  'KARLEK', 'KJAERLIGHET', 'LASKA', 'LIEBE', 'LIEFDE', 'LJUBAV',
  'LJUBEZEN', 'LYUBOV', 'MEILE', 'MILESTIBA', 'MILOSC', 'RAKKAUS',
  'SZERELEM',

  // FREUNDE
  'AMICI', 'AMIGOS', 'BARATOK', 'DRAUGAI', 'DRAUGI', 'DRUZI',
  'DRUZYA', 'FILOI', 'FREUNDE', 'FRIENDS', 'HBIEB', 'PRATELE',
  'PRIATELIA', 'PRIETENI', 'PRIJATELJI', 'PRIYATELI', 'PRZYJACIELE', 'SOBRAD',
  'VANNER', 'VENNER', 'VRIENDEN', 'YSTAVAT',

  // GLUECK
  'BOLDOGSAG', 'BONHEUR', 'EFTYCHIA', 'FELICIDAD', 'FELICIDADE', 'FELICITA',
  'FERICIRE', 'GELUK', 'GLUECK', 'HAPPINESS', 'LAIME', 'LYCKA',
  'LYKKE', 'SCHASTYE', 'SHCHASTYA', 'SHTASTIE', 'SRECA', 'STASTIE',
  'STESTI', 'SZCZESCIE',

  // ZUKUNFT
  'ATEITIS', 'BADESHTE', 'BUDOUCNOST', 'BUDUCNOST', 'BUDUSHCHEE', 'FRAMTID',
  'FREMTID', 'FUTUR', 'FUTURE', 'FUTURO', 'MAJBUTNE', 'MELLON',
  'NAKOTNE', 'PRIHODNOST', 'PRZYSZLOSC', 'TOEKOMST', 'TULEVAISUUS', 'TULEVIK',
  'VIITOR', 'ZUKUNFT',

  // HEIMAT
  'BATKIVSHCHYNA', 'DOMOV', 'DOMOVINA', 'DZIMTENE', 'HEIMAT', 'HEMBYGD',
  'HJEMLAND', 'HOMELAND', 'KODUMAA', 'KOTIMAA', 'OJCZYZNA', 'PATRIA',
  'PATRIDA', 'PATRIE', 'TEVYNE', 'THUIS',

  // JUGEND
  'GIOVENTU', 'IFJUSAG', 'JAUNATNE', 'JAUNIMAS', 'JEUGD', 'JEUNESSE',
  'JUGEND', 'JUVENTUD', 'JUVENTUDE', 'MLADEZ', 'MLADEZH', 'MLADI',
  'MLADINA', 'MLODZIEZ', 'MOLOD', 'MOLODEZH', 'NEOLAIA', 'NOORED',
  'NUORISO', 'TINERET', 'UNGDOM', 'YOUTH',

  // KINDER
  'BAMBINI', 'BERNI', 'CHILDREN', 'COPII', 'CRIANCAS', 'DETSA',
  'DJECA', 'DZIECI', 'ENFANTS', 'GYEREKEK', 'KINDER', 'KINDEREN',
  'LAPSED', 'LAPSET', 'NINOS', 'OTROCI', 'PAIDIA', 'VAIKAI',

  // ELTERN
  'BATKY', 'ELTERN', 'FORAELDRE', 'FORALDRAR', 'FORELDRE', 'GENITORI',
  'GENITURI', 'GONEIS', 'OUDERS', 'PADRES', 'PARENTS', 'PARINTI',
  'RODICE', 'RODICIA', 'RODITELI', 'RODITELJI', 'RODZICE', 'STARSI',
  'SZULOK', 'TEVAI', 'VANEMAD', 'VANHEMMAT', 'VECAKI',

  // SENIOREN
  'ANZIANI', 'IDOSEK', 'IDOSOS', 'IKAANTYNEET', 'ILIKIOMENOI', 'MAYORES',
  'SENIOREN', 'SENIORER', 'SENIORI', 'SENIORS', 'SENIORZY', 'STAREJSI',
  'STARIJI',

  // NACHBARN
  'BUREN', 'GEITONES', 'GIRIEN', 'GRANNAR', 'KAIMINI', 'KAIMYNAI',
  'NAABRID', 'NAAPURIT', 'NABOER', 'NACHBARN', 'NEIGHBORS', 'NEIGHBOURS',
  'SASEDI', 'SASIEDZI', 'SOSEDI', 'SOSEDJE', 'SOUSEDE', 'SUSEDIA',
  'SUSIDY', 'SUSJEDI', 'SZOMSZEDOK', 'VECINI', 'VECINOS', 'VICINI',
  'VIZINHOS', 'VOISINS',

  // GEMEINSCHAFT
  'BENDRUOMENE', 'COMMUNAUTE', 'COMMUNITY', 'COMUNIDAD', 'COMUNIDADE', 'COMUNITA',
  'COMUNITATE', 'FAELLESSKAB', 'FELLESSKAP', 'GEMEENSCHAP', 'GEMEINSCHAFT', 'GEMENSKAP',
  'KOGUKOND', 'KOINOTITA', 'KOMUNITA', 'KOPIENA', 'KOZOSSEG', 'OBSHTNOST',
  'SKUPNOST', 'SOOBSHCHESTVO', 'SPILNOTA', 'SPOLECZNOSC', 'YHTEISO', 'ZAJEDNICA',

  // WISSEN
  'CONHECIMENTO', 'CONOCIMIENTO', 'CONOSCENZA', 'CUNOASTERE', 'GHARFA', 'GNOSI',
  'KENNIS', 'KNOWLEDGE', 'KUNNSKAP', 'KUNSKAP', 'SAVOIR', 'TEADMISED',
  'TIETO', 'TUDAS', 'VEDOMOSTI', 'VIDEN', 'WIEDZA', 'WISSEN',
  'ZINASANAS', 'ZINIOS', 'ZNALOSTI', 'ZNANIE', 'ZNANJE', 'ZNANNYA',

  // LERNEN
  'APPRENDRE', 'APRENDER', 'IMPARARE', 'INVATARE', 'LAERING', 'LARANDE',
  'LEARNING', 'LEREN', 'LERNEN', 'MACISANAS', 'MATHISI', 'MOKYMASIS',
  'NAUKA', 'NAVCHANNYA', 'OBUCHENIE', 'OPPIMINE', 'OPPIMINEN', 'TANULAS',
  'UCENI', 'UCENIE', 'UCENJE', 'UCHENE',

  // FORSCHUNG
  'BADANIA', 'CERCETARE', 'DOSLIDZHENNYA', 'EREVNA', 'FORSCHUNG', 'FORSKNING',
  'INVESTIGACION', 'ISSLEDOVANIE', 'ISTRAZIVANJE', 'IZSLEDVANE', 'KUTATAS', 'ONDERZOEK',
  'PESQUISA', 'PETIJUMI', 'RAZISKAVE', 'RECHERCHE', 'RESEARCH', 'RICERCA',
  'RICERKA', 'TEADUS', 'TUTKIMUS', 'TYRIMAI', 'VYSKUM', 'VYZKUM',

  // TECHNIK
  'TECHNIK', 'TECHNIKA', 'TECHNOLOGIA', 'TECHNOLOGIE', 'TECHNOLOGY', 'TECNOLOGIA',
  'TEHNIKA', 'TEHNOLOGIJA', 'TEHNOLOGIYA', 'TEKNIIKKA', 'TEKNIK',

  // HANDWERK
  'AMATAS', 'AMATNIECIBA', 'AMBACHT', 'ARTESANATO', 'ARTESANIA', 'ARTIGIANATO',
  'ARTISANAT', 'CHEIROTECHNIA', 'CRAFT', 'HANDVAERK', 'HANDVERK', 'HANDWERK',
  'HANTVERK', 'KASITOO', 'KASITYO', 'KEZMUVESSEG', 'MESTESUG', 'REMESLO',
  'RZEMIOSLO',

  // GESCHICHTE
  'AJALUGU', 'GESCHICHTE', 'GESCHIEDENIS', 'HISTOIRE', 'HISTORIA', 'HISTORIE',
  'HISTORY', 'ISTORIA', 'ISTORIE', 'ISTORIJA', 'ISTORIYA', 'POVIJEST',
  'STORIA', 'STORJA', 'TORTENELEM', 'ZGODOVINA',

  // SPRACHE
  'GLOSSA', 'IDIOMA', 'JAZYK', 'JEZIK', 'JEZYK', 'KALBA',
  'KIELI', 'LANGUAGE', 'LANGUE', 'LIMBA', 'LINGUA', 'LINGWA',
  'NYELV', 'SPRACHE', 'SPRAK', 'SPROG', 'VALODA', 'YAZYK',

  // BUECHER
  'BOCKER', 'BOEKEN', 'BOGER', 'BOKER', 'BOOKS', 'BUECHER',
  'CARTI', 'GRAMATAS', 'KIRJAT', 'KNIGI', 'KNIHY', 'KNJIGE',
  'KNYGOS', 'KNYHY', 'KONYVEK', 'KOTBA', 'KSIAZKI', 'LIBRI',
  'LIBROS', 'LIVRES', 'LIVROS', 'RAAMATUD', 'VIVLIA',

  // LESEN
  'ANAGNOSI', 'BRANJE', 'CHETENE', 'CHTENIE', 'CHYTANNYA', 'CITANIE',
  'CITANJE', 'CITIRE', 'CTENI', 'CZYTANIE', 'LAESNING', 'LASISANA',
  'LASNING', 'LEGGERE', 'LESEN', 'LESING', 'LEZEN', 'LUGEMINE',
  'LUKEMINEN', 'OLVASAS', 'READING', 'SKAITYMAS',

  // KOCHEN
  'COCINA', 'COOKING', 'COZINHA', 'CUCINA', 'CUISINE', 'GATAVOSANA',
  'GOTOWANIE', 'GOTVENE', 'KOCHEN', 'KOKEN', 'KUHANJE', 'KULINARIYA',
  'MADLAVNING', 'MAGEIRIKI', 'MATLAGING', 'MATLAGNING', 'RUOANLAITTO', 'TISJIR',
  'VARENI', 'VARENIE',

  // BACKEN
  'BACKEN', 'BAKING', 'BAKKEN', 'BAKNING', 'CEPSANA', 'KEPIMAS',
  'KUPSETAMINE', 'LEIVONTA', 'PADARIA', 'PASTICCERIA', 'PATISSERIE', 'PECENI',
  'PECENIE', 'PECENJE', 'PIECZENIE', 'REPOSTERIA', 'SUTES', 'ZACHAROPLASTIKI',

  // TANZEN
  'CHOROS', 'DANCA', 'DANCE', 'DANSE', 'DANSEN', 'DANZA',
  'SOKIS', 'TANEC', 'TANIEC', 'TANSSI', 'TANTS', 'TANZEN',

  // SINGEN
  'CANTAT', 'CANTO', 'CHANT', 'DAINAVIMAS', 'DZIEDASANA', 'ENEKLES',
  'LAULMINE', 'PETJE', 'PJEVANJE', 'SINGEN', 'SINGING', 'SPIEW',
  'TRAGOUDI', 'ZINGEN',

  // MALEN
  'FESTES', 'GLEZNIECIBA', 'MAALAUS', 'MAALIMINE', 'MALARSTWO', 'MALBA',
  'MALEN', 'MALERI', 'MALNING', 'PAINTING', 'PEINTURE', 'PICTURA',
  'PINTURA', 'PITTURA', 'SCHILDEREN', 'SLIKARSTVO', 'TAPYBA', 'ZOGRAFIKI',
];

// ── 1703: die vier AL-IDs der Demo-Familie (2736an: und die Leute auf dev) ─────────────────────────────────
//
// Der Demo-Modus (`0 App Module.md` 0.59) zeigt Familie Mustermann, und aus seinen
// Bildschirmfotos entstehen Videos, die nach außen gehen. Die AL-IDs darin
// stehen also öffentlich da — und eine AL-ID ist kein Requisit, sondern ein
// echter Namensraum: ohne diese vier Zeilen bekäme sie irgendwann ein echter
// Mensch, und der sähe sich in einem Video wieder, das er nie gedreht hat.
//
// Es ist derselbe Gedanke wie bei den Rufnummern im Datenblatt: nicht eine
// „unauffällige" Nummer wählen, sondern eine FREIGEHALTENE. Die Rufnummern sind
// die Drama Numbers der Bundesnetzagentur; hier ist der Vorrat unser Gegenstück
// dazu.
//
// SIE LIEGEN IM ZÄHLER-BEREICH, und das ist hier richtig statt falsch (siehe
// oben bei den schönen Zahlen): ein Vorrat-Eintrag tauscht nichts, der Zähler
// geht um ihn herum und hält ihn damit frei — genau das ist der Zweck. Vier
// Nummern von 300 000, Prüfung 10b wird rot ab 1000.
//
// Was das NICHT leistet, und es gehört dazu: Wer eine dieser IDs heute schon
// trägt, behält sie (`swaps` fehlt hier, wie bei jedem Vorrat-Wort). Die vier
// liegen an Position 69, 1.269, 2.633 und 3.864 des Zählers — steht er schon
// darüber, kann eine davon längst vergeben sein. Nachsehen lässt sich das nur
// in der Registry, nicht hier.
export const AL_ID_VORRAT_DEMO = [
  '10024',   // Max Mustermann
  '1017M',   // Maria Musterfrau
  '102J8',   // Lea Mustermann
  '103RQ',   // Lina Mustermann
  // 2736an — die 32 Leute auf dev (`src/demo/demo-stadt.ts`). Sie laufen nur
  // auf dev, aber aus ihren Bildern entstehen Videos, die nach außen gehen —
  // derselbe Grund wie oben. 36 von 300 000, Prüfung 10b wird rot ab 1000.
  '12XM7',   // Jonas Brandt
  '185PX',   // Leonie Brandt
  '1Q8R1',   // Paul Brandt
  '15X1C',   // Ella Brandt
  '1B70G',   // Elif Yılmaz
  '119K6',   // Kerem Yılmaz
  '107VF',   // Defne Yılmaz
  '1C272',   // Marie Schubert
  '1QV09',   // Ben Hartmann
  '122ZA',   // Sofia Russo
  '17743',   // Hannah Krüger
  '18CZ6',   // Felix Neumann
  '1N5B9',   // Anja Vogel
  '1YH59',   // Lukas Becker
  '12BE2',   // Gisela Lorenz
  '1A3D1',   // Werner Lorenz
  '141CM',   // Sabrina Kaiser
  '1NZ87',   // Finn Kaiser
  '105KH',   // Petra Schulz
  '1ZP04',   // Ingrid Albers
  '12D2T',   // Karl-Heinz Otto
  '10HE7',   // Mehmet Arslan
  '1ZN13',   // Ursula Franke
  '1E2P5',   // Nina Weber
  '13SM9',   // Sven Weber
  '11XJ7',   // Julia Koch
  '19S1R',   // Amir Haddad
  '1S821',   // Tim Richter
  '102JK',   // Sarah Wagner
  '13R7M',   // Jan Meier
  '1948R',   // Laura Fischer
  '1AE85',   // Noah Schmitt
];

/**
 * Alles zusammen, in EINER Liste — das ist der Wert, den `al-id-policy.js`
 * anhängt. Die Blöcke oben sind nur die Ordnung beim Pflegen; nach außen gibt es
 * eine Liste, wie Aras es verlangt hat.
 */
export const AL_ID_VORRAT_WORDS = [
  ...AL_ID_VORRAT_NAMEN_ORTE,
  ...AL_ID_VORRAT_GATTUNG,
  ...AL_ID_VORRAT_DEMO,
];
