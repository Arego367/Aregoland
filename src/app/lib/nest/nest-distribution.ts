/**
 * Nest — Verteilungs-Entscheidungen (Aufgabe 577a, Schicht 1).
 *
 * Das „Gehirn" der Nest-Verteilung: reine Funktionen, die aus den abgeglichenen
 * Geräte-Wahlen ableiten, was ein Gerät mit den Daten eines Bereichs tun soll —
 * halten oder nicht, an wen weiterschieben, ob nach dem Schieben lokal löschen.
 *
 * Since 3835m these rules are the core's (card 10, `core/src/cards/cloud/
 * nest_placements.rs`, cards module; the placement itself is card 0's
 * `nest_gate.rs`): this file is the adapter. Still without side effects: the
 * caller hands in the synced state as a {@link NestPlacementMap} (from
 * `nest-placement-sync.ts`). Every function needs the cards module
 * (`whenCards`) — the callers ask after an awaited step of their own.
 *
 * Die drei Optionen, in Verteilung übersetzt:
 *  - `all`       → hält lokal  +  ist Halter-Ziel für andere  +  sendet raus
 *  - `only-this` → hält lokal  +  ist KEIN Halter-Ziel        +  sendet NICHT raus
 *  - `not-this`  → hält NICHT  +  ist KEIN Halter-Ziel        +  schiebt sofort an die Halter, löscht dann lokal
 */

import {
  type NestArea,
  type NestPlacement,
  type NestPlacementMap,
} from "@/app/lib/nest/nest-types";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestPlacements: q });

/**
 * Die Verteilungs-Anweisung für DIESES Gerät in einem Bereich — die kompakte
 * Zusammenfassung, die ein Bereichs-/Byte-Handler abfragt, um zu entscheiden, was
 * mit einem Datum zu tun ist.
 */
export interface NestRoutingPlan {
  area: NestArea;
  placement: NestPlacement;
  /** Lokal dauerhaft halten? */
  hold: boolean;
  /** Neue lokale Daten an andere senden? */
  emit: boolean;
  /** Nach dem Wegschieben lokal löschen? (`not-this`) */
  drop: boolean;
  /** Halter-Geräte (ohne sich selbst), an die geschoben/gespiegelt wird. */
  targets: string[];
}

/** Baut den Verteilungs-Plan dieses Geräts für einen Bereich. */
export function routingPlan(
  map: NestPlacementMap,
  area: NestArea,
  ownDeviceId: string,
  knownDeviceIds: readonly string[],
): NestRoutingPlan {
  return JSON.parse(rules<string>({ q: "plan", map: JSON.stringify(map), area, self: ownDeviceId, known: [...knownDeviceIds] })) as NestRoutingPlan;
}

