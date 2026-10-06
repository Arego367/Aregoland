/**
 * Welt — Content-Source-Adapter.
 *
 * Lose entkoppelte Schicht zwischen Welt-UI und Inhalts-Quellen. Heute liefert
 * nur der `'ard-zdf'`-Stub Mock-Daten aus `world-items-fsk<N>.ts`. Echte
 * Mediathek-API-Aufrufe gehen später hier rein, ohne dass UI- oder Filter-
 * Logik geändert werden muss.
 *
 * Pattern wie `createStorageAdapter` (Cloud) — Factory mit `kind`-Diskriminator.
 */

import {
  WORLD_SHOWS,
  ARD_ZDF_BROADCASTERS,
  WORLD_CATEGORIES,
} from "./world-mock-data";
import { FSK_LEVELS, type FskLevel } from "@/app/auth/fsk";
import { loadChildWorldMode, loadFskLevel } from "@/app/lib/child-lock";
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
  // 2943cx: the stricter of the stored level and the last server answer (D8).
  const accountLevel = loadFskLevel() as FskLevel;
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

/**
 * Mock-Inhalte je Altersstufe, jede Stufe ein eigenes nachgeladenes Stück
 * (2946f, Aras 2943s): ein Inhalt über der Altersstufe des Geräts wird nicht
 * nur ausgeblendet, er wird gar nicht erst GELADEN. Der Vorrat des Service
 * Workers nimmt nur Start-Stücke auf, also liegt auch dort kein höheres Stück.
 * Stufen ohne Mock-Inhalt stehen auf `null`. Eine echte Mediathek-Anbindung
 * muss dieselbe Zusage halten: die Obergrenze geht mit der Anfrage hinaus.
 */
const ITEM_LOADERS: Record<FskLevel, (() => Promise<WorldContentItem[]>) | null> = {
  0: () => import("./world-items-fsk0").then((m) => m.WORLD_ITEMS_FSK0),
  6: () => import("./world-items-fsk6").then((m) => m.WORLD_ITEMS_FSK6),
  12: () => import("./world-items-fsk12").then((m) => m.WORLD_ITEMS_FSK12),
  16: null,
  18: null,
};

/** Lädt die Mock-Inhalte aller Stufen bis einschließlich `cap` — keine darüber. */
async function loadItemsUpTo(cap: FskLevel): Promise<WorldContentItem[]> {
  const parts = await Promise.all(
    FSK_LEVELS.filter((level) => level <= cap).map((level) => ITEM_LOADERS[level]?.() ?? []),
  );
  return parts.flat();
}

export interface ContentSource {
  readonly kind: WorldSourceKind;
  /** Liste der unterstützten Sender. */
  listBroadcasters(): WorldBroadcaster[];
  /** Liste der unterstützten Kategorien. */
  listCategories(): WorldCategory[];
  /** Sendungs-/Personen-Suche (Mock-Liste oder Echtsuche), nur bis zur Welt-Obergrenze. */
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
 * Mock-Implementation für `'ard-zdf'`. Lädt die Stufen-Listen bis zur
 * Obergrenze und filtert sie in-memory nach Sender, Kategorie, Show, Inhalts-Typ und FSK. Echte API-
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
    // Eine Sendung über der Obergrenze wird nicht angeboten (2946h) — ein
    // FSK-0-Gerät soll „Tatort" weder finden noch wählen können.
    const fskCap = accountWorldFskCap();
    const allowed = WORLD_SHOWS.filter((s) => s.fsk <= fskCap);
    if (!query) return allowed;
    const q = query.toLowerCase();
    return allowed.filter((s) => s.name.toLowerCase().includes(q));
  }

  async fetchFeed(filter: WorldFilter): Promise<WorldContentItem[]> {
    // Nur die Stufen bis zur wirksamen Obergrenze laden (Konto-FSK, Verwalter-
    // Hebel, Filter-Override) — höhere Stücke werden nie angefordert.
    const fskCap = effectiveFskCap(filter);
    let items = await loadItemsUpTo(fskCap);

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
    // FSK-Obergrenze trotzdem je Item anwenden — falls ein Item in der falschen
    // Stufen-Datei steht oder ein höheres Stück aus einer früheren, lockereren
    // Obergrenze noch im Speicher liegt. Ein Override kann nur strenger machen.
    items = items.filter((i) => i.fsk <= fskCap);

    // 571 discover-Sonde: der Welt-Feed wird heute lokal gefiltert — KEIN Server
    // gefragt. Belegt für den Nutzer, dass Welt-Inhalte ohne Server-Kontakt entstehen.
    logDiag("discover", "world feed (local, no server)", `items=${items.length}`);

    return items;
  }

  async fetchItem(itemId: string): Promise<WorldContentItem | null> {
    // Harte Kinderschutz-Schranke im Adapter selbst — nicht erst in der Ansicht.
    // Ohne Filter gilt der Konto-FSK als Obergrenze (wie effectiveFskCap ohne
    // Override), inkl. Verwalter-Welt-Hebel (694): gesucht wird nur in den
    // Stufen bis dahin, ein über-FSK-Item → null, egal wer die ID kennt.
    const fskCap: FskLevel = accountWorldFskCap();
    const item = (await loadItemsUpTo(fskCap)).find((i) => i.id === itemId) ?? null;
    if (item === null) return null;
    if (item.fsk > fskCap) return null;
    return item;
  }
}

/**
 * Die gewählten Sendungen eines Filters, die das Gerät gerade sehen darf — nur
 * IDs, die `listShows()` der Quelle bis zur Welt-Obergrenze liefert. Eine Sendung
 * darüber bleibt im Filter gespeichert, wird aber weder gezeigt noch gezählt
 * (2946h). EINE Regel für Übersicht und Editor, damit beide dieselbe Zahl
 * nennen (2946k).
 */
export function visibleShowIds(filter: WorldFilter): string[] {
  const allowed = new Set(createContentSource(filter.source).listShows().map((s) => s.id));
  return filter.shows.filter((id) => allowed.has(id));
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
