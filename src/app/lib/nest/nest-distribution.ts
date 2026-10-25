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

/** Die Wahl eines Geräts für einen Bereich (Standard `all`, wenn nicht gesetzt). */
export function placementFor(
  map: NestPlacementMap,
  deviceId: string,
  area: NestArea,
): NestPlacement {
  return rules<NestPlacement>({ q: "placementFor", map: JSON.stringify(map), device: deviceId, area });
}

const kind = (placement: NestPlacement) => rules<{ hold: boolean; emit: boolean; drop: boolean }>({ q: "kind", placement });

/** Hält dieses Gerät die Daten des Bereichs dauerhaft lokal? `all` + `only-this` → ja. */
export function holdsLocally(placement: NestPlacement): boolean {
  return kind(placement).hold;
}

/** Sendet dieses Gerät neue Daten des Bereichs an andere raus? Nur `only-this` → nein. */
export function emits(placement: NestPlacement): boolean {
  return kind(placement).emit;
}

/** Schiebt dieses Gerät die Daten weg und löscht sie danach lokal? Nur `not-this` → ja. */
export function dropAfterPush(placement: NestPlacement): boolean {
  return kind(placement).drop;
}

/**
 * Die Geräte, die diesen Bereich dauerhaft HALTEN sollen = alle mit Wahl `all`.
 * `only-this`-Geräte halten zwar lokal, sind aber kein Verteil-Ziel (ihre Daten
 * gehen nicht raus, fremde Daten kommen nicht zu ihnen).
 */
export function holderDeviceIds(
  map: NestPlacementMap,
  area: NestArea,
  knownDeviceIds: readonly string[],
): string[] {
  return rules<string[]>({ q: "holders", map: JSON.stringify(map), area, known: [...knownDeviceIds] });
}

/**
 * Wohin ein Gerät die Daten eines Bereichs P2P schieben soll: an alle Halter
 * (`all`-Geräte) AUSSER sich selbst. Für ein `not-this`-Gerät ist das der
 * Weg-schieb-Pfad; für ein `all`-Gerät der Spiegel-Pfad an die Mit-Halter.
 */
export function pushTargets(
  map: NestPlacementMap,
  area: NestArea,
  ownDeviceId: string,
  knownDeviceIds: readonly string[],
): string[] {
  return rules<string[]>({ q: "targets", map: JSON.stringify(map), area, self: ownDeviceId, known: [...knownDeviceIds] });
}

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

/**
 * Gate-Zuordnung Topf → Bereich für den zentralen Sende-Filter. NUR die
 * Metadaten-Bereiche (Menschen = Chats, Kontakte, Anrufe; Alltag = Kalender),
 * deren Daten ohnehin über den Daten-Verteiler (sync-engine.ts) fließen. Die
 * Byte-Bereiche (Fotos/Videos/Dokumente) setzt der eigene P2P-Byte-Transport
 * durch. Since 3835m the gate itself is card 0's in the start module
 * (`nest_gate.rs`, CEO 3835g): it answers from the first second.
 */
export function nestGateAreaForPot(pot: string): NestArea | null {
  return rules<NestArea | null>({ q: "areaForPot", pot });
}
