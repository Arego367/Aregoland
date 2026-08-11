/**
 * Erst-Start-Wortschatz — der EINZIGE fest eingebaute Text (Card 0.30).
 *
 * Die App lädt genau eine Sprache, und zwar die, die der Nutzer wählt. Vor
 * dieser Wahl ist keine Sprachdatei da — die Sprachwahl selbst wäre also
 * unbeschriftet. Dafür liegen diese paar Sätze fest im Bündel.
 *
 * Englisch, weil es vor der Wahl niemandes Sprache ist: die Wahl steht ja noch
 * aus. Steht sie fest, ist Englisch weg (kein Zusatz-Bündel für irgendwen).
 *
 * SO KLEIN WIE MÖGLICH — hier gehört nur hinein, was VOR der Wahl auf dem
 * Schirm steht. Alles andere kommt aus der gewählten Sprache. Jeder Text hier
 * ist ein Text, den 26 Sprachen mitschleppen, ohne ihn je zu zeigen. Die
 * Obergrenze steht als Prüfpunkt in `tests/i18n-lazy-locales.smoke.mjs`.
 *
 * Die geladene Sprache gewinnt: bringt sie eigene `boot.*`-Texte mit (sobald
 * der Wartungs-Loop sie übersetzt), werden diese hier nicht darübergelegt.
 */
export const BOOT_STRINGS = {
  boot: {
    /** Überschrift der Sprachwahl beim allerersten Start. */
    chooseLanguage: "Choose your language",
    /** Erklärt, was der Knopf auslöst — der Download ist der Punkt (Aras). */
    hint: "Your language is downloaded once and then works offline. You can change it later in the settings.",
    /**
     * Größe am jeweiligen Eintrag, `{{size}}` z.B. „102 KB". Bewusst „Größe"
     * und nicht „wird geladen": in der eigenen App (Android/PC) liegt die
     * Sprache schon bei, dort wäre von Herunterladen zu sprechen unwahr. Aras
     * hat ohnehin nach dem PLATZ gefragt („wie viel Platz es benötigt").
     */
    size: "Size {{size}}",
    /** Knopf, der die Wahl bestätigt und den Download auslöst. */
    continue: "Continue",
    /** Während die gewählte Sprache geladen wird. */
    loading: "Loading language…",
    /** Ohne Netz und die Sprache war noch nie auf diesem Gerät. */
    needsInternet: "This language has to be downloaded once. Please connect to the internet and try again.",
    /** Erneut versuchen. */
    retry: "Try again",
  },
} as const;

/** Sprache, in der der Erst-Start-Wortschatz geschrieben ist. */
export const BOOT_LANGUAGE = "en";
