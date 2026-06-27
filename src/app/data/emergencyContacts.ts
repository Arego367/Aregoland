// Notfall-Anlaufstellen (Hilfe-Screen 2.3.4)
// Quelle: Doku/1 Inhalt.md 2.3.4. Öffnungszeiten nach offiziellen Websites
// (Stand Mai 2026). Liste ist guardian-blind — wird im UI niemals durch
// parental-controls oder FSK-Gating gefiltert.

export interface EmergencyContact {
  id: string;
  name: string;
  description: string;
  phone?: string;
  altPhones?: string[];
  websiteUrl?: string;
  chatUrl?: string;
  mailUrl?: string;
  hours?: string;
}

export interface EmergencyCategory {
  id: string;
  title: string;
  contacts: EmergencyContact[];
}

// Per-country emergency hotline data. Today only "DE" is populated — during the
// closed test phase the app shows German hotlines for everyone. To add a country
// later (e.g. "FR"), add a new ISO-3166 alpha-2 key with that country's
// categories; no UI change is needed (getEmergencyCategories resolves the list
// and falls back to DE). Per-language variants of the names/descriptions can
// likewise be layered on later without touching the UI or the callers.
export const emergencyContactsByCountry: Record<string, EmergencyCategory[]> = {
  DE: [
  {
    id: "akut",
    title: "Akuter Notfall",
    contacts: [
      {
        id: "polizei",
        name: "Polizei",
        description: "Bei akuter Gefahr, Straftaten oder verdächtigen Beobachtungen.",
        phone: "110",
        hours: "24/7",
      },
      {
        id: "rettung-feuerwehr",
        name: "Rettungsdienst & Feuerwehr",
        description: "Bei medizinischem Notfall, Feuer oder Unfall.",
        phone: "112",
        hours: "24/7",
      },
      {
        id: "giftnotruf-berlin",
        name: "Giftnotruf (Berlin)",
        description:
          "Beratung bei Vergiftungen — regional zuständig. Beispiel Berlin/Brandenburg. Andere Bundesländer haben eigene Nummern.",
        phone: "030 19240",
        hours: "24/7",
      },
    ],
  },
  {
    id: "krise-suizid",
    title: "Seelische Krise & Suizid",
    contacts: [
      {
        id: "telefonseelsorge",
        name: "Telefonseelsorge",
        description:
          "Anonyme, kostenfreie Beratung bei seelischen Krisen, Einsamkeit oder Suizidgedanken. Telefon, Chat und Mail.",
        phone: "116 123",
        altPhones: ["0800 1110111", "0800 1110222"],
        websiteUrl: "https://online.telefonseelsorge.de/",
        hours: "24/7",
      },
      {
        id: "u25",
        name: "U25 Online-Beratung",
        description:
          "Mail-Beratung für Jugendliche und junge Erwachsene unter 25 mit Suizidgedanken. Begleitung durch geschulte Peer-Berater.",
        websiteUrl: "https://www.u25-deutschland.de/",
      },
      {
        id: "depressionshilfe",
        name: "Deutsche Depressionshilfe — Info-Telefon",
        description: "Auskunft zu Depression, Behandlungswegen und regionalen Hilfsangeboten.",
        phone: "0800 33 44 533",
        hours: "Mo, Di, Do 13:00–17:00 · Mi, Fr 08:30–12:30",
      },
    ],
  },
  {
    id: "kinder-jugend",
    title: "Kinder & Jugendliche",
    contacts: [
      {
        id: "nummer-gegen-kummer-kind",
        name: "Nummer gegen Kummer — Kinder- und Jugendtelefon",
        description: "Kostenfreie und anonyme Beratung für Kinder und Jugendliche bei jedem Anliegen.",
        phone: "116 111",
        hours: "Mo–Sa 14:00–20:00",
      },
      {
        id: "elterntelefon",
        name: "Elterntelefon",
        description: "Beratung für Eltern bei Erziehungsfragen, Sorgen und Konflikten in der Familie.",
        phone: "0800 111 0 550",
        hours: "Mo–Fr 09:00–17:00 · Di, Do bis 19:00",
      },
      {
        id: "krisenchat",
        name: "krisenchat",
        description: "Online-Chat-Beratung in Krisensituationen — für junge Menschen bis 25 Jahre.",
        chatUrl: "https://krisenchat.de/",
        hours: "24/7",
      },
    ],
  },
  {
    id: "gewalt",
    title: "Häusliche & sexualisierte Gewalt",
    contacts: [
      {
        id: "hilfetelefon-frauen",
        name: "Hilfetelefon Gewalt gegen Frauen",
        description:
          "Beratung für Frauen, die von Gewalt betroffen sind. 18 Sprachen, auch in Gebärdensprache und leichter Sprache.",
        phone: "116 016",
        hours: "24/7",
      },
      {
        id: "hilfetelefon-missbrauch",
        name: "Hilfetelefon Sexueller Missbrauch",
        description: "Beratung für Betroffene und Bezugspersonen bei sexualisierter Gewalt gegen Kinder und Jugendliche.",
        phone: "0800 22 55 530",
        hours: "Mo, Mi, Fr 09:00–14:00 · Di, Do 15:00–20:00",
      },
      {
        id: "hilfetelefon-maenner",
        name: "Hilfetelefon Gewalt an Männern",
        description: "Beratung für Männer, die häusliche oder sexualisierte Gewalt erlebt haben.",
        phone: "0800 123 99 00",
        hours: "Mo–Do 08:00–20:00 · Fr 08:00–15:00",
      },
    ],
  },
  {
    id: "opferhilfe",
    title: "Opferhilfe",
    contacts: [
      {
        id: "weisser-ring",
        name: "WEISSER RING — Opfer-Telefon",
        description: "Bundesweite Hilfe für Opfer von Kriminalität und ihre Angehörigen.",
        phone: "116 006",
        hours: "Täglich 07:00–22:00",
      },
    ],
  },
  {
    id: "sucht",
    title: "Sucht",
    contacts: [
      {
        id: "sucht-drogen-hotline",
        name: "Sucht & Drogen Hotline",
        description: "Bundesweite Beratung bei Sucht- und Drogenproblemen — auch für Angehörige.",
        phone: "01806 313 031",
        hours: "24/7",
      },
      {
        id: "blaues-kreuz",
        name: "Blaues Kreuz",
        description: "Suchthilfeverband mit Selbsthilfegruppen und Beratungsstellen — bundesweite Suche über die Website.",
        websiteUrl: "https://www.blaues-kreuz.de/",
      },
      {
        id: "bzga-sucht",
        name: "BZgA — Beratung zur Suchtvorbeugung",
        description: "Telefonische Beratung der Bundeszentrale für gesundheitliche Aufklärung zur Sucht­vorbeugung.",
        phone: "0221 89 20 31",
        hours: "Mo–Do 10:00–22:00 · Fr–So 10:00–18:00",
      },
    ],
  },
  {
    id: "schwangerschaft",
    title: "Schwangerschaft in Not",
    contacts: [
      {
        id: "schwangere-in-not",
        name: "Hilfetelefon Schwangere in Not",
        description: "Anonyme und vertrauliche Beratung bei Schwangerschaftskonflikten und Fragen zur vertraulichen Geburt.",
        phone: "0800 40 40 020",
        hours: "24/7",
      },
    ],
  },
  {
    id: "cybermobbing",
    title: "Cybermobbing & Internet-Probleme",
    contacts: [
      {
        id: "nummer-gegen-kummer-cyber",
        name: "Nummer gegen Kummer — Kinder- und Jugendtelefon",
        description: "Auch erste Anlaufstelle bei Cybermobbing, Stress im Netz oder unangenehmen Kontakten online.",
        phone: "116 111",
        hours: "Mo–Sa 14:00–20:00",
      },
      {
        id: "juuuport",
        name: "juuuport",
        description: "Online-Beratung von Jugendlichen für Jugendliche bei Cybermobbing, Stress im Netz und Hate Speech.",
        websiteUrl: "https://www.juuuport.de/",
      },
    ],
  },
  ],
};

// ISO-3166 alpha-2 code of the country whose hotlines are shown when no
// country-specific data exists. During the test phase this is the only one.
export const DEFAULT_EMERGENCY_COUNTRY = "DE";

/**
 * Returns the emergency hotline categories for the given country, falling back
 * to Germany. Country selection is hard-wired to DE today; at Live-Gang the
 * caller will pass the user's locale/region without any change to this function
 * or to the UI that consumes it.
 */
export function getEmergencyCategories(country?: string): EmergencyCategory[] {
  if (country && emergencyContactsByCountry[country]) {
    return emergencyContactsByCountry[country];
  }
  return emergencyContactsByCountry[DEFAULT_EMERGENCY_COUNTRY];
}
