/**
 * Welt — Content-Source-Adapter.
 *
 * Lose entkoppelte Schicht zwischen Welt-UI und Inhalts-Quellen. Heute liefert
 * nur der `'ard-zdf'`-Stub Mock-Daten aus {@link WORLD_MOCK_ITEMS}. Echte
 * Mediathek-API-Aufrufe gehen später hier rein, ohne dass UI- oder Filter-
 * Logik geändert werden muss.
 *
 * Pattern wie `createStorageAdapter` (Cloud) — Factory mit `kind`-Diskriminator.
 */

import {
  WORLD_MOCK_ITEMS,
  WORLD_SHOWS,
  ARD_ZDF_BROADCASTERS,
  WORLD_CATEGORIES,
} from "./world-mock-data";
import { loadFsk, type FskLevel } from "@/app/auth/fsk";
import { loadChildWorldMode } from "@/app/lib/child-lock";
import { logDiag } from "@/app/lib/diagnostics";
import type {
  WorldBroadcaster,
  WorldCategory,
  WorldContentItem,
  WorldFilter,
  WorldShow,
  WorldSourceKind,
} from "./world-types";

/**
 * Konto-FSK als Welt-Obergrenze — inkl. Verwalter-Welt-Hebel (694). Der Konto-FSK
 * ist die harte Grenze; hat der Verwalter die Welt fürs FSK-0/6-Kind zusätzlich
 * "begrenzt" oder ganz "abgeschaltet" (loadChildWorldMode), wird die Obergrenze
 * auf FSK 0 geklemmt (bei "off" blockt zusätzlich der Screen-Guard, das ist die
 * Belt-and-Suspenders-Deckelung). Ab FSK 12 verschwindet der Hebel (Mode "on").
 */
export function accountWorldFskCap(): FskLevel {
  const accountLevel: FskLevel = loadFsk()?.level ?? 0;
  return loadChildWorldMode() === "on" ? accountLevel : (0 as FskLevel);
}

/**
 * Wirksame FSK-Obergrenze für einen Filter (Pflicht-Kinderschutz).
 * Der Konto-FSK ist die harte Obergrenze; ein Filter-Override kann nur
 * STRENGER (= niedriger) machen, nie lockern: wirksam = min(Konto, Override).
 * Ohne FSK-Status (nicht verifiziert) gilt 0 — dann fällt alles raus.
 */
export function effectiveFskCap(filter: WorldFilter): FskLevel {
  const accountLevel: FskLevel = accountWorldFskCap();
  if (filter.fskOverride === undefined) return accountLevel;
  return Math.min(accountLevel, filter.fskOverride) as FskLevel;
}

export interface ContentSource {
  readonly kind: WorldSourceKind;
  /** Liste der unterstützten Sender. */
  listBroadcasters(): WorldBroadcaster[];
  /** Liste der unterstützten Kategorien. */
  listCategories(): WorldCategory[];
  /** Sendungs-/Personen-Suche (Mock-Liste oder Echtsuche). */
  listShows(query?: string): WorldShow[];
  /** Inhalts-Feed nach Filter-Konfiguration. */
  fetchFeed(filter: WorldFilter): Promise<WorldContentItem[]>;
  /**
   * Einzel-Item nach ID. Wendet die Konto-FSK-Obergrenze hart an — ein
   * über-FSK-Item gibt `null` zurück, auch wenn die ID bekannt ist.
   */
  fetchItem(itemId: string): Promise<WorldContentItem | null>;
}

/**
 * Mock-Implementation für `'ard-zdf'`. Filtert die statische Item-Liste
 * in-memory nach Sender, Kategorie, Show, Inhalts-Typ und FSK. Echte API-
 * Calls ersetzen das später.
 */
class ArdZdfMockSource implements ContentSource {
  readonly kind: WorldSourceKind = "ard-zdf";

  listBroadcasters(): WorldBroadcaster[] {
    return ARD_ZDF_BROADCASTERS;
  }

  listCategories(): WorldCategory[] {
    return WORLD_CATEGORIES;
  }

  listShows(query?: string): WorldShow[] {
    if (!query) return WORLD_SHOWS;
    const q = query.toLowerCase();
    return WORLD_SHOWS.filter((s) => s.name.toLowerCase().includes(q));
  }

  async fetchFeed(filter: WorldFilter): Promise<WorldContentItem[]> {
    let items = WORLD_MOCK_ITEMS.slice();

    if (filter.broadcasters.length > 0) {
      items = items.filter((i) => filter.broadcasters.includes(i.broadcaster));
    }
    if (filter.categories.length > 0) {
      items = items.filter((i) => filter.categories.includes(i.category));
    }
    if (filter.shows.length > 0) {
      items = items.filter((i) => i.showId && filter.shows.includes(i.showId));
    }
    if (filter.contentTypes.length > 0) {
      items = items.filter((i) => filter.contentTypes.includes(i.contentType));
    }
    if (filter.hideKeywords.length > 0) {
      const lowered = filter.hideKeywords.map((k) => k.toLowerCase());
      items = items.filter((i) => {
        const haystack = `${i.title} ${i.description ?? ""} ${i.keywords.join(" ")}`.toLowerCase();
        return !lowered.some((kw) => haystack.includes(kw));
      });
    }
    // FSK-Obergrenze immer anwenden — Konto-FSK ist die harte Grenze, ein
    // Override kann nur strenger machen (siehe effectiveFskCap).
    const fskCap = effectiveFskCap(filter);
    items = items.filter((i) => i.fsk <= fskCap);

    // 571 discover-Sonde: der Welt-Feed wird heute lokal gefiltert — KEIN Server
    // gefragt. Belegt für den Nutzer, dass Welt-Inhalte ohne Server-Kontakt entstehen.
    logDiag("discover", "world feed (local, no server)", `items=${items.length}`);

    return items;
  }

  async fetchItem(itemId: string): Promise<WorldContentItem | null> {
    const item = WORLD_MOCK_ITEMS.find((i) => i.id === itemId) ?? null;
    if (item === null) return null;
    // Harte Kinderschutz-Schranke im Adapter selbst — nicht erst in der Ansicht.
    // Ohne Filter gilt der Konto-FSK als Obergrenze (wie effectiveFskCap ohne
    // Override), inkl. Verwalter-Welt-Hebel (694): über-FSK-Item → null, egal wer
    // die ID kennt.
    const fskCap: FskLevel = accountWorldFskCap();
    if (item.fsk > fskCap) return null;
    return item;
  }
}

/**
 * Factory — gibt den passenden Adapter für die Quelle zurück. Heute kennt
 * sie nur `'ard-zdf'`. Weitere Quellen (z.B. `'kika'`, `'arte-eu'`, freie
 * Schöpfer) werden hier später eingehängt.
 */
export function createContentSource(kind: WorldSourceKind): ContentSource {
  switch (kind) {
    case "ard-zdf":
      return new ArdZdfMockSource();
    default: {
      // exhaustive-check Pattern
      const _exhaustive: never = kind;
      throw new Error(`Unknown content source kind: ${String(_exhaustive)}`);
    }
  }
}
