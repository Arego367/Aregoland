/**
 * Welt — Content-Source-Adapter.
 *
 * Lose entkoppelte Schicht zwischen Welt-UI und Inhalts-Quellen. Heute liefert
 * nur der `'ard-zdf'`-Stub Mock-Daten aus `world-items-fsk<N>.ts`. Echte
 * Mediathek-API-Aufrufe gehen später hier rein, ohne dass UI- oder Filter-
 * Logik geändert werden muss.
 *
 * Pattern wie `createStorageAdapter` (Cloud) — Factory mit `kind`-Diskriminator.
 *
 * Seit 3642t (N2) stehen die Regeln im Kern (`core/src/cards/world/content.rs`,
 * Karte 7 im Karten-Modul): die Welt-Obergrenze, die eines Filters, die
 * Sendungs-Suche, das Filtern des Feeds und (zweiter Teil) was die Inhalts-
 * Ansicht davon zeigt — Schranke, Gesehene, Inhalts-Typen, Sortierung. Hier bleiben das Nachladen der
 * Stufen-Stücke (nur bis zur Obergrenze — der Kern trägt keine Inhalte) und die
 * Diagnose-Zeile. Die Altersstufe (Karte 0) und der Verwalter-Hebel gehen als
 * Eingaben hinein. Vor der Ankunft des Karten-Moduls ist die Obergrenze 0
 * (geschlossen) und die Sendungs-Suche leer; Feed und Einzel-Abruf warten.
 */

import {
  WORLD_SHOWS,
  ARD_ZDF_BROADCASTERS,
  WORLD_CATEGORIES,
} from "./world-mock-data";
import { SPACE_FSK_LEVELS, type AccountFskLevel, type SpaceFskLevel } from "@/app/auth/fsk";
import { loadChildWorldMode, loadFskLevel } from "@/app/lib/child-lock";
import { logDiag } from "@/app/lib/diagnostics";
import { queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";
import type {
  WorldBroadcaster,
  WorldCategory,
  WorldContentItem,
  WorldEntity,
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
export function accountWorldFskCap(): AccountFskLevel {
  // 2943cx: the stricter of the stored level and the last server answer (D8).
  return capOf(queryCardOr<number | null, number>(CoreCard.World, { content: { q: "cap", ...ceilingInputs() } }, 0));
}

/** Die Eingaben der Obergrenze: Konto-Stufe (Karte 0) und Verwalter-Welt-Hebel (694). */
function ceilingInputs(): { level: number; mode: string } {
  return { level: loadFskLevel(), mode: loadChildWorldMode() };
}

/** `null` aus dem Kern ist NaN (JSON kennt keins) — eine Obergrenze, unter der nichts liegt. */
const capOf = (n: number | null): AccountFskLevel => (n ?? Number.NaN) as AccountFskLevel;

/**
 * Wirksame FSK-Obergrenze für einen Filter (Pflicht-Kinderschutz).
 * Der Konto-FSK ist die harte Obergrenze; ein Filter-Override kann nur
 * STRENGER (= niedriger) machen, nie lockern: wirksam = min(Konto, Override).
 * Ohne FSK-Status (nicht verifiziert) gilt 0 — dann fällt alles raus.
 */
export function effectiveFskCap(filter: WorldFilter): AccountFskLevel {
  const question: Record<string, unknown> = { q: "filterCap", ...ceilingInputs() };
  if (filter.fskOverride !== undefined) question.override = filter.fskOverride;
  return capOf(queryCardOr<number | null, number>(CoreCard.World, { content: question }, 0));
}

/**
 * Mock-Inhalte je Altersstufe, jede Stufe ein eigenes nachgeladenes Stück
 * (2946f, Aras 2943s): ein Inhalt über der Altersstufe des Geräts wird nicht
 * nur ausgeblendet, er wird gar nicht erst GELADEN. Der Vorrat des Service
 * Workers nimmt nur Start-Stücke auf, also liegt auch dort kein höheres Stück.
 * Stufen ohne Mock-Inhalt stehen auf `null`. Eine echte Mediathek-Anbindung
 * muss dieselbe Zusage halten: die Obergrenze geht mit der Anfrage hinaus.
 * Content is rated in the house words (`SPACE_FSK_LEVELS`); an account of 14
 * or 21 gets what lies up to it, by the order (5022).
 */
const ITEM_LOADERS: Record<SpaceFskLevel, (() => Promise<WorldContentItem[]>) | null> = {
  0: () => import("./world-items-fsk0").then((m) => m.WORLD_ITEMS_FSK0),
  6: () => import("./world-items-fsk6").then((m) => m.WORLD_ITEMS_FSK6),
  12: () => import("./world-items-fsk12").then((m) => m.WORLD_ITEMS_FSK12),
  16: null,
  18: null,
};

/** Lädt die Mock-Inhalte aller Stufen bis einschließlich `cap` — keine darüber. */
async function loadItemsUpTo(cap: AccountFskLevel): Promise<WorldContentItem[]> {
  const parts = await Promise.all(
    SPACE_FSK_LEVELS.filter((level) => level <= cap).map((level) => ITEM_LOADERS[level]?.() ?? []),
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
    const question: Record<string, unknown> = { q: "shows", ...ceilingInputs() };
    if (query !== undefined) question.query = query;
    const picked = queryCardOr<number[], number[]>(CoreCard.World, { content: question }, []);
    return picked.map((i) => WORLD_SHOWS[i]);
  }

  async fetchFeed(filter: WorldFilter): Promise<WorldContentItem[]> {
    await whenCards();
    // Nur die Stufen bis zur wirksamen Obergrenze laden (Konto-FSK, Verwalter-
    // Hebel, Filter-Override) — höhere Stücke werden nie angefordert.
    const fskCap = effectiveFskCap(filter);
    const loaded = await loadItemsUpTo(fskCap);
    // Sender, Kategorie, Show, Inhalts-Typ, Stichwörter und die Obergrenze je
    // Item noch einmal — falls ein Item in der falschen Stufen-Datei steht oder
    // ein höheres Stück aus einer früheren, lockereren Obergrenze noch im
    // Speicher liegt (die Regel im Kern).
    const kept = queryCard<number[]>(CoreCard.World, {
      content: {
        q: "feed",
        cap: Number.isNaN(fskCap) ? undefined : fskCap,
        filter: {
          broadcasters: filter.broadcasters,
          categories: filter.categories,
          shows: filter.shows,
          contentTypes: filter.contentTypes,
          hideKeywords: filter.hideKeywords,
        },
        items: loaded,
      },
    });
    const items = kept.map((i) => loaded[i]);

    // 571 discover-Sonde: der Welt-Feed wird heute lokal gefiltert — KEIN Server
    // gefragt. Belegt für den Nutzer, dass Welt-Inhalte ohne Server-Kontakt entstehen.
    logDiag("discover", "world feed (local, no server)", `items=${items.length}`);

    return items;
  }

  async fetchItem(itemId: string): Promise<WorldContentItem | null> {
    await whenCards();
    // Harte Kinderschutz-Schranke im Adapter selbst — nicht erst in der Ansicht.
    // Ohne Filter gilt der Konto-FSK als Obergrenze (wie effectiveFskCap ohne
    // Override), inkl. Verwalter-Welt-Hebel (694): gesucht wird nur in den
    // Stufen bis dahin, ein über-FSK-Item → null, egal wer die ID kennt.
    const fskCap: AccountFskLevel = accountWorldFskCap();
    const loaded = await loadItemsUpTo(fskCap);
    const at = queryCard<number | null>(CoreCard.World, {
      content: { q: "item", cap: Number.isNaN(fskCap) ? undefined : fskCap, items: loaded, id: itemId },
    });
    return at === null ? null : loaded[at];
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
  createContentSource(filter.source); // eine unbekannte Quelle wirft wie zuvor
  const kept = queryCardOr<number[], number[]>(
    CoreCard.World,
    { content: { q: "visibleShows", ...ceilingInputs(), shows: filter.shows } },
    [],
  );
  return kept.map((i) => filter.shows[i]);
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

/**
 * Was die Inhalts-Ansicht (`WorldContentView`) von den geladenen Items zeigt,
 * in ihrer Reihenfolge: die harte Kinderschutz-Schranke (Konto-FSK inkl.
 * Verwalter-Welt-Hebel 694 als `fskCap` = {@link accountWorldFskCap}, auch für
 * manuell befüllte Listen), „Gesehene ausblenden", die Inhalts-Typen einer
 * Liste und die Sortierung. Die Regel steht seit 3642t (zweiter Teil) im Kern
 * (`content::view`); vor der Ankunft des Karten-Moduls zeigt die Ansicht nichts.
 */
export function worldViewItems(
  items: WorldContentItem[],
  entity: WorldEntity,
  seenIds: ReadonlySet<string>,
  fskCap: number,
): WorldContentItem[] {
  const kept = queryCardOr<number[], number[]>(
    CoreCard.World,
    { content: { q: "view", cap: Number.isNaN(fskCap) ? undefined : fskCap, entity, seen: [...seenIds], items } },
    [],
  );
  return kept.map((i) => items[i]);
}

/**
 * Sinkt die Obergrenze (FSK-Änderung, Verwalter-Welt-Hebel 694), dürfen die
 * höheren Items nicht bloss ausgeblendet im Zustand liegen bleiben (2946h,
 * Aras 2943s): die Ansicht wirft sie sofort hinaus und lädt neu (Regel im Kern,
 * `content::up_to`; vor dem Karten-Modul bleibt nichts).
 */
export function itemsUpToCap(items: WorldContentItem[], fskCap: number): WorldContentItem[] {
  const kept = queryCardOr<number[], number[]>(
    CoreCard.World,
    { content: { q: "upTo", cap: Number.isNaN(fskCap) ? undefined : fskCap, items } },
    [],
  );
  return kept.map((i) => items[i]);
}
