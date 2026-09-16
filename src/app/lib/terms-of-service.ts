/**
 * Der Aufbau der Nutzungsbedingungen — EINE Stelle für beide Fassungen.
 *
 * Die Bedingungen stehen zweimal: in der Hilfe der App (`TermsOfService.tsx`)
 * und öffentlich unter `aregoland.eu/nutzungsbedingungen`
 * (`scripts/nutzungsbedingungen-seite.ts`, beim Bauen erzeugt). Die
 * Datenschutzerklärung hat dafür zwei unabhängige Kopien, die ein eigener
 * Prüflauf zusammenhalten muss (`tests/rechts-seiten.smoke.mjs`). Hier gibt es
 * die zweite Kopie gar nicht erst: beide Fassungen lesen diese Liste und die
 * deutschen Texte aus `spaces.officialTerms*` — wer einen Absatz ändert,
 * ändert ihn für beide.
 *
 * Bewusst ohne React und ohne Icons: der Bau der öffentlichen Seite läuft in
 * Node. Welches Icon ein Abschnitt trägt, sagt die App-Komponente.
 *
 * Die Schlüssel stehen als volle Zeichenketten da, nicht zusammengesetzt —
 * so findet `scripts/i18n/deadkeys.mjs` jeden einzelnen als lebend.
 *
 * Auszeichnung im Text: `<b>…</b>` für fett (in der App über `Trans`),
 * `{{email}}` für die Kontakt-Adresse. Mehr kennt keine der beiden Fassungen.
 */

export type TermsBlock =
  /** Ein Absatz. */
  | { kind: "p"; key: string }
  /** Eine Anschrift — Zeilen bleiben Zeilen. */
  | { kind: "address"; key: string }
  /** Fettes Vorwort plus die Kontakt-Adresse als Mail-Verweis. */
  | { kind: "contact"; labelKey: string }
  /** Eine Zwischen-Überschrift innerhalb des Abschnitts. */
  | { kind: "sub"; key: string }
  /** Eine Aufzählung. */
  | { kind: "ul"; keys: string[] };

export interface TermsSection {
  id: string;
  titleKey: string;
  blocks: TermsBlock[];
}

export const TERMS_NOTICE_LABEL_KEY = "spaces.officialTermsNoticeLabel";
export const TERMS_NOTICE_TEXT_KEY = "spaces.officialTermsNoticeText";
export const TERMS_DATE_KEY = "spaces.officialTermsDate";

/**
 * Anschrift und Adresse gehören der Datenschutzerklärung und stehen dort
 * schon in allen 27 Sprachen. Eine zweite Kopie liefe auseinander, sobald
 * sich eine Zeile ändert — also verweisen die Bedingungen auf dieselben.
 */
export const TERMS_ADDRESS_KEY = "spaces.officialPrivacyS1P2";
export const TERMS_EMAIL_KEY = "spaces.officialPrivacyS1P3Contact";

export const TERMS_SECTIONS: TermsSection[] = [
  {
    id: "s1",
    titleKey: "spaces.officialTermsS1Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS1P1" },
      { kind: "address", key: TERMS_ADDRESS_KEY },
      { kind: "contact", labelKey: "spaces.officialTermsS1P2Label" },
      { kind: "p", key: "spaces.officialTermsS1P3" },
      { kind: "p", key: "spaces.officialTermsS1P4" },
      { kind: "p", key: "spaces.officialTermsS1P5" },
    ],
  },
  {
    id: "s2",
    titleKey: "spaces.officialTermsS2Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS2P1" },
      {
        kind: "ul",
        keys: [
          "spaces.officialTermsS2Li1",
          "spaces.officialTermsS2Li2",
          "spaces.officialTermsS2Li3",
        ],
      },
      { kind: "p", key: "spaces.officialTermsS2P2" },
    ],
  },
  {
    id: "s3",
    titleKey: "spaces.officialTermsS3Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS3P1" },
      { kind: "p", key: "spaces.officialTermsS3P2" },
      { kind: "p", key: "spaces.officialTermsS3P3" },
      { kind: "p", key: "spaces.officialTermsS3P4" },
    ],
  },
  {
    id: "s4",
    titleKey: "spaces.officialTermsS4Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS4P1" },
      {
        kind: "ul",
        keys: [
          "spaces.officialTermsS4Li1",
          "spaces.officialTermsS4Li2",
          "spaces.officialTermsS4Li3",
        ],
      },
    ],
  },
  {
    id: "s5",
    titleKey: "spaces.officialTermsS5Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS5P1" },
      { kind: "sub", key: "spaces.officialTermsS5NameTitle" },
      {
        kind: "ul",
        keys: [
          "spaces.officialTermsS5NameLi1",
          "spaces.officialTermsS5NameLi2",
          "spaces.officialTermsS5NameLi3",
          "spaces.officialTermsS5NameLi4",
        ],
      },
      { kind: "sub", key: "spaces.officialTermsS5HouseTitle" },
      {
        kind: "ul",
        keys: [
          "spaces.officialTermsS5HouseLi1",
          "spaces.officialTermsS5HouseLi2",
          "spaces.officialTermsS5HouseLi3",
        ],
      },
      { kind: "sub", key: "spaces.officialTermsS5AgeTitle" },
      {
        kind: "ul",
        keys: ["spaces.officialTermsS5AgeLi1", "spaces.officialTermsS5AgeLi2"],
      },
      { kind: "p", key: "spaces.officialTermsS5P2" },
    ],
  },
  {
    id: "s6",
    titleKey: "spaces.officialTermsS6Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS6P1" },
      {
        kind: "ul",
        keys: [
          "spaces.officialTermsS6Li1",
          "spaces.officialTermsS6Li2",
          "spaces.officialTermsS6Li3",
          "spaces.officialTermsS6Li4",
          "spaces.officialTermsS6Li5",
        ],
      },
    ],
  },
  {
    id: "s7",
    titleKey: "spaces.officialTermsS7Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS7P1" },
      {
        kind: "ul",
        keys: [
          "spaces.officialTermsS7Li1",
          "spaces.officialTermsS7Li2",
          "spaces.officialTermsS7Li3",
          "spaces.officialTermsS7Li4",
        ],
      },
      { kind: "p", key: "spaces.officialTermsS7P2" },
      { kind: "p", key: "spaces.officialTermsS7P3" },
    ],
  },
  {
    id: "s8",
    titleKey: "spaces.officialTermsS8Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS8P1" },
      { kind: "p", key: "spaces.officialTermsS8P2" },
      {
        kind: "ul",
        keys: ["spaces.officialTermsS8Li1", "spaces.officialTermsS8Li2"],
      },
      { kind: "p", key: "spaces.officialTermsS8P3" },
    ],
  },
  {
    id: "s9",
    titleKey: "spaces.officialTermsS9Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS9P1" },
      { kind: "p", key: "spaces.officialTermsS9P2" },
      { kind: "p", key: "spaces.officialTermsS9P3" },
    ],
  },
  {
    id: "s10",
    titleKey: "spaces.officialTermsS10Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS10P1" },
      { kind: "p", key: "spaces.officialTermsS10P2" },
      { kind: "p", key: "spaces.officialTermsS10P3" },
    ],
  },
  {
    id: "s11",
    titleKey: "spaces.officialTermsS11Title",
    blocks: [
      { kind: "p", key: "spaces.officialTermsS11P1" },
      { kind: "p", key: "spaces.officialTermsS11P2" },
    ],
  },
];
