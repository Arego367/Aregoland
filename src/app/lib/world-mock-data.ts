/**
 * Welt — hartcodierte Mock-Daten.
 *
 * Sender, Kategorien und ein kleiner Schauen-Schaufenster-Katalog ohne API.
 * Echte ARD/ZDF-Anbindung ersetzt diese Konstanten später durch Daten aus dem
 * `world-content-source`-Adapter (`listShows`, `fetchFeed`).
 */

import type {
  WorldBroadcaster,
  WorldCategory,
  WorldContentItem,
  WorldShow,
} from "./world-types";

export const ARD_ZDF_BROADCASTERS: WorldBroadcaster[] = [
  { id: "das-erste",    name: "Das Erste",    group: "ard" },
  { id: "br",           name: "BR",           group: "ard" },
  { id: "ndr",          name: "NDR",          group: "ard" },
  { id: "wdr",          name: "WDR",          group: "ard" },
  { id: "mdr",          name: "MDR",          group: "ard" },
  { id: "hr",           name: "hr",           group: "ard" },
  { id: "swr",          name: "SWR",          group: "ard" },
  { id: "rbb",          name: "RBB",          group: "ard" },
  { id: "sr",           name: "SR",           group: "ard" },
  { id: "radio-bremen", name: "Radio Bremen", group: "ard" },
  { id: "zdf",          name: "ZDF",          group: "zdf" },
  { id: "zdfneo",       name: "ZDFneo",       group: "zdf" },
  { id: "zdfinfo",      name: "ZDFinfo",      group: "zdf" },
  { id: "kika",         name: "KiKA",         group: "zdf" },
  { id: "phoenix",      name: "Phoenix",      group: "zdf" },
  { id: "arte",         name: "Arte",         group: "zdf" },
  { id: "3sat",         name: "3sat",         group: "zdf" },
];

/**
 * Themenverwandt gruppiert (nicht alphabetisch). Reihenfolge: Aktuelles
 * (Nachrichten, Politik, Wirtschaft) → Wissen (Wissen, Geschichte, Natur) →
 * Kultur (Kultur, Musik, Hörbuch, Podcast) → Bewegtbild (Filme, Serien,
 * Doku) → Unterhaltung (Unterhaltung, Comedy) → Leben (Leben, Essen,
 * Gesundheit, Reise, Technik) → Sport+Spiele → Kinder.
 *
 * Die `news`-ID wird beibehalten, das deutsche Label heißt aber „Nachrichten".
 */
export const WORLD_CATEGORIES: WorldCategory[] = [
  { id: "news",          labelKey: "world.category.news" },
  { id: "politics",      labelKey: "world.category.politics" },
  { id: "economy",       labelKey: "world.category.economy" },
  { id: "science",       labelKey: "world.category.science" },
  { id: "history",       labelKey: "world.category.history" },
  { id: "nature",        labelKey: "world.category.nature" },
  { id: "culture",       labelKey: "world.category.culture" },
  { id: "music",         labelKey: "world.category.music" },
  { id: "audiobook",     labelKey: "world.category.audiobook" },
  { id: "podcast",       labelKey: "world.category.podcast" },
  { id: "movies",        labelKey: "world.category.movies" },
  { id: "series",        labelKey: "world.category.series" },
  { id: "documentary",   labelKey: "world.category.documentary" },
  { id: "entertainment", labelKey: "world.category.entertainment" },
  { id: "comedy",        labelKey: "world.category.comedy" },
  { id: "life",          labelKey: "world.category.life" },
  { id: "food",          labelKey: "world.category.food" },
  { id: "health",        labelKey: "world.category.health" },
  { id: "travel",        labelKey: "world.category.travel" },
  { id: "tech",          labelKey: "world.category.tech" },
  { id: "sport",         labelKey: "world.category.sport" },
  { id: "games",         labelKey: "world.category.games" },
  { id: "children",      labelKey: "world.category.children" },
];

/**
 * Mock-Sendungen/Personen für das „Sendung oder Person hinzufügen"-Suchfeld
 * der Filter-Konfig. Echte Mediathek-Suche ersetzt das später über
 * `listShows(query)` im Adapter.
 */
export const WORLD_SHOWS: WorldShow[] = [
  { id: "tagesschau",      name: "Tagesschau",       broadcaster: "das-erste" },
  { id: "heute",           name: "heute",            broadcaster: "zdf" },
  { id: "logo",            name: "logo!",            broadcaster: "kika" },
  { id: "maus",            name: "Die Sendung mit der Maus", broadcaster: "wdr" },
  { id: "markus-lanz",     name: "Markus Lanz",      broadcaster: "zdf" },
  { id: "maybrit-illner",  name: "Maybrit Illner",   broadcaster: "zdf" },
  { id: "anne-will",       name: "Anne Will",        broadcaster: "das-erste" },
  { id: "tatort",          name: "Tatort",           broadcaster: "das-erste" },
  { id: "terra-x",         name: "Terra X",          broadcaster: "zdf" },
  { id: "kulturzeit",      name: "Kulturzeit",       broadcaster: "3sat" },
];

/**
 * Mock-Inhalts-Katalog. Heute statisch — `fetchFeed(filter)` filtert diese
 * Liste in-memory nach der Filter-Konfiguration. Echte ARD/ZDF-Mediathek-
 * Antworten ersetzen das später.
 */
export const WORLD_MOCK_ITEMS: WorldContentItem[] = [
  {
    id: "ard-zdf:tagesschau-2026-05-25-2000",
    source: "ard-zdf",
    broadcaster: "das-erste",
    showId: "tagesschau",
    showName: "Tagesschau",
    title: "Tagesschau 20:00 Uhr",
    description: "Die wichtigsten Nachrichten des Tages.",
    durationSec: 15 * 60,
    publishedAt: "2026-05-25T20:00:00+02:00",
    category: "news",
    contentType: "video",
    fsk: 12,
    keywords: ["nachrichten", "deutschland", "ard"],
  },
  {
    id: "ard-zdf:heute-2026-05-25-1900",
    source: "ard-zdf",
    broadcaster: "zdf",
    showId: "heute",
    showName: "heute",
    title: "heute 19:00 Uhr",
    description: "ZDF-Hauptnachrichten.",
    durationSec: 20 * 60,
    publishedAt: "2026-05-25T19:00:00+02:00",
    category: "news",
    contentType: "video",
    fsk: 12,
    keywords: ["nachrichten", "deutschland", "zdf"],
  },
  {
    id: "ard-zdf:logo-2026-05-25-1950",
    source: "ard-zdf",
    broadcaster: "kika",
    showId: "logo",
    showName: "logo!",
    title: "logo! Nachrichten für Kinder",
    description: "Die Welt erklärt für Kinder.",
    durationSec: 10 * 60,
    publishedAt: "2026-05-25T19:50:00+02:00",
    category: "children",
    contentType: "video",
    fsk: 6,
    keywords: ["kinder", "nachrichten"],
  },
  {
    id: "ard-zdf:markus-lanz-2026-05-22",
    source: "ard-zdf",
    broadcaster: "zdf",
    showId: "markus-lanz",
    showName: "Markus Lanz",
    title: "Markus Lanz — Talk vom 22.05.",
    description: "Diskussion zu aktuellen politischen Themen.",
    durationSec: 75 * 60,
    publishedAt: "2026-05-22T23:15:00+02:00",
    category: "politics",
    contentType: "video",
    fsk: 12,
    keywords: ["talk", "politik"],
  },
  {
    id: "ard-zdf:terra-x-2026-05-18",
    source: "ard-zdf",
    broadcaster: "zdf",
    showId: "terra-x",
    showName: "Terra X",
    title: "Terra X — Wunder der Tiefsee",
    description: "Dokumentation über die unentdeckten Welten der Ozeane.",
    durationSec: 45 * 60,
    publishedAt: "2026-05-18T19:30:00+02:00",
    category: "documentary",
    contentType: "video",
    fsk: 6,
    keywords: ["doku", "natur", "tiefsee"],
  },
  {
    id: "ard-zdf:tatort-2026-05-24",
    source: "ard-zdf",
    broadcaster: "das-erste",
    showId: "tatort",
    showName: "Tatort",
    title: "Tatort — Münster: Letzte Spur",
    description: "Krimi-Folge mit Boerne und Thiel.",
    durationSec: 90 * 60,
    publishedAt: "2026-05-24T20:15:00+02:00",
    category: "series",
    contentType: "video",
    fsk: 12,
    keywords: ["krimi", "münster"],
  },
  {
    id: "ard-zdf:maus-2026-05-25-0930",
    source: "ard-zdf",
    broadcaster: "wdr",
    showId: "maus",
    showName: "Die Sendung mit der Maus",
    title: "Die Maus — Wie kommt der Strom in die Steckdose?",
    description: "Lach- und Sachgeschichten.",
    durationSec: 30 * 60,
    publishedAt: "2026-05-25T09:30:00+02:00",
    category: "children",
    contentType: "video",
    // FSK 0: der einzige Eintrag ohne Altersstufe — damit der Verwalter-Modus
    // „begrenzt" (Obergrenze 0) etwas zeigt und nicht aussieht wie „aus".
    fsk: 0,
    keywords: ["kinder", "wissen"],
  },
  {
    id: "ard-zdf:kulturzeit-2026-05-25",
    source: "ard-zdf",
    broadcaster: "3sat",
    showId: "kulturzeit",
    showName: "Kulturzeit",
    title: "Kulturzeit",
    description: "Kultur-Magazin mit Reportagen aus Film, Buch und Theater.",
    durationSec: 40 * 60,
    publishedAt: "2026-05-25T19:20:00+02:00",
    category: "culture",
    contentType: "video",
    fsk: 12,
    keywords: ["kultur", "magazin"],
  },
];
