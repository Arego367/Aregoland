// Notfall-Anlaufstellen (Hilfe-Screen 2.3.4)
// Quelle: Doku/1 Inhalt.md 2.3.4. Öffnungszeiten nach offiziellen Websites
// (Stand Mai 2026). Liste ist guardian-blind — wird im UI niemals durch
// parental-controls oder FSK-Gating gefiltert.

export interface EmergencyContact {
  id: string;
  /** As the organisation calls itself — shown unchanged in every language, unless `nameKey` stands beside it. */
  name: string;
  /** Language key for a generic name („Polizei") or a generic word after the organisation's name (6785). */
  nameKey?: string;
  descriptionKey: string;
  phone?: string;
  altPhones?: string[];
  websiteUrl?: string;
  chatUrl?: string;
  mailUrl?: string;
  /** The same in every language. */
  hours?: "24/7";
  /** Language key for hours that name weekdays. */
  hoursKey?: string;
}

export interface EmergencyCategory {
  id: string;
  titleKey: string;
  contacts: EmergencyContact[];
}

// Per-country emergency hotline data. Today only "DE" is populated — during the
// closed test phase the app shows German hotlines for everyone. To add a country
// later (e.g. "FR"), add a new ISO-3166 alpha-2 key with that country's
// categories; no UI change is needed (getEmergencyCategories resolves the list
// and falls back to DE). The words around the hotlines — titles, descriptions,
// generic names, weekdays — are language keys (6785); names of organisations,
// numbers and addresses stand here and are the same in every language. Read them
// through `src/app/lib/emergency-text.ts`: a language file that never came
// must still leave the name and the number standing.
export const emergencyContactsByCountry: Record<string, EmergencyCategory[]> = {
  DE: [
  {
    id: "akut",
    titleKey: "help.emergencyCat.akut",
    contacts: [
      {
        id: "polizei",
        name: "Polizei",
        nameKey: "help.emergencyContact.polizei.name",
        descriptionKey: "help.emergencyContact.polizei.desc",
        phone: "110",
        hours: "24/7",
      },
      {
        id: "rettung-feuerwehr",
        name: "Rettungsdienst & Feuerwehr",
        nameKey: "help.emergencyContact.rettung-feuerwehr.name",
        descriptionKey: "help.emergencyContact.rettung-feuerwehr.desc",
        phone: "112",
        hours: "24/7",
      },
      {
        id: "giftnotruf-berlin",
        name: "Giftnotruf (Berlin)",
        nameKey: "help.emergencyContact.giftnotruf-berlin.name",
        descriptionKey: "help.emergencyContact.giftnotruf-berlin.desc",
        phone: "030 19240",
        hours: "24/7",
      },
    ],
  },
  {
    id: "krise-suizid",
    titleKey: "help.emergencyCat.krise-suizid",
    contacts: [
      {
        id: "telefonseelsorge",
        name: "Telefonseelsorge",
        descriptionKey: "help.emergencyContact.telefonseelsorge.desc",
        phone: "116 123",
        altPhones: ["0800 1110111", "0800 1110222"],
        websiteUrl: "https://online.telefonseelsorge.de/",
        hours: "24/7",
      },
      {
        id: "u25",
        name: "U25 Online-Beratung",
        nameKey: "help.emergencyContact.u25.name",
        descriptionKey: "help.emergencyContact.u25.desc",
        websiteUrl: "https://www.u25-deutschland.de/",
      },
      {
        id: "depressionshilfe",
        name: "Deutsche Depressionshilfe — Info-Telefon",
        nameKey: "help.emergencyContact.depressionshilfe.name",
        descriptionKey: "help.emergencyContact.depressionshilfe.desc",
        phone: "0800 33 44 533",
        hoursKey: "help.emergencyContact.depressionshilfe.hours",
      },
    ],
  },
  {
    id: "kinder-jugend",
    titleKey: "help.emergencyCat.kinder-jugend",
    contacts: [
      {
        id: "nummer-gegen-kummer-kind",
        name: "Nummer gegen Kummer — Kinder- und Jugendtelefon",
        nameKey: "help.emergencyContact.nummer-gegen-kummer-kind.name",
        descriptionKey: "help.emergencyContact.nummer-gegen-kummer-kind.desc",
        phone: "116 111",
        hoursKey: "help.emergencyContact.nummer-gegen-kummer-kind.hours",
      },
      {
        id: "elterntelefon",
        name: "Elterntelefon",
        descriptionKey: "help.emergencyContact.elterntelefon.desc",
        phone: "0800 111 0 550",
        hoursKey: "help.emergencyContact.elterntelefon.hours",
      },
      {
        id: "krisenchat",
        name: "krisenchat",
        descriptionKey: "help.emergencyContact.krisenchat.desc",
        chatUrl: "https://krisenchat.de/",
        hours: "24/7",
      },
    ],
  },
  {
    id: "gewalt",
    titleKey: "help.emergencyCat.gewalt",
    contacts: [
      {
        id: "hilfetelefon-frauen",
        name: "Hilfetelefon Gewalt gegen Frauen",
        descriptionKey: "help.emergencyContact.hilfetelefon-frauen.desc",
        phone: "116 016",
        hours: "24/7",
      },
      {
        id: "hilfetelefon-missbrauch",
        name: "Hilfetelefon Sexueller Missbrauch",
        descriptionKey: "help.emergencyContact.hilfetelefon-missbrauch.desc",
        phone: "0800 22 55 530",
        hoursKey: "help.emergencyContact.hilfetelefon-missbrauch.hours",
      },
      {
        id: "hilfetelefon-maenner",
        name: "Hilfetelefon Gewalt an Männern",
        descriptionKey: "help.emergencyContact.hilfetelefon-maenner.desc",
        phone: "0800 123 99 00",
        hoursKey: "help.emergencyContact.hilfetelefon-maenner.hours",
      },
    ],
  },
  {
    id: "opferhilfe",
    titleKey: "help.emergencyCat.opferhilfe",
    contacts: [
      {
        id: "weisser-ring",
        name: "WEISSER RING — Opfer-Telefon",
        nameKey: "help.emergencyContact.weisser-ring.name",
        descriptionKey: "help.emergencyContact.weisser-ring.desc",
        phone: "116 006",
        hoursKey: "help.emergencyContact.weisser-ring.hours",
      },
    ],
  },
  {
    id: "sucht",
    titleKey: "help.emergencyCat.sucht",
    contacts: [
      {
        id: "sucht-drogen-hotline",
        name: "Sucht & Drogen Hotline",
        descriptionKey: "help.emergencyContact.sucht-drogen-hotline.desc",
        phone: "01806 313 031",
        hours: "24/7",
      },
      {
        id: "blaues-kreuz",
        name: "Blaues Kreuz",
        descriptionKey: "help.emergencyContact.blaues-kreuz.desc",
        websiteUrl: "https://www.blaues-kreuz.de/",
      },
      {
        id: "bzga-sucht",
        name: "BZgA — Beratung zur Suchtvorbeugung",
        nameKey: "help.emergencyContact.bzga-sucht.name",
        descriptionKey: "help.emergencyContact.bzga-sucht.desc",
        phone: "0221 89 20 31",
        hoursKey: "help.emergencyContact.bzga-sucht.hours",
      },
    ],
  },
  {
    id: "schwangerschaft",
    titleKey: "help.emergencyCat.schwangerschaft",
    contacts: [
      {
        id: "schwangere-in-not",
        name: "Hilfetelefon Schwangere in Not",
        descriptionKey: "help.emergencyContact.schwangere-in-not.desc",
        phone: "0800 40 40 020",
        hours: "24/7",
      },
    ],
  },
  {
    id: "cybermobbing",
    titleKey: "help.emergencyCat.cybermobbing",
    contacts: [
      {
        id: "nummer-gegen-kummer-cyber",
        name: "Nummer gegen Kummer — Kinder- und Jugendtelefon",
        nameKey: "help.emergencyContact.nummer-gegen-kummer-kind.name",
        descriptionKey: "help.emergencyContact.nummer-gegen-kummer-cyber.desc",
        phone: "116 111",
        hoursKey: "help.emergencyContact.nummer-gegen-kummer-kind.hours",
      },
      {
        id: "juuuport",
        name: "juuuport",
        descriptionKey: "help.emergencyContact.juuuport.desc",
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
