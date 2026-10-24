/**
 * Welt — hartcodierte Mock-Daten.
 *
 * Sender, Kategorien und Sendungen ohne API. Die Mock-Inhalte selbst liegen je
 * Altersstufe in `world-items-fsk<N>.ts` und werden nur bis zur Welt-Obergrenze
 * des Geräts nachgeladen (2946f).
 * Echte ARD/ZDF-Anbindung ersetzt diese Konstanten später durch Daten aus dem
 * `world-content-source`-Adapter (`listShows`, `fetchFeed`).
 *
 * Seit 3642t (N2) gehören die drei Tafeln dem Kern (`core/src/cards/world/
 * content.rs`): die IDs sind die Werte, die die Filter zwischen den Geräten
 * tragen, und eine native App muss dieselben anbieten. Die Exporte füllen sich
 * beim ersten Anfassen aus dem Kern (Karten-Modul — angefasst werden sie nur
 * von den Welt-Bildschirmen, die auf `whenCards()` warten).
 */

import type {
  WorldBroadcaster,
  WorldCategory,
  WorldShow,
} from "./world-types";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";

interface WorldTables {
  broadcasters: string;
  categories: string;
  shows: string;
}

function fillFrom<T>(pick: keyof WorldTables): (target: T[]) => void {
  return (target) => {
    target.push(...(JSON.parse(queryCard<WorldTables>(CoreCard.World, { content: { q: "tables" } })[pick]) as T[]));
  };
}

/** Die Sender von ARD (10) und ZDF (7), je mit Gruppe. */
export const ARD_ZDF_BROADCASTERS: WorldBroadcaster[] = filledOnTouch<WorldBroadcaster[]>([], fillFrom("broadcasters"));

/**
 * Themenverwandt gruppiert (nicht alphabetisch). Reihenfolge: Aktuelles
 * (Nachrichten, Politik, Wirtschaft) → Wissen (Wissen, Geschichte, Natur) →
 * Kultur (Kultur, Musik, Hörbuch, Podcast) → Bewegtbild (Filme, Serien,
 * Doku) → Unterhaltung (Unterhaltung, Comedy) → Leben (Leben, Essen,
 * Gesundheit, Reise, Technik) → Sport+Spiele → Kinder.
 *
 * Die `news`-ID wird beibehalten, das deutsche Label heißt aber „Nachrichten".
 */
export const WORLD_CATEGORIES: WorldCategory[] = filledOnTouch<WorldCategory[]>([], fillFrom("categories"));

/**
 * Mock-Sendungen/Personen für das „Sendung oder Person hinzufügen"-Suchfeld
 * der Filter-Konfig. Echte Mediathek-Suche ersetzt das später über
 * `listShows(query)` im Adapter. Jede Sendung trägt die Altersstufe ihrer
 * Inhalte; `listShows` bietet nur an, was die Welt-Obergrenze erlaubt (2946h).
 */
export const WORLD_SHOWS: WorldShow[] = filledOnTouch<WorldShow[]>([], fillFrom("shows"));
