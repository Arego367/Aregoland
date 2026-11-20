/**
 * Nest — Datenmodell (Aufgabe 577a, Schicht 1).
 *
 * Das Nest ist die rein-P2P-Schicht des persönlichen Speichers: pro BEREICH und
 * pro GERÄT wählt der Nutzer, welche Geräte die Daten dauerhaft HALTEN. KEIN
 * Server, KEINE Cloud — die Daten warten lokal, bis sich zwei Geräte treffen, und
 * fließen dann direkt Gerät-zu-Gerät über den Geräte-Sync (`device-sync.ts`).
 * Backup ist ein Nebenprodukt: zwei Geräte auf „Alle Geräte" sichern sich
 * gegenseitig.
 *
 * Hier nur die reinen Typen + die Bereichs-/MIME-Zuordnung (kein Laufzeit-Zustand,
 * kein localStorage, keine Krypto) — damit das Modell eigenständig testbar bleibt.
 * Since 4459g the mapping is card 10's (part `nestCard`, cards module): the
 * callers ask once the cards module stands.
 * Der P2P-Abgleich der Wahl liegt in `nest-placement-sync.ts`, die
 * Verteilungs-Entscheidungen in `nest-distribution.ts`.
 */

import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/**
 * Die fünf Nest-Bereiche. Code englisch, UI deutsch:
 *  - `photos`     → Fotos
 *  - `videos`     → Videos
 *  - `documents`  → Dokumente
 *  - `people`     → Menschen — Chats + Kontakte + Anrufe als EINE Einheit
 *                   (nicht trennen, eine Wahl für alle drei).
 *  - `day`        → Alltag (Kalender).
 */
export type NestArea = "photos" | "videos" | "documents" | "people" | "day";

export const NEST_AREAS: readonly NestArea[] = [
  "photos",
  "videos",
  "documents",
  "people",
  "day",
] as const;

/**
 * Die genau drei Optionen pro Bereich/Gerät:
 *  - `all`       → „Alle Geräte" — überall spiegeln + halten. STANDARD.
 *  - `only-this` → „Nur dieses Gerät" — bleibt lokal, geht nicht raus.
 *  - `not-this`  → „Nicht dieses Gerät" — hält hier nichts dauerhaft, schiebt
 *                  sofort weg (an die Halter-Geräte) und löscht hier lokal.
 */
export type NestPlacement = "all" | "only-this" | "not-this";

/** Standard ist „Alle Geräte" — neue Geräte spiegeln + halten überall. */
export const DEFAULT_NEST_PLACEMENT: NestPlacement = "all";

/**
 * Die Bereichs-Wahl EINES Geräts über alle fünf Bereiche. Nur das besitzende
 * Gerät schreibt seinen eigenen Eintrag; die anderen Geräte speichern den
 * angekündigten Stand (LWW über `updatedAt`). So kennt jedes Gerät die Wahl
 * jedes anderen Geräts und kann daraus die Verteilung ableiten — ohne
 * Server-Liste.
 */
export interface NestDevicePlacement {
  /** Das Gerät, dessen Wahl dieser Eintrag trägt. */
  deviceId: string;
  /** Die Wahl pro Bereich. Fehlt ein Bereich, gilt {@link DEFAULT_NEST_PLACEMENT}. */
  placements: Partial<Record<NestArea, NestPlacement>>;
  /** ISO — echter Änderungs-Zeitpunkt (LWW), nicht Abgleich-Zeitpunkt. */
  updatedAt: string;
}

/** Karte aller bekannten Geräte-Wahlen, je `deviceId`. */
export type NestPlacementMap = Record<string, NestDevicePlacement>;

/**
 * Ordnet einer Cloud-Datei ihren Byte-Bereich zu (nur Fotos/Videos/Dokumente).
 * Gleiche MIME-Kategorisierung wie die Wolke-Statistik (`cloud-api.ts`,
 * `CloudStatsCategory`): `image/*` → Fotos, `video/*` → Videos, sonst Dokumente.
 */
export function areaForMime(mimeType: string | null | undefined): Extract<NestArea, "photos" | "videos" | "documents"> {
  return queryCard(CoreCard.Cloud, { nestCard: { q: "area", mime: mimeType ?? "" } });
}

/** Die drei Byte-Bereiche (große Dateien) — abgegrenzt von den Metadaten-Bereichen. */
export function isByteArea(area: NestArea): area is Extract<NestArea, "photos" | "videos" | "documents"> {
  return queryCard<boolean>(CoreCard.Cloud, { nestCard: { q: "byteArea", area: String(area) } });
}
