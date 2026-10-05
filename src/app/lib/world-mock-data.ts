/**
 * Welt — hartcodierte Mock-Daten.
 *
 * Sender, Kategorien und Sendungen ohne API. Die Mock-Inhalte selbst liegen je
 * Altersstufe in `world-items-fsk<N>.ts` und werden nur bis zur Welt-Obergrenze
 * des Geräts nachgeladen (2946f).
 * Echte ARD/ZDF-Anbindung ersetzt diese Konstanten später durch Daten aus dem
 * `world-content-source`-Adapter (`listShows`, `fetchFeed`).
 */

import type {
  WorldBroadcaster,
  WorldCategory,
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
 * `listShows(query)` im Adapter. Jede Sendung trägt die Altersstufe ihrer
 * Inhalte; `listShows` bietet nur an, was die Welt-Obergrenze erlaubt (2946h).
 */
export const WORLD_SHOWS: WorldShow[] = [
  { id: "tagesschau",      name: "Tagesschau",       broadcaster: "das-erste", fsk: 12 },
  { id: "heute",           name: "heute",            broadcaster: "zdf", fsk: 12 },
  { id: "logo",            name: "logo!",            broadcaster: "kika", fsk: 6 },
  { id: "maus",            name: "Die Sendung mit der Maus", broadcaster: "wdr", fsk: 0 },
  { id: "markus-lanz",     name: "Markus Lanz",      broadcaster: "zdf", fsk: 12 },
  { id: "maybrit-illner",  name: "Maybrit Illner",   broadcaster: "zdf", fsk: 12 },
  { id: "anne-will",       name: "Anne Will",        broadcaster: "das-erste", fsk: 12 },
  { id: "tatort",          name: "Tatort",           broadcaster: "das-erste", fsk: 12 },
  { id: "terra-x",         name: "Terra X",          broadcaster: "zdf", fsk: 6 },
  { id: "kulturzeit",      name: "Kulturzeit",       broadcaster: "3sat", fsk: 12 },
];
