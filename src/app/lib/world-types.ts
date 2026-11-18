/**
 * Welt — Type-Definitionen.
 *
 * Welt ist eine „Werkstatt", in der der Nutzer selbst seine Filter und Listen
 * baut — keine Algorithmus-Feeds, kein „Für dich". Heute UI-Hülle mit
 * Mock-Inhalten aus dem `world-content-source`-Adapter (kind `'ard-zdf'`);
 * echte ARD/ZDF-Anbindung steht noch aus.
 */

import type { SpaceFskLevel } from "@/app/auth/fsk";
import type { PaletteTone } from "./palette-color";

/** Welt-Source-Typen. Heute nur ARD/ZDF, später kommen weitere. */
export type WorldSourceKind = "ard-zdf";

/** Inhaltstypen, nach denen ein Filter/Liste filtern kann. */
export type WorldContentType = "video" | "audio" | "text" | "mixed";

/** Sortier-Reihenfolge im Inhalts-View. */
export type WorldSortMode = "newest" | "oldest" | "shortest" | "longest";

/**
 * Anzeige-Form im Inhalts-View. Globaler Default in {@link WorldSettings},
 * kann pro Filter/Liste überschrieben werden (`undefined` = global).
 */
export type WorldDisplayMode = "cards" | "rows" | "grid" | "list";

/**
 * Eingebaute Sektionen, die nicht löschbar oder umbenennbar sind. Reihenfolge
 * unter LISTEN: `forLater` ganz oben, `myHouses` direkt darunter, dann
 * Nutzer-Listen. `myHouses` aggregiert Posts/News/Aktivitäten aus Räumen,
 * denen der Nutzer beigetreten ist — Inhalts-Bindung kommt mit Welle 2.
 */
export type WorldBuiltinId = "forLater" | "myHouses";

/**
 * Aregoland-Welt-Filter. Aregoland filtert aus allen eingelieferten Inhalten
 * automatisch nach dieser Spezifikation. Inhalt ist dynamisch — Liste wird
 * beim Öffnen des Filters aus dem `world-content-source`-Adapter neu gezogen.
 */
export interface WorldFilter {
  id: string;
  kind: "filter";
  name: string;
  /** Lucide-Icon-Name (z.B. `"Newspaper"`). */
  icon: string;
  /** Kachel-Farbe — ein Ton der Icon-Palette (0.1.2/0.1.42); bei einer freien
   *  Farbe ihr nächster Ton (den liest eine ältere App). */
  tone: PaletteTone;
  /** Freie Kachel-Farbe `#RRGGBB` (4319) — gilt vor `tone`, wo sie gültig ist. */
  color?: string;
  /** Quelle der Inhalte. Erste Welle nur `'ard-zdf'`, Schritt von Anfang an verdrahtet damit spätere Quellen ohne Refactor reingehen. */
  source: WorldSourceKind;
  /** Sender-IDs (z.B. `"das-erste"`, `"zdf"`, `"arte"`). Leer = alle. */
  broadcasters: string[];
  /** Kategorien (`"news"`, `"sport"` etc.). Leer = alle. */
  categories: string[];
  /** Sendungs- oder Personen-IDs (Mock-Liste, später Mediathek-Suche). Leer = alle. */
  shows: string[];
  /** Strengere FSK-Stufe nur für diesen Filter. `undefined` = Konto-FSK greift. */
  fskOverride?: SpaceFskLevel;
  /** Schlüsselwörter ausblenden — Inhalt mit einem dieser Begriffe in Titel/Beschreibung fällt raus. */
  hideKeywords: string[];
  /** Inhalte verstecken, die bereits als gesehen markiert sind. Default true. */
  hideSeen: boolean;
  sort: WorldSortMode;
  /** Welche Inhalts-Typen. Leer = alle. */
  contentTypes: WorldContentType[];
  /** Anzeige-Form. `undefined` = globaler Welt-Settings-Wert. */
  displayMode?: WorldDisplayMode;
  createdAt: string;
  updatedAt: string;
}

/**
 * Selbst-zusammengestellte Liste. Inhalt ist manuell — Nutzer schiebt
 * einzelne Items per „Zu Liste" oder „Für später" rein.
 */
export interface WorldList {
  id: string;
  kind: "list";
  name: string;
  icon: string;
  /** Kachel-Farbe — ein Ton der Icon-Palette (0.1.2/0.1.42); bei einer freien
   *  Farbe ihr nächster Ton (den liest eine ältere App). */
  tone: PaletteTone;
  /** Freie Kachel-Farbe `#RRGGBB` (4319) — gilt vor `tone`, wo sie gültig ist. */
  color?: string;
  /** Wenn gesetzt: eingebaute Liste (`forLater` oder `myHouses`), nicht löschbar/umbenennbar. */
  builtin?: WorldBuiltinId;
  sort: WorldSortMode;
  /** Inhalts-Typ-Filter. Leer = alle. */
  contentTypes: WorldContentType[];
  hideSeen: boolean;
  displayMode?: WorldDisplayMode;
  /** Item-IDs aus der Quelle (z.B. ARD/ZDF-Mediathek). Neueste zuerst. */
  itemIds: string[];
  /**
   * Je Eintrag, wann er (zuletzt) hinzukam — und je entferntem Eintrag, wann er
   * entfernt wurde (180 Tage lang). Damit führt der Geräte-Abgleich zwei Stände
   * derselben Liste Eintrag für Eintrag zusammen, statt einen ganzen Stand zu
   * verwerfen (world-storage `mergeListItems`). Fehlt beides (älterer App-Stand),
   * gilt `updatedAt` als Zeitpunkt der Einträge.
   */
  itemAddedAt?: Record<string, string>;
  itemRemovedAt?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

/** Diskriminierte Vereinigung — Karten in der Welt-Hauptansicht. */
export type WorldEntity = WorldFilter | WorldList;

/** Globale Welt-Einstellungen, geteilt über alle Geräte. */
export interface WorldSettings {
  /** Default-Anzeige-Form für alle Filter/Listen, die kein eigenes `displayMode` setzen. */
  displayMode: WorldDisplayMode;
  /**
   * Beim Öffnen des Welt-Moduls direkt zu dieser Entität springen.
   * `undefined` = erst die Auswahl-Übersicht zeigen.
   */
  startEntityId?: string;
  updatedAt: string;
}

/**
 * Inhalts-Item aus einer Welt-Quelle (Mock in dieser Welle). Die echte
 * ARD/ZDF-API liefert später strukturierte Felder analog dem Inhalts-Protokoll
 * aus `Ideen.md` 7 (Brillen-Architektur).
 */
export interface WorldContentItem {
  /** Stabile ID innerhalb der Quelle — z.B. `"ard-zdf:tagesschau-2026-05-25-2000"`. */
  id: string;
  source: WorldSourceKind;
  broadcaster: string;
  /** Optional — z.B. „Tagesschau" für eine Folge. */
  showId?: string;
  showName?: string;
  title: string;
  description?: string;
  /** Dauer in Sekunden. */
  durationSec: number;
  /** ISO-Datum der Veröffentlichung. */
  publishedAt: string;
  category: string;
  contentType: WorldContentType;
  fsk: SpaceFskLevel;
  /** URL zum Vorschaubild (optional, Mock liefert Platzhalter). */
  thumbnailUrl?: string;
  /** Frei-Tags / Keywords (für „Schlüsselwörter ausblenden"-Filter). */
  keywords: string[];
}

/** Schmaler Eintrag pro gesehenem Item (LWW-fähig via `updatedAt`). */
export interface WorldSeenRecord {
  /** Vollständige Item-ID, inkl. Quellen-Präfix. */
  itemId: string;
  /** ISO-Datum des Markierens. */
  seenAt: string;
  updatedAt: string;
}

/** Sender-Definition (heute hartcodiert, später vom Adapter geliefert). */
export interface WorldBroadcaster {
  id: string;
  name: string;
  /** ARD oder ZDF — Gruppierung in der Filter-Konfig. */
  group: "ard" | "zdf";
}

/** Kategorie-Definition (heute hartcodiert). */
export interface WorldCategory {
  id: string;
  /** i18n-Schlüssel (z.B. `world.category.news`). */
  labelKey: string;
}

/** Sendung/Person, die ein Filter explizit ein- oder ausschließen kann. */
export interface WorldShow {
  id: string;
  name: string;
  /** Sender-ID, dem die Sendung primär zugeordnet ist (Mock). */
  broadcaster: string;
  /**
   * Altersstufe der Sendung (2946h) — die ihrer Inhalte. `listShows` bietet
   * nur Sendungen bis zur Welt-Obergrenze des Geräts an.
   */
  fsk: SpaceFskLevel;
}
